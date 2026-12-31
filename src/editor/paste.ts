import type { Editor, JSONContent } from '@tiptap/core';
import { Fragment, Slice } from '@tiptap/pm/model';
import { CellSelection, findTable, isInTable, selectedRect, TableMap } from '@tiptap/pm/tables';
import { isInlineOnlyMarkdown, looksLikeMarkdown } from '../lib/markdown';
import { dispatchBlockEdit } from './block-edit';
import { preservedMarkdownFallback } from './preserved-markdown';

/** Bypass HTML, Markdown, link and TSV paste rules. Keep the outer lines inline. */
export function insertPlainText(editor: Editor, text: string): void {
  if (!text || editor.isDestroyed || !editor.isEditable) return;
  const { tr, schema, selection } = editor.state;
  const plain = text.replace(/\r\n?/g, '\n');
  if (selection.$from.parent.type.spec.code) {
    tr.insertText(plain);
  } else if (!plain.includes('\n')) {
    tr.replaceSelectionWith(schema.text(plain), false);
  } else {
    const lines = plain.split('\n').map(line =>
      schema.nodes.paragraph.create(null, line ? schema.text(line) : null));
    tr.replaceSelection(new Slice(Fragment.fromArray(lines), 1, 1));
  }
  dispatchBlockEdit(editor.view, tr.setMeta('preventAutolink', true).scrollIntoView());
}

// Let the browser deliver a trusted paste without asking for asynchronous
// clipboard access. Some WebViews have no native Shift+V binding.
export function readPlainPaste(target: HTMLElement): Promise<string> {
  return new Promise((resolve, reject) => {
    const fallback = window.setTimeout(() => {
      window.removeEventListener('paste', receive, true);
      if (navigator.clipboard?.readText) resolve(navigator.clipboard.readText());
      else reject(new Error('无法读取剪贴板'));
    }, 0);
    function receive(event: ClipboardEvent) {
      if (!(event.target instanceof Node) || !target.contains(event.target)) return;
      window.clearTimeout(fallback);
      window.removeEventListener('paste', receive, true);
      event.preventDefault();
      event.stopImmediatePropagation();
      resolve(event.clipboardData?.getData('text/plain') ?? '');
    }
    window.addEventListener('paste', receive, true);
  });
}

function pasteTsv(editor: Editor, text: string): boolean {
  const { state, view } = editor;
  const { selection, schema } = state;
  const { table, tableRow, tableCell, tableHeader, paragraph } = schema.nodes;
  if (!table || !text.includes('\t')) return false;
  const rows = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').map(line => line.split('\t'));
  const width = rows[0].length;
  if (width < 2 || rows.some(row => row.length !== width)) return false;
  const target = isInTable(state) ? selectedRect(state) : null;
  if (target && findTable(selection.$anchor)?.start !== target.tableStart) return false;
  // In prose, tabs used only for indentation are ambiguous. In a table
  // even a leading or trailing empty field explicitly clears a cell.
  if (!target && rows.every(row => row.slice(0, -1).every(field => !field.trim()))) return false;
  const top = target?.top ?? 0;
  const left = target?.left ?? 0;
  const height = Math.max(target?.map.height ?? 0, top + rows.length);
  const columns = Math.max(target?.map.width ?? 0, left + width);
  // A tall range pasted into a wide table can multiply the clipboard size.
  if (height * columns > 100_000) return false;
  const previous = target?.table;
  if (target && target.table.children.some(row => row.childCount !== target.map.width)) return false;

  const content = Array.from({ length: height }, (_, y) => {
    const oldRow = previous?.maybeChild(y);
    const values = rows[y - top];
    if (oldRow && !values && oldRow.childCount === columns) return oldRow;
    const cells = Array.from({ length: columns }, (_, x) => {
      const oldCell = oldRow?.maybeChild(x);
      const value = values?.[x - left];
      if (oldCell && value === undefined) return oldCell;
      const type = oldCell?.type ?? (y === 0 ? tableHeader : tableCell);
      const attrs = oldCell?.attrs ?? { align: previous?.firstChild?.maybeChild(x)?.attrs.align ?? null };
      return type.create(attrs, paragraph.create(null, value ? schema.text(value) : null));
    });
    return tableRow.create(oldRow?.attrs, cells);
  });
  const next = table.create(previous?.attrs, content);
  const tr = state.tr;
  if (target) {
    const pos = target.tableStart - 1;
    tr.replaceWith(pos, pos + target.table.nodeSize, next);
    const map = TableMap.get(next);
    const first = map.positionAt(top, left, next);
    const last = map.positionAt(top + rows.length - 1, left + width - 1, next);
    tr.setSelection(CellSelection.create(tr.doc, target.tableStart + first, target.tableStart + last));
  } else {
    tr.replaceSelectionWith(next);
  }
  // TipTap runs inline Markdown paste rules on uiEvent=paste. These cells
  // already contain literal clipboard data, including asterisks and brackets.
  dispatchBlockEdit(view, tr.setMeta('paste', true).scrollIntoView());
  return true;
}

/**
 * Insert clipboard text that has already been classified as tabular (TSV):
 * through the table paste rules only. Inside a code block the text stays
 * literal as with any other paste. Returns false when the text was not
 * inserted (not editable, not rectangular, or the current table cannot take
 * it), so the caller can fall back to literal plain-text insertion rather
 * than letting a heading-looking first cell trigger Markdown conversion.
 */
export function insertTabularTextFromClipboard(editor: Editor, plainText: string): boolean {
  if (!plainText || !editor.isEditable) return false;
  const { state, view } = editor;
  if (state.selection.$from.parent.type.spec.code) {
    const tr = state.tr.insertText(plainText.replace(/\r\n?/g, '\n'));
    dispatchBlockEdit(view, tr.setMeta('paste', true).scrollIntoView());
    return true;
  }
  return pasteTsv(editor, plainText);
}

/**
 * Insert clipboard Markdown or tabular data. Returns false when the text is
 * ordinary plain text so the editor's default paste pipeline can handle it.
 */
export function insertMarkdownFromClipboard(editor: Editor, plainText: string): boolean {
  if (!plainText || !editor.isEditable) return false;
  const { state, view } = editor;
  if (state.selection.$from.parent.type.spec.code) {
    const tr = state.tr.insertText(plainText.replace(/\r\n?/g, '\n'));
    dispatchBlockEdit(view, tr.setMeta('paste', true).scrollIntoView());
    return true;
  }
  if (pasteTsv(editor, plainText)) return true;
  if (!looksLikeMarkdown(plainText)) return false;
  const manager = editor.markdown;
  if (!manager) {
    return false;
  }

  try {
    const raw = plainText.replace(/\r\n?/g, '\n');
    const parsed = manager.parse(raw);
    if (preservedMarkdownFallback(raw, manager.serialize(parsed))) {
      insertPlainText(editor, raw);
      return true;
    }
    const blocks: JSONContent[] = parsed.content ?? [];
    if (blocks.length === 0) {
      return false;
    }

    // A single line of inline Markdown pasted mid-paragraph must stay inline
    // instead of becoming a separate paragraph block.
    if (isInlineOnlyMarkdown(plainText)) {
      const first = blocks[0];
      if (blocks.length === 1 && first.type === 'paragraph' && Array.isArray(first.content)) {
        if (first.content.length === 0) {
          return false;
        }
        return editor.commands.insertContent(first.content);
      }
    }

    return editor.commands.insertContent(blocks);
  } catch (error) {
    console.warn('[Lullquill] Markdown paste fallback', error);
    return false;
  }
}
