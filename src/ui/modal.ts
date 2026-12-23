import { icon } from '../lib/icons';

export interface ModalConfig {
  title: string;
  /** Trusted, app-authored markup only. Dynamic values must be set via DOM APIs. */
  bodyHtml: string;
  footerHtml?: string;
  width?: number;
  className?: string;
  showClose?: boolean;
  dismissOnBackdrop?: boolean;
  initialFocus?: string;
  ariaDescribedBy?: string;
  onMount?: (modal: ModalHandle) => void;
  /** Called for Esc, the header close button and backdrop clicks. */
  onDismiss?: () => void;
}

export interface ModalHandle {
  overlay: HTMLElement;
  card: HTMLElement;
  body: HTMLElement;
  footer: HTMLElement | null;
  close: () => void;
  modalId: string;
}

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'textarea:not([disabled])',
  'select:not([disabled])',
  'a[href]',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/**
 * Owns the single active dialog: focus placement, focus trapping, Esc and
 * backdrop dismissal, and focus restoration to the invoking control.
 */
export class ModalHost {
  private current: ModalHandle | null = null;
  private previousFocus: HTMLElement | null = null;
  private config: ModalConfig | null = null;
  private counter = 0;

  constructor(private readonly container: HTMLElement) {}

  get isOpen(): boolean {
    return this.current !== null;
  }

  open(config: ModalConfig): ModalHandle {
    if (this.current) {
      this.close(false);
    }

    this.config = config;
    this.counter += 1;
    const modalId = `lullquill-modal-${this.counter}`;
    const titleId = `${modalId}-title`;
    const active = document.activeElement;
    this.previousFocus = active instanceof HTMLElement && active !== document.body ? active : null;

    const overlay = document.createElement('div');
    overlay.className = 'modal-backdrop';
    overlay.dataset.modalBackdrop = '';

    const card = document.createElement('div');
    card.className = `modal-card${config.className ? ` ${config.className}` : ''}`;
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-labelledby', titleId);
    if (config.ariaDescribedBy) {
      card.setAttribute('aria-describedby', config.ariaDescribedBy);
    }
    if (config.width) {
      card.style.setProperty('--modal-width', `${config.width}px`);
    }

    const header = document.createElement('div');
    header.className = 'modal-header';
    const title = document.createElement('h2');
    title.className = 'modal-title';
    title.id = titleId;
    title.textContent = config.title;
    header.appendChild(title);

    if (config.showClose !== false) {
      const closeButton = document.createElement('button');
      closeButton.type = 'button';
      closeButton.className = 'icon-button modal-x';
      closeButton.setAttribute('aria-label', '关闭对话框');
      closeButton.title = '关闭 (Esc)';
      closeButton.innerHTML = icon('close', 18);
      closeButton.addEventListener('click', () => this.dismiss());
      header.appendChild(closeButton);
    }
    card.appendChild(header);

    const body = document.createElement('div');
    body.className = 'modal-body';
    body.innerHTML = config.bodyHtml;
    card.appendChild(body);

    let footer: HTMLElement | null = null;
    if (config.footerHtml) {
      footer = document.createElement('div');
      footer.className = 'modal-footer';
      footer.innerHTML = config.footerHtml;
      card.appendChild(footer);
    }

    overlay.appendChild(card);
    overlay.addEventListener('mousedown', event => {
      if (event.target === overlay && config.dismissOnBackdrop !== false) {
        event.preventDefault();
        this.dismiss();
      }
    });

    const handle: ModalHandle = {
      overlay,
      card,
      body,
      footer,
      modalId,
      close: () => this.close(true),
    };

    this.current = handle;
    this.container.appendChild(overlay);
    document.addEventListener('keydown', this.onKeyDown, true);

    config.onMount?.(handle);

    const initial =
      (config.initialFocus ? card.querySelector<HTMLElement>(config.initialFocus) : null) ??
      card.querySelector<HTMLElement>('[data-autofocus]') ??
      card.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
    // Delay one frame only when necessary (some WebViews refuse focus on the
    // same tick a node is attached); synchronous focus keeps tests predictable.
    if (initial && !card.contains(document.activeElement)) {
      initial.focus({ preventScroll: true });
    }

    return handle;
  }

  /** Dismiss through Esc/backdrop/close button; routes through onDismiss when present. */
  dismiss(): void {
    const config = this.config;
    if (!this.current || !config) {
      return;
    }
    if (config.onDismiss) {
      config.onDismiss();
    } else {
      this.close(true);
    }
  }

  /** Remove the dialog. `restoreFocus` is false when replacing or after navigation. */
  close(restoreFocus = true): void {
    if (!this.current) {
      return;
    }
    document.removeEventListener('keydown', this.onKeyDown, true);
    this.current.overlay.remove();
    this.current = null;
    this.config = null;

    const previous = this.previousFocus;
    this.previousFocus = null;
    if (restoreFocus && previous && previous.isConnected) {
      previous.focus({ preventScroll: true });
    }
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (!this.current) {
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.dismiss();
      return;
    }
    if (event.key !== 'Tab') {
      return;
    }

    const card = this.current.card;
    const focusables = Array.from(card.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
      element =>
        !element.hasAttribute('disabled') &&
        element.getAttribute('aria-hidden') !== 'true' &&
        element.getClientRects().length > 0,
    );
    if (focusables.length === 0) {
      event.preventDefault();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;

    if (event.shiftKey) {
      if (active === first || !card.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last || !card.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  };
}
