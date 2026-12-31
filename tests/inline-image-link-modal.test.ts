import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import { closeHistory, redoDepth, undoDepth } from '@tiptap/pm/history';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { AllSelection, NodeSelection, TextSelection } from '@tiptap/pm/state';
import { desktop } from '../src/bridge';
import { createEditorExtensions } from '../src/editor/extensions';
import { loadDialogs } from '../src/ui/lazy-dialogs';

type AppRecord = Record<string, any>;
let LullquillApp: typeof import('../src/app').LullquillApp;
let app: AppRecord | null = null;
let appRoot: HTMLElement | null = null;
let toast: ReturnType<typeof vi.fn>;

beforeAll(async () => {
  vi.stubGlobal('__TAURI_INTERNALS__', {
    invoke: vi.fn(),
    convertFileSrc: (file: string) => `asset://localhost${file}`,
  });
  // Load the lazy dialog chunk once so React/happy-dom setup time stays out of the first button wait.
  await loadDialogs();
  ({ LullquillApp } = await import('../src/app'));
});

afterEach(() => {
  if (app) {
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
    app = null;
  }
  appRoot?.remove();
  appRoot = null;
  const invoke = (window as unknown as { __TAURI_INTERNALS__?: { invoke?: ReturnType<typeof vi.fn> } })
    .__TAURI_INTERNALS__?.invoke;
  invoke?.mockReset();
  vi.restoreAllMocks();
});

afterAll(() => {
  vi.unstubAllGlobals();
});

function mountApp(): AppRecord {
  localStorage.clear();
  appRoot = document.createElement('div');
  appRoot.dataset.testAppRoot = '';
  document.body.append(appRoot);
  app = new LullquillApp(appRoot) as unknown as AppRecord;
  // The shell normally receives writing stats from the analysis pass; this
  // test drives the editor commands directly, so keep the status renderer inert.
  app.renderWordStats = () => {};
  toast = vi.fn();
  vi.spyOn(app, 'toast').mockImplementation(toast);
  return app;
}

function shape(node: ProseMirrorNode): unknown {
  if (node.isText) return node.text;
  if (node.type.name === 'image') return `image:${String(node.attrs.src)}`;
  const children: unknown[] = [];
  node.forEach(child => { children.push(shape(child)); });
  return children.length ? { [node.type.name]: children } : node.type.name;
}

function imageInfo(editor: Editor): Array<{ src: string; marks: string[]; href: string | null }> {
  const images: Array<{ src: string; marks: string[]; href: string | null }> = [];
  editor.state.doc.descendants(node => {
    if (node.type.name !== 'image') return;
    const link = node.marks.find(mark => mark.type.name === 'link');
    images.push({
      src: String(node.attrs.src),
      marks: node.marks.map(mark => mark.type.name),
      href: link ? String(link.attrs.href) : null,
    });
  });
  return images;
}

function setContent(editor: Editor, markdown: string): void {
  editor.commands.setContent(markdown, { contentType: 'markdown' });
}

function setGeneratedDoc(editor: Editor, doc: Record<string, unknown>): void {
  editor.commands.setContent(doc as never);
}

function selectImage(editor: Editor): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found < 0 && node.type.name === 'image') found = pos;
  });
  expect(found).toBeGreaterThan(0);
  const select = () => editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, found)));
  select();
  // The first selection transaction after mounting can be reconciled from the
  // DOM selection; repeating it leaves the inline image as a NodeSelection.
  if (!(editor.state.selection instanceof NodeSelection)) select();
  expect(editor.state.selection).toBeInstanceOf(NodeSelection);
  expect(editor.state.selection.from).toBe(found);
  return found;
}

function selectAll(editor: Editor): void {
  const select = () => editor.view.dispatch(editor.state.tr.setSelection(new AllSelection(editor.state.doc)));
  select();
  if (!(editor.state.selection instanceof AllSelection)) select();
  expect(editor.state.selection).toBeInstanceOf(AllSelection);
}

function selectTextRange(editor: Editor, from: number, to: number): void {
  const select = () => editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, from, to)));
  select();
  // As with selectImage, the first selection transaction after mounting can be
  // reconciled from the DOM selection; repeating it keeps the plain TextSelection.
  if (!(editor.state.selection instanceof TextSelection)) select();
  expect(editor.state.selection).toBeInstanceOf(TextSelection);
  expect(editor.state.selection.from).toBe(from);
  expect(editor.state.selection.to).toBe(to);
}

function dialogInput(id: string): HTMLInputElement {
  const field = document.querySelector<HTMLInputElement>(`[role="dialog"] #${id}`);
  if (!field) throw new Error(`Missing link dialog input ${id}`);
  return field;
}

function enterValue(field: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

function dialogButton(label: string): HTMLButtonElement {
  const button = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'))
    .find(item => item.textContent === label);
  if (!button) throw new Error(`Missing dialog button ${label}`);
  return button;
}

function startOpenLinkModal(): Promise<void> {
  return app!.openLinkModal() as Promise<void>;
}

async function waitForLinkDialog(): Promise<void> {
  await vi.waitFor(() => expect(dialogInput('link-href')).toBeInstanceOf(HTMLInputElement), { timeout: 4000 });
}

async function setField(id: string, value: string): Promise<void> {
  enterValue(dialogInput(id), value);
  await vi.waitFor(() => expect(dialogInput(id).value).toBe(value));
}

describe('图片选区的链接弹窗', () => {
  it('带链接图片只改地址：保留图片节点，更新链接标记，忽略文字字段', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '[![图](assets/a.png)](https://example.org)\n');
    selectImage(editor);
    const pending = startOpenLinkModal();
    await waitForLinkDialog();

    expect(dialogInput('link-href').value).toBe('https://example.org');
    // The image leaf has no display text; it must not surface a placeholder space.
    expect(dialogInput('link-text').value).toBe('');
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('编辑链接');
    await setField('link-text', '不应替换图片的文字');
    await setField('link-href', 'https://example.com/new?x=1');
    dialogButton('确定').click();
    await pending;

    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['image:assets/a.png'] }] });
    expect(imageInfo(editor)).toEqual([{ src: 'assets/a.png', marks: ['link'], href: 'https://example.com/new?x=1' }]);
    expect(mounted.session.getCurrentMarkdown()).toBe('[![图](assets/a.png)](https://example.com/new?x=1)\n');
    expect(mounted.session.getCurrentMarkdown()).not.toContain('不应替换图片的文字');
    expect(editor.view.dom.querySelector('a')?.getAttribute('href')).toBe('https://example.com/new?x=1');
    expect(editor.view.dom.querySelector('a img[src]')).not.toBeNull();
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('无链接图片只添加链接标记，弹窗文字字段不会替换图片', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '![图](assets/a.png)\n');
    selectImage(editor);
    const pending = startOpenLinkModal();
    await waitForLinkDialog();

    expect(dialogInput('link-href').value).toBe('');
    expect(dialogInput('link-text').value).toBe('');
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('超链接');
    await setField('link-text', '替换文字');
    await setField('link-href', 'https://example.com/pic');
    dialogButton('确定').click();
    await pending;

    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['image:assets/a.png'] }] });
    expect(imageInfo(editor)).toEqual([{ src: 'assets/a.png', marks: ['link'], href: 'https://example.com/pic' }]);
    expect(mounted.session.getCurrentMarkdown()).toBe('[![图](assets/a.png)](https://example.com/pic)\n');
    expect(editor.view.dom.querySelector('a img[src]')).not.toBeNull();
    expect(editor.view.dom.querySelector('a')?.textContent).toBe('');
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('移除链接只去掉图片上的 link 标记，图片节点保留', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '[![图](assets/a.png)](https://example.org)\n');
    selectImage(editor);
    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('移除链接');
    dialogButton('移除链接').click();
    await pending;

    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['image:assets/a.png'] }] });
    expect(imageInfo(editor)).toEqual([{ src: 'assets/a.png', marks: [], href: null }]);
    expect(mounted.session.getCurrentMarkdown()).toBe('![图](assets/a.png)\n');
    expect(editor.view.dom.querySelector('a')).toBeNull();
    expect(editor.view.dom.querySelector('img[src]')).not.toBeNull();
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('不安全的地址仍被拒绝，图片与原有链接保持不变', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '[![图](assets/a.png)](https://example.org)\n');
    selectImage(editor);
    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    await setField('link-href', 'mailto:');
    dialogButton('确定').click();
    await pending;

    expect(toast).toHaveBeenCalledWith('无法添加此链接：仅支持 http、https、mailto 或相对地址', 'error');
    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['image:assets/a.png'] }] });
    expect(imageInfo(editor)).toEqual([{ src: 'assets/a.png', marks: ['link'], href: 'https://example.org' }]);
    expect(mounted.session.getCurrentMarkdown()).toBe('[![图](assets/a.png)](https://example.org)\n');
  });

  it('打开链接沿用图片自己的地址，不修改文档', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '[![图](assets/a.png)](https://example.org)\n');
    selectImage(editor);
    const openLink = vi.spyOn(mounted, 'openLink').mockResolvedValue(undefined);
    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    dialogButton('打开链接').click();
    await pending;

    expect(openLink).toHaveBeenCalledWith('https://example.org');
    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['image:assets/a.png'] }] });
    expect(imageInfo(editor)).toEqual([{ src: 'assets/a.png', marks: ['link'], href: 'https://example.org' }]);
    expect(mounted.session.getCurrentMarkdown()).toBe('[![图](assets/a.png)](https://example.org)\n');
  });

  it('非图片选区的文字链接仍按原逻辑只改地址', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '[链接](https://example.org)\n');
    // Select the two visible characters ("链接").
    editor.commands.setTextSelection({ from: 1, to: 3 });
    const pending = startOpenLinkModal();
    await waitForLinkDialog();

    expect(dialogInput('link-text').value).toBe('链接');
    expect(dialogInput('link-href').value).toBe('https://example.org');
    await setField('link-href', 'https://example.com/text');
    dialogButton('确定').click();
    await pending;

    expect(mounted.session.getCurrentMarkdown()).toBe('[链接](https://example.com/text)\n');
    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['链接'] }] });
  });

  it('Ctrl+A（AllSelection）只覆盖单张图片时只添加图片链接，不替换为网址文字', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '![图](assets/a.png)\n');
    selectAll(editor);
    const pending = startOpenLinkModal();
    await waitForLinkDialog();

    expect(dialogInput('link-href').value).toBe('');
    expect(dialogInput('link-text').value).toBe('');
    await setField('link-text', '不应出现的网址文字');
    await setField('link-href', 'https://example.com/pic');
    dialogButton('确定').click();
    await pending;

    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['image:assets/a.png'] }] });
    expect(imageInfo(editor)).toEqual([{ src: 'assets/a.png', marks: ['link'], href: 'https://example.com/pic' }]);
    expect(mounted.session.getCurrentMarkdown()).toBe('[![图](assets/a.png)](https://example.com/pic)\n');
    expect(mounted.session.getCurrentMarkdown()).not.toContain('不应出现的网址文字');
    expect(mounted.session.getCurrentMarkdown()).not.toContain('[https://example.com/pic]');
    expect(editor.view.dom.querySelector('a img[src]')).not.toBeNull();
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('TextSelection {from:1,to:2} 只覆盖图片时只添加图片链接，不替换图片', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '![图](assets/a.png)\n');
    selectTextRange(editor, 1, 2);
    const pending = startOpenLinkModal();
    await waitForLinkDialog();

    expect(dialogInput('link-href').value).toBe('');
    expect(dialogInput('link-text').value).toBe('');
    await setField('link-text', '替换文字');
    await setField('link-href', 'https://example.com/text-selection');
    dialogButton('确定').click();
    await pending;

    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['image:assets/a.png'] }] });
    expect(imageInfo(editor)).toEqual([{
      src: 'assets/a.png', marks: ['link'], href: 'https://example.com/text-selection',
    }]);
    expect(mounted.session.getCurrentMarkdown()).toBe('[![图](assets/a.png)](https://example.com/text-selection)\n');
    expect(mounted.session.getCurrentMarkdown()).not.toContain('替换文字');
    expect(editor.view.dom.querySelector('a img[src]')).not.toBeNull();
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it.each([
    ['AllSelection（Ctrl+A）', selectAll],
    ['TextSelection {from:1,to:2}', (editor: Editor) => selectTextRange(editor, 1, 2)],
  ])('%s 覆盖带链接图片时只改地址，图片与新链接都保留', async (_name, applySelection) => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '[![图](assets/a.png)](https://example.org)\n');
    applySelection(editor);
    const pending = startOpenLinkModal();
    await waitForLinkDialog();

    expect(dialogInput('link-href').value).toBe('https://example.org');
    expect(dialogInput('link-text').value).toBe('');
    await setField('link-href', 'https://example.com/updated');
    dialogButton('确定').click();
    await pending;

    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['image:assets/a.png'] }] });
    expect(imageInfo(editor)).toEqual([{ src: 'assets/a.png', marks: ['link'], href: 'https://example.com/updated' }]);
    expect(mounted.session.getCurrentMarkdown()).toBe('[![图](assets/a.png)](https://example.com/updated)\n');
    expect(editor.view.dom.querySelector('a')?.getAttribute('href')).toBe('https://example.com/updated');
    expect(editor.view.dom.querySelector('a img[src]')).not.toBeNull();
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('AllSelection 覆盖带链接图片时移除链接只去掉标记，图片保留', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '[![图](assets/a.png)](https://example.org)\n');
    selectAll(editor);
    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    dialogButton('移除链接').click();
    await pending;

    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['image:assets/a.png'] }] });
    expect(imageInfo(editor)).toEqual([{ src: 'assets/a.png', marks: [], href: null }]);
    expect(mounted.session.getCurrentMarkdown()).toBe('![图](assets/a.png)\n');
    expect(editor.view.dom.querySelector('img[src]')).not.toBeNull();
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  const mixedSelections: Array<[string, (editor: Editor) => void]> = [
    ['TextSelection', editor => selectTextRange(editor, 1, editor.state.doc.content.size - 1)],
    ['AllSelection（Ctrl+A）', selectAll],
  ];

  it.each(mixedSelections)('%s 混选文字与图片且文字未改：走 setLink 保留文字和图片', async (_name, applySelection) => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    const markdown = '前 ![图](assets/a.png) 后\n';
    setContent(editor, markdown);
    applySelection(editor);
    const pending = startOpenLinkModal();
    await waitForLinkDialog();

    const initialText = dialogInput('link-text').value;
    expect(initialText).toContain('前');
    expect(initialText).toContain('后');
    await setField('link-href', 'https://example.com/mixed');
    dialogButton('确定').click();
    await pending;

    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['前 ', 'image:assets/a.png', ' 后'] }] });
    expect(imageInfo(editor)).toEqual([{ src: 'assets/a.png', marks: ['link'], href: 'https://example.com/mixed' }]);
    const paragraph = editor.state.doc.firstChild!;
    const inline: Array<{ kind: string; marks: string[] }> = [];
    paragraph.forEach(child => {
      inline.push({ kind: child.isText ? child.text ?? '' : child.type.name, marks: child.marks.map(mark => mark.type.name) });
    });
    expect(inline).toEqual([
      { kind: '前 ', marks: ['link'] },
      { kind: 'image', marks: ['link'] },
      { kind: ' 后', marks: ['link'] },
    ]);
    const saved = mounted.session.getCurrentMarkdown();
    expect(saved).toContain('![图](assets/a.png)');
    expect(saved).not.toContain('[https://example.com/mixed]');
    expect(saved).toMatch(/\]\(https:\/\/example\.com\/mixed\)\s*$/);
    expect(editor.view.dom.querySelector('img[src]')).not.toBeNull();
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it.each(mixedSelections)('%s 混选文字与图片且文字被改：拒绝替换并提示 info，文档不变', async (_name, applySelection) => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    const markdown = '前 ![图](assets/a.png) 后\n';
    setContent(editor, markdown);
    applySelection(editor);
    const before = editor.state.doc.toJSON();
    const pending = startOpenLinkModal();
    await waitForLinkDialog();

    await setField('link-text', '新的链接文字');
    await setField('link-href', 'https://example.com/changed');
    dialogButton('确定').click();
    await pending;

    expect(toast).toHaveBeenCalledWith('选区包含图片，无法替换为链接文字', 'info');
    expect(toast).not.toHaveBeenCalledWith(expect.stringContaining('无法添加此链接'), 'error');
    expect(editor.state.doc.toJSON()).toEqual(before);
    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['前 ', 'image:assets/a.png', ' 后'] }] });
    expect(imageInfo(editor)).toEqual([{ src: 'assets/a.png', marks: [], href: null }]);
    expect(mounted.session.getCurrentMarkdown()).toBe(markdown);
    expect(mounted.session.getCurrentMarkdown()).not.toContain('新的链接文字');
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('连续两次打开链接弹窗修改同一张带链接图片：两次都只更新地址', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '[![图](assets/a.png)](https://example.org)\n');
    selectImage(editor);

    const first = startOpenLinkModal();
    await waitForLinkDialog();
    expect(dialogInput('link-href').value).toBe('https://example.org');
    expect(dialogInput('link-text').value).toBe('');
    await setField('link-href', 'https://example.com/first');
    dialogButton('确定').click();
    await first;
    expect(imageInfo(editor)).toEqual([{ src: 'assets/a.png', marks: ['link'], href: 'https://example.com/first' }]);
    expect(mounted.session.getCurrentMarkdown()).toBe('[![图](assets/a.png)](https://example.com/first)\n');

    const second = startOpenLinkModal();
    await waitForLinkDialog();
    expect(dialogInput('link-href').value).toBe('https://example.com/first');
    expect(dialogInput('link-text').value).toBe('');
    await setField('link-href', 'https://example.com/second');
    dialogButton('确定').click();
    await second;

    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['image:assets/a.png'] }] });
    expect(imageInfo(editor)).toEqual([{ src: 'assets/a.png', marks: ['link'], href: 'https://example.com/second' }]);
    expect(mounted.session.getCurrentMarkdown()).toBe('[![图](assets/a.png)](https://example.com/second)\n');
    expect(() => editor.state.doc.check()).not.toThrow();
  });
});

