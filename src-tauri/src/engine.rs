//! 纯 Rust 的文本与 Markdown 分析（不依赖 Tauri，可直接单测）。
//!
//! - [`count_text_stats`]：与前端 `src/lib/text.ts` 的 `countTextStats` 完全同口径的字数 / 字符数统计。
//! - [`normalize_markdown`]：`normalizeMarkdown` 的逐行移植（围栏感知、保留代码块内部空白）。
//! - [`extract_source_headings`]：`extractSourceHeadings` 的移植（围栏感知、UTF-16 偏移）。
//! - [`analyze_source`]：用 `pulldown-cmark` 轻量提取「渲染后可见正文」，不做 ProseMirror 解析。

use pulldown_cmark::{Event, Options, Parser, Tag, TagEnd};
use serde::Serialize;
use unicode_script::{Script, UnicodeScript};

use crate::fs_ops::normalize_newlines;

/// 文本统计结果；序列化字段与前端 `TextStats` 一致：`{ words, chars }`。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct TextStats {
    pub words: u32,
    pub chars: u32,
}

/// 源码模式大纲里的一个 ATX 标题。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SourceHeading {
    /// 标题级别 1–6。
    pub level: u8,
    /// 去掉可选收尾 `#` 序列并裁剪空白后的标题文本。
    pub text: String,
    /// 归一换行后的 0 起始行号。
    pub line: usize,
    /// 标题所在行行首在（归一换行后的）源码中的 UTF-16 码元偏移，与前端 JS 字符串下标一致。
    pub pos: usize,
}

/// 一次源码分析的全部结果。
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SourceAnalysis {
    pub stats: TextStats,
    pub headings: Vec<SourceHeading>,
    pub normalized: String,
}

// ---------------------------------------------------------------------------
// 与 JavaScript 对齐的空白判定
// ---------------------------------------------------------------------------

/// ECMAScript `\s` / `String.prototype.trim` 认可的空白集合。
///
/// 与 Rust `char::is_whitespace`（Unicode `White_Space`）有两处差异：
/// - JS 把 U+FEFF（ZWNBSP / BOM）视为空白，Unicode `White_Space` 不包含它；
/// - JS 不把 U+0085（NEL）视为空白，而 `White_Space` 包含它。
fn is_js_whitespace(ch: char) -> bool {
    matches!(
        ch,
        '\u{0009}'..='\u{000D}'
            | '\u{0020}'
            | '\u{00A0}'
            | '\u{1680}'
            | '\u{2000}'..='\u{200A}'
            | '\u{2028}'
            | '\u{2029}'
            | '\u{202F}'
            | '\u{205F}'
            | '\u{3000}'
            | '\u{FEFF}'
    )
}

/// 等价于 JS 的 `text.trim()`。
fn trim_js(text: &str) -> &str {
    text.trim_matches(is_js_whitespace)
}

// ---------------------------------------------------------------------------
// 字数统计
// ---------------------------------------------------------------------------

/// 统计文本字数与字符数，语义与 `src/lib/text.ts` 的 `countTextStats` 一致。
///
/// 等价于 JS 对文本执行正则
/// `/\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}|[\p{Script=Latin}\p{N}]+/gu`
/// 并统计非重叠匹配个数的结果：
/// - 在一个新的匹配起点上，Han / Hiragana / Katakana / Hangul 码点优先按第一分支单独成词；
/// - 否则从该位置起贪心匹配尽可能长的「拉丁脚本或数字」连续段（`\p{N}` 即 `char::is_numeric`）为一个词；
///   **连续段一旦开始**，后续任何拉丁字符或 Unicode 数字（包括同时属于 Han 的数字字符，
///   如 U+3007 〇、U+3021 〡）都留在同一段内，不再按 CJK 单字拆分；
/// - 其它字符（希腊 / 西里尔字母、标点、符号、下划线、组合记号等）不成词，并切断连续段；
/// - `chars` 统计每个非空白 Unicode 标量值（含标点、符号、emoji，补充平面字符算 1 个）。
pub fn count_text_stats(text: &str) -> TextStats {
    let mut words: u32 = 0;
    let mut chars: u32 = 0;
    let mut in_latin_or_number_run = false;

    for ch in text.chars() {
        if !is_js_whitespace(ch) {
            chars += 1;
        }

        let script = ch.script();
        let is_latin_or_number = matches!(script, Script::Latin) || ch.is_numeric();

        if in_latin_or_number_run {
            // 正则的第二分支正处于 `[...]+` 贪心匹配中：只要当前字符仍属于拉丁脚本或 \p{N} 就继续吸收。
            if is_latin_or_number {
                continue;
            }
            in_latin_or_number_run = false;
        }

        // 新的匹配起点：第一分支（四个 CJK 脚本的单码点）优先于第二分支。
        if matches!(
            script,
            Script::Han | Script::Hiragana | Script::Katakana | Script::Hangul
        ) {
            words += 1;
        } else if is_latin_or_number {
            words += 1;
            in_latin_or_number_run = true;
        }
    }

    TextStats { words, chars }
}

// ---------------------------------------------------------------------------
// 围栏识别（normalizeMarkdown 与 extractSourceHeadings 共用）
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct FenceState {
    /// 围栏标记字符：`` ` `` 或 `~`。
    marker: u8,
    /// 开头标记连续字符数（>= 3）。
    length: usize,
}

fn leading_spaces(line: &str) -> usize {
    line.bytes().take_while(|&byte| byte == b' ').count()
}

/// 行是否开启一个围栏代码块；等价于 JS 的 `openFence(line) !== null`。
///
/// 对应正则 `^ {0,3}(`{3,}|~{3,})(.*)$`，外加 CommonMark 规则：
/// 反引号围栏的 info string 不能包含反引号。JS 的 `.` 不匹配 U+2028 / U+2029，
/// 因此 info string 含这两个行终止符时原正则整体不匹配，这里同样视为不是围栏。
fn open_fence(line: &str) -> Option<FenceState> {
    let bytes = line.as_bytes();
    let spaces = leading_spaces(line);
    if spaces > 3 {
        return None;
    }
    let marker = *bytes.get(spaces)?;
    if marker != b'`' && marker != b'~' {
        return None;
    }
    let run = bytes
        .get(spaces..)?
        .iter()
        .take_while(|&&byte| byte == marker)
        .count();
    if run < 3 {
        return None;
    }
    let info = line.get(spaces + run..)?;
    if info.contains('\u{2028}') || info.contains('\u{2029}') {
        return None;
    }
    // CommonMark: the info string of a backtick fence may not contain a backtick.
    if marker == b'`' && info.contains('`') {
        return None;
    }
    Some(FenceState {
        marker,
        length: run,
    })
}

/// 行是否关闭给定的围栏代码块；对应正则 `^ {0,3}(`{3,}|~{3,})[ \t]*$`，
/// 且关闭标记必须与开启标记同字符、长度不短于开启标记。
fn closes_fence(line: &str, fence: FenceState) -> bool {
    let bytes = line.as_bytes();
    let spaces = leading_spaces(line);
    if spaces > 3 {
        return false;
    }
    let Some(&marker) = bytes.get(spaces) else {
        return false;
    };
    if marker != b'`' && marker != b'~' {
        return false;
    }
    let Some(tail) = bytes.get(spaces..) else {
        return false;
    };
    let run = tail.iter().take_while(|&&byte| byte == marker).count();
    if run < 3 {
        return false;
    }
    let Some(rest) = line.get(spaces + run..) else {
        return false;
    };
    if !rest.bytes().all(|byte| byte == b' ' || byte == b'\t') {
        return false;
    }
    marker == fence.marker && run >= fence.length
}

