import { UNTITLED_TITLE, type WorkspaceTab } from './workspace';

/** The subset of tab fields that decide whether the first-run placeholder is still pristine. */
export type WelcomeTabLike = Pick<
  WorkspaceTab,
  | 'ephemeral'
  | 'path'
  | 'title'
  | 'baselineMarkdown'
  | 'draftMarkdown'
  | 'isDirty'
  | 'forceDirty'
>;

/**
 * True only for the auto-created first-run placeholder while it is exactly as
 * mounted: ephemeral, clean, untitled, and with its live draft still equal to
 * its baseline. `applyActiveDirty` permanently clears `ephemeral` on the first
 * edit, so an edit-then-undo can never turn a real user document back into the
 * reusable placeholder. Ordinary empty untitled tabs are never ephemeral.
 *
 * The helper deliberately accepts both a filled welcome placeholder and the
 * blank desktop placeholder that is waiting for the startup-file check; the
 * controller tracks which one belongs to a genuinely fresh launch.
 */
export function isPristineWelcomeTab(
  tab: WelcomeTabLike,
  currentDraft: string = tab.draftMarkdown,
): boolean {
  return (
    tab.ephemeral &&
    !tab.isDirty &&
    !tab.forceDirty &&
    tab.path === null &&
    tab.title === UNTITLED_TITLE &&
    currentDraft === tab.draftMarkdown &&
    tab.draftMarkdown === tab.baselineMarkdown
  );
}
