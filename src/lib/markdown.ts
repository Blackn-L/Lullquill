import { MarkdownManager } from '@tiptap/markdown';

export const HTML_BREAK_RE = /^<br\s*\/?>$/i;
export const gfmBlockRules = new MarkdownManager().instance.Lexer.rules.block.gfm;

/** Bare angle text is ambiguous until its surrounding Markdown is known. */
export function isBareIdentifier(raw: string): boolean {
  // The first HTML capture is a CommonMark type 1 opener. Such a block
  // stays raw even when the closing tag is missing.
  return /^<[\p{L}\p{N}_][\p{L}\p{M}\p{N}_.-]*>$/u.test(raw)
    && !HTML_BREAK_RE.test(raw) && !gfmBlockRules.html.exec(raw)?.[1];
}

export interface OutlineHeading {
  /** Headings inside another block are navigable but move with that block. */
  nested?: boolean;
  /** Heading level, 1–6. */
  level: number;
  /** Plain text, trimmed. */
  text: string;
  /** ProseMirror document position immediately before the heading node. */
  pos: number;
}

export interface SourceHeading {
  level: number;
  text: string;
  /** Zero-based line index in the source text. */
  line: number;
  /** UTF-16 offset of the first source line, including any indentation. */
  pos: number;
}

interface FenceState {
  char: '`' | '~';
  length: number;
}

const OPEN_FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const CLOSE_FENCE_RE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

function openFence(line: string): FenceState | null {
  const match = line.match(OPEN_FENCE_RE);
  if (!match) {
    return null;
  }
  const marker = match[1];
  const info = match[2] ?? '';
  const char = marker[0] as '`' | '~';
  // CommonMark: the info string of a backtick fence may not contain a backtick.
  if (char === '`' && info.includes('`')) {
    return null;
  }
  return { char, length: marker.length };
}

function closesFence(line: string, fence: FenceState): boolean {
  const match = line.match(CLOSE_FENCE_RE);
  if (!match) {
    return false;
  }
  const marker = match[1];
  return marker[0] === fence.char && marker.length >= fence.length;
}

export interface PreservedBlock {
  kind: 'yaml' | 'footnote' | 'comment' | 'details';
  raw: string;
  label?: string;
}

