//! 窗口事件 → 前端事件桥接。

use tauri::{Emitter, Manager, Window, WindowEvent};

use crate::close_state::CloseState;

/// 系统方式请求关闭窗口（Alt+F4、任务栏关闭、`Window::close()` 等）。
pub const EVENT_CLOSE_REQUESTED: &str = "app-close-requested";
/// 窗口尺寸变化（含最大化/还原）后广播的最大化状态，payload 为 bool。
pub const EVENT_WINDOW_MAXIMIZED: &str = "window-maximized";

pub fn handle_window_event(window: &Window, event: &WindowEvent) {
    match event {
        WindowEvent::CloseRequested { api, .. } => {
            let state = window.state::<CloseState>();
            if state.should_intercept_close() {
                // 普通关闭：拦下来，交给前端做未保存确认。
                api.prevent_close();
                if let Err(err) = window.emit(EVENT_CLOSE_REQUESTED, ()) {
                    eprintln!("[Lullquill] 发送 {EVENT_CLOSE_REQUESTED} 事件失败：{err}");
                }
            }
            // 已经调用过 force_close：不拦截，让本次关闭真正完成。
        }
        WindowEvent::Resized(_) => {
            let maximized = match window.is_maximized() {
                Ok(value) => value,
                Err(err) => {
                    eprintln!("[Lullquill] 读取最大化状态失败：{err}");
                    false
                }
            };
            if let Err(err) = window.emit(EVENT_WINDOW_MAXIMIZED, maximized) {
                eprintln!("[Lullquill] 发送 {EVENT_WINDOW_MAXIMIZED} 事件失败：{err}");
            }
        }
        _ => {}
    }
}