describe('多图选区的链接弹窗', () => {
  const twoLinkedImages = '[![甲](a.png)](https://first.example) [![乙](b.png)](https://second.example)\n';

  it('空格分隔的两张带链接图片 Ctrl+A：预填第一张的链接，可改址且两张图片与空格都保留', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, twoLinkedImages);
    selectAll(editor);
    const pending = startOpenLinkModal();
    await waitForLinkDialog();

    expect(dialogInput('link-href').value).toBe('https://first.example');
    expect(dialogInput('link-text').value).toBe('');
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('编辑链接');
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('移除链接');
    await setField('link-href', 'https://new.example');
    dialogButton('确定').click();
    await pending;

    expect(toast).not.toHaveBeenCalledWith('选区包含图片，无法替换为链接文字', 'info');
    expect(shape(editor.state.doc)).toEqual({
      doc: [{ paragraph: ['image:a.png', ' ', 'image:b.png'] }],
    });
    expect(imageInfo(editor)).toEqual([
      { src: 'a.png', marks: ['link'], href: 'https://new.example' },
      { src: 'b.png', marks: ['link'], href: 'https://new.example' },
    ]);
    expect(mounted.session.getCurrentMarkdown()).toBe(
      '[![甲](a.png)](https://new.example) [![乙](b.png)](https://new.example)\n',
    );
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('空格分隔的两张带链接图片 Ctrl+A：移除链接后两张图片都保留且不再带链接', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, twoLinkedImages);
    selectAll(editor);
    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('移除链接');
    dialogButton('移除链接').click();
    await pending;

    expect(shape(editor.state.doc)).toEqual({
      doc: [{ paragraph: ['image:a.png', ' ', 'image:b.png'] }],
    });
    expect(imageInfo(editor)).toEqual([
      { src: 'a.png', marks: [], href: null },
      { src: 'b.png', marks: [], href: null },
    ]);
    expect(mounted.session.getCurrentMarkdown()).toBe('![甲](a.png) ![乙](b.png)\n');
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it.each([
    ['软换行空白文本', { type: 'text', text: '\n' }],
    ['硬换行', { type: 'hardBreak' }],
  ])('%s分隔的两张带链接图片按纯图片选区处理，改址不丢分隔也不丢图片', async (_name, separator) => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setGeneratedDoc(editor, {
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [
          { type: 'image', attrs: { src: 'a.png', alt: '甲' }, marks: [{ type: 'link', attrs: { href: 'https://first.example' } }] },
          separator,
          { type: 'image', attrs: { src: 'b.png', alt: '乙' }, marks: [{ type: 'link', attrs: { href: 'https://second.example' } }] },
        ],
      }],
    });
    selectAll(editor);
    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    expect(dialogInput('link-href').value).toBe('https://first.example');
    await setField('link-href', 'https://changed.example');
    dialogButton('确定').click();
    await pending;

    expect(toast).not.toHaveBeenCalledWith('选区包含图片，无法替换为链接文字', 'info');
    expect(shape(editor.state.doc)).toEqual({
      doc: [{ paragraph: ['image:a.png', separator.type === 'hardBreak' ? 'hardBreak' : '\n', 'image:b.png'] }],
    });
    expect(imageInfo(editor)).toEqual([
      { src: 'a.png', marks: ['link'], href: 'https://changed.example' },
      { src: 'b.png', marks: ['link'], href: 'https://changed.example' },
    ]);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('跨段的两张带链接图片 Ctrl+A：按纯图片选区处理并更新两张图片的链接', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '[![甲](a.png)](https://first.example)\n\n[![乙](b.png)](https://second.example)\n');
    selectAll(editor);
    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    expect(dialogInput('link-href').value).toBe('https://first.example');
    await setField('link-href', 'https://changed.example');
    dialogButton('确定').click();
    await pending;

    expect(toast).not.toHaveBeenCalledWith('选区包含图片，无法替换为链接文字', 'info');
    expect(shape(editor.state.doc)).toEqual({
      doc: [{ paragraph: ['image:a.png'] }, { paragraph: ['image:b.png'] }],
    });
    expect(imageInfo(editor)).toEqual([
      { src: 'a.png', marks: ['link'], href: 'https://changed.example' },
      { src: 'b.png', marks: ['link'], href: 'https://changed.example' },
    ]);
    expect(mounted.session.getCurrentMarkdown()).toBe(
      '[![甲](a.png)](https://changed.example)\n\n[![乙](b.png)](https://changed.example)\n',
    );
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('部分有链接部分没有：第一张有链接时预填第一张，改址后两张都带新链接', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '[![甲](a.png)](https://first.example) ![乙](b.png)\n');
    selectAll(editor);
    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    expect(dialogInput('link-href').value).toBe('https://first.example');
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('移除链接');
    await setField('link-href', 'https://new.example');
    dialogButton('确定').click();
    await pending;

    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['image:a.png', ' ', 'image:b.png'] }] });
    expect(imageInfo(editor)).toEqual([
      { src: 'a.png', marks: ['link'], href: 'https://new.example' },
      { src: 'b.png', marks: ['link'], href: 'https://new.example' },
    ]);
    expect(mounted.session.getCurrentMarkdown()).toBe(
      '[![甲](a.png)](https://new.example) [![乙](b.png)](https://new.example)\n',
    );
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('部分有链接部分没有：第一张无链接时不预填第二张的链接，确定后两张都带新链接', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '![甲](a.png) [![乙](b.png)](https://second.example)\n');
    selectAll(editor);
    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    expect(dialogInput('link-href').value).toBe('');
    expect(document.querySelector('[role="dialog"]')?.textContent).not.toContain('移除链接');
    await setField('link-href', 'https://new.example');
    dialogButton('确定').click();
    await pending;

    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['image:a.png', ' ', 'image:b.png'] }] });
    expect(imageInfo(editor)).toEqual([
      { src: 'a.png', marks: ['link'], href: 'https://new.example' },
      { src: 'b.png', marks: ['link'], href: 'https://new.example' },
    ]);
    expect(mounted.session.getCurrentMarkdown()).toBe(
      '[![甲](a.png)](https://new.example) [![乙](b.png)](https://new.example)\n',
    );
    expect(() => editor.state.doc.check()).not.toThrow();
  });
});

