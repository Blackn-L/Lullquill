import type { Editor } from '@tiptap/core';
import { isHistoryTransaction } from '@tiptap/pm/history';
import type { Transaction } from '@tiptap/pm/state';
import { outlineMoveTarget, outlineSection } from '../editor/outline-move';
import { headingIds } from '../lib/heading-links';
import { icon, type IconName } from '../lib/icons';
import { formatShortcut } from '../lib/platform';
import { headingFingerprint, RevisionTracker } from '../lib/revision';
import type { OutlineSortSession } from './outline-sort';
import '../styles/outline-actions.css';

interface Options {
  list: HTMLUListElement;
  nav: HTMLElement;
  header: HTMLElement;
  begin(): OutlineSortSession | null;
  getEditor(): Editor | null;
  getSource(): HTMLTextAreaElement | null;
  getTabId(): string;
  notify(message: string, kind: 'info' | 'error'): void;
}

interface Row {
  item: HTMLElement;
  link: HTMLButtonElement;
  level: number;
  name: string;
  key: string;
  parent?: Row;
  end: number;
  toggle?: HTMLButtonElement;
}

// History remembers which chapter occupied a duplicate slot. Its fold is
// shared across revisions, so undoing text edits never undoes a later toggle.
interface Fold {
  limit?: number;
}

function nextKey(counts: Map<string, number>, name: string): string {
  const count = counts.get(name) ?? 0;
  counts.set(name, count + 1);
  return count + ':' + name;
}

interface Command {
  label: string;
  run(): void;
  disabled?: boolean;
  icon?: IconName;
  shortcut?: string;
  separator?: boolean;
  danger?: boolean;
}

export class OutlineActions {
  private readonly events = new AbortController();
  private readonly levels = document.createElement('button');
  private readonly menu = document.createElement('div');
  private opener: HTMLElement | null = null;
  private rows: Row[] = [];
  private folds = new Map<string, Fold>();
  private duplicates = false;
  private readonly revisions = new RevisionTracker();
  private readonly history = new Map<string, Map<string, Fold>>();
  private watched: Editor | null = null;
  private tab = '';
  private active = -1;
  private highlighted?: HTMLElement;

  get currentLink(): HTMLElement | undefined {
    return this.highlighted;
  }

