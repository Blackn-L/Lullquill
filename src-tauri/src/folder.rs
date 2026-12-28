//! 同文件夹 Markdown 快速选择：只读列出当前文档所在文件夹里的 Markdown 文件（不递归）。
//!
//! 边界：
//! - 输入是当前文档的文件路径（相对路径按当前工作目录补全并做词法规范化，不解析符号链接）；
//! - 只读取父目录这一层：不递归子目录，不读取任何文件内容，也不写入、不创建任何东西；
//! - 只列出父目录中的普通文件，扩展名（ASCII 忽略大小写）必须是可打开的 Markdown 文档扩展名，
//!   口径与前端 `src/bridge.ts` 的 `MARKDOWN_EXTENSIONS` 保持一致；
//! - 符号链接（无论指向文件夹还是普通文件）以及其它非普通目录项一律跳过；
//!   单个条目的类型/元数据读取失败只跳过该条目，不影响其余条目；
//! - 父目录本身无法读取时返回中文错误，并指出无法读取的文件夹路径。
//!
//! 路径字符串沿用 `fs_ops` 的约定：绝对路径、词法规范化（折叠 `.` / `..`）、不解析符号链接、
//! 不带额外的 `\\?\` 前缀；无法用 UTF-8 表示的部分按 `to_string_lossy` 有损替换显示。

use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};

use serde::Serialize;

/// 可列入的 Markdown 文档扩展名（小写）。
///
/// 必须与前端 `src/bridge.ts` 的 `MARKDOWN_EXTENSIONS` 保持一致：
/// `['md', 'markdown', 'mdown', 'mkd', 'txt']`。
pub(crate) const MARKDOWN_EXTENSIONS: [&str; 5] = ["md", "markdown", "mdown", "mkd", "txt"];

/// 当前文档所在文件夹里的一个 Markdown 文件。JSON 字段：`path` / `name`。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct FolderMarkdownFile {
    /// 绝对路径（以返回的 `directory` 为父目录，不解析符号链接）。
    pub path: String,
    /// 含扩展名的文件名，用于列表显示与排序。
    pub name: String,
}

/// 当前文档所在文件夹的 Markdown 文件清单。JSON 字段：`directory` / `directoryName` / `files`。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderListing {
    /// 规范化后的绝对父目录路径（不解析符号链接）。
    pub directory: String,
    /// 文件夹显示名；驱动器根目录 / Unix 根目录等没有末级名称时退回完整根路径文本。
    pub directory_name: String,
    /// 直接位于该目录下的 Markdown 文件，按名称忽略大小写升序，原名作为并列时的次序。
    pub files: Vec<FolderMarkdownFile>,
}

/// 列出当前文档同文件夹的 Markdown 文件（只读、不递归、不读取文件内容）。
///
/// 前端调用：`invoke('list_folder_markdown_files', { documentPath })`。
/// 同步目录遍历投递到 Tauri 阻塞线程池执行，不在异步工作线程或窗口消息循环上做文件 I/O。
#[tauri::command]
pub async fn list_folder_markdown_files(document_path: String) -> Result<FolderListing, String> {
    tauri::async_runtime::spawn_blocking(move || {
        list_sibling_markdown_files(Path::new(&document_path))
    })
    .await
    .map_err(|err| format!("读取文件夹列表失败：后台任务异常终止（{err}）"))?
}

/// 纯逻辑入口（不依赖 Tauri，可直接单测）：取 `document_path` 的父目录并列出其中的 Markdown 文件。
///
/// `document_path` 指向已存在的文件夹时会被拒绝，避免误列出它的上一级目录；
/// 文档本身不存在（例如已被外部删除）不影响列出仍存在的父目录。
pub fn list_sibling_markdown_files(document_path: &Path) -> Result<FolderListing, String> {
    let directory = resolve_document_directory(document_path)?;
    let directory = directory.as_path();
    let entries = fs::read_dir(directory).map_err(|err| map_folder_read_error(directory, &err))?;

    let mut files = Vec::new();
    for entry in entries {
        // 单个目录项读取失败只跳过这一项。
        let Ok(entry) = entry else {
            continue;
        };
        let name_os = entry.file_name();
        // 扩展名直接按原始名称判定，非 UTF-8 名称不会因为有损替换而被误判。
        if !has_markdown_extension(Path::new(&name_os)) {
            continue;
        }
        // `file_type()` 不跟随符号链接：文件夹、指向文件夹或文件的符号链接、其它特殊目录项都不是普通文件。
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if !file_type.is_file() {
            continue;
        }
        // 元数据读取失败（例如条目在遍历期间被删除或无权限）只跳过该条目，不让整个列表失败。
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        if !metadata.is_file() {
            continue;
        }
        files.push(FolderMarkdownFile {
            path: directory.join(&name_os).to_string_lossy().into_owned(),
            name: name_os.to_string_lossy().into_owned(),
        });
    }
    sort_folder_files(&mut files);

    Ok(FolderListing {
        directory: directory.to_string_lossy().into_owned(),
        directory_name: directory_display_name(directory),
        files,
    })
}

