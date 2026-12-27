import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { desktop } from '../src/bridge';
import { EditorSession } from '../src/editor/editor-session';
import { localImageDestinations, localRasterPath, renameRichImageReferences } from '../src/images/image-assets';
import { rewriteImagePaths } from '../src/images/save-with-images';
import type { FileSessionController } from '../src/lib/file-session-controller';
import { SaveController } from '../src/lib/save-controller';
import { createTab } from '../src/lib/workspace';
import { WorkspaceController } from '../src/lib/workspace-controller';
import { ModalHost, preloadModalRuntime } from '../src/ui/modal';

describe('跨目录图片引用', () => {
  it('仅改写实际图片目标，同一引用定义只改一次，保留标题、后缀和原文', () => {
    const raw = [
      '🌕 ![封面](<./图/a b.png#页> "题") ![小图][a] ![a][]',
      '[a]: 图/a%20b.png?x=1 "说明"',
      '[link]: 图/a%20b.png',
      '<img src="图/a%20b.png?x=2&amp;y=3" alt="原文">',
      '![另一张](assets/b.png)',
      '[普通链接](图/a%20b.png) `![例](assets/b.png)`',
      '<!-- ![例](assets/b.png) -->',
      '~~~md', '![例](assets/b.png)', '~~~',
    ].join('\n');
    const paths = { '图/a b.png': 'assets/b.png', 'assets/b.png': 'assets/b-1.png' };
    expect(localImageDestinations(raw).map(it => it.relativePath)).toEqual([
      '图/a b.png', '图/a b.png', '图/a b.png', 'assets/b.png',
    ]);
    const selection = { from: 0, to: raw.length };
    const result = rewriteImagePaths(raw, paths, selection);
    expect(result).toEqual(raw
      .replace('./图/a b.png', 'assets/b.png')
      .replace('图/a%20b.png?x=1', 'assets/b.png?x=1')
      .replace('图/a%20b.png?x=2', 'assets/b.png?x=2')
      .replace('![另一张](assets/b.png)', '![另一张](assets/b-1.png)'));
    expect(selection).toEqual({ from: 0, to: result.length });
  });

  it('只接受文档目录内支持的相对位图路径', () => {
    for (const src of [
      '/root/a.png', '//cdn/a.png', 'file:///t.png', 'https://example.org/t.png', '../t.png',
      '%2e%2e%5ct.png', 'C:\\a.png', 'data:image/png;base64,abc', 'a.svg', 'x%00.jpg', '%zz.png',
    ]) {
      expect(localRasterPath(src), src).toBeNull();
    }
    expect(localRasterPath('./a\\b%23c.jpg?v=1')).toBe('a/b#c.jpg');
    expect(localImageDestinations('---\nexample: "![样例](a.png)"\n---\n')).toEqual([]);
  });
});

const sourcePath = '/old/原稿.md';
const path = '/new/副本.md';
const outcome = { status: 'written' as const, path, fingerprint: 'new' };
const paths = { 'assets/a.png': 'assets/a-1.png' };
const original = '![图](assets/a.png)';
let host: ModalHost;
let mounted: EditorSession | null = null;

beforeAll(async () => {
  // Load the lazy dialog before the first button wait so a slow import cannot leak into the next test.
  await Promise.all([preloadModalRuntime(), import('../src/ui/save-with-images')]);
  host = new ModalHost(document.createElement('div'));
});

afterEach(() => {
  host.cancel(false);
  mounted?.editor?.destroy();
  mounted = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function setup(content = original, target = path) {
  const invoke = vi.fn().mockResolvedValue({ outcome, paths });
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke, convertFileSrc: (file: string) => 'asset://localhost' + file });
  vi.spyOn(desktop, 'pickSaveFile').mockResolvedValue(target);
  vi.spyOn(desktop, 'fileStamp').mockResolvedValue({
    path: target, exists: false, size: null, fingerprint: null, modifiedMs: null,
  });
  const plain = vi.spyOn(desktop, 'writeMarkdownFileChecked').mockResolvedValue({ ...outcome, path: target });
  const workspace = new WorkspaceController(vi.fn());
  vi.spyOn(workspace, 'recordRecentFile').mockImplementation(vi.fn());
  const tab = createTab({ path: sourcePath, baselineMarkdown: content, diskFingerprint: 'original' });
  workspace.add(tab);
  const source = document.createElement('textarea');
  const container = document.createElement('div');
  document.body.append(source, container);
  const session = new EditorSession(container, source, { onSelection: vi.fn(), onUpdate: vi.fn() });
  mounted = session;
  session.mount(tab, null);
  const confirm = vi.fn().mockResolvedValue('overwrite');
  const actions = {
    getModalHost: () => host, getSourceEditor: () => source, confirm,
    refresh: vi.fn(), scheduleAutosave: vi.fn(), clearRecovery: vi.fn(), toast: vi.fn(),
  };
  const saves = new SaveController(workspace, session, {} as FileSessionController, actions);
  return { saves, tab, workspace, session, source, invoke, plain, actions, container };
}

