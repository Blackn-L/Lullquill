//! 保存覆盖前的 Markdown 正文。版本库独立于崩溃恢复，按路径摘要分组。
//! 只在原文件替换成功后发布版本；历史存储故障不能把成功的保存变成失败。

use std::collections::HashMap;
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::Manager;

use crate::{file_stamp, fs_ops};

const MAX_VERSION: u64 = 2 * 1024 * 1024;
const MAX_AGE: Duration = Duration::from_secs(30 * 24 * 3600);
const PER_FILE: Budget = Budget {
    count: 20,
    bytes: 12 * 1024 * 1024,
};
const GLOBAL: Budget = Budget {
    count: 200,
    bytes: 64 * 1024 * 1024,
};
const TEMP_PREFIX: &str = ".lq-version-";
static ROOT: OnceLock<PathBuf> = OnceLock::new();
static ACCESS: Mutex<()> = Mutex::new(());

pub fn init(app: &tauri::AppHandle) {
    if let Ok(dir) = app.path().app_local_data_dir() {
        let _ = ROOT.set(dir.join("versions"));
        // 即使本次运行没有保存，也清理过期内容。
        tauri::async_runtime::spawn_blocking(|| with_store(|root| scan(root).map(drop)));
    }
}

fn with_store<T>(task: impl FnOnce(&Path) -> io::Result<T>) -> io::Result<T> {
    let root = ROOT.get().ok_or(io::ErrorKind::NotFound)?;
    let _guard = ACCESS.lock().unwrap_or_else(|err| err.into_inner());
    task(root)
}

