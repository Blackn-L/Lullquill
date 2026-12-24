import { preloadModalRuntime } from './modal';

/**
 * On-demand dialog bundle. The first caller triggers the dynamic import; later
 * callers share the same pending/resolved promise. A rejected load is evicted
 * so a transient chunk failure can be retried by the next user action.
 *
 * The React modal runtime is fetched in parallel so `ModalHost.present()` can
 * stay synchronous (and flushSync-backed) when a dialog opens. Neither module
 * is referenced statically by the entry bundle.
 */
let dialogsPromise: Promise<typeof import('./dialogs')> | null = null;

export function loadDialogs(): Promise<typeof import('./dialogs')> {
  if (!dialogsPromise) {
    dialogsPromise = Promise.all([import('./dialogs'), preloadModalRuntime()])
      .then(([dialogs]) => dialogs)
      .catch(error => {
        dialogsPromise = null;
        throw error;
      });
  }
  return dialogsPromise;
}
