import type { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { Transform } from '@tiptap/pm/transform';
import type { ImageAsset } from './image-bridge';
import { detectPlatform } from '../lib/platform';
import { preservedBlockAt } from '../lib/markdown';

/* -------------------------------------------------------------------------- */
/* Constants and basic file facts                                             */
/* -------------------------------------------------------------------------- */

export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'] as const;
export type ImageExtension = (typeof IMAGE_EXTENSIONS)[number];

export const SUPPORTED_IMAGE_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/bmp',
] as const;

/** Mirrors the backend ceiling; larger buffers never cross the IPC boundary. */
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const ASSETS_DIRECTORY = 'assets';
export const RECYCLE_DIRECTORY = '.lullquill-trash';
export const DEFAULT_IMAGE_ALT = '图片';

const EXTENSION_TO_MIME: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
};

/** Last path segment, accepting both Windows and POSIX separators. */
export function fileNameOfPath(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '');
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || trimmed || '';
}

/** Lower-case extension without the dot, or an empty string. */
export function fileExtension(fileName: string): string {
  const base = fileNameOfPath(fileName).trim();
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) {
    return '';
  }
  return base.slice(dot + 1).toLowerCase();
}

export function hasSupportedImageExtension(nameOrPath: string): boolean {
  return Object.prototype.hasOwnProperty.call(EXTENSION_TO_MIME, fileExtension(nameOrPath));
}

/** Alias with a file-oriented name. */
export function isImageFileName(name: string): boolean {
  return hasSupportedImageExtension(name);
}

/** Native drop paths only carry a name, so extensions are the filter. */
export function isImageFilePath(path: string): boolean {
  return hasSupportedImageExtension(path);
}

export interface ImageFileLike {
  name?: string | null;
  type?: string | null;
}

/** Any `image/*` MIME counts as an image, including formats the backend rejects. */
export function isImageMimeType(mime: string | null | undefined): boolean {
  return typeof mime === 'string' && mime.trim().toLowerCase().startsWith('image/');
}

/** True only for the raster formats the backend accepts. */
export function isSupportedImageMimeType(mime: string | null | undefined): boolean {
  if (typeof mime !== 'string') {
    return false;
  }
  const normalized = mime.split(';')[0].trim().toLowerCase();
  return (SUPPORTED_IMAGE_MIME_TYPES as readonly string[]).includes(normalized);
}

export function mimeTypeForFileName(fileName: string): string | null {
  const ext = fileExtension(fileName);
  return Object.prototype.hasOwnProperty.call(EXTENSION_TO_MIME, ext) ? EXTENSION_TO_MIME[ext] : null;
}

/**
 * Clipboard rule: a file is an image when its MIME starts with `image/`, or
 * when the MIME is empty and its filename has a supported raster extension.
 */
export function isImageFileLike(file: ImageFileLike): boolean {
  const type = typeof file.type === 'string' ? file.type.trim().toLowerCase() : '';
  if (type) {
    return type.startsWith('image/');
  }
  return hasSupportedImageExtension(file.name ?? '');
}

/**
 * Slightly more permissive rule for OS drag-and-drop, where some webviews
 * report `application/octet-stream` for files that still have an image name.
 */
export function isDroppableImageFile(file: ImageFileLike): boolean {
  const type = typeof file.type === 'string' ? file.type.split(';')[0].trim().toLowerCase() : '';
  if (type.startsWith('image/')) {
    return true;
  }
  if (!type || type === 'application/octet-stream') {
    return hasSupportedImageExtension(file.name ?? '');
  }
  return false;
}

/* -------------------------------------------------------------------------- */
/* Bytes and base64                                                           */
/* -------------------------------------------------------------------------- */

export type BinaryImageInput = ArrayBuffer | ArrayBufferView | Uint8Array;

/** Zero-copy view of any ArrayBuffer / typed array, respecting byte offsets. */
export function toUint8Array(data: BinaryImageInput): Uint8Array {
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  return new Uint8Array(data);
}

/** 32 KiB stays well under every engine's `Function.apply` argument limit. */
const BASE64_CHUNK_SIZE = 0x8000;

/**
 * Encode bytes as standard base64 (no data-URL prefix). Conversion is chunked
 * so a 20 MiB image never spreads hundreds of thousands of arguments over the
 * call stack.
 */
export function encodeBase64(data: BinaryImageInput): string {
  const bytes = toUint8Array(data);
  if (bytes.length === 0) {
    return '';
  }
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += BASE64_CHUNK_SIZE) {
    const end = Math.min(offset + BASE64_CHUNK_SIZE, bytes.length);
    const chunk = bytes.subarray(offset, end);
    binary += String.fromCharCode.apply(null, chunk as unknown as number[]);
  }
  return btoa(binary);
}

/** Decode base64 into bytes (used by tests and by callers validating payloads). */
export function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Exact byte comparison (no hashing/collision risk) used to collapse duplicate
 * clipboard snapshots of the same encoded image while keeping distinct files.
 */
export function areBytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) {
    return false;
  }
  for (let i = 0; i < left.byteLength; i += 1) {
    if (left[i] !== right[i]) {
      return false;
    }
  }
  return true;
}

/* -------------------------------------------------------------------------- */
/* Alt text and file names                                                    */
/* -------------------------------------------------------------------------- */

const MAX_ALT_LENGTH = 200;
const MAX_FILE_BASE_LENGTH = 80;
const CONTROL_AND_INVISIBLE_RE =
  /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
const WINDOWS_RESERVED_RE = /^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(?:\..*)?$/i;

/** Plain-text alt: single line, no control/invisible characters, bounded length. */
export function sanitizeAltText(input: string | null | undefined): string {
  if (typeof input !== 'string') {
    return '';
  }
  const cleaned = input.replace(CONTROL_AND_INVISIBLE_RE, ' ').replace(/\s+/g, ' ').trim();
  const chars = Array.from(cleaned);
  if (chars.length <= MAX_ALT_LENGTH) {
    return cleaned;
  }
  return chars.slice(0, MAX_ALT_LENGTH).join('').trimEnd();
}

/** Default alt derived from a file's base name; never empty. */
export function imageAltFromFileName(fileName: string | null | undefined): string {
  const base = fileNameOfPath(typeof fileName === 'string' ? fileName : '').normalize('NFC');
  const ext = fileExtension(base);
  const withoutExt = ext ? base.slice(0, -(ext.length + 1)) : base;
  return sanitizeAltText(withoutExt) || DEFAULT_IMAGE_ALT;
}

/** Escape alt text for Markdown image syntax (`![alt](src)`). */
export function escapeMarkdownAlt(alt: string): string {
  return alt.replace(/([\\[\]])/g, '\\$1');
}

function cleanFileBase(base: string): string {
  return base
    .replace(CONTROL_AND_INVISIBLE_RE, '')
    .replace(/[^\p{L}\p{M}\p{N}._-]+/gu, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+/, '')
    .replace(/[-.]+$/, '');
}

function limitCodePoints(value: string, max: number): string {
  const chars = Array.from(value);
  return chars.length <= max ? value : chars.slice(0, max).join('');
}

function normalizeFallbackExtension(extension: string): string {
  const cleaned = extension.trim().replace(/^\./, '').toLowerCase();
  return hasSupportedImageExtension(`placeholder.${cleaned}`) ? cleaned : 'png';
}

/**
 * Produce a safe file name that always ends in a supported raster extension.
 * Path segments, traversal, Windows-invalid characters, reserved device names
 * and Markdown-hostile characters are all folded into `-`/`_` or removed.
 * Unicode letters (for example Chinese names) are preserved.
 */
export function sanitizeImageFileName(input: string, fallbackExtension = 'png'): string {
  const raw = fileNameOfPath(typeof input === 'string' ? input : '').normalize('NFC').trim();
  const rawExtMatch = raw.match(/\.([A-Za-z0-9]+)$/);
  let ext: string;
  let base: string;
  if (rawExtMatch && hasSupportedImageExtension(`placeholder.${rawExtMatch[1]}`)) {
    ext = rawExtMatch[1].toLowerCase();
    base = raw.slice(0, rawExtMatch.index);
  } else {
    ext = normalizeFallbackExtension(fallbackExtension);
    base = raw;
  }

  let cleaned = cleanFileBase(base);
  if (!cleaned) {
    cleaned = 'image';
  }
  cleaned = limitCodePoints(cleaned, MAX_FILE_BASE_LENGTH).replace(/[-.]+$/g, '') || 'image';
  if (WINDOWS_RESERVED_RE.test(cleaned)) {
    cleaned = `_${cleaned}`;
  }
  return `${cleaned}.${ext}`;
}

export type RenameFileNameResult =
  | { ok: true; fileName: string }
  | { ok: false; error: string };

/**
 * Validate a user-supplied rename. A missing extension inherits the original
 * one; any supported raster extension is accepted (the backend permits keeping
 * or changing it, since it validates the same list). Unsupported extensions
 * and path separators are rejected before touching the gateway.
 */
export function normalizeRenamedImageFileName(
  input: string,
  originalFileName: string,
): RenameFileNameResult {
  const raw = input.trim();
  if (!raw) {
    return { ok: false, error: '文件名不能为空' };
  }
  if (/[\\/]/.test(raw)) {
    return { ok: false, error: '文件名不能包含路径分隔符' };
  }

  const originalExt = fileExtension(originalFileName) || 'png';
  const extMatch = raw.match(/\.([A-Za-z0-9]+)$/);
  let candidate = raw;
  if (extMatch) {
    const typedExt = extMatch[1].toLowerCase();
    if (!hasSupportedImageExtension(`placeholder.${typedExt}`)) {
      return {
        ok: false,
        error: '不支持的图片格式，请使用 .png、.jpg、.jpeg、.gif、.webp 或 .bmp 扩展名',
      };
    }
  } else {
    candidate = `${raw}.${originalExt}`;
  }

  const fileName = sanitizeImageFileName(candidate, originalExt);
  return { ok: true, fileName };
}

