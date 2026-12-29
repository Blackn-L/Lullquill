//! 首次启动、再次启动和 Finder 打开的文件共用一个队列。窗口尚未就绪时也能接收文件。

use std::path::Path;
use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager, State};

pub struct OpenFiles(Mutex<Vec<String>>);

impl OpenFiles {
    pub fn from_process() -> Self {
        let args = std::env::args_os().map(|arg| arg.to_string_lossy().into_owned());
        let cwd = std::env::current_dir().unwrap_or_default();
        Self(Mutex::new(launch_paths(args, &cwd)))
    }

    fn append(&self, paths: Vec<String>) {
        self.0.lock().unwrap().extend(paths);
    }

    fn take(&self) -> Vec<String> {
        std::mem::take(&mut *self.0.lock().unwrap())
    }
}

// 插件和进程命令行都包含 argv[0]。相对路径以发起打开请求的进程所在目录为准。
fn launch_paths(args: impl Iterator<Item = String>, cwd: &Path) -> Vec<String> {
    args.skip(1)
        .filter(|arg| !arg.trim().is_empty() && !arg.trim_start().starts_with('-'))
        .map(|arg| cwd.join(arg).to_string_lossy().into_owned())
        .collect()
}

#[tauri::command]
pub fn take_open_files(files: State<'_, OpenFiles>) -> Vec<String> {
    files.take()
}

pub fn forward_launch(app: &AppHandle, args: Vec<String>, cwd: String) {
    request_open(app, launch_paths(args.into_iter(), Path::new(&cwd)));
}

#[cfg(target_os = "macos")]
pub fn open_urls(app: &AppHandle, urls: Vec<url::Url>) {
    let paths = urls
        .into_iter()
        .filter_map(|url| url.to_file_path().ok())
        .map(|path| path.to_string_lossy().into_owned())
        .collect();
    request_open(app, paths);
}

fn request_open(app: &AppHandle, paths: Vec<String>) {
    if !paths.is_empty() {
        app.state::<OpenFiles>().append(paths);
        // 事件只负责唤醒前端，文件由 take_open_files 按顺序一次性取走。
        if let Err(err) = app.emit("open-files-available", ()) {
            eprintln!("[Lullquill] 通知打开文件失败：{err}");
        }
    }
    focus_main(app);
}

pub fn focus_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        #[cfg(target_os = "macos")]
        let _ = app.show();
        let _ = window.show();
        if window.is_minimized().unwrap_or(false) {
            let _ = window.unminimize();
        }
        let _ = window.set_focus();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn paths(args: &[&str], cwd: &Path) -> Vec<String> {
        launch_paths(args.iter().map(|s| s.to_string()), cwd)
    }

    #[test]
    fn executable_never_opens_as_a_file() {
        let cwd = Path::new("docs");
        assert!(paths(&[], cwd).is_empty());
        assert!(paths(&["Lullquill.exe"], cwd).is_empty());
    }

    #[test]
    fn only_flags_do_not_open_tabs() {
        assert!(paths(&["app", "--flag", "--other=1", "--", "-x"], Path::new("")).is_empty());
    }

    #[test]
    fn file_arguments_are_kept_in_launch_order() {
        assert_eq!(
            paths(&["app", "b.md", "a.md", "c.txt"], Path::new("")),
            ["b.md", "a.md", "c.txt"]
        );
    }

    #[test]
    fn flags_before_between_and_after_files_are_ignored() {
        assert_eq!(
            paths(
                &["app", "-v", "a.md", "--path=b.md", "c.md", "  --flag"],
                Path::new("")
            ),
            ["a.md", "c.md"]
        );
    }

    #[test]
    fn double_dash_separator_does_not_hide_files() {
        assert_eq!(
            paths(&["app", "--", "notes.md"], Path::new("")),
            ["notes.md"]
        );
    }

    #[test]
    fn empty_and_whitespace_arguments_are_ignored() {
        assert_eq!(
            paths(&["app", "", "   ", "\t", "报告.md"], Path::new("")),
            ["报告.md"]
        );
    }

    #[test]
    fn unicode_path_with_spaces_is_preserved() {
        let path = "我的文档/工作 笔记/周报 2026.md";
        assert_eq!(paths(&["app", "--open", path], Path::new("")), [path]);
    }

    #[test]
    fn absolute_path_ignores_launch_directory() {
        let absolute = std::env::temp_dir().join("其他.md");
        assert_eq!(
            paths(&["app", absolute.to_str().unwrap()], Path::new("other")),
            [absolute.to_string_lossy()]
        );
    }

    #[test]
    fn relative_files_use_the_callers_directory() {
        let cwd = std::env::temp_dir().join("笔记");
        assert_eq!(
            paths(&["app", "周 报.md", "子目录/文档.txt"], &cwd),
            [cwd.join("周 报.md"), cwd.join("子目录/文档.txt")]
                .map(|p| p.to_string_lossy().into_owned())
        );
    }

    #[test]
    fn launches_before_the_listener_is_ready_are_consumed_once() {
        let files = OpenFiles(Mutex::new(vec!["first.md".into()]));
        files.append(vec!["second.md".into(), "third.md".into()]);
        assert_eq!(files.take(), ["first.md", "second.md", "third.md"]);
        assert!(files.take().is_empty());
    }

    #[test]
    fn a_later_launch_can_request_the_same_tab_again() {
        let files = OpenFiles(Mutex::new(vec!["later.md".into()]));
        assert_eq!(files.take(), ["later.md"]);
        files.append(vec!["later.md".into()]);
        assert_eq!(files.take(), ["later.md"]);
    }
}
