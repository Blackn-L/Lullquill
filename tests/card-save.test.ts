import { unzipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveCards } from '../src/export/cards/save';
import type { CardBook } from '../src/export/cards/types';

const options = { name: '笔记', path: '/notes/笔记.md', format: 'png', index: null, onProgress: vi.fn() } as const;

function makeBook(count = 2) {
  const pages = Array.from({ length: count }, (_, i) => ({ width: 1080, height: 1440 + i, text: '' }));
  const draw = vi.fn((canvas: HTMLCanvasElement, index: number) => {
    canvas.width = pages[index].width;
    canvas.height = pages[index].height;
  });
  return { pages, draw } satisfies CardBook;
}

function mockEncoder() {
  return vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (
    this: HTMLCanvasElement, callback, type,
  ) {
    const height = this.height;
    queueMicrotask(() => {
      expect(this.width).toBe(1080);
      expect(this.height).toBe(height);
      callback(new Blob([String(height)], { type }));
    });
  });
}

function captureDownload() {
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:card');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  return { create, revoke, click };
}

afterEach(() => {
  options.onProgress.mockClear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('saveCards', () => {
  it('downloads only the selected page as JPEG and defers URL cleanup', async () => {
    const book = makeBook(101);
    mockEncoder();
    const { create, revoke, click } = captureDownload();
    expect(await saveCards(book, { ...options, index: 1, format: 'jpeg' })).toBe(true);
    expect(book.draw).toHaveBeenCalledTimes(1);
    expect(book.draw.mock.calls[0][1]).toBe(1);
    expect(book.draw.mock.calls[0][0].width).toBe(0);
    expect(options.onProgress.mock.calls).toEqual([[1, 1]]);
    expect(create.mock.calls[0][0]).toMatchObject({ type: 'image/jpeg' });
    expect(click.mock.contexts[0]).toMatchObject({ download: '笔记-002.jpg', isConnected: false });
    expect(revoke).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledWith('blob:card');
  });

  it('encodes serially into one ZIP with numbered files', async () => {
    const book = makeBook();
    mockEncoder();
    const { create, click } = captureDownload();
    await saveCards(book, options);
    expect(book.draw.mock.calls[0][0]).toBe(book.draw.mock.calls[1][0]);
    expect(options.onProgress.mock.calls).toEqual([[1, 2], [2, 2]]);
    expect(click).toHaveBeenCalledTimes(1);
    expect(click.mock.contexts[0]).toMatchObject({ download: '笔记.zip' });
    const zip = create.mock.calls[0][0] as Blob;
    expect(zip.type).toBe('application/zip');
    const files = unzipSync(new Uint8Array(await zip.arrayBuffer()));
    expect(Object.keys(files)).toEqual(['01.png', '02.png']);
    expect(new TextDecoder().decode(files['01.png'])).toBe('1440');
    expect(new TextDecoder().decode(files['02.png'])).toBe('1441');
  });

  it('sends raw base64 in page order and returns native cancellation', async () => {
    mockEncoder();
    const invoke = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
    expect(await saveCards(makeBook(), options)).toBe(false);
    expect(invoke.mock.calls[0].slice(0, 2)).toEqual(['export_card_images', {
      name: '笔记', documentPath: options.path, format: 'png', images: [btoa('1440'), btoa('1441')],
    }]);
    expect(await saveCards(makeBook(1), { ...options, path: null, format: 'jpeg' })).toBe(true);
    expect(invoke.mock.calls[1][1]).toEqual({
      name: '笔记-01', documentPath: null, format: 'jpeg', images: [btoa('1440')],
    });
  });

  it('preserves large binary payloads and reports native save errors', async () => {
    const bytes = new Uint8Array(512 * 1024).fill(0xff);
    bytes[bytes.length - 1] = 0;
    mockEncoder().mockImplementationOnce(callback => callback(new Blob([bytes], { type: 'image/png' })));
    const invoke = vi.fn().mockRejectedValue('没有权限写入文件夹。');
    vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
    await expect(saveCards(makeBook(1), options)).rejects.toThrow('没有权限写入文件夹');
    const image = atob(invoke.mock.calls[0][1].images[0]);
    expect(image.length).toBe(bytes.length);
    expect(image.charCodeAt(0)).toBe(255);
    expect(image.charCodeAt(image.length - 1)).toBe(0);
  });

  it('refuses invalid pages and oversized batches before drawing', async () => {
    const book = makeBook(501);
    for (const index of [-1, 0.5, 501, null]) {
      await expect(saveCards(book, { ...options, index })).rejects.toThrow(/页面|最多/);
    }
    expect(book.draw).not.toHaveBeenCalled();
  });

  it('stops on encoding failures, unexpected MIME or byte limits without publishing', async () => {
    const { click } = captureDownload();
    const encode = mockEncoder();
    encode.mockImplementationOnce(callback => callback(null));
    await expect(saveCards(makeBook(1), options)).rejects.toThrow('无法生成图片');
    encode.mockImplementationOnce(callback => callback(new Blob(['x'], { type: 'image/png' })));
    await expect(saveCards(makeBook(1), { ...options, format: 'jpeg' })).rejects.toThrow('无法生成图片');
    const blob = new Blob(['x'], { type: 'image/png' });
    const size = vi.spyOn(blob, 'size', 'get').mockReturnValue(21 * 1024 * 1024);
    encode.mockImplementation(callback => callback(blob));
    await expect(saveCards(makeBook(1), options)).rejects.toThrow('单张图片');
    size.mockReturnValue(20 * 1024 * 1024);
    await expect(saveCards(makeBook(4), options)).rejects.toThrow('总大小');
    expect(click).not.toHaveBeenCalled();
  });
});
