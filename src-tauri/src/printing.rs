//! Keep the destination chosen in the system dialog on the native side. A print
//! backend may leave a partial file even when reporting success, so it only
//! sees a private staging path. HTML and validated PDFs share atomic publication.

use crate::{file_stamp, fs_ops, path_lock};
use serde::Deserialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{async_runtime, ipc::Response, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(windows)]
mod windows;

#[cfg(target_os = "linux")]
use linux as platform;
#[cfg(target_os = "macos")]
use macos as platform;
#[cfg(windows)]
use windows as platform;

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrintOptions {
    pub width_mm: f64,
    pub height_mm: f64,
    pub margin_mm: f64,
    pub page_numbers: bool,
}

impl PrintOptions {
    fn validate(self) -> Result<(), String> {
        if !(100.0..=420.0).contains(&self.width_mm)
            || !(100.0..=420.0).contains(&self.height_mm)
            || !(0.0..=40.0).contains(&self.margin_mm)
        {
            return Err("纸张或页边距设置无效。".into());
        }
        Ok(())
    }
}

pub(crate) struct Destination {
    path: PathBuf,
    expected: Option<String>,
}

impl Destination {
    fn from_dialog(
        mut path: PathBuf,
        extension: &str,
        source: Option<&Path>,
    ) -> Result<Self, String> {
        if !path.is_absolute() || path.file_name().is_none() {
            return Err("请选择本地文件。".into());
        }
        let added_extension = path.extension().is_none();
        if added_extension {
            path.set_extension(extension);
        } else if !path
            .extension()
            .and_then(|s| s.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case(extension))
        {
            return Err(format!("请选择扩展名为 .{extension} 的文件。"));
        }

        let replace = match fs::symlink_metadata(&path) {
            Ok(meta) if !meta.is_file() => return Err("只能替换普通文件。".into()),
            Ok(_) if added_extension => {
                return Err(format!(
                    "补全 .{extension} 后文件已存在，请指定完整文件名。"
                ))
            }
            Ok(_) => true,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => false,
            Err(err) => return Err(fs_ops::describe_os_error(&err)),
        };
        if let Some(source) = source {
            if source == path
                || (replace
                    && fs::canonicalize(&path)
                        .is_ok_and(|target| fs::canonicalize(source).ok() == Some(target)))
            {
                return Err("导出文件与源文件同名，请选择其他位置。".into());
            }
        }
        let expected = if replace {
            Some(
                file_stamp::file_stamp(&path)?
                    .fingerprint
                    .ok_or("导出目标已删除，请重新选择。")?,
            )
        } else {
            None
        };
        Ok(Self { path, expected })
    }

    pub(crate) fn write(self, data: &[u8]) -> Result<bool, String> {
        path_lock::with_path_lock(&file_stamp::target_lock_key(&self.path), || {
            if self.expected.is_some() {
                // The system may take time to paginate after the overwrite prompt.
                if !fs::symlink_metadata(&self.path).is_ok_and(|meta| meta.is_file())
                    || file_stamp::file_stamp(&self.path)?.fingerprint != self.expected
                {
                    return Err("导出期间目标文件已变化，请重新选择。".into());
                }
                fs_ops::write_bytes_atomic(&self.path, data)
                    .map_err(|e| format!("导出失败：{}", fs_ops::describe_os_error(&e)))?;
            } else if !fs_ops::create_bytes_if_absent(&self.path, data)? {
                return Err("目标文件刚刚被创建，请重新选择。".into());
            }
            Ok(true)
        })
    }
}

