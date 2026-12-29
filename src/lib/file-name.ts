import { isBareIdentifier, preservedBlockAt } from './markdown';
import { PLATFORM, type DesktopPlatform } from './platform';
import { defaultSaveFileName } from './url';

/**
 * Pure helpers for Markdown file names and same-folder renames.
 *
 * The validation rules mirror the native `rename_markdown_file` command so
 * the rename dialog can give immediate inline feedback without a round trip.
 * Names are never trimmed or otherwise rewritten: a valid name is returned
 * exactly as typed.
 */

/** Canonical supported document extensions, shared with the native listing. */
export const MARKDOWN_EXTENSIONS = ['md', 'markdown', 'mdown', 'mkd', 'txt'];

/** Windows counts UTF-16 units, macOS and Linux count UTF-8 bytes. */
export const MARKDOWN_FILE_NAME_MAX_LENGTH = 255;
const utf8 = new TextEncoder();

const SUPPORTED_EXTENSIONS_HINT = '.md、.markdown、.mdown、.mkd、.txt';

/** Unicode whitespace, matching Rust's `char::is_whitespace` (not JS `trim`). */
const ONLY_WHITESPACE_RE = /^\p{White_Space}+$/u;
const EDGE_WHITESPACE_RE = /^\p{White_Space}|\p{White_Space}$/u;

/** Unicode General Category Cc (C0 controls, DEL and C1 controls). */
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f-\u009f]/;

/** Characters Windows forbids in a file name, excluding the separators checked separately. */
const RESERVED_CHAR_RE = /[:*?"<>|]/;

/**
 * Windows reserved device names, judged by the base before the first dot.
 * COM/LPT also reserve the superscript digits ¹ ² ³ on Windows; the native
 * command rejects those variants as well, so the frontend mirrors it.
 */
const RESERVED_DEVICE_RE = /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[0-9\u00b9\u00b2\u00b3]|LPT[0-9\u00b9\u00b2\u00b3])$/;

/** ASCII-only case folding, matching Rust's `to_ascii_uppercase`/`eq_ignore_ascii_case`. */
function asciiUpperCase(value: string): string {
  return value.replace(/[a-z]/g, char => char.toUpperCase());
}

function asciiLowerCase(value: string): string {
  return value.replace(/[A-Z]/g, char => char.toLowerCase());
}

export type MarkdownFileNameResult =
  | { ok: true; value: string }
  | { ok: false; error: string };

/**
 * Validate a proposed Markdown file name without modifying it.
 *
 * Rejects empty or whitespace-only names, names with leading/trailing
 * whitespace, `.`/`..`, trailing dots, control characters, path separators,
 * Windows-reserved characters and device names, overlong names, and
 * names whose last dot is missing, at index 0, or followed by
 * an unsupported extension. `.draft.md` is valid; `.md` is not.
 */