/** Keep nested disclosures together, including blank lines and commented-out tags. */
function detailsEnd(source: string): number {
  const tags = /<!--[\s\S]*?-->|<\/?details(?=[\s>])(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
  let depth = 0;
  for (const match of source.matchAll(tags)) {
    if (match[0].startsWith('<!--')) continue;
    depth += match[0].startsWith('</') ? -1 : 1;
    if (depth === 0) return match.index + match[0].length;
  }
  return -1;
}

// A bracket inside a quoted string or nested collection does not end
// the outer YAML sequence. Only inspect text after its matching bracket.
function hasMarkdownAfterLabel(item: string): boolean {
  if (!/^-\s+!?\[/.test(item)) return false;
  let depth = 0;
  for (const token of item.matchAll(/\\.|"(?:[^"\\]|\\.)*"|'(?:''|[^'])*'|[\[\]]/g)) {
    if (token[0] === '[') depth++;
    if (token[0] === ']' && --depth === 0) {
      return /^\s*[^\s#,\]}]/.test(item.slice(token.index + 1));
    }
  }
  return false;
}

function looksLikeFrontMatter(raw: string): boolean {
  const lines = raw.split('\n').slice(1, -1).filter(line => line.trim() && !line.trimStart().startsWith('#'));
  if (!lines.length) return false;
  const first = lines[0].trim();
  if (!first.startsWith('- ')) {
    return /^(?:[^\s#|][^\n]*?:(?:[ \t]|$)|%YAML |\{.*\}$|\[.*\]$)/.test(first);
  }

  // A YAML sequence can also look like a Markdown list. A sibling paragraph
  // or text after a flow collection (link, task) rules out the sequence.
  const indent = lines[0].length - lines[0].trimStart().length;
  return lines.every(line => {
    const item = line.slice(indent);
    if (/^\s/.test(item)) return true;
    if (!/^-(?:\s|$)/.test(item)) return false;
    return !hasMarkdownAfterLabel(item);
  });
}

/**
 * Read only a candidate at the beginning of the remaining input. Both the
 * file normalizer and the Markdown tokenizer need the same literal boundaries.
 */
export function preservedBlockAt(source: string, documentStart: boolean): PreservedBlock | null {
  if (documentStart && /^\uFEFF?---[ \t]*\n/.test(source)) {
    const close = /\n(?:---|\.\.\.)[ \t]*(?=\n|$)/.exec(source);
    if (close) {
      const raw = source.slice(0, close.index + close[0].length);
      if (looksLikeFrontMatter(raw)) return { kind: 'yaml', raw };
    }
  }

  const note = /^ {0,3}\[\^([^\s[\]]+)\]:[^\n]*/.exec(source);
  if (note) {
    // Blank lines are part of the definition only before an indented continuation.
    const continuation = /\n(?:[ \t]*\n)*(?: {2}|\t)[ \t]*\S[^\n]*/y;
    let end = note[0].length;
    continuation.lastIndex = end;
    while (continuation.test(source)) end = continuation.lastIndex;
    return { kind: 'footnote', label: note[1], raw: source.slice(0, end) };
  }

  const html = /^ {0,3}(<!--|<details(?=[\s>]))/i.exec(source);
  if (!html) return null;
  const comment = html[1] === '<!--';
  const end = comment ? source.indexOf('-->', html[0].length) + 3 : detailsEnd(source);
  if (end < html[0].length) return null;
  const tail = /^[ \t]*(?=\n|$)/.exec(source.slice(end));
  if (!tail) return null;
  return { kind: comment ? 'comment' : 'details', raw: source.slice(0, end + tail[0].length) };
}

/** Offsets refer to the LF source, including all lines hidden in literal blocks. */
function* sourceLines(source: string) {
  let fence: FenceState | null = null;
  let literalEnd = 0;
  let offset = 0;
  let index = 0;
  for (const line of source.split('\n')) {
    const inside = Boolean(fence) || offset < literalEnd;
    if (fence) {
      if (closesFence(line, fence)) fence = null;
    } else if (!inside) {
      fence = openFence(line);
      if (/^ {0,3}(?:\[\^|<!--|<details\b)|^\uFEFF?---/i.test(line)) {
        const block = preservedBlockAt(source.slice(offset), offset === 0);
        if (block) literalEnd = offset + block.raw.length;
      } else if (/^ {0,3}(?:\$\$|\\\[)[ \t]*$/.test(line)) {
        const closing = line.includes('$$') ? /\n {0,3}\$\$[ \t]*(?=\n|$)/ : /\n {0,3}\\\][ \t]*(?=\n|$)/;
        const close = closing.exec(source.slice(offset));
        if (close) literalEnd = offset + close.index + close[0].length;
      }
    }
    yield { line, index, offset, literal: inside || Boolean(fence) || offset < literalEnd };
    offset += line.length + 1;
    index += 1;
  }
}

/**
 * TipTap's serializer emits `&nbsp;` for repeated empty paragraphs (and a
 * trailing-node paragraph can leave one at EOF). Outside code fences those
 * placeholder paragraphs are blank lines, not document content.
 */
function isBlankOrPlaceholder(line: string): boolean {
  const trimmed = line.trim();
  return trimmed === '' || /^(?:&nbsp;|\u00a0)+$/i.test(trimmed);
}

/**
 * Stable Markdown normalisation used for dirty tracking, saving and source mode.
 *
 * Rules:
 * - CRLF and lone CR become LF.
 * - Outside literal blocks: leading blank lines are dropped, runs of blank
 *   lines collapse to a single blank line, and trailing blank lines are dropped.
 * - Inside literal blocks: every byte is preserved — blank lines, indentation
 *   and trailing spaces are significant there.
 * - Non-empty output ends with exactly one LF; an empty document stays empty.
 */
export function normalizeMarkdown(input: string): string {
  if (typeof input !== 'string' || input.length === 0) {
    return '';
  }

  const normalized = input.replace(/\r\n?/g, '\n');
  if (normalized.trim() === '') {
    return '';
  }

  const output: string[] = [];
  let pendingBlank = false;

  for (const { line, literal } of sourceLines(normalized)) {
    if (!literal && isBlankOrPlaceholder(line)) {
      pendingBlank = output.length > 0;
      continue;
    }

    if (pendingBlank) output.push('');
    pendingBlank = false;
    output.push(line);
  }

  // For an unclosed fence we still normalise the very end of the file so that
  // repeated saves stay stable; interior lines above were left untouched.
  while (output.at(-1) === '') output.pop();

  const result = output.join('\n');
  return result ? `${result}\n` : '';
}

/** True for a line that would interrupt an inline-only pasted fragment. */
const BLOCK_LINE_RE =
  /^ {0,3}(?:#{1,6}[ \t]+\S|>|[-*+][ \t]+\S|\d{1,9}[.)][ \t]+\S|(`{3,}|~{3,})|(?:-{3,}|\*{3,}|_{3,})[ \t]*$)/;

const TABLE_DELIMITER_RE = /^ {0,3}\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)+\|?[ \t]*$/;
const TABLE_DELIMITER_LOOSE_RE = /^ {0,3}\|?[ \t]*:?-{1,}:?[ \t]*(?:\|[ \t]*:?-{1,}:?[ \t]*)+\|?[ \t]*$/;

const INLINE_MARKDOWN_PATTERNS: RegExp[] = [
  /\[\^[^\s[\]]+\]/, // footnote
  /<!--.*?-->/, // annotation
  /\*\*[^*\n]+\*\*/, // **bold**
  /__[^_\n]+__/, // __bold__
  /~~[^~\n]+~~/, // ~~strike~~
  /`[^`\n]+`/, // `code`
  /!\[[^\]\n]*\]\([^)\s]+(?:\s+"[^"]*")?\)/, // image
  /\[[^\]\n]+\]\([^)\s]+(?:\s+"[^"]*")?\)/, // link
  /<(?:https?:\/\/|mailto:)[^>\s]+>/i, // autolink
  /(?:^|[^*\w])\*[^*\s][^*\n]*\*(?![*\w])/, // *italic* (may sit beside CJK text)
  /(?:^|[\s(（])_[^_\s][^_\n]*_(?=$|[\s).,，。！？；：!?;:])/, // _italic_ (not snake_case)
];

/** Decide whether a single line contains inline Markdown worth converting. */
export function isInlineOnlyMarkdown(text: string): boolean {
  const value = text.trim();
  if (!value || value.includes('\n')) {
    return false;
  }

  if (BLOCK_LINE_RE.test(value)) {
    return false;
  }

  // Inline code protects its contents from being read as emphasis, but the
  // code span itself is still Markdown worth converting.
  return INLINE_MARKDOWN_PATTERNS.some(pattern => pattern.test(value));
}

/**
 * Heuristic clipboard classifier. It deliberately asks for strong signals so
 * ordinary prose is never transformed behind the writer's back.
 */
export function looksLikeMarkdown(text: string): boolean {
  if (!text || !text.trim()) {
    return false;
  }

  const normalized = text.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (
      /^ {0,3}#{1,6}[ \t]+\S/.test(line) ||
      /^ {0,3}(?:<!--|<details\b|\[[^\]]+\]:[ \t]*\S)/i.test(line) ||
      /\[\^[^\s[\]]+\]|<!--.*?-->/.test(line) ||
      /^ {0,3}>[ \t]?\S/.test(line) ||
      /^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+\S/.test(line) ||
      /^ {0,3}\[[ xX]\][ \t]+\S/.test(line) ||
      /^ {0,3}(`{3,}|~{3,})/.test(line)
    ) {
      return true;
    }

    if (/^ {0,3}(?:-{3,}|\*{3,}|_{3,})[ \t]*$/.test(line) && lines.length > 1) {
      return true;
    }

    if (TABLE_DELIMITER_RE.test(line) || TABLE_DELIMITER_LOOSE_RE.test(line)) {
      const hasPipeContext = line.includes('|');
      const prev = lines[i - 1] ?? '';
      const next = lines[i + 1] ?? '';
      if (hasPipeContext && (prev.includes('|') || next.includes('|'))) {
        return true;
      }
    }
  }

  // Strip inline code spans first so code contents do not count as emphasis.
  const withoutCode = normalized.replace(/`[^`\n]+`/g, '');
  if (/`[^`\n]+`/.test(normalized)) {
    return true;
  }

  if (
    /\*\*[^*\n]+\*\*/.test(withoutCode) ||
    /__[^_\n]+__/.test(withoutCode) ||
    /~~[^~\n]+~~/.test(withoutCode) ||
    /!\[[^\]\n]*\]\([^)\n]+\)/.test(withoutCode) ||
    /\[[^\]\n]+\]\([^)\n]+\)/.test(withoutCode) ||
    /<(?:https?:\/\/|mailto:)[^>\s]+>/i.test(withoutCode)
  ) {
    return true;
  }

  if (lines.length === 1) {
    const single = withoutCode.trim();
    return (
      /(?:^|[^*\w])\*[^*\s][^*\n]*\*(?![*\w])/.test(single) ||
      /(?:^|[\s(（])_[^_\s][^_\n]*_(?=$|[\s).,，。！？；：!?;:])/.test(single)
    );
  }

  return false;
}

/**
 * Extract ATX headings from Markdown using a fence-aware line scan. Used by the
 * outline while the source textarea is active, so no parsing round-trip is
 * needed and partially typed Markdown never throws.
 */
export function extractSourceHeadings(source: string): SourceHeading[] {
  const headings: SourceHeading[] = [];
  for (const { line, index, offset, literal } of sourceLines(source.replace(/\r\n?/g, '\n'))) {
    if (literal) continue;

    const match = line.match(/^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/);
    if (match) {
      const text = match[2].replace(/[ \t]+#+[ \t]*$/, '').trim();
      if (text) {
        headings.push({ level: match[1].length, text, line: index, pos: offset });
      }
    }
  }

  return headings;
}

/** Visible-text approximation of an HTML-free Markdown string, for exports/tests. */
export function stripMarkdownForStats(markdown: string): string {
  return markdown
    .replace(/```[^\n]*\n([\s\S]*?)```/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^ {0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/^ {0,3}[-*_]{3,}\s*$/gm, '')
    .replace(/[*_~]/g, '');
}
