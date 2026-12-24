//! 崩溃恢复草稿的纯逻辑实现（不依赖 Tauri，可直接单测）。
//!
//! 快照只保存在应用数据目录下的 `recovery/`，文件名为 `<id>.json`，绝不向原文档路径写入任何内容
//! （原文档绝对路径仅作为元数据字符串保存在快照 JSON 的 `path` 字段中，供恢复时定位提示）。
//! 保存采用「同目录独占临时文件 → 写入全部字节 → `sync_all` → `rename` 原子替换」；
//! 读取时跳过损坏、超大、文件名非法或内容与文件名不一致的条目，单个坏文件不影响整个列表。

use std::borrow::Cow;
use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use serde::{Deserialize, Serialize};

use crate::fs_ops;

/// 应用数据目录下存放恢复草稿的子目录名。
pub const RECOVERY_DIR_NAME: &str = "recovery";
/// 恢复快照编号允许的最大长度。
pub const MAX_ID_LEN: usize = 128;
/// 标题最多保留的字符数（超出部分截断，避免异常长的标题无限膨胀快照文件）。
pub const MAX_TITLE_CHARS: usize = 512;
/// 单个快照正文允许的最大字节数（50 MiB）。
pub const MAX_CONTENT_BYTES: usize = 50 * 1024 * 1024;
/// 单个快照文件（序列化后的 JSON）允许的最大字节数（64 MiB）。
///
/// 保存时同时受此上限约束，保证凡是成功保存的快照都能被列表读回；列表读取时超过该上限的
/// 文件视为异常数据直接跳过。
pub const MAX_SNAPSHOT_BYTES: usize = 64 * 1024 * 1024;

/// 临时文件超过该时长仍未发布时，尽力清理逻辑把它当作异常残留（崩溃/强退后遗留）删除。
/// 取 10 分钟是为了降低误删其它线程/进程仍在写入的临时文件的概率；清理是尽力而为的启发式规则，
/// 并非对慢速写入者的严格同步保证，写入方需能容忍自己的未发布临时文件被清理（重新创建即可）。
const STALE_TEMP_AGE: Duration = Duration::from_secs(10 * 60);
/// 与 `fs_ops` 的临时文件命名保持一致：`.lullquill-<pid>-<seq>-<nonce>.tmp`。
const TEMP_PREFIX: &str = ".lullquill-";
const TEMP_SUFFIX: &str = ".tmp";
const SNAPSHOT_SUFFIX: &str = ".json";

/// 一份崩溃恢复草稿。JSON 字段为 `id` / `path` / `title` / `content` / `updatedAt`。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoverySnapshot {
    /// 稳定的客户端键：已保存文档由路径派生，未命名文档随机生成。
    /// 仅允许小写 `[a-z0-9_-]{1,128}`，避免大小写不敏感文件系统上 `doc` / `DOC` 落到同一个文件。
    pub id: String,
    /// 原文档的绝对路径（仅作为元数据字符串用于恢复后提示/回写定位，快照保存过程绝不向该路径写入
    /// 文件或修改其内容）；未命名文档为 `None`。
    pub path: Option<String>,
    /// 展示用标题，任意正常字符串；落盘时最多保留 [`MAX_TITLE_CHARS`] 个字符。
    pub title: String,
    /// 任意 Markdown 正文，原样保存。
    pub content: String,
    /// 最后更新时间（Unix 毫秒）。
    pub updated_at: i64,
}

/// 序列化时借用内容，避免为保存再复制一份大正文。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SnapshotWire<'a> {
    id: &'a str,
    path: Option<&'a str>,
    title: &'a str,
    content: &'a str,
    updated_at: i64,
}

/// 返回 `app_data_dir/recovery`。快照根目录只由受信任的应用数据目录决定。
pub fn recovery_dir(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join(RECOVERY_DIR_NAME)
}

/// 校验客户端提供的快照编号：只允许小写 ASCII 字母、数字、`_`、`-`，长度 1–128。
///
/// 只接受小写子集 `[a-z0-9_-]{1,128}`：Windows / macOS 默认大小写不敏感，若同时允许 `doc` 与 `DOC`
/// 它们会映射到同一个 `doc.json` / `DOC.json` 而互相覆盖。该规则同时排除了 `/`、`\`、`.`、`:`、
/// NUL 以及大小写形式的 Windows 保留名，因此编号可以安全地用作单段文件名。
pub fn is_valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= MAX_ID_LEN
        && id.bytes().all(|byte| {
            byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'_' || byte == b'-'
        })
}