fn document_key(path: &Path) -> io::Result<String> {
    let text = path.to_str().ok_or(io::ErrorKind::InvalidInput)?;
    if !path.is_absolute() || text.contains('\0') {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    #[cfg(windows)]
    let text = text.replace('/', "\\").to_lowercase();
    // 文件名及索引不保存原始路径。正文仍是用户本机可读的纯文本。
    use std::fmt::Write;
    let mut key = String::with_capacity(64);
    for byte in Sha256::digest(text.as_bytes()) {
        write!(key, "{byte:02x}").unwrap();
    }
    Ok(key)
}

pub(crate) struct Previous {
    key: String,
    content: String,
}

fn read_limited(path: &Path) -> io::Result<Vec<u8>> {
    let metadata = fs::symlink_metadata(path)?;
    if !metadata.is_file() || metadata.len() > MAX_VERSION {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    fs::File::open(path)?
        .take(MAX_VERSION + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_VERSION {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(bytes)
}

fn previous(absolute: &Path, target: &Path, next: &str) -> Option<Previous> {
    let bytes = read_limited(target).ok()?;
    let content = fs_ops::decode_markdown_bytes(&bytes).ok()?;
    if content.len() as u64 > MAX_VERSION || content == next {
        return None;
    }
    Some(Previous {
        key: document_key(absolute).ok()?,
        content,
    })
}

pub(crate) fn capture(absolute: &Path, target: &Path, next: &str) -> Option<Previous> {
    ROOT.get()?;
    previous(absolute, target, next)
}

pub(crate) fn record(snapshot: Option<Previous>) {
    if let Some(snapshot) = snapshot {
        let _ = with_store(|root| save(root, snapshot));
    }
}

fn private_directory(root: &Path, create: bool) -> io::Result<bool> {
    if create {
        let mut builder = fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder.recursive(true).create(root)?;
    }
    match fs::symlink_metadata(root) {
        Ok(metadata) if metadata.is_dir() => Ok(true),
        Ok(_) => Err(io::ErrorKind::InvalidData.into()),
        Err(err) if err.kind() == io::ErrorKind::NotFound && !create => Ok(false),
        Err(err) => Err(err),
    }
}

fn now() -> io::Result<Duration> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(io::Error::other)
}

fn save(root: &Path, snapshot: Previous) -> io::Result<()> {
    private_directory(root, true)?;
    let bytes = snapshot.content.as_bytes();
    let stamp = now()?.as_nanos();
    let fingerprint = file_stamp::fingerprint_bytes(bytes);
    let path = root.join(format!("{}-{stamp:020}-{fingerprint}.lqv", snapshot.key));
    // tempfile 在 Unix 以 0600 独占创建。发布失败自动删除，绝不替换同名版本。
    let mut temp = tempfile::Builder::new()
        .prefix(TEMP_PREFIX)
        .tempfile_in(root)?;
    temp.write_all(bytes)?;
    temp.as_file().sync_all()?;
    temp.persist_noclobber(&path).map_err(|err| err.error)?;
    // 无法回收时撤回本次新增，避免后续保存无限突破配额。
    if let Err(err) = scan(root) {
        let _ = fs::remove_file(path);
        return Err(err);
    }
    fs_ops::sync_parent_directory(root);
    Ok(())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Version {
    id: String,
    saved_ms: u64,
    size: u64,
    #[serde(skip)]
    key: String,
}

impl Version {
    fn parse(name: &str, size: u64) -> Option<Self> {
        let (key, id) = name.strip_suffix(".lqv")?.split_once('-')?;
        let (stamp, fingerprint) = id.split_once('-')?;
        if key.len() != 64
            || !key.bytes().all(|b| b.is_ascii_hexdigit())
            || stamp.len() != 20
            || !stamp.bytes().all(|b| b.is_ascii_digit())
            || fingerprint.len() != 16
            || !fingerprint.bytes().all(|b| b.is_ascii_hexdigit())
        {
            return None;
        }
        let saved_ms = stamp.parse::<u64>().ok()? / 1_000_000;
        Some(Self {
            key: key.into(),
            id: id.into(),
            saved_ms,
            size,
        })
    }

    fn path(&self, root: &Path) -> PathBuf {
        root.join(format!("{}-{}.lqv", self.key, self.id))
    }
}

#[derive(Clone, Copy)]
struct Budget {
    count: usize,
    bytes: u64,
}

impl Budget {
    fn consume(&mut self, size: u64) -> bool {
        if self.count == 0 || size > self.bytes {
            return false;
        }
        self.count -= 1;
        self.bytes -= size;
        true
    }
}

fn scan(root: &Path) -> io::Result<Vec<Version>> {
    let mut versions = Vec::new();
    if !private_directory(root, false)? {
        return Ok(versions);
    }
    let oldest = now()?.saturating_sub(MAX_AGE).as_millis() as u64;
    for entry in fs::read_dir(root)? {
        let entry = entry?;
        if !entry.file_type()?.is_file() {
            continue;
        }
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        let meta = entry.metadata()?;
        if let Some(version) = Version::parse(name, meta.len()) {
            versions.push(version);
        } else if name.starts_with(TEMP_PREFIX)
            && meta
                .modified()?
                .elapsed()
                .is_ok_and(|age| age > Duration::from_secs(600))
        {
            fs::remove_file(entry.path())?;
        }
    }
    versions.sort_unstable_by(|a, b| b.id.cmp(&a.id));
    let mut remaining = GLOBAL;
    let mut by_key = HashMap::new();
    let mut kept = Vec::new();
    for version in versions {
        let per_file = by_key.entry(version.key.clone()).or_insert(PER_FILE);
        if version.saved_ms >= oldest
            && version.size <= MAX_VERSION
            && per_file.consume(version.size)
            && remaining.consume(version.size)
        {
            kept.push(version);
        } else {
            fs::remove_file(version.path(root))?;
        }
    }
    Ok(kept)
}

fn list(root: &Path, path: &Path) -> io::Result<Vec<Version>> {
    let key = document_key(path)?;
    let mut versions = scan(root)?;
    versions.retain(|v| v.key == key);
    Ok(versions)
}

fn read(root: &Path, path: &Path, id: &str) -> io::Result<String> {
    // 只接受指定文档当前列表中的 id，前端输入绝不参与路径拼接。
    let version = list(root, path)?
        .into_iter()
        .find(|v| v.id == id)
        .ok_or(io::ErrorKind::NotFound)?;
    let bytes = read_limited(&version.path(root))?;
    if bytes.contains(&0) || !id.ends_with(&file_stamp::fingerprint_bytes(&bytes)) {
        return Err(io::ErrorKind::InvalidData.into());
    }
    String::from_utf8(bytes).map_err(|_| io::ErrorKind::InvalidData.into())
}

fn clear(root: &Path, path: Option<&Path>) -> io::Result<()> {
    let versions = match path {
        Some(path) => list(root, path)?,
        None => scan(root)?,
    };
    for version in versions {
        fs::remove_file(version.path(root))?;
    }
    fs_ops::sync_parent_directory(root);
    Ok(())
}

async fn run<T: Send + 'static>(
    message: &'static str,
    task: impl FnOnce(&Path) -> io::Result<T> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || with_store(task))
        .await
        .map_err(|_| "版本历史后台任务异常终止。".to_owned())?
        .map_err(|_| message.to_owned())
}

#[tauri::command]
pub async fn list_versions(path: String) -> Result<Vec<Version>, String> {
    run(
        "无法读取本地版本历史，请检查应用数据目录权限。",
        move |root| list(root, Path::new(&path)),
    )
    .await
}

#[tauri::command]
pub async fn read_version(path: String, id: String) -> Result<String, String> {
    run(
        "此版本已失效或无法读取，请刷新列表。",
        move |root| read(root, Path::new(&path), &id),
    )
    .await
}

#[tauri::command]
pub async fn clear_versions(path: Option<String>) -> Result<(), String> {
    run(
        "未能完全清空版本历史，请刷新后重试。",
        move |root| clear(root, path.as_deref().map(Path::new)),
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put(root: &Path, path: &Path, content: &str) {
        save(
            root,
            Previous {
                key: document_key(path).unwrap(),
                content: content.into(),
            },
        )
        .unwrap();
    }

    #[test]
    fn capture_decodes_old_bytes_and_skips_missing_unchanged_binary_or_large_files() {
        let dir = tempfile::tempdir().unwrap();
        let doc = dir.path().join("文档.md");
        assert!(previous(&doc, &doc, "x").is_none());
        fs::write(&doc, [255, 254, 65, 0, 13, 0, 10, 0]).unwrap();
        assert!(previous(&doc, &doc, "A\n").is_none());
        let old = previous(&doc, &doc, "new").unwrap();
        assert_eq!(old.content, "A\n");
        fs::write(&doc, []).unwrap();
        assert_eq!(previous(&doc, &doc, "x").unwrap().content, "");
        fs::write(&doc, b"bad\0data").unwrap();
        assert!(previous(&doc, &doc, "x").is_none());
        fs::File::create(&doc)
            .unwrap()
            .set_len(MAX_VERSION + 1)
            .unwrap();
        assert!(previous(&doc, &doc, "x").is_none());
    }

    #[test]
    fn versions_are_path_scoped_and_clear_does_not_touch_originals_or_other_files() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("versions");
        let doc = dir.path().join("private-note.md");
        let other = dir.path().join("other.md");
        fs::write(&doc, "current").unwrap();
        assert!(list(&root, &doc).unwrap().is_empty());
        assert!(!root.exists());
        put(&root, &doc, "# 旧稿\n");
        put(&root, &other, "other");
        fs::write(root.join("unrelated"), "keep").unwrap();
        let entries = list(&root, &doc).unwrap();
        assert_eq!(entries.len(), 1);
        let entry = &entries[0];
        assert!(!entry
            .path(&root)
            .file_name()
            .unwrap()
            .to_str()
            .unwrap()
            .contains("private-note"));
        assert_eq!(read(&root, &doc, &entry.id).unwrap(), "# 旧稿\n");
        assert!(read(&root, &other, &entry.id).is_err());
        assert!(read(&root, &doc, "../private-note.md").is_err());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            for path in [root.clone(), entry.path(&root)] {
                assert_eq!(fs::metadata(path).unwrap().permissions().mode() & 0o077, 0);
            }
        }
        fs::write(entry.path(&root), "corrupt").unwrap();
        assert!(read(&root, &doc, &entry.id).is_err());
        clear(&root, Some(&doc)).unwrap();
        assert!(list(&root, &doc).unwrap().is_empty());
        assert_eq!(list(&root, &other).unwrap().len(), 1);
        clear(&root, None).unwrap();
        assert!(scan(&root).unwrap().is_empty());
        assert_eq!(fs::read_to_string(&doc).unwrap(), "current");
        assert_eq!(fs::read_to_string(root.join("unrelated")).unwrap(), "keep");
    }

    #[test]
    fn scan_evicts_expired_and_excess_versions_newest_first_with_both_budgets() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let doc = root.join("a.md");
        let start = now().unwrap().as_nanos();
        let create = |path: &Path, stamp: u128, size: u64| {
            let key = document_key(path).unwrap();
            let path = root.join(format!("{key}-{stamp:020}-0000000000000000.lqv"));
            fs::File::create(path).unwrap().set_len(size).unwrap();
        };
        create(&doc, start - MAX_AGE.as_nanos() - 1_000_000_000, 1);
        assert!(scan(root).unwrap().is_empty());
        for index in 0..=PER_FILE.count {
            create(&doc, start + index as u128, 1);
        }
        let entries = list(root, &doc).unwrap();
        assert_eq!(entries.len(), PER_FILE.count);
        assert!(entries
            .last()
            .unwrap()
            .id
            .starts_with(&format!("{:020}", start + 1)));
        for index in 0..=GLOBAL.count {
            create(&root.join(index.to_string()), start + index as u128, 1);
        }
        assert_eq!(scan(root).unwrap().len(), GLOBAL.count);
        clear(root, None).unwrap();
        for index in 0..40 {
            create(&root.join(index.to_string()), start + index, MAX_VERSION);
        }
        for index in 40..50 {
            create(&doc, start + index, MAX_VERSION);
        }
        let bytes = |entries: Vec<Version>| entries.iter().map(|v| v.size).sum::<u64>();
        assert_eq!(bytes(scan(root).unwrap()), GLOBAL.bytes);
        assert_eq!(bytes(list(root, &doc).unwrap()), PER_FILE.bytes);
    }

    #[cfg(unix)]
    #[test]
    fn history_never_follows_symlinks() {
        use std::os::unix::fs::symlink;
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("versions");
        let doc = dir.path().join("a.md");
        fs::write(&doc, "secret").unwrap();
        symlink(dir.path(), &root).unwrap();
        assert!(list(&root, &doc).is_err());
        fs::remove_file(&root).unwrap();
        put(&root, &doc, "old");
        let entry = list(&root, &doc).unwrap().pop().unwrap();
        fs::remove_file(entry.path(&root)).unwrap();
        symlink(&doc, entry.path(&root)).unwrap();
        assert!(read(&root, &doc, &entry.id).is_err());
        clear(&root, None).unwrap();
        assert_eq!(fs::read_to_string(doc).unwrap(), "secret");
    }
}