/// 解析文档路径并定位其所在文件夹（列目录与打开文件位置共用）。
///
/// 返回词法规范化的绝对父目录，并保证该目录此刻确实存在且是文件夹：
/// - 空路径/仅空白、含 NUL、无法绝对化时返回中文错误；
/// - 相对路径按当前工作目录补全并折叠 `.` / `..`，不解析符号链接；
/// - 没有上级目录（如 Unix 根目录、Windows 盘符根）时拒绝；
/// - `document_path` 本身是已存在的文件夹（跟随符号链接判断）时拒绝，避免误定位到它的上一级；
/// - 只要求父目录存在且是文件夹，文档文件本身不存在不影响结果（与列目录口径一致）。
pub(crate) fn resolve_document_directory(document_path: &Path) -> Result<PathBuf, String> {
    let raw = document_path.to_string_lossy();
    if raw.trim().is_empty() {
        return Err("无法定位文档所在文件夹：文档路径为空。".to_string());
    }
    if raw.contains('\0') {
        return Err("无法定位文档所在文件夹：文档路径包含无效字符。".to_string());
    }

    let absolute = absolutize(document_path)?;
    let Some(directory) = absolute.parent().filter(|dir| !dir.as_os_str().is_empty()) else {
        return Err(format!(
            "无法定位文档所在文件夹：“{}”没有上级文件夹。",
            absolute.display()
        ));
    };

    if fs::metadata(&absolute).is_ok_and(|metadata| metadata.is_dir()) {
        return Err(format!(
            "无法定位文档所在文件夹：“{}”是一个文件夹，不是文档文件。",
            absolute.display()
        ));
    }

    match fs::metadata(directory) {
        Ok(metadata) if metadata.is_dir() => Ok(directory.to_path_buf()),
        Ok(_) => Err(format!(
            "无法读取文件夹“{}”：该路径不是文件夹。",
            directory.display()
        )),
        Err(err) => Err(map_folder_read_error(directory, &err)),
    }
}

/// 扩展名是否属于可打开的 Markdown 文档扩展名（仅 ASCII 忽略大小写）。
///
/// 与 `Path::extension` 一致：没有扩展名的文件（如 `README`、`.gitignore`、`.md`）不匹配。
fn has_markdown_extension(path: &Path) -> bool {
    let Some(extension) = path.extension().and_then(|ext| ext.to_str()) else {
        return false;
    };
    MARKDOWN_EXTENSIONS
        .iter()
        .any(|allowed| extension.eq_ignore_ascii_case(allowed))
}

/// 按名称的 Unicode 小写形式升序排列；小写后相同（如仅大小写不同）时按原名确定性排序。
fn sort_folder_files(files: &mut [FolderMarkdownFile]) {
    files.sort_by(|left, right| {
        left.name
            .to_lowercase()
            .cmp(&right.name.to_lowercase())
            .then_with(|| left.name.cmp(&right.name))
    });
}

/// 文件夹显示名：优先取最后一级目录名（非 UTF-8 部分有损替换），根目录退回完整根路径文本。
fn directory_display_name(directory: &Path) -> String {
    if let Some(name) = directory.file_name() {
        let lossy = name.to_string_lossy();
        if !lossy.is_empty() {
            return lossy.into_owned();
        }
    }
    directory.to_string_lossy().into_owned()
}