fn invalid_id_message() -> String {
    format!(
        "恢复快照编号无效：只能包含小写 ASCII 字母、数字、下划线和连字符，长度为 1–{MAX_ID_LEN}。"
    )
}

fn describe_io(err: &io::Error) -> String {
    match err.kind() {
        io::ErrorKind::NotFound => "目标文件夹不存在".to_string(),
        io::ErrorKind::PermissionDenied => format!(
            "没有权限，或文件正被其他程序占用（{}）",
            fs_ops::describe_os_error(err)
        ),
        _ => fs_ops::describe_os_error(err),
    }
}

/// 标题超长时按字符边界截断到 [`MAX_TITLE_CHARS`] 个字符；正常标题原样返回。
fn bounded_title(title: &str) -> Cow<'_, str> {
    match title.char_indices().nth(MAX_TITLE_CHARS) {
        Some((end, _)) => Cow::Borrowed(&title[..end]),
        None => Cow::Borrowed(title),
    }
}

fn is_stale_temp_name(name: &str) -> bool {
    name.starts_with(TEMP_PREFIX) && name.ends_with(TEMP_SUFFIX)
}

/// 尽力清理恢复目录里超过 [`STALE_TEMP_AGE`] 仍未发布的临时文件；任何失败都忽略。
fn cleanup_stale_temps(base_dir: &Path) {
    let Ok(entries) = fs::read_dir(base_dir) else {
        return;
    };
    let now = SystemTime::now();
    for entry in entries.flatten() {
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if !file_type.is_file() {
            continue;
        }
        let name_os = entry.file_name();
        let Some(name) = name_os.to_str() else {
            continue;
        };
        if !is_stale_temp_name(name) {
            continue;
        }
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        let Ok(modified) = metadata.modified() else {
            continue;
        };
        // 修改时间晚于当前时间（时钟回拨）时 `duration_since` 报错，视为未过期，保守保留。
        let is_stale = now
            .duration_since(modified)
            .map(|age| age >= STALE_TEMP_AGE)
            .unwrap_or(false);
        if is_stale {
            let _ = fs::remove_file(entry.path());
        }
    }
}

/// 把快照原子写入 `base_dir/<id>.json`，同 id 再次保存会完整替换旧内容。
///
/// 只校验并限制 `id`（作为文件名）；标题按 [`MAX_TITLE_CHARS`] 截断；正文原样保存但受
/// [`MAX_CONTENT_BYTES`] 与序列化后 [`MAX_SNAPSHOT_BYTES`] 上限约束，超限返回中文错误且不落盘。
pub fn save_snapshot(base_dir: &Path, snapshot: &RecoverySnapshot) -> Result<(), String> {
    save_snapshot_with_limits(base_dir, snapshot, MAX_CONTENT_BYTES, MAX_SNAPSHOT_BYTES)
}

fn save_snapshot_with_limits(
    base_dir: &Path,
    snapshot: &RecoverySnapshot,
    max_content_bytes: usize,
    max_snapshot_bytes: usize,
) -> Result<(), String> {
    if !is_valid_id(&snapshot.id) {
        return Err(invalid_id_message());
    }
    if snapshot.content.len() > max_content_bytes {
        return Err(format!(
            "保存恢复快照失败：草稿内容过大（{} 字节），上限为 {max_content_bytes} 字节。",
            snapshot.content.len()
        ));
    }

    let title = bounded_title(&snapshot.title);
    let wire = SnapshotWire {
        id: &snapshot.id,
        path: snapshot.path.as_deref(),
        title: &title,
        content: &snapshot.content,
        updated_at: snapshot.updated_at,
    };
    let bytes = serde_json::to_vec(&wire)
        .map_err(|err| format!("保存恢复快照失败：无法序列化草稿（{err}）。"))?;
    if bytes.len() > max_snapshot_bytes {
        return Err(format!(
            "保存恢复快照失败：快照数据过大（{} 字节），上限为 {max_snapshot_bytes} 字节。",
            bytes.len()
        ));
    }

    fs::create_dir_all(base_dir).map_err(|err| {
        format!(
            "保存恢复快照失败：无法创建恢复目录（{}）。",
            describe_io(&err)
        )
    })?;
    cleanup_stale_temps(base_dir);
    let target = base_dir.join(format!("{}{SNAPSHOT_SUFFIX}", snapshot.id));
    fs_ops::write_bytes_atomic(&target, &bytes)
        .map_err(|err| format!("保存恢复快照失败：{}。", describe_io(&err)))?;
    Ok(())
}

