import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { LullquillApp } from '../src/app';
import { desktop, type MarkdownFile } from '../src/bridge';
import { FileSessionController } from '../src/lib/file-session-controller';
import {
  createBrowserRecoveryStore,
  listBrowserRecoveriesSync,
} from '../src/lib/recovery';
import {
  createTab,
  readRecentFiles,
  RECENT_STORAGE_KEY,
  type FileView,
  type RecentFile,
  type TabSelection,
} from '../src/lib/workspace';
import { WorkspaceController } from '../src/lib/workspace-controller';
import { openRenameDialog, type RenameDialogOptions } from '../src/ui/dialogs';
import { ModalHost, preloadModalRuntime } from '../src/ui/modal';

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.removeItem(RECENT_STORAGE_KEY);
});

describe('WorkspaceController.renameFile', () => {
  it('rebinds every tab opened on the old path while leaving order, other tabs and the active tab untouched', () => {
    const recordView = vi.fn();
    const workspace = new WorkspaceController(recordView);
    const first = createTab({
      id: 'first',
      path: '/notes/old.md',
      title: 'old.md',
      baselineMarkdown: 'base',
      draftMarkdown: '未保存的新正文',
      isDirty: true,
      diskFingerprint: 'fp-first',
      scrollTop: 180,
    });
    const other = createTab({ id: 'other', path: '/notes/other.md', title: 'other.md', isDirty: false });
    // A normalized duplicate spelling of the old path must be rebound as well.
    const second = createTab({ id: 'second', path: '/notes/./old.md', title: '另一个标签标题' });
    const untitled = createTab({ id: 'untitled', title: '未命名', isDirty: true });
    for (const tab of [first, other, second, untitled]) workspace.add(tab);
    workspace.activate(other);
    const activeBefore = workspace.activeTabId;
    const epochBefore = workspace.activeEpoch;
    expect(activeBefore).toBe('other');

    const updated = workspace.renameFile('/notes/old.md', '/notes/新 名称.md', '新 名称.md');

    expect(updated).toHaveLength(2);
    expect(updated[0]).toBe(first);
    expect(updated[1]).toBe(second);
    expect(first).toMatchObject({
      id: 'first',
      path: '/notes/新 名称.md',
      title: '新 名称.md',
      baselineMarkdown: 'base',
      draftMarkdown: '未保存的新正文',
      isDirty: true,
      forceDirty: false,
      diskFingerprint: 'fp-first',
      scrollTop: 180,
    });
    expect(second).toMatchObject({ id: 'second', path: '/notes/新 名称.md', title: '新 名称.md' });
    expect(other).toMatchObject({ id: 'other', path: '/notes/other.md', title: 'other.md' });
    expect(untitled).toMatchObject({ id: 'untitled', path: null, title: '未命名' });
    // Activation and the recorded view hook are deliberately not touched.
    expect(workspace.activeTabId).toBe(activeBefore);
    expect(workspace.activeEpoch).toBe(epochBefore);
    expect(workspace.active).toBe(other);
    expect(recordView).not.toHaveBeenCalled();
    expect(workspace.tabs.map(tab => tab.id)).toEqual(['first', 'other', 'second', 'untitled']);
    expect(workspace.findByPath('/notes/old.md')).toBeNull();
    expect(workspace.findByPath('/notes/新 名称.md')).toBe(first);
    expect(workspace.recentFiles.map(file => ({ path: file.path, title: file.title }))).toEqual([
      { path: '/notes/新 名称.md', title: '新 名称.md' },
    ]);
  });

  it('keeps the recent view, removes the old entry, pins the new path and updates closed records', () => {
    const workspace = new WorkspaceController(vi.fn());
    const selection: TabSelection = { mode: 'source', from: 2, to: 9, backward: true };
    const other = createTab({ id: 'other', path: '/notes/a.md', title: 'a.md', diskFingerprint: 'fp-a' });
    const old = createTab({
      id: 'old',
      path: '/notes/old.md',
      title: 'old.md',
      diskFingerprint: 'fp-old',
      selection,
      scrollTop: 321,
    });
    old.readingHeading = 4;
    const tail = createTab({ id: 'tail', path: '/notes/tail.md', title: 'tail.md' });
    for (const tab of [other, old, tail]) workspace.add(tab);
    workspace.activate(tail);
    workspace.remove(old);
    const closedBefore = workspace.lastClosed;
    expect(closedBefore).toMatchObject({ path: '/notes/old.md', index: 1 });
    expect(closedBefore?.view).toEqual({
      fingerprint: 'fp-old',
      selection: { mode: 'source', from: 2, to: 9, backward: true },
      scrollTop: 321,
      heading: 4,
    });
    const closedViewBefore = structuredClone(closedBefore?.view);

    const recentView: FileView = {
      fingerprint: 'recent-fp',
      selection: { mode: 'source', from: 0, to: 3 },
      scrollTop: 88,
      heading: 2,
    };
    const seeded: RecentFile[] = [
      { path: '/notes/top.md', title: 'top.md', openedAt: 300 },
      { path: '/notes/mid.md', title: 'mid.md', openedAt: 250 },
      { path: '/notes/./old.md', title: 'old.md', openedAt: 200, view: recentView },
      { path: '/notes/older.md', title: 'older.md', openedAt: 100 },
    ];
    workspace.recentFiles = seeded;
    const activeBefore = workspace.activeTabId;
    const epochBefore = workspace.activeEpoch;

    // A normalized variant of the old path is the same file.
    const updated = workspace.renameFile('/notes/./old.md', '/notes/final.md', 'final.md');

    expect(updated).toEqual([]);
    expect(workspace.activeTabId).toBe(activeBefore);
    expect(workspace.activeEpoch).toBe(epochBefore);
    expect(workspace.active).toBe(tail);
    expect(workspace.tabs.map(tab => tab.path)).toEqual(['/notes/a.md', '/notes/tail.md']);

    // The remembered closed occurrence follows the file and keeps its slot and view.
    expect(workspace.lastClosed).toBe(closedBefore);
    expect(workspace.lastClosed).toMatchObject({ path: '/notes/final.md', index: 1 });
    expect(workspace.lastClosed?.view).toEqual(closedViewBefore);

    expect(workspace.recentFiles.map(file => file.path)).toEqual([
      '/notes/final.md',
      '/notes/top.md',
      '/notes/mid.md',
      '/notes/older.md',
    ]);
    expect(workspace.recentFiles[0]).toMatchObject({ path: '/notes/final.md', title: 'final.md', view: recentView });
    expect(workspace.recentFiles[0].openedAt).toBeGreaterThan(300);
    expect(workspace.recentFiles[0].view).toEqual(recentView);
    expect(workspace.recentFiles[1]).toMatchObject({ path: '/notes/top.md', title: 'top.md', openedAt: 300 });
    expect(workspace.recentFiles[2]).toMatchObject({ path: '/notes/mid.md', title: 'mid.md', openedAt: 250 });
    expect(workspace.recentFiles[3]).toMatchObject({ path: '/notes/older.md', title: 'older.md', openedAt: 100 });
    expect(workspace.recentFiles.some(file => file.path.includes('/old.md'))).toBe(false);

    // The recent list is persisted once in its final normalized form.
    expect(readRecentFiles()).toEqual(workspace.recentFiles);
    expect(readRecentFiles().map(file => file.path)).toEqual([
      '/notes/final.md',
      '/notes/top.md',
      '/notes/mid.md',
      '/notes/older.md',
    ]);
    expect(localStorage.getItem(RECENT_STORAGE_KEY)).not.toContain('/old.md');
    expect(localStorage.getItem(RECENT_STORAGE_KEY)).not.toContain('/./old.md');
  });

  it('leaves a recent entry without a view without inventing one and keeps unrelated views', () => {
    const workspace = new WorkspaceController(vi.fn());
    const unrelatedView: FileView = {
      fingerprint: 'fp-other',
      selection: { mode: 'wysiwyg', from: 1, to: 1 },
      scrollTop: 12,
    };
    workspace.recentFiles = [
      { path: '/notes/a.md', title: 'a.md', openedAt: 30 },
      { path: '/notes/old.md', title: 'old.md', openedAt: 20 },
      { path: '/notes/b.md', title: 'b.md', openedAt: 10, view: unrelatedView },
    ];

    const updated = workspace.renameFile('/notes/old.md', '/notes/new.md', 'new.md');

    expect(updated).toEqual([]);
    expect(workspace.recentFiles.map(file => file.path)).toEqual(['/notes/new.md', '/notes/a.md', '/notes/b.md']);
    expect(workspace.recentFiles[0]).not.toHaveProperty('view');
    expect(workspace.recentFiles[0].title).toBe('new.md');
    expect(workspace.recentFiles[2].view).toEqual(unrelatedView);
    expect(readRecentFiles()).toEqual(workspace.recentFiles);
  });
});

