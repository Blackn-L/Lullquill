//! Markdown 文件读写的纯逻辑与落盘实现（不依赖 Tauri，可直接单测）。

use std::fmt;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::Serialize;

/// 读取成功后返回给前端的 Markdown 文档。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct MarkdownFile {
    /// 规范化后的绝对路径（不解析符号链接，不带 `\\?\` 前缀）。
    pub path: String,
    /// 文件名（含扩展名），用于标题显示。
    pub name: String,
    /// 解码并归一换行后的正文（仅 LF）。
    pub content: String,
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
    if bytes.len() % 2 != 0 {
        return Err(DecodeError::InvalidUtf16);
    }
    let units: Vec<u16> = bytes
        .chunks_exact(2)
        .map(|pair| {
            if little_endian {
                u16::from_le_bytes([pair[0], pair[1]])
            } else {
                u16::from_be_bytes([pair[0], pair[1]])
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

/// 把系统/IO 错误翻译成面向用户的中文说明。
fn describe_os_error(err: &io::Error) -> String {
    match err.raw_os_error() {
        Some(32) | Some(33) => "文件正被另一个程序占用，请关闭相关程序后重试".to_string(),
        Some(112) | Some(39) => "磁盘空间不足".to_string(),
        Some(123) => "文件名或路径格式无效".to_string(),
        Some(206) => "文件名或路径过长".to_string(),
        _ => err.to_string(),
    }
}

fn map_read_error(path: &Path, err: &io::Error) -> String {
    let display = path.display();
    match err.kind() {
        io::ErrorKind::NotFound => format!("找不到文件“{display}”，它可能已被移动或删除。"),
        io::ErrorKind::PermissionDenied => {
            if matches!(err.raw_os_error(), Some(32) | Some(33)) {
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
            if matches!(err.raw_os_error(), Some(32) | Some(33)) {
                format!("无法保存“{display}”：文件正被另一个程序占用，请关闭后重试。")
            } else {
                format!("无法保存“{display}”：没有写入权限，或文件正被其他程序占用。")
            }
        }
        _ => format!("保存文件“{display}”失败：{}。", describe_os_error(err)),
    }
}

/// 读取 Markdown 文件：识别编码 → 解码 → 归一换行。失败返回中文错误。
pub fn read_markdown(path: &Path) -> Result<MarkdownFile, String> {
    validate_path_text(path, "打开")?;
    let absolute = absolutize(path)?;
    let name = file_name_for(&absolute);

    let metadata = fs::metadata(&absolute).map_err(|err| map_read_error(&absolute, &err))?;
    if metadata.is_dir() {
        return Err(format!(
            "无法打开“{name}”：这是一个文件夹，不是 Markdown 文件。"
        ));
    }

    let bytes = fs::read(&absolute).map_err(|err| map_read_error(&absolute, &err))?;
    let content =
        decode_markdown_bytes(&bytes).map_err(|err| format!("无法打开“{name}”：{err}。"))?;

    Ok(MarkdownFile {
        path: absolute.to_string_lossy().into_owned(),
        name,
        content,
    })
}

/// 写入 Markdown 文件：UTF-8 无 BOM，内容按传入文本原样写入；返回最终写入的绝对路径。
pub fn write_markdown(path: &Path, content: &str) -> Result<String, String> {
    validate_path_text(path, "保存")?;
    let final_path = ensure_markdown_extension(path)?;
    let absolute = absolutize(&final_path)?;

    if absolute.is_dir() {
        return Err(format!(
            "无法保存“{}”：目标路径是一个文件夹。",
            absolute.display()
        ));
    }

    fs::write(&absolute, content.as_bytes()).map_err(|err| map_write_error(&absolute, &err))?;
    Ok(absolute.to_string_lossy().into_owned())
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

    #[test]
    fn absolutize_makes_paths_absolute_and_clean() {
        let absolute = absolutize(Path::new(r"C:\docs\a\..\b.md")).unwrap();
        assert_eq!(absolute, PathBuf::from(r"C:\docs\b.md"));
        let relative = absolutize(Path::new("some-relative-file.md")).unwrap();
        assert!(relative.is_absolute());
        assert!(relative.ends_with("some-relative-file.md"));
        assert!(!relative.to_string_lossy().contains(".."));
    }

    // ---------- 文件名 ----------

    #[test]
    fn file_name_extraction() {
        assert_eq!(file_name_for(Path::new(r"C:\docs\笔记\周报.md")), "周报.md");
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
        assert_eq!(
            ensure_markdown_extension(Path::new(r"C:\my.docs\v1.2\readme")).unwrap(),
            PathBuf::from(r"C:\my.docs\v1.2\readme.md")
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
        assert_eq!(
            ensure_markdown_extension(Path::new(r"C:\docs\.notes")).unwrap(),
            PathBuf::from(r"C:\docs\.notes.md")
        );
    }

    #[test]
    fn rejects_paths_without_file_name() {
        for raw in [
            "",
            r"C:\docs\\",
            r"C:\docs\.",
            r"C:\docs\..",
            "docs/",
            "docs/.",
            "docs/..",
            ".",
            "..",
        ] {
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
        };
        let value = serde_json::to_value(&file).unwrap();
        assert_eq!(value["path"], r"C:\docs\a.md");
        assert_eq!(value["name"], "a.md");
        assert_eq!(value["content"], "# hi");
    }
}
