//! 暴露给前端的 Tauri 命令。业务逻辑尽量下沉到 `engine` / `fs_ops` / `url_policy` / `startup` 以便单测。
//!
//! 文本分析、源码分析与 Markdown 读写都是阻塞型工作（CPU 计算或同步文件 I/O），
//! 统一通过 `tauri::async_runtime::spawn_blocking` 投递到阻塞线程池执行，
//! 异步命令只等待其 JoinHandle，不在异步工作线程或窗口消息循环上做重活，也不跨 `.await` 持锁。

use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager, WebviewWindow};

use crate::assets::{self, ImageAsset};
use crate::close_state::CloseState;
use crate::engine::{self, SourceAnalysis, TextStats};
use crate::file_stamp::{self as file_stamps, FileStamp, WriteOutcome};
use crate::fs_ops::{self, MarkdownFile};
use crate::recovery::{self, RecoverySnapshot};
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

#[tauri::command]
pub async fn read_export_image(
    document_path: String,
    relative_path: String,
) -> Result<String, String> {
    run_blocking("读取导出图片失败", move || {
        assets::read_export_image(Path::new(&document_path), &relative_path)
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

// ---------------------------------------------------------------------------
// 崩溃恢复草稿：只读写应用数据目录下的 recovery/，绝不触碰原文档路径。
// ---------------------------------------------------------------------------

/// 解析 `app_data_dir()/recovery`；应用数据目录不可用时返回中文错误。
fn recovery_base_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|err| format!("无法确定应用数据目录，无法访问恢复快照：{err}"))?;
    Ok(recovery::recovery_dir(&data_dir))
}

/// 保存（或原子替换）一份崩溃恢复快照到 `recovery/<id>.json`。
///
/// `id` 只允许小写 `[a-z0-9_-]{1,128}`（大写字母会被拒绝，避免大小写不敏感文件系统上
/// `doc` / `DOC` 落到同一个文件）；落盘序列化、校验与同步 I/O 全部在阻塞线程池执行。
#[tauri::command]
pub async fn save_recovery_snapshot(
    app: AppHandle,
    snapshot: RecoverySnapshot,
) -> Result<(), String> {
    let base = recovery_base_dir(&app)?;
    run_blocking("保存恢复快照失败", move || {
        recovery::save_snapshot(&base, &snapshot)
    })
    .await?
}

/// 列出全部有效恢复快照，按 `updatedAt` 降序；损坏/非法条目被跳过而不影响其它快照。
#[tauri::command]
pub async fn list_recovery_snapshots(app: AppHandle) -> Result<Vec<RecoverySnapshot>, String> {
    let base = recovery_base_dir(&app)?;
    run_blocking("读取恢复快照列表失败", move || {
        recovery::list_snapshots(&base)
    })
    .await?
}

/// 删除指定恢复快照；不存在时同样成功（幂等）。
#[tauri::command]
pub async fn delete_recovery_snapshot(app: AppHandle, id: String) -> Result<(), String> {
    let base = recovery_base_dir(&app)?;
    run_blocking("删除恢复快照失败", move || {
        recovery::delete_snapshot(&base, &id)
    })
    .await?
}

// ---------------------------------------------------------------------------
// 外部修改检测与带校验保存。
// ---------------------------------------------------------------------------

/// 读取文件状态基线 `{ path, exists, fingerprint, size, modifiedMs }`。
///
/// 路径按与保存一致的规则补全 `.md` 并词法绝对化；文件不存在返回 `exists:false` 与全 `null` 字段。
#[tauri::command]
pub async fn file_stamp(path: String) -> Result<FileStamp, String> {
    run_blocking("读取文件状态失败", move || {
        file_stamps::file_stamp(Path::new(&path))
    })
    .await?
}

/// 带外部修改校验的原子 Markdown 保存，返回 `written` 或 `conflict` 两种结果。
///
/// 指纹读取、冲突判定与同目录临时文件 + `sync_all` + `rename` 落盘都在同一个阻塞任务里完成，
/// 并在进程内按最终目标路径持锁串行化，因此本进程内的并发调用（以及拆分多次 IPC 的写法）不会在
/// 检查与写入之间留下 TOCTOU 窗口。边界：其它进程在本进程读取指纹之后、`rename` 提交之前直接
/// 改写同一文件仍可能竞态——普通文件没有通用的原子 compare-and-swap，这里无法对外部进程严格
/// 线性化；原子替换只保证不会留下半截文件。`overwrite = true` 表示用户已明确选择强制覆盖。
#[tauri::command]
pub async fn write_markdown_file_checked(
    path: String,
    content: String,
    expected_fingerprint: Option<String>,
    overwrite: bool,
) -> Result<WriteOutcome, String> {
    run_blocking("保存文件失败", move || {
        file_stamps::write_markdown_checked(
            Path::new(&path),
            &content,
            expected_fingerprint.as_deref(),
            overwrite,
        )
    })
    .await?
}

// ---------------------------------------------------------------------------
// 图片资源管理：所有读写都限定在当前文档同级、经校验的真实 assets/ 与 .lullquill-trash/ 目录内
// （大小写不敏感文件系统上已有真实目录的大小写变体按其磁盘实际路径使用）。
// ---------------------------------------------------------------------------

/// 把粘贴/上传的图片（原始 Base64 或 Data URL）保存为文档同级 `assets/<file>`，返回资源描述。
#[tauri::command]
pub async fn save_image_asset(
    document_path: String,
    data_base64: String,
    suggested_name: Option<String>,
) -> Result<ImageAsset, String> {
    run_blocking("保存图片资源失败", move || {
        assets::save_image_asset(
            Path::new(&document_path),
            &data_base64,
            suggested_name.as_deref(),
        )
    })
    .await?
}

/// 导入本地图片文件（例如系统拖放的路径）到 `assets/`，返回不暴露源路径的资源描述。
#[tauri::command]
pub async fn import_image_asset_file(
    document_path: String,
    source_path: String,
) -> Result<ImageAsset, String> {
    run_blocking("导入图片资源失败", move || {
        assets::import_image_asset_file(Path::new(&document_path), Path::new(&source_path))
    })
    .await?
}

/// 列出当前文档同级真实 `assets/` 目录中的图片资源，按文件名升序；目录不存在时返回空列表，
/// 目录为符号链接/重解析点、非目录或指向文档根之外时返回中文错误。
#[tauri::command]
pub async fn list_image_assets(document_path: String) -> Result<Vec<ImageAsset>, String> {
    run_blocking("读取图片资源列表失败", move || {
        assets::list_image_assets(Path::new(&document_path))
    })
    .await?
}

/// 重命名 `assets/` 中的图片资源，返回新的相对路径 `assets/<new_file_name>`。
#[tauri::command]
pub async fn rename_image_asset(
    document_path: String,
    relative_path: String,
    new_file_name: String,
) -> Result<String, String> {
    run_blocking("重命名图片资源失败", move || {
        assets::rename_image_asset(Path::new(&document_path), &relative_path, &new_file_name)
    })
    .await?
}

/// 把指定资源移入可恢复回收站 `.lullquill-trash/assets/<unix_ms>/`，返回实际移动的相对路径。
#[tauri::command]
pub async fn trash_image_assets(
    document_path: String,
    relative_paths: Vec<String>,
) -> Result<Vec<String>, String> {
    run_blocking("将图片资源移到回收站失败", move || {
        assets::trash_image_assets(Path::new(&document_path), &relative_paths)
    })
    .await?
}
