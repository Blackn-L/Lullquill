//! 暴露给前端的 Tauri 命令。业务逻辑尽量下沉到 `engine` / `fs_ops` / `url_policy` / `startup` 以便单测。
//!
//! 文本分析、源码分析与 Markdown 读写都是阻塞型工作（CPU 计算或同步文件 I/O），
//! 统一通过 `tauri::async_runtime::spawn_blocking` 投递到阻塞线程池执行，
//! 异步命令只等待其 JoinHandle，不在异步工作线程或窗口消息循环上做重活，也不跨 `.await` 持锁。

use std::path::Path;

use tauri::{AppHandle, WebviewWindow};

use crate::close_state::CloseState;
use crate::engine::{self, SourceAnalysis, TextStats};
use crate::fs_ops::{self, MarkdownFile};
use crate::startup;
use crate::url_policy;

/// 把阻塞任务交给 Tauri 的阻塞线程池，并把 JoinError（例如任务 panic 或被取消）翻译成中文错误。
async fn run_blocking<T, F>(action: &str, task: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> T + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|err| format!("{action}：后台任务异常终止（{err}）"))
}

/// 统计纯文本的字数与字符数。返回 `{ words, chars }`，口径与前端 `countTextStats` 一致。
///
/// CPU 统计在阻塞线程池执行，不占用窗口消息循环 / 异步运行时工作线程。
#[tauri::command]
pub async fn count_text_stats(text: String) -> Result<TextStats, String> {
    run_blocking("统计文本字数失败", move || {
        engine::count_text_stats(&text)
    })
    .await
}

/// 源码模式分析：一次返回 `{ stats, headings, normalized }`，不构建 ProseMirror 文档。
///
/// 解析、标题扫描与归一化都是同步计算，整体在阻塞线程池执行。
#[tauri::command]
pub async fn analyze_source(source: String) -> Result<SourceAnalysis, String> {
    run_blocking("分析 Markdown 源码失败", move || {
        engine::analyze_source(&source)
    })
    .await
}

/// 读取 Markdown 文件。返回 `{ path, name, content }`，换行已统一为 LF；失败返回中文错误。
///
/// 同步文件 I/O 在阻塞线程池执行，避免大文件读取卡住界面。
#[tauri::command]
pub async fn read_markdown_file(path: String) -> Result<MarkdownFile, String> {
    run_blocking("读取文件失败", move || {
        fs_ops::read_markdown(Path::new(&path))
    })
    .await?
}

/// 写入 Markdown 文件（UTF-8 无 BOM）。路径无扩展名时自动补 `.md`，返回最终写入路径。
///
/// 落盘采用同目录临时文件 + 写盘同步 + 原子替换（见 [`fs_ops::write_markdown`]），
/// 整个过程在阻塞线程池执行。
#[tauri::command]
pub async fn write_markdown_file(path: String, content: String) -> Result<String, String> {
    run_blocking("保存文件失败", move || {
        fs_ops::write_markdown(Path::new(&path), &content)
    })
    .await?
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
