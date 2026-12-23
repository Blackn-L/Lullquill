/**
 * On-demand dialog bundle. The first caller triggers the dynamic import; later
 * callers share the same pending/resolved promise. A rejected load is evicted
 * so a transient chunk failure can be retried by the next user action.
 */
let dialogsPromise: Promise<typeof import('./dialogs')> | null = null;

export function loadDialogs(): Promise<typeof import('./dialogs')> {
  if (!dialogsPromise) {
    dialogsPromise = import('./dialogs').catch(error => {
      dialogsPromise = null;
      throw error;
    });
  }
  return dialogsPromise;
}
