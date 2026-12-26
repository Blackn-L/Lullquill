//! 跨目录另存。引用区间来自编辑器的 Markdown 扫描器，文件读取仍由原生端逐项校验。
use std::collections::HashMap;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use same_file::Handle;
use serde::{Deserialize, Serialize};

use super::{
    assets_lock_key, read_relative_image, resolve_assets_dir, resolve_document_root,
    resolve_relative_image, validate_new_asset_file_name, ImageKind, ASSETS_DIR_NAME,
    MAX_NAME_ATTEMPTS,
};
use crate::file_stamp::{fingerprint_bytes, write_markdown_checked, WriteOutcome};
use crate::{fs_ops, path_lock};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageDestination {
    start: usize,
    end: usize,
    relative_path: String,
}

#[derive(Debug, Serialize)]
pub struct SaveResult {
    outcome: WriteOutcome,
    paths: HashMap<String, String>,
}

#[tauri::command]
pub async fn write_markdown_with_images_checked(
    source_path: String,
    path: String,
    content: String,
    expected_fingerprint: Option<String>,
    references: Vec<ImageDestination>,
) -> Result<SaveResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        save_with_images(
            Path::new(&source_path),
            Path::new(&path),
            &content,
            expected_fingerprint.as_deref(),
            &references,
        )
    })
    .await
    .map_err(|err| format!("连同图片另存时后台任务异常终止（{err}）"))?
}

fn image_error(err: io::Error) -> String {
    format!("复制图片失败：{}", fs_ops::describe_os_error(&err))
}

struct Published {
    path: PathBuf,
    handle: Handle,
    fingerprint: String,
}

impl Published {
    // 持有新文件的原始句柄直至提交，防止回滚时误删同名替换或已被修改的图片。
    fn rollback(&self, root: &Path) -> bool {
        if matches!(fs::symlink_metadata(&self.path), Err(err) if err.kind() == io::ErrorKind::NotFound)
        {
            return true;
        }
        let Some(name) = self.path.file_name().and_then(|s| s.to_str()) else {
            return false;
        };
        let relative = format!("{ASSETS_DIR_NAME}/{name}");
        read_relative_image(root, &relative)
            .is_ok_and(|(_, bytes)| fingerprint_bytes(&bytes) == self.fingerprint)
            && Handle::from_path(&self.path).is_ok_and(|current| current == self.handle)
            && fs::remove_file(&self.path).is_ok()
    }
}

// 输出名可以原样放入 Markdown、尖括号地址和 HTML 属性，避免重复转义。
fn destination_name(source: &str) -> Result<(String, &str), String> {
    let name = source.rsplit(['/', '\\']).next().unwrap_or(source);
    let (stem, extension) = name.rsplit_once('.').ok_or("图片文件名无效。")?;
    let mut safe = String::new();
    for ch in stem.chars().take(100) {
        if safe.len() >= 220 {
            break;
        }
        safe.push(if ch.is_alphanumeric() || matches!(ch, '-' | '_' | '.') {
            ch
        } else {
            '-'
        });
    }
    if validate_new_asset_file_name(&format!("{safe}.{extension}")).is_err() {
        safe.insert_str(0, "image-");
    }
    Ok((safe, extension))
}

struct CopyBatch<'a> {
    source_root: &'a Path,
    target_root: &'a Path,
    directory: PathBuf,
    new_dir: Option<Handle>,
    created: Vec<Published>,
}

impl<'a> CopyBatch<'a> {
    fn start(source_root: &'a Path, target_root: &'a Path) -> Result<Self, String> {
        let assets = target_root.join(ASSETS_DIR_NAME);
        let new_dir = match fs::create_dir(&assets) {
            Ok(()) => Some(Handle::from_path(&assets).map_err(image_error)?),
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => None,
            Err(err) => return Err(image_error(err)),
        };
        let directory = resolve_assets_dir(target_root, false)?.ok_or("找不到图片目录。")?;
        Ok(Self {
            source_root,
            target_root,
            directory,
            new_dir,
            created: Vec::new(),
        })
    }

