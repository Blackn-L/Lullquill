import type { Editor } from '@tiptap/core';
import { Selection } from '@tiptap/pm/state';
import { CellSelection, findTable, isInTable, selectedRect } from '@tiptap/pm/tables';
import { icon } from '../lib/icons';
import { formatShortcut } from '../lib/platform';
import '../styles/table-tools.css';

interface TableToolsOptions {
  shell: HTMLElement;
  editorPane: HTMLElement;
  getEditor(): Editor | null;
  canInteract(): boolean;
}

const actions = [
  { id: 'addRowAfter', icon: 'rowAdd', label: '在下方插入一行' },
  { id: 'addColumnAfter', icon: 'columnAdd', label: '在右侧插入一列' },
  { id: 'deleteRow', icon: 'rowDelete', label: '删除当前行' },
  { id: 'deleteColumn', icon: 'columnDelete', label: '删除当前列' },
  { id: 'deleteTable', icon: 'trash', label: '删除表格' },
] as const;

type TableAction = typeof actions[number]['id'];

interface OpenMenu {
  editor: Editor;
  selection: Selection;
  point: { x: number; y: number } | null;
  opener: HTMLElement;
}

function hasShortcutModifier(event: MouseEvent | KeyboardEvent): boolean {
  return event.altKey || event.metaKey || event.ctrlKey;
}

/** The gutter button follows the table. Only an explicit request opens the menu. */
export class TableTools {
  private readonly trigger = document.createElement('button');
  private readonly menu = document.createElement('div');
  private readonly items: HTMLButtonElement[] = [];
  private readonly events = new AbortController();
  private opened: OpenMenu | null = null;

  constructor(private readonly options: TableToolsOptions) {
    const { trigger, menu } = this;
    const { signal } = this.events;
    trigger.type = 'button';
    trigger.id = 'table-tools-trigger';
    trigger.className = 'table-tools__trigger icon-button';
    trigger.hidden = true;
    trigger.title = `表格操作 (${formatShortcut('Shift+F10')})`;
    trigger.setAttribute('aria-label', '表格操作');
    trigger.setAttribute('aria-haspopup', 'menu');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-keyshortcuts', 'Shift+F10 ContextMenu');
    trigger.innerHTML = icon('table', 16);

    menu.id = 'table-tools-menu';
    menu.className = 'table-tools__menu';
    menu.hidden = true;
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-labelledby', trigger.id);
    trigger.setAttribute('aria-controls', menu.id);
    for (const action of actions) {
      if (action.id === 'deleteRow' || action.id === 'deleteTable') {
        const separator = document.createElement('div');
        separator.className = 'menu-separator';
        separator.setAttribute('role', 'separator');
        menu.append(separator);
      }
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'menu-item';
      item.tabIndex = -1;
      item.setAttribute('role', 'menuitem');
      item.dataset.tableAction = action.id;
      item.innerHTML = `<span class="menu-item__icon">${icon(action.icon, 15)}</span><span class="menu-item__label">${action.label}</span>`;
      item.addEventListener('click', event => {
        if (!item.disabled && !hasShortcutModifier(event)) this.run(action.id);
      }, { signal });
      item.addEventListener('mousemove', () => {
        if (!item.disabled && document.activeElement !== item) item.focus({ preventScroll: true });
      }, { signal });
      this.items.push(item);
      menu.append(item);
    }
    options.shell.append(trigger, menu);

    // Keep the invoking focus and selection until the menu takes focus. A
    // click on a separator or disabled command must also leave arrows usable.
    trigger.addEventListener('mousedown', event => event.preventDefault(), { signal });
    menu.addEventListener('mousedown', event => event.preventDefault(), { signal });
    trigger.addEventListener('click', event => {
      if (hasShortcutModifier(event)) return;
      if (this.opened) this.close(true);
      else this.open(null);
    }, { signal });
    options.editorPane.addEventListener('contextmenu', event => this.onContextMenu(event), { signal });
    // Capture also covers horizontal scrolling inside a wide .tableWrapper.
    options.editorPane.addEventListener('scroll', () => this.close(true), { capture: true, signal });
    window.addEventListener('resize', () => this.close(true), { signal });
    window.addEventListener('blur', () => this.close(), { signal });
    document.addEventListener('pointerdown', event => {
      if (this.opened && event.target instanceof Node && !menu.contains(event.target) && !trigger.contains(event.target)) {
        // Restore before mousedown: the find buttons deliberately keep their
        // input focused, while a normal click can still choose its own target.
        this.close(true);
      }
    }, { capture: true, signal });
    document.addEventListener('focusin', event => {
      if (this.opened && event.target instanceof Node && !menu.contains(event.target)) this.close();
    }, { capture: true, signal });
  }

