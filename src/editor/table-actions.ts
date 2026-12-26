import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import {
  addRow, cellAround, moveTableColumn, moveTableRow, selectedRect, TableMap, type TableRect,
} from '@tiptap/pm/tables';
import { dispatchBlockEdit } from './block-edit';

export const alignments = { alignLeft: 'left', alignCenter: 'center', alignRight: 'right' } as const;
export const moves = {
  moveRowUp: { key: 'ArrowUp', delta: -1, row: true },
  moveRowDown: { key: 'ArrowDown', delta: 1, row: true },
  moveColumnLeft: { key: 'ArrowLeft', delta: -1, row: false },
  moveColumnRight: { key: 'ArrowRight', delta: 1, row: false },
} as const;
export type Move = keyof typeof moves;
export type TableAction = Move | keyof typeof alignments |
  'addRowAfter' | 'addColumnAfter' | 'deleteRow' | 'deleteColumn' | 'deleteTable';

function isMove(action: TableAction): action is Move {
  return action in moves;
}

export function isAlignment(action: TableAction): action is keyof typeof alignments {
  return action in alignments;
}

export function canRunTableAction(action: TableAction, rect: TableRect): boolean {
  const { top, left, bottom, right, map } = rect;
  if (action === 'deleteRow') return bottom - top < map.height;
  if (action === 'deleteColumn') return right - left < map.width;
  if (!isMove(action)) return true;
  const { row, delta } = moves[action];
  if (row) return bottom - top === 1 && top + delta >= 0 && top + delta < map.height;
  return right - left === 1 && left + delta >= 0 && left + delta < map.width;
}

function move(editor: Editor, action: Move, rect: TableRect): void {
  const { state, view } = editor;
  const { row, delta } = moves[action];
  const { tableStart, top, left } = rect;
  const from = row ? top : left;
  const to = from + delta;
  const command = row ? moveTableRow : moveTableColumn;
  const selection = state.selection;
  const cell = selection instanceof TextSelection && selection.$anchor.sameParent(selection.$head)
    ? cellAround(selection.$head) : null;

  // ProseMirror keeps header roles at their original positions. Follow the
  // moved text instead of selecting an entire row on a keyboard shortcut.
  command({ from, to, select: !cell })(state, tr => {
    if (cell) {
      const table = tr.doc.nodeAt(tableStart - 1)!;
      const pos = TableMap.get(table).positionAt(row ? to : top, row ? left : to, table);
      const offset = tableStart + pos - cell.pos;
      tr.setSelection(TextSelection.create(tr.doc, selection.anchor + offset, selection.head + offset));
    }
    dispatchBlockEdit(view, tr.scrollIntoView());
  });
}

export function runTableAction(editor: Editor, action: TableAction): void {
  const { state, view } = editor;
  const rect = selectedRect(state);
  if (!canRunTableAction(action, rect)) return;
  if (isMove(action)) return move(editor, action, rect);
  if (action !== 'addRowAfter' && !isAlignment(action)) {
    editor.commands[action]();
    return;
  }

  const { map, tableStart, bottom, left, right } = rect;
  const tr = state.tr;
  if (action === 'addRowAfter') {
    addRow(tr, rect, bottom);
    const table = tr.doc.nodeAt(tableStart - 1)!;
    const updated = TableMap.get(table);
    for (let col = 0; col < updated.width; col++) {
      const align = table.nodeAt(updated.map[col])?.attrs.align;
      if (align) tr.setNodeAttribute(tableStart + updated.map[bottom * updated.width + col], 'align', align);
    }
  } else {
    const align = alignments[action];
    for (const pos of map.cellsInRect({ top: 0, bottom: map.height, left, right })) {
      if (rect.table.nodeAt(pos)?.attrs.align !== align) tr.setNodeAttribute(tableStart + pos, 'align', align);
    }
  }
  dispatchBlockEdit(view, tr);
}
