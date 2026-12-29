import type { EditorSession } from '../editor/editor-session';
import type { UnsavedChoice } from '../ui/dialogs';
import { pickActiveTabAfterClose, type SourceViewSnapshot } from './close-active';
import type { WorkspaceTab } from './workspace';
import type { WorkspaceController } from './workspace-controller';

interface CloseActions {
  dismissDialogs(): void;
  flush(): Promise<void> | null;
  activate(id: string): Promise<boolean>;
  confirm(tab: WorkspaceTab): Promise<UnsavedChoice>;
  save(id: string): Promise<boolean>;
  discard(tab: WorkspaceTab): Promise<void>;
  remove(id: string): Promise<boolean>;
  restoreView(tab: WorkspaceTab, view: SourceViewSnapshot): void;
  forceClose(updateVersion?: string): Promise<boolean>;
}

function isDirty(tab: WorkspaceTab): boolean {
  return tab.isDirty || tab.forceDirty;
}

/** Coordinates one window close and the individual tab-close prompts. */
export class CloseController {
  private pending: Promise<void> | null = null;
  private readonly closingTabs = new Set<string>();
  private sourceView: SourceViewSnapshot | null = null;
  committed = false;

  constructor(
    private readonly workspace: WorkspaceController,
    private readonly session: EditorSession,
    private readonly saves: ReadonlyMap<WorkspaceTab, { done: Promise<boolean> }>,
    private readonly actions: CloseActions,
  ) {}

  get active(): boolean {
    return this.pending !== null;
  }

  async whenSettled(): Promise<void> {
    await this.pending;
  }

  request(updateVersion?: string): Promise<void> {
    this.pending ??= this.closeWindow(updateVersion).finally(() => {
      this.pending = null;
      this.sourceView = null;
    });
    return this.pending;
  }

  /** Save As can rewrite image paths and offsets without counting as a user edit. */
  beforeDetach(tab: WorkspaceTab): void {
    this.session.recordReadingHeading(tab);
    const view = this.sourceView;
    if (view?.tabId === tab.id && (view.editRevision !== tab.editRevision ||
        (this.session.mode === 'source' && view.rawText !== this.session.sourceText))) {
      this.sourceView = this.session.captureSourceView(tab);
    }
  }

  leaveSource(): void {
    if (this.sourceView?.tabId === this.workspace.activeTabId) this.sourceView = null;
  }

  sourceViewFor(tab: WorkspaceTab): SourceViewSnapshot | null {
    const view = this.sourceView;
    if (!view || view.tabId !== tab.id || view.editRevision !== tab.editRevision) return null;
    // Discard/reload invalidates the captured text. Reuse only the view range.
    if (view.generation !== tab.generation) {
      this.sourceView = { ...view, generation: tab.generation, rawText: tab.draftMarkdown };
    }
    return this.sourceView;
  }

  async closeTab(id: string): Promise<boolean> {
    if (this.active || this.closingTabs.has(id)) return false;
    const tab = this.workspace.find(id);
    if (!tab) return false;
    this.closingTabs.add(id);
    try {
      if (this.workspace.isRenaming(tab.path)) {
        await this.workspace.pendingRename?.catch(() => {});
        if (this.active || this.workspace.find(id) !== tab) return false;
      }
      const pending = this.saves.get(tab);
      if (pending) {
        await pending.done;
        if (this.active || this.saves.has(tab) || this.workspace.find(id) !== tab) return false;
      }
      const { generation, editRevision } = tab;
      if (isDirty(tab) && !(await this.resolveChanges(tab, 'tab'))) return false;
      if (this.active || this.workspace.find(id) !== tab || this.saves.has(tab) || this.workspace.isRenaming(tab.path) ||
          tab.generation !== generation || tab.editRevision !== editRevision) return false;
      if (this.workspace.active === tab && !isDirty(tab)) this.session.recordReadingHeading(tab);
      const removed = await this.actions.remove(id);
      if (removed) this.session.forgetTab(tab);
      return removed;
    } finally {
      this.closingTabs.delete(id);
    }
  }

  private async resolveChanges(tab: WorkspaceTab, scope: 'tab' | 'window'): Promise<boolean> {
    const { id, generation, editRevision } = tab;
    const current = () =>
      this.active === (scope === 'window') &&
      this.workspace.active === tab &&
      tab.id === id &&
      tab.generation === generation &&
      tab.editRevision === editRevision;
    if (this.workspace.active !== tab && !(await this.actions.activate(id))) return false;
    if (!current()) return false;
    if (!isDirty(tab)) return true;

    const choice = await this.actions.confirm(tab);
    if (!current() || choice === 'cancel') return false;
    if (choice === 'save') {
      const saved = await this.actions.save(id);
      return saved && tab.generation === generation && tab.editRevision === editRevision && !isDirty(tab);
    }
    if (scope === 'window') await this.actions.discard(tab);
    return true;
  }

  private async restore(originalId: string | null): Promise<void> {
    const target = pickActiveTabAfterClose(this.workspace.tabs, originalId);
    if (!target) return;
    if (this.workspace.active !== target) {
      // Mounting restores the range synchronously before awaiting recovery I/O.
      await this.actions.activate(target.id);
    } else if (this.session.mode === 'source') {
      const view = this.sourceViewFor(target);
      if (view) this.actions.restoreView(target, view);
    }
    this.workspace.persist();
  }

  private async closeWindow(updateVersion?: string): Promise<void> {
    this.committed = false;
    const original = this.workspace.active;
    this.sourceView = original && this.session.captureSourceView(original);
    this.actions.dismissDialogs();
    // Let cancelled conflict prompts release their per-tab save promises.
    await Promise.allSettled([this.workspace.pendingRename, ...Array.from(this.saves.values(), save => save.done)]);

    const revisions = new Map(this.workspace.tabs.map(tab => [tab, tab.editRevision]));
    try {
      await this.actions.flush();
      for (const tab of this.workspace.tabs.filter(isDirty)) {
        if (tab.editRevision !== revisions.get(tab) || !(await this.resolveChanges(tab, 'window'))) {
          return;
        }
      }
    } finally {
      await this.restore(original?.id ?? null);
    }

    // Activation itself awaits recovery I/O. Validate all live tabs after the
    // last await, including tabs that were clean when the prompts started.
    const changed = this.workspace.tabs.some(tab => isDirty(tab) || tab.editRevision !== revisions.get(tab));
    if (changed || this.saves.size > 0) return;
    this.committed = await this.actions.forceClose(updateVersion);
  }
}
