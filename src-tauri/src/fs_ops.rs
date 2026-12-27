//! Markdown 文件读写的纯逻辑与落盘实现（不依赖 Tauri，可直接单测）。

use std::fmt;
use std::fs;
use std::fs::OpenOptions;
use std::io;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;

/// 读取成功后返回给前端的 Markdown 文档。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MarkdownFile {
    /// 规范化后的绝对路径（不解析符号链接，不带 `\\?\` 前缀）。
    pub path: String,
    /// 文件名（含扩展名），用于标题显示。
    pub name: String,
    /// 解码并归一换行后的正文（仅 LF）。
    pub content: String,
    /// 和正文来自同一次读取；保留 BOM、编码与换行差异。
    pub fingerprint: String,
    pub modified_ms: Option<i64>,
}

/// 文本解码失败的原因。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DecodeError {
    InvalidUtf8,
    InvalidUtf16,
    UnsupportedEncoding,
    BinaryContent,
}

impl fmt::Display for DecodeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            DecodeError::InvalidUtf8 => {
                f.write_str("文件不是有效的 UTF-8 文本（可能使用了其他编码）")
            }
            DecodeError::InvalidUtf16 => f.write_str("文件不是有效的 UTF-16 文本，内容可能已损坏"),
            DecodeError::UnsupportedEncoding => f.write_str("暂不支持该文件编码（例如 UTF-32）"),
            DecodeError::BinaryContent => {
                f.write_str("文件包含空字符，可能不是文本文件，或使用了缺少 BOM 的 UTF-16 编码")
            }
        }
    }
}

const UTF8_BOM: [u8; 3] = [0xEF, 0xBB, 0xBF];
const UTF16_LE_BOM: [u8; 2] = [0xFF, 0xFE];
const UTF16_BE_BOM: [u8; 2] = [0xFE, 0xFF];
const UTF32_LE_BOM: [u8; 4] = [0xFF, 0xFE, 0x00, 0x00];
const UTF32_BE_BOM: [u8; 4] = [0x00, 0x00, 0xFE, 0xFF];

/// 把文件原始字节解码为文本并归一换行。
///
/// - 无 BOM：严格按 UTF-8 解码，非法字节序列返回错误（不做有损替换，避免静默损坏内容）；
/// - UTF-8 BOM（EF BB BF）：去掉 BOM 后按 UTF-8 解码；
/// - UTF-16 LE（FF FE）/ UTF-16 BE（FE FF）：去掉 BOM 后按对应字节序解码，支持代理对；
/// - UTF-32 BOM：明确返回“不支持”，不当作乱码读入。
pub fn decode_markdown_bytes(bytes: &[u8]) -> Result<String, DecodeError> {
    let text = decode_text(bytes)?;
    // 合法的 Markdown 文本不会包含 NUL。无 BOM 的 UTF-16 ASCII 文本恰好是带 NUL 的合法 UTF-8，
    // 这里显式拒绝，避免把二进制文件或缺少 BOM 的 UTF-16 文件当作乱码正文打开。
    if text.contains('\0') {
        return Err(DecodeError::BinaryContent);
    }
    Ok(normalize_newlines(&text))
}

/// 仅做编码识别与解码，不改动换行。
pub fn decode_text(bytes: &[u8]) -> Result<String, DecodeError> {
    if bytes.starts_with(&UTF8_BOM) {
        return decode_utf8(&bytes[UTF8_BOM.len()..]);
    }
    if bytes.starts_with(&UTF32_LE_BOM) || bytes.starts_with(&UTF32_BE_BOM) {
        return Err(DecodeError::UnsupportedEncoding);
    }
    if bytes.starts_with(&UTF16_LE_BOM) {
        return decode_utf16(&bytes[UTF16_LE_BOM.len()..], true);
    }
    if bytes.starts_with(&UTF16_BE_BOM) {
        return decode_utf16(&bytes[UTF16_BE_BOM.len()..], false);
    }
    decode_utf8(bytes)
}

fn decode_utf8(bytes: &[u8]) -> Result<String, DecodeError> {
    std::str::from_utf8(bytes)
        .map(str::to_owned)
        .map_err(|_| DecodeError::InvalidUtf8)
}

fn decode_utf16(bytes: &[u8], little_endian: bool) -> Result<String, DecodeError> {
    let (pairs, remainder) = bytes.as_chunks::<2>();
    if !remainder.is_empty() {
        return Err(DecodeError::InvalidUtf16);
    }
    let units: Vec<u16> = pairs
        .iter()
        .map(|&pair| {
            if little_endian {
                u16::from_le_bytes(pair)
            } else {
                u16::from_be_bytes(pair)
            }
        })
        .collect();
    String::from_utf16(&units).map_err(|_| DecodeError::InvalidUtf16)
}

/// 统一换行：CRLF 与单独的 CR 都替换为 LF；已是 LF 的内容保持原样。
pub fn normalize_newlines(input: &str) -> String {
    if !input.contains('\r') {
        return input.to_owned();
    }
    let mut output = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\r' {
            if chars.peek() == Some(&'\n') {
                chars.next();
            }
            output.push('\n');
        } else {
            output.push(ch);
        }
    }
    output
}

/// 取用于标题显示的文件名；理论上不会失败，兜底返回完整路径文本。
pub fn file_name_for(path: &Path) -> String {
    match path.file_name() {
        Some(name) if !name.is_empty() => name.to_string_lossy().into_owned(),
        _ => path.to_string_lossy().into_owned(),
    }
}

/// 词法上折叠 `.` 与 `..`（不访问文件系统、不解析符号链接），用于得到干净、稳定的绝对路径。
fn normalize_lexically(path: &Path) -> PathBuf {
    use std::path::Component;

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

/// 相对路径基于当前工作目录补全为绝对路径；已是绝对路径则原样返回。
/// 两种情况下都会做词法规范化（去掉 `.`、折叠 `..`），但不会解析符号链接，
/// 因此返回的路径不带 Windows 的 `\\?\` 扩展前缀，适合展示与再次保存。
fn absolutize(path: &Path) -> Result<PathBuf, String> {
    let joined = if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::env::current_dir()
            .map(|cwd| cwd.join(path))
            .map_err(|err| format!("无法确定当前工作目录：{err}"))?
    };
    if !joined.is_absolute() {
        return Err(format!("无法解析文件的完整路径：“{}”。", path.display()));
    }
    Ok(normalize_lexically(&joined))
}

fn validate_path_text(path: &Path, action: &str) -> Result<(), String> {
    let text = path.to_string_lossy();
    if text.trim().is_empty() {
        return Err(format!("文件路径为空，无法{action}。"));
    }
    if text.contains('\0') {
        return Err(format!("文件路径包含无效字符，无法{action}。"));
    }
    Ok(())
}

/// 写入目标路径：已有非空扩展名时保持不变；无扩展名时自动补 `.md`。
///
/// - `notes` → `notes.md`
/// - `dir/notes` → `dir/notes.md`
/// - `notes.` → `notes.md`（结尾的点不视为扩展名）
/// - `.gitignore` → `.gitignore.md`
/// - `notes.md`、`notes.markdown`、`archive.tar.gz` → 保持不变
pub fn ensure_markdown_extension(path: &Path) -> Result<PathBuf, String> {
    let raw = path.to_string_lossy();
    let invalid_tail = raw.is_empty()
        || raw == "."
        || raw == ".."
        || raw.ends_with("/.")
        || raw.ends_with("\\.")
        || raw.ends_with("..")
        || raw
            .chars()
            .last()
            .map(std::path::is_separator)
            .unwrap_or(false);
    let has_file_name = matches!(path.file_name(), Some(name) if !name.is_empty());
    if invalid_tail || !has_file_name {
        return Err("保存路径无效：缺少文件名。".to_string());
    }
    let has_extension = path.extension().map(|ext| !ext.is_empty()).unwrap_or(false);
    if has_extension {
        Ok(path.to_path_buf())
    } else {
        Ok(path.with_extension("md"))
    }
}