async function choose(label: string): Promise<void> {
  const button = await vi.waitFor(() => {
    const found = Array.from(document.querySelectorAll('.modal-footer button'))
      .find(item => item.textContent === label);
    expect(found).toBeInstanceOf(HTMLButtonElement);
    return found as HTMLButtonElement;
  });
  button.click();
}

describe('连同图片另存', () => {
  it('同时更新引用式图片的预览、定义与另存后的改名操作', async () => {
    const before = '![封面][photo]\n\n[photo]: assets/a.png "标题"\n';
    const { saves, session, container } = setup(before);
    const done = saves.saveActive(true);
    await choose('连同图片另存');
    expect(await done).toBe(true);
    const src = () => container.querySelector('[data-reference-src] img[src]')?.getAttribute('src');
    expect(src()).toBe('asset://localhost/new/assets/a-1.png');
    expect(session.getCurrentMarkdown()).toBe(before.replace('a.png', 'a-1.png'));
    expect(session.isDirty()).toBe(false);

    expect(renameRichImageReferences(session.editor!, 'assets/a-1.png', 'assets/cover.png')).toBe(1);
    expect(src()).toBe('asset://localhost/new/assets/cover.png');
    expect(session.getCurrentMarkdown()).toBe(before.replace('a.png', 'cover.png'));
    session.editor!.commands.undo();
    expect(session.isDirty()).toBe(false);
  });

  it('刷新当前图及后续插图的目录，富文本基线与新路径一致', async () => {
    const { saves, session, tab, plain, invoke, container } = setup();
    const done = saves.saveActive(true);
    await choose('连同图片另存');
    expect(await done).toBe(true);
    expect(plain).not.toHaveBeenCalled();
    expect(invoke).toHaveBeenCalledWith('write_markdown_with_images_checked', expect.objectContaining({
      sourcePath, path, expectedFingerprint: null, references: [{ start: 5, end: 17, relativePath: 'assets/a.png' }],
    }), undefined);
    expect(tab.path).toBe(path);
    expect(tab.baselineMarkdown).toBe(session.getCurrentMarkdown());
    expect(session.getCurrentMarkdown()).toContain('![图](assets/a-1.png)');
    expect(session.isDirty()).toBe(false);
    expect(container.querySelector('img')?.src).toBe('asset://localhost/new/assets/a-1.png');
    session.editor!.commands.setImage({ src: 'assets/next.png' });
    expect(container.querySelector('img[src$="next.png"]')?.getAttribute('src')).toBe('asset://localhost/new/assets/next.png');
  });

  it('只另存文稿也重定向现有图片，保持相对地址不变', async () => {
    const { saves, container, plain, invoke } = setup();
    const done = saves.saveActive(true);
    await choose('仅另存文稿');
    expect(await done).toBe(true);
    expect(plain).toHaveBeenCalledOnce();
    expect(invoke).not.toHaveBeenCalled();
    expect(container.querySelector('img')?.src).toBe('asset://localhost/new/assets/a.png');
  });

  it('同步富文本中的引用式图片、HTML 和受保护的定义', async () => {
    const raw = '![图][a]\n\n[a]: assets/a.png\n\n[b]: assets/a.png\n\n<img src="assets/a.png">\n';
    const { saves, session, tab } = setup(raw);
    expect(session.mode).toBe('wysiwyg');
    const done = saves.saveActive(true);
    await choose('连同图片另存');
    expect(await done).toBe(true);
    expect(session.getCurrentMarkdown()).toContain('[a]: assets/a-1.png\n\n[b]: assets/a.png');
    expect(session.getCurrentMarkdown()).toContain('<img src="assets/a-1.png">');
    expect(tab.baselineMarkdown).toBe(session.getCurrentMarkdown());
    expect(session.isDirty()).toBe(false);
  });

  it('同目录直接走普通保存', async () => {
    const { saves, plain } = setup(original, '/old/另存.md');
    expect(await saves.saveActive(true)).toBe(true);
    expect(plain).toHaveBeenCalledOnce();
    expect(host.isOpen).toBe(false);
  });

  it('跨目录无相对图片直接走普通保存', async () => {
    const { saves, plain } = setup('![网络](https://example.org/a.png)');
    expect(await saves.saveActive(true)).toBe(true);
    expect(plain).toHaveBeenCalledOnce();
    expect(host.isOpen).toBe(false);
  });

  it('取消及缺图失败均保留原稿、标签和磁盘基线', async () => {
    const { saves, tab, invoke, plain, actions } = setup();
    const cancelled = saves.saveActive(true);
    await choose('取消');
    expect(await cancelled).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
    invoke.mockRejectedValueOnce('无法复制图片');
    const failed = saves.saveActive(true);
    await choose('连同图片另存');
    expect(await failed).toBe(false);
    expect(actions.toast).toHaveBeenCalledWith(expect.stringContaining('无法复制图片'), 'error');
    expect(plain).not.toHaveBeenCalled();
    expect(tab.path).toBe(sourcePath);
    expect(tab.diskFingerprint).toBe('original');
    expect(tab.baselineMarkdown).toContain(original);
  });

  it('冲突确认仅重试用户所见的指纹，并沿用复制选择', async () => {
    const { saves, invoke, actions, tab } = setup();
    const current = { path, exists: true, fingerprint: 'external', size: 42, modifiedMs: 1 };
    invoke.mockResolvedValueOnce({ outcome: { status: 'conflict', current }, paths });
    const done = saves.saveActive(true);
    await choose('连同图片另存');
    expect(await done).toBe(true);
    expect(actions.confirm).toHaveBeenCalledWith(expect.objectContaining({
      current: expect.stringContaining(original), fingerprint: 'external', size: 42,
    }));
    expect(invoke).toHaveBeenLastCalledWith('write_markdown_with_images_checked', expect.objectContaining({
      expectedFingerprint: 'external', content: expect.stringContaining(original),
    }), undefined);
    expect(tab.diskFingerprint).toBe('new');
  });

  it('保留复制期间的新输入、选区和排队中的保存', async () => {
    const { saves, source, session, tab, invoke, plain } = setup();
    session.enterSource();
    let release!: () => void;
    invoke.mockImplementationOnce(() => new Promise(resolve => {
      release = () => resolve({ outcome, paths });
    }));
    const first = saves.saveActive(true);
    await choose('连同图片另存');
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledOnce());
    source.value += '\n新文字';
    source.setSelectionRange(source.value.length, source.value.length);
    session.recordEdit(tab);
    const queued = saves.saveActive();
    release();
    expect(await first).toBe(true);
    expect(await queued).toBe(true);
    expect(plain).toHaveBeenCalledWith(path, expect.stringContaining('assets/a-1.png'), 'new');
    expect(source.value).toContain('新文字');
    expect(source.selectionStart).toBe(source.value.length);
    expect(session.getCurrentMarkdown()).toBe(tab.baselineMarkdown);
    expect(tab.isDirty).toBe(false);
  });

  it('保存中切换标签只更新后台文稿，返回后按新路径显示', async () => {
    const { saves, tab, workspace, session, invoke, container } = setup();
    const other = createTab({ path: '/other/另一篇.md', baselineMarkdown: original });
    invoke.mockImplementationOnce(async () => {
      workspace.add(other);
      session.mount(other, null);
      return { outcome, paths };
    });
    const done = saves.saveActive(true);
    await choose('连同图片另存');
    expect(await done).toBe(true);
    expect(tab.draftMarkdown).toContain('assets/a-1.png');
    expect(tab.isDirty).toBe(false);
    expect(session.getCurrentMarkdown()).toContain(original);
    expect(container.querySelector('img')?.src).toBe('asset://localhost/other/assets/a.png');
    workspace.activate(tab);
    session.mount(tab, null);
    expect(container.querySelector('img')?.src).toBe('asset://localhost/new/assets/a-1.png');
    expect(session.isDirty()).toBe(false);
    session.forgetTab(other);
  });

  it('后台受保护源码按原文保存，冲突预览与实际提交一致', async () => {
    const { saves, tab, workspace, session, invoke, actions } = setup();
    const raw = '\n\n' + original + '\n\n\n段落\n\n';
    const background = createTab({ path: '/old/后台.md', baselineMarkdown: raw });
    background.preserveSource = true;
    workspace.add(background);
    workspace.activate(tab);
    invoke.mockResolvedValueOnce({
      outcome: { status: 'conflict', current: { path, exists: true, fingerprint: 'disk', size: 13 } },
      paths: {},
    });
    const done = saves.save(background.id, true);
    await choose('连同图片另存');
    expect(await done).toBe(true);
    expect(actions.confirm).toHaveBeenCalledWith(expect.objectContaining({ current: raw }));
    expect(background.baselineMarkdown).toBe(raw.replace('a.png', 'a-1.png'));
    expect(background.isDirty).toBe(false);
    expect(session.getCurrentMarkdown()).toContain(original);
  });
});
