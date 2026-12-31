import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Editor, type JSONContent } from '@tiptap/core';
import { closeHistory, undoDepth } from '@tiptap/pm/history';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { desktop } from '../src/bridge';
import { EditorSession } from '../src/editor/editor-session';
import {
  codeBlockConversionBlockedByImage,
  createEditorExtensions,
  isMarkActiveIgnoringImages,
} from '../src/editor/extensions';
import { localImageDestinations, localRasterPath, renameRichImageReferences } from '../src/images/image-assets';
import { rewriteImagePaths } from '../src/images/save-with-images';
import type { FileSessionController } from '../src/lib/file-session-controller';
import { normalizeMarkdown } from '../src/lib/markdown';
import { SaveController } from '../src/lib/save-controller';
import { createTab } from '../src/lib/workspace';
import { WorkspaceController } from '../src/lib/workspace-controller';
import { ModalHost, preloadModalRuntime } from '../src/ui/modal';
import { typeText } from './helpers/tiptap-input';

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
    expect(container.querySelector<HTMLImageElement>('img[src]')?.src).toBe('asset://localhost/new/assets/a-1.png');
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
    expect(container.querySelector<HTMLImageElement>('img[src]')?.src).toBe('asset://localhost/new/assets/a.png');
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
    expect(container.querySelector<HTMLImageElement>('img[src]')?.src).toBe('asset://localhost/other/assets/a.png');
    workspace.activate(tab);
    session.mount(tab, null);
    expect(container.querySelector<HTMLImageElement>('img[src]')?.src).toBe('asset://localhost/new/assets/a-1.png');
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

// Shapes that used to parse as paragraph[text, image(block), text] and made
// every validating transaction throw "Invalid content for node paragraph".
const INLINE_IMAGE_SHAPES = [
  {
    name: '图片与文字同段',
    markdown: '前 ![图](assets/a.png) 后\n',
    context: ['paragraph'],
    afterDelete: '前 改 后',
  },
  {
    name: '列表项',
    markdown: '- 项 ![图](assets/a.png) 尾\n',
    context: ['bulletList', 'listItem', 'paragraph'],
    afterDelete: '项 改 尾',
  },
  {
    name: '表格单元格',
    markdown: '| A | B |\n| --- | --- |\n| 前 ![图](assets/a.png) 后 | 单元格 |\n',
    context: ['table', 'tableRow', 'tableCell', 'paragraph'],
    afterDelete: '前 改 后',
    siblingCell: '单元格',
  },
  {
    name: '标题',
    markdown: '## 标题 ![图](assets/a.png) 尾\n',
    context: ['heading'],
    afterDelete: '标题 改 尾',
  },
];

function imageLocations(editor: NonNullable<EditorSession['editor']>) {
  const found: Array<{ src: string; ancestors: string[] }> = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name !== 'image') return true;
    const $pos = editor.state.doc.resolve(pos);
    const ancestors: string[] = [];
    for (let depth = $pos.depth; depth >= 1; depth -= 1) ancestors.unshift($pos.node(depth).type.name);
    found.push({ src: String(node.attrs.src), ancestors });
    return true;
  });
  return found;
}

/** Compact node tree: text as strings, images as image:<src>, leaves as their type name. */
function shape(node: ProseMirrorNode): unknown {
  if (node.isText) return node.text;
  if (node.type.name === 'image') return `image:${String(node.attrs.src)}`;
  const children: unknown[] = [];
  node.forEach(child => { children.push(shape(child)); });
  return children.length ? { [node.type.name]: children } : node.type.name;
}

function imagePositionsIn(doc: ProseMirrorNode): number[] {
  const positions: number[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'image') positions.push(pos);
  });
  return positions;
}

function selectImage(editor: NonNullable<EditorSession['editor']>, which = 0): number {
  const pos = imagePositionsIn(editor.state.doc)[which];
  expect(pos).toBeGreaterThan(0);
  editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos)));
  return pos;
}

/**
 * ProseMirror resolves `Mod-` from `navigator.platform` (see the `mac` test in
 * prosemirror-view/src/browser.ts and prosemirror-keymap), not from Node's
 * process.platform. happy-dom derives navigator.platform from its user agent,
 * which is "X11; Darwin arm64" on macOS hosts: /Mac/ is false there and
 * ProseMirror itself binds Mod to Ctrl. Mirror that rule so the dispatched
 * event carries whichever modifier the editor is actually listening for.
 */
function modKeyModifiers(): { metaKey?: boolean; ctrlKey?: boolean } {
  const nav = typeof navigator !== 'undefined' ? navigator : null;
  const agent = (nav && nav.userAgent) || '';
  const ios = !!nav && /Apple Computer/.test(nav.vendor) &&
    (/Mobile\/\w+/.test(agent) || nav.maxTouchPoints > 2);
  const mac = ios || (nav ? /Mac/.test(nav.platform) : false);
  return mac ? { metaKey: true } : { ctrlKey: true };
}

/** Deliver a key through the real ProseMirror keymap, like a browser keydown. */
function pressKey(editor: NonNullable<EditorSession['editor']>, key: string): void {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  editor.view.someProp('handleKeyDown', handler => handler(editor.view, event));
}

function imageMarks(editor: NonNullable<EditorSession['editor']>): string[] {
  let marks: string[] = [];
  editor.state.doc.descendants(node => {
    if (node.type.name === 'image') marks = node.marks.map(mark => mark.type.name);
  });
  return marks;
}

describe('行内图片模型', () => {
  it('schema 把 image 定义为行内节点，单独一张图片仍留在段落内', () => {
    const { session } = setup('![图](assets/a.png)\n');
    const editor = session.editor!;
    expect(editor.schema.nodes.image.isInline).toBe(true);
    expect(editor.schema.nodes.image.spec.group).toBe('inline');
    expect(editor.schema.nodes.image.spec.marks).toBe('link');

    const { doc } = editor.state;
    expect(doc.childCount).toBe(1);
    const paragraph = doc.firstChild!;
    expect(paragraph.type.name).toBe('paragraph');
    expect(paragraph.childCount).toBe(1);
    expect(paragraph.firstChild?.type.name).toBe('image');
    expect(paragraph.type.validContent(paragraph.content)).toBe(true);
    expect(() => doc.check()).not.toThrow();
    expect(imageLocations(editor)).toEqual([{ src: 'assets/a.png', ancestors: ['paragraph'] }]);
  });

  it.each(INLINE_IMAGE_SHAPES)('$name中的图片可与文字一起继续输入和删除', ({ markdown, context, afterDelete, siblingCell }) => {
    const { session } = setup(markdown);
    const editor = session.editor!;
    const imagePosition = () => {
      let found = -1;
      editor.state.doc.descendants((node, pos) => {
        if (found < 0 && node.type.name === 'image') found = pos;
      });
      return found;
    };
    expect(imageLocations(editor)).toEqual([{ src: 'assets/a.png', ancestors: context }]);
    expect(() => editor.state.doc.check()).not.toThrow();

    // Typing right after the image and deleting the image used to throw
    // TransformError on this paragraph shape.
    const first = imagePosition();
    expect(first).toBeGreaterThan(0);
    expect(() => editor.commands.insertContentAt(first + 1, '改')).not.toThrow();
    expect(session.isDirty()).toBe(true);
    expect(session.getCurrentMarkdown()).toContain('![图](assets/a.png)改');
    expect(imageLocations(editor)).toEqual([{ src: 'assets/a.png', ancestors: context }]);
    expect(() => editor.state.doc.check()).not.toThrow();

    const second = imagePosition();
    expect(() => editor.commands.deleteRange({ from: second, to: second + 1 })).not.toThrow();
    expect(session.getCurrentMarkdown()).not.toContain('assets/a.png');
    expect(imageLocations(editor)).toEqual([]);
    expect(() => editor.state.doc.check()).not.toThrow();

    // Deleting removes only the image: the inserted text, the original
    // surrounding text and the container all remain.
    const remaining = session.getCurrentMarkdown();
    expect(remaining).toContain(afterDelete);
    if (siblingCell) expect(remaining).toContain(siblingCell);
    const holders: Array<{ type: string; text: string; ancestors: string[] }> = [];
    editor.state.doc.descendants((node, pos) => {
      if (!node.isTextblock || node.textContent !== afterDelete) return true;
      const $pos = editor.state.doc.resolve(pos + 1);
      const ancestors: string[] = [];
      for (let depth = $pos.depth; depth >= 1; depth -= 1) ancestors.unshift($pos.node(depth).type.name);
      holders.push({ type: node.type.name, text: node.textContent, ancestors });
      return false;
    });
    expect(holders).toEqual([{ type: context[context.length - 1], text: afterDelete, ancestors: context }]);
  });

  it.each(INLINE_IMAGE_SHAPES)('$name中的图片连同图片另存成功且文档干净', async ({ markdown, context }) => {
    const { saves, session, tab, container, invoke, plain, actions } = setup(markdown);
    const editor = session.editor!;
    const before = session.getCurrentMarkdown();
    expect(before).toContain('![图](assets/a.png)');
    expect(imageLocations(editor)).toEqual([{ src: 'assets/a.png', ancestors: context }]);

    const done = saves.saveActive(true);
    await choose('连同图片另存');
    expect(await done).toBe(true);

    expect(plain).not.toHaveBeenCalled();
    expect(invoke).toHaveBeenCalledWith('write_markdown_with_images_checked', expect.objectContaining({
      sourcePath, path, content: expect.stringContaining('![图](assets/a.png)'),
      references: [expect.objectContaining({ relativePath: 'assets/a.png' })],
    }), undefined);
    expect(actions.toast).toHaveBeenCalledWith('已保存', 'success');
    expect(actions.toast).not.toHaveBeenCalledWith(expect.stringContaining('保存失败'), 'error');

    // Only the copied destination changed; the image stays inline where it was.
    const after = session.getCurrentMarkdown();
    expect(after).toContain('![图](assets/a-1.png)');
    expect(after).not.toContain('assets/a.png');
    expect(imageLocations(editor)).toEqual([{ src: 'assets/a-1.png', ancestors: context }]);
    expect(() => editor.state.doc.check()).not.toThrow();
    expect(container.querySelector<HTMLImageElement>('img[src]')?.src).toBe('asset://localhost/new/assets/a-1.png');

    // The saved Markdown is the new clean baseline: nothing is left dirty.
    // (Table cells are re-padded to the new column width in the live editor,
    // so the written text and the live serialization only match structurally.)
    expect(tab.path).toBe(path);
    expect(tab.baselineMarkdown).toBe(before.replace('assets/a.png', 'assets/a-1.png'));
    expect(tab.draftMarkdown).toBe(after);
    expect(tab.isDirty).toBe(false);
    expect(session.isDirty()).toBe(false);
  });
});

