import { Editor } from '@tiptap/core';
import { open } from '@tauri-apps/plugin-dialog';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEditorExtensions } from '../src/editor/extensions';
import { replaceImageReferencesInMarkdown } from '../src/images/image-assets';
import { createNativeImageGateway, type ImageAsset } from '../src/images/image-bridge';
import { openImageManager, type ImageManagerOptions } from '../src/ui/image-manager';
import { ModalHost, preloadModalRuntime } from '../src/ui/modal';

vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }));

const documentPath = '/draft/note.md';
const missing = '![原图](assets/lost.png "封面")';
const photo: ImageAsset = {
  relativePath: 'assets/copy.jpg',
  fileName: 'copy.jpg',
  bytes: 128,
  mime: 'image/jpeg',
};
const original: ImageAsset = {
  relativePath: 'assets/lost.png',
  fileName: 'lost.png',
  bytes: 80,
  mime: 'image/png',
};

let host: ModalHost;
let editor: Editor | null = null;

beforeAll(async () => { await preloadModalRuntime(); });

afterEach(() => {
  host.close(false);
  editor?.destroy();
  editor = null;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.mocked(open).mockReset();
});

function button(action: string) {
  return document.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!;
}

async function show(options: Partial<ImageManagerOptions> = {}) {
  const container = document.createElement('div');
  document.body.append(container);
  host = new ModalHost(container);
  const gateway = createNativeImageGateway();
  const list = vi.spyOn(gateway, 'listImageAssets').mockResolvedValue([]);
  const trash = vi.spyOn(gateway, 'listTrashedImages').mockResolvedValue([]);
  const restore = vi.spyOn(gateway, 'restoreTrashedImage').mockResolvedValue(original.relativePath);
  const repair = vi.spyOn(gateway, 'repairMissingImage').mockResolvedValue(photo);
  const rollback = vi.spyOn(gateway, 'trashImageAssets').mockResolvedValue([photo.relativePath]);
  const onToast = vi.fn();
  vi.mocked(open).mockResolvedValue('/photos/selected.jpg');
  void openImageManager(host, {
    documentPath,
    mode: 'source',
    getMarkdown: () => missing,
    editor: null,
    gateway,
    onToast,
    ...options,
  });
  await vi.waitFor(() => expect(button('toggle-image-trash')).toBeTruthy());
  return { list, trash, restore, repair, rollback, onToast };
}

describe('图片资源还原和重新定位', () => {
  it('随用随读回收站，按批次还原同名图片，保留当前引用', async () => {
    const updater = vi.fn();
    const { list, trash, restore, onToast } = await show({ getMarkdown: () => '', onRenameReference: updater });
    expect(trash).not.toHaveBeenCalled();
    trash.mockResolvedValueOnce([
      { batch: '1700000000010', fileName: photo.fileName, bytes: 128 },
      { batch: '1700000000009', fileName: photo.fileName, bytes: 1024 },
    ]);
    button('toggle-image-trash').click();
    await vi.waitFor(() => expect(document.querySelectorAll('[data-action="restore-image"]')).toHaveLength(2));
    restore.mockResolvedValueOnce('assets/copy-1.jpg');
    list.mockResolvedValue([photo, { ...photo, fileName: 'copy-1.jpg', relativePath: 'assets/copy-1.jpg' }]);
    button('restore-image').click();
    await vi.waitFor(() => expect(document.querySelector('.image-manager__recycle')?.textContent).toContain('回收站为空'));
    expect(restore).toHaveBeenCalledWith(documentPath, '1700000000010', 'copy.jpg');
    expect(onToast).toHaveBeenCalledWith('已还原：assets/copy-1.jpg', 'success');
    expect(document.querySelectorAll('[data-asset-path]')).toHaveLength(2);
    expect(updater).not.toHaveBeenCalled();
  });

  it('选图取消或文档切换时不创建副本，选图期间阻止重复操作', async () => {
    let current = true;
    const { repair } = await show({ isCurrentDocument: () => current });
    let cancel!: () => void;
    const picker = new Promise<null>(resolve => { cancel = () => resolve(null); });
    vi.mocked(open).mockImplementationOnce(() => picker);
    button('repair-image').click();
    button('repair-image').click();
    await vi.waitFor(() => expect(button('close').disabled).toBe(true));
    expect(open).toHaveBeenCalledTimes(1);
    cancel();
    await vi.waitFor(() => expect(button('close').disabled).toBe(false));
    current = false;
    button('repair-image').click();
    await vi.waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toContain('文档已变化'));
    expect(repair).not.toHaveBeenCalled();
  });

  it('按原名补回时不改写文档', async () => {
    const updater = vi.fn();
    const { list, repair } = await show({ onRenameReference: updater });
    repair.mockResolvedValue(original);
    list.mockResolvedValue([original]);
    button('repair-image').click();
    await vi.waitFor(() => expect(document.querySelector('[data-asset-status="referenced"]')).toBeTruthy());
    expect(repair).toHaveBeenCalledWith(documentPath, original.relativePath, '/photos/selected.jpg');
    expect(updater).not.toHaveBeenCalled();
    expect(document.querySelector('[data-missing-ref]')).toBeNull();
  });

  it('源码模式在格式变化时统一替换多处引用并保留代码示例和标题', async () => {
    let markdown = missing + '\n\n![副图](./assets/lost.png)\n\n`![示例](assets/lost.png)`';
    const { list, rollback } = await show({
      getMarkdown: () => markdown,
      onRenameReference(from, to, options) {
        markdown = replaceImageReferencesInMarkdown(markdown, from, to, options);
      },
    });
    list.mockResolvedValue([photo]);
    button('repair-image').click();
    await vi.waitFor(() => expect(document.querySelector('[data-asset-status="referenced"]')).toBeTruthy());
    expect(markdown).toBe('![原图](assets/copy.jpg "封面")\n\n![副图](assets/copy.jpg)\n\n`![示例](assets/lost.png)`');
    expect(rollback).not.toHaveBeenCalled();
  });

  it('富文本模式更新嵌套路径的引用，保留标题并允许一次撤销', async () => {
    const rich = new Editor({
      extensions: createEditorExtensions(),
      content: missing.replace('assets/', 'assets/pictures/'),
      contentType: 'markdown',
    });
    editor = rich;
    const { list, repair } = await show({
      mode: 'wysiwyg',
      editor: rich,
      getMarkdown: () => rich.getMarkdown(),
    });
    list.mockResolvedValue([photo]);
    button('repair-image').click();
    await vi.waitFor(() => expect(rich.getMarkdown()).toContain('assets/copy.jpg "封面"'));
    expect(repair).toHaveBeenCalledWith(documentPath, null, '/photos/selected.jpg');
    expect(rich.commands.undo()).toBe(true);
    expect(rich.getMarkdown()).toContain('assets/pictures/lost.png');
  });

  it('引用更新静默失败时只回收新副本', async () => {
    const { rollback } = await show({ onRenameReference: () => {} });
    button('repair-image').click();
    await vi.waitFor(() => expect(rollback).toHaveBeenCalledWith(documentPath, [photo.relativePath]));
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('新副本已移到回收站');
    expect(document.querySelector('[data-missing-ref]')).toBeTruthy();
  });

  it('部分更新时保留已引用的副本并报告具体路径', async () => {
    let markdown = missing + '\n\n' + missing;
    const { rollback } = await show({
      getMarkdown: () => markdown,
      onRenameReference(from, to) { markdown = markdown.replace(from, to); },
    });
    button('repair-image').click();
    await vi.waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toContain('已保留 assets/copy.jpg'));
    expect(rollback).not.toHaveBeenCalled();
  });
});