// ---------------------------------------------------------------------------
// normalizeMarkdown 移植
// ---------------------------------------------------------------------------

/// TipTap 序列化器会用 `&nbsp;` 段落表示连续的空段落（文件末尾也可能残留一个）。
/// 在围栏之外这些占位段落等同于空行。对应 `/^(?:&nbsp;|\u00a0)+$/i`（作用于 JS `trim()` 之后）。
fn is_nbsp_placeholder_run(trimmed: &str) -> bool {
    let mut rest = trimmed;
    while !rest.is_empty() {
        if let Some(after) = rest.strip_prefix('\u{00A0}') {
            rest = after;
            continue;
        }
        let bytes = rest.as_bytes();
        if bytes.len() >= 6 && bytes[..6].eq_ignore_ascii_case(b"&nbsp;") {
            // 前 6 个字节已确认是 ASCII，切片边界安全。
            rest = &rest[6..];
            continue;
        }
        return false;
    }
    true
}

fn is_blank_or_placeholder(line: &str) -> bool {
    let trimmed = trim_js(line);
    trimmed.is_empty() || is_nbsp_placeholder_run(trimmed)
}

/// 稳定的 Markdown 归一化，与 `src/lib/markdown.ts` 的 `normalizeMarkdown` 完全一致：
/// - CRLF 与单独的 CR 变成 LF；
/// - 围栏代码块之外：去掉首尾空行，连续空行折叠成一个空行，`&nbsp;` / U+00A0 占位段落视为空行；
/// - 围栏代码块之内：逐字节保留（空行、缩进、行尾空格都有意义）；
/// - 未闭合围栏只裁掉文档末尾的空行；
/// - 非空结果以恰好一个 LF 结尾，空文档保持空串。
pub fn normalize_markdown(input: &str) -> String {
    if input.is_empty() {
        return String::new();
    }

    let normalized = normalize_newlines(input);
    if normalized.chars().all(is_js_whitespace) {
        return String::new();
    }

    let mut output: Vec<&str> = Vec::new();
    let mut fence: Option<FenceState> = None;
    let mut pending_blank = false;
    let mut has_content = false;

    for line in normalized.split('\n') {
        if let Some(active) = fence {
            output.push(line);
            if closes_fence(line, active) {
                fence = None;
            }
            continue;
        }

        if let Some(opened) = open_fence(line) {
            if pending_blank && has_content {
                output.push("");
            }
            pending_blank = false;
            has_content = true;
            output.push(line);
            fence = Some(opened);
            continue;
        }

        if is_blank_or_placeholder(line) {
            if has_content {
                pending_blank = true;
            }
            continue;
        }

        if pending_blank && has_content {
            output.push("");
        }
        pending_blank = false;
        has_content = true;
        output.push(line);
    }

    if output.is_empty() {
        return String::new();
    }

    // 未闭合围栏：只裁掉文件末尾的空行，让反复保存保持稳定；围栏内部其余行原样保留。
    if fence.is_some() {
        while output.last().copied() == Some("") {
            output.pop();
        }
    }

    let joined = output.join("\n");
    if joined.is_empty() {
        String::new()
    } else {
        joined + "\n"
    }
}

// ---------------------------------------------------------------------------
// extractSourceHeadings 移植
// ---------------------------------------------------------------------------

/// 去掉标题文本末尾可选的收尾 `#` 序列；对应 JS 的 `text.replace(/[ \t]+#+[ \t]*$/, '')`。
///
/// 收尾序列必须由至少一个空格 / 制表符开头，后面是一个或多个 `#`，可再跟空格 / 制表符直到行尾。
fn strip_closing_hash_sequence(text: &str) -> &str {
    let without_trailing_ws = text.trim_end_matches([' ', '\t']);
    let without_hashes = without_trailing_ws.trim_end_matches('#');
    if without_hashes.len() == without_trailing_ws.len() {
        // 末尾没有 `#` 序列。
        return text;
    }
    let before = without_hashes.trim_end_matches([' ', '\t']);
    if before.len() == without_hashes.len() {
        // `#` 前面没有空格 / 制表符，不构成收尾序列。
        return text;
    }
    before
}

/// 复现正则 `^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$` 中惰性分组 `(.+?)` 的切分：
/// 返回分组 1 捕获到的前缀；若不存在合法的收尾序列则返回整个 remainder。
fn heading_content_before_closing_sequence(remainder: &str) -> &str {
    let without_trailing_ws = remainder.trim_end_matches([' ', '\t']);
    let hash_start = without_trailing_ws.trim_end_matches('#').len();
    if hash_start == without_trailing_ws.len() {
        return remainder;
    }
    let Some(before_hashes) = without_trailing_ws.get(..hash_start) else {
        return remainder;
    };
    let run_start = before_hashes.trim_end_matches([' ', '\t']).len();
    if run_start == hash_start {
        // 末尾 `#` 序列之前不是空格 / 制表符。
        return remainder;
    }
    // 分组 1 至少要捕获一个字符；最早的合法切分点位于紧邻收尾 `#` 的空白段内。
    let split = if run_start >= 1 {
        run_start
    } else if hash_start >= 2 {
        1
    } else {
        return remainder;
    };
    remainder.get(..split).unwrap_or(remainder)
}

/// 解析一行 ATX 标题，返回 `(level, text)`；不是合法标题或标题文本为空时返回 `None`。
fn parse_atx_heading(line: &str) -> Option<(u8, &str)> {
    let bytes = line.as_bytes();
    let spaces = leading_spaces(line);
    if spaces > 3 {
        return None;
    }
    let tail = bytes.get(spaces..)?;
    let hash_count = tail.iter().take_while(|&&byte| byte == b'#').count();
    if hash_count == 0 || hash_count > 6 {
        return None;
    }
    let after_hashes = spaces + hash_count;
    let ws_len = bytes
        .get(after_hashes..)?
        .iter()
        .take_while(|&&byte| byte == b' ' || byte == b'\t')
        .count();
    if ws_len == 0 {
        return None;
    }
    let remainder = line.get(after_hashes + ws_len..)?;
    if remainder.is_empty() {
        return None;
    }
    // JS 的 `.` 不匹配 U+2028 / U+2029；归一换行后行内不可能再有 CR / LF。
    if remainder.contains('\u{2028}') || remainder.contains('\u{2029}') {
        return None;
    }

    let group = heading_content_before_closing_sequence(remainder);
    let text = trim_js(strip_closing_hash_sequence(group));
    if text.is_empty() {
        return None;
    }
    Some((hash_count as u8, text))
}