/* -------------------------------------------------------------------------- */
/* Markdown asset references                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Format a relative path as a Markdown link destination. Unicode stays raw
 * (the asset protocol resolves it verbatim); only characters that would break
 * the destination are percent-encoded.
 */
export function formatAssetDestination(rawPath: string): string {
  let value = rawPath.trim().replace(/\\/g, '/');
  if (!value) {
    return '';
  }
  value = value.replace(/[%\u0000-\u0020\u007f#?<>"]/g, char => {
    if (char === '%') {
      return '%25';
    }
    if (char === '#') {
      return '%23';
    }
    if (char === '?') {
      return '%3F';
    }
    if (char === '<') {
      return '%3C';
    }
    if (char === '>') {
      return '%3E';
    }
    if (char === '"') {
      return '%22';
    }
    return encodeURIComponent(char);
  });
  if (!hasBalancedParentheses(value)) {
    value = value.replace(/\(/g, '%28').replace(/\)/g, '%29');
  }
  return value;
}

function hasBalancedParentheses(value: string): boolean {
  let depth = 0;
  for (const char of value) {
    if (char === '(') {
      depth += 1;
    } else if (char === ')') {
      depth -= 1;
      if (depth < 0) {
        return false;
      }
    }
  }
  return depth === 0;
}

function decodeHtmlEntities(value: string): string {
  const named: Record<string, string> = {
    amp: '&',
    quot: '"',
    apos: "'",
    lt: '<',
    gt: '>',
  };
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X'
        ? Number.parseInt(body.slice(2), 16)
        : Number.parseInt(body.slice(1), 10);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return match;
        }
      }
      return match;
    }
    const replacement = named[body.toLowerCase()];
    return replacement ?? match;
  });
}

