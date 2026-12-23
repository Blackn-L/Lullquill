//! 关闭请求状态。
//!
//! 普通关闭（Alt+F4、任务栏关闭、`Window::close()`）会在 `CloseRequested` 中被拦截并通知前端，
//! 由前端走未保存确认流程。前端确认后调用 `force_close`：它先把这里的标志置为“强制关闭”，
//! 再发起关闭；`CloseRequested` 处理器看到该标志后不再拦截，窗口得以真正关闭，不会死循环。

use std::sync::atomic::{AtomicBool, Ordering};

#[derive(Debug, Default)]
pub struct CloseState {
    force_close_requested: AtomicBool,
}

impl CloseState {
    pub fn new() -> Self {
        Self::default()
    }

    /// 前端已确认关闭（或用户选择了不保存）：后续关闭请求一律放行。
    pub fn request_force_close(&self) {
        self.force_close_requested.store(true, Ordering::SeqCst);
    }

    /// 是否应拦截这次关闭请求并转交前端确认。
    pub fn should_intercept_close(&self) -> bool {
        !self.force_close_requested.load(Ordering::SeqCst)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn first_close_is_intercepted() {
        let state = CloseState::new();
        assert!(state.should_intercept_close());
    }

    #[test]
    fn close_is_not_intercepted_after_force_close_requested() {
        let state = CloseState::new();
        state.request_force_close();
        assert!(!state.should_intercept_close());
        // 重复调用保持幂等，后续 CloseRequested 仍被放行。
        state.request_force_close();
        assert!(!state.should_intercept_close());
    }

    #[test]
    fn default_state_matches_new() {
        let state = CloseState::default();
        assert!(state.should_intercept_close());
    }
}
