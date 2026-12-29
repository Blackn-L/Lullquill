import type { MarkdownToken } from '@tiptap/core';
import { MarkdownManager } from '@tiptap/markdown';
import { markdownImageEnd, markdownLinkTargetEnd } from '../images/image-assets';
import { preservedBlockAt } from '../lib/markdown';
import { textEdits, type ChineseFormatOptions, type FormatEdit } from './chinese-format-text';
import { htmlBlockAt } from './markdown-html';

// Use the same GFM rules as preserved-markdown, without round-tripping the
// user's raw Markdown through a document/serializer.
const { Lexer } = new MarkdownManager().instance;
const gfm = new Lexer({ gfm: true }).options.tokenizer!;

interface Piece {
  visible: number;
  source: number;
  /** Insert before the opening delimiter, after any closing delimiters. */
  gap: number;
}

function inlineEdits(raw: string, start: number, options: ChineseFormatOptions, edits: FormatEdit[]) {
  if (!raw) return;
  if (!/[*_~[\\<]/.test(raw)) {
    for (const edit of textEdits(raw, options)) {
      edits.push({ from: start + edit.from, to: start + edit.to, text: edit.text });
    }
    return;
  }
  const pieces: Piece[] = [];
  let visible = '';
  function walk(tokens: MarkdownToken[], pos: number, gap: number) {
    for (const token of tokens) {
      const value = token.raw ?? '';
      if (!raw.startsWith(value, pos)) return false;
      const label = token.type === 'link' && value.startsWith('[');
      const emphasis = token.type === 'strong' || token.type === 'em' || token.type === 'del';
      if ((label || emphasis) && token.text && token.tokens) {
        const open = label ? 1 : (value.length - token.text.length) / 2;
        if (!walk(token.tokens, pos + open, gap)) return false;
      } else if (token.type === 'text' || (token.type === 'link' && value === token.text)) {
        pieces.push({ visible: visible.length, source: pos, gap });
        visible += value;
      } else {
        // Opaque inline tokens are boundaries, never neighbours.
        visible += '\uFFFC';
      }
      pos += value.length;
      gap = pos;
    }
    return true;
  }
  if (!walk(Lexer.lexInline(raw, { gfm: true }), 0, 0)) return;
  let index = 0;
  for (const edit of textEdits(visible, options)) {
    while (index + 1 < pieces.length && pieces[index + 1].visible <= edit.from) index++;
    const piece = pieces[index];
    const boundary = edit.from === edit.to && edit.from === piece.visible;
    const from = start + (boundary ? piece.gap : piece.source + edit.from - piece.visible);
    edits.push({ from, to: from + edit.to - edit.from, text: edit.text });
  }
}

function inlineEnd(text: string, pos: number, lineEnd: number): number {
  const rest = text.slice(pos);
  if (rest.startsWith('<!--')) {
    const end = text.indexOf('-->', pos + 4);
    return end < 0 ? text.length : end + 3;
  }
  if (rest.startsWith('$$') || rest.startsWith('\\[')) {
    const end = text.indexOf(rest[0] === '$' ? '$$' : '\\]', pos + 2);
    return end < 0 ? text.length : end + 2;
  }
  if (rest[0] === '$') {
    const math = /^\$(?![\s$&])(?:\\[^\n]|[^\\$\n])+\$(?!\d)/.exec(rest);
    return math ? pos + math[0].length : pos;
  }
  if (rest[0] === '\\') {
    const math = /^\\\((?:\\[^)\n]|[^\\\n])+\\\)/.exec(rest);
    return pos + (math?.[0].length ?? 0);
  }
  if (rest[0] === '\x60') return pos + (gfm.rules.inline.code.exec(rest)?.[0].length ?? 0);
  if (rest[0] === '<') {
    const tag = /^<(code|pre|script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/i.exec(rest)
      ?? gfm.rules.inline.tag.exec(rest);
    return pos + (tag?.[0].length ?? 0);
  }
  if (rest[0] === '&') return pos + (/^&(?:#\d+|#x[\da-f]+|[a-z\d]+);/i.exec(rest)?.[0].length ?? 0);
  if (rest.startsWith('![')) {
    const end = markdownImageEnd(text, pos);
    if (text[end] === '(') return lineEnd;
    if (end > pos) return end;
  }
  if (rest[0] === '[') {
    const ref = gfm.rules.inline.reflink.exec(rest) ?? gfm.rules.inline.nolink.exec(rest);
    if (ref && text[pos + ref[0].length] !== '(') return pos + ref[0].length;
  }
  // A split label (e.g. inline code inside a link) must still protect the
  // entire destination and optional title, including nested parentheses.
  if (rest.startsWith('](')) {
    const end = markdownLinkTargetEnd(text, pos + 1);
    if (end === pos + 1) return lineEnd;
    return end;
  }
  return pos;
}

export function markdownEdits(text: string, options: ChineseFormatOptions): FormatEdit[] {
  const edits: FormatEdit[] = [];
  let fence: { marker: string; quotes: number } | null = null;
  let protectedEnd = 0;
  let offset = 0;
  for (const line of text.split('\n')) {
    const start = offset;
    const end = start + line.length;
    offset = end + 1;
    if (end <= protectedEnd) continue;
    let cursor = Math.max(start, protectedEnd);
    if (cursor === start) {
      const quote = /^(?:[ \t]*>[ \t]?)*/.exec(line)![0];
      const quotes = quote.match(/>/g)?.length ?? 0;
      const content = line.slice(quote.length);
      if (fence && quotes < fence.quotes) fence = null;
      if (fence) {
        // A quoted or list-prefixed example inside a fence cannot close it.
        const closing = /^[ \t]*(\x60{3,}|~{3,})[ \t]*$/.exec(content);
        if (quotes === fence.quotes && closing?.[1].startsWith(fence.marker)) fence = null;
        continue;
      }
      const list = /^[ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]+/.exec(content)?.[0] ?? '';
      const prefix = quote + list;
      const body = line.slice(prefix.length);
      const marker = /^[ \t]*(\x60{3,}|~{3,})(.*)$/.exec(body);
      if (marker && (marker[1][0] === '~' || !marker[2].includes('\x60'))) {
        fence = { marker: marker[1], quotes };
        continue;
      }
      if (/^(?: {4}|\t)/.test(line) || /^(?: {4}|\t)/.test(body)) continue;
      cursor += prefix.length;
      if (/^ {0,3}(?:\[|<)|^\uFEFF?---/.test(body)) {
        const rest = text.slice(cursor);
        const block = preservedBlockAt(rest, cursor === 0) ?? gfm.def(rest)
          ?? (!body.trimStart().startsWith('<!--') && htmlBlockAt(rest));
        if (block) {
          protectedEnd = cursor + block.raw.length;
          continue;
        }
      }
    }
    const special = /\\.|\x60+|\$|<|&|!\[|\[|\]\(/g;
    special.lastIndex = cursor - start;
    let run = '';
    let runStart = cursor;
    for (let match = special.exec(line); match; match = special.exec(line)) {
      const pos = start + match.index;
      const next = inlineEnd(text, pos, end);
      if (next <= pos) continue;
      run += text.slice(cursor, pos);
      if (match[0] === '](' && next <= end && text[next - 1] === ')') {
        // Keep the label in its surrounding prose and the offsets exact.
        // Even if GFM rejects the link, its target cannot receive edits.
        run += '](' + 'x'.repeat(next - pos - 3) + ')';
      } else {
        inlineEdits(run, runStart, options, edits);
        run = '';
        runStart = next;
      }
      protectedEnd = cursor = next;
      special.lastIndex = cursor - start;
    }
    inlineEdits(run + text.slice(cursor, end), runStart, options, edits);
  }
  return edits;
}
