import type { ReactNode } from 'react';

/**
 * Imperative bridge between the vanilla TypeScript controller and React
 * dialogs. Radix Dialog (via shadcn/ui) owns the portal, focus trap, Escape
 * and backdrop dismissal. This host only tracks which dialog is active so
 * synchronous controller checks (`modalHost.isOpen`, `cancel`, `close`, system
 * close) keep working exactly as before.
 *
 * This module is deliberately React-free: the native controller is part of
 * the entry chunk, so importing React DOM here would drag the whole runtime
 * into first paint. React/ReactDOM live in `modal-runtime.ts`, fetched with
 * the dialog bundle (see `preloadModalRuntime`) or on first `present()`.
 * React elements are plain objects, so `render(api)` is still evaluated
 * synchronously and the controller-facing contract stays synchronous.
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
  /**
   * Called once for the active dialog when the lazy React runtime cannot be
   * loaded or mounted. The dialog is then cancelled through `onDismiss` with
   * focus restoration suppressed, so awaiting callers settle instead of
   * hanging. Callers that did not come through `loadDialogs()` use this to
   * surface the same user-visible error feedback (e.g. an error toast).
   */
  onRuntimeError?: (error: unknown) => void;
}

interface ModalEntry {
  readonly id: number;
  node: ReactNode;
  readonly onDismiss?: () => void;
  readonly onRuntimeError?: (error: unknown) => void;
  readonly restoreTarget: HTMLElement | null;
  /**
   * Set by `cancel(false)`. The first close consumes it so an `onDismiss`
   * finish helper calling `host.close()` (default restore) cannot steal focus
   * back to the original trigger during a forced cancellation.
   */
  suppressNextFocusRestore: boolean;
}

type RendererAttachResult =
  | { state: 'attached' }
  | { state: 'pending' }
  | { state: 'failed'; error: unknown };

type ModalRuntimeModule = typeof import('./modal-runtime');
type ModalRendererBackend = (node: ReactNode | null) => void;

let modalRuntime: ModalRuntimeModule | null = null;
let modalRuntimePromise: Promise<ModalRuntimeModule> | null = null;

/**
 * Fetch the React-backed modal renderer. Shared by the lazy dialog bundle so
 * the first dialog opens synchronously once its module has arrived; a rejected
 * load is evicted so the next action can retry.
 */
export function preloadModalRuntime(): Promise<ModalRuntimeModule> {
  if (modalRuntime) {
    return Promise.resolve(modalRuntime);
  }
  if (!modalRuntimePromise) {
    modalRuntimePromise = import('./modal-runtime')
      .then(module => {
        modalRuntime = module;
        return module;
      })
      .catch(error => {
        modalRuntimePromise = null;
        throw error;
      });
  }
  return modalRuntimePromise;
}

export class ModalHost {
  private readonly container: HTMLElement;
  private renderer: ModalRendererBackend | null = null;
  private entry: ModalEntry | null = null;
  private readonly closeWaiters: Array<() => void> = [];
  private waitingForRuntime = false;
  private counter = 0;
  /** Last focus outside transient menubar popups; fallback when a menu item was removed. */
  private lastStableFocus: HTMLElement | null = null;

