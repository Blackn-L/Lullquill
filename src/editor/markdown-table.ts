import type { MarkdownToken } from '@tiptap/core';
import { escapeTableCellPipes, Table } from '@tiptap/extension-table';

// TipTap only needs two lines for its start probe. The delimiter must contain
// a pipe, but a single-column table can have a header without one.
const TABLE_HEAD_RE = /^[^\n]*\n[ \t:-]*\|[ \t|:-]*(?=\n|$)/;
const tableTokenizer = Table.config.markdownTokenizer!;
export const MarkdownTable = Table.extend({
  markdownTokenizer: {
    ...tableTokenizer,
    start(src) {
      const head = TABLE_HEAD_RE.exec(src);
      return head && typeof tableTokenizer.start === 'function' ? tableTokenizer.start(head[0]) : -1;
    },
    tokenize(src, tokens, lexer) {
      if (!TABLE_HEAD_RE.test(src)) return undefined;
      // Match TipTap's candidate boundary so restoring raw after escaping code
      // pipes only splits the candidate, even when more blocks follow.
      const end = src.indexOf('\n\n');
      return tableTokenizer.tokenize(end < 0 ? src : src.slice(0, end), tokens, lexer);
    },
  },
});

// Marked pads short rows but drops everything beyond the header width.
// Count separators before trusting parsed cells. Code and escaped pipes
// follow the same rules as the editor's table tokenizer.
export function hasSurplusCells(table: MarkdownToken): boolean {
  const width = table.header.length;
  return table.raw!.trimEnd().split('\n').slice(2).some(line => {
    const row = escapeTableCellPipes(line.trim()).replace(/\\[\\|]/g, 'x').replace(/^\||\|$/g, '');
    return row.split('|').length > width;
  });
}
