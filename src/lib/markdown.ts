export interface OutlineHeading {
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
  /** Character offset of the heading's `#` marker. */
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
 * - Outside fenced code blocks: leading blank lines are dropped, runs of blank
 *   lines collapse to a single blank line, and trailing blank lines are dropped.
 * - Inside fenced code blocks: every byte is preserved — blank lines, indentation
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

  const lines = normalized.split('\n');
  const output: string[] = [];
  let fence: FenceState | null = null;
  let pendingBlank = false;
  let hasContent = false;

  for (const line of lines) {
    if (fence) {
      output.push(line);
      if (closesFence(line, fence)) {
        fence = null;
      }
      continue;
    }

    const opened = openFence(line);
    if (opened) {
      if (pendingBlank && hasContent) {
        output.push('');
      }
      pendingBlank = false;
      hasContent = true;
      output.push(line);
      fence = opened;
      continue;
    }

    if (isBlankOrPlaceholder(line)) {
      if (hasContent) {
        pendingBlank = true;
      }
      continue;
    }

    if (pendingBlank && hasContent) {
      output.push('');
    }
    pendingBlank = false;
    hasContent = true;
    output.push(line);
  }

  if (output.length === 0) {
    return '';
  }

  // For an unclosed fence we still normalise the very end of the file so that
  // repeated saves stay stable; interior lines above were left untouched.
  if (fence) {
    while (output.length > 0 && output[output.length - 1] === '') {
      output.pop();
    }
  }

  const result = output.join('\n');
  return result ? `${result}\n` : '';
}

/** True for a line that would interrupt an inline-only pasted fragment. */
const BLOCK_LINE_RE =
  /^ {0,3}(?:#{1,6}[ \t]+\S|>|[-*+][ \t]+\S|\d{1,9}[.)][ \t]+\S|(`{3,}|~{3,})|(?:-{3,}|\*{3,}|_{3,})[ \t]*$)/;

const TABLE_DELIMITER_RE = /^ {0,3}\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)+\|?[ \t]*$/;
const TABLE_DELIMITER_LOOSE_RE = /^ {0,3}\|?[ \t]*:?-{1,}:?[ \t]*(?:\|[ \t]*:?-{1,}:?[ \t]*)+\|?[ \t]*$/;

const INLINE_MARKDOWN_PATTERNS: RegExp[] = [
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
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  let fence: FenceState | null = null;
  let offset = 0;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (fence) {
      if (closesFence(line, fence)) {
        fence = null;
      }
      offset += line.length + 1;
      continue;
    }

    const opened = openFence(line);
    if (opened) {
      fence = opened;
      offset += line.length + 1;
      continue;
    }

    const match = line.match(/^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/);
    if (match) {
      const text = match[2].replace(/[ \t]+#+[ \t]*$/, '').trim();
      if (text) {
        headings.push({ level: match[1].length, text, line: index, pos: offset });
      }
    }
    offset += line.length + 1;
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
