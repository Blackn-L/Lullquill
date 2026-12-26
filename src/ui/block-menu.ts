import type { Editor } from '@tiptap/core';
import type { Selection } from '@tiptap/pm/state';
import { icon, type IconName } from '../lib/icons';
import { formatShortcut } from '../lib/platform';
import '../styles/table-tools.css';

export interface BlockToolsOptions {
  shell: HTMLElement;
  editorPane: HTMLElement;
  getEditor(): Editor | null;
  canInteract(): boolean;
}

interface MenuAction<T> {
  id: T;
  icon?: IconName;
  label: string;
  shortcut?: string;
  separator?: boolean;
}

interface OpenMenu {
  editor: Editor;
  selection: Selection;
  point: { x: number; y: number } | null;
  opener: HTMLElement;
}

function hasShortcutModifier(event: MouseEvent | KeyboardEvent): boolean {
  return event.altKey || event.metaKey || event.ctrlKey;
}

/** The gutter button follows the selected block. Only an explicit request opens the menu. */
export abstract class BlockMenu<Action extends string> {
  private readonly trigger = document.createElement('button');
  private readonly menu = document.createElement('div');
  protected readonly items = new Map<Action, HTMLButtonElement>();
  private readonly events = new AbortController();
  private opened: OpenMenu | null = null;

  protected abstract anchor(editor: Editor): number | null;
  protected abstract target(editor: Editor, element: Element): boolean;
  protected abstract prepare(editor: Editor): void;
  protected abstract execute(editor: Editor, action: Action): void;

  constructor(
    private readonly options: BlockToolsOptions,
    private readonly kind: 'table' | 'code',
    actions: readonly MenuAction<Action>[],
  ) {
    const label = kind === 'table' ? '表格操作' : '代码块操作';
    const { trigger, menu } = this;
    const { signal } = this.events;
    trigger.type = 'button';
    trigger.id = `${kind}-tools-trigger`;
    trigger.className = 'block-tools__trigger icon-button';
    trigger.hidden = true;
    trigger.title = `${label} (${formatShortcut('Shift+F10')})`;
    trigger.setAttribute('aria-label', label);
    trigger.setAttribute('aria-haspopup', 'menu');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-keyshortcuts', 'Shift+F10 ContextMenu');
    trigger.innerHTML = icon(kind === 'table' ? 'table' : 'codeBlock', 16);

    menu.id = `${kind}-tools-menu`;
    menu.className = 'block-tools__menu';
    menu.hidden = true;
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-labelledby', trigger.id);
    trigger.setAttribute('aria-controls', menu.id);
    for (const action of actions) {
      if (action.separator) {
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
      item.dataset[`${kind}Action`] = action.id;
      item.innerHTML = `<span class="menu-item__icon">${action.icon ? icon(action.icon, 15) : ''}</span><span class="menu-item__label">${action.label}</span>`;
      if (action.shortcut) {
        const hint = document.createElement('span');
        hint.className = 'menu-item__shortcut';
        hint.textContent = formatShortcut(action.shortcut);
        item.append(hint);
      }
      item.addEventListener('click', event => {
        if (!item.disabled && !hasShortcutModifier(event)) this.run(action.id);
      }, { signal });
      item.addEventListener('mousemove', () => {
        if (!item.disabled && document.activeElement !== item) item.focus({ preventScroll: true });
      }, { signal });
      this.items.set(action.id, item);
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

  protected get editor(): Editor | null {
    if (this.events.signal.aborted || !this.options.canInteract()) return null;
    const editor = this.options.getEditor();
    return editor && !editor.isDestroyed && editor.isEditable ? editor : null;
  }

  update(): void {
    const editor = this.editor;
    if (!editor) return this.hide();
    const pos = this.anchor(editor);
    if (pos === null) return this.hide();
    const { selection } = editor.state;
    const anchor = editor.view.nodeDOM(pos);
    if (!(anchor instanceof HTMLElement)) return this.hide();
    const rect = anchor.getBoundingClientRect();
    const pane = this.options.editorPane.getBoundingClientRect();
    if (rect.bottom <= pane.top || rect.top >= pane.bottom || rect.right <= pane.left || rect.left >= pane.right) {
      return this.hide();
    }

    // Stay outside the text column even for a block nested in a quote or list.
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
      else this.positionMenu(this.opened.point, pane, rect);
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
    const editor = this.editor;
    if (!editor || !editor.view.dom.contains(target) || !this.target(editor, target)) return;
    if (this.open({ x: event.clientX, y: event.clientY })) event.preventDefault();
  }

  private open(point: OpenMenu['point'], last = false): boolean {
    // The selection can be newer than the app's pending animation frame.
    this.update();
    const editor = this.editor;
    if (!editor || this.trigger.hidden) return false;
    this.prepare(editor);
    const active = document.activeElement;
    const opener = !point && active instanceof HTMLElement && active !== document.body ? active : editor.view.dom;
    this.opened = { editor, selection: editor.state.selection, point, opener };
    this.trigger.setAttribute('aria-expanded', 'true');
    this.menu.hidden = false;
    this.update();
    const items = this.enabledItems();
    items[last ? items.length - 1 : 0].focus();
    return true;
  }

  private positionMenu(point: OpenMenu['point'], pane: DOMRect, block: DOMRect): void {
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
    left = Math.max(pane.left + 4, Math.min(left, right - width - 4));
    let top = point ? point.y + 3 : button.top;
    if (this.kind === 'code' && left < block.right && left + width > block.left) {
      if (block.bottom + height + 8 <= pane.bottom) top = block.bottom + 4;
      else if (block.top - height - 8 >= pane.top) top = block.top - height - 4;
      else if (block.right + width + 8 <= right) left = block.right + 4;
      else if (block.left - width - 8 >= pane.left) left = block.left - width - 4;
    }
    menu.style.left = `${Math.round(left)}px`;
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

  private enabledItems(): HTMLButtonElement[] {
    return Array.from(this.items.values()).filter(item => !item.disabled);
  }

  private run(action: Action): void {
    const editor = this.editor;
    if (!editor || editor !== this.opened?.editor || editor.state.selection !== this.opened.selection) {
      return this.hide();
    }
    this.close();
    editor.view.focus();
    this.execute(editor, action);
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
      if (!editor || target !== editor.view.dom || this.anchor(editor) === null) return false;
      const caret = editor.view.coordsAtPos(editor.state.selection.head);
      if (!this.open({ x: caret.left, y: caret.bottom })) return false;
    } else if (this.opened && key === 'Escape') {
      this.close(true);
    } else if (this.opened && (arrow || key === 'Home' || key === 'End')) {
      const items = this.enabledItems();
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
