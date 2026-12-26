use std::cell::Cell;
use std::path::{Path, PathBuf};
use std::rc::Rc;

use gtk::prelude::{GtkSettingsExt, ObjectExt, WidgetExt};
use gtk::{glib, PageOrientation, PageSetup, PaperSize, PrintSettings, Unit};
use tauri::async_runtime::{channel, Sender};
use webkit2gtk::{PrintOperation, PrintOperationExt, PrintOperationResponse, WebView};

use super::PrintOptions;

pub(super) async fn output(
    window: tauri::WebviewWindow,
    path: Option<PathBuf>,
    options: PrintOptions,
) -> Result<(), String> {
    let (done, mut result) = channel(1);
    window
        .with_webview(move |webview| {
            let view = webview.inner();
            // 对话框会运行嵌套的 GTK 事件循环，先退出 Tauri 的窗口回调。
            glib::idle_add_local_once(move || start(&view, path.as_deref(), options, done));
        })
        .map_err(|error| format!("无法启动打印：{error}"))?;
    result
        .recv()
        .await
        .ok_or_else(|| "打印任务已中断".to_string())?
}

fn start(
    view: &WebView,
    path: Option<&Path>,
    options: PrintOptions,
    done: Sender<Result<(), String>>,
) {
    if !view.is_realized() {
        let _ = done.try_send(Err("打印窗口已关闭或尚未就绪".into()));
        return;
    }
    let operation = PrintOperation::new(view);
    operation.set_page_setup(&page_setup(options));
    on_complete(&operation, done.clone());
    if let Some(path) = path {
        if let Err(error) = print_to_file(&operation, path) {
            let _ = done.try_send(Err(error));
        }
        return;
    }

    // WebKit 自动使用当前 WebView 的顶层窗口，确认后自动提交，取消时没有 finished。
    let result = match operation.run_dialog(None::<&gtk::Window>) {
        PrintOperationResponse::Print => return,
        PrintOperationResponse::Cancel => Ok(()),
        _ => Err("无法获取打印对话框的结果".into()),
    };
    let _ = done.try_send(result);
}

fn on_complete(operation: &PrintOperation, done: Sender<Result<(), String>>) {
    // failed 先于 finished，且找不到打印机时可能在 print() 内同步触发。
    let failure = Rc::new(Cell::new(None));
    let error_slot = failure.clone();
    operation.connect_failed(move |_, error| {
        error_slot.set(Some(format!("打印失败：{error}")));
    });
    operation.connect_finished(move |_| {
        let _ = done.try_send(failure.take().map_or(Ok(()), Err));
    });
}

fn print_to_file(operation: &PrintOperation, path: &Path) -> Result<(), String> {
    let uri = glib::filename_to_uri(path, None)
        .map_err(|error| format!("无法设置 PDF 输出路径：{error}"))?;
    let settings = PrintSettings::new();
    settings.set_printer(&glib::dgettext(Some("gtk30"), "Print to File"));
    settings.set(gtk::PRINT_SETTINGS_OUTPUT_FILE_FORMAT, Some("pdf"));
    settings.set(gtk::PRINT_SETTINGS_OUTPUT_URI, Some(&uri));
    operation.set_print_settings(&settings);

    // WebKit 按名称同步查找打印机。仅在查找期间加载文件后端，避免命中同名实体打印机。
    let system = gtk::Settings::default().ok_or("无法读取 GTK 打印设置")?;
    let previous = system.gtk_print_backends();
    let _freeze = system.freeze_notify();
    system.set_gtk_print_backends(Some("file"));
    let result = if system.gtk_print_backends().as_deref() == Some("file") {
        operation.print();
        Ok(())
    } else {
        Err("无法启用 GTK 文件打印后端".into())
    };
    system.reset_property("gtk-print-backends");
    if system.gtk_print_backends() != previous {
        system.set_gtk_print_backends(previous.as_deref());
    }
    result
}

fn page_setup(options: PrintOptions) -> PageSetup {
    // WebKitGTK 没有独立的页码设置，由前端 @page 控制。
    let _ = options.page_numbers;
    // GTK 单独记录纸张方向，纸张本身使用纵向尺寸。
    let (width, height, orientation) = if options.width_mm > options.height_mm {
        (
            options.height_mm,
            options.width_mm,
            PageOrientation::Landscape,
        )
    } else {
        (
            options.width_mm,
            options.height_mm,
            PageOrientation::Portrait,
        )
    };
    let paper = PaperSize::paper_sizes(false)
        .into_iter()
        .find(|paper| {
            (paper.width(Unit::Mm) - width).abs() < 0.01
                && (paper.height(Unit::Mm) - height).abs() < 0.01
        })
        .unwrap_or_else(|| PaperSize::new_custom("lullquill", "自定义", width, height, Unit::Mm));
    let setup = PageSetup::new();
    setup.set_paper_size(&paper);
    setup.set_orientation(orientation);
    setup.set_left_margin(options.margin_mm, Unit::Mm);
    setup.set_right_margin(options.margin_mm, Unit::Mm);
    setup.set_top_margin(options.margin_mm, Unit::Mm);
    setup.set_bottom_margin(options.margin_mm, Unit::Mm);
    setup
}