export function validateMarkdownFileName(raw: string, platform: DesktopPlatform = PLATFORM): MarkdownFileNameResult {
  if (raw.length === 0 || ONLY_WHITESPACE_RE.test(raw)) {
    return { ok: false, error: '新文件名不能为空，也不能只包含空白字符。' };
  }
  const length = platform === 'windows' ? raw.length : utf8.encode(raw).length;
  if (length > MARKDOWN_FILE_NAME_MAX_LENGTH) {
    const unit = platform === 'windows' ? '个 UTF-16 单元' : '字节';
    return {
      ok: false,
      error: `新文件名过长：最多允许 ${MARKDOWN_FILE_NAME_MAX_LENGTH} ${unit}（当前为 ${length}）。`,
    };
  }
  if (EDGE_WHITESPACE_RE.test(raw)) {
    return { ok: false, error: '新文件名不能以空白字符开头或结尾。' };
  }
  if (raw === '.' || raw === '..') {
    return { ok: false, error: '新文件名不能是“.”或“..”。' };
  }
  if (raw.endsWith('.')) {
    return { ok: false, error: '新文件名不能以点（.）结尾。' };
  }
  if (raw.includes('/') || raw.includes('\\')) {
    return { ok: false, error: '新文件名不能包含路径分隔符（/ 或 \\），只能是纯文件名，不能指定其它文件夹。' };
  }
  if (CONTROL_CHAR_RE.test(raw)) {
    return { ok: false, error: '新文件名不能包含控制字符。' };
  }
  if (RESERVED_CHAR_RE.test(raw)) {
    return { ok: false, error: '新文件名不能包含 Windows 保留字符（: * ? " < > |）。' };
  }
  // Windows ignores trailing spaces in the device base (`CON .md` is CON).
  // Trim only Unicode White_Space, like Rust's `str::trim_end` (not JS trimEnd).
  const base = raw.split('.', 1)[0].replace(/\p{White_Space}+$/u, '');
  if (RESERVED_DEVICE_RE.test(asciiUpperCase(base))) {
    return { ok: false, error: `新文件名不能使用 Windows 保留设备名“${base}”。` };
  }
  const lastDot = raw.lastIndexOf('.');
  if (lastDot < 0) {
    return {
      ok: false,
      error: `新文件名必须带受支持的 Markdown 扩展名（${SUPPORTED_EXTENSIONS_HINT}）。`,
    };
  }
  if (lastDot === 0) {
    return { ok: false, error: `新文件名“${raw}”无效：扩展名“${raw}”前必须有非空的文件名。` };
  }
  const extension = raw.slice(lastDot + 1);
  // Only ASCII letters fold: Unicode lookalikes such as U+212A KELVIN SIGN
  // must not turn into an accepted extension the backend would reject.
  if (!MARKDOWN_EXTENSIONS.includes(asciiLowerCase(extension))) {
    return {
      ok: false,
      error: `不支持的新文件扩展名“.${extension}”：只能使用受支持的 Markdown 扩展名（${SUPPORTED_EXTENSIONS_HINT}）。`,
    };
  }
  return { ok: true, value: raw };
}

/**
 * Replace the last path segment while keeping the original directory text,
 * including its separator style (`\`, `/` or mixed) and any repeated
 * separators. A bare file name has no directory to preserve.
 */
export function replaceFileNameInPath(path: string, newName: string): string {
  const separator = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return separator < 0 ? newName : `${path.slice(0, separator + 1)}${newName}`;
}

const MAX_SAVE_STEM_LENGTH = MARKDOWN_FILE_NAME_MAX_LENGTH - '.md'.length;
const WINDOWS_INVALID_FILENAME_RE = /[<>:"/\\|?*\u0000-\u001f\u007f-\u009f]/g;
const MARKDOWN_ESCAPE_RE = /\\([\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e])/g;
const BASIC_ENTITY_RE = /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|(lt|gt|quot|amp|apos|nbsp));/g;

function decodeEntityNumber(codePoint: number): string {
  if (!Number.isFinite(codePoint) || codePoint <= 0 || codePoint > 0x10ffff
      || (codePoint >= 0xd800 && codePoint <= 0xdfff)) {
    return '\uFFFD';
  }
  return String.fromCodePoint(codePoint);
}

function decodeBasicEntities(value: string): string {
  return value.replace(BASIC_ENTITY_RE, (match, decimal: string | undefined, hex: string | undefined, name: string | undefined) => {
    if (decimal !== undefined) return decodeEntityNumber(Number(decimal));
    if (hex !== undefined) return decodeEntityNumber(parseInt(hex, 16));
    switch (name) {
      case 'lt': return '<';
      case 'gt': return '>';
      case 'quot': return '"';
      case 'amp': return '&';
      case 'apos': return "'";
      case 'nbsp': return ' ';
      default: return match;
    }
  });
}

