import type { RecoverySnapshot } from '../bridge';
import type { SerializedRecoveryStore } from './recovery';
import {
  addRecentFile,
  buildPersistedWorkspace,
  createTab,
  createTabId,
  MAX_RECENT_FILES,
  mergeStartupTabs,
  normalizePathKey,
  pathsEqual,
  readRecentFiles,
  readWorkspace,
  removeRecentFile,
  removeWorkspace,
  writeRecentFiles,
  writeWorkspace,
  type FileView,
  type PersistedTab,
  type PersistedWorkspace,
  type WorkspaceTab,
} from './workspace';

const PERSIST_DELAY_MS = 180;

export interface ClosedFile {
  path: string;
  index: number;
  view?: FileView;
}

function restoreUntitled(meta: PersistedTab, saved: PersistedWorkspace, recoveryIds: Set<string>) {
  if (recoveryIds.has(meta.id) || (meta.id !== saved.activeTabId && saved.tabs.length > 1)) {
    return null;
  }
  return createTab(meta);
}

/** Owns tab identity, session restore and the metadata-only workspace manifest. */
export class WorkspaceController {
  readonly startup = readWorkspace();
  tabs: WorkspaceTab[] = [];
  recentFiles = readRecentFiles();
  ready = false;
  activeEpoch = 0;
  private currentId: string | null = null;
  private persistTimer: number | null = null;
  private readonly undecided = new Set<string>();
  private readonly writing = new Map<string, WorkspaceTab>();
  private readonly opening = new Set<{ path: string }>();
  private rename: { from: string; to: string; done: Promise<void> } | null = null;
  private closed: ClosedFile[] = [];
  private replacementId: string | null = null;

  constructor(private readonly recordView: () => void) {}

  get activeTabId(): string | null {
    return this.currentId;
  }

  get active(): WorkspaceTab | null {
    return this.find(this.currentId);
  }

  find(id: string | null): WorkspaceTab | null {
    return this.tabs.find(tab => tab.id === id) ?? null;
  }

  findByPath(path: string): WorkspaceTab | null {
    return this.tabs.find(tab => tab.path !== null && pathsEqual(tab.path, path)) ?? null;
  }

  /** A late read of a renamed file must neither open nor forget its old path. */
  trackOpen(path: string): () => boolean {
    const request = { path };
    this.opening.add(request);
    return () => this.opening.delete(request) && !this.isRenaming(path);
  }

  get pendingRename(): Promise<void> | undefined {
    return this.rename?.done;
  }

  isRenaming(path: string | null): boolean {
    return !!this.rename && (pathsEqual(path, this.rename.from) || pathsEqual(path, this.rename.to));
  }

  /** The native operation outlives the modal when the window is closing. */
  async runRename(from: string, to: string, apply: () => Promise<void>): Promise<void> {
    if (this.rename) throw new Error('正在重命名，请稍后重试。');
    const done = Promise.resolve().then(apply).finally(() => { this.rename = null; });
    this.rename = { from, to, done };
    await done;
  }

  /** A Save As also owns its destination until the result has been applied. */
  pathTaken(path: string, by?: WorkspaceTab | null): boolean {
    if (this.isRenaming(path)) return true;
    const owner = this.findByPath(path) ?? this.writing.get(normalizePathKey(path));
    return Boolean(owner && owner !== by);
  }

  reserveWrite(path: string, tab: WorkspaceTab): (() => void) | null {
    if (this.pathTaken(path, tab)) return null;
    const key = normalizePathKey(path);
    this.writing.set(key, tab);
    return () => this.writing.delete(key);
  }

  activate(tab: WorkspaceTab): void {
    if (this.currentId !== tab.id) {
      this.currentId = tab.id;
      this.activeEpoch += 1;
    }
  }

  add(tab: WorkspaceTab, index = this.tabs.length): void {
    this.tabs.splice(index, 0, tab);
    this.activate(tab);
  }