/// 列出全部有效快照，按 `updatedAt` 降序排列（同一毫秒内按 `id` 升序，保证顺序稳定）。
///
/// 恢复目录不存在时返回空列表；损坏、超大、文件名不是合法 `<id>.json`、内容里的 `id` 与文件名
/// 不一致的条目都会被安静跳过，不会让整个列表失败。读取时尽力清理过期临时文件。
pub fn list_snapshots(base_dir: &Path) -> Result<Vec<RecoverySnapshot>, String> {
    list_snapshots_with_limit(base_dir, MAX_SNAPSHOT_BYTES)
}

fn list_snapshots_with_limit(
    base_dir: &Path,
    max_snapshot_bytes: usize,
) -> Result<Vec<RecoverySnapshot>, String> {
    let entries = match fs::read_dir(base_dir) {
        Ok(entries) => entries,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(err) => return Err(format!("读取恢复快照列表失败：{}。", describe_io(&err))),
    };
    cleanup_stale_temps(base_dir);

    let read_limit = max_snapshot_bytes.saturating_add(1);
    let mut snapshots = Vec::new();
    for entry in entries.flatten() {
        let name_os = entry.file_name();
        let Some(name) = name_os.to_str() else {
            continue;
        };
        let Some(id) = name.strip_suffix(SNAPSHOT_SUFFIX) else {
            continue;
        };
        if !is_valid_id(id) {
            continue;
        }
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if !file_type.is_file() {
            continue;
        }
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        if metadata.len() > max_snapshot_bytes as u64 {
            continue;
        }
        let Ok(file) = fs::File::open(entry.path()) else {
            continue;
        };
        // 元数据检查之后文件仍可能被并发改写：最多读上限 +1 字节，超限即视为超大并跳过。
        let mut bytes = Vec::new();
        if file
            .take(read_limit as u64)
            .read_to_end(&mut bytes)
            .is_err()
        {
            continue;
        }
        if bytes.len() > max_snapshot_bytes {
            continue;
        }
        let Ok(snapshot) = serde_json::from_slice::<RecoverySnapshot>(&bytes) else {
            continue;
        };
        // 文件名与内容里的编号不一致说明文件被误放或篡改，不能把它当作该编号的草稿。
        if snapshot.id != id {
            continue;
        }
        snapshots.push(snapshot);
    }
    snapshots.sort_by(|a, b| {
        b.updated_at
            .cmp(&a.updated_at)
            .then_with(|| a.id.cmp(&b.id))
    });
    Ok(snapshots)
}