  private get editor(): Editor | null {
    if (this.events.signal.aborted || !this.options.canInteract()) return null;
    const editor = this.options.getEditor();
    return editor && !editor.isDestroyed && editor.isEditable ? editor : null;
  }

  update(): void {
    const editor = this.editor;
    if (!editor || !isInTable(editor.state)) return this.hide();
    const { selection } = editor.state;
    const table = findTable(selection.$head);
    if (!table || selection.anchor < table.start || selection.anchor >= table.pos + table.node.nodeSize) {
      return this.hide();
    }
    // TipTap's renderWrapper makes nodeDOM the stationary scroll container.
    const anchor = editor.view.nodeDOM(table.pos);
    if (!(anchor instanceof HTMLElement)) return this.hide();
    const rect = anchor.getBoundingClientRect();
    const pane = this.options.editorPane.getBoundingClientRect();
    if (rect.bottom <= pane.top || rect.top >= pane.bottom || rect.right <= pane.left || rect.left >= pane.right) {
      return this.hide();
    }

    // Stay outside the text column even for a table nested in a quote or list.
    // The narrowest layout has just 16px of padding. Fit that space in place.
    const edge = Math.floor(Math.min(rect.left, editor.view.dom.getBoundingClientRect().left));
    const left = Math.max(pane.left, edge - 30);
    if (edge <= left) return this.hide();
    this.trigger.hidden = false;
    const height = this.trigger.offsetHeight;
    if (pane.height < height + 4) return this.hide();
    const top = Math.max(pane.top + 2, Math.min(rect.top + 5, rect.bottom - height, pane.bottom - height - 2));
    this.trigger.style.width = `${Math.min(24, edge - left)}px`;
    this.trigger.style.left = `${left}px`;
    this.trigger.style.top = `${Math.round(top)}px`;

    if (this.opened) {
      if (this.opened.editor !== editor || this.opened.selection !== selection) this.close();
      else this.positionMenu(this.opened.point, pane);
    }
  }

  hide(): void {
    this.close();
    this.trigger.hidden = true;
  }

  dispose(): void {
    this.events.abort();
    this.hide();
    this.trigger.remove();
    this.menu.remove();
  }

  private onContextMenu(event: MouseEvent): void {
    const target = event.target;
    if (event.defaultPrevented || !(target instanceof Element) || target.closest('a, input, button, textarea, select')) return;
    const cell = target.closest('td, th');
    const editor = this.editor;
    if (!editor || !cell || !editor.view.dom.contains(cell)) return;

    const { state, view } = editor;
    const { selection } = state;
    // A selection can span several cells or include the entire document.
    // Preserve the native copy menu for text and the full range for cell commands.
    const inside = state.doc.resolve(view.posAtDOM(cell, 0));
    const end = inside.end();
    const selected = selection.ranges.some(({ $from, $to }) => $from.pos <= end && $to.pos >= inside.pos);
    if (selected && !selection.empty && !(selection instanceof CellSelection)) return;
    if (!selected) view.dispatch(state.tr.setSelection(Selection.near(inside)));
    if (this.open({ x: event.clientX, y: event.clientY })) event.preventDefault();
  }