  get lastClosed(): ClosedFile | null {
    return this.closed.at(-1) ?? null;
  }

  isEmptyReplacement(tab: WorkspaceTab): boolean {
    return tab.id === this.replacementId && !tab.path && !tab.isDirty && !tab.forceDirty &&
      tab.editRevision === 0 && !tab.draftMarkdown;
  }

  private forgetClosed(path: string): void {
    this.closed = this.closed.filter(file => !pathsEqual(file.path, path));
  }

  private rememberClosed(tab: WorkspaceTab, path: string, index: number): void {
    if (this.active === tab) this.recordView();
    // Discarding a draft must never attach its selection to the disk version.
    const view = !tab.isDirty && !tab.forceDirty && tab.diskFingerprint && tab.selection
      ? {
          fingerprint: tab.diskFingerprint,
          selection: { ...tab.selection },
          scrollTop: tab.scrollTop,
          heading: tab.readingHeading,
        }
      : undefined;
    this.forgetClosed(path);
    this.closed.push({ path, index, view });
    if (this.closed.length > MAX_RECENT_FILES) this.closed.shift();

    const recent = this.recentFiles.find(file => pathsEqual(file.path, path));
    if (recent) {
      recent.view = view;
      writeRecentFiles(this.recentFiles);
    }
  }

  remove(tab: WorkspaceTab): void {
    const index = this.tabs.indexOf(tab);
    if (index < 0) return;
    if (tab.path) this.rememberClosed(tab, tab.path, index);
    this.tabs.splice(index, 1);
    if (this.tabs.length === 0) {
      const replacement = createTab();
      this.replacementId = replacement.id;
      this.add(replacement);
    } else if (this.currentId === tab.id) {
      this.activate(this.tabs[Math.min(index, this.tabs.length - 1)]);
    }
  }

  private trackRecoveries(snapshots: RecoverySnapshot[]): void {
    for (const snapshot of snapshots) this.undecided.add(snapshot.id);
  }

  hasPendingRecovery(id: string): boolean {
    return this.undecided.has(id);
  }

  resolveRecovery(id: string): void {
    this.undecided.delete(id);
  }

  /** A new local draft and a deferred crash draft must not share a storage key. */
  claimDraft(tab: WorkspaceTab): void {
    if (!this.undecided.has(tab.id)) return;
    const active = this.activeTabId === tab.id;
    tab.id = createTabId();
    if (active) this.activate(tab);
  }

  restorePreview(snapshots: RecoverySnapshot[]): void {
    this.trackRecoveries(snapshots);
    const saved = this.startup;
    if (!saved) return;
    for (const meta of saved.tabs) {
      if (meta.path) continue;
      const tab = restoreUntitled(meta, saved, this.undecided);
      if (tab) this.tabs.push(tab);
    }
    if (this.tabs.length) this.activate(this.find(saved.activeTabId) ?? this.tabs[0]);
  }

