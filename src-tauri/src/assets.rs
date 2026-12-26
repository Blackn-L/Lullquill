//! 图片资源管理的纯逻辑实现（不依赖 Tauri，可直接单测）。
//!
//! 约定：资源统一存放在「当前已保存文档所在目录」的兄弟目录 `assets/` 下，文档中只引用
//! `assets/<filename>` 这样的相对路径。支持 PNG / JPEG / GIF / WebP / BMP 位图，以文件内容
//! 魔数判定真实类型并决定规范扩展名，绝不根据用户提供的文件名或 MIME 声明信任内容类型；
//! SVG、HTML 以及未知/空内容一律拒绝。所有相对路径与文件名都按单段纯文件名严格校验，
//! 任何包含路径分隔符、`..`、盘符、控制字符或 Windows 保留名的输入都会被拒绝。
//!
//! 安全边界：
//! - 同一文档资源目录上的所有操作在进程内按 `文档目录/assets` 键串行执行，消除本进程内并发调用
//!   之间的检查-使用竞争；外部进程直接改写同一目录的竞态不在其覆盖范围内；
//! - `assets/`、`.lullquill-trash/`、`.lullquill-trash/assets/` 以及回收站批次目录必须是文档
//!   根目录内、位于预期位置的文件夹：校验时发现符号链接/重解析点、非目录或规范化后偏离到根目录
//!   之外/其它名称的路径都会被拒绝；大小写不敏感文件系统上已有真实目录的大小写变体（如 `Assets/`）
//!   视为同一目录，并以 `canonicalize` 得到的实际路径继续操作；
//! - 上述目录校验属于「先校验路径、后使用」的纯路径校验（并非 `openat`/目录句柄隔离）：它能拒绝
//!   校验时已存在的链接与重定向，但无法完全封堵本机恶意进程恰好在校验与实际读写之间把已验证的
//!   真实目录瞬间替换为链接的竞态；创建只在确认缺失后进行并立即二次校验；
//! - 图片保存与导入先把完整字节写入隐藏临时文件并 `sync_all`，再交给硬链接或平台原子“无覆盖
//!   重命名”发布为最终文件名（无可用原语时报错并清理临时文件，不退回直接写最终文件），因此不会
//!   暴露写了一半的最终资源，也不会覆盖已有资源；
//! - 重命名与回收站回滚使用 OS 级不覆盖重命名；资源类型与扩展名必须和实际魔数一致。

use std::fs;
use std::io::{self, Read};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;
use serde::Serialize;

use crate::{fs_ops, noreplace, path_lock};

#[path = "repair_images.rs"]
pub mod repair_images;
#[path = "save_with_images.rs"]
pub mod save_with_images;

/// 文档同级资源目录名。
pub const ASSETS_DIR_NAME: &str = "assets";
/// 可恢复回收站根目录名（位于文档所在目录下）。
pub const TRASH_DIR_NAME: &str = ".lullquill-trash";
/// 单张图片允许的最大字节数（解码后的原始字节，20 MiB）。
pub const MAX_ASSET_BYTES: usize = 20 * 1024 * 1024;
/// 文档尚未保存时统一返回的中文错误。
pub const UNSAVED_DOCUMENT_MESSAGE: &str = "请先保存文档后再插入图片";

const MAX_ASSET_MB: usize = MAX_ASSET_BYTES / (1024 * 1024);
/// 生成文件名时保留的建议词干最大长度（ASCII 字符数）。
const MAX_STEM_CHARS: usize = 48;
/// 重命名时允许的纯文件名最大字符数。
const MAX_FILE_NAME_CHARS: usize = 128;
/// 生成唯一文件名时的最大尝试次数。
const MAX_NAME_ATTEMPTS: u32 = 10_000;
/// 选择回收站批次目录（Unix 毫秒时间戳命名）时的最大顺延次数。
const MAX_TRASH_DIR_ATTEMPTS: u64 = 1_000;
/// 判断图片真实类型只需读取文件头部这么多字节。
const IMAGE_HEADER_BYTES: u64 = 64;
/// 资源目录内过期未发布的**可丢弃**写临时文件年龄阈值（与恢复快照一致）。
const STALE_TEMP_AGE: Duration = Duration::from_secs(10 * 60);
/// 可丢弃的 synced 写临时文件命名（与 `fs_ops::create_temp_file` 一致）：
/// `.lullquill-<pid>-<seq>-<nonce>.tmp`，中间三段必须全部是十进制数字。
const DISCARDABLE_TEMP_PREFIX: &str = ".lullquill-";
const DISCARDABLE_TEMP_SUFFIX: &str = ".tmp";
/// 仅大小写改名时承载唯一原始用户数据的受保护中转文件前缀 / 后缀。
///
/// 故意使用独立的 `.preserved` 后缀与 `keep` 标记：它不匹配可丢弃临时文件的严格数字命名规则，
/// 因此不会被本模块的陈旧写临时文件清理删除（即使原图片 mtime 很旧、进程在两步改名之间崩溃或
/// 回滚失败）；只有改名成功或回滚成功把该文件移回普通文件名时才结束其受保护状态。
const PRESERVED_RENAME_PREFIX: &str = ".lullquill-keep-";
const PRESERVED_RENAME_SUFFIX: &str = ".preserved";

const INVALID_RELATIVE_PATH_MESSAGE: &str =
    "资源路径无效：只允许 assets/ 目录下的单个文件名，不能包含路径分隔符或 .. 等成分。";
const INVALID_FILE_NAME_MESSAGE: &str = "文件名无效：不能为空、不能以点开头或结尾、不能包含路径分隔符、控制字符或系统保留字符，也不能使用系统保留名称。";
const UNSUPPORTED_EXTENSION_MESSAGE: &str =
    "新文件名必须使用受支持的图片扩展名（.png、.jpg、.jpeg、.gif、.webp、.bmp）。";

/// 返回给前端的图片资源描述。JSON 字段：`relativePath` / `fileName` / `bytes` / `mime`。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageAsset {
    /// 相对于当前文档的引用路径，始终使用正斜杠：`assets/<fileName>`。
    pub relative_path: String,
    /// 资源目录内的纯文件名（不含目录）。
    pub file_name: String,
    /// 文件字节数。
    pub bytes: u64,
    /// 依据文件真实内容（魔数）确定的 MIME 类型。
    pub mime: String,
}

/// 受支持的位图类型。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImageKind {
    Png,
    Jpeg,
    Gif,
    Webp,
    Bmp,
}

impl ImageKind {
    /// 标准 MIME 类型。
    pub fn mime(self) -> &'static str {
        match self {
            ImageKind::Png => "image/png",
            ImageKind::Jpeg => "image/jpeg",
            ImageKind::Gif => "image/gif",
            ImageKind::Webp => "image/webp",
            ImageKind::Bmp => "image/bmp",
        }
    }

    /// 落盘时统一使用的规范扩展名（不带点）。JPEG 的 `.jpeg` 一律规范为 `.jpg`。
    pub fn canonical_extension(self) -> &'static str {
        match self {
            ImageKind::Png => "png",
            ImageKind::Jpeg => "jpg",
            ImageKind::Gif => "gif",
            ImageKind::Webp => "webp",
            ImageKind::Bmp => "bmp",
        }
    }

    /// 该真实类型允许的扩展名提示（用于中文错误信息）。
    fn allowed_extensions_hint(self) -> &'static str {
        match self {
            ImageKind::Png => ".png",
            ImageKind::Jpeg => ".jpg 或 .jpeg",
            ImageKind::Gif => ".gif",
            ImageKind::Webp => ".webp",
            ImageKind::Bmp => ".bmp",
        }
    }

    /// 按扩展名（不区分大小写，不带点）识别受支持的图片类型。
    pub fn from_extension(extension: &str) -> Option<Self> {
        if extension.eq_ignore_ascii_case("png") {
            Some(ImageKind::Png)
        } else if extension.eq_ignore_ascii_case("jpg") || extension.eq_ignore_ascii_case("jpeg") {
            Some(ImageKind::Jpeg)
        } else if extension.eq_ignore_ascii_case("gif") {
            Some(ImageKind::Gif)
        } else if extension.eq_ignore_ascii_case("webp") {
            Some(ImageKind::Webp)
        } else if extension.eq_ignore_ascii_case("bmp") {
            Some(ImageKind::Bmp)
        } else {
            None
        }
    }

    /// 按纯文件名最后一个扩展名识别类型。
    pub fn from_file_name(file_name: &str) -> Option<Self> {
        let (_, extension) = file_name.rsplit_once('.')?;
        Self::from_extension(extension)
    }

    /// 该真实类型是否允许使用给定扩展名（不带点、不区分大小写）；JPEG 允许 `jpg` / `jpeg`。
    pub fn accepts_extension(self, extension: &str) -> bool {
        Self::from_extension(extension) == Some(self)
    }
}

/// 按魔数识别真实图片类型；不匹配任何受支持位图时返回 `None`。
///
/// - PNG：8 字节签名 `89 50 4E 47 0D 0A 1A 0A`；
/// - JPEG：以 `FF D8 FF` 开头；
/// - GIF：`GIF87a` 或 `GIF89a`；
/// - WebP：`RIFF....WEBP`；
/// - BMP：`BM` 且偏移 14 处的 DIB 头长度是已知取值之一（12/40/52/56/64/108/124），
///   避免仅凭两个字符把普通文本误判为位图。
pub fn detect_image_kind(bytes: &[u8]) -> Option<ImageKind> {
    const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
    if bytes.starts_with(&PNG_SIGNATURE) {
        return Some(ImageKind::Png);
    }
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return Some(ImageKind::Jpeg);
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return Some(ImageKind::Gif);
    }
    if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        return Some(ImageKind::Webp);
    }
    if bytes.len() >= 18 && bytes.starts_with(b"BM") {
        let dib_header_size = u32::from_le_bytes([bytes[14], bytes[15], bytes[16], bytes[17]]);
        if matches!(dib_header_size, 12 | 40 | 52 | 56 | 64 | 108 | 124) {
            return Some(ImageKind::Bmp);
        }
    }
    None
}

/// 只读取文件头部若干字节按魔数判断真实图片类型；非图片（含空文件）返回 `Ok(None)`。
fn read_asset_kind(path: &Path) -> io::Result<Option<ImageKind>> {
    let file = fs::File::open(path)?;
    let mut header = Vec::new();
    file.take(IMAGE_HEADER_BYTES).read_to_end(&mut header)?;
    Ok(detect_image_kind(&header))
}

/// 取纯文件名的扩展名部分（不要求受支持，也不带点）。
fn file_extension(file_name: &str) -> Option<&str> {
    let (stem, extension) = file_name.rsplit_once('.')?;
    if stem.is_empty() {
        None
    } else {
        Some(extension)
    }
}

/// 解码 len 为 `max_bytes` 的二进制数据时，去掉空白后的 Base64 文本长度上限（含填充）。
fn max_base64_len(max_bytes: usize) -> usize {
    // 每 3 字节编码为 4 个字符；向上取整。
    max_bytes.div_ceil(3).saturating_mul(4)
}

fn too_large_message(size: usize) -> String {
    format!("图片过大（{size} 字节），最大支持 {MAX_ASSET_MB} MB。")
}

/// 校验已解码的图片字节：非空、不超过 20 MiB、魔数属于受支持的位图。
fn inspect_image_bytes(bytes: &[u8]) -> Result<ImageKind, String> {
    if bytes.is_empty() {
        return Err("图片内容为空，无法保存。".to_string());
    }
    if bytes.len() > MAX_ASSET_BYTES {
        return Err(too_large_message(bytes.len()));
    }
    detect_image_kind(bytes).ok_or_else(|| {
        "不支持的图片格式：仅支持 PNG、JPEG、GIF、WebP 和 BMP 位图（不支持 SVG、HTML 或未知格式）。"
            .to_string()
    })
}

/// 若是 `data:...;base64,<payload>` 形式则去掉前缀返回载荷，否则原样返回。
fn strip_data_url_prefix(input: &str) -> Result<&str, String> {
    let is_data_url = input
        .as_bytes()
        .get(..5)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case(b"data:"));
    if !is_data_url {
        return Ok(input);
    }
    let Some((header, payload)) = input.split_once(',') else {
        return Err("图片数据格式无效：Data URL 缺少逗号分隔符。".to_string());
    };
    if !header.to_ascii_lowercase().ends_with(";base64") {
        return Err("图片数据格式无效：仅支持 Base64 编码的 Data URL。".to_string());
    }
    Ok(payload)
}

/// 解码 Base64 / Data URL 图片数据并按魔数确定真实类型。
///
/// 接受原始 Base64 或 `data:<mime>;base64,<payload>` 前缀；声明的前缀类型仅被忽略，
/// 真实类型完全由解码后的魔数决定。
pub fn decode_image_base64(data_base64: &str) -> Result<(Vec<u8>, ImageKind), String> {
    let trimmed = data_base64.trim();
    if trimmed.is_empty() {
        return Err("图片内容为空，无法保存。".to_string());
    }
    let payload = strip_data_url_prefix(trimmed)?;
    let cleaned: String = payload
        .chars()
        .filter(|ch| !ch.is_ascii_whitespace())
        .collect();
    if cleaned.is_empty() {
        return Err("图片内容为空，无法保存。".to_string());
    }
    // 长度预检：合法 Base64 超过该长度必然解码出超过上限的字节，提前拒绝避免无谓的大内存分配。
    if cleaned.len() > max_base64_len(MAX_ASSET_BYTES) {
        return Err(format!("图片过大，最大支持 {MAX_ASSET_MB} MB。"));
    }
    let bytes = STANDARD
        .decode(cleaned.as_bytes())
        .map_err(|_| "图片数据不是有效的 Base64 编码。".to_string())?;
    let kind = inspect_image_bytes(&bytes)?;
    Ok((bytes, kind))
}

// ---------------------------------------------------------------------------
// 文档根目录与受管目录的真实性校验（不跟随符号链接 / 重解析点）
// ---------------------------------------------------------------------------

/// 解析当前文档所在目录的规范化真实路径（文档根目录）。
///
/// 文档路径为空、无效或其父目录不存在/不是目录都视为“尚未保存”；父目录本身是符号链接时
/// 以 `canonicalize` 解析后的真实目录作为根，后续所有受管目录都必须真实地落在根内预期位置
/// （大小写不敏感文件系统上允许已有真实目录名仅大小写不同，并以规范化后的实际路径使用）。
fn resolve_document_root(document_path: &Path) -> Result<PathBuf, String> {
    let raw = document_path.to_string_lossy();
    if raw.trim().is_empty() || raw.contains('\0') {
        return Err(UNSAVED_DOCUMENT_MESSAGE.to_string());
    }
    let final_path = fs_ops::resolve_markdown_final_path(document_path, "定位图片资源目录")
        .map_err(|_| UNSAVED_DOCUMENT_MESSAGE.to_string())?;
    let Some(parent) = final_path
        .parent()
        .filter(|dir| !dir.as_os_str().is_empty())
    else {
        return Err(UNSAVED_DOCUMENT_MESSAGE.to_string());
    };
    match fs::metadata(parent) {
        Ok(metadata) if metadata.is_dir() => {}
        _ => return Err(UNSAVED_DOCUMENT_MESSAGE.to_string()),
    }
    fs::canonicalize(parent).map_err(|err| {
        format!(
            "无法解析文档所在目录：{}。",
            fs_ops::describe_os_error(&err)
        )
    })
}

/// 进程内串行化键：文档真实根目录下的 `assets` 路径。同一文档的所有资源操作共用此键。
fn assets_lock_key(document_root: &Path) -> PathBuf {
    document_root.join(ASSETS_DIR_NAME)
}

/// 判断 `canonical` 是否正是 `expected` 所指的同一个受管子目录，允许大小写不敏感文件系统上的大小写差异。
///
/// `expected` 由真实根目录 `root` 拼接固定受管目录名得到，`canonical` 是 `canonicalize(expected)`
/// 返回的磁盘实际路径。二者相对于 `root` 的路径分量必须数量一致、全部是普通分量，并逐段仅大小写不同：
/// 例如 Windows 上已有真实目录 `Assets/` 时，`root/assets` 命中的正是 `root/Assets`，应接受并以
/// `canonical`（磁盘实际大小写路径）继续操作；若实际路径落在 `root` 之外的其它名字/层级（被链接
/// 重定向），则返回 `false` 拒绝。
fn canonical_stays_at_expected_dir(root: &Path, expected: &Path, canonical: &Path) -> bool {
    if canonical == expected {
        return true;
    }
    let Ok(expected_relative) = expected.strip_prefix(root) else {
        return false;
    };
    let Ok(actual_relative) = canonical.strip_prefix(root) else {
        return false;
    };
    let mut expected_components = expected_relative.components();
    let mut actual_components = actual_relative.components();
    let mut compared = 0_usize;
    loop {
        match (expected_components.next(), actual_components.next()) {
            (None, None) => return compared > 0,
            (Some(Component::Normal(expected_part)), Some(Component::Normal(actual_part))) => {
                let (Some(expected_text), Some(actual_text)) =
                    (expected_part.to_str(), actual_part.to_str())
                else {
                    return false;
                };
                // 受管目录名均为 ASCII（assets、.lullquill-trash、数字批次名），ASCII 大小写折叠即可；
                // 任何非普通分量（..、根前缀等）或名称实质不同都视为偏离预期位置。
                if !expected_text.eq_ignore_ascii_case(actual_text) {
                    return false;
                }
                compared += 1;
            }
            _ => return false,
        }
    }
}

