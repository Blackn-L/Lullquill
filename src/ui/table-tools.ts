import type { Editor } from '@tiptap/core';
import { Selection } from '@tiptap/pm/state';
import { CellSelection, findTable, isInTable, selectedRect } from '@tiptap/pm/tables';
import {
  alignments, canRunTableAction, isAlignment, moves, runTableAction, type Move, type TableAction,
} from '../editor/table-actions';
import { BlockMenu, type BlockToolsOptions } from './block-menu';
import { CodeBlockMenu } from './code-block-menu';
import type { ModalHost } from './modal';

const moveKeys = Object.keys(moves) as Move[];

class TableMenu extends BlockMenu<TableAction> {
  constructor(options: BlockToolsOptions) {
    super(options, 'table', [
      { id: 'addRowAfter', icon: 'rowAdd', label: '在下方插入一行' },
      { id: 'addColumnAfter', icon: 'columnAdd', label: '在右侧插入一列' },
      { id: 'moveRowUp', label: '上移行', shortcut: 'Ctrl+Alt+↑', separator: true },
      { id: 'moveRowDown', label: '下移行', shortcut: 'Ctrl+Alt+↓' },
      { id: 'moveColumnLeft', label: '左移列', shortcut: 'Ctrl+Alt+←' },
      { id: 'moveColumnRight', label: '右移列', shortcut: 'Ctrl+Alt+→' },
      { id: 'alignLeft', icon: 'check', label: '列左对齐', separator: true },
      { id: 'alignCenter', icon: 'check', label: '列居中' },
      { id: 'alignRight', icon: 'check', label: '列右对齐' },
      { id: 'deleteRow', icon: 'rowDelete', label: '删除当前行', separator: true },
      { id: 'deleteColumn', icon: 'columnDelete', label: '删除当前列' },
      { id: 'deleteTable', icon: 'trash', label: '删除表格', separator: true },
    ]);
  }

  protected anchor(editor: Editor): number | null {
    const { state } = editor;
    if (!isInTable(state) || state.selection.$head.parent.type.spec.code) return null;
    const { selection } = state;
    const table = findTable(selection.$head);
    if (!table || selection.anchor < table.start || selection.anchor >= table.pos + table.node.nodeSize) return null;
    return table.pos;
  }

  protected target(editor: Editor, element: Element): boolean {
    const cell = element.closest('td, th');
    if (!cell || element.closest('pre')) return false;
    const { state, view } = editor;
    const { selection } = state;
    // Preserve the native copy menu for text and the full range for cell commands.
    const inside = state.doc.resolve(view.posAtDOM(cell, 0));
    const end = inside.end();
    const selected = selection.ranges.some(({ $from, $to }) => $from.pos <= end && $to.pos >= inside.pos);
    if (selected && !selection.empty && !(selection instanceof CellSelection)) return false;
    if (!selected) view.dispatch(state.tr.setSelection(Selection.near(inside)));
    return true;
  }

  protected prepare(editor: Editor): void {
    const rect = selectedRect(editor.state);
    const align = rect.table.nodeAt(rect.map.map[rect.left])?.attrs.align;
    for (const [action, item] of this.items) {
      item.disabled = !canRunTableAction(action, rect);
      if (isAlignment(action)) {
        const checked = rect.left + 1 === rect.right && alignments[action] === align;
        item.setAttribute('role', 'menuitemradio');
        item.setAttribute('aria-checked', String(checked));
      }
    }
  }

  protected execute(editor: Editor, action: TableAction): void {
    runTableAction(editor, action);
  }

  override handleKeyDown(event: KeyboardEvent): boolean {
    if (event.altKey && (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.isComposing && !event.defaultPrevented) {
      const move = moveKeys.find(action => moves[action].key === event.key);
      const editor = this.editor;
      if (move && editor && event.target === editor.view.dom && this.anchor(editor) !== null) {
        event.preventDefault();
        event.stopPropagation();
        this.execute(editor, move);
        return true;
      }
    }
    return super.handleKeyDown(event);
  }
}

/** Both contextual menus follow the existing editor layout and focus lifecycle. */
export class TableTools {
  private readonly table: TableMenu;
  private readonly code: CodeBlockMenu;

  constructor(options: BlockToolsOptions & { modalHost: ModalHost }) {
    this.table = new TableMenu(options);
    this.code = new CodeBlockMenu(options);
  }

  update(): void {
    this.table.update();
    this.code.update();
  }

  hide(): void {
    this.table.hide();
    this.code.hide();
  }

  dispose(): void {
    this.table.dispose();
    this.code.dispose();
  }

  handleKeyDown(event: KeyboardEvent): boolean {
    return this.table.handleKeyDown(event) || this.code.handleKeyDown(event);
  }
}
