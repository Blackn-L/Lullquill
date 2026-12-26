//! 文档同级回收站与缺图修复。回收批次和文件名分别校验，前端不传回收站路径。

use super::*;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashedImage {
    batch: String,
    file_name: String,
    bytes: u64,
}

async fn with_assets<T: Send + 'static>(
    document_path: String,
    task: impl FnOnce(&Path) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = resolve_document_root(Path::new(&document_path))?;
        path_lock::with_path_lock(&assets_lock_key(&root), || task(&root))
    })
    .await
    .map_err(|err| format!("处理图片失败：后台任务异常终止（{err}）"))?
}

fn trash_assets_dir(root: &Path) -> Result<Option<PathBuf>, String> {
    let Some(trash) = validate_real_dir(root, &root.join(TRASH_DIR_NAME), "回收站目录")?
    else {
        return Ok(None);
    };
    validate_real_dir(root, &trash.join(ASSETS_DIR_NAME), "回收站资源目录")
}

fn valid_batch(batch: &str) -> bool {
    batch.parse::<u64>().is_ok_and(|id| id.to_string() == batch)
}

fn image_size(path: &Path, name: &str) -> Result<u64, String> {
    validate_new_asset_file_name(name)?;
    let metadata = fs::symlink_metadata(path).map_err(|_| "找不到回收的图片，请刷新后重试。")?;
    if !metadata.is_file() {
        return Err("只能还原普通图片文件。".into());
    }
    let kind = read_asset_kind(path)
        .map_err(|err| format!("读取回收图片失败：{}。", fs_ops::describe_os_error(&err)))?;
    if kind != ImageKind::from_file_name(name) {
        return Err("图片内容与扩展名不符。".into());
    }
    Ok(metadata.len())
}

fn list_locked(root: &Path) -> Result<Vec<TrashedImage>, String> {
    let Some(trash) = trash_assets_dir(root)? else {
        return Ok(Vec::new());
    };
    let read_dir = |path: &Path| {
        fs::read_dir(path)
            .map_err(|err| format!("读取回收站失败：{}。", fs_ops::describe_os_error(&err)))
    };
    let mut entries = Vec::new();
    for batch_dir in read_dir(&trash)?.flatten() {
        let batch = batch_dir.file_name().to_string_lossy().into_owned();
        if !valid_batch(&batch) {
            continue;
        }
        let Ok(Some(dir)) = validate_real_dir(root, &batch_dir.path(), "回收站批次目录")
        else {
            continue;
        };
        for file in read_dir(&dir)?.flatten() {
            let Ok(file_name) = file.file_name().into_string() else {
                continue;
            };
            if let Ok(bytes) = image_size(&file.path(), &file_name) {
                entries.push(TrashedImage {
                    batch: batch.clone(),
                    file_name,
                    bytes,
                });
            }
        }
    }
    entries.sort_by(|a, b| {
        b.batch
            .len()
            .cmp(&a.batch.len())
            .then_with(|| b.batch.cmp(&a.batch))
            .then_with(|| a.file_name.cmp(&b.file_name))
    });
    Ok(entries)
}

#[tauri::command]
pub async fn list_trashed_images(document_path: String) -> Result<Vec<TrashedImage>, String> {
    with_assets(document_path, list_locked).await
}

// 无论来源是回收站还是已同步的临时文件，都只做一次成功的原子移动。
// 原名被占用时沿用导入的命名规则，失败时源文件仍在原处。
fn move_to_assets(source: &Path, assets: &Path, name: &str) -> Result<String, String> {
    match noreplace::rename_noreplace(source, &assets.join(name)) {
        Ok(()) => {
            fs_ops::sync_parent_directory(assets);
            Ok(name.to_owned())
        }
        Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {
            publish_temp_with_noreplace_rename(
                assets,
                source,
                &sanitize_stem(Some(name)),
                file_extension(name).ok_or(UNSUPPORTED_EXTENSION_MESSAGE)?,
                now_unix_ms(),
                0,
            )
        }
        Err(err) => Err(format!(
            "还原图片失败：{}。",
            fs_ops::describe_os_error(&err)
        )),
    }
}

fn restore_locked(root: &Path, batch: &str, name: &str) -> Result<String, String> {
    if !valid_batch(batch) {
        return Err("回收站批次无效。".into());
    }
    validate_new_asset_file_name(name)?;
    let missing = "找不到回收站批次，请刷新后重试。";
    let trash = trash_assets_dir(root)?.ok_or(missing)?;
    let dir = validate_real_dir(root, &trash.join(batch), "回收站批次目录")?.ok_or(missing)?;
    let source = dir.join(name);
    image_size(&source, name)?;
    let assets = resolve_assets_dir(root, true)?.ok_or("无法创建图片资源目录。")?;
    let restored = move_to_assets(&source, &assets, name)?;
    fs_ops::sync_parent_directory(&dir);
    let _ = fs::remove_dir(dir);
    Ok(format!("{ASSETS_DIR_NAME}/{restored}"))
}

#[tauri::command]
pub async fn restore_trashed_image(
    document_path: String,
    batch: String,
    file_name: String,
) -> Result<String, String> {
    with_assets(document_path, move |root| {
        restore_locked(root, &batch, &file_name)
    })
    .await
}

