import { icon } from '../lib/icons';
import { PLATFORM, formatShortcut } from '../lib/platform';
import { MENUS, type MenuItemDef } from './menus';

export interface MenuItemState {
  disabled: boolean;
  hidden?: boolean;
  checked?: boolean;
  detail?: string;
}

export interface MenuBarOptions {
  container: HTMLElement;
  getItemState: (item: MenuItemDef) => MenuItemState;
  onAction: (id: string) => void;
}

/**
 * `explicit`: the user activated this menu's own button (click, Enter, Space or
 * ArrowDown), so clicking that button again toggles the menu closed.
 * `preview`: the menu was only revealed by hovering or by arrow-key switching
 * while another menu was open; the first click on its button commits to it.
 */
type MenuOpenSource = 'explicit' | 'preview';

/**
 * Desktop-style menubar: click to open, hover to switch while open, arrow-key
 * navigation inside the popup, Esc/outside-click to dismiss.
 */
export class MenuBar {
  private readonly buttons: HTMLButtonElement[] = [];
  private panel: HTMLElement | null = null;
  private openButtonIndex = -1;
  /** How the open panel was revealed; reset whenever the panel is destroyed. */
  private openSource: MenuOpenSource | null = null;

  constructor(private readonly options: MenuBarOptions) {
    this.render();
    document.addEventListener('pointerdown', this.onDocumentPointerDown, true);
    document.addEventListener('keydown', this.onDocumentKeyDown, true);
    window.addEventListener('resize', this.onWindowResize);
    window.addEventListener('blur', this.onWindowBlur);
  }

  get isOpen(): boolean {
    return this.panel !== null;
  }

  private render(): void {
    const { container } = this.options;
    container.innerHTML = '';
    MENUS.forEach((menu, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'menubar__button';
      button.id = `menubar-button-${menu.id}`;
      button.dataset.menu = menu.id;
      button.setAttribute('role', 'menuitem');
      button.setAttribute('aria-haspopup', 'menu');
      button.setAttribute('aria-expanded', 'false');
      button.setAttribute('aria-controls', `menu-panel-${menu.id}`);
      button.textContent = menu.label;
      button.addEventListener('click', event => {
        event.stopPropagation();
        if (this.panel && this.openButtonIndex === index) {
          if (this.openSource === 'explicit') {
            this.close(true);
          } else {
            // The panel was only previewed by hover or arrow-key switching.
            // This click explicitly opens it: keep it shown and hand keyboard
            // focus back to a usable command (pointerdown focused the button).
            this.openSource = 'explicit';
            this.focusFirstItem();
          }
        } else {
          this.open(index, 'explicit');
        }
      });
      button.addEventListener('mouseenter', () => {
        if (this.panel && this.openButtonIndex !== index) {
          this.open(index, 'preview');
        }
      });
      button.addEventListener('keydown', event => this.onButtonKeyDown(event, index));
      container.appendChild(button);
      this.buttons.push(button);
    });
  }

