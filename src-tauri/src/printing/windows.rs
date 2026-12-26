//! Windows：在当前 WebView2 上异步打印，完成回调触发后临时 PDF 才可读取。

use super::PrintOptions;
use std::path::PathBuf;
use tauri::{async_runtime, webview::PlatformWebview, WebviewWindow};
use webview2_com::{
    Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Environment6, ICoreWebView2PrintToPdfCompletedHandler, ICoreWebView2_7,
    },
    PrintToPdfCompletedHandler,
};
use windows::core::{Interface, HSTRING};

pub(super) async fn output(
    window: WebviewWindow,
    path: Option<PathBuf>,
    options: PrintOptions,
) -> Result<(), String> {
    let Some(path) = path else {
        return window
            .print()
            .map_err(|e| format!("无法打开打印对话框：{e}"));
    };
    let file = HSTRING::from(path.as_path());
    if !path.is_absolute() || file.contains(&0) {
        return Err("PDF 临时文件路径无效".into());
    }

    // 提交失败时 WebView2 可能不会调用回调。两条路径共用一个通道，均不阻塞 UI 线程。
    let (sender, mut receiver) = async_runtime::channel(1);
    window
        .with_webview(move |webview| {
            let completed = sender.clone();
            let handler = PrintToPdfCompletedHandler::create(Box::new(move |status, success| {
                let result = match status {
                    Err(e) => Err(format!("导出 PDF 失败：{e}")),
                    Ok(()) if !success => Err("未能生成 PDF，请确认没有其他打印任务后重试".into()),
                    Ok(()) => Ok(()),
                };
                let _ = completed.try_send(result);
                Ok(())
            }));
            if let Err(e) = start_pdf(webview, &file, options, &handler) {
                let _ = sender.try_send(Err(format!("无法启动 WebView2 PDF 导出：{e}")));
            }
        })
        .map_err(|e| format!("无法访问打印窗口：{e}"))?;
    receiver.recv().await.ok_or("PDF 导出已中断")?
}

fn start_pdf(
    webview: PlatformWebview,
    file: &HSTRING,
    options: PrintOptions,
    handler: &ICoreWebView2PrintToPdfCompletedHandler,
) -> windows::core::Result<()> {
    const MM_PER_INCH: f64 = 25.4;
    let margin = options.margin_mm / MM_PER_INCH;
    // SAFETY: 所有 COM 调用均在 with_webview 的 UI 线程内完成。路径在调用期间有效，
    // WebView2 会为异步操作持有完成回调的引用。
    unsafe {
        let view: ICoreWebView2_7 = webview.controller().CoreWebView2()?.cast()?;
        let environment: ICoreWebView2Environment6 = webview.environment().cast()?;
        let settings = environment.CreatePrintSettings()?;
        // 宽高已按横竖方向调整，避免再旋转一次。
        settings.SetPageWidth(options.width_mm / MM_PER_INCH)?;
        settings.SetPageHeight(options.height_mm / MM_PER_INCH)?;
        settings.SetMarginTop(margin)?;
        settings.SetMarginBottom(margin)?;
        settings.SetMarginLeft(margin)?;
        settings.SetMarginRight(margin)?;
        settings.SetShouldPrintBackgrounds(true)?;
        // 页码由前端 @page 控制。原生页眉页脚会额外印出日期、标题和网址。
        let _ = options.page_numbers;
        settings.SetShouldPrintHeaderAndFooter(false)?;
        view.PrintToPdf(file, &settings, handler)
    }
}