/// Windows 上表示“文件被另一个程序占用 / 共享冲突”的原始错误码：
/// `ERROR_SHARING_VIOLATION`（32）与 `ERROR_LOCK_VIOLATION`（33）。
///
/// 这些数字只在 Windows 上解释：Unix 的 errno 32 是 `EPIPE`，绝不能被误判成文件被占用。
#[cfg(windows)]
fn is_file_busy_error(err: &io::Error) -> bool {
    matches!(err.raw_os_error(), Some(32) | Some(33))
}

#[cfg(not(windows))]
fn is_file_busy_error(_err: &io::Error) -> bool {
    false
}

/// Windows 原始错误码到中文说明的映射；非 Windows 平台不参与编译。
#[cfg(windows)]
fn windows_error_message(code: Option<i32>) -> Option<&'static str> {
    match code {
        Some(32) | Some(33) => Some("文件正被另一个程序占用，请关闭相关程序后重试"),
        Some(112) | Some(39) => Some("磁盘空间不足"),
        Some(123) => Some("文件名或路径格式无效"),
        Some(206) => Some("文件名或路径过长"),
        _ => None,
    }
}

/// 把系统/IO 错误翻译成面向用户的中文说明。
///
/// Windows 原始错误码（32 / 33 / 112 / 39 / 123 / 206）只在 `cfg(windows)` 下映射；
/// 其它平台退回系统错误文本，不会把 Unix errno 32（EPIPE）当成“文件被占用”。
pub(crate) fn describe_os_error(err: &io::Error) -> String {
    #[cfg(windows)]
    if let Some(message) = windows_error_message(err.raw_os_error()) {
        return message.to_string();
    }
    err.to_string()
}

pub(crate) fn map_read_error(path: &Path, err: &io::Error) -> String {
    let display = path.display();
    match err.kind() {
        io::ErrorKind::NotFound => format!("找不到文件“{display}”，它可能已被移动或删除。"),
        io::ErrorKind::PermissionDenied => {
            if is_file_busy_error(err) {
                format!("无法读取文件“{display}”：文件正被另一个程序占用，请关闭后重试。")
            } else {
                format!("没有权限读取文件“{display}”，请检查文件权限后重试。")
            }
        }
        _ => format!("读取文件“{display}”失败：{}。", describe_os_error(err)),
    }
}

fn map_write_error(path: &Path, err: &io::Error) -> String {
    let display = path.display();
    match err.kind() {
        io::ErrorKind::NotFound => format!("无法保存“{display}”：目标文件夹不存在。"),
        io::ErrorKind::PermissionDenied => {
            if is_file_busy_error(err) {
                format!("无法保存“{display}”：文件正被另一个程序占用，请关闭后重试。")
            } else {
                format!("无法保存“{display}”：没有写入权限，或文件正被其他程序占用。")
            }
        }
        _ => format!("保存文件“{display}”失败：{}。", describe_os_error(err)),
    }
}

pub(crate) fn modified_ms(metadata: &fs::Metadata) -> Option<i64> {
    metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .and_then(|elapsed| i64::try_from(elapsed.as_millis()).ok())
}

/// 读取 Markdown 文件：识别编码 → 解码 → 归一换行。失败返回中文错误。
pub fn read_markdown(path: &Path) -> Result<MarkdownFile, String> {
    validate_path_text(path, "打开")?;
    let absolute = absolutize(path)?;
    let name = file_name_for(&absolute);

    if absolute.is_dir() {
        return Err(format!(
            "无法打开“{name}”：这是一个文件夹，不是 Markdown 文件。"
        ));
    }

    let mut file = fs::File::open(&absolute).map_err(|err| map_read_error(&absolute, &err))?;
    let modified_ms = file.metadata().ok().and_then(|meta| modified_ms(&meta));
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes)
        .map_err(|err| map_read_error(&absolute, &err))?;
    let content =
        decode_markdown_bytes(&bytes).map_err(|err| format!("无法打开“{name}”：{err}。"))?;

    Ok(MarkdownFile {
        path: absolute.to_string_lossy().into_owned(),
        name,
        content,
        fingerprint: crate::file_stamp::fingerprint_bytes(&bytes),
        modified_ms,
    })
}

/// 进程内单调递增的临时文件序号，与进程号、调用时刻一起构成同目录内唯一的临时文件名。
static NEXT_TEMP_SEQUENCE: AtomicU64 = AtomicU64::new(0);

/// 临时文件名前缀；测试借助它识别并断言没有残留的临时文件。
const TEMP_FILE_PREFIX: &str = ".lullquill-";
const TEMP_FILE_SUFFIX: &str = ".tmp";
/// `create_new` 因重名失败（例如上次崩溃残留或极端巧合）时的最大重试次数。
const MAX_TEMP_FILE_ATTEMPTS: u32 = 64;

/// 生成临时文件名：只含 ASCII 字母、数字、`.`、`-`，不含目标文件名，避免顶到文件名长度上限，
/// 也避免把内部临时文件名泄露到任何面向用户的错误里。
fn temp_file_name(pid: u32, sequence: u64, nonce: u128) -> String {
    format!("{TEMP_FILE_PREFIX}{pid}-{sequence}-{nonce}{TEMP_FILE_SUFFIX}")
}

/// 在目标文件的同一目录里以 `create_new` 独占创建一个全新的临时文件（已存在的文件绝不会被复用或覆盖）。
///
/// 唯一性来自 `pid + AtomicU64 序号 + 纳秒时刻`；若仍碰撞（`AlreadyExists`）则换下一个序号重试。
/// 其它错误（父目录不存在、无权限、只读文件系统等）立即返回，由调用方用**用户目标路径**翻译成中文错误。
pub(crate) fn create_temp_file(parent: &Path) -> io::Result<(PathBuf, fs::File)> {
    let pid = std::process::id();
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_nanos())
        .unwrap_or(0);
    let mut last_collision: Option<io::Error> = None;

    for _ in 0..MAX_TEMP_FILE_ATTEMPTS {
        let sequence = NEXT_TEMP_SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let candidate = parent.join(temp_file_name(pid, sequence, nonce));
        match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&candidate)
        {
            Ok(file) => return Ok((candidate, file)),
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {
                last_collision = Some(err);
            }
            Err(err) => return Err(err),
        }
    }

    Err(last_collision.unwrap_or_else(|| {
        io::Error::new(
            io::ErrorKind::AlreadyExists,
            "无法在目标文件夹中创建唯一的临时文件",
        )
    }))
}

