//! Lullquill 桌面外壳入口。
//!
//! 仅负责窗口、生命周期事件、原生对话框插件与自定义命令注册；Markdown 编辑体验全部在前端完成。

// 正式构建时隐藏控制台窗口；调试构建保留控制台便于查看日志。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod assets;
mod card_export;
mod close_state;
mod commands;
mod document_actions;
mod engine;
mod events;
mod file_stamp;
mod folder;
mod fs_ops;
mod noreplace;
mod path_lock;
mod printing;
mod recovery;
mod startup;
mod updates;
mod url_policy;
mod versions;

use close_state::CloseState;

fn main() {
    tauri::Builder::default()
        // 必须先转交二次启动的参数，再初始化窗口和其他插件。
        .plugin(tauri_plugin_single_instance::init(startup::forward_launch))
        .manage(startup::OpenFiles::from_process())
        // 原生打开/保存对话框（前端通过 @tauri-apps/plugin-dialog 的 open / save 调用）。
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::UpdateState::default())
        .manage(printing::PdfPreview::default())
        .setup(|app| {
            versions::init(app.handle());
            Ok(())
        })
        // 记录是否已由前端确认强制关闭，决定 CloseRequested 是拦截还是放行。
        .manage(CloseState::new())
        .invoke_handler(tauri::generate_handler![
            commands::count_text_stats,
            commands::analyze_source,
            commands::read_markdown_file,
            commands::write_markdown_file,
            // 同文件夹 Markdown 快速选择（只读列目录）
            folder::list_folder_markdown_files,
            // 同文件夹 Markdown 快速菜单：打开文件位置、重命名
            document_actions::open_document_location,
            document_actions::rename_markdown_file,
            commands::open_external,
            updates::check_for_updates,
            updates::download_update,
            updates::cancel_update,
            updates::install_update,
            startup::take_open_files,
            commands::start_drag,
            commands::minimize_window,
            commands::toggle_maximize_window,
            commands::force_close,
            // 崩溃恢复草稿
            commands::save_recovery_snapshot,
            commands::list_recovery_snapshots,
            commands::delete_recovery_snapshot,
            versions::list_versions,
            versions::read_version,
            versions::clear_versions,
            // 外部修改检测与带校验保存
            commands::file_stamp,
            commands::write_markdown_file_checked,
            assets::save_with_images::write_markdown_with_images_checked,
            printing::print_document,
            printing::preview_pdf,
            printing::discard_pdf_preview,
            printing::export_html,
            card_export::export_card_images,
            commands::read_export_image,
            // 图片资源管理
            commands::save_image_asset,
            commands::import_image_asset_file,
            commands::list_image_assets,
            commands::rename_image_asset,
            commands::trash_image_assets,
            assets::repair_images::list_trashed_images,
            assets::repair_images::restore_trashed_image,
            assets::repair_images::repair_missing_image,
        ])
        .on_window_event(events::handle_window_event)
        .build(tauri::generate_context!())
        .expect("Lullquill 启动失败")
        .run(|_app, _event| {
            #[cfg(target_os = "macos")]
            match _event {
                tauri::RunEvent::Opened { urls } => startup::open_urls(_app, urls),
                tauri::RunEvent::Reopen { .. } => startup::focus_main(_app),
                _ => {}
            }
        });
}
