export type NoticeKind = 'success' | 'info' | 'error';

/** Quiet, predictable notice lifetimes (milliseconds on screen). */
export const NOTICE_DURATION: Record<NoticeKind, number> = {
  success: 2400,
  info: 2400,
  error: 4000,
};

/**
 * A single Sonner slot keeps only the latest notice on screen.
 *
 * While a toast is visible, reusing one id updates it in place and restarts
 * our duration timer. Once its lifetime ends we ask Sonner to dismiss it; that
 * transition takes about 200ms. Updating an id which Sonner already marked as
 * removed would leave the replacement invisible, so notices arriving in that
 * closing window are queued (newest wins) until the old node has really left
 * the DOM. The next notice then receives its own complete lifetime.
 *
 * The Sonner/React view lives in `toaster-runtime.tsx` and is imported lazily
 * after first paint (or on the first notice). This module stays dependency-free
 * so `notify()` is synchronous and never pulls the toaster into the entry
 * bundle just because the editor shell imports it.
 */
const NOTICE_ID = 'lullquill-notice';

interface Notice {
  message: string;
  kind: NoticeKind;
  hold: boolean;
}

export interface NotifyOptions {
  /**
   * Keep this notice on screen for its full lifetime: ordinary notices that
   * arrive meanwhile wait in the pending slot instead of replacing it.
   */
  hold?: boolean;
}

type NoticePhase = 'idle' | 'active' | 'closing';
type ToasterRuntime = typeof import('./toaster-runtime');

let phase: NoticePhase = 'idle';
let activeNotice: Notice | null = null;
let pending: Notice | null = null;
let pendingHold: Notice | null = null;
let dismissTimer: number | null = null;
let removalObserver: MutationObserver | null = null;
let removalFallback: number | null = null;

let runtime: ToasterRuntime | null = null;
let runtimePromise: Promise<ToasterRuntime> | null = null;
let toasterContainer: HTMLElement | null = null;
let viewMounted = false;
let hydrationScheduled = false;

function clearDismissTimer(): void {
  if (dismissTimer !== null) {
    window.clearTimeout(dismissTimer);
    dismissTimer = null;
  }
}

function stopWaitingForRemoval(): void {
  removalObserver?.disconnect();
  removalObserver = null;
  if (removalFallback !== null) {
    window.clearTimeout(removalFallback);
    removalFallback = null;
  }
}

function queuePending(notice: Notice): void {
  // Ordinary notices keep their single newest-wins slot. Held notices use a
  // separate slot so a lower-priority arrival cannot discard one while the
  // lazy view loads, a previous node closes, or another held notice is shown.
  if (notice.hold) pendingHold = notice;
  else pending = notice;
}

function takeNextPending(): Notice | null {
  if (pendingHold) {
    const next = pendingHold;
    pendingHold = null;
    return next;
  }
  const next = pending;
  pending = null;
  return next;
}

function finishClosing(): void {
  if (phase !== 'closing') {
    return;
  }
  stopWaitingForRemoval();
  phase = 'idle';
  activeNotice = null;
  const next = takeNextPending();
  if (next) {
    present(next);
  }
}

function beginDismiss(): void {
  dismissTimer = null;
  if (phase !== 'active') {
    return;
  }
  phase = 'closing';
  runtime?.hideNotice(NOTICE_ID);

  if (typeof MutationObserver === 'undefined' || typeof document === 'undefined') {
    finishClosing();
    return;
  }
  const removed = () => !document.querySelector('.toast');
  if (removed()) {
    finishClosing();
    return;
  }
  removalObserver = new MutationObserver(() => {
    if (removed()) {
      finishClosing();
    }
  });
  removalObserver.observe(document.body, { childList: true, subtree: true });
  // MutationObserver is the normal path (Sonner removes the node ~200ms after
  // dismiss). The fallback guarantees a queued notice can never get stuck if
  // the host view removes nodes in an unusual way.
  removalFallback = window.setTimeout(finishClosing, 800);
}

function present(notice: Notice): void {
  if (!runtime || !viewMounted) {
    queuePending(notice);
    return;
  }
  phase = 'active';
  activeNotice = notice;
  // Presenting a held notice keeps any ordinary notice queued behind it.
  if (!notice.hold) pending = null;
  clearDismissTimer();
  runtime.showNotice(NOTICE_ID, notice.message, notice.kind);
  dismissTimer = window.setTimeout(beginDismiss, NOTICE_DURATION[notice.kind]);
}

function mountViewIfNeeded(): void {
  if (!runtime || viewMounted || !toasterContainer) {
    return;
  }
  viewMounted = true;
  runtime.mountToasterView(toasterContainer);
}

function flushPendingIfReady(): void {
  if (!runtime || !viewMounted || phase !== 'idle') {
    return;
  }
  const next = takeNextPending();
  if (next) {
    present(next);
  }
}

function ensureRuntime(): Promise<ToasterRuntime> {
  if (runtime) {
    return Promise.resolve(runtime);
  }
  if (!runtimePromise) {
    runtimePromise = import('./toaster-runtime')
      .then(module => {
        runtime = module;
        mountViewIfNeeded();
        flushPendingIfReady();
        return module;
      })
      .catch(error => {
        runtimePromise = null;
        pending = null;
        pendingHold = null;
        console.error('[Lullquill] Unable to load notification runtime', error);
        throw error;
      });
  }
  return runtimePromise;
}

function scheduleHydration(): void {
  if (hydrationScheduled || runtime || runtimePromise) {
    return;
  }
  hydrationScheduled = true;
  const start = (): void => {
    hydrationScheduled = false;
    void ensureRuntime().catch(() => {
      // Logged in ensureRuntime; the next notice retries the dynamic import.
    });
  };

  const idleWindow = window as Window & {
    requestIdleCallback?: (callback: () => void, options?: { timeout?: number }) => number;
  };
  if (typeof idleWindow.requestIdleCallback === 'function') {
    idleWindow.requestIdleCallback(start, { timeout: 1000 });
  } else {
    window.setTimeout(start, 0);
  }
}

export function notify(
  message: string,
  kind: NoticeKind = 'success',
  options: NotifyOptions = {},
): void {
  const notice: Notice = { message, kind, hold: options.hold === true };
  if (!runtime || !viewMounted) {
    // The lazy view is still loading: keep the newest held and ordinary
    // notices separately so priority survives the wait.
    queuePending(notice);
    void ensureRuntime().catch(() => {
      // Logged in ensureRuntime; a later notice can retry.
    });
    return;
  }
  if (phase === 'closing') {
    // Sonner is tearing down the previous node for a few frames; remember only
    // the newest notice and show it afresh once that teardown ends.
    queuePending(notice);
    return;
  }
  if (activeNotice?.hold && !notice.hold) {
    // A held notice keeps its full, uninterrupted lifetime. Ordinary notices
    // wait their turn, and a newer one replaces only an older queued notice.
    queuePending(notice);
    return;
  }
  // A held notice yields only to a newer held notice; ordinary notices wait.
  // Presenting it leaves any ordinary notice already queued behind it.
  present(notice);
}

/** Reserve the host now and lazily mount shadcn/ui's Sonner toaster once. */
export function mountToaster(container: HTMLElement): void {
  toasterContainer = container;
  mountViewIfNeeded();
  if (runtime && viewMounted) {
    flushPendingIfReady();
    return;
  }
  scheduleHydration();
}
