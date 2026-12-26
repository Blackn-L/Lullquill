//! 外部修改检测与带校验的 Markdown 保存（纯逻辑，不依赖 Tauri，可直接单测）。
//!
//! - [`file_stamp`]：读取文件原始字节计算确定性内容指纹，并附带大小与修改时间，供前端记录基线；
//! - [`write_markdown_checked`]：在同一个阻塞调用里完成「读取当前指纹 → 判定是否允许写入 →
//!   原子落盘」，并在进程内按最终目标路径持锁串行化，消除拆分多次 IPC 以及本进程并发调用在检查
//!   与写入之间的 TOCTOU 窗口；其它进程在读取指纹之后、提交替换之前直接改写目标文件的竞态仍
//!   无法完全避免（普通文件没有通用原子 compare-and-swap，详见函数文档的“残余竞态”说明）。
//!
//! 路径语义与 [`fs_ops::write_markdown`] 完全一致：无扩展名自动补 `.md`，词法绝对化，
//! 原子替换沿用同一套实现（Windows 只读目标、目录目标、被占用等错误保持原有中文说明）。

use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::{fs_ops, path_lock};

/// 文件当前状态快照。JSON 字段：`path` / `exists` / `fingerprint` / `size` / `modifiedMs`。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileStamp {
    /// 词法规范化后的最终绝对路径（与带校验保存写入的目标一致）。
    pub path: String,
    /// 文件是否存在。
    pub exists: bool,
    /// 原始字节的 FNV-1a 64 位指纹（16 位小写十六进制）；文件不存在时为 `None`。
    pub fingerprint: Option<String>,
    /// 文件字节数；文件不存在时为 `None`。
    pub size: Option<u64>,
    /// 最后修改时间（Unix 毫秒）；文件不存在或时间不可用时为 `None`。
    pub modified_ms: Option<i64>,
}

/// 带校验保存的结果。
///
/// 序列化为内部标签枚举：
/// - `{ "status": "written", "path": "...", "fingerprint": "..." }`
/// - `{ "status": "conflict", "current": { FileStamp } }`
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum WriteOutcome {
    /// 已成功原子写入；`path` 是最终绝对路径，`fingerprint` 是本次写入内容的新指纹（可直接作为下次基线）。
    Written { path: String, fingerprint: String },
    /// 磁盘现状与调用方预期不一致，未写入任何字节；`current` 是当前真实状态，交给前端决定是否强制覆盖。
    Conflict { current: FileStamp },
}

/// 计算任意字节的 FNV-1a 64 位指纹，输出固定 16 位小写十六进制字符串。
///
/// 偏移基数 `0xcbf29ce484222325`，素数 `0x100000001b3`；逐字节异或后做 64 位回绕乘法。
/// 只依赖标准库算术，跨平台、跨进程结果一致；不读取时间戳，因此仅触摸文件（内容不变）不会改变指纹。
pub fn fingerprint_bytes(bytes: &[u8]) -> String {
    const OFFSET_BASIS: u64 = 0xcbf2_9ce4_8422_2325;
    const PRIME: u64 = 0x0000_0100_0000_01b3;
    let mut hash = OFFSET_BASIS;
    for &byte in bytes {
        hash ^= u64::from(byte);
        hash = hash.wrapping_mul(PRIME);
    }
    format!("{hash:016x}")
}

fn missing_stamp(absolute: &Path) -> FileStamp {
    FileStamp {
        path: absolute.to_string_lossy().into_owned(),
        exists: false,
        fingerprint: None,
        size: None,
        modified_ms: None,
    }
}

/// 读取已解析绝对路径的当前状态。仅 `NotFound` 视为“不存在”，其它错误返回中文说明。
fn read_stamp(absolute: &Path) -> Result<FileStamp, String> {
    let mut file = match fs::File::open(absolute) {
        Ok(file) => file,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(missing_stamp(absolute)),
        Err(err) => return Err(fs_ops::map_read_error(absolute, &err)),
    };
    let metadata = file
        .metadata()
        .map_err(|err| fs_ops::map_read_error(absolute, &err))?;
    if !metadata.is_file() {
        return Err(format!(
            "无法读取“{}”的文件状态：它不是普通文件。",
            absolute.display()
        ));
    }
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes)
        .map_err(|err| fs_ops::map_read_error(absolute, &err))?;
    Ok(FileStamp {
        path: absolute.to_string_lossy().into_owned(),
        exists: true,
        fingerprint: Some(fingerprint_bytes(&bytes)),
        size: Some(bytes.len() as u64),
        modified_ms: fs_ops::modified_ms(&metadata),
    })
}

/// 读取文件状态基线。路径按与保存相同的规则补全 `.md` 并词法绝对化；
/// 文件不存在返回 `exists: false` 且指纹/大小/时间为 `None`，目录与其它 IO 错误返回中文错误。
pub fn file_stamp(path: &Path) -> Result<FileStamp, String> {
    let absolute = fs_ops::resolve_markdown_final_path(path, "读取文件状态")?;
    match fs::metadata(&absolute) {
        Ok(metadata) if metadata.is_dir() => Err(format!(
            "无法读取“{}”的文件状态：这是一个文件夹，不是文件。",
            absolute.display()
        )),
        _ => read_stamp(&absolute),
    }
}