function diskFile(path: string): MarkdownFile {
  const name = path.split('/').pop() ?? path;
  return { path, name, content: `# ${name}\n`, fingerprint: `fp-${name}`, modifiedMs: 1 };
}

function setupFiles() {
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
  return { workspace, files, read };
}

describe('renameFile with FileSessionController tabs', () => {
  it('drops a late read of the old path without cancelling unrelated opens', async () => {
    const { workspace, files, read } = setupFiles();
    const old = '/notes/old.md';
    let finish!: (file: MarkdownFile) => void;
    read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const pending = files.open('/notes/./old.md');
    const other = files.open('/notes/other.md');
    workspace.renameFile(old, '/notes/new.md', 'new.md');
    finish(diskFile(old));
    await expect(pending).resolves.toBe(false);
    await expect(other).resolves.toBe(true);
    expect(workspace.findByPath(old)).toBeNull();
    expect(workspace.recentFiles.map(file => file.path)).not.toContain(old);
    await expect(files.open(old)).resolves.toBe(true);
  });

  it('updates clean and dirty tabs opened from disk without reloading, rewriting drafts or switching tabs', async () => {
    const { workspace, files, read } = setupFiles();
    const cleanPath = '/notes/clean.md';
    const dirtyPath = '/notes/dirty.md';
    await files.open(cleanPath);
    const clean = workspace.active!;
    clean.selection = { mode: 'wysiwyg', from: 1, to: 3 };
    clean.scrollTop = 42;
    const cleanBefore = {
      baselineMarkdown: clean.baselineMarkdown,
      draftMarkdown: clean.draftMarkdown,
      isDirty: clean.isDirty,
      forceDirty: clean.forceDirty,
      diskFingerprint: clean.diskFingerprint,
      diskModifiedMs: clean.diskModifiedMs,
      selection: { ...clean.selection },
      scrollTop: clean.scrollTop,
      editRevision: clean.editRevision,
    };
    expect(clean).toMatchObject({ isDirty: false, diskFingerprint: 'fp-clean.md' });
    await files.open(dirtyPath);
    const dirty = workspace.active!;
    expect(clean.path).toBe(cleanPath);
    expect(dirty.path).toBe(dirtyPath);
    // Simulate an unsaved edit in the mounted active document.
    dirty.draftMarkdown = '尚未保存的新正文\n';
    dirty.isDirty = true;
    dirty.editRevision += 1;
    const dirtyBefore = {
      baselineMarkdown: dirty.baselineMarkdown,
      draftMarkdown: dirty.draftMarkdown,
      isDirty: dirty.isDirty,
      forceDirty: dirty.forceDirty,
      diskFingerprint: dirty.diskFingerprint,
      diskModifiedMs: dirty.diskModifiedMs,
      editRevision: dirty.editRevision,
    };
    expect(dirty).toMatchObject({ isDirty: true, draftMarkdown: '尚未保存的新正文\n', diskFingerprint: 'fp-dirty.md' });
    const activeId = workspace.activeTabId;
    const epoch = workspace.activeEpoch;
    expect(activeId).toBe(dirty.id);

    // Rename the clean tab while it is inactive: the dirty active tab keeps its place and draft.
    const updatedClean = workspace.renameFile(cleanPath, '/notes/clean-renamed.txt', 'clean-renamed.txt');
    expect(updatedClean).toEqual([clean]);
    expect(updatedClean[0]).toBe(clean);
    expect(clean.path).toBe('/notes/clean-renamed.txt');
    expect(clean.title).toBe('clean-renamed.txt');
    expect(clean).toMatchObject(cleanBefore);
    expect(clean).toMatchObject({ isDirty: false, forceDirty: false, selection: { mode: 'wysiwyg', from: 1, to: 3 }, scrollTop: 42 });
    expect(workspace.activeTabId).toBe(activeId);
    expect(workspace.active).toBe(dirty);
    expect(workspace.activeEpoch).toBe(epoch);
    expect(dirty.path).toBe(dirtyPath);
    expect(dirty).toMatchObject(dirtyBefore);
    expect(workspace.tabs.map(tab => tab.id)).toEqual([clean.id, dirty.id]);
    expect(workspace.recentFiles.map(file => [file.path, file.title])).toEqual([
      ['/notes/clean-renamed.txt', 'clean-renamed.txt'],
      ['/notes/dirty.md', 'dirty.md'],
    ]);

    // Rename the dirty active tab: path/title follow, the draft and dirty state stay intact.
    const updatedDirty = workspace.renameFile(dirtyPath, '/notes/dirty-renamed.markdown', 'dirty-renamed.markdown');
    expect(updatedDirty).toEqual([dirty]);
    expect(updatedDirty[0]).toBe(dirty);
    expect(dirty.path).toBe('/notes/dirty-renamed.markdown');
    expect(dirty.title).toBe('dirty-renamed.markdown');
    expect(dirty).toMatchObject(dirtyBefore);
    expect(workspace.activeTabId).toBe(activeId);
    expect(workspace.active).toBe(dirty);
    expect(workspace.activeEpoch).toBe(epoch);
    expect(workspace.tabs.map(tab => [tab.id, tab.path, tab.title])).toEqual([
      [clean.id, '/notes/clean-renamed.txt', 'clean-renamed.txt'],
      [dirty.id, '/notes/dirty-renamed.markdown', 'dirty-renamed.markdown'],
    ]);
    expect(workspace.findByPath(cleanPath)).toBeNull();
    expect(workspace.findByPath(dirtyPath)).toBeNull();
    expect(workspace.findByPath('/notes/clean-renamed.txt')).toBe(clean);
    expect(workspace.findByPath('/notes/dirty-renamed.markdown')).toBe(dirty);
    expect(workspace.recentFiles.map(file => file.path)).toEqual([
      '/notes/dirty-renamed.markdown',
      '/notes/clean-renamed.txt',
    ]);
    expect(workspace.recentFiles.every(file => file.view === undefined)).toBe(true);
    expect(readRecentFiles()).toEqual(workspace.recentFiles);
    // renameFile only rebinds metadata: no file is re-read and no draft is rewritten.
    expect(read.mock.calls.map(call => call[0])).toEqual([cleanPath, dirtyPath]);
  });
});