fn repair_locked(
    root: &Path,
    relative_path: Option<&str>,
    source: &Path,
) -> Result<ImageAsset, String> {
    let original = relative_path.map(parse_relative_asset_path).transpose()?;
    if !source.is_absolute() || !fs::symlink_metadata(source).is_ok_and(|meta| meta.is_file()) {
        return Err("请选择本地普通图片文件，不能使用符号链接。".into());
    }
    let bytes = read_source_image(source)?;
    let kind = inspect_image_bytes(&bytes)?;
    // 原引用是 assets 直接子项且格式相同，优先补回原文件，避免改动正文。
    if let Some(name) = original.filter(|name| ImageKind::from_file_name(name) == Some(kind)) {
        let assets = resolve_assets_dir(root, true)?.ok_or("无法创建图片资源目录。")?;
        let temp = fs_ops::create_synced_temp_file(&assets, &bytes)
            .map_err(|err| format!("写入图片失败：{}。", fs_ops::describe_os_error(&err)))?;
        let file_name = move_to_assets(&temp, &assets, name).inspect_err(|_| {
            let _ = fs::remove_file(&temp);
        })?;
        return Ok(ImageAsset {
            relative_path: format!("{ASSETS_DIR_NAME}/{file_name}"),
            file_name,
            bytes: bytes.len() as u64,
            mime: kind.mime().to_owned(),
        });
    }
    // 不写子目录，不替换同名条目，也不伪造扩展名。返回新路径让编辑器更新引用。
    store_image_bytes(
        root,
        &bytes,
        kind,
        source.file_name().and_then(|s| s.to_str()),
    )
}

#[tauri::command]
pub async fn repair_missing_image(
    document_path: String,
    relative_path: Option<String>,
    source_path: String,
) -> Result<ImageAsset, String> {
    with_assets(document_path, move |root| {
        repair_locked(root, relative_path.as_deref(), Path::new(&source_path))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\nfirst";
    const OTHER: &[u8] = b"\x89PNG\r\n\x1a\nsecond";

    #[test]
    fn restore_preserves_both_versions_and_is_scoped_to_one_batch() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        assert!(list_locked(&root).unwrap().is_empty());
        assert!(!root.join(TRASH_DIR_NAME).exists());
        fs::create_dir(root.join("assets")).unwrap();
        let path = root.join("assets/图.png");
        for (id, bytes) in [(9, PNG), (10, OTHER)] {
            fs::write(&path, bytes).unwrap();
            trash_image_assets_locked(&root, &["assets/图.png".into()], id).unwrap();
        }
        let entries = list_locked(&root).unwrap();
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].batch, "10");
        assert_eq!(
            restore_locked(&root, "10", "图.png").unwrap(),
            "assets/图.png"
        );
        assert!(restore_locked(&root, "10", "图.png").is_err());
        let second = restore_locked(&root, "9", "图.png").unwrap();
        assert_eq!(fs::read(root.join(second)).unwrap(), PNG);
        assert_eq!(fs::read(path).unwrap(), OTHER);
        assert!(list_locked(&root).unwrap().is_empty());
    }

    #[test]
    fn repair_copies_to_original_or_publishes_a_fresh_matching_name() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let source = root.join("new.png");
        fs::write(&source, PNG).unwrap();
        let path = "assets/旧 图.png";
        let restored = repair_locked(&root, Some(path), &source).unwrap();
        assert_eq!(restored.relative_path, path);
        fs::write(&source, OTHER).unwrap();
        for target in [Some(path), Some("assets/photo.gif"), None] {
            let copy = repair_locked(&root, target, &source).unwrap();
            assert!(copy.file_name.ends_with(".png"));
            assert_eq!(fs::read(root.join(copy.relative_path)).unwrap(), OTHER);
        }
        assert_eq!(fs::read(root.join(path)).unwrap(), PNG);
        assert_eq!(fs::read(source).unwrap(), OTHER);
        assert!(!root.join("assets/photo.gif").exists());
    }

    #[test]
    fn refuses_traversal_fake_images_and_unsafe_batch_names() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let dir = root.join(".lullquill-trash/assets/10");
        fs::create_dir_all(&dir).unwrap();
        let source = dir.join("fake.png");
        fs::write(&source, b"GIF89a").unwrap();
        assert!(list_locked(&root).unwrap().is_empty());
        for batch in ["10", "../10", "+10", "010", ".", ""] {
            assert!(restore_locked(&root, batch, "fake.png").is_err());
        }
        fs::write(&source, PNG).unwrap();
        assert!(restore_locked(&root, "10", "../10/fake.png").is_err());
        assert!(repair_locked(&root, Some("assets/../target.png"), &source).is_err());
        fs::write(&source, b"<svg>").unwrap();
        assert!(repair_locked(&root, Some("assets/target.png"), &source).is_err());
        assert!(!root.join("assets").exists());
        assert!(source.exists());
    }

    #[cfg(unix)]
    #[test]
    fn rejects_linked_batches_files_and_destination_directories() {
        use std::os::unix::fs::symlink;
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let trash = root.join(".lullquill-trash/assets");
        let dir = trash.join("1");
        fs::create_dir_all(&dir).unwrap();
        let file = root.join("photo.png");
        fs::write(&file, PNG).unwrap();
        symlink(&root, trash.join("2")).unwrap();
        symlink(&file, dir.join("photo.png")).unwrap();
        assert!(list_locked(&root).unwrap().is_empty());
        for batch in ["1", "2"] {
            assert!(restore_locked(&root, batch, "photo.png").is_err());
        }
        assert!(repair_locked(&root, None, &dir.join("photo.png")).is_err());
        symlink(&root, root.join("assets")).unwrap();
        fs::write(dir.join("safe.png"), OTHER).unwrap();
        assert!(restore_locked(&root, "1", "safe.png").is_err());
        assert!(repair_locked(&root, Some("assets/safe.png"), &file).is_err());
        assert!(dir.join("safe.png").exists());
        assert!(!root.join("safe.png").exists());
    }
}