/// 校验 `path` 是 `root` 内的真实文件夹（不是符号链接/重解析点，且规范化后仍是预期受管目录）。
///
/// - 不存在返回 `Ok(None)`；
/// - 是符号链接/重解析点、不是目录、规范化后偏离预期路径（被链接重定向到别处）都返回中文错误；
/// - 大小写不敏感文件系统上，已存在的真实目录只与预期名称大小写不同（如 `Assets/`）属于同一个真实
///   子目录，予以接受，并返回 `canonicalize` 得到的磁盘实际大小写路径供后续操作使用。
fn validate_real_dir(root: &Path, path: &Path, label: &str) -> Result<Option<PathBuf>, String> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(err) => {
            return Err(format!(
                "无法访问{label}：{}。",
                fs_ops::describe_os_error(&err)
            ));
        }
    };
    let file_type = metadata.file_type();
    if file_type.is_symlink() {
        return Err(format!(
            "{label}是符号链接或重解析点，为安全起见已拒绝访问。"
        ));
    }
    if !file_type.is_dir() {
        return Err(format!("{label}不是文件夹，无法使用。"));
    }
    let canonical = fs::canonicalize(path)
        .map_err(|err| format!("无法校验{label}：{}。", fs_ops::describe_os_error(&err)))?;
    if !canonical.starts_with(root) || !canonical_stays_at_expected_dir(root, path, &canonical) {
        return Err(format!(
            "{label}指向文档目录之外或经过链接重定向，为安全起见已拒绝访问。"
        ));
    }
    Ok(Some(canonical))
}

/// 校验受管目录；仅当它确实不存在且 `create = true` 时创建单个真实目录，并在创建后再次校验。
///
/// 校验或创建时若路径已是符号链接/重解析点、普通文件或链接重定向，不会绕过校验去使用；
/// 外部进程在本次校验完成后瞬间替换目录的竞态见模块级安全边界说明（纯路径校验无法完全封堵）。
fn ensure_real_dir(
    root: &Path,
    path: &Path,
    label: &str,
    create: bool,
) -> Result<Option<PathBuf>, String> {
    if let Some(canonical) = validate_real_dir(root, path, label)? {
        return Ok(Some(canonical));
    }
    if !create {
        return Ok(None);
    }
    match fs::create_dir(path) {
        Ok(()) => {}
        // 可能是并发创建：落到下面的再次校验，由校验决定是否可用。
        Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {}
        Err(err) if err.kind() == io::ErrorKind::NotFound => {
            return Err(format!("无法创建{label}：文档所在目录不存在。"));
        }
        Err(err) => {
            return Err(format!(
                "无法创建{label}：{}。",
                fs_ops::describe_os_error(&err)
            ));
        }
    }
    match validate_real_dir(root, path, label)? {
        Some(canonical) => Ok(Some(canonical)),
        None => Err(format!("无法创建{label}：创建后未找到该文件夹。")),
    }
}

/// 取得 `assets/`：`create = false` 时不存在返回 `Ok(None)`；`create = true` 时在校验通过后按需创建。
fn resolve_assets_dir(root: &Path, create: bool) -> Result<Option<PathBuf>, String> {
    let path = root.join(ASSETS_DIR_NAME);
    ensure_real_dir(root, &path, "图片资源目录 assets", create)
}

/// 校验并按需创建回收站目录 `.lullquill-trash/` 与其下的 `assets/`，返回后者路径。
///
/// 两级目录分别校验：校验时发现任何一级是符号链接/重解析点、不是目录或位于文档目录之外/其它
/// 位置都会返回中文错误，不会在未通过校验的目录里创建或移动任何文件；合法的大小写变体按规范化后
/// 的实际路径返回并使用。
fn ensure_trash_assets_dir(root: &Path) -> Result<PathBuf, String> {
    let trash_dir = root.join(TRASH_DIR_NAME);
    let trash_dir = ensure_real_dir(root, &trash_dir, "回收站目录 .lullquill-trash", true)?
        .ok_or_else(|| "无法创建回收站目录 .lullquill-trash。".to_string())?;
    let trash_assets = trash_dir.join(ASSETS_DIR_NAME);
    ensure_real_dir(
        root,
        &trash_assets,
        "回收站资源目录 .lullquill-trash/assets",
        true,
    )?
    .ok_or_else(|| "无法创建回收站资源目录 .lullquill-trash/assets。".to_string())
}

/// 判断文件名是否是 `fs_ops::create_temp_file` 产生的、随时可以由正式保存流程重建而丢弃的写临时文件。
///
/// 只认严格三段十进制数字的 `.lullquill-<pid>-<seq>-<nonce>.tmp`；承载唯一用户数据的受保护改名中转
/// `.lullquill-keep-*.preserved`、旧版本曾使用的 `.lullquill-case-*.tmp` 以及任何其它 `.lullquill-*`
/// 名称都不匹配，因此不会被本模块的陈旧写临时文件清理选中（清理只删除可丢弃的 synced 写临时文件）。
fn is_discardable_asset_temp_name(name: &str) -> bool {
    let Some(middle) = name
        .strip_prefix(DISCARDABLE_TEMP_PREFIX)
        .and_then(|rest| rest.strip_suffix(DISCARDABLE_TEMP_SUFFIX))
    else {
        return false;
    };
    let mut parts = middle.split('-');
    let (Some(pid), Some(sequence), Some(nonce), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return false;
    };
    [pid, sequence, nonce]
        .into_iter()
        .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()))
}

/// 生成仅大小写改名使用的受保护中转文件名（与可丢弃写临时文件完全不同的命名空间）。
fn preserved_rename_file_name(pid: u32, sequence: u64, nonce: u128) -> String {
    format!("{PRESERVED_RENAME_PREFIX}{pid}-{sequence}-{nonce}{PRESERVED_RENAME_SUFFIX}")
}

/// 尽力清理资源目录里超过 [`STALE_TEMP_AGE`] 未发布的**可丢弃** synced 写临时文件；任何失败都忽略。
///
/// 只处理严格匹配 `.lullquill-<pid>-<seq>-<nonce>.tmp`（三段十进制数字）的普通文件，不跟随符号链接，
/// 且仅在修改时间足够旧时删除。承载原始用户数据的 `.lullquill-keep-*.preserved` 改名中转与其它
/// `.lullquill-*` / 用户文件一律不碰，即使它们看起来非常旧。
fn cleanup_stale_asset_temps(assets_dir: &Path) {
    let Ok(entries) = fs::read_dir(assets_dir) else {
        return;
    };
    let now = SystemTime::now();
    for entry in entries.flatten() {
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if !file_type.is_file() {
            continue;
        }
        let name_os = entry.file_name();
        let Some(name) = name_os.to_str() else {
            continue;
        };
        if !is_discardable_asset_temp_name(name) {
            continue;
        }
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        let Ok(modified) = metadata.modified() else {
            continue;
        };
        // 修改时间晚于当前时间（时钟回拨）时 `duration_since` 报错，视为未过期，保守保留。
        let is_stale = now
            .duration_since(modified)
            .map(|age| age >= STALE_TEMP_AGE)
            .unwrap_or(false);
        if is_stale {
            let _ = fs::remove_file(entry.path());
        }
    }
}

// ---------------------------------------------------------------------------
// 命名与原子发布
// ---------------------------------------------------------------------------

/// 把建议文件名净化为安全的 ASCII 词干：只保留 ASCII 字母、数字、`_`、`-`，其它字符折叠为 `-`。
///
/// 只取最后一段路径并去掉扩展名（真实扩展名由魔数决定）；结果为空（例如纯中文/符号名）时回退为
/// `image`。净化后的词干只会作为生成文件名的前缀，后面还会追加时间戳与计数后缀。
pub fn sanitize_stem(suggested_name: Option<&str>) -> String {
    let Some(raw) = suggested_name else {
        return "image".to_string();
    };
    let base = raw.rsplit(['/', '\\']).next().unwrap_or(raw);
    let without_extension = match base.rfind('.') {
        Some(index) if index > 0 => &base[..index],
        _ => base,
    };
    let mut stem = String::new();
    let mut last_was_dash = false;
    for ch in without_extension.chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' || ch == '-' {
            if ch == '-' && last_was_dash {
                continue;
            }
            stem.push(ch);
            last_was_dash = ch == '-';
        } else if !last_was_dash {
            stem.push('-');
            last_was_dash = true;
        }
        if stem.len() >= MAX_STEM_CHARS {
            break;
        }
    }
    let trimmed = stem.trim_matches(|ch| ch == '-' || ch == '_');
    if trimmed.is_empty() {
        "image".to_string()
    } else {
        trimmed.to_string()
    }
}

fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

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

/// 校验“纯文件名”：必须是单个跨平台安全的文件名字段，不能携带任何目录或设备语义。
fn validate_asset_child_name(name: &str) -> Result<(), String> {
    if name.is_empty()
        || name == "."
        || name == ".."
        || name.starts_with('.')
        || name.chars().next().is_some_and(char::is_whitespace)
        || name.ends_with('.')
        || name.ends_with(' ')
        || name.chars().count() > MAX_FILE_NAME_CHARS
        || name.chars().any(|ch| {
            ch.is_control() || matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
        })
    {
        return Err(INVALID_FILE_NAME_MESSAGE.to_string());
    }
    let base = name.split('.').next().unwrap_or(name).trim_end();
    if is_reserved_device_name(base) {
        return Err(INVALID_FILE_NAME_MESSAGE.to_string());
    }
    Ok(())
}

/// 校验前端传入的相对引用路径，仅接受 `assets/<安全的纯文件名>`，返回文件名部分。
fn parse_relative_asset_path(relative_path: &str) -> Result<&str, String> {
    let Some(name) = relative_path.strip_prefix("assets/") else {
        return Err(INVALID_RELATIVE_PATH_MESSAGE.to_string());
    };
    validate_asset_child_name(name).map_err(|_| INVALID_RELATIVE_PATH_MESSAGE.to_string())?;
    Ok(name)
}

/// 校验重命名的新文件名：必须是安全的纯文件名，并以受支持的图片扩展名结尾。
fn validate_new_asset_file_name(new_file_name: &str) -> Result<(), String> {
    validate_asset_child_name(new_file_name)
        .map_err(|_| format!("{INVALID_FILE_NAME_MESSAGE} {UNSUPPORTED_EXTENSION_MESSAGE}"))?;
    let Some((stem, extension)) = new_file_name.rsplit_once('.') else {
        return Err(UNSUPPORTED_EXTENSION_MESSAGE.to_string());
    };
    if stem.is_empty() || ImageKind::from_extension(extension).is_none() {
        return Err(UNSUPPORTED_EXTENSION_MESSAGE.to_string());
    }
    Ok(())
}

/// 在临时文件已完整写入并 `sync_all` 之后，用平台原子“无覆盖重命名”发布为最终文件名。
///
/// 重命名成功会消耗临时文件；任何失败都保持临时文件原样，由调用方统一清理。
fn publish_temp_with_noreplace_rename(
    assets_dir: &Path,
    temp_path: &Path,
    stem: &str,
    extension: &str,
    timestamp: u64,
    start_counter: u32,
) -> Result<String, String> {
    for counter in start_counter..MAX_NAME_ATTEMPTS {
        let file_name = format!("{stem}-{timestamp}-{counter}.{extension}");
        let final_path = assets_dir.join(&file_name);
        match noreplace::rename_noreplace(temp_path, &final_path) {
            Ok(()) => {
                fs_ops::sync_parent_directory(assets_dir);
                return Ok(file_name);
            }
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(err) => {
                return Err(format!(
                    "保存图片失败：当前文件系统无法以不覆盖的原子方式发布图片（{}）。",
                    fs_ops::describe_os_error(&err)
                ));
            }
        }
    }
    Err(format!(
        "保存图片失败：无法为“{stem}”生成不重复的文件名，请重试。"
    ))
}

/// 先把完整字节写入同目录隐藏临时文件并 `sync_all`，再原子发布为不存在的最终文件名。
///
/// - 首选 `hard_link(temp, final)`：在同一目录内原子创建新目录项，目标已存在时以
///   `AlreadyExists` 失败，递增计数重试，绝不覆盖；
/// - 硬链接不可用时改用 [`publish_temp_with_noreplace_rename`]（Windows `MoveFileExW` 不带
///   replace、Linux `renameat2(RENAME_NOREPLACE)`、macOS `renamex_np(RENAME_EXCL)`），同样是
///   原子“无覆盖”发布，绝不把字节直接写进最终文件名，也不会出现写了一半的最终文件；
/// - 没有可用的原子发布原语时返回明确的中文错误（并清理临时文件），绝不退回非原子的直接写入。
fn publish_asset_bytes_at(
    assets_dir: &Path,
    stem: &str,
    extension: &str,
    bytes: &[u8],
    timestamp: u64,
) -> Result<String, String> {
    let temp_path = fs_ops::create_synced_temp_file(assets_dir, bytes).map_err(|err| {
        format!(
            "保存图片失败：无法写入临时文件（{}）。",
            fs_ops::describe_os_error(&err)
        )
    })?;
    let mut counter = 0_u32;
    let result = loop {
        if counter >= MAX_NAME_ATTEMPTS {
            break Err(format!(
                "保存图片失败：无法为“{stem}”生成不重复的文件名，请重试。"
            ));
        }
        let file_name = format!("{stem}-{timestamp}-{counter}.{extension}");
        let final_path = assets_dir.join(&file_name);
        match fs::hard_link(&temp_path, &final_path) {
            Ok(()) => {
                let _ = fs::remove_file(&temp_path);
                fs_ops::sync_parent_directory(assets_dir);
                break Ok(file_name);
            }
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {
                counter += 1;
            }
            Err(_) => {
                // 硬链接不可用：临时文件已完整落盘，改用 OS 级原子无覆盖重命名发布。
                break publish_temp_with_noreplace_rename(
                    assets_dir, &temp_path, stem, extension, timestamp, counter,
                );
            }
        }
    };
    if result.is_err() {
        let _ = fs::remove_file(&temp_path);
    }
    result
}

fn publish_asset_bytes(
    assets_dir: &Path,
    stem: &str,
    extension: &str,
    bytes: &[u8],
) -> Result<String, String> {
    publish_asset_bytes_at(assets_dir, stem, extension, bytes, now_unix_ms())
}

/// 在已持有文档资源锁的前提下把图片写入真实 `assets/` 目录。
fn store_image_bytes(
    document_root: &Path,
    bytes: &[u8],
    kind: ImageKind,
    suggested_name: Option<&str>,
) -> Result<ImageAsset, String> {
    let assets_dir = resolve_assets_dir(document_root, true)?
        .ok_or_else(|| "无法创建图片资源文件夹 assets。".to_string())?;
    cleanup_stale_asset_temps(&assets_dir);
    let stem = sanitize_stem(suggested_name);
    let file_name = publish_asset_bytes(&assets_dir, &stem, kind.canonical_extension(), bytes)?;
    Ok(ImageAsset {
        relative_path: format!("{ASSETS_DIR_NAME}/{file_name}"),
        file_name,
        bytes: bytes.len() as u64,
        mime: kind.mime().to_string(),
    })
}

// ---------------------------------------------------------------------------
// 保存 / 导入 / 列表
// ---------------------------------------------------------------------------

/// 保存粘贴/上传的图片数据为文档同级的 `assets/<file>` 资源，不修改文档本身。
///
/// `data_base64` 可以是原始 Base64 或 `data:image/...;base64,...`；真实类型由魔数决定并据此
/// 选择规范扩展名。`suggested_name` 仅用于生成净化后的 ASCII 前缀。资源目录必须是文档目录内的
/// 真实文件夹（符号链接/重解析点会被拒绝）；文件在进程内按文档串行化并以原子无覆盖方式发布。
pub fn save_image_asset(
    document_path: &Path,
    data_base64: &str,
    suggested_name: Option<&str>,
) -> Result<ImageAsset, String> {
    let document_root = resolve_document_root(document_path)?;
    let (bytes, kind) = decode_image_base64(data_base64)?;
    path_lock::with_path_lock(&assets_lock_key(&document_root), || {
        store_image_bytes(&document_root, &bytes, kind, suggested_name)
    })
}

/// A document can refer to images outside assets/. Only embed ordinary raster
/// files below its directory, never a link to another location or a device.
pub fn read_export_image(document_path: &Path, relative_path: &str) -> Result<String, String> {
    let root = resolve_document_root(document_path)?;
    let (kind, bytes) = read_relative_image(&root, relative_path)?;
    Ok(format!(
        "data:{};base64,{}",
        kind.mime(),
        STANDARD.encode(bytes)
    ))
}

fn read_relative_image(root: &Path, relative_path: &str) -> Result<(ImageKind, Vec<u8>), String> {
    let (kind, canonical) = resolve_relative_image(root, relative_path)?;
    let bytes = read_source_image(&canonical)?;
    if inspect_image_bytes(&bytes)? != kind {
        return Err("图片内容与扩展名不匹配。".into());
    }
    Ok((kind, bytes))
}

fn resolve_relative_image(
    root: &Path,
    relative_path: &str,
) -> Result<(ImageKind, PathBuf), String> {
    let relative = relative_path.replace('\\', "/");
    let mut path = root.to_path_buf();
    if relative.contains(':') || relative.contains('\0') {
        return Err("图片路径无效。".into());
    }
    for component in Path::new(&relative).components() {
        match component {
            Component::CurDir => continue,
            Component::Normal(name) => path.push(name),
            _ => return Err("图片必须位于文档所在目录内。".into()),
        }
        let meta = fs::symlink_metadata(&path).map_err(|err| fs_ops::describe_os_error(&err))?;
        if meta.is_symlink() || !(meta.is_file() || meta.is_dir()) {
            return Err("无法嵌入链接或特殊文件。".into());
        }
    }
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or_default();
    let kind = ImageKind::from_extension(ext).ok_or("不支持此图片格式。")?;
    let canonical = fs::canonicalize(&path).map_err(|err| fs_ops::describe_os_error(&err))?;
    if !canonical_stays_at_expected_dir(root, &path, &canonical) {
        return Err("图片路径经过重定向。".into());
    }
    Ok((kind, canonical))
}

