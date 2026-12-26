//! Only native dialogs supply output paths. Publish a complete batch in one rename.

use crate::assets::{detect_image_kind, ImageKind, MAX_ASSET_BYTES};
use crate::{fs_ops, noreplace, printing};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use std::io;
use std::path::{Path, PathBuf};
use tauri::{async_runtime, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

// Keep in sync with src/export/cards/save.ts.
const MAX_CARDS: usize = 500;
const MAX_TOTAL_BYTES: usize = 64 * 1024 * 1024;

fn valid_dimensions(width: u32, height: u32) -> bool {
    // The long-page layout also stays within WebKit's 16 MP canvas limit.
    (1..=16_777_216).contains(&(u64::from(width) * u64::from(height)))
}

// Check the container emitted by canvas, including chunk boundaries and the
// end marker. Never allocate a pixel buffer based on untrusted dimensions.
fn complete_png(data: &[u8]) -> bool {
    let mut chunks = &data[8..]; // signature checked by detect_image_kind
    if chunks.len() < 25 || &chunks[..8] != b"\0\0\0\rIHDR" {
        return false;
    }
    let width = u32::from_be_bytes(chunks[8..12].try_into().unwrap());
    let height = u32::from_be_bytes(chunks[12..16].try_into().unwrap());
    if !valid_dimensions(width, height) || chunks[18..20] != [0, 0] || chunks[20] > 1 {
        return false;
    }
    chunks = &chunks[25..];
    let mut has_pixels = false;
    while chunks.len() >= 12 {
        if chunks == b"\0\0\0\0IEND\xaeB\x60\x82" {
            return has_pixels;
        }
        let len = u32::from_be_bytes(chunks[..4].try_into().unwrap()) as usize;
        if len > chunks.len() - 12 {
            return false;
        }
        match &chunks[4..8] {
            b"IDAT" => has_pixels |= len > 0,
            b"IHDR" | b"IEND" => return false,
            _ => (),
        }
        chunks = &chunks[12 + len..];
    }
    false
}

fn complete_jpeg(data: &[u8]) -> bool {
    let Some(mut segments) = data[2..].strip_suffix(&[0xff, 0xd9]) else {
        return false;
    };
    let mut has_frame = false;
    let mut has_quantization = false;
    while let [0xff, marker, hi, lo, ..] = segments {
        let len = u16::from_be_bytes([*hi, *lo]) as usize;
        if len < 2 || len + 2 > segments.len() {
            return false;
        }
        match marker {
            // Start of frame (baseline, extended or progressive).
            0xc0..=0xc2 => {
                if len < 11 || len != 8 + 3 * usize::from(segments[9]) {
                    return false;
                }
                let height = u16::from_be_bytes([segments[5], segments[6]]);
                let width = u16::from_be_bytes([segments[7], segments[8]]);
                has_frame = valid_dimensions(width.into(), height.into());
            }
            // Start of scan, followed by compressed pixel data.
            0xda => return has_frame && has_quantization && len >= 8 && len + 2 < segments.len(),
            0xdb => has_quantization = len >= 67,
            0xc4 | 0xdd | 0xe0..=0xef | 0xfe => (),
            _ => return false,
        }
        segments = &segments[2 + len..];
    }
    false
}

fn decode_images(images: Vec<String>, kind: ImageKind) -> Result<Vec<Vec<u8>>, String> {
    if images.is_empty() || images.len() > MAX_CARDS {
        return Err(format!("一次可导出 1 至 {MAX_CARDS} 张图片。"));
    }
    let mut remaining = MAX_TOTAL_BYTES;
    let mut decoded = Vec::with_capacity(images.len());
    for image in images {
        let limit = remaining.min(MAX_ASSET_BYTES);
        let too_large = "单张图片不能超过 20 MiB，图片总大小不能超过 64 MiB。";
        if image.len() > limit.div_ceil(3) * 4 {
            return Err(too_large.into());
        }
        let data = STANDARD.decode(image).map_err(|_| "图片编码无效。")?;
        if data.len() > limit {
            return Err(too_large.into());
        }
        let valid = detect_image_kind(&data) == Some(kind)
            && match kind {
                ImageKind::Png => complete_png(&data),
                ImageKind::Jpeg => complete_jpeg(&data),
                _ => false,
            };
        if !valid {
            return Err("图片不完整或与所选格式不符。".into());
        }
        remaining -= data.len();
        decoded.push(data);
    }
    Ok(decoded)
}

fn safe_name(name: &str) -> String {
    let trim = |ch: char| ch == '.' || ch.is_whitespace();
    let clean: String = name.trim_matches(trim).chars().take(60).collect();
    let clean = clean.replace(
        |ch: char| ch.is_control() || r#"\/:*?"<>|"#.contains(ch),
        "_",
    );
    let stem = clean.trim_end_matches(trim);
    if stem.is_empty() {
        return "未命名".into();
    }
    // Windows treats device names as reserved even before an extension.
    let base = stem
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end()
        .to_ascii_uppercase();
    if matches!(
        base.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) || ["COM", "LPT"].iter().any(|prefix| {
        base.strip_prefix(prefix)
            .is_some_and(|n| n.chars().count() == 1 && "0123456789¹²³".contains(n))
    }) {
        return format!("_{stem}");
    }
    stem.to_owned()
}

fn name_conflict(error: &io::Error, target: &Path) -> bool {
    // MoveFileExW can return AccessDenied for an existing directory.
    error.kind() == io::ErrorKind::AlreadyExists || target.symlink_metadata().is_ok()
}

fn save_batch(
    parent: &Path,
    name: &str,
    extension: &str,
    images: Vec<Vec<u8>>,
) -> Result<bool, String> {
    if !parent.is_absolute() || !parent.is_dir() {
        return Err("请选择本地文件夹。".into());
    }
    let failure = |e: io::Error| format!("导出图片失败：{}", fs_ops::describe_os_error(&e));
    let mut builder = tempfile::Builder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        builder.permissions(std::fs::Permissions::from_mode(0o700));
    }
    let staging = builder
        .prefix(".lullquill-")
        .tempdir_in(parent)
        .map_err(failure)?;
    let width = images.len().to_string().len().max(2);
    for (i, data) in images.into_iter().enumerate() {
        let filename = format!("{:0width$}.{extension}", i + 1);
        if !fs_ops::create_bytes_if_absent(&staging.path().join(filename), &data)? {
            return Err("临时文件夹中的内容已变化，请重试。".into());
        }
    }

    for attempt in 1..=1000 {
        let target = if attempt == 1 {
            parent.join(name)
        } else {
            parent.join(format!("{name} ({attempt})"))
        };
        match noreplace::rename_noreplace(staging.path(), &target) {
            Ok(()) => {
                // Disarm cleanup now that the original path is available for reuse.
                let _ = staging.keep();
                fs_ops::sync_parent_directory(parent);
                return Ok(true);
            }
            Err(e) if name_conflict(&e, &target) => continue,
            Err(e) => return Err(failure(e)),
        }
    }
    Err("同名文件夹过多，请选择其他位置。".into())
}