/// 查看已存在的目标文件：返回其权限供临时文件套用；目标不存在返回 `Ok(None)`。
///
/// - 目标是文件夹：沿用原有的中文错误；
/// - Windows 上目标是只读文件：提前返回中文错误（`MoveFileEx` 无法原子替换只读目标，
///   而先清除目标只读位再改名会破坏“失败时原文件不变”），原文件保持原样；
/// - 其它元数据错误（例如无权访问目标所在目录）按写错误映射。
fn existing_target_permissions(absolute: &Path) -> Result<Option<fs::Permissions>, String> {
    match fs::metadata(absolute) {
        Ok(metadata) => {
            if metadata.is_dir() {
                return Err(format!(
                    "无法保存“{}”：目标路径是一个文件夹。",
                    absolute.display()
                ));
            }
            let permissions = metadata.permissions();
            #[cfg(windows)]
            if permissions.readonly() {
                return Err(format!(
                    "无法保存“{}”：目标是只读文件，请取消只读属性后重试。",
                    absolute.display()
                ));
            }
            Ok(Some(permissions))
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(map_write_error(absolute, &err)),
    }
}

/// 把完整内容写入临时文件、尽力保留目标原有权限并落盘（`sync_all`）。
///
/// 任何一步失败都直接返回错误，由调用方关闭句柄、删除临时文件；此时目标文件尚未被触碰。
fn fill_temp_file(
    file: &mut fs::File,
    content: &[u8],
    existing_permissions: Option<fs::Permissions>,
) -> io::Result<()> {
    file.write_all(content)?;
    if let Some(permissions) = existing_permissions {
        // Unix 上这会保留原文件的权限位（mode）；Windows 上只读目标已在前面拒绝，这里是无害的只读位保持。
        file.set_permissions(permissions)?;
    }
    file.sync_all()
}

/// 尽力把父目录的元数据变更（rename）落盘。仅 Unix 支持直接打开目录并 fsync；
/// 其它平台（包括 Windows）没有可移植的 std 目录 fsync，保持空操作。失败不影响已完成的替换。
#[cfg(unix)]
pub(crate) fn sync_parent_directory(parent: &Path) {
    if let Ok(directory) = fs::File::open(parent) {
        let _ = directory.sync_all();
    }
}

#[cfg(not(unix))]
pub(crate) fn sync_parent_directory(_parent: &Path) {}

/// 目标若是指向文件的符号链接，返回它实际指向的目标路径，让原子替换更新真实
/// 文件而不销毁链接目录项；普通路径（或尚不存在的新文件）原样返回。
///
/// `canonicalize` 会跨平台解析链接（含链式链接）。悬空链接不能安全写入，返回
/// 中文错误并保留原目录项；其它元数据错误留给后续读写步骤按用户路径映射。
fn resolve_write_target(absolute: &Path) -> Result<PathBuf, String> {
    match fs::symlink_metadata(absolute) {
        Ok(metadata) if metadata.file_type().is_symlink() => match fs::canonicalize(absolute) {
            Ok(resolved) => Ok(resolved),
            Err(err) if err.kind() == io::ErrorKind::NotFound => Err(format!(
                "无法保存“{}”：符号链接指向的目标不存在。",
                absolute.display()
            )),
            Err(err) => Err(map_write_error(absolute, &err)),
        },
        _ => Ok(absolute.to_path_buf()),
    }
}

/// 写入 Markdown 文件：UTF-8 无 BOM，内容按传入文本原样写入；返回最终写入的绝对路径。
///
/// 采用同目录原子替换而不是直接截断目标：
/// 1. 若目标是符号链接，解析到真实目标，在真实目标所在目录写临时文件并替换真实
///    文件；链接本身保留，继续指向更新后的内容（悬空链接明确报错，不静默销毁）；
/// 2. 在写入目标所在目录以 `create_new` 独占创建唯一临时文件；
/// 3. 写入全部字节，套用已存在目标的权限（Unix mode），`sync_all` 落盘；
/// 4. 关闭句柄后 `fs::rename` 覆盖写入目标（Unix 的 `rename` 与 Windows 的
///    `MoveFileExW(MOVEFILE_REPLACE_EXISTING)` 都在同一文件系统内原子替换）；
/// 5. Unix 上再尽力 fsync 父目录。
///
/// 第 2–4 步任何失败都会清理临时文件并返回以**用户目标路径**描述的中文错误，原目标
/// 文件保持不变；绝不退回到直接截断目标。新文件保持系统默认权限；覆盖已有文件时
/// 仅尽力保留权限位，不复制属主、ACL、xattr 或硬链接关系。
///
/// Windows 上目标是只读文件时直接返回中文错误且不改动原文件；Unix 上只要目录可写，
/// 只读文件同样可以被原子替换，并保留其只读权限位。
pub fn write_markdown(path: &Path, content: &str) -> Result<String, String> {
    let absolute = resolve_save_path(path)?;
    write_markdown_to_absolute(&absolute, content)?;
    Ok(absolute.to_string_lossy().into_owned())
}

/// 校验保存路径的文本、按与 [`write_markdown`] 相同的规则补全 `.md` 扩展名，并做词法绝对化。
///
/// 返回的绝对路径（不解析符号链接）是后续存在性检查、指纹校验与落盘共同使用的最终目标。
pub(crate) fn resolve_save_path(path: &Path) -> Result<PathBuf, String> {
    validate_path_text(path, "保存")?;
    let final_path = ensure_markdown_extension(path)?;
    absolutize(&final_path)
}

/// 与 [`resolve_save_path`] 相同地解析最终绝对路径，但用于只读的文件状态查询：
/// 空路径等错误信息里的动作词由 `action` 指定（例如“读取文件状态”）。
pub(crate) fn resolve_markdown_final_path(path: &Path, action: &str) -> Result<PathBuf, String> {
    validate_path_text(path, action)?;
    let final_path = ensure_markdown_extension(path)?;
    absolutize(&final_path)
}

/// 把内容原子写入已经解析好的绝对路径 `absolute`（[`write_markdown`] 与带指纹校验的保存共用）。
///
/// 完整语义（符号链接解析、只读目标、权限保留、临时文件清理）见 [`write_markdown`]。
pub(crate) fn write_markdown_to_absolute(absolute: &Path, content: &str) -> Result<(), String> {
    if absolute.is_dir() {
        return Err(format!(
            "无法保存“{}”：目标路径是一个文件夹。",
            absolute.display()
        ));
    }

    // 链接本身不替换：临时文件与 rename 都针对解析后的真实目标。
    let write_target = resolve_write_target(absolute)?;
    // 目标已存在时记录权限（跟随链接读取真实文件；Windows 只读目标会在此直接报错）。
    let existing_permissions = existing_target_permissions(&write_target)?;
    let Some(parent) = write_target
        .parent()
        .filter(|dir| !dir.as_os_str().is_empty())
    else {
        return Err(format!(
            "保存文件“{}”失败：无法确定目标文件夹。",
            absolute.display()
        ));
    };

    // 临时文件创建失败的内部路径不出现在错误里：一律映射到用户目标路径。
    let (temp_path, mut temp_file) =
        create_temp_file(parent).map_err(|err| map_write_error(absolute, &err))?;

    if let Err(err) = fill_temp_file(&mut temp_file, content.as_bytes(), existing_permissions) {
        drop(temp_file);
        let _ = fs::remove_file(&temp_path);
        return Err(map_write_error(absolute, &err));
    }
    // 先关闭临时文件句柄：Windows 不允许重命名仍处于打开状态的文件。
    drop(temp_file);

    let previous = crate::versions::capture(absolute, &write_target, content);
    if let Err(err) = fs::rename(&temp_path, &write_target) {
        let _ = fs::remove_file(&temp_path);
        return Err(map_write_error(absolute, &err));
    }

    sync_parent_directory(parent);
    crate::versions::record(previous);
    Ok(())
}

/// 首次保存和重新创建必须一直到发布时仍然没有目标。其他进程抢先创建时返回 false。
pub(crate) fn create_markdown_if_absent(absolute: &Path, content: &str) -> Result<bool, String> {
    let target = resolve_write_target(absolute)?;
    create_bytes_if_absent(&target, content.as_bytes())
}

/// 原子发布新文件，目标路径已由调用方检查，发布时遇到其他写入则保留已有文件。
pub(crate) fn create_bytes_if_absent(target: &Path, bytes: &[u8]) -> Result<bool, String> {
    let parent = target
        .parent()
        .ok_or_else(|| format!("保存文件“{}”失败：无法确定目标文件夹。", target.display()))?;
    let temp =
        create_synced_temp_file(parent, bytes).map_err(|err| map_write_error(target, &err))?;
    let result = match crate::noreplace::rename_noreplace(&temp, target) {
        Ok(()) => {
            sync_parent_directory(parent);
            return Ok(true);
        }
        Err(err) if err.kind() == io::ErrorKind::Unsupported => fs::hard_link(&temp, target),
        Err(err) => Err(err),
    };
    let _ = fs::remove_file(&temp);
    match result {
        Ok(()) => {
            sync_parent_directory(parent);
            Ok(true)
        }
        Err(err) if err.kind() == io::ErrorKind::AlreadyExists => Ok(false),
        Err(err) => Err(map_write_error(target, &err)),
    }
}

/// 在目标文件的同一目录写入任意字节并原子替换（恢复快照、图片资源的落盘复用此实现）。
///
/// 与 [`write_markdown_to_absolute`] 相同的顺序：`create_new` 独占临时文件 → 写入全部字节 →
/// 尽力保留已有目标权限 → `sync_all` → 关闭句柄 → `rename` 原子替换 → Unix 尽力 fsync 父目录。
/// 任何一步失败都会关闭并删除临时文件，原目标保持不变。调用方负责把 `io::Error` 翻译成中文。
pub(crate) fn write_bytes_atomic(target: &Path, bytes: &[u8]) -> io::Result<()> {
    let existing_permissions = match fs::metadata(target) {
        Ok(metadata) => {
            if metadata.is_dir() {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "目标路径是一个文件夹",
                ));
            }
            Some(metadata.permissions())
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => None,
        Err(err) => return Err(err),
    };
    let Some(parent) = target.parent().filter(|dir| !dir.as_os_str().is_empty()) else {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "无法确定目标文件夹",
        ));
    };

    let (temp_path, mut temp_file) = create_temp_file(parent)?;
    if let Err(err) = fill_temp_file(&mut temp_file, bytes, existing_permissions) {
        drop(temp_file);
        let _ = fs::remove_file(&temp_path);
        return Err(err);
    }
    // 先关闭临时文件句柄：Windows 不允许重命名仍处于打开状态的文件。
    drop(temp_file);

    if let Err(err) = fs::rename(&temp_path, target) {
        let _ = fs::remove_file(&temp_path);
        return Err(err);
    }

    sync_parent_directory(parent);
    Ok(())
}