describe('openRenameDialog', () => {
  const container = document.createElement('div');
  const trigger = document.createElement('button');
  let host: ModalHost;

  beforeAll(async () => {
    await preloadModalRuntime();
    document.body.append(trigger, container);
    host = new ModalHost(container);
  });

  afterEach(() => {
    host.cancel(false);
  });

  afterAll(() => {
    container.remove();
    trigger.remove();
  });

  function control<T extends HTMLElement>(selector: string): T {
    const element = document.querySelector<T>(`[role="dialog"] ${selector}`);
    if (!element) throw new Error(`Missing ${selector}`);
    return element;
  }

  function input(): HTMLInputElement {
    return control<HTMLInputElement>('input');
  }

  function form(): HTMLFormElement {
    return control<HTMLFormElement>('form');
  }

  function errorBox(): HTMLElement {
    return control<HTMLElement>('.field-error');
  }

  function button(label: string): HTMLButtonElement {
    const result = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'))
      .find(item => item.textContent === label);
    if (!result) throw new Error(`Missing button ${label}`);
    return result;
  }

  function setInputValue(value: string): void {
    const field = input();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function submitForm(): void {
    form().dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  }

  function escape(): void {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  }

  it('prefills the name, titles itself 重命名文档, selects the stem and explains the rules', async () => {
    trigger.focus();
    const onSubmit = vi.fn(async (_newName: string) => null);
    const pending = openRenameDialog(host, { currentName: '周报 2026.final.md', onSubmit });
    await vi.waitFor(() => expect(input().value).toBe('周报 2026.final.md'));

    expect(document.querySelector('[role="dialog"] .modal-title')?.textContent).toBe('重命名文档');
    const field = input();
    expect(field.value).toBe('周报 2026.final.md');
    expect(document.activeElement).toBe(field);
    expect(field.selectionStart).toBe(0);
    expect(field.selectionEnd).toBe('周报 2026.final'.length);
    expect(field.value.slice(field.selectionEnd ?? -1)).toBe('.md');

    const hint = control<HTMLElement>('.field-hint').textContent ?? '';
    expect(hint).toContain('保留受支持的 Markdown 扩展名');
    for (const char of ['/', '\\', ':', '*', '?', '"', '<', '>', '|']) {
      expect(hint).toContain(char);
    }
    expect(errorBox().getAttribute('role')).toBe('alert');
    expect(errorBox().hidden).toBe(true);
    expect(field.getAttribute('aria-invalid')).toBeNull();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(host.isOpen).toBe(true);

    host.dismiss();
    await expect(pending).resolves.toBe(false);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('preselects the whole value when there is no dot and keeps a leading-dot stem whole', async () => {
    for (const [currentName, expectedSelectionEnd] of [
      ['无点草稿', '无点草稿'.length],
      ['.draft.md', '.draft'.length],
      ['.md', '.md'.length],
    ] as const) {
      trigger.focus();
      const onSubmit = vi.fn(async (_newName: string) => null);
      const pending = openRenameDialog(host, { currentName, onSubmit });
      await vi.waitFor(() => expect(input().value).toBe(currentName));
      const field = input();
      expect(document.activeElement).toBe(field);
      expect(field.selectionStart).toBe(0);
      expect(field.selectionEnd).toBe(expectedSelectionEnd);
      host.dismiss();
      await expect(pending).resolves.toBe(false);
      expect(onSubmit).not.toHaveBeenCalled();
    }
  });

  it('blocks invalid names inline before calling onSubmit and clears the error when edited', async () => {
    trigger.focus();
    const onSubmit = vi.fn(async (_newName: string) => null);
    const pending = openRenameDialog(host, { currentName: '旧名.md', onSubmit });
    await vi.waitFor(() => expect(input().value).toBe('旧名.md'));

    for (const bad of ['', 'notes', '.md', 'CON.md', 'a/b.md', 'notes.md ', 'notes.exe', 'notes.md.']) {
      setInputValue(bad);
      await vi.waitFor(() => expect(input().value).toBe(bad));
      submitForm();
      await vi.waitFor(() => expect(errorBox().hidden).toBe(false));
      expect(onSubmit).not.toHaveBeenCalled();
      expect(errorBox().textContent?.trim()).not.toBe('');
      expect(errorBox().textContent).toMatch(/[\u3400-\u9fff]/);
      expect(input().getAttribute('aria-invalid')).toBe('true');
      expect(document.activeElement).toBe(input());
      expect(host.isOpen).toBe(true);
    }

    setInputValue('  带前导空格.md');
    await vi.waitFor(() => expect(errorBox().hidden).toBe(true));
    expect(errorBox().textContent).toBe('');
    expect(input().getAttribute('aria-invalid')).toBeNull();
    submitForm();
    await vi.waitFor(() => expect(errorBox().hidden).toBe(false));
    expect(onSubmit).not.toHaveBeenCalled();

    setInputValue(' 新名.md');
    await vi.waitFor(() => expect(errorBox().hidden).toBe(true));
    host.dismiss();
    await expect(pending).resolves.toBe(false);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('disables its actions and ignores duplicate submits while pending, then closes and resolves true on null', async () => {
    trigger.focus();
    let settle!: (value: string | null) => void;
    const onSubmit = vi.fn((_newName: string) => new Promise<string | null>(resolve => {
      settle = resolve;
    }));
    const pending = openRenameDialog(host, { currentName: '旧名.md', onSubmit });
    await vi.waitFor(() => expect(input().value).toBe('旧名.md'));
    setInputValue('新名.txt');
    await vi.waitFor(() => expect(input().value).toBe('新名.txt'));

    const submit = button('重命名');
    const cancel = button('取消');
    expect(submit.disabled).toBe(false);
    expect(cancel.disabled).toBe(false);
    submit.click();
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith('新名.txt');
    expect(submit.disabled).toBe(true);
    expect(cancel.disabled).toBe(true);
    expect(input().readOnly).toBe(true);
    expect(form().getAttribute('aria-busy')).toBe('true');
    expect(document.querySelector('[role="dialog"] [data-slot="dialog-close"]')).toBeNull();

    submitForm();
    submitForm();
    submit.click();
    await Promise.resolve();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(host.isOpen).toBe(true);
    expect(errorBox().hidden).toBe(true);

    settle(null);
    await expect(pending).resolves.toBe(true);
    expect(host.isOpen).toBe(false);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('shows returned and thrown errors inline, re-enables controls, refocuses the input and allows retry', async () => {
    trigger.focus();
    let settle!: (value: string | null) => void;
    const first = new Promise<string | null>(resolve => {
      settle = resolve;
    });
    const onSubmit = vi.fn<(newName: string) => Promise<string | null>>()
      .mockReturnValueOnce(first)
      .mockRejectedValueOnce(new Error('磁盘只读，无法写入'))
      .mockResolvedValueOnce(null);
    const pending = openRenameDialog(host, { currentName: '旧名.md', onSubmit });
    await vi.waitFor(() => expect(input().value).toBe('旧名.md'));

    setInputValue('新名.md');
    await vi.waitFor(() => expect(input().value).toBe('新名.md'));
    button('重命名').click();
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenLastCalledWith('新名.md');
    expect(button('重命名').disabled).toBe(true);

    settle('无法重命名：目标文件名“新名.md”已存在。');
    await vi.waitFor(() => expect(errorBox().hidden).toBe(false));
    expect(errorBox().getAttribute('role')).toBe('alert');
    expect(errorBox().textContent).toBe('无法重命名：目标文件名“新名.md”已存在。');
    expect(host.isOpen).toBe(true);
    expect(input().value).toBe('新名.md');
    expect(input().getAttribute('aria-invalid')).toBe('true');
    expect(input().readOnly).toBe(false);
    expect(button('重命名').disabled).toBe(false);
    expect(button('取消').disabled).toBe(false);
    expect(form().getAttribute('aria-busy')).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(input()));

    // Editing clears the inline error; a rejected onSubmit surfaces its message the same way.
    setInputValue('可重试.md');
    await vi.waitFor(() => expect(errorBox().hidden).toBe(true));
    await vi.waitFor(() => expect(input().value).toBe('可重试.md'));
    button('重命名').click();
    await vi.waitFor(() => expect(errorBox().textContent).toBe('磁盘只读，无法写入'));
    expect(onSubmit).toHaveBeenLastCalledWith('可重试.md');
    expect(host.isOpen).toBe(true);
    expect(input().getAttribute('aria-invalid')).toBe('true');
    expect(button('重命名').disabled).toBe(false);
    expect(input().readOnly).toBe(false);
    await vi.waitFor(() => expect(document.activeElement).toBe(input()));

    // A later successful attempt closes the dialog and resolves true.
    setInputValue('最终.md');
    await vi.waitFor(() => expect(input().value).toBe('最终.md'));
    button('重命名').click();
    await expect(pending).resolves.toBe(true);
    expect(host.isOpen).toBe(false);
    expect(onSubmit.mock.calls.map(call => call[0])).toEqual(['新名.md', '可重试.md', '最终.md']);
  });

  it('resolves false without submitting on cancel, Escape and dismissal', async () => {
    trigger.focus();
    const onSubmit = vi.fn(async (_newName: string) => null);
    const options: RenameDialogOptions = { currentName: '草稿.md', onSubmit };

    let pending = openRenameDialog(host, options);
    await vi.waitFor(() => expect(input().value).toBe('草稿.md'));
    button('取消').click();
    await expect(pending).resolves.toBe(false);
    expect(host.isOpen).toBe(false);
    expect(onSubmit).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger));

    trigger.focus();
    pending = openRenameDialog(host, options);
    await vi.waitFor(() => expect(input().value).toBe('草稿.md'));
    expect(document.activeElement).toBe(input());
    escape();
    await expect(pending).resolves.toBe(false);
    expect(host.isOpen).toBe(false);
    expect(onSubmit).not.toHaveBeenCalled();

    // ModalHost.dismiss() is the same dismissal route Radix uses for a backdrop click.
    pending = openRenameDialog(host, options);
    await vi.waitFor(() => expect(input().value).toBe('草稿.md'));
    host.dismiss();
    await expect(pending).resolves.toBe(false);
    expect(host.isOpen).toBe(false);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('LullquillApp folder file actions', () => {
  // The app controller is exercised through its real shell and dialog host.
  // Private members are reached structurally so the test stays in the core layer.
  const mounted: Array<Record<string, any>> = [];

  function mountApp(): Record<string, any> {
    const element = document.createElement('div');
    element.dataset.testAppRoot = '';
    document.body.append(element);
    const app = new LullquillApp(element) as unknown as Record<string, any>;
    mounted.push(app);
    return app;
  }

  function dialogInput(): HTMLInputElement {
    const field = document.querySelector<HTMLInputElement>('[role="dialog"] input');
    if (!field) throw new Error('Rename dialog is not open');
    return field;
  }

  function dialogButton(label: string): HTMLButtonElement {
    const result = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'))
      .find(item => item.textContent === label);
    if (!result) throw new Error(`Missing button ${label}`);
    return result;
  }

  function dialogError(): HTMLElement {
    const box = document.querySelector<HTMLElement>('[role="dialog"] .field-error');
    if (!box) throw new Error('Missing inline error');
    return box;
  }

  function enterName(value: string): void {
    const field = dialogInput();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    for (const app of mounted.splice(0).reverse()) {
      try {
        if (app.modalHost?.isOpen) app.modalHost.cancel(false);
      } catch {
        // The dialog host may already be torn down.
      }
      for (const dispose of app.disposers ?? []) {
        try {
          dispose();
        } catch {
          // Continue releasing the remaining listeners.
        }
      }
      try {
        app.session?.editor?.destroy?.();
      } catch {
        // The editor may already be destroyed.
      }
    }
    for (const element of Array.from(document.querySelectorAll('[data-test-app-root]'))) element.remove();
    localStorage.clear();
  });

  it('renames the dirty active tab, syncs state, and saves the live draft under the new path', async () => {
    const app = mountApp();
    const tab = app.workspace.active;
    expect(tab).toBeTruthy();
    Object.assign(tab, {
      path: '/notes/old.md',
      title: 'old.md',
      baselineMarkdown: 'old baseline',
      draftMarkdown: '旧的挂起草稿',
      isDirty: true,
      forceDirty: false,
      ephemeral: false,
      diskFingerprint: 'fp-old',
    });
    Object.assign(app.state, { path: '/notes/old.md', title: 'old.md', isDirty: true });
    const tabId = tab.id;
    vi.spyOn(app.session, 'getDraftMarkdown').mockReturnValue('刚输入、还没写进 tab 的正文\n');
    const toast = vi.spyOn(app, 'toast').mockImplementation(() => {});
    const renderTabs = vi.spyOn(app, 'renderTabs');
    const renderTitle = vi.spyOn(app, 'renderTitle');
    const renderStatus = vi.spyOn(app, 'renderStatus');
    const pushFolderMenu = vi.spyOn(app, 'pushFolderMenu');
    const persist = vi.spyOn(app.workspace, 'persist');
    const focusEditor = vi.spyOn(app, 'focusEditor').mockImplementation(() => {});
    const cancelPendingAutosave = vi.spyOn(app, 'cancelPendingAutosave');
    const enqueueRecoverySnapshot = vi.spyOn(app, 'enqueueRecoverySnapshot');
    const deleteRecoverySnapshot = vi.spyOn(app, 'deleteRecoverySnapshot');
    const renamed = { path: '/notes/新 名称.md', name: '新 名称.md' };
    const renameMarkdownFile = vi.spyOn(desktop, 'renameMarkdownFile').mockResolvedValue(renamed);

    const pending: Promise<boolean> = app.renameFolderFile('/notes/old.md', 'old.md');
    await vi.waitFor(() => expect(dialogInput().value).toBe('old.md'));
    enterName('新 名称.md');
    await vi.waitFor(() => expect(dialogInput().value).toBe('新 名称.md'));
    dialogButton('重命名').click();
    await expect(pending).resolves.toBe(true);

    expect(renameMarkdownFile).toHaveBeenCalledTimes(1);
    expect(renameMarkdownFile).toHaveBeenCalledWith('/notes/old.md', '新 名称.md');
    expect(tab.id).toBe(tabId);
    expect(tab.path).toBe('/notes/新 名称.md');
    expect(tab.title).toBe('新 名称.md');
    expect(tab.draftMarkdown).toBe('刚输入、还没写进 tab 的正文\n');
    expect(tab).toMatchObject({ isDirty: true, baselineMarkdown: 'old baseline', diskFingerprint: 'fp-old' });
    expect(app.workspace.activeTabId).toBe(tabId);
    expect(app.workspace.active).toBe(tab);
    expect(app.state.path).toBe('/notes/新 名称.md');
    expect(app.state.title).toBe('新 名称.md');
    expect(app.state.isDirty).toBe(true);
    expect(renderTabs).toHaveBeenCalled();
    expect(renderTitle).toHaveBeenCalled();
    expect(renderStatus).toHaveBeenCalled();
    expect(pushFolderMenu).toHaveBeenCalled();
    expect(persist).toHaveBeenCalled();
    expect(cancelPendingAutosave).toHaveBeenCalledWith(tabId);
    expect(enqueueRecoverySnapshot).toHaveBeenCalledWith(tab);
    expect(deleteRecoverySnapshot).not.toHaveBeenCalled();
    expect(cancelPendingAutosave.mock.invocationCallOrder[0])
      .toBeLessThan(enqueueRecoverySnapshot.mock.invocationCallOrder[0]);
    expect(toast).toHaveBeenCalledWith('已重命名为“新 名称.md”', 'success');
    expect(focusEditor).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => {
      const snapshots = listBrowserRecoveriesSync();
      expect(snapshots).toHaveLength(1);
      expect(snapshots[0]).toMatchObject({
        id: tabId,
        path: '/notes/新 名称.md',
        title: '新 名称.md',
        content: '刚输入、还没写进 tab 的正文\n',
      });
    });
  });

  it('removes the recovery snapshot after renaming a clean active tab', async () => {
    const app = mountApp();
    const tab = app.workspace.active;
    Object.assign(tab, {
      path: '/notes/clean.md',
      title: 'clean.md',
      baselineMarkdown: 'saved body',
      draftMarkdown: 'saved body',
      isDirty: false,
      forceDirty: false,
      ephemeral: false,
      diskFingerprint: 'fp-clean',
    });
    Object.assign(app.state, { path: '/notes/clean.md', title: 'clean.md', isDirty: false });
    await createBrowserRecoveryStore().save({
      id: tab.id,
      path: '/notes/clean.md',
      title: 'clean.md',
      content: '已经过期的恢复草稿',
      updatedAt: Date.now(),
    });
    expect(listBrowserRecoveriesSync()).toHaveLength(1);

    const toast = vi.spyOn(app, 'toast').mockImplementation(() => {});
    const focusEditor = vi.spyOn(app, 'focusEditor').mockImplementation(() => {});
    const cancelPendingAutosave = vi.spyOn(app, 'cancelPendingAutosave');
    const enqueueRecoverySnapshot = vi.spyOn(app, 'enqueueRecoverySnapshot');
    const deleteRecoverySnapshot = vi.spyOn(app, 'deleteRecoverySnapshot');
    vi.spyOn(desktop, 'renameMarkdownFile').mockResolvedValue({
      path: '/notes/clean-renamed.markdown',
      name: 'clean-renamed.markdown',
    });

    const pending: Promise<boolean> = app.renameFolderFile('/notes/clean.md', 'clean.md');
    await vi.waitFor(() => expect(dialogInput().value).toBe('clean.md'));
    enterName('clean-renamed.markdown');
    await vi.waitFor(() => expect(dialogInput().value).toBe('clean-renamed.markdown'));
    dialogButton('重命名').click();
    await expect(pending).resolves.toBe(true);

    expect(tab).toMatchObject({
      path: '/notes/clean-renamed.markdown',
      title: 'clean-renamed.markdown',
      draftMarkdown: 'saved body',
      baselineMarkdown: 'saved body',
      isDirty: false,
    });
    expect(app.state.path).toBe('/notes/clean-renamed.markdown');
    expect(app.state.title).toBe('clean-renamed.markdown');
    expect(cancelPendingAutosave).not.toHaveBeenCalled();
    expect(enqueueRecoverySnapshot).not.toHaveBeenCalled();
    expect(deleteRecoverySnapshot).toHaveBeenCalledWith(tab.id);
    await vi.waitFor(() => expect(listBrowserRecoveriesSync()).toEqual([]));
    expect(toast).toHaveBeenCalledWith('已重命名为“clean-renamed.markdown”', 'success');
    expect(focusEditor).toHaveBeenCalledTimes(1);
  });

  it('waits for a pending save, refuses to rename when it fails, and leaves the dialog open for correction', async () => {
    const app = mountApp();
    const tab = app.workspace.active;
    Object.assign(tab, {
      path: '/notes/old.md',
      title: 'old.md',
      baselineMarkdown: 'old baseline',
      draftMarkdown: 'dirty draft',
      isDirty: true,
      forceDirty: false,
      ephemeral: false,
      diskFingerprint: 'fp-old',
    });
    Object.assign(app.state, { path: '/notes/old.md', title: 'old.md', isDirty: true });
    let settleSave!: (saved: boolean) => void;
    const done = new Promise<boolean>(resolve => {
      settleSave = resolve;
    });
    const fakePending = new Map<unknown, { done: Promise<boolean> }>([[tab, { done }]]);
    Object.defineProperty(app.saves, 'pending', { configurable: true, get: () => fakePending });
    const renameMarkdownFile = vi.spyOn(desktop, 'renameMarkdownFile').mockResolvedValue({
      path: '/notes/new.md',
      name: 'new.md',
    });
    const toast = vi.spyOn(app, 'toast').mockImplementation(() => {});
    const focusEditor = vi.spyOn(app, 'focusEditor').mockImplementation(() => {});
    const enqueueRecoverySnapshot = vi.spyOn(app, 'enqueueRecoverySnapshot');

    const pending: Promise<boolean> = app.renameFolderFile('/notes/old.md', 'old.md');
    await vi.waitFor(() => expect(dialogInput().value).toBe('old.md'));
    enterName('new.md');
    await vi.waitFor(() => expect(dialogInput().value).toBe('new.md'));
    dialogButton('重命名').click();

    // The native rename must wait until the in-flight save has settled.
    await vi.waitFor(() => expect(dialogButton('重命名').disabled).toBe(true));
    await Promise.resolve();
    expect(renameMarkdownFile).not.toHaveBeenCalled();
    expect(dialogInput().readOnly).toBe(true);

    settleSave(false);
    await vi.waitFor(() => expect(dialogError().hidden).toBe(false));
    expect(dialogError().textContent).toContain('尚未保存成功');
    expect(dialogError().textContent).toContain('无法重命名');
    expect(renameMarkdownFile).not.toHaveBeenCalled();
    expect(tab.path).toBe('/notes/old.md');
    expect(app.state.path).toBe('/notes/old.md');
    expect(toast).not.toHaveBeenCalled();
    expect(enqueueRecoverySnapshot).not.toHaveBeenCalled();
    expect(focusEditor).not.toHaveBeenCalled();
    expect(dialogButton('重命名').disabled).toBe(false);
    expect(dialogInput().readOnly).toBe(false);

    dialogButton('取消').click();
    await expect(pending).resolves.toBe(false);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('respects a Save As destination even before its tab has been rebound', async () => {
    const app = mountApp();
    const release = app.workspace.reserveWrite('/notes/old.md', app.workspace.active);
    const rename = vi.spyOn(desktop, 'renameMarkdownFile').mockResolvedValue({ path: '/notes/new.md', name: 'new.md' });
    const pending = app.renameFolderFile('/notes/old.md', 'old.md');
    await vi.waitFor(() => expect(dialogInput().value).toBe('old.md'));
    enterName('new.md');
    dialogButton('重命名').click();
    await vi.waitFor(() => expect(dialogError().textContent).toContain('保存'));
    expect(rename).not.toHaveBeenCalled();
    release();
    dialogButton('重命名').click();
    await expect(pending).resolves.toBe(true);
    expect(rename).toHaveBeenCalledTimes(1);
  });

  it('protects both paths and waits for a rename and its recovery write on window close', async () => {
    const app = mountApp();
    const tab = app.workspace.active;
    const old = '/notes/old.md';
    const renamed = { path: '/notes/new.md', name: 'new.md' };
    Object.assign(tab, { path: old, title: 'old.md', ephemeral: false, isDirty: true });
    Object.assign(app.state, { path: old, title: 'old.md', isDirty: true });
    let finish!: (result: typeof renamed) => void;
    const rename = vi.spyOn(desktop, 'renameMarkdownFile').mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    let recovered!: () => void;
    const recovery = vi.spyOn(app, 'enqueueRecoverySnapshot').mockImplementation(() =>
      new Promise<void>(resolve => { recovered = resolve; }));
    const flush = vi.spyOn(app, 'flushActiveTabBeforeDetach').mockReturnValue(null);
    const confirm = vi.spyOn(app.close.actions, 'confirm').mockResolvedValue('cancel');
    const pending = app.renameFolderFile(old, 'old.md');
    await vi.waitFor(() => expect(dialogInput().value).toBe('old.md'));
    enterName(renamed.name);
    dialogButton('重命名').click();
    await vi.waitFor(() => expect(rename).toHaveBeenCalledOnce());
    const closing = app.close.request();
    await expect(pending).resolves.toBe(false);
    expect(flush).not.toHaveBeenCalled();
    expect(app.workspace.reserveWrite(old, tab)).toBeNull();
    expect(app.workspace.reserveWrite(renamed.path, tab)).toBeNull();
    finish(renamed);
    await vi.waitFor(() => expect(recovery).toHaveBeenCalledOnce());
    expect(flush).not.toHaveBeenCalled();
    recovered();
    await closing;
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ path: renamed.path }));
    expect(app.workspace.pathTaken(old)).toBe(false);
    expect(app.workspace.pathTaken(renamed.path, tab)).toBe(false);
  });

  it('refuses a name already opened by another tab with the exact inline error and no native call', async () => {
    const app = mountApp();
    const tab = app.workspace.active;
    Object.assign(tab, {
      path: '/notes/old.md',
      title: 'old.md',
      ephemeral: false,
      isDirty: false,
      forceDirty: false,
    });
    Object.assign(app.state, { path: '/notes/old.md', title: 'old.md', isDirty: false });
    const other = createTab({ id: 'other-tab', path: '/notes/new.md', title: 'new.md', diskFingerprint: 'fp-new' });
    app.workspace.tabs.push(other);
    const renameMarkdownFile = vi.spyOn(desktop, 'renameMarkdownFile').mockResolvedValue({
      path: '/notes/new.md',
      name: 'new.md',
    });
    const toast = vi.spyOn(app, 'toast').mockImplementation(() => {});
    const focusEditor = vi.spyOn(app, 'focusEditor').mockImplementation(() => {});

    const pending: Promise<boolean> = app.renameFolderFile('/notes/old.md', 'old.md');
    await vi.waitFor(() => expect(dialogInput().value).toBe('old.md'));
    enterName('new.md');
    await vi.waitFor(() => expect(dialogInput().value).toBe('new.md'));
    dialogButton('重命名').click();

    await vi.waitFor(() => expect(dialogError().hidden).toBe(false));
    expect(dialogError().textContent).toBe('另一个标签已打开同名文件，无法重命名。');
    expect(renameMarkdownFile).not.toHaveBeenCalled();
    expect(tab.path).toBe('/notes/old.md');
    expect(other.path).toBe('/notes/new.md');
    expect(toast).not.toHaveBeenCalled();
    expect(focusEditor).not.toHaveBeenCalled();

    dialogButton('取消').click();
    await expect(pending).resolves.toBe(false);
    expect(app.workspace.tabs.includes(other)).toBe(true);
  });

  it('opens a document location only in the desktop shell and reports native failures as a toast', async () => {
    const app = mountApp();
    const toast = vi.spyOn(app, 'toast').mockImplementation(() => {});
    expect(desktop.isTauri).toBe(false);

    await expect(app.openFolderFileLocation('/notes/a.md')).resolves.toBe(false);
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenLastCalledWith(
      '浏览器预览模式不支持打开文件位置，请在 Lullquill 桌面应用中使用。',
      'info',
    );

    const isTauri = vi.spyOn(desktop, 'isTauri', 'get').mockReturnValue(true);
    const openDocumentLocation = vi.spyOn(desktop, 'openDocumentLocation').mockResolvedValue(undefined);
    await expect(app.openFolderFileLocation('/notes/周报.md')).resolves.toBe(true);
    expect(openDocumentLocation).toHaveBeenCalledWith('/notes/周报.md');
    expect(toast).toHaveBeenCalledTimes(1);

    openDocumentLocation.mockRejectedValueOnce(new Error('文件夹已被移动或删除'));
    await expect(app.openFolderFileLocation('/notes/gone.md')).resolves.toBe(false);
    expect(toast).toHaveBeenCalledTimes(2);
    expect(toast).toHaveBeenLastCalledWith('无法打开文件位置：文件夹已被移动或删除', 'error');
    isTauri.mockRestore();
  });

  it('copies a file path through the async clipboard, falls back to one copy event, and reports the exact toasts', async () => {
    const app = mountApp();
    const toast = vi.spyOn(app, 'toast').mockImplementation(() => {});
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);

    await expect(app.copyFolderFilePath('C:\\笔记\\周报 2026.md')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('C:\\笔记\\周报 2026.md');
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenLastCalledWith('已复制文件路径', 'success');

    // Async clipboard rejected: the synchronous copy event writes the path instead.
    writeText.mockRejectedValueOnce(new Error('NotAllowedError'));
    const setData = vi.fn();
    const ownBefore = Object.getOwnPropertyDescriptor(document, 'execCommand');
    const execCommand = vi.fn(() => {
      const event = new Event('copy', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'clipboardData', { value: { setData } });
      document.dispatchEvent(event);
      return true;
    });
    Object.defineProperty(document, 'execCommand', { configurable: true, writable: true, value: execCommand });
    try {
      await expect(app.copyFolderFilePath('/notes/项目 笔记/草稿.md')).resolves.toBe(true);
      expect(execCommand).toHaveBeenCalledWith('copy');
      expect(setData).toHaveBeenCalledTimes(1);
      expect(setData).toHaveBeenCalledWith('text/plain', '/notes/项目 笔记/草稿.md');
      expect(toast).toHaveBeenCalledTimes(2);
      expect(toast).toHaveBeenLastCalledWith('已复制文件路径', 'success');

      // The fallback listener is one-shot and removed after success.
      const stray = new Event('copy', { bubbles: true, cancelable: true });
      Object.defineProperty(stray, 'clipboardData', { value: { setData } });
      document.dispatchEvent(stray);
      expect(setData).toHaveBeenCalledTimes(1);

      // Both clipboard paths failing yields the permission hint and false.
      writeText.mockRejectedValueOnce(new Error('NotAllowedError'));
      execCommand.mockImplementationOnce(() => false);
      await expect(app.copyFolderFilePath('/notes/失败.md')).resolves.toBe(false);
      expect(toast).toHaveBeenCalledTimes(3);
      expect(toast).toHaveBeenLastCalledWith('复制文件路径失败，请检查剪贴板权限。', 'error');
      // A failed execCommand leaves no listener behind either.
      const strayAfterFailure = new Event('copy', { bubbles: true, cancelable: true });
      Object.defineProperty(strayAfterFailure, 'clipboardData', { value: { setData } });
      document.dispatchEvent(strayAfterFailure);
      expect(setData).toHaveBeenCalledTimes(1);
    } finally {
      if (ownBefore) Object.defineProperty(document, 'execCommand', ownBefore);
      else delete (document as unknown as { execCommand?: unknown }).execCommand;
    }
  });
});