/// 围栏感知的 ATX 标题提取，与 `extractSourceHeadings` 完全一致。
///
/// 行号基于归一换行（CRLF / CR → LF）后的源码，0 起始；`pos` 为该行行首的 UTF-16
/// 码元偏移（与 JS `source.indexOf(...)` 的偏移口径一致；若标题有 1–3 个前导空格，
/// 偏移指向行首而不是 `#` 本身，与原实现相同）。
pub fn extract_source_headings(source: &str) -> Vec<SourceHeading> {
    let normalized = normalize_newlines(source);
    let mut headings = Vec::new();
    let mut fence: Option<FenceState> = None;
    let mut offset: usize = 0;

    for (index, line) in normalized.split('\n').enumerate() {
        if let Some(active) = fence {
            if closes_fence(line, active) {
                fence = None;
            }
            offset += line.encode_utf16().count() + 1;
            continue;
        }

        if let Some(opened) = open_fence(line) {
            fence = Some(opened);
            offset += line.encode_utf16().count() + 1;
            continue;
        }

        if let Some((level, text)) = parse_atx_heading(line) {
            headings.push(SourceHeading {
                level,
                text: text.to_owned(),
                line: index,
                pos: offset,
            });
        }
        offset += line.encode_utf16().count() + 1;
    }

    headings
}

// ---------------------------------------------------------------------------
// analyze_source：可见正文提取
// ---------------------------------------------------------------------------

/// 块级容器（开始标签）。这些标签的开始 / 结束处注入空白，避免相邻块、列表项、
/// 表格单元格的文本粘成一个词；行内标签（Emphasis / Strong / Strikethrough / Link 等）
/// 不注入，保持行内相邻文本的原始拼接结果。
fn is_block_tag(tag: &Tag<'_>) -> bool {
    matches!(
        tag,
        Tag::Paragraph
            | Tag::Heading { .. }
            | Tag::BlockQuote(_)
            | Tag::CodeBlock(_)
            | Tag::HtmlBlock
            | Tag::List(_)
            | Tag::Item
            | Tag::FootnoteDefinition(_)
            | Tag::DefinitionList
            | Tag::DefinitionListTitle
            | Tag::DefinitionListDefinition
            | Tag::Table(_)
            | Tag::TableHead
            | Tag::TableRow
            | Tag::TableCell
            | Tag::MetadataBlock(_)
    )
}

fn is_block_end(end: TagEnd) -> bool {
    matches!(
        end,
        TagEnd::Paragraph
            | TagEnd::Heading(_)
            | TagEnd::BlockQuote(_)
            | TagEnd::CodeBlock
            | TagEnd::HtmlBlock
            | TagEnd::List(_)
            | TagEnd::Item
            | TagEnd::FootnoteDefinition
            | TagEnd::DefinitionList
            | TagEnd::DefinitionListTitle
            | TagEnd::DefinitionListDefinition
            | TagEnd::Table
            | TagEnd::TableHead
            | TagEnd::TableRow
            | TagEnd::TableCell
            | TagEnd::MetadataBlock(_)
    )
}

/// 用 pulldown-cmark（CommonMark + GFM tables / strikethrough / tasklists）提取渲染后
/// 可见的纯文本：
/// - `Text` 与行内 `Code` 计入可见文本；代码块内部的 `Text` 同样计入（不含围栏标记与语言标识）；
/// - 图片（含引用式图片）从 `Start(Image)` 到匹配的 `End(Image)` 之间的 alt 文本整体跳过；
/// - 原始 HTML（块级与行内）、任务列表复选框、脚注引用不是可见文本，跳过；
/// - 软换行 / 硬换行 / 分隔线按空白处理；
/// - 块、列表项、表格单元格边界注入空格。
fn visible_markdown_text(source: &str) -> String {
    let options =
        Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS;
    let mut visible = String::new();
    let mut image_depth: usize = 0;

    for event in Parser::new_ext(source, options) {
        match event {
            Event::Start(tag) => match tag {
                Tag::Image { .. } => {
                    // TipTap's textBetween uses a space as leaf text for an image
                    // node, so adjacent words (`foo![mid](x)bar`) stay separate.
                    if image_depth == 0 {
                        visible.push(' ');
                    }
                    image_depth = image_depth.saturating_add(1);
                }
                other => {
                    if image_depth == 0 && is_block_tag(&other) {
                        visible.push(' ');
                    }
                }
            },
            Event::End(end) => match end {
                TagEnd::Image => {
                    image_depth = image_depth.saturating_sub(1);
                    if image_depth == 0 {
                        visible.push(' ');
                    }
                }
                other => {
                    if image_depth == 0 && is_block_end(other) {
                        visible.push(' ');
                    }
                }
            },
            Event::Text(text) | Event::Code(text) => {
                if image_depth == 0 {
                    visible.push_str(&text);
                }
            }
            Event::SoftBreak | Event::HardBreak | Event::Rule if image_depth == 0 => {
                visible.push(' ');
            }
            // HTML / 行内 HTML、任务列表标记、脚注引用以及未启用的数学事件都不是可见正文。
            _ => {}
        }
    }

    visible
}