#[tauri::command]
pub async fn export_card_images(
    window: WebviewWindow,
    name: String,
    document_path: Option<PathBuf>,
    format: String,
    images: Vec<String>,
) -> Result<bool, String> {
    let kind = match format.as_str() {
        "png" => ImageKind::Png,
        "jpeg" => ImageKind::Jpeg,
        _ => return Err("请选择 PNG 或 JPEG 格式。".into()),
    };
    let name = safe_name(&name);
    let extension = kind.canonical_extension();
    let images = async_runtime::spawn_blocking(move || decode_images(images, kind))
        .await
        .map_err(|_| "无法读取图片。")??;
    if images.len() == 1 {
        let Some(target) =
            printing::choose_destination(&window, name, extension, document_path).await?
        else {
            return Ok(false);
        };
        return async_runtime::spawn_blocking(move || target.write(&images[0]))
            .await
            .map_err(|_| "保存图片失败。")?;
    }

    let (tx, mut rx) = async_runtime::channel(1);
    window
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("选择图片导出位置")
        .pick_folder(move |path| {
            let _ = tx.try_send(path);
        });
    let Some(folder) = rx.recv().await.ok_or("导出对话框已关闭。")? else {
        return Ok(false);
    };
    let parent = folder.into_path().map_err(|_| "请选择本地文件夹。")?;
    async_runtime::spawn_blocking(move || save_batch(&parent, &name, extension, images))
        .await
        .map_err(|_| "保存图片失败。")?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    const PNG: &[u8] = include_bytes!("../icons/32x32.png");
    // One black pixel encoded by canvas, without the optional ICC profile.
    const JPEG: &str = concat!(
        "/9j/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDREN",
        "Dg8QEBEQCgwSExIQEw8QEBD/2wBDAQMDAwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQ",
        "EBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/wAARCAABAAEDASIAAhEBAxEB/8QA",
        "FQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAA",
        "AAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AJVAA//Z",
    );

    #[test]
    fn accepts_only_complete_images_of_the_requested_format() {
        let png = STANDARD.encode(PNG);
        let jpeg = STANDARD.decode(JPEG).unwrap();
        assert_eq!(
            decode_images(vec![png.clone()], ImageKind::Png).unwrap()[0],
            PNG
        );
        assert_eq!(
            decode_images(vec![JPEG.into()], ImageKind::Jpeg).unwrap()[0],
            jpeg
        );
        assert!(decode_images(vec![png.clone()], ImageKind::Jpeg).is_err());
        assert!(decode_images(vec![JPEG.into()], ImageKind::Png).is_err());
        assert!(decode_images(
            vec![STANDARD.encode(&jpeg[..jpeg.len() - 2])],
            ImageKind::Jpeg
        )
        .is_err());
        for invalid in [
            String::new(),
            format!("data:image/png;base64,{png}"),
            STANDARD.encode(b"<svg/>"),
            STANDARD.encode(&PNG[..PNG.len() - 12]),
            STANDARD.encode([PNG, b"trailing"].concat()),
        ] {
            assert!(decode_images(vec![png.clone(), invalid], ImageKind::Png).is_err());
        }
    }

    #[test]
    fn rejects_empty_or_excessive_batches() {
        assert!(decode_images(vec![], ImageKind::Png).is_err());
        assert!(
            decode_images(vec![String::new(); MAX_CARDS + 1], ImageKind::Png)
                .unwrap_err()
                .contains("500")
        );
        let oversized = "A".repeat(MAX_ASSET_BYTES.div_ceil(3) * 4 + 1);
        assert!(decode_images(vec![oversized], ImageKind::Png)
            .unwrap_err()
            .contains("20 MiB"));
    }

    #[test]
    fn bounds_pixel_count_and_chunk_lengths_before_reading_the_payload() {
        assert!(valid_dimensions(1080, 15000));
        assert!(!valid_dimensions(u32::MAX, u32::MAX));
        let mut data = PNG.to_vec();
        data[16..20].copy_from_slice(&0u32.to_be_bytes());
        assert!(!complete_png(&data));
        let mut data = PNG.to_vec();
        data[33..37].copy_from_slice(&u32::MAX.to_be_bytes());
        assert!(!complete_png(&data));
    }

    #[test]
    fn access_denied_only_counts_as_a_conflict_when_the_target_exists() {
        let parent = tempfile::tempdir().unwrap();
        let denied = io::Error::from(io::ErrorKind::PermissionDenied);
        assert!(name_conflict(&denied, parent.path()));
        assert!(!name_conflict(&denied, &parent.path().join("missing")));
    }

    #[test]
    fn neutralizes_windows_device_names_even_with_extensions() {
        for name in ["CON", "nul.txt", "Com1", "LPT²", "AUX .notes", "CONOUT$"] {
            assert_eq!(safe_name(name), format!("_{name}"));
        }
        assert_eq!(safe_name(" . 随记 . "), "随记");
        assert_eq!(safe_name("COM10"), "COM10");
        assert_eq!(safe_name("..."), "未命名");
    }

    #[test]
    fn batch_uses_one_safe_child_and_preserves_existing_entries() {
        for raw in ["../..", "/tmp/sub", r"C:\temp\foo", "a:b", ".", ""] {
            let name = safe_name(raw);
            assert!(!name.contains(['/', '\\', ':']));
            assert_eq!(Path::new(&name).file_name().unwrap(), name.as_str());
        }
        let parent = tempfile::tempdir().unwrap();
        let root = parent.path();
        fs::create_dir(root.join("随记")).unwrap();
        fs::write(root.join("随记/01.png"), b"original").unwrap();
        fs::write(root.join("随记 (2)"), b"file").unwrap();
        let images = vec![PNG.to_vec(), PNG.to_vec()];
        assert!(save_batch(root, "随记", "png", images).unwrap());
        assert_eq!(fs::read(root.join("随记/01.png")).unwrap(), b"original");
        assert_eq!(fs::read(root.join("随记 (2)")).unwrap(), b"file");
        for file in ["01.png", "02.png"] {
            assert_eq!(fs::read(root.join("随记 (3)").join(file)).unwrap(), PNG);
        }
        assert_eq!(fs::read_dir(root).unwrap().count(), 3);
    }

    #[test]
    fn failed_publication_removes_the_staged_batch() {
        let parent = tempfile::tempdir().unwrap();
        let images = vec![PNG.to_vec(), PNG.to_vec()];
        // Simulate a failure in the last rename, after both files were written.
        assert!(save_batch(parent.path(), "missing/subfolder", "png", images).is_err());
        assert_eq!(fs::read_dir(parent.path()).unwrap().count(), 0);
    }
}