// Match each closing tag to one opener. An earlier literal with the same
// spelling, or an example inside a code span, still contributes to the name.
function stripHeadingTags(text: string): string {
  const parts = text.split(/(`[^`]*`|<\/?[a-z](?:[^<>"']|"[^"]*"|'[^']*')*>)/i);
  const open = new Map<string, number[]>();
  for (let index = 1; index < parts.length; index += 2) {
    const tag = parts[index];
    const match = /^<(\/?)([a-z][\w-]*)(?=[\s/>])/i.exec(tag);
    if (!match) continue;
    const name = match[2].toLowerCase();
    if (match[1]) {
      const start = open.get(name)?.pop();
      if (start !== undefined) parts[start] = '';
    } else if (!tag.endsWith('/>')) {
      const stack = open.get(name) ?? [];
      stack.push(index);
      open.set(name, stack);
      if (isBareIdentifier(tag)) continue;
    }
    parts[index] = '';
  }
  return parts.join('');
}

/** Reduce inline Markdown heading text to a readable filename stem. */
function cleanHeadingForFileStem(raw: string, platform: DesktopPlatform): string | null {
  const heading = raw
    .replace(/<!--.*?-->/g, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
    .replace(/<((?:https?:\/\/|mailto:)[^>\s]+)>/gi, '$1');
  let text = stripHeadingTags(heading)
    .replace(/__([^_]+?)__/g, '$1')
    .replace(/\*\*/g, '')
    .replace(/~~/g, '')
    .replace(/\*/g, '')
    .replace(/`/g, '')
    .replace(MARKDOWN_ESCAPE_RE, '$1');
  text = decodeBasicEntities(text)
    .replace(WINDOWS_INVALID_FILENAME_RE, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .trim();
  // encodeInto stops before the first code point that would exceed the budget.
  const limit = platform === 'windows'
    ? MAX_SAVE_STEM_LENGTH
    : utf8.encodeInto(text, new Uint8Array(MAX_SAVE_STEM_LENGTH)).read;
  text = text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '').replace(/[. ]+$/g, '');
  if (!text || text === '.' || text === '..') return null;
  const deviceBase = text.split('.', 1)[0].replace(/\p{White_Space}+$/u, '');
  if (RESERVED_DEVICE_RE.test(asciiUpperCase(deviceBase))) return null;
  return text;
}

/** First level-1 heading outside YAML front matter, fenced code and HTML comments. */
function firstMarkdownH1(markdown: string): string | null {
  const source = markdown.replace(/\r\n?/g, '\n');
  const block = preservedBlockAt(source, true);
  const lines = (block?.kind === 'yaml' ? source.slice(block.raw.length) : source).split('\n');

  let fence: { char: '`' | '~'; length: number } | null = null;
  let inComment = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (fence) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (close && close[1]![0] === fence.char && close[1]!.length >= fence.length) fence = null;
      continue;
    }
    if (inComment) {
      if (line.includes('-->')) inComment = false;
      continue;
    }
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (open) {
      fence = { char: open[1]![0] as '`' | '~', length: open[1]!.length };
      continue;
    }

    const atx = /^ {0,3}#[ \t]+(.+)$/.exec(line);
    if (atx) {
      const text = atx[1]!.replace(/[ \t]+#+[ \t]*$/, '').trim();
      if (text) return text;
      continue;
    }

    const next = lines[i + 1];
    if (next && /^ {0,3}=+[ \t]*$/.test(next)
      && line.trim()
      && !/^ {0,3}(?:>|[-+*][ \t]|\d{1,9}[.)][ \t]|#{1,6}[ \t]|`{3,}|~{3,})/.test(line)
      && !/^ {4}/.test(line)) {
      return line.trim();
    }
    if (line.includes('<!--') && !line.includes('-->')) inComment = true;
  }
  return null;
}

/**
 * Default filename for an unsaved document: its first H1 when usable, else the
 * existing fallback behaviour. The native Save dialog still lets the user edit
 * or replace the suggestion before any file is written.
 */
export function suggestedMarkdownFileName(markdown: string, fallbackTitle = '未命名', platform: DesktopPlatform = PLATFORM): string {
  const heading = firstMarkdownH1(markdown);
  const stem = heading ? cleanHeadingForFileStem(heading, platform) : null;
  return defaultSaveFileName(stem ?? fallbackTitle);
}