describe('行内图片键盘与标记行为', () => {
  it('选中独立图片按 Enter 在下方另起段落，继续输入不会替换图片', () => {
    const { session } = setup('![图](assets/a.png)\n');
    const editor = session.editor!;
    selectImage(editor);
    pressKey(editor, 'Enter');

    expect(shape(editor.state.doc)).toEqual({
      doc: [{ paragraph: ['image:assets/a.png'] }, 'paragraph'],
    });
    expect(editor.state.selection).toBeInstanceOf(TextSelection);
    const $cursor = editor.state.selection.$from;
    expect($cursor.parent.type.name).toBe('paragraph');
    expect($cursor.parent.textContent).toBe('');
    expect($cursor.parentOffset).toBe(0);
    expect(() => editor.state.doc.check()).not.toThrow();
    expect(imageLocations(editor)).toEqual([{ src: 'assets/a.png', ancestors: ['paragraph'] }]);

    // The first typed characters land in the new paragraph below the image.
    editor.commands.insertContent('继续写');
    expect(shape(editor.state.doc)).toEqual({
      doc: [{ paragraph: ['image:assets/a.png'] }, { paragraph: ['继续写'] }],
    });
    const saved = session.getCurrentMarkdown();
    expect(saved).toBe('![图](assets/a.png)\n\n继续写\n');
    expect(imageLocations(editor)).toEqual([{ src: 'assets/a.png', ancestors: ['paragraph'] }]);
    expect(() => editor.state.doc.check()).not.toThrow();

    // Saving and reopening the Markdown yields the same document shape.
    const reopened = editor.schema.nodeFromJSON(editor.markdown!.parse(saved));
    expect(reopened.toJSON()).toEqual(editor.state.doc.toJSON());
    expect(normalizeMarkdown(editor.markdown!.serialize(reopened.toJSON()))).toBe(saved);
  });

  it('通过 editor.commands.enter() 触发时同样保留图片并在下方段落放置光标', () => {
    const { session } = setup('![图](assets/a.png)\n');
    const editor = session.editor!;
    selectImage(editor);
    expect(editor.commands.enter()).toBe(true);

    expect(shape(editor.state.doc)).toEqual({
      doc: [{ paragraph: ['image:assets/a.png'] }, 'paragraph'],
    });
    expect(editor.state.selection).toBeInstanceOf(TextSelection);
    expect(editor.state.selection.$from.parent.type.name).toBe('paragraph');
    expect(editor.state.selection.$from.parentOffset).toBe(0);
    editor.commands.insertContent('继续写');
    expect(session.getCurrentMarkdown()).toBe('![图](assets/a.png)\n\n继续写\n');
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('选中独立图片按 Enter 后可撤销与重做', () => {
    const { session } = setup('![图](assets/a.png)\n');
    const editor = session.editor!;
    selectImage(editor);
    pressKey(editor, 'Enter');
    const split = editor.state.doc.toJSON();

    expect(editor.commands.undo()).toBe(true);
    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['image:assets/a.png'] }] });
    expect(session.getCurrentMarkdown()).toBe('![图](assets/a.png)\n');
    expect(() => editor.state.doc.check()).not.toThrow();

    expect(editor.commands.redo()).toBe(true);
    expect(editor.state.doc.toJSON()).toEqual(split);
    expect(editor.state.selection).toBeInstanceOf(TextSelection);
    expect(editor.state.selection.$from.parent.textContent).toBe('');
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it.each([
    {
      name: '混排段落',
      markdown: '前 ![图](assets/a.png) 后\n',
      expected: {
        doc: [
          { paragraph: ['前 ', 'image:assets/a.png'] },
          { paragraph: [' 后'] },
        ],
      },
      cursorText: ' 后',
      context: ['paragraph'],
    },
    {
      name: '标题',
      markdown: '## ![图](assets/a.png)\n',
      expected: {
        doc: [{ heading: ['image:assets/a.png'] }, 'paragraph', 'paragraph'],
      },
      cursorText: '',
      context: ['heading'],
    },
    {
      name: '无序列表项',
      markdown: '- 前 ![图](assets/a.png) 后\n',
      expected: {
        doc: [
          {
            bulletList: [
              { listItem: [{ paragraph: ['前 ', 'image:assets/a.png'] }] },
              { listItem: [{ paragraph: [' 后'] }] },
            ],
          },
          'paragraph',
        ],
      },
      cursorText: ' 后',
      context: ['bulletList', 'listItem', 'paragraph'],
    },
    {
      name: '有序列表项',
      markdown: '1. 前 ![图](assets/a.png) 后\n',
      expected: {
        doc: [
          {
            orderedList: [
              { listItem: [{ paragraph: ['前 ', 'image:assets/a.png'] }] },
              { listItem: [{ paragraph: [' 后'] }] },
            ],
          },
          'paragraph',
        ],
      },
      cursorText: ' 后',
      context: ['orderedList', 'listItem', 'paragraph'],
    },
    {
      name: '任务项',
      markdown: '- [ ] 前 ![图](assets/a.png) 后\n',
      expected: {
        doc: [
          {
            taskList: [
              { taskItem: [{ paragraph: ['前 ', 'image:assets/a.png'] }] },
              { taskItem: [{ paragraph: [' 后'] }] },
            ],
          },
          'paragraph',
        ],
      },
      cursorText: ' 后',
      context: ['taskList', 'taskItem', 'paragraph'],
    },
    {
      name: '引用块',
      markdown: '> 前 ![图](assets/a.png) 后\n',
      expected: {
        doc: [
          { blockquote: [{ paragraph: ['前 ', 'image:assets/a.png'] }, { paragraph: [' 后'] }] },
          'paragraph',
        ],
      },
      cursorText: ' 后',
      context: ['blockquote', 'paragraph'],
    },
    {
      name: '表格单元格',
      markdown: '| A | B |\n| --- | --- |\n| 前 ![图](assets/a.png) 后 | 单元格 |\n',
      expected: {
        doc: [
          {
            table: [
              { tableRow: [{ tableHeader: [{ paragraph: ['A'] }] }, { tableHeader: [{ paragraph: ['B'] }] }] },
              {
                tableRow: [
                  { tableCell: [{ paragraph: ['前 ', 'image:assets/a.png'] }, { paragraph: [' 后'] }] },
                  { tableCell: [{ paragraph: ['单元格'] }] },
                ],
              },
            ],
          },
          'paragraph',
        ],
      },
      cursorText: ' 后',
      context: ['table', 'tableRow', 'tableCell', 'paragraph'],
    },
  ])('$name中选中图片按 Enter 的结果与光标位于图片后一致，图片保留', ({ name, markdown, expected, cursorText, context }) => {
    const { session } = setup(markdown);
    const editor = session.editor!;
    selectImage(editor);
    pressKey(editor, 'Enter');

    expect(shape(editor.state.doc)).toEqual(expected);
    expect(editor.state.selection).toBeInstanceOf(TextSelection);
    const $cursor = editor.state.selection.$from;
    expect($cursor.parent.type.name).toBe('paragraph');
    expect($cursor.parent.textContent).toBe(cursorText);
    expect($cursor.parentOffset).toBe(0);
    expect(imageLocations(editor)).toEqual([{ src: 'assets/a.png', ancestors: context }]);
    expect(() => editor.state.doc.check()).not.toThrow();
    if (name === '任务项') {
      const tasks = editor.state.doc.firstChild!;
      expect(tasks.type.name).toBe('taskList');
      expect(tasks.childCount).toBe(2);
      expect(tasks.child(0).attrs.checked).toBe(false);
      expect(tasks.child(1).attrs.checked).toBe(false);
    }
  });

  it.each([
    ['- ![图](assets/a.png)\n', 'bulletList', 'listItem'],
    ['- [ ] ![图](assets/a.png)\n', 'taskList', 'taskItem'],
  ])('列表项只有一张图片时选中图片按 Enter 也会生成新的同级项', (markdown, listName, itemName) => {
    const { session } = setup(markdown);
    const editor = session.editor!;
    selectImage(editor);
    pressKey(editor, 'Enter');

    const list = editor.state.doc.firstChild!;
    expect(list.type.name).toBe(listName);
    expect(list.childCount).toBe(2);
    expect(list.child(0).type.name).toBe(itemName);
    expect(list.child(1).type.name).toBe(itemName);
    expect(shape(list.child(0))).toEqual({ [itemName]: [{ paragraph: ['image:assets/a.png'] }] });
    expect(shape(list.child(1))).toEqual({ [itemName]: ['paragraph'] });
    expect(editor.state.selection).toBeInstanceOf(TextSelection);
    expect(editor.state.selection.$from.parent.type.name).toBe('paragraph');
    expect(editor.state.selection.$from.parent.textContent).toBe('');
    expect(editor.state.selection.$from.parentOffset).toBe(0);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it.each([
    ['Delete', '前 ![图](assets/a.png) 后\n', '前  后\n'],
    ['Backspace', '前 ![图](assets/a.png) 后\n', '前  后\n'],
  ])('选中图片按 %s 删除图片并保留周边文字', (key, markdown, expectedMarkdown) => {
    const { session } = setup(markdown);
    const editor = session.editor!;
    const imagePos = selectImage(editor);
    pressKey(editor, key);

    expect(imageLocations(editor)).toEqual([]);
    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['前  后'] }] });
    expect(session.getCurrentMarkdown()).toBe(expectedMarkdown);
    expect(editor.state.selection).toBeInstanceOf(TextSelection);
    expect(editor.state.selection.from).toBe(imagePos);
    expect(editor.state.selection.$from.parent.textContent).toBe('前  后');
    expect(() => editor.state.doc.check()).not.toThrow();

    expect(editor.commands.undo()).toBe(true);
    expect(imageLocations(editor)).toEqual([{ src: 'assets/a.png', ancestors: ['paragraph'] }]);
    expect(session.getCurrentMarkdown()).toBe(markdown);
    expect(editor.commands.redo()).toBe(true);
    expect(imageLocations(editor)).toEqual([]);
    expect(session.getCurrentMarkdown()).toBe(expectedMarkdown);
  });

  it('选中独立图片按 Delete 删除后只剩空段落，可撤销重做', () => {
    const { session } = setup('![图](assets/a.png)\n');
    const editor = session.editor!;
    selectImage(editor);
    pressKey(editor, 'Delete');

    expect(imageLocations(editor)).toEqual([]);
    expect(shape(editor.state.doc)).toEqual({ doc: ['paragraph'] });
    expect(session.getCurrentMarkdown()).toBe('');
    expect(editor.state.selection).toBeInstanceOf(TextSelection);
    expect(editor.state.selection.from).toBe(1);
    expect(() => editor.state.doc.check()).not.toThrow();

    expect(editor.commands.undo()).toBe(true);
    expect(imageLocations(editor)).toEqual([{ src: 'assets/a.png', ancestors: ['paragraph'] }]);
    expect(session.getCurrentMarkdown()).toBe('![图](assets/a.png)\n');
    expect(editor.commands.redo()).toBe(true);
    expect(imageLocations(editor)).toEqual([]);
  });

  it.each([
    ['加粗', 'toggleBold', 'strong'],
    ['斜体', 'toggleItalic', 'em'],
    ['删除线', 'toggleStrike', 's'],
    ['行内代码', 'toggleCode', 'code'],
  ])('选中图片执行%s返回 false，不产生标记，DOM 与 Markdown 保持一致', (_name, command, tag) => {
    const markdown = '前 ![图](assets/a.png) 后\n';
    const { session, container } = setup(markdown);
    const editor = session.editor!;
    selectImage(editor);
    const run = (editor.commands as unknown as Record<string, () => boolean>)[command];
    // The image is the whole selection and takes no non-link marks: the
    // command reports that it did not apply and leaves no transaction steps.
    expect(run()).toBe(false);

    expect(imageMarks(editor)).toEqual([]);
    expect(imageLocations(editor)).toEqual([{ src: 'assets/a.png', ancestors: ['paragraph'] }]);
    expect(container.querySelector(`.tiptap ${tag}`)).toBeNull();
    expect(container.querySelector('.tiptap img[src]')).not.toBeNull();
    expect(session.getCurrentMarkdown()).toBe(markdown);
    expect(session.isDirty()).toBe(false);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('事务给图片添加链接标记会被保留，DOM 与 Markdown 均带链接', () => {
    const markdown = '前 ![图](assets/a.png) 后\n';
    const { session, container } = setup(markdown);
    const editor = session.editor!;
    const imagePos = selectImage(editor);
    const link = editor.schema.marks.link.create({ href: 'https://example.org' });
    editor.view.dispatch(editor.state.tr.addMark(imagePos, imagePos + 1, link));

    expect(imageMarks(editor)).toEqual(['link']);
    expect(container.querySelector('.tiptap a img[src]')).not.toBeNull();
    expect(container.querySelector('.tiptap a')?.getAttribute('href')).toBe('https://example.org');
    expect(session.getCurrentMarkdown()).toBe('前 [![图](assets/a.png)](https://example.org) 后\n');
    expect(session.isDirty()).toBe(true);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('同时选中文字和图片加粗时只给文字加标记', () => {
    const { session, container } = setup('前 ![图](assets/a.png) 后\n');
    const editor = session.editor!;
    editor.commands.setTextSelection({ from: 1, to: editor.state.doc.content.size - 1 });
    expect(editor.commands.toggleBold()).toBe(true);

    expect(session.getCurrentMarkdown()).toBe('**前** ![图](assets/a.png) **后**\n');
    expect(imageMarks(editor)).toEqual([]);
    const image = container.querySelector<HTMLImageElement>('.tiptap img[src]')!;
    expect(image.closest('strong')).toBeNull();
    expect(container.querySelectorAll('.tiptap strong')).toHaveLength(2);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it.each([
    ['Shift-Enter', { shiftKey: true }],
    ['Mod-Enter', modKeyModifiers()],
  ])('选中独立图片按 %s 在图片后插入硬换行并保留图片', (_key, modifiers) => {
    const { session, container } = setup('![图](assets/a.png)\n');
    const editor = session.editor!;
    selectImage(editor);
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...modifiers });
    editor.view.someProp('handleKeyDown', handler => handler(editor.view, event));

    expect(shape(editor.state.doc)).toEqual({
      doc: [{ paragraph: ['image:assets/a.png', 'hardBreak'] }],
    });
    const saved = session.getCurrentMarkdown();
    expect(saved).toBe('![图](assets/a.png)<br>\n');
    const reopened = editor.schema.nodeFromJSON(editor.markdown!.parse(saved));
    expect(shape(reopened)).toEqual({
      doc: [{ paragraph: ['image:assets/a.png', 'hardBreak'] }],
    });
    expect(imageLocations(editor)).toEqual([{ src: 'assets/a.png', ancestors: ['paragraph'] }]);
    expect(container.querySelectorAll('.tiptap img[src]')).toHaveLength(1);
    expect(container.querySelector('.tiptap br')).not.toBeNull();
    expect(editor.state.selection).toBeInstanceOf(TextSelection);
    expect(editor.state.selection.$from.parent.textContent).toBe('');
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('带链接的独立图片 Shift-Enter 后保存再打开仍保留链接与硬换行', () => {
    const { session } = setup('[![图](assets/a.png)](https://example.org)\n');
    const editor = session.editor!;
    selectImage(editor);
    const event = new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true });
    editor.view.someProp('handleKeyDown', handler => handler(editor.view, event));

    expect(shape(editor.state.doc)).toEqual({
      doc: [{ paragraph: ['image:assets/a.png', 'hardBreak'] }],
    });
    expect(imageMarks(editor)).toEqual(['link']);
    const saved = session.getCurrentMarkdown();
    expect(saved).toBe('[![图](assets/a.png)](https://example.org)<br>\n');
    const reopened = editor.schema.nodeFromJSON(editor.markdown!.parse(saved));
    expect(shape(reopened)).toEqual({
      doc: [{ paragraph: ['image:assets/a.png', 'hardBreak'] }],
    });
    let reopenedMarks: string[] = [];
    reopened.descendants(node => {
      if (node.type.name === 'image') reopenedMarks = node.marks.map(mark => mark.type.name);
    });
    expect(reopenedMarks).toEqual(['link']);
    expect(normalizeMarkdown(editor.markdown!.serialize(reopened.toJSON()))).toBe(saved);
  });

  it('普通文本段尾硬换行用 <br> 往返，段中硬换行保持两空格加换行', () => {
    const tail = setup('text\n');
    const tailEditor = tail.session.editor!;
    tailEditor.commands.setTextSelection(tailEditor.state.doc.content.size - 1);
    const tailEvent = new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true });
    tailEditor.view.someProp('handleKeyDown', handler => handler(tailEditor.view, tailEvent));
    expect(shape(tailEditor.state.doc)).toEqual({
      doc: [{ paragraph: ['text', 'hardBreak'] }],
    });
    const tailSaved = tail.session.getCurrentMarkdown();
    expect(tailSaved).toBe('text<br>\n');
    const tailReopened = tailEditor.schema.nodeFromJSON(tailEditor.markdown!.parse(tailSaved));
    expect(shape(tailReopened)).toEqual({
      doc: [{ paragraph: ['text', 'hardBreak'] }],
    });
    tail.session.editor?.destroy();

    const middle = setup('before  \nafter\n');
    expect(shape(middle.session.editor!.state.doc)).toEqual({
      doc: [{ paragraph: ['before', 'hardBreak', 'after'] }],
    });
    const middleSaved = middle.session.getCurrentMarkdown();
    expect(middleSaved).toBe('before  \nafter\n');
    const middleReopened = middle.session.editor!.schema.nodeFromJSON(middle.session.editor!.markdown!.parse(middleSaved));
    expect(shape(middleReopened)).toEqual({
      doc: [{ paragraph: ['before', 'hardBreak', 'after'] }],
    });
  });

  it('混排段落中选中图片按 Shift-Enter 在图片后换行，前后文字与图片都保留', () => {
    const { session, container } = setup('before ![图](assets/a.png) after\n');
    const editor = session.editor!;
    selectImage(editor);
    const event = new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true });
    editor.view.someProp('handleKeyDown', handler => handler(editor.view, event));

    expect(shape(editor.state.doc)).toEqual({
      doc: [{ paragraph: ['before ', 'image:assets/a.png', 'hardBreak', ' after'] }],
    });
    expect(session.getCurrentMarkdown()).toBe('before ![图](assets/a.png)  \n after\n');
    expect(container.querySelectorAll('.tiptap img[src]')).toHaveLength(1);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it.each([
    ['加粗', '**bold**![图](assets/a.png)\n'],
    ['斜体', '*ital*![图](assets/a.png)\n'],
    ['删除线', '~~del~~![图](assets/a.png)\n'],
  ])('图片前有%s文字时选中图片按 Enter，新段落不继承文字标记', (_name, markdown) => {
    const { session } = setup(markdown);
    const editor = session.editor!;
    selectImage(editor);
    pressKey(editor, 'Enter');
    editor.commands.insertContent('X');

    const prefix = markdown.replace('![图](assets/a.png)\n', '![图](assets/a.png)\n\nX\n');
    expect(session.getCurrentMarkdown()).toBe(prefix);
    expect(session.getCurrentMarkdown()).not.toContain('**X**');
    expect(session.getCurrentMarkdown()).not.toContain('*X*');
    expect(session.getCurrentMarkdown()).not.toContain('~~X~~');
    let typedMarks: string[] = [];
    editor.state.doc.descendants(node => {
      if (node.isText && node.text?.includes('X')) typedMarks = node.marks.map(mark => mark.type.name);
    });
    expect(typedMarks).toEqual([]);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('先输入文字再选中图片加粗，一次撤销就撤销真实输入', () => {
    const { session } = setup('![图](assets/a.png)\n');
    const editor = session.editor!;
    editor.commands.setTextSelection(1);
    typeText(editor, 'A');
    editor.view.dispatch(closeHistory(editor.state.tr));
    expect(session.getCurrentMarkdown()).toBe('A![图](assets/a.png)\n');

    selectImage(editor);
    expect(editor.commands.toggleBold()).toBe(false);
    expect(imageMarks(editor)).toEqual([]);
    expect(session.getCurrentMarkdown()).toBe('A![图](assets/a.png)\n');

    expect(editor.commands.undo()).toBe(true);
    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['image:assets/a.png'] }] });
    expect(session.getCurrentMarkdown()).toBe('![图](assets/a.png)\n');
    expect(editor.commands.redo()).toBe(true);
    expect(session.getCurrentMarkdown()).toBe('A![图](assets/a.png)\n');
  });

  it('AddNodeMarkStep 给图片添加的非 link 标记会被清除', () => {
    const markdown = '前 ![图](assets/a.png) 后\n';
    const { session, container } = setup(markdown);
    const editor = session.editor!;
    const imagePos = selectImage(editor);
    const bold = editor.schema.marks.bold.create();
    editor.view.dispatch(editor.state.tr.addNodeMark(imagePos, bold));

    expect(imageMarks(editor)).toEqual([]);
    expect(container.querySelector('.tiptap strong')).toBeNull();
    expect(session.getCurrentMarkdown()).toBe(markdown);
    expect(session.isDirty()).toBe(false);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('HTML 粘贴的链接图片保留 link 标记与 DOM 链接，Markdown 往返后链接仍在', () => {
    const { session, container } = setup('');
    const editor = session.editor!;
    editor.view.pasteHTML('<p><a href="https://example.org"><img src="a.png" alt="img"></a>tail</p>');
    expect(shape(editor.state.doc)).toEqual({
      doc: [{ paragraph: ['image:a.png', 'tail'] }],
    });
    expect(imageMarks(editor)).toEqual(['link']);
    const anchor = container.querySelector<HTMLAnchorElement>('.tiptap a');
    expect(anchor?.getAttribute('href')).toBe('https://example.org');
    const linkedImage = anchor?.querySelector('img[src]');
    expect(linkedImage).not.toBeNull();
    expect(linkedImage?.getAttribute('src')).toContain('a.png');
    expect(session.getCurrentMarkdown()).toBe('[![img](a.png)](https://example.org)tail\n');
    expect(() => editor.state.doc.check()).not.toThrow();

    // Saving and reopening the Markdown keeps the link mark and DOM anchor.
    const reopened = new Editor({
      element: document.createElement('div'),
      extensions: createEditorExtensions(),
      content: session.getCurrentMarkdown(),
      contentType: 'markdown',
    });
    try {
      let reopenedMarks: string[] = [];
      reopened.state.doc.descendants(node => {
        if (node.type.name === 'image') reopenedMarks = node.marks.map(mark => mark.type.name);
      });
      expect(reopenedMarks).toEqual(['link']);
      expect(reopened.getHTML()).toContain('<a ');
      expect(reopened.getHTML()).toContain('href="https://example.org"');
      expect(normalizeMarkdown(reopened.getMarkdown())).toBe('[![img](a.png)](https://example.org)tail\n');
    } finally {
      reopened.destroy();
    }
  });

  it('用 HTML 构造初始内容时，图片只保留 link 标记，其它标记被同步清理', () => {
    const element = document.createElement('div');
    document.body.appendChild(element);
    let updates = 0;
    const editor = new Editor({
      element,
      extensions: createEditorExtensions(),
      content: '<p><a href="https://example.org"><img src="a.png" alt="img"></a><strong><img src="b.png" alt="b"></strong><em><img src="c.png" alt="c"></em></p>',
      onUpdate: () => { updates += 1; },
    });
    try {
      const marks: string[][] = [];
      editor.state.doc.descendants(node => {
        if (node.type.name === 'image') marks.push(node.marks.map(mark => mark.type.name));
      });
      expect(marks).toEqual([['link'], [], []]);
      const html = editor.getHTML();
      expect(html).toContain('<a ');
      expect(html).toContain('href="https://example.org"');
      expect(html).not.toContain('<strong>');
      expect(html).not.toContain('<em>');
      expect(normalizeMarkdown(editor.getMarkdown())).toBe('[![img](a.png)](https://example.org)![b](b.png)![c](c.png)\n');
      expect(updates).toBe(0);
      expect(() => editor.state.doc.check()).not.toThrow();
    } finally {
      editor.destroy();
      element.remove();
    }
  });
});