  async restoreDesktop(
    recovery: SerializedRecoveryStore,
    loadFile: (meta: PersistedTab, path: string) => Promise<WorkspaceTab>,
    captureLive: () => void,
  ): Promise<{ snapshots: RecoverySnapshot[]; mount: WorkspaceTab | null }> {
    const saved = this.startup;
    const restored: WorkspaceTab[] = [];
    let snapshots: RecoverySnapshot[] = [];
    try {
      snapshots = await recovery.list();
    } catch (error) {
      console.warn('[Lullquill] Unable to list recovery snapshots', error);
    }
    if (saved) {
      const recoveryIds = new Set(snapshots.map(snapshot => snapshot.id));
      const restoredPaths = new Set<string>();
      for (const meta of saved.tabs) {
        if (meta.path) {
          try {
            if (restoredPaths.has(normalizePathKey(meta.path))) continue;
            const tab = await loadFile(meta, meta.path);
            const key = normalizePathKey(tab.path ?? meta.path);
            if (restoredPaths.has(key)) continue;
            restoredPaths.add(key);
            restored.push(tab);
          } catch {
            // A missing file may still have a recovery draft to offer.
          }
        } else {
          const tab = restoreUntitled(meta, saved, recoveryIds);
          if (tab) restored.push(tab);
        }
      }
    }

    try {
      snapshots = await recovery.list();
    } catch (error) {
      console.warn('[Lullquill] Unable to refresh recovery snapshots', error);
    }

    // All I/O is finished. Capture and merge the latest editor and tab list
    // synchronously, including edits made during the final recovery scan.
    const mounted = this.active;
    if (mounted && (mounted.isDirty || mounted.forceDirty)) captureLive();
    const merge = mergeStartupTabs(restored, this.tabs, this.currentId, saved?.activeTabId ?? null);
    if (merge.promotedPlaceholder) merge.promotedPlaceholder.ephemeral = false;
    const liveIds = new Set(merge.liveTabs.map(tab => tab.id));
    const pending = snapshots.filter(snapshot => !liveIds.has(snapshot.id));
    this.trackRecoveries(pending);
    this.tabs = merge.tabs;
    const next = this.find(merge.activeTabId);
    if (next) this.activate(next);
    return { snapshots: pending, mount: next === mounted ? null : next };
  }

  persist(): void {
    if (!this.ready) return;
    if (this.persistTimer !== null) {
      window.clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    this.recordView();
    const [first] = this.tabs;
    if (this.tabs.length === 1 && first.ephemeral && !first.isDirty && !first.forceDirty) {
      removeWorkspace();
    } else {
      writeWorkspace(undefined, buildPersistedWorkspace(this.tabs, this.currentId));
    }
  }

  schedulePersist(): void {
    if (!this.ready) return;
    if (this.persistTimer !== null) window.clearTimeout(this.persistTimer);
    this.persistTimer = window.setTimeout(() => this.persist(), PERSIST_DELAY_MS);
  }

  recordRecentFile(path: string, title: string): void {
    this.forgetClosed(path);
    this.recentFiles = addRecentFile(this.recentFiles, { path, title });
    writeRecentFiles(this.recentFiles);
  }

  /**
   * Apply a completed on-disk rename to workspace metadata without touching
   * which tab is active. Every tab opened on the old path is rebound to the
   * returned path/title; remembered closed records follow the file; the
   * recent entry is moved to the top under its new path while keeping any
   * remembered view for the renamed file. The recent list is written once.
   */
  renameFile(oldPath: string, newPath: string, newTitle: string): WorkspaceTab[] {
    for (const request of this.opening) {
      if (pathsEqual(request.path, oldPath) || pathsEqual(request.path, newPath)) this.opening.delete(request);
    }
    const updated: WorkspaceTab[] = [];
    for (const tab of this.tabs) {
      if (pathsEqual(tab.path, oldPath)) {
        tab.path = newPath;
        tab.title = newTitle;
        updated.push(tab);
      }
    }
    for (const file of this.closed) {
      if (pathsEqual(file.path, oldPath)) {
        file.path = newPath;
      }
    }
    const previous = this.recentFiles.find(file => pathsEqual(file.path, oldPath));
    const view: FileView | undefined = previous?.view;
    const remaining = removeRecentFile(this.recentFiles, oldPath);
    this.recentFiles = addRecentFile(
      remaining,
      { path: newPath, title: newTitle, ...(view ? { view } : {}) },
      Date.now(),
    );
    writeRecentFiles(this.recentFiles);
    return updated;
  }

  forgetRecentFile(path: string): void {
    this.forgetClosed(path);
    this.recentFiles = removeRecentFile(this.recentFiles, path);
    writeRecentFiles(this.recentFiles);
  }

  clearRecentFiles(): void {
    this.closed = [];
    this.recentFiles = [];
    writeRecentFiles(this.recentFiles);
  }
}