fn read_source_image(source_path: &Path) -> Result<Vec<u8>, String> {
    let raw = source_path.to_string_lossy();
    if raw.trim().is_empty() || raw.contains('\0') {
        return Err("导入图片失败：源文件路径为空或无效。".to_string());
    }
    let metadata = fs::metadata(source_path).map_err(|err| match err.kind() {
        io::ErrorKind::NotFound => format!(
            "找不到要导入的图片文件“{}”，它可能已被移动或删除。",
            source_path.display()
        ),
        _ => format!(
            "无法读取要导入的图片文件“{}”：{}。",
            source_path.display(),
            fs_ops::describe_os_error(&err)
        ),
    })?;
    if !metadata.is_file() {
        return Err(format!(
            "只能导入本地图片文件：“{}”不是普通文件。",
            source_path.display()
        ));
    }
    if metadata.len() > MAX_ASSET_BYTES as u64 {
        return Err(too_large_message(
            usize::try_from(metadata.len()).unwrap_or(usize::MAX),
        ));
    }
    let file = fs::File::open(source_path).map_err(|err| {
        format!(
            "无法读取要导入的图片文件“{}”：{}。",
            source_path.display(),
            fs_ops::describe_os_error(&err)
        )
    })?;
    // 元数据检查之后源文件仍可能被改写：最多读上限 +1 字节。
    let mut bytes = Vec::new();
    file.take(MAX_ASSET_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|err| {
            format!(
                "读取要导入的图片文件“{}”失败：{}。",
                source_path.display(),
                fs_ops::describe_os_error(&err)
            )
        })?;
    if bytes.len() > MAX_ASSET_BYTES {
        return Err(too_large_message(bytes.len()));
    }
    Ok(bytes)
}

/// 导入本地图片文件（例如系统拖放路径）到 `assets/`：限制大小、按魔数校验真实位图类型，
/// 使用源文件词干作为净化后的命名建议。返回的资源描述不会暴露源文件绝对路径。
///
/// 资源目录的真实性与进程内串行化规则同 [`save_image_asset`]。
pub fn import_image_asset_file(
    document_path: &Path,
    source_path: &Path,
) -> Result<ImageAsset, String> {
    let document_root = resolve_document_root(document_path)?;
    let bytes = read_source_image(source_path)?;
    let kind = inspect_image_bytes(&bytes)?;
    let suggested = source_path.file_name().and_then(|name| name.to_str());
    path_lock::with_path_lock(&assets_lock_key(&document_root), || {
        store_image_bytes(&document_root, &bytes, kind, suggested)
    })
}

fn list_image_assets_locked(document_root: &Path) -> Result<Vec<ImageAsset>, String> {
    let Some(assets_dir) = resolve_assets_dir(document_root, false)? else {
        return Ok(Vec::new());
    };
    cleanup_stale_asset_temps(&assets_dir);
    let entries = match fs::read_dir(&assets_dir) {
        Ok(entries) => entries,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(err) => {
            return Err(format!(
                "读取图片资源列表失败：{}。",
                fs_ops::describe_os_error(&err)
            ));
        }
    };
    let mut assets = Vec::new();
    for entry in entries.flatten() {
        let name_os = entry.file_name();
        let Some(file_name) = name_os.to_str() else {
            continue;
        };
        if validate_asset_child_name(file_name).is_err() {
            continue;
        }
        let Some(declared_kind) = ImageKind::from_file_name(file_name) else {
            continue;
        };
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if !file_type.is_file() {
            continue;
        }
        // MIME 与类型以实际内容魔数为准：非图片或扩展名与真实格式不一致的文件不列出。
        let Ok(Some(actual_kind)) = read_asset_kind(&entry.path()) else {
            continue;
        };
        if actual_kind != declared_kind {
            continue;
        }
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        assets.push(ImageAsset {
            relative_path: format!("{ASSETS_DIR_NAME}/{file_name}"),
            file_name: file_name.to_string(),
            bytes: metadata.len(),
            mime: actual_kind.mime().to_string(),
        });
    }
    assets.sort_by(|a, b| a.file_name.cmp(&b.file_name));
    Ok(assets)
}

/// 列出文档同级 `assets/` 中的图片资源，按文件名升序排列。
///
/// 资源目录不存在时返回空列表；资源目录是符号链接/重解析点或指向文档目录之外时返回中文错误。
/// 只包含直接存放的普通文件：文件名须为可管理的安全名称且带受支持的图片扩展名，文件内容魔数
/// 必须与扩展名一致；`mime` 始终由真实内容的魔数决定，不匹配或非图片文件会被跳过。
pub fn list_image_assets(document_path: &Path) -> Result<Vec<ImageAsset>, String> {
    let document_root = resolve_document_root(document_path)?;
    path_lock::with_path_lock(&assets_lock_key(&document_root), || {
        list_image_assets_locked(&document_root)
    })
}

// ---------------------------------------------------------------------------
// 重命名
// ---------------------------------------------------------------------------

fn same_directory_entry(first: &Path, second: &Path) -> bool {
    match (fs::canonicalize(first), fs::canonicalize(second)) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

/// 进程内单调递增序号，与进程号、纳秒时刻一起构成大小写改名用的唯一受保护中转文件名。
static NEXT_PRESERVED_RENAME_SEQUENCE: AtomicU64 = AtomicU64::new(0);

/// 构造仅大小写改名在自动回滚也失败时的错误与恢复提示。
///
/// 提示基于捕获到的旧文件名 `old_name`（已校验的安全纯文件名，且在进入大小写改名分支前已确认其
/// 扩展名与真实内容兼容）和真实 `ImageKind` 给出可恢复的目标名与兼容后缀：PNG → `.png`，
/// JPEG → `.jpg` 或 `.jpeg`，GIF → `.gif`，WebP → `.webp`，BMP → `.bmp`。
/// 输出只包含失败原因、回滚错误说明，以及用户必须处理的相关路径——受保护中转文件自身的路径；
/// 不包含文档路径、源路径或任何其它无关路径。
fn rollback_failure_message(
    old_name: &str,
    actual_kind: ImageKind,
    reason: &str,
    rollback_err: &io::Error,
    temp_path: &Path,
) -> String {
    format!(
        "重命名图片资源“{old_name}”失败：{reason}；且无法自动恢复原文件名（{}）。原文件内容仍完整保存在受保护的中转文件“{}”中（该文件不会被自动清理）。恢复方法：将该中转文件重命名为原文件名“{old_name}”，或其它使用 {} 后缀的普通文件名。",
        fs_ops::describe_os_error(rollback_err),
        temp_path.display(),
        actual_kind.allowed_extensions_hint(),
    )
}

/// 仅大小写改名（大小写不敏感文件系统上新旧名字指向同一目录项）：两步原子无覆盖改名。
///
/// 第一步用 `rename_noreplace` 把旧文件原子移入同目录唯一的隐藏受保护中转名
/// `.lullquill-keep-<pid>-<seq>-<nonce>.preserved`（原文件的旧 mtime 会随之保留，但该命名不属于
/// 可丢弃写临时文件的 `.lullquill-<数字>-<数字>-<数字>.tmp` 规则，不会被本模块的陈旧清理删除）。
/// 第二步再把中转名无覆盖改名为目标大小写；成功或回滚成功都会立即消耗该中转文件，不留残留。
///
/// 恢复策略：若第二步失败且自动回滚也失败，或进程在两步之间崩溃，原文件的唯一完整副本仍保存在
/// 这个受保护中转文件中——它不会被自动清理，也不会作为普通资源列出；错误信息会给出其完整路径，
/// 并按真实图片类型提示可恢复的旧文件名与兼容后缀（PNG → `.png`，JPEG → `.jpg` / `.jpeg`，
/// GIF → `.gif`，WebP → `.webp`，BMP → `.bmp`）。按提示把该文件重命名为原文件名或带兼容后缀的
/// 普通文件名即可完整恢复。
fn case_only_rename(
    assets_dir: &Path,
    old_path: &Path,
    old_name: &str,
    new_path: &Path,
    actual_kind: ImageKind,
) -> Result<(), String> {
    let pid = std::process::id();
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_nanos())
        .unwrap_or(0);
    let mut temp_path: Option<PathBuf> = None;
    for _ in 0..MAX_NAME_ATTEMPTS {
        let sequence = NEXT_PRESERVED_RENAME_SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let candidate = assets_dir.join(preserved_rename_file_name(pid, sequence, nonce));
        match noreplace::rename_noreplace(old_path, &candidate) {
            Ok(()) => {
                temp_path = Some(candidate);
                break;
            }
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(err) => {
                return Err(format!(
                    "重命名图片资源“{old_name}”失败：{}。",
                    fs_ops::describe_os_error(&err)
                ));
            }
        }
    }
    let Some(temp_path) = temp_path else {
        return Err(format!(
            "重命名图片资源“{old_name}”失败：无法生成唯一的受保护中转文件名。"
        ));
    };

    match noreplace::rename_noreplace(&temp_path, new_path) {
        Ok(()) => Ok(()),
        Err(err) => {
            let reason = if err.kind() == io::ErrorKind::AlreadyExists {
                "目标文件名已存在".to_string()
            } else {
                fs_ops::describe_os_error(&err)
            };
            match noreplace::rename_noreplace(&temp_path, old_path) {
                Ok(()) => Err(format!("重命名图片资源“{old_name}”失败：{reason}。")),
                Err(rollback_err) => Err(rollback_failure_message(
                    old_name,
                    actual_kind,
                    &reason,
                    &rollback_err,
                    &temp_path,
                )),
            }
        }
    }
}