/// 轻量源码分析：不构建 ProseMirror 文档，仅做一次 pulldown-cmark 拉取遍历、一次行扫描与一次归一化。
pub fn analyze_source(source: &str) -> SourceAnalysis {
    let visible = visible_markdown_text(source);
    SourceAnalysis {
        stats: count_text_stats(&visible),
        headings: extract_source_headings(source),
        normalized: normalize_markdown(source),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn stats(words: u32, chars: u32) -> TextStats {
        TextStats { words, chars }
    }

    fn heading(level: u8, text: &str, line: usize, pos: usize) -> SourceHeading {
        SourceHeading {
            level,
            text: text.to_owned(),
            line,
            pos,
        }
    }

    /// 测试内独立计算：目标子串在 `source` 中的 UTF-16 码元偏移（模拟 JS `indexOf`）。
    fn utf16_index_of(source: &str, needle: &str) -> usize {
        let byte_index = source.find(needle).expect("测试语料里应包含目标子串");
        source
            .get(..byte_index)
            .map(|prefix| prefix.encode_utf16().count())
            .unwrap_or(0)
    }

    // ---------- count_text_stats：镜像 tests/text.test.ts ----------

    #[test]
    fn counts_cjk_characters_individually_and_latin_digit_runs_as_one_word_each() {
        assert_eq!(count_text_stats("你好，世界"), stats(4, 5));
        assert_eq!(count_text_stats("Hello world"), stats(2, 10));
        assert_eq!(count_text_stats("你好Lullquill世界"), stats(5, 13));
        assert_eq!(count_text_stats("Rust 2024 版本"), stats(4, 10));
    }

    #[test]
    fn ignores_whitespace_and_punctuation_for_words_and_counts_non_whitespace_code_points() {
        assert_eq!(count_text_stats("  Hello,   world!  "), stats(2, 12));
        assert_eq!(count_text_stats("！？。，；："), stats(0, 6));
        assert_eq!(count_text_stats(""), stats(0, 0));
        assert_eq!(count_text_stats(" \n\t\u{3000} "), stats(0, 0));
    }

    #[test]
    fn handles_mixed_scripts_digits_and_supplementary_plane_characters() {
        assert_eq!(count_text_stats("こんにちは世界"), stats(7, 7));
        assert_eq!(count_text_stats("한국어 테스트"), stats(6, 6));
        assert_eq!(count_text_stats("v0.1.0"), stats(3, 6));
        assert_eq!(count_text_stats("Café déjà vu"), stats(3, 10));
        assert_eq!(count_text_stats("𠀀a"), stats(2, 2));
    }

    #[test]
    fn counts_katakana_and_hangul_syllables_adjacent_to_latin_runs() {
        assert_eq!(count_text_stats("カタカナabc"), stats(5, 7));
        assert_eq!(count_text_stats("abc한글def"), stats(4, 8));
        // 片假名中点 U+30FB 属于 Common 脚本：不成词、不切断两侧片假名（各自单独成词），但计入字符。
        assert_eq!(count_text_stats("カ・ナ"), stats(2, 3));
        // 全角数字属于 \p{N}，连续数字（含拉丁数字混排）算一个词。
        assert_eq!(count_text_stats("１２３"), stats(1, 3));
        assert_eq!(count_text_stats("A1B2"), stats(1, 4));
        assert_eq!(count_text_stats("123abc"), stats(1, 6));
    }

    #[test]
    fn non_latin_letters_symbols_and_underscores_do_not_form_words() {
        // 希腊字母 8 个 + 西里尔字母 6 个：都不是词，但每个码点都计入 chars。
        assert_eq!(count_text_stats("Ελληνικά Привет"), stats(0, 14));
        // 非拉丁字母会切断拉丁连续段。
        assert_eq!(count_text_stats("abcПриветdef"), stats(2, 12));
        // 下划线、连字符、撇号、@、# 都切断拉丁 / 数字连续段，且计入 chars。
        assert_eq!(count_text_stats("snake_case"), stats(2, 10));
        assert_eq!(count_text_stats("foo_bar_baz"), stats(3, 11));
        assert_eq!(count_text_stats("well-known"), stats(2, 10));
        assert_eq!(count_text_stats("it's"), stats(2, 4));
        assert_eq!(count_text_stats("#tag @me"), stats(2, 7));
        // emoji 与符号不计入 words，但每个标量值计入 chars（含补充平面与肤色修饰符）。
        assert_eq!(count_text_stats("👋🏽 ok"), stats(1, 4));
        assert_eq!(count_text_stats("ok ✅"), stats(1, 3));
    }

    #[test]
    fn combining_marks_count_as_chars_but_break_latin_runs() {
        // 组合尖音符 U+0301 的 Script 是 Inherited：不是拉丁字母，会切断连续段。
        assert_eq!(count_text_stats("Cafe\u{0301}"), stats(1, 5));
        assert_eq!(count_text_stats("a\u{0301}b"), stats(2, 3));
        // 预组合字符 é 属于拉丁脚本，不切断连续段。
        assert_eq!(count_text_stats("Café"), stats(1, 4));
    }

    #[test]
    fn whitespace_detection_matches_javascript_semantics() {
        // JS `\s` 认可的全部空白：制表 / 换行 / 垂直制表 / 换页 / 回车 / 空格 /
        // NBSP / OGHAM SPACE MARK / EN QUAD..HAIR SPACE / LS / PS / NARROW NBSP / MMSP / IDEOGRAPHIC SPACE / ZWNBSP。
        let js_whitespace = "\u{0009}\u{000A}\u{000B}\u{000C}\u{000D}\u{0020}\u{00A0}\u{1680}\
            \u{2000}\u{2001}\u{2002}\u{2003}\u{2004}\u{2005}\u{2006}\u{2007}\u{2008}\u{2009}\
            \u{200A}\u{2028}\u{2029}\u{202F}\u{205F}\u{3000}\u{FEFF}";
        assert_eq!(count_text_stats(js_whitespace), stats(0, 0));
        assert_eq!(count_text_stats(&format!("a{js_whitespace}b")), stats(2, 2));

        // U+0085 NEL 属于 Rust 的 char::is_whitespace，但 JS `\s` 不包含它：计为一个字符，不是空白也不是词。
        assert_eq!(count_text_stats("\u{0085}"), stats(0, 1));
        assert_eq!(count_text_stats("a\u{0085}b"), stats(2, 3));

        // U+200B ZERO WIDTH SPACE 在 JS 中也不是空白：计入 chars，并切断拉丁连续段。
        assert_eq!(count_text_stats("a\u{200B}b"), stats(2, 3));
    }

    #[test]
    fn han_numeric_characters_follow_javascript_regex_branch_precedence() {
        // U+3007 〇 同时是 Script=Han 与 \p{N}（Nl）。
        // 作为新匹配起点时，第一分支让它单独成词。
        assert_eq!(count_text_stats("〇"), stats(1, 1));
        assert_eq!(count_text_stats("〇〇"), stats(2, 2));
        assert_eq!(count_text_stats("〇A"), stats(2, 2));
        // 但紧随拉丁 / 数字连续段时，它被第二分支的 `[\p{Script=Latin}\p{N}]+` 吸收进同一段。
        assert_eq!(count_text_stats("A〇"), stats(1, 2));
        assert_eq!(count_text_stats("1〇2"), stats(1, 3));
        assert_eq!(count_text_stats("Ⅻ〇ZéZ"), stats(1, 5));
        // 其它汉数字（U+3021 〡、U+3022 〢 等）同理。
        assert_eq!(count_text_stats("A〡"), stats(1, 2));
        assert_eq!(count_text_stats("〡A"), stats(2, 2));
        // 非数字的汉字仍会把连续段拆开。
        assert_eq!(count_text_stats("A中B"), stats(3, 3));
    }

    #[test]
    fn text_stats_serializes_as_plain_words_and_chars_fields() {
        let value = serde_json::to_value(stats(338, 497)).unwrap();
        assert_eq!(value, json!({ "words": 338, "chars": 497 }));
        let keys: Vec<&String> = value.as_object().unwrap().keys().collect();
        assert_eq!(keys.len(), 2);
    }

    // ---------- normalize_markdown：镜像 tests/markdown.test.ts ----------

    #[test]
    fn normalizes_crlf_and_cr_and_gives_non_empty_documents_one_trailing_lf() {
        assert_eq!(
            normalize_markdown("# 标题\r\n\r\n正文\r\n"),
            "# 标题\n\n正文\n"
        );
        assert_eq!(normalize_markdown("第一行\r第二行"), "第一行\n第二行\n");
        assert_eq!(normalize_markdown("正文"), "正文\n");
    }

    #[test]
    fn returns_empty_string_for_empty_or_whitespace_only_input() {
        assert_eq!(normalize_markdown(""), "");
        assert_eq!(normalize_markdown("   \n\n\t\n"), "");
        // JS trim 把 NBSP、全角空格、U+FEFF 也当作空白。
        assert_eq!(normalize_markdown("\u{00A0}\u{3000}\u{FEFF}\n"), "");
    }

    #[test]
    fn collapses_blank_line_runs_outside_fences_and_trims_leading_and_trailing_blanks() {
        let input = "\n\n\n第一段\n\n\n\n第二段\n   \n\t\n\n第三段\n\n\n\n";
        assert_eq!(normalize_markdown(input), "第一段\n\n第二段\n\n第三段\n");
    }

    #[test]
    fn normalization_is_idempotent() {
        let input = "\n\n# 标题\n\n\n\n第一段\n\n\n```ts\nconst a = 1;\n\n\nconst b = 2;\n```\n\n\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n\n\n结尾";
        let once = normalize_markdown(input);
        assert_eq!(normalize_markdown(&once), once);
        assert_eq!(
            once,
            "# 标题\n\n第一段\n\n```ts\nconst a = 1;\n\n\nconst b = 2;\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n结尾\n"
        );
    }

    #[test]
    fn preserves_blank_lines_indentation_trailing_spaces_and_long_blank_runs_inside_fenced_code() {
        let code = "```rust\nfn main() {   \n    let a = 1;\n\n\n\n    let b = 2;\t\n}\n```";
        let input = format!("前言\n\n\n{code}\n\n\n\n后记\n\n\n");
        let output = normalize_markdown(&input);
        assert_eq!(output, format!("前言\n\n{code}\n\n后记\n"));
        assert!(output.contains("fn main() {   \n    let a = 1;\n\n\n\n    let b = 2;\t"));
    }

    #[test]
    fn handles_tilde_fences_and_longer_backtick_fences_and_preserves_backticks_inside_them() {
        let input = "~~~~md\n# not a heading\n\n\n\n```\ncode inside\n```\n~~~~\n\n\n\n段落\n\n\n";
        assert_eq!(
            normalize_markdown(input),
            "~~~~md\n# not a heading\n\n\n\n```\ncode inside\n```\n~~~~\n\n段落\n"
        );
        // 更长的反引号围栏：内部较短的 ``` 不能关闭它。
        let input = "````md\n```\nstill code\n\n\n````\n\n\n\n正文\n";
        assert_eq!(
            normalize_markdown(input),
            "````md\n```\nstill code\n\n\n````\n\n正文\n"
        );
    }

    #[test]
    fn does_not_treat_a_backtick_info_string_containing_a_backtick_as_a_fence() {
        let input = "```foo`bar\n\n\n\n正文\n\n\n";
        assert_eq!(normalize_markdown(input), "```foo`bar\n\n正文\n");
    }

    #[test]
    fn cleans_redundant_blank_lines_around_serialized_tables_and_keeps_table_rows() {
        let input = "前文\n\n\n\n| 名称 | 值 |\n| :--- | ---: |\n| A | 1 |\n\n\n\n后文\n\n\n";
        assert_eq!(
            normalize_markdown(input),
            "前文\n\n| 名称 | 值 |\n| :--- | ---: |\n| A | 1 |\n\n后文\n"
        );
    }

    #[test]
    fn treats_tiptap_nbsp_placeholders_as_blank_lines_outside_fences_only() {
        assert_eq!(normalize_markdown("结尾\n\n&nbsp;\n"), "结尾\n");
        assert_eq!(
            normalize_markdown("第一段\n\n&nbsp;\n\n&nbsp;\n\n第二段\n"),
            "第一段\n\n第二段\n"
        );
        assert_eq!(
            normalize_markdown("```txt\n&nbsp;\n\n&nbsp;\n```\n"),
            "```txt\n&nbsp;\n\n&nbsp;\n```\n"
        );
        assert_eq!(normalize_markdown("&nbsp;"), "");
    }

    #[test]
    fn nbsp_placeholders_are_case_insensitive_and_accept_real_nbsp_characters() {
        assert_eq!(normalize_markdown("&NBSP;"), "");
        assert_eq!(normalize_markdown("&NbSp;&nbsp;"), "");
        assert_eq!(normalize_markdown("\u{00A0}&nbsp;\u{00A0}"), "");
        assert_eq!(
            normalize_markdown("前\n\n&nbsp;\u{00A0}&NBSP;\n\n后\n"),
            "前\n\n后\n"
        );
        // 中间夹了普通空格就不再是「占位段落」，属于正文。
        assert_eq!(normalize_markdown("&nbsp; &nbsp;"), "&nbsp; &nbsp;\n");
        // 仅大小写 / 拼写相近的普通文字不是占位符。
        assert_eq!(normalize_markdown("&nbsp"), "&nbsp\n");
    }

    #[test]
    fn leaves_exactly_one_blank_line_between_blocks_produced_by_the_markdown_manager() {
        let serialized_by_manager = "\n| a | b |\n| - | - |\n| 1 | 2 |\n\n\n\n后文\n\n\n";
        assert_eq!(
            normalize_markdown(serialized_by_manager),
            "| a | b |\n| - | - |\n| 1 | 2 |\n\n后文\n"
        );
    }

    #[test]
    fn unclosed_fence_trims_trailing_empty_lines_but_keeps_interior_ones() {
        assert_eq!(normalize_markdown("```rust\ncode\n\n\n"), "```rust\ncode\n");
        assert_eq!(normalize_markdown("```\n\n\n"), "```\n");
        assert_eq!(
            normalize_markdown("\n\n```\nlet a = 1;\n\n\nlet b = 2;\n\n\n"),
            "```\nlet a = 1;\n\n\nlet b = 2;\n"
        );
        // 围栏内部以空格组成的行不是空串，不会被裁掉。
        assert_eq!(normalize_markdown("```\ncode\n   \n\n"), "```\ncode\n   \n");
    }

    #[test]
    fn closed_fence_followed_by_blanks_drops_the_blanks() {
        assert_eq!(
            normalize_markdown("```\ncode\n```\n\n\n\n后记\n"),
            "```\ncode\n```\n\n后记\n"
        );
        // 关闭标记后的行尾空格 / 制表符合法，且原样保留在输出中。
        assert_eq!(
            normalize_markdown("```\ncode\n```  \t\n\n\n后记"),
            "```\ncode\n```  \t\n\n后记\n"
        );
    }

    #[test]
    fn fence_markers_require_zero_to_three_leading_spaces_and_matching_characters() {
        // 四个前导空格不是围栏：它们是普通正文行，中间的空行照常折叠。
        assert_eq!(
            normalize_markdown("    ```\n\n\n\n    ```\n"),
            "    ```\n\n    ```\n"
        );
        // 零到三个前导空格可以开启围栏，行内缩进原样保留。
        assert_eq!(
            normalize_markdown("   ```\n\n\n  code\n   ```\n\n\n"),
            "   ```\n\n\n  code\n   ```\n"
        );
        // 反引号围栏里的 ~~~ 不能关闭它；波浪线围栏里的 ``` 也不能关闭它。
        assert_eq!(
            normalize_markdown("```\n~~~\n\n\n```\n\n\n正文"),
            "```\n~~~\n\n\n```\n\n正文\n"
        );
        assert_eq!(
            normalize_markdown("~~~\n```\n\n\n~~~\n\n\n正文"),
            "~~~\n```\n\n\n~~~\n\n正文\n"
        );
        // 更短的关闭标记不生效；更长的生效。
        assert_eq!(
            normalize_markdown("````\ncode\n```\n\n\nmore\n`````\n\n\n\n正文"),
            "````\ncode\n```\n\n\nmore\n`````\n\n正文\n"
        );
        // 关闭标记后面除了空格 / 制表符不能有别的内容。
        assert_eq!(
            normalize_markdown("```\ncode\n``` not closing\n\n\nstill code\n```\n\n\n正文"),
            "```\ncode\n``` not closing\n\n\nstill code\n```\n\n正文\n"
        );
    }

    #[test]
    fn inline_backticks_and_plain_text_do_not_open_fences() {
        assert_eq!(
            normalize_markdown("行内 ```code``` 不是围栏\n\n\n\n下一段\n"),
            "行内 ```code``` 不是围栏\n\n下一段\n"
        );
        assert_eq!(
            normalize_markdown("~~ 只有两个波浪线不是围栏"),
            "~~ 只有两个波浪线不是围栏\n"
        );
    }

    #[test]
    fn normalization_corpus_is_idempotent_and_ends_with_exactly_one_lf() {
        let corpus = [
            "",
            "正文",
            "# 标题\r\n\r\n正文\r\n",
            "第一行\r第二行",
            "   \n\n\t\n",
            "\n\n\n第一段\n\n\n\n第二段\n   \n\t\n\n第三段\n\n\n\n",
            "结尾\n\n&nbsp;\n",
            "&nbsp;",
            "```txt\n&nbsp;\n\n&nbsp;\n```\n",
            "````\ncode\n```\n\n\nmore\n`````\n尾\n",
            "~~~md\n# h\n\n\n~~~\n\n后",
            "```rust\nfn main() {\n\n\n}\n",
            "前言\r\n```\r\ncode  \r\n\r\n\r\n```\r\n后记",
        ];
        for input in corpus {
            let once = normalize_markdown(input);
            let twice = normalize_markdown(&once);
            assert_eq!(twice, once, "归一化应幂等：{input:?}");
            if once.is_empty() {
                assert_eq!(once, "");
            } else {
                assert!(once.ends_with('\n'), "非空结果应以 LF 结尾：{input:?}");
                assert!(!once.ends_with("\n\n"), "非空结果不应以空行结尾：{input:?}");
            }
        }
    }

    // ---------- extract_source_headings：镜像 tests/markdown.test.ts ----------

    #[test]
    fn extracts_atx_headings_with_levels_lines_and_offsets_while_ignoring_fenced_code() {
        let source =
            "# 标题\n\n正文\n\n```md\n# 代码里的井号不是标题\n```\n\n## 二级 ##\n### 三级\n";
        let headings = extract_source_headings(source);
        assert_eq!(
            headings,
            vec![
                heading(1, "标题", 0, 0),
                heading(2, "二级", 8, utf16_index_of(source, "## 二级")),
                heading(3, "三级", 9, utf16_index_of(source, "### 三级")),
            ]
        );
        // 显式锁定期望偏移：34 / 43 个 UTF-16 码元。
        assert_eq!(headings[1].pos, 34);
        assert_eq!(headings[2].pos, 43);
    }

    #[test]
    fn returns_no_headings_for_plain_text() {
        assert_eq!(
            extract_source_headings("没有标题\n#标签不是标题\n####### 七级不是标题"),
            Vec::new()
        );
        assert_eq!(extract_source_headings(""), Vec::new());
        assert_eq!(extract_source_headings("#\n## \n###\t\n"), Vec::new());
    }

    #[test]
    fn heading_offsets_are_utf16_code_units_with_chinese_and_emoji_before_them() {
        let source = "开头 😀 emoji\n\n## 第一节 🚀\n正文\n### 结尾 ###  \n";
        let headings = extract_source_headings(source);
        assert_eq!(
            headings,
            vec![heading(2, "第一节 🚀", 2, 13), heading(3, "结尾", 4, 26),]
        );
        // 若误用 UTF-8 字节偏移会得到明显更大的数字；与 JS 的 UTF-16 indexOf 对齐。
        assert_eq!(headings[0].pos, utf16_index_of(source, "## 第一节 🚀"));
        assert_eq!(headings[1].pos, utf16_index_of(source, "### 结尾"));
        let utf8_offset = source.find("## 第一节 🚀").unwrap();
        assert_ne!(headings[0].pos, utf8_offset);
    }

    #[test]
    fn heading_offsets_follow_normalized_line_endings_for_crlf_and_lone_cr() {
        let crlf = "# A\r\n\r\ntext 😀\r\n## B\r\n";
        assert_eq!(
            extract_source_headings(crlf),
            vec![heading(1, "A", 0, 0), heading(2, "B", 3, 13)]
        );

        let lone_cr = "# A\r\r## B\r### C";
        assert_eq!(
            extract_source_headings(lone_cr),
            vec![
                heading(1, "A", 0, 0),
                heading(2, "B", 2, 5),
                heading(3, "C", 3, 10),
            ]
        );
    }

    #[test]
    fn ignores_headings_inside_fences_of_all_kinds_including_unclosed_ones() {
        let source =
            "~~~\n# 波浪线里的标题\n~~~\n# 真正的标题\n```\n# 未闭合围栏里的标题\n## 也不是标题\n";
        assert_eq!(
            extract_source_headings(source),
            vec![heading(
                1,
                "真正的标题",
                3,
                utf16_index_of(source, "# 真正的标题")
            )]
        );

        // 反引号 info string 含反引号：不是围栏，后面的标题照常识别。
        let not_a_fence = "```foo`bar\n# 是标题\n";
        assert_eq!(
            extract_source_headings(not_a_fence),
            vec![heading(1, "是标题", 1, 11)]
        );

        // 波浪线 info string 可以包含反引号；内部标题被忽略。
        let tilde_info = "~~~`ok`\n# 不是标题\n~~~\n# 是标题\n";
        let headings = extract_source_headings(tilde_info);
        assert_eq!(
            headings,
            vec![heading(
                1,
                "是标题",
                3,
                utf16_index_of(tilde_info, "# 是标题")
            )]
        );

        // 更长的围栏需要不短于它的关闭标记；更短的 ``` 不关闭 ```` 围栏。
        let longer = "````\n# 隐藏\n```\n# 仍隐藏\n````\n# 可见\n";
        assert_eq!(
            extract_source_headings(longer),
            vec![heading(1, "可见", 5, utf16_index_of(longer, "# 可见"))]
        );

        // 带内容的「关闭行」不能关闭围栏。
        let not_closing = "```\n# 隐藏一\n``` not closing\n# 隐藏二\n```\n# 可见\n";
        assert_eq!(
            extract_source_headings(not_closing),
            vec![heading(1, "可见", 5, utf16_index_of(not_closing, "# 可见"))]
        );
    }

    #[test]
    fn trims_optional_closing_hash_sequences_like_the_typescript_regex() {
        let source = concat!(
            "## 二级 ##\n",
            "### 三级 ###\x20\x20\x20\n",
            "# foo#\n",
            "# foo ### bar\n",
            "# foo # #\n",
            "# C#\x20\x20\x20\n",
            "# 尾部仅空格\x20\x20\x20\n",
            "## 反引号 `#` 保留\n",
            "## **粗体** 原样保留\n",
            "###### 六级\n",
        );
        let headings = extract_source_headings(source);
        let texts: Vec<(u8, &str)> = headings
            .iter()
            .map(|item| (item.level, item.text.as_str()))
            .collect();
        assert_eq!(
            texts,
            vec![
                (2, "二级"),
                (3, "三级"),
                (1, "foo#"),
                (1, "foo ### bar"),
                (1, "foo"),
                (1, "C#"),
                (1, "尾部仅空格"),
                (2, "反引号 `#` 保留"),
                (2, "**粗体** 原样保留"),
                (6, "六级"),
            ]
        );
        for heading in &headings {
            assert!(heading.pos <= source.encode_utf16().count());
        }
    }

    #[test]
    fn handles_leading_spaces_tabs_and_heading_levels_like_typescript() {
        let source = "   ### 前导空格\n\t# 制表符不是标题\n#\t制表符分隔\n  # 一级缩进\n    # 四级缩进不是标题\n####### 七级不是标题\n#没有空格\n";
        let headings = extract_source_headings(source);
        assert_eq!(
            headings,
            vec![
                // 与原 JS 实现一致：pos 是行首偏移（包含 1–3 个前导空格），而不是 `#` 的位置。
                heading(3, "前导空格", 0, 0),
                heading(1, "制表符分隔", 2, utf16_index_of(source, "#\t制表符分隔")),
                heading(1, "一级缩进", 3, utf16_index_of(source, "  # 一级缩进")),
            ]
        );
    }

    #[test]
    fn heading_parsing_treats_hash_only_remainders_as_content_like_typescript() {
        // 原 TS 正则要求 `.+?` 至少捕获一个字符：`## ###` 的标题文本是 `###`，并非空标题。
        assert_eq!(
            extract_source_headings("# #\n## ###\n##  ##\n"),
            vec![
                heading(1, "#", 0, 0),
                heading(2, "###", 1, 4),
                heading(2, "##", 2, 11),
            ]
        );
    }

    // ---------- analyze_source：可见正文统计 ----------

    #[test]
    fn analyze_counts_rich_mixed_markdown_sample() {
        let source = "\
# 标题 Title

段落 with **加粗**、*斜体*、~~删除~~ 和 `code_x` 结束。

> 引用第一行
> 引用第二行

- 苹果
- 香蕉
  - [x] 完成 item
  - [ ] 待办

1. 第一项
2. second

阅读 [链接](https://example.com/path) 以及 ![替代文字](img.png) 完。

```rust
fn main() {
    let x = 1;
}
```

    indented code line

| 名称 | Value |
| :--- | ---: |
| 甲 | 42 |

---

<div>hidden</div>
";
        let analysis = analyze_source(source);
        // words: 标题(2)+Title(1)=3；段落 14；引用 10；无序/任务列表 9；有序列表 4；
        // 链接段落 7；围栏代码 5；缩进代码 3；表格 5 → 60。
        // chars: 标题 7；段落 24；引用 10；列表 12；有序列表 9；链接段落 8；
        // 围栏代码 17；缩进代码 16；表格 10 → 113。
        assert_eq!(analysis.stats, stats(60, 113));
        assert_eq!(analysis.headings, vec![heading(1, "标题 Title", 0, 0)]);
        assert_eq!(analysis.normalized, source);
    }

    #[test]
    fn links_count_only_their_visible_anchor_text() {
        assert_eq!(
            analyze_source("[链接](https://example.com)").stats,
            stats(2, 2)
        );
        assert_eq!(
            analyze_source("阅读 [GitHub 文档](https://github.com/a/b?x=1 \"标题\") 完毕").stats,
            count_text_stats("阅读 GitHub 文档 完毕")
        );
        // 引用式链接同样只统计锚文本，不统计引用标签或定义 URL。
        // 可见文本为「看 这里 吧」：4 个汉字词，4 个非空白字符。
        assert_eq!(
            analyze_source("看 [这里][ref] 吧\n\n[ref]: https://example.com/hidden \"t\"\n").stats,
            stats(4, 4)
        );
        // 自动链接的可见文本就是 URL 本身，应被统计。
        assert_eq!(
            analyze_source("<https://example.com>").stats,
            count_text_stats("https://example.com")
        );
    }

    #[test]
    fn images_are_not_counted_including_alt_text_reference_and_linked_images() {
        assert_eq!(analyze_source("![替代文字](img.png)").stats, stats(0, 0));
        assert_eq!(
            analyze_source("前 ![alt text](https://example.com/a.png \"标题\") 后").stats,
            stats(2, 2)
        );
        assert_eq!(
            analyze_source("![引用图片][pic]\n\n[pic]: https://example.com/p.png").stats,
            stats(0, 0)
        );
        // 链接包裹图片：锚文本为空（只有图片），图片 alt 也不计入。
        assert_eq!(
            analyze_source("[![alt](img.png)](https://example.com)").stats,
            stats(0, 0)
        );
        // 图片是叶子节点，在编辑器的可见纯文本中占一个空白：紧邻的 foo/bar 不粘连。
        assert_eq!(analyze_source("foo![mid](img.png)bar").stats, stats(2, 6));
    }

    #[test]
    fn emphasis_strikethrough_and_heading_markers_are_not_counted() {
        assert_eq!(analyze_source("**加粗**").stats, stats(2, 2));
        assert_eq!(analyze_source("*斜体*").stats, stats(2, 2));
        // 可见文本：加粗 和 斜体 → 5 个汉字词，5 个字符。
        assert_eq!(analyze_source("__加粗__ 和 _斜体_").stats, stats(5, 5));
        assert_eq!(analyze_source("~~删除线~~").stats, stats(3, 3));
        assert_eq!(analyze_source("~~strike~~").stats, stats(1, 6));
        // 可见文本「加粗、斜体、删除线」：2+2+3 = 7 个汉字词；顿号属于非空白字符，2+1+2+1+3 = 9 个字符。
        assert_eq!(
            analyze_source("**加粗**、*斜体*、~~删除线~~").stats,
            stats(7, 9)
        );
        assert_eq!(analyze_source("## **加粗** 标题").stats, stats(4, 4));
        // 标题与紧随其后的段落不能粘连成一个词。
        assert_eq!(analyze_source("# Foo\nbar").stats, stats(2, 6));
    }

    #[test]
    fn inline_code_is_visible_text_without_backticks() {
        assert_eq!(analyze_source("`inline code`").stats, stats(2, 10));
        // 行内代码里的星号按字面可见：4 个星号 + not(3) + bold(4) = 11 个非空白字符。
        assert_eq!(analyze_source("`**not bold**`").stats, stats(2, 11));
        // 对照：不加反引号时 `**` 是强调标记，不可见，只统计 not bold（2 词 7 字符）。
        assert_eq!(analyze_source("**not bold**").stats, stats(2, 7));
        assert_eq!(analyze_source("a`code`b").stats, stats(1, 6));
    }

    #[test]
    fn fenced_code_block_content_is_counted_without_fence_markers_or_info_string() {
        let source = "```python\nprint('hi')\n```\n";
        // 可见文本：print('hi')；语言标识 python、反引号都不计入。
        assert_eq!(analyze_source(source).stats, stats(2, 11));
        // 未标注语言的围栏与波浪线围栏同样只统计内容。
        assert_eq!(
            analyze_source("~~~\nlet it = 42;\n~~~").stats,
            count_text_stats("let it = 42;")
        );
        // 代码块内的 Markdown 记号是字面内容；`#` 不是空白，计入 chars（not heading 共 11 个非空白字符）。
        assert_eq!(
            analyze_source("```\n# not heading\n```").stats,
            stats(2, 11)
        );
        // 代码块内的 HTML 也是字面可见文本，而不是被跳过的 HTML 块。
        assert_eq!(
            analyze_source("```\n<div>kept</div>\n```").stats,
            count_text_stats("<div>kept</div>")
        );
    }

    #[test]
    fn indented_code_block_content_is_counted() {
        assert_eq!(analyze_source("    indented code line").stats, stats(3, 16));
        assert_eq!(
            analyze_source("前文\n\n    code here\n\n后文").stats,
            count_text_stats("前文 code here 后文")
        );
    }

    #[test]
    fn tables_ignore_pipes_delimiters_and_alignment_and_separate_cells() {
        let source = "| 名称 | Value |\n| :--- | ---: |\n| 甲 | 42 |\n";
        assert_eq!(analyze_source(source).stats, stats(5, 10));

        // 单元格之间必须注入空白：否则 ab/cd/ef/gh 会粘成一个词，1/2 会粘成数字 12。
        let tight = "|ab|cd|\n|---|---|\n|ef|gh|";
        assert_eq!(analyze_source(tight).stats, stats(4, 8));
        // 单元格分隔让 1 / 2 / 30 / 40 保持四个数字词；字符数为 1+1+2+2 = 6。
        let numbers = "| 1 | 2 |\n| --- | --- |\n| 30 | 40 |";
        assert_eq!(analyze_source(numbers).stats, stats(4, 6));

        // 单元格里的行内格式同样只统计可见文本。
        let formatted = "| **粗** | `x` |\n| --- | --- |\n| [链接](https://example.com) | ~~删~~ |";
        assert_eq!(analyze_source(formatted).stats, stats(5, 5));
    }

    #[test]
    fn list_markers_and_task_checkboxes_are_not_counted_and_items_do_not_merge() {
        assert_eq!(analyze_source("- foo\n- bar").stats, stats(2, 6));
        assert_eq!(analyze_source("- 苹果\n- 香蕉").stats, stats(4, 4));
        assert_eq!(analyze_source("1. first\n2. second").stats, stats(2, 11));
        assert_eq!(analyze_source("- [x] done\n- [ ] todo").stats, stats(2, 8));
        assert_eq!(
            analyze_source("- [x] 完成 item\n- [ ] 待办").stats,
            count_text_stats("完成 item 待办")
        );
        // 只有复选框、没有标签的任务项：复选框是渲染出来的控件，不是可见文本。
        // 注意末尾换行：pulldown-cmark 要求 `]` 后面是空白或换行才算任务标记；
        // 文件最后一行若既没有换行也没有标签，会被它当作普通文本。
        assert_eq!(analyze_source("- [x]\n- [ ]\n").stats, stats(0, 0));
        // 嵌套列表项与段落边界同样分隔。
        assert_eq!(
            analyze_source("- a\n  - b\n\n1. c").stats,
            count_text_stats("a b c")
        );
    }

    #[test]
    fn blockquotes_breaks_rules_and_separate_blocks_do_not_merge_words() {
        assert_eq!(analyze_source("> foo\n> bar").stats, stats(2, 6));
        assert_eq!(analyze_source("> foo\n>\n> bar").stats, stats(2, 6));
        // 软换行与硬换行都按空白处理。
        assert_eq!(analyze_source("foo\nbar").stats, stats(2, 6));
        assert_eq!(analyze_source("foo  \nbar").stats, stats(2, 6));
        assert_eq!(analyze_source("foo\\\nbar").stats, stats(2, 6));
        // 分隔线本身不产生词或字符，但两侧单词不会粘连。
        assert_eq!(analyze_source("before\n\n---\n\nafter").stats, stats(2, 11));
        assert_eq!(analyze_source("***").stats, stats(0, 0));
        // 连续段落。
        assert_eq!(analyze_source("foo\n\nbar\n\nbaz").stats, stats(3, 9));
    }

    #[test]
    fn raw_html_is_ignored() {
        assert_eq!(analyze_source("<div>hidden</div>").stats, stats(0, 0));
        assert_eq!(
            analyze_source("<div>\n# not a heading\nhidden text\n</div>\n\n可见").stats,
            stats(2, 2)
        );
        assert_eq!(
            analyze_source("a <span>b</span> c").stats,
            count_text_stats("a b c")
        );
        assert_eq!(analyze_source("<!-- comment -->").stats, stats(0, 0));
    }

    #[test]
    fn empty_whitespace_only_and_placeholder_documents_have_zero_stats() {
        for source in ["", "   ", "\n\n\t\n", "&nbsp;", "&nbsp;\n\n&nbsp;"] {
            let analysis = analyze_source(source);
            assert_eq!(analysis.stats, stats(0, 0), "输入：{source:?}");
            assert!(analysis.headings.is_empty(), "输入：{source:?}");
            if source.trim().is_empty() {
                assert_eq!(analysis.normalized, "", "输入：{source:?}");
            }
        }
        assert_eq!(analyze_source("&nbsp;").normalized, "");
        // 真实 NBSP 实体在渲染后是空白，不产生字符；前后的正文仍然统计。
        assert_eq!(analyze_source("结尾\n\n&nbsp;\n").stats, stats(2, 2));
    }

    #[test]
    fn analyze_source_returns_headings_normalized_and_stats_together() {
        let source = "# 标题 Title\r\n\r\n\r\n段落 **加粗** [链接](https://example.com)。\r\n\r\n## 第二节 ##\r\n";
        let analysis = analyze_source(source);
        assert_eq!(
            analysis.normalized,
            "# 标题 Title\n\n段落 **加粗** [链接](https://example.com)。\n\n## 第二节 ##\n"
        );
        assert_eq!(
            analysis.headings,
            vec![
                heading(1, "标题 Title", 0, 0),
                heading(
                    2,
                    "第二节",
                    5,
                    utf16_index_of(&normalize_newlines(source), "## 第二节")
                ),
            ]
        );
        // 标题「标题 Title」3 词 7 字符；段落可见文本「段落 加粗 链接。」6 词 7 字符；
        // 第二个标题「第二节」3 词 3 字符 → 合计 12 words，17 chars。
        assert_eq!(analysis.stats, stats(12, 17));
    }

    #[test]
    fn source_analysis_and_headings_serialize_with_the_bridge_field_names() {
        let analysis = analyze_source("# 标题\n\n正文 ok\n");
        let value = serde_json::to_value(&analysis).unwrap();
        assert_eq!(
            value,
            json!({
                "stats": { "words": 5, "chars": 6 },
                "headings": [{ "level": 1, "text": "标题", "line": 0, "pos": 0 }],
                "normalized": "# 标题\n\n正文 ok\n",
            })
        );
        let object = value.as_object().unwrap();
        assert_eq!(object.len(), 3);
    }

    #[test]
    fn pure_functions_do_not_panic_on_odd_or_adversarial_inputs() {
        let cases = [
            "",
            " ",
            "#",
            "##",
            "#######",
            "# ",
            "## ###",
            "## # # # # ",
            "```",
            "~~~",
            "````",
            "``` `",
            "~~~~~ info ~~~~~",
            "   ```\n\n\n",
            "    ```\n\n\n",
            "a\u{2028}b",
            "a\u{2029}b",
            "## title\u{2028}tail",
            "## title\u{2029}tail",
            "```info\u{2028}x\ncode\n```",
            "~~~info\u{2029}x\ncode\n~~~",
            "\u{FEFF}",
            "\u{0085}",
            "\u{200B}",
            "\u{0000}",
            "😀🚀𠀀👋🏽",
            "a\u{0301}\u{0302}b",
            "!#$%&'()*+,-./:;<=>?@[\\]^_`{|}~",
            "> quote\n> - [x] task\n> | a | b |\n> | - | - |\n> | 1 | 2 |",
            "[![a](b)](c) ![x][y] <http://e.com> <span>z</span> &nbsp;",
            "| a |\n| - |\n| b |\n| c | d | e |",
            "1. a\n1) b\n- c\n+ d\n* e\n- [X] f\n- [ ] g",
        ];
        for input in cases {
            let stats = count_text_stats(input);
            let _ = format!("{} {}", stats.words, stats.chars);
            let normalized = normalize_markdown(input);
            assert_eq!(
                normalize_markdown(&normalized),
                normalized,
                "输入：{input:?}"
            );
            let headings = extract_source_headings(input);
            for heading in &headings {
                assert!(!heading.text.is_empty());
                assert!((1..=6).contains(&heading.level));
                assert!(heading.pos <= normalize_newlines(input).encode_utf16().count());
            }
            let analysis = analyze_source(input);
            assert_eq!(analysis.normalized, normalized);
            assert_eq!(analysis.headings, headings);
        }
    }
}
