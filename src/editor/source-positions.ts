import { decodeHtmlEntities } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { markdownImageEnd, markdownLinkTargetEnd } from '../images/image-assets';

// Bound the search for the next visible character when syntax changes a run.
const TEXT_LOOKAHEAD = 128;
const RAW_NODES = new Set(['preservedBlock', 'preservedInline', 'mathBlock', 'mathInline']);
// Only Markdown delimiters may sit between a rich text character and its
// source representation. Looking past ordinary prose made an encoded alert
// marker ("[!NOTE]") jump to a later link and drift every following position.
const SYNTAX_GAP_CHARS = new Set(['*', '_', '~', '`', '[', ']', '(', ')', '!', '<', '>', '|', '#', '+', '-', ' ', '\t', '\n', '\r']);
const ENTITY_RE = /^&(?:#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|lt|gt|quot|amp);/;
const BLOCKQUOTE_LINE_PREFIX_RE = /(?: {0,3}>[ \t]?)+/y;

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
    // Clear any closing marks or table padding before the next block. In
    // particular a standalone image is a block, with no parent paragraph.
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
        }
      }
      return false;
    } else if (node.type.name === 'image') {
      record(pos, cursor);
      const end = markdownImageEnd(markdown, cursor);
      record(pos + 1, end);
      if (node.marks.some(mark => mark.type.name === 'link') && skip(/[*_~`]*\]/y)) {
        cursor = markdownLinkTargetEnd(markdown, cursor);
      }
    } else if (node.type.name === 'hardBreak') {
      skip(/(?: {2,}|\\)?\n|<br\s*\/?>/iy);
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
