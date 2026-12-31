import { decodeHtmlEntities } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { markdownImageEnd, markdownLinkTargetEnd } from '../images/image-assets';
import { EMPTY_PARAGRAPH_MARKDOWN } from './hard-break-placeholder';

// Bound the search for the next visible character when syntax changes a run.
const TEXT_LOOKAHEAD = 128;
const RAW_NODES = new Set(['preservedBlock', 'preservedInline', 'mathBlock', 'mathInline']);
// Only Markdown delimiters may sit between a rich text character and its
// source representation. Looking past ordinary prose made an encoded alert
// marker ("[!NOTE]") jump to a later link and drift every following position.
const SYNTAX_GAP_CHARS = new Set(['*', '_', '~', '`', '[', ']', '(', ')', '!', '<', '>', '|', '#', '+', '-', ' ', '\t', '\n', '\r']);
const ENTITY_RE = /^&(?:#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|lt|gt|quot|amp);/;
const BLOCKQUOTE_LINE_PREFIX_RE = /(?: {0,3}>[ \t]?)+/y;
// MarkdownParagraph writes this exact prefix once for a paragraph made only of
// hard breaks, then one `<br>` per break. The prefix has no rich-text node.
const HARD_BREAK_PARAGRAPH_PREFIX = `${EMPTY_PARAGRAPH_MARKDOWN}<br>`;

// ProseMirror nodes are immutable, and one paragraph is visited once per
// hard-break child. Cache its classification so a long run is scanned once.
const hardBreakOnlyParagraphs = new WeakMap<ProseMirrorNode, boolean>();

function isHardBreakOnlyParagraph(node: ProseMirrorNode | null | undefined): node is ProseMirrorNode {
  if (!node || node.type.name !== 'paragraph' || node.childCount === 0) return false;
  const cached = hardBreakOnlyParagraphs.get(node);
  if (cached !== undefined) return cached;
  let onlyHardBreaks = true;
  for (let index = 0; index < node.childCount; index += 1) {
    if (node.child(index).type.name !== 'hardBreak') {
      onlyHardBreaks = false;
      break;
    }
  }
  hardBreakOnlyParagraphs.set(node, onlyHardBreaks);
  return onlyHardBreaks;
}

interface TextRun {
  rich: number;
  source: number;
  /** Rich-text length in UTF-16 code units. */
  length: number;
  /** Source span length in UTF-16 code units (escapes and entities are wider). */
  sourceLength: number;
}

function isAsciiPunctuation(value: string): boolean {
  if (value.length !== 1) return false;
  const code = value.charCodeAt(0);
  return (code >= 0x21 && code <= 0x2f)
    || (code >= 0x3a && code <= 0x40)
    || (code >= 0x5b && code <= 0x60)
    || (code >= 0x7b && code <= 0x7e);
}

/**
 * Both editors count UTF-16 units. Match the visible text in document order,
 * leaving gaps for Markdown delimiters and ProseMirror node boundaries.
 * Rebuild only on a mode switch, against the actual textarea value (which can
 * still contain extra blank lines), never against a previous revision.
 */
export function sourcePositions(doc: ProseMirrorNode, markdown: string) {
  const runs: TextRun[] = [];
  let cursor = 0;

  function record(rich: number, source: number, length = 0, sourceLength = length) {
    runs.push({ rich, source, length, sourceLength });
    cursor = source + sourceLength;
  }

  function skip(pattern: RegExp) {
    pattern.lastIndex = cursor;
    if (!pattern.test(markdown)) return false;
    cursor = pattern.lastIndex;
    return true;
  }

  function isQuoted(pos: number): boolean {
    const $pos = doc.resolve(pos);
    for (let depth = $pos.depth; depth > 0; depth--) {
      if ($pos.node(depth).type.name === 'blockquote') return true;
    }
    return false;
  }

  function skipQuotedLinePrefix(): void {
    if (cursor === 0 || markdown[cursor - 1] !== '\n') return;
    BLOCKQUOTE_LINE_PREFIX_RE.lastIndex = cursor;
    if (BLOCKQUOTE_LINE_PREFIX_RE.test(markdown)) {
      cursor = BLOCKQUOTE_LINE_PREFIX_RE.lastIndex;
    }
  }

  /**
   * Consume link syntax that produced no rich node and is still sitting at the
   * cursor: an empty link label `[](...)` or a closing `](...)` / `][...]`
   * suffix left after a preserved atom or an image whose link mark was not
   * attached. Without this the URL letters block the syntax-only scan.
   */
  function skipUnrepresentedLinkSyntax(): void {
    for (;;) {
      if (markdown.startsWith('[]', cursor)) {
        const end = markdownLinkTargetEnd(markdown, cursor + 2);
        if (end > cursor + 2) {
          cursor = end;
          continue;
        }
      }
      if (markdown[cursor] === ']' && (markdown[cursor + 1] === '(' || markdown[cursor + 1] === '[')) {
        const end = markdownLinkTargetEnd(markdown, cursor + 1);
        if (end > cursor + 1) {
          cursor = end;
          continue;
        }
      }
      break;
    }
  }

  /** Skip an outer link closing suffix `[*_~`]*](href)` / `](href)` after a linked inline node. */
  function skipOuterLinkSuffix(): void {
    const suffix = /[*_~`]*\](?=[([])/y;
    suffix.lastIndex = cursor;
    if (!suffix.test(markdown)) return;
    const targetStart = suffix.lastIndex;
    const end = markdownLinkTargetEnd(markdown, targetStart);
    if (end > targetStart) cursor = end;
  }

  /** True when the syntax starting at `start` sits inside a link label `[`…`](target)`. */
  function isInsideLinkLabel(start: number): boolean {
    for (let i = start - 1; i >= 0; i -= 1) {
      if (i > 0 && markdown[i - 1] === '\\') continue;
      const char = markdown[i];
      if (char === '[') return true;
      if (char === ']' || char === '\n') return false;
    }
    return false;
  }

  /**
   * Source span of the image node at the cursor. Closing mark delimiters
   * (**bold**, *em*, ~~strike~~, `code`) and wrapped-line prefixes (> quote
   * markers, task-list indentation) can sit between the previous text node and
   * the image syntax. Walk over syntax characters only and return null when no
   * complete image starts within the lookahead, so no zero-length range is kept.
   */
  function imageSyntaxRange(): { start: number; end: number } | null {
    let start = cursor;
    const limit = Math.min(markdown.length, cursor + TEXT_LOOKAHEAD);
    while (start < limit) {
      const html = /^<img(?=[\s/>])/i.test(markdown.slice(start, start + 5));
      if (markdown.startsWith('![', start) || html) {
        const end = markdownImageEnd(markdown, start);
        return end > start ? { start, end } : null;
      }
      if (!SYNTAX_GAP_CHARS.has(markdown[start]!)) return null;
      start++;
    }
    return null;
  }

  function syntaxGapTo(text: string, index: number, verbatim: boolean): number | null {
    let candidate = cursor;
    while (candidate < markdown.length && candidate - cursor < TEXT_LOOKAHEAD) {
      if (markdown[candidate] === text[index] || (!verbatim && encodingAt(candidate, text, index))) {
        return candidate;
      }
      if (!SYNTAX_GAP_CHARS.has(markdown[candidate]!)) return null;
      candidate++;
    }
    return null;
  }

  function encodingAt(sourcePos: number, text: string, index: number): { richLength: number; sourceLength: number } | null {
    if (markdown[sourcePos] === '\\' && sourcePos + 1 < markdown.length) {
      const escaped = markdown[sourcePos + 1]!;
      if (isAsciiPunctuation(escaped) && text.startsWith(escaped, index)) {
        return { richLength: 1, sourceLength: 2 };
      }
    }
    if (markdown[sourcePos] === '&') {
      const entity = ENTITY_RE.exec(markdown.slice(sourcePos, sourcePos + 16));
      if (entity) {
        const decoded = decodeHtmlEntities(entity[0]);
        if (decoded && text.startsWith(decoded, index)) {
          return { richLength: decoded.length, sourceLength: entity[0].length };
        }
      }
    }
    return null;
  }

  function matchText(text: string, start: number, quoted = false, verbatim = false) {
    // A single text node may cover escaped punctuation, entities and soft
    // breaks inside a quote. Keep exact runs across those encoded spans.
    let index = 0;
    while (index < text.length && cursor < markdown.length) {
      if (quoted) skipQuotedLinePrefix();

      const encoding = verbatim ? null : encodingAt(cursor, text, index);
      if (encoding) {
        record(start + index, cursor, encoding.richLength, encoding.sourceLength);
        index += encoding.richLength;
        continue;
      }

      let length = 0;
      while (index + length < text.length && markdown[cursor + length] === text[index + length]) {
        // Stop before an encoded character so the next pass can consume its
        // full source span instead of matching only the entity's first char.
        if (!verbatim && encodingAt(cursor + length, text, index + length)) break;
        length++;
      }
      if (length) {
        record(start + index, cursor, length);
        index += length;
        continue;
      }

      const candidate = syntaxGapTo(text, index, verbatim);
      if (candidate !== null) {
        cursor = candidate;
        continue;
      }
      index++;
    }
  }

  doc.descendants((node, pos, parent, index) => {
    // Clear any closing marks or table padding before the next block. Images
    // are inline, so a standalone image is reached through its paragraph and
    // this block boundary runs for that paragraph before the image itself.
    const quoted = parent?.type.name === 'blockquote';
    if (parent === doc || quoted) {
      if (index && cursor && markdown[cursor - 1] !== '\n') skip(/[^\n]*\n/y);
      skip(/(?:[ \t]*\n)+/y);
      if (quoted) skip(/(?: {0,3}>[ \t]*\n)* {0,3}>[ \t]?/y);
    }
    if (node.type.name === 'tableRow') {
      if (index) skip(/[^\n]*\n/y);
      if (index === 1) skip(/[ \t|:-]+\n/y);
    }
    if (node.isTextblock) {
      skip(/(?:[ \t]*\n)+/y);
      if (node.type.name === 'heading') skip(/ {0,3}#{1,6}[ \t]+/y);
      if (parent?.type.name === 'tableHeader' || parent?.type.name === 'tableCell') {
        skip(/[ \t]*\|?[ \t]*/y);
      }
      if (parent?.type.name === 'listItem' || parent?.type.name === 'taskItem') {
        // A previous item's closing marks can still precede the line break.
        // Consume them here so the next number is treated as list syntax.
        skip(/[*_~`]+(?:[ \t]*\n)+/y);
        if (isQuoted(pos)) skipQuotedLinePrefix();
        skip(/[ \t]*(?:[-+*]|[\da-zA-Z]+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/y);
      }
      if (node.type.name === 'codeBlock') {
        const inQuote = quoted || isQuoted(pos);
        skip(/ {0,3}(?:`{3,}|~{3,})[^\n]*\n/y);
        matchText(node.textContent, pos + 1, inQuote, true);
        if (!node.content.size) record(pos + 1, cursor);
        skip(inQuote
          ? /(?:\n? {0,3}>[ \t]?)*\n? {0,3}(?:`{3,}|~{3,})[ \t]*(?=\n|$)/y
          : /\n? {0,3}(?:`{3,}|~{3,})[ \t]*(?=\n|$)/y);
        return false;
      }
      if (!node.content.size) record(pos + 1, cursor);
    } else if (node.isText) {
      const verbatim = node.marks.some(mark => mark.type.name === 'code');
      // In **\*text** or **text**\* the first literal star belongs to the
      // escape, not the adjacent opening or closing delimiter.
      if (!verbatim && (node.marks.length || (index && parent?.child(index - 1).marks.length))) {
        skip(/[*_~`]+(?=\\[*_~`])/y);
      }
      matchText(node.text!, pos, isQuoted(pos), verbatim);
      if (node.marks.some(mark => mark.type.name === 'link') && skip(/[*_~`]*\]/y)) {
        cursor = markdownLinkTargetEnd(markdown, cursor);
      }
    } else if (node.type.name === 'toc') {
      const marker = /^ {0,3}\[toc\][ \t]*(?=\n|$)/i.exec(markdown.slice(cursor));
      if (marker) {
        record(pos, cursor);
        record(pos + node.nodeSize, cursor + marker[0].length);
      }
    } else if (RAW_NODES.has(node.type.name)) {
      // A protected node occupies one rich position even if its Markdown
      // spans a whole page. Skip it before matching any following text.
      let raw = node.attrs.raw;
      const latex = node.attrs.latex;
      if (typeof latex === 'string' && !raw?.includes(latex)) {
        raw = node.type.name === 'mathBlock' ? '$$\n' + latex + '\n$$' : '$' + latex + '$';
      }
      if (typeof raw === 'string' && raw.length > 0) {
        const offset = markdown.slice(cursor, cursor + raw.length + TEXT_LOOKAHEAD).indexOf(raw);
        if (offset >= 0) {
          const start = cursor + offset;
          record(pos, start);
          record(pos + node.nodeSize, start + raw.length);
          // Only a preserved atom inside an outer link label owns the
          // following `](target)` suffix; literal `](...)` text stays text.
          if (isInsideLinkLabel(start)) skipOuterLinkSuffix();
        }
      }
      return false;
    } else if (node.type.name === 'image') {
      skipUnrepresentedLinkSyntax();
      const range = imageSyntaxRange();
      if (range) {
        record(pos, range.start);
        record(pos + 1, range.end);
        if (node.marks.some(mark => mark.type.name === 'link')) skipOuterLinkSuffix();
      }
    } else if (node.type.name === 'hardBreak') {
      if (isHardBreakOnlyParagraph(parent)) {
        const start = cursor;
        // Consume the serializer's leading placeholder only for the first
        // child of a paragraph made solely of hard breaks, and only when the
        // source really starts with the exact emitted prefix. Real NBSP text
        // and escaped/HTML entities in ordinary paragraphs stay untouched.
        if (index === 0 && markdown.startsWith(HARD_BREAK_PARAGRAPH_PREFIX, cursor)) {
          cursor += EMPTY_PARAGRAPH_MARKDOWN.length;
        }
        skip(/(?: {2,}|\\)?\n|<br\s*\/?>/iy);
        // The first break owns the placeholder prefix as part of its source
        // encoding; every break in this paragraph owns the `<br>` it consumed.
        if (cursor > start) record(pos, start, node.nodeSize, cursor - start);
      } else {
        skip(/(?: {2,}|\\)?\n|<br\s*\/?>/iy);
      }
    } else if (node.type.name === 'horizontalRule') {
      skip(/\s*[-*_][ \t*_-]*(?=\n|$)/y);
    }
  });

  // In a syntax gap use the nearest editable boundary. For selections that
  // start or end at a mark, keep the surrounding delimiters outside the range.
  function map(position: number, from: 'source' | 'rich', to: 'source' | 'rich', end = false) {
    const fromLength = (run: TextRun) => (from === 'source' ? run.sourceLength : run.length);
    const toLength = (run: TextRun) => (to === 'source' ? run.sourceLength : run.length);
    let previous: TextRun | undefined;
    for (const run of runs) {
      const runFrom = run[from];
      const runFromEnd = runFrom + fromLength(run);
      if (position < runFrom) {
        if (previous && position - (previous[from] + fromLength(previous)) <= runFrom - position) {
          return previous[to] + toLength(previous);
        }
        return run[to];
      }
      if (position < runFromEnd || (end && position === runFromEnd)) {
        if (from === 'rich' && to === 'source') {
          if (run.sourceLength === run.length) return run.source + (position - run.rich);
          if (end && position === runFromEnd) return run.source + run.sourceLength;
          return run.source;
        }
        if (from === 'source' && to === 'rich') {
          if (run.sourceLength === run.length) return run.rich + (position - run.source);
          if (end && position === runFromEnd) return run.rich + run.length;
          return run.rich;
        }
        return run[to] + (position - runFrom);
      }
      previous = run;
    }
    return previous ? previous[to] + toLength(previous) : 0;
  }
  return {
    toSource: (pos: number, end = false) => map(pos, 'rich', 'source', end),
    toRich: (offset: number) => map(offset, 'source', 'rich'),
  };
}