/// 统一锁键写法：Windows/macOS 文件系统可能大小写不敏感，统一转小写避免同一目标被不同大小写拼写
/// 映射到两把不同的锁（macOS 上即使卷区分大小写，保守地多串行化也不影响正确性）。
fn normalize_lock_key(path: &Path) -> PathBuf {
    #[cfg(any(windows, target_os = "macos"))]
    {
        PathBuf::from(path.to_string_lossy().to_lowercase())
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        path.to_path_buf()
    }
}

/// 计算“最终会被替换的目录项”的进程级锁键。
///
/// - 目标已存在：`canonicalize` 会跟随符号链接解析到真实文件，因此通过链接保存与直接保存真实路径
///   使用同一把锁；
/// - 目标尚不存在：规范化其父目录后拼上文件名，同一目录下的同一新文件名使用同一把锁；
/// - 极端情况下无法规范化父目录则退回词法绝对路径（仍会做平台大小写归一化）。
pub(crate) fn target_lock_key(absolute: &Path) -> PathBuf {
    if let Ok(canonical) = fs::canonicalize(absolute) {
        return normalize_lock_key(&canonical);
    }
    if let (Some(parent), Some(file_name)) = (absolute.parent(), absolute.file_name()) {
        if let Ok(canonical_parent) = fs::canonicalize(parent) {
            return normalize_lock_key(&canonical_parent.join(file_name));
        }
    }
    normalize_lock_key(absolute)
}

