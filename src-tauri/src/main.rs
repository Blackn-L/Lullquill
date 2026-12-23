//! Lullquill 桌面外壳入口。
//!
//! 仅负责窗口、生命周期事件、原生对话框插件与自定义命令注册；Markdown 编辑体验全部在前端完成。

// 正式构建时隐藏控制台窗口；调试构建保留控制台便于查看日志。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod close_state;
mod commands;
mod engine;
mod events;
mod fs_ops;
mod startup;
mod url_policy;

use close_state::CloseState;

fn main() {
    tauri::Builder::default()
        // 原生打开/保存对话框（前端通过 @tauri-apps/plugin-dialog 的 open / save 调用）。
        .plugin(tauri_plugin_dialog::init())
        // 记录是否已由前端确认强制关闭，决定 CloseRequested 是拦截还是放行。
        .manage(CloseState::new())
        .invoke_handler(tauri::generate_handler![
            commands::count_text_stats,
            commands::analyze_source,
            commands::read_markdown_file,
            commands::write_markdown_file,
            commands::open_external,
            commands::get_startup_file,
            commands::start_drag,
            commands::minimize_window,
            commands::toggle_maximize_window,
            commands::force_close,
        ])
        .on_window_event(events::handle_window_event)
        .run(tauri::generate_context!())
        .expect("Lullquill 启动失败");
}
