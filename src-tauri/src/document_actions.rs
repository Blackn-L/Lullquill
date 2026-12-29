//! 同文件夹 Markdown 快速菜单的两个文件级动作：「打开文件位置」与「重命名…」。
//!
//! 边界与约定：
//! - 路径解析复用 [`folder`]：相对路径按当前工作目录补全并做词法规范化（折叠 `.` / `..`、不解析符号链接、
//!   不带 `\\?\` 前缀）；返回给前端的 `path` 是规范化后的绝对路径；
//! - 打开位置只接受当前文档所在文件夹这一层：文档路径为空、含 NUL、本身是已存在文件夹、父目录不存在或
//!   不是文件夹都返回中文错误；文档文件本身暂时不存在但父目录存在时仍可打开父目录；
//! - 重命名只处理普通文件（拒绝符号链接、目录和其它特殊文件），源扩展名与新文件名都必须是受支持的
//!   Markdown 扩展名；新文件名按跨平台纯文件名严格校验（空白、末尾点、路径分隔符、控制字符、Windows
//!   保留字符与保留设备名、长度上限），错误文案均为面向用户的中文说明；
//! - 重命名绝不覆盖目标：普通改名直接用 OS 级原子无覆盖重命名 [`noreplace::rename_noreplace`]；新旧
//!   名字精确一致视为成功且不做任何写入；仅当目标已存在、但它是当前源文件在大小写不敏感文件系统上的
//!   同一个目录项（仅大小写改名）时，才走「同目录隐藏受保护中转文件」的两步原子无覆盖改名。

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::folder::{self, FolderMarkdownFile};
use crate::{fs_ops, noreplace};

/// 新文件名允许的最大长度（含扩展名）：Windows 按 UTF-16 code units，其它平台（Unix）按字节。
const MAX_MARKDOWN_FILE_NAME_LEN: usize = 255;

/// 支持的 Markdown 扩展名提示（与 [`folder::MARKDOWN_EXTENSIONS`] 一致，仅用于中文错误文案）。
const SUPPORTED_EXTENSIONS_HINT: &str = ".md、.markdown、.mdown、.mkd、.txt";

/// 仅大小写改名时承载唯一用户数据的受保护中转文件名前缀 / 后缀。
///
/// 与 `assets.rs` 使用同一套独立命名空间：`.lullquill-keep-<pid>-<seq>-<nonce>.preserved`。
/// 它不匹配 `.lullquill-<pid>-<seq>-<nonce>.tmp` 这类可丢弃写临时文件的严格数字命名规则，
/// 也不带 Markdown 扩展名，因此不会被同文件夹 Markdown 列表当作文档列出；改名成功或回滚成功都会
/// 立即消耗该中转文件，若回滚也失败则错误信息给出其完整路径供人工恢复。
const PRESERVED_RENAME_PREFIX: &str = ".lullquill-keep-";
const PRESERVED_RENAME_SUFFIX: &str = ".preserved";
/// 生成唯一受保护中转文件名时的最大尝试次数。
const MAX_PRESERVED_NAME_ATTEMPTS: u32 = 10_000;

/// 进程内单调递增序号，与进程号、纳秒时刻一起构成大小写改名用的唯一受保护中转文件名。
static NEXT_PRESERVED_RENAME_SEQUENCE: AtomicU64 = AtomicU64::new(0);

// ---------------------------------------------------------------------------
// 打开文件位置
// ---------------------------------------------------------------------------

/// 在系统文件管理器中打开当前文档所在文件夹。
///
/// 前端调用：`invoke('open_document_location', { documentPath })`。
/// 路径校验、父目录解析与系统调用都在 Tauri 阻塞线程池执行，不在异步工作线程或窗口消息循环上做。
/// 成功后调用 `open::that_detached`：Windows 上（启用 `shellexecute-on-windows`）直接以文件夹路径
/// 调用 ShellExecuteExW，不经过 cmd/PowerShell，也不拼接命令行。
#[tauri::command]
pub async fn open_document_location(document_path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        open_document_location_with_opener(Path::new(&document_path), |directory| {
            open::that_detached(directory)
        })
    })
    .await
    .map_err(|err| format!("打开文件位置失败：后台任务异常终止（{err}）"))?
}

/// 纯逻辑入口（不依赖 Tauri 与真实文件管理器，可注入 `opener` 直接单测）。
///
/// 先用 [`folder::resolve_document_directory`] 按与列目录完全相同的规则解析并验证父目录确实存在且是
/// 文件夹，再把该规范化绝对目录交给 `opener`；校验失败时不会调用 `opener`。系统打开失败统一映射为
/// 指出文件夹路径的中文错误。
pub(crate) fn open_document_location_with_opener<F>(
    document_path: &Path,
    opener: F,
) -> Result<(), String>
where
    F: FnOnce(&Path) -> io::Result<()>,
{
    let directory = folder::resolve_document_directory(document_path)?;
    opener(&directory).map_err(|err| {
        format!(
            "无法打开文件夹“{}”：{}。",
            directory.display(),
            trim_error_detail(&fs_ops::describe_os_error(&err))
        )
    })
}

// ---------------------------------------------------------------------------
// 重命名 Markdown 文件
// ---------------------------------------------------------------------------

/// 重命名当前文件夹里的一个 Markdown 文件，返回最终文件 `{ path, name }`。
///
/// 前端调用：`invoke('rename_markdown_file', { path, newFileName })`。
/// 校验与文件系统操作都在 Tauri 阻塞线程池执行；`path` 是规范化后的绝对路径，`name` 是最终文件名。
#[tauri::command]
pub async fn rename_markdown_file(
    path: String,
    new_file_name: String,
) -> Result<folder::FolderMarkdownFile, String> {
    tauri::async_runtime::spawn_blocking(move || {
        rename_markdown_document(Path::new(&path), &new_file_name)
    })
    .await
    .map_err(|err| format!("重命名失败：后台任务异常终止（{err}）"))?
}