  private open(point: OpenMenu['point'], last = false): boolean {
    // The selection can be newer than the app's pending animation frame.
    this.update();
    const editor = this.editor;
    if (!editor || this.trigger.hidden) return false;
    const { top, bottom, left, right, map } = selectedRect(editor.state);
    for (const item of this.items) {
      item.disabled =
        (item.dataset.tableAction === 'deleteRow' && bottom - top === map.height) ||
        (item.dataset.tableAction === 'deleteColumn' && right - left === map.width);
    }
    const active = document.activeElement;
    const opener = !point && active instanceof HTMLElement && active !== document.body ? active : editor.view.dom;
    this.opened = { editor, selection: editor.state.selection, point, opener };
    this.trigger.setAttribute('aria-expanded', 'true');
    this.menu.hidden = false;
    this.positionMenu(point, this.options.editorPane.getBoundingClientRect());
    this.items[last ? this.items.length - 1 : 0].focus();
    return true;
  }

  private positionMenu(point: OpenMenu['point'], pane: DOMRect): void {
    const { menu } = this;
    const button = this.trigger.getBoundingClientRect();
    const right = pane.left + this.options.editorPane.clientWidth;
    menu.style.maxHeight = `${Math.max(0, pane.height - 8)}px`;
    menu.style.maxWidth = `${Math.max(0, right - pane.left - 8)}px`;
    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    let left = point ? point.x + 3 : button.left - width - 4;
    if (!point && left < pane.left + 4) left = button.right + 4;
    if (point && left + width > right - 4) left = point.x - width - 3;
    const top = point ? point.y + 3 : button.top;
    menu.style.left = `${Math.round(Math.max(pane.left + 4, Math.min(left, right - width - 4)))}px`;
    menu.style.top = `${Math.round(Math.max(pane.top + 4, Math.min(top, pane.bottom - height - 4)))}px`;
  }

  private close(restoreFocus = false): void {
    const open = this.opened;
    if (!open) return;
    this.opened = null;
    this.menu.hidden = true;
    this.trigger.setAttribute('aria-expanded', 'false');
    if (!restoreFocus || this.editor !== open.editor) return;
    if (open.opener === open.editor.view.dom) open.editor.view.focus();
    else open.opener.focus({ preventScroll: true });
  }

  private run(action: TableAction): void {
    const editor = this.editor;
    if (!editor || editor !== this.opened?.editor || editor.state.selection !== this.opened.selection) {
      return this.hide();
    }
    this.close();
    editor.commands[action]();
    editor.view.focus();
    this.update();
  }

  handleKeyDown(event: KeyboardEvent): boolean {
    if (event.defaultPrevented || event.isComposing) return false;
    const { key, target } = event;
    const contextKey = key === 'ContextMenu' || (key === 'F10' && event.shiftKey);
    const arrow = key === 'ArrowDown' || key === 'ArrowUp';
    if (hasShortcutModifier(event)) {
      // Block native activation on these buttons at keydown. Chromium can send
      // a plain click on Space keyup if Alt/Meta was released first.
      if (key !== ' ' && key !== 'Enter') return false;
      if (target !== this.trigger && !(target instanceof Node && this.menu.contains(target))) return false;
    } else if (target === this.trigger && (contextKey || arrow)) {
      if (!this.open(null, key === 'ArrowUp')) return false;
    } else if (contextKey && !this.opened) {
      const editor = this.editor;
      if (!editor || target !== editor.view.dom || !isInTable(editor.state)) return false;
      const caret = editor.view.coordsAtPos(editor.state.selection.head);
      if (!this.open({ x: caret.left, y: caret.bottom })) return false;
    } else if (this.opened && key === 'Escape') {
      this.close(true);
    } else if (this.opened && (arrow || key === 'Home' || key === 'End')) {
      const items = this.items.filter(item => !item.disabled);
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      const step = key === 'ArrowDown' ? 1 : -1;
      let next = (index + step + items.length) % items.length;
      if (key === 'Home') next = 0;
      if (key === 'End') next = items.length - 1;
      items[next].focus();
    } else {
      // Native buttons handle Enter/Space, and Tab can leave the menu normally.
      return false;
    }
    event.preventDefault();
    event.stopPropagation();
    return true;
  }
}