  constructor(
    container: HTMLElement,
    private readonly restoreFocus: (target: HTMLElement) => void = target => target.focus({ preventScroll: true }),
  ) {
    this.container = container;
    document.addEventListener('focusin', this.trackFocus, true);
    const attached = this.attachRenderer();
    if (attached.state === 'failed') {
      console.error('[Lullquill] Unable to mount modal runtime', attached.error);
    }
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

  /**
   * Create the React root when the runtime module is already available.
   * Distinguishes "not fetched yet" from an actual mount failure so failures
   * can be reported to the active dialog instead of being silently dropped.
   */
  private attachRenderer(): RendererAttachResult {
    if (this.renderer) {
      return { state: 'attached' };
    }
    if (!modalRuntime) {
      return { state: 'pending' };
    }
    try {
      this.renderer = modalRuntime.createReactModalRenderer(this.container);
      return { state: 'attached' };
    } catch (error) {
      return { state: 'failed', error };
    }
  }

  /** Render the currently open entry once a renderer exists. */
  private renderPending(): void {
    const entry = this.entry;
    if (this.renderer && entry) {
      this.renderer(entry.node);
    }
  }

  /**
   * Unified load/mount failure path: report once to the active dialog, then
   * settle it through onDismiss with restoreFocus suppressed. Defensive
   * try/catch blocks guarantee a throwing error callback or finish helper
   * cannot leave an unhandled rejection or a ghost `isOpen === true` state.
   */
  private handleRuntimeFailure(error: unknown): void {
    console.error('[Lullquill] Unable to load modal runtime', error);
    const entry = this.entry;
    if (!entry) {
      return;
    }
    if (entry.onRuntimeError) {
      try {
        entry.onRuntimeError(error);
      } catch (callbackError) {
        console.error('[Lullquill] Modal runtime error handler failed', callbackError);
      }
    }
    // The callback may already have routed through ModalApi.close/dismiss.
    if (this.entry !== entry) {
      return;
    }
    try {
      this.cancel(false);
    } catch (dismissError) {
      console.error('[Lullquill] Unable to settle dialog after modal runtime failure', dismissError);
    }
    if (this.entry === entry) {
      try {
        this.close(false);
      } catch (closeError) {
        console.error('[Lullquill] Unable to unmount dialog after modal runtime failure', closeError);
      }
    }
  }

  /** Wait for the lazy runtime chunk, attach the renderer, then render the pending entry. */
  private async awaitRuntimeAndRender(): Promise<void> {
    let failed = false;
    let failure: unknown;
    try {
      await preloadModalRuntime();
      const attached = this.attachRenderer();
      if (attached.state === 'attached') {
        this.waitingForRuntime = false;
        this.renderPending();
        return;
      }
      failed = true;
      failure = attached.state === 'failed' ? attached.error : new Error('Modal runtime module did not initialize');
    } catch (error) {
      failed = true;
      failure = error;
    }
    this.waitingForRuntime = false;
    if (failed) {
      this.handleRuntimeFailure(failure);
    }
  }

  /** Load the React runtime on demand when `present()` arrives before preload finishes. */
  private ensureRenderer(): void {
    const attached = this.attachRenderer();
    if (attached.state === 'attached') {
      this.renderPending();
      return;
    }
    if (attached.state === 'failed') {
      this.handleRuntimeFailure(attached.error);
      return;
    }
    if (this.waitingForRuntime) {
      return;
    }
    this.waitingForRuntime = true;
    void this.awaitRuntimeAndRender();
  }

  get isOpen(): boolean {
    return this.entry !== null;
  }

  whenClosed(): Promise<void> {
    if (!this.entry) return Promise.resolve();
    return new Promise(resolve => this.closeWaiters.push(resolve));
  }

  /**
   * Mount a single active dialog. Replacing an existing dialog first settles
   * that dialog's dismissal path so any Promise awaiting it cannot hang; the
   * new dialog then becomes the sole active modal.
   */
  present(render: ModalRenderer, options: ModalPresentOptions = {}): void {
    if (this.entry) {
      this.cancel(false);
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
      onRuntimeError: options.onRuntimeError,
      restoreTarget,
      suppressNextFocusRestore: false,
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
    this.cancel(true);
  }

  /**
   * Forceful cancellation (system window close, replacing an active dialog).
   * Unlike `close()`, this always settles the dialog's Promise through its
   * `onDismiss` path. Dialog `finish()` helpers are idempotent, so their
   * `host.close()` call after this resolves does not double-settle or recurse.
   */
  cancel(restoreFocus = true): void {
    const entry = this.entry;
    if (!entry) {
      return;
    }
    // Entry-scoped: onDismiss typically calls finish() → host.close() with the
    // default restoreFocus=true. Arm the suppression so the first close for
    // this cancellation honors the caller's restoreFocus=false.
    entry.suppressNextFocusRestore = !restoreFocus;
    if (entry.onDismiss) {
      entry.onDismiss();
      // Defensive: an onDismiss that forgot to close must not leave a ghost modal.
      if (this.entry === entry) {
        this.close(restoreFocus);
      }
      return;
    }
    this.close(restoreFocus);
  }

  /**
   * Unmount the dialog synchronously without invoking `onDismiss`. Programmatic
   * `finish()` paths call this only after settling their Promise; forced or
   * external cancellation must use `cancel()`/`dismiss()` instead.
   */
  close(restoreFocus = true): void {
    const entry = this.entry;
    if (!entry) {
      return;
    }
    // Consume any forced-cancellation suppression on this entry only, so a
    // later programmatic close for another dialog restores focus normally.
    const shouldRestoreFocus = restoreFocus && !entry.suppressNextFocusRestore;
    entry.suppressNextFocusRestore = false;
    this.entry = null;
    for (const resolve of this.closeWaiters.splice(0)) resolve();
    this.render(null);

    if (shouldRestoreFocus) {
      const target = entry.restoreTarget;
      if (target && target.isConnected) {
        this.restoreFocus(target);
      }
    }
  }

  private render(node: ReactNode | null): void {
    if (this.renderer) {
      this.renderer(node);
    } else if (node !== null) {
      // First open happened before preload finished: remember the entry and
      // render it as soon as the React runtime arrives.
      this.ensureRenderer();
    }
  }
}