    fn copy_image(&mut self, source: &str) -> Result<String, String> {
        let (_, bytes) = read_relative_image(self.source_root, source)
            .map_err(|err| format!("无法复制图片“{source}”：{err}"))?;
        let (stem, extension) = destination_name(source)?;
        for counter in 0..MAX_NAME_ATTEMPTS {
            let name = if counter == 0 {
                format!("{stem}.{extension}")
            } else {
                format!("{stem}-{counter}.{extension}")
            };
            let path = self.directory.join(&name);
            let relative = format!("{ASSETS_DIR_NAME}/{name}");
            match fs::symlink_metadata(&path) {
                Ok(meta) => {
                    if meta.is_file()
                        && meta.len() == bytes.len() as u64
                        && read_relative_image(self.target_root, &relative)
                            .is_ok_and(|(_, existing)| existing == bytes)
                    {
                        return Ok(relative);
                    }
                    continue;
                }
                Err(err) if err.kind() == io::ErrorKind::NotFound => {}
                Err(err) => return Err(image_error(err)),
            }

            if resolve_assets_dir(self.target_root, false)?.as_ref() != Some(&self.directory) {
                return Err("目标图片目录已变化，请重新另存。".into());
            }
            let mut temp = tempfile::NamedTempFile::new_in(&self.directory).map_err(image_error)?;
            temp.write_all(&bytes).map_err(image_error)?;
            temp.as_file().sync_all().map_err(image_error)?;
            let handle = Handle::from_file(temp.as_file().try_clone().map_err(image_error)?)
                .map_err(image_error)?;
            match temp.persist_noclobber(&path) {
                Ok(_) => {
                    self.created.push(Published {
                        path,
                        handle,
                        fingerprint: fingerprint_bytes(&bytes),
                    });
                    return Ok(relative);
                }
                Err(err) if err.error.kind() == io::ErrorKind::AlreadyExists => continue,
                Err(err) => return Err(image_error(err.error)),
            }
        }
        Err(format!("没有可用的图片文件名：“{source}”。"))
    }

    fn rollback(self) -> Result<(), String> {
        let mut retained = Vec::new();
        for file in self.created.into_iter().rev() {
            if !file.rollback(self.target_root) {
                retained.push(file.path.display().to_string());
            }
        }
        if !retained.is_empty() {
            return Err(format!(
                "文档未能另存，以下图片已变化或无法安全移除：{}",
                retained.join("、")
            ));
        }
        if let Some(handle) = self.new_dir {
            if Handle::from_path(&self.directory).is_ok_and(|current| current == handle) {
                let _ = fs::remove_dir(&self.directory);
            }
        }
        Ok(())
    }

    fn write(
        &mut self,
        target: &Path,
        content: &str,
        expected: Option<&str>,
        references: &[ImageDestination],
    ) -> Result<SaveResult, String> {
        let mut paths = HashMap::new();
        // 目标目录也可能是原稿目录的子目录，不能让本次发布的文件填补原本缺失的图。
        if self.directory.starts_with(self.source_root) {
            for reference in references {
                let source = &reference.relative_path;
                resolve_relative_image(self.source_root, source)
                    .map_err(|err| format!("无法复制图片“{source}”：{err}"))?;
            }
        }
        // 编辑器偏移以 UTF-16 计。按原文一次拼接，避免重名改写串联或破坏非 BMP 字符。
        let text: Vec<u16> = content.encode_utf16().collect();
        let mut rewritten = Vec::with_capacity(text.len());
        let mut cursor = 0;
        for reference in references {
            if reference.start < cursor
                || reference.start >= reference.end
                || reference.end > text.len()
            {
                return Err("图片引用位置无效，请重新另存。".into());
            }
            let source = &reference.relative_path;
            if !paths.contains_key(source) {
                paths.insert(source.clone(), self.copy_image(source)?);
            }
            rewritten.extend_from_slice(&text[cursor..reference.start]);
            rewritten.extend(paths[source].encode_utf16());
            cursor = reference.end;
        }
        rewritten.extend_from_slice(&text[cursor..]);
        let markdown = String::from_utf16(&rewritten).map_err(|_| "图片引用位置无效。")?;
        fs_ops::sync_parent_directory(&self.directory);
        let outcome = write_markdown_checked(target, &markdown, expected, false)?;
        Ok(SaveResult { outcome, paths })
    }
}

