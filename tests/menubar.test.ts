import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MenuBar, type MenuItemState } from '../src/ui/menubar';
import { MENUS, SHORTCUT_GROUPS, type MenuItemDef } from '../src/ui/menus';
import { formatShortcut } from '../src/lib/platform';

/**
 * Real-instance DOM tests for the imperative menubar (D4): clicking a button
 * whose menu was only revealed by hovering must commit to that menu instead of
 * toggling it shut, while explicit click/keyboard activation keeps its old
 * toggle and dismissal behaviour.
 */
describe('MenuBar pointer and keyboard interaction', () => {
  let container: HTMLElement;
  let bar: MenuBar | null = null;
  let actions: string[] = [];

  function mount(getItemState: (item: MenuItemDef) => MenuItemState = () => ({ disabled: false })): MenuBar {
    bar = new MenuBar({
      container,
      getItemState,
      onAction: id => actions.push(id),
    });
    return bar;
  }

  const button = (menu: string): HTMLButtonElement => {
    const element = container.querySelector<HTMLButtonElement>(`.menubar__button[data-menu="${menu}"]`);
    if (!element) {
      throw new Error(`Missing menubar button: ${menu}`);
    }
    return element;
  };

  const panel = (): HTMLElement | null => document.querySelector<HTMLElement>('.menu-panel');
  const openMenuId = (): string | null => panel()?.id ?? null;

  const hover = (element: Element): void => {
    element.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false, cancelable: false }));
  };

  const press = (element: HTMLElement): void => {
    // Mirror a real mouse press: pointerdown reaches the document capture
    // listener first, the browser moves focus to the button, then click fires.
    element.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, composed: true, button: 0 }));
    element.focus();
    element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
    element.click();
  };

  const key = (target: EventTarget, keyName: string): void => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: keyName, bubbles: true, cancelable: true }));
  };

  /** The open panel must be `menuId` and focus must sit on one of its usable commands. */
  const expectFocusedUsableItem = (menuId: string): HTMLElement => {
    const current = panel();
    expect(current?.id).toBe(`menu-panel-${menuId}`);
    const active = document.activeElement;
    expect(active).toBeInstanceOf(HTMLButtonElement);
    const item = active as HTMLButtonElement;
    expect(current?.contains(item)).toBe(true);
    expect(item.classList.contains('menu-item')).toBe(true);
    expect(item.getAttribute('role')).toMatch(/^menuitem/);
    expect(item.disabled).toBe(false);
    expect(item.getAttribute('aria-disabled')).toBe('false');
    return item;
  };

  beforeEach(() => {
    actions = [];
    container = document.createElement('nav');
    container.id = 'menubar';
    container.setAttribute('role', 'menubar');
    document.body.appendChild(container);
  });

  afterEach(() => {
    bar?.close(false);
    bar = null;
    container.remove();
    document.querySelectorAll('.menu-panel').forEach(element => element.remove());
    document.body.focus();
  });

  it.each([
    ['file', 'file.exportPdf', '导出 PDF…', ''],
    ['file', 'file.exportHtml', '导出 HTML…', ''],
    ['file', 'file.exportCards', '导出图文…', ''],
    ['file', 'file.print', '打印…', 'Ctrl+P'],
    ['edit', 'edit.copyRich', '复制为富文本', ''],
    ['view', 'view.focus', '专注写作', 'Ctrl+Shift+F'],
  ])('exposes %s → %s as a direct action even in source mode', (menu, id, label, shortcut) => {
    const menubar = mount(item => ({ disabled: Boolean(item.richOnly), checked: item.id === 'view.focus' }));
    press(button(menu));
    const item = panel()!.querySelector<HTMLButtonElement>(`[data-menu-item="${id}"]`)!;
    expect(item.querySelector('.menu-item__label')?.textContent).toBe(label);
    expect(item.querySelector('.menu-item__shortcut')?.textContent).toBe(formatShortcut(shortcut));
    if (id === 'view.focus') {
      expect(item.getAttribute('role')).toBe('menuitemcheckbox');
      expect(item.getAttribute('aria-checked')).toBe('true');
    }
    press(item);
    expect(actions).toEqual([id]);
    expect(menubar.isOpen).toBe(false);
  });

  it('lists print, focus mode and its Escape exit in the shortcut reference', () => {
    const shortcuts = SHORTCUT_GROUPS.flatMap(group => group.items);
    expect(shortcuts).toContainEqual({ label: '打印', keys: 'Ctrl+P' });
    expect(shortcuts).toContainEqual({ label: '切换专注写作', keys: 'Ctrl+Shift+F' });
    expect(shortcuts).toContainEqual({ label: '退出专注写作', keys: 'Esc' });
  });

  it('keeps Edit open and focused when clicked after hover-switching from File', () => {
    const menubar = mount();
    expect(container.querySelectorAll('.menubar__button')).toHaveLength(MENUS.length);
    const file = button('file');
    const edit = button('edit');

    press(file);
    expect(menubar.isOpen).toBe(true);
    expect(openMenuId()).toBe('menu-panel-file');
    expect(file.getAttribute('aria-expanded')).toBe('true');
    expect(edit.getAttribute('aria-expanded')).toBe('false');
    expectFocusedUsableItem('file');

    // Pure hover switches the panel to Edit and marks Edit expanded.
    hover(edit);
    expect(menubar.isOpen).toBe(true);
    expect(openMenuId()).toBe('menu-panel-edit');
    expect(edit.getAttribute('aria-expanded')).toBe('true');
    expect(file.getAttribute('aria-expanded')).toBe('false');
    expectFocusedUsableItem('edit');

    // Clicking the hover-opened button must keep Edit open and usable.
    press(edit);
    expect(menubar.isOpen).toBe(true);
    expect(openMenuId()).toBe('menu-panel-edit');
    expect(document.querySelectorAll('.menu-panel')).toHaveLength(1);
    expect(edit.getAttribute('aria-expanded')).toBe('true');
    expect(file.getAttribute('aria-expanded')).toBe('false');
    expectFocusedUsableItem('edit');
    expect(actions).toEqual([]);

    // The click promoted Edit to explicitly opened; the next click toggles it shut.
    press(edit);
    expect(menubar.isOpen).toBe(false);
    expect(panel()).toBeNull();
    expect(edit.getAttribute('aria-expanded')).toBe('false');
    expect(file.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(edit);
    expect(actions).toEqual([]);
  });

  it('toggles a menu that was opened by clicking its own button', () => {
    const menubar = mount();
    const file = button('file');

    press(file);
    expect(openMenuId()).toBe('menu-panel-file');
    expect(file.getAttribute('aria-expanded')).toBe('true');
    expectFocusedUsableItem('file');

    press(file);
    expect(menubar.isOpen).toBe(false);
    expect(panel()).toBeNull();
    expect(file.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(file);
  });

  it('promotes a menu hovered back and forth, and skips disabled items when focusing it', () => {
    const menubar = mount(item => ({ disabled: item.id === 'edit.undo' }));
    const file = button('file');
    const edit = button('edit');

    press(file);
    hover(edit);
    hover(file);
    expect(openMenuId()).toBe('menu-panel-file');
    hover(edit);
    expect(openMenuId()).toBe('menu-panel-edit');

    press(edit);
    expect(menubar.isOpen).toBe(true);
    expect(openMenuId()).toBe('menu-panel-edit');
    expect(edit.getAttribute('aria-expanded')).toBe('true');
    const focused = expectFocusedUsableItem('edit');
    expect(focused.dataset.menuItem).toBe('edit.redo');

    press(edit);
    expect(menubar.isOpen).toBe(false);
    expect(edit.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(edit);
  });

  it('still switches menus on hover alone and closes with Escape', () => {
    const menubar = mount();
    const file = button('file');
    const edit = button('edit');
    const paragraph = button('paragraph');

    press(file);
    hover(edit);
    hover(paragraph);
    expect(menubar.isOpen).toBe(true);
    expect(openMenuId()).toBe('menu-panel-paragraph');
    expect(file.getAttribute('aria-expanded')).toBe('false');
    expect(edit.getAttribute('aria-expanded')).toBe('false');
    expect(paragraph.getAttribute('aria-expanded')).toBe('true');
    expectFocusedUsableItem('paragraph');
    expect(actions).toEqual([]);

    key(document.activeElement!, 'Escape');
    expect(menubar.isOpen).toBe(false);
    expect(panel()).toBeNull();
    expect(paragraph.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(paragraph);
  });

  it('keeps keyboard activation and arrow-key switching working', () => {
    const menubar = mount();
    const file = button('file');
    const edit = button('edit');

    file.focus();
    key(file, 'Enter');
    expect(openMenuId()).toBe('menu-panel-file');
    expect(file.getAttribute('aria-expanded')).toBe('true');
    expectFocusedUsableItem('file');

    // Right arrow inside the popup switches to the next menu and focuses its first item.
    key(document.activeElement!, 'ArrowRight');
    expect(openMenuId()).toBe('menu-panel-edit');
    expect(edit.getAttribute('aria-expanded')).toBe('true');
    expect(file.getAttribute('aria-expanded')).toBe('false');
    expectFocusedUsableItem('edit');

    // Left arrow moves back.
    key(document.activeElement!, 'ArrowLeft');
    expect(openMenuId()).toBe('menu-panel-file');
    expect(file.getAttribute('aria-expanded')).toBe('true');
    expect(edit.getAttribute('aria-expanded')).toBe('false');
    expectFocusedUsableItem('file');

    // Escape closes and returns focus to the trigger button.
    key(document.activeElement!, 'Escape');
    expect(menubar.isOpen).toBe(false);
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(file);

    // Space on a button opens its menu; clicking that explicitly opened button closes it.
    edit.focus();
    key(edit, ' ');
    expect(openMenuId()).toBe('menu-panel-edit');
    expectFocusedUsableItem('edit');
    press(edit);
    expect(menubar.isOpen).toBe(false);
    expect(edit.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(edit);
  });

  it('closes a hover-switched menu on outside pointerdown, window blur and resize', () => {
    const menubar = mount();
    const file = button('file');
    const edit = button('edit');
    const outside = document.createElement('div');
    document.body.appendChild(outside);

    try {
      press(file);
      hover(edit);
      expect(openMenuId()).toBe('menu-panel-edit');
      outside.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, composed: true }));
      expect(menubar.isOpen).toBe(false);
      expect(panel()).toBeNull();
      expect(edit.getAttribute('aria-expanded')).toBe('false');

      press(file);
      hover(edit);
      expect(openMenuId()).toBe('menu-panel-edit');
      window.dispatchEvent(new Event('blur'));
      expect(menubar.isOpen).toBe(false);
      expect(panel()).toBeNull();
      expect(edit.getAttribute('aria-expanded')).toBe('false');

      press(file);
      hover(edit);
      expect(openMenuId()).toBe('menu-panel-edit');
      window.dispatchEvent(new Event('resize'));
      expect(menubar.isOpen).toBe(false);
      expect(panel()).toBeNull();
      expect(edit.getAttribute('aria-expanded')).toBe('false');
    } finally {
      outside.remove();
    }
  });
});
