import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { markdownImageEnd, markdownLinkTargetEnd } from '../images/image-assets';

// Bound the search for the next visible character when syntax changes a run.
const TEXT_LOOKAHEAD = 128;
const RAW_NODES = new Set(['preservedBlock', 'preservedInline', 'mathBlock', 'mathInline']);

interface TextRun {
  rich: number;
  source: number;
  length: number;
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
  function record(rich: number, source: number, length = 0) {
    runs.push({ rich, source, length });
    cursor = source + length;
  }

  function skip(pattern: RegExp) {
    pattern.lastIndex = cursor;
    if (!pattern.test(markdown)) return false;
    cursor = pattern.lastIndex;
    return true;
  }

  function matchText(text: string, start: number) {
    // A single text node may cover escaped punctuation, entities and soft
    // breaks inside a quote. Keep exact runs either side of those gaps.
    let index = 0;
    while (index < text.length && cursor < markdown.length) {
      let length = 0;
      while (index + length < text.length && markdown[cursor + length] === text[index + length]) {
        length++;
      }
      if (length) {
        record(start + index, cursor, length);
        index += length;
        continue;
      }
      const next = markdown.slice(cursor, cursor + TEXT_LOOKAHEAD).indexOf(text[index]);
      if (next >= 0) cursor += next;
      else index++;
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
        skip(/[ \t]*(?:[-+*]|[\da-zA-Z]+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/y);
      }
      if (node.type.name === 'codeBlock') {
        skip(/ {0,3}(?:`{3,}|~{3,})[^\n]*\n/y);
        matchText(node.textContent, pos + 1);
        if (!node.content.size) record(pos + 1, cursor);
        skip(/\n? {0,3}(?:`{3,}|~{3,})[ \t]*(?=\n|$)/y);
        return false;
      }
      if (!node.content.size) record(pos + 1, cursor);
    } else if (node.isText) {
      matchText(node.text!, pos);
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
      record(pos + 1, markdownImageEnd(markdown, cursor));
    } else if (node.type.name === 'hardBreak') {
      skip(/(?: {2,}|\\)?\n|<br\s*\/?>/iy);
    } else if (node.type.name === 'horizontalRule') {
      skip(/\s*[-*_][ \t*_-]*(?=\n|$)/y);
    }
  });

  // In a syntax gap use the nearest editable boundary. For selections that
  // start or end at a mark, keep the surrounding delimiters outside the range.
  function map(position: number, from: 'source' | 'rich', to: 'source' | 'rich', end = false) {
    let previous: TextRun | undefined;
    for (const run of runs) {
      if (position < run[from]) {
        if (previous && position - previous[from] - previous.length <= run[from] - position) {
          return previous[to] + previous.length;
        }
        return run[to];
      }
      if (position < run[from] + run.length || (end && position === run[from] + run.length)) {
        return run[to] + position - run[from];
      }
      previous = run;
    }
    return previous ? previous[to] + previous.length : 0;
  }
  return {
    toSource: (pos: number, end = false) => map(pos, 'rich', 'source', end),
    toRich: (offset: number) => map(offset, 'source', 'rich'),
  };
}