fn rename_image_asset_locked(
    document_root: &Path,
    relative_path: &str,
    new_file_name: &str,
) -> Result<String, String> {
    let old_name = parse_relative_asset_path(relative_path)?;
    validate_new_asset_file_name(new_file_name)?;
    let Some(assets_dir) = resolve_assets_dir(document_root, false)? else {
        return Err(format!("找不到要重命名的图片资源“{relative_path}”。"));
    };
    let old_path = assets_dir.join(old_name);
    let metadata = match fs::symlink_metadata(&old_path) {
        Ok(metadata) => metadata,
        Err(err) if err.kind() == io::ErrorKind::NotFound => {
            return Err(format!("找不到要重命名的图片资源“{relative_path}”。"));
        }
        Err(err) => {
            return Err(format!(
                "无法读取图片资源“{relative_path}”：{}。",
                fs_ops::describe_os_error(&err)
            ));
        }
    };
    if !metadata.file_type().is_file() {
        return Err(format!(
            "只能重命名图片资源目录中的普通文件：“{relative_path}”。"
        ));
    }

    // 以旧文件真实内容的魔数为准，而不是扩展名或前端声明。
    let actual_kind = match read_asset_kind(&old_path) {
        Ok(Some(kind)) => kind,
        Ok(None) => {
            return Err(format!(
                "“{relative_path}”的内容不是受支持的图片（PNG、JPEG、GIF、WebP 或 BMP），无法重命名。"
            ));
        }
        Err(err) => {
            return Err(format!(
                "无法读取图片资源“{relative_path}”的内容：{}。",
                fs_ops::describe_os_error(&err)
            ));
        }
    };
    let requested_extension = file_extension(new_file_name).unwrap_or_default();
    if !actual_kind.accepts_extension(requested_extension) {
        return Err(format!(
            "新文件名“{new_file_name}”的扩展名与图片实际格式不兼容：该文件实际为 {}，只能使用 {} 扩展名。",
            actual_kind.mime(),
            actual_kind.allowed_extensions_hint()
        ));
    }
    if new_file_name == old_name {
        return Ok(format!("{ASSETS_DIR_NAME}/{new_file_name}"));
    }

    let new_path = assets_dir.join(new_file_name);
    let mut target_is_same_entry = false;
    match fs::symlink_metadata(&new_path) {
        Ok(_) => {
            // 目标已存在：只有大小写不敏感文件系统上的“仅大小写改名”才指向同一个目录项。
            if !same_directory_entry(&old_path, &new_path) {
                return Err(format!("无法重命名：目标文件名“{new_file_name}”已存在。"));
            }
            target_is_same_entry = true;
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => {}
        Err(err) => {
            return Err(format!(
                "无法检查目标文件名“{new_file_name}”：{}。",
                fs_ops::describe_os_error(&err)
            ));
        }
    }

    if target_is_same_entry {
        case_only_rename(&assets_dir, &old_path, old_name, &new_path, actual_kind)?;
    } else {
        // 进程内已串行化；OS 级原子无覆盖重命名再保证即使有外部进程抢先创建目标也绝不覆盖。
        match noreplace::rename_noreplace(&old_path, &new_path) {
            Ok(()) => {}
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {
                return Err(format!("无法重命名：目标文件名“{new_file_name}”已存在。"));
            }
            Err(err) => {
                return Err(format!(
                    "重命名图片资源“{old_name}”失败：{}。",
                    fs_ops::describe_os_error(&err)
                ));
            }
        }
    }
    fs_ops::sync_parent_directory(&assets_dir);
    Ok(format!("{ASSETS_DIR_NAME}/{new_file_name}"))
}

/// 重命名 `assets/` 中的一个图片资源，返回新的相对路径 `assets/<new_file_name>`。
///
/// - 同一文档的所有资源操作在进程内串行执行，并在锁内重新检查；实际改名使用 OS 级原子无覆盖
///   重命名，目标已存在（包括并发/外部刚创建的文件）时一律拒绝，绝不覆盖；
/// - 旧文件必须真实内容为受支持的位图，新文件名的扩展名必须与该真实格式兼容（JPEG 可用 `.jpg`
///   或 `.jpeg`），因此不能把 PNG 改名为 `.jpg`，也不能把文本文件改名为 `.png`；
/// - 仅当新旧路径在大小写不敏感文件系统上指向同一个目录项时，才按“受保护中转文件两步法”执行
///   纯大小写改名：中转文件 `.lullquill-keep-*.preserved` 承载唯一用户数据，不会被陈旧清理删除，
///   中途崩溃或回滚失败时按错误提示把它重命名为旧文件名或带真实类型兼容后缀的普通文件名即可恢复。
pub fn rename_image_asset(
    document_path: &Path,
    relative_path: &str,
    new_file_name: &str,
) -> Result<String, String> {
    let document_root = resolve_document_root(document_path)?;
    path_lock::with_path_lock(&assets_lock_key(&document_root), || {
        rename_image_asset_locked(&document_root, relative_path, new_file_name)
    })
}

// ---------------------------------------------------------------------------
// 回收站
// ---------------------------------------------------------------------------

struct TrashTarget {
    relative: String,
    name: String,
    identity: String,
    source: PathBuf,
}

struct MovedAsset {
    relative: String,
    source: PathBuf,
    destination: PathBuf,
}

/// 独占创建本次回收站批次目录 `<trash_assets>/<unix_ms>`，并在创建后再次确认它是文档根目录内的真实目录。
fn create_trash_batch_dir(
    document_root: &Path,
    trash_assets_dir: &Path,
    base_timestamp_ms: u64,
) -> Result<PathBuf, String> {
    for offset in 0..MAX_TRASH_DIR_ATTEMPTS {
        let candidate = trash_assets_dir.join(base_timestamp_ms.saturating_add(offset).to_string());
        match fs::create_dir(&candidate) {
            Ok(()) => {
                return match validate_real_dir(document_root, &candidate, "回收站批次目录")?
                {
                    Some(canonical) => Ok(canonical),
                    None => Err("无法创建回收站批次目录：创建后未找到该文件夹。".to_string()),
                };
            }
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(err) => {
                return Err(format!(
                    "无法创建回收站目录：{}。",
                    fs_ops::describe_os_error(&err)
                ));
            }
        }
    }
    Err("无法在回收站中创建唯一的批次目录，请稍后重试。".to_string())
}

/// 回滚已移入回收站的文件：重新校验资源目录与回收站各级目录仍为真实目录，再用原子无覆盖重命名
/// 把文件移回原位。若源位置已被新文件占用（或目录校验失败），该文件保持不动并计入返回的未恢复列表，
/// 绝不覆盖新文件。返回未能移回原位的相对路径。
fn rollback_moved_files(
    document_root: &Path,
    assets_dir: &Path,
    batch_dir: &Path,
    moved: &[MovedAsset],
) -> Vec<String> {
    let trash_dir = document_root.join(TRASH_DIR_NAME);
    let trash_assets_dir = trash_dir.join(ASSETS_DIR_NAME);
    let dirs_valid = |label: &str, path: &Path| -> bool {
        matches!(validate_real_dir(document_root, path, label), Ok(Some(_)))
    };
    if !dirs_valid("图片资源目录 assets", assets_dir)
        || !dirs_valid("回收站目录 .lullquill-trash", &trash_dir)
        || !dirs_valid("回收站资源目录 .lullquill-trash/assets", &trash_assets_dir)
        || !dirs_valid("回收站批次目录", batch_dir)
    {
        return moved.iter().map(|asset| asset.relative.clone()).collect();
    }

    let mut not_restored = Vec::new();
    for asset in moved.iter().rev() {
        match noreplace::rename_noreplace(&asset.destination, &asset.source) {
            Ok(()) => {}
            // 包括目标（源位置）已被新文件占用导致的 AlreadyExists：绝不覆盖，留给用户手动处理。
            Err(_) => not_restored.push(asset.relative.clone()),
        }
    }
    not_restored
}

/// 把指定资源移入可恢复回收站 `文档目录/.lullquill-trash/assets/<unix_ms>/<filename>`，返回实际移动的
/// 相对路径列表（按请求顺序、去重）。
///
/// - 空列表直接返回空，不创建任何目录；
/// - 同一文档的资源操作在进程内串行执行；
/// - 先完整校验所有相对路径与源文件（必须是真实 `assets/` 目录下存在且为普通文件的直接子项），
///   任何一项不合法都不会移动任何文件；
/// - 回收站 `.lullquill-trash/`、`.lullquill-trash/assets/` 必须是文档根目录内的真实文件夹，
///   校验时发现任何一级是符号链接/重解析点或偏离到外部都会在创建/移动前被拒绝；大小写变体按
///   规范化后的实际路径使用；
/// - 批次目录以 Unix 毫秒时间戳命名，通过 `create_dir` 独占创建，同一毫秒内重复调用自动顺延到
///   下一个可用毫秒值，因此不会与已有回收站内容冲突；
/// - 移动使用原子无覆盖重命名；中途失败会重新校验目录并尽力逆序把已移动的文件移回原位（尽力
///   做到全有或全无），回滚同样不覆盖任何在源位置新出现的文件；若回滚失败，错误信息会列出仍留在
///   回收站的文件与目录，由用户手动恢复。
pub fn trash_image_assets(
    document_path: &Path,
    relative_paths: &[String],
) -> Result<Vec<String>, String> {
    trash_image_assets_at(document_path, relative_paths, now_unix_ms())
}

fn trash_image_assets_at(
    document_path: &Path,
    relative_paths: &[String],
    base_timestamp_ms: u64,
) -> Result<Vec<String>, String> {
    if relative_paths.is_empty() {
        return Ok(Vec::new());
    }
    let document_root = resolve_document_root(document_path)?;
    path_lock::with_path_lock(&assets_lock_key(&document_root), || {
        trash_image_assets_locked(&document_root, relative_paths, base_timestamp_ms)
    })
}

fn trash_image_assets_locked(
    document_root: &Path,
    relative_paths: &[String],
    base_timestamp_ms: u64,
) -> Result<Vec<String>, String> {
    // 先校验纯名称（不访问文件系统），非法相对路径在任何目录操作之前拒绝。
    let mut planned_names: Vec<(&str, String)> = Vec::with_capacity(relative_paths.len());
    for raw in relative_paths {
        let name = parse_relative_asset_path(raw)?;
        planned_names.push((name, format!("{ASSETS_DIR_NAME}/{name}")));
    }

    let Some(assets_dir) = resolve_assets_dir(document_root, false)? else {
        return Err(format!(
            "找不到要移到回收站的图片资源“{}”。",
            planned_names[0].1
        ));
    };

    // 第一阶段：只读校验，不产生任何副作用。
    let mut targets: Vec<TrashTarget> = Vec::new();
    for (name, relative) in planned_names {
        let source = assets_dir.join(name);
        let metadata = match fs::symlink_metadata(&source) {
            Ok(metadata) => metadata,
            Err(err) if err.kind() == io::ErrorKind::NotFound => {
                return Err(format!("找不到要移到回收站的图片资源“{relative}”。"));
            }
            Err(err) => {
                return Err(format!(
                    "无法读取图片资源“{relative}”：{}。",
                    fs_ops::describe_os_error(&err)
                ));
            }
        };
        if !metadata.file_type().is_file() {
            return Err(format!(
                "只能将资源目录中的普通文件移到回收站：“{relative}”。"
            ));
        }
        // 以规范化路径作为身份键去重：同一文件被重复列出只移动一次，大小写不敏感文件系统上
        // 的不同写法也视为同一文件。
        let identity = fs::canonicalize(&source)
            .map(|path| path.to_string_lossy().into_owned())
            .unwrap_or_else(|_| relative.clone());
        if targets.iter().any(|existing| existing.identity == identity) {
            continue;
        }
        targets.push(TrashTarget {
            relative,
            name: name.to_string(),
            identity,
            source,
        });
    }

    // 第二阶段：校验并按需创建真实的回收站目录，然后独占创建本次批次目录。
    let trash_assets_dir = ensure_trash_assets_dir(document_root)?;
    let batch_dir = create_trash_batch_dir(document_root, &trash_assets_dir, base_timestamp_ms)?;

    // 第三阶段：逐个以原子无覆盖重命名移入回收站；任一失败则逆序回滚已移动的文件。
    let mut moved: Vec<MovedAsset> = Vec::new();
    for target in &targets {
        let destination = batch_dir.join(&target.name);
        match noreplace::rename_noreplace(&target.source, &destination) {
            Ok(()) => moved.push(MovedAsset {
                relative: target.relative.clone(),
                source: target.source.clone(),
                destination,
            }),
            Err(err) => {
                let not_restored =
                    rollback_moved_files(document_root, &assets_dir, &batch_dir, &moved);
                let _ = fs::remove_dir(&batch_dir);
                let primary = format!(
                    "将图片资源“{}”移到回收站失败：{}。",
                    target.relative,
                    fs_ops::describe_os_error(&err)
                );
                if not_restored.is_empty() {
                    // 全部已回滚：尽力清理本次创建的空白回收站目录（仅在为空时成功，不影响其它批次）。
                    let trash_dir = document_root.join(TRASH_DIR_NAME);
                    let _ = fs::remove_dir(&trash_assets_dir);
                    let _ = fs::remove_dir(&trash_dir);
                    return Err(format!("{primary}已撤销本次其它移动，资源保持原样。"));
                }
                return Err(format!(
                    "{primary}以下文件未能移回原位：{}，它们仍在回收站目录“{}”中，请手动恢复。",
                    not_restored.join("、"),
                    batch_dir.display()
                ));
            }
        }
    }
    fs_ops::sync_parent_directory(&assets_dir);
    Ok(targets.into_iter().map(|target| target.relative).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;
    use std::sync::atomic::{AtomicU64, Ordering};

    static NEXT_ID: AtomicU64 = AtomicU64::new(0);

    struct TempDir {
        path: PathBuf,
    }

    impl TempDir {
        fn new(tag: &str) -> Self {
            let id = NEXT_ID.fetch_add(1, Ordering::SeqCst);
            let path = std::env::temp_dir().join(format!(
                "lullquill-assets-test-{}-{tag}-{id}",
                std::process::id()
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

    const PNG_BYTES: &[u8] = &[
        0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, b'I', b'H', b'D',
        b'R', 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x00, 0x08, 0x06, 0x00, 0x00, 0x00,
    ];

    fn jpeg_bytes() -> Vec<u8> {
        let mut bytes = vec![
            0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, b'J', b'F', b'I', b'F', 0x00,
        ];
        bytes.extend_from_slice(b"exif-payload-\x00\x01\x02");
        bytes.extend_from_slice(&[0xFF, 0xD9]);
        bytes
    }

    fn gif_bytes() -> Vec<u8> {
        let mut bytes = b"GIF89a".to_vec();
        bytes.extend_from_slice(&[0x02, 0x00, 0x02, 0x00, 0x80, 0x00, 0x00, 0xFF, 0xFF, 0xFF]);
        bytes.extend_from_slice(&[0x00, 0x00, 0x00, 0x3B]);
        bytes
    }

    fn webp_bytes() -> Vec<u8> {
        let mut bytes = b"RIFF".to_vec();
        bytes.extend_from_slice(&24_u32.to_le_bytes());
        bytes.extend_from_slice(b"WEBP");
        bytes.extend_from_slice(b"VP8L");
        bytes.extend_from_slice(&[0x2F, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
        bytes
    }

    fn bmp_bytes() -> Vec<u8> {
        let mut bytes = b"BM".to_vec();
        bytes.extend_from_slice(&70_u32.to_le_bytes()); // 文件大小（示意）
        bytes.extend_from_slice(&[0, 0, 0, 0]); // 保留字段
        bytes.extend_from_slice(&54_u32.to_le_bytes()); // 像素数据偏移
        bytes.extend_from_slice(&40_u32.to_le_bytes()); // BITMAPINFOHEADER
        bytes.extend_from_slice(&[0_u8; 32]);
        bytes
    }

    fn doc_path(dir: &TempDir) -> PathBuf {
        dir.join("笔记.md")
    }

    fn encode(bytes: &[u8]) -> String {
        STANDARD.encode(bytes)
    }

    #[test]
    fn export_image_only_embeds_document_local_rasters() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("笔记");
        fs::create_dir_all(root.join("图片")).unwrap();
        let doc = root.join("草稿.md");
        let png = root.join("图片/图 1.PNG");
        fs::write(&png, PNG_BYTES).unwrap();
        assert_eq!(
            read_export_image(&doc, "./图片/图 1.PNG").unwrap(),
            format!("data:image/png;base64,{}", encode(PNG_BYTES))
        );
        fs::write(root.join("fake.png"), b"<svg />").unwrap();
        fs::write(dir.path().join("outside.png"), PNG_BYTES).unwrap();
        for path in [
            "fake.png",
            "../outside.png",
            r"..\outside.png",
            "file:///图.png",
            "/图.png",
        ] {
            assert!(read_export_image(&doc, path).is_err());
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(dir.path(), root.join("link")).unwrap();
            assert!(read_export_image(&doc, "link/outside.png").is_err());
        }
    }

    fn asset_path(dir: &TempDir, relative_path: &str) -> PathBuf {
        let name = relative_path
            .strip_prefix("assets/")
            .expect("相对路径应以 assets/ 开头");
        dir.path.join("assets").join(name)
    }

    fn entry_names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    fn assert_no_temp_files(dir: &Path) {
        let leftovers: Vec<String> = entry_names(dir)
            .into_iter()
            .filter(|name| name.starts_with(".lullquill-") || name.ends_with(".tmp"))
            .collect();
        assert!(leftovers.is_empty(), "不应残留临时文件：{leftovers:?}");
    }

    /// 断言文件名形如 `{stem}-{digits}-{digits}.{ext}`，返回去掉前后缀后的时间戳与计数。
    fn assert_generated_name(file_name: &str, stem: &str, extension: &str) -> (u64, u32) {
        let core = file_name
            .strip_prefix(stem)
            .and_then(|rest| rest.strip_prefix('-'))
            .and_then(|rest| rest.strip_suffix(extension))
            .and_then(|rest| rest.strip_suffix('.'))
            .unwrap_or_else(|| panic!("文件名“{file_name}”不符合 {stem}-<ts>-<n>.{extension}"));
        let (timestamp, counter) = core
            .split_once('-')
            .unwrap_or_else(|| panic!("文件名“{file_name}”缺少时间戳与计数"));
        assert!(
            !timestamp.is_empty() && timestamp.bytes().all(|b| b.is_ascii_digit()),
            "时间戳应为十进制数字：{file_name}"
        );
        assert!(
            !counter.is_empty() && counter.bytes().all(|b| b.is_ascii_digit()),
            "计数应为十进制数字：{file_name}"
        );
        (timestamp.parse().unwrap(), counter.parse().unwrap())
    }

    // ---------- 契约与魔数 ----------

    #[test]
    fn image_asset_serializes_camel_case_fields() {
        let asset = ImageAsset {
            relative_path: "assets/photo-1700000000000-0.png".to_string(),
            file_name: "photo-1700000000000-0.png".to_string(),
            bytes: 1234,
            mime: "image/png".to_string(),
        };
        assert_eq!(
            serde_json::to_value(&asset).unwrap(),
            serde_json::json!({
                "relativePath": "assets/photo-1700000000000-0.png",
                "fileName": "photo-1700000000000-0.png",
                "bytes": 1234,
                "mime": "image/png"
            })
        );
    }

    #[test]
    fn detects_supported_raster_formats_by_magic_bytes() {
        assert_eq!(detect_image_kind(PNG_BYTES), Some(ImageKind::Png));
        assert_eq!(detect_image_kind(&jpeg_bytes()), Some(ImageKind::Jpeg));
        assert_eq!(detect_image_kind(&gif_bytes()), Some(ImageKind::Gif));
        assert_eq!(detect_image_kind(&webp_bytes()), Some(ImageKind::Webp));
        assert_eq!(detect_image_kind(&bmp_bytes()), Some(ImageKind::Bmp));

        // 最小可行前缀 / 不同合法变体。
        assert_eq!(detect_image_kind(&PNG_BYTES[..8]), Some(ImageKind::Png));
        assert_eq!(
            detect_image_kind(&[0xFF, 0xD8, 0xFF]),
            Some(ImageKind::Jpeg)
        );
        assert_eq!(detect_image_kind(b"GIF87a......"), Some(ImageKind::Gif));
        let mut minimal_webp = b"RIFF".to_vec();
        minimal_webp.extend_from_slice(&[0, 0, 0, 0]);
        minimal_webp.extend_from_slice(b"WEBP");
        assert_eq!(detect_image_kind(&minimal_webp), Some(ImageKind::Webp));
        // OS/2 BITMAPCOREHEADER（12）与 V5（124）同样是合法 BMP。
        let mut core_bmp = b"BM".to_vec();
        core_bmp.extend_from_slice(&[0; 12]);
        core_bmp.extend_from_slice(&12_u32.to_le_bytes());
        assert_eq!(detect_image_kind(&core_bmp), Some(ImageKind::Bmp));

        assert_eq!(ImageKind::Png.mime(), "image/png");
        assert_eq!(ImageKind::Jpeg.mime(), "image/jpeg");
        assert_eq!(ImageKind::Gif.mime(), "image/gif");
        assert_eq!(ImageKind::Webp.mime(), "image/webp");
        assert_eq!(ImageKind::Bmp.mime(), "image/bmp");
        assert_eq!(ImageKind::Jpeg.canonical_extension(), "jpg");
        assert_eq!(ImageKind::from_extension("JPEG"), Some(ImageKind::Jpeg));
        assert_eq!(ImageKind::from_extension("JpG"), Some(ImageKind::Jpeg));
        assert_eq!(ImageKind::from_extension("svg"), None);
        assert_eq!(ImageKind::from_file_name("a.tar.gz"), None);
        assert_eq!(ImageKind::from_file_name("noext"), None);
    }

    #[test]
    fn rejects_svg_html_unknown_empty_and_truncated_signatures() {
        let svg = b"<svg xmlns=\"http://www.w3.org/2000/svg\"><script>alert(1)</script></svg>";
        let html = b"<!DOCTYPE html><html><body><img src=x onerror=alert(1)></body></html>";
        let xhtml = b"<?xml version=\"1.0\"?><svg></svg>";
        for bytes in [
            &b""[..],
            svg,
            html,
            xhtml,
            b"plain text",
            b"\x89PNG\r\n",
            &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A],
            &[0xFF, 0xD8],
            &[0xFF, 0xD8, 0x00],
            b"GIF88a......",
            b"GIF89",
            b"RIFF\x00\x00\x00\x00WAVEfmt ",
            b"RIFF\x00\x00\x00\x00WEB",
            b"BMW is a car brand",
            b"BM\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00",
        ] {
            assert_eq!(detect_image_kind(bytes), None, "不应识别：{bytes:?}");
        }
        // BMP 魔数之外还要求已知的 DIB 头长度。
        let mut fake_bmp = b"BM".to_vec();
        fake_bmp.extend_from_slice(&[0; 12]);
        fake_bmp.extend_from_slice(&41_u32.to_le_bytes());
        assert_eq!(detect_image_kind(&fake_bmp), None);
    }

    #[test]
    fn decodes_raw_base64_and_data_url_for_every_supported_type() {
        let cases: Vec<(Vec<u8>, ImageKind)> = vec![
            (PNG_BYTES.to_vec(), ImageKind::Png),
            (jpeg_bytes(), ImageKind::Jpeg),
            (gif_bytes(), ImageKind::Gif),
            (webp_bytes(), ImageKind::Webp),
            (bmp_bytes(), ImageKind::Bmp),
        ];
        for (bytes, kind) in &cases {
            let raw = encode(bytes);
            let (decoded, detected) = decode_image_base64(&raw).unwrap();
            assert_eq!(&decoded, bytes);
            assert_eq!(detected, *kind);

            let data_url = format!("data:{};base64,{raw}", kind.mime());
            let (decoded, detected) = decode_image_base64(&data_url).unwrap();
            assert_eq!(&decoded, bytes);
            assert_eq!(detected, *kind);
        }

        // 前缀大小写、声明类型与真实内容不一致、payload 内换行/空白：都按魔数判定真实类型。
        let png = encode(PNG_BYTES);
        let mislabeled = format!("DATA:application/octet-stream;BASE64,{png}");
        assert_eq!(decode_image_base64(&mislabeled).unwrap().1, ImageKind::Png);
        let wrapped: String = png
            .as_bytes()
            .chunks(8)
            .map(|chunk| format!("{}\r\n", std::str::from_utf8(chunk).unwrap()))
            .collect();
        assert_eq!(
            decode_image_base64(&wrapped).unwrap(),
            (PNG_BYTES.to_vec(), ImageKind::Png)
        );
        assert_eq!(
            decode_image_base64(&format!("  \n {png}\t ")).unwrap(),
            (PNG_BYTES.to_vec(), ImageKind::Png)
        );
    }

    #[test]
    fn decode_rejects_bad_data_with_chinese_errors() {
        for empty in [
            "",
            "   \n\t ",
            "data:image/png;base64,",
            "data:image/png;base64, \r\n",
        ] {
            let err = decode_image_base64(empty).unwrap_err();
            assert!(err.contains("为空"), "输入 {empty:?} 实际错误：{err}");
        }
        for bad in ["not base64!!!", "★★★★", "data:image/png;base64,@@@"] {
            let err = decode_image_base64(bad).unwrap_err();
            assert!(err.contains("Base64"), "输入 {bad:?} 实际错误：{err}");
        }
        for bad_url in [
            "data:image/png;base64",
            "data:image/png,hello",
            "data:image/png;charset=utf-8,AAAA",
        ] {
            let err = decode_image_base64(bad_url).unwrap_err();
            assert!(err.contains("格式无效"), "输入 {bad_url:?} 实际错误：{err}");
        }

        let svg = b"<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>";
        let html = b"<!doctype html><script>alert(1)</script>";
        for rejected in [
            encode(svg),
            encode(html),
            encode(b"random bytes that are not an image"),
            encode(&[0xFF, 0xD8]),
            format!("data:image/svg+xml;base64,{}", encode(svg)),
            format!("data:text/html;base64,{}", encode(html)),
        ] {
            let err = decode_image_base64(&rejected).unwrap_err();
            assert!(err.contains("不支持"), "实际错误：{err}");
        }
    }

    #[test]
    fn size_limit_is_twenty_mib_on_decoded_bytes() {
        assert_eq!(MAX_ASSET_BYTES, 20 * 1024 * 1024);
        assert_eq!(MAX_ASSET_MB, 20);

        let mut exact = vec![0_u8; MAX_ASSET_BYTES];
        exact[..PNG_BYTES.len()].copy_from_slice(PNG_BYTES);
        assert_eq!(inspect_image_bytes(&exact).unwrap(), ImageKind::Png);

        let oversize = vec![0_u8; MAX_ASSET_BYTES + 1];
        let err = inspect_image_bytes(&oversize).unwrap_err();
        assert!(
            err.contains("过大") && err.contains("20"),
            "实际错误：{err}"
        );
        assert!(oversize.len() > MAX_ASSET_BYTES);

        let err = inspect_image_bytes(&[]).unwrap_err();
        assert!(err.contains("为空"), "实际错误：{err}");

        // Base64 文本长度上限与 20 MiB 二进制对应：更长的一定解码超限。
        assert_eq!(
            max_base64_len(MAX_ASSET_BYTES),
            4 * MAX_ASSET_BYTES.div_ceil(3)
        );
        assert!(max_base64_len(3) == 4 && max_base64_len(4) == 8);
    }

    // ---------- 命名 ----------

    #[test]
    fn sanitize_stem_keeps_only_safe_ascii_and_falls_back_to_image() {
        assert_eq!(sanitize_stem(None), "image");
        assert_eq!(sanitize_stem(Some("")), "image");
        assert_eq!(sanitize_stem(Some("   ")), "image");
        assert_eq!(
            sanitize_stem(Some("照片.png")),
            "image",
            "非 ASCII 回退为 image"
        );
        assert_eq!(sanitize_stem(Some("我的 图片!!.jpeg")), "image");
        assert_eq!(sanitize_stem(Some("!!!###")), "image");
        assert_eq!(sanitize_stem(Some("...")), "image");
        assert_eq!(sanitize_stem(Some(r"C:\folder\")), "image");

        assert_eq!(sanitize_stem(Some("photo.png")), "photo");
        assert_eq!(sanitize_stem(Some("My Photo (1).JPEG")), "My-Photo-1");
        assert_eq!(
            sanitize_stem(Some("already_safe-name_09.png")),
            "already_safe-name_09"
        );
        assert_eq!(sanitize_stem(Some("../../evil/photo.png")), "photo");
        assert_eq!(sanitize_stem(Some(r"C:\Users\me\PIC_2024.PNG")), "PIC_2024");
        assert_eq!(sanitize_stem(Some("café-latte.png")), "caf-latte");
        assert_eq!(sanitize_stem(Some("a...b.png")), "a-b");

        let long_ascii = "A".repeat(500);
        let stem = sanitize_stem(Some(&long_ascii));
        assert!(stem.len() <= MAX_STEM_CHARS && !stem.is_empty());
        assert!(stem
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-'));
        let long_unicode = "图".repeat(500);
        assert_eq!(sanitize_stem(Some(&long_unicode)), "image");
    }

    // ---------- 保存 ----------

    #[test]
    fn save_image_asset_writes_canonical_asset_and_never_touches_document() {
        let dir = TempDir::new("save-basic");
        let doc = doc_path(&dir);
        fs::write(&doc, "# 原始文档\n\n不得改动。\n").unwrap();

        let data_url = format!("data:image/png;base64,{}", encode(PNG_BYTES));
        let asset = save_image_asset(&doc, &data_url, Some("我的 图片!!.png")).unwrap();

        assert_eq!(asset.mime, "image/png");
        assert_eq!(asset.bytes, PNG_BYTES.len() as u64);
        assert!(
            asset.relative_path.starts_with("assets/image-"),
            "实际：{}",
            asset.relative_path
        );
        assert_eq!(asset.relative_path, format!("assets/{}", asset.file_name));
        assert!(!asset.relative_path.contains('\\'));
        let (timestamp, counter) = assert_generated_name(&asset.file_name, "image", "png");
        assert!(timestamp > 0 && counter == 0);

        assert_eq!(
            fs::read(asset_path(&dir, &asset.relative_path)).unwrap(),
            PNG_BYTES
        );
        assert_eq!(
            fs::read_to_string(&doc).unwrap(),
            "# 原始文档\n\n不得改动。\n",
            "保存图片不得修改文档"
        );
        assert_eq!(
            entry_names(&dir.path),
            vec!["assets".to_string(), "笔记.md".to_string()]
        );
        assert_no_temp_files(&dir.path.join("assets"));
    }

    #[test]
    fn save_image_asset_uses_magic_for_extension_and_mime_for_all_types() {
        let dir = TempDir::new("save-kinds");
        let doc = doc_path(&dir);
        let cases: Vec<(Vec<u8>, &str, &str, &str)> = vec![
            (PNG_BYTES.to_vec(), "pngpic", "png", "image/png"),
            (jpeg_bytes(), "jpgpic.jpeg", "jpg", "image/jpeg"),
            (gif_bytes(), "gifpic.GIF", "gif", "image/gif"),
            (webp_bytes(), "webppic.webp", "webp", "image/webp"),
            (bmp_bytes(), "bmppic.bmp", "bmp", "image/bmp"),
        ];
        for (bytes, suggested, ext, mime) in &cases {
            // 混合使用原始 Base64 与 Data URL。
            let payload = if *ext == "gif" {
                format!("data:image/gif;base64,{}", encode(bytes))
            } else {
                encode(bytes)
            };
            let asset = save_image_asset(&doc, &payload, Some(suggested)).unwrap();
            assert_eq!(asset.mime, *mime);
            assert_eq!(asset.bytes, bytes.len() as u64);
            let expected_stem = suggested.split('.').next().unwrap();
            let (_, counter) = assert_generated_name(&asset.file_name, expected_stem, ext);
            assert_eq!(counter, 0);
            assert!(asset.file_name.ends_with(&format!(".{ext}")));
            assert_eq!(
                fs::read(asset_path(&dir, &asset.relative_path)).unwrap(),
                *bytes
            );
        }
        // JPEG 的 .jpeg 建议名被规范为 .jpg，且仍排在同前缀、同毫秒时间戳的候选序号 0。
        let names = entry_names(&dir.path.join("assets"));
        assert!(
            names
                .iter()
                .any(|name| name.starts_with("jpgpic-") && name.ends_with(".jpg")),
            "应存在 .jpg 规范扩展名的 JPEG 资源：{names:?}"
        );
        assert!(!names.iter().any(|name| name.ends_with(".jpeg")));
        assert_no_temp_files(&dir.path.join("assets"));
    }

    #[test]
    fn save_image_asset_ignores_directories_in_suggested_name_and_falls_back_for_non_ascii() {
        let dir = TempDir::new("save-suggested");
        let doc = doc_path(&dir);

        let first = save_image_asset(&doc, &encode(PNG_BYTES), None).unwrap();
        assert_generated_name(&first.file_name, "image", "png");
        let second = save_image_asset(&doc, &encode(PNG_BYTES), Some("报告截图.png")).unwrap();
        assert_generated_name(&second.file_name, "image", "png");
        assert_ne!(first.file_name, second.file_name);

        let third = save_image_asset(
            &doc,
            &encode(PNG_BYTES),
            Some(r"C:\fake\dir\evil\photo.png"),
        )
        .unwrap();
        assert_generated_name(&third.file_name, "photo", "png");
        // 建议名里的目录成分不会生效：文档目录下只有 assets 文件夹与生成的文件。
        assert_eq!(entry_names(&dir.path), vec!["assets".to_string()]);
        assert_eq!(entry_names(&dir.path.join("assets")).len(), 3);
        assert!(!dir.path.join("evil").exists());
    }

    #[test]
    fn repeated_saves_never_overwrite_and_get_distinct_names() {
        let dir = TempDir::new("save-unique");
        let doc = doc_path(&dir);
        let mut names = BTreeSet::new();
        for _ in 0..8 {
            let asset = save_image_asset(&doc, &encode(&jpeg_bytes()), Some("same")).unwrap();
            assert!(
                names.insert(asset.file_name.clone()),
                "文件名不应重复：{}",
                asset.file_name
            );
            assert_eq!(
                fs::read(asset_path(&dir, &asset.relative_path)).unwrap(),
                jpeg_bytes()
            );
        }
        assert_eq!(names.len(), 8);
        assert_eq!(entry_names(&dir.path.join("assets")).len(), 8);
        assert_no_temp_files(&dir.path.join("assets"));
    }

    #[test]
    fn fixed_timestamp_collisions_increment_counter_without_overwriting() {
        let dir = TempDir::new("collision");
        let assets = dir.path.join("assets");
        fs::create_dir_all(&assets).unwrap();
        let timestamp = 1_700_000_000_000_u64;
        let existing = assets.join(format!("fixed-{timestamp}-0.png"));
        fs::write(&existing, b"original-existing-file").unwrap();

        let first = publish_asset_bytes_at(&assets, "fixed", "png", PNG_BYTES, timestamp).unwrap();
        assert_eq!(first, format!("fixed-{timestamp}-1.png"));
        let second =
            publish_asset_bytes_at(&assets, "fixed", "png", &jpeg_bytes(), timestamp).unwrap();
        assert_eq!(second, format!("fixed-{timestamp}-2.png"));
        assert_eq!(fs::read(&existing).unwrap(), b"original-existing-file");
        assert_eq!(fs::read(assets.join(&first)).unwrap(), PNG_BYTES);
        assert_eq!(fs::read(assets.join(&second)).unwrap(), jpeg_bytes());
        assert_eq!(
            entry_names(&assets),
            vec![
                format!("fixed-{timestamp}-0.png"),
                format!("fixed-{timestamp}-1.png"),
                format!("fixed-{timestamp}-2.png")
            ]
        );
        assert_no_temp_files(&assets);
    }

    #[test]
    fn platform_noreplace_fallback_publishes_synced_temp_without_overwrite() {
        let dir = TempDir::new("noreplace-fallback");
        let assets = dir.path.join("assets");
        fs::create_dir_all(&assets).unwrap();
        let timestamp = 42_u64;
        let existing = assets.join("pic-42-0.png");
        fs::write(&existing, b"keep-me").unwrap();

        // 模拟硬链接不可用时的回退路径：发布对象必须是已经完整写入并 sync_all 的隐藏临时文件，
        // 通过 OS 原子无覆盖重命名发布，绝不直接往最终文件名里写字节。
        let temp1 = fs_ops::create_synced_temp_file(&assets, PNG_BYTES).unwrap();
        let first = publish_temp_with_noreplace_rename(&assets, &temp1, "pic", "png", timestamp, 0)
            .unwrap();
        assert_eq!(first, "pic-42-1.png");
        assert!(!temp1.exists(), "原子重命名成功后临时文件应已被移走");

        let temp2 = fs_ops::create_synced_temp_file(&assets, &jpeg_bytes()).unwrap();
        let second =
            publish_temp_with_noreplace_rename(&assets, &temp2, "pic", "png", timestamp, 0)
                .unwrap();
        assert_eq!(second, "pic-42-2.png");
        assert!(!temp2.exists());

        // 预先存在的 0 号文件与之后发布的两个文件内容都完整且互不覆盖。
        assert_eq!(fs::read(&existing).unwrap(), b"keep-me");
        assert_eq!(fs::read(assets.join(&first)).unwrap(), PNG_BYTES);
        assert_eq!(fs::read(assets.join(&second)).unwrap(), jpeg_bytes());
        assert_eq!(
            entry_names(&assets),
            vec![
                format!("pic-{timestamp}-0.png"),
                format!("pic-{timestamp}-1.png"),
                format!("pic-{timestamp}-2.png")
            ]
        );
        assert_no_temp_files(&assets);
    }

    #[test]
    fn failed_noreplace_publish_keeps_existing_files_and_creates_nothing() {
        let dir = TempDir::new("noreplace-failure");
        let assets = dir.path.join("assets");
        fs::create_dir_all(&assets).unwrap();
        let timestamp = 77_u64;
        // 临时文件不存在：原子无覆盖重命名失败，不能留下任何最终文件。
        let missing_temp = assets.join(".lullquill-missing.tmp");
        let err = publish_temp_with_noreplace_rename(
            &assets,
            &missing_temp,
            "ghost",
            "png",
            timestamp,
            0,
        )
        .unwrap_err();
        assert!(err.contains("保存图片失败"), "实际错误：{err}");
        assert_eq!(entry_names(&assets), Vec::<String>::new());
    }

    #[test]
    fn unsaved_document_is_rejected_with_exact_chinese_message_and_no_side_effects() {
        let dir = TempDir::new("unsaved");
        let png = encode(PNG_BYTES);
        for raw in ["", "   ", "bad\0doc.md"] {
            let err = save_image_asset(Path::new(raw), &png, None).unwrap_err();
            assert_eq!(err, UNSAVED_DOCUMENT_MESSAGE, "文档路径 {raw:?}");
        }
        // 父目录不存在的已保存路径，以及以分隔符结尾的“目录式”路径。
        let missing_parent_doc = dir.path.join("不存在").join("note.md");
        let err = save_image_asset(&missing_parent_doc, &png, None).unwrap_err();
        assert_eq!(err, UNSAVED_DOCUMENT_MESSAGE);
        let with_separator = format!("{}{}", dir.path.display(), std::path::MAIN_SEPARATOR);
        let err = save_image_asset(Path::new(&with_separator), &png, None).unwrap_err();
        assert_eq!(err, UNSAVED_DOCUMENT_MESSAGE);
        assert!(!dir.path.join("不存在").exists());
        assert_eq!(entry_names(&dir.path), Vec::<String>::new());

        // 只要求父目录存在：文档文件尚未真正落盘也允许先建立资源目录（不创建文档本身）。
        let pending_doc = dir.join("尚未落盘.md");
        let asset = save_image_asset(&pending_doc, &encode(PNG_BYTES), Some("pic")).unwrap();
        assert!(asset_path(&dir, &asset.relative_path).is_file());
        assert!(!pending_doc.exists(), "保存图片不应创建或修改文档文件");
    }

    #[test]
    fn unsaved_errors_also_apply_to_other_asset_operations() {
        let dir = TempDir::new("unsaved-ops");
        let missing_parent_doc = dir.path.join("不存在").join("note.md");
        let rel = vec!["assets/a.png".to_string()];
        assert_eq!(
            list_image_assets(&missing_parent_doc).unwrap_err(),
            UNSAVED_DOCUMENT_MESSAGE
        );
        assert_eq!(
            rename_image_asset(&missing_parent_doc, "assets/a.png", "b.png").unwrap_err(),
            UNSAVED_DOCUMENT_MESSAGE
        );
        assert_eq!(
            trash_image_assets(&missing_parent_doc, &rel).unwrap_err(),
            UNSAVED_DOCUMENT_MESSAGE
        );
        let source = dir.join("source.png");
        fs::write(&source, PNG_BYTES).unwrap();
        assert_eq!(
            import_image_asset_file(&missing_parent_doc, &source).unwrap_err(),
            UNSAVED_DOCUMENT_MESSAGE
        );
        // 空列表即使文档未保存也直接返回空。
        assert_eq!(
            trash_image_assets(&missing_parent_doc, &[]).unwrap(),
            Vec::<String>::new()
        );
        assert!(!dir.path.join("不存在").exists());
    }

    #[test]
    fn invalid_image_data_never_creates_assets_directory() {
        let dir = TempDir::new("bad-data");
        let doc = doc_path(&dir);
        let svg = encode(b"<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>");
        let html = encode(b"<!DOCTYPE html><html></html>");
        for (payload, expected_fragment) in [
            (String::new(), "为空"),
            ("data:image/png;base64,".to_string(), "为空"),
            ("@@@not-base64@@@".to_string(), "Base64"),
            ("data:image/png;base64".to_string(), "格式无效"),
            (svg, "不支持"),
            (html, "不支持"),
            (encode(b"GIF89"), "不支持"),
        ] {
            let err = save_image_asset(&doc, &payload, Some("pic")).unwrap_err();
            assert!(
                err.contains(expected_fragment),
                "载荷 {payload:?} 期望包含 {expected_fragment}，实际错误：{err}"
            );
        }
        assert!(
            !dir.path.join("assets").exists(),
            "被拒绝的图片不应创建资源目录或文件"
        );
        assert_eq!(entry_names(&dir.path), Vec::<String>::new());
    }

    // ---------- 导入 ----------

    #[test]
    fn import_reads_local_image_file_and_uses_canonical_magic_type() {
        let dir = TempDir::new("import");
        let doc = doc_path(&dir);
        let incoming = dir.join("incoming");
        fs::create_dir_all(&incoming).unwrap();
        let source = incoming.join("My Holiday (2).JPEG");
        let bytes = jpeg_bytes();
        fs::write(&source, &bytes).unwrap();

        let asset = import_image_asset_file(&doc, &source).unwrap();
        assert_eq!(asset.mime, "image/jpeg");
        assert_eq!(asset.bytes, bytes.len() as u64);
        assert!(asset.file_name.starts_with("My-Holiday-2-"));
        assert!(
            asset.file_name.ends_with(".jpg"),
            "JPEG 应规范为 .jpg：{}",
            asset.file_name
        );
        assert_eq!(asset.relative_path, format!("assets/{}", asset.file_name));
        assert!(!asset
            .relative_path
            .contains(&dir.path.to_string_lossy().to_string()));
        assert_eq!(
            fs::read(asset_path(&dir, &asset.relative_path)).unwrap(),
            bytes
        );
        assert_eq!(
            fs::read(&source).unwrap(),
            bytes,
            "导入是复制，不应移动或修改源文件"
        );
        assert!(!doc.exists());

        // PNG 内容即使源文件扩展名是 .txt 也按魔数保存为 .png。
        let disguised = incoming.join("really_png.txt");
        fs::write(&disguised, PNG_BYTES).unwrap();
        let asset = import_image_asset_file(&doc, &disguised).unwrap();
        assert_eq!(asset.mime, "image/png");
        assert_generated_name(&asset.file_name, "really_png", "png");
        assert_eq!(
            fs::read(asset_path(&dir, &asset.relative_path)).unwrap(),
            PNG_BYTES
        );
        assert_no_temp_files(&dir.path.join("assets"));
    }

    #[test]
    fn import_rejects_non_files_missing_unsupported_empty_and_oversized_sources() {
        let dir = TempDir::new("import-reject");
        let doc = doc_path(&dir);
        let source_dir = dir.join("folder.png");
        fs::create_dir(&source_dir).unwrap();

        let err = import_image_asset_file(&doc, &source_dir).unwrap_err();
        assert!(err.contains("不是普通文件"), "实际错误：{err}");
        let err = import_image_asset_file(&doc, &dir.join("missing.png")).unwrap_err();
        assert!(err.contains("找不到"), "实际错误：{err}");
        let err = import_image_asset_file(&doc, Path::new("")).unwrap_err();
        assert!(err.contains("路径为空"), "实际错误：{err}");

        let svg = dir.join("icon.svg");
        fs::write(&svg, b"<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>").unwrap();
        let err = import_image_asset_file(&doc, &svg).unwrap_err();
        assert!(err.contains("不支持"), "实际错误：{err}");

        let empty = dir.join("empty.png");
        fs::write(&empty, b"").unwrap();
        let err = import_image_asset_file(&doc, &empty).unwrap_err();
        assert!(err.contains("为空"), "实际错误：{err}");

        // 超过 20 MiB 的源文件在读取内容前就按元数据大小拒绝。
        let huge = dir.join("huge.png");
        let huge_file = fs::File::create(&huge).unwrap();
        huge_file.set_len(MAX_ASSET_BYTES as u64 + 1).unwrap();
        drop(huge_file);
        let err = import_image_asset_file(&doc, &huge).unwrap_err();
        assert!(
            err.contains("过大") && err.contains("20"),
            "实际错误：{err}"
        );

        assert!(
            !dir.path.join("assets").exists(),
            "被拒绝的导入不应创建资源目录"
        );
    }

    // ---------- 列表 ----------

    #[test]
    fn list_returns_empty_when_assets_directory_is_missing() {
        let dir = TempDir::new("list-missing");
        let doc = doc_path(&dir);
        assert_eq!(list_image_assets(&doc).unwrap(), Vec::new());
        assert!(!dir.path.join("assets").exists(), "列出不应创建资源目录");
        assert_eq!(entry_names(&dir.path), Vec::<String>::new());
    }

    #[test]
    fn list_reports_only_manageable_image_files_sorted_by_name() {
        let dir = TempDir::new("list");
        let doc = doc_path(&dir);
        let zeta = save_image_asset(&doc, &encode(&jpeg_bytes()), Some("zeta")).unwrap();
        let alpha = save_image_asset(&doc, &encode(PNG_BYTES), Some("alpha")).unwrap();
        let assets_dir = dir.path.join("assets");

        // 手工放入的真实图片（扩展名大写 / .jpeg / .GIF）应被列出：类型与 MIME 由实际内容魔数决定。
        fs::write(assets_dir.join("Manual-Extra.JPEG"), jpeg_bytes()).unwrap();
        fs::write(assets_dir.join("manual.bmp"), bmp_bytes()).unwrap();
        fs::write(assets_dir.join("Manual-GIF.GIF"), gif_bytes()).unwrap();
        // 扩展名受支持但内容不是图片、或内容魔数与扩展名不一致的文件必须被跳过，不能按扩展名谎报 MIME。
        fs::write(assets_dir.join("Mismatch.jpg"), PNG_BYTES).unwrap();
        fs::write(assets_dir.join("fake.png"), b"not-validated-here").unwrap();
        fs::write(assets_dir.join("truncated.png"), &PNG_BYTES[..4]).unwrap();
        fs::write(assets_dir.join("text.webp"), b"<html>not an image</html>").unwrap();
        // 非图片、没有扩展名、隐藏名、保留名、目录以及符号链接都不应被列出。
        fs::write(assets_dir.join("notes.txt"), b"text").unwrap();
        fs::write(assets_dir.join("README"), b"text").unwrap();
        fs::write(assets_dir.join(".hidden.png"), PNG_BYTES).unwrap();
        fs::write(assets_dir.join("icon.svg"), b"<svg/>").unwrap();
        fs::create_dir(assets_dir.join("nested.png")).unwrap();
        fs::write(assets_dir.join("nested.png").join("child.png"), PNG_BYTES).unwrap();
        #[cfg(unix)]
        {
            // Windows 上 CON.png 会指向控制台设备而不是普通文件，只在类 Unix 平台构造这类文件。
            fs::write(assets_dir.join("CON.png"), PNG_BYTES).unwrap();
            std::os::unix::fs::symlink(
                assets_dir.join("Manual-Extra.JPEG"),
                assets_dir.join("link.png"),
            )
            .unwrap();
        }

        let listed = list_image_assets(&doc).unwrap();
        let names: Vec<&str> = listed
            .iter()
            .map(|asset| asset.file_name.as_str())
            .collect();
        let mut expected = vec![
            zeta.file_name.as_str(),
            alpha.file_name.as_str(),
            "Manual-Extra.JPEG",
            "manual.bmp",
            "Manual-GIF.GIF",
        ];
        expected.sort();
        assert_eq!(
            names, expected,
            "只列出真实内容与扩展名一致的可管理图片文件，并按文件名升序"
        );

        for asset in &listed {
            assert_eq!(asset.relative_path, format!("assets/{}", asset.file_name));
            assert!(!asset.relative_path.contains('\\'));
            let disk = assets_dir.join(&asset.file_name);
            assert_eq!(asset.bytes, fs::metadata(&disk).unwrap().len());
            let expected_mime = match asset.file_name.as_str() {
                "Manual-Extra.JPEG" | "Mismatch.jpg" => "image/jpeg",
                "manual.bmp" => "image/bmp",
                "Manual-GIF.GIF" => "image/gif",
                name if name == zeta.file_name => "image/jpeg",
                _ => "image/png",
            };
            assert_eq!(asset.mime, expected_mime, "{}", asset.file_name);
            assert_ne!(
                asset.file_name, "Mismatch.jpg",
                "PNG 内容伪装成 .jpg 不应被列出"
            );
        }

        // 若 assets 被同名普通文件占用，应返回中文错误而不是谎报为空。
        let other = TempDir::new("list-not-dir");
        let other_doc = doc_path(&other);
        fs::write(other.join("assets"), b"i am a file").unwrap();
        let err = list_image_assets(&other_doc).unwrap_err();
        assert!(err.contains("图片资源目录 assets"), "实际错误：{err}");
        assert!(err.contains("不是文件夹"), "实际错误：{err}");
    }

    // ---------- 重命名 ----------

    #[cfg(any(windows, target_os = "macos"))]
    #[test]
    fn rename_allows_case_only_change_on_case_insensitive_filesystems() {
        let dir = TempDir::new("rename-case");
        let doc = doc_path(&dir);
        let asset = save_image_asset(&doc, &encode(PNG_BYTES), Some("CaseName")).unwrap();
        let upper = format!(
            "{}.PNG",
            asset
                .file_name
                .trim_end_matches(".png")
                .to_ascii_uppercase()
        );
        assert_ne!(upper, asset.file_name);

        // 目标名字在大小写不敏感文件系统上“已存在”，但规范化后与源是同一个目录项：允许纯大小写改名。
        let renamed = rename_image_asset(&doc, &asset.relative_path, &upper).unwrap();
        assert_eq!(renamed, format!("assets/{upper}"));
        assert_eq!(fs::read(asset_path(&dir, &renamed)).unwrap(), PNG_BYTES);
        assert_eq!(
            entry_names(&dir.path.join("assets")),
            vec![upper.clone()],
            "两步大小写改名不得残留隐藏临时文件"
        );
        assert_no_temp_files(&dir.path.join("assets"));
        let listed = list_image_assets(&doc).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].file_name, upper);
        assert_eq!(listed[0].mime, "image/png");
        assert_eq!(listed[0].bytes, PNG_BYTES.len() as u64);
    }

    #[test]
    fn rename_moves_file_and_allows_only_compatible_extension_changes() {
        let dir = TempDir::new("rename");
        let doc = doc_path(&dir);
        let asset = save_image_asset(&doc, &encode(PNG_BYTES), Some("before")).unwrap();
        let original_bytes = fs::read(asset_path(&dir, &asset.relative_path)).unwrap();

        let renamed = rename_image_asset(&doc, &asset.relative_path, "after.png").unwrap();
        assert_eq!(renamed, "assets/after.png");
        assert!(!asset_path(&dir, &asset.relative_path).exists());
        assert_eq!(
            fs::read(asset_path(&dir, &renamed)).unwrap(),
            original_bytes
        );
        let listed = list_image_assets(&doc).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].relative_path, "assets/after.png");
        assert_eq!(listed[0].file_name, "after.png");
        assert_eq!(listed[0].mime, "image/png");

        // 相同名字是幂等的无操作（仍会先校验真实内容与扩展名兼容）。
        assert_eq!(
            rename_image_asset(&doc, "assets/after.png", "after.png").unwrap(),
            "assets/after.png"
        );
        assert_eq!(
            fs::read(asset_path(&dir, "assets/after.png")).unwrap(),
            original_bytes
        );

        // PNG 实际内容不能改名为 .JPEG / .jpg：扩展名必须与实际魔数兼容，原文件保持不变。
        for incompatible in ["after.JPEG", "after.jpg"] {
            let err = rename_image_asset(&doc, "assets/after.png", incompatible).unwrap_err();
            assert!(err.contains("不兼容"), "实际错误：{err}");
            assert!(err.contains("image/png"), "实际错误：{err}");
            assert!(err.contains(".png"), "实际错误：{err}");
            assert_eq!(
                fs::read(asset_path(&dir, "assets/after.png")).unwrap(),
                original_bytes
            );
            assert!(!asset_path(&dir, &format!("assets/{incompatible}")).exists());
        }

        // JPEG 实际内容允许在 .jpg 与 .jpeg 之间改名，MIME 仍由真实魔数决定为 image/jpeg。
        let photo = save_image_asset(&doc, &encode(&jpeg_bytes()), Some("photo")).unwrap();
        assert!(photo.file_name.ends_with(".jpg"));
        let renamed_photo =
            rename_image_asset(&doc, &photo.relative_path, "photo-renamed.JPEG").unwrap();
        assert_eq!(renamed_photo, "assets/photo-renamed.JPEG");
        assert!(!asset_path(&dir, &photo.relative_path).exists());
        assert_eq!(
            fs::read(asset_path(&dir, &renamed_photo)).unwrap(),
            jpeg_bytes()
        );
        let listed = list_image_assets(&doc).unwrap();
        assert_eq!(listed.len(), 2);
        let png_entry = listed.iter().find(|a| a.file_name == "after.png").unwrap();
        assert_eq!(png_entry.mime, "image/png");
        let jpeg_entry = listed
            .iter()
            .find(|a| a.file_name == "photo-renamed.JPEG")
            .unwrap();
        assert_eq!(jpeg_entry.mime, "image/jpeg");
        assert_eq!(jpeg_entry.bytes, jpeg_bytes().len() as u64);

        // JPEG 实际内容不能改名为 .png。
        let err = rename_image_asset(&doc, "assets/photo-renamed.JPEG", "photo.png").unwrap_err();
        assert!(
            err.contains("不兼容") && err.contains("image/jpeg"),
            "实际错误：{err}"
        );
        assert_eq!(
            fs::read(asset_path(&dir, "assets/photo-renamed.JPEG")).unwrap(),
            jpeg_bytes()
        );
        assert!(!asset_path(&dir, "assets/photo.png").exists());

        assert_eq!(
            entry_names(&dir.path.join("assets")),
            vec!["after.png".to_string(), "photo-renamed.JPEG".to_string()]
        );
        assert_no_temp_files(&dir.path.join("assets"));
    }

    #[test]
    fn rename_rejects_non_image_sources_and_uses_actual_magic_not_old_extension() {
        let dir = TempDir::new("rename-magic");
        let doc = doc_path(&dir);
        let assets_dir = dir.path.join("assets");
        fs::create_dir_all(&assets_dir).unwrap();

        // 非图片内容：无论旧扩展名是什么，都不能被改名为图片。
        let notes = assets_dir.join("notes.txt");
        fs::write(&notes, b"plain text notes").unwrap();
        let err = rename_image_asset(&doc, "assets/notes.txt", "notes.png").unwrap_err();
        assert!(err.contains("不是受支持的图片"), "实际错误：{err}");
        assert_eq!(fs::read(&notes).unwrap(), b"plain text notes");
        assert!(!assets_dir.join("notes.png").exists());

        // 扩展名是 .png 但内容是 SVG / HTML：同样按真实内容拒绝。
        let svg_disguised = assets_dir.join("svg-disguised.png");
        fs::write(
            &svg_disguised,
            b"<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>",
        )
        .unwrap();
        let err = rename_image_asset(&doc, "assets/svg-disguised.png", "moved.png").unwrap_err();
        assert!(err.contains("不是受支持的图片"), "实际错误：{err}");
        assert!(svg_disguised.exists());
        assert!(!assets_dir.join("moved.png").exists());

        // 旧扩展名与真实内容不符（PNG 魔数却叫 .jpg）：改名为与实际内容一致的 .png 是允许的。
        let mismatched = assets_dir.join("mismatch.jpg");
        fs::write(&mismatched, PNG_BYTES).unwrap();
        let fixed = rename_image_asset(&doc, "assets/mismatch.jpg", "fixed.png").unwrap();
        assert_eq!(fixed, "assets/fixed.png");
        assert!(!mismatched.exists());
        assert_eq!(fs::read(assets_dir.join("fixed.png")).unwrap(), PNG_BYTES);
        let listed = list_image_assets(&doc).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].file_name, "fixed.png");
        assert_eq!(listed[0].mime, "image/png");

        // 若仍保留错误扩展名，则与真实类型不兼容而被拒绝。
        fs::write(assets_dir.join("still-wrong.jpg"), PNG_BYTES).unwrap();
        let err =
            rename_image_asset(&doc, "assets/still-wrong.jpg", "still-wrong-new.jpg").unwrap_err();
        assert!(err.contains("不兼容"), "实际错误：{err}");
        assert_eq!(
            fs::read(assets_dir.join("still-wrong.jpg")).unwrap(),
            PNG_BYTES
        );
        assert!(!assets_dir.join("still-wrong-new.jpg").exists());

        // list 不把非图片/错配文件算作资源，也不应把它们当作任何已列资源。
        let listed_names: Vec<String> = list_image_assets(&doc)
            .unwrap()
            .into_iter()
            .map(|a| a.file_name)
            .collect();
        assert_eq!(listed_names, vec!["fixed.png".to_string()]);
    }

    #[test]
    fn rename_rejects_collisions_missing_sources_and_non_files() {
        let dir = TempDir::new("rename-errors");
        let doc = doc_path(&dir);
        let second_png = {
            let mut bytes = PNG_BYTES.to_vec();
            bytes.push(0xAA);
            bytes
        };
        let first = save_image_asset(&doc, &encode(PNG_BYTES), Some("first")).unwrap();
        let second = save_image_asset(&doc, &encode(&second_png), Some("second")).unwrap();

        // 同为 PNG：目标已存在且是不同目录项，必须冲突且两文件内容都保持原样。
        let err = rename_image_asset(&doc, &first.relative_path, &second.file_name).unwrap_err();
        assert!(err.contains("已存在"), "实际错误：{err}");
        assert_eq!(
            fs::read(asset_path(&dir, &first.relative_path)).unwrap(),
            PNG_BYTES
        );
        assert_eq!(
            fs::read(asset_path(&dir, &second.relative_path)).unwrap(),
            second_png
        );
        assert!(asset_path(&dir, &first.relative_path).exists());

        // 目标已存在且仅扩展名不同（同为 PNG 内容类型）：同样是冲突，两个文件都必须保持原样。
        let taken = dir.path.join("assets").join("taken.png");
        fs::write(&taken, b"taken-original").unwrap();
        let err = rename_image_asset(&doc, &first.relative_path, "taken.png").unwrap_err();
        assert!(err.contains("已存在"), "实际错误：{err}");
        assert_eq!(
            fs::read(asset_path(&dir, &first.relative_path)).unwrap(),
            PNG_BYTES
        );
        assert_eq!(fs::read(&taken).unwrap(), b"taken-original");
        fs::remove_file(&taken).unwrap();

        let err = rename_image_asset(&doc, "assets/missing.png", "new.png").unwrap_err();
        assert!(err.contains("找不到"), "实际错误：{err}");

        fs::create_dir(dir.path.join("assets").join("folder.png")).unwrap();
        let err = rename_image_asset(&doc, "assets/folder.png", "new.png").unwrap_err();
        assert!(err.contains("普通文件"), "实际错误：{err}");
        assert!(dir.path.join("assets").join("folder.png").is_dir());
        assert!(!dir.path.join("assets").join("new.png").exists());
        assert_eq!(entry_names(&dir.path.join("assets")).len(), 3); // first + second + folder.png
    }

    #[test]
    fn rename_rejects_traversal_and_unsafe_or_unsupported_names() {
        let dir = TempDir::new("rename-traversal");
        let doc = doc_path(&dir);
        let asset = save_image_asset(&doc, &encode(PNG_BYTES), Some("safe")).unwrap();
        let assets_dir = dir.path.join("assets");
        fs::create_dir(assets_dir.join("sub")).unwrap();
        fs::write(assets_dir.join("sub").join("nested.png"), PNG_BYTES).unwrap();
        let outside = dir.join("secret.txt");
        fs::write(&outside, "outside-secret").unwrap();

        let bad_new_names = [
            "",
            " ",
            "a/b.png",
            "sub/a.png",
            r"sub\a.png",
            "../escape.png",
            "..",
            ".",
            ".hidden.png",
            "a.png.",
            "a.png ",
            " a.png",
            "CON.png",
            "con.jpg",
            "NUL.png",
            "PRN.png",
            "AUX.png",
            "COM0.png",
            "COM1.png",
            "LPT9.jpeg",
            "CONIN$.png",
            "COM¹.png",
            "a.svg",
            "a.html",
            "a.txt",
            "a.png.exe",
            "noext",
            "trailing.",
            "a\0.png",
            "a:b.png",
            "a*b.png",
            "a?b.png",
            "a\"b.png",
            "a<b.png",
            "a>b.png",
            "a|b.png",
        ];
        for bad in bad_new_names {
            let Err(err) = rename_image_asset(&doc, &asset.relative_path, bad) else {
                panic!("新文件名 {bad:?} 应被拒绝");
            };
            assert!(!err.is_empty());
        }
        let long_name = format!("{}.png", "a".repeat(MAX_FILE_NAME_CHARS));
        assert!(rename_image_asset(&doc, &asset.relative_path, &long_name).is_err());

        let bad_old_paths = [
            "other/safe.png",
            "assets/../secret.txt",
            "assets/sub/../secret.txt",
            "assets/sub/nested.png",
            r"assets\safe.png",
            r"assets/sub\nested.png",
            "/assets/safe.png",
            "assets/",
            "assets/.",
            "assets/..",
            "assets//safe.png",
            "assets/safe.png/",
            "assets/CON.png",
            "assets/ safe.png",
            "assets/secret.txt",
            "assets/%2e%2e/secret.txt",
            "../secret.txt",
            "secret.txt",
            "",
        ];
        for bad in bad_old_paths {
            let Err(err) = rename_image_asset(&doc, bad, "renamed.png") else {
                panic!("旧路径 {bad:?} 应被拒绝");
            };
            assert!(!err.is_empty());
        }

        // 任何被拒绝的调用都不能改动或移动资源与外部文件。
        assert_eq!(fs::read_to_string(&outside).unwrap(), "outside-secret");
        assert_eq!(
            fs::read(asset_path(&dir, &asset.relative_path)).unwrap(),
            PNG_BYTES
        );
        assert_eq!(
            fs::read(assets_dir.join("sub").join("nested.png")).unwrap(),
            PNG_BYTES
        );
        assert_eq!(entry_names(&assets_dir), {
            let mut expected = vec![asset.file_name.clone(), "sub".to_string()];
            expected.sort();
            expected
        });
        assert!(!dir.path.join("escape.png").exists());
        assert!(!dir.path.join("renamed.png").exists());
        assert!(!assets_dir.join("renamed.png").exists());
    }

    // ---------- 回收站 ----------

    fn trash_batch_dirs(doc_dir: &Path) -> Vec<PathBuf> {
        let root = doc_dir.join(TRASH_DIR_NAME).join(ASSETS_DIR_NAME);
        match fs::read_dir(root) {
            Ok(entries) => entries.map(|entry| entry.unwrap().path()).collect(),
            Err(_) => Vec::new(),
        }
    }

    #[test]
    fn trash_moves_assets_into_timestamped_reversible_folder() {
        let dir = TempDir::new("trash");
        let doc = doc_path(&dir);
        fs::write(&doc, "# 文档正文\n").unwrap();
        let alpha = save_image_asset(&doc, &encode(PNG_BYTES), Some("alpha")).unwrap();
        let beta = save_image_asset(&doc, &encode(&jpeg_bytes()), Some("beta")).unwrap();

        let moved = trash_image_assets(
            &doc,
            &[beta.relative_path.clone(), alpha.relative_path.clone()],
        )
        .unwrap();
        assert_eq!(
            moved,
            vec![beta.relative_path.clone(), alpha.relative_path.clone()]
        );

        // 资产目录中不再有这两个文件，列表为空。
        assert_eq!(entry_names(&dir.path.join("assets")), Vec::<String>::new());
        assert_eq!(list_image_assets(&doc).unwrap(), Vec::new());

        // 回收站位置：文档目录/.lullquill-trash/assets/<unix_ms>/<filename>，内容完整可恢复。
        let batches = trash_batch_dirs(&dir.path);
        assert_eq!(batches.len(), 1, "应只有一个批次目录");
        let batch = &batches[0];
        let batch_name = batch.file_name().unwrap().to_str().unwrap();
        assert!(
            batch_name.bytes().all(|b| b.is_ascii_digit()),
            "批次名应为 Unix 毫秒：{batch_name}"
        );
        assert!(batch_name.parse::<u64>().unwrap() > 0);
        assert_eq!(
            batch.parent().unwrap(),
            dir.path.join(TRASH_DIR_NAME).join("assets").as_path()
        );
        assert_eq!(entry_names(batch), {
            let mut expected = vec![alpha.file_name.clone(), beta.file_name.clone()];
            expected.sort();
            expected
        });
        assert_eq!(fs::read(batch.join(&alpha.file_name)).unwrap(), PNG_BYTES);
        assert_eq!(fs::read(batch.join(&beta.file_name)).unwrap(), jpeg_bytes());
        assert_eq!(
            fs::read_to_string(&doc).unwrap(),
            "# 文档正文\n",
            "回收资源不得改动文档"
        );
        assert_no_temp_files(&dir.path.join("assets"));
    }

    #[test]
    fn trash_deduplicates_repeated_paths_and_accepts_safe_direct_children() {
        let dir = TempDir::new("trash-dedupe");
        let doc = doc_path(&dir);
        let alpha = save_image_asset(&doc, &encode(PNG_BYTES), Some("alpha")).unwrap();
        let manual = dir.path.join("assets").join("notes.png");
        fs::write(&manual, b"manual-file").unwrap();

        let moved = trash_image_assets(
            &doc,
            &[
                alpha.relative_path.clone(),
                alpha.relative_path.clone(),
                "assets/notes.png".to_string(),
            ],
        )
        .unwrap();
        assert_eq!(
            moved,
            vec![alpha.relative_path.clone(), "assets/notes.png".to_string()]
        );
        assert_eq!(entry_names(&dir.path.join("assets")), Vec::<String>::new());
        let batches = trash_batch_dirs(&dir.path);
        assert_eq!(batches.len(), 1);
        assert_eq!(
            fs::read(batches[0].join(&alpha.file_name)).unwrap(),
            PNG_BYTES
        );
        assert_eq!(
            fs::read(batches[0].join("notes.png")).unwrap(),
            b"manual-file"
        );
    }

    #[test]
    fn trash_validates_everything_before_moving_any_file() {
        let dir = TempDir::new("trash-validate");
        let doc = doc_path(&dir);
        let alpha = save_image_asset(&doc, &encode(PNG_BYTES), Some("alpha")).unwrap();
        let beta = save_image_asset(&doc, &encode(&jpeg_bytes()), Some("beta")).unwrap();
        let assets_dir = dir.path.join("assets");
        let outside = dir.join("outside.txt");
        fs::write(&outside, "outside-secret").unwrap();
        fs::create_dir(assets_dir.join("dir.png")).unwrap();

        let failing_lists: Vec<Vec<String>> = vec![
            vec![
                alpha.relative_path.clone(),
                "assets/../outside.txt".to_string(),
            ],
            vec![alpha.relative_path.clone(), "other/outside.txt".to_string()],
            vec![
                alpha.relative_path.clone(),
                "assets/sub/../outside.txt".to_string(),
            ],
            vec![
                alpha.relative_path.clone(),
                r"assets\alpha-000.png".to_string(),
            ],
            vec![
                alpha.relative_path.clone(),
                "assets/missing.png".to_string(),
            ],
            vec![alpha.relative_path.clone(), "assets/dir.png".to_string()],
            vec![alpha.relative_path.clone(), "assets/".to_string()],
            vec![alpha.relative_path.clone(), "assets/CON.png".to_string()],
            vec![
                alpha.relative_path.clone(),
                "assets/%2e%2e/outside.txt".to_string(),
            ],
            vec!["assets/../secret.png".to_string()],
        ];
        for list in failing_lists {
            let err = trash_image_assets(&doc, &list).unwrap_err();
            assert!(!err.is_empty(), "列表 {list:?} 应返回中文错误");
            // 先出现的合法文件也不能被提前移动。
            assert_eq!(
                fs::read(asset_path(&dir, &alpha.relative_path)).unwrap(),
                PNG_BYTES
            );
            assert_eq!(
                fs::read(asset_path(&dir, &beta.relative_path)).unwrap(),
                jpeg_bytes()
            );
            assert_eq!(fs::read_to_string(&outside).unwrap(), "outside-secret");
            assert!(
                !dir.path.join(TRASH_DIR_NAME).exists(),
                "校验失败不应创建回收站内容"
            );
        }
        assert_eq!(entry_names(&assets_dir), {
            let mut expected = vec![
                alpha.file_name.clone(),
                beta.file_name.clone(),
                "dir.png".to_string(),
            ];
            expected.sort();
            expected
        });
    }

    #[test]
    fn trash_empty_list_is_ok_even_without_document_and_creates_nothing() {
        assert_eq!(
            trash_image_assets(Path::new(""), &[]).unwrap(),
            Vec::<String>::new()
        );
        let dir = TempDir::new("trash-empty");
        let doc = doc_path(&dir);
        assert_eq!(trash_image_assets(&doc, &[]).unwrap(), Vec::<String>::new());
        assert_eq!(entry_names(&dir.path), Vec::<String>::new());
    }

    #[test]
    fn trash_batches_avoid_collisions_even_within_the_same_millisecond() {
        let dir = TempDir::new("trash-collide");
        let doc = doc_path(&dir);
        let assets_dir = dir.path.join("assets");
        fs::create_dir_all(&assets_dir).unwrap();
        let timestamp = 1_700_000_000_000_u64;
        let relative = "assets/reused-1700000000000-0.png".to_string();

        // 两批资源使用完全相同的文件名、并在同一毫秒基准下移入回收站。
        fs::write(
            assets_dir.join("reused-1700000000000-0.png"),
            b"first-version",
        )
        .unwrap();
        let first_moved =
            trash_image_assets_at(&doc, std::slice::from_ref(&relative), timestamp).unwrap();
        assert_eq!(first_moved, vec![relative.clone()]);

        fs::write(
            assets_dir.join("reused-1700000000000-0.png"),
            b"second-version",
        )
        .unwrap();
        let second_moved =
            trash_image_assets_at(&doc, std::slice::from_ref(&relative), timestamp).unwrap();
        assert_eq!(second_moved, vec![relative.clone()]);
        assert_eq!(entry_names(&assets_dir), Vec::<String>::new());

        let first_batch = dir
            .path
            .join(TRASH_DIR_NAME)
            .join("assets")
            .join(timestamp.to_string());
        let second_batch = dir
            .path
            .join(TRASH_DIR_NAME)
            .join("assets")
            .join((timestamp + 1).to_string());
        assert_eq!(
            fs::read(first_batch.join("reused-1700000000000-0.png")).unwrap(),
            b"first-version"
        );
        assert_eq!(
            fs::read(second_batch.join("reused-1700000000000-0.png")).unwrap(),
            b"second-version"
        );
        assert_eq!(trash_batch_dirs(&dir.path).len(), 2);
    }

    #[cfg(windows)]
    #[test]
    fn trash_rolls_back_already_moved_files_when_a_later_move_fails() {
        use std::fs::OpenOptions;
        use std::os::windows::fs::OpenOptionsExt;

        let dir = TempDir::new("trash-rollback");
        let doc = doc_path(&dir);
        let alpha = save_image_asset(&doc, &encode(PNG_BYTES), Some("alpha")).unwrap();
        let beta = save_image_asset(&doc, &encode(&jpeg_bytes()), Some("beta")).unwrap();

        // alpha 可正常移动；beta 被独占打开（不共享删除），rename 必然失败。
        let locked = OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(asset_path(&dir, &beta.relative_path))
            .unwrap();
        let result = trash_image_assets(
            &doc,
            &[alpha.relative_path.clone(), beta.relative_path.clone()],
        );
        drop(locked);

        let err = result.expect_err("第二个文件被占用时整批移动应失败");
        assert!(err.contains("移到回收站失败"), "实际错误：{err}");
        assert!(err.contains("已撤销"), "应说明已回滚其它移动：{err}");
        assert!(
            err.contains(&beta.relative_path),
            "错误应指明失败的文件：{err}"
        );

        // alpha 被移回原位，两个文件内容完整。
        assert_eq!(
            fs::read(asset_path(&dir, &alpha.relative_path)).unwrap(),
            PNG_BYTES
        );
        assert_eq!(
            fs::read(asset_path(&dir, &beta.relative_path)).unwrap(),
            jpeg_bytes()
        );
        assert!(trash_batch_dirs(&dir.path)
            .iter()
            .all(|batch| entry_names(batch).is_empty()));
    }

    // ---------- 回归：并发、回滚、符号链接逃逸、临时文件清理 ----------

    #[test]
    fn concurrent_renames_to_same_target_only_one_wins_without_overwrite() {
        use std::sync::{Arc, Barrier};

        let dir = TempDir::new("rename-concurrent");
        let doc = doc_path(&dir);
        let assets = dir.path.join("assets");
        fs::create_dir_all(&assets).unwrap();
        let first_bytes = PNG_BYTES.to_vec();
        let second_bytes = {
            let mut bytes = PNG_BYTES.to_vec();
            bytes.push(0xBB);
            bytes
        };
        fs::write(assets.join("a-source.png"), &first_bytes).unwrap();
        fs::write(assets.join("b-source.png"), &second_bytes).unwrap();

        let barrier = Arc::new(Barrier::new(2));
        let mut handles = Vec::new();
        for (source, bytes) in [
            ("assets/a-source.png", first_bytes.clone()),
            ("assets/b-source.png", second_bytes.clone()),
        ] {
            let path = doc.clone();
            let gate = Arc::clone(&barrier);
            handles.push(std::thread::spawn(move || {
                gate.wait();
                let result = rename_image_asset(&path, source, "shared-target.png");
                (source, bytes, result)
            }));
        }

        let mut winners = Vec::new();
        let mut losers = Vec::new();
        for handle in handles {
            let (source, bytes, result) = handle.join().unwrap();
            match result {
                Ok(new_relative) => {
                    assert_eq!(new_relative, "assets/shared-target.png");
                    winners.push((source, bytes));
                }
                Err(err) => {
                    assert!(
                        err.contains("已存在"),
                        "失败的一方应是目标已存在冲突而不是覆盖：{err}"
                    );
                    losers.push((source, bytes));
                }
            }
        }
        assert_eq!(winners.len(), 1, "并发改名为同一目标只能有一个成功");
        assert_eq!(losers.len(), 1, "另一个调用必须失败而不是覆盖赢家");
        let (winner_source, winner_bytes) = &winners[0];
        let (loser_source, loser_bytes) = &losers[0];

        assert_eq!(
            fs::read(assets.join("shared-target.png")).unwrap(),
            winner_bytes.clone(),
            "目标内容必须完整等于赢家的原始内容"
        );
        let winner_name = winner_source.strip_prefix("assets/").unwrap();
        let loser_name = loser_source.strip_prefix("assets/").unwrap();
        assert!(!assets.join(winner_name).exists(), "赢家的源文件应已移走");
        assert_eq!(
            fs::read(assets.join(loser_name)).unwrap(),
            loser_bytes.clone(),
            "失败方的源文件必须保持原样，不被覆盖也不丢失"
        );
        let mut expected_entries = vec![loser_name.to_string(), "shared-target.png".to_string()];
        expected_entries.sort();
        assert_eq!(entry_names(&assets), expected_entries);
        assert_no_temp_files(&assets);
    }

    #[test]
    fn rollback_never_overwrites_file_recreated_at_source_meanwhile() {
        let dir = TempDir::new("rollback-no-clobber");
        let doc = doc_path(&dir);
        fs::write(&doc, "# doc").unwrap();
        let root = resolve_document_root(&doc).unwrap();
        fs::write(root.join("note.md"), "# doc").unwrap();
        let assets_dir = resolve_assets_dir(&root, true).unwrap().unwrap();
        let trash_dir = root.join(TRASH_DIR_NAME);
        fs::create_dir(&trash_dir).unwrap();
        let trash_assets = trash_dir.join(ASSETS_DIR_NAME);
        fs::create_dir(&trash_assets).unwrap();
        let batch_dir = trash_assets.join("1700000000000");
        fs::create_dir(&batch_dir).unwrap();

        // alpha 已被移入回收站，但在回滚前源位置又被（本应用或外部）创建了一个新文件；beta 可正常恢复。
        fs::write(batch_dir.join("alpha.png"), b"old-version-in-trash").unwrap();
        fs::write(batch_dir.join("beta.png"), PNG_BYTES).unwrap();
        fs::write(assets_dir.join("alpha.png"), b"new-file-created-meanwhile").unwrap();
        let moved = vec![
            MovedAsset {
                relative: "assets/alpha.png".to_string(),
                source: assets_dir.join("alpha.png"),
                destination: batch_dir.join("alpha.png"),
            },
            MovedAsset {
                relative: "assets/beta.png".to_string(),
                source: assets_dir.join("beta.png"),
                destination: batch_dir.join("beta.png"),
            },
        ];

        let not_restored = rollback_moved_files(&root, &assets_dir, &batch_dir, &moved);

        assert_eq!(
            not_restored,
            vec!["assets/alpha.png".to_string()],
            "源位置已被占用的文件不能恢复，更不能覆盖新文件"
        );
        assert_eq!(
            fs::read(assets_dir.join("alpha.png")).unwrap(),
            b"new-file-created-meanwhile",
            "回滚绝不能覆盖源位置新出现的文件"
        );
        assert_eq!(
            fs::read(batch_dir.join("alpha.png")).unwrap(),
            b"old-version-in-trash",
            "未能恢复的旧文件仍安全留在回收站"
        );
        assert_eq!(
            fs::read(assets_dir.join("beta.png")).unwrap(),
            PNG_BYTES,
            "未被占用的文件应正常回滚"
        );
        assert!(!batch_dir.join("beta.png").exists());
    }

    #[cfg(any(unix, windows))]
    fn try_symlink_dir(target: &Path, link: &Path) -> bool {
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(target, link).is_ok()
        }
        #[cfg(windows)]
        {
            // 普通用户没有创建符号链接权限时测试直接跳过（返回 false）。
            std::os::windows::fs::symlink_dir(target, link).is_ok()
        }
    }

    #[cfg(any(unix, windows))]
    #[test]
    fn assets_symlink_to_outside_is_rejected_by_save_import_list_rename_and_trash() {
        let dir = TempDir::new("symlink-assets");
        let doc_dir = dir.join("docs");
        fs::create_dir(&doc_dir).unwrap();
        let doc = doc_dir.join("note.md");
        fs::write(&doc, "# doc").unwrap();
        let outside = dir.join("outside");
        fs::create_dir(&outside).unwrap();
        let outside_canon = fs::canonicalize(&outside).unwrap();
        if !try_symlink_dir(&outside_canon, &doc_dir.join("assets")) {
            return;
        }
        fs::write(outside.join("a.png"), PNG_BYTES).unwrap();
        fs::write(outside.join("b.png"), b"outside-b").unwrap();
        let before = entry_names(&outside);
        assert_eq!(before, vec!["a.png".to_string(), "b.png".to_string()]);

        let err = save_image_asset(&doc, &encode(PNG_BYTES), Some("pic")).unwrap_err();
        assert!(
            err.contains("符号链接") && err.contains("拒绝"),
            "save 实际错误：{err}"
        );
        let source = dir.join("source.png");
        fs::write(&source, PNG_BYTES).unwrap();
        let err = import_image_asset_file(&doc, &source).unwrap_err();
        assert!(err.contains("符号链接"), "import 实际错误：{err}");
        let err = list_image_assets(&doc).unwrap_err();
        assert!(err.contains("符号链接"), "list 实际错误：{err}");
        let err = rename_image_asset(&doc, "assets/a.png", "renamed.png").unwrap_err();
        assert!(err.contains("符号链接"), "rename 实际错误：{err}");
        let err = trash_image_assets(&doc, &["assets/a.png".to_string()]).unwrap_err();
        assert!(err.contains("符号链接"), "trash 实际错误：{err}");

        // 链接目标目录内的文件不得被新增、改名、移动或删除；文档目录里也不应出现回收站。
        assert_eq!(entry_names(&outside), before);
        assert_eq!(fs::read(outside.join("a.png")).unwrap(), PNG_BYTES);
        assert_eq!(fs::read(outside.join("b.png")).unwrap(), b"outside-b");
        assert!(!doc_dir.join(TRASH_DIR_NAME).exists());
        assert!(fs::symlink_metadata(doc_dir.join("assets"))
            .unwrap()
            .file_type()
            .is_symlink());
    }

    #[cfg(any(unix, windows))]
    #[test]
    fn trash_rejects_symlinked_trash_root_or_nested_assets_dir() {
        // 子情形 1：.lullquill-trash 本身是指向文档目录外的符号链接。
        let dir = TempDir::new("symlink-trash-root");
        let doc = doc_path(&dir);
        let assets = dir.path.join("assets");
        fs::create_dir(&assets).unwrap();
        fs::write(assets.join("alpha.png"), PNG_BYTES).unwrap();
        let outside_trash = dir.join("outside-trash");
        fs::create_dir(&outside_trash).unwrap();
        fs::write(outside_trash.join("keep.txt"), b"outside-marker").unwrap();
        let outside_trash_canon = fs::canonicalize(&outside_trash).unwrap();
        if !try_symlink_dir(&outside_trash_canon, &dir.path.join(TRASH_DIR_NAME)) {
            return;
        }
        let err = trash_image_assets(&doc, &["assets/alpha.png".to_string()]).unwrap_err();
        assert!(
            err.contains("符号链接") && err.contains(TRASH_DIR_NAME),
            "实际错误：{err}"
        );
        assert_eq!(fs::read(assets.join("alpha.png")).unwrap(), PNG_BYTES);
        assert_eq!(entry_names(&outside_trash), vec!["keep.txt".to_string()]);
        assert_eq!(
            fs::read(outside_trash.join("keep.txt")).unwrap(),
            b"outside-marker"
        );

        // 子情形 2：.lullquill-trash 是真的，但其下的 assets 子目录是指向文档目录外的符号链接。
        let dir2 = TempDir::new("symlink-trash-nested");
        let doc2 = doc_path(&dir2);
        let assets2 = dir2.path.join("assets");
        fs::create_dir(&assets2).unwrap();
        fs::write(assets2.join("alpha.png"), PNG_BYTES).unwrap();
        let trash_root = dir2.path.join(TRASH_DIR_NAME);
        fs::create_dir(&trash_root).unwrap();
        let outside_assets = dir2.join("outside-assets");
        fs::create_dir(&outside_assets).unwrap();
        let outside_assets_canon = fs::canonicalize(&outside_assets).unwrap();
        if !try_symlink_dir(&outside_assets_canon, &trash_root.join(ASSETS_DIR_NAME)) {
            return;
        }
        let err = trash_image_assets(&doc2, &["assets/alpha.png".to_string()]).unwrap_err();
        assert!(
            err.contains("符号链接") && err.contains(".lullquill-trash/assets"),
            "实际错误：{err}"
        );
        assert_eq!(fs::read(assets2.join("alpha.png")).unwrap(), PNG_BYTES);
        assert_eq!(entry_names(&outside_assets), Vec::<String>::new());
        assert_eq!(entry_names(&assets2), vec!["alpha.png".to_string()]);
        assert!(fs::symlink_metadata(trash_root.join(ASSETS_DIR_NAME))
            .unwrap()
            .file_type()
            .is_symlink());
    }

    #[cfg(any(unix, windows))]
    #[test]
    fn rollback_refuses_to_restore_when_managed_dirs_became_symlinks() {
        let dir = TempDir::new("rollback-symlink");
        let doc = doc_path(&dir);
        fs::write(&doc, "# doc").unwrap();
        let root = resolve_document_root(&doc).unwrap();
        let assets_dir = resolve_assets_dir(&root, true).unwrap().unwrap();
        let trash_dir = root.join(TRASH_DIR_NAME);
        fs::create_dir(&trash_dir).unwrap();
        let trash_assets = trash_dir.join(ASSETS_DIR_NAME);
        fs::create_dir(&trash_assets).unwrap();
        let batch_dir = trash_assets.join("1700000000001");
        fs::create_dir(&batch_dir).unwrap();
        fs::write(batch_dir.join("alpha.png"), b"old-in-trash").unwrap();

        // 移动完成后、回滚之前，assets 目录被替换成指向外部的符号链接。
        fs::remove_dir(&assets_dir).unwrap();
        let outside = dir.join("outside-restore");
        fs::create_dir(&outside).unwrap();
        let outside_canon = fs::canonicalize(&outside).unwrap();
        if !try_symlink_dir(&outside_canon, &assets_dir) {
            return;
        }
        let moved = vec![MovedAsset {
            relative: "assets/alpha.png".to_string(),
            source: assets_dir.join("alpha.png"),
            destination: batch_dir.join("alpha.png"),
        }];
        let not_restored = rollback_moved_files(&root, &assets_dir, &batch_dir, &moved);
        assert_eq!(not_restored, vec!["assets/alpha.png".to_string()]);
        assert_eq!(
            entry_names(&outside),
            Vec::<String>::new(),
            "回滚不得通过符号链接把文件写回文档目录之外"
        );
        assert_eq!(
            fs::read(batch_dir.join("alpha.png")).unwrap(),
            b"old-in-trash"
        );
    }

    #[test]
    fn only_strict_discardable_write_temps_are_recognized_as_cleanup_candidates() {
        for discardable in [
            ".lullquill-4242-0-1.tmp",
            ".lullquill-123-456-789.tmp",
            ".lullquill-0-0-0.tmp",
        ] {
            assert!(
                is_discardable_asset_temp_name(discardable),
                "{discardable:?} 是可丢弃写临时文件"
            );
        }
        for protected in [
            ".lullquill-keep-4242-0-123.preserved",
            // 旧版本的改名中转命名承载用户数据，即使仍叫 .tmp 也绝不作为清理候选。
            ".lullquill-case-9-0-1.tmp",
            ".lullquill-keep-4242-0-123.tmp",
            ".lullquill-1-2.tmp",
            ".lullquill-1-2-3-4.tmp",
            ".lullquill--2-3.tmp",
            ".lullquill-1-a-3.tmp",
            ".lullquill-1-2-3.tmp.bak",
            ".lullquill-.tmp",
            ".notes.tmp",
            "draft.tmp",
            "",
        ] {
            assert!(
                !is_discardable_asset_temp_name(protected),
                "{protected:?} 不得被当作可丢弃写临时文件清理"
            );
        }
    }

    #[test]
    fn rollback_failure_hint_gives_actual_recoverable_name_and_compatible_suffix_per_kind() {
        let temp_path = Path::new("/protected/assets/.lullquill-keep-4242-7-987654321.preserved");
        let cases: [(ImageKind, &str, &[&str], &[&str]); 5] = [
            (
                ImageKind::Png,
                "photo.png",
                &[".png"],
                &[".jpg", ".jpeg", ".gif", ".webp", ".bmp"],
            ),
            (
                ImageKind::Jpeg,
                "photo.jpeg",
                &[".jpg", ".jpeg"],
                &[".png", ".gif", ".webp", ".bmp"],
            ),
            (
                ImageKind::Gif,
                "anim.gif",
                &[".gif"],
                &[".png", ".jpg", ".jpeg", ".webp", ".bmp"],
            ),
            (
                ImageKind::Webp,
                "pic.webp",
                &[".webp"],
                &[".png", ".jpg", ".jpeg", ".gif", ".bmp"],
            ),
            (
                ImageKind::Bmp,
                "scan.bmp",
                &[".bmp"],
                &[".png", ".jpg", ".jpeg", ".gif", ".webp"],
            ),
        ];
        for (kind, old_name, compatible_suffixes, incompatible_suffixes) in cases {
            let message = rollback_failure_message(
                old_name,
                kind,
                "目标文件名已存在",
                &std::io::Error::new(std::io::ErrorKind::PermissionDenied, "rollback-denied"),
                temp_path,
            );
            assert!(
                message.contains(&format!("重命名为原文件名“{old_name}”")),
                "{kind:?} 应按捕获到的旧名给出实际可恢复文件名：{message}"
            );
            assert!(
                message.contains(temp_path.to_string_lossy().as_ref()),
                "{kind:?} 应指明需要用户处理的受保护中转文件路径：{message}"
            );
            assert!(message.contains("不会被自动清理"), "{kind:?}: {message}");
            for suffix in compatible_suffixes {
                assert!(
                    message.contains(*suffix),
                    "{kind:?} 应提示兼容后缀 {suffix}：{message}"
                );
            }
            for suffix in incompatible_suffixes {
                assert!(
                    !message.contains(*suffix),
                    "{kind:?} 不应把不兼容后缀 {suffix} 作为恢复建议：{message}"
                );
            }
        }
    }

    #[test]
    fn stale_asset_temp_files_are_cleaned_on_save_and_list_but_protected_data_is_never_deleted() {
        use std::fs::OpenOptions;
        use std::time::{Duration, SystemTime};

        let dir = TempDir::new("stale-asset-temp");
        let doc = doc_path(&dir);
        let first = save_image_asset(&doc, &encode(PNG_BYTES), Some("seed")).unwrap();
        assert!(asset_path(&dir, &first.relative_path).is_file());
        let assets_dir = dir.path.join("assets");
        let stale = assets_dir.join(".lullquill-4242-0-1.tmp");
        let fresh = assets_dir.join(".lullquill-4242-1-2.tmp");
        let unrelated_dot = assets_dir.join(".notes.tmp");
        let other_tmp = assets_dir.join("draft.tmp");
        // 受保护的大小写改名中转：带着原图的旧 mtime 与唯一完整内容，绝不能被陈旧清理删除。
        let protected_name = preserved_rename_file_name(4242, 0, 987_654_321);
        assert!(protected_name.starts_with(PRESERVED_RENAME_PREFIX));
        assert!(protected_name.ends_with(PRESERVED_RENAME_SUFFIX));
        let protected = assets_dir.join(&protected_name);
        // 旧版本曾产生过的 .lullquill-case-*.tmp 可能同样承载唯一用户数据：新清理规则也不再碰它。
        let legacy_intermediate = assets_dir.join(".lullquill-case-9-0-1.tmp");
        for path in [
            &stale,
            &fresh,
            &unrelated_dot,
            &other_tmp,
            &legacy_intermediate,
        ] {
            fs::write(path, b"partial-write-temp").unwrap();
        }
        fs::write(&protected, PNG_BYTES).unwrap();
        let old_time = SystemTime::now() - Duration::from_secs(3600);
        for path in [&stale, &other_tmp, &protected, &legacy_intermediate] {
            OpenOptions::new()
                .write(true)
                .open(path)
                .unwrap()
                .set_modified(old_time)
                .unwrap();
        }

        // 保存/导入路径（store_image_bytes）触发尽力清理：只删可丢弃写临时文件。
        let second = save_image_asset(&doc, &encode(&jpeg_bytes()), Some("second")).unwrap();
        assert!(asset_path(&dir, &second.relative_path).is_file());
        assert!(!stale.exists(), "过期的可丢弃写临时文件应在保存时被清理");
        assert!(fresh.exists(), "有效期内的可丢弃写临时文件不能误删");
        assert!(
            unrelated_dot.exists() && other_tmp.exists(),
            "不碰非本模块命名的文件"
        );
        assert_eq!(
            fs::read(&protected).unwrap(),
            PNG_BYTES,
            "旧 mtime 的受保护改名中转绝不能被保存清理删除或改写"
        );
        assert!(
            legacy_intermediate.exists(),
            "不再把旧版 .lullquill-case-*.tmp 当成可丢弃临时文件"
        );

        // 列表路径同样只清理可丢弃写临时文件，不把任何隐藏中转当作资源列出，也不删受保护数据。
        let stale_for_list = assets_dir.join(".lullquill-4242-2-3.tmp");
        fs::write(&stale_for_list, b"partial-write-temp").unwrap();
        OpenOptions::new()
            .write(true)
            .open(&stale_for_list)
            .unwrap()
            .set_modified(old_time)
            .unwrap();
        let listed = list_image_assets(&doc).unwrap();
        assert_eq!(listed.len(), 2, "列表应只包含两个真实图片资源");
        assert!(
            !stale_for_list.exists(),
            "过期可丢弃写临时文件应在列表读取时被清理"
        );
        assert!(fresh.exists());
        assert!(unrelated_dot.exists() && other_tmp.exists());
        assert!(legacy_intermediate.exists());
        assert_eq!(fs::read(&protected).unwrap(), PNG_BYTES);

        // 恢复策略：把受保护中转文件改回带正确图片后缀的普通文件名即可完整恢复（内容/魔数未变）。
        let recovered_path = assets_dir.join("recovered.png");
        noreplace::rename_noreplace(&protected, &recovered_path).unwrap();
        assert!(!protected.exists());
        assert_eq!(fs::read(&recovered_path).unwrap(), PNG_BYTES);
        let listed = list_image_assets(&doc).unwrap();
        assert_eq!(listed.len(), 3);
        let recovered = listed
            .iter()
            .find(|a| a.file_name == "recovered.png")
            .unwrap();
        assert_eq!(recovered.relative_path, "assets/recovered.png");
        assert_eq!(recovered.mime, "image/png");
        assert_eq!(recovered.bytes, PNG_BYTES.len() as u64);
    }

    #[cfg(any(windows, target_os = "macos"))]
    #[test]
    fn accepts_existing_case_variant_real_directories_and_uses_their_actual_paths() {
        let dir = TempDir::new("case-variant-dirs");
        let doc = doc_path(&dir);
        fs::write(&doc, "# doc\n").unwrap();
        let actual_assets = dir.path.join("Assets");
        fs::create_dir(&actual_assets).unwrap();
        // macOS 可能使用区分大小写的卷：若小写路径不能命中已有目录则测试不适用，直接跳过。
        if fs::metadata(dir.path.join("assets")).is_err() {
            return;
        }
        let actual_trash_root = dir.path.join(".LullQuill-Trash");
        fs::create_dir(&actual_trash_root).unwrap();
        let actual_trash_assets = actual_trash_root.join("Assets");
        fs::create_dir(&actual_trash_assets).unwrap();

        // 只读 list 先验证：已有真实目录仅大小写不同应被接受，而不是误报链接重定向。
        assert_eq!(
            list_image_assets(&doc).unwrap(),
            Vec::new(),
            "已有真实目录 Assets/ 应按空资源目录列出，不能报重定向错误"
        );

        // save：写入磁盘实际目录 Assets/；对外契约的相对路径仍为小写 assets/<file>。
        let saved = save_image_asset(&doc, &encode(PNG_BYTES), Some("case-dir")).unwrap();
        assert_eq!(saved.relative_path, format!("assets/{}", saved.file_name));
        let saved_disk = actual_assets.join(&saved.file_name);
        assert_eq!(
            fs::read(&saved_disk).unwrap(),
            PNG_BYTES,
            "保存必须落入已有的真实目录 Assets/，而不是报错或另建目录"
        );

        let listed = list_image_assets(&doc).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].relative_path, saved.relative_path);
        assert_eq!(listed[0].mime, "image/png");

        // rename：在大小写变体真实目录内完成，仍使用无覆盖重命名。
        let renamed = rename_image_asset(&doc, &saved.relative_path, "renamed-case.png").unwrap();
        assert_eq!(renamed, "assets/renamed-case.png");
        assert!(!saved_disk.exists());
        assert_eq!(
            fs::read(actual_assets.join("renamed-case.png")).unwrap(),
            PNG_BYTES
        );

        // import：同样写入已有的真实目录 Assets/。
        let source = dir.path.join("incoming.png");
        fs::write(&source, PNG_BYTES).unwrap();
        let imported = import_image_asset_file(&doc, &source).unwrap();
        assert!(
            imported.file_name.starts_with("incoming-") && imported.file_name.ends_with(".png")
        );
        assert_eq!(
            fs::read(actual_assets.join(&imported.file_name)).unwrap(),
            PNG_BYTES
        );
        assert_eq!(list_image_assets(&doc).unwrap().len(), 2);

        // trash：使用已有的真实目录 .LullQuill-Trash/Assets/，返回契约相对路径。
        let moved = trash_image_assets(&doc, std::slice::from_ref(&renamed)).unwrap();
        assert_eq!(moved, vec![renamed]);
        assert!(!actual_assets.join("renamed-case.png").exists());
        let batches: Vec<PathBuf> = fs::read_dir(&actual_trash_assets)
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .collect();
        assert_eq!(batches.len(), 1, "应在实际大小写目录下创建一个批次目录");
        assert_eq!(
            fs::read(batches[0].join("renamed-case.png")).unwrap(),
            PNG_BYTES
        );
        let listed = list_image_assets(&doc).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].relative_path, imported.relative_path);
    }
}