function escapeHtmlAttribute(value: string, quote: '"' | "'" | ''): string {
  const escaped = value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  if (quote === '"') {
    return escaped.replace(/"/g, '&quot;');
  }
  if (quote === "'") {
    return escaped.replace(/'/g, '&#39;');
  }
  return formatAssetDestination(value);
}

function unescapeMarkdownDestination(raw: string): string {
  if (!raw.includes('\\')) return raw;
  let result = '';
  for (let i = 0; i < raw.length; i += 1) {
    const char = raw[i];
    if (char === '\\' && i + 1 < raw.length) {
      const next = raw[i + 1];
      const code = next.charCodeAt(0);
      if ((code >= 0x21 && code <= 0x2f) || (code >= 0x3a && code <= 0x40)
        || (code >= 0x5b && code <= 0x60) || (code >= 0x7b && code <= 0x7e)) {
        result += next;
        i += 1;
        continue;
      }
    }
    result += char;
  }
  return result;
}

/**
 * Normalize a raw image source to the canonical `assets/<file>` key used by
 * the backend, or return null when it is not a local asset reference.
 * Handles `./assets/…`, angle-bracket destinations, percent encoding, query
 * strings and fragments. External URLs, data URIs and parent traversal are
 * ignored.
 */
export function normalizeAssetReference(rawSrc: string): string | null {
  let value = typeof rawSrc === 'string' ? rawSrc.trim() : '';
  if (!value) {
    return null;
  }
  if (value.startsWith('<') && value.endsWith('>')) {
    value = value.slice(1, -1).trim();
  }
  const cut = value.search(/[?#]/);
  if (cut >= 0) {
    value = value.slice(0, cut);
  }
  value = value.replace(/\\/g, '/');
  try {
    value = decodeURIComponent(value);
  } catch {
    // Keep the raw text when the percent escapes are malformed.
  }
  value = value.replace(/^(?:\.\/)+/, '');
  if (!value.startsWith(`${ASSETS_DIRECTORY}/`)) {
    return null;
  }
  const rest = value.slice(ASSETS_DIRECTORY.length + 1).replace(/\/+/g, '/');
  if (!rest || rest.endsWith('/')) {
    return null;
  }
  const segments = rest.split('/');
  if (segments.some(segment => !segment || segment === '.' || segment === '..')) {
    return null;
  }
  if (!hasSupportedImageExtension(segments[segments.length - 1])) {
    return null;
  }
  return `${ASSETS_DIRECTORY}/${segments.join('/')}`;
}

type TokenKind = 'inline' | 'html' | 'definition' | 'reference';

interface ImageToken {
  kind: TokenKind;
  /** Destination at the source level, if this token owns an editable range. */
  src: string;
  start: number;
  destStart: number;
  destEnd: number;
  angle: boolean;
  quote?: '"' | "'" | '';
}

interface Range {
  start: number;
  end: number;
}

function isAsciiPunctuation(char: string | undefined): boolean {
  if (!char) {
    return false;
  }
  const code = char.charCodeAt(0);
  return (code >= 0x21 && code <= 0x2f)
    || (code >= 0x3a && code <= 0x40)
    || (code >= 0x5b && code <= 0x60)
    || (code >= 0x7b && code <= 0x7e);
}

function mergeRanges(ranges: readonly Range[]): Range[] {
  const sorted = ranges
    .filter(range => range.end > range.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Range[] = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) {
      if (range.end > last.end) {
        last.end = range.end;
      }
    } else {
      merged.push({ start: range.start, end: range.end });
    }
  }
  return merged;
}

function invertRanges(ranges: readonly Range[], length: number): Range[] {
  const gaps: Range[] = [];
  let cursor = 0;
  for (const range of mergeRanges(ranges)) {
    if (range.start > cursor) {
      gaps.push({ start: cursor, end: Math.min(range.start, length) });
    }
    cursor = Math.max(cursor, range.end);
    if (cursor >= length) {
      break;
    }
  }
  if (cursor < length) {
    gaps.push({ start: cursor, end: length });
  }
  return gaps.filter(gap => gap.end > gap.start);
}

function isInsideRanges(ranges: readonly Range[], index: number): boolean {
  let low = 0;
  let high = ranges.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const range = ranges[mid];
    if (index < range.start) {
      high = mid - 1;
    } else if (index >= range.end) {
      low = mid + 1;
    } else {
      return true;
    }
  }
  return false;
}

function normalizeReferenceLabel(label: string): string {
  return label.trim().replace(/\s+/g, ' ').toLowerCase();
}

/* -------------------------------------------------------------------------- */
/* Block structure: containers, fenced/indented code and link definitions     */
/* -------------------------------------------------------------------------- */

interface QuotePrefix {
  /** Index in the raw line immediately after the consumed `>` markers. */
  index: number;
  depth: number;
}

function consumeQuoteMarkers(raw: string, maxDepth = Number.POSITIVE_INFINITY): QuotePrefix {
  let index = 0;
  let depth = 0;
  while (depth < maxDepth) {
    let probe = index;
    let spaces = 0;
    while (probe < raw.length && raw[probe] === ' ' && spaces < 3) {
      probe += 1;
      spaces += 1;
    }
    if (raw[probe] !== '>') {
      break;
    }
    probe += 1;
    if (raw[probe] === ' ' || raw[probe] === '\t') {
      probe += 1;
    }
    index = probe;
    depth += 1;
  }
  return { index, depth };
}

interface IndentInfo {
  columns: number;
  index: number;
}

function measureIndent(raw: string, start: number): IndentInfo {
  let columns = 0;
  let index = start;
  while (index < raw.length) {
    const char = raw[index];
    if (char === ' ') {
      columns += 1;
      index += 1;
    } else if (char === '\t') {
      columns += 4 - (columns % 4);
      index += 1;
    } else {
      break;
    }
  }
  return { columns, index };
}

function skipIndentColumns(raw: string, start: number, columnsToSkip: number): number {
  let index = start;
  let skipped = 0;
  while (index < raw.length && skipped < columnsToSkip) {
    const char = raw[index];
    if (char === ' ') {
      skipped += 1;
      index += 1;
    } else if (char === '\t') {
      skipped += 4 - (skipped % 4);
      index += 1;
    } else {
      break;
    }
  }
  return index;
}

interface BlockLinePrefix {
  quote: QuotePrefix;
  /** Index where block content begins after quote/list markers. */
  index: number;
  /** Column (from the quote-stripped start) of `index`. */
  column: number;
  hasListMarker: boolean;
  /** Required indentation column for continuation lines of the innermost item. */
  listIndent: number;
}

/**
 * Strip blockquote markers, the active list-item indentation and any list
 * markers that begin a new item on this line. The remainder is the block
 * content used for fence/definition/indented-code detection; inline scanning
 * still runs over the whole original line so list images are found normally.
 */
function parseBlockLinePrefix(raw: string, activeListIndent = 0): BlockLinePrefix {
  const quote = consumeQuoteMarkers(raw);
  let index = quote.index;
  let column = 0;
  if (activeListIndent > 0) {
    const indent = measureIndent(raw, index);
    if (indent.columns >= activeListIndent) {
      index = skipIndentColumns(raw, index, activeListIndent);
      column = activeListIndent;
    }
  }

  let hasListMarker = false;
  let listIndent = activeListIndent;
  for (let guard = 0; guard < 8; guard += 1) {
    let probe = index;
    let spaces = 0;
    while (probe < raw.length && raw[probe] === ' ' && spaces < 4) {
      probe += 1;
      spaces += 1;
    }
    if (spaces > 3) {
      break;
    }
    const marker = raw.slice(probe).match(/^(?:[-+*]|\d{1,9}[.)])(?=[ \t]|$)/);
    if (!marker) {
      break;
    }
    const markerLength = marker[0].length;
    const markerEnd = probe + markerLength;
    let whitespaceEnd = markerEnd;
    let whitespaceColumns = 0;
    while (whitespaceEnd < raw.length && (raw[whitespaceEnd] === ' ' || raw[whitespaceEnd] === '\t')) {
      whitespaceColumns += raw[whitespaceEnd] === '\t'
        ? 4 - ((column + spaces + markerLength + whitespaceColumns) % 4)
        : 1;
      whitespaceEnd += 1;
    }
    let paddingColumns = whitespaceColumns;
    let contentIndex = whitespaceEnd;
    if (whitespaceEnd === markerEnd) {
      paddingColumns = 0;
    } else if (whitespaceColumns > 4) {
      // CommonMark: only one space is marker padding; the rest is content
      // indentation (which may make the item body an indented code block).
      paddingColumns = 1;
      contentIndex = markerEnd + 1;
    }
    column = column + spaces + markerLength + paddingColumns;
    index = contentIndex;
    hasListMarker = true;
    listIndent = column;
    if (index >= raw.length) {
      break;
    }
  }
  return { quote, index, column, hasListMarker, listIndent };
}

function detectFenceOpen(content: string): { char: '`' | '~'; length: number } | null {
  const match = content.match(/^(`{3,}|~{3,})(.*)$/);
  if (!match) {
    return null;
  }
  const marker = match[1];
  const info = match[2];
  if (marker[0] === '`' && info.includes('`')) {
    return null;
  }
  return { char: marker[0] as '`' | '~', length: marker.length };
}

function isFenceCloseLine(rest: string, fence: { char: string; length: number }): boolean {
  let index = 0;
  while (index < rest.length && index < 3 && rest[index] === ' ') {
    index += 1;
  }
  let count = 0;
  while (rest[index + count] === fence.char) {
    count += 1;
  }
  if (count < fence.length) {
    return false;
  }
  return /^[ \t]*\r?$/.test(rest.slice(index + count));
}

interface FenceState {
  char: '`' | '~';
  length: number;
  start: number;
  quoteDepth: number;
  listIndent: number;
}

interface ListContext {
  indent: number;
  quoteDepth: number;
}

/**
 * Ranges of fenced code blocks (including fences nested in blockquotes/list
 * items) and four-space indented code blocks. These ranges are never treated
 * as live image syntax.
 */
function findCodeBlockRanges(markdown: string): Range[] {
  const ranges: Range[] = [];
  const length = markdown.length;
  if (length === 0) {
    return ranges;
  }
  let fence: FenceState | null = null;
  let listContext: ListContext | null = null;
  let inParagraph = false;
  let lineStart = 0;

  while (lineStart < length) {
    const newline = markdown.indexOf('\n', lineStart);
    const rawEnd = newline >= 0 ? newline : length;
    const lineEndIncludingNewline = newline >= 0 ? newline + 1 : length;
    const rawWithCr = markdown.slice(lineStart, rawEnd);
    const raw = rawWithCr.endsWith('\r') ? rawWithCr.slice(0, -1) : rawWithCr;

    if (fence) {
      const quote = consumeQuoteMarkers(raw, fence.quoteDepth);
      const withinQuote = quote.depth >= fence.quoteDepth;
      let contentIndex = -1;
      if (withinQuote) {
        const indent = measureIndent(raw, quote.index);
        const blankAfterQuote = raw.slice(quote.index).trim() === '';
        if (blankAfterQuote && indent.columns < fence.listIndent) {
          // A blank line stays inside the fenced block as long as the quote
          // container marker (if any) was present.
          inParagraph = false;
          lineStart = lineEndIncludingNewline;
          continue;
        }
        if (indent.columns >= fence.listIndent) {
          contentIndex = skipIndentColumns(raw, quote.index, fence.listIndent);
        }
      }
      if (withinQuote && contentIndex >= 0) {
        if (isFenceCloseLine(raw.slice(contentIndex), fence)) {
          ranges.push({ start: fence.start, end: lineEndIncludingNewline });
          fence = null;
          inParagraph = false;
        }
        lineStart = lineEndIncludingNewline;
        continue;
      }
      // The enclosing blockquote/list item ended before this line.
      ranges.push({ start: fence.start, end: lineStart });
      fence = null;
      listContext = null;
      inParagraph = false;
      // Fall through and process the current line as a fresh block line.
    }

    let activeListIndent = 0;
    if (listContext) {
      const quote = consumeQuoteMarkers(raw);
      if (quote.depth === listContext.quoteDepth) {
        activeListIndent = listContext.indent;
      } else {
        listContext = null;
        inParagraph = false;
      }
    }

    const prefix = parseBlockLinePrefix(raw, activeListIndent);
    if (prefix.hasListMarker) {
      listContext = { indent: prefix.listIndent, quoteDepth: prefix.quote.depth };
    } else if (listContext && activeListIndent > 0 && prefix.column < activeListIndent) {
      listContext = null;
    }

    const afterContent = raw.slice(prefix.index);
    if (raw.slice(prefix.quote.index).trim() === '' || afterContent.trim() === '') {
      if (listContext) {
        const quote = consumeQuoteMarkers(raw);
        if (quote.depth < listContext.quoteDepth) {
          listContext = null;
        }
      }
      inParagraph = false;
      lineStart = lineEndIncludingNewline;
      continue;
    }

    const trailingIndent = measureIndent(raw, prefix.index);
    const contentIndex = trailingIndent.index;
    const content = raw.slice(contentIndex);
    const indentColumns = trailingIndent.columns;

    if (prefix.hasListMarker) {
      // A new list item starts a fresh block container.
      inParagraph = false;
    }

    if (indentColumns <= 3) {
      const opened = detectFenceOpen(content);
      if (opened) {
        fence = {
          char: opened.char,
          length: opened.length,
          start: lineStart,
          quoteDepth: prefix.quote.depth,
          listIndent: listContext ? listContext.indent : 0,
        };
        inParagraph = false;
        lineStart = lineEndIncludingNewline;
        continue;
      }
    }

    if (indentColumns >= 4 && !inParagraph) {
      ranges.push({ start: lineStart, end: lineEndIncludingNewline });
      inParagraph = false;
      lineStart = lineEndIncludingNewline;
      continue;
    }

    const looksLikeBlockStart = indentColumns <= 3 && (
      /^#{1,6}(?:[ \t]|$)/.test(content)
      || /^([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(content)
    );
    inParagraph = !looksLikeBlockStart;
    lineStart = lineEndIncludingNewline;
  }

  if (fence) {
    ranges.push({ start: fence.start, end: length });
  }
  return mergeRanges(ranges);
}

function findHtmlCommentRanges(markdown: string, excludedRanges: readonly Range[]): Range[] {
  const ranges: Range[] = [];
  for (const gap of invertRanges(excludedRanges, markdown.length)) {
    let i = gap.start;
    while (i < gap.end) {
      const char = markdown[i];
      if (char === '\\' && i + 1 < gap.end && isAsciiPunctuation(markdown[i + 1])) {
        i += 2;
        continue;
      }
      if (char === '<' && markdown.startsWith('<!--', i)) {
        const commentEnd = markdown.indexOf('-->', i + 4);
        const end = commentEnd >= 0 && commentEnd + 3 <= gap.end ? commentEnd + 3 : gap.end;
        ranges.push({ start: i, end });
        i = end;
        continue;
      }
      i += 1;
    }
  }
  return ranges;
}

/**
 * Ranges of inline code spans and HTML comments outside code blocks and
 * definition lines. Backslash escapes outside code spans are honoured so an
 * escaped backtick (`\``) never opens a code span.
 */
function findInlineCodeAndCommentRanges(markdown: string, excludedRanges: readonly Range[]): Range[] {
  const ranges: Range[] = [];
  for (const gap of invertRanges(excludedRanges, markdown.length)) {
    let i = gap.start;
    while (i < gap.end) {
      const char = markdown[i];
      if (char === '\\' && i + 1 < gap.end && isAsciiPunctuation(markdown[i + 1])) {
        i += 2;
        continue;
      }
      if (char === '`') {
        let run = 1;
        while (i + run < gap.end && markdown[i + run] === '`') {
          run += 1;
        }
        let j = i + run;
        let closed = -1;
        while (j < gap.end) {
          if (markdown[j] === '`') {
            let closeRun = 1;
            while (j + closeRun < gap.end && markdown[j + closeRun] === '`') {
              closeRun += 1;
            }
            if (closeRun === run) {
              closed = j + closeRun;
              break;
            }
            j += closeRun;
            continue;
          }
          // Inside a code span backslashes are literal; only an exact-length
          // backtick run closes it.
          j += 1;
        }
        if (closed > 0) {
          ranges.push({ start: i, end: closed });
          i = closed;
        } else {
          i += run;
        }
        continue;
      }
      if (char === '<' && markdown.startsWith('<!--', i)) {
        const commentEnd = markdown.indexOf('-->', i + 4);
        const end = commentEnd >= 0 && commentEnd + 3 <= gap.end ? commentEnd + 3 : gap.end;
        ranges.push({ start: i, end });
        i = end;
        continue;
      }
      i += 1;
    }
  }
  return ranges;
}

interface DefinitionInfo {
  label: string;
  src: string;
  destStart: number;
  destEnd: number;
  angle: boolean;
}

/**
 * Parse a link reference definition whose container/list prefix has already
 * been removed. `line` starts at the block content; `lineStart` is its
 * absolute offset in the document.
 */
function parseDefinitionLine(line: string, lineStart: number): DefinitionInfo | null {
  const match = line.match(/^ {0,3}\[((?:[^\\\[\]]|\\.)+)\]:[ \t]*(.*)$/);
  if (!match) {
    return null;
  }
  const rawLabel = match[1].replace(/\\([!-/:-@[-`{-~])/g, '$1');
  const label = normalizeReferenceLabel(rawLabel);
  if (!label || label.startsWith('^')) {
    return null;
  }
  const rest = match[2];
  const restOffset = lineStart + match[0].length - rest.length;
  let p = 0;
  while (p < rest.length && (rest[p] === ' ' || rest[p] === '\t')) {
    p += 1;
  }
  if (p >= rest.length) {
    return null;
  }

  let destStart = 0;
  let destEnd = 0;
  let angle = false;
  let rawValue = '';
  if (rest[p] === '<') {
    angle = true;
    let k = p + 1;
    let closed = false;
    while (k < rest.length) {
      if (rest[k] === '\\' && k + 1 < rest.length) {
        k += 2;
        continue;
      }
      if (rest[k] === '>') {
        closed = true;
        break;
      }
      if (rest[k] === '<') {
        return null;
      }
      k += 1;
    }
    if (!closed) {
      return null;
    }
    destStart = restOffset + p + 1;
    destEnd = restOffset + k;
    rawValue = rest.slice(p + 1, k);
    p = k + 1;
  } else {
    let k = p;
    let depth = 0;
    while (k < rest.length) {
      const char = rest[k];
      if (char === '\\' && k + 1 < rest.length) {
        k += 2;
        continue;
      }
      if (char === ' ' || char === '\t') {
        break;
      }
      if (char === '(') {
        depth += 1;
      } else if (char === ')') {
        if (depth === 0) {
          return null;
        }
        depth -= 1;
      }
      k += 1;
    }
    if (k === p || depth !== 0) {
      return null;
    }
    destStart = restOffset + p;
    destEnd = restOffset + k;
    rawValue = rest.slice(p, k);
    p = k;
  }

  // Only whitespace (and an optional title) may follow the destination.
  // The title is literal text for inline purposes: an image-looking string
  // inside it is never parsed as an image (the whole definition line is
  // excluded from inline scanning).
  if (p < rest.length) {
    if (rest[p] !== ' ' && rest[p] !== '\t') {
      return null;
    }
    while (p < rest.length && (rest[p] === ' ' || rest[p] === '\t')) {
      p += 1;
    }
    if (p < rest.length) {
      const opener = rest[p];
      const closer = opener === '(' ? ')' : opener;
      if (opener !== '"' && opener !== "'" && opener !== '(') {
        return null;
      }
      let k = p + 1;
      let closed = false;
      while (k < rest.length) {
        if (rest[k] === '\\' && k + 1 < rest.length) {
          k += 2;
          continue;
        }
        if (rest[k] === closer) {
          closed = true;
          break;
        }
        k += 1;
      }
      if (!closed || rest.slice(k + 1).trim() !== '') {
        return null;
      }
    }
  }

  return {
    label,
    src: unescapeMarkdownDestination(rawValue),
    destStart,
    destEnd,
    angle,
  };
}

interface MarkdownScan {
  /** Code blocks, definition lines, comments and inline code spans. */
  ignored: Range[];
  definitions: Map<string, DefinitionInfo>;
  definitionTokens: ImageToken[];
}

function scanMarkdown(markdown: string): MarkdownScan {
  if (typeof markdown !== 'string' || !markdown) {
    return { ignored: [], definitions: new Map(), definitionTokens: [] };
  }
  const codeRanges = findCodeBlockRanges(markdown);
  const coarseComments = findHtmlCommentRanges(markdown, codeRanges);
  const skipForDefinitions = mergeRanges([...codeRanges, ...coarseComments]);
  const definitions = new Map<string, DefinitionInfo>();
  const definitionTokens: ImageToken[] = [];
  const definitionLines: Range[] = [];
  const length = markdown.length;

  // Pass 1: link reference definitions, including ones nested in blockquotes
  // or list items (container prefixes are stripped before matching).
  let lineStart = 0;
  while (lineStart < length) {
    const newline = markdown.indexOf('\n', lineStart);
    const rawEnd = newline >= 0 ? newline : length;
    const lineEndIncludingNewline = newline >= 0 ? newline + 1 : length;
    const rawWithCr = markdown.slice(lineStart, rawEnd);
    const raw = rawWithCr.endsWith('\r') ? rawWithCr.slice(0, -1) : rawWithCr;
    if (!isInsideRanges(skipForDefinitions, lineStart)) {
      const prefix = parseBlockLinePrefix(raw, 0);
      const content = raw.slice(prefix.index);
      const definition = parseDefinitionLine(content, lineStart + prefix.index);
      if (definition) {
        definitionLines.push({ start: lineStart, end: lineEndIncludingNewline });
        if (!definitions.has(definition.label)) {
          definitions.set(definition.label, definition);
        }
        definitionTokens.push({
          kind: 'definition',
          src: definition.src,
          start: lineStart,
          destStart: definition.destStart,
          destEnd: definition.destEnd,
          angle: definition.angle,
        });
      }
    }
    lineStart = lineEndIncludingNewline;
  }

  // Pass 2: inline code spans and comments outside code and definition lines.
  // Definition lines are excluded so title literals containing backticks or
  // image-like text never affect inline tokenization.
  const inlineRanges = findInlineCodeAndCommentRanges(markdown, [...codeRanges, ...definitionLines]);
  const ignored = mergeRanges([...codeRanges, ...definitionLines, ...coarseComments, ...inlineRanges]);
  return { ignored, definitions, definitionTokens };
}

/* -------------------------------------------------------------------------- */
/* Inline tokenization                                                        */
/* -------------------------------------------------------------------------- */

interface BracketLabel {
  text: string;
  end: number;
}

/**
 * Parse an image/reference label. Nested brackets and backslash escapes are
 * balanced, and inline code spans are skipped as units so a `]` inside
 * `` `]` `` never terminates the alt text.
 */
function parseBracketLabel(markdown: string, openIndex: number): BracketLabel | null {
  if (markdown[openIndex] !== '[') {
    return null;
  }
  let depth = 1;
  let text = '';
  for (let i = openIndex + 1; i < markdown.length; i += 1) {
    const char = markdown[i];
    if (char === '\\' && i + 1 < markdown.length) {
      text += char + markdown[i + 1];
      i += 1;
      continue;
    }
    if (char === '`') {
      let run = 1;
      while (i + run < markdown.length && markdown[i + run] === '`') {
        run += 1;
      }
      let j = i + run;
      let closed = -1;
      while (j < markdown.length) {
        if (markdown[j] === '`') {
          let closeRun = 1;
          while (j + closeRun < markdown.length && markdown[j + closeRun] === '`') {
            closeRun += 1;
          }
          if (closeRun === run) {
            closed = j + closeRun;
            break;
          }
          j += closeRun;
          continue;
        }
        j += 1;
      }
      if (closed > 0) {
        text += markdown.slice(i, closed);
        i = closed - 1;
        continue;
      }
      text += markdown.slice(i, i + run);
      i += run - 1;
      continue;
    }
    if (char === '[') {
      depth += 1;
      text += char;
      continue;
    }
    if (char === ']') {
      depth -= 1;
      if (depth === 0) {
        return { text, end: i + 1 };
      }
      text += char;
      continue;
    }
    text += char;
  }
  return null;
}

interface ParsedInlineDestination {
  src: string;
  destStart: number;
  destEnd: number;
  angle: boolean;
  end: number;
}

function parseInlineDestination(markdown: string, openParenIndex: number): ParsedInlineDestination | null {
  const length = markdown.length;
  let j = openParenIndex + 1;
  while (j < length && (markdown[j] === ' ' || markdown[j] === '\t' || markdown[j] === '\n' || markdown[j] === '\r')) {
    j += 1;
  }
  if (j >= length) {
    return null;
  }

  let destStart: number;
  let destEnd: number;
  let angle = false;
  let rawValue: string;

  if (markdown[j] === '<') {
    angle = true;
    destStart = j + 1;
    let k = destStart;
    let closed = false;
    while (k < length) {
      const char = markdown[k];
      if (char === '\\' && k + 1 < length) {
        k += 2;
        continue;
      }
      if (char === '\n' || char === '\r') {
        return null;
      }
      if (char === '>') {
        closed = true;
        break;
      }
      if (char === '<') {
        return null;
      }
      k += 1;
    }
    if (!closed) {
      return null;
    }
    destEnd = k;
    rawValue = markdown.slice(destStart, destEnd);
    j = k + 1;
  } else {
    destStart = j;
    let k = j;
    let depth = 0;
    while (k < length) {
      const char = markdown[k];
      if (char === '\\' && k + 1 < length) {
        k += 2;
        continue;
      }
      if (char === ' ' || char === '\t' || char === '\n' || char === '\r') {
        break;
      }
      if (char === '(') {
        depth += 1;
        k += 1;
        continue;
      }
      if (char === ')') {
        if (depth === 0) {
          break;
        }
        depth -= 1;
        k += 1;
        continue;
      }
      k += 1;
    }
    if (k === j || depth !== 0) {
      return null;
    }
    destEnd = k;
    rawValue = markdown.slice(destStart, destEnd);
    j = k;
  }

  while (j < length && (markdown[j] === ' ' || markdown[j] === '\t' || markdown[j] === '\n' || markdown[j] === '\r')) {
    j += 1;
  }
  if (j >= length) {
    return null;
  }

  if (markdown[j] !== ')') {
    const opener = markdown[j];
    const closer = opener === '(' ? ')' : opener;
    if (opener !== '"' && opener !== "'" && opener !== '(') {
      return null;
    }
    let k = j + 1;
    let closed = false;
    while (k < length) {
      const char = markdown[k];
      if (char === '\\' && k + 1 < length) {
        k += 2;
        continue;
      }
      if (char === closer) {
        closed = true;
        break;
      }
      k += 1;
    }
    if (!closed) {
      return null;
    }
    j = k + 1;
    while (j < length && (markdown[j] === ' ' || markdown[j] === '\t' || markdown[j] === '\n' || markdown[j] === '\r')) {
      j += 1;
    }
    if (j >= length || markdown[j] !== ')') {
      return null;
    }
  }

  return {
    src: unescapeMarkdownDestination(rawValue),
    destStart,
    destEnd,
    angle,
    end: j + 1,
  };
}

function parseHtmlImageTag(markdown: string, start: number): { token: ImageToken; end: number } | null {
  if (!/^<img(?=[\s/>])/i.test(markdown.slice(start, start + 5))) {
    return null;
  }
  const length = markdown.length;
  let quote: string | null = null;
  let end = -1;
  for (let k = start + 4; k < length; k += 1) {
    const char = markdown[k];
    if (quote) {
      if (char === quote) {
        quote = null;
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '>') {
      end = k;
      break;
    }
  }
  if (end < 0) {
    return null;
  }
  const tag = markdown.slice(start, end + 1);
  const attrMatch = tag.match(/(?:^|\s)src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
  if (!attrMatch) {
    return null;
  }
  const doubleQuoted = attrMatch[1];
  const singleQuoted = attrMatch[2];
  const unquoted = attrMatch[3];
  let value: string;
  let quoteChar: '"' | "'" | '';
  let valueOffsetInAttr: number;
  if (doubleQuoted !== undefined) {
    value = doubleQuoted;
    quoteChar = '"';
    valueOffsetInAttr = attrMatch[0].length - 1 - value.length;
  } else if (singleQuoted !== undefined) {
    value = singleQuoted;
    quoteChar = "'";
    valueOffsetInAttr = attrMatch[0].length - 1 - value.length;
  } else {
    value = unquoted ?? '';
    quoteChar = '';
    valueOffsetInAttr = attrMatch[0].length - value.length;
  }
  const destStart = start + (attrMatch.index ?? 0) + valueOffsetInAttr;
  const destEnd = destStart + value.length;
  return {
    token: {
      kind: 'html',
      src: decodeHtmlEntities(value),
      start,
      destStart,
      destEnd,
      angle: false,
      quote: quoteChar,
    },
    end: end + 1,
  };
}

/** End of the optional destination or reference immediately following a label. */
export function markdownLinkTargetEnd(markdown: string, start: number): number {
  if (markdown.startsWith('()', start)) return start + 2;
  if (markdown[start] === '(') return parseInlineDestination(markdown, start)?.end ?? start;
  if (markdown[start] === '[') return parseBracketLabel(markdown, start)?.end ?? start;
  return start;
}

/** Map a selected image to its syntax without scanning the rest of the file. */
export function markdownImageEnd(markdown: string, start: number): number {
  if (markdown[start] === '<') return parseHtmlImageTag(markdown, start)?.end ?? start;
  if (!markdown.startsWith('![', start)) return start;
  const label = parseBracketLabel(markdown, start + 1);
  return label ? markdownLinkTargetEnd(markdown, label.end) : start;
}

function extractImageTokens(markdown: string, existingScan?: MarkdownScan): ImageToken[] {
  if (typeof markdown !== 'string' || !markdown) {
    return [];
  }
  const scan = existingScan ?? scanMarkdown(markdown);
  const ignored = scan.ignored;
  const definitions = scan.definitions;
  const tokens: ImageToken[] = [...scan.definitionTokens];

  // Inline images, HTML <img> tags and reference-style images. Definition
  // lines are already masked by `ignored`, so titles/labels are never scanned
  // as inline image syntax.
  let i = 0;
  while (i < markdown.length) {
    if (isInsideRanges(ignored, i)) {
      i += 1;
      continue;
    }
    const char = markdown[i];
    if (char === '\\' && i + 1 < markdown.length) {
      i += 2;
      continue;
    }
    if (char === '<') {
      const html = parseHtmlImageTag(markdown, i);
      if (html) {
        tokens.push(html.token);
        i = html.end;
        continue;
      }
      i += 1;
      continue;
    }
    if (char === '!' && markdown[i + 1] === '[') {
      const label = parseBracketLabel(markdown, i + 1);
      if (!label) {
        i += 2;
        continue;
      }
      const after = label.end;
      if (markdown[after] === '(') {
        const parsed = parseInlineDestination(markdown, after);
        if (parsed) {
          tokens.push({
            kind: 'inline',
            src: parsed.src,
            start: i,
            destStart: parsed.destStart,
            destEnd: parsed.destEnd,
            angle: parsed.angle,
          });
          i = parsed.end;
          continue;
        }
        i += 2;
        continue;
      }
      if (markdown[after] === '[') {
        const referenceLabel = parseBracketLabel(markdown, after);
        if (referenceLabel) {
          const key = normalizeReferenceLabel(referenceLabel.text || label.text);
          const definition = definitions.get(key);
          if (definition) {
            tokens.push({
              kind: 'reference',
              src: definition.src,
              start: i,
              destStart: definition.destStart,
              destEnd: definition.destEnd,
              angle: definition.angle,
            });
          }
          i = referenceLabel.end;
          continue;
        }
        i += 2;
        continue;
      }
      const shortcut = definitions.get(normalizeReferenceLabel(label.text));
      if (shortcut) {
        tokens.push({
          kind: 'reference',
          src: shortcut.src,
          start: i,
          destStart: shortcut.destStart,
          destEnd: shortcut.destEnd,
          angle: shortcut.angle,
        });
        i = label.end;
        continue;
      }
      i += 2;
      continue;
    }
    i += 1;
  }

  tokens.sort((a, b) => a.start - b.start || a.destStart - b.destStart);
  return tokens;
}

/**
 * Every image source found in Markdown (inline images, HTML `<img src>` and
 * resolved reference-style images). Duplicates are kept; code blocks, inline
 * code and HTML comments are ignored.
 */
export function extractMarkdownImageSources(markdown: string): string[] {
  return extractImageTokens(markdown)
    .filter(token => token.kind !== 'definition')
    .map(token => token.src);
}

/** The same document-relative raster paths that the desktop export reader accepts. */
export function localRasterPath(src: string): string | null {
  let path: string;
  try {
    path = decodeURIComponent(src.trim().split(/[?#]/, 1)[0]).replace(/\\/g, '/');
  } catch {
    return null;
  }
  if (path.startsWith('/') || /[:\u0000-\u001f\u007f]/.test(path) || !hasSupportedImageExtension(path)) {
    return null;
  }
  const parts = path.split('/').filter(part => part && part !== '.');
  return parts.includes('..') ? null : parts.join('/');
}

export interface LocalImageDestination {
  /** UTF-16 offsets of the path alone, excluding brackets, titles and query/hash suffixes. */
  start: number;
  end: number;
  relativePath: string;
}

/** Only definitions reached through an image are eligible. A shared definition is edited once. */
export function localImageDestinations(markdown: string): LocalImageDestination[] {
  const destinations = new Map<number, LocalImageDestination>();
  const frontMatter = preservedBlockAt(markdown, true);
  const input = frontMatter?.kind === 'yaml'
    ? ' '.repeat(frontMatter.raw.length) + markdown.slice(frontMatter.raw.length)
    : markdown;
  for (const token of extractImageTokens(input)) {
    const { destStart: start, destEnd } = token;
    if (token.kind === 'definition' || destinations.has(start)) continue;
    const relativePath = localRasterPath(token.src);
    if (!relativePath) continue;
    const raw = markdown.slice(start, destEnd);
    // A numeric HTML entity contains a literal #. Mask its prefix without shifting offsets.
    const suffix = (token.kind === 'html' ? raw.replace(/&#/g, '  ') : raw).search(/[?#]/);
    const end = suffix < 0 ? destEnd : start + suffix;
    destinations.set(start, { start, end, relativePath });
  }
  return [...destinations.values()].sort((left, right) => left.start - right.start);
}

/**
 * Unique local asset references (`assets/<file>`) that the Markdown actually
 * renders as images, in first-seen order. Includes files that do not exist so
 * the manager can report missing references.
 */
export function parseRelativeAssetReferences(markdown: string): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const source of extractMarkdownImageSources(markdown)) {
    const normalized = normalizeAssetReference(source);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }
  return result;
}

export interface ImageReferenceMatchOptions {
  /**
   * Treat case-variant destinations as the same file. Defaults to host
   * platform semantics: true on Windows and macOS, false on Linux.
   */
  caseInsensitive?: boolean;
  /**
   * Optional snapshot of existing asset relative paths before a rename. When
   * supplied, case-variant matching only applies when exactly one existing
   * asset matches case-insensitively; an ambiguous case group requires an
   * exact match so another resource is never rewritten by mistake.
   */
  existingAssetPaths?: readonly string[];
}

export interface ResolvedImageReferenceMatchOptions {
  caseInsensitive: boolean;
  existingAssetPaths: readonly string[] | null;
}

/** Platform default for case-variant reference matching. */
export function defaultReferenceCaseInsensitive(): boolean {
  try {
    const platform = detectPlatform();
    return platform === 'windows' || platform === 'macos';
  } catch {
    return true;
  }
}

function normalizeExistingAssetPath(path: string): string {
  return normalizeAssetReference(path) ?? path.trim();
}

function resolveReferenceMatchOptions(options?: ImageReferenceMatchOptions): ResolvedImageReferenceMatchOptions {
  const caseInsensitive = options?.caseInsensitive ?? defaultReferenceCaseInsensitive();
  const existingAssetPaths = options?.existingAssetPaths
    ? options.existingAssetPaths.map(normalizeExistingAssetPath).filter(Boolean)
    : null;
  return { caseInsensitive, existingAssetPaths };
}

function isUniqueCaseVariant(oldNormalized: string, resolved: ResolvedImageReferenceMatchOptions): boolean {
  if (!resolved.existingAssetPaths || resolved.existingAssetPaths.length === 0) {
    return true;
  }
  const lower = oldNormalized.toLowerCase();
  const distinct = new Set<string>([oldNormalized]);
  for (const path of resolved.existingAssetPaths) {
    if (path.toLowerCase() === lower) {
      distinct.add(path);
    }
  }
  return distinct.size === 1;
}

type ReferenceMatcher = (normalizedReference: string | null) => boolean;

function createReferenceMatcher(
  oldNormalized: string,
  resolved: ResolvedImageReferenceMatchOptions,
): ReferenceMatcher {
  const caseVariantAllowed = resolved.caseInsensitive && isUniqueCaseVariant(oldNormalized, resolved);
  const lowerOld = oldNormalized.toLowerCase();
  return normalizedReference => {
    if (!normalizedReference) {
      return false;
    }
    if (normalizedReference === oldNormalized) {
      return true;
    }
    return caseVariantAllowed && normalizedReference.toLowerCase() === lowerOld;
  };
}

function rewriteMarkdownTokens(markdown: string, targets: readonly ImageToken[], to: string): string {
  let result = markdown;
  const descending = targets.slice().sort((a, b) => b.destStart - a.destStart);
  for (const token of descending) {
    let replacement: string;
    if (token.kind === 'html') {
      replacement = escapeHtmlAttribute(to, token.quote ?? '');
    } else if (token.angle) {
      replacement = /[<>\r\n]/.test(to) ? formatAssetDestination(to) : to;
    } else {
      replacement = formatAssetDestination(to);
    }
    result = result.slice(0, token.destStart) + replacement + result.slice(token.destEnd);
  }
  return result;
}

function collectRewriteTargets(
  tokens: readonly ImageToken[],
  matcher: ReferenceMatcher,
): { targets: ImageToken[]; renderedReferenceCount: number } {
  const targets: ImageToken[] = [];
  let renderedReferenceCount = 0;
  for (const token of tokens) {
    const normalized = normalizeAssetReference(token.src);
    if (token.kind !== 'definition' && matcher(normalized)) {
      renderedReferenceCount += 1;
    }
    if (token.kind !== 'reference' && token.destStart >= 0 && matcher(normalized)) {
      targets.push(token);
    }
  }
  return { targets, renderedReferenceCount };
}

/**
 * Rewrite references from `oldRel` to `newRel` in a Markdown string. Only
 * real image destinations (inline images, reference definitions — including
 * definitions nested in blockquotes/list items — and HTML `<img src>`) that
 * match the old asset are touched. Code blocks, inline code, comments,
 * definition titles, alt text, links and ordinary prose stay intact.
 * Rewritten destinations use the canonical normalized `assets/<file>` form.
 *
 * `options.caseInsensitive` defaults to Windows/macOS = true, Linux = false;
 * pass it explicitly for deterministic cross-platform behavior.
 */
export function replaceImageReferencesInMarkdown(
  markdown: string,
  oldRel: string,
  newRel: string,
  options?: ImageReferenceMatchOptions,
): string {
  const from = normalizeAssetReference(oldRel);
  const to = normalizeAssetReference(newRel);
  if (typeof markdown !== 'string' || !markdown || !from || !to || from === to) {
    return markdown;
  }
  const resolved = resolveReferenceMatchOptions(options);
  const tokens = extractImageTokens(markdown);
  const { targets } = collectRewriteTargets(tokens, createReferenceMatcher(from, resolved));
  if (targets.length === 0) {
    return markdown;
  }
  return rewriteMarkdownTokens(markdown, targets, to);
}

export function isInlineImage(node: ProseMirrorNode, imageType = node.type.schema.nodes.image): boolean {
  return node.type === imageType || (node.type.name === 'preservedInline' && node.attrs.kind === 'reference-image');
}

function imageAttribute(node: ProseMirrorNode): 'href' | 'src' | null {
  if (!isInlineImage(node)) return null;
  return node.type.name === 'image' ? 'src' : 'href';
}

/** A reference-style image is rendered inside the wrapper that retains its original Markdown. */
export function forEachRenderedImage(editor: Editor, visit: (image: HTMLImageElement, src: string) => void): void {
  editor.state.doc.descendants((node, pos) => {
    const attribute = imageAttribute(node);
    if (!attribute) return;
    const dom = editor.view.nodeDOM(pos);
    if (!(dom instanceof HTMLElement)) return;
    const image = dom instanceof HTMLImageElement ? dom : dom.querySelector('img');
    if (image) visit(image, String(node.attrs[attribute] ?? ''));
  });
}

/** Keep the visible node and the serialized reference definition in one transaction. */
export function updateImageAttributes(
  transaction: Transform,
  replacementFor: (path: string) => string | undefined,
): number {
  let count = 0;
  const preserved: { pos: number; raw: string; start: number }[] = [];
  let source = '';
  transaction.doc.descendants((node, pos) => {
    const { name } = node.type;
    const raw = String(node.attrs.raw ?? '');
    if (name === 'preservedInline' || name === 'preservedBlock') {
      if (node.attrs.kind === 'yaml' || node.attrs.kind === 'comment') return;
      preserved.push({ pos, raw, start: source.length });
      source += raw + '\n\n';
    }
    const attribute = imageAttribute(node);
    if (!attribute) return;
    const src = String(node.attrs[attribute] ?? '');
    const key = localRasterPath(src);
    const replacement = key && replacementFor(key);
    if (!replacement) return;
    const suffix = src.search(/[?#]/);
    const next = replacement + (suffix === -1 ? '' : src.slice(suffix));
    if (src !== next) {
      transaction.setNodeAttribute(pos, attribute, next);
      count++;
    }
  });

  // HTML and reference definitions retain their original spelling in separate raw atoms.
  // Resolve them together so ordinary link definitions with the same path stay intact.
  const destinations = localImageDestinations(source);
  for (const atom of preserved.reverse()) {
    let raw = atom.raw;
    while (destinations.length && destinations.at(-1)!.start >= atom.start) {
      const { start, end, relativePath } = destinations.pop()!;
      const replacement = replacementFor(relativePath);
      if (replacement && end <= atom.start + atom.raw.length) {
        raw = raw.slice(0, start - atom.start) + replacement + raw.slice(end - atom.start);
      }
    }
    if (raw !== atom.raw) {
      transaction.setNodeAttribute(atom.pos, 'raw', raw);
      if (transaction.doc.nodeAt(atom.pos)?.attrs.kind !== 'definition') count++;
    }
  }
  return count;
}

/**
 * Update every matching image node's `src` inside the rich editor in a single
 * ProseMirror transaction, keeping alt/title and every other attribute. Only
 * nodes resolving to the old asset are touched (case variants follow the same
 * platform/option rules as `replaceImageReferencesInMarkdown`). Returns the
 * number of images changed (0 means no transaction was dispatched).
 */
export function renameRichImageReferences(
  editor: Editor,
  oldRel: string,
  newRel: string,
  options?: ImageReferenceMatchOptions,
): number {
  const from = normalizeAssetReference(oldRel);
  const to = normalizeAssetReference(newRel);
  if (!from || !to || from === to) {
    return 0;
  }
  const resolved = resolveReferenceMatchOptions(options);
  const matches = createReferenceMatcher(from, resolved);
  const { state, view } = editor;
  const tr = state.tr;
  const count = updateImageAttributes(tr, path => matches(path) ? to : undefined);
  if (tr.docChanged) view.dispatch(tr);
  return count;
}

export interface UnresolvedImageReference {
  /** Offset of the residual path occurrence in the original Markdown. */
  index: number;
  /** Trimmed source line for error messages/diagnostics. */
  excerpt: string;
}

export interface ImageReferenceRewritePlan {
  /** Markdown after rewriting every recognized destination (unchanged if blocked). */
  markdown: string;
  /** Destination ranges that would be rewritten (definitions + inline + HTML). */
  replacementCount: number;
  /** Rendered image occurrences (inline, HTML, resolved references) matched. */
  renderedReferenceCount: number;
  /** Conservative raw mention check (includes code, titles and prose). */
  mentioned: boolean;
  /**
   * Residual old-path occurrences in live Markdown that look like link/image
   * syntax but were not covered by the tokenizer. Non-empty means a rename
   * must not be committed silently.
   */
  unresolved: UnresolvedImageReference[];
  caseInsensitive: boolean;
}

const IMAGE_LIKE_LINE_RE = /!\[|<img\b|<image\b|\bsrc\s*=|\bsrcset\s*=|\]\(|\]:|\[[^\]\n]*\]\[|<[A-Za-z][^<>\s]*>/i;

function collectReferencePathVariants(relativePath: string): string[] {
  const variants = new Set<string>([
    relativePath,
    relativePath.replace(/ /g, '%20'),
    encodeURI(relativePath),
  ]);
  try {
    variants.add(relativePath.split('/').map(encodeURIComponent).join('/'));
  } catch {
    // Keep the plain variants when a path cannot be URI-encoded.
  }
  return [...variants];
}

function findUnresolvedResiduals(
  markdown: string,
  scan: MarkdownScan,
  coveredRanges: readonly Range[],
  fromNormalized: string,
  resolved: ResolvedImageReferenceMatchOptions,
): UnresolvedImageReference[] {
  const found = new Map<number, UnresolvedImageReference>();
  const flags = resolved.caseInsensitive ? 'gi' : 'g';
  for (const variant of collectReferencePathVariants(fromNormalized)) {
    const escaped = escapeRegExp(variant).replace(/\//g, '[\\\\/]');
    const pattern = new RegExp(
      `(?:^|[^A-Za-z0-9_.\\-/])(?:\\.?\\/)?(${escaped})(?=$|[^A-Za-z0-9_.\\-/])`,
      flags,
    );
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(markdown)) !== null) {
      if (match[0].length === 0) {
        pattern.lastIndex += 1;
        continue;
      }
      const matchedPath = match[1];
      const pathStart = match.index + match[0].length - matchedPath.length;
      const pathEnd = pathStart + matchedPath.length;
      if (found.has(pathStart) || isInsideRanges(scan.ignored, pathStart)) {
        continue;
      }
      if (coveredRanges.some(range => pathStart < range.end && pathEnd > range.start)) {
        continue;
      }
      const lineStart = markdown.lastIndexOf('\n', pathStart - 1) + 1;
      let lineEnd = markdown.indexOf('\n', pathStart);
      if (lineEnd < 0) {
        lineEnd = markdown.length;
      }
      const line = markdown.slice(lineStart, lineEnd).replace(/\r$/, '');
      // Multi-line syntax (for example a reference definition whose
      // destination sits on the following line) puts the path on a line that
      // has no image marker itself, so inspect the adjacent lines too.
      const beforeLine = markdown.slice(0, Math.max(0, lineStart - 1));
      const prevLineStart = beforeLine.lastIndexOf('\n') + 1;
      let nextLineEnd = markdown.length;
      if (lineEnd < markdown.length) {
        const nextBreak = markdown.indexOf('\n', lineEnd + 1);
        nextLineEnd = nextBreak < 0 ? markdown.length : nextBreak;
      }
      const context = markdown.slice(prevLineStart, nextLineEnd).replace(/\r/g, '');
      if (!IMAGE_LIKE_LINE_RE.test(context)) {
        continue;
      }
      found.set(pathStart, { index: pathStart, excerpt: line.trim().slice(0, 160) });
    }
  }
  return [...found.values()].sort((a, b) => a.index - b.index);
}

/**
 * Preflight for renaming an asset in a Markdown document. Besides producing
 * the rewritten text it reports residual occurrences of the old path in live
 * image/link-like syntax that the tokenizer could not cover, so callers can
 * refuse a disk rename before leaving a broken reference behind. Occurrences
 * inside code blocks, inline code, comments and definition titles are safe
 * (never rewritten) and do not count as unresolved.
 */
export function planImageReferenceRewrite(
  markdown: string,
  oldRel: string,
  newRel: string,
  options?: ImageReferenceMatchOptions,
): ImageReferenceRewritePlan {
  const from = normalizeAssetReference(oldRel);
  const to = normalizeAssetReference(newRel);
  const resolved = resolveReferenceMatchOptions(options);
  const empty: ImageReferenceRewritePlan = {
    markdown,
    replacementCount: 0,
    renderedReferenceCount: 0,
    mentioned: false,
    unresolved: [],
    caseInsensitive: resolved.caseInsensitive,
  };
  if (typeof markdown !== 'string' || !markdown || !from || !to) {
    return empty;
  }
  const scan = scanMarkdown(markdown);
  const tokens = extractImageTokens(markdown, scan);
  const matcher = createReferenceMatcher(from, resolved);
  const { targets, renderedReferenceCount } = collectRewriteTargets(tokens, matcher);
  const replacementCount = from === to ? 0 : targets.length;
  const nextMarkdown = from === to ? markdown : rewriteMarkdownTokens(markdown, targets, to);
  const mentioned = markdownMentionsAsset(markdown, from, resolved.caseInsensitive);
  const covered = targets.map(token => ({ start: token.destStart, end: token.destEnd }));
  const unresolved = findUnresolvedResiduals(markdown, scan, covered, from, resolved);
  return {
    markdown: nextMarkdown,
    replacementCount,
    renderedReferenceCount,
    mentioned,
    unresolved,
    caseInsensitive: resolved.caseInsensitive,
  };
}

/* -------------------------------------------------------------------------- */
/* Classification                                                             */
/* -------------------------------------------------------------------------- */

export type ImageAssetStatus = 'referenced' | 'unused' | 'missing';

export interface ClassifiedImageAsset extends ImageAsset {
  status: 'referenced' | 'unused';
  referenceCount: number;
}

export interface MissingImageReference {
  relativePath: string;
  fileName: string;
  status: 'missing';
}

export interface ImageAssetClassification {
  /** Existing assets in backend order, each tagged referenced/unused. */
  rows: ClassifiedImageAsset[];
  referenced: ClassifiedImageAsset[];
  unused: ClassifiedImageAsset[];
  /** Alias of `unused` for callers that prefer the wording from the UI. */
  unreferenced: ClassifiedImageAsset[];
  missing: MissingImageReference[];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Conservative mention check over the raw Markdown. Any standalone mention of
 * the asset path (including inside code examples, definition titles or plain
 * prose) protects the asset from cleanup; external URLs are excluded. This
 * deliberately runs on the raw text rather than a masked copy so an imperfect
 * inline-code guess can never make a live image look unused.
 */
function markdownMentionsAsset(markdown: string, relativePath: string, caseInsensitive: boolean): boolean {
  const variants = new Set<string>([
    relativePath,
    relativePath.replace(/ /g, '%20'),
    encodeURI(relativePath),
  ]);
  try {
    variants.add(relativePath.split('/').map(encodeURIComponent).join('/'));
  } catch {
    // Keep the plain variants when a path cannot be URI-encoded.
  }
  const flags = caseInsensitive ? 'i' : '';
  for (const variant of variants) {
    const escaped = escapeRegExp(variant).replace(/\//g, '[\\\\/]');
    // Allow ./assets/... and /assets/... local mentions, but never external
    // URLs such as https://host/assets/a.png (the slash there is preceded by
    // a path character, not a boundary).
    const pattern = new RegExp(
      `(?:^|[^A-Za-z0-9_.\\-/])(?:\\.?\\/)?${escaped}(?=$|[^A-Za-z0-9_.\\-/])`,
      flags,
    );
    if (pattern.test(markdown)) {
      return true;
    }
  }
  return false;
}

export interface ImageAssetClassificationOptions {
  /** Override platform case semantics used for matching existing assets. */
  caseInsensitive?: boolean;
}

/**
 * Split existing assets into referenced / unreferenced buckets and report
 * image references under `assets/` whose files are absent.
 *
 * - Parsed image references (inline, HTML, resolved reference definitions in
 *   containers) are counted using the platform's case semantics (override via
 *   `options.caseInsensitive`): Windows/macOS match case variants, Linux is
 *   case-sensitive.
 * - The conservative raw-text fallback protects assets mentioned outside
 *   parsed image syntax (prose, code examples, definition titles, comments),
 *   so cleanup never moves something a document may still be using. Code
 *   examples are therefore intentionally reported as referenced here even
 *   though rename rewriting leaves them untouched.
 */
export function classifyImageAssets(
  assets: readonly ImageAsset[],
  markdown: string,
  options?: ImageAssetClassificationOptions,
): ImageAssetClassification {
  const caseInsensitive = options?.caseInsensitive ?? defaultReferenceCaseInsensitive();
  const exactCounts = new Map<string, number>();
  const lowerCounts = new Map<string, number>();
  for (const source of extractMarkdownImageSources(markdown)) {
    const normalized = normalizeAssetReference(source);
    if (!normalized) {
      continue;
    }
    exactCounts.set(normalized, (exactCounts.get(normalized) ?? 0) + 1);
    if (caseInsensitive) {
      const lower = normalized.toLowerCase();
      lowerCounts.set(lower, (lowerCounts.get(lower) ?? 0) + 1);
    }
  }

  const existingExact = new Set<string>();
  const existingLower = new Set<string>();
  for (const asset of assets) {
    existingExact.add(asset.relativePath);
    existingLower.add(asset.relativePath.toLowerCase());
  }

  const rows: ClassifiedImageAsset[] = assets.map(asset => {
    let referenceCount = exactCounts.get(asset.relativePath) ?? 0;
    if (referenceCount === 0 && caseInsensitive) {
      referenceCount = lowerCounts.get(asset.relativePath.toLowerCase()) ?? 0;
    }
    if (referenceCount === 0 && markdownMentionsAsset(markdown, asset.relativePath, caseInsensitive)) {
      referenceCount = 1;
    }
    return {
      ...asset,
      status: referenceCount > 0 ? 'referenced' : 'unused',
      referenceCount,
    };
  });

  const missing: MissingImageReference[] = [];
  for (const normalized of exactCounts.keys()) {
    const exists = existingExact.has(normalized)
      || (caseInsensitive && existingLower.has(normalized.toLowerCase()));
    if (!exists) {
      missing.push({
        relativePath: normalized,
        fileName: fileNameOfPath(normalized),
        status: 'missing',
      });
    }
  }

  const referenced = rows.filter(row => row.status === 'referenced');
  const unused = rows.filter(row => row.status === 'unused');
  return { rows, referenced, unused, unreferenced: unused, missing };
}

/* -------------------------------------------------------------------------- */
/* Formatting and drag/drop payload helpers                                   */
/* -------------------------------------------------------------------------- */

/** Human-readable binary byte size: `0 B`, `512 B`, `1.5 KB`, `20 MB`. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = Math.round(bytes);
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  if (unitIndex === 0) {
    return `${value} B`;
  }
  return `${stripTrailingZero(value)} ${units[unitIndex]}`;
}

function stripTrailingZero(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function transferItemAt(items: DataTransferItemList, index: number): DataTransferItem | null {
  const list = items as unknown as {
    item?: (position: number) => DataTransferItem | null;
    [position: number]: DataTransferItem | undefined;
  };
  try {
    if (typeof list.item === 'function') {
      return list.item(index) ?? list[index] ?? null;
    }
  } catch {
    // Fall back to indexed access below.
  }
  return list[index] ?? null;
}

interface TransferImageCandidate {
  file: File;
  fallbackType: string;
  order: number;
}

function clipboardMimeFor(file: File, fallbackType = ''): string {
  const raw = (file.type || fallbackType || mimeTypeForFileName(file.name || '') || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (raw === 'image/jpg') {
    return 'image/jpeg';
  }
  if (raw === 'image/x-png') {
    return 'image/png';
  }
  if (raw === 'image/x-bmp' || raw === 'image/x-ms-bmp') {
    return 'image/bmp';
  }
  return raw;
}

/** Stem of Chromium/Windows synthetic clipboard image names (`image.png` → `image`). */
function syntheticClipboardImageStem(file: File): string | null {
  const base = fileNameOfPath(file.name || '').trim();
  if (!base) {
    return '';
  }
  const ext = fileExtension(base);
  const stem = ext ? base.slice(0, -(ext.length + 1)) : base;
  const lower = stem.toLowerCase();
  return lower === 'image' ? lower : null;
}

const CLIPBOARD_MIME_PREFERENCE = ['image/png', 'image/webp', 'image/jpeg', 'image/gif', 'image/bmp'];

function clipboardMimeRank(mime: string): number {
  const index = CLIPBOARD_MIME_PREFERENCE.indexOf(mime);
  return index >= 0 ? index : CLIPBOARD_MIME_PREFERENCE.length;
}

/**
 * Windows clipboard bitmaps often carry several OS formats (PNG, CF_DIB,
 * CF_BITMAP). Chromium/WebView2 normally normalises them to one image/png
 * item, but if several encoded representations surface as synthetic
 * `image.<ext>`/anonymous files, keep only the best single representation
 * (PNG > WebP > JPEG > GIF > BMP) for that logical clipboard image.
 *
 * Candidates with real filenames are never grouped here; multi-file copies
 * keep every file. Same-MIME duplicates are left for exact byte comparison in
 * the controller so genuinely different images are never merged by metadata.
 */
function collapseSyntheticClipboardRepresentations(
  candidates: readonly TransferImageCandidate[],
): TransferImageCandidate[] {
  const synthetic: TransferImageCandidate[] = [];
  for (const candidate of candidates) {
    const stem = syntheticClipboardImageStem(candidate.file);
    if (stem === null) {
      continue;
    }
    const mime = clipboardMimeFor(candidate.file, candidate.fallbackType);
    if (!mime.startsWith('image/')) {
      continue;
    }
    synthetic.push(candidate);
  }
  if (synthetic.length < 2) {
    return [...candidates];
  }
  const distinctMimes = new Set(
    synthetic.map(candidate => clipboardMimeFor(candidate.file, candidate.fallbackType)),
  );
  if (distinctMimes.size < 2) {
    // Same encoding: possibly duplicate snapshots (exact bytes deduped by the
    // controller) or genuinely distinct images; do not drop anything here.
    return [...candidates];
  }
  let best = synthetic[0];
  let bestRank = clipboardMimeRank(clipboardMimeFor(best.file, best.fallbackType));
  for (const candidate of synthetic.slice(1)) {
    const rank = clipboardMimeRank(clipboardMimeFor(candidate.file, candidate.fallbackType));
    if (rank < bestRank) {
      best = candidate;
      bestRank = rank;
    }
  }
  const dropped = new Set<TransferImageCandidate>();
  for (const candidate of synthetic) {
    if (candidate !== best) {
      dropped.add(candidate);
    }
  }
  return candidates.filter(candidate => !dropped.has(candidate));
}

function collectTransferImageFiles(
  transfer: DataTransfer | null | undefined,
  accept: (file: ImageFileLike) => boolean,
  collapseSyntheticRepresentations: boolean,
): File[] {
  if (!transfer) {
    return [];
  }
  const candidates: TransferImageCandidate[] = [];
  let order = 0;
  const acceptFile = (file: File | null | undefined, fallbackType = ''): boolean => {
    if (!file || typeof file !== 'object') {
      return false;
    }
    const effectiveType = file.type || fallbackType;
    return accept({ name: file.name || '', type: effectiveType });
  };

  // Real clipboard evidence (Chromium/Edge on Windows): a synthetic clipboard
  // bitmap is exposed as a DataTransferItem whose getAsFile() creates a fresh
  // File snapshot on every call; the mirror entry in .files has the same
  // name/type/size/bytes but a lastModified that differs by a few milliseconds.
  // Therefore lastModified must never participate in cross-view dedupe.
  const items = transfer.items as DataTransferItemList | undefined | null;
  const seenItemFiles = new Set<File>();
  if (items && typeof items.length === 'number') {
    for (let index = 0; index < items.length; index += 1) {
      const item = transferItemAt(items, index);
      if (!item || item.kind !== 'file') {
        continue;
      }
      let file: File | null = null;
      try {
        file = item.getAsFile();
      } catch {
        file = null;
      }
      if (!file || seenItemFiles.has(file) || !acceptFile(file, item.type || '')) {
        continue;
      }
      seenItemFiles.add(file);
      candidates.push({ file, fallbackType: item.type || '', order: order++ });
    }
  }

  // Merge the `.files` mirror, skipping entries already seen through `.items`
  // by stable metadata (name/size/MIME, ignoring lastModified). Distinct names
  // or sizes always survive, and environments that only populate `.files`
  // still work because the list is scanned in full.
  const files = transfer.files as FileList | File[] | undefined | null;
  const matchedItemOrders = new Set<number>();
  if (files && typeof files.length === 'number') {
    for (let index = 0; index < files.length; index += 1) {
      const file = files[index];
      if (!file || typeof file !== 'object' || !acceptFile(file)) {
        continue;
      }
      const name = file.name || '';
      const size = file.size || 0;
      const mime = clipboardMimeFor(file);
      const matchingCandidate = candidates.find(candidate => {
        if (matchedItemOrders.has(candidate.order)) {
          return false;
        }
        if (candidate.file === file) {
          return true;
        }
        const candidateName = candidate.file.name || '';
        if ((candidate.file.size || 0) !== size) {
          return false;
        }
        // One side may be an anonymous wrapper (item.getAsFile() without a
        // name) while the other exposes the real filename: they are still the
        // same single clipboard entry. Each item can absorb at most one
        // .files entry so a genuinely extra same-sized file is never dropped.
        const namesCompatible = candidateName === name || !candidateName || !name;
        if (!namesCompatible) {
          return false;
        }
        const candidateMime = clipboardMimeFor(candidate.file, candidate.fallbackType);
        return candidateMime === mime
          || !candidateMime
          || !mime
          || (mimeTypeForFileName(candidateName || name) || '') === mime;
      });
      if (matchingCandidate) {
        matchedItemOrders.add(matchingCandidate.order);
        continue;
      }
      candidates.push({ file, fallbackType: '', order: order++ });
    }
  }

  candidates.sort((a, b) => a.order - b.order);
  const selected = collapseSyntheticRepresentations
    ? collapseSyntheticClipboardRepresentations(candidates)
    : candidates;
  return selected.map(candidate => candidate.file);
}

/** Image files carried by a clipboard payload (items + files, de-duplicated). */
export function collectClipboardImageFiles(
  transfer: DataTransfer | null | undefined,
): File[] {
  return collectTransferImageFiles(transfer, isImageFileLike, true);
}

/** Image files carried by a DOM drop payload (slightly relaxed MIME check). */
export function collectDroppedImageFiles(
  transfer: DataTransfer | null | undefined,
): File[] {
  return collectTransferImageFiles(transfer, isDroppableImageFile, false);
}

/** True when a drag payload carries OS files (types or items or files). */
export function hasFileTransferPayload(transfer: DataTransfer | null | undefined): boolean {
  if (!transfer) {
    return false;
  }
  const types = transfer.types as readonly string[] | DOMStringList | undefined | null;
  if (types) {
    for (let index = 0; index < types.length; index += 1) {
      const type = typeof (types as { item?: (i: number) => string | null }).item === 'function'
        ? (types as DOMStringList).item(index)
        : (types as readonly string[])[index];
      if (type === 'Files') {
        return true;
      }
    }
  }
  const items = transfer.items as DataTransferItemList | undefined | null;
  if (items && typeof items.length === 'number') {
    for (let index = 0; index < items.length; index += 1) {
      const item = transferItemAt(items, index);
      if (item && item.kind === 'file') {
        return true;
      }
    }
  }
  return Boolean(transfer.files && transfer.files.length > 0);
}
