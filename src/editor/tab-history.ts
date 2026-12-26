import type { Editor } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import type { Node } from '@tiptap/pm/model';
import type { RevisionTracker } from '../lib/revision';
import type { WorkspaceTab } from '../lib/workspace';
import { searchPluginKey } from './search';

// TipTap limits history by event count. Also budget inactive editors by the
// size of their text and accumulated changes (a large deletion can be undone).
const MAX_DETACHED = 8;
const MAX_TEXT_UNITS = 8 * 1024 * 1024;

interface DetachedEditor {
  editor: Editor;
  revisions: RevisionTracker;
  changedUnits: number;
  doc: Node;
  generation: number;
  revision: number;
  draft: string;
  baseline: string;
  fingerprint: string | null;
  source: boolean;
  sourceReason: string | null;
}

/** Keep each plugin state with its own schema and destroy the DOM view on detach. */
export class TabHistory {
  private readonly entries = new Map<WorkspaceTab, DetachedEditor>();

  forget(tab: WorkspaceTab): void {
    this.entries.get(tab)?.editor.destroy();
    this.entries.delete(tab);
  }

  take(tab: WorkspaceTab): DetachedEditor | null {
    const entry = this.entries.get(tab);
    if (!entry) return null;
    this.entries.delete(tab);
    if (entry.generation !== tab.generation || entry.revision !== tab.editRevision ||
        entry.draft !== tab.draftMarkdown || entry.doc !== entry.editor.state.doc) {
      entry.editor.destroy();
      return null;
    }
    return entry;
  }

  park(tab: WorkspaceTab, entry: Pick<DetachedEditor, 'editor' | 'revisions' | 'source' | 'sourceReason' | 'changedUnits'>): void {
    const { editor, changedUnits } = entry;
    const draft = tab.draftMarkdown;
    const baseline = tab.baselineMarkdown;
    let remaining = MAX_TEXT_UNITS - draft.length - baseline.length - changedUnits;
    if (remaining < 0) {
      editor.destroy();
      return;
    }
    for (const [older, cached] of Array.from(this.entries).reverse()) {
      remaining -= cached.draft.length + cached.baseline.length + cached.changedUnits;
      if (remaining < 0) this.forget(older);
    }
    if (this.entries.size >= MAX_DETACHED) this.forget(this.entries.keys().next().value!);

    // A new typing burst starts on return. Search decorations belong to the
    // current find bar and must not reappear if it was closed in another tab.
    editor.view.dispatch(closeHistory(editor.state.tr).setMeta(searchPluginKey, { matches: [], activeIndex: -1 }));
    editor.unmount();
    this.entries.set(tab, {
      ...entry,
      doc: editor.state.doc,
      generation: tab.generation,
      revision: tab.editRevision,
      draft,
      baseline,
      fingerprint: tab.diskFingerprint,
    });
  }
}
