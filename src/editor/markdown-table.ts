import type { MarkdownToken } from '@tiptap/core';
import { escapeTableCellPipes, preprocessTablePipes, Table } from '@tiptap/extension-table';
import { gfmBlockRules } from '../lib/markdown';

// A single aligned column may have a colon and no pipe. A bare line
// of dashes still belongs to the Setext heading parser.
const TABLE_HEAD_RE = /^[^\n]*\n[ \t-]*[|:][ \t|:-]*(?=\n|$)/;
const tableTokenizer = Table.config.markdownTokenizer!;
export const MarkdownTable = Table.extend({
  parseMarkdown(token, helpers) {
    // TipTap re-lexes nested task content after the initial GFM pass.
    // Catch surplus cells here too, before constructing a truncated table.
    // The literal block preserves all columns for source-mode exports and
    // the change of block type activates source protection on open/paste.
    if (hasSurplusCells(token)) {
      return helpers.createNode('codeBlock', {}, [helpers.createTextNode(token.raw!.replace(/\n+$/, ''))]);
    }
    // Marked trims cells with String.trim(). Re-read only affected cells
    // from their original row. Inline lexing must see the actual whitespace
    // for emphasis, bare links, code and reference definitions.
    if (token.raw?.includes('\u00a0') && helpers.tokenizeInline) {
      const lines = token.raw.split('\n');
      const rows: MarkdownToken[][] = [token.header, ...token.rows];
      for (const [y, row] of rows.entries()) {
        const line = lines[y ? y + 1 : 0];
        if (!line?.includes('\u00a0')) continue;
        const source = escapeTableCellPipes(line).replace(/^[ \t]*\|/, '');
        let x = 0;
        let start = 0;
        for (let i = 0; i <= source.length && x < row.length; i++) {
          if (source[i] === '\\') { i++; continue; }
          if (i !== source.length && source[i] !== '|') continue;
          const text = source.slice(start, i).replace(/^[ \t]+|[ \t]+$/g, '').replace(/\\\|/g, '|');
          if (text.startsWith('\u00a0') || text.endsWith('\u00a0')) {
            row[x] = { ...row[x], text, tokens: helpers.tokenizeInline(text) };
          }
          start = i + 1;
          x++;
        }
      }
    }
    return this.parent!(token, helpers);
  },

  renderMarkdown(node, helpers, context) {
    // TipTap collapses whitespace even inside inline code. Protect each
    // whitespace character in the rendered cells until column padding is
    // complete. A literal placeholder is recorded in the same order.
    const protectedChars: string[] = [];
    const markdown = this.parent!(node, {
      ...helpers,
      renderChildren(content, separator) {
        const cell = helpers.renderChildren(content, separator);
        if (!/[`\uE000\u00a0\t]/.test(cell)) return cell;
        return cell.replace(/[ \t]*\r?\n[ \t]*/g, '<br>').replace(/^[ \t]+|[ \t]+$/g, '').replace(/[\s\uE000]/g, char => {
          protectedChars.push(char);
          return '\uE000';
        });
      },
    }, context);
    let index = 0;
    return markdown.replace(/\uE000/g, () => protectedChars[index++]);
  },

  markdownTokenizer: {
    ...tableTokenizer,
    start(src) {
      const head = TABLE_HEAD_RE.exec(src);
      return head && typeof tableTokenizer.start === 'function' ? tableTokenizer.start(head[0]) : -1;
    },
    tokenize(src, _tokens, lexer) {
      if (!TABLE_HEAD_RE.test(src)) return undefined;
      // TipTap's own probe requires a pipe in the delimiter. Apply its
      // escaping to the exact GFM table, including aligned single columns.
      const raw = gfmBlockRules.table.exec(src)?.[0].replace(/\n+$/, '');
      if (!raw?.includes('`')) return;
      const escaped = preprocessTablePipes(raw);
      if (escaped === raw) return;
      const [table] = lexer.blockTokens(escaped);
      if (table?.type === 'table' && table.raw === escaped) return { ...table, raw };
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