describe('混选链接弹窗的 textEdited 判定', () => {
  const rejectMessage = '选区包含图片，无法替换为链接文字';

  function inlineChildren(editor: Editor): Array<{ kind: string; marks: string[]; hrefs: Array<string | null> }> {
    const result: Array<{ kind: string; marks: string[]; hrefs: Array<string | null> }> = [];
    editor.state.doc.firstChild?.forEach(child => {
      result.push({
        kind: child.isText ? child.text ?? '' : child.type.name,
        marks: child.marks.map(mark => mark.type.name),
        hrefs: child.marks.map(mark => mark.type.name === 'link' ? String(mark.attrs.href) : null),
      });
    });
    return result;
  }

  it('图片在段首：只填地址不改文字，混选走 setLink 不拒绝且内容全部保留', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '![图](assets/a.png) 后\n');
    selectTextRange(editor, 1, editor.state.doc.content.size - 1);
    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    expect(dialogInput('link-text').value).toContain('后');
    await setField('link-href', 'https://example.com/first-image');
    dialogButton('确定').click();
    await pending;

    expect(toast).not.toHaveBeenCalledWith(rejectMessage, 'info');
    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['image:assets/a.png', ' 后'] }] });
    expect(inlineChildren(editor)).toEqual([
      { kind: 'image', marks: ['link'], hrefs: ['https://example.com/first-image'] },
      { kind: ' 后', marks: ['link'], hrefs: ['https://example.com/first-image'] },
    ]);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('图片在段尾：只填地址不改文字，混选走 setLink 不拒绝且内容全部保留', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '前 ![图](assets/a.png)\n');
    selectTextRange(editor, 1, editor.state.doc.content.size - 1);
    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    expect(dialogInput('link-text').value).toContain('前');
    await setField('link-href', 'https://example.com/last-image');
    dialogButton('确定').click();
    await pending;

    expect(toast).not.toHaveBeenCalledWith(rejectMessage, 'info');
    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['前 ', 'image:assets/a.png'] }] });
    expect(inlineChildren(editor)).toEqual([
      { kind: '前 ', marks: ['link'], hrefs: ['https://example.com/last-image'] },
      { kind: 'image', marks: ['link'], hrefs: ['https://example.com/last-image'] },
    ]);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('选区首尾带空白：弹窗 trim 了显示文字但原始输入未改，不判为已编辑', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setGeneratedDoc(editor, {
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [
          { type: 'text', text: '  前 ' },
          { type: 'image', attrs: { src: 'assets/a.png', alt: '图' } },
          { type: 'text', text: ' 后  ' },
        ],
      }],
    });
    const size = editor.state.doc.content.size;
    selectTextRange(editor, 1, size - 1);
    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    expect(dialogInput('link-text').value.startsWith(' ')).toBe(true);
    expect(dialogInput('link-text').value.endsWith(' ')).toBe(true);
    await setField('link-href', 'https://example.com/whitespace');
    dialogButton('确定').click();
    await pending;

    expect(toast).not.toHaveBeenCalledWith(rejectMessage, 'info');
    expect(shape(editor.state.doc)).toEqual({
      doc: [{ paragraph: ['  前 ', 'image:assets/a.png', ' 后  '] }],
    });
    expect(inlineChildren(editor)).toEqual([
      { kind: '  前 ', marks: ['link'], hrefs: ['https://example.com/whitespace'] },
      { kind: 'image', marks: ['link'], hrefs: ['https://example.com/whitespace'] },
      { kind: ' 后  ', marks: ['link'], hrefs: ['https://example.com/whitespace'] },
    ]);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('已有链接的混选：只改地址不编辑文字时更新整段链接并保留图片和文字', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '[![甲](a.png) 乙](https://old.example)\n');
    selectTextRange(editor, 1, editor.state.doc.content.size - 1);
    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    expect(dialogInput('link-href').value).toBe('https://old.example');
    expect(dialogInput('link-text').value).toContain('乙');
    await setField('link-href', 'https://new.example');
    dialogButton('确定').click();
    await pending;

    expect(toast).not.toHaveBeenCalledWith(rejectMessage, 'info');
    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['image:a.png', ' 乙'] }] });
    expect(imageInfo(editor)).toEqual([{ src: 'a.png', marks: ['link'], href: 'https://new.example' }]);
    expect(inlineChildren(editor)).toEqual([
      { kind: 'image', marks: ['link'], hrefs: ['https://new.example'] },
      { kind: ' 乙', marks: ['link'], hrefs: ['https://new.example'] },
    ]);
    // Image and text marks serialize as adjacent links with the same href.
    expect(mounted.session.getCurrentMarkdown()).toBe(
      '[![甲](a.png)](https://new.example) [乙](https://new.example)\n',
    );
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('图片在段首且真正改了文字：拒绝替换并提示 info，文档不变', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    const markdown = '![图](assets/a.png) 后\n';
    setContent(editor, markdown);
    selectTextRange(editor, 1, editor.state.doc.content.size - 1);
    const before = editor.state.doc.toJSON();
    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    await setField('link-text', '新文字');
    await setField('link-href', 'https://example.com/rejected');
    dialogButton('确定').click();
    await pending;

    expect(toast).toHaveBeenCalledWith(rejectMessage, 'info');
    expect(editor.state.doc.toJSON()).toEqual(before);
    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['image:assets/a.png', ' 后'] }] });
    expect(imageInfo(editor)).toEqual([{ src: 'assets/a.png', marks: [], href: null }]);
    expect(mounted.session.getCurrentMarkdown()).toBe(markdown);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  async function openWithInjectedDialog(
    mounted: AppRecord,
    respond: (options: Record<string, any>) => unknown,
  ): Promise<ReturnType<typeof vi.fn>> {
    const openLinkDialog = vi.fn((_host: unknown, options: Record<string, any>) => Promise.resolve(respond(options)));
    vi.spyOn(mounted, 'dialogsOrNotify').mockResolvedValue({ openLinkDialog });
    await startOpenLinkModal();
    expect(openLinkDialog).toHaveBeenCalledTimes(1);
    return openLinkDialog;
  }

  it('注入结果 textEdited=false：即使返回的 text 与原文不同也按未编辑处理，保留图文', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '前 ![图](assets/a.png) 后\n');
    selectTextRange(editor, 1, editor.state.doc.content.size - 1);
    await openWithInjectedDialog(mounted, () => ({
      action: 'submit',
      values: { text: '完全不同的显示文字', href: 'https://example.com/flag-false', textEdited: false },
    }));

    expect(toast).not.toHaveBeenCalledWith(rejectMessage, 'info');
    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['前 ', 'image:assets/a.png', ' 后'] }] });
    expect(imageInfo(editor)).toEqual([{ src: 'assets/a.png', marks: ['link'], href: 'https://example.com/flag-false' }]);
  });

  it('注入结果 textEdited=true：即使返回的 text 恰好等于原文也拒绝替换', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '前 ![图](assets/a.png) 后\n');
    selectTextRange(editor, 1, editor.state.doc.content.size - 1);
    const before = editor.state.doc.toJSON();
    await openWithInjectedDialog(mounted, options => ({
      action: 'submit',
      values: { text: options.initialText, href: 'https://example.com/flag-true', textEdited: true },
    }));

    expect(toast).toHaveBeenCalledWith(rejectMessage, 'info');
    expect(editor.state.doc.toJSON()).toEqual(before);
    expect(imageInfo(editor)).toEqual([{ src: 'assets/a.png', marks: [], href: null }]);
  });

  it('缺少 textEdited 的旧结果兼容回退：文字与原文不同时仍拒绝', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '前 ![图](assets/a.png) 后\n');
    selectTextRange(editor, 1, editor.state.doc.content.size - 1);
    const before = editor.state.doc.toJSON();
    await openWithInjectedDialog(mounted, () => ({
      action: 'submit',
      values: { text: '新的链接文字', href: 'https://example.com/legacy-changed' },
    }));

    expect(toast).toHaveBeenCalledWith(rejectMessage, 'info');
    expect(editor.state.doc.toJSON()).toEqual(before);
    expect(imageInfo(editor)).toEqual([{ src: 'assets/a.png', marks: [], href: null }]);
  });

  it('缺少 textEdited 的旧结果兼容回退：文字与原文相同时仍按未编辑走 setLink', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '前 ![图](assets/a.png) 后\n');
    selectTextRange(editor, 1, editor.state.doc.content.size - 1);
    await openWithInjectedDialog(mounted, options => ({
      action: 'submit',
      values: { text: options.initialText, href: 'https://example.com/legacy-same' },
    }));

    expect(toast).not.toHaveBeenCalledWith(rejectMessage, 'info');
    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['前 ', 'image:assets/a.png', ' 后'] }] });
    expect(imageInfo(editor)).toEqual([{ src: 'assets/a.png', marks: ['link'], href: 'https://example.com/legacy-same' }]);
  });
});

describe('链接弹窗按最终编辑范围处理图片', () => {
  const oldHref = 'https://old.example';
  const newHref = 'https://new.example';

  function pressEditorKey(editor: Editor, key: string): void {
    // ProseMirror's arrow bindings live in the view's keyCode-based capture handler.
    const keyCode = key === 'ArrowRight' ? 39 : key === 'ArrowLeft' ? 37 : 0;
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    if (keyCode) {
      Object.defineProperty(event, 'keyCode', { value: keyCode });
      Object.defineProperty(event, 'which', { value: keyCode });
    }
    editor.view.dom.dispatchEvent(event);
  }

  function reopenedImages(markdown: string): Array<{ src: string; alt: string; marks: string[]; href: string | null }> {
    const reopened = new Editor({
      element: document.createElement('div'),
      extensions: createEditorExtensions(),
      content: markdown,
      contentType: 'markdown',
    });
    try {
      const images: Array<{ src: string; alt: string; marks: string[]; href: string | null }> = [];
      reopened.state.doc.descendants(node => {
        if (node.type.name !== 'image') return;
        const link = node.marks.find(mark => mark.type.name === 'link');
        images.push({
          src: String(node.attrs.src), alt: String(node.attrs.alt),
          marks: node.marks.map(mark => mark.type.name), href: link ? String(link.attrs.href) : null,
        });
      });
      return images;
    } finally {
      reopened.destroy();
    }
  }

  function inlineDetails(editor: Editor): Array<{ kind: string; href: string | null }> {
    const result: Array<{ kind: string; href: string | null }> = [];
    editor.state.doc.descendants(node => {
      if (!node.isInline) return;
      const link = node.marks.find(mark => mark.type.name === 'link');
      result.push({
        kind: node.isText ? node.text ?? '' : node.type.name,
        href: link ? String(link.attrs.href) : null,
      });
    });
    return result;
  }

  it.each([
    ['右方向键', 'ArrowRight'],
    ['左方向键', 'ArrowLeft'],
  ])('单击链接图片后按%s打开弹窗只改地址：图片与链接都保留，保存重开一致', async (_directionName, key) => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, `[![图](assets/a.png)](${oldHref})\n`);
    selectImage(editor);
    pressEditorKey(editor, key);
    expect(editor.state.selection.empty).toBe(true);

    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    expect(dialogInput('link-href').value).toBe(oldHref);
    expect(dialogInput('link-text').value).toBe('');
    await setField('link-href', newHref);
    dialogButton('确定').click();
    await pending;

    expect(toast).not.toHaveBeenCalledWith('选区包含图片，无法替换为链接文字', 'info');
    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['image:assets/a.png'] }] });
    expect(imageInfo(editor)).toEqual([{ src: 'assets/a.png', marks: ['link'], href: newHref }]);
    const saved = mounted.session.getCurrentMarkdown();
    expect(saved).toBe(`[![图](assets/a.png)](${newHref})\n`);
    expect(reopenedImages(saved)).toEqual([{ src: 'assets/a.png', alt: '图', marks: ['link'], href: newHref }]);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('在链接图片后继续输入文字，再打开弹窗只改地址：图片和后续文字都保留并更新链接', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, `[![图](assets/a.png)](${oldHref})\n`);
    selectImage(editor);
    pressEditorKey(editor, 'ArrowRight');
    editor.view.dispatch(editor.state.tr.insertText('后续'));
    expect(editor.state.doc.textContent).toBe('后续');
    expect(inlineDetails(editor)).toEqual([
      { kind: 'image', href: oldHref },
      { kind: '后续', href: oldHref },
    ]);

    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    expect(dialogInput('link-href').value).toBe(oldHref);
    expect(dialogInput('link-text').value).toContain('后续');
    await setField('link-href', newHref);
    dialogButton('确定').click();
    await pending;

    expect(toast).not.toHaveBeenCalledWith('选区包含图片，无法替换为链接文字', 'info');
    expect(inlineDetails(editor)).toEqual([
      { kind: 'image', href: newHref },
      { kind: '后续', href: newHref },
    ]);
    expect(imageInfo(editor)).toEqual([{ src: 'assets/a.png', marks: ['link'], href: newHref }]);
    const saved = mounted.session.getCurrentMarkdown();
    expect(saved).toContain('![图](assets/a.png)');
    expect(saved).toContain(newHref);
    expect(saved).toContain('后续');
    expect(saved).not.toContain(oldHref);
    expect(reopenedImages(saved)).toEqual([{ src: 'assets/a.png', alt: '图', marks: ['link'], href: newHref }]);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('图文同一活动链接且光标在图片与文字之间：修改显示文字被拒绝并提示，文档不变', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    const markdown = `[![图](assets/a.png) 乙](${oldHref})\n`;
    setContent(editor, markdown);
    const savedBefore = mounted.session.getCurrentMarkdown();
    selectImage(editor);
    pressEditorKey(editor, 'ArrowRight');
    expect(editor.state.selection.empty).toBe(true);
    const before = editor.state.doc.toJSON();

    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    expect(dialogInput('link-href').value).toBe(oldHref);
    expect(dialogInput('link-text').value).toContain('乙');
    await setField('link-text', '新的链接文字');
    await setField('link-href', newHref);
    dialogButton('确定').click();
    await pending;

    expect(toast).toHaveBeenCalledWith('选区包含图片，无法替换为链接文字', 'info');
    expect(editor.state.doc.toJSON()).toEqual(before);
    expect(imageInfo(editor)).toEqual([{ src: 'assets/a.png', marks: ['link'], href: oldHref }]);
    expect(mounted.session.getCurrentMarkdown()).toBe(savedBefore);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it.each([
    ['文字在前', `[T](${oldHref})[![图](assets/a.png)](${oldHref})\n`, 1, 2, 3],
    ['图片在前', `[![图](assets/a.png)](${oldHref})[T](${oldHref})\n`, 2, 3, 1],
  ])('%s：只选中文字修改地址，只更新文字链接，相邻图片保持原链接与内容', async (_order, markdown, textFrom, textTo, imagePos) => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, markdown);
    expect(imageInfo(editor)).toEqual([{ src: 'assets/a.png', marks: ['link'], href: oldHref }]);
    selectTextRange(editor, textFrom, textTo);

    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    expect(dialogInput('link-href').value).toBe(oldHref);
    await setField('link-href', newHref);
    dialogButton('确定').click();
    await pending;

    expect(toast).not.toHaveBeenCalledWith('选区包含图片，无法替换为链接文字', 'info');
    expect(inlineDetails(editor)).toEqual([
      imagePos === 1
        ? { kind: 'image', href: oldHref }
        : { kind: 'T', href: newHref },
      imagePos === 1
        ? { kind: 'T', href: newHref }
        : { kind: 'image', href: oldHref },
    ]);
    expect(imageInfo(editor)).toEqual([{ src: 'assets/a.png', marks: ['link'], href: oldHref }]);
    const saved = mounted.session.getCurrentMarkdown();
    expect(saved).toBe(imagePos === 1
      ? `[![图](assets/a.png)](${oldHref})[T](${newHref})\n`
      : `[T](${newHref})[![图](assets/a.png)](${oldHref})\n`);
    expect(reopenedImages(saved)).toEqual([{ src: 'assets/a.png', alt: '图', marks: ['link'], href: oldHref }]);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('从文字链接开始扩选到后面的普通图片：只改地址会覆盖完整选区，保存重开图片与标记完整', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, `[开始](${oldHref}) 中间 ![图](assets/a.png) 结尾\n`);
    selectTextRange(editor, 1, editor.state.doc.content.size - 1);

    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    expect(dialogInput('link-href').value).toBe(oldHref);
    await setField('link-href', newHref);
    dialogButton('确定').click();
    await pending;

    expect(toast).not.toHaveBeenCalledWith('选区包含图片，无法替换为链接文字', 'info');
    expect(inlineDetails(editor)).toEqual([
      { kind: '开始 中间 ', href: newHref },
      { kind: 'image', href: newHref },
      { kind: ' 结尾', href: newHref },
    ]);
    expect(imageInfo(editor)).toEqual([{ src: 'assets/a.png', marks: ['link'], href: newHref }]);
    const saved = mounted.session.getCurrentMarkdown();
    expect(saved).toContain('开始');
    expect(saved).toContain('中间');
    expect(saved).toContain('结尾');
    expect(saved).not.toContain(oldHref);
    expect(reopenedImages(saved)).toEqual([{ src: 'assets/a.png', alt: '图', marks: ['link'], href: newHref }]);
    const reopened = new Editor({
      element: document.createElement('div'),
      extensions: createEditorExtensions(),
      content: saved,
      contentType: 'markdown',
    });
    try {
      const links = inlineDetails(reopened);
      // Markdown cannot keep leading/trailing label spaces inside a link, so
      // reopened layout spaces are plain text; every visible character and the
      // image still carry the updated link.
      expect(links.filter(item => item.kind !== 'image' && item.kind.trim() !== '').map(item => item.href)).toEqual([
        newHref, newHref,
      ]);
      expect(links.filter(item => item.kind === 'image')).toEqual([{ kind: 'image', href: newHref }]);
    } finally {
      reopened.destroy();
    }
    expect(() => editor.state.doc.check()).not.toThrow();
  });
});

