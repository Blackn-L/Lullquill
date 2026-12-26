import { afterEach, describe, expect, it, vi } from 'vitest';
import { desktop, type MarkdownFile } from '../src/bridge';
import { FileSessionController } from '../src/lib/file-session-controller';
import { createTab, readRecentFiles, RECENT_STORAGE_KEY } from '../src/lib/workspace';
import { WorkspaceController } from '../src/lib/workspace-controller';

function diskFile(path: string): MarkdownFile {
  return { path, name: '同名.md', content: '磁盘正文\n', fingerprint: 'original', modifiedMs: 1 };
}

function setup() {
  vi.spyOn(desktop, 'isTauri', 'get').mockReturnValue(true);
  const read = vi.spyOn(desktop, 'readMarkdownFile').mockImplementation(async path => diskFile(path));
  const workspace = new WorkspaceController(vi.fn());
  const mount = vi.fn();
  const files = new FileSessionController(workspace, {
    closing: () => false,
    monitorBlocked: () => false,
    activate: async id => {
      workspace.activate(workspace.find(id)!);
      return true;
    },
    flush: () => null,
    releasePlaceholder: vi.fn(),
    mount,
    renderTabs: vi.fn(),
    forgetAutosave: vi.fn(),
    deleteRecovery: vi.fn(async () => {}),
    deleted: vi.fn(),
    conflict: vi.fn(async () => {}),
    toast: vi.fn(),
  });
  return { workspace, files, mount, read };
}

const first = '/甲/同名.md';
const second = '/乙/同名.md';
const selection = { mode: 'wysiwyg', from: 2, to: 4, backward: true } as const;

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.removeItem(RECENT_STORAGE_KEY);
});

describe('closed files and recent views', () => {
  it('reopens from disk in the old slot, skipping untitled tabs and replacing the last blank', async () => {
    const { workspace, files, mount } = setup();
    await files.open(first);
    const previous = workspace.active!;
    Object.assign(previous, { selection, scrollTop: 647 });
    await files.open(second);
    workspace.remove(previous);
    const blank = createTab();
    workspace.add(blank);
    workspace.remove(blank);
    expect(await files.reopenClosed()).toBe(true);
    expect(workspace.tabs.map(tab => tab.path)).toEqual([first, second]);
    expect(workspace.active).toMatchObject({ path: first, selection, scrollTop: 647, isDirty: false });
    expect(workspace.active!.id).not.toBe(previous.id);
    expect(mount).toHaveBeenLastCalledWith(workspace.active, true, 'editor');
    expect(workspace.lastClosed).toBeNull();

    workspace.remove(workspace.active!);
    workspace.remove(workspace.active!);
    await files.reopenClosed();
    expect(workspace.tabs.map(tab => tab.path)).toEqual([second]);
    await files.reopenClosed();
    expect(workspace.tabs.map(tab => tab.path)).toEqual([first, second]);
  });

  it('persists only view metadata by normalized path and ignores stale ranges on content changes', async () => {
    const { workspace, files, read } = setup();
    await files.open(first);
    Object.assign(workspace.active!, { selection, scrollTop: 120, readingHeading: 11 });
    workspace.remove(workspace.active!);
    await files.open(second);
    expect(workspace.active!.selection).toBeNull();
    expect(localStorage.getItem(RECENT_STORAGE_KEY)).not.toContain('磁盘正文');
    const restart = setup();
    await restart.files.open(first);
    expect(restart.workspace.active).toMatchObject({ selection, scrollTop: 120 });
    read.mockResolvedValueOnce({ ...diskFile(first), content: '新版本', fingerprint: 'changed' });
    await files.reopenClosed();
    expect(workspace.active).toMatchObject({ draftMarkdown: '新版本', selection: null, scrollTop: 0, restoreHeading: 11 });
  });

  it('never revives discarded drafts and drops remembered views on individual and bulk removal', async () => {
    const { workspace, files } = setup();
    await files.open(first);
    Object.assign(workspace.active!, { draftMarkdown: '放弃的草稿', isDirty: true, selection });
    workspace.remove(workspace.active!);
    await files.reopenClosed();
    expect(workspace.active).toMatchObject({ draftMarkdown: '磁盘正文\n', selection: null, isDirty: false });
    workspace.active!.selection = selection;
    workspace.remove(workspace.active!);
    await files.open(second);
    workspace.active!.selection = selection;
    workspace.remove(workspace.active!);
    workspace.forgetRecentFile('/乙/./同名.md');
    expect(workspace.lastClosed?.path).toBe(first);
    expect(readRecentFiles().map(item => item.path)).toEqual([first]);
    workspace.clearRecentFiles();
    expect(await files.reopenClosed()).toBe(false);
    expect(readRecentFiles()).toEqual([]);
  });

  it('rejects pending reopens after edits, a newer tab activation or clearing recent files', async () => {
    const { workspace, files } = setup();
    await files.open(first);
    workspace.remove(workspace.active!);
    for (const change of [
      () => workspace.active!.editRevision++,
      () => workspace.add(createTab()),
      () => workspace.clearRecentFiles(),
    ]) {
      const result = files.reopenClosed();
      change();
      expect(await result).toBe(false);
      expect(workspace.findByPath(first)).toBeNull();
    }
  });

  it('ignores a stale external read after leaving and returning to the original tab', async () => {
    const { workspace, files, read } = setup();
    await files.open(first);
    const original = workspace.active!;
    read.mockResolvedValueOnce({ ...diskFile(first), content: '旧轮询', fingerprint: 'stale' });
    const pending = files.reload(original, first, false);
    workspace.add(createTab());
    workspace.activate(original);
    expect(await pending).toBe(false);
    expect(original).toMatchObject({ generation: 1, diskFingerprint: 'original', draftMarkdown: '磁盘正文\n' });
  });

  it('preserves raw blank lines on file open and reload, and skips missing files on the next reopen', async () => {
    const { workspace, files, read } = setup();
    read.mockResolvedValueOnce({ ...diskFile(first), content: '\r\n原文\r\n\r\n\r\n末尾' });
    await files.open(first);
    expect(workspace.active!.draftMarkdown).toBe('\n原文\n\n\n末尾');
    read.mockResolvedValueOnce({ ...diskFile(first), content: '原文\n\n\n更新' });
    await files.reload(workspace.active!, first, true);
    expect(workspace.active!.draftMarkdown).toBe('原文\n\n\n更新');
    workspace.remove(workspace.active!);
    await files.open(second);
    workspace.remove(workspace.active!);
    read.mockRejectedValueOnce(new Error('已删除'));
    expect(await files.reopenClosed()).toBe(false);
    expect(workspace.lastClosed?.path).toBe(first);
  });
});