/// 删除 `<id>.json`。文件（或整个恢复目录）不存在时同样返回 `Ok(())`，即幂等。
pub fn delete_snapshot(base_dir: &Path, id: &str) -> Result<(), String> {
    if !is_valid_id(id) {
        return Err(invalid_id_message());
    }
    let target = base_dir.join(format!("{id}{SNAPSHOT_SUFFIX}"));
    match fs::remove_file(&target) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(format!("删除恢复快照失败：{}。", describe_io(&err))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::OpenOptions;
    use std::time::UNIX_EPOCH;

    struct TempDir {
        path: PathBuf,
    }

    impl TempDir {
        fn new(tag: &str) -> Self {
            let nanos = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            let path = std::env::temp_dir().join(format!(
                "lullquill-recovery-test-{}-{tag}-{nanos}",
                std::process::id()
            ));
            fs::create_dir_all(&path).expect("创建测试临时目录失败");
            Self { path }
        }

        fn recovery(&self) -> PathBuf {
            recovery_dir(&self.path)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }

    fn snapshot(id: &str, updated_at: i64, content: &str) -> RecoverySnapshot {
        RecoverySnapshot {
            id: id.to_string(),
            path: None,
            title: format!("草稿 {id}"),
            content: content.to_string(),
            updated_at,
        }
    }

    fn entry_names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn serialized_snapshot_uses_contract_field_names() {
        let value = serde_json::to_value(RecoverySnapshot {
            id: "doc_1".to_string(),
            path: Some("/docs/a.md".to_string()),
            title: "标题".to_string(),
            content: "# 正文\n".to_string(),
            updated_at: 1_700_000_000_123,
        })
        .unwrap();
        assert_eq!(
            value,
            serde_json::json!({
                "id": "doc_1",
                "path": "/docs/a.md",
                "title": "标题",
                "content": "# 正文\n",
                "updatedAt": 1_700_000_000_123_i64
            })
        );

        let untitled = serde_json::to_value(snapshot("u1", 5, "")).unwrap();
        assert!(untitled["path"].is_null(), "未命名草稿的 path 应为 null");
        assert_eq!(untitled["updatedAt"], 5);

        let parsed: RecoverySnapshot = serde_json::from_value(value).unwrap();
        assert_eq!(parsed.id, "doc_1");
        assert_eq!(parsed.path.as_deref(), Some("/docs/a.md"));
        assert_eq!(parsed.updated_at, 1_700_000_000_123);
    }

    #[test]
    fn id_validation_accepts_only_lowercase_safe_keys() {
        for valid in [
            "a",
            "z",
            "0",
            "9",
            "saved-doc_1",
            "550e8400-e29b-41d4-a716-446655440000",
            "tab-lx1a2b3c-0deadbee-1234abcd",
            &"x".repeat(MAX_ID_LEN),
        ] {
            assert!(is_valid_id(valid), "{valid:?} 应合法");
        }
        let too_long = "x".repeat(MAX_ID_LEN + 1);
        let too_long_upper = "X".repeat(MAX_ID_LEN + 1);
        for invalid in [
            "",
            "../escape",
            "a/b",
            "a\\b",
            "a.b",
            "a b",
            "a\0b",
            "中文",
            "id:1",
            "..",
            ".",
            // 大写 ASCII 会与对应小写 id 在大小写不敏感文件系统上映射到同一个文件。
            "A",
            "Z",
            "Doc",
            "DOC",
            "saved-AREA",
            "550E8400-E29B-41D4-A716-446655440000",
            "TAB-LX1A2B3C-0DEADBEE-1234ABCD",
            too_long.as_str(),
            too_long_upper.as_str(),
        ] {
            assert!(!is_valid_id(invalid), "{invalid:?} 应被拒绝");
        }
    }

    #[test]
    fn save_rejects_invalid_id_with_chinese_error_and_touches_nothing() {
        let dir = TempDir::new("invalid-id");
        let base = dir.recovery();
        for bad in ["../evil", "a/b", "", "a.b", "中文", "Doc", "DOC", "Saved-1"] {
            let err = save_snapshot(&base, &snapshot(bad, 1, "x")).unwrap_err();
            assert!(
                err.contains("编号无效") && err.contains("小写"),
                "实际错误：{err}"
            );
        }
        assert!(!base.exists(), "非法编号不应创建恢复目录或任何文件");
        assert!(dir.path.read_dir().unwrap().next().is_none());
    }

    #[test]
    fn recovery_dir_is_under_app_data_only() {
        let dir = TempDir::new("dir");
        let base = dir.recovery();
        assert_eq!(base, dir.path.join("recovery"));
        let mut draft = snapshot("saved_1", 42, "正文");
        draft.path = Some(dir.path.join("原文档.md").to_string_lossy().into_owned());
        draft.title = "原文档".to_string();
        save_snapshot(&base, &draft).unwrap();

        // 原文档路径所在位置不得被创建或修改：快照只落在 recovery/<id>.json。
        assert!(!dir.path.join("原文档.md").exists());
        assert_eq!(entry_names(&base), vec!["saved_1.json".to_string()]);
        assert_eq!(
            base,
            recovery_dir(&dir.path),
            "包装命令应解析到 app_data_dir/recovery"
        );
    }

    #[test]
    fn save_then_list_roundtrips_and_sorts_by_updated_at_descending() {
        let dir = TempDir::new("roundtrip");
        let base = dir.recovery();

        let mut older = snapshot("older", 100, "# 旧草稿\n\n- 第一条\n- 第二条\n");
        older.path = Some("/docs/older.md".to_string());
        older.title = "旧草稿 📄".to_string();
        let newest = snapshot("newest", 300, "最新 😀\r\n保留 CRLF 与 \0 NUL");
        let middle = snapshot("middle", 200, "");
        save_snapshot(&base, &older).unwrap();
        save_snapshot(&base, &newest).unwrap();
        save_snapshot(&base, &middle).unwrap();

        let listed = list_snapshots(&base).unwrap();
        assert_eq!(
            listed.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(),
            vec!["newest", "middle", "older"]
        );
        assert_eq!(listed[2], older, "字段与正文应原样往返");
        assert_eq!(listed[0], newest);
        assert_eq!(listed[1], middle);
        assert_eq!(
            entry_names(&base),
            vec!["middle.json", "newest.json", "older.json"]
        );
    }

    #[test]
    fn list_breaks_timestamp_ties_by_id_for_stable_order() {
        let dir = TempDir::new("ties");
        let base = dir.recovery();
        save_snapshot(&base, &snapshot("zeta", 500, "z")).unwrap();
        save_snapshot(&base, &snapshot("alpha", 500, "a")).unwrap();
        save_snapshot(&base, &snapshot("mid", 500, "m")).unwrap();
        save_snapshot(&base, &snapshot("later", 501, "l")).unwrap();

        let ids: Vec<String> = list_snapshots(&base)
            .unwrap()
            .into_iter()
            .map(|s| s.id)
            .collect();
        assert_eq!(ids, vec!["later", "alpha", "mid", "zeta"]);
    }

    #[test]
    fn list_missing_directory_is_empty_and_does_not_create_it() {
        let dir = TempDir::new("missing-list");
        let base = dir.recovery();
        assert_eq!(list_snapshots(&base).unwrap(), Vec::new());
        assert!(!base.exists());
    }

    #[test]
    fn save_atomically_overwrites_same_id_without_leaving_temp_files() {
        let dir = TempDir::new("overwrite");
        let base = dir.recovery();
        let old_content = "很长很长的旧内容\n".repeat(400);
        save_snapshot(&base, &snapshot("doc-1", 1, &old_content)).unwrap();
        assert_eq!(
            fs::read_to_string(base.join("doc-1.json")).unwrap(),
            serde_json::to_string(&snapshot("doc-1", 1, &old_content)).unwrap()
        );

        // 新内容更短且时间戳更新：替换后不能残留旧内容的任何字节。
        let new_snapshot = snapshot("doc-1", 2, "新");
        save_snapshot(&base, &new_snapshot).unwrap();

        assert_eq!(entry_names(&base), vec!["doc-1.json".to_string()]);
        assert_eq!(list_snapshots(&base).unwrap(), vec![new_snapshot]);
        let raw = fs::read_to_string(base.join("doc-1.json")).unwrap();
        assert!(!raw.contains("旧内容"));
    }

    #[test]
    fn corrupt_oversized_and_misnamed_files_are_skipped_without_failing_list() {
        let dir = TempDir::new("corrupt");
        let base = dir.recovery();
        let good = snapshot("good", 10, "有效草稿");
        save_snapshot(&base, &good).unwrap();

        fs::write(base.join("broken.json"), b"{ not json").unwrap();
        fs::write(base.join("empty.json"), b"").unwrap();
        fs::write(base.join("array.json"), b"[1,2,3]").unwrap();
        fs::write(base.join("trailing.json"), b"{\"id\":\"trailing\"} garbage").unwrap();
        // 内容缺少必需字段或字段类型错误。
        fs::write(
            base.join("missing.json"),
            br#"{"id":"missing","title":"t"}"#,
        )
        .unwrap();
        fs::write(
            base.join("wrongtype.json"),
            br#"{"id":"wrongtype","path":null,"title":"t","content":"c","updatedAt":"yesterday"}"#,
        )
        .unwrap();
        // 文件名含非法字符或被用作别名的文件应被跳过。
        fs::write(base.join("bad id.json"), b"{}").unwrap();
        fs::write(base.join("bad.id.json"), b"{}").unwrap();
        fs::write(base.join("notes.txt"), b"{}").unwrap();
        // 大写 id（即使文件内容自身完全有效）会被大小写不敏感文件系统误当成小写 id 的别名，必须忽略。
        fs::write(
            base.join("UPPER.json"),
            serde_json::to_vec(&snapshot("UPPER", 999, "大写编号")).unwrap(),
        )
        .unwrap();
        fs::write(
            base.join("Mixed.json"),
            serde_json::to_vec(&snapshot("Mixed", 999, "混合大小写")).unwrap(),
        )
        .unwrap();
        // 内容里的 id 与文件名不一致。
        fs::write(
            base.join("impostor.json"),
            serde_json::to_vec(&snapshot("other", 999, "冒名")).unwrap(),
        )
        .unwrap();
        // 同名目录不是普通文件，跳过。
        fs::create_dir(base.join("folder.json")).unwrap();

        let listed = list_snapshots(&base).unwrap();
        assert_eq!(listed, vec![good]);
    }

    #[test]
    fn oversized_snapshot_files_are_skipped_safely() {
        let dir = TempDir::new("oversized");
        let base = dir.recovery();
        let small = snapshot("small", 1, "x");
        save_snapshot(&base, &small).unwrap();
        let large = snapshot("large", 2, &"y".repeat(2_000));
        save_snapshot(&base, &large).unwrap();
        let small_len = fs::metadata(base.join("small.json")).unwrap().len() as usize;

        // 用较小的上限验证：上限内的 small 被读出，超过上限的 large 被跳过。
        let listed = list_snapshots_with_limit(&base, small_len).unwrap();
        assert_eq!(listed, vec![small]);

        // 元数据检查之后文件又变大（例如并发追加）也要被读取上限拦住。
        let mut file = OpenOptions::new()
            .append(true)
            .open(base.join("small.json"))
            .unwrap();
        std::io::Write::write_all(&mut file, b"                ").unwrap();
        drop(file);
        assert_eq!(
            list_snapshots_with_limit(&base, small_len).unwrap(),
            Vec::new()
        );

        // 默认上限下两份正常快照都可读回。
        assert_eq!(list_snapshots(&base).unwrap().len(), 2);
    }

    #[test]
    fn save_enforces_content_and_serialized_size_limits_without_writing() {
        let dir = TempDir::new("limits");
        let base = dir.recovery();

        let too_big_content = snapshot("big", 1, &"a".repeat(129));
        let err = save_snapshot_with_limits(&base, &too_big_content, 128, 10_000).unwrap_err();
        assert!(err.contains("内容过大"), "实际错误：{err}");
        assert!(!base.exists(), "超限时不应创建目录或文件");

        // 正文本身在上限内，但序列化后的快照超过文件上限：同样拒绝，保证可被读回。
        let serialized_too_big = snapshot("big", 1, &"\"".repeat(60));
        let err = save_snapshot_with_limits(&base, &serialized_too_big, 128, 100).unwrap_err();
        assert!(err.contains("快照数据过大"), "实际错误：{err}");
        assert!(!base.exists());

        let fits = snapshot("fits", 1, "ok");
        save_snapshot_with_limits(&base, &fits, 128, 10_000).unwrap();
        assert_eq!(
            list_snapshots_with_limit(&base, 10_000).unwrap(),
            vec![fits]
        );

        // 公共上限常量保持约定值：正文 50 MiB、快照文件 64 MiB。
        assert_eq!(MAX_CONTENT_BYTES, 50 * 1024 * 1024);
        assert_eq!(MAX_SNAPSHOT_BYTES, 64 * 1024 * 1024);
    }

    #[test]
    fn long_title_is_truncated_on_char_boundary_but_content_is_untouched() {
        let dir = TempDir::new("title");
        let base = dir.recovery();
        let long_title = "题".repeat(MAX_TITLE_CHARS + 30);
        let mut draft = snapshot("long-title", 7, "正文保持原样 🚀\n");
        draft.title = long_title;
        save_snapshot(&base, &draft).unwrap();

        let listed = list_snapshots(&base).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].title, "题".repeat(MAX_TITLE_CHARS));
        assert_eq!(listed[0].title.chars().count(), MAX_TITLE_CHARS);
        assert_eq!(listed[0].content, draft.content);

        // 恰好等于上限的标题不应被改动。
        let mut exact = snapshot("exact-title", 8, "c");
        exact.title = "a".repeat(MAX_TITLE_CHARS);
        save_snapshot(&base, &exact).unwrap();
        let listed = list_snapshots(&base).unwrap();
        assert_eq!(listed[0], exact);
    }

    #[test]
    fn delete_is_idempotent_and_validates_id() {
        let dir = TempDir::new("delete");
        let base = dir.recovery();
        save_snapshot(&base, &snapshot("keep", 1, "保留")).unwrap();
        save_snapshot(&base, &snapshot("drop", 2, "删除")).unwrap();

        delete_snapshot(&base, "drop").unwrap();
        assert!(!base.join("drop.json").exists());
        assert_eq!(entry_names(&base), vec!["keep.json".to_string()]);

        // 再次删除同一个 id、删除从未保存过的 id 都应成功（幂等）。
        delete_snapshot(&base, "drop").unwrap();
        delete_snapshot(&base, "never-existed").unwrap();
        assert_eq!(entry_names(&base), vec!["keep.json".to_string()]);

        for bad in ["../keep", "keep.json", "a/b", "", "a b", "KEEP", "Keep"] {
            let err = delete_snapshot(&base, bad).unwrap_err();
            assert!(err.contains("编号无效"), "{bad:?} 实际错误：{err}");
        }
        assert!(base.join("keep.json").exists(), "非法 id 不得删除任何文件");

        // 大写拼写不能删除或别名到小写快照（Windows / macOS 上二者本是同一个文件）。
        let dir_alias = TempDir::new("delete-alias");
        let alias_base = dir_alias.recovery();
        save_snapshot(&alias_base, &snapshot("doc", 1, "正文")).unwrap();
        let err = delete_snapshot(&alias_base, "DOC").unwrap_err();
        assert!(err.contains("小写"), "实际错误：{err}");
        assert_eq!(list_snapshots(&alias_base).unwrap().len(), 1);

        // 整个恢复目录不存在时删除也视为已删除。
        delete_snapshot(&dir.path.join("absent-recovery"), "whatever").unwrap();
    }

    #[test]
    fn stale_temp_files_are_cleaned_but_fresh_and_unrelated_files_are_kept() {
        let dir = TempDir::new("stale-temp");
        let base = dir.recovery();
        fs::create_dir_all(&base).unwrap();
        let stale = base.join(".lullquill-4242-0-1.tmp");
        let fresh = base.join(".lullquill-4242-1-2.tmp");
        let unrelated = base.join(".notes.tmp");
        let other_tmp_name = base.join("draft.tmp");
        for path in [&stale, &fresh, &unrelated, &other_tmp_name] {
            fs::write(path, b"partial").unwrap();
        }
        let old_time = SystemTime::now() - Duration::from_secs(3600);
        for path in [&stale, &other_tmp_name] {
            let file = OpenOptions::new().write(true).open(path).unwrap();
            file.set_modified(old_time).unwrap();
        }

        save_snapshot(&base, &snapshot("doc", 1, "正文")).unwrap();

        assert!(!stale.exists(), "过期的内部临时文件应在保存时被清理");
        assert!(fresh.exists(), "仍在有效期内的临时文件不能被误删");
        assert!(
            unrelated.exists() && other_tmp_name.exists(),
            "只清理本模块命名的过期临时文件，不碰其它文件"
        );

        // 列表读取也会尽力清理过期临时文件。
        let stale_for_list = base.join(".lullquill-4242-2-3.tmp");
        fs::write(&stale_for_list, b"partial").unwrap();
        OpenOptions::new()
            .write(true)
            .open(&stale_for_list)
            .unwrap()
            .set_modified(old_time)
            .unwrap();
        let listed = list_snapshots(&base).unwrap();
        assert_eq!(listed.len(), 1);
        assert!(!stale_for_list.exists());
    }
}