describe('链接弹窗等待期间文档被另存更新', () => {
  const staleMessage = '文档已更新，请重新选择内容后编辑链接';

  async function openWhileDelayedSaveRewritesImagePath(
    initialMarkdown: string,
  ): Promise<{ mounted: AppRecord; editor: Editor; pending: Promise<void> }> {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    const sourcePath = '/old/原稿.md';
    const targetPath = '/new/副本.md';
    const tab = mounted.workspace.active;
    expect(tab).toBeTruthy();
    Object.assign(tab, {
      path: sourcePath, title: '原稿.md', baselineMarkdown: initialMarkdown,
      diskFingerprint: 'original', isDirty: false, forceDirty: false,
    });
    Object.assign(mounted.state, {
      path: sourcePath, title: '原稿.md', diskFingerprint: 'original', isDirty: false,
    });
    setContent(editor, initialMarkdown);
    vi.spyOn(desktop, 'pickSaveFile').mockResolvedValue(targetPath);
    vi.spyOn(desktop, 'fileStamp').mockResolvedValue({
      path: targetPath, exists: false, size: null, fingerprint: null, modifiedMs: null,
    });
    const internals = (window as unknown as {
      __TAURI_INTERNALS__: { invoke: ReturnType<typeof vi.fn> };
    }).__TAURI_INTERNALS__;
    let resolveWrite!: (value: unknown) => void;
    const delayedWrite = new Promise(resolve => { resolveWrite = resolve; });
    internals.invoke.mockImplementation((command: string) =>
      command === 'write_markdown_with_images_checked' ? delayedWrite : Promise.resolve(undefined));
    selectImage(editor);

    const saving = mounted.saves.saveActive(true);
    const copyButton = await vi.waitFor(() => {
      const found = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'))
        .find(button => button.textContent === '连同图片另存');
      expect(found).toBeInstanceOf(HTMLButtonElement);
      return found!;
    });
    copyButton.click();
    await vi.waitFor(() => {
      expect(internals.invoke.mock.calls.some(call => call[0] === 'write_markdown_with_images_checked')).toBe(true);
    });

    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    resolveWrite({
      outcome: { status: 'written', path: targetPath, fingerprint: 'new' },
      paths: { 'assets/a.png': 'assets/a-1.png' },
    });
    await expect(saving).resolves.toBe(true);
    await vi.waitFor(() => {
      expect(imageInfo(editor)).toEqual([expect.objectContaining({ src: 'assets/a-1.png' })]);
    });
    return { mounted, editor, pending };
  }

  it.each([
    ['修改链接', 'modify', `[![图](assets/a.png)](https://old.example)\n`, true],
    ['移除链接', 'remove', `[![图](assets/a.png)](https://old.example)\n`, true],
    ['添加链接', 'add', '![图](assets/a.png)\n', false],
  ] as const)('另存延迟返回并更新图片路径后确认%s：安全中止，不抛异常、不误改并明确提示', async (_label, action, markdown, linked) => {
    const { mounted, editor, pending } = await openWhileDelayedSaveRewritesImagePath(markdown);
    if (action === 'remove') {
      expect(document.querySelector('[role="dialog"]')?.textContent).toContain('移除链接');
    } else {
      expect(dialogInput('link-href').value).toBe(linked ? 'https://old.example' : '');
      await setField('link-href', 'https://new.example');
    }
    const afterSaveDoc = editor.state.doc;
    if (action === 'remove') dialogButton('移除链接').click();
    else dialogButton('确定').click();
    await expect(pending).resolves.toBeUndefined();

    expect(toast).toHaveBeenCalledWith(staleMessage, 'info', { hold: true });
    expect(editor.state.doc).toBe(afterSaveDoc);
    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['image:assets/a-1.png'] }] });
    expect(imageInfo(editor)).toEqual([{
      src: 'assets/a-1.png',
      marks: linked ? ['link'] : [],
      href: linked ? 'https://old.example' : null,
    }]);
    expect(mounted.session.getCurrentMarkdown()).toBe(
      linked ? '[![图](assets/a-1.png)](https://old.example)\n' : '![图](assets/a-1.png)\n',
    );
    expect(toast).not.toHaveBeenCalledWith(expect.stringContaining('保存失败'), 'error');
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('另存完成导致文档更新后取消弹窗：直接关闭，不提示文档已更新', async () => {
    const { editor, pending } = await openWhileDelayedSaveRewritesImagePath(
      `[![图](assets/a.png)](https://old.example)\n`,
    );
    const afterSaveDoc = editor.state.doc;
    dialogButton('取消').click();
    await expect(pending).resolves.toBeUndefined();

    expect(toast).not.toHaveBeenCalledWith(staleMessage, 'info', { hold: true });
    expect(editor.state.doc).toBe(afterSaveDoc);
    expect(imageInfo(editor)).toEqual([{
      src: 'assets/a-1.png', marks: ['link'], href: 'https://old.example',
    }]);
  });
});

describe('图片段落转换为代码块的应用层提示', () => {
  const message = '包含图片的段落不能转换为代码块';

  it('段落菜单的代码块动作被守卫拒绝时给出 info 提示且不丢图片', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    const markdown = '前 ![图](assets/a.png) 后\n';
    setContent(editor, markdown);
    selectImage(editor);
    toast.mockClear();

    await mounted.handleRichAction('paragraph.codeBlock');

    expect(toast).toHaveBeenCalledWith(message, 'info');
    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['前 ', 'image:assets/a.png', ' 后'] }] });
    expect(mounted.session.getCurrentMarkdown()).toBe(markdown);
    expect(editor.view.dom.querySelector('pre')).toBeNull();
  });

  it('Ctrl+Shift+K 切换代码块被拒绝时给出 info 提示且保留图片', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    const markdown = '![图](assets/a.png)\n';
    setContent(editor, markdown);
    selectImage(editor);
    toast.mockClear();

    const event = new KeyboardEvent('keydown', {
      key: 'K', code: 'KeyK', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true,
    });
    window.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(toast).toHaveBeenCalledWith(message, 'info');
    expect(shape(editor.state.doc)).toEqual({ doc: [{ paragraph: ['image:assets/a.png'] }] });
    expect(mounted.session.getCurrentMarkdown()).toBe(markdown);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('不含图片的普通段落通过菜单切换代码块不弹提示', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '正文\n');
    editor.commands.setTextSelection(1);
    toast.mockClear();

    await mounted.handleRichAction('paragraph.codeBlock');

    expect(toast).not.toHaveBeenCalledWith(message, 'info');
    expect(editor.state.doc.firstChild?.type.name).toBe('codeBlock');
    expect(editor.state.doc.firstChild?.textContent).toBe('正文');
  });

  function selectNonConvertibleBlock(editor: Editor, typeName: string): void {
    let found = -1;
    editor.state.doc.descendants((node, pos) => {
      if (found < 0 && node.type.name === typeName) found = pos;
    });
    expect(found).toBeGreaterThanOrEqual(0);
    const select = () => editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, found)));
    select();
    if (!(editor.state.selection instanceof NodeSelection)) select();
    expect(editor.state.selection).toBeInstanceOf(NodeSelection);
    expect((editor.state.selection as NodeSelection).node.type.name).toBe(typeName);
  }

  const nonConvertibleBlocks: Array<[string, string]> = [
    ['mathBlock', '$$\nx + 1\n$$\n'],
    ['horizontalRule', '---\n'],
  ];

  it.each(nonConvertibleBlocks)('选中无图片的 %s 执行段落菜单代码块动作：不误报图片提示且文档不变', async (typeName, markdown) => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, markdown);
    selectNonConvertibleBlock(editor, typeName);
    const before = editor.state.doc.toJSON();
    toast.mockClear();

    await mounted.handleRichAction('paragraph.codeBlock');

    expect(toast).not.toHaveBeenCalledWith(message, 'info');
    expect(toast).not.toHaveBeenCalled();
    expect(editor.state.doc.toJSON()).toEqual(before);
    expect(editor.state.doc.firstChild?.type.name).toBe(typeName);
  });

  it.each(nonConvertibleBlocks)('选中无图片的 %s 按 Ctrl+Shift+K：不误报图片提示且文档不变', (typeName, markdown) => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, markdown);
    selectNonConvertibleBlock(editor, typeName);
    const before = editor.state.doc.toJSON();
    toast.mockClear();

    const event = new KeyboardEvent('keydown', {
      key: 'K', code: 'KeyK', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true,
    });
    window.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(toast).not.toHaveBeenCalledWith(message, 'info');
    expect(toast).not.toHaveBeenCalled();
    expect(editor.state.doc.toJSON()).toEqual(before);
    expect(editor.state.doc.firstChild?.type.name).toBe(typeName);
  });
});