fn save_with_images(
    source: &Path,
    target: &Path,
    content: &str,
    expected: Option<&str>,
    references: &[ImageDestination],
) -> Result<SaveResult, String> {
    let target = fs_ops::resolve_save_path(target)?;
    let source_root = resolve_document_root(source)?;
    let target_root = resolve_document_root(&target)?;
    if source_root == target_root
        || fs::symlink_metadata(&target).is_ok_and(|meta| meta.is_symlink())
        || same_file::is_same_file(source, &target).unwrap_or(false)
        || target
            .file_name()
            .and_then(|s| s.to_str())
            .and_then(ImageKind::from_file_name)
            .is_some()
    {
        return Err("请选择其他目录中的普通文档作为另存位置。".into());
    }

    // 双向另存按固定顺序取资源锁。最终写盘仍由普通 checked 保存负责指纹、历史和原子替换。
    let mut keys = [assets_lock_key(&source_root), assets_lock_key(&target_root)];
    keys.sort();
    path_lock::with_path_lock(&keys[0], || {
        path_lock::with_path_lock(&keys[1], || {
            let mut batch = CopyBatch::start(&source_root, &target_root)?;
            let result = batch.write(&target, content, expected, references);
            if !matches!(&result, Ok(save) if matches!(save.outcome, WriteOutcome::Written { .. }))
            {
                batch.rollback()?;
            }
            result
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\nfirst";
    const OTHER: &[u8] = b"\x89PNG\r\n\x1a\nother";

    struct Files {
        _dir: tempfile::TempDir,
        source: PathBuf,
        target: PathBuf,
    }

    impl Files {
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let root = dir.path().canonicalize().unwrap();
            fs::create_dir_all(root.join("source/photos")).unwrap();
            fs::create_dir(root.join("copy")).unwrap();
            let source = root.join("source/doc.md");
            let target = root.join("copy/doc.md");
            fs::write(&source, "原稿").unwrap();
            fs::write(root.join("source/photos/a.png"), PNG).unwrap();
            Self {
                _dir: dir,
                source,
                target,
            }
        }

        fn save(
            &self,
            content: &str,
            expected: Option<&str>,
            sources: &[&str],
        ) -> Result<SaveResult, String> {
            let mut cursor = 0;
            let mut references = Vec::new();
            for source in sources {
                let at = cursor + content[cursor..].find(source).unwrap();
                let start = content[..at].encode_utf16().count();
                references.push(ImageDestination {
                    start,
                    end: start + source.encode_utf16().count(),
                    relative_path: source.to_string(),
                });
                cursor = at + source.len();
            }
            save_with_images(&self.source, &self.target, content, expected, &references)
        }
    }

    #[test]
    fn checks_target_and_rewrites_only_selected_ranges_once() {
        let files = Files::new();
        let assets = files.target.with_file_name("assets");
        fs::create_dir(&assets).unwrap();
        fs::write(assets.join("a.png"), OTHER).unwrap();
        fs::write(&files.target, "旧稿").unwrap();
        let content = "🌙 ![甲](photos/a.png?x) ![乙](photos/a.png) photos/a.png";
        let expected = fingerprint_bytes("旧稿".as_bytes());
        let result = files
            .save(content, Some(&expected), &["photos/a.png", "photos/a.png"])
            .unwrap();
        let rewritten = "🌙 ![甲](assets/a-1.png?x) ![乙](assets/a-1.png) photos/a.png";
        assert_eq!(result.paths.len(), 1);
        assert!(
            matches!(result.outcome, WriteOutcome::Written { fingerprint, .. } if fingerprint == fingerprint_bytes(rewritten.as_bytes()))
        );
        assert_eq!(fs::read_to_string(&files.target).unwrap(), rewritten);
        assert_eq!(fs::read_to_string(&files.source).unwrap(), "原稿");
        assert_eq!(
            fs::read(files.source.with_file_name("photos/a.png")).unwrap(),
            PNG
        );
        assert_eq!(fs::read(assets.join("a.png")).unwrap(), OTHER);
        assert_eq!(fs::read(assets.join("a-1.png")).unwrap(), PNG);
        assert_eq!(fs::read_dir(&assets).unwrap().count(), 2);
        fs::remove_dir_all(files.source.parent().unwrap()).unwrap();
        assert!(
            super::super::read_export_image(&files.target, "assets/a-1.png")
                .unwrap()
                .starts_with("data:image/png;")
        );
    }

    #[test]
    fn missing_or_unsafe_source_rolls_back_prior_copies() {
        let files = Files::new();
        fs::write(files.source.with_file_name("fake.jpg"), PNG).unwrap();
        fs::write(&files.target, "旧稿").unwrap();
        let expected = fingerprint_bytes("旧稿".as_bytes());
        for invalid in [
            "missing.png",
            "fake.jpg",
            "../photos/a.png",
            "C:/a.png",
            "/a.png",
        ] {
            let markdown = format!("![](photos/a.png) ![]({invalid})");
            assert!(files
                .save(&markdown, Some(&expected), &["photos/a.png", invalid])
                .is_err());
            assert!(!files.target.with_file_name("assets").exists());
            assert_eq!(fs::read_to_string(&files.target).unwrap(), "旧稿");
        }
    }

    #[test]
    fn conflict_rolls_back_only_new_files_and_identical_targets_are_reused() {
        let files = Files::new();
        let assets = files.target.with_file_name("assets");
        fs::create_dir(&assets).unwrap();
        fs::write(assets.join("a.png"), PNG).unwrap();
        fs::write(files.source.with_file_name("b.png"), OTHER).unwrap();
        fs::write(&files.target, "外部修改").unwrap();
        let markdown = "![](photos/a.png) ![](b.png)";
        let sources = ["photos/a.png", "b.png"];
        let conflict = files.save(markdown, None, &sources).unwrap();
        assert!(matches!(conflict.outcome, WriteOutcome::Conflict { .. }));
        assert_eq!(fs::read_to_string(&files.target).unwrap(), "外部修改");
        assert_eq!(fs::read(assets.join("a.png")).unwrap(), PNG);
        assert_eq!(fs::read_dir(&assets).unwrap().count(), 1);
        fs::remove_file(&files.target).unwrap();
        let result = files.save(markdown, None, &sources).unwrap();
        assert_eq!(result.paths["photos/a.png"], "assets/a.png");
        assert_eq!(fs::read_dir(&assets).unwrap().count(), 2);
    }

    #[test]
    fn document_write_failure_removes_only_this_batch() {
        let files = Files::new();
        fs::create_dir(&files.target).unwrap();
        let assets = files.target.with_file_name("assets");
        fs::create_dir(&assets).unwrap();
        fs::write(assets.join("a.png"), OTHER).unwrap();
        assert!(files
            .save("![](photos/a.png)", None, &["photos/a.png"])
            .is_err());
        assert!(files.target.is_dir());
        assert_eq!(fs::read(assets.join("a.png")).unwrap(), OTHER);
        assert_eq!(fs::read_dir(assets).unwrap().count(), 1);
    }

    #[test]
    fn nested_copy_cannot_fabricate_missing_input() {
        let mut files = Files::new();
        files.target = files.source.with_file_name("sub").join("copy.md");
        fs::create_dir(files.target.parent().unwrap()).unwrap();
        assert!(files
            .save(
                "![](photos/a.png) ![](sub/assets/a.png)",
                None,
                &["photos/a.png", "sub/assets/a.png"]
            )
            .is_err());
        assert!(!files.target.exists());
        assert!(!files.target.with_file_name("assets").exists());
    }

    #[test]
    fn rollback_preserves_external_replacement_even_with_identical_bytes() {
        let files = Files::new();
        let mut batch = CopyBatch::start(
            files.source.parent().unwrap(),
            files.target.parent().unwrap(),
        )
        .unwrap();
        batch.copy_image("photos/a.png").unwrap();
        let path = batch.directory.join("a.png");
        fs::rename(&path, batch.directory.join("moved.png")).unwrap();
        fs::write(&path, PNG).unwrap();
        assert!(batch.rollback().is_err());
        assert_eq!(fs::read(path).unwrap(), PNG);
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlinked_input_assets_and_target_document() {
        use std::os::unix::fs::symlink;
        let files = Files::new();
        symlink(
            files.source.with_file_name("photos"),
            files.source.with_file_name("links"),
        )
        .unwrap();
        assert!(files
            .save("![](links/a.png)", None, &["links/a.png"])
            .is_err());
        symlink(
            files.source.with_file_name("photos"),
            files.target.with_file_name("assets"),
        )
        .unwrap();
        assert!(files
            .save("![](photos/a.png)", None, &["photos/a.png"])
            .is_err());
        fs::remove_file(files.target.with_file_name("assets")).unwrap();
        symlink(&files.source, &files.target).unwrap();
        let expected = fingerprint_bytes("原稿".as_bytes());
        assert!(files
            .save("![](photos/a.png)", Some(&expected), &["photos/a.png"])
            .is_err());
        assert_eq!(fs::read_to_string(files.source).unwrap(), "原稿");
    }
}
