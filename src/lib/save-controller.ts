import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { desktop, toErrorMessage, type FileStamp, type WrittenFileResult } from '../bridge';
import type { EditorSession } from '../editor/editor-session';
import type { ConflictChoice, FileConflictDialogOptions } from '../ui/dialogs';
import { conflictKey, expectedFingerprintForChosenTarget } from './file-conflict';
import type { FileSessionController } from './file-session-controller';
import { normalizeMarkdown } from './markdown';
import { defaultSaveFileName, fileNameFromPath } from './url';
import { pathsEqual, type WorkspaceTab } from './workspace';
import type { WorkspaceController } from './workspace-controller';

interface SaveActions {
  confirm(options: FileConflictDialogOptions): Promise<ConflictChoice>;
  refresh(tab: WorkspaceTab): void;
  scheduleAutosave(id: string): void;
  clearRecovery(id: string): Promise<void>;
  toast(message: string, kind: 'info' | 'error' | 'success'): void;
}

interface SaveRequest {
  tab: WorkspaceTab;
  generation: number;
  revision: number;
  saveAs: boolean;
  markdown: string;
  sourceRaw: string | null;
  richDoc: ProseMirrorNode | null;
}

interface SaveTarget {
  path: string;
  expected: string | null;
  confirmed?: 'overwrite' | 'recreate';
}

interface QueuedSave {
  request: SaveRequest;
  done: Promise<boolean>;
}

/** The text is captured at the shortcut. The path and baseline follow earlier writes in this tab. */
export class SaveController {
  // Claiming a new draft changes its recovery ID, but not the live tab.
  private readonly queues = new Map<WorkspaceTab, QueuedSave>();
  private prompting = false;

  constructor(
    private readonly workspace: WorkspaceController,
    private readonly session: EditorSession,
    private readonly files: FileSessionController,
    private readonly actions: SaveActions,
  ) {}

  get pending(): ReadonlyMap<WorkspaceTab, QueuedSave> {
    return this.queues;
  }

  blocksMonitor(tab: WorkspaceTab): boolean {
    return this.prompting || this.queues.has(tab);
  }

  saveActive(saveAs = false): Promise<boolean> {
    const tab = this.workspace.active;
    return tab ? this.save(tab.id, saveAs) : Promise.resolve(false);
  }

  save(id: string, saveAs = false, confirmed?: FileStamp): Promise<boolean> {
    if (!desktop.isTauri) {
      this.actions.toast('浏览器预览模式暂不支持保存文件，请在 Lullquill 桌面应用中使用。', 'info');
      return Promise.resolve(false);
    }
    const tab = this.workspace.find(id);
    if (!tab) return Promise.resolve(false);
    const active = this.workspace.active === tab;
    const editor = active ? this.session.editor : null;
    if (active && !editor) return Promise.resolve(false);
    const request: SaveRequest = {
      tab, generation: tab.generation, revision: tab.editRevision, saveAs,
      markdown: active ? this.session.getCurrentMarkdown() : normalizeMarkdown(tab.draftMarkdown),
      sourceRaw: active && this.session.mode === 'source' ? this.session.sourceText : null,
      richDoc: editor && this.session.mode === 'wysiwyg' ? editor.state.doc : null,
    };
    const previous = this.queues.get(tab);
    if (previous && !confirmed) {
      const last = previous.request;
      if (last.generation === request.generation && last.revision === request.revision &&
          last.saveAs === saveAs && last.markdown === request.markdown && last.sourceRaw === request.sourceRaw) {
        return previous.done;
      }
    }

    const run = async () => {
      // A dependent Save must never fall back to the old path after a failed
      // or cancelled Save As. A new Save As chooses its own destination.
      if (previous && !(await previous.done) && !saveAs) return false;
      if (!this.current(request)) return false;
      try {
        return await this.write(request, confirmed);
      } catch (error) {
        const prefix = this.current(request) ? '保存失败' : '之前的文档保存失败';
        this.actions.toast(`${prefix}：${toErrorMessage(error)}`, 'error');
        return false;
      }
    };
    const done = run().finally(() => {
      if (this.queues.get(tab)?.request === request) this.queues.delete(tab);
    });
    this.queues.set(tab, { request, done });
    return done;
  }

  private current(request: SaveRequest): boolean {
    return this.workspace.tabs.includes(request.tab) && request.tab.generation === request.generation;
  }

  private async chooseTarget(tab: WorkspaceTab): Promise<SaveTarget | null> {
    const chosen = await desktop.pickSaveFile(defaultSaveFileName(tab.title));
    if (!chosen) return null;
    const stamp = await desktop.fileStamp(chosen);
    const path = stamp.path || chosen;
    const sameFile = tab.path && pathsEqual(tab.path, path);
    return { path, expected: sameFile ? tab.diskFingerprint : expectedFingerprintForChosenTarget(stamp) };
  }

  private confirmedTarget(path: string, stamp: FileStamp): SaveTarget {
    // A choice authorizes only the state shown in the dialog. In particular,
    // recreating a missing file must fail if it has since reappeared.
    return {
      path,
      expected: expectedFingerprintForChosenTarget(stamp),
      confirmed: stamp.exists ? 'overwrite' : 'recreate',
    };
  }

