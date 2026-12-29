import { desktop, toErrorMessage, type FileStamp } from '../bridge';
import { classifyDiskStamp, conflictKey, shouldPromptDirtyConflict } from './file-conflict';
import { normalizeMarkdown } from './markdown';
import { fileNameFromPath } from './url';
import { createTab, pathsEqual, UNTITLED_TITLE, type WorkspaceTab } from './workspace';
import type { ClosedFile, WorkspaceController } from './workspace-controller';

type OpenFocus = 'editor' | 'preserve';

interface OpenOptions {
  reusePlaceholder?: boolean;
  closed?: ClosedFile;
  shouldCommit?(): boolean;
  focus?(): OpenFocus;
}

interface FileActions {
  closing(): boolean;
  monitorBlocked(tab: WorkspaceTab): boolean;
  activate(id: string, focus: OpenFocus): Promise<boolean>;
  flush(): Promise<void> | null;
  releasePlaceholder(tab: WorkspaceTab): void;
  mount(tab: WorkspaceTab, restoreUi: boolean, focus: OpenFocus): void;
  renderTabs(): void;
  forgetAutosave(id: string): void;
  deleteRecovery(id: string): Promise<void>;
  deleted(tab: WorkspaceTab): void;
  conflict(tab: WorkspaceTab, stamp: FileStamp): Promise<void>;
  toast(message: string, kind: 'info' | 'error'): void;
}

/** Owns the relationship between a mounted document and the disk version it represents. */
export class FileSessionController {
  private readonly checking = new Set<WorkspaceTab>();

  constructor(
    private readonly workspace: WorkspaceController,
    private readonly actions: FileActions,
  ) {}

  /** The backend fingerprints the same bytes it decodes, including the original BOM and line endings. */
  async read(path: string) {
    const file = await desktop.readMarkdownFile(path);
    const finalPath = file.path || path;
    return {
      path: finalPath,
      title: file.name || fileNameFromPath(finalPath) || UNTITLED_TITLE,
      draftMarkdown: file.content.replace(/\r\n?/g, '\n'),
      baselineMarkdown: normalizeMarkdown(file.content),
      diskFingerprint: file.fingerprint,
      diskModifiedMs: file.modifiedMs,
    };
  }

  async reopenClosed(): Promise<boolean> {
    const closed = this.workspace.lastClosed;
    if (!closed) {
      this.actions.toast('没有可重新打开的文件', 'info');
      return false;
    }
    const { active, activeEpoch } = this.workspace;
    const revision = active?.editRevision;
    const generation = active?.generation;
    return this.open(closed.path, {
      closed,
      shouldCommit: () => this.workspace.lastClosed === closed &&
        this.workspace.activeEpoch === activeEpoch && active?.editRevision === revision &&
        active?.generation === generation,
    });
  }

  async open(path: string, options: OpenOptions = {}): Promise<boolean> {
    if (!desktop.isTauri || this.actions.closing() || this.workspace.isRenaming(path)) return false;
    const existing = this.workspace.findByPath(path);
    if (existing) {
      this.workspace.recordRecentFile(existing.path || path, existing.title);
      return this.actions.activate(existing.id, 'editor');
    }

    const current = () => !this.actions.closing() && (options.shouldCommit?.() ?? true);
    const finishRead = this.workspace.trackOpen(path);
    let file;
    try {
      file = await this.read(path);
    } catch (error) {
      if (finishRead() && current()) {
        this.workspace.forgetRecentFile(path);
        this.actions.toast(`打开失败：${toErrorMessage(error)}`, 'error');
      }
      return false;
    }
    if (!finishRead() || !current()) return false;

    // No await between checking ownership and publishing the new tab.
    const focus = options.focus?.() ?? 'editor';
    const opened = this.workspace.findByPath(file.path);
    if (opened) {
      this.workspace.recordRecentFile(file.path, opened.title);
      return this.actions.activate(opened.id, focus);
    }
    if (this.workspace.pathTaken(file.path)) {
      this.actions.toast('其他标签正在保存此文件，请稍后再打开。', 'info');
      return false;
    }

    const active = this.workspace.active;
    const placeholder = active && this.workspace.tabs.length === 1 &&
      ((options.reusePlaceholder && active.ephemeral) ||
        (options.closed && this.workspace.isEmptyReplacement(active))) ? active : null;
    const recovery = placeholder ? null : this.actions.flush();
    const tab = createTab(file);
    const view = options.closed?.view ?? this.workspace.recentFiles.find(entry => pathsEqual(entry.path, file.path))?.view;
    if (view && view.fingerprint === file.diskFingerprint) {
      tab.selection = { ...view.selection };
      tab.scrollTop = view.scrollTop;
    } else if (view) {
      tab.restoreHeading = view.heading;
    }
    this.workspace.add(tab, options.closed?.index);
    if (placeholder) {
      this.actions.releasePlaceholder(placeholder);
      this.workspace.remove(placeholder);
    }
    this.actions.mount(tab, Boolean(view), focus);
    this.actions.renderTabs();
    this.workspace.recordRecentFile(file.path, file.title);
    this.workspace.persist();
    await recovery;
    return true;
  }