pub(crate) async fn choose_destination(
    window: &WebviewWindow,
    name: String,
    extension: &'static str,
    source: Option<PathBuf>,
) -> Result<Option<Destination>, String> {
    let kind = match extension {
        "png" | "jpg" | "jpeg" => "图片",
        _ => "文档",
    };
    let label = format!("{} {kind}", extension.to_ascii_uppercase());
    let filename = Path::new(&name)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("未命名");
    let (tx, mut rx) = async_runtime::channel(1);
    window
        .dialog()
        .file()
        .set_parent(window)
        .set_title(format!("导出 {label}"))
        .add_filter(label, &[extension])
        .set_file_name(format!("{filename}.{extension}"))
        .save_file(move |path| {
            let _ = tx.try_send(path);
        });
    let Some(file) = rx.recv().await.ok_or("导出对话框已关闭。")? else {
        return Ok(None);
    };
    let path = file.into_path().map_err(|_| "请选择本地文件。")?;
    async_runtime::spawn_blocking(move || {
        Destination::from_dialog(path, extension, source.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?
    .map(Some)
}

#[tauri::command]
pub async fn export_html(
    window: WebviewWindow,
    name: String,
    document_path: Option<PathBuf>,
    html: String,
) -> Result<bool, String> {
    let Some(target) = choose_destination(&window, name, "html", document_path).await? else {
        return Ok(false);
    };
    async_runtime::spawn_blocking(move || target.write(html.as_bytes()))
        .await
        .map_err(|e| e.to_string())?
}

fn read_pdf(path: &Path) -> Result<Vec<u8>, String> {
    let data = fs::read(path)
        .map_err(|e| format!("无法读取生成的 PDF：{}", fs_ops::describe_os_error(&e)))?;
    let end = data
        .iter()
        .rposition(|b| !b.is_ascii_whitespace())
        .map_or(0, |i| i + 1);
    if !data.starts_with(b"%PDF-") || !data[..end].ends_with(b"%%EOF") {
        return Err("系统未能生成完整的 PDF，请重试。".into());
    }
    Ok(data)
}

async fn generate_pdf(window: WebviewWindow, options: PrintOptions) -> Result<Vec<u8>, String> {
    let mut builder = tempfile::Builder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        builder.permissions(fs::Permissions::from_mode(0o700));
    }
    let spool = builder
        .prefix("lullquill-")
        .tempdir()
        .map_err(|e| format!("无法创建 PDF 临时目录：{}", fs_ops::describe_os_error(&e)))?;
    let path = spool.path().join("document.pdf");
    platform::output(window, Some(path.clone()), options).await?;
    async_runtime::spawn_blocking(move || {
        let _spool = spool;
        read_pdf(&path)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Keep only the current validated PDF. The WebView receives a copy for display
/// and can refer to it by ID, never by a filesystem path or replacement bytes.
#[derive(Default)]
pub struct PdfPreview(Mutex<Option<(u32, Vec<u8>)>>);

impl PdfPreview {
    fn store(&self, id: u32, data: Vec<u8>) -> Result<(), String> {
        *self.0.lock().map_err(|_| "PDF 预览不可用")? = Some((id, data));
        Ok(())
    }

    fn take(&self, id: u32) -> Result<Option<Vec<u8>>, String> {
        let mut preview = self.0.lock().map_err(|_| "PDF 预览不可用")?;
        Ok(preview.take_if(|(key, _)| *key == id).map(|(_, data)| data))
    }
}

#[tauri::command]
pub async fn preview_pdf(
    window: WebviewWindow,
    previews: State<'_, PdfPreview>,
    preview_id: u32,
    options: PrintOptions,
) -> Result<Response, String> {
    options.validate()?;
    let data = generate_pdf(window, options).await?;
    previews.store(preview_id, data.clone())?;
    Ok(Response::new(data))
}

#[tauri::command]
pub fn discard_pdf_preview(previews: State<'_, PdfPreview>, preview_id: u32) -> Result<(), String> {
    previews.take(preview_id)?;
    Ok(())
}

#[tauri::command]
pub async fn print_document(
    window: WebviewWindow,
    previews: State<'_, PdfPreview>,
    name: Option<String>,
    document_path: Option<PathBuf>,
    options: PrintOptions,
    preview_id: Option<u32>,
) -> Result<bool, String> {
    options.validate()?;
    let Some(name) = name else {
        platform::output(window, None, options).await?;
        return Ok(true);
    };
    let Some(target) = choose_destination(&window, name, "pdf", document_path).await? else {
        return Ok(false);
    };
    let data = match preview_id {
        Some(id) => previews.take(id)?.ok_or("预览已过期，请重新导出。")?,
        None => generate_pdf(window, options).await?,
    };
    async_runtime::spawn_blocking(move || target.write(&data))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn export_destination_cannot_replace_source_or_guess_an_overwrite() {
        let dir = tempfile::tempdir().unwrap();
        let name = dir.path().join("文章");
        let source = name.with_extension("md");
        let html = name.with_extension("html");
        fs::write(&source, "草稿").unwrap();
        assert!(Destination::from_dialog(source.clone(), "html", Some(&source)).is_err());
        let target = Destination::from_dialog(name.clone(), "html", Some(&source)).unwrap();
        assert_eq!(target.path, html);
        fs::write(&html, "其他文件").unwrap();
        assert!(target.write(b"new").is_err());
        assert!(Destination::from_dialog(name, "html", Some(&source)).is_err());
        assert!(Destination::from_dialog(html.clone(), "html", Some(&html)).is_err());
        assert_eq!(fs::read_to_string(&html).unwrap(), "其他文件");
        let chosen = Destination::from_dialog(html.clone(), "html", Some(&source)).unwrap();
        fs::write(&html, "外部编辑").unwrap();
        assert!(chosen.write(b"stale").is_err());
        assert_eq!(fs::read_to_string(&html).unwrap(), "外部编辑");
        let chosen = Destination::from_dialog(html.clone(), "html", Some(&source)).unwrap();
        chosen.write("新内容".as_bytes()).unwrap();
        assert_eq!(fs::read_to_string(&html).unwrap(), "新内容");
        assert_eq!(fs::read_to_string(source).unwrap(), "草稿");
    }

    #[test]
    fn partial_pdf_never_replaces_a_valid_destination() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("原稿.PDF");
        let temp = dir.path().join("new.pdf");
        fs::write(&path, "原件").unwrap();
        let target = || Destination::from_dialog(path.clone(), "pdf", None).unwrap();
        for data in ["", "%PDF-1.7\n", "html\n%%EOF"] {
            fs::write(&temp, data).unwrap();
            assert!(read_pdf(&temp)
                .and_then(|data| target().write(&data))
                .is_err());
            assert_eq!(fs::read_to_string(&path).unwrap(), "原件");
        }
        let complete = "%PDF-1.7\ncontent\n%%EOF\n";
        fs::write(&temp, complete).unwrap();
        target().write(&read_pdf(&temp).unwrap()).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), complete);
    }

    #[test]
    fn only_the_selected_preview_can_be_published_once() {
        let previews = PdfPreview::default();
        previews.store(1, b"first".to_vec()).unwrap();
        let data = b"%PDF-1.7\nsecond\n%%EOF\n";
        previews.store(2, data.to_vec()).unwrap();
        assert!(previews.take(1).unwrap().is_none());
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("preview.pdf");
        let target = Destination::from_dialog(path.clone(), "pdf", None).unwrap();
        target.write(&previews.take(2).unwrap().unwrap()).unwrap();
        assert_eq!(fs::read(path).unwrap(), data);
        assert!(previews.take(2).unwrap().is_none());
    }

    #[test]
    fn reject_bad_page_geometry() {
        let mut options: PrintOptions = serde_json::from_str(
            r#"{"widthMm":297,"heightMm":210,"marginMm":18,"pageNumbers":true}"#,
        )
        .unwrap();
        assert!(options.validate().is_ok());
        options.margin_mm = -5.;
        assert!(options.validate().is_err());
        options.margin_mm = 12.;
        options.width_mm = f64::NAN;
        assert!(options.validate().is_err());
    }
}