  private async prompt(tab: WorkspaceTab, path: string, stamp: FileStamp): Promise<ConflictChoice> {
    if (this.prompting) return 'cancel';
    this.prompting = true;
    try {
      const title = tab.path && pathsEqual(tab.path, path) ? tab.title : fileNameFromPath(path) || tab.title;
      return await this.actions.confirm({ title, path, exists: stamp.exists });
    } finally {
      this.prompting = false;
    }
  }

  async externalConflict(tab: WorkspaceTab, stamp: FileStamp): Promise<void> {
    const { id, generation, path, diskFingerprint } = tab;
    if (!path) return;
    const choice = await this.prompt(tab, path, stamp);
    if (this.workspace.find(id) !== tab || tab.generation !== generation ||
        tab.path !== path || tab.diskFingerprint !== diskFingerprint) return;
    if (choice === 'reload') {
      const reloaded = await this.files.reload(tab, path, true);
      if (!reloaded && (tab.isDirty || tab.forceDirty)) tab.lastConflictKey = null;
    } else if (choice === 'saveAs') {
      await this.save(id, true);
    } else if (choice === 'overwrite' || choice === 'recreate') {
      await this.save(id, false, stamp);
    }
  }

  private async write(request: SaveRequest, confirmed?: FileStamp): Promise<boolean> {
    const { tab } = request;
    let target: SaveTarget | null;
    if (confirmed) {
      target = this.confirmedTarget(tab.path ?? confirmed.path, confirmed);
    } else if (request.saveAs || !tab.path) {
      target = await this.chooseTarget(tab);
    } else {
      target = { path: tab.path, expected: tab.diskFingerprint };
    }

    for (let attempt = 0; attempt < 10; attempt += 1) {
      if (!target || !this.current(request)) return false;
      const { path, expected } = target;
      const release = this.workspace.reserveWrite(path, tab);
      if (!release) {
        this.actions.toast('其他标签正在使用此文件，请选择其他保存位置。', 'info');
        return false;
      }

      let stamp: FileStamp;
      try {
        const result = await desktop.writeMarkdownFileChecked(path, request.markdown, expected);
        if (!this.current(request)) return false;
        if (result.status === 'written') {
          await this.applySuccess(request, target, result);
          return true;
        }
        stamp = result.current;
      } finally {
        release();
      }

      if (tab.path && pathsEqual(tab.path, path)) tab.lastConflictKey = conflictKey(stamp);
      const choice = await this.prompt(tab, path, stamp);
      if (!this.current(request) || choice === 'cancel') return false;
      if (choice === 'reload') return this.files.reload(tab, path, true);
      if (choice === 'saveAs') {
        target = await this.chooseTarget(tab);
      } else {
        if ((choice === 'overwrite') !== stamp.exists) return false;
        target = this.confirmedTarget(path, stamp);
      }
    }
    this.actions.toast('保存失败：冲突未能解决', 'error');
    return false;
  }

  private async applySuccess(request: SaveRequest, target: SaveTarget, result: WrittenFileResult): Promise<void> {
    const { tab, markdown, revision } = request;
    const path = result.path || target.path;
    tab.path = path;
    tab.title = fileNameFromPath(path) || tab.title;
    tab.baselineMarkdown = markdown;
    tab.diskFingerprint = result.fingerprint;
    tab.diskModifiedMs = null;
    tab.forceDirty = false;
    tab.lastConflictKey = null;
    tab.ephemeral = false;

    if (this.workspace.active === tab) {
      const state = this.session.state;
      state.path = path;
      state.title = tab.title;
      state.diskFingerprint = result.fingerprint;
      state.diskModifiedMs = null;
      state.savedRevision = revision;
      this.session.markSaved(markdown, request.richDoc, request.sourceRaw);
      tab.draftMarkdown = this.session.getDraftMarkdown();
      tab.isDirty = this.session.mode === 'source'
        ? normalizeMarkdown(tab.draftMarkdown) !== markdown
        : this.session.isDirty();
      state.isDirty = tab.isDirty;
    } else {
      tab.isDirty = normalizeMarkdown(tab.draftMarkdown) !== markdown;
    }

    this.actions.refresh(tab);
    this.workspace.recordRecentFile(path, tab.title);
    this.workspace.persist();
    if (tab.isDirty) this.actions.scheduleAutosave(tab.id);
    else await this.actions.clearRecovery(tab.id);

    // The write result owns the new baseline. A later stat can only supply its mtime.
    const stamp = await desktop.fileStamp(path).catch(() => null);
    if (!this.current(request)) return;
    if (stamp?.fingerprint === result.fingerprint && tab.diskFingerprint === result.fingerprint) {
      tab.diskModifiedMs = stamp.modifiedMs;
      if (this.workspace.active === tab) this.session.state.diskModifiedMs = stamp.modifiedMs;
    }
    if (this.queues.get(tab)?.request !== request) return;
    if (tab.isDirty) {
      this.actions.toast('已保存先前的内容，仍有新修改待保存。', 'info');
    } else if (target.confirmed) {
      this.actions.toast(target.confirmed === 'recreate' ? '已重新创建文件' : '已覆盖磁盘文件', 'success');
    } else {
      const message = this.workspace.active === tab ? '已保存' : `“${tab.title}”已在后台保存`;
      this.actions.toast(message, 'success');
    }
  }
}
