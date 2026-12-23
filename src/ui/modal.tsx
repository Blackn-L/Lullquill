import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import type { ReactNode } from 'react';

/**
 * Imperative bridge between the vanilla TypeScript controller and React
 * dialogs. Radix Dialog (via shadcn/ui) owns the portal, focus trap, Escape
 * and backdrop dismissal. This host only tracks which dialog is active so
 * synchronous controller checks (`modalHost.isOpen`, system close) keep
 * working exactly as before.
 */
export interface ModalApi {
  /** Unmount the dialog. `restoreFocus` mirrors the old ModalHost contract. */
  close(restoreFocus?: boolean): void;
  /** Route through the dialog's dismissal path (Esc, backdrop, close button). */
  dismiss(): void;
  /**
   * Pass to DialogContent's `onCloseAutoFocus`. Focus restoration is handled
   * synchronously by ModalHost.close so a dialog's resolved promise can still
   * decide where focus belongs next (e.g. returning to the ProseMirror caret).
   */
  handleCloseAutoFocus(event: Event): void;
}

export type ModalRenderer = (api: ModalApi) => ReactNode;

export interface ModalPresentOptions {
  /** Called for Esc, the header close button and backdrop clicks. */
  onDismiss?: () => void;
}

interface ModalEntry {
  readonly id: number;
  node: ReactNode;
  readonly onDismiss?: () => void;
  readonly restoreTarget: HTMLElement | null;
}

export class ModalHost {
  private readonly root: Root;
  private entry: ModalEntry | null = null;
  private counter = 0;
  /** Last focus outside transient menubar popups; fallback when a menu item was removed. */
  private lastStableFocus: HTMLElement | null = null;

  constructor(container: HTMLElement) {
    this.root = createRoot(container);
    document.addEventListener('focusin', this.trackFocus, true);
  }

  private readonly trackFocus = (event: FocusEvent): void => {
    const target = event.target;
    if (
      target instanceof HTMLElement &&
      target !== document.body &&
      !target.closest('.menu-panel, [data-slot="dialog-content"], [data-sonner-toaster]')
    ) {
      this.lastStableFocus = target;
    }
  };

  get isOpen(): boolean {
    return this.entry !== null;
  }

  /**
   * Mount a single active dialog. Replacing an existing dialog does not
   * restore focus to the old invoker first (same as the previous DOM host).
   */
  present(render: ModalRenderer, options: ModalPresentOptions = {}): void {
    if (this.entry) {
      this.close(false);
    }

    const active = document.activeElement;
    const stable = this.lastStableFocus;
    const activeIsStable =
      active instanceof HTMLElement &&
      active !== document.body &&
      active.isConnected &&
      !active.closest('.menu-panel');
    const restoreTarget = activeIsStable ? active : stable && stable.isConnected ? stable : null;

    const entry: ModalEntry = {
      id: (this.counter += 1),
      node: null,
      onDismiss: options.onDismiss,
      restoreTarget,
    };
    const api: ModalApi = {
      close: (restoreFocus = true) => {
        if (this.entry === entry) {
          this.close(restoreFocus);
        }
      },
      dismiss: () => {
        if (this.entry === entry) {
          this.dismiss();
        }
      },
      handleCloseAutoFocus: event => {
        // Radix would try to focus its (unused) DialogTrigger; ModalHost
        // restores focus itself before resolving the dialog promise.
        event.preventDefault();
      },
    };
    entry.node = render(api);
    this.entry = entry;
    this.render(entry.node);
  }

  /** Dismiss through Esc/backdrop/close button; routes through onDismiss when present. */
  dismiss(): void {
    const entry = this.entry;
    if (!entry) {
      return;
    }
    if (entry.onDismiss) {
      entry.onDismiss();
    } else {
      this.close(true);
    }
  }

  /** Remove the dialog synchronously. `restoreFocus` is false on system close/replace. */
  close(restoreFocus = true): void {
    const entry = this.entry;
    if (!entry) {
      return;
    }
    this.entry = null;
    this.render(null);

    if (restoreFocus) {
      const target = entry.restoreTarget;
      if (target && target.isConnected) {
        target.focus({ preventScroll: true });
      }
    }
  }

  private render(node: ReactNode | null): void {
    flushSync(() => {
      this.root.render(node);
    });
  }
}