/// 读取文件夹失败的面向用户中文错误：`无法读取文件夹“<路径>”：<原因>。`
fn map_folder_read_error(directory: &Path, err: &io::Error) -> String {
    let detail = match err.kind() {
        io::ErrorKind::NotFound => "文件夹不存在，可能已被移动或删除".to_string(),
        io::ErrorKind::PermissionDenied => "没有权限读取该文件夹".to_string(),
        _ => err.to_string(),
    };
    let detail = detail.trim_end_matches(['.', '。']);
    format!("无法读取文件夹“{}”：{detail}。", directory.display())
}

/// 词法上折叠 `.` 与 `..`（不访问文件系统、不解析符号链接），得到干净、稳定的绝对路径。
pub(crate) fn normalize_lexically(path: &Path) -> PathBuf {
    let mut output = PathBuf::new();
    for component in path.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                let last_is_normal =
                    matches!(output.components().next_back(), Some(Component::Normal(_)));
                if last_is_normal {
                    output.pop();
                } else if !output.has_root() {
                    output.push(component.as_os_str());
                }
                // 已位于根目录时，`..` 仍停留在根目录。
            }
            other => output.push(other.as_os_str()),
        }
    }
    output
}

/// 相对路径基于当前工作目录补全为绝对路径；已是绝对路径则原样使用，两种情况都做词法规范化。
pub(crate) fn absolutize(path: &Path) -> Result<PathBuf, String> {
    let joined = if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::env::current_dir()
            .map(|cwd| cwd.join(path))
            .map_err(|err| format!("无法确定当前工作目录：{err}。"))?
    };
    if !joined.is_absolute() {
        return Err(format!("无法解析文档的完整路径：“{}”。", path.display()));
    }
    Ok(normalize_lexically(&joined))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    static NEXT_ID: AtomicU64 = AtomicU64::new(0);

    /// 测试用临时目录，Drop 时清理。
    struct TempDir {
        path: PathBuf,
    }

    impl TempDir {
        fn new(tag: &str) -> Self {
            let id = NEXT_ID.fetch_add(1, Ordering::SeqCst);
            let path = std::env::temp_dir().join(format!(
                "lullquill-folder-test-{}-{}-{}",
                std::process::id(),
                tag,
                id
            ));
            fs::create_dir_all(&path).expect("创建测试临时目录失败");
            Self { path }
        }

        fn join(&self, name: &str) -> PathBuf {
            self.path.join(name)
        }

        fn write(&self, name: &str, content: &str) -> PathBuf {
            let file = self.join(name);
            fs::write(&file, content).expect("写入测试文件失败");
            file
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }

    fn names(listing: &FolderListing) -> Vec<&str> {
        listing
            .files
            .iter()
            .map(|file| file.name.as_str())
            .collect()
    }

    /// 列出目录当前的所有条目名与字节数，用于断言列目录前后目录内容完全不变。
    fn snapshot(directory: &Path) -> Vec<(String, u64)> {
        let mut entries: Vec<(String, u64)> = fs::read_dir(directory)
            .unwrap()
            .map(|entry| {
                let entry = entry.unwrap();
                let name = entry.file_name().to_string_lossy().into_owned();
                let len = entry.metadata().unwrap().len();
                (name, len)
            })
            .collect();
        entries.sort();
        entries
    }

    /// 计算 from 到 to 的相对路径（仅用于测试，支持 Windows 盘符与 Unix 根）。
    fn pathdiff_relative(from: &Path, to: &Path) -> Option<String> {
        let from_comps: Vec<_> = from.components().collect();
        let to_comps: Vec<_> = to.components().collect();
        let mut common = 0;
        while common < from_comps.len()
            && common < to_comps.len()
            && from_comps[common] == to_comps[common]
        {
            common += 1;
        }
        if common == 0 {
            return None;
        }
        if common == 1 && from_comps[0] != to_comps[0] {
            return None;
        }
        let mut parts: Vec<String> = Vec::new();
        for _ in common..from_comps.len() {
            parts.push("..".to_string());
        }
        for comp in &to_comps[common..] {
            parts.push(comp.as_os_str().to_string_lossy().into_owned());
        }
        Some(parts.join(std::path::MAIN_SEPARATOR_STR))
    }

    // ---------- 扩展名过滤 ----------

    #[test]
    fn lists_only_supported_markdown_extensions_case_insensitively() {
        let dir = TempDir::new("extensions");
        let included = [
            "a.md",
            "B.MD",
            "c.Markdown",
            "d.mdown",
            "E.MKD",
            "f.txt",
            "G.TXT",
            "h.MdOwN",
        ];
        for name in included {
            dir.write(name, "# doc\n");
        }
        for name in [
            "image.png",
            "photo.JPG",
            "doc.pdf",
            "archive.tar.gz",
            "README",
            ".gitignore",
            ".hidden",
            "notes.md.tmp",
            "notes.md5",
            "notes.htm",
            "md",
            "notes.",
        ] {
            dir.write(name, "not a markdown document");
        }

        let listing = list_sibling_markdown_files(&dir.join("active.md")).unwrap();

        assert_eq!(names(&listing), included);
        for file in &listing.files {
            assert_eq!(file.path, dir.join(&file.name).to_string_lossy());
        }
    }

    #[test]
    fn includes_hidden_markdown_files_but_not_extensionless_dotfiles() {
        let dir = TempDir::new("hidden");
        dir.write(".draft.md", "# draft");
        dir.write(".notes.markdown", "# notes");
        dir.write(".gitignore", "target/");
        // `.md` 整体是文件名而不是扩展名，与 `Path::extension` 一致不视为 Markdown 文档。
        dir.write(".md", "no stem");

        let listing = list_sibling_markdown_files(&dir.join("active.md")).unwrap();

        assert_eq!(names(&listing), vec![".draft.md", ".notes.markdown"]);
    }

    // ---------- 只列当前层的普通文件 ----------

    #[test]
    fn lists_only_regular_files_directly_in_the_folder_and_never_recurses() {
        let dir = TempDir::new("non-recursive");
        dir.write("top.md", "# top");
        dir.write("also.markdown", "# also");

        // 名称以 .md 结尾的文件夹不是普通文件，即使里面还有 Markdown 文件。
        let folder_named_md = dir.join("folder.md");
        fs::create_dir(&folder_named_md).unwrap();
        fs::write(
            folder_named_md.join("inside-folder-named-md.md"),
            "# hidden",
        )
        .unwrap();

        let nested = dir.join("nested");
        fs::create_dir(&nested).unwrap();
        fs::write(nested.join("child.md"), "# child").unwrap();
        fs::create_dir(nested.join("deeper")).unwrap();
        fs::write(nested.join("deeper").join("grandchild.txt"), "# grandchild").unwrap();

        let listing = list_sibling_markdown_files(&dir.join("top.md")).unwrap();

        assert_eq!(names(&listing), vec!["also.markdown", "top.md"]);
        assert!(listing
            .files
            .iter()
            .all(|file| Path::new(&file.path).parent() == Some(dir.path.as_path())));
    }

    #[cfg(unix)]
    fn unix_symlink(target: &Path, link: &Path) -> bool {
        std::os::unix::fs::symlink(target, link).is_ok()
    }

    #[cfg(windows)]
    fn try_symlink_dir(target: &Path, link: &Path) -> bool {
        // 普通用户没有创建符号链接的权限时返回 false，对应断言在 Windows 上跳过。
        std::os::windows::fs::symlink_dir(target, link).is_ok()
    }

    #[cfg(windows)]
    fn try_symlink_file(target: &Path, link: &Path) -> bool {
        std::os::windows::fs::symlink_file(target, link).is_ok()
    }

    #[test]
    fn skips_symlinks_directories_and_other_non_regular_entries() {
        let dir = TempDir::new("symlinks");
        let real = dir.write("real.md", "# real");
        let target_dir = dir.join("target-dir");
        fs::create_dir(&target_dir).unwrap();
        fs::write(target_dir.join("inside.md"), "# inside").unwrap();
        // 普通的 .md 目录与任意名字的普通目录都不是普通文件。
        fs::create_dir(dir.join("plain-folder.md")).unwrap();
        fs::create_dir(dir.join("plain-dir")).unwrap();

        #[cfg(unix)]
        {
            assert!(unix_symlink(&target_dir, &dir.join("linked-folder.md")));
            assert!(unix_symlink(&real, &dir.join("linked-file.md")));
            assert!(unix_symlink(
                &dir.join("missing.md"),
                &dir.join("dangling.md")
            ));
            // 指向文件夹但不带 Markdown 扩展名的链接同样不在结果里。
            assert!(unix_symlink(&target_dir, &dir.join("linked-plain")));
        }
        #[cfg(windows)]
        {
            let _ = try_symlink_dir(&target_dir, &dir.join("linked-folder.md"));
            let _ = try_symlink_file(&real, &dir.join("linked-file.md"));
            let _ = try_symlink_file(&dir.join("missing.md"), &dir.join("dangling.md"));
            let _ = try_symlink_dir(&target_dir, &dir.join("linked-plain"));
        }

        let listing = list_sibling_markdown_files(&real).unwrap();

        // 指向普通文件的符号链接也不属于普通文件，不跟随、不列出；悬空链接不会让整个列表失败。
        assert_eq!(names(&listing), vec!["real.md"]);
    }

    // ---------- 排序 ----------

    #[test]
    fn sorts_case_insensitively_by_name() {
        let dir = TempDir::new("sorting");
        for name in [
            "zeta.md",
            "Beta.md",
            "alpha.md",
            "Gamma.md",
            "delta.MD",
            "01-notes.txt",
        ] {
            dir.write(name, "x");
        }

        let listing = list_sibling_markdown_files(&dir.join("active.md")).unwrap();

        // 区分大小写的字节序会把 Beta / Gamma 排在 alpha / delta 前面。
        assert_eq!(
            names(&listing),
            vec![
                "01-notes.txt",
                "alpha.md",
                "Beta.md",
                "delta.MD",
                "Gamma.md",
                "zeta.md"
            ]
        );
    }

    #[test]
    fn original_name_breaks_case_insensitive_ties() {
        let file = |name: &str| FolderMarkdownFile {
            path: format!(r"C:\notes\{name}"),
            name: name.to_string(),
        };
        let mut files = vec![
            file("beta.md"),
            file("alpha.md"),
            file("Alpha.md"),
            file("ALPHA.md"),
            file("Beta.md"),
        ];

        sort_folder_files(&mut files);

        assert_eq!(
            files
                .iter()
                .map(|file| file.name.as_str())
                .collect::<Vec<_>>(),
            vec!["ALPHA.md", "Alpha.md", "alpha.md", "Beta.md", "beta.md"]
        );
    }

    // ---------- Unicode / 空格 / 路径形态 ----------

    #[test]
    fn handles_unicode_and_spaces_in_directory_and_file_names() {
        let dir = TempDir::new("unicode");
        let folder = dir.join("笔记 与 资料 2026");
        fs::create_dir(&folder).unwrap();
        for name in [
            "Résumé 最终版.md",
            "周报 第一周.MD",
            "emoji 📝 notes.txt",
            "café.markdown",
        ] {
            fs::write(folder.join(name), "# 内容\n").unwrap();
        }

        let listing = list_sibling_markdown_files(&folder.join("当前 文档.md")).unwrap();

        assert_eq!(listing.directory, folder.to_string_lossy());
        assert_eq!(listing.directory_name, "笔记 与 资料 2026");
        assert_eq!(
            names(&listing),
            vec![
                "café.markdown",
                "emoji 📝 notes.txt",
                "Résumé 最终版.md",
                "周报 第一周.MD"
            ]
        );
        for file in &listing.files {
            assert!(Path::new(&file.path).is_absolute());
            assert_eq!(Path::new(&file.path), folder.join(&file.name));
        }
    }

    #[test]
    fn returned_directory_is_absolute_with_expected_name() {
        let dir = TempDir::new("absolute");
        dir.write("a.md", "x");

        let listing = list_sibling_markdown_files(&dir.join("a.md")).unwrap();

        assert!(Path::new(&listing.directory).is_absolute());
        assert_eq!(Path::new(&listing.directory), dir.path.as_path());
        assert_eq!(
            listing.directory_name,
            dir.path.file_name().unwrap().to_string_lossy()
        );
        assert!(
            listing.directory_name.starts_with(&format!(
                "lullquill-folder-test-{}-absolute-",
                std::process::id()
            )),
            "目录名应来自实际临时目录：{}",
            listing.directory_name
        );
        assert!(listing
            .files
            .iter()
            .all(|file| Path::new(&file.path).is_absolute()));
    }

    #[test]
    fn relative_document_path_is_resolved_against_cwd() {
        let dir = TempDir::new("relative");
        let file = dir.write("relative-note.md", "x");
        dir.write("Sibling.markdown", "x");
        let cwd = std::env::current_dir().unwrap();
        let Some(relative) = pathdiff_relative(&cwd, &file) else {
            // 不同盘符无法用相对路径表达，跳过。
            return;
        };
        assert!(!Path::new(&relative).is_absolute());

        let listing = list_sibling_markdown_files(Path::new(&relative)).unwrap();

        assert!(Path::new(&listing.directory).is_absolute());
        assert_eq!(Path::new(&listing.directory), dir.path.as_path());
        assert_eq!(
            names(&listing),
            vec!["relative-note.md", "Sibling.markdown"]
        );
    }

    #[test]
    fn folds_dot_and_dotdot_segments_without_resolving_links() {
        let dir = TempDir::new("dot-segments");
        dir.write("a.md", "x");
        dir.write("b.txt", "y");
        // `ghost` 并不存在：词法折叠后父目录仍是真实存在的临时目录。
        let input = dir.join("ghost").join("..").join(".").join("a.md");

        let listing = list_sibling_markdown_files(&input).unwrap();

        assert_eq!(Path::new(&listing.directory), dir.path.as_path());
        assert_eq!(names(&listing), vec!["a.md", "b.txt"]);
    }

    #[test]
    fn directory_display_name_falls_back_to_root_text() {
        #[cfg(windows)]
        {
            assert_eq!(
                directory_display_name(Path::new(r"C:\Users\me\笔记")),
                "笔记"
            );
            assert_eq!(directory_display_name(Path::new(r"C:\")), r"C:\");
            assert_eq!(
                directory_display_name(Path::new(r"\\server\share\")),
                r"\\server\share\"
            );
        }
        #[cfg(unix)]
        {
            assert_eq!(directory_display_name(Path::new("/Users/me/笔记")), "笔记");
            assert_eq!(directory_display_name(Path::new("/")), "/");
        }
    }

    // APFS on macOS rejects non-UTF-8 path components at syscall time
    // (EILSEQ), so create this fixture only on Unix filesystems that accept
    // arbitrary filename bytes (the Linux CI runner does).
    #[cfg(all(unix, not(target_os = "macos")))]
    #[test]
    fn non_utf8_names_are_replaced_lossily_without_failing_the_listing() {
        use std::ffi::OsString;
        use std::os::unix::ffi::OsStringExt;

        let dir = TempDir::new("non-utf8");
        let folder = dir
            .path
            .join(OsString::from_vec(b"notes-\xFF-folder".to_vec()));
        fs::create_dir(&folder).unwrap();
        fs::write(folder.join("a.md"), "x").unwrap();
        fs::write(
            folder.join(OsString::from_vec(b"bad-\xFE.md".to_vec())),
            "x",
        )
        .unwrap();

        let listing = list_sibling_markdown_files(&folder.join("active.md")).unwrap();

        assert_eq!(listing.directory_name, "notes-\u{FFFD}-folder");
        assert_eq!(names(&listing), vec!["a.md", "bad-\u{FFFD}.md"]);
        for file in &listing.files {
            assert!(Path::new(&file.path).starts_with(Path::new(&listing.directory)));
        }
    }

    // ---------- 空目录与只读保证 ----------

    #[test]
    fn empty_or_non_markdown_folder_returns_empty_listing() {
        let empty = TempDir::new("empty");
        let listing = list_sibling_markdown_files(&empty.join("active.md")).unwrap();
        assert_eq!(listing.directory, empty.path.to_string_lossy());
        assert!(listing.files.is_empty());

        let only_other = TempDir::new("no-markdown");
        only_other.write("picture.png", "not really png");
        fs::create_dir(only_other.join("sub")).unwrap();
        let listing = list_sibling_markdown_files(&only_other.join("active.md")).unwrap();
        assert_eq!(listing.directory, only_other.path.to_string_lossy());
        assert_eq!(
            listing.directory_name,
            only_other.path.file_name().unwrap().to_string_lossy()
        );
        assert!(listing.files.is_empty());
    }

    #[test]
    fn listing_is_read_only_and_never_decodes_file_contents() {
        let dir = TempDir::new("read-only");
        // 内容不是合法 UTF-8 且含 NUL：列目录不读取、不解码正文，仍应正常列出。
        fs::write(dir.join("binary.md"), [0xFF, 0xFE, 0x00, 0x01]).unwrap();
        dir.write("plain.txt", "# ok");
        let before = snapshot(&dir.path);

        let listing = list_sibling_markdown_files(&dir.join("binary.md")).unwrap();

        assert_eq!(names(&listing), vec!["binary.md", "plain.txt"]);
        assert_eq!(
            fs::read(dir.join("binary.md")).unwrap(),
            vec![0xFF, 0xFE, 0x00, 0x01]
        );
        assert_eq!(fs::read_to_string(dir.join("plain.txt")).unwrap(), "# ok");
        assert_eq!(
            snapshot(&dir.path),
            before,
            "列目录不应新增、删除或改写任何条目"
        );
    }

    // ---------- 错误路径 ----------

    #[test]
    fn missing_parent_directory_returns_chinese_error_naming_the_folder() {
        let dir = TempDir::new("missing-parent");
        let missing = dir.join("不存在的文件夹");

        let err = list_sibling_markdown_files(&missing.join("笔记.md")).unwrap_err();

        assert_eq!(
            err,
            format!(
                "无法读取文件夹“{}”：文件夹不存在，可能已被移动或删除。",
                missing.display()
            )
        );
        assert!(!missing.exists(), "不应自动创建缺失的文件夹");
    }

    #[test]
    fn parent_path_that_is_a_file_returns_chinese_error() {
        let dir = TempDir::new("parent-is-file");
        let file = dir.write("not-a-folder.md", "x");

        let err = list_sibling_markdown_files(&file.join("child.md")).unwrap_err();

        assert!(err.starts_with("无法读取文件夹“"), "实际错误：{err}");
        assert!(err.contains("not-a-folder.md"), "实际错误：{err}");
        assert!(err.contains("不是文件夹"), "实际错误：{err}");
    }

    #[test]
    fn directory_input_is_rejected_instead_of_listing_its_parent() {
        let dir = TempDir::new("dir-input");
        let sub = dir.join("子文件夹");
        fs::create_dir(&sub).unwrap();
        dir.write("sibling.md", "x");

        let err = list_sibling_markdown_files(&sub).unwrap_err();

        assert!(err.contains("无法定位文档所在文件夹"), "实际错误：{err}");
        assert!(err.contains("是一个文件夹"), "实际错误：{err}");
        assert!(err.contains("子文件夹"), "实际错误：{err}");
    }

    #[test]
    fn rejects_blank_and_nul_paths() {
        for raw in ["", "   ", "\t\r\n"] {
            let err = list_sibling_markdown_files(Path::new(raw)).unwrap_err();
            assert!(err.contains("文档路径为空"), "实际错误：{err}");
        }
        let err = list_sibling_markdown_files(Path::new("C:\\notes\\bad\0name.md")).unwrap_err();
        assert!(err.contains("无效字符"), "实际错误：{err}");
        assert!(!err.contains('\0'), "错误文本不应包含 NUL");
    }

    #[test]
    fn root_path_has_no_parent_and_returns_chinese_error() {
        #[cfg(windows)]
        let root = PathBuf::from(r"C:\");
        #[cfg(unix)]
        let root = PathBuf::from("/");

        let err = list_sibling_markdown_files(&root).unwrap_err();

        assert!(err.contains("没有上级文件夹"), "实际错误：{err}");
    }

    #[cfg(windows)]
    #[test]
    fn drive_relative_prefix_path_is_rejected() {
        // `C:notes.md` 带盘符前缀但不是绝对路径，不能臆测要列哪个目录。
        let err = list_sibling_markdown_files(Path::new(r"C:notes.md")).unwrap_err();

        assert!(err.contains("无法解析文档的完整路径"), "实际错误：{err}");
        assert!(err.contains("C:notes.md"), "实际错误：{err}");
    }

    // ---------- 序列化契约 ----------

    #[test]
    fn serialized_listing_uses_camel_case_contract_field_names() {
        let listing = FolderListing {
            directory: r"C:\notes".to_string(),
            directory_name: "notes".to_string(),
            files: vec![FolderMarkdownFile {
                path: r"C:\notes\A.md".to_string(),
                name: "A.md".to_string(),
            }],
        };

        let value = serde_json::to_value(&listing).unwrap();

        assert_eq!(value["directory"], r"C:\notes");
        assert_eq!(value["directoryName"], "notes");
        assert_eq!(value["files"][0]["path"], r"C:\notes\A.md");
        assert_eq!(value["files"][0]["name"], "A.md");
        assert!(value.get("directory_name").is_none());
    }
}