  /** Reload may discard only the revision for which the user chose that action. */
  async reload(tab: WorkspaceTab, path: string, confirmed: boolean): Promise<boolean> {
    const { id, generation, editRevision, path: originalPath, diskFingerprint } = tab;
    const { activeEpoch } = this.workspace;
    if (!confirmed && (tab.isDirty || tab.forceDirty)) return false;
    if (this.workspace.find(id) !== tab) return false;
    let file;
    try {
      file = await this.read(path);
    } catch (error) {
      if (confirmed) this.actions.toast(`重新载入失败：${toErrorMessage(error)}`, 'error');
      return false;
    }
    if (this.workspace.find(id) !== tab || tab.generation !== generation ||
        tab.path !== originalPath || tab.diskFingerprint !== diskFingerprint) return false;
    if (tab.editRevision !== editRevision) {
      if (confirmed) this.actions.toast('载入期间有新编辑，已保留当前草稿。', 'info');
      return false;
    }
    if (!confirmed && (this.workspace.activeEpoch !== activeEpoch ||
        tab.isDirty || tab.forceDirty || this.actions.monitorBlocked(tab))) return false;
    if (this.workspace.pathTaken(file.path, tab)) {
      this.actions.toast('该文件已在其他标签中打开或保存。', 'info');
      return false;
    }

    const rebound = !originalPath || !pathsEqual(originalPath, file.path);
    this.actions.forgetAutosave(id);
    Object.assign(tab, file);
    tab.generation += 1;
    tab.preserveSource = false;
    tab.readingHeading = undefined;
    tab.restoreHeading = undefined;
    tab.isDirty = false;
    tab.forceDirty = false;
    tab.lastConflictKey = null;
    tab.ephemeral = false;
    if (this.workspace.active === tab) this.actions.mount(tab, true, 'editor');
    if (rebound) this.workspace.recordRecentFile(file.path, file.title);
    this.actions.renderTabs();
    this.workspace.persist();
    const deletion = this.actions.deleteRecovery(id);
    this.actions.toast(confirmed ? '已重新载入磁盘版本' : '文件已在外部更新，已重新载入', 'info');
    await deletion;
    return true;
  }

  /** Ignore stale polling results after a save, tab change, prompt or reload. */
  async checkActive(): Promise<void> {
    const tab = this.workspace.active;
    if (!desktop.isTauri || !this.workspace.ready || !tab?.path || this.checking.has(tab)) return;
    const { path, generation, diskFingerprint } = tab;
    const { activeEpoch } = this.workspace;
    const current = () => this.workspace.activeEpoch === activeEpoch && this.workspace.active === tab && tab.path === path &&
      tab.generation === generation && tab.diskFingerprint === diskFingerprint &&
      !this.actions.monitorBlocked(tab);
    if (!current()) return;

    this.checking.add(tab);
    try {
      const stamp = await desktop.fileStamp(path).catch(() => null);
      if (!stamp || !current()) return;
      const change = classifyDiskStamp(diskFingerprint, stamp);
      if (change === 'unknown' || change === 'none') return;
      if (!tab.isDirty && !tab.forceDirty) {
        if (change === 'deleted') {
          this.actions.deleted(tab);
          return;
        }
        if (await this.reload(tab, path, false)) return;
        // An edit during the read converts an automatic reload into a conflict.
        if (!current() || (!tab.isDirty && !tab.forceDirty)) return;
      }
      if (!shouldPromptDirtyConflict(tab.lastConflictKey, stamp)) return;
      tab.lastConflictKey = conflictKey(stamp);
      await this.actions.conflict(tab, stamp);
    } finally {
      this.checking.delete(tab);
    }
  }
}