  constructor(private readonly options: Options) {
    const { list, nav, header } = options;
    const { levels, menu } = this;
    const { signal } = this.events;
    levels.type = 'button';
    levels.className = 'icon-button outline__levels';
    levels.title = '大纲折叠与展开';
    levels.setAttribute('aria-label', levels.title);
    levels.setAttribute('aria-haspopup', 'menu');
    levels.setAttribute('aria-expanded', 'false');
    levels.innerHTML = icon('chevronRight', 14);
    levels.hidden = true;
    header.insertBefore(levels, header.querySelector('.outline__close'));
    levels.addEventListener('click', () => this.opener === levels ? this.close(true) : this.openLevels(), { signal });

    menu.className = 'menu-panel outline-menu';
    menu.setAttribute('role', 'menu');
    menu.addEventListener('mousedown', event => event.preventDefault(), { signal });
    menu.addEventListener('contextmenu', event => event.preventDefault(), { signal });
    list.addEventListener('contextmenu', event => {
      const row = this.rowAt(event.target);
      if (!row || event.defaultPrevented) return;
      event.preventDefault();
      this.openSection(row, event);
    }, { signal });
    list.addEventListener('click', event => {
      const row = this.rowAt(event.target);
      if (row?.toggle && event.target instanceof Node && row.toggle.contains(event.target)) this.toggle(row);
    }, { signal });
    window.addEventListener('keydown', event => this.key(event), { capture: true, signal });
    document.addEventListener('pointerdown', event => {
      if (this.opener && event.target instanceof Node && !menu.contains(event.target) &&
        !(this.opener === levels && levels.contains(event.target))) this.close(true);
    }, { capture: true, signal });
    document.addEventListener('focusin', event => {
      if (this.opener && event.target instanceof Node && !menu.contains(event.target) && event.target !== levels) {
        this.close();
      }
    }, { capture: true, signal });
    nav.addEventListener('scroll', () => this.close(true), { signal });
    window.addEventListener('resize', () => this.close(true), { signal });
    window.addEventListener('blur', () => this.close(), { signal });
    document.addEventListener('input', event => {
      if (event instanceof InputEvent && (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') &&
        event.target === this.options.getSource()) this.restoreFolds();
    }, { capture: true, signal });
  }

  dispose(): void {
    this.events.abort();
    this.watched?.off('transaction', this.onTransaction);
    this.history.clear();
    this.close();
    this.levels.remove();
    this.clearRows();
  }

  private clearRows(): void {
    this.highlight(-1);
    for (const row of this.rows) {
      if (row.item.parentElement !== this.options.list) continue;
      row.toggle?.remove();
      row.item.hidden = false;
    }
    this.rows = [];
  }

  refresh(): void {
    this.close();
    this.clearRows();
    const tab = this.options.getTabId();
    const editor = this.options.getEditor();
    if (this.tab !== tab || editor !== this.watched) {
      this.watched?.off('transaction', this.onTransaction);
      this.watched = editor;
      editor?.on('transaction', this.onTransaction);
      this.history.clear();
      this.folds.clear();
    }
    this.tab = tab;
    const headings = this.options.begin()?.headings;
    const ancestors: Row[] = [];
    const counts = new Map<string, number>();
    const folds = new Map<string, Fold>();
    const items = Array.from(this.options.list.children);
    for (const item of items) {
      const link = item.firstElementChild;
      if (!(item instanceof HTMLElement) || !(link instanceof HTMLButtonElement)) continue;
      const level = Number(link.dataset.level);
      const nested = headings?.[this.rows.length]?.nested;
      while (!nested && ancestors.length && ancestors[ancestors.length - 1].level >= level) {
        ancestors.pop()!.end = this.rows.length;
      }
      const parent = ancestors.at(-1);
      const name = level + ':' + link.textContent;
      const row = { item, link, level, parent, name, key: nextKey(counts, name), end: items.length };
      this.rows.push(row);
      if (!nested) ancestors.push(row);
      if (parent && !parent.toggle) {
        folds.set(parent.key, this.folds.get(parent.key) ?? {});
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'outline__fold';
        toggle.innerHTML = icon('chevronRight', 14);
        parent.item.append(toggle);
        parent.toggle = toggle;
      }
    }
    // An ordinary edit can temporarily remove a folded heading (e.g. while
    // renaming it). Keep its limit for undo without retaining every old label.
    for (const [key, fold] of this.folds) {
      if (fold.limit !== undefined) folds.set(key, fold);
    }
    this.folds = folds;
    this.duplicates = counts.size < this.rows.length;
    this.levels.hidden = !this.rows.some(row => row.toggle);
    this.applyFolds();
  }

  private revision(editor: Editor): string {
    const source = this.options.getSource();
    if (source) return 's' + headingFingerprint(source.value);
    return 'r' + this.revisions.fingerprint(editor.state.doc);
  }

  private readonly onTransaction = ({ transaction }: { transaction: Transaction }) => {
    if (isHistoryTransaction(transaction) && !this.options.getSource()) this.restoreFolds();
  };

  private restoreFolds(): void {
    if (!this.watched || !this.history.size || this.tab !== this.options.getTabId() ||
      this.watched !== this.options.getEditor()) return;
    const folds = this.history.get(this.revision(this.watched));
    if (folds) {
      this.folds = folds;
      this.applyFolds();
    }
  }

  // The app may rebuild every row during move(), or reuse all of them when
  // even the child titles match. Keep the original flat range in either case.
  private edit(from: number, commit: () => number | null): number | null {
    if (!this.duplicates || !this.folds.size) return commit();
    const editor = this.options.getEditor();
    const rows = this.rows;
    if (!editor || editor.isDestroyed || !rows[from]) return null;
    const previous = this.folds;
    const before = this.revision(editor);
    const moved = commit();
    if (moved === null) return null;
    // A successful delete has no destination (-1).
    const end = rows[from].end;
    let order = rows.slice(0, from).concat(rows.slice(end));
    if (moved >= 0) order = order.slice(0, moved).concat(rows.slice(from, end), order.slice(moved));
    const counts = new Map<string, number>();
    const folds = new Map<string, Fold>();
    for (const row of order) {
      const key = nextKey(counts, row.name);
      const fold = previous.get(row.key);
      if (fold) folds.set(key, fold);
    }
    this.history.set(before, previous);
    this.history.set(this.revision(editor), folds);
    // Match the editor's 100 undo steps plus the current revision.
    while (this.history.size > 101) this.history.delete(this.history.keys().next().value!);
    this.folds = folds;
    if (moved >= 0 || rows !== this.rows) this.applyFolds();
    return moved;
  }

  beginSort(): OutlineSortSession | null {
    const session = this.options.begin();
    if (!session) return null;
    return {
      headings: session.headings,
      move: (from, to, side) => this.edit(from, () => session.move(from, to, side)),
    };
  }

  highlight(index: number): number {
    this.active = index;
    let row: Row | undefined = this.rows[index];
    while (row?.item.hidden) row = row.parent;
    if (this.highlighted !== row?.link) {
      this.highlighted?.classList.remove('is-active');
      this.highlighted?.removeAttribute('aria-current');
      this.highlighted = row?.link;
      this.highlighted?.classList.add('is-active');
      this.highlighted?.setAttribute('aria-current', 'location');
    }
    return row ? Number(row.link.dataset.outlineIndex) : -1;
  }

  private applyFolds(): void {
    for (const { item, level, parent, link, key, toggle } of this.rows) {
      item.hidden = !!parent && (parent.item.hidden || level > (this.folds.get(parent.key)?.limit ?? 6));
      if (toggle) {
        const expanded = this.folds.get(key)?.limit === undefined;
        if (toggle.getAttribute('aria-expanded') === String(expanded)) continue;
        toggle.setAttribute('aria-expanded', String(expanded));
        toggle.setAttribute('aria-label', (expanded ? '折叠' : '展开') + '「' + link.textContent + '」');
      }
    }
    this.highlight(this.active);
  }

  private toggle(row: Row): void {
    const fold = this.folds.get(row.key);
    if (!fold) return;
    fold.limit = fold.limit === undefined ? 0 : undefined;
    this.applyFolds();
  }

  private rowAt(target: EventTarget | null): Row | undefined {
    if (!(target instanceof Element) || !this.options.list.contains(target)) return;
    const link = target.closest('.outline__item')?.firstElementChild;
    if (link instanceof HTMLElement) return this.rows[Number(link.dataset.outlineIndex)];
  }

  private openLevels(last = false): void {
    const expand = (level: number) => {
      for (const fold of this.folds.values()) fold.limit = undefined;
      for (const row of this.rows) {
        const fold = row.parent && this.folds.get(row.parent.key);
        if (fold && row.level > level) fold.limit = level;
      }
      this.applyFolds();
    };
    const levels = [...new Set(this.rows.map(row => row.level))].sort((a, b) => a - b);
    this.show(this.levels, '大纲层级', [
      { label: '全部折叠', run: () => expand(0) },
      { label: '全部展开', run: () => expand(6) },
      ...levels.slice(0, -1).map((level, i) => ({
        label: '展开到 ' + level + ' 级', run: () => expand(level), separator: i === 0,
      })),
    ], undefined, last);
  }

  private openSection(row: Row, point?: MouseEvent): void {
    const { begin, getEditor, getSource, getTabId, notify } = this.options;
    const session = this.beginSort();
    const editor = getEditor();
    const source = getSource();
    const tab = getTabId();
    const index = Number(row.link.dataset.outlineIndex);
    if (!session || !editor || tab !== this.tab || row.item.hidden) return;
    const section = outlineSection(editor, source, session.headings, index);
    const stale = () => notify('大纲已更新，请重新选择章节。', 'info');
    if (!section) return stale();
    const current = () => tab === getTabId() && getEditor() === editor && getSource() === source &&
      this.rows[index] === row && row.item.parentElement === this.options.list && section.current() && !!begin();
    const editable = section.standalone && (source ? !source.readOnly && !source.disabled : editor.isEditable);
    const move = (delta: -1 | 1): Command => {
      const to = outlineMoveTarget(section.headings, index, delta);
      return {
        label: delta < 0 ? '上移' : '下移',
        shortcut: delta < 0 ? 'Alt+↑' : 'Alt+↓',
        separator: delta < 0,
        disabled: !editable || to === null,
        run: () => {
          if (!current() || to === null) return stale();
          const moved = session.move(index, to, delta < 0 ? 'before' : 'after');
          if (moved !== null) this.rows[moved]?.link.focus({ preventScroll: true });
        },
      };
    };
    const remove = () => {
      if (!current()) return stale();
      if (this.edit(index, () => section.remove() ? -1 : null) === null) {
        notify('无法删除该章节，请检查标题和正文结构。', 'error');
      }
    };
    this.show(row.link, '章节操作', [
      {
        label: '复制标题链接', icon: 'link',
        run: () => {
          if (!current()) return stale();
          const ids = headingIds(session.headings.map(h => h.text));
          void this.copy(() => '#' + ids[index], '已复制标题链接');
        },
      },
      {
        label: '复制章节为 Markdown', icon: 'copy', disabled: !section.standalone,
        run: () => {
          if (!current()) return stale();
          void this.copy(section.markdown, '已复制章节');
        },
      },
      move(-1), move(1),
      {
        label: '删除章节…', icon: 'trash', danger: true, separator: true, disabled: !editable,
        run: () => this.show(row.link, '删除「' + row.link.textContent + '」', [
          { label: '取消', run: () => {} },
          { label: '确认删除章节及子章节', danger: true, icon: 'trash', run: remove },
        ], point),
      },
    ], point);
  }

  private async copy(read: () => string | null, success: string): Promise<void> {
    try {
      const text = read();
      if (!text) throw new Error();
      await navigator.clipboard.writeText(text);
      this.options.notify(success, 'info');
    } catch {
      this.options.notify('复制失败，请检查剪贴板权限。', 'error');
    }
  }

  private show(opener: HTMLElement, label: string, commands: Command[], point?: MouseEvent, last = false): void {
    this.close();
    this.opener = opener;
    const { menu } = this;
    if (opener === this.levels) opener.setAttribute('aria-expanded', 'true');
    menu.setAttribute('aria-label', label);
    for (const command of commands) {
      if (command.separator) {
        const separator = document.createElement('div');
        separator.className = 'menu-separator';
        separator.setAttribute('role', 'separator');
        menu.append(separator);
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'menu-item';
      button.tabIndex = -1;
      button.disabled = !!command.disabled;
      button.setAttribute('role', 'menuitem');
      if (command.danger) button.classList.add('outline-menu__danger');
      if (opener !== this.levels) {
        button.innerHTML = '<span class="menu-item__icon">' + (command.icon ? icon(command.icon, 15) : '') + '</span>';
      }
      const text = document.createElement('span');
      text.className = 'menu-item__label';
      text.textContent = command.label;
      button.append(text);
      if (command.shortcut) {
        const hint = document.createElement('span');
        hint.className = 'menu-item__shortcut';
        hint.textContent = formatShortcut(command.shortcut);
        button.append(hint);
      }
      button.onmousemove = () => {
        if (document.activeElement !== button) button.focus({ preventScroll: true });
      };
      button.onclick = event => {
        if (event.ctrlKey || event.metaKey || event.altKey || !menu.contains(button)) return;
        this.close(true);
        command.run();
      };
      menu.append(button);
    }
    document.body.append(menu);
    const rect = opener.getBoundingClientRect();
    const x = point?.clientX ?? rect.left;
    const y = point?.clientY ?? rect.bottom;
    menu.style.left = Math.max(6, Math.min(x, innerWidth - menu.offsetWidth - 6)) + 'px';
    menu.style.top = Math.max(6, Math.min(y + 3, innerHeight - menu.offsetHeight - 6)) + 'px';
    this.enabled().at(last ? -1 : 0)?.focus();
  }

  private close(restore = false): void {
    if (!this.opener) return;
    const opener = this.opener;
    this.opener = null;
    this.levels.setAttribute('aria-expanded', 'false');
    this.menu.remove();
    this.menu.replaceChildren();
    if (restore) opener.focus({ preventScroll: true });
  }

  private enabled(): HTMLButtonElement[] {
    return Array.from(this.menu.querySelectorAll('button')).filter(item => !item.disabled);
  }

  private key(event: KeyboardEvent): void {
    const { key, target } = event;
    if (event.isComposing || event.defaultPrevented) return;
    if (event.ctrlKey || event.metaKey || event.altKey) {
      if (this.opener && (key === ' ' || key === 'Enter')) event.preventDefault();
      return;
    }
    const arrow = key === 'ArrowDown' || key === 'ArrowUp';
    if (this.opener) {
      if (key === 'Escape') this.close(true);
      else if (key === 'Tab') return this.close(true);
      else if (arrow || key === 'Home' || key === 'End') {
        const items = this.enabled();
        const i = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = (i + (key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
        items[key === 'Home' ? 0 : key === 'End' ? items.length - 1 : next].focus();
      } else return;
    } else if (target === this.levels && arrow) {
      this.openLevels(key === 'ArrowUp');
    } else {
      const row = this.rowAt(target);
      if (!row) return;
      if (key === 'ContextMenu' || (key === 'F10' && event.shiftKey)) this.openSection(row);
      else if (!event.shiftKey && (key === 'ArrowLeft' || key === 'ArrowRight')) {
        const folded = this.folds.get(row.key)?.limit !== undefined;
        if (row.toggle && folded === (key === 'ArrowRight')) this.toggle(row);
        else if (key === 'ArrowLeft') row.parent?.link.focus();
        else if (row.toggle) this.rows[Number(row.link.dataset.outlineIndex) + 1]?.link.focus();
      } else return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
  }
}