describe('纯文字链接弹窗保持原有编辑行为', () => {
  function textMarks(editor: Editor): string[][] {
    const result: string[][] = [];
    editor.state.doc.firstChild?.forEach(child => {
      if (child.isText) result.push(child.marks.map(mark => mark.type.name).sort());
    });
    return result;
  }

  async function openLegacyInjected(mounted: AppRecord, values: Record<string, unknown>): Promise<void> {
    const openLinkDialog = vi.fn((_host: unknown, _options: Record<string, any>) =>
      Promise.resolve({ action: 'submit', values }));
    vi.spyOn(mounted, 'dialogsOrNotify').mockResolvedValue({ openLinkDialog });
    await startOpenLinkModal();
    expect(openLinkDialog).toHaveBeenCalledTimes(1);
  }

  it('粗体文字：显示文字末尾追加空格后确定，保留粗体只加链接', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '**粗体文字**\n');
    selectTextRange(editor, 1, editor.state.doc.content.size - 1);
    const pending = startOpenLinkModal();
    await waitForLinkDialog();

    expect(dialogInput('link-text').value).toBe('粗体文字');
    await setField('link-text', '粗体文字 ');
    await setField('link-href', 'https://new.example');
    dialogButton('确定').click();
    await pending;

    expect(mounted.session.getCurrentMarkdown()).toBe('[**粗体文字**](https://new.example)\n');
    expect(textMarks(editor)).toEqual([['bold', 'link']]);
  });

  it('行内代码文字：显示文字开头追加空格后确定，保留代码标记并加上链接', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '`代码文字`\n');
    selectTextRange(editor, 1, editor.state.doc.content.size - 1);
    const pending = startOpenLinkModal();
    await waitForLinkDialog();

    expect(dialogInput('link-text').value).toBe('代码文字');
    await setField('link-text', ' 代码文字');
    await setField('link-href', 'https://new.example');
    dialogButton('确定').click();
    await pending;

    // The dialog trims the surrounding whitespace back to the original text,
    // so the range keeps its code mark and gains the link mark. Code now
    // allows link alongside it, and the saved Markdown nests the code span in
    // the link label.
    expect(mounted.session.getCurrentMarkdown()).toBe('[`代码文字`](https://new.example)\n');
    expect(textMarks(editor)).toEqual([['code', 'link']]);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('已有的粗体链接：显示文字末尾追加空格并只改地址，保留粗体', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '[**粗体链接**](https://old.example)\n');
    selectTextRange(editor, 1, editor.state.doc.content.size - 1);
    const pending = startOpenLinkModal();
    await waitForLinkDialog();

    expect(dialogInput('link-text').value).toBe('粗体链接');
    expect(dialogInput('link-href').value).toBe('https://old.example');
    await setField('link-text', '粗体链接 ');
    await setField('link-href', 'https://new.example');
    dialogButton('确定').click();
    await pending;

    expect(mounted.session.getCurrentMarkdown()).toBe('[**粗体链接**](https://new.example)\n');
    expect(textMarks(editor)).toEqual([['bold', 'link']]);
  });

  it('只选中空白并只填地址：仍按原语义替换成可见的网址链接文字', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '甲  乙\n');
    selectTextRange(editor, 2, 4);
    const pending = startOpenLinkModal();
    await waitForLinkDialog();

    expect(dialogInput('link-text').value).toBe('  ');
    await setField('link-href', 'https://example.com/x');
    dialogButton('确定').click();
    await pending;

    expect(mounted.session.getCurrentMarkdown()).toBe('甲[https://example.com/x](https://example.com/x)乙\n');
  });

  it('只选中空白时缺少 textEdited 的旧结果与真实弹窗结果一致', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '甲  乙\n');
    selectTextRange(editor, 2, 4);
    await openLegacyInjected(mounted, { text: 'https://example.com/x', href: 'https://example.com/x' });

    expect(mounted.session.getCurrentMarkdown()).toBe('甲[https://example.com/x](https://example.com/x)乙\n');
  });
});

describe('链接弹窗的选区边界和确认后的光标', () => {
  const a = 'https://a.example';
  const b = 'https://b.example';
  const image = '[![图](a.png)](' + a + ')';
  const title = '[ABC](' + a + ')';

  async function dialogFor(md: string, from: number, to: number) {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, md + '\n');
    selectTextRange(editor, from, to);
    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    return { mounted, editor, pending };
  }

  it.each([
    ['公式', ' $x$', 6],
    ['脚注', ' [^1]\n\n[^1]: note', 6],
    ['段尾硬换行', '<br>', 5],
    ['段尾多个硬换行', '<br><br><br>', 7],
    ['段落分隔', '\n\nDEF', 6],
  ] as const)('从已有链接扩选到%s，只改地址应保留内容', async (_, suffix, to) => {
    const { mounted, pending } = await dialogFor(title + suffix, 1, to);
    await setField('link-href', b);
    dialogButton('确定').click();
    await pending;
    expect(mounted.session.getCurrentMarkdown()).toBe('[ABC](' + b + ')' + suffix + '\n');
  });

  it('引用式图片与相邻文字都能修改地址，定义和原始标签保持不变', async () => {
    const md = title + ' ![图][i]\n\n[i]: <图 片.png> "标题"';
    const { mounted, editor, pending } = await dialogFor(md, 1, 6);
    await setField('link-href', b);
    dialogButton('确定').click();
    await pending;
    const saved = mounted.session.getCurrentMarkdown();
    expect(saved).toBe(`[ABC](${b}) [![图][i]](${b})\n\n[i]: <图 片.png> "标题"\n`);
    expect(editor.view.dom.querySelector('[data-preserved="reference-image"]')?.closest('a')?.getAttribute('href')).toBe(b);
    const reference = editor.state.doc.nodeAt(5)!;
    setContent(editor, saved);
    // Markdown moves the separator outside the link. Both visible targets
    // and the reference's original attributes must still match.
    expect(editor.state.doc.nodeAt(5)?.eq(reference)).toBe(true);
    expect(editor.state.doc.firstChild?.textContent).toBe('ABC ');
    expect(editor.view.dom.querySelector('a')?.getAttribute('href')).toBe(b);
    expect(mounted.session.getCurrentMarkdown()).toBe(saved);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('只选引用式图片时添加、修改和移除链接均保留图片和定义', async () => {
    const md = '![图][i]\n\n[i]: a.png';
    const { mounted, editor, pending } = await dialogFor(md, 1, 2);
    expect(dialogInput('link-text').value).toBe('');
    await setField('link-text', '忽略这段文字');
    await setField('link-href', a);
    dialogButton('确定').click();
    await pending;
    for (const [from, to] of [[a, b], [b, '']]) {
      const saved = mounted.session.getCurrentMarkdown();
      expect(saved).toBe(`[![图][i]](${from})\n\n[i]: a.png\n`);
      setContent(editor, saved);
      selectTextRange(editor, 1, 2);
      const edit = startOpenLinkModal();
      await waitForLinkDialog();
      expect(dialogInput('link-href').value).toBe(from);
      if (to) await setField('link-href', to);
      dialogButton(to ? '确定' : '移除链接').click();
      await edit;
      expect(() => editor.state.doc.check()).not.toThrow();
    }
    expect(mounted.session.getCurrentMarkdown()).toBe(md + '\n');
    expect(editor.commands.undo()).toBe(true);
    expect(mounted.session.getCurrentMarkdown()).toBe(`[![图][i]](${b})\n\n[i]: a.png\n`);
  });

  it.each([
    ['图片在后', title + image, 2, 3],
    ['图片在前', image + title, 3, 4],
  ] as const)('%s且图文同址，选中部分文字直接确定不会重复文字', async (_, md, from, to) => {
    const { mounted, pending } = await dialogFor(md, from, to);
    dialogButton('确定').click();
    await pending;
    expect(mounted.session.getCurrentMarkdown()).toBe(md + '\n');
  });

  it('选中两个相邻链接中的第二个，直接确定后保留各自的地址', async () => {
    const md = title + '[DEF](' + b + ')';
    const { mounted, pending } = await dialogFor(md, 4, 7);
    dialogButton('确定').click();
    await pending;
    expect(mounted.session.getCurrentMarkdown()).toBe(md + '\n');
  });

  it.each(['确定', '移除链接'])('光标在链接图片后，点击「%s」再回车不删图', async action => {
    const { editor, pending } = await dialogFor(image, 2, 2);
    if (action === '确定') await setField('link-href', b);
    dialogButton(action).click();
    await pending;
    editor.commands.enter();
    expect(imageInfo(editor)).toHaveLength(1);
  });
});

describe('链接弹窗拒绝替换非文字行内内容或跨段落选区', () => {
  const b = 'https://b.example';
  const rejection = '选区包含公式、脚注、换行或跨段落内容，无法替换为链接文字';
  const noEffect = '选区中的内容无法添加链接';

  it.each([
    ['公式', '[ABC](https://a.example) $x$', false],
    ['脚注引用', '[ABC](https://a.example) [^1]\n\n[^1]: note', false],
    ['引用式图片', '[ABC](https://a.example) ![图][i]\n\n[i]: a.png', false],
    ['硬换行', '[ABC](https://a.example)<br>', false],
    ['连续硬换行', '[ABC](https://a.example)<br><br><br>', false],
    ['段落分隔', '[ABC](https://a.example)\n\nDEF', true],
  ] as const)('%s：确实修改显示文字时拒绝替换并提示 info，文档不变', async (_label, markdown, acrossParagraphs) => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, markdown + '\n');
    const to = acrossParagraphs
      ? editor.state.doc.content.size - 1
      : editor.state.doc.firstChild!.nodeSize - 1;
    selectTextRange(editor, 1, to);
    const before = editor.state.doc.toJSON();
    const savedBefore = mounted.session.getCurrentMarkdown();
    toast.mockClear();
    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    await setField('link-text', '替换文字');
    await setField('link-href', b);
    dialogButton('确定').click();
    await pending;

    expect(toast).toHaveBeenCalledWith(_label === '引用式图片' ? '选区包含图片，无法替换为链接文字' : rejection, 'info');
    expect(editor.state.doc.toJSON()).toEqual(before);
    expect(mounted.session.getCurrentMarkdown()).toBe(savedBefore);
  });

  it.each([
    ['公式', '甲 $x$ 乙', 'mathInline'],
    ['硬换行', '甲<br>乙', 'hardBreak'],
  ] as const)('只选中%s：占位空格不算纯空白，只填地址不回填网址或删除节点', async (_label, markdown, nodeName) => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, markdown + '\n');
    let atomPos = -1;
    editor.state.doc.descendants((node, pos) => {
      if (atomPos < 0 && node.type.name === nodeName) atomPos = pos;
    });
    expect(atomPos).toBeGreaterThan(0);
    selectTextRange(editor, atomPos, atomPos + 1);
    const savedBefore = mounted.session.getCurrentMarkdown();
    toast.mockClear();
    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    expect(dialogInput('link-text').value).toBe(' ');
    await setField('link-href', b);
    dialogButton('确定').click();
    await pending;

    expect(toast).toHaveBeenCalledWith(noEffect, 'info');
    expect(toast).not.toHaveBeenCalledWith(rejection, 'info');
    expect(mounted.session.getCurrentMarkdown()).toBe(savedBefore);
  });

  it('只跨段的空白选区只填地址：拒绝退回网址文字，段落不合并', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '甲   \n\n   乙\n');
    selectTextRange(editor, 2, 10);
    const before = editor.state.doc.toJSON();
    const savedBefore = mounted.session.getCurrentMarkdown();
    toast.mockClear();
    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    await setField('link-href', b);
    dialogButton('确定').click();
    await pending;

    expect(toast).toHaveBeenCalledWith(rejection, 'info');
    expect(editor.state.doc.toJSON()).toEqual(before);
    expect(mounted.session.getCurrentMarkdown()).toBe(savedBefore);
  });

  it('不含非文字内容且不跨段的纯文字选区仍按原行为重建显示文字', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, 'Hello world\n');
    selectTextRange(editor, 1, 6);
    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    expect(dialogInput('link-text').value).toBe('Hello');
    await setField('link-text', 'New');
    await setField('link-href', b);
    dialogButton('确定').click();
    await pending;

    expect(mounted.session.getCurrentMarkdown()).toBe('[New](https://b.example) world\n');
  });
});

