use std::{
    ffi::{c_char, c_void, CStr, CString},
    os::unix::ffi::OsStrExt,
    path::PathBuf,
    ptr,
};
use tauri::async_runtime::{channel, Sender};

use super::PrintOptions;

type Completion = Sender<Result<(), String>>;

extern "C" {
    fn lullquill_print(
        webview: *mut c_void,
        path: *const c_char,
        width_mm: f64,
        height_mm: f64,
        margin_mm: f64,
        page_numbers: bool,
        context: *mut c_void,
        complete: unsafe extern "C" fn(*mut c_void, *const c_char),
    );
}

// macos.m 在启动失败或打印结束时恰好回调一次，错误为静态 UTF-8 字符串。
unsafe extern "C" fn complete(context: *mut c_void, error: *const c_char) {
    let sender = unsafe { Box::from_raw(context.cast::<Completion>()) };
    let result = if error.is_null() {
        Ok(())
    } else {
        Err(unsafe { CStr::from_ptr(error) }
            .to_string_lossy()
            .into_owned())
    };
    let _ = sender.try_send(result);
}

pub(super) async fn output(
    window: tauri::WebviewWindow,
    path: Option<PathBuf>,
    options: PrintOptions,
) -> Result<(), String> {
    let path = path
        .map(|path| CString::new(path.as_os_str().as_bytes()))
        .transpose()
        .map_err(|_| "PDF 临时文件路径无效。")?;
    let (sender, mut receiver) = channel::<Result<(), String>>(1);
    window
        .with_webview(move |webview| {
            // 仅在主线程拿到 WKWebView 后移交发送端。原生侧在调用期间复制路径，
            // 并持有 WebView 直到 AppKit 完成打印。
            unsafe {
                lullquill_print(
                    webview.inner(),
                    path.as_ref().map_or(ptr::null(), |path| path.as_ptr()),
                    options.width_mm,
                    options.height_mm,
                    options.margin_mm,
                    options.page_numbers,
                    Box::into_raw(Box::new(sender)).cast(),
                    complete,
                );
            }
        })
        .map_err(|_| "无法访问打印窗口。")?;
    receiver.recv().await.ok_or("打印窗口已关闭。")?
}