/// 带外部修改校验的原子保存。整个检查与写入在本函数内同步完成，调用方只需把它放进一个阻塞任务。
///
/// 判定规则（`expected` 为调用方上次记录的指纹）：
/// - 目标不存在：仅当 `expected` 为 `None` 时创建新文件；`expected` 为 `Some`（文件被外部删除）
///   一律返回 `Conflict { current: exists:false }`，即使 `overwrite = true` 也不擅自重建；
/// - 目标存在且 `overwrite = true`：显式强制覆盖，忽略指纹差异与 `expected`；
/// - 目标存在且 `overwrite = false`：仅当 `expected == Some(当前指纹)` 时写入，否则（包括
///   `expected = None` 但文件已存在）返回 `Conflict`。
///
/// 并发语义：检查、判定、写入、改名全程持有按最终目标目录项索引的进程级互斥锁
/// （[`target_lock_key`]），因此本进程内两个并发调用即使拿着同一个期望指纹，也只有一个能写入，
/// 另一个必然看到新指纹并返回 `Conflict`；不同目标之间互不阻塞。
///
/// 残余竞态：其它进程在本进程「读取指纹」与「提交替换」之间直接改写目标文件时，标准库没有对普通
/// 文件的原子 compare-and-swap，无法做到严格线性化；本函数做到的是进程内严格串行 + 原子替换
/// 不产生半截文件，外部进程的写入仍可能被本次成功保存覆盖（或反之）。这是尽力而为的边界。
///
/// 允许写入时复用 [`fs_ops`] 的原子替换：目标为目录、Windows 只读文件、被占用或其它 IO 错误
/// 都会返回中文错误且不改动原文件。写入成功后返回的指纹直接由本次写入的 UTF-8 字节计算。
pub fn write_markdown_checked(
    path: &Path,
    content: &str,
    expected_fingerprint: Option<&str>,
    overwrite: bool,
) -> Result<WriteOutcome, String> {
    let absolute = fs_ops::resolve_save_path(path)?;

    // 目录不是可比较的“文件状态”，保持与普通保存一致的中文错误。
    match fs::metadata(&absolute) {
        Ok(metadata) if metadata.is_dir() => {
            return Err(format!(
                "无法保存“{}”：目标路径是一个文件夹。",
                absolute.display()
            ));
        }
        _ => {}
    }

    let lock_key = target_lock_key(&absolute);
    path_lock::with_path_lock(&lock_key, || {
        let current = read_stamp(&absolute)?;
        let may_write = if current.exists {
            overwrite
                || matches!(
                    (expected_fingerprint, current.fingerprint.as_deref()),
                    (Some(expected), Some(actual)) if expected == actual
                )
        } else {
            expected_fingerprint.is_none()
        };

        if !may_write {
            return Ok(WriteOutcome::Conflict { current });
        }

        if current.exists {
            fs_ops::write_markdown_to_absolute(&absolute, content)?;
        } else if !fs_ops::create_markdown_if_absent(&absolute, content)? {
            return Ok(WriteOutcome::Conflict {
                current: read_stamp(&absolute)?,
            });
        }
        Ok(WriteOutcome::Written {
            path: absolute.to_string_lossy().into_owned(),
            fingerprint: fingerprint_bytes(content.as_bytes()),
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::OpenOptions;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{Duration, SystemTime};

    static NEXT_ID: AtomicU64 = AtomicU64::new(0);

    struct TempDir {
        path: PathBuf,
    }

    impl TempDir {
        fn new(tag: &str) -> Self {
            let id = NEXT_ID.fetch_add(1, Ordering::SeqCst);
            let path = std::env::temp_dir().join(format!(
                "lullquill-stamp-test-{}-{tag}-{id}",
                std::process::id()
            ));
            fs::create_dir_all(&path).expect("创建测试临时目录失败");
            Self { path }
        }

        fn join(&self, name: &str) -> PathBuf {
            self.path.join(name)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.path);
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

    fn assert_no_temp_files(dir: &Path) {
        let leftovers: Vec<String> = entry_names(dir)
            .into_iter()
            .filter(|name| name.starts_with(".lullquill-") || name.ends_with(".tmp"))
            .collect();
        assert!(leftovers.is_empty(), "不应残留临时文件：{leftovers:?}");
    }

    fn assert_written(outcome: WriteOutcome) -> (String, String) {
        match outcome {
            WriteOutcome::Written { path, fingerprint } => (path, fingerprint),
            other => panic!("应返回 written，实际：{other:?}"),
        }
    }

    fn assert_conflict(outcome: WriteOutcome) -> FileStamp {
        match outcome {
            WriteOutcome::Conflict { current } => current,
            other => panic!("应返回 conflict，实际：{other:?}"),
        }
    }

    // ---------- 指纹 ----------

    #[test]
    fn fingerprint_matches_standard_fnv1a_64_vectors() {
        // FNV-1a 64 位公开测试向量。
        assert_eq!(fingerprint_bytes(b""), "cbf29ce484222325");
        assert_eq!(fingerprint_bytes(b"a"), "af63dc4c8601ec8c");
        assert_eq!(fingerprint_bytes(b"foobar"), "85944171f73967e8");
    }

    #[test]
    fn fingerprint_is_deterministic_hex_and_changes_with_any_byte() {
        let hash = fingerprint_bytes(b"# title\nbody\n");
        assert_eq!(hash.len(), 16);
        assert!(hash
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)));
        assert_eq!(hash, fingerprint_bytes(b"# title\nbody\n"));
        // 等长的不同内容必须得到不同指纹。
        assert_ne!(fingerprint_bytes(b"abc"), fingerprint_bytes(b"abd"));
        // 位置敏感：交换字节顺序会改变结果。
        assert_ne!(fingerprint_bytes(b"ab"), fingerprint_bytes(b"ba"));
        // 按原始字节计算，二进制 / 非 UTF-8 字节同样可用。
        let binary = [0x00_u8, 0xff, 0xfe, 0x0d, 0x0a, 0x89];
        assert_eq!(fingerprint_bytes(&binary), fingerprint_bytes(&binary));
        assert_ne!(fingerprint_bytes(&binary), fingerprint_bytes(&binary[..5]));
    }

    // ---------- 文件状态 ----------

    #[test]
    fn missing_file_stamp_reports_not_exists_with_all_none() {
        let dir = TempDir::new("missing");
        let target = dir.join("missing.md");
        let stamp = file_stamp(&target).unwrap();
        assert_eq!(
            stamp,
            FileStamp {
                path: target.to_string_lossy().into_owned(),
                exists: false,
                fingerprint: None,
                size: None,
                modified_ms: None,
            }
        );
        assert!(!target.exists());
    }

    #[test]
    fn file_stamp_resolves_extensionless_path_like_save() {
        let dir = TempDir::new("stamp-ext");
        let stamp = file_stamp(&dir.join("新笔记")).unwrap();
        assert_eq!(
            Path::new(&stamp.path),
            dir.join("新笔记.md").as_path(),
            "应与保存一致地补全 .md 并返回最终绝对路径"
        );
        assert!(!stamp.exists);
        assert!(Path::new(&stamp.path).is_absolute());

        // 真正写盘后，通过补全后的路径可以读到同一个文件。
        let created = fs_ops::write_markdown(&dir.join("新笔记"), "# 新文档\n").unwrap();
        assert_eq!(created, stamp.path);
        let after = file_stamp(&dir.join("新笔记")).unwrap();
        assert!(after.exists);
        assert_eq!(after.path, created);
    }

    #[test]
    fn existing_file_stamp_hashes_raw_bytes_and_reports_size_and_mtime() {
        let dir = TempDir::new("existing");
        let target = dir.join("raw.md");
        // 故意写入不是合法 UTF-8 的原始字节：指纹基于磁盘原始字节，而不是解码后的文本。
        let bytes = [b'#', b' ', 0xff, 0xfe, 0x00, b'\r', b'\n', b'a'];
        fs::write(&target, bytes).unwrap();

        let stamp = file_stamp(&target).unwrap();
        assert!(stamp.exists);
        assert_eq!(stamp.path, target.to_string_lossy());
        assert_eq!(
            stamp.fingerprint.as_deref(),
            Some(fingerprint_bytes(&bytes).as_str())
        );
        assert_eq!(stamp.size, Some(bytes.len() as u64));
        let modified_ms = stamp.modified_ms.expect("存在的文件应有修改时间");
        assert!(modified_ms > 0, "修改时间应为正的 Unix 毫秒：{modified_ms}");

        // 等长改写：大小不变，但指纹必须变化（只相信内容，不依赖 mtime 精度）。
        let same_len = [b'#', b' ', 0xff, 0xfe, 0x00, b'\r', b'\n', b'b'];
        fs::write(&target, same_len).unwrap();
        let changed = file_stamp(&target).unwrap();
        assert_eq!(changed.size, stamp.size);
        assert_eq!(
            changed.fingerprint.as_deref(),
            Some(fingerprint_bytes(&same_len).as_str())
        );
        assert_ne!(changed.fingerprint, stamp.fingerprint);
    }

    #[test]
    fn empty_existing_file_is_distinct_from_missing_file() {
        let dir = TempDir::new("empty");
        let target = dir.join("empty.md");
        fs::write(&target, b"").unwrap();
        let stamp = file_stamp(&target).unwrap();
        assert!(stamp.exists);
        assert_eq!(stamp.size, Some(0));
        assert_eq!(stamp.fingerprint.as_deref(), Some("cbf29ce484222325"));
        assert!(stamp.modified_ms.is_some());
    }

    #[test]
    fn file_stamp_rejects_directories_and_empty_paths_with_chinese_errors() {
        let dir = TempDir::new("bad-input");
        // 带 `.md` 扩展名的目录不会被补全成别的名字，能直接命中“目标是文件夹”。
        let folder = dir.join("folder.md");
        fs::create_dir(&folder).unwrap();
        let err = file_stamp(&folder).unwrap_err();
        assert!(err.contains("文件夹"), "实际错误：{err}");
        assert!(
            err.contains(&folder.to_string_lossy().to_string()),
            "实际错误：{err}"
        );

        // 不带扩展名的目录路径会像保存一样补全 `.md`：补全后的文件不存在，因此报告“不存在”而不是误报目录。
        let missing = file_stamp(&dir.path).unwrap();
        assert!(!missing.exists);
        assert!(missing.path.ends_with(".md"));

        for raw in ["", "   "] {
            let err = file_stamp(Path::new(raw)).unwrap_err();
            assert!(err.contains("路径为空"), "实际错误：{err}");
        }
        let err = file_stamp(Path::new("bad\0name.md")).unwrap_err();
        assert!(err.contains("无效字符"), "实际错误：{err}");
    }

    #[test]
    fn file_stamp_serializes_camel_case_fields() {
        let stamp = FileStamp {
            path: "/docs/a.md".to_string(),
            exists: true,
            fingerprint: Some("0123456789abcdef".to_string()),
            size: Some(12),
            modified_ms: Some(1_700_000_000_000),
        };
        let value = serde_json::to_value(&stamp).unwrap();
        assert_eq!(
            value,
            serde_json::json!({
                "path": "/docs/a.md",
                "exists": true,
                "fingerprint": "0123456789abcdef",
                "size": 12,
                "modifiedMs": 1_700_000_000_000_i64
            })
        );
    }

    #[test]
    fn opening_markdown_uses_the_bytes_read_as_its_checked_save_baseline() {
        let dir = TempDir::new("read-baseline");
        let target = dir.join("source.md");
        let bytes = b"\xef\xbb\xbfhello\r\n";
        fs::write(&target, bytes).unwrap();
        let loaded = serde_json::to_value(fs_ops::read_markdown(&target).unwrap()).unwrap();
        fs::write(&target, "external").unwrap();
        assert_eq!(loaded["content"], "hello\n");
        assert_eq!(loaded["fingerprint"], fingerprint_bytes(bytes));
        assert!(loaded["modifiedMs"].is_i64());
        let expected = loaded["fingerprint"].as_str();
        assert_conflict(write_markdown_checked(&target, "edited", expected, false).unwrap());
        assert_eq!(fs::read_to_string(&target).unwrap(), "external");
    }

    // ---------- 带校验保存 ----------

    #[test]
    fn checked_write_outcome_json_shapes_are_tagged_camel_case() {
        let written = WriteOutcome::Written {
            path: "/docs/a.md".to_string(),
            fingerprint: "abcdef0123456789".to_string(),
        };
        assert_eq!(
            serde_json::to_value(&written).unwrap(),
            serde_json::json!({
                "status": "written",
                "path": "/docs/a.md",
                "fingerprint": "abcdef0123456789"
            })
        );

        let conflict = WriteOutcome::Conflict {
            current: FileStamp {
                path: "/docs/a.md".to_string(),
                exists: false,
                fingerprint: None,
                size: None,
                modified_ms: None,
            },
        };
        assert_eq!(
            serde_json::to_value(&conflict).unwrap(),
            serde_json::json!({
                "status": "conflict",
                "current": {
                    "path": "/docs/a.md",
                    "exists": false,
                    "fingerprint": null,
                    "size": null,
                    "modifiedMs": null
                }
            })
        );
    }

    #[test]
    fn checked_write_creates_new_file_when_missing_and_expected_none() {
        let dir = TempDir::new("new-file");
        let target = dir.join("新笔记");
        let content = "# 新文档\n\nUTF-8 正文：你好，🌍\n";

        let (path, fingerprint) =
            assert_written(write_markdown_checked(&target, content, None, false).unwrap());

        let final_path = dir.join("新笔记.md");
        assert_eq!(Path::new(&path), final_path.as_path());
        assert_eq!(fingerprint, fingerprint_bytes(content.as_bytes()));
        assert_eq!(fs::read(&final_path).unwrap(), content.as_bytes());
        assert!(!target.exists(), "不应创建无扩展名的目标文件");
        assert_eq!(entry_names(&dir.path), vec!["新笔记.md".to_string()]);
        assert_no_temp_files(&dir.path);

        // 返回值可直接作为下一次基线。
        let stamp = file_stamp(Path::new(&path)).unwrap();
        assert_eq!(stamp.fingerprint, Some(fingerprint));
        assert_eq!(stamp.size, Some(content.len() as u64));
    }

    #[test]
    fn checked_write_new_file_with_overwrite_true_when_missing_is_allowed() {
        let dir = TempDir::new("new-overwrite-flag");
        let target = dir.join("fresh.md");
        let (path, fingerprint) =
            assert_written(write_markdown_checked(&target, "首次创建", None, true).unwrap());
        assert_eq!(Path::new(&path), target.as_path());
        assert_eq!(fs::read_to_string(&target).unwrap(), "首次创建");
        assert_eq!(fingerprint, fingerprint_bytes("首次创建".as_bytes()));
    }

    #[test]
    fn checked_write_updates_when_expected_matches_then_new_baseline_matches() {
        let dir = TempDir::new("update");
        let target = dir.join("doc.md");
        fs::write(&target, "旧内容旧内容旧内容").unwrap();
        let baseline = file_stamp(&target).unwrap();

        let v2 = "# 第二版\n\n更长的内容……\n";
        let (path, fingerprint) = assert_written(
            write_markdown_checked(&target, v2, baseline.fingerprint.as_deref(), false).unwrap(),
        );
        assert_eq!(Path::new(&path), target.as_path());
        assert_eq!(fs::read_to_string(&target).unwrap(), v2);
        assert_eq!(entry_names(&dir.path), vec!["doc.md".to_string()]);
        assert_no_temp_files(&dir.path);

        let after = file_stamp(&target).unwrap();
        assert_eq!(after.fingerprint.as_deref(), Some(fingerprint.as_str()));
        assert_ne!(after.fingerprint, baseline.fingerprint);
        assert_eq!(after.size, Some(v2.len() as u64));

        // 用旧基线再次保存必须冲突，且不覆盖第二版。
        let stale = assert_conflict(
            write_markdown_checked(&target, "不应写入", baseline.fingerprint.as_deref(), false)
                .unwrap(),
        );
        assert_eq!(stale, after);
        assert_eq!(fs::read_to_string(&target).unwrap(), v2);

        // 用新基线（返回值）继续保存成功。
        let v3 = "第三版";
        let (_, fp3) =
            assert_written(write_markdown_checked(&target, v3, Some(&fingerprint), false).unwrap());
        assert_eq!(fp3, fingerprint_bytes(v3.as_bytes()));
        assert_eq!(fs::read_to_string(&target).unwrap(), v3);
    }

    #[test]
    fn checked_write_allows_saving_identical_content_with_matching_fingerprint() {
        let dir = TempDir::new("same-content");
        let target = dir.join("doc.md");
        fs::write(&target, "内容不变").unwrap();
        let baseline = file_stamp(&target).unwrap();
        let (_, fingerprint) = assert_written(
            write_markdown_checked(&target, "内容不变", baseline.fingerprint.as_deref(), false)
                .unwrap(),
        );
        assert_eq!(Some(fingerprint), baseline.fingerprint);
        assert_eq!(fs::read_to_string(&target).unwrap(), "内容不变");
        assert_no_temp_files(&dir.path);
    }

    #[test]
    fn checked_write_conflicts_when_file_changed_externally_and_preserves_disk() {
        let dir = TempDir::new("external-change");
        let target = dir.join("doc.md");
        fs::write(&target, "编辑器基线内容").unwrap();
        let baseline = file_stamp(&target).unwrap();

        // 模拟另一个程序改写文件（长度也可以不同）。
        let external = "其他程序写入的新内容，比原来更长\n";
        fs::write(&target, external).unwrap();
        let actual = file_stamp(&target).unwrap();
        assert_ne!(actual.fingerprint, baseline.fingerprint);

        let current = assert_conflict(
            write_markdown_checked(
                &target,
                "编辑器想保存的内容",
                baseline.fingerprint.as_deref(),
                false,
            )
            .unwrap(),
        );
        assert_eq!(current, actual, "冲突结果应完整返回当前真实状态");
        assert!(current.exists);
        assert_eq!(current.path, target.to_string_lossy());
        assert_eq!(current.size, Some(external.len() as u64));
        assert!(current.modified_ms.is_some());
        assert_eq!(
            fs::read_to_string(&target).unwrap(),
            external,
            "冲突时绝不能改动磁盘内容"
        );
        assert_no_temp_files(&dir.path);

        // 冲突后使用返回的 current.fingerprint 作为新基线即可正常保存。
        let (_, fingerprint) = assert_written(
            write_markdown_checked(
                &target,
                "确认合并后的内容",
                current.fingerprint.as_deref(),
                false,
            )
            .unwrap(),
        );
        assert_eq!(
            fingerprint,
            fingerprint_bytes("确认合并后的内容".as_bytes())
        );
        assert_eq!(fs::read_to_string(&target).unwrap(), "确认合并后的内容");
    }

    #[test]
    fn checked_write_conflicts_for_unexpected_existing_file_and_unknown_expected_value() {
        let dir = TempDir::new("unexpected");
        let target = dir.join("exists.md");
        fs::write(&target, "已有内容").unwrap();
        let actual = file_stamp(&target).unwrap();

        // 调用方以为是新文件（expected = None），但磁盘上已存在同名文件。
        let current =
            assert_conflict(write_markdown_checked(&target, "覆盖", None, false).unwrap());
        assert_eq!(current, actual);
        assert_eq!(fs::read_to_string(&target).unwrap(), "已有内容");

        // 任意不匹配的期望值（包括伪造的、空的、大小写不同的十六进制）都是冲突。
        for bogus in ["", "not-a-fingerprint", "0000000000000000"] {
            if actual.fingerprint.as_deref() == Some(bogus) {
                continue;
            }
            let current = assert_conflict(
                write_markdown_checked(&target, "覆盖", Some(bogus), false).unwrap(),
            );
            assert_eq!(current, actual);
            assert_eq!(fs::read_to_string(&target).unwrap(), "已有内容");
        }
        let upper = actual.fingerprint.as_ref().unwrap().to_ascii_uppercase();
        assert_ne!(Some(upper.as_str()), actual.fingerprint.as_deref());
        assert_conflict(write_markdown_checked(&target, "覆盖", Some(&upper), false).unwrap());
        assert_eq!(fs::read_to_string(&target).unwrap(), "已有内容");
        assert_no_temp_files(&dir.path);
    }

    #[test]
    fn checked_write_conflicts_when_expected_but_file_was_deleted_externally() {
        let dir = TempDir::new("deleted");
        let target = dir.join("gone.md");
        fs::write(&target, "内容").unwrap();
        let baseline = file_stamp(&target).unwrap();
        fs::remove_file(&target).unwrap();

        // 即使 overwrite = true，只要调用方还拿着旧基线（说明它不知道文件已被删除），也只能报告冲突。
        for overwrite in [false, true] {
            let current = assert_conflict(
                write_markdown_checked(
                    &target,
                    "不应擅自重建",
                    baseline.fingerprint.as_deref(),
                    overwrite,
                )
                .unwrap(),
            );
            assert_eq!(
                current,
                FileStamp {
                    path: target.to_string_lossy().into_owned(),
                    exists: false,
                    fingerprint: None,
                    size: None,
                    modified_ms: None,
                }
            );
            assert!(!target.exists(), "冲突时不应创建文件");
        }
        assert_eq!(entry_names(&dir.path), Vec::<String>::new());
        assert_no_temp_files(&dir.path);

        // 前端确认后以 expected = None 重新保存即可创建新文件。
        let (_, fingerprint) =
            assert_written(write_markdown_checked(&target, "重新创建", None, false).unwrap());
        assert_eq!(fingerprint, fingerprint_bytes("重新创建".as_bytes()));
        assert_eq!(fs::read_to_string(&target).unwrap(), "重新创建");
    }

    #[test]
    fn checked_write_overwrite_true_explicitly_forces_write_and_returns_new_baseline() {
        let dir = TempDir::new("force");
        let target = dir.join("doc.md");
        fs::write(&target, "外部修改后的内容").unwrap();
        let disk = file_stamp(&target).unwrap();

        // 即使 expected 是旧的/错误的，overwrite = true 也强制覆盖。
        let (path, fingerprint) = assert_written(
            write_markdown_checked(&target, "用户确认覆盖", Some("stale-fingerprint"), true)
                .unwrap(),
        );
        assert_eq!(Path::new(&path), target.as_path());
        assert_eq!(fs::read_to_string(&target).unwrap(), "用户确认覆盖");
        assert_eq!(fingerprint, fingerprint_bytes("用户确认覆盖".as_bytes()));
        assert_eq!(
            file_stamp(&target).unwrap().fingerprint.as_deref(),
            Some(fingerprint.as_str())
        );
        assert_no_temp_files(&dir.path);
        let _ = disk;

        // overwrite = true 且 expected = None、文件已存在：同样显式覆盖。
        fs::write(&target, "又被外部改了").unwrap();
        let (_, fp2) =
            assert_written(write_markdown_checked(&target, "强制保存二", None, true).unwrap());
        assert_eq!(fs::read_to_string(&target).unwrap(), "强制保存二");
        assert_eq!(fp2, fingerprint_bytes("强制保存二".as_bytes()));
        assert_no_temp_files(&dir.path);
    }

    #[test]
    fn checked_write_rejects_directory_targets_and_missing_parent_without_side_effects() {
        let dir = TempDir::new("dir-target");
        let folder = dir.join("folder.md");
        fs::create_dir(&folder).unwrap();
        fs::write(folder.join("keep.txt"), "保留").unwrap();

        for overwrite in [false, true] {
            let err = write_markdown_checked(&folder, "不应写入", None, overwrite).unwrap_err();
            assert!(err.contains("文件夹"), "实际错误：{err}");
            assert!(err.contains("folder.md"), "实际错误：{err}");
            assert!(folder.is_dir());
            assert_eq!(fs::read_to_string(folder.join("keep.txt")).unwrap(), "保留");
        }
        assert_eq!(entry_names(&dir.path), vec!["folder.md".to_string()]);
        assert_no_temp_files(&dir.path);

        let missing_parent = dir.join("不存在").join("notes.md");
        let err = write_markdown_checked(&missing_parent, "x", None, true).unwrap_err();
        assert!(err.contains("目标文件夹不存在"), "实际错误：{err}");
        assert!(!dir.join("不存在").exists(), "不应自动创建目录");
        assert_no_temp_files(&dir.path);

        for raw in ["", "   "] {
            let err = write_markdown_checked(Path::new(raw), "x", None, false).unwrap_err();
            assert!(err.contains("路径为空"), "实际错误：{err}");
        }
        let err = write_markdown_checked(&dir.join("trailing/"), "x", None, false).unwrap_err();
        assert!(err.contains("缺少文件名"), "实际错误：{err}");
    }

    #[cfg(windows)]
    #[test]
    fn checked_write_rejects_read_only_windows_target_and_preserves_original() {
        let dir = TempDir::new("readonly");
        let target = dir.join("readonly.md");
        fs::write(&target, "只读原始内容").unwrap();
        let baseline = file_stamp(&target).unwrap();
        let original_permissions = fs::metadata(&target).unwrap().permissions();
        let mut readonly_permissions = original_permissions.clone();
        readonly_permissions.set_readonly(true);
        fs::set_permissions(&target, readonly_permissions).unwrap();

        let result =
            write_markdown_checked(&target, "新内容", baseline.fingerprint.as_deref(), false);

        // 先恢复权限，保证断言失败时 TempDir 也能清理。
        fs::set_permissions(&target, original_permissions).unwrap();

        let err = result.unwrap_err();
        assert!(err.contains("只读"), "实际错误：{err}");
        assert!(err.contains("readonly.md"), "实际错误：{err}");
        assert!(
            !err.contains(".lullquill-"),
            "错误里不应出现内部临时文件名：{err}"
        );
        assert_eq!(fs::read_to_string(&target).unwrap(), "只读原始内容");
        assert_eq!(entry_names(&dir.path), vec!["readonly.md".to_string()]);
        assert_no_temp_files(&dir.path);
    }

    #[cfg(windows)]
    #[test]
    fn checked_write_failure_after_fingerprint_check_preserves_original_and_cleans_temp() {
        use std::os::windows::fs::OpenOptionsExt;

        let dir = TempDir::new("atomic-failure");
        let target = dir.join("busy.md");
        fs::write(&target, "原始内容保持完整").unwrap();
        let baseline = file_stamp(&target).unwrap();

        // 允许其它读者打开（指纹检查可以完成），但拒绝删除/替换：rename 必然失败。
        let held = OpenOptions::new()
            .read(true)
            .share_mode(1) // FILE_SHARE_READ
            .open(&target)
            .unwrap();

        let result = write_markdown_checked(
            &target,
            "新内容不应落盘",
            baseline.fingerprint.as_deref(),
            false,
        );

        drop(held);

        let err = result.expect_err("目标被占用时原子替换应失败");
        assert!(err.contains("无法保存"), "实际错误：{err}");
        assert!(err.contains("busy.md"), "错误应指向用户目标路径：{err}");
        assert!(
            !err.contains(".lullquill-"),
            "错误里不应出现内部临时文件名：{err}"
        );
        assert_eq!(fs::read_to_string(&target).unwrap(), "原始内容保持完整");
        assert_eq!(entry_names(&dir.path), vec!["busy.md".to_string()]);
        assert_no_temp_files(&dir.path);
    }

    #[cfg(unix)]
    #[test]
    fn checked_write_preserves_unix_permissions_including_read_only_mode() {
        use std::os::unix::fs::PermissionsExt;

        let dir = TempDir::new("unix-perms");
        let target = dir.join("notes.md");
        fs::write(&target, "旧").unwrap();
        fs::set_permissions(&target, fs::Permissions::from_mode(0o640)).unwrap();
        let baseline = file_stamp(&target).unwrap();
        assert_written(
            write_markdown_checked(&target, "新内容", baseline.fingerprint.as_deref(), false)
                .unwrap(),
        );
        assert_eq!(fs::read_to_string(&target).unwrap(), "新内容");
        assert_eq!(
            fs::metadata(&target).unwrap().permissions().mode() & 0o777,
            0o640
        );
        assert_no_temp_files(&dir.path);

        // Unix 上目录可写即可原子替换只读文件，并保留其只读权限位（与 fs_ops 行为一致）。
        fs::set_permissions(&target, fs::Permissions::from_mode(0o444)).unwrap();
        let baseline = file_stamp(&target).unwrap();
        assert_written(
            write_markdown_checked(
                &target,
                "替换只读文件",
                baseline.fingerprint.as_deref(),
                false,
            )
            .unwrap(),
        );
        assert_eq!(fs::read_to_string(&target).unwrap(), "替换只读文件");
        assert_eq!(
            fs::metadata(&target).unwrap().permissions().mode() & 0o777,
            0o444
        );
        assert_no_temp_files(&dir.path);
    }

    #[test]
    fn checked_write_fingerprint_is_independent_of_mtime_changes() {
        let dir = TempDir::new("mtime");
        let target = dir.join("touched.md");
        fs::write(&target, "内容没变").unwrap();
        let baseline = file_stamp(&target).unwrap();

        // 仅修改时间变化（内容不变）：指纹相同，仍允许保存。
        let touched = SystemTime::now() + Duration::from_secs(5);
        let handle = OpenOptions::new().write(true).open(&target).unwrap();
        handle.set_modified(touched).unwrap();
        drop(handle);
        let after_touch = file_stamp(&target).unwrap();
        assert_eq!(after_touch.fingerprint, baseline.fingerprint);
        assert_written(
            write_markdown_checked(&target, "内容没变", baseline.fingerprint.as_deref(), false)
                .unwrap(),
        );
        assert_eq!(fs::read_to_string(&target).unwrap(), "内容没变");
    }

    #[test]
    fn concurrent_checked_writes_with_same_expected_only_one_is_written() {
        use std::sync::{Arc, Barrier};

        let dir = TempDir::new("concurrent-same");
        let target = dir.join("doc.md");
        fs::write(&target, "base content").unwrap();
        let baseline = file_stamp(&target).unwrap().fingerprint.unwrap();
        let barrier = Arc::new(Barrier::new(2));
        let mut handles = Vec::new();
        for writer in 0..2 {
            let path = target.clone();
            let expected = baseline.clone();
            let gate = Arc::clone(&barrier);
            handles.push(std::thread::spawn(move || {
                let content = format!("# writer {writer}\n\nconcurrent payload {writer}\n");
                gate.wait();
                write_markdown_checked(&path, &content, Some(expected.as_str()), false)
            }));
        }

        let mut written = Vec::new();
        let mut conflicts = Vec::new();
        for handle in handles {
            match handle.join().unwrap() {
                Ok(WriteOutcome::Written { path, fingerprint }) => {
                    written.push((path, fingerprint));
                }
                Ok(WriteOutcome::Conflict { current }) => conflicts.push(current),
                other => panic!("不应出现错误或意外结果：{other:?}"),
            }
        }

        assert_eq!(
            written.len(),
            1,
            "同一基线的并发保存必须恰好一个成功：written={written:?} conflicts={conflicts:?}"
        );
        assert_eq!(conflicts.len(), 1, "另一个并发保存必须是冲突而不是覆盖");
        let (path, fingerprint) = &written[0];
        assert!(path.ends_with("doc.md"), "实际路径：{path}");
        let on_disk = fs::read(&target).unwrap();
        assert_eq!(
            fingerprint_bytes(&on_disk),
            fingerprint.clone(),
            "赢家返回的指纹必须等于磁盘上的最终内容"
        );
        let after = file_stamp(&target).unwrap();
        assert_eq!(after.fingerprint.as_deref(), Some(fingerprint.as_str()));
        assert_eq!(
            conflicts[0], after,
            "冲突方返回的 current 应是赢家写入后的真实状态"
        );
        assert_ne!(after.fingerprint.as_deref(), Some(baseline.as_str()));
        assert_eq!(entry_names(&dir.path), vec!["doc.md".to_string()]);
        assert_no_temp_files(&dir.path);
    }

    #[test]
    fn concurrent_new_file_creations_only_create_once() {
        use std::sync::{Arc, Barrier};

        let dir = TempDir::new("concurrent-new");
        let target = dir.join("brand-new.md");
        let barrier = Arc::new(Barrier::new(2));
        let mut handles = Vec::new();
        for writer in 0..2 {
            let path = target.clone();
            let gate = Arc::clone(&barrier);
            handles.push(std::thread::spawn(move || {
                let content = format!("新建文档 writer {writer}");
                gate.wait();
                write_markdown_checked(&path, &content, None, false)
            }));
        }

        let mut written = Vec::new();
        let mut conflicts = Vec::new();
        for handle in handles {
            match handle.join().unwrap() {
                Ok(WriteOutcome::Written { path, fingerprint }) => {
                    written.push((path, fingerprint));
                }
                Ok(WriteOutcome::Conflict { current }) => conflicts.push(current),
                other => panic!("不应出现错误或意外结果：{other:?}"),
            }
        }
        assert_eq!(written.len(), 1, "并发新建同一路径只能有一个成功");
        assert_eq!(conflicts.len(), 1, "后到者应看到文件已存在并返回冲突");
        let final_bytes = fs::read(&target).unwrap();
        assert_eq!(
            fingerprint_bytes(&final_bytes),
            written[0].1,
            "磁盘内容必须是唯一赢家写入的内容"
        );
        assert!(conflicts[0].exists);
        assert_eq!(
            conflicts[0].fingerprint.as_deref(),
            Some(written[0].1.as_str())
        );
        assert_eq!(entry_names(&dir.path), vec!["brand-new.md".to_string()]);
        assert_no_temp_files(&dir.path);
    }

    #[test]
    fn target_lock_key_is_stable_for_missing_and_existing_spellings() {
        let dir = TempDir::new("lock-key");
        let missing = dir.join("future.md");
        assert_eq!(
            target_lock_key(&missing),
            target_lock_key(
                &dir.path
                    .join(".")
                    .join("future.md")
                    .parent()
                    .unwrap()
                    .join("future.md")
            ),
            "同一目标的词法变体应映射到同一个锁键"
        );
        fs::write(&missing, "x").unwrap();
        let key_existing = target_lock_key(&missing);
        let key_missing_before_creation =
            normalize_lock_key(&fs::canonicalize(&dir.path).unwrap().join("future.md"));
        assert_eq!(key_existing, key_missing_before_creation);
    }
}