describe('链接标记只作用于文字与图片', () => {
  const oldHref = 'https://a.example';
  const newHref = 'https://b.example';
  const noEffect = '选区中的内容无法添加链接';

  function leafMarks(editor: Editor): Array<{ type: string; marks: string[] }> {
    const leaves: Array<{ type: string; marks: string[] }> = [];
    editor.state.doc.descendants(node => {
      if (node.isInline && !node.isText && node.type.name !== 'image') {
        leaves.push({ type: node.type.name, marks: node.marks.map(mark => mark.type.name) });
      }
    });
    return leaves;
  }

  it.each([
    ['公式', ' $x$', 6, '[data-math="inline"]', ['mathInline']],
    ['脚注引用', ' [^1]\n\n[^1]: note', 6, 'sup[data-footnote-ref]', ['preservedInline']],
    ['硬换行', '<br>', 5, 'br:not(.ProseMirror-trailingBreak)', ['hardBreak']],
    ['连续硬换行', '<br><br><br>', 7, 'br:not(.ProseMirror-trailingBreak)', ['hardBreak', 'hardBreak', 'hardBreak']],
  ] as const)('从已有链接扩选到%s只改地址：叶子无 link 标记、DOM 无外层链接且保存不变', async (
    _label, suffix, to, domSelector, expectedLeafTypes,
  ) => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, `[ABC](${oldHref})${suffix}\n`);
    selectTextRange(editor, 1, to);
    toast.mockClear();
    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    await setField('link-href', newHref);
    dialogButton('确定').click();
    await pending;

    const leaves = leafMarks(editor);
    expect(leaves.map(leaf => leaf.type)).toEqual(expectedLeafTypes);
    expect(leaves.every(leaf => !leaf.marks.includes('link'))).toBe(true);
    let linkedTextHref: string | null = null;
    editor.state.doc.descendants(node => {
      const link = node.isText ? node.marks.find(mark => mark.type.name === 'link') : undefined;
      if (link) linkedTextHref = String(link.attrs.href ?? '');
    });
    expect(linkedTextHref).toBe(newHref);
    const domLeaves = Array.from(editor.view.dom.querySelectorAll<HTMLElement>(domSelector));
    expect(domLeaves).toHaveLength(expectedLeafTypes.length);
    for (const leaf of domLeaves) {
      expect(leaf.closest('a')).toBeNull();
    }
    expect(mounted.session.getCurrentMarkdown()).toBe(`[ABC](${newHref})${suffix}\n`);
    expect(toast).not.toHaveBeenCalledWith(noEffect, 'info');
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('只选中一个公式并添加链接：文档不变并提示 info', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '甲 $x$ 乙\n');
    let atomPos = -1;
    editor.state.doc.descendants((node, pos) => {
      if (atomPos < 0 && node.type.name === 'mathInline') atomPos = pos;
    });
    expect(atomPos).toBeGreaterThan(0);
    selectTextRange(editor, atomPos, atomPos + 1);
    const before = editor.state.doc.toJSON();
    const savedBefore = mounted.session.getCurrentMarkdown();
    toast.mockClear();
    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    await setField('link-href', newHref);
    dialogButton('确定').click();
    await pending;

    expect(toast).toHaveBeenCalledWith(noEffect, 'info');
    expect(editor.state.doc.toJSON()).toEqual(before);
    expect(leafMarks(editor)).toEqual([{ type: 'mathInline', marks: [] }]);
    expect(editor.view.dom.querySelector('a')).toBeNull();
    expect(mounted.session.getCurrentMarkdown()).toBe(savedBefore);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('只选中一张图片并添加链接：图片仍带 link 标记且不提示无法添加', async () => {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, '![图](assets/a.png)\n');
    selectImage(editor);
    toast.mockClear();
    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    await setField('link-href', newHref);
    dialogButton('确定').click();
    await pending;

    expect(imageInfo(editor)).toEqual([{ src: 'assets/a.png', marks: ['link'], href: newHref }]);
    expect(editor.view.dom.querySelector('a img[src]')).not.toBeNull();
    expect(toast).not.toHaveBeenCalledWith(noEffect, 'info');
    expect(mounted.session.getCurrentMarkdown()).toBe(`[![图](assets/a.png)](${newHref})\n`);
    expect(() => editor.state.doc.check()).not.toThrow();
  });
});

