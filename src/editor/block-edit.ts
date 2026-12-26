import { closeHistory } from '@tiptap/pm/history';
import type { Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

/** Keep typing on either side of a paste or structural edit in its own undo group. */
export function dispatchBlockEdit(view: EditorView, tr: Transaction): void {
  if (!tr.docChanged) return;
  view.dispatch(closeHistory(tr));
  view.dispatch(closeHistory(view.state.tr));
}
