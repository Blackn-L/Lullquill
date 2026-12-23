//! 暴露给前端的 Tauri 命令。业务逻辑尽量下沉到 `fs_ops` / `url_policy` / `startup` 以便单测。

use std::path::Path;

use tauri::{AppHandle, WebviewWindow};

use crate::close_state::CloseState;
use crate::fs_ops::{self, MarkdownFile};
use crate::startup;
use crate::url_policy;

/// 读取 Markdown 文件。返回 `{ path, name, content }`，换行已统一为 LF；失败返回中文错误。
#[tauri::command]
pub fn read_markdown_file(path: String) -> Result<MarkdownFile, String> {
    fs_ops::read_markdown(Path::new(&path))
}

/// 写入 Markdown 文件（UTF-8 无 BOM）。路径无扩展名时自动补 `.md`，返回最终写入路径。
#[tauri::command]
pub fn write_markdown_file(path: String, content: String) -> Result<String, String> {
    fs_ops::write_markdown(Path::new(&path), &content)
}

/// 仅允许 http/https/mailto 链接，交给系统默认程序打开。
///
/// 白名单校验通过后调用 `open::that_detached`：在 Windows 上（启用 `shellexecute-on-windows`）
/// 直接以 URL 作为 `lpFile` 调用 ShellExecuteExW，不经过 cmd/PowerShell，也不拼接命令行，
/// 地址中的 `&`、`?` 等字符不会被 shell 解释；函数立即返回，不等待浏览器/邮件客户端退出。
/// 声明为 async，使系统调用在异步运行时工作线程上执行，不阻塞窗口消息循环。
#[tauri::command]
pub async fn open_external(url: String) -> Result<(), String> {
    let target = url_policy::validate_external_url(&url)?;
    open::that_detached(target).map_err(|err| format!("无法调用系统默认程序打开链接：{err}"))
}

/// 返回启动参数里第一个看起来是文件的参数（已跳过程序自身路径 argv[0]）；没有则为 null。
#[tauri::command]
pub fn get_startup_file() -> Option<String> {
    let args: Vec<String> = std::env::args_os()
        .skip(1)
        .map(|arg| arg.to_string_lossy().into_owned())
        .collect();
    startup::pick_startup_file(&args)
}

/// 让当前窗口开始拖动（配合前端自绘标题栏的 mousedown）。
#[tauri::command]
pub fn start_drag(window: WebviewWindow) -> Result<(), String> {
    window
        .start_dragging()
        .map_err(|err| format!("无法开始拖动窗口：{err}"))
}

/// 最小化当前窗口。
#[tauri::command]
pub fn minimize_window(window: WebviewWindow) -> Result<(), String> {
    window
        .minimize()
        .map_err(|err| format!("无法最小化窗口：{err}"))
}

/// 在最大化与还原之间切换，返回切换后的“是否最大化”。
#[tauri::command]
pub fn toggle_maximize_window(window: WebviewWindow) -> Result<bool, String> {
    let maximized = window
        .is_maximized()
        .map_err(|err| format!("无法读取窗口的最大化状态：{err}"))?;
    if maximized {
        window
            .unmaximize()
            .map_err(|err| format!("无法还原窗口：{err}"))?;
    } else {
        window
            .maximize()
            .map_err(|err| format!("无法最大化窗口：{err}"))?;
    }
    Ok(!maximized)
}

/// 真正关闭窗口并退出应用：先标记“强制关闭”，使 `CloseRequested` 处理器放行本次关闭，
/// 因此不会再 emit `app-close-requested`，不会与前端确认流程形成死循环。
#[tauri::command]
pub fn force_close(
    window: WebviewWindow,
    app: AppHandle,
    close_state: tauri::State<'_, CloseState>,
) -> Result<(), String> {
    close_state.request_force_close();

    if let Err(close_err) = window.close() {
        // `close()` 只是投递关闭消息；投递失败时退回到不触发任何事件的 destroy/exit。
        eprintln!("[Lullquill] 关闭窗口失败，改为直接退出应用：{close_err}");
        if window.destroy().is_err() {
            app.exit(0);
        }
    }
    Ok(())
}