describe('链接预检避免无目标的无操作事务', () => {
  const oldHref = 'https://a.example';
  const newHref = 'https://b.example';
  const noEffect = '选区中的内容无法添加链接';

  function prepareCleanFixture(markdown: string): { mounted: AppRecord; editor: Editor } {
    const mounted = mountApp();
    const editor = mounted.editor as Editor;
    setContent(editor, markdown);
    mounted.session.markSaved(mounted.session.getCurrentMarkdown(), editor.state.doc, null);
    editor.view.dispatch(closeHistory(editor.state.tr));
    expect(mounted.session.isDirty()).toBe(false);
    expect(undoDepth(editor.state)).toBeGreaterThan(0);
    return { mounted, editor };
  }

  function inlineNodeRange(
    editor: Editor,
    predicate: (node: ProseMirrorNode) => boolean,
  ): [number, number] {
    let range: [number, number] | null = null;
    editor.state.doc.descendants((node, pos) => {
      if (!range && node.isInline && predicate(node)) range = [pos, pos + node.nodeSize];
      return !range;
    });
    expect(range).not.toBeNull();
    return range!;
  }

  function atomWithSurroundingSpaces(editor: Editor, typeName: string): [number, number] {
    const [pos, end] = inlineNodeRange(editor, node => node.type.name === typeName);
    expect(end - pos).toBe(1);
    expect(editor.state.doc.textBetween(pos - 1, pos)).toMatch(/^\s$/u);
    expect(editor.state.doc.textBetween(pos + 1, pos + 2)).toMatch(/^\s$/u);
    return [pos - 1, pos + 2];
  }

  function infoMessages(): unknown[][] {
    return toast.mock.calls.filter(([, kind]) => kind === 'info');
  }

  function textLinkDetails(editor: Editor): Array<{ text: string; marks: string[]; href: string | null }> {
    const result: Array<{ text: string; marks: string[]; href: string | null }> = [];
    editor.state.doc.descendants(node => {
      if (!node.isText) return;
      const link = node.marks.find(mark => mark.type.name === 'link');
      result.push({
        text: node.text ?? '',
        marks: node.marks.map(mark => mark.type.name).sort(),
        href: link ? String(link.attrs.href ?? '') : null,
      });
    });
    return result;
  }

  const noTargetCases: Array<{
    label: string;
    markdown: string;
    select: (editor: Editor) => [number, number];
  }> = [
    {
      label: '公式',
      markdown: '甲 $x$ 乙\n',
      select: editor => inlineNodeRange(editor, node => node.type.name === 'mathInline'),
    },
    {
      label: '硬换行',
      markdown: '甲<br>乙\n',
      select: editor => inlineNodeRange(editor, node => node.type.name === 'hardBreak'),
    },
    {
      label: '脚注引用',
      markdown: '甲 [^1] 乙\n\n[^1]: note\n',
      select: editor => inlineNodeRange(
        editor,
        node => node.type.name === 'preservedInline' && node.attrs.kind === 'footnote-ref',
      ),
    },
    {
      label: '空格 + 公式 + 空格',
      markdown: '甲 $x$ 乙\n',
      select: editor => atomWithSurroundingSpaces(editor, 'mathInline'),
    },
    {
      label: '空格 + 硬换行 + 空格',
      markdown: '甲 <br> 乙\n',
      select: editor => atomWithSurroundingSpaces(editor, 'hardBreak'),
    },
  ];

  it.each(noTargetCases)('只选中 $label 并确认链接：提示未生效，不建事务、不置脏、不写历史、不改 DOM', async ({ markdown, select }) => {
    const { mounted, editor } = prepareCleanFixture(markdown);
    const [from, to] = select(editor);
    selectTextRange(editor, from, to);
    const docBefore = editor.state.doc;
    const jsonBefore = docBefore.toJSON();
    const selectionBefore = editor.state.selection.toJSON();
    const savedBefore = mounted.session.getCurrentMarkdown();
    const historyBefore = undoDepth(editor.state);
    const redoBefore = redoDepth(editor.state);
    const anchorsBefore = Array.from(editor.view.dom.querySelectorAll('a'), anchor => anchor.outerHTML);
    expect(historyBefore).toBeGreaterThan(0);
    toast.mockClear();

    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    await setField('link-href', newHref);
    dialogButton('确定').click();
    await pending;

    expect(infoMessages()).toEqual([[noEffect, 'info']]);
    expect(editor.state.doc).toBe(docBefore);
    expect(editor.state.doc.toJSON()).toEqual(jsonBefore);
    expect(editor.state.selection.toJSON()).toEqual(selectionBefore);
    expect(editor.state.selection.$from.doc).toBe(editor.state.doc);
    expect(mounted.session.isDirty()).toBe(false);
    expect(mounted.session.getCurrentMarkdown()).toBe(savedBefore);
    expect(undoDepth(editor.state)).toBe(historyBefore);
    expect(redoDepth(editor.state)).toBe(redoBefore);
    expect(Array.from(editor.view.dom.querySelectorAll('a'), anchor => anchor.outerHTML)).toEqual(anchorsBefore);
    expect(() => editor.state.doc.check()).not.toThrow();

    // The pre-existing real edit is still the next undo target; no ghost event
    // sits on top of the stack, and redo restores the untouched baseline.
    expect(editor.can().undo()).toBe(true);
    expect(editor.commands.undo()).toBe(true);
    expect(editor.state.doc.toJSON()).not.toEqual(jsonBefore);
    expect(redoDepth(editor.state)).toBe(redoBefore + 1);
    expect(editor.commands.redo()).toBe(true);
    expect(editor.state.doc.toJSON()).toEqual(jsonBefore);
    expect(undoDepth(editor.state)).toBe(historyBefore);
    expect(redoDepth(editor.state)).toBe(redoBefore);
  });

  it('成功给文字添加链接：只新增一条可撤销、可重做的事件，不出现无生效提示', async () => {
    const { mounted, editor } = prepareCleanFixture('甲文字乙\n');
    selectTextRange(editor, 2, 4);
    const historyBefore = undoDepth(editor.state);
    const redoBefore = redoDepth(editor.state);
    toast.mockClear();

    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    expect(dialogInput('link-text').value).toBe('文字');
    await setField('link-href', newHref);
    dialogButton('确定').click();
    await pending;

    const linked = `甲[文字](${newHref})乙\n`;
    expect(mounted.session.getCurrentMarkdown()).toBe(linked);
    expect(infoMessages()).toEqual([]);
    expect(undoDepth(editor.state)).toBe(historyBefore + 1);
    expect(redoDepth(editor.state)).toBe(redoBefore);
    expect(editor.commands.undo()).toBe(true);
    expect(mounted.session.getCurrentMarkdown()).toBe('甲文字乙\n');
    expect(undoDepth(editor.state)).toBe(historyBefore);
    expect(redoDepth(editor.state)).toBe(redoBefore + 1);
    expect(editor.commands.redo()).toBe(true);
    expect(mounted.session.getCurrentMarkdown()).toBe(linked);
    expect(undoDepth(editor.state)).toBe(historyBefore + 1);
    expect(redoDepth(editor.state)).toBe(redoBefore);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('成功给行内代码文字添加链接：保留代码标记，只新增一条可撤销、可重做的事件，不出现无生效提示', async () => {
    const { mounted, editor } = prepareCleanFixture('甲 `代码文字` 乙\n');
    const [from, to] = inlineNodeRange(
      editor,
      node => node.isText && node.marks.some(mark => mark.type.name === 'code'),
    );
    selectTextRange(editor, from, to);
    const historyBefore = undoDepth(editor.state);
    const redoBefore = redoDepth(editor.state);
    toast.mockClear();

    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    expect(dialogInput('link-text').value).toBe('代码文字');
    expect(dialogInput('link-href').value).toBe('');
    await setField('link-href', newHref);
    dialogButton('确定').click();
    await pending;

    const linked = `甲 [\`代码文字\`](${newHref}) 乙\n`;
    expect(mounted.session.getCurrentMarkdown()).toBe(linked);
    expect(textLinkDetails(editor)).toEqual([
      { text: '甲 ', marks: [], href: null },
      { text: '代码文字', marks: ['code', 'link'], href: newHref },
      { text: ' 乙', marks: [], href: null },
    ]);
    expect(editor.view.dom.querySelector('a')?.outerHTML).toContain('<code>代码文字</code>');
    expect(infoMessages()).toEqual([]);
    expect(mounted.session.isDirty()).toBe(true);
    expect(undoDepth(editor.state)).toBe(historyBefore + 1);
    expect(redoDepth(editor.state)).toBe(redoBefore);
    expect(() => editor.state.doc.check()).not.toThrow();

    expect(editor.commands.undo()).toBe(true);
    expect(mounted.session.getCurrentMarkdown()).toBe('甲 `代码文字` 乙\n');
    expect(mounted.session.isDirty()).toBe(false);
    expect(textLinkDetails(editor)).toEqual([
      { text: '甲 ', marks: [], href: null },
      { text: '代码文字', marks: ['code'], href: null },
      { text: ' 乙', marks: [], href: null },
    ]);
    expect(undoDepth(editor.state)).toBe(historyBefore);
    expect(redoDepth(editor.state)).toBe(redoBefore + 1);

    expect(editor.commands.redo()).toBe(true);
    expect(mounted.session.getCurrentMarkdown()).toBe(linked);
    expect(textLinkDetails(editor)).toEqual([
      { text: '甲 ', marks: [], href: null },
      { text: '代码文字', marks: ['code', 'link'], href: newHref },
      { text: ' 乙', marks: [], href: null },
    ]);
    expect(undoDepth(editor.state)).toBe(historyBefore + 1);
    expect(redoDepth(editor.state)).toBe(redoBefore);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('成功给图片添加链接：只新增一条可撤销、可重做的事件，不出现无生效提示', async () => {
    const { mounted, editor } = prepareCleanFixture('![图](assets/a.png)\n');
    selectImage(editor);
    const historyBefore = undoDepth(editor.state);
    const redoBefore = redoDepth(editor.state);
    toast.mockClear();

    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    await setField('link-href', newHref);
    dialogButton('确定').click();
    await pending;

    const linked = `[![图](assets/a.png)](${newHref})\n`;
    expect(mounted.session.getCurrentMarkdown()).toBe(linked);
    expect(imageInfo(editor)).toEqual([{ src: 'assets/a.png', marks: ['link'], href: newHref }]);
    expect(infoMessages()).toEqual([]);
    expect(undoDepth(editor.state)).toBe(historyBefore + 1);
    expect(redoDepth(editor.state)).toBe(redoBefore);
    expect(editor.commands.undo()).toBe(true);
    expect(mounted.session.getCurrentMarkdown()).toBe('![图](assets/a.png)\n');
    expect(imageInfo(editor)).toEqual([{ src: 'assets/a.png', marks: [], href: null }]);
    expect(undoDepth(editor.state)).toBe(historyBefore);
    expect(redoDepth(editor.state)).toBe(redoBefore + 1);
    expect(editor.commands.redo()).toBe(true);
    expect(mounted.session.getCurrentMarkdown()).toBe(linked);
    expect(imageInfo(editor)).toEqual([{ src: 'assets/a.png', marks: ['link'], href: newHref }]);
    expect(undoDepth(editor.state)).toBe(historyBefore + 1);
    expect(redoDepth(editor.state)).toBe(redoBefore);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  // Inline code is a linkable target now: code allows link alongside it, so a
  // code link is an ordinary editable link. Selecting the whole code link or
  // placing the caret inside it rewrites its href and keeps both marks.
  const codeLinkCases: Array<{
    label: string;
    markdown: string;
    select: (editor: Editor) => [number, number];
    anchorText: string;
    beforeLinks: Array<{ text: string; marks: string[]; href: string | null }>;
    updated: string;
    afterLinks: Array<{ text: string; marks: string[]; href: string | null }>;
  }> = [
    {
      label: '光标在代码链接文字中',
      markdown: '[`代码`](https://a.example)\n',
      select: editor => {
        const [from, to] = inlineNodeRange(
          editor,
          node => node.isText && node.marks.some(mark => mark.type.name === 'code'),
        );
        expect(to - from).toBeGreaterThan(1);
        return [from + 1, from + 1];
      },
      anchorText: '代码',
      beforeLinks: [{ text: '代码', marks: ['code', 'link'], href: oldHref }],
      updated: `[\`代码\`](${newHref})\n`,
      afterLinks: [{ text: '代码', marks: ['code', 'link'], href: newHref }],
    },
    {
      label: '整段代码链接文字',
      markdown: '[`代码`](https://a.example)\n',
      select: editor => inlineNodeRange(
        editor,
        node => node.isText && node.marks.some(mark => mark.type.name === 'code'),
      ),
      anchorText: '代码',
      beforeLinks: [{ text: '代码', marks: ['code', 'link'], href: oldHref }],
      updated: `[\`代码\`](${newHref})\n`,
      afterLinks: [{ text: '代码', marks: ['code', 'link'], href: newHref }],
    },
    {
      // A caret inside the code part of a mixed label edits the
      // whole active link and keeps the bold text's markup.
      label: '粗体与行内代码混排的链接，光标在代码部分',
      markdown: '[**粗体** `代码`](https://a.example)\n',
      select: editor => {
        const [from, to] = inlineNodeRange(
          editor,
          node => node.isText && node.marks.some(mark => mark.type.name === 'code'),
        );
        expect(to - from).toBeGreaterThan(1);
        return [from + 1, from + 1];
      },
      anchorText: '粗体 代码',
      beforeLinks: [
        { text: '粗体', marks: ['bold', 'link'], href: oldHref },
        { text: ' ', marks: ['link'], href: oldHref },
        { text: '代码', marks: ['code', 'link'], href: oldHref },
      ],
      updated: `[**粗体** \`代码\`](${newHref})\n`,
      afterLinks: [
        { text: '粗体', marks: ['bold', 'link'], href: newHref },
        { text: ' ', marks: ['link'], href: newHref },
        { text: '代码', marks: ['code', 'link'], href: newHref },
      ],
    },
  ];

  it.each(codeLinkCases)('$label 改地址：保留代码标记并更新链接，只新增一条可撤销、可重做的事件', async ({
    markdown, select, anchorText, beforeLinks, updated, afterLinks,
  }) => {
    const { mounted, editor } = prepareCleanFixture(markdown);
    const [from, to] = select(editor);
    selectTextRange(editor, from, to);
    const selectionBefore = editor.state.selection.toJSON();
    const savedBefore = mounted.session.getCurrentMarkdown();
    expect(savedBefore).toBe(markdown);
    expect(textLinkDetails(editor)).toEqual(beforeLinks);
    expect(() => editor.state.doc.check()).not.toThrow();
    const historyBefore = undoDepth(editor.state);
    const redoBefore = redoDepth(editor.state);
    toast.mockClear();

    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    expect(dialogInput('link-href').value).toBe(oldHref);
    await setField('link-href', newHref);
    dialogButton('确定').click();
    await pending;

    expect(infoMessages()).toEqual([]);
    expect(mounted.session.getCurrentMarkdown()).toBe(updated);
    expect(textLinkDetails(editor)).toEqual(afterLinks);
    expect(editor.state.selection.toJSON()).toEqual(selectionBefore);
    expect(mounted.session.isDirty()).toBe(true);
    expect(undoDepth(editor.state)).toBe(historyBefore + 1);
    expect(redoDepth(editor.state)).toBe(redoBefore);
    const anchors = Array.from(editor.view.dom.querySelectorAll('a'));
    expect(anchors).toHaveLength(1);
    expect(anchors[0].getAttribute('href')).toBe(newHref);
    expect(anchors[0].textContent).toBe(anchorText);
    expect(anchors[0].querySelector('code')?.textContent).toBe('代码');
    expect(() => editor.state.doc.check()).not.toThrow();

    expect(editor.commands.undo()).toBe(true);
    expect(mounted.session.getCurrentMarkdown()).toBe(savedBefore);
    expect(textLinkDetails(editor)).toEqual(beforeLinks);
    expect(mounted.session.isDirty()).toBe(false);
    expect(undoDepth(editor.state)).toBe(historyBefore);
    expect(redoDepth(editor.state)).toBe(redoBefore + 1);
    expect(() => editor.state.doc.check()).not.toThrow();

    expect(editor.commands.redo()).toBe(true);
    expect(mounted.session.getCurrentMarkdown()).toBe(updated);
    expect(textLinkDetails(editor)).toEqual(afterLinks);
    expect(undoDepth(editor.state)).toBe(historyBefore + 1);
    expect(redoDepth(editor.state)).toBe(redoBefore);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('全选代码链接与普通文字改地址：代码与普通文字都更新为新地址，一次撤销恢复', async () => {
    const original = '[`代码`](https://a.example) 正常文字\n';
    const updatedMarkdown = '[`代码` 正常文字](https://b.example)\n';
    const { mounted, editor } = prepareCleanFixture(original);
    selectAll(editor);
    expect(() => editor.state.doc.check()).not.toThrow();
    expect(textLinkDetails(editor)).toEqual([
      { text: '代码', marks: ['code', 'link'], href: oldHref },
      { text: ' 正常文字', marks: [], href: null },
    ]);
    const historyBefore = undoDepth(editor.state);
    const redoBefore = redoDepth(editor.state);
    toast.mockClear();

    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    expect(dialogInput('link-href').value).toBe(oldHref);
    await setField('link-href', newHref);
    dialogButton('确定').click();
    await pending;

    // The code link takes the new href like any other linked text. setLink
    // covers the separator as well, so the code span and the plain text after
    // it share one link label in the saved Markdown.
    expect(infoMessages()).toEqual([]);
    expect(mounted.session.getCurrentMarkdown()).toBe(updatedMarkdown);
    expect(textLinkDetails(editor)).toEqual([
      { text: '代码', marks: ['code', 'link'], href: newHref },
      { text: ' 正常文字', marks: ['link'], href: newHref },
    ]);
    expect(mounted.session.isDirty()).toBe(true);
    expect(undoDepth(editor.state)).toBe(historyBefore + 1);
    expect(redoDepth(editor.state)).toBe(redoBefore);
    expect(() => editor.state.doc.check()).not.toThrow();

    expect(editor.commands.undo()).toBe(true);
    expect(mounted.session.getCurrentMarkdown()).toBe(original);
    expect(mounted.session.isDirty()).toBe(false);
    expect(textLinkDetails(editor)).toEqual([
      { text: '代码', marks: ['code', 'link'], href: oldHref },
      { text: ' 正常文字', marks: [], href: null },
    ]);
    expect(undoDepth(editor.state)).toBe(historyBefore);
    expect(redoDepth(editor.state)).toBe(redoBefore + 1);
    expect(() => editor.state.doc.check()).not.toThrow();

    expect(editor.commands.redo()).toBe(true);
    expect(mounted.session.getCurrentMarkdown()).toBe(updatedMarkdown);
    expect(mounted.session.isDirty()).toBe(true);
    expect(textLinkDetails(editor)).toEqual([
      { text: '代码', marks: ['code', 'link'], href: newHref },
      { text: ' 正常文字', marks: ['link'], href: newHref },
    ]);
    expect(undoDepth(editor.state)).toBe(historyBefore + 1);
    expect(redoDepth(editor.state)).toBe(redoBefore);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  function expectPriorHistoryIntact(
    editor: Editor,
    jsonBefore: unknown,
    historyBefore: number,
    redoBefore: number,
  ): void {
    expect(editor.commands.undo()).toBe(true);
    expect(editor.state.doc.toJSON()).not.toEqual(jsonBefore);
    expect(redoDepth(editor.state)).toBe(redoBefore + 1);
    expect(editor.commands.redo()).toBe(true);
    expect(editor.state.doc.toJSON()).toEqual(jsonBefore);
    expect(undoDepth(editor.state)).toBe(historyBefore);
    expect(redoDepth(editor.state)).toBe(redoBefore);
  }

  it.each([
    {
      label: '普通文字',
      markdown: '[`代码`](https://a.example) [正常](https://b.example)\n',
      target: '正常',
      targetIsImage: false,
      updated: '[`代码` 正常](https://b.example)\n',
      afterLinks: [
        { text: '代码', marks: ['code', 'link'], href: newHref },
        { text: ' 正常', marks: ['link'], href: newHref },
      ],
    },
    {
      label: '粗体文字',
      markdown: '[`代码`](https://a.example) [**正常**](https://b.example)\n',
      target: '正常',
      targetIsImage: false,
      updated: '[`代码` **正常**](https://b.example)\n',
      afterLinks: [
        { text: '代码', marks: ['code', 'link'], href: newHref },
        { text: ' ', marks: ['link'], href: newHref },
        { text: '正常', marks: ['bold', 'link'], href: newHref },
      ],
    },
    {
      label: '图片',
      markdown: '[`代码`](https://a.example) [![图](a.png)](https://b.example)\n',
      target: '图',
      targetIsImage: true,
      updated: '[`代码`](https://b.example) [![图](a.png)](https://b.example)\n',
      afterLinks: [
        { text: '代码', marks: ['code', 'link'], href: newHref },
        { text: ' ', marks: ['link'], href: newHref },
      ],
    },
  ])('$label 已满足目标时全选改地址：代码链接也更新为新地址，一次撤销恢复', async ({
    markdown, target, targetIsImage, updated, afterLinks,
  }) => {
    const { mounted, editor } = prepareCleanFixture(markdown);
    selectAll(editor);
    const selectionBefore = editor.state.selection.toJSON();
    const savedBefore = mounted.session.getCurrentMarkdown();
    expect(savedBefore).toBe(markdown);
    const linksBefore = textLinkDetails(editor);
    const imagesBefore = imageInfo(editor);
    expect(() => editor.state.doc.check()).not.toThrow();
    const targetSatisfied = targetIsImage
      ? imagesBefore.some(item => item.src === 'a.png' && item.href === newHref)
      : linksBefore.some(item => item.text.includes(target) && item.href === newHref);
    expect(targetSatisfied).toBe(true);
    const historyBefore = undoDepth(editor.state);
    const redoBefore = redoDepth(editor.state);
    toast.mockClear();

    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    expect(dialogInput('link-href').value).toBe(oldHref);
    await setField('link-href', newHref);
    dialogButton('确定').click();
    await pending;

    // Targets already at the requested href stay as they are; the code link is
    // now actionable too and takes the new address in the same history event.
    expect(infoMessages()).toEqual([]);
    expect(mounted.session.getCurrentMarkdown()).toBe(updated);
    expect(textLinkDetails(editor)).toEqual(afterLinks);
    expect(imageInfo(editor)).toEqual(imagesBefore);
    expect(editor.state.selection.toJSON()).toEqual(selectionBefore);
    expect(mounted.session.isDirty()).toBe(true);
    expect(undoDepth(editor.state)).toBe(historyBefore + 1);
    expect(redoDepth(editor.state)).toBe(redoBefore);
    expect(() => editor.state.doc.check()).not.toThrow();

    expect(editor.commands.undo()).toBe(true);
    expect(mounted.session.getCurrentMarkdown()).toBe(savedBefore);
    expect(textLinkDetails(editor)).toEqual(linksBefore);
    expect(imageInfo(editor)).toEqual(imagesBefore);
    expect(mounted.session.isDirty()).toBe(false);
    expect(undoDepth(editor.state)).toBe(historyBefore);
    expect(redoDepth(editor.state)).toBe(redoBefore + 1);
    expect(() => editor.state.doc.check()).not.toThrow();

    expect(editor.commands.redo()).toBe(true);
    expect(mounted.session.getCurrentMarkdown()).toBe(updated);
    expect(textLinkDetails(editor)).toEqual(afterLinks);
    expect(imageInfo(editor)).toEqual(imagesBefore);
    expect(mounted.session.isDirty()).toBe(true);
    expect(undoDepth(editor.state)).toBe(historyBefore + 1);
    expect(redoDepth(editor.state)).toBe(redoBefore);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('所有目标都已满足时全选不改地址直接确认：不建事务、不提示、不置脏', async () => {
    const markdown = '[甲](https://b.example) [乙](https://b.example)\n';
    const { mounted, editor } = prepareCleanFixture(markdown);
    selectAll(editor);
    const docBefore = editor.state.doc;
    const jsonBefore = docBefore.toJSON();
    const selectionBefore = editor.state.selection.toJSON();
    const savedBefore = mounted.session.getCurrentMarkdown();
    const historyBefore = undoDepth(editor.state);
    const redoBefore = redoDepth(editor.state);
    const anchorsBefore = Array.from(editor.view.dom.querySelectorAll('a'), anchor => anchor.outerHTML);
    toast.mockClear();

    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    expect(dialogInput('link-href').value).toBe(newHref);
    dialogButton('确定').click();
    await pending;

    expect(infoMessages()).toEqual([]);
    expect(editor.state.doc).toBe(docBefore);
    expect(editor.state.doc.toJSON()).toEqual(jsonBefore);
    expect(editor.state.selection.toJSON()).toEqual(selectionBefore);
    expect(mounted.session.getCurrentMarkdown()).toBe(savedBefore);
    expect(mounted.session.isDirty()).toBe(false);
    expect(undoDepth(editor.state)).toBe(historyBefore);
    expect(redoDepth(editor.state)).toBe(redoBefore);
    expect(Array.from(editor.view.dom.querySelectorAll('a'), anchor => anchor.outerHTML)).toEqual(anchorsBefore);
    expect(() => editor.state.doc.check()).not.toThrow();
    expectPriorHistoryIntact(editor, jsonBefore, historyBefore, redoBefore);
  });

  it('已有满足目标但另有待更新文字：全选改地址把代码链接和其余文字一并更新，一次撤销恢复', async () => {
    const original = '[`代码`](https://a.example) [正常](https://b.example) 其它\n';
    const updatedMarkdown = '[`代码` 正常 其它](https://b.example)\n';
    const { mounted, editor } = prepareCleanFixture(original);
    selectAll(editor);
    const linksBefore = textLinkDetails(editor);
    expect(linksBefore.find(item => item.text.includes('代码'))).toMatchObject({ href: oldHref });
    expect(linksBefore.find(item => item.text.includes('正常'))).toMatchObject({ href: newHref });
    expect(linksBefore.find(item => item.text.includes('其它'))?.href ?? null).toBeNull();
    expect(() => editor.state.doc.check()).not.toThrow();
    const historyBefore = undoDepth(editor.state);
    const redoBefore = redoDepth(editor.state);
    toast.mockClear();

    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    expect(dialogInput('link-href').value).toBe(oldHref);
    await setField('link-href', newHref);
    dialogButton('确定').click();
    await pending;

    expect(infoMessages()).toEqual([]);
    const updated = mounted.session.getCurrentMarkdown();
    expect(updated).toBe(updatedMarkdown);
    expect(mounted.session.isDirty()).toBe(true);
    const linksAfter = textLinkDetails(editor);
    expect(linksAfter).toEqual([
      { text: '代码', marks: ['code', 'link'], href: newHref },
      { text: ' 正常 其它', marks: ['link'], href: newHref },
    ]);
    expect(undoDepth(editor.state)).toBe(historyBefore + 1);
    expect(redoDepth(editor.state)).toBe(redoBefore);
    expect(() => editor.state.doc.check()).not.toThrow();

    expect(editor.commands.undo()).toBe(true);
    expect(mounted.session.getCurrentMarkdown()).toBe(original);
    expect(textLinkDetails(editor)).toEqual(linksBefore);
    expect(mounted.session.isDirty()).toBe(false);
    expect(undoDepth(editor.state)).toBe(historyBefore);
    expect(redoDepth(editor.state)).toBe(redoBefore + 1);
    expect(() => editor.state.doc.check()).not.toThrow();
    expect(editor.commands.redo()).toBe(true);
    expect(mounted.session.getCurrentMarkdown()).toBe(updated);
    expect(textLinkDetails(editor)).toEqual(linksAfter);
    expect(mounted.session.isDirty()).toBe(true);
    expect(undoDepth(editor.state)).toBe(historyBefore + 1);
    expect(redoDepth(editor.state)).toBe(redoBefore);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('已链接空白加公式：范围有 link 但没有可添加链接的文字，改地址提示无法添加链接且不建事务', async () => {
    const markdown = '[ $x$ ](https://a.example)\n';
    const { mounted, editor } = prepareCleanFixture(markdown);
    selectAll(editor);
    const docBefore = editor.state.doc;
    const jsonBefore = docBefore.toJSON();
    const selectionBefore = editor.state.selection.toJSON();
    const savedBefore = mounted.session.getCurrentMarkdown();
    const historyBefore = undoDepth(editor.state);
    const redoBefore = redoDepth(editor.state);
    const anchorsBefore = Array.from(editor.view.dom.querySelectorAll('a'), anchor => anchor.outerHTML);
    toast.mockClear();

    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    await setField('link-href', newHref);
    dialogButton('确定').click();
    await pending;

    expect(infoMessages()).toEqual([[noEffect, 'info']]);
    expect(editor.state.doc).toBe(docBefore);
    expect(editor.state.doc.toJSON()).toEqual(jsonBefore);
    expect(editor.state.selection.toJSON()).toEqual(selectionBefore);
    expect(mounted.session.getCurrentMarkdown()).toBe(savedBefore);
    expect(mounted.session.isDirty()).toBe(false);
    expect(undoDepth(editor.state)).toBe(historyBefore);
    expect(redoDepth(editor.state)).toBe(redoBefore);
    expect(Array.from(editor.view.dom.querySelectorAll('a'), anchor => anchor.outerHTML)).toEqual(anchorsBefore);
    expectPriorHistoryIntact(editor, jsonBefore, historyBefore, redoBefore);
  });

  it('仅空白链接加未链接行内代码：行内代码成为可链接目标，改地址给它加上新链接', async () => {
    const markdown = '[ ](https://a.example) `代码`\n';
    // The serializer writes a whitespace-only link as plain spaces, so the
    // saved baseline is already normalised before the dialog opens.
    const savedBefore = '  `代码`\n';
    const updated = `  [\`代码\`](${newHref})\n`;
    const { mounted, editor } = prepareCleanFixture(markdown);
    expect(mounted.session.getCurrentMarkdown()).toBe(savedBefore);
    selectAll(editor);
    const historyBefore = undoDepth(editor.state);
    const redoBefore = redoDepth(editor.state);
    toast.mockClear();

    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    await setField('link-href', newHref);
    dialogButton('确定').click();
    await pending;

    expect(infoMessages()).toEqual([]);
    expect(mounted.session.getCurrentMarkdown()).toBe(updated);
    expect(textLinkDetails(editor).filter(item => item.text.includes('代码'))).toEqual([
      { text: '代码', marks: ['code', 'link'], href: newHref },
    ]);
    expect(mounted.session.isDirty()).toBe(true);
    expect(undoDepth(editor.state)).toBe(historyBefore + 1);
    expect(redoDepth(editor.state)).toBe(redoBefore);
    expect(() => editor.state.doc.check()).not.toThrow();

    expect(editor.commands.undo()).toBe(true);
    expect(mounted.session.getCurrentMarkdown()).toBe(savedBefore);
    expect(textLinkDetails(editor).filter(item => item.text.includes('代码'))).toEqual([
      { text: '代码', marks: ['code'], href: null },
    ]);
    expect(mounted.session.isDirty()).toBe(false);
    expect(undoDepth(editor.state)).toBe(historyBefore);
    expect(redoDepth(editor.state)).toBe(redoBefore + 1);
    expect(() => editor.state.doc.check()).not.toThrow();

    expect(editor.commands.redo()).toBe(true);
    expect(mounted.session.getCurrentMarkdown()).toBe(updated);
    expect(textLinkDetails(editor).filter(item => item.text.includes('代码'))).toEqual([
      { text: '代码', marks: ['code', 'link'], href: newHref },
    ]);
    expect(undoDepth(editor.state)).toBe(historyBefore + 1);
    expect(redoDepth(editor.state)).toBe(redoBefore);
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it.each(codeLinkCases)('$label 打开弹窗不改地址直接确认：不建事务、不提示、不置脏、不写历史', async ({ markdown, select }) => {
    const { mounted, editor } = prepareCleanFixture(markdown);
    const [from, to] = select(editor);
    selectTextRange(editor, from, to);
    const docBefore = editor.state.doc;
    const jsonBefore = docBefore.toJSON();
    const selectionBefore = editor.state.selection.toJSON();
    const savedBefore = mounted.session.getCurrentMarkdown();
    const linksBefore = textLinkDetails(editor);
    const historyBefore = undoDepth(editor.state);
    const redoBefore = redoDepth(editor.state);
    const anchorsBefore = Array.from(editor.view.dom.querySelectorAll('a'), anchor => anchor.outerHTML);
    toast.mockClear();

    const pending = startOpenLinkModal();
    await waitForLinkDialog();
    expect(dialogInput('link-href').value).toBe(oldHref);
    dialogButton('确定').click();
    await pending;

    expect(infoMessages()).toEqual([]);
    expect(editor.state.doc).toBe(docBefore);
    expect(editor.state.doc.toJSON()).toEqual(jsonBefore);
    expect(textLinkDetails(editor)).toEqual(linksBefore);
    expect(editor.state.selection.toJSON()).toEqual(selectionBefore);
    expect(mounted.session.getCurrentMarkdown()).toBe(savedBefore);
    expect(mounted.session.isDirty()).toBe(false);
    expect(undoDepth(editor.state)).toBe(historyBefore);
    expect(redoDepth(editor.state)).toBe(redoBefore);
    expect(Array.from(editor.view.dom.querySelectorAll('a'), anchor => anchor.outerHTML)).toEqual(anchorsBefore);
    expect(() => editor.state.doc.check()).not.toThrow();
    expectPriorHistoryIntact(editor, jsonBefore, historyBefore, redoBefore);
  });
});