/// 纯逻辑入口（不依赖 Tauri，可直接单测）：把 `path` 指向的 Markdown 普通文件在其所在文件夹内改名为
/// `new_file_name`。
///
/// 处理顺序：
/// 1. 校验源路径文本、新文件名（纯文件名、受支持扩展名、长度上限等），再做词法规范化；
/// 2. 校验源文件存在、是普通文件、不是符号链接，且源扩展名属于受支持的 Markdown 扩展名；
/// 3. 新旧文件名精确一致：成功 no-op，不读写、不改名、不创建中转文件；
/// 4. 目标已存在：若它不是源文件在大小写不敏感文件系统上的同一目录项，返回目标已存在错误且不覆盖；
///    若确为同一目录项（仅大小写改名），用受保护中转文件做两步原子无覆盖改名；
/// 5. 目标不存在：直接用 OS 级原子无覆盖重命名；成功后尽力同步父目录。
pub(crate) fn rename_markdown_document(
    path: &Path,
    new_file_name: &str,
) -> Result<FolderMarkdownFile, String> {
    validate_source_path_text(path)?;
    validate_new_markdown_file_name(new_file_name)?;

    let absolute = folder::absolutize(path)?;
    let Some(directory) = absolute.parent().filter(|dir| !dir.as_os_str().is_empty()) else {
        return Err(format!(
            "无法重命名：“{}”没有上级文件夹。",
            absolute.display()
        ));
    };

    let source_metadata = match fs::symlink_metadata(&absolute) {
        Ok(metadata) => metadata,
        Err(err) if err.kind() == io::ErrorKind::NotFound => {
            return Err(format!(
                "无法重命名：找不到要重命名的文件“{}”，它可能已被移动或删除。",
                absolute.display()
            ));
        }
        Err(err) => {
            return Err(format!(
                "无法重命名：“{}”无法访问：{}。",
                absolute.display(),
                trim_error_detail(&fs_ops::describe_os_error(&err))
            ));
        }
    };
    let file_type = source_metadata.file_type();
    if file_type.is_symlink() {
        return Err(format!(
            "无法重命名：“{}”是符号链接，为安全起见只支持重命名普通文件。",
            absolute.display()
        ));
    }
    if file_type.is_dir() {
        return Err(format!(
            "无法重命名：“{}”是一个文件夹，只能重命名普通文件。",
            absolute.display()
        ));
    }
    if !file_type.is_file() {
        return Err(format!(
            "无法重命名：“{}”不是普通文件，只能重命名普通文件。",
            absolute.display()
        ));
    }

    let Some(source_name_os) = absolute.file_name() else {
        return Err(format!("无法重命名：“{}”缺少文件名。", absolute.display()));
    };
    let source_name = source_name_os.to_string_lossy().into_owned();
    let source_extension = Path::new(source_name_os)
        .extension()
        .and_then(|extension| extension.to_str());
    if !source_extension.is_some_and(is_supported_markdown_extension) {
        return Err(format!(
            "无法重命名：“{source_name}”不是受支持的 Markdown 文档（仅支持 {SUPPORTED_EXTENSIONS_HINT} 扩展名）。"
        ));
    }

    // 新旧文件名精确一致（区分大小写）才是 no-op；只是大小写不同仍需真正执行改名。
    if source_name_os.to_str() == Some(new_file_name) {
        return Ok(FolderMarkdownFile {
            path: absolute.to_string_lossy().into_owned(),
            name: new_file_name.to_string(),
        });
    }

    let new_path = directory.join(new_file_name);
    let mut target_is_same_entry = false;
    match fs::symlink_metadata(&new_path) {
        Ok(target_metadata) => {
            // 目标已存在：只有大小写不敏感文件系统上的「仅大小写改名」才指向同一个目录项。
            // 符号链接、目录或其它不同的目录项（包括仅大小写不同但实际并存的两个文件）都不是。
            if target_metadata.file_type().is_symlink()
                || !is_same_directory_entry(&absolute, &new_path)
            {
                return Err(target_exists_error(new_file_name));
            }
            target_is_same_entry = true;
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => {}
        Err(err) => {
            return Err(format!(
                "无法检查目标文件名“{new_file_name}”：{}。",
                trim_error_detail(&fs_ops::describe_os_error(&err))
            ));
        }
    }

    if target_is_same_entry {
        case_only_rename(directory, &absolute, &source_name, &new_path, new_file_name)?;
    } else {
        // OS 级原子无覆盖重命名保证即使有外部进程抢先创建目标也绝不覆盖。
        match noreplace::rename_noreplace(&rename_os_path(&absolute), &rename_os_path(&new_path)) {
            Ok(()) => {}
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {
                return Err(target_exists_error(new_file_name));
            }
            Err(err) => {
                return Err(format!(
                    "无法重命名“{source_name}”为“{new_file_name}”：{}。",
                    trim_error_detail(&fs_ops::describe_os_error(&err))
                ));
            }
        }
    }
    fs_ops::sync_parent_directory(directory);
    Ok(FolderMarkdownFile {
        path: new_path.to_string_lossy().into_owned(),
        name: new_file_name.to_string(),
    })
}

/// 目标文件名已被其它目录项占用时的统一中文错误（与前端约定的文案）。
fn target_exists_error(new_file_name: &str) -> String {
    format!("无法重命名：目标文件名“{new_file_name}”已存在。")
}

/// 去掉系统/自定义错误细节首尾空白与末尾句号，避免拼进中文错误后出现重复标点。
fn trim_error_detail(detail: &str) -> &str {
    detail.trim().trim_end_matches(['.', '。']).trim_end()
}

/// 仅供 OS 级重命名原语使用的路径：其它平台原样返回；Windows 上为绝对路径补上 verbatim 前缀。
///
/// Windows 的 `MoveFileExW`（`noreplace::rename_noreplace` 的底层调用）对不带 `\\?\` 前缀的路径仍受
/// MAX_PATH（260）限制：新文件名允许到 255 个 UTF-16 单元，所在文件夹路径稍长，合法的长文件名就会
/// 在改名原语处失败。这里只在交给 OS 原语时编码为 `\\?\` / `\\?\UNC\` 形式；返回给前端的 `path`、
/// 错误文案、中转文件提示与其它 `std::fs` 调用仍一律使用不带前缀的规范化路径。
#[cfg(not(windows))]
fn rename_os_path(path: &Path) -> PathBuf {
    path.to_path_buf()
}

#[cfg(windows)]
fn rename_os_path(path: &Path) -> PathBuf {
    use std::ffi::OsString;
    use std::os::windows::ffi::{OsStrExt, OsStringExt};

    const BACKSLASH: u16 = b'\\' as u16;
    let wide: Vec<u16> = path.as_os_str().encode_wide().collect();
    let already_prefixed = wide.len() >= 4
        && wide[0] == BACKSLASH
        && wide[1] == BACKSLASH
        && (wide[2] == b'?' as u16 || wide[2] == b'.' as u16)
        && wide[3] == BACKSLASH;
    if already_prefixed {
        return path.to_path_buf();
    }
    // `folder::absolutize` 已保证传入的是绝对路径：UNC（`\\server\share\...`）转 `\\?\UNC\...`，
    // 其余（`C:\...` 等）直接加 `\\?\` 前缀。
    let is_unc = wide.len() >= 2 && wide[0] == BACKSLASH && wide[1] == BACKSLASH;
    let mut prefixed: Vec<u16> = if is_unc {
        r"\\?\UNC\".encode_utf16().collect()
    } else {
        r"\\?\".encode_utf16().collect()
    };
    if is_unc {
        prefixed.extend_from_slice(&wide[2..]);
    } else {
        prefixed.extend_from_slice(&wide);
    }
    PathBuf::from(OsString::from_wide(&prefixed))
}

/// 校验源路径文本：空路径/仅空白、含 NUL 都返回中文错误，不触碰文件系统。
fn validate_source_path_text(path: &Path) -> Result<(), String> {
    let raw = path.to_string_lossy();
    if raw.trim().is_empty() {
        return Err("无法重命名：文档路径为空。".to_string());
    }
    if raw.contains('\0') {
        return Err("无法重命名：文档路径包含无效字符。".to_string());
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// 新文件名校验
// ---------------------------------------------------------------------------

/// 扩展名是否属于可重命名的 Markdown 文档扩展名（仅 ASCII 忽略大小写，不带前导点）。
///
/// 与 [`folder`] 列目录使用同一份 [`folder::MARKDOWN_EXTENSIONS`] 口径，避免两处白名单漂移。
fn is_supported_markdown_extension(extension: &str) -> bool {
    folder::MARKDOWN_EXTENSIONS
        .iter()
        .any(|allowed| extension.eq_ignore_ascii_case(allowed))
}

/// 文件名的长度口径：Windows 按 UTF-16 code units 计数，其它平台（Unix）按字节计数。
#[cfg(windows)]
fn markdown_file_name_length(name: &str) -> usize {
    name.encode_utf16().count()
}

#[cfg(not(windows))]
fn markdown_file_name_length(name: &str) -> usize {
    name.len()
}

/// 判断文件名第一个点之前的基名是否是 Windows 保留设备名（ASCII 忽略大小写）。
///
/// 除 `CON` / `PRN` / `AUX` / `NUL` / `CONIN$` / `CONOUT$` 外，`COM0`–`COM9`、`LPT0`–`LPT9`
/// （以及 Windows 同样保留的上标数字 `¹` `²` `³` 变体）都不可用作文件名。
fn is_reserved_device_name(base: &str) -> bool {
    let upper = base.to_ascii_uppercase();
    if matches!(
        upper.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) {
        return true;
    }
    for prefix in ["COM", "LPT"] {
        if let Some(suffix) = upper.strip_prefix(prefix) {
            if matches!(
                suffix,
                "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
            ) {
                return true;
            }
        }
    }
    false
}

/// 校验重命名的新文件名：必须是跨平台安全的纯文件名，并带受支持的 Markdown 扩展名。
///
/// 规则（与前端将保持一致）：
/// - 非空、不能只含空白、不能以任意空白字符开头或结尾；不能是 `.` / `..`，不能以点结尾；
/// - 不能包含路径分隔符 `/` `\`、控制字符或 Windows 保留字符 `: * ? " < > |`；
/// - 第一个点之前的基名不能是 Windows 保留设备名（忽略大小写，同时忽略基名末尾空格，
///   例如 `CON.md`、`CON.txt.md`、`CON .md` 都拒绝；`notes.CON.md`、`COM10.md` 允许）；
/// - 长度不超过 255（Windows 按 UTF-16 code units，其它平台按字节，含扩展名）；
/// - 必须带受支持的 Markdown 扩展名（`.md` / `.markdown` / `.mdown` / `.mkd` / `.txt`，ASCII 忽略
///   大小写），且扩展名前必须有非空 stem：`.md` 拒绝，`.draft.md` 允许。
fn validate_new_markdown_file_name(name: &str) -> Result<(), String> {
    if name.trim().is_empty() {
        return Err("新文件名不能为空，也不能只包含空白字符。".to_string());
    }
    let length = markdown_file_name_length(name);
    if length > MAX_MARKDOWN_FILE_NAME_LEN {
        let unit = if cfg!(windows) {
            "个 UTF-16 单元"
        } else {
            "字节"
        };
        return Err(format!(
            "新文件名过长：最多允许 {MAX_MARKDOWN_FILE_NAME_LEN} {unit}（当前为 {length}）。"
        ));
    }
    if name.chars().next().is_some_and(char::is_whitespace)
        || name.chars().last().is_some_and(char::is_whitespace)
    {
        return Err("新文件名不能以空白字符开头或结尾。".to_string());
    }
    if name == "." || name == ".." {
        return Err("新文件名不能是“.”或“..”。".to_string());
    }
    if name.ends_with('.') {
        return Err("新文件名不能以点（.）结尾。".to_string());
    }
    if name.contains(['/', '\\']) {
        return Err(
            "新文件名不能包含路径分隔符（/ 或 \\），只能是纯文件名，不能指定其它文件夹。"
                .to_string(),
        );
    }
    if name.chars().any(char::is_control) {
        return Err("新文件名不能包含控制字符。".to_string());
    }
    if name
        .chars()
        .any(|ch| matches!(ch, ':' | '*' | '?' | '"' | '<' | '>' | '|'))
    {
        return Err("新文件名不能包含 Windows 保留字符（: * ? \" < > |）。".to_string());
    }
    // 按第一个点前的基名判断保留设备名；Windows 会忽略基名末尾的空格。
    let base = name.split('.').next().unwrap_or(name).trim_end();
    if is_reserved_device_name(base) {
        return Err(format!("新文件名不能使用 Windows 保留设备名“{base}”。"));
    }

    let Some((stem, extension)) = name.rsplit_once('.') else {
        return Err(format!(
            "新文件名必须带受支持的 Markdown 扩展名（{SUPPORTED_EXTENSIONS_HINT}）。"
        ));
    };
    if stem.is_empty() {
        return Err(format!(
            "新文件名“{name}”无效：扩展名“.{extension}”前必须有非空的文件名。"
        ));
    }
    if !is_supported_markdown_extension(extension) {
        return Err(format!(
            "不支持的新文件扩展名“.{extension}”：只能使用受支持的 Markdown 扩展名（{SUPPORTED_EXTENSIONS_HINT}）。"
        ));
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// 仅大小写改名：受保护中转文件两步法
// ---------------------------------------------------------------------------

/// 判断 `target` 是否只是 `source` 在大小写不敏感文件系统上的同一个目录项。
///
/// 只有两个路径都能规范化到同一个真实路径时才算同一目录项：Windows / macOS 的大小写不敏感卷上
/// `notes.md` 与 `Notes.md` 指向同一文件，`canonicalize` 得到相同结果；符号链接（即使指向源文件）、
/// 目录、硬链接别名或并存的不同文件都不会被误判为同一目录项。
fn is_same_directory_entry(source: &Path, target: &Path) -> bool {
    match fs::symlink_metadata(target) {
        Ok(metadata) if metadata.file_type().is_symlink() || !metadata.is_file() => return false,
        Ok(_) => {}
        Err(_) => return false,
    }
    match (fs::canonicalize(source), fs::canonicalize(target)) {
        (Ok(source_canonical), Ok(target_canonical)) => source_canonical == target_canonical,
        _ => false,
    }
}

/// 生成仅大小写改名使用的受保护中转文件名（与可丢弃写临时文件完全不同的命名空间）。
fn preserved_rename_file_name(pid: u32, sequence: u64, nonce: u128) -> String {
    format!("{PRESERVED_RENAME_PREFIX}{pid}-{sequence}-{nonce}{PRESERVED_RENAME_SUFFIX}")
}

/// 仅大小写改名（目标已存在且与源指向同一目录项）的两步原子无覆盖改名。
///
/// 1. 用 `rename_noreplace` 把旧文件原子移入同目录唯一的隐藏受保护中转名
///    `.lullquill-keep-<pid>-<seq>-<nonce>.preserved`（已存在则换下一个序号重试，绝不覆盖）；
/// 2. 再用 `rename_noreplace` 把中转名改为目标大小写；成功即消耗中转文件，不留残留。
///
/// 恢复策略：第二步失败先尝试用 `rename_noreplace` 把中转文件改回原文件名；回滚成功时原文件完好且
/// 返回目标冲突等中文错误；若回滚也失败，原文件的唯一完整副本仍保存在受保护中转文件中，错误信息给出
/// 该中转文件的完整路径与手动恢复方法，不丢失用户内容。
fn case_only_rename(
    directory: &Path,
    old_path: &Path,
    old_name: &str,
    new_path: &Path,
    new_name: &str,
) -> Result<(), String> {
    let pid = std::process::id();
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_nanos())
        .unwrap_or(0);
    let mut temp_path: Option<PathBuf> = None;
    for _ in 0..MAX_PRESERVED_NAME_ATTEMPTS {
        let sequence = NEXT_PRESERVED_RENAME_SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let candidate = directory.join(preserved_rename_file_name(pid, sequence, nonce));
        match noreplace::rename_noreplace(&rename_os_path(old_path), &rename_os_path(&candidate)) {
            Ok(()) => {
                temp_path = Some(candidate);
                break;
            }
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(err) => {
                return Err(format!(
                    "无法重命名“{old_name}”为“{new_name}”：{}。",
                    trim_error_detail(&fs_ops::describe_os_error(&err))
                ));
            }
        }
    }
    let Some(temp_path) = temp_path else {
        return Err(format!(
            "无法重命名“{old_name}”为“{new_name}”：无法在所在文件夹中生成唯一的受保护中转文件名，请稍后重试。"
        ));
    };

    match noreplace::rename_noreplace(&rename_os_path(&temp_path), &rename_os_path(new_path)) {
        Ok(()) => Ok(()),
        Err(err) => {
            let reason = if err.kind() == io::ErrorKind::AlreadyExists {
                format!("目标文件名“{new_name}”已存在")
            } else {
                trim_error_detail(&fs_ops::describe_os_error(&err)).to_string()
            };
            match noreplace::rename_noreplace(
                &rename_os_path(&temp_path),
                &rename_os_path(old_path),
            ) {
                Ok(()) => Err(format!("无法重命名：{reason}。")),
                Err(rollback_err) => Err(rollback_failure_message(
                    old_name,
                    new_name,
                    &reason,
                    &rollback_err,
                    &temp_path,
                )),
            }
        }
    }
}

/// 构造仅大小写改名在自动回滚也失败时的错误与恢复提示：必须给出受保护中转文件的完整路径。
fn rollback_failure_message(
    old_name: &str,
    new_name: &str,
    reason: &str,
    rollback_err: &io::Error,
    temp_path: &Path,
) -> String {
    format!(
        "无法重命名“{old_name}”为“{new_name}”：{reason}；且自动恢复原文件名失败（{}）。原文件内容仍完整保存在受保护的中转文件“{}”中（该文件不会被自动清理）。请手动把该中转文件移回原文件名“{old_name}”，或其它带受支持 Markdown 扩展名的普通文件名。",
        trim_error_detail(&fs_ops::describe_os_error(rollback_err)),
        temp_path.display(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};
    use std::sync::atomic::{AtomicU64, Ordering};

    static NEXT_ID: AtomicU64 = AtomicU64::new(0);

    /// 测试用临时目录，Drop 时清理；不触碰仓库或用户真实文档目录。
    struct TempDir {
        path: PathBuf,
    }

    impl TempDir {
        fn new(tag: &str) -> Self {
            let id = NEXT_ID.fetch_add(1, Ordering::SeqCst);
            let path = std::env::temp_dir().join(format!(
                "lullquill-document-actions-test-{}-{tag}-{id}",
                std::process::id()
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

    fn entry_names(directory: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(directory)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    /// 把期望的条目名排成与 [`entry_names`] 相同的顺序，避免依赖手写排序。
    fn sorted(names: &[&str]) -> Vec<String> {
        let mut names: Vec<String> = names.iter().map(|name| (*name).to_string()).collect();
        names.sort();
        names
    }

    /// 断言目录里没有残留任何大小写改名用的受保护中转文件。
    fn assert_no_preserved_leftovers(directory: &Path) {
        let leftovers: Vec<String> = entry_names(directory)
            .into_iter()
            .filter(|name| name.starts_with(".lullquill-") || name.ends_with(".preserved"))
            .collect();
        assert!(
            leftovers.is_empty(),
            "不应残留受保护的中转文件：{leftovers:?}"
        );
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

    #[cfg(unix)]
    fn try_symlink_file(target: &Path, link: &Path) -> bool {
        std::os::unix::fs::symlink(target, link).is_ok()
    }

    #[cfg(windows)]
    fn try_symlink_file(target: &Path, link: &Path) -> bool {
        // 普通用户没有创建符号链接的权限时返回 false，对应断言在 Windows 上跳过。
        std::os::windows::fs::symlink_file(target, link).is_ok()
    }

    // ---------- 打开文件位置 ----------

    #[test]
    fn open_location_reports_normalized_parent_directory_of_existing_file() {
        let dir = TempDir::new("open-existing");
        let file = dir.write("笔记.md", "# 你好");
        let opened = RefCell::new(None);

        let result = open_document_location_with_opener(&file, |directory| {
            *opened.borrow_mut() = Some(directory.to_path_buf());
            Ok(())
        });

        assert_eq!(result, Ok(()));
        let opened = opened.into_inner().expect("opener 应被调用一次");
        assert!(opened.is_absolute());
        assert_eq!(opened, dir.path);
        assert_eq!(opened, file.parent().unwrap());
    }

    #[test]
    fn open_location_allows_missing_document_when_parent_exists_and_folds_dot_segments() {
        let dir = TempDir::new("open-missing-file");
        // `ghost` 并不存在：词法折叠后父目录仍是真实存在的临时目录，文档本身缺失不影响打开位置。
        let input = dir.join("ghost").join("..").join(".").join("尚未保存.md");
        let opened = RefCell::new(None);

        let result = open_document_location_with_opener(&input, |directory| {
            *opened.borrow_mut() = Some(directory.to_path_buf());
            Ok(())
        });

        assert_eq!(result, Ok(()));
        assert_eq!(opened.into_inner().expect("opener 应被调用"), dir.path);
        assert!(!dir.join("尚未保存.md").exists(), "打开位置不应创建文档");
        assert!(!dir.join("ghost").exists(), "打开位置不应创建任何目录");
    }

    #[test]
    fn open_location_resolves_relative_document_against_cwd() {
        let dir = TempDir::new("open-relative");
        let file = dir.write("relative-note.md", "x");
        let cwd = std::env::current_dir().unwrap();
        let Some(relative) = pathdiff_relative(&cwd, &file) else {
            // 不同盘符无法用相对路径表达，跳过。
            return;
        };
        assert!(!Path::new(&relative).is_absolute());
        let opened = RefCell::new(None);

        let result = open_document_location_with_opener(Path::new(&relative), |directory| {
            *opened.borrow_mut() = Some(directory.to_path_buf());
            Ok(())
        });

        assert_eq!(result, Ok(()));
        let opened = opened.into_inner().expect("opener 应被调用");
        assert!(opened.is_absolute());
        assert_eq!(opened, dir.path);
    }

    #[test]
    fn open_location_missing_parent_returns_chinese_error_and_never_calls_opener() {
        let dir = TempDir::new("open-missing-parent");
        let missing = dir.join("不存在的文件夹");
        let called = Cell::new(false);

        let err = open_document_location_with_opener(&missing.join("笔记.md"), |_directory| {
            called.set(true);
            Ok(())
        })
        .unwrap_err();

        assert_eq!(
            err,
            format!(
                "无法读取文件夹“{}”：文件夹不存在，可能已被移动或删除。",
                missing.display()
            )
        );
        assert!(!called.get(), "父目录缺失时不应调用 opener");
        assert!(!missing.exists(), "不应自动创建缺失的文件夹");
    }

    #[test]
    fn open_location_rejects_blank_and_nul_paths_without_calling_opener() {
        for raw in ["", "   ", "\t\r\n"] {
            let called = Cell::new(false);
            let err = open_document_location_with_opener(Path::new(raw), |_directory| {
                called.set(true);
                Ok(())
            })
            .unwrap_err();
            assert!(err.contains("文档路径为空"), "输入 {raw:?} 实际错误：{err}");
            assert!(err.contains("无法定位文档所在文件夹"), "实际错误：{err}");
            assert!(!called.get(), "输入 {raw:?} 不应调用 opener");
        }
        let called = Cell::new(false);
        let err = open_document_location_with_opener(
            Path::new("C:\\notes\\bad\0name.md"),
            |_directory| {
                called.set(true);
                Ok(())
            },
        )
        .unwrap_err();
        assert!(err.contains("无效字符"), "实际错误：{err}");
        assert!(!err.contains('\0'), "错误文本不应包含 NUL");
        assert!(!called.get());
    }

    #[test]
    fn open_location_rejects_directory_input_instead_of_opening_its_parent() {
        let dir = TempDir::new("open-dir-input");
        let sub = dir.join("子文件夹");
        fs::create_dir(&sub).unwrap();
        dir.write("sibling.md", "x");
        let called = Cell::new(false);

        let err = open_document_location_with_opener(&sub, |_directory| {
            called.set(true);
            Ok(())
        })
        .unwrap_err();

        assert!(err.contains("无法定位文档所在文件夹"), "实际错误：{err}");
        assert!(err.contains("是一个文件夹"), "实际错误：{err}");
        assert!(err.contains("子文件夹"), "实际错误：{err}");
        assert!(!called.get(), "目录输入不应打开它的上一级文件夹");
    }

    #[test]
    fn open_location_rejects_parent_path_that_is_a_file() {
        let dir = TempDir::new("open-parent-is-file");
        let file = dir.write("not-a-folder.md", "x");
        let called = Cell::new(false);

        let err = open_document_location_with_opener(&file.join("child.md"), |_directory| {
            called.set(true);
            Ok(())
        })
        .unwrap_err();

        assert!(err.starts_with("无法读取文件夹“"), "实际错误：{err}");
        assert!(err.contains("not-a-folder.md"), "实际错误：{err}");
        assert!(err.contains("不是文件夹"), "实际错误：{err}");
        assert!(!called.get());
    }

    #[test]
    fn open_location_root_path_without_parent_returns_chinese_error() {
        #[cfg(windows)]
        let root = PathBuf::from(r"C:\");
        #[cfg(unix)]
        let root = PathBuf::from("/");
        let called = Cell::new(false);

        let err = open_document_location_with_opener(&root, |_directory| {
            called.set(true);
            Ok(())
        })
        .unwrap_err();

        assert!(err.contains("没有上级文件夹"), "实际错误：{err}");
        assert!(!called.get());
    }

    #[test]
    fn open_location_maps_opener_failure_to_chinese_error_naming_directory() {
        let dir = TempDir::new("open-failure");
        let file = dir.write("笔记.md", "x");

        let err = open_document_location_with_opener(&file, |_directory| {
            Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "系统文件管理器不可用",
            ))
        })
        .unwrap_err();

        assert_eq!(
            err,
            format!(
                "无法打开文件夹“{}”：系统文件管理器不可用。",
                dir.path.display()
            )
        );
    }

    // ---------- 重命名：正常路径与返回契约 ----------

    #[test]
    fn renames_markdown_file_in_place_and_returns_path_and_name_contract() {
        let dir = TempDir::new("rename-basic");
        let content = "# 标题\r\n\r\n正文与 emoji 📝\n";
        let source = dir.write("旧笔记.md", content);

        let result = rename_markdown_document(&source, "新笔记.markdown").unwrap();

        let expected_path = dir.join("新笔记.markdown");
        assert_eq!(
            result,
            FolderMarkdownFile {
                path: expected_path.to_string_lossy().into_owned(),
                name: "新笔记.markdown".to_string(),
            }
        );
        assert!(Path::new(&result.path).is_absolute());
        assert_eq!(Path::new(&result.path), expected_path.as_path());
        assert_eq!(Path::new(&result.path).parent(), Some(dir.path.as_path()));
        assert!(!source.exists(), "旧文件名不应继续存在");
        assert_eq!(fs::read_to_string(&expected_path).unwrap(), content);
        assert_eq!(entry_names(&dir.path), vec!["新笔记.markdown".to_string()]);
        assert_no_preserved_leftovers(&dir.path);

        // 序列化契约：只返回 `{ path, name }`，不含正文或指纹。
        let json = serde_json::to_value(&result).unwrap();
        assert_eq!(
            json,
            serde_json::json!({
                "path": result.path.clone(),
                "name": "新笔记.markdown"
            })
        );
        assert!(json.get("content").is_none());
        assert!(json.get("fingerprint").is_none());
    }

    #[test]
    fn rename_preserves_raw_bytes_and_never_decodes_or_rewrites_content() {
        let dir = TempDir::new("rename-raw-bytes");
        let bytes = [0xFF, 0xFE, 0x00, 0x01, b'#', b' ', 0xD6, 0xD0];
        let source = dir.join("binary.md");
        fs::write(&source, bytes).unwrap();

        let result = rename_markdown_document(&source, "binary-renamed.txt").unwrap();

        assert_eq!(result.name, "binary-renamed.txt");
        assert_eq!(
            fs::read(dir.join("binary-renamed.txt")).unwrap(),
            bytes.to_vec()
        );
        assert!(!source.exists());
        assert_eq!(
            entry_names(&dir.path),
            vec!["binary-renamed.txt".to_string()]
        );
    }

    #[test]
    fn accepts_supported_source_and_target_extensions_ascii_case_insensitively() {
        let dir = TempDir::new("rename-extensions");

        for (index, extension) in [
            "md", "MD", "markdown", "Markdown", "mdown", "mkd", "TXT", "txt", "MdOwN", "tXt",
        ]
        .iter()
        .enumerate()
        {
            let source_name = format!("源文档-{index}.{extension}");
            let source = dir.write(&source_name, "source content");
            let new_name = format!("改名后-{index}.markdown");

            let result = rename_markdown_document(&source, &new_name)
                .unwrap_or_else(|err| panic!("源扩展名 {extension:?} 应允许：{err}"));

            assert_eq!(result.name, new_name);
            assert_eq!(result.path, dir.join(&new_name).to_string_lossy());
            assert!(!source.exists(), "源文件 {source_name:?} 应已改名");
            assert_eq!(
                fs::read_to_string(dir.join(&new_name)).unwrap(),
                "source content"
            );
        }

        for (index, extension) in [
            "md", "MD", "markdown", "Markdown", "mdown", "mkd", "TXT", "txt", "MdOwN",
        ]
        .iter()
        .enumerate()
        {
            let source = dir.write(&format!("目标扩展-{index}.md"), "target content");
            let new_name = format!("新名字-{index}.{extension}");

            let result = rename_markdown_document(&source, &new_name)
                .unwrap_or_else(|err| panic!("目标扩展名 {extension:?} 应允许：{err}"));

            assert_eq!(
                result.name, new_name,
                "返回的 name 应保留调用方给定的大小写"
            );
            assert_eq!(result.path, dir.join(&new_name).to_string_lossy());
            assert!(!source.exists());
            assert_eq!(fs::read_to_string(&result.path).unwrap(), "target content");
        }
        assert_no_preserved_leftovers(&dir.path);
    }

    #[test]
    fn rename_stays_in_the_source_directory_and_returns_normalized_absolute_path() {
        let dir = TempDir::new("rename-same-dir");
        let nested = dir.join("子目录");
        fs::create_dir(&nested).unwrap();
        let source = nested.join("note.md");
        fs::write(&source, "same directory").unwrap();
        // 输入路径带有 `.` 与可折叠的 `..`：返回路径应已词法规范化，且父目录不变。
        let input = nested.join(".").join("..").join("子目录").join("note.md");

        let result = rename_markdown_document(&input, "renamed.md").unwrap();

        assert!(Path::new(&result.path).is_absolute());
        assert_eq!(Path::new(&result.path), nested.join("renamed.md").as_path());
        assert_eq!(Path::new(&result.path).parent(), Some(nested.as_path()));
        assert!(
            !result.path.contains(".."),
            "返回路径不应残留 ..：{}",
            result.path
        );
        assert_eq!(
            fs::read_to_string(nested.join("renamed.md")).unwrap(),
            "same directory"
        );
        assert!(!source.exists());
        assert_eq!(entry_names(&nested), vec!["renamed.md".to_string()]);
        assert_eq!(entry_names(&dir.path), vec!["子目录".to_string()]);
        assert_no_preserved_leftovers(&nested);
    }

    #[test]
    fn relative_source_path_is_resolved_against_cwd_and_returns_absolute_path() {
        let dir = TempDir::new("rename-relative");
        let source = dir.write("相对笔记.md", "relative content");
        let cwd = std::env::current_dir().unwrap();
        let Some(relative) = pathdiff_relative(&cwd, &source) else {
            return;
        };
        assert!(!Path::new(&relative).is_absolute());

        let result = rename_markdown_document(Path::new(&relative), "相对笔记-改名.md").unwrap();

        assert!(Path::new(&result.path).is_absolute());
        assert_eq!(
            Path::new(&result.path),
            dir.join("相对笔记-改名.md").as_path()
        );
        assert_eq!(result.name, "相对笔记-改名.md");
        assert_eq!(
            fs::read_to_string(dir.join("相对笔记-改名.md")).unwrap(),
            "relative content"
        );
    }

    #[test]
    fn allows_hidden_markdown_target_and_hidden_markdown_source_with_non_empty_stem() {
        let dir = TempDir::new("rename-hidden");
        let source = dir.write("notes.md", "# 草稿内容");

        let hidden = rename_markdown_document(&source, ".draft.md").unwrap();

        assert_eq!(hidden.name, ".draft.md");
        assert_eq!(hidden.path, dir.join(".draft.md").to_string_lossy());
        assert_eq!(entry_names(&dir.path), vec![".draft.md".to_string()]);
        assert_eq!(
            fs::read_to_string(dir.join(".draft.md")).unwrap(),
            "# 草稿内容"
        );
        assert_no_preserved_leftovers(&dir.path);

        // 隐藏的 Markdown 文件本身也是合法源文件，可以再次改名回普通文件名并保留内容。
        let visible = rename_markdown_document(Path::new(&hidden.path), "published.md").unwrap();
        assert_eq!(visible.name, "published.md");
        assert_eq!(visible.path, dir.join("published.md").to_string_lossy());
        assert_eq!(entry_names(&dir.path), vec!["published.md".to_string()]);
        assert_eq!(
            fs::read_to_string(dir.join("published.md")).unwrap(),
            "# 草稿内容"
        );
        assert_no_preserved_leftovers(&dir.path);
    }

    #[test]
    fn allows_names_that_only_resemble_reserved_devices_or_contain_inner_spaces() {
        let dir = TempDir::new("rename-allowed-names");
        let allowed = [
            "CONSOLE.md",
            "COM10.md",
            "LPT10.md",
            "con-notes.md",
            "nulify.md",
            "notes.CON.md",
            "auxiliary.txt",
            "我的 笔记.md",
            "Résumé 最终版.markdown",
            "emoji 📝.md",
            ".draft.md",
            "a..md",
            "..md",
        ];

        for (index, new_name) in allowed.iter().enumerate() {
            let source = dir.write(&format!("allowed-source-{index}.md"), new_name);
            let result = rename_markdown_document(&source, new_name)
                .unwrap_or_else(|err| panic!("新文件名 {new_name:?} 应允许：{err}"));
            assert_eq!(result.name, *new_name);
            assert_eq!(result.path, dir.join(new_name).to_string_lossy());
            assert_eq!(fs::read_to_string(dir.join(new_name)).unwrap(), *new_name);
            assert!(!source.exists());
        }

        assert_eq!(entry_names(&dir.path), sorted(&allowed));
        assert_no_preserved_leftovers(&dir.path);
    }

    #[test]
    fn enforces_255_length_limit_by_platform_unit() {
        // `.md` 占 3 个长度单位，ASCII 字符在两种口径下都占 1 个。
        let exact_ascii = format!("{}.md", "a".repeat(252));
        assert_eq!(exact_ascii.len(), 255);
        assert_eq!(markdown_file_name_length(&exact_ascii), 255);
        assert!(
            validate_new_markdown_file_name(&exact_ascii).is_ok(),
            "恰好 255 应允许"
        );

        let too_long_ascii = format!("{}.md", "a".repeat(253));
        assert_eq!(too_long_ascii.len(), 256);
        let err = validate_new_markdown_file_name(&too_long_ascii).unwrap_err();
        assert!(err.contains("过长"), "实际错误：{err}");
        assert!(err.contains("255"), "实际错误：{err}");

        #[cfg(windows)]
        {
            // Windows 按 UTF-16 code units：BMP 汉字占 1 个单元，增补平面 emoji 占 2 个单元。
            let bmp_exact = format!("{}.md", "图".repeat(252));
            assert_eq!(bmp_exact.encode_utf16().count(), 255);
            assert!(validate_new_markdown_file_name(&bmp_exact).is_ok());
            let bmp_over = format!("{}.md", "图".repeat(253));
            assert_eq!(bmp_over.encode_utf16().count(), 256);
            assert!(validate_new_markdown_file_name(&bmp_over)
                .unwrap_err()
                .contains("过长"));

            let emoji_exact = format!("{}.md", "😀".repeat(126));
            assert_eq!(emoji_exact.encode_utf16().count(), 255);
            assert!(emoji_exact.len() > 255, "字节数不是 Windows 的判定口径");
            assert!(
                validate_new_markdown_file_name(&emoji_exact).is_ok(),
                "126 个 emoji（252 个 UTF-16 单元）加 .md 恰好 255，应允许"
            );
            let emoji_over = format!("{}.md", "😀".repeat(127));
            assert_eq!(emoji_over.encode_utf16().count(), 257);
            assert!(validate_new_markdown_file_name(&emoji_over)
                .unwrap_err()
                .contains("过长"));
        }

        #[cfg(unix)]
        {
            // Unix 按字节：每个汉字 3 字节，每个 emoji 4 字节。
            let cjk_exact = format!("{}.md", "图".repeat(84));
            assert_eq!(cjk_exact.len(), 255);
            assert!(validate_new_markdown_file_name(&cjk_exact).is_ok());
            let cjk_over = format!("{}.md", "图".repeat(85));
            assert_eq!(cjk_over.len(), 258);
            assert!(validate_new_markdown_file_name(&cjk_over)
                .unwrap_err()
                .contains("过长"));

            let emoji_exact = format!("{}.md", "😀".repeat(63));
            assert_eq!(emoji_exact.len(), 255);
            assert!(validate_new_markdown_file_name(&emoji_exact).is_ok());
            let emoji_over = format!("{}.md", "😀".repeat(64));
            assert_eq!(emoji_over.len(), 259);
            assert!(validate_new_markdown_file_name(&emoji_over)
                .unwrap_err()
                .contains("过长"));
        }
    }

    #[test]
    fn renames_to_a_file_name_at_the_255_unit_limit() {
        let dir = TempDir::new("rename-max-length");
        let source = dir.write("short.md", "max length content");
        let new_name = format!("{}.md", "a".repeat(252));
        assert_eq!(markdown_file_name_length(&new_name), 255);

        let result = rename_markdown_document(&source, &new_name)
            .unwrap_or_else(|err| panic!("恰好 255 个长度单位的新文件名应允许：{err}"));

        assert_eq!(result.name, new_name);
        assert_eq!(result.path, dir.join(&new_name).to_string_lossy());
        assert_eq!(entry_names(&dir.path), vec![new_name.clone()]);
        assert_eq!(
            fs::read_to_string(dir.join(&new_name)).unwrap(),
            "max length content"
        );
        assert_no_preserved_leftovers(&dir.path);
    }

    #[test]
    fn renamed_file_is_listed_as_sibling_markdown_with_new_path_and_name() {
        let dir = TempDir::new("rename-then-list");
        let source = dir.write("active.md", "# active");
        dir.write("other.txt", "# other");
        let result = rename_markdown_document(&source, "改名后的笔记.MD").unwrap();

        let listing = folder::list_sibling_markdown_files(Path::new(&result.path)).unwrap();

        assert_eq!(Path::new(&listing.directory), dir.path.as_path());
        assert_eq!(
            listing.files,
            vec![
                FolderMarkdownFile {
                    path: dir.join("other.txt").to_string_lossy().into_owned(),
                    name: "other.txt".to_string(),
                },
                FolderMarkdownFile {
                    path: result.path.clone(),
                    name: "改名后的笔记.MD".to_string(),
                },
            ]
        );
    }

    // ---------- 重命名：目标冲突与不覆盖 ----------

    #[test]
    fn refuses_existing_target_without_overwriting_either_file() {
        let dir = TempDir::new("rename-conflict");
        let source = dir.write("源.md", "源内容不能被丢失");
        let existing = dir.write("已存在.md", "目标原有内容必须保留");

        let err = rename_markdown_document(&source, "已存在.md").unwrap_err();

        assert_eq!(err, "无法重命名：目标文件名“已存在.md”已存在。");
        assert_eq!(fs::read_to_string(&source).unwrap(), "源内容不能被丢失");
        assert_eq!(
            fs::read_to_string(&existing).unwrap(),
            "目标原有内容必须保留"
        );
        assert_eq!(
            entry_names(&dir.path),
            sorted(&["源.md", "已存在.md"]),
            "冲突时两个文件都应保持原样，不产生新条目"
        );
        assert_no_preserved_leftovers(&dir.path);
    }

    #[test]
    fn refuses_existing_directory_target_without_overwriting_or_moving_it() {
        let dir = TempDir::new("rename-target-dir");
        let source = dir.write("源.md", "源内容");
        let target_dir = dir.join("占用的名字.md");
        fs::create_dir(&target_dir).unwrap();
        fs::write(target_dir.join("inside.md"), "inside").unwrap();

        let err = rename_markdown_document(&source, "占用的名字.md").unwrap_err();

        assert_eq!(err, "无法重命名：目标文件名“占用的名字.md”已存在。");
        assert_eq!(fs::read_to_string(&source).unwrap(), "源内容");
        assert_eq!(
            fs::read_to_string(target_dir.join("inside.md")).unwrap(),
            "inside"
        );
        assert_eq!(entry_names(&dir.path), sorted(&["源.md", "占用的名字.md"]));
        assert_eq!(entry_names(&target_dir), vec!["inside.md".to_string()]);
        assert_no_preserved_leftovers(&dir.path);
    }

    #[test]
    fn refuses_existing_foreign_case_variant_where_filesystem_keeps_distinct_files() {
        let dir = TempDir::new("rename-case-distinct");
        let source = dir.write("notes.md", "lower-content");
        let upper = dir.join("Notes.md");
        // 大小写不敏感文件系统上 `Notes.md` 与 `notes.md` 是同一个目录项，构造不出两个不同文件；跳过。
        if same_file::is_same_file(&source, &upper).unwrap_or(false) {
            return;
        }
        fs::write(&upper, "upper-content").unwrap();
        assert_ne!(
            fs::canonicalize(&source).ok(),
            fs::canonicalize(&upper).ok(),
            "需要大小写敏感文件系统上的两个独立目录项"
        );

        let err = rename_markdown_document(&source, "Notes.md").unwrap_err();

        assert_eq!(err, "无法重命名：目标文件名“Notes.md”已存在。");
        assert_eq!(fs::read_to_string(&source).unwrap(), "lower-content");
        assert_eq!(fs::read_to_string(&upper).unwrap(), "upper-content");
        assert_eq!(entry_names(&dir.path), sorted(&["notes.md", "Notes.md"]));
        assert_no_preserved_leftovers(&dir.path);
    }

    // ---------- 重命名：大小写改名与中转文件 ----------

    #[test]
    fn renames_file_when_only_ascii_case_changes_across_case_sensitive_and_insensitive_filesystems()
    {
        let dir = TempDir::new("rename-case");
        let source = dir.write("notes.md", "# 大小写改名也要保留内容\n");

        let result = rename_markdown_document(&source, "Notes.md").unwrap();

        assert_eq!(result.name, "Notes.md");
        assert_eq!(result.path, dir.join("Notes.md").to_string_lossy());
        // 不直接断言 !dir.join("notes.md").exists()：大小写不敏感文件系统上它仍解析到改名后的文件。
        // 改为检查目录里的真实条目名，Windows / macOS 与 Linux 都成立。
        assert_eq!(entry_names(&dir.path), vec!["Notes.md".to_string()]);
        assert_eq!(
            fs::read_to_string(dir.join("Notes.md")).unwrap(),
            "# 大小写改名也要保留内容\n"
        );
        assert_no_preserved_leftovers(&dir.path);
    }

    #[test]
    fn renames_file_when_only_extension_case_changes() {
        let dir = TempDir::new("rename-ext-case");
        let source = dir.write("notes.md", "extension case content");

        let result = rename_markdown_document(&source, "notes.MD").unwrap();

        assert_eq!(result.name, "notes.MD");
        assert_eq!(result.path, dir.join("notes.MD").to_string_lossy());
        assert_eq!(entry_names(&dir.path), vec!["notes.MD".to_string()]);
        assert_eq!(
            fs::read_to_string(dir.join("notes.MD")).unwrap(),
            "extension case content"
        );
        assert_no_preserved_leftovers(&dir.path);
    }

    #[test]
    fn case_only_two_step_rename_uses_hidden_preserved_temp_and_leaves_no_residue() {
        let dir = TempDir::new("rename-two-step");
        let source = dir.write("draft.md", "payload stays intact");
        let new_path = dir.join("DRAFT.MD");

        // 直接调用两步实现：在大小写敏感文件系统上也会真实经过 `.lullquill-keep-*.preserved` 中转。
        case_only_rename(&dir.path, &source, "draft.md", &new_path, "DRAFT.MD").unwrap();

        assert_eq!(entry_names(&dir.path), vec!["DRAFT.MD".to_string()]);
        assert_eq!(
            fs::read_to_string(&new_path).unwrap(),
            "payload stays intact"
        );
        // 不直接断言 !source.exists()：Windows 大小写不敏感，旧大小写路径仍解析到 DRAFT.MD；
        // 上面的真实条目断言已证明旧目录项已被移走，且没有残留中转文件。
        assert_no_preserved_leftovers(&dir.path);
    }

    #[test]
    fn case_only_two_step_rename_rolls_back_when_second_step_conflicts() {
        let dir = TempDir::new("rename-two-step-rollback");
        let source = dir.write("old.md", "old content must survive");
        let occupied = dir.write("Occupied.md", "do not touch");

        // 第一步把 old.md 移入中转文件；第二步目标被占用而失败；自动回滚应把中转文件移回 old.md。
        let err =
            case_only_rename(&dir.path, &source, "old.md", &occupied, "Occupied.md").unwrap_err();

        assert_eq!(err, "无法重命名：目标文件名“Occupied.md”已存在。");
        assert_eq!(
            fs::read_to_string(&source).unwrap(),
            "old content must survive"
        );
        assert_eq!(fs::read_to_string(&occupied).unwrap(), "do not touch");
        assert_eq!(entry_names(&dir.path), sorted(&["old.md", "Occupied.md"]));
        assert_no_preserved_leftovers(&dir.path);
    }

    #[test]
    fn case_only_two_step_rename_rolls_back_when_second_step_hits_missing_directory() {
        let dir = TempDir::new("rename-two-step-missing-target-dir");
        let source = dir.write("old.md", "old content");
        let new_path = dir.join("不存在的子目录").join("New.md");

        let err = case_only_rename(&dir.path, &source, "old.md", &new_path, "New.md").unwrap_err();

        assert!(err.starts_with("无法重命名："), "实际错误：{err}");
        assert!(!err.contains('\0'), "实际错误：{err}");
        assert_eq!(fs::read_to_string(&source).unwrap(), "old content");
        assert_eq!(entry_names(&dir.path), vec!["old.md".to_string()]);
        assert!(!dir.join("不存在的子目录").exists());
        assert_no_preserved_leftovers(&dir.path);
    }

    #[test]
    fn preserved_rename_file_name_uses_documented_hidden_namespace() {
        let name = preserved_rename_file_name(4242, 7, 987_654_321);
        assert_eq!(name, ".lullquill-keep-4242-7-987654321.preserved");
        assert!(name.starts_with(PRESERVED_RENAME_PREFIX));
        assert!(name.ends_with(PRESERVED_RENAME_SUFFIX));
        assert!(!is_supported_markdown_extension(
            Path::new(&name)
                .extension()
                .and_then(|ext| ext.to_str())
                .unwrap_or("")
        ));
    }

    #[test]
    fn rename_os_path_only_rewrites_windows_paths_for_the_os_primitive() {
        #[cfg(windows)]
        {
            assert_eq!(
                rename_os_path(Path::new(r"C:\Users\me\笔记\长名字.md")),
                PathBuf::from(r"\\?\C:\Users\me\笔记\长名字.md")
            );
            assert_eq!(
                rename_os_path(Path::new(r"\\server\share\笔记\a.md")),
                PathBuf::from(r"\\?\UNC\server\share\笔记\a.md")
            );
            // 已经带 verbatim / device 前缀的路径原样传递，不重复添加前缀。
            for already in [r"\\?\C:\notes\a.md", r"\\.\C:\notes\a.md"] {
                assert_eq!(rename_os_path(Path::new(already)), PathBuf::from(already));
            }
        }
        #[cfg(not(windows))]
        {
            let path = Path::new("/notes/长名字.md");
            assert_eq!(rename_os_path(path), path);
        }
    }

    #[test]
    fn rollback_failure_message_gives_full_preserved_temp_path_for_manual_recovery() {
        #[cfg(windows)]
        let temp = Path::new(r"C:\notes\.lullquill-keep-4242-7-123456789.preserved");
        #[cfg(unix)]
        let temp = Path::new("/notes/.lullquill-keep-4242-7-123456789.preserved");
        let rollback_err = io::Error::new(io::ErrorKind::PermissionDenied, "拒绝访问");

        let message = rollback_failure_message(
            "旧笔记.md",
            "新笔记.md",
            "目标文件名“新笔记.md”已存在",
            &rollback_err,
            temp,
        );

        assert!(
            message.contains(&temp.to_string_lossy().into_owned()),
            "错误必须包含中转文件的完整路径，实际：{message}"
        );
        assert!(message.contains(".lullquill-keep-4242-7-123456789.preserved"));
        assert!(message.contains("旧笔记.md") && message.contains("新笔记.md"));
        assert!(message.contains("不会被自动清理"), "实际：{message}");
        assert!(message.contains("拒绝访问"), "实际：{message}");
    }

    // ---------- 重命名：新文件名校验 ----------

    #[test]
    fn rejects_new_name_without_non_empty_stem_before_markdown_extension() {
        let dir = TempDir::new("rename-dot-md");
        let source = dir.write("notes.md", "keep me");

        // 扩展名（最后一个点之后）前必须留有非空 stem：整个文件名只有 `.扩展名`（stem 为空）时拒绝；
        // `.draft.md` 的 stem 是 `.draft`，允许；`..md` 的 stem 是 `.`，同样非空。
        for name in [".md", ".MD", ".markdown", ".mdown", ".mkd", ".txt"] {
            let err = rename_markdown_document(&source, name).unwrap_err();
            assert!(
                err.contains("扩展名") && err.contains("非空"),
                "输入 {name:?} 实际错误：{err}"
            );
        }
        assert_eq!(fs::read_to_string(&source).unwrap(), "keep me");
        assert_eq!(entry_names(&dir.path), vec!["notes.md".to_string()]);
        assert_no_preserved_leftovers(&dir.path);
    }

    #[test]
    fn rejects_missing_or_unsupported_new_extensions() {
        let dir = TempDir::new("rename-bad-extension");
        let source = dir.write("notes.md", "keep me");

        for name in [
            "newname",
            "README",
            "new.pdf",
            "new.png",
            "new.htm",
            "new.doc",
            "new.md.bak",
            "new.md.tmp",
            "archive.tar.gz",
            "new md",
        ] {
            let err = rename_markdown_document(&source, name).unwrap_err();
            assert!(err.contains("扩展名"), "输入 {name:?} 实际错误：{err}");
            assert!(
                err.contains("不支持") || err.contains("必须带受支持的 Markdown 扩展名"),
                "输入 {name:?} 实际错误：{err}"
            );
        }
        assert_eq!(fs::read_to_string(&source).unwrap(), "keep me");
        assert_eq!(entry_names(&dir.path), vec!["notes.md".to_string()]);
        assert_no_preserved_leftovers(&dir.path);
    }

    #[test]
    fn rejects_invalid_new_names_and_never_touches_the_source() {
        let dir = TempDir::new("rename-invalid-names");
        let source = dir.write("notes.md", "keep me");
        let invalid = [
            "",
            "   ",
            " notes.md",
            "\tnotes.md",
            "notes.md ",
            "notes.md\t",
            "notes.md\n",
            "notes\0.md",
            "notes\tin\tmiddle.md",
            ".",
            "..",
            "notes.",
            "notes.md.",
            "notes..",
            "sub/notes.md",
            "sub\\notes.md",
            "../notes.md",
            "/abs.md",
            "C:\\abs.md",
            "C:notes.md",
            "a:b.md",
            "a*b.md",
            "a?b.md",
            "a\"b.md",
            "a<b.md",
            "a>b.md",
            "a|b.md",
            "notes.md:stream",
            "CON.md",
            "con.md",
            "Prn.markdown",
            "AUX.txt",
            "NUL.mkd",
            "nul.TXT",
            "CONIN$.md",
            "conin$.md",
            "CONOUT$.md",
            "conout$.markdown",
            "COM0.md",
            "COM1.md",
            "com2.md",
            "COM3.txt",
            "COM9.MD",
            "LPT0.md",
            "LPT1.md",
            "lpt2.md",
            "LPT9.txt",
            "CON.notes.md",
            "con.txt.md",
            "CON .md",
            "NUL..md",
        ];

        for name in invalid {
            let err = rename_markdown_document(&source, name).unwrap_err();
            assert!(!err.is_empty(), "输入 {name:?} 应返回中文错误");
            assert!(
                err.contains("新文件名") || err.contains("无法重命名"),
                "输入 {name:?} 实际错误：{err}"
            );
            assert!(err.ends_with('。'), "输入 {name:?} 实际错误：{err}");
            assert_eq!(
                fs::read_to_string(&source).unwrap(),
                "keep me",
                "输入 {name:?} 不应改动源文件"
            );
            assert_eq!(
                entry_names(&dir.path),
                vec!["notes.md".to_string()],
                "输入 {name:?} 不应产生任何新条目或中转文件"
            );
        }
        assert_no_preserved_leftovers(&dir.path);
    }

    #[test]
    fn invalid_new_name_errors_explain_the_reason_in_chinese() {
        let cases: &[(&str, &str)] = &[
            ("", "为空"),
            ("   ", "为空"),
            (" notes.md", "空白"),
            ("notes.md ", "空白"),
            ("notes.md.", "以点"),
            (".", "“.”或“..”"),
            ("..", "“.”或“..”"),
            ("sub/notes.md", "路径分隔符"),
            ("sub\\notes.md", "路径分隔符"),
            ("notes\0.md", "控制字符"),
            ("notes\tmiddle.md", "控制字符"),
            ("a:b.md", "保留字符"),
            ("a*b.md", "保留字符"),
            ("a?b.md", "保留字符"),
            ("a\"b.md", "保留字符"),
            ("a<b.md", "保留字符"),
            ("a>b.md", "保留字符"),
            ("a|b.md", "保留字符"),
            ("CON.md", "保留设备名"),
            ("con.txt.md", "保留设备名"),
            ("CON .md", "保留设备名"),
            ("COM0.md", "保留设备名"),
            ("LPT0.md", "保留设备名"),
            ("CONIN$.md", "保留设备名"),
            ("CONOUT$.markdown", "保留设备名"),
            ("newname", "扩展名"),
            ("new.pdf", "不支持"),
            (".md", "非空"),
        ];

        for (name, expected_fragment) in cases {
            let err = validate_new_markdown_file_name(name).unwrap_err();
            assert!(
                err.contains(expected_fragment),
                "输入 {name:?} 期望原因含 {expected_fragment:?}，实际错误：{err}"
            );
            assert!(err.ends_with('。'), "输入 {name:?} 实际错误：{err}");
        }
    }

    // ---------- 重命名：源文件校验 ----------

    #[test]
    fn rejects_missing_source_and_creates_nothing() {
        let dir = TempDir::new("rename-missing-source");
        let missing = dir.join("不存在.md");

        let err = rename_markdown_document(&missing, "新名字.md").unwrap_err();

        assert!(err.contains("找不到"), "实际错误：{err}");
        assert!(err.contains("不存在.md"), "实际错误：{err}");
        assert!(!missing.exists());
        assert!(!dir.join("新名字.md").exists());
        assert!(entry_names(&dir.path).is_empty());
    }

    #[test]
    fn rejects_blank_nul_and_drive_relative_source_paths() {
        for raw in ["", "   ", "\t\r\n"] {
            let err = rename_markdown_document(Path::new(raw), "新名字.md").unwrap_err();
            assert!(err.contains("文档路径为空"), "输入 {raw:?} 实际错误：{err}");
        }
        let err = rename_markdown_document(Path::new("C:\\notes\\bad\0name.md"), "新名字.md")
            .unwrap_err();
        assert!(err.contains("无效字符"), "实际错误：{err}");
        assert!(!err.contains('\0'), "错误文本不应包含 NUL");

        #[cfg(windows)]
        {
            // `C:notes.md` 带盘符前缀但不是绝对路径，不能臆测要改哪个目录里的文件。
            let err = rename_markdown_document(Path::new("C:notes.md"), "新名字.md").unwrap_err();
            assert!(err.contains("无法解析文档的完整路径"), "实际错误：{err}");
        }
    }

    #[test]
    fn rejects_directory_source_even_when_named_like_markdown() {
        let dir = TempDir::new("rename-directory-source");
        let folder = dir.join("其实是文件夹.md");
        fs::create_dir(&folder).unwrap();
        fs::write(folder.join("inside.md"), "inside").unwrap();

        let err = rename_markdown_document(&folder, "改名字.md").unwrap_err();

        assert!(err.contains("是一个文件夹"), "实际错误：{err}");
        assert!(err.contains("只能重命名普通文件"), "实际错误：{err}");
        assert!(
            folder.join("inside.md").is_file(),
            "目录内容不应被移动或改名"
        );
        assert_eq!(entry_names(&dir.path), vec!["其实是文件夹.md".to_string()]);
        assert_eq!(entry_names(&folder), vec!["inside.md".to_string()]);
        assert_no_preserved_leftovers(&dir.path);
    }

    #[test]
    fn rejects_symlink_source_without_touching_link_or_target() {
        let dir = TempDir::new("rename-symlink-source");
        let real = dir.write("real.md", "real content");
        let link = dir.join("link.md");
        if !try_symlink_file(&real, &link) {
            // 平台不支持或当前用户没有创建符号链接的权限（例如未开启开发者模式的 Windows）：跳过。
            return;
        }
        if !fs::symlink_metadata(&link).is_ok_and(|metadata| metadata.file_type().is_symlink()) {
            return;
        }

        let err = rename_markdown_document(&link, "renamed.md").unwrap_err();

        assert!(err.contains("符号链接"), "实际错误：{err}");
        assert!(
            fs::symlink_metadata(&link)
                .unwrap()
                .file_type()
                .is_symlink(),
            "链接目录项必须保持原样"
        );
        assert_eq!(fs::read_to_string(&real).unwrap(), "real content");
        assert!(!dir.join("renamed.md").exists());
        assert_eq!(entry_names(&dir.path), sorted(&["link.md", "real.md"]));
        assert_no_preserved_leftovers(&dir.path);
    }

    #[test]
    fn rejects_dangling_symlink_source_as_symlink() {
        let dir = TempDir::new("rename-dangling-symlink");
        let missing_target = dir.join("missing-target.md");
        let link = dir.join("dangling.md");
        if !try_symlink_file(&missing_target, &link) {
            return;
        }
        if !fs::symlink_metadata(&link).is_ok_and(|metadata| metadata.file_type().is_symlink()) {
            return;
        }

        let err = rename_markdown_document(&link, "renamed.md").unwrap_err();

        assert!(err.contains("符号链接"), "实际错误：{err}");
        assert!(
            fs::symlink_metadata(&link).is_ok(),
            "悬空链接目录项不应被移动或删除"
        );
        assert_eq!(entry_names(&dir.path), vec!["dangling.md".to_string()]);
    }

    #[test]
    fn rejects_sources_whose_extension_is_not_supported_markdown() {
        let dir = TempDir::new("rename-unsupported-source");
        let sources = [
            "notes.pdf",
            "notes.htm",
            "notes.md.bak",
            "notes.md.tmp",
            "image.png",
            "README",
            ".md",
            ".gitignore",
        ];
        for (index, name) in sources.iter().enumerate() {
            let source = dir.write(name, "not a supported markdown document");
            let target = format!("renamed-{index}.md");

            let err = rename_markdown_document(&source, &target).unwrap_err();

            assert!(
                err.contains("不是受支持的 Markdown 文档"),
                "源 {name:?} 实际错误：{err}"
            );
            assert_eq!(
                fs::read_to_string(&source).unwrap(),
                "not a supported markdown document",
                "源 {name:?} 不应被改动"
            );
            assert!(!dir.join(&target).exists(), "源 {name:?} 不应被改名");
        }
        assert_eq!(entry_names(&dir.path), sorted(&sources));
        assert_no_preserved_leftovers(&dir.path);
    }

    // ---------- 重命名：同名 no-op ----------

    #[test]
    fn renaming_to_exact_same_name_is_successful_noop() {
        let dir = TempDir::new("rename-noop");
        let source = dir.write("保持原名.md", "# 内容保持不变\n");
        let before = fs::read(&source).unwrap();

        let result = rename_markdown_document(&source, "保持原名.md").unwrap();

        assert_eq!(
            result,
            FolderMarkdownFile {
                path: source.to_string_lossy().into_owned(),
                name: "保持原名.md".to_string(),
            }
        );
        assert!(Path::new(&result.path).is_absolute());
        assert_eq!(fs::read(&source).unwrap(), before);
        assert_eq!(entry_names(&dir.path), vec!["保持原名.md".to_string()]);
        assert_no_preserved_leftovers(&dir.path);
    }

    #[test]
    fn exact_same_name_noop_still_validates_source_and_new_name() {
        let dir = TempDir::new("rename-noop-validation");

        let missing = dir.join("missing.md");
        let err = rename_markdown_document(&missing, "missing.md").unwrap_err();
        assert!(err.contains("找不到"), "实际错误：{err}");

        let folder = dir.join("folder.md");
        fs::create_dir(&folder).unwrap();
        let err = rename_markdown_document(&folder, "folder.md").unwrap_err();
        assert!(err.contains("是一个文件夹"), "实际错误：{err}");

        // 新文件名先于源文件校验：要求把 doc.pdf 原样重命名时，新名字 `.pdf` 本身就因不支持的扩展名被拒绝。
        let pdf = dir.write("doc.pdf", "pdf content");
        let err = rename_markdown_document(&pdf, "doc.pdf").unwrap_err();
        assert!(err.contains("不支持"), "实际错误：{err}");
        assert!(err.contains(".pdf"), "实际错误：{err}");

        // 非法的新扩展名同样在触碰文件系统前被拒绝，源文件保持不变。
        let md = dir.write("note.md", "md content");
        let err = rename_markdown_document(&md, "note.pdf").unwrap_err();
        assert!(err.contains("不支持"), "实际错误：{err}");

        assert_eq!(
            fs::read_to_string(&md).unwrap(),
            "md content",
            "失败的调用不应改动源文件"
        );
        assert_eq!(
            entry_names(&dir.path),
            sorted(&["doc.pdf", "folder.md", "note.md"])
        );
        assert_eq!(entry_names(&folder), Vec::<String>::new());
        assert_no_preserved_leftovers(&dir.path);
    }
}
