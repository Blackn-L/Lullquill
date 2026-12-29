import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { desktop, toErrorMessage, type CheckedWriteResult, type FileStamp, type WrittenFileResult } from '../bridge';
import type { EditorSession } from '../editor/editor-session';
import { localImageDestinations, type LocalImageDestination } from '../images/image-assets';
import {
  changesDirectory, refreshImageDirectory, rewriteImagePaths, rewriteImageSnapshot, writeWithImages, type ImagePaths,
} from '../images/save-with-images';
import type { ConflictChoice, FileConflictDialogOptions } from '../ui/dialogs';
import type { ModalHost } from '../ui/modal';
import { conflictKey, expectedFingerprintForChosenTarget } from './file-conflict';
import { suggestedMarkdownFileName } from './file-name';
import type { FileSessionController } from './file-session-controller';
import { defaultSaveFileName, fileNameFromPath } from './url';
import { draftForSave, pathsEqual, type WorkspaceTab } from './workspace';
import type { WorkspaceController } from './workspace-controller';

interface SaveActions {
  getModalHost(): ModalHost;
  getSourceEditor(): HTMLTextAreaElement;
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
  next?: SaveRequest;
}

interface SaveTarget {
  path: string;
  expected: string | null;
  confirmed?: 'overwrite' | 'recreate';
  images?: LocalImageDestination[];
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
    return this.prompting || this.queues.has(tab) || this.workspace.isRenaming(tab.path);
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
      markdown: active ? this.session.getCurrentMarkdown() : draftForSave(tab),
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

    if (previous) previous.request.next = request;
    const run = async () => {
      // A dependent Save must never fall back to the old path after a failed
      // or cancelled Save As. A new Save As chooses its own destination.
      if (previous && !(await previous.done) && !saveAs) return false;
      if (this.workspace.isRenaming(tab.path)) {
        if (confirmed) return false;
        await this.workspace.pendingRename?.catch(() => {});
      }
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

  private async chooseTarget(request: SaveRequest): Promise<SaveTarget | null> {
    const { tab } = request;
    const suggested = tab.path ? defaultSaveFileName(tab.title) : suggestedMarkdownFileName(request.markdown, tab.title);
    const chosen = await desktop.pickSaveFile(suggested);
    if (!chosen) return null;
    const stamp = await desktop.fileStamp(chosen);
    const path = stamp.path || chosen;
    const sameFile = tab.path && pathsEqual(tab.path, path);
    const target = { path, expected: sameFile ? tab.diskFingerprint : expectedFingerprintForChosenTarget(stamp) };
    if (!tab.path || !changesDirectory(tab.path, path) || !this.current(request)) return target;
    const images = localImageDestinations(request.markdown);
    if (!images.length) return target;
    const { confirmSaveWithImages } = await import('../ui/save-with-images');
    if (!this.current(request)) return null;
    const count = new Set(images.map(image => image.relativePath)).size;
    const choice = await confirmSaveWithImages(this.actions.getModalHost(), count);
    if (choice === 'cancel') return null;
    return choice === 'copy' ? { ...target, images } : target;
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

  private async prompt(tab: WorkspaceTab, path: string, stamp: FileStamp, markdown?: string): Promise<ConflictChoice> {
    if (this.prompting) return 'cancel';
    this.prompting = true;
    try {
      const title = tab.path && pathsEqual(tab.path, path) ? tab.title : fileNameFromPath(path) || tab.title;
      return await this.actions.confirm({
        title, path, exists: stamp.exists,
        current: markdown ?? (tab === this.workspace.active
          ? this.session.getCurrentMarkdown() : draftForSave(tab)),
        fingerprint: stamp.fingerprint,
        size: stamp.size,
      });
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
      target = await this.chooseTarget(request);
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
        let result: CheckedWriteResult;
        let paths: ImagePaths | undefined;
        if (target.images) {
          if (!tab.path) return false;
          const copy = await writeWithImages(tab.path, path, request.markdown, expected, target.images);
          result = copy.outcome;
          paths = copy.paths;
        } else {
          result = await desktop.writeMarkdownFileChecked(path, request.markdown, expected);
        }
        if (!this.current(request)) return false;
        if (result.status === 'written') {
          await this.applySuccess(request, target, result, paths);
          return true;
        }
        stamp = result.current;
      } finally {
        release();
      }

      if (tab.path && pathsEqual(tab.path, path)) tab.lastConflictKey = conflictKey(stamp);
      const choice = await this.prompt(tab, path, stamp, request.markdown);
      if (!this.current(request) || choice === 'cancel') return false;
      if (choice === 'reload') return this.files.reload(tab, path, true);
      if (choice === 'saveAs') {
        target = await this.chooseTarget(request);
      } else {
        if ((choice === 'overwrite') !== stamp.exists) return false;
        target = { ...this.confirmedTarget(path, stamp), images: target.images };
      }
    }
    this.actions.toast('保存失败：冲突未能解决', 'error');
    return false;
  }

  private applyImagePaths(request: SaveRequest, paths: ImagePaths): void {
    const { tab } = request;
    // Saves queued while the picker or copy was pending captured the previous folder's references too.
    for (let pending: SaveRequest | undefined = request; pending; pending = pending.next) {
      if (pending.generation !== request.generation) break;
      const original = pending.markdown;
      pending.markdown = rewriteImagePaths(original, paths);
      if (pending.sourceRaw !== null) {
        pending.sourceRaw = pending.sourceRaw === original ? pending.markdown : rewriteImagePaths(pending.sourceRaw, paths);
      }
      if (pending.richDoc) pending.richDoc = rewriteImageSnapshot(pending.richDoc, paths);
    }
    if (tab !== this.workspace.active) {
      const selection = tab.selection?.mode === 'source' ? tab.selection : undefined;
      tab.draftMarkdown = rewriteImagePaths(tab.draftMarkdown, paths, selection);
    } else if (this.session.mode === 'source') {
      const editor = this.actions.getSourceEditor();
      const selection = { from: editor.selectionStart, to: editor.selectionEnd };
      const direction = editor.selectionDirection;
      const scroll = editor.scrollTop;
      const raw = rewriteImagePaths(editor.value, paths, selection);
      if (raw === editor.value) return;
      editor.value = raw;
      this.session.sourceText = raw;
      editor.setSelectionRange(selection.from, selection.to, direction);
      editor.scrollTop = scroll;
      this.session.recordSelection(tab);
    }
  }

  private async applySuccess(
    request: SaveRequest, target: SaveTarget, result: WrittenFileResult, paths?: ImagePaths,
  ): Promise<void> {
    if (paths) this.applyImagePaths(request, paths);
    const { tab, markdown, revision } = request;
    const path = result.path || target.path;
    const moved = changesDirectory(tab.path, path);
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
      if (moved && this.session.editor) refreshImageDirectory(this.session.editor, path, paths);
      this.session.markSaved(markdown, request.richDoc, request.sourceRaw);
      tab.draftMarkdown = this.session.getDraftMarkdown();
      tab.isDirty = this.session.mode === 'source'
        ? draftForSave(tab) !== markdown
        : this.session.isDirty();
      state.isDirty = tab.isDirty;
    } else {
      tab.isDirty = draftForSave(tab) !== markdown;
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