/// 在 `parent` 目录里创建一个独占临时文件，写入 `bytes` 并 `sync_all`，关闭句柄后返回其路径。
///
/// 供需要“先完整落盘到隐藏临时文件、再以不覆盖的方式发布为最终文件名”的场景使用（图片资源）。
/// 失败时自动清理临时文件；调用方负责在发布成功后删除临时文件。
pub(crate) fn create_synced_temp_file(parent: &Path, bytes: &[u8]) -> io::Result<PathBuf> {
    let (temp_path, mut temp_file) = create_temp_file(parent)?;
    if let Err(err) = temp_file
        .write_all(bytes)
        .and_then(|_| temp_file.sync_all())
    {
        drop(temp_file);
        let _ = fs::remove_file(&temp_path);
        return Err(err);
    }
    drop(temp_file);
    Ok(temp_path)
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
                "lullquill-rust-test-{}-{}-{}",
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
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }

    fn utf16_bytes(text: &str, little_endian: bool) -> Vec<u8> {
        let mut out = Vec::new();
        for unit in text.encode_utf16() {
            if little_endian {
                out.extend_from_slice(&unit.to_le_bytes());
            } else {
                out.extend_from_slice(&unit.to_be_bytes());
            }
        }
        out
    }

    // ---------- 解码 ----------

    #[test]
    fn decodes_plain_utf8() {
        let text = "# 标题\n\nHello, **世界** 🌍\n";
        assert_eq!(decode_markdown_bytes(text.as_bytes()), Ok(text.to_string()));
    }

    #[test]
    fn strips_utf8_bom() {
        let mut bytes = UTF8_BOM.to_vec();
        bytes.extend_from_slice("# 带 BOM 的标题\n正文".as_bytes());
        let decoded = decode_markdown_bytes(&bytes).unwrap();
        assert_eq!(decoded, "# 带 BOM 的标题\n正文");
        assert!(!decoded.starts_with('\u{feff}'));
    }

    #[test]
    fn empty_file_decodes_to_empty_string() {
        assert_eq!(decode_markdown_bytes(&[]), Ok(String::new()));
    }

    #[test]
    fn decodes_utf16_le_with_bom() {
        let text = "# 你好，世界\r\n\r\n- 项目一 😀\r\n- item two";
        let mut bytes = UTF16_LE_BOM.to_vec();
        bytes.extend_from_slice(&utf16_bytes(text, true));
        assert_eq!(
            decode_markdown_bytes(&bytes),
            Ok("# 你好，世界\n\n- 项目一 😀\n- item two".to_string())
        );
    }

    #[test]
    fn decodes_utf16_be_with_bom() {
        let text = "# 标题\r\n\r\nUTF-16 BE 文本 𝄞";
        let mut bytes = UTF16_BE_BOM.to_vec();
        bytes.extend_from_slice(&utf16_bytes(text, false));
        assert_eq!(
            decode_markdown_bytes(&bytes),
            Ok("# 标题\n\nUTF-16 BE 文本 𝄞".to_string())
        );
    }

    #[test]
    fn decodes_empty_utf16_bom_only() {
        assert_eq!(decode_markdown_bytes(&UTF16_LE_BOM), Ok(String::new()));
        assert_eq!(decode_markdown_bytes(&UTF16_BE_BOM), Ok(String::new()));
        assert_eq!(decode_markdown_bytes(&UTF8_BOM), Ok(String::new()));
    }

    #[test]
    fn rejects_invalid_utf8() {
        // GBK 编码的“中文”不是合法 UTF-8。
        let gbk = [0xD6, 0xD0, 0xCE, 0xC4];
        assert_eq!(decode_markdown_bytes(&gbk), Err(DecodeError::InvalidUtf8));
        // 截断的多字节序列。
        assert_eq!(
            decode_markdown_bytes(&[0xE4, 0xB8]),
            Err(DecodeError::InvalidUtf8)
        );
        // BOM 之后仍然必须是合法 UTF-8。
        let mut with_bom = UTF8_BOM.to_vec();
        with_bom.extend_from_slice(&[0xFF, 0xFE, 0xFD]);
        assert_eq!(
            decode_markdown_bytes(&with_bom),
            Err(DecodeError::InvalidUtf8)
        );
    }

    #[test]
    fn rejects_malformed_utf16() {
        // 奇数字节数。
        let odd = vec![0xFF, 0xFE, 0x41];
        assert_eq!(decode_markdown_bytes(&odd), Err(DecodeError::InvalidUtf16));
        // 孤立的高代理项。
        let mut lone_surrogate = UTF16_LE_BOM.to_vec();
        lone_surrogate.extend_from_slice(&0xD83D_u16.to_le_bytes());
        lone_surrogate.extend_from_slice(&[0x41, 0x00]);
        assert_eq!(
            decode_markdown_bytes(&lone_surrogate),
            Err(DecodeError::InvalidUtf16)
        );
    }

    #[test]
    fn rejects_binary_content_and_utf16_without_bom() {
        // 无 BOM 的 UTF-16 LE "hi"：字节序列本身是合法 UTF-8，但包含 NUL。
        let utf16_no_bom = [0x68, 0x00, 0x69, 0x00];
        assert_eq!(
            decode_markdown_bytes(&utf16_no_bom),
            Err(DecodeError::BinaryContent)
        );
        // 带 NUL 的二进制片段。
        assert_eq!(
            decode_markdown_bytes(b"abc\0def"),
            Err(DecodeError::BinaryContent)
        );
        // UTF-16（带 BOM）里编码的 NUL 字符同样视为非文本。
        let mut with_nul = UTF16_LE_BOM.to_vec();
        with_nul.extend_from_slice(&utf16_bytes("a\0b", true));
        assert_eq!(
            decode_markdown_bytes(&with_nul),
            Err(DecodeError::BinaryContent)
        );
        assert!(DecodeError::BinaryContent.to_string().contains("空字符"));
    }

    #[test]
    fn rejects_utf32_with_clear_error() {
        let mut le = UTF32_LE_BOM.to_vec();
        le.extend_from_slice(&[0x41, 0x00, 0x00, 0x00]);
        assert_eq!(
            decode_markdown_bytes(&le),
            Err(DecodeError::UnsupportedEncoding)
        );

        let mut be = UTF32_BE_BOM.to_vec();
        be.extend_from_slice(&[0x00, 0x00, 0x00, 0x41]);
        assert_eq!(
            decode_markdown_bytes(&be),
            Err(DecodeError::UnsupportedEncoding)
        );
    }

    // ---------- 换行归一 ----------

    #[test]
    fn normalizes_crlf_to_lf() {
        assert_eq!(normalize_newlines("a\r\nb\r\n"), "a\nb\n");
    }

    #[test]
    fn normalizes_lone_cr_to_lf() {
        assert_eq!(normalize_newlines("a\rb\rc"), "a\nb\nc");
    }

    #[test]
    fn normalizes_mixed_line_endings() {
        assert_eq!(
            normalize_newlines("line1\r\nline2\nline3\rline4\r\r\nline5\n"),
            "line1\nline2\nline3\nline4\n\nline5\n"
        );
    }

    #[test]
    fn keeps_lf_and_other_whitespace_untouched() {
        let text = "# 标题\n\n\t缩进  \n```rust\nfn main() {}\n```\n";
        assert_eq!(normalize_newlines(text), text);
        assert_eq!(normalize_newlines(""), "");
        // Unicode 行分隔符不属于 CR/CRLF，不做替换。
        assert_eq!(normalize_newlines("a\u{2028}b"), "a\u{2028}b");
    }

    #[test]
    fn normalization_does_not_touch_crlf_like_text_in_code_fences() {
        let input = "```\r\nline1\r\n\r\nline2\r\n```\r\n";
        assert_eq!(normalize_newlines(input), "```\nline1\n\nline2\n```\n");
    }

    // ---------- 路径规范化 ----------

    #[test]
    fn lexical_normalization_collapses_dots_without_touching_fs() {
        #[cfg(windows)]
        {
            assert_eq!(
                normalize_lexically(Path::new(r"C:\docs\.\sub\..\notes.md")),
                PathBuf::from(r"C:\docs\notes.md")
            );
            assert_eq!(
                normalize_lexically(Path::new(r"C:\..\..\notes.md")),
                PathBuf::from(r"C:\notes.md")
            );
            assert_eq!(
                normalize_lexically(Path::new(r"C:\docs\notes.md")),
                PathBuf::from(r"C:\docs\notes.md")
            );
        }
        #[cfg(unix)]
        {
            assert_eq!(
                normalize_lexically(Path::new("/docs/./sub/../notes.md")),
                PathBuf::from("/docs/notes.md")
            );
            assert_eq!(
                normalize_lexically(Path::new("/../../../notes.md")),
                PathBuf::from("/notes.md")
            );
            // On Unix a backslash is an ordinary filename character, not a separator.
            assert_eq!(
                normalize_lexically(Path::new(r"/docs/a\b.md")),
                PathBuf::from(r"/docs/a\b.md")
            );
        }
    }

    #[test]
    fn absolutize_makes_paths_absolute_and_clean() {
        #[cfg(windows)]
        {
            let absolute = absolutize(Path::new(r"C:\docs\a\..\b.md")).unwrap();
            assert_eq!(absolute, PathBuf::from(r"C:\docs\b.md"));
        }
        #[cfg(unix)]
        {
            let absolute = absolutize(Path::new("/tmp/lullquill-docs/a/../b.md")).unwrap();
            assert_eq!(absolute, PathBuf::from("/tmp/lullquill-docs/b.md"));
        }
        let relative = absolutize(Path::new("some-relative-file.md")).unwrap();
        assert!(relative.is_absolute());
        assert!(relative.ends_with("some-relative-file.md"));
        assert!(!relative.to_string_lossy().contains(".."));
    }

    // ---------- 文件名 ----------

    #[test]
    fn file_name_extraction() {
        #[cfg(windows)]
        assert_eq!(file_name_for(Path::new(r"C:\docs\笔记\周报.md")), "周报.md");
        #[cfg(unix)]
        assert_eq!(file_name_for(Path::new("/tmp/笔记/周报.md")), "周报.md");
        assert_eq!(file_name_for(Path::new("notes.md")), "notes.md");
        assert_eq!(
            file_name_for(Path::new("/tmp/a b.markdown")),
            "a b.markdown"
        );
    }

    // ---------- 扩展名补全 ----------

    #[test]
    fn appends_md_when_no_extension() {
        assert_eq!(
            ensure_markdown_extension(Path::new("notes")).unwrap(),
            PathBuf::from("notes.md")
        );
        assert_eq!(
            ensure_markdown_extension(Path::new("docs/notes")).unwrap(),
            PathBuf::from("docs/notes.md")
        );
        assert_eq!(
            ensure_markdown_extension(Path::new("我的 笔记")).unwrap(),
            PathBuf::from("我的 笔记.md")
        );
    }

    #[test]
    fn appends_md_when_directory_contains_dots_but_file_does_not() {
        #[cfg(windows)]
        assert_eq!(
            ensure_markdown_extension(Path::new(r"C:\my.docs\v1.2\readme")).unwrap(),
            PathBuf::from(r"C:\my.docs\v1.2\readme.md")
        );
        #[cfg(unix)]
        assert_eq!(
            ensure_markdown_extension(Path::new("/my.docs/v1.2/readme")).unwrap(),
            PathBuf::from("/my.docs/v1.2/readme.md")
        );
    }

    #[test]
    fn keeps_existing_extension() {
        for raw in [
            "notes.md",
            "notes.MD",
            "notes.markdown",
            "notes.txt",
            "archive.tar.gz",
            r"C:\docs\a.b\readme.md",
            r"C:\docs\a.b\readme.markdown",
        ] {
            assert_eq!(
                ensure_markdown_extension(Path::new(raw)).unwrap(),
                PathBuf::from(raw),
                "{raw} 已有扩展名，不应改动"
            );
        }
    }

    #[test]
    fn trailing_dot_counts_as_no_extension() {
        assert_eq!(
            ensure_markdown_extension(Path::new("notes.")).unwrap(),
            PathBuf::from("notes.md")
        );
        assert_eq!(
            ensure_markdown_extension(Path::new(r"C:\docs\notes.")).unwrap(),
            PathBuf::from(r"C:\docs\notes.md")
        );
    }

    #[test]
    fn dotfile_without_extension_gets_md() {
        assert_eq!(
            ensure_markdown_extension(Path::new(".gitignore")).unwrap(),
            PathBuf::from(".gitignore.md")
        );
        #[cfg(windows)]
        assert_eq!(
            ensure_markdown_extension(Path::new(r"C:\docs\.notes")).unwrap(),
            PathBuf::from(r"C:\docs\.notes.md")
        );
        #[cfg(unix)]
        assert_eq!(
            ensure_markdown_extension(Path::new("/docs/.notes")).unwrap(),
            PathBuf::from("/docs/.notes.md")
        );
    }

    #[test]
    fn rejects_paths_without_file_name() {
        #[cfg(windows)]
        let invalid = vec![
            "",
            r"C:\docs\\",
            r"C:\docs\.",
            r"C:\docs\..",
            "docs/",
            "docs/.",
            "docs/..",
            ".",
            "..",
        ];
        #[cfg(unix)]
        let invalid = vec!["", "docs/", "docs/.", "docs/..", ".", ".."];
        for raw in invalid {
            assert!(
                ensure_markdown_extension(Path::new(raw)).is_err(),
                "{raw:?} 应被拒绝"
            );
        }
    }

    // ---------- 读取落盘 ----------

    #[test]
    fn read_returns_path_name_and_content() {
        let dir = TempDir::new("read");
        let file = dir.join("周报 2026.md");
        fs::write(
            &file,
            "# 周报\r\n\r\n本周完成了 **Rust 外壳**。\r旧行结束\r\n",
        )
        .unwrap();

        let result = read_markdown(&file).unwrap();
        assert_eq!(result.name, "周报 2026.md");
        assert_eq!(result.path, file.to_string_lossy());
        assert_eq!(
            result.content,
            "# 周报\n\n本周完成了 **Rust 外壳**。\n旧行结束\n"
        );
    }

    #[test]
    fn read_handles_utf8_bom_file() {
        let dir = TempDir::new("read-bom");
        let file = dir.join("bom.md");
        let mut bytes = UTF8_BOM.to_vec();
        bytes.extend_from_slice("第一行\r\n第二行".as_bytes());
        fs::write(&file, &bytes).unwrap();

        let result = read_markdown(&file).unwrap();
        assert_eq!(result.content, "第一行\n第二行");
    }

    #[test]
    fn read_handles_utf16_files() {
        let dir = TempDir::new("read-utf16");
        for (name, le) in [("le.md", true), ("be.md", false)] {
            let file = dir.join(name);
            let bom: &[u8] = if le { &UTF16_LE_BOM } else { &UTF16_BE_BOM };
            let mut bytes = bom.to_vec();
            bytes.extend_from_slice(&utf16_bytes("# 标题\r\n\r\n正文 😀", le));
            fs::write(&file, &bytes).unwrap();

            let result = read_markdown(&file).unwrap();
            assert_eq!(result.content, "# 标题\n\n正文 😀", "{name}");
            assert_eq!(result.name, name);
        }
    }

    #[test]
    fn read_empty_file_is_ok() {
        let dir = TempDir::new("read-empty");
        let file = dir.join("empty.md");
        fs::write(&file, b"").unwrap();
        let result = read_markdown(&file).unwrap();
        assert_eq!(result.content, "");
        assert_eq!(result.name, "empty.md");
    }

    #[test]
    fn read_missing_file_returns_chinese_error() {
        let dir = TempDir::new("read-missing");
        let file = dir.join("不存在.md");
        let err = read_markdown(&file).unwrap_err();
        assert!(err.contains("找不到文件"), "实际错误：{err}");
        assert!(err.contains("不存在.md"), "实际错误：{err}");
    }

    #[test]
    fn read_directory_returns_chinese_error() {
        let dir = TempDir::new("read-dir");
        let err = read_markdown(&dir.path).unwrap_err();
        assert!(err.contains("文件夹"), "实际错误：{err}");
    }

    #[test]
    fn read_invalid_encoding_returns_chinese_error() {
        let dir = TempDir::new("read-invalid");
        let file = dir.join("gbk.md");
        fs::write(&file, [0xD6, 0xD0, 0xCE, 0xC4]).unwrap();
        let err = read_markdown(&file).unwrap_err();
        assert!(err.contains("UTF-8"), "实际错误：{err}");
        assert!(err.contains("gbk.md"), "实际错误：{err}");
    }

    #[test]
    fn read_empty_path_returns_chinese_error() {
        for raw in ["", "   "] {
            let err = read_markdown(Path::new(raw)).unwrap_err();
            assert!(err.contains("路径为空"), "实际错误：{err}");
        }
    }

    #[test]
    fn read_relative_path_is_resolved_against_cwd() {
        let dir = TempDir::new("read-relative");
        let file = dir.join("rel.md");
        fs::write(&file, "rel").unwrap();
        // 直接传入相对路径文件名（相对于进程当前目录）。
        let name = file.file_name().unwrap().to_string_lossy().into_owned();
        let cwd = std::env::current_dir().unwrap();
        let relative = pathdiff_relative(&cwd, &file);
        if let Some(relative) = relative {
            let result = read_markdown(Path::new(&relative)).unwrap();
            assert_eq!(result.content, "rel");
            assert_eq!(result.name, name);
            assert!(Path::new(&result.path).is_absolute());
            assert_eq!(Path::new(&result.path), file.as_path());
        }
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
        // Windows 上不同盘符无法用相对路径表达。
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

    // ---------- 写入落盘 ----------

    #[test]
    fn write_creates_file_as_utf8_without_bom() {
        let dir = TempDir::new("write");
        let target = dir.join("笔记.md");
        let content = "# 标题\n\nUTF-8 正文：你好，🌍\n";
        let returned = write_markdown(&target, content).unwrap();

        assert_eq!(returned, target.to_string_lossy());
        let raw = fs::read(&target).unwrap();
        assert!(!raw.starts_with(&UTF8_BOM), "不应写入 BOM");
        assert_eq!(raw, content.as_bytes());
        assert_eq!(String::from_utf8(raw).unwrap(), content);
    }

    #[test]
    fn write_appends_md_extension_and_returns_final_path() {
        let dir = TempDir::new("write-ext");
        let target = dir.join("未命名");
        let returned = write_markdown(&target, "# 新文档\n").unwrap();

        let expected = dir.join("未命名.md");
        assert_eq!(returned, expected.to_string_lossy());
        assert!(expected.exists(), "应写入补全 .md 后的路径");
        assert!(!target.exists(), "不应创建无扩展名文件");
        assert_eq!(fs::read_to_string(&expected).unwrap(), "# 新文档\n");

        let read_back = read_markdown(Path::new(&returned)).unwrap();
        assert_eq!(read_back.name, "未命名.md");
        assert_eq!(read_back.content, "# 新文档\n");
    }

    #[test]
    fn write_keeps_explicit_extension() {
        let dir = TempDir::new("write-keep-ext");
        for name in ["a.markdown", "b.txt", "c.MD"] {
            let target = dir.join(name);
            let returned = write_markdown(&target, "x").unwrap();
            assert_eq!(returned, target.to_string_lossy());
            assert!(target.exists());
            assert!(!dir.join(&format!("{name}.md")).exists());
        }
    }

    #[test]
    fn write_overwrites_existing_file_and_truncates() {
        let dir = TempDir::new("write-overwrite");
        let target = dir.join("doc.md");
        fs::write(&target, "很长很长的旧内容很长很长的旧内容").unwrap();
        write_markdown(&target, "新内容").unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), "新内容");
    }

    #[test]
    fn write_empty_content_creates_empty_file() {
        let dir = TempDir::new("write-empty");
        let target = dir.join("blank.md");
        write_markdown(&target, "").unwrap();
        assert_eq!(fs::read(&target).unwrap(), Vec::<u8>::new());
    }

    #[test]
    fn write_roundtrip_preserves_lf_content_verbatim() {
        let dir = TempDir::new("roundtrip");
        let target = dir.join("roundtrip");
        let content = "# 标题\n\n```rust\nfn main() {\n    println!(\"你好\");\n}\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |\n";
        let written = write_markdown(&target, content).unwrap();
        let read_back = read_markdown(Path::new(&written)).unwrap();
        assert_eq!(read_back.content, content);
        assert_eq!(read_back.path, written);
    }

    #[test]
    fn write_to_missing_directory_returns_chinese_error() {
        let dir = TempDir::new("write-missing-dir");
        let target = dir.join("不存在的子目录").join("notes");
        let err = write_markdown(&target, "x").unwrap_err();
        assert!(err.contains("目标文件夹不存在"), "实际错误：{err}");
        assert!(!dir.join("不存在的子目录").exists(), "不应自动创建目录");
    }

    #[test]
    fn write_to_directory_path_returns_chinese_error() {
        let dir = TempDir::new("write-dir");
        let existing_dir = dir.join("folder.md");
        fs::create_dir(&existing_dir).unwrap();
        let err = write_markdown(&existing_dir, "x").unwrap_err();
        assert!(err.contains("文件夹"), "实际错误：{err}");

        let trailing = PathBuf::from(format!(
            "{}{}",
            dir.path.display(),
            std::path::MAIN_SEPARATOR
        ));
        let err = write_markdown(&trailing, "x").unwrap_err();
        assert!(err.contains("缺少文件名"), "实际错误：{err}");
    }

    #[test]
    fn write_rejects_empty_path() {
        for raw in ["", "   "] {
            let err = write_markdown(Path::new(raw), "x").unwrap_err();
            assert!(err.contains("路径为空"), "实际错误：{err}");
        }
    }

    #[test]
    fn write_relative_path_is_resolved_and_returns_absolute_path() {
        let dir = TempDir::new("write-relative");
        let target = dir.join("relative-note");
        let cwd = std::env::current_dir().unwrap();
        if let Some(relative) = pathdiff_relative(&cwd, &target) {
            let returned = write_markdown(Path::new(&relative), "相对路径").unwrap();
            let expected = dir.join("relative-note.md");
            assert!(Path::new(&returned).is_absolute());
            assert_eq!(Path::new(&returned), expected.as_path());
            assert_eq!(fs::read_to_string(&expected).unwrap(), "相对路径");
        }
    }

    #[test]
    fn serialized_markdown_file_uses_contract_field_names() {
        let file = MarkdownFile {
            path: r"C:\docs\a.md".to_string(),
            name: "a.md".to_string(),
            content: "# hi".to_string(),
            fingerprint: crate::file_stamp::fingerprint_bytes(b"# hi"),
            modified_ms: None,
        };
        let value = serde_json::to_value(&file).unwrap();
        assert_eq!(value["path"], r"C:\docs\a.md");
        assert_eq!(value["name"], "a.md");
        assert_eq!(value["content"], "# hi");
    }

    // ---------- 原子写入 ----------

    fn directory_entry_names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    /// 断言目录里没有残留任何临时文件（内部命名或 `.tmp` 结尾的文件）。
    fn assert_no_temp_files(dir: &Path) {
        let leftovers: Vec<String> = directory_entry_names(dir)
            .into_iter()
            .filter(|name| name.starts_with(TEMP_FILE_PREFIX) || name.ends_with(".tmp"))
            .collect();
        assert!(leftovers.is_empty(), "不应残留临时文件：{leftovers:?}");
    }

    #[test]
    fn temp_file_names_are_unique_safe_ascii_and_do_not_reuse_the_target_name() {
        let first = temp_file_name(4242, 7, 123_456_789);
        let second = temp_file_name(4242, 8, 123_456_789);
        let other_process = temp_file_name(4243, 7, 123_456_789);
        assert_ne!(first, second);
        assert_ne!(first, other_process);
        assert!(first.starts_with(TEMP_FILE_PREFIX));
        assert!(first.ends_with(TEMP_FILE_SUFFIX));
        assert!(first.is_ascii(), "临时文件名应只含 ASCII：{first}");
        assert!(!first.contains("doc.md"));
        assert!(!first.contains('/') && !first.contains('\\'));
    }

    #[test]
    fn create_temp_file_creates_distinct_exclusive_files_in_the_same_directory() {
        let dir = TempDir::new("atomic-temp-create");
        let (first_path, first_file) = create_temp_file(&dir.path).unwrap();
        let (second_path, second_file) = create_temp_file(&dir.path).unwrap();

        assert_ne!(
            first_path, second_path,
            "同一进程连续创建的临时文件必须不同名"
        );
        assert_eq!(first_path.parent(), Some(dir.path.as_path()));
        assert_eq!(second_path.parent(), Some(dir.path.as_path()));
        assert!(first_path
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with(TEMP_FILE_PREFIX));
        assert!(first_path.exists() && second_path.exists());
        // `create_new` 创建的是全新的空文件，不会覆盖或复用已有内容。
        assert_eq!(fs::metadata(&first_path).unwrap().len(), 0);
        assert_eq!(directory_entry_names(&dir.path).len(), 2);

        drop(first_file);
        drop(second_file);
        fs::remove_file(&first_path).unwrap();
        fs::remove_file(&second_path).unwrap();
        assert_no_temp_files(&dir.path);
    }

    #[test]
    fn overwrite_replaces_full_content_and_leaves_no_temp_siblings() {
        let dir = TempDir::new("atomic-overwrite");
        let target = dir.join("doc.md");
        fs::write(&target, "很长很长的旧内容很长很长的旧内容").unwrap();

        let returned = write_markdown(&target, "新内容").unwrap();

        assert_eq!(returned, target.to_string_lossy());
        assert_eq!(fs::read_to_string(&target).unwrap(), "新内容");
        assert_eq!(directory_entry_names(&dir.path), vec!["doc.md".to_string()]);
        assert_no_temp_files(&dir.path);
    }

    #[test]
    fn overwrite_with_empty_content_truncates_and_leaves_no_temp_siblings() {
        let dir = TempDir::new("atomic-overwrite-empty");
        let target = dir.join("doc.md");
        fs::write(&target, "旧内容不能残留").unwrap();

        write_markdown(&target, "").unwrap();

        assert_eq!(fs::read(&target).unwrap(), Vec::<u8>::new());
        assert_eq!(directory_entry_names(&dir.path), vec!["doc.md".to_string()]);
        assert_no_temp_files(&dir.path);
    }

    #[test]
    fn overwrite_with_larger_content_replaces_every_byte_and_leaves_no_temp_siblings() {
        let dir = TempDir::new("atomic-overwrite-grow");
        let target = dir.join("grow.md");
        fs::write(&target, "short").unwrap();
        let content = "# 标题\n\n".to_string() + &"展开的内容 line\n".repeat(500) + "结尾 😀";

        write_markdown(&target, &content).unwrap();

        assert_eq!(fs::read(&target).unwrap(), content.as_bytes());
        assert_eq!(
            directory_entry_names(&dir.path),
            vec!["grow.md".to_string()]
        );
        assert_no_temp_files(&dir.path);
    }

    #[test]
    fn creating_markdown_never_replaces_a_file_that_appeared_after_the_check() {
        let dir = TempDir::new("create-race");
        let target = dir.join("draft.md");
        fs::write(&target, "external").unwrap();
        assert!(!create_markdown_if_absent(&target, "local").unwrap());
        assert_eq!(fs::read_to_string(&target).unwrap(), "external");
        assert_no_temp_files(&dir.path);
    }

    #[test]
    fn new_file_creation_leaves_no_temp_siblings() {
        let dir = TempDir::new("atomic-new");
        let target = dir.join("新建笔记");

        let returned = write_markdown(&target, "# 新文件\n").unwrap();

        let expected = dir.join("新建笔记.md");
        assert_eq!(returned, expected.to_string_lossy());
        assert_eq!(fs::read_to_string(&expected).unwrap(), "# 新文件\n");
        assert_eq!(
            directory_entry_names(&dir.path),
            vec!["新建笔记.md".to_string()]
        );
        assert_no_temp_files(&dir.path);
    }

    #[test]
    fn overwriting_symlink_updates_real_target_and_preserves_link() {
        let real_dir = TempDir::new("atomic-symlink-real");
        let dir = TempDir::new("atomic-symlink-link");
        let real = real_dir.join("真实内容.md");
        let link = dir.join("notes.md");
        fs::write(&real, "旧内容").unwrap();

        #[cfg(unix)]
        std::os::unix::fs::symlink(&real, &link).unwrap();
        #[cfg(windows)]
        {
            // 普通用户没有 SeCreateSymbolicLinkPrivilege 时跳过；有权限的环境完整验证。
            if std::os::windows::fs::symlink_file(&real, &link).is_err() {
                return;
            }
        }

        let returned = write_markdown(&link, "# 新内容\n").unwrap();

        assert_eq!(returned, link.to_string_lossy());
        assert!(
            fs::symlink_metadata(&link)
                .unwrap()
                .file_type()
                .is_symlink(),
            "原子保存后链接目录项必须保留"
        );
        assert_eq!(fs::read_to_string(&real).unwrap(), "# 新内容\n");
        assert_eq!(fs::read_to_string(&link).unwrap(), "# 新内容\n");
        assert_no_temp_files(&dir.path);
        assert_no_temp_files(&real_dir.path);

        // 悬空链接不能静默变成普通文件或被删除。
        let dangling = dir.join("dangling.md");
        let missing = real_dir.join("missing.md");
        #[cfg(unix)]
        std::os::unix::fs::symlink(&missing, &dangling).unwrap();
        #[cfg(windows)]
        std::os::windows::fs::symlink_file(&missing, &dangling).unwrap();

        let err = write_markdown(&dangling, "不应写入").unwrap_err();
        assert!(err.contains("符号链接指向的目标不存在"), "实际错误：{err}");
        assert!(fs::symlink_metadata(&dangling)
            .unwrap()
            .file_type()
            .is_symlink());
        assert!(!missing.exists());
        assert_no_temp_files(&dir.path);
        assert_no_temp_files(&real_dir.path);
    }

    #[test]
    fn missing_parent_directory_error_names_target_path_not_internal_temp_file() {
        let dir = TempDir::new("atomic-missing-dir");
        let target = dir.join("不存在的子目录").join("notes.md");

        let err = write_markdown(&target, "x").unwrap_err();

        assert!(err.contains("目标文件夹不存在"), "实际错误：{err}");
        assert!(
            err.contains(&target.to_string_lossy().to_string()),
            "实际错误：{err}"
        );
        assert!(
            !err.contains(TEMP_FILE_PREFIX),
            "错误里不应出现内部临时文件名：{err}"
        );
        assert!(!err.contains(".tmp"), "错误里不应出现内部临时文件名：{err}");
        assert!(!dir.join("不存在的子目录").exists(), "不应自动创建目录");
        assert!(
            directory_entry_names(&dir.path).is_empty(),
            "不应在目标目录残留任何文件"
        );
    }

    #[test]
    fn directory_target_failure_preserves_directory_and_leaves_no_temp_files() {
        let dir = TempDir::new("atomic-dir-target");
        let existing_dir = dir.join("folder.md");
        fs::create_dir(&existing_dir).unwrap();
        fs::write(existing_dir.join("keep.txt"), "保留").unwrap();

        let err = write_markdown(&existing_dir, "x").unwrap_err();

        assert!(err.contains("文件夹"), "实际错误：{err}");
        assert!(err.contains("folder.md"), "实际错误：{err}");
        assert!(
            !err.contains(TEMP_FILE_PREFIX),
            "错误里不应出现内部临时文件名：{err}"
        );
        assert!(existing_dir.is_dir(), "原目录应保持不变");
        assert_eq!(
            fs::read_to_string(existing_dir.join("keep.txt")).unwrap(),
            "保留"
        );
        assert_eq!(
            directory_entry_names(&dir.path),
            vec!["folder.md".to_string()]
        );
        assert_no_temp_files(&dir.path);
    }

    #[cfg(unix)]
    #[test]
    fn overwrite_preserves_existing_unix_permissions_including_read_only_mode() {
        use std::os::unix::fs::PermissionsExt;

        let dir = TempDir::new("atomic-perms");
        let target = dir.join("notes.md");
        fs::write(&target, "旧").unwrap();
        fs::set_permissions(&target, fs::Permissions::from_mode(0o640)).unwrap();

        write_markdown(&target, "新内容").unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), "新内容");
        assert_eq!(
            fs::metadata(&target).unwrap().permissions().mode() & 0o777,
            0o640,
            "覆盖后应保留原文件权限位"
        );
        assert_no_temp_files(&dir.path);

        // Unix 上只要目录可写，就能原子替换只读文件；替换后仍保持只读模式。
        fs::set_permissions(&target, fs::Permissions::from_mode(0o444)).unwrap();
        write_markdown(&target, "替换只读文件").unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), "替换只读文件");
        assert_eq!(
            fs::metadata(&target).unwrap().permissions().mode() & 0o777,
            0o444
        );
        assert_no_temp_files(&dir.path);
    }

    #[cfg(windows)]
    #[test]
    fn overwrite_of_read_only_windows_target_fails_gracefully_and_preserves_original() {
        let dir = TempDir::new("atomic-readonly");
        let target = dir.join("readonly.md");
        fs::write(&target, "原始内容").unwrap();
        let original_permissions = fs::metadata(&target).unwrap().permissions();
        let mut readonly_permissions = original_permissions.clone();
        readonly_permissions.set_readonly(true);
        fs::set_permissions(&target, readonly_permissions).unwrap();

        let result = write_markdown(&target, "新内容");

        // 先恢复原始权限，保证断言失败时 TempDir 也能清理（测试只断言 Windows 只读位，不涉及 Unix 权限策略）。
        fs::set_permissions(&target, original_permissions).unwrap();

        let err = result.unwrap_err();
        assert!(err.contains("只读"), "实际错误：{err}");
        assert!(err.contains("readonly.md"), "实际错误：{err}");
        assert!(
            !err.contains(TEMP_FILE_PREFIX),
            "错误里不应出现内部临时文件名：{err}"
        );
        assert_eq!(fs::read_to_string(&target).unwrap(), "原始内容");
        assert_eq!(
            directory_entry_names(&dir.path),
            vec!["readonly.md".to_string()]
        );
        assert_no_temp_files(&dir.path);
    }

    #[cfg(windows)]
    #[test]
    fn rename_failure_on_windows_preserves_original_and_removes_temp_file() {
        use std::os::windows::fs::OpenOptionsExt;

        let dir = TempDir::new("atomic-rename-failure");
        let target = dir.join("busy.md");
        fs::write(&target, "原始内容保持完整").unwrap();
        // 以不允许共享的方式持有目标文件：读/写/删除都会被拒绝，替换目标的 rename 必定失败。
        let held = OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&target)
            .unwrap();

        // 元数据读取（GetFileAttributesExW）不受共享模式影响：确保失败发生在临时文件写完后的 rename。
        assert!(fs::metadata(&target).unwrap().is_file());

        let result = write_markdown(&target, "新内容不应落盘");

        drop(held);

        let err = result.expect_err("目标被独占打开时 rename 应失败");
        assert!(err.contains("busy.md"), "错误应指向用户目标路径：{err}");
        assert!(
            !err.contains(TEMP_FILE_PREFIX),
            "错误里不应出现内部临时文件名：{err}"
        );
        assert!(!err.contains(".tmp"), "错误里不应出现内部临时文件名：{err}");
        assert_eq!(fs::read_to_string(&target).unwrap(), "原始内容保持完整");
        assert_eq!(
            directory_entry_names(&dir.path),
            vec!["busy.md".to_string()]
        );
        assert_no_temp_files(&dir.path);
    }

    #[cfg(windows)]
    #[test]
    fn windows_raw_error_codes_keep_their_chinese_messages() {
        for code in [32, 33] {
            let message = describe_os_error(&io::Error::from_raw_os_error(code));
            assert_eq!(message, "文件正被另一个程序占用，请关闭相关程序后重试");
            assert!(is_file_busy_error(&io::Error::from_raw_os_error(code)));
        }
        for code in [112, 39] {
            assert_eq!(
                describe_os_error(&io::Error::from_raw_os_error(code)),
                "磁盘空间不足"
            );
        }
        assert_eq!(
            describe_os_error(&io::Error::from_raw_os_error(123)),
            "文件名或路径格式无效"
        );
        assert_eq!(
            describe_os_error(&io::Error::from_raw_os_error(206)),
            "文件名或路径过长"
        );
        assert!(!is_file_busy_error(&io::Error::from_raw_os_error(5)));
        assert!(!is_file_busy_error(&io::Error::from_raw_os_error(112)));
    }

    #[test]
    fn raw_error_32_is_only_classified_as_file_busy_on_windows() {
        let err = io::Error::from_raw_os_error(32);
        if cfg!(windows) {
            assert!(is_file_busy_error(&err));
            assert!(describe_os_error(&err).contains("占用"));
        } else {
            // Unix errno 32 是 EPIPE：不能映射成“文件被占用”。
            assert!(!is_file_busy_error(&err));
            let message = describe_os_error(&err);
            assert!(!message.contains("占用"), "实际错误：{message}");
            assert!(!message.contains("磁盘空间不足"), "实际错误：{message}");
            let mapped = map_write_error(Path::new("a.md"), &err);
            assert!(
                !mapped.contains("文件正被另一个程序占用"),
                "实际映射：{mapped}"
            );
        }
    }
}
