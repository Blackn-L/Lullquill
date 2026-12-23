//! 启动参数筛选：取第一个看起来是文件的参数（忽略 `--` / `-` 开头的选项）。

/// 在“已去掉程序自身路径（argv[0]）”的参数列表中，返回第一个看起来是文件的参数。
///
/// 规则：
/// - 空白参数忽略；
/// - 以 `-` 开头的参数视为选项并忽略（覆盖规格要求的 `--` 开头参数，也涵盖 `-h` 之类的短选项）；
/// - 其余参数原样返回（不做存在性检查，是否可读由 `read_markdown_file` 决定并给出中文错误）。
pub fn pick_startup_file(args: &[String]) -> Option<String> {
    args.iter()
        .find(|arg| looks_like_file_argument(arg))
        .cloned()
}

fn looks_like_file_argument(arg: &str) -> bool {
    let trimmed = arg.trim();
    if trimmed.is_empty() {
        return false;
    }
    !trimmed.starts_with('-')
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn no_arguments_returns_none() {
        assert_eq!(pick_startup_file(&[]), None);
    }

    #[test]
    fn only_flags_returns_none() {
        assert_eq!(
            pick_startup_file(&args(&["--flag", "--other=1", "--", "-x"])),
            None
        );
    }

    #[test]
    fn picks_first_file_after_flags() {
        assert_eq!(
            pick_startup_file(&args(&["--flag", "--other", r"C:\docs\a.md"])),
            Some(r"C:\docs\a.md".to_string())
        );
    }

    #[test]
    fn picks_first_file_when_multiple_files_given() {
        assert_eq!(
            pick_startup_file(&args(&[r"C:\a.md", r"C:\b.md"])),
            Some(r"C:\a.md".to_string())
        );
    }

    #[test]
    fn flags_after_file_do_not_matter() {
        assert_eq!(
            pick_startup_file(&args(&["notes.md", "--flag"])),
            Some("notes.md".to_string())
        );
    }

    #[test]
    fn double_dash_separator_is_ignored_and_next_file_is_picked() {
        assert_eq!(
            pick_startup_file(&args(&["--", "notes.md"])),
            Some("notes.md".to_string())
        );
    }

    #[test]
    fn short_option_is_ignored() {
        assert_eq!(
            pick_startup_file(&args(&["-v", "notes.md"])),
            Some("notes.md".to_string())
        );
    }

    #[test]
    fn empty_and_whitespace_arguments_are_ignored() {
        assert_eq!(
            pick_startup_file(&args(&["", "   ", "\t", "报告.md"])),
            Some("报告.md".to_string())
        );
    }

    #[test]
    fn flag_with_inline_value_is_not_treated_as_file() {
        assert_eq!(pick_startup_file(&args(&["--path=a.md"])), None);
    }

    #[test]
    fn unicode_path_with_spaces_is_preserved() {
        let path = r"C:\我的文档\工作 笔记\周报 2026.md";
        assert_eq!(
            pick_startup_file(&args(&["--open", path])),
            Some(path.to_string())
        );
    }

    #[test]
    fn relative_path_is_returned_as_is() {
        assert_eq!(
            pick_startup_file(&args(&["docs/readme.md"])),
            Some("docs/readme.md".to_string())
        );
    }
}