  private onButtonKeyDown(event: KeyboardEvent, index: number): void {
    if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      this.open(index, 'explicit');
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      const delta = event.key === 'ArrowRight' ? 1 : -1;
      const next = (index + delta + MENUS.length) % MENUS.length;
      this.buttons[next]?.focus();
      if (this.panel) {
        this.open(next, 'preview');
      }
    } else if (event.key === 'Escape' && this.panel) {
      event.preventDefault();
      this.close(true);
    }
  }

  private open(index: number, source: MenuOpenSource): void {
    const menu = MENUS[index];
    if (!menu) {
      return;
    }
    this.destroyPanel();

    const button = this.buttons[index];
    this.openButtonIndex = index;
    this.openSource = source;

    const panel = document.createElement('div');
    panel.className = 'menu-panel';
    panel.id = `menu-panel-${menu.id}`;
    panel.setAttribute('role', 'menu');
    panel.setAttribute('aria-labelledby', button.id);
    panel.tabIndex = -1;

    for (const item of menu.items) {
      if (item.kind === 'separator') {
        const separator = document.createElement('div');
        separator.className = 'menu-separator';
        separator.setAttribute('role', 'separator');
        panel.appendChild(separator);
        continue;
      }

      const state = this.options.getItemState(item);
      if (state.hidden) continue;
      const element = document.createElement('button');
      element.type = 'button';
      element.className = 'menu-item';
      element.dataset.menuItem = item.id ?? '';
      element.setAttribute('role', item.checkable ? 'menuitemcheckbox' : 'menuitem');
      if (item.checkable) {
        element.setAttribute('aria-checked', state.checked ? 'true' : 'false');
      }
      if (state.disabled) {
        element.disabled = true;
        element.setAttribute('aria-disabled', 'true');
      } else {
        element.setAttribute('aria-disabled', 'false');
      }
      const checked = Boolean(item.checkable && state.checked);
      const shortcut = item.shortcut ? formatShortcut(item.shortcut, PLATFORM) : '';
      element.innerHTML = [
        `<span class="menu-item__icon">${item.icon ? icon(item.icon, 15) : ''}</span>`,
        `<span class="menu-item__label">${item.label ?? ''}</span>`,
        `<span class="menu-item__shortcut">${shortcut ? `<kbd>${shortcut}</kbd>` : ''}</span>`,
        `<span class="menu-item__check">${checked ? icon('check', 14) : ''}</span>`,
      ].join('');
      if (state.detail) {
        element.querySelector('.menu-item__shortcut')!.textContent = state.detail;
      }
      element.addEventListener('click', () => {
        if (element.disabled || !item.id) {
          return;
        }
        this.close(false);
        this.options.onAction(item.id);
      });
      element.addEventListener('mousemove', () => {
        if (!element.disabled && document.activeElement !== element) {
          element.focus({ preventScroll: true });
        }
      });
      panel.appendChild(element);
    }

    panel.addEventListener('keydown', event => this.onPanelKeyDown(event, index));
    panel.addEventListener('contextmenu', event => event.preventDefault());
    document.body.appendChild(panel);
    this.panel = panel;
    button.setAttribute('aria-expanded', 'true');

    // Position under the trigger, clamped to the viewport.
    const rect = button.getBoundingClientRect();
    const panelRect = panel.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    let left = rect.left;
    if (left + panelRect.width > viewportWidth - 8) {
      left = Math.max(8, viewportWidth - panelRect.width - 8);
    }
    panel.style.left = `${Math.round(left)}px`;
    panel.style.top = `${Math.round(rect.bottom + 5)}px`;

    // Always keep keyboard focus inside the popup. When hovering from another
    // open menu the previous panel (and its focused item) has just been
    // removed, so without this arrows/Esc would land on <body> and be lost.
    this.focusFirstItem();
  }

  /** Focus the first usable command in the open panel, or the panel itself when none is usable. */
  private focusFirstItem(): void {
    if (!this.panel) {
      return;
    }
    const first = this.enabledItems()[0];
    (first ?? this.panel).focus({ preventScroll: true });
  }

  private enabledItems(): HTMLButtonElement[] {
    if (!this.panel) {
      return [];
    }
    return Array.from(
      this.panel.querySelectorAll<HTMLButtonElement>('.menu-item:not([disabled])'),
    );
  }

  private onPanelKeyDown(event: KeyboardEvent, index: number): void {
    const items = this.enabledItems();
    const activeIndex = items.indexOf(document.activeElement as HTMLButtonElement);

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.close(true);
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (items.length === 0) {
        return;
      }
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      const next = activeIndex < 0 ? (delta > 0 ? 0 : items.length - 1) : (activeIndex + delta + items.length) % items.length;
      items[next].focus();
      return;
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      const target = event.key === 'Home' ? items[0] : items[items.length - 1];
      target?.focus();
      return;
    }
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      const delta = event.key === 'ArrowRight' ? 1 : -1;
      const nextIndex = (index + delta + MENUS.length) % MENUS.length;
      this.open(nextIndex, 'preview');
      return;
    }
    if (event.key === 'Tab') {
      const button = this.buttons[index];
      this.close(false);
      button?.focus();
    }
  }

  private destroyPanel(): void {
    if (this.panel) {
      this.panel.remove();
      this.panel = null;
    }
    if (this.openButtonIndex >= 0) {
      this.buttons[this.openButtonIndex]?.setAttribute('aria-expanded', 'false');
    }
    this.openButtonIndex = -1;
    this.openSource = null;
  }

  close(restoreFocus: boolean): void {
    const buttonIndex = this.openButtonIndex;
    this.destroyPanel();
    if (restoreFocus && buttonIndex >= 0) {
      this.buttons[buttonIndex]?.focus({ preventScroll: true });
    }
  }

  /**
   * Panel-level keydown only fires while focus lives inside the popup. As a
   * safety net — and for the hover-switch case where the old focused item is
   * destroyed — Esc is handled at document capture level whenever a menu is
   * open and no modal dialog is present.
   */
  private readonly onDocumentKeyDown = (event: KeyboardEvent): void => {
    if (!this.panel || event.key !== 'Escape' || event.isComposing) {
      return;
    }
    if (document.querySelector('.modal-backdrop')) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    this.close(true);
  };

  private readonly onDocumentPointerDown = (event: PointerEvent): void => {
    if (!this.panel) {
      return;
    }
    const target = event.target as Node | null;
    if (!target) {
      return;
    }
    if (this.panel.contains(target)) {
      return;
    }
    if (this.buttons.some(button => button.contains(target))) {
      return;
    }
    this.close(false);
  };

  private readonly onWindowResize = (): void => {
    if (this.panel) {
      this.close(false);
    }
  };

  private readonly onWindowBlur = (): void => {
    if (this.panel) {
      this.close(false);
    }
  };
}