describe('图片段落转换为代码块的守卫', () => {
  type SessionEditor = NonNullable<EditorSession['editor']>;
  const selectImageNode = (editor: SessionEditor, pos: number) => {
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos)));
  };

  it.each([
    {
      name: '独立图片且选中图片',
      markdown: '![图](assets/a.png)\n',
      select: (editor: SessionEditor, pos: number) => selectImageNode(editor, pos),
      expected: { doc: [{ paragraph: ['image:assets/a.png'] }] },
    },
    {
      name: '独立图片且只有光标',
      markdown: '![图](assets/a.png)\n',
      select: (editor: SessionEditor) => { editor.commands.setTextSelection(1); },
      expected: { doc: [{ paragraph: ['image:assets/a.png'] }] },
    },
    {
      name: '图片与文字同段且选中图片',
      markdown: '前 ![图](assets/a.png) 后\n',
      select: (editor: SessionEditor, pos: number) => selectImageNode(editor, pos),
      expected: { doc: [{ paragraph: ['前 ', 'image:assets/a.png', ' 后'] }] },
    },
    {
      name: '图片与文字同段且文本选区覆盖图片',
      markdown: '前 ![图](assets/a.png) 后\n',
      select: (editor: SessionEditor) => {
        editor.commands.setTextSelection({ from: 1, to: editor.state.doc.content.size - 1 });
      },
      expected: { doc: [{ paragraph: ['前 ', 'image:assets/a.png', ' 后'] }] },
    },
    {
      name: '图片与文字同段且只有光标',
      markdown: '前 ![图](assets/a.png) 后\n',
      select: (editor: SessionEditor) => { editor.commands.setTextSelection(1); },
      expected: { doc: [{ paragraph: ['前 ', 'image:assets/a.png', ' 后'] }] },
    },
  ])('$name：toggleCodeBlock 返回 false，图片、DOM 与 Markdown 都不变', ({ markdown, select, expected }) => {
    const { session, container } = setup(markdown);
    const editor = session.editor!;
    const pos = imagePositionsIn(editor.state.doc)[0];
    select(editor, pos);
    const historyBefore = undoDepth(editor.state);

    expect(codeBlockConversionBlockedByImage(editor)).toBe(true);
    expect(editor.commands.toggleCodeBlock()).toBe(false);
    expect(editor.chain().focus().toggleCodeBlock().run()).toBe(false);

    expect(shape(editor.state.doc)).toEqual(expected);
    expect(imageLocations(editor)).toEqual([{ src: 'assets/a.png', ancestors: ['paragraph'] }]);
    expect(container.querySelectorAll('.tiptap img[src]')).toHaveLength(1);
    expect(container.querySelector('.tiptap pre')).toBeNull();
    expect(session.getCurrentMarkdown()).toBe(markdown);
    expect(session.isDirty()).toBe(false);
    expect(undoDepth(editor.state)).toBe(historyBefore);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('setCodeBlock 与跨段选区同样受守卫保护', () => {
    const markdown = '前 ![图](assets/a.png) 后\n\n普通段落\n';
    const { session } = setup(markdown);
    const editor = session.editor!;
    selectImage(editor);
    expect(editor.commands.setCodeBlock()).toBe(false);
    expect(editor.chain().focus().setCodeBlock({ language: 'js' }).run()).toBe(false);
    expect(editor.state.doc.firstChild?.type.name).toBe('paragraph');
    expect(editor.state.doc.childCount).toBe(2);
    expect(imageLocations(editor)).toEqual([{ src: 'assets/a.png', ancestors: ['paragraph'] }]);
    expect(session.getCurrentMarkdown()).toBe(markdown);

    // A selection that spans a plain paragraph as well as the image paragraph
    // must not convert either block: the image would be cleared from its own.
    editor.commands.setTextSelection({ from: 1, to: editor.state.doc.content.size - 1 });
    expect(editor.commands.toggleCodeBlock()).toBe(false);
    expect(editor.state.doc.childCount).toBe(2);
    expect(session.getCurrentMarkdown()).toBe(markdown);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('不含图片的普通段落仍可切换为代码块并切回', () => {
    const { session } = setup('正文\n');
    const editor = session.editor!;
    editor.commands.setTextSelection(1);
    expect(codeBlockConversionBlockedByImage(editor)).toBe(false);
    expect(editor.commands.toggleCodeBlock()).toBe(true);
    // StarterKit's trailing node keeps an empty paragraph after a code block.
    expect(shape(editor.state.doc)).toEqual({ doc: [{ codeBlock: ['正文'] }, 'paragraph'] });
    expect(session.getCurrentMarkdown()).toBe('```\n正文\n```\n');
    expect(editor.commands.toggleCodeBlock()).toBe(true);
    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['正文'] }, 'paragraph'] });
    expect(session.getCurrentMarkdown()).toBe('正文\n');
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('引用式图片与普通图片一样阻止代码块转换和围栏输入规则', () => {
    const { session } = setup('前 ![图][i] 后\n\n[i]: assets/a.png\n');
    const editor = session.editor!;
    editor.commands.setTextSelection(1);
    const before = editor.state.doc;
    expect(codeBlockConversionBlockedByImage(editor)).toBe(true);
    expect(editor.commands.toggleCodeBlock()).toBe(false);
    expect(editor.state.doc.eq(before)).toBe(true);
    typeText(editor, '```js ');
    expect(editor.state.doc.firstChild?.type.name).toBe('paragraph');
    expect(session.getCurrentMarkdown()).toContain('![图][i]');
    expect(session.getCurrentMarkdown()).toContain('[i]: assets/a.png');
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('代码围栏输入规则不会借转换段落清掉图片，普通段落仍按规则转换', () => {
    const markdown = '前 ![图](assets/a.png) 后\n';
    const { session } = setup(markdown);
    const editor = session.editor!;
    // Typing the fence before the image keeps the paragraph and its image.
    editor.commands.setTextSelection(1);
    typeText(editor, '```js ');
    expect(editor.state.doc.firstChild?.type.name).toBe('paragraph');
    expect(imageLocations(editor)).toEqual([{ src: 'assets/a.png', ancestors: ['paragraph'] }]);
    expect(session.getCurrentMarkdown()).toContain('![图](assets/a.png)');
    expect(() => editor.state.doc.check()).not.toThrow();

    const plain = setup('正文\n');
    const plainEditor = plain.session.editor!;
    plainEditor.commands.setTextSelection(1);
    typeText(plainEditor, '```js ');
    expect(plainEditor.state.doc.firstChild?.type.name).toBe('codeBlock');
    expect(plainEditor.state.doc.firstChild?.attrs.language).toBe('js');
    expect(plainEditor.state.doc.firstChild?.textContent).toBe('正文');
  });
});

describe('带链接图片的标记命令', () => {
  const linkedImage = '[![图](assets/a.png)](https://example.org)\n';

  it.each([
    ['行内代码', 'toggleCode'],
    ['加粗', 'toggleBold'],
    ['斜体', 'toggleItalic'],
    ['删除线', 'toggleStrike'],
  ])('选中带链接的独立图片执行%s：返回 false，图片、链接、DOM 与历史都不变', (_name, command) => {
    const { session, container } = setup(linkedImage);
    const editor = session.editor!;
    selectImage(editor);
    const before = editor.state.doc.toJSON();
    const historyBefore = undoDepth(editor.state);
    const run = (editor.commands as unknown as Record<string, () => boolean>)[command];
    const chained = (editor.chain().focus() as unknown as Record<string, () => { run(): boolean }>)[command];

    expect(run()).toBe(false);
    expect(chained().run()).toBe(false);

    expect(editor.state.doc.toJSON()).toEqual(before);
    expect(shape(editor.state.doc)).toEqual({
      doc: [{ paragraph: ['image:assets/a.png'] }],
    });
    expect(imageMarks(editor)).toEqual(['link']);
    const anchor = container.querySelector<HTMLAnchorElement>('.tiptap a');
    expect(anchor?.getAttribute('href')).toBe('https://example.org');
    expect(anchor?.querySelector('img[src]')).not.toBeNull();
    expect(container.querySelector('.tiptap strong, .tiptap em, .tiptap code, .tiptap s')).toBeNull();
    expect(session.getCurrentMarkdown()).toBe(linkedImage);
    expect(session.isDirty()).toBe(false);
    expect(undoDepth(editor.state)).toBe(historyBefore);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('文字与带链接图片混选时连按两次加粗能取消加粗，图片链接始终保留', () => {
    const markdown = '前 [![图](assets/a.png)](https://example.org) 后\n';
    const { session, container } = setup(markdown);
    const editor = session.editor!;
    editor.commands.setTextSelection({ from: 1, to: editor.state.doc.content.size - 1 });

    expect(editor.commands.toggleBold()).toBe(true);
    expect(session.getCurrentMarkdown()).toBe('**前** [![图](assets/a.png)](https://example.org) **后**\n');
    expect(editor.isActive('bold')).toBe(true);
    expect(isMarkActiveIgnoringImages(editor.state, 'bold')).toBe(true);
    expect(editor.isActive('italic')).toBe(false);
    expect(imageMarks(editor)).toEqual(['link']);
    expect(container.querySelector('.tiptap img[src]')?.closest('strong')).toBeNull();
    expect(container.querySelector('.tiptap a img[src]')).not.toBeNull();
    expect(() => editor.state.doc.check()).not.toThrow();

    expect(editor.commands.toggleBold()).toBe(true);
    expect(session.getCurrentMarkdown()).toBe(markdown);
    expect(editor.isActive('bold')).toBe(false);
    expect(isMarkActiveIgnoringImages(editor.state, 'bold')).toBe(false);
    expect(shape(editor.state.doc)).toEqual({
      doc: [{ paragraph: ['前 ', 'image:assets/a.png', ' 后'] }],
    });
    expect(imageMarks(editor)).toEqual(['link']);
    expect(container.querySelector('.tiptap strong')).toBeNull();
    expect(container.querySelector('.tiptap p > a > img[src]')).not.toBeNull();
    expect(session.isDirty()).toBe(false);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('公开的 editor.isActive 与导出 helper 对含图片选区采用同一口径', () => {
    const markdown = '前 [![图](assets/a.png)](https://example.org) 后\n';
    const mixed = setup(markdown);
    const editor = mixed.session.editor!;
    editor.commands.setTextSelection({ from: 1, to: editor.state.doc.content.size - 1 });
    expect(editor.isActive('bold')).toBe(false);
    expect(isMarkActiveIgnoringImages(editor.state, 'bold')).toBe(false);

    expect(editor.commands.toggleBold()).toBe(true);
    expect(editor.isActive('bold')).toBe(true);
    expect(isMarkActiveIgnoringImages(editor.state, 'bold')).toBe(true);
    expect(editor.isActive('italic')).toBe(false);
    expect(isMarkActiveIgnoringImages(editor.state, 'italic')).toBe(false);
    expect(editor.isActive('bold', {})).toBe(true);
    expect(editor.isActive('paragraph')).toBe(true);

    // A selection made only of a linked image takes no non-link marks; the
    // link query still counts the image as the stock implementation does.
    const linked = setup('[![图](assets/a.png)](https://example.org)\n');
    const linkedEditor = linked.session.editor!;
    selectImage(linkedEditor);
    expect(linkedEditor.isActive('bold')).toBe(false);
    expect(linkedEditor.isActive('code')).toBe(false);
    expect(isMarkActiveIgnoringImages(linkedEditor.state, 'bold')).toBe(false);
    expect(linkedEditor.isActive('link')).toBe(true);
    expect(linkedEditor.isActive('link', { href: 'https://example.org' })).toBe(true);
    expect(linkedEditor.isActive('link', { href: 'https://other.example' })).toBe(false);
  });

  it('纯文字选区的加粗、斜体、删除线、行内代码保持原有切换行为', () => {
    const { session } = setup('文字\n');
    const editor = session.editor!;
    editor.commands.setTextSelection({ from: 1, to: editor.state.doc.content.size - 1 });
    expect(editor.commands.toggleBold()).toBe(true);
    expect(session.getCurrentMarkdown()).toBe('**文字**\n');
    expect(editor.isActive('bold')).toBe(true);
    expect(editor.commands.toggleBold()).toBe(true);
    expect(session.getCurrentMarkdown()).toBe('文字\n');
    expect(editor.isActive('bold')).toBe(false);

    expect(editor.commands.toggleItalic()).toBe(true);
    expect(session.getCurrentMarkdown()).toBe('*文字*\n');
    expect(editor.commands.toggleItalic()).toBe(true);
    expect(session.getCurrentMarkdown()).toBe('文字\n');

    expect(editor.commands.toggleStrike()).toBe(true);
    expect(session.getCurrentMarkdown()).toBe('~~文字~~\n');
    expect(editor.commands.toggleStrike()).toBe(true);
    expect(session.getCurrentMarkdown()).toBe('文字\n');

    expect(editor.commands.toggleCode()).toBe(true);
    expect(session.getCurrentMarkdown()).toBe('`文字`\n');
    expect(editor.commands.toggleCode()).toBe(true);
    expect(session.getCurrentMarkdown()).toBe('文字\n');
  });
});

describe('仅含硬换行的段落往返', () => {
  function paragraph(...content: JSONContent[]): JSONContent {
    return { type: 'doc', content: [{ type: 'paragraph', content }] };
  }

  function expectRoundTrip(doc: JSONContent, expected: string) {
    const first = new Editor({
      element: document.createElement('div'),
      extensions: createEditorExtensions(),
      content: doc,
    });
    try {
      expect(shape(first.state.doc)).toEqual(shape(first.schema.nodeFromJSON(doc)));
      const saved = first.getMarkdown();
      expect(saved).toBe(expected);

      const reopened = new Editor({
        element: document.createElement('div'),
        extensions: createEditorExtensions(),
        content: saved,
        contentType: 'markdown',
      });
      try {
        expect(reopened.state.doc.toJSON()).toEqual(first.state.doc.toJSON());
        let preservedBlocks = 0;
        reopened.state.doc.descendants(node => {
          if (node.type.name === 'preservedBlock') preservedBlocks += 1;
        });
        expect(preservedBlocks).toBe(0);
        expect(reopened.getMarkdown()).toBe(saved);
        expect(() => reopened.state.doc.check()).not.toThrow();
      } finally {
        reopened.destroy();
      }
    } finally {
      first.destroy();
    }
  }

  it('paragraph[hardBreak] 输出 <br>，重新打开仍是同一段落的硬换行', () => {
    expectRoundTrip(
      paragraph({ type: 'hardBreak' }),
      '<br>',
    );
  });

  it('paragraph[hardBreak, hardBreak] 输出 <br><br>，重新打开后硬换行数量不变', () => {
    expectRoundTrip(
      paragraph({ type: 'hardBreak' }, { type: 'hardBreak' }),
      '<br><br>',
    );
  });

  it('带链接的独立图片加硬换行保持带链接图片，不产生额外文本', () => {
    expectRoundTrip(
      paragraph(
        {
          type: 'image',
          attrs: { src: 'assets/a.png', alt: '图' },
          marks: [{ type: 'link', attrs: { href: 'https://example.org' } }],
        },
        { type: 'hardBreak' },
      ),
      '[![图](assets/a.png)](https://example.org)<br>',
    );
  });

  it('普通文字段尾硬换行维持 text<br>，段中硬换行仍用两空格加换行', () => {
    expectRoundTrip(
      paragraph({ type: 'text', text: 'text' }, { type: 'hardBreak' }),
      'text<br>',
    );
    expectRoundTrip(
      paragraph({ type: 'text', text: 'before' }, { type: 'hardBreak' }, { type: 'text', text: 'after' }),
      'before  \nafter',
    );
  });

  it('从空段落用 Shift-Enter 生成的仅硬换行段落可稳定保存再打开', () => {
    const { session } = setup('\n');
    const editor = session.editor!;
    editor.commands.setTextSelection(1);
    const event = new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true });
    editor.view.someProp('handleKeyDown', handler => handler(editor.view, event));
    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['hardBreak'] }] });
    const saved = session.getCurrentMarkdown();
    expect(saved).toBe('<br>\n');
    const reopened = editor.schema.nodeFromJSON(editor.markdown!.parse(saved));
    expect(shape(reopened)).toEqual({ doc: [{ paragraph: ['hardBreak'] }] });
    expect(normalizeMarkdown(editor.markdown!.serialize(reopened.toJSON()))).toBe(saved);
  });

  it('无序列表、有序列表、任务项、引用块中的仅硬换行段落往返后 doc 相等且二次保存不变', () => {
    const hardBreakParagraph = [{ type: 'paragraph', content: [{ type: 'hardBreak' }] }];
    expectRoundTrip(
      { type: 'doc', content: [{ type: 'bulletList', content: [{ type: 'listItem', content: hardBreakParagraph }] }] },
      '- <br>',
    );
    expectRoundTrip(
      { type: 'doc', content: [{ type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'hardBreak' }, { type: 'hardBreak' }] }] }] }] },
      '- <br><br>',
    );
    expectRoundTrip(
      { type: 'doc', content: [{ type: 'orderedList', content: [{ type: 'listItem', content: hardBreakParagraph }] }] },
      '1. <br>',
    );
    expectRoundTrip(
      {
        type: 'doc',
        content: [{
          type: 'taskList',
          content: [{ type: 'taskItem', attrs: { checked: false }, content: hardBreakParagraph }],
        }],
      },
      '- [ ] <br>',
    );
    expectRoundTrip(
      { type: 'doc', content: [{ type: 'blockquote', content: hardBreakParagraph }] },
      '> <br>',
    );
  });

  it('表格单元格与表头中的仅硬换行段落往返后 doc 相等且二次保存不变', () => {
    const tableDoc = (cellContent: JSONContent[]) => ({
      type: 'doc',
      content: [{
        type: 'table',
        content: [
          { type: 'tableRow', content: [{ type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A' }] }] }] },
          { type: 'tableRow', content: [{ type: 'tableCell', content: [{ type: 'paragraph', content: cellContent }] }] },
        ],
      }],
    });
    expectRoundTrip(tableDoc([{ type: 'hardBreak' }]), '\n| A    |\n| ---- |\n| <br> |\n');
    // A header cell must preserve the same inline break.
    const headerBreak: JSONContent = {
      type: 'doc',
      content: [{
        type: 'table',
        content: [
          { type: 'tableRow', content: [{ type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'hardBreak' }] }] }] },
          { type: 'tableRow', content: [{ type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'B' }] }] }] },
        ],
      }],
    };
    expectRoundTrip(headerBreak, '\n| <br> |\n| ---- |\n| B    |\n');
  });

  it('用户输入字面 &nbsp; 加硬换行后往返保留六个字面字符', () => {
    expectRoundTrip(
      paragraph({ type: 'text', text: '&nbsp;' }, { type: 'hardBreak' }),
      '&amp;nbsp;<br>',
    );
    expectRoundTrip(
      { type: 'doc', content: [{ type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '&nbsp;' }, { type: 'hardBreak' }] }] }] }] },
      '- &amp;nbsp;<br>',
    );
    expectRoundTrip(
      {
        type: 'doc',
        content: [
          { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '&nbsp;' }, { type: 'hardBreak' }] }] }] },
        ],
      },
      '- [ ] &amp;nbsp;<br>',
    );
    expectRoundTrip(
      {
        type: 'doc',
        content: [{
          type: 'table',
          content: [
            { type: 'tableRow', content: [{ type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A' }] }] }] },
            { type: 'tableRow', content: [{ type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: '&nbsp;' }, { type: 'hardBreak' }] }] }] },
          ],
        }],
      },
      '\n| A              |\n| -------------- |\n| &amp;nbsp;<br> |\n',
    );
  });

  it('用户输入真实 NBSP 加硬换行后往返不丢字：顶层、无序列表、引用块', () => {
    const nbspBreakParagraph = () => [{
      type: 'paragraph',
      content: [{ type: 'text', text: '\u00A0' }, { type: 'hardBreak' }],
    }];
    expectRoundTrip(paragraph({ type: 'text', text: '\u00A0' }, { type: 'hardBreak' }), '\u00A0<br>');
    expectRoundTrip(
      { type: 'doc', content: [{ type: 'bulletList', content: [{ type: 'listItem', content: nbspBreakParagraph() }] }] },
      '- \u00A0<br>',
    );
    expectRoundTrip(
      { type: 'doc', content: [{ type: 'blockquote', content: nbspBreakParagraph() }] },
      '> \u00A0<br>',
    );
  });

  it('段首硬换行用 <br> 保存并在重新打开后保留，连续多个段首硬换行全部转换', () => {
    expectRoundTrip(
      paragraph({ type: 'hardBreak' }, { type: 'text', text: 'after' }),
      '<br>after',
    );
    expectRoundTrip(
      paragraph({ type: 'hardBreak' }, { type: 'hardBreak' }, { type: 'text', text: 'after' }),
      '<br><br>after',
    );
    expectRoundTrip(
      paragraph({ type: 'hardBreak' }, { type: 'hardBreak' }, { type: 'image', attrs: { src: 'assets/a.png', alt: '图' } }),
      '<br><br>![图](assets/a.png)',
    );
    expectRoundTrip(
      paragraph({ type: 'hardBreak' }, { type: 'hardBreak' }, { type: 'text', text: 'after' }, { type: 'hardBreak' }),
      '<br><br>after<br>',
    );
    expectRoundTrip(
      paragraph({ type: 'hardBreak' }, { type: 'text', text: 'after' }, { type: 'hardBreak' }),
      '<br>after<br>',
    );
    expectRoundTrip(
      paragraph({ type: 'hardBreak' }, { type: 'image', attrs: { src: 'assets/a.png', alt: '图' } }),
      '<br>![图](assets/a.png)',
    );
  });

  it('列表与表格单元格里的连续段首硬换行同样全部转为 <br> 并稳定往返', () => {
    const twoLeading = [{ type: 'paragraph', content: [{ type: 'hardBreak' }, { type: 'hardBreak' }, { type: 'text', text: 'after' }] }];
    expectRoundTrip(
      { type: 'doc', content: [{ type: 'bulletList', content: [{ type: 'listItem', content: twoLeading }] }] },
      '- <br><br>after',
    );
    expectRoundTrip(
      {
        type: 'doc',
        content: [{
          type: 'table',
          content: [
            { type: 'tableRow', content: [{ type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A' }] }] }] },
            { type: 'tableRow', content: [{ type: 'tableCell', content: twoLeading }] },
          ],
        }],
      },
      '\n| A             |\n| ------------- |\n| <br><br>after |\n',
    );
  });

  function hardBreaks(count: number): JSONContent[] {
    return Array.from({ length: count }, () => ({ type: 'hardBreak' }));
  }

  it.each([1, 2, 3, 4])('普通文字后连续 %i 个段尾硬换行全部写为 <br>，保存重开结构一致且二次保存稳定', count => {
    expectRoundTrip(
      paragraph({ type: 'text', text: 'A' }, ...hardBreaks(count)),
      'A' + '<br>'.repeat(count),
    );
  });

  it.each([1, 2, 3, 4])('普通图片后连续 %i 个段尾硬换行全部写为 <br>，保存重开图片节点一致且二次保存稳定', count => {
    expectRoundTrip(
      paragraph({ type: 'image', attrs: { src: 'assets/a.png', alt: '图' } }, ...hardBreaks(count)),
      '![图](assets/a.png)' + '<br>'.repeat(count),
    );
  });

  it.each([1, 2, 3, 4])('链接图片后连续 %i 个段尾硬换行全部写为 <br>，保存重开链接与硬换行不丢且二次保存稳定', count => {
    expectRoundTrip(
      paragraph(
        {
          type: 'image',
          attrs: { src: 'assets/a.png', alt: '图' },
          marks: [{ type: 'link', attrs: { href: 'https://example.org' } }],
        },
        ...hardBreaks(count),
      ),
      '[![图](assets/a.png)](https://example.org)' + '<br>'.repeat(count),
    );
  });

  it('同一段同时存在连续段首和段尾硬换行时分别写为 <br>，保存重开结构一致且二次保存稳定', () => {
    expectRoundTrip(
      paragraph(...hardBreaks(2), { type: 'text', text: '中间' }, ...hardBreaks(3)),
      '<br><br>中间<br><br><br>',
    );
  });

  it.each([1, 2, 3, 4])('无序列表项中连续 %i 个段尾硬换行保存重开不产生 preservedBlock 且二次保存稳定', count => {
    expectRoundTrip(
      {
        type: 'doc',
        content: [{
          type: 'bulletList',
          content: [{ type: 'listItem', content: [
            { type: 'paragraph', content: [{ type: 'text', text: '项' }, ...hardBreaks(count)] },
          ] }],
        }],
      },
      '- 项' + '<br>'.repeat(count),
    );
  });

  it.each([1, 2, 3, 4])('有序列表项中连续 %i 个段尾硬换行保存重开不产生 preservedBlock 且二次保存稳定', count => {
    expectRoundTrip(
      {
        type: 'doc',
        content: [{
          type: 'orderedList',
          content: [{ type: 'listItem', content: [
            { type: 'paragraph', content: [{ type: 'text', text: '项' }, ...hardBreaks(count)] },
          ] }],
        }],
      },
      '1. 项' + '<br>'.repeat(count),
    );
  });

  it.each([1, 2, 3, 4])('任务项中连续 %i 个段尾硬换行保存重开不产生 preservedBlock 且二次保存稳定', count => {
    expectRoundTrip(
      {
        type: 'doc',
        content: [{
          type: 'taskList',
          content: [{
            type: 'taskItem',
            attrs: { checked: false },
            content: [{ type: 'paragraph', content: [{ type: 'text', text: '任务' }, ...hardBreaks(count)] }],
          }],
        }],
      },
      '- [ ] 任务' + '<br>'.repeat(count),
    );
  });

  it.each([
    '## \u00a0[**`代码`**](url)\u00a0 ##',
    '\u00a0_强调_\u00a0https://example.org\u00a0\n===',
    '1. \u00a0<br>\n2. \u00a0尾\u00a0',
    '- [x] \u00a0<br>\n- [ ] \u00a0尾\u00a0',
    '| \u00a0<br> | \u00a0尾\u00a0 |\n| --- | --- |\n| \u00a0 | \u00a0abc\u00a0 |',
    '1. \u00a0_强调_\u00a0https://example.org\u00a0',
    '- [x] \u00a0_强调_\u00a0https://example.org\u00a0',
    '| a\\|b | \u00a0_强调_\u00a0https://example.org\u00a0 |\n| --- | --- |\n| `x|z` | \u00a0尾\u00a0 |',
  ])('边缘的真实 NBSP 在词法解析及保存重开时均保留，%s', markdown => {
    const { session } = setup(markdown + '\n');
    const editor = session.editor!;
    const first = editor.state.doc;
    expect(first.textContent.match(/\u00a0/g)?.length).toBe(markdown.match(/\u00a0/g)?.length);
    if (markdown.includes('_强调_')) {
      expect(editor.view.dom.querySelector('em')?.textContent).toBe('强调');
      expect(editor.view.dom.querySelector('a')?.textContent).toBe('https://example.org');
    }
    if (markdown.startsWith('- [x]')) expect(first.firstChild!.firstChild!.attrs.checked).toBe(true);
    const saved = session.getCurrentMarkdown();
    editor.commands.setContent(saved, { contentType: 'markdown' });
    expect(editor.state.doc.eq(first)).toBe(true);
    expect(session.getCurrentMarkdown()).toBe(saved);
  });

  it('手写的 &nbsp;<br> 保留真实不换行空格，只有硬换行的段落无需占位符', () => {
    const { session } = setup('&nbsp;<br>\n\n<br>\n');
    expect(shape(session.editor!.state.doc)).toEqual({
      doc: [{ paragraph: ['\u00a0', 'hardBreak'] }, { paragraph: ['hardBreak'] }],
    });
    expect(session.getCurrentMarkdown()).toBe('\u00a0<br>\n\n<br>\n');
  });

  it('段首硬换行后的普通美元符号文本保持原样', () => {
    expectRoundTrip(
      paragraph({ type: 'hardBreak' }, { type: 'text', text: '$x$' }),
      '<br>\\$x\\$',
    );
  });

  it('换行后的字面公式与真实链接、粗体、行内代码分开转义', () => {
    expectRoundTrip(
      paragraph(
        { type: 'hardBreak' }, { type: 'text', text: '$x$' },
        { type: 'text', text: '链接', marks: [{ type: 'link', attrs: { href: 'https://example.org' } }] },
        { type: 'text', text: '粗体', marks: [{ type: 'bold' }] },
        { type: 'text', text: '$y$', marks: [{ type: 'code' }] },
      ),
      '<br>\\$x\\$[链接](https://example.org)**粗体**`$y$`',
    );
  });

  it('纯文本及字面 &nbsp; 仍按原规则解析，不被当作硬换行占位符', () => {
    // Raw-token detection must leave escaped entities and real NBSP as text.
    const first = new Editor({
      element: document.createElement('div'),
      extensions: createEditorExtensions(),
      content: '&amp;nbsp;<br>\n',
      contentType: 'markdown',
    });
    try {
      expect(shape(first.state.doc)).toEqual({ doc: [{ paragraph: ['&nbsp;', 'hardBreak'] }] });
      expect(first.getMarkdown()).toBe('&amp;nbsp;<br>');
    } finally {
      first.destroy();
    }
  });
});
