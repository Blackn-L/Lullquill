import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import impress from './fixtures/clipboard/libreoffice-impress.json';
import { cleanPastedHtml } from '../src/editor/clipboard-html';
import { createEditorExtensions } from '../src/editor/extensions';
import {
  classifyClipboardContent,
  type ClipboardTextKind,
} from '../src/editor/clipboard-content';
import { ImageAssetController, type ImageAssetHost } from '../src/images/image-asset-controller';
import type { ImageAsset, ImageGateway } from '../src/images/image-bridge';
import { ModalHost, preloadModalRuntime } from '../src/ui/modal';
import { openImageManager, type ImageManagerOptions } from '../src/ui/image-manager';

const webviewMock = vi.hoisted(() => ({
  handler: null as ((event: unknown) => void) | null,
  attachError: null as Error | null,
  listenCalls: 0,
  unlistenCalls: 0,
}));

vi.mock('@tauri-apps/api/webview', () => ({
  getCurrentWebview: () => ({
    onDragDropEvent: async (handler: (event: unknown) => void) => {
      webviewMock.listenCalls += 1;
      if (webviewMock.attachError) {
        throw webviewMock.attachError;
      }
      webviewMock.handler = handler;
      return () => {
        webviewMock.unlistenCalls += 1;
      };
    },
  }),
}));

function emitWebviewEvent(payload: unknown): void {
  const handler = webviewMock.handler as ((event: { payload: unknown }) => void) | null;
  handler?.({ payload });
}
import {
  areBytesEqual,
  classifyImageAssets,
  collectClipboardImageFiles,
  collectDroppedImageFiles,
  decodeBase64,
  encodeBase64,
  escapeMarkdownAlt,
  extractMarkdownImageSources,
  fileNameOfPath,
  formatAssetDestination,
  formatBytes,
  hasFileTransferPayload,
  imageAltFromFileName,
  isDroppableImageFile,
  isImageFileLike,
  isImageFileName,
  isImageFilePath,
  isImageMimeType,
  isSupportedImageMimeType,
  mimeTypeForFileName,
  normalizeAssetReference,
  normalizeRenamedImageFileName,
  parseRelativeAssetReferences,
  planImageReferenceRewrite,
  renameRichImageReferences,
  replaceImageReferencesInMarkdown,
  sanitizeAltText,
  sanitizeImageFileName,
  type ImageReferenceMatchOptions,
} from '../src/images/image-assets';

/* -------------------------------------------------------------------------- */
/* Shared test fixtures                                                       */
/* -------------------------------------------------------------------------- */

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length) {
    const cleanup = cleanups.pop();
    try {
      cleanup?.();
    } catch {
      // Best-effort test cleanup.
    }
  }
  document.body.innerHTML = '';
});

function utf8(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

function b64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

function makeFile(
  name: string,
  content: string | Uint8Array = 'image-bytes',
  type = 'image/png',
  lastModified = 1_700_000_000_000,
): File {
  const file = new File([content as BlobPart], name, { type, lastModified });
  if (typeof (file as File & { arrayBuffer?: unknown }).arrayBuffer !== 'function') {
    const bytes = typeof content === 'string' ? utf8(content) : content;
    Object.defineProperty(file, 'arrayBuffer', {
      configurable: true,
      value: async () => bytes.slice().buffer as ArrayBuffer,
    });
  }
  return file;
}

function flushMicrotasks(): Promise<void> {
  return (async () => {
    for (let i = 0; i < 12; i += 1) {
      await Promise.resolve();
    }
  })();
}

function createDeferred(): { promise: Promise<void>; resolve: () => void; reject: (error: unknown) => void } {
  let resolveFn!: () => void;
  let rejectFn!: (error: unknown) => void;
  const promise = new Promise<void>((resolve, reject) => {
    resolveFn = () => resolve();
    rejectFn = (error: unknown) => reject(error);
  });
  return { promise, resolve: resolveFn, reject: rejectFn };
}

interface SaveCall {
  documentPath: string;
  dataBase64: string;
  suggestedName: string | null | undefined;
}

interface ImportCall {
  documentPath: string;
  sourcePath: string;
}

interface GatewayOverrides {
  save?: (documentPath: string, dataBase64: string, suggestedName?: string | null) => Promise<ImageAsset>;
  importFile?: (documentPath: string, sourcePath: string) => Promise<ImageAsset>;
  list?: (documentPath: string) => Promise<ImageAsset[]>;
  rename?: (documentPath: string, relativePath: string, newFileName: string) => Promise<string>;
  trash?: (documentPath: string, relativePaths: string[]) => Promise<string[]>;
}

function createFakeGateway(overrides: GatewayOverrides = {}) {
  const calls = {
    save: [] as SaveCall[],
    importFile: [] as ImportCall[],
    list: [] as string[],
    rename: [] as Array<{ documentPath: string; relativePath: string; newFileName: string }>,
    trash: [] as Array<{ documentPath: string; relativePaths: string[] }>,
  };
  let savedCounter = 0;
  const gateway: ImageGateway = {
    async saveImageAsset(documentPath, dataBase64, suggestedName) {
      calls.save.push({ documentPath, dataBase64, suggestedName });
      if (overrides.save) {
        return overrides.save(documentPath, dataBase64, suggestedName);
      }
      savedCounter += 1;
      const fileName = `saved-${savedCounter}.png`;
      return { relativePath: `assets/${fileName}`, fileName, bytes: dataBase64.length, mime: 'image/png' };
    },
    async importImageAssetFile(documentPath, sourcePath) {
      calls.importFile.push({ documentPath, sourcePath });
      if (overrides.importFile) {
        return overrides.importFile(documentPath, sourcePath);
      }
      const fileName = fileNameOfPath(sourcePath);
      return { relativePath: `assets/${fileName}`, fileName, bytes: 12, mime: 'image/png' };
    },
    async listImageAssets(documentPath) {
      calls.list.push(documentPath);
      return overrides.list ? overrides.list(documentPath) : [];
    },
    async renameImageAsset(documentPath, relativePath, newFileName) {
      calls.rename.push({ documentPath, relativePath, newFileName });
      return overrides.rename
        ? overrides.rename(documentPath, relativePath, newFileName)
        : `assets/${newFileName}`;
    },
    async trashImageAssets(documentPath, relativePaths) {
      calls.trash.push({ documentPath, relativePaths });
      return overrides.trash ? overrides.trash(documentPath, relativePaths) : [...relativePaths];
    },
  };
  return { gateway, calls };
}

interface FakeChain {
  focus(): FakeChain;
  setImage(attrs: { src: string; alt?: string }): FakeChain;
  run(): boolean;
}

interface FakeEditorBundle {
  editor: Editor;
  dom: HTMLElement;
  images: Array<{ src: string; alt: string }>;
  calls: string[];
  setRunResult(value: boolean): void;
}

function createFakeEditor(): FakeEditorBundle {
  const dom = document.createElement('div');
  dom.className = 'ProseMirror';
  dom.setAttribute('contenteditable', 'true');
  const images: Array<{ src: string; alt: string }> = [];
  const calls: string[] = [];
  let runResult = true;
  const chain: FakeChain = {
    focus() {
      calls.push('focus');
      return chain;
    },
    setImage(attrs) {
      calls.push('setImage');
      images.push({ src: attrs.src, alt: attrs.alt ?? '' });
      return chain;
    },
    run() {
      calls.push('run');
      return runResult;
    },
  };
  const editor = {
    view: { dom },
    isDestroyed: false,
    chain: () => chain,
  } as unknown as Editor;
  return {
    editor,
    dom,
    images,
    calls,
    setRunResult(value: boolean) {
      runResult = value;
    },
  };
}

interface HostFixture {
  pane: HTMLElement;
  editorDom: HTMLElement;
  textarea: HTMLTextAreaElement;
  fakeEditor: FakeEditorBundle;
  state: {
    docPath: string | null;
    mode: 'wysiwyg' | 'source';
    editor: Editor | null;
    textarea: HTMLTextAreaElement | null;
    toasts: Array<{ message: string; kind: 'success' | 'info' | 'error' }>;
  };
  host: ImageAssetHost;
}

function createHost(): HostFixture {
  document.body.innerHTML = '';
  const pane = document.createElement('main');
  pane.id = 'editor-pane';
  const fakeEditor = createFakeEditor();
  const textarea = document.createElement('textarea');
  textarea.id = 'source-editor';
  pane.append(fakeEditor.dom, textarea);
  document.body.append(pane);
  const state: HostFixture['state'] = {
    docPath: 'C:\\docs\\note.md',
    mode: 'wysiwyg',
    editor: fakeEditor.editor,
    textarea,
    toasts: [],
  };
  const host: ImageAssetHost = {
    getDocumentPath: () => state.docPath,
    getMode: () => state.mode,
    getEditor: () => state.editor,
    getSourceTextarea: () => state.textarea,
    onToast: (message, kind) => {
      state.toasts.push({ message, kind });
    },
    dropTarget: pane,
  };
  return {
    pane,
    editorDom: fakeEditor.dom,
    textarea,
    fakeEditor,
    state,
    host,
  };
}

function track(controller: ImageAssetController): ImageAssetController {
  cleanups.push(() => controller.dispose());
  return controller;
}

type FakeExecMode = 'native' | 'native-no-event' | 'false' | 'throw' | 'missing';

interface FakeExecCall {
  command: string;
  value: string | undefined;
  from: number;
  to: number;
}

interface FakeTextareaExec {
  mode: FakeExecMode;
  calls: FakeExecCall[];
  restore(): void;
}

/**
 * Minimal document.execCommand('insertText') stand-in for happy-dom, which
 * has no editing command. `native` mimics Chromium: replace the focused
 * textarea's selected range, move the caret and emit one bubbling input event.
 */
function installFakeTextareaExec(mode: FakeExecMode = 'native'): FakeTextareaExec {
  const doc = document as Document & { execCommand?: unknown };
  const original = Object.getOwnPropertyDescriptor(doc, 'execCommand');
  const record: FakeTextareaExec = {
    mode,
    calls: [],
    restore() {
      if (original) {
        Object.defineProperty(doc, 'execCommand', original);
      } else {
        delete (doc as unknown as Record<string, unknown>).execCommand;
      }
    },
  };
  const fake = mode === 'missing'
    ? undefined
    : (command: string, _showUI?: boolean, value?: string): boolean => {
        const active = doc.activeElement;
        const target = active instanceof HTMLTextAreaElement ? active : null;
        const from = target ? target.selectionStart : -1;
        const to = target ? target.selectionEnd : -1;
        record.calls.push({ command, value, from, to });
        if (!target || command !== 'insertText') {
          return false;
        }
        if (record.mode === 'throw') {
          throw new Error('execCommand failed');
        }
        if (record.mode === 'false') {
          return false;
        }
        const text = typeof value === 'string' ? value : '';
        target.value = target.value.slice(0, from) + text + target.value.slice(to);
        const caret = from + text.length;
        target.setSelectionRange(caret, caret);
        if (record.mode !== 'native-no-event') {
          target.dispatchEvent(new Event('input', { bubbles: true }));
        }
        return true;
      };
  Object.defineProperty(doc, 'execCommand', {
    configurable: true,
    writable: true,
    value: fake,
  });
  cleanups.push(() => record.restore());
  return record;
}

interface FakeClipboardItem {
  kind: string;
  type: string;
  getAsFile(): File | null;
}

function fileItem(file: File, type?: string): FakeClipboardItem {
  return { kind: 'file', type: type ?? file.type, getAsFile: () => file };
}

function textItem(type: string): FakeClipboardItem {
  return { kind: 'string', type, getAsFile: () => null };
}

function dispatchPaste(
  target: EventTarget,
  clipboard: unknown,
): Event {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { configurable: true, value: clipboard });
  target.dispatchEvent(event);
  return event;
}

const PREVIEW_PNG_BYTES = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);

/** Synthetic clipboard mirroring what Office hands to a real paste event. */
function makeClipboard(payload: {
  text?: string;
  html?: string;
  uriList?: string;
  files?: File[];
} = {}): DataTransfer {
  const clipboard = new DataTransfer();
  if (payload.text !== undefined) clipboard.setData('text/plain', payload.text);
  if (payload.html !== undefined) clipboard.setData('text/html', payload.html);
  if (payload.uriList !== undefined) clipboard.setData('text/uri-list', payload.uriList);
  for (const file of payload.files ?? []) clipboard.items.add(file);
  return clipboard;
}

function previewImage(name = 'image.png', bytes: Uint8Array = PREVIEW_PNG_BYTES): File {
  return new File([bytes as BlobPart], name, { type: 'image/png', lastModified: 1_700_000_000_000 });
}

interface FakeTransfer {
  types?: string[];
  items?: Array<{ kind: string; type?: string; getAsFile?: () => File | null }>;
  files?: File[];
  dropEffect?: string;
}

function dispatchDrag(target: EventTarget, type: 'dragover' | 'drop', transfer: FakeTransfer): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { configurable: true, value: transfer });
  target.dispatchEvent(event);
  return event;
}

/* -------------------------------------------------------------------------- */
/* Pure helpers: bytes / MIME / sanitising / formatting                       */
/* -------------------------------------------------------------------------- */

describe('image byte helpers', () => {
  it('base64 encodes ASCII, UTF-8 bytes, ArrayBuffers, views and large inputs', () => {
    expect(encodeBase64(new Uint8Array())).toBe('');
    expect(encodeBase64(utf8('hello'))).toBe('aGVsbG8=');

    const unicode = utf8('你好，Lullquill ✍️');
    expect(encodeBase64(unicode)).toBe(b64(unicode));
    expect(encodeBase64(unicode.slice().buffer as ArrayBuffer)).toBe(b64(unicode));
    expect(decodeBase64(encodeBase64(unicode))).toEqual(unicode);

    // Spans several 32 KiB chunks, so a naive `fromCharCode(...bytes)` would
    // overflow the call stack long before this size.
    const large = new Uint8Array(80_000);
    for (let i = 0; i < large.length; i += 1) {
      large[i] = (i * 31 + 7) & 0xff;
    }
    expect(encodeBase64(large)).toBe(b64(large));
    expect(encodeBase64(large.buffer)).toBe(b64(large));

    // Typed-array views must respect byteOffset/byteLength rather than the
    // whole backing buffer.
    const backing = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const view = backing.subarray(2, 8);
    expect(encodeBase64(view)).toBe(b64(new Uint8Array([2, 3, 4, 5, 6, 7])));
    expect(encodeBase64(backing.buffer)).toBe(b64(backing));
  });

  it('detects raster image names and MIME types', () => {
    expect(mimeTypeForFileName('photo.PNG')).toBe('image/png');
    expect(mimeTypeForFileName('photo.jpg')).toBe('image/jpeg');
    expect(mimeTypeForFileName('photo.JPEG')).toBe('image/jpeg');
    expect(mimeTypeForFileName('anim.gif')).toBe('image/gif');
    expect(mimeTypeForFileName('pic.webp')).toBe('image/webp');
    expect(mimeTypeForFileName('old.bmp')).toBe('image/bmp');
    expect(mimeTypeForFileName('notes.txt')).toBeNull();
    expect(mimeTypeForFileName('vector.svg')).toBeNull();
    expect(mimeTypeForFileName('no-extension')).toBeNull();

    expect(isImageFileName('assets/a.PNG')).toBe(true);
    expect(isImageFileName('assets/a.svg')).toBe(false);
    expect(isImageFilePath('C:\\Users\\me\\Pictures\\shot.JPG')).toBe(true);
    expect(isImageFilePath('C:\\Users\\me\\notes.md')).toBe(false);

    expect(isImageMimeType('image/png')).toBe(true);
    expect(isImageMimeType('IMAGE/SVG+XML')).toBe(true);
    expect(isImageMimeType('text/plain')).toBe(false);
    expect(isSupportedImageMimeType('image/webp')).toBe(true);
    expect(isSupportedImageMimeType('image/jpeg; charset=binary')).toBe(true);
    expect(isSupportedImageMimeType('image/svg+xml')).toBe(false);

    expect(isImageFileLike({ type: 'image/png', name: 'whatever' })).toBe(true);
    expect(isImageFileLike({ type: 'image/svg+xml', name: 'vector.svg' })).toBe(true);
    expect(isImageFileLike({ type: '', name: 'Screenshot.PNG' })).toBe(true);
    expect(isImageFileLike({ type: '   ', name: 'photo.webp' })).toBe(true);
    expect(isImageFileLike({ type: '', name: 'notes.txt' })).toBe(false);
    expect(isImageFileLike({ type: 'text/plain', name: 'fake.png' })).toBe(false);
    expect(isDroppableImageFile({ type: 'application/octet-stream', name: 'a.jpg' })).toBe(true);
    expect(isDroppableImageFile({ type: 'application/octet-stream', name: 'a.txt' })).toBe(false);
    expect(isDroppableImageFile({ type: 'text/plain', name: 'a.png' })).toBe(false);
  });

  it('sanitises alt text and file names', () => {
    expect(sanitizeAltText('  hello\n\tworld  ')).toBe('hello world');
    expect(sanitizeAltText('a\u0000b\u200bc')).toBe('a b c');
    expect(sanitizeAltText(null)).toBe('');
    expect(sanitizeAltText('x'.repeat(260))).toHaveLength(200);

    expect(imageAltFromFileName('assets/My Photo.PNG')).toBe('My Photo');
    expect(imageAltFromFileName('屏幕 截图 (2).png')).toBe('屏幕 截图 (2)');
    expect(imageAltFromFileName('')).toBe('图片');
    expect(escapeMarkdownAlt('a[b]\\c')).toBe('a\\[b\\]\\\\c');

    expect(sanitizeImageFileName('../../My Photo (1).PNG')).toBe('My-Photo-1.png');
    expect(sanitizeImageFileName('..\\..\\evil.webp')).toBe('evil.webp');
    expect(sanitizeImageFileName('  我的 截图 2026.JPG ')).toBe('我的-截图-2026.jpg');
    expect(sanitizeImageFileName('CON.png')).toBe('_CON.png');
    expect(sanitizeImageFileName('aux')).toBe('_aux.png');
    expect(sanitizeImageFileName('???')).toBe('image.png');
    expect(sanitizeImageFileName('photo', 'jpeg')).toBe('photo.jpeg');
    expect(sanitizeImageFileName('', '')).toBe('image.png');
    expect(sanitizeImageFileName('a/b/c.GIF')).toBe('c.gif');
  });

  it('validates rename input and fills in a missing extension', () => {
    expect(normalizeRenamedImageFileName('新名字', 'old.png')).toEqual({ ok: true, fileName: '新名字.png' });
    expect(normalizeRenamedImageFileName('New Photo.PNG', 'old.png')).toEqual({
      ok: true,
      fileName: 'New-Photo.png',
    });
    expect(normalizeRenamedImageFileName('', 'old.png')).toEqual({ ok: false, error: '文件名不能为空' });
    expect(normalizeRenamedImageFileName('../escape.png', 'old.png').ok).toBe(false);
    // The backend accepts any supported raster extension; the frontend mirrors that.
    expect(normalizeRenamedImageFileName('photo.jpg', 'old.png')).toEqual({
      ok: true,
      fileName: 'photo.jpg',
    });
    expect(normalizeRenamedImageFileName('photo.svg', 'old.png').ok).toBe(false);
  });

  it('formats byte sizes with binary units', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(-10)).toBe('0 B');
    expect(formatBytes(Number.NaN)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1023)).toBe('1023 B');
    expect(formatBytes(1024)).toBe('1 KB');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(2048)).toBe('2 KB');
    expect(formatBytes(1024 * 1024)).toBe('1 MB');
    expect(formatBytes(20 * 1024 * 1024)).toBe('20 MB');
  });

  it('formats and normalizes asset destinations', () => {
    expect(formatAssetDestination('assets/a.png')).toBe('assets/a.png');
    expect(formatAssetDestination('assets/my photo (1).png')).toBe('assets/my%20photo%20(1).png');
    expect(formatAssetDestination('assets/a_(b).png')).toBe('assets/a_(b).png');
    expect(formatAssetDestination('assets/a_(b.png')).toBe('assets/a_%28b.png');
    expect(formatAssetDestination('assets/图片.png')).toBe('assets/图片.png');

    expect(normalizeAssetReference('assets/a.png')).toBe('assets/a.png');
    expect(normalizeAssetReference('./assets/a.png')).toBe('assets/a.png');
    expect(normalizeAssetReference('assets/my%20photo.png')).toBe('assets/my photo.png');
    expect(normalizeAssetReference('<assets/my photo.png>')).toBe('assets/my photo.png');
    expect(normalizeAssetReference('assets/a.png?size=large#top')).toBe('assets/a.png');
    expect(normalizeAssetReference('assets/sub/a.PNG')).toBe('assets/sub/a.PNG');
    expect(normalizeAssetReference('https://example.com/assets/a.png')).toBeNull();
    expect(normalizeAssetReference('data:image/png;base64,AAAA')).toBeNull();
    expect(normalizeAssetReference('../assets/a.png')).toBeNull();
    expect(normalizeAssetReference('assets/../a.png')).toBeNull();
    expect(normalizeAssetReference('other/a.png')).toBeNull();
    expect(normalizeAssetReference('assets/a.svg')).toBeNull();
    expect(normalizeAssetReference('')).toBeNull();
  });
});

/* -------------------------------------------------------------------------- */
/* Pure helpers: Markdown references                                          */
/* -------------------------------------------------------------------------- */

describe('Markdown image reference parsing', () => {
  const markdown = [
    '# 资源',
    '',
    '![封面](assets/cover.png)',
    '![重复](./assets/cover.png "标题")',
    '[普通链接](assets/link-only.png)',
    '![空格](<assets/my photo.png>)',
    '![编码](./assets/my%20photo.png)',
    '![括号](assets/a_(b).png)',
    '![远程](https://example.com/assets/remote.png)',
    '![数据](data:image/png;base64,AAAA)',
    '![上级](../assets/outside.png)',
    '\\![转义](assets/escaped.png)',
    '行内代码 `<img src="assets/code-inline.png">` 与 `![代码图](assets/code-inline2.png)`。',
    '<!-- ![注释图](assets/comment.png) <img src="assets/comment2.png"> -->',
    '',
    '```md',
    '![围栏](assets/fenced.png)',
    '```',
    '',
    '~~~',
    '![波浪围栏](assets/tilde.png)',
    '~~~',
    '',
    '<img alt="HTML" src="assets/html.png" />',
    '![引用][logo]',
    '![折叠][]',
    '![短引用]',
    '',
    '[logo]: assets/logo.gif "标志"',
    '[折叠]: ./assets/collapsed.webp',
    '[短引用]: <assets/short bmp.bmp>',
    '[未使用]: assets/unused-definition.png',
    '[链接]: assets/not-image-link.png',
  ].join('\n');

  it('extracts local asset references with titles, angle brackets and encodings', () => {
    expect(parseRelativeAssetReferences(markdown)).toEqual([
      'assets/cover.png',
      'assets/my photo.png',
      'assets/a_(b).png',
      'assets/html.png',
      'assets/logo.gif',
      'assets/collapsed.webp',
      'assets/short bmp.bmp',
    ]);
  });

  it('keeps external/data sources in the raw extraction but skips code, comments and links', () => {
    const sources = extractMarkdownImageSources(markdown);
    expect(sources).toContain('https://example.com/assets/remote.png');
    expect(sources).toContain('data:image/png;base64,AAAA');
    expect(sources).toContain('../assets/outside.png');
    for (const ignored of [
      'assets/link-only.png',
      'assets/escaped.png',
      'assets/code-inline.png',
      'assets/code-inline2.png',
      'assets/comment.png',
      'assets/comment2.png',
      'assets/fenced.png',
      'assets/tilde.png',
      'assets/unused-definition.png',
      'assets/not-image-link.png',
    ]) {
      expect(sources).not.toContain(ignored);
    }
  });

  it('detects file payloads on clipboard/drop transfers', () => {
    const png = makeFile('shot.png', 'x', 'image/png');
    const txt = makeFile('notes.txt', 'x', 'text/plain');
    const emptyType = makeFile('clip.PNG', 'x', '');
    const items = {
      length: 4,
      0: textItem('text/plain'),
      1: { kind: 'file', type: 'image/png', getAsFile: () => png },
      2: { kind: 'file', type: 'image/png', getAsFile: () => png },
      3: { kind: 'file', type: '', getAsFile: () => emptyType },
      item(index: number) {
        return (this as unknown as Record<number, FakeClipboardItem>)[index] ?? null;
      },
    };
    // Plain object list without .item()/.length methods is tolerated too.
    const collected = collectClipboardImageFiles({ items, files: [png, txt] } as unknown as DataTransfer);
    expect(collected).toEqual([png, emptyType]);

    // Separate File wrappers for the same clipboard payload (MIME only on the
    // item, empty on the File) must still collapse to a single paste.
    const itemWrapper = makeFile('clip-wrapper.png', 'abc', '');
    const fileWrapper = makeFile('clip-wrapper.png', 'abc', '');
    const deduped = collectClipboardImageFiles({
      items: [{ kind: 'file', type: 'image/png', getAsFile: () => itemWrapper }],
      files: [fileWrapper],
    } as unknown as DataTransfer);
    expect(deduped).toHaveLength(1);
    expect(deduped[0].name).toBe('clip-wrapper.png');

    // An anonymous item wrapper exposed under a real name in .files is one file too.
    const anonymousWrapper = makeFile('', 'abcd', '');
    const namedWrapper = makeFile('named.png', 'abcd', '');
    const anonymous = collectClipboardImageFiles({
      items: [{ kind: 'file', type: 'image/png', getAsFile: () => anonymousWrapper }],
      files: [namedWrapper],
    } as unknown as DataTransfer);
    expect(anonymous).toHaveLength(1);

    expect(collectDroppedImageFiles({ files: [txt] } as unknown as DataTransfer)).toEqual([]);

    const octet = makeFile('blob.webp', 'x', 'application/octet-stream');
    expect(collectClipboardImageFiles({ files: [octet] } as unknown as DataTransfer)).toEqual([]);
    expect(collectDroppedImageFiles({ files: [octet] } as unknown as DataTransfer)).toEqual([octet]);

    expect(hasFileTransferPayload({ types: ['Files'], files: [] } as unknown as DataTransfer)).toBe(true);
    expect(hasFileTransferPayload({ types: ['text/plain'], files: [] } as unknown as DataTransfer)).toBe(false);
    expect(hasFileTransferPayload({ types: [], files: [png] } as unknown as DataTransfer)).toBe(true);
    expect(hasFileTransferPayload(null)).toBe(false);
  });
});

describe('Markdown reference replacement', () => {
  const source = [
    '# 图片',
    '',
    '![封面](assets/a.png)',
    '![带标题](./assets/a.png "标题")',
    '![尖括号](<assets/a.png>)',
    '![其他](assets/aa.png)',
    '![子目录](assets/sub/a.png)',
    '![后缀](assets/a.png.bak)',
    '[普通链接](assets/a.png)',
    '',
    '[引用图]: assets/a.png "引用标题"',
    '',
    '<img src="assets/a.png" alt="html">',
    "<img src='./assets/a.png'>",
    '文字里的 assets/a.png 不改写。',
    '',
    '```md',
    '![代码](assets/a.png)',
    '```',
    '',
    '行内 `![代码](assets/a.png)` 也不改。',
  ].join('\n');

  it('replaces only exact image references and preserves titles/code/links', () => {
    const replaced = replaceImageReferencesInMarkdown(source, 'assets/a.png', 'assets/b.png');
    expect(replaced).toContain('![封面](assets/b.png)');
    expect(replaced).toContain('![带标题](assets/b.png "标题")');
    expect(replaced).toContain('![尖括号](<assets/b.png>)');
    expect(replaced).toContain('![其他](assets/aa.png)');
    expect(replaced).toContain('![子目录](assets/sub/a.png)');
    expect(replaced).toContain('![后缀](assets/a.png.bak)');
    expect(replaced).toContain('[普通链接](assets/a.png)');
    expect(replaced).toContain('[引用图]: assets/b.png "引用标题"');
    expect(replaced).toContain('<img src="assets/b.png" alt="html">');
    expect(replaced).toContain("<img src='assets/b.png'>");
    expect(replaced).toContain('文字里的 assets/a.png 不改写。');
    expect(replaced).toContain('```md\n![代码](assets/a.png)\n```');
    expect(replaced).toContain('行内 `![代码](assets/a.png)` 也不改。');
    expect(replaceImageReferencesInMarkdown(replaced, 'assets/a.png', 'assets/b.png')).toBe(replaced);
  });

  it('handles encoded and angle-bracket destinations with spaces', () => {
    expect(
      replaceImageReferencesInMarkdown('![图](<assets/my photo.png> "T")', 'assets/my photo.png', 'assets/new photo.png'),
    ).toBe('![图](<assets/new photo.png> "T")');
    expect(
      replaceImageReferencesInMarkdown('![图](assets/my%20photo.png)', 'assets/my photo.png', 'assets/new photo.png'),
    ).toBe('![图](assets/new%20photo.png)');
    expect(replaceImageReferencesInMarkdown(source, 'assets/a.png', 'assets/a.png')).toBe(source);
    expect(replaceImageReferencesInMarkdown(source, 'assets/a.png', '')).toBe(source);
  });
});

describe('rich editor rename transaction', () => {
  function makeEditor(markdown: string) {
    const element = document.createElement('div');
    document.body.appendChild(element);
    const state = { updates: 0 };
    const editor = new Editor({
      element,
      extensions: createEditorExtensions(),
      content: markdown,
      contentType: 'markdown',
      onUpdate: () => {
        state.updates += 1;
      },
    });
    cleanups.push(() => editor.destroy());
    cleanups.push(() => element.remove());
    return { editor, state };
  }

  it('updates matching image nodes in one transaction and preserves alt/title/other nodes', () => {
    const markdown = [
      '![第一张](assets/old.png)',
      '',
      '![第二张](./assets/old.png "旧标题")',
      '',
      '![其他](assets/older.png)',
      '',
      '[链接](assets/old.png)',
    ].join('\n');
    const { editor, state } = makeEditor(markdown);
    const updatesBefore = state.updates;

    const changed = renameRichImageReferences(editor, 'assets/old.png', 'assets/new.png');
    expect(changed).toBe(2);
    expect(state.updates - updatesBefore).toBe(1);

    const images: Array<{ src: unknown; alt: unknown; title: unknown }> = [];
    const hrefs: string[] = [];
    editor.state.doc.descendants(node => {
      if (node.type.name === 'image') {
        images.push({ src: node.attrs.src, alt: node.attrs.alt, title: node.attrs.title });
      }
      const link = node.marks.find(mark => mark.type.name === 'link');
      if (link) {
        hrefs.push(String(link.attrs.href));
      }
    });
    expect(images).toEqual([
      { src: 'assets/new.png', alt: '第一张', title: null },
      { src: 'assets/new.png', alt: '第二张', title: '旧标题' },
      { src: 'assets/older.png', alt: '其他', title: null },
    ]);
    expect(hrefs).toEqual(['assets/old.png']);

    // Nothing left to rename → no second transaction, no extra update event.
    const updatesAfterFirst = state.updates;
    expect(renameRichImageReferences(editor, 'assets/old.png', 'assets/new.png')).toBe(0);
    expect(renameRichImageReferences(editor, 'assets/missing.png', 'assets/x.png')).toBe(0);
    expect(state.updates).toBe(updatesAfterFirst);
  });
});

describe('asset classification', () => {
  it('splits referenced, unreferenced and missing assets', () => {
    const assets: ImageAsset[] = [
      { relativePath: 'assets/cover.png', fileName: 'cover.png', bytes: 2048, mime: 'image/png' },
      { relativePath: 'assets/unused.png', fileName: 'unused.png', bytes: 1536, mime: 'image/png' },
      { relativePath: 'assets/html.png', fileName: 'html.png', bytes: 900, mime: 'image/png' },
      { relativePath: 'assets/logo.gif', fileName: 'logo.gif', bytes: 1024, mime: 'image/gif' },
      { relativePath: 'assets/space photo.png', fileName: 'space photo.png', bytes: 4096, mime: 'image/png' },
      { relativePath: 'assets/Case.PNG', fileName: 'Case.PNG', bytes: 300, mime: 'image/png' },
      { relativePath: 'assets/code-only.png', fileName: 'code-only.png', bytes: 100, mime: 'image/png' },
    ];
    const markdown = [
      '![一](assets/cover.png)',
      '![二](./assets/cover.png "T")',
      '<img src="assets/html.png">',
      '![引用][logo]',
      '[logo]: assets/logo.gif',
      '![空格](<assets/space photo.png>)',
      '![大小写](assets/case.png)',
      '![缺失](assets/missing.png)',
      '![缺失重复](./assets/missing.png)',
      '![远程](https://example.com/assets/unused.png)',
      '```md',
      '![代码示例](assets/code-only.png)',
      '```',
    ].join('\n');

    const result = classifyImageAssets(assets, markdown, { caseInsensitive: true });
    expect(result.referenced.map(asset => asset.relativePath)).toEqual([
      'assets/cover.png',
      'assets/html.png',
      'assets/logo.gif',
      'assets/space photo.png',
      'assets/Case.PNG',
      // Code examples are protected conservatively by the raw mention check.
      'assets/code-only.png',
    ]);
    expect(result.unused.map(asset => asset.relativePath)).toEqual(['assets/unused.png']);
    expect(result.unreferenced).toBe(result.unused);
    expect(result.missing).toEqual([
      { relativePath: 'assets/missing.png', fileName: 'missing.png', status: 'missing' },
    ]);
    expect(result.rows.find(row => row.relativePath === 'assets/cover.png')?.referenceCount).toBe(2);
    expect(result.rows.find(row => row.relativePath === 'assets/unused.png')?.status).toBe('unused');
    expect(result.rows.find(row => row.relativePath === 'assets/unused.png')?.referenceCount).toBe(0);
  });

  it('treats plain prose and code mentions as referenced for safety', () => {
    const assets: ImageAsset[] = [
      { relativePath: 'assets/mentioned.png', fileName: 'mentioned.png', bytes: 10, mime: 'image/png' },
    ];
    const result = classifyImageAssets(assets, '手动引用路径 assets/mentioned.png 的说明。');
    expect(result.unused).toEqual([]);
    expect(result.referenced).toHaveLength(1);
    // Even mentions inside inline code / fenced code conservatively protect
    // the asset from cleanup (rename rewriting still leaves code untouched).
    expect(classifyImageAssets(assets, '`assets/mentioned.png`').unused).toEqual([]);
    expect(classifyImageAssets(assets, '`assets/mentioned.png`').referenced).toHaveLength(1);
    expect(classifyImageAssets(assets, '```md\n![x](assets/mentioned.png)\n```').referenced).toHaveLength(1);
  });
});

/* -------------------------------------------------------------------------- */
/* Controller: paste / drop / native import                                   */
/* -------------------------------------------------------------------------- */

describe('ImageAssetController clipboard paste', () => {
  it('saves a pasted image and inserts it into the rich editor', async () => {
    const fixture = createHost();
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(fixture.host, { gateway }));
    const file = makeFile('photo.png', 'png-bytes', 'image/png');
    let bubbled = 0;
    fixture.editorDom.addEventListener('paste', () => {
      bubbled += 1;
    });

    const event = dispatchPaste(fixture.editorDom, {
      items: [textItem('text/plain'), fileItem(file)],
      files: [file],
    });
    expect(event.defaultPrevented).toBe(true);
    expect(bubbled).toBe(0);

    await controller.whenIdle();
    expect(calls.save).toHaveLength(1);
    expect(calls.save[0].documentPath).toBe('C:\\docs\\note.md');
    expect(calls.save[0].suggestedName).toBe('photo.png');
    expect(calls.save[0].dataBase64).toBe(b64(utf8('png-bytes')));
    expect(fixture.fakeEditor.images).toEqual([{ src: 'assets/saved-1.png', alt: 'photo' }]);
    expect(fixture.fakeEditor.calls).toEqual(['focus', 'setImage', 'run']);
    expect(fixture.state.toasts).toEqual([]);
  });

  it('processes multiple pasted files sequentially and resolves their defaults in order', async () => {
    const fixture = createHost();
    const firstGate = createDeferred();
    const events: string[] = [];
    let counter = 0;
    const { gateway, calls } = createFakeGateway({
      async save(_documentPath, dataBase64) {
        counter += 1;
        const index = counter;
        events.push(`start-${index}`);
        if (index === 1) {
          await firstGate.promise;
        }
        events.push(`end-${index}`);
        const fileName = `seq-${index}.png`;
        return { relativePath: `assets/${fileName}`, fileName, bytes: dataBase64.length, mime: 'image/png' };
      },
    });
    const controller = track(new ImageAssetController(fixture.host, { gateway }));
    const first = makeFile('first.png', 'one', 'image/png');
    const second = makeFile('second shot.jpg', 'two', 'image/jpeg');
    const event = dispatchPaste(fixture.editorDom, { items: [], files: [first, second] });
    expect(event.defaultPrevented).toBe(true);

    await flushMicrotasks();
    expect(events).toEqual(['start-1']);
    expect(calls.save).toHaveLength(1);
    expect(fixture.fakeEditor.images).toEqual([]);
    expect(controller.isImporting).toBe(true);

    firstGate.resolve();
    await controller.whenIdle();
    expect(events).toEqual(['start-1', 'end-1', 'start-2', 'end-2']);
    expect(calls.save).toHaveLength(2);
    expect(calls.save[0]).toMatchObject({ dataBase64: b64(utf8('one')), suggestedName: 'first.png' });
    expect(calls.save[1]).toMatchObject({ dataBase64: b64(utf8('two')), suggestedName: 'second shot.jpg' });
    expect(fixture.fakeEditor.images).toEqual([
      { src: 'assets/seq-1.png', alt: 'first' },
      { src: 'assets/seq-2.png', alt: 'second shot' },
    ]);
    expect(fixture.fakeEditor.calls).toEqual(['focus', 'setImage', 'run', 'focus', 'setImage', 'run']);
    expect(controller.isImporting).toBe(false);
  });

  it('inserts Markdown at the source textarea caret and emits a bubbling input event', async () => {
    const fixture = createHost();
    fixture.state.mode = 'source';
    fixture.state.editor = null;
    fixture.textarea.value = 'hello world';
    fixture.textarea.setSelectionRange(5, 5);
    const exec = installFakeTextareaExec();
    let inputEvents = 0;
    let bubbles = false;
    fixture.pane.addEventListener('input', event => {
      inputEvents += 1;
      bubbles = event.bubbles;
    });
    const { gateway } = createFakeGateway();
    const controller = track(new ImageAssetController(fixture.host, { gateway }));
    const file = makeFile('图示 1.png', 'source-bytes', 'image/png');
    const event = dispatchPaste(fixture.textarea, { items: [fileItem(file)], files: [file] });
    expect(event.defaultPrevented).toBe(true);

    await controller.whenIdle();
    expect(fixture.textarea.value).toBe('hello![图示 1](assets/saved-1.png) world');
    // Native editing pipeline: execCommand('insertText') is the only mutation,
    // and the helper's single native input event is not duplicated.
    expect(exec.calls).toEqual([
      { command: 'insertText', value: '![图示 1](assets/saved-1.png)', from: 5, to: 5 },
    ]);
    expect(inputEvents).toBe(1);
    expect(bubbles).toBe(true);
    expect(fixture.state.toasts).toEqual([]);
    expect(fixture.fakeEditor.images).toEqual([]);
  });

  it('inserts multiple source images sequentially and escapes Markdown brackets in alt', async () => {
    const fixture = createHost();
    fixture.state.mode = 'source';
    fixture.state.editor = null;
    fixture.textarea.value = '';
    fixture.textarea.setSelectionRange(0, 0);
    const exec = installFakeTextareaExec();
    let inputEvents = 0;
    fixture.textarea.addEventListener('input', () => {
      inputEvents += 1;
    });
    const { gateway } = createFakeGateway();
    const controller = track(new ImageAssetController(fixture.host, { gateway }));
    const files = [makeFile('a[b].png', 'one', 'image/png'), makeFile('b.png', 'two', 'image/png')];
    dispatchPaste(fixture.textarea, { items: [], files });

    await controller.whenIdle();
    expect(fixture.textarea.value).toBe('![a\\[b\\]](assets/saved-1.png)![b](assets/saved-2.png)');
    expect(exec.calls.map(call => call.command)).toEqual(['insertText', 'insertText']);
    expect(exec.calls.map(call => call.value)).toEqual([
      '![a\\[b\\]](assets/saved-1.png)',
      '![b](assets/saved-2.png)',
    ]);
    expect(inputEvents).toBe(2);
    expect(fixture.state.toasts).toEqual([]);
  });

  it('leaves non-image paste untouched, including text/plain files named like images', async () => {
    const fixture = createHost();
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(fixture.host, { gateway }));
    let bubbled = 0;
    fixture.editorDom.addEventListener('paste', () => {
      bubbled += 1;
    });

    const textEvent = dispatchPaste(fixture.editorDom, {
      items: [textItem('text/plain'), textItem('text/html')],
      files: [],
      types: ['text/plain', 'text/html'],
    });
    expect(textEvent.defaultPrevented).toBe(false);
    expect(bubbled).toBe(1);

    const fakeImage = makeFile('notes.png', 'plain text', 'text/plain');
    const fileEvent = dispatchPaste(fixture.editorDom, {
      items: [fileItem(fakeImage)],
      files: [fakeImage],
    });
    expect(fileEvent.defaultPrevented).toBe(false);
    expect(bubbled).toBe(2);

    // An image file pasted into an unrelated input outside the editor is not ours.
    const outside = document.createElement('input');
    document.body.append(outside);
    const outsideEvent = dispatchPaste(outside, { items: [], files: [makeFile('shot.png')] });
    expect(outsideEvent.defaultPrevented).toBe(false);

    await controller.whenIdle();
    expect(calls.save).toHaveLength(0);
    expect(fixture.fakeEditor.images).toEqual([]);
    expect(fixture.state.toasts).toEqual([]);
  });

  it('treats a file with empty MIME type and an image extension as an image paste', async () => {
    const fixture = createHost();
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(fixture.host, { gateway }));
    const file = makeFile('截图.PNG', 'empty-type-bytes', '');
    const event = dispatchPaste(fixture.editorDom, { items: [fileItem(file, '')], files: [] });
    expect(event.defaultPrevented).toBe(true);
    await controller.whenIdle();
    expect(calls.save).toHaveLength(1);
    expect(calls.save[0].suggestedName).toBe('截图.PNG');
    expect(fixture.fakeEditor.images).toEqual([{ src: 'assets/saved-1.png', alt: '截图' }]);
  });

  it('explains unsaved documents and does not save or insert', async () => {
    const fixture = createHost();
    fixture.state.docPath = null;
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(fixture.host, { gateway }));
    const file = makeFile('shot.png');
    const event = dispatchPaste(fixture.editorDom, { items: [fileItem(file)], files: [file] });
    expect(event.defaultPrevented).toBe(true);
    expect(fixture.state.toasts).toEqual([{ message: '请先保存文档后再粘贴图片', kind: 'info' }]);
    await controller.whenIdle();
    expect(calls.save).toHaveLength(0);
    expect(fixture.fakeEditor.images).toEqual([]);
  });

  it('falls back to a friendly notice in browser preview without a gateway', async () => {
    const fixture = createHost();
    // Real browser previews can never save a document path, so the preview
    // notice must win over the "save first" hint there.
    fixture.state.docPath = null;
    expect('__TAURI_INTERNALS__' in window).toBe(false);
    const controller = track(new ImageAssetController(fixture.host));
    const file = makeFile('shot.png');
    const event = dispatchPaste(fixture.editorDom, { items: [fileItem(file)], files: [file] });
    expect(event.defaultPrevented).toBe(true);
    expect(fixture.state.toasts).toEqual([{ message: '浏览器预览模式不支持保存本地图片', kind: 'info' }]);
    await controller.whenIdle();
    expect(fixture.fakeEditor.images).toEqual([]);
  });

  it('reports gateway failures as errors without inserting anything', async () => {
    const fixture = createHost();
    const { gateway, calls } = createFakeGateway({
      async save() {
        throw new Error('不支持的图片格式');
      },
    });
    const controller = track(new ImageAssetController(fixture.host, { gateway }));
    const file = makeFile('vector.svg', '<svg/>', 'image/svg+xml');
    dispatchPaste(fixture.editorDom, { items: [fileItem(file)], files: [file] });
    await controller.whenIdle();
    expect(calls.save).toHaveLength(1);
    expect(fixture.state.toasts).toEqual([{ message: '图片保存失败：不支持的图片格式', kind: 'error' }]);
    expect(fixture.fakeEditor.images).toEqual([]);
  });

  it('reports a missing editor instead of saving an orphan asset', async () => {
    const fixture = createHost();
    fixture.state.editor = null;
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(fixture.host, { gateway }));
    const file = makeFile('shot.png');
    const event = dispatchPaste(fixture.pane, { items: [fileItem(file)], files: [file] });
    expect(event.defaultPrevented).toBe(true);
    expect(fixture.state.toasts).toEqual([{ message: '编辑器尚未就绪，无法插入图片', kind: 'error' }]);
    await controller.whenIdle();
    expect(calls.save).toHaveLength(0);
  });

  it('stops before inserting if the document or mode changes while the save is in flight', async () => {
    const fixture = createHost();
    const gate = createDeferred();
    const { gateway, calls } = createFakeGateway({
      async save() {
        await gate.promise;
        return { relativePath: 'assets/late.png', fileName: 'late.png', bytes: 1, mime: 'image/png' };
      },
    });
    const controller = track(new ImageAssetController(fixture.host, { gateway }));
    dispatchPaste(fixture.editorDom, { items: [], files: [makeFile('late.png', 'late-bytes')] });
    await flushMicrotasks();
    expect(calls.save).toHaveLength(1);

    fixture.state.mode = 'source';
    gate.resolve();
    await controller.whenIdle();
    expect(fixture.fakeEditor.images).toEqual([]);
    expect(fixture.textarea.value).toBe('');
    expect(fixture.state.toasts).toEqual([{ message: '文档已变更，图片未插入', kind: 'info' }]);
  });
});

describe('clipboard content classification', () => {
  const OFFICE_POWERPOINT_HTML = [
    '<html xmlns:o="urn:schemas-microsoft-com:office:office"',
    ' xmlns:p="urn:schemas-microsoft-com:office:powerpoint">',
    '<head><meta name=ProgId content=PowerPoint.Slide>',
    '<meta name=Generator content="Microsoft PowerPoint 16">',
    '<style>p.MsoNormal{margin:0;font-family:Calibri;mso-fareast-font-family:Calibri}</style></head>',
    '<body><!--StartFragment--><p class=MsoNormal><b><span>项目汇报</span></b><o:p></o:p></p><!--EndFragment--></body></html>',
  ].join('');
  const OFFICE_EXCEL_HTML = [
    '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">',
    '<head><meta name=ProgId content=Excel.Sheet><meta name=Generator content="Microsoft Excel 16"></head>',
    '<body><table><tr><td>名称</td><td>数量</td></tr><tr><td>苹果</td><td>3</td></tr></table></body></html>',
  ].join('');

  it('leaves image-free clipboard payloads to the existing paste pipeline', () => {
    expect(classifyClipboardContent(makeClipboard())).toEqual({ kind: 'default', text: '', images: [] });
    expect(classifyClipboardContent(makeClipboard({ text: '**加粗** 纯文本 Markdown' })).kind).toBe('default');
    expect(classifyClipboardContent(makeClipboard({
      text: '网页正文',
      html: '<p><strong>网页正文</strong></p>',
    })).kind).toBe('default');
    // The same Office HTML without an image file stays on the original path.
    expect(classifyClipboardContent(makeClipboard({
      text: '项目汇报',
      html: OFFICE_POWERPOINT_HTML,
    })).kind).toBe('default');
  });

  it('treats a pure screenshot as an image regardless of synthetic file names or empty text flavours', () => {
    const plainImage = classifyClipboardContent(makeClipboard({ files: [previewImage('image.png')] }));
    expect(plainImage.kind).toBe('image');
    expect(plainImage.images.map(file => file.name)).toEqual(['image.png']);
    for (const placeholder of [' ', '\r\n\t', '\u200b\u200c\u200d\u2060\ufeff', '\uFFFC', ' \uFFFC \u200B\r\n']) {
      const classified = classifyClipboardContent(makeClipboard({
        text: placeholder,
        html: '',
        files: [previewImage('image.png')],
      }));
      expect(classified.kind, JSON.stringify(placeholder)).toBe('image');
      expect(classified.images).toHaveLength(1);
      expect(classified.text).toBe(placeholder);
    }
  });

  it('recognizes Office text with an HTML flavour and a PNG preview as plain text', () => {
    const variants: Array<{ label: string; html: string }> = [
      { label: 'plan sample with MsoNormal', html: '<p class="MsoNormal"><b>项目汇报</b></p>' },
      { label: 'PowerPoint namespace/meta/style', html: OFFICE_POWERPOINT_HTML },
      {
        label: 'PowerPoint generator meta only',
        html: '<html><head><meta name="Generator" content="Microsoft PowerPoint 16"></head><body><p><b>项目汇报</b></p></body></html>',
      },
      {
        label: 'Word conditional comment and ProgId',
        html: '<html><head><!--[if gte mso 9]><xml><w:WordDocument></w:WordDocument></xml><![endif]--><meta name=ProgId content=Word.Document></head><body><p><span>项目汇报</span></p></body></html>',
      },
      {
        label: 'Office CSS property without Mso classes',
        html: '<html><body><p style="font-family:Calibri;mso-fareast-font-family:Calibri">项目汇报</p></body></html>',
      },
    ];
    for (const variant of variants) {
      const classified = classifyClipboardContent(makeClipboard({
        text: '项目汇报',
        html: variant.html,
        files: [previewImage('image.png')],
      }));
      expect(classified.kind, variant.label).toBe('plain-text');
      expect(classified.text, variant.label).toBe('项目汇报');
      expect(classified.images, variant.label).toHaveLength(1);
    }
    // A single Excel cell is text, not a rectangular table.
    expect(classifyClipboardContent(makeClipboard({
      text: '合计',
      html: OFFICE_EXCEL_HTML,
      files: [previewImage('image.png')],
    })).kind).toBe('plain-text');
  });

  it('still recognizes each Office marker family when it is the only evidence', () => {
    const variants: Array<{ label: string; html: string }> = [
      {
        label: 'Office namespace declaration only',
        html: '<html xmlns:o="urn:schemas-microsoft-com:office:office"><body><p><span>项目汇报</span></p></body></html>',
      },
      {
        label: 'ProgId meta only',
        html: '<html><head><meta name=ProgId content=Word.Document></head><body><p>项目汇报</p></body></html>',
      },
      {
        label: 'Generator meta only',
        html: '<html><head><meta name="Generator" content="Microsoft Word 15"></head><body><p>项目汇报</p></body></html>',
      },
      {
        label: 'conditional comment only',
        html: '<html><head><!--[if gte mso 9]><xml><w:WordDocument></w:WordDocument></xml><![endif]--></head><body><p>项目汇报</p></body></html>',
      },
      {
        label: 'mso-* CSS property in a stylesheet only',
        html: '<html><head><style>p{font-family:Calibri;mso-fareast-font-family:Calibri}</style></head><body><p>项目汇报</p></body></html>',
      },
      {
        label: 'mso-* CSS property in a style attribute only',
        html: '<html><body><p style="mso-ansi-language:EN-US">项目汇报</p></body></html>',
      },
      {
        label: 'Mso* class only',
        html: '<html><body><p class="MsoTitle">项目汇报</p></body></html>',
      },
      {
        label: 'VML element only',
        html: '<html><body><p>项目汇报</p><v:shape><v:imagedata src="clip_image001.png"></v:imagedata></v:shape></body></html>',
      },
      {
        label: 'WordprocessingML element only',
        html: '<html><body><p>项目汇报</p><w:WordDocument><w:Body></w:Body></w:WordDocument></body></html>',
      },
      {
        label: 'SpreadsheetML element only',
        html: '<html><body><p>项目汇报</p><x:ExcelWorkbook></x:ExcelWorkbook></body></html>',
      },
      {
        label: 'o:p Office paragraph element only',
        html: '<html><body><p>项目汇报<o:p></o:p></p></body></html>',
      },
    ];
    for (const variant of variants) {
      const classified = classifyClipboardContent(makeClipboard({
        text: '项目汇报',
        html: variant.html,
        files: [previewImage('image.png')],
      }));
      expect(classified.kind, variant.label).toBe('plain-text');
      expect(classified.text, variant.label).toBe('项目汇报');
    }
  });

  it('decodes HTML entities in attribute values before Office detection, including without a DOM parser', () => {
    const cases: Array<{ label: string; html: string }> = [
      {
        label: 'numeric hyphen in an mso-* style property',
        html: '<html><body><p style="mso&#45;ansi-language:EN-US">项目汇报</p></body></html>',
      },
      {
        label: 'numeric colon in the Office namespace URN',
        html: '<html xmlns:o="urn&#58;schemas-microsoft-com:office:office"><body><p>项目汇报</p></body></html>',
      },
      {
        label: 'hex colon in the Office namespace URN',
        html: '<html xmlns:o="urn&#x3a;schemas-microsoft-com:office:office"><body><p>项目汇报</p></body></html>',
      },
      {
        label: 'entity-encoded Mso* class',
        html: '<html><body><p class="Mso&#78;ormal">项目汇报</p></body></html>',
      },
      {
        label: 'entity-encoded Generator meta content',
        html: '<html><head><meta name="Generator" content="Microsoft&#32;Word 15"></head><body><p>项目汇报</p></body></html>',
      },
    ];
    for (const entry of cases) {
      const classified = classifyClipboardContent(makeClipboard({
        text: '项目汇报',
        html: entry.html,
        files: [previewImage('image.png')],
      }));
      expect(classified.kind, `DOM: ${entry.label}`).toBe('plain-text');
      expect(classified.text, `DOM: ${entry.label}`).toBe('项目汇报');
    }

    vi.stubGlobal('DOMParser', undefined);
    try {
      expect(typeof DOMParser).toBe('undefined');
      for (const entry of cases) {
        const classified = classifyClipboardContent(makeClipboard({
          text: '项目汇报',
          html: entry.html,
          files: [previewImage('image.png')],
        }));
        expect(classified.kind, `fallback: ${entry.label}`).toBe('plain-text');
        expect(classified.text, `fallback: ${entry.label}`).toBe('项目汇报');
      }
      // A detached HTML document can provide the same result without DOMParser.
      const visibleCopy = classifyClipboardContent(makeClipboard({
        text: '使用 mso-fareast-font-family:Calibri 属性',
        html: '<p>使用 <strong>mso-fareast-font-family:Calibri</strong> <a href="https://example.org/">属性</a></p>',
        files: [previewImage('image.png')],
      }));
      expect(visibleCopy.kind).toBe('rich-html');
      expect(visibleCopy.text).toBe('使用 mso-fareast-font-family:Calibri 属性');
      const scriptOnly = classifyClipboardContent(makeClipboard({
        text: '网页正文',
        html: '<script>var x = "MsoNormal mso-fareast-font-family:Calibri urn:schemas-microsoft-com:office:office";</script><p><strong>网页正文</strong></p>',
        files: [previewImage('image.png')],
      }));
      expect(scriptOnly.kind).toBe('rich-html');
      // Matching alt, title and outer anchor href are still picture metadata.
      for (const entry of [
        {
          text: '演示图片',
          html: '<p><img src="https://cdn.example.com/pic.png" alt="演示图片" title="演示图片"></p>',
        },
        {
          text: 'https://example.org/gallery?id=42',
          html: '<a href="https://example.org/gallery?id=42"><img src="https://cdn.example.com/pic.png" alt="横幅"></a>',
        },
      ]) {
        const classified = classifyClipboardContent(makeClipboard({
          text: entry.text,
          html: entry.html,
          files: [previewImage('image.png')],
        }));
        expect(classified.kind, entry.text).toBe('image');
        expect(classified.text, entry.text).toBe(entry.text);
      }
      const sourceUrlStillMatches = classifyClipboardContent(makeClipboard({
        text: 'https://cdn.example.com/pic.png',
        html: '<p><img src="https://cdn.example.com/pic.png" alt="横幅"></p>',
        files: [previewImage('image.png')],
      }));
      expect(sourceUrlStillMatches.kind).toBe('image');
    } finally {
      vi.unstubAllGlobals();
    }
    expect(typeof DOMParser).toBe('function');
  });

  it('keeps genuine web rich text when Office-looking words appear only in visible copy or scripts', () => {
    const cases: Array<{ label: string; text: string; html: string }> = [
      {
        label: 'mso-* CSS property name',
        text: '使用 mso-fareast-font-family:Calibri 属性',
        html: '<p>使用 <strong>mso-fareast-font-family:Calibri</strong> <a href="https://example.org/">属性</a></p>',
      },
      {
        label: 'Office namespace URN',
        text: '命名空间 urn:schemas-microsoft-com:office:office 说明',
        html: '<p><strong>命名空间</strong> <a href="https://example.org/">urn:schemas-microsoft-com:office:office</a> 说明</p>',
      },
      {
        label: 'Word.Document ProgId spelling',
        text: '标识 Word.Document 说明',
        html: '<p><strong>标识</strong> <a href="https://example.org/">Word.Document</a> 说明</p>',
      },
      {
        label: 'Office-looking markup shown in prose',
        text: '示例 <w:WordDocument> <v:shape> [if gte mso 9]',
        html: '<p><strong>示例</strong> &lt;w:WordDocument&gt; &lt;v:shape&gt; <a href="https://example.org/">[if gte mso 9]</a></p>',
      },
    ];
    for (const entry of cases) {
      const classified = classifyClipboardContent(makeClipboard({
        text: entry.text,
        html: entry.html,
        files: [previewImage('image.png')],
      }));
      expect(classified.kind, entry.label).toBe('rich-html');
      expect(classified.text, entry.label).toBe(entry.text);
      expect(classified.images, entry.label).toHaveLength(1);
    }
    const scriptOnly = classifyClipboardContent(makeClipboard({
      text: '网页正文 链接',
      html: [
        '<html><head><script>var example = "mso-fareast-font-family:Calibri urn:schemas-microsoft-com:office:office ',
        'Word.Document <w:WordDocument> <v:shape> MsoNormal";</script></head>',
        '<body><p><strong>网页正文</strong> <a href="https://example.org/">链接</a></p></body></html>',
      ].join(''),
      files: [previewImage('image.png')],
    }));
    expect(scriptOnly.kind).toBe('rich-html');
  });

  it('treats non-Office HTML without actual visible text as plain or tabular text, never rich HTML', () => {
    const cases: Array<{ label: string; text: string; html: string }> = [
      {
        label: 'comment skeleton only',
        text: '项目汇报',
        html: '<!--StartFragment--><!-- <p><strong>注释里的假正文</strong></p> --><!--EndFragment-->',
      },
      {
        label: 'empty paragraphs only',
        text: '项目汇报',
        html: '<html><body><p></p><p>   </p><p><br></p></body></html>',
      },
      {
        label: 'script only',
        text: '项目汇报',
        html: '<html><head><script>var note = "脚本里的文字";</script><title>标题文字</title><style>.x{color:red}</style></head><body><script>document.write("脚本正文")</script><template><p>模板文字</p></template></body></html>',
      },
      {
        label: 'hidden-only text',
        text: '项目汇报',
        html: '<div style="display:none"><p><strong>隐藏元数据</strong></p></div><p style="visibility:hidden">也不可见</p>',
      },
      {
        label: 'image-only HTML with non-matching plain text',
        text: '项目汇报',
        html: '<p><img src="https://cdn.example.com/pic.png" alt="横幅" title="封面"></p>',
      },
      {
        label: 'whitespace and zero-width text only',
        text: '项目汇报',
        html: '<p> \u00a0\u200b\u200d\ufeff </p>',
      },
    ];
    for (const entry of cases) {
      const classified = classifyClipboardContent(makeClipboard({
        text: entry.text,
        html: entry.html,
        files: [previewImage('image.png')],
      }));
      expect(classified.kind, entry.label).toBe('plain-text');
      expect(classified.text, entry.label).toBe(entry.text);
      expect(classified.images, entry.label).toHaveLength(1);
    }
    const tsv = '名称\t数量\r\n苹果\t3\r\n';
    const tabular = classifyClipboardContent(makeClipboard({
      text: tsv,
      html: '<p></p><script>var ignored = "表格外文字";</script>',
      files: [previewImage('image.png')],
    }));
    expect(tabular.kind).toBe('tabular-text');
    expect(tabular.text).toBe(tsv);
  });

  it('resolves inline and stylesheet visibility with the browser cascade', () => {
    const visibleCases: Array<{ label: string; text: string; html: string }> = [
      {
        label: 'later display:block overrides earlier display:none',
        text: '可见正文',
        html: '<p style="display:none;display:block"><strong>可见正文</strong></p>',
      },
      {
        label: 'later important display:block overrides earlier normal display:none',
        text: '可见正文',
        html: '<p style="display:none;display:block !important"><strong>可见正文</strong></p>',
      },
      {
        label: 'child visibility:visible overrides hidden parent',
        text: '可见正文',
        html: '<div style="visibility:hidden"><span>隐藏文字</span><span style="visibility:visible"><strong>可见正文</strong></span></div>',
      },
      {
        label: 'later visibility:visible overrides earlier hidden',
        text: '可见正文',
        html: '<p style="visibility:hidden;visibility:visible"><strong>可见正文</strong></p>',
      },
      {
        label: 'explicit display on the hidden element overrides the attribute',
        text: '可见正文',
        html: '<div hidden style="display:block">可见正文</div>',
      },
    ];
    for (const entry of visibleCases) {
      const classified = classifyClipboardContent(makeClipboard({
        text: entry.text,
        html: entry.html,
        files: [previewImage('image.png')],
      }));
      expect(classified.kind, entry.label).toBe('rich-html');
      expect(classified.text, entry.label).toBe(entry.text);
    }
    const hiddenCases: Array<{ label: string; text: string; html: string }> = [
      {
        label: 'stylesheet class and ID hide the text',
        text: '可见正文',
        html: '<style>.hidden{display:none} #secret{visibility:hidden}</style><p class="hidden" id="secret"><strong>可见正文</strong></p>',
      },
      {
        label: 'display:none;display:block final hidden',
        text: '可见正文',
        html: '<p style="display:none;display:block"></p><p style="display:block;display:none"><strong>可见正文</strong></p>',
      },
      {
        label: 'earlier important display:none beats later normal display:block',
        text: '可见正文',
        html: '<p style="display:none !important;display:block"><strong>可见正文</strong></p>',
      },
      {
        label: 'earlier important visibility:hidden beats later visible',
        text: '可见正文',
        html: '<p style="visibility:hidden !important;visibility:visible"><strong>可见正文</strong></p>',
      },
      {
        label: 'visibility:hidden without visible descendant',
        text: '可见正文',
        html: '<div style="visibility:hidden"><p><strong>可见正文</strong></p></div>',
      },
      {
        label: 'visibility:collapse hides subtree',
        text: '可见正文',
        html: '<div style="visibility:collapse"><p>可见正文</p></div>',
      },
      {
        label: 'HTML hidden attribute hides subtree even with inline display:block',
        text: '可见正文',
        html: '<div hidden><p style="display:block"><strong>可见正文</strong></p></div>',
      },
      {
        label: 'mso-hide:all inline style hides subtree',
        text: '可见正文',
        html: '<div style="mso-hide:all"><p><strong>可见正文</strong></p></div>',
      },
    ];
    for (const entry of hiddenCases) {
      const classified = classifyClipboardContent(makeClipboard({
        text: entry.text,
        html: entry.html,
        files: [previewImage('image.png')],
      }));
      expect(classified.kind, entry.label).toBe('plain-text');
      expect(classified.text, entry.label).toBe(entry.text);
    }
    // Office HTML with only an mso-hide:all subtree has no visible text, so
    // the picture's alt text still counts as metadata for that image-only flavour.
    const msoHidden = classifyClipboardContent(makeClipboard({
      text: '项目汇报',
      html: '<p class="MsoNormal"><span style="mso-hide:all"><strong>项目汇报</strong></span></p><p><img src="https://cdn.example.com/logo.png" alt="项目汇报"></p>',
      files: [previewImage('image.png')],
    }));
    expect(msoHidden.kind).toBe('image');
  });

  it('keeps alt, title and text-bearing image links out of metadata when HTML has visible body text', () => {
    const cases: Array<{ label: string; text: string; html: string }> = [
      {
        label: 'alt equals visible heading',
        text: '项目汇报',
        html: '<h1><strong>项目汇报</strong></h1><p><img src="https://cdn.example.com/pic.png" alt="项目汇报"></p>',
      },
      {
        label: 'title equals visible text',
        text: '项目汇报',
        html: '<p><em>项目汇报</em></p><p><img src="https://cdn.example.com/pic.png" title="项目汇报"></p>',
      },
      {
        label: 'single-character body equals default alt',
        text: '图片',
        html: '<p>图片</p><p><img src="https://cdn.example.com/pic.png" alt="图片"></p>',
      },
      {
        label: 'visible link text inside the anchor wrapping an image',
        text: 'https://example.org/download?id=42',
        html: '<p><a href="https://example.org/download?id=42"><img src="https://cdn.example.com/pic.png" alt="插图">https://example.org/download?id=42</a></p>',
      },
    ];
    for (const entry of cases) {
      const classified = classifyClipboardContent(makeClipboard({
        text: entry.text,
        html: entry.html,
        files: [previewImage('image.png')],
      }));
      expect(classified.kind, entry.label).toBe('rich-html');
      expect(classified.text, entry.label).toBe(entry.text);
      expect(classified.images, entry.label).toHaveLength(1);
    }
  });

  it('keeps text with a preview and no usable HTML literal, including Markdown syntax and line breaks', () => {
    const text = '**保持字面** [链接](https://example.org)\r\n第二行\n# 不是标题';
    for (const html of [undefined, '', '<p class="MsoNormal"><o:p>&nbsp;</o:p></p>']) {
      const classified = classifyClipboardContent(makeClipboard({
        text,
        html,
        files: [previewImage('image.png')],
      }));
      expect(classified.kind, JSON.stringify(html)).toBe('plain-text');
      expect(classified.text).toBe(text);
      expect(classified.images).toHaveLength(1);
    }
  });

  it('routes rectangular Excel TSV with a preview to the table paste pipeline', () => {
    const tsv = '名称\t数量\t备注\r\n苹果\t3\t\r\n梨\t5\t新品\r\n';
    const office = classifyClipboardContent(makeClipboard({
      text: tsv,
      html: OFFICE_EXCEL_HTML,
      files: [previewImage('image.png')],
    }));
    expect(office.kind).toBe('tabular-text');
    expect(office.text).toBe(tsv);
    const noHtml = classifyClipboardContent(makeClipboard({
      text: '品种\t价格\n苹果\t3',
      files: [previewImage('image.png')],
    }));
    expect(noHtml.kind).toBe('tabular-text');
    expect(noHtml.text).toBe('品种\t价格\n苹果\t3');
    expect(classifyClipboardContent(makeClipboard({
      text: '品种\t价格',
      files: [previewImage('image.png')],
    })).kind).toBe('tabular-text');
    // Markdown-looking first cells are still table data once TSV is rectangular.
    expect(classifyClipboardContent(makeClipboard({
      text: '# 名称\t数量\n苹果\t3',
      files: [previewImage('image.png')],
    })).kind).toBe('tabular-text');
    // Ragged rows and leading-tab prose stay literal plain text.
    for (const text of ['姓名\t年龄\n张三', '\tif a\n\tthen b', 'a b\nc d']) {
      expect(classifyClipboardContent(makeClipboard({
        text,
        files: [previewImage('image.png')],
      })).kind, JSON.stringify(text)).toBe('plain-text');
    }
  });

  it('does not let Office markers alone turn placeholder text into a text paste', () => {
    const emptyOfficeHtml = [
      '<html xmlns:o="urn:schemas-microsoft-com:office:office"><head>',
      '<style>p.MsoNormal{mso-style-name:Normal;mso-fareast-font-family:Calibri}</style></head>',
      '<body><p class=MsoNormal><o:p>&nbsp;</o:p></p></body></html>',
    ].join('');
    for (const text of [undefined, '', ' \u200b\uFFFC\r\n', 'image.png']) {
      const classified = classifyClipboardContent(makeClipboard({
        text,
        html: emptyOfficeHtml,
        files: [previewImage('image.png')],
      }));
      expect(classified.kind, JSON.stringify(text)).toBe('image');
      expect(classified.images).toHaveLength(1);
    }
  });

  it('never recovers Office text from HTML when text/plain has no valid body', () => {
    const officeHtml = '<p class=MsoNormal><b>第一段</b></p><p class=MsoNormal>第二段</p>';
    for (const text of ['\uFFFC', ' \u200b\uFFFC\r\n', '', 'image.png']) {
      const classified = classifyClipboardContent(makeClipboard({
        text,
        html: officeHtml,
        files: [previewImage('image.png')],
      }));
      expect(classified.kind, JSON.stringify(text)).toBe('image');
      expect(classified.text, JSON.stringify(text)).toBe(text);
      expect(classified.images, JSON.stringify(text)).toHaveLength(1);
    }
    // Visible or hidden-looking markup alike: HTML text is never body text.
    const metadataOnlyHtml = classifyClipboardContent(makeClipboard({
      text: '\u200b',
      html: '<div style="display:none">隐藏元数据</div><style>.MsoNormal{mso-style-name:x}</style>',
      files: [previewImage('image.png')],
    }));
    expect(metadataOnlyHtml.kind).toBe('image');
    expect(metadataOnlyHtml.text).toBe('\u200b');
  });

  it('treats image-only HTML plus URL, path, file name or alt metadata as an image', () => {
    const url = 'https://cdn.example.com/assets/photo.webp?w=800&h=600';
    const cases: Array<{ label: string; text: string; html?: string; uriList?: string; name?: string }> = [
      {
        label: 'same URL as the img source',
        text: url,
        html: `<p><img src="https://cdn.example.com/assets/photo.webp?w=800&amp;h=600" alt="演示照片"></p>`,
      },
      { label: 'bare image URL', text: 'https://cdn.example.com/assets/photo.png' },
      {
        label: 'Windows path with spaces',
        text: 'C:\\Users\\me\\Pictures\\项目 图.png',
        html: '<p><img src="file:///C:/Users/me/Pictures/%E9%A1%B9%E7%9B%AE%20%E5%9B%BE.png"></p>',
      },
      { label: 'POSIX path with spaces', text: '/Users/me/My Pictures/shot.png' },
      { label: 'bare file name', text: 'image.png' },
      { label: 'collected file name with spaces', text: 'my photo (1).PNG', name: 'my photo (1).PNG' },
      { label: 'file URI', text: 'file:///C:/Users/me/Pictures/shot.png' },
      { label: 'data URL', text: 'data:image/png;base64,iVBORw0KGgo=' },
      {
        label: 'alt text of an image-only fragment',
        text: '演示照片',
        html: '<p><img src="https://cdn.example.com/assets/photo.webp" alt="演示照片"></p>',
      },
      {
        label: 'title text of an image-only fragment',
        text: '封面标题',
        html: '<p><img src="https://cdn.example.com/assets/photo.webp" title="封面标题"></p>',
      },
      {
        label: 'o:title text of a VML image in an image-only fragment',
        text: '图表标题',
        html: '<p><v:imagedata src="https://cdn.example.com/assets/chart.png" o:title="图表标题"></v:imagedata></p>',
      },
      { label: 'URI list metadata without an extension', text: 'https://example.com/download?id=42', uriList: 'https://example.com/download?id=42' },
      {
        label: 'same URL without an extension',
        text: 'https://images.example.com/render/abc123',
        html: '<p><img src="https://images.example.com/render/abc123"></p>',
      },
      {
        label: 'link target wrapping an image-only fragment',
        text: 'https://example.com/articles/sunset',
        html: '<a href="https://example.com/articles/sunset"><img src="https://cdn.example.com/assets/sunset.jpg" alt="日落"></a>',
      },
    ];
    for (const entry of cases) {
      const classified = classifyClipboardContent(makeClipboard({
        text: entry.text,
        html: entry.html,
        uriList: entry.uriList,
        files: [previewImage(entry.name ?? 'image.png')],
      }));
      expect(classified.kind, entry.label).toBe('image');
      expect(classified.images, entry.label).toHaveLength(1);
    }
  });

  it('removes hidden siblings and preserves visible descendants and marks', () => {
    const source = '<style>.meta{display:none!important}.keep{visibility:visible}</style>' +
      '<p><span class="meta" style="display:block">隐藏</span><em>正文</em>' +
      '<span style="visibility:hidden">隐藏<strong class="keep">保留</strong></span>' +
      '<i style="--mode:none;display:var(--mode)">隐藏</i><b hidden>隐藏</b>' +
      '<span style="mso-hide:all">隐藏</span><u style="display:block" hidden>可见</u></p>';
    const before = document.body.childElementCount;
    const html = cleanPastedHtml(source);
    expect(html).not.toContain('隐藏');
    expect(html).toContain('<em>正文</em>');
    expect(html).toContain('>保留</strong>');
    expect(html).toContain('可见');
    expect(document.body.childElementCount).toBe(before);
  });

  it('distinguishes text selection from a copied text frame in LibreOffice Impress', () => {
    const selection = classifyClipboardContent(makeClipboard(impress.selection));
    expect(selection).toMatchObject({ kind: 'default', text: '项目汇报' });
    const files = impress.shape.files.map(file => new File(
      [Uint8Array.from(atob(file.png), c => c.charCodeAt(0))], 'image.png', { type: 'image/png' },
    ));
    expect(classifyClipboardContent(makeClipboard({ files })).kind).toBe('image');
  });

  it.each(['WPS Office', 'Kingsoft Office'])('treats a %s preview as editable text', generator => {
    const content = classifyClipboardContent(makeClipboard({
      text: '项目汇报', html: `<meta name="generator" content="${generator}"><p><b>项目汇报</b></p>`,
      files: [previewImage('image.png')],
    }));
    expect(content).toMatchObject({ kind: 'plain-text', text: '项目汇报' });
  });

  it('recognizes rich text and image-only metadata when no DOM is available', () => {
    const classify = (text: string, html: string) => classifyClipboardContent(makeClipboard({
      text, html, files: [previewImage('image.png')],
    })).kind;
    vi.stubGlobal('DOMParser', undefined);
    vi.stubGlobal('document', undefined);
    try {
      expect(classify('正文', '<script>var a = 1</script><p><strong>正文</strong></p>')).toBe('rich-html');
      expect(classify('正文', '<p class="MsoNormal">正文</p>')).toBe('plain-text');
      expect(classify('描述', '<img alt="描述">')).toBe('image');
      expect(classify('标题', '<img title="标题">')).toBe('image');
      expect(classify('https://example.org/view', '<a href="https://example.org/view"><img src="x"></a>')).toBe('image');
      expect(classify('https://example.org/view', '<a href="https://example.org/view"><img src="x">查看</a>')).toBe('rich-html');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps file paths and image URLs that are visible slide text', () => {
    for (const line of ['image.png', '查看 assets/a.png', 'https://images.example.org/42']) {
      const content = classifyClipboardContent(makeClipboard({
        text: line + '\r\npreview.cr2',
        html: '<style>.secret{display:none}</style><p class="MsoNormal"><b>' + line +
          '</b><span class="secret">preview.cr2</span></p>',
        files: [previewImage('image.png')],
      }));
      expect(content).toMatchObject({ kind: 'plain-text', text: line });
    }
  });

  it('applies class rules for Office-only visibility in a detached document', () => {
    const input = '<style>.meta{mso-hide:all}</style><p><span class="meta">隐藏</span>公开</p>';
    expect(cleanPastedHtml(input)).toBe('<p>公开</p>');
  });

  it('removes only standalone preview metadata lines, retaining separators, prose and quoted cells', () => {
    const classify = (text: string) => classifyClipboardContent(makeClipboard({
      text, files: [previewImage('image.png')],
    }));
    for (const image of ['图片 文件/项目 图.PSD', 'raw/拍摄 照片.cr2', 'https://cdn.example.org/images/42',
      'https://images.example.org/photo?id=23', 'https://example.org/render?format=png']) {
      expect(classify(image).kind, image).toBe('image');
      expect(classify('开头\r\n' + image + '\r\n结尾').text).toBe('开头\r\n结尾');
    }
    const text = '  正文\r\n\r\n示例 https://cdn.example.org/a.png\r\n结束\n';
    expect(classify(text).text).toBe(text);
    const tsv = '名称\t备注\r\n项目\t"第一行\r\nimage.png\r\n第二行"\r\n';
    expect(classify(tsv)).toMatchObject({ kind: 'tabular-text', text: tsv });
  });

  it('keeps genuine web rich text as rich HTML even when preview files share the gesture', () => {
    const text = '网页正文 第一段\n第二段 链接';
    const classified = classifyClipboardContent(makeClipboard({
      text,
      html: [
        '<div><p><strong>网页正文</strong> <em>第一段</em></p>',
        '<p>第二段 <a href="https://example.org/">链接</a></p>',
        '<img src="https://cdn.example.com/banner.png" alt="横幅"></div>',
      ].join(''),
      files: [previewImage('image.png')],
    }));
    expect(classified.kind).toBe('rich-html');
    expect(classified.text).toBe(text);
    expect(classified.images).toHaveLength(1);
    // A plain flavour that is only the picture's file name is not body text;
    // nothing is recovered from the HTML flavour, so this stays an image.
    expect(classifyClipboardContent(makeClipboard({
      text: 'image.png',
      html: '<p><strong>网页正文</strong></p>',
      files: [previewImage('image.png')],
    })).kind).toBe('image');
    // Placeholder text plus rich HTML is likewise an image, not recovered text.
    expect(classifyClipboardContent(makeClipboard({
      text: '\uFFFC',
      html: '<p><strong>网页正文</strong></p>',
      files: [previewImage('image.png')],
    })).kind).toBe('image');
    // A webpage table that arrives as rich HTML is not demoted by a preview.
    expect(classifyClipboardContent(makeClipboard({
      text: '姓名\t年龄\n张三\t30',
      html: '<table><tr><th>姓名</th><th>年龄</th></tr><tr><td>张三</td><td>30</td></tr></table>',
      files: [previewImage('image.png')],
    })).kind).toBe('rich-html');
  });

  it('treats only an anchor wrapping the picture as image metadata, not ordinary links in rich copy', () => {
    const linkUrl = 'https://example.org/download?id=42';
    const classified = classifyClipboardContent(makeClipboard({
      text: linkUrl,
      html: `<p><a href="${linkUrl}">下载</a></p><p><img src="https://cdn.example.com/banner.png" alt="横幅"></p>`,
      files: [previewImage('image.png')],
    }));
    expect(classified.kind).toBe('rich-html');
    expect(classified.text).toBe(linkUrl);
    expect(classified.images).toHaveLength(1);
  });

  it('keeps prose that merely mentions an image URL as text and recognizes several copied file names', () => {
    const prose = classifyClipboardContent(makeClipboard({
      text: '说明文字 https://cdn.example.com/a.png',
      files: [previewImage('image.png')],
    }));
    expect(prose.kind).toBe('plain-text');
    expect(prose.text).toBe('说明文字 https://cdn.example.com/a.png');
    // A bare web address that is not advertised as the image source stays text
    // (for example a slide whose only content is a hyperlink).
    const bareUrl = classifyClipboardContent(makeClipboard({
      text: 'https://example.com/download?id=42',
      files: [previewImage('image.png')],
    }));
    expect(bareUrl.kind).toBe('plain-text');
    expect(bareUrl.text).toBe('https://example.com/download?id=42');
    const names = classifyClipboardContent(makeClipboard({
      text: 'alpha.png\nbeta.png',
      files: [previewImage('alpha.png'), previewImage('beta.png')],
    }));
    expect(names.kind).toBe('image');
    expect(names.images).toHaveLength(2);
  });
});

describe('ImageAssetController clipboard content routing', () => {
  interface InsertedText {
    text: string;
    kind: ClipboardTextKind;
  }

  function textHost(fixture: HostFixture, inserted: InsertedText[], overrides: Partial<ImageAssetHost> = {}): ImageAssetHost {
    return {
      ...fixture.host,
      insertClipboardText: (text, kind) => {
        inserted.push({ text, kind });
      },
      ...overrides,
    };
  }

  it('inserts Office text in a saved document without saving the preview image', async () => {
    const fixture = createHost();
    const inserted: InsertedText[] = [];
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(textHost(fixture, inserted), { gateway }));
    let bubbled = 0;
    fixture.editorDom.addEventListener('paste', () => {
      bubbled += 1;
    });

    const event = dispatchPaste(fixture.editorDom, makeClipboard({
      text: '项目汇报',
      html: '<p class="MsoNormal"><b>项目汇报</b></p>',
      files: [previewImage('image.png')],
    }));
    expect(event.defaultPrevented).toBe(true);
    expect(bubbled).toBe(0);
    await controller.whenIdle();

    expect(inserted).toEqual([{ text: '项目汇报', kind: 'plain-text' }]);
    expect(calls.save).toHaveLength(0);
    expect(fixture.fakeEditor.images).toEqual([]);
    expect(fixture.fakeEditor.calls).toEqual([]);
    expect(fixture.state.toasts).toEqual([]);
  });

  it('inserts Office text into an unsaved document without a save prompt or gateway call', async () => {
    const fixture = createHost();
    fixture.state.docPath = null;
    const inserted: InsertedText[] = [];
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(textHost(fixture, inserted), { gateway }));

    const event = dispatchPaste(fixture.editorDom, makeClipboard({
      text: '项目汇报',
      html: '<p class="MsoNormal"><b>项目汇报</b></p>',
      files: [previewImage('image.png')],
    }));
    expect(event.defaultPrevented).toBe(true);
    await controller.whenIdle();

    expect(inserted).toEqual([{ text: '项目汇报', kind: 'plain-text' }]);
    expect(calls.save).toHaveLength(0);
    expect(fixture.state.toasts).toEqual([]);
  });

  it('forwards the original multi-line text and line breaks for plain and tabular insertion', async () => {
    const fixture = createHost();
    const inserted: InsertedText[] = [];
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(textHost(fixture, inserted), { gateway }));

    const multiLine = '第一段\r\n\r\n第二段\n第三段';
    dispatchPaste(fixture.editorDom, makeClipboard({
      text: multiLine,
      files: [previewImage('image.png')],
    }));
    const tsv = '名称\t数量\r\n苹果\t3\r\n';
    dispatchPaste(fixture.editorDom, makeClipboard({
      text: tsv,
      html: '<html xmlns:x="urn:schemas-microsoft-com:office:excel"><body><table><tr><td>名称</td><td>数量</td></tr></table></body></html>',
      files: [previewImage('image.png')],
    }));
    await controller.whenIdle();

    expect(inserted).toEqual([
      { text: multiLine, kind: 'plain-text' },
      { text: tsv, kind: 'tabular-text' },
    ]);
    expect(calls.save).toHaveLength(0);
    expect(fixture.state.toasts).toEqual([]);
  });

  it('leaves genuine web rich HTML with preview files to the editor pipeline', async () => {
    const fixture = createHost();
    const inserted: InsertedText[] = [];
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(textHost(fixture, inserted), { gateway }));
    let bubbled = 0;
    fixture.editorDom.addEventListener('paste', () => {
      bubbled += 1;
    });

    const event = dispatchPaste(fixture.editorDom, makeClipboard({
      text: '网页正文',
      html: '<p><strong>网页正文</strong> <em>说明</em></p>',
      files: [previewImage('image.png')],
    }));
    expect(event.defaultPrevented).toBe(false);
    expect(bubbled).toBe(1);
    await controller.whenIdle();

    expect(inserted).toEqual([]);
    expect(calls.save).toHaveLength(0);
    expect(fixture.fakeEditor.images).toEqual([]);
    expect(fixture.state.toasts).toEqual([]);
  });

  it('leaves web rich text with Office-looking words and a preview file to the editor pipeline', async () => {
    const fixture = createHost();
    const inserted: InsertedText[] = [];
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(textHost(fixture, inserted), { gateway }));
    let bubbled = 0;
    fixture.editorDom.addEventListener('paste', () => {
      bubbled += 1;
    });
    const cases = [
      {
        text: '使用 mso-fareast-font-family:Calibri 属性',
        html: '<p>使用 <strong>mso-fareast-font-family:Calibri</strong> <a href="https://example.org/">属性</a></p>',
      },
      {
        text: '命名空间 urn:schemas-microsoft-com:office:office 说明',
        html: '<p><strong>命名空间</strong> <a href="https://example.org/">urn:schemas-microsoft-com:office:office</a> 说明</p>',
      },
      {
        text: '标识 Word.Document 说明',
        html: '<p><strong>标识</strong> <a href="https://example.org/">Word.Document</a> 说明</p>',
      },
    ];
    for (const entry of cases) {
      const event = dispatchPaste(fixture.editorDom, makeClipboard({
        text: entry.text,
        html: entry.html,
        files: [previewImage('image.png')],
      }));
      expect(event.defaultPrevented, entry.text).toBe(false);
    }
    await controller.whenIdle();
    expect(bubbled).toBe(cases.length);
    expect(inserted).toEqual([]);
    expect(calls.save).toHaveLength(0);
    expect(fixture.fakeEditor.images).toEqual([]);
    expect(fixture.state.toasts).toEqual([]);
  });

  it('inserts valid plain text when non-Office HTML has no actual visible body text', async () => {
    const fixture = createHost();
    const inserted: InsertedText[] = [];
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(textHost(fixture, inserted), { gateway }));
    const cases = [
      { text: '汇报一', html: '<!--StartFragment--><!-- <p>注释里的假正文</p> --><!--EndFragment-->' },
      { text: '汇报二', html: '<html><body><p></p><p>   </p></body></html>' },
      { text: '汇报三', html: '<html><head><script>var note = "脚本文字";</script></head><body><script>document.write("脚本正文")</script></body></html>' },
      { text: '汇报四', html: '<div style="display:none"><p><strong>隐藏元数据</strong></p></div>' },
      { text: '汇报五', html: '<p><img src="https://cdn.example.com/pic.png" alt="横幅" title="封面"></p>' },
    ];
    for (const entry of cases) {
      const event = dispatchPaste(fixture.editorDom, makeClipboard({
        text: entry.text,
        html: entry.html,
        files: [previewImage('image.png')],
      }));
      expect(event.defaultPrevented, entry.text).toBe(true);
    }
    await controller.whenIdle();

    expect(inserted).toEqual(cases.map(entry => ({ text: entry.text, kind: 'plain-text' })));
    expect(calls.save).toHaveLength(0);
    expect(calls.importFile).toHaveLength(0);
    expect(fixture.fakeEditor.images).toEqual([]);
    expect(fixture.fakeEditor.calls).toEqual([]);
    expect(fixture.state.toasts).toEqual([]);
  });

  it('leaves text matching visible-page alt/title or a text-bearing image link on the rich HTML path with zero gateway calls', async () => {
    const fixture = createHost();
    const inserted: InsertedText[] = [];
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(textHost(fixture, inserted), { gateway }));
    let bubbled = 0;
    fixture.editorDom.addEventListener('paste', () => {
      bubbled += 1;
    });
    const cases = [
      {
        text: '项目汇报',
        html: '<h1><strong>项目汇报</strong></h1><p><img src="https://cdn.example.com/pic.png" alt="项目汇报"></p>',
      },
      {
        text: '项目汇报',
        html: '<p><em>项目汇报</em></p><p><img src="https://cdn.example.com/pic.png" title="项目汇报"></p>',
      },
      {
        text: '图片',
        html: '<p>图片</p><p><img src="https://cdn.example.com/pic.png" alt="图片"></p>',
      },
      {
        text: 'https://example.org/download?id=42',
        html: '<p><a href="https://example.org/download?id=42"><img src="https://cdn.example.com/pic.png" alt="插图">https://example.org/download?id=42</a></p>',
      },
    ];
    for (const entry of cases) {
      const event = dispatchPaste(fixture.editorDom, makeClipboard({
        text: entry.text,
        html: entry.html,
        files: [previewImage('image.png')],
      }));
      expect(event.defaultPrevented, entry.text).toBe(false);
    }
    await controller.whenIdle();

    expect(bubbled).toBe(cases.length);
    expect(inserted).toEqual([]);
    expect(calls.save).toHaveLength(0);
    expect(calls.importFile).toHaveLength(0);
    expect(fixture.fakeEditor.images).toEqual([]);
    expect(fixture.fakeEditor.calls).toEqual([]);
    expect(fixture.state.toasts).toEqual([]);
  });

  it('imports the preview instead of recovering Office text from HTML for a placeholder plain flavour', async () => {
    const fixture = createHost();
    const inserted: InsertedText[] = [];
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(textHost(fixture, inserted), { gateway }));

    const event = dispatchPaste(fixture.editorDom, makeClipboard({
      text: '\uFFFC',
      html: '<p class="MsoNormal"><b>项目汇报</b></p>',
      files: [previewImage('image.png')],
    }));
    expect(event.defaultPrevented).toBe(true);
    await controller.whenIdle();

    expect(inserted).toEqual([]);
    expect(calls.save).toHaveLength(1);
    expect(calls.save[0]).toMatchObject({ documentPath: 'C:\\docs\\note.md', suggestedName: 'image.png' });
    expect(fixture.fakeEditor.images).toEqual([{ src: 'assets/saved-1.png', alt: 'image' }]);
    expect(fixture.state.toasts).toEqual([]);
  });

  it('imports the preview when the gesture is HTML-only image data with metadata text', async () => {
    const fixture = createHost();
    const inserted: InsertedText[] = [];
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(textHost(fixture, inserted), { gateway }));
    let bubbled = 0;
    fixture.editorDom.addEventListener('paste', () => {
      bubbled += 1;
    });

    const event = dispatchPaste(fixture.editorDom, makeClipboard({
      text: 'https://cdn.example.com/assets/photo.png?w=800',
      html: '<p><img src="https://cdn.example.com/assets/photo.png?w=800" alt="演示照片"></p>',
      files: [previewImage('image.png')],
    }));
    expect(event.defaultPrevented).toBe(true);
    expect(bubbled).toBe(0);
    await controller.whenIdle();

    expect(inserted).toEqual([]);
    expect(calls.save).toHaveLength(1);
    expect(calls.save[0]).toMatchObject({ documentPath: 'C:\\docs\\note.md', suggestedName: 'image.png' });
    expect(fixture.fakeEditor.images).toEqual([{ src: 'assets/saved-1.png', alt: 'image' }]);
    expect(fixture.state.toasts).toEqual([]);
  });

  it('still asks to save before importing a pure screenshot with placeholder text', async () => {
    const fixture = createHost();
    fixture.state.docPath = null;
    const inserted: InsertedText[] = [];
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(textHost(fixture, inserted), { gateway }));

    const event = dispatchPaste(fixture.editorDom, makeClipboard({
      text: ' \u200b\uFFFC\r\n',
      html: '',
      files: [previewImage('image.png')],
    }));
    expect(event.defaultPrevented).toBe(true);
    await controller.whenIdle();

    expect(inserted).toEqual([]);
    expect(calls.save).toHaveLength(0);
    expect(fixture.state.toasts).toEqual([{ message: '请先保存文档后再粘贴图片', kind: 'info' }]);
    expect(fixture.fakeEditor.images).toEqual([]);
  });

  it('routes source-mode text to the host without touching the image gateway', async () => {
    const fixture = createHost();
    fixture.state.mode = 'source';
    fixture.state.editor = null;
    fixture.textarea.value = '原文';
    const inserted: InsertedText[] = [];
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(textHost(fixture, inserted), { gateway }));

    const event = dispatchPaste(fixture.textarea, makeClipboard({
      text: '项目汇报',
      html: '<p class="MsoNormal"><b>项目汇报</b></p>',
      files: [previewImage('image.png')],
    }));
    expect(event.defaultPrevented).toBe(true);
    await controller.whenIdle();

    expect(inserted).toEqual([{ text: '项目汇报', kind: 'plain-text' }]);
    expect(calls.save).toHaveLength(0);
    expect(fixture.textarea.value).toBe('原文');
    expect(fixture.state.toasts).toEqual([]);
  });

  it('removes preview metadata in source mode even if the clipboard has rich HTML', async () => {
    const fixture = createHost();
    fixture.state.mode = 'source';
    fixture.state.editor = null;
    const inserted: InsertedText[] = [];
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(textHost(fixture, inserted), { gateway }));
    dispatchPaste(fixture.textarea, makeClipboard({
      text: '正文\r\n\ufffc\r\nassets/图片 1.psd\r\n结尾',
      html: '<p><strong>正文</strong></p><p>结尾</p>',
      files: [previewImage('image.png')],
    }));
    await controller.whenIdle();
    expect(inserted).toEqual([{ text: '正文\r\n结尾', kind: 'plain-text' }]);
    expect(calls.save).toHaveLength(0);
  });

  it('keeps the modal guard for text that shares the gesture with an image preview', async () => {
    const fixture = createHost();
    const inserted: InsertedText[] = [];
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(
      textHost(fixture, inserted, { isInteractionBlocked: () => true }),
      { gateway },
    ));

    const event = dispatchPaste(fixture.editorDom, makeClipboard({
      text: '项目汇报',
      html: '<p class="MsoNormal"><b>项目汇报</b></p>',
      files: [previewImage('image.png')],
    }));
    expect(event.defaultPrevented).toBe(true);
    await controller.whenIdle();

    expect(inserted).toEqual([]);
    expect(calls.save).toHaveLength(0);
    expect(fixture.state.toasts).toEqual([]);
    expect(fixture.fakeEditor.images).toEqual([]);
  });

  it('leaves text-sharing pastes to the original pipeline when no text handler is wired or the target is outside the editor', async () => {
    const fixture = createHost();
    const { gateway, calls } = createFakeGateway();
    const legacy = track(new ImageAssetController(fixture.host, { gateway }));
    let bubbled = 0;
    fixture.editorDom.addEventListener('paste', () => {
      bubbled += 1;
    });
    const payload = () => makeClipboard({
      text: '项目汇报',
      html: '<p class="MsoNormal"><b>项目汇报</b></p>',
      files: [previewImage('image.png')],
    });
    const legacyEvent = dispatchPaste(fixture.editorDom, payload());
    expect(legacyEvent.defaultPrevented).toBe(false);
    expect(bubbled).toBe(1);
    await legacy.whenIdle();
    expect(calls.save).toHaveLength(0);
    expect(fixture.state.toasts).toEqual([]);
    legacy.dispose();

    const inserted: InsertedText[] = [];
    const routed = track(new ImageAssetController(textHost(fixture, inserted), { gateway }));
    const outside = document.createElement('input');
    document.body.append(outside);
    const outsideEvent = dispatchPaste(outside, payload());
    expect(outsideEvent.defaultPrevented).toBe(false);
    await routed.whenIdle();
    expect(inserted).toEqual([]);
    expect(calls.save).toHaveLength(0);
  });
});

/* -------------------------------------------------------------------------- */
/* Controller: drag-and-drop and native import                                */
/* -------------------------------------------------------------------------- */

describe('ImageAssetController drag-and-drop', () => {
  it('accepts image file drops on the editor pane and inserts them', async () => {
    const fixture = createHost();
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(fixture.host, { gateway }));
    const file = makeFile('dropped.webp', 'webp-bytes', 'image/webp');

    const dragOver = dispatchDrag(fixture.editorDom, 'dragover', {
      types: ['Files'],
      items: [],
      files: [],
      dropEffect: 'none',
    });
    expect(dragOver.defaultPrevented).toBe(true);

    const drop = dispatchDrag(fixture.editorDom, 'drop', {
      types: ['Files'],
      items: [],
      files: [file],
    });
    expect(drop.defaultPrevented).toBe(true);
    await controller.whenIdle();

    expect(calls.save).toHaveLength(1);
    expect(calls.save[0]).toMatchObject({
      documentPath: 'C:\\docs\\note.md',
      suggestedName: 'dropped.webp',
      dataBase64: b64(utf8('webp-bytes')),
    });
    expect(fixture.fakeEditor.images).toEqual([{ src: 'assets/saved-1.png', alt: 'dropped' }]);
  });

  it('ignores non-image file drops and drops outside the editor pane', async () => {
    const fixture = createHost();
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(fixture.host, { gateway }));
    const text = makeFile('notes.txt', 'hello', 'text/plain');
    const dropText = dispatchDrag(fixture.editorDom, 'drop', { types: ['Files'], files: [text] });
    expect(dropText.defaultPrevented).toBe(false);

    const dropOutside = dispatchDrag(document.body, 'drop', {
      types: ['Files'],
      files: [makeFile('outside.png')],
    });
    expect(dropOutside.defaultPrevented).toBe(false);

    const plainDrag = dispatchDrag(fixture.editorDom, 'dragover', { types: ['text/plain'], files: [] });
    expect(plainDrag.defaultPrevented).toBe(false);

    await controller.whenIdle();
    expect(calls.save).toHaveLength(0);
    expect(fixture.fakeEditor.images).toEqual([]);
    expect(fixture.state.toasts).toEqual([]);
  });

  it('inserts dropped images at the source caret when focused, otherwise at the end', async () => {
    const fixture = createHost();
    fixture.state.mode = 'source';
    fixture.state.editor = null;
    const exec = installFakeTextareaExec();
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(fixture.host, { gateway }));
    let inputEvents = 0;
    fixture.textarea.addEventListener('input', () => {
      inputEvents += 1;
    });

    // Not focused: selectionStart stays 0, yet the image appends at the end.
    fixture.textarea.value = '开头';
    fixture.textarea.setSelectionRange(0, 0);
    const firstDrop = dispatchDrag(fixture.textarea, 'drop', {
      types: ['Files'],
      files: [makeFile('尾图.png', 'tail', 'image/png')],
    });
    expect(firstDrop.defaultPrevented).toBe(true);
    await controller.whenIdle();
    expect(fixture.textarea.value).toBe('开头![尾图](assets/saved-1.png)');

    // Focused: insertion happens at the caret.
    fixture.textarea.value = 'AB';
    fixture.textarea.focus();
    fixture.textarea.setSelectionRange(1, 1);
    expect(document.activeElement).toBe(fixture.textarea);
    const secondDrop = dispatchDrag(fixture.textarea, 'drop', {
      types: ['Files'],
      files: [makeFile('中间.png', 'middle', 'image/png')],
    });
    expect(secondDrop.defaultPrevented).toBe(true);
    await controller.whenIdle();
    expect(fixture.textarea.value).toBe('A![中间](assets/saved-2.png)B');
    expect(inputEvents).toBe(2);
    expect(calls.save.map(call => call.suggestedName)).toEqual(['尾图.png', '中间.png']);
    // Both drops use the native undoable edit; the unfocused drop still
    // selected the end, and the helper focused the textarea for the command.
    expect(exec.calls).toEqual([
      { command: 'insertText', value: '![尾图](assets/saved-1.png)', from: 2, to: 2 },
      { command: 'insertText', value: '![中间](assets/saved-2.png)', from: 1, to: 1 },
    ]);
    expect(fixture.state.toasts).toEqual([]);
  });

  it('reports unsaved drop without importing and ignores native drops in browser mode', async () => {
    const fixture = createHost();
    fixture.state.docPath = null;
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(fixture.host, { gateway }));
    const drop = dispatchDrag(fixture.pane, 'drop', {
      types: ['Files'],
      files: [makeFile('shot.png')],
    });
    expect(drop.defaultPrevented).toBe(true);
    expect(fixture.state.toasts).toEqual([{ message: '请先保存文档后再拖入图片', kind: 'info' }]);
    await controller.whenIdle();
    expect(calls.save).toHaveLength(0);
    expect(fixture.fakeEditor.images).toEqual([]);
  });

  it('imports filtered native image paths sequentially', async () => {
    const fixture = createHost();
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(fixture.host, { gateway }));
    await controller.importNativePaths([
      'C:\\Users\\me\\Pictures\\截图 一.PNG',
      'C:\\notes\\readme.txt',
      'C:\\pics\\two.jpg',
      'C:\\pics\\two.jpg',
    ]);
    expect(calls.importFile).toEqual([
      { documentPath: 'C:\\docs\\note.md', sourcePath: 'C:\\Users\\me\\Pictures\\截图 一.PNG' },
      { documentPath: 'C:\\docs\\note.md', sourcePath: 'C:\\pics\\two.jpg' },
    ]);
    expect(fixture.fakeEditor.images).toEqual([
      { src: 'assets/截图 一.PNG', alt: '截图 一' },
      { src: 'assets/two.jpg', alt: 'two' },
    ]);
  });

  it('opens only native document paths, in drop order, without a saved document or editor', async () => {
    const fixture = createHost();
    fixture.state.docPath = null;
    fixture.state.editor = null;
    const open = vi.fn(async (_paths: string[]) => {});
    const controller = track(new ImageAssetController({ ...fixture.host, openDroppedDocuments: open }));
    await controller.importNativePaths([
      '/notes/周报 一.MD', '/notes/./周报 一.MD', '/notes/周报 一.MD',
      'C:\\notes\\two.markdown', '/notes/three.MDOWN', '/notes/four.mKd', '/notes/five.TXT',
      '/notes/file.pdf', '/notes/file.md.exe', '/notes/.md', '/notes/dir.md/', '/notes/\0bad.md',
      'https://example.com/web.md', 'file:///notes/local.txt', 'fake.md', '',
    ]);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith([
      '/notes/周报 一.MD', 'C:\\notes\\two.markdown', '/notes/three.MDOWN', '/notes/four.mKd', '/notes/five.TXT',
    ]);
    expect(fixture.state.toasts).toEqual([]);
    expect(fixture.fakeEditor.calls).toEqual([]);
  });

  it('opens documents from a mixed drop without importing images into either tab', async () => {
    const fixture = createHost();
    const { gateway, calls } = createFakeGateway();
    const open = vi.fn(async (paths: string[]) => {
      fixture.state.docPath = paths[0];
    });
    const host = { ...fixture.host, openDroppedDocuments: open };
    const controller = track(new ImageAssetController(host, { gateway }));
    await controller.importNativePaths(['/pic.png', '/first.md', '/pic.png', '/second.txt', '/other.jpg']);
    expect(open.mock.calls).toEqual([[['/first.md', '/second.txt']]]);
    expect(calls.importFile).toEqual([]);
    expect(fixture.fakeEditor.calls).toEqual([]);
    expect(fixture.state.toasts).toEqual([{ message: expect.stringContaining('单独拖入'), kind: 'info' }]);

    await controller.importNativePaths(['/pic.png', '/pic.png']);
    expect(calls.importFile).toEqual([{ documentPath: '/first.md', sourcePath: '/pic.png' }]);
    expect(fixture.fakeEditor.images).toEqual([{ src: 'assets/pic.png', alt: 'pic' }]);
  });

  it('serializes native drops, rechecks the modal guard and recovers from an open failure', async () => {
    const fixture = createHost();
    const gate = createDeferred();
    let blocked = false;
    const open = vi.fn(async (paths: string[]) => {
      if (paths[0] === '/slow.md') await gate.promise;
      if (paths[0] === '/bad.md') throw new Error('文件不可读');
    });
    const controller = track(new ImageAssetController({
      ...fixture.host,
      openDroppedDocuments: open,
      isInteractionBlocked: () => blocked,
    }));
    void controller.importNativePaths(['/slow.md']);
    void controller.importNativePaths(['/queued.md', '/queued.png']);
    await flushMicrotasks();
    expect(open).toHaveBeenCalledTimes(1);
    blocked = true;
    gate.resolve();
    await controller.whenIdle();
    expect(open).toHaveBeenCalledTimes(1);
    expect(fixture.state.toasts).toEqual([]);

    blocked = false;
    await controller.importNativePaths(['/bad.md']);
    await controller.importNativePaths(['/next.md']);
    expect(fixture.state.toasts).toEqual([{ message: '打开失败：文件不可读', kind: 'error' }]);
    expect(open).toHaveBeenLastCalledWith(['/next.md']);
    expect(controller.isImporting).toBe(false);
  });

  it('prevents DOM fallback navigation without treating a DOM file name as a native path', async () => {
    const fixture = createHost();
    const open = vi.fn(async (_paths: string[]) => {});
    const { gateway, calls } = createFakeGateway();
    const host = { ...fixture.host, openDroppedDocuments: open };
    const controller = track(new ImageAssetController(host, { gateway, enableNativeDrop: false }));
    const drop = dispatchDrag(fixture.editorDom, 'drop', {
      types: ['Files'],
      files: [makeFile('paper.md', '# Draft', 'text/markdown'), makeFile('pic.png')],
    });
    await controller.whenIdle();
    expect(drop.defaultPrevented).toBe(true);
    expect(open).not.toHaveBeenCalled();
    expect(calls.save).toEqual([]);
    expect(fixture.state.toasts).toEqual([{ message: expect.stringContaining('桌面版'), kind: 'info' }]);
  });

  it('reports native import failures and unsaved native drops', async () => {
    const fixture = createHost();
    const { gateway, calls } = createFakeGateway({
      async importFile() {
        throw '图片内容与扩展名不符';
      },
    });
    const controller = track(new ImageAssetController(fixture.host, { gateway }));
    await controller.importNativePaths(['C:\\pics\\bad.png']);
    expect(calls.importFile).toHaveLength(1);
    expect(fixture.state.toasts).toEqual([
      { message: '图片导入失败：图片内容与扩展名不符', kind: 'error' },
    ]);
    expect(fixture.fakeEditor.images).toEqual([]);

    fixture.state.docPath = null;
    await controller.importNativePaths(['C:\\pics\\later.png']);
    expect(calls.importFile).toHaveLength(1);
    expect(fixture.state.toasts).toContainEqual({
      message: '请先保存文档后再拖入图片',
      kind: 'info',
    });
  });

  it('dispose removes DOM listeners and makes further calls inert', async () => {
    const fixture = createHost();
    const { gateway, calls } = createFakeGateway();
    const controller = new ImageAssetController(fixture.host, { gateway });
    controller.dispose();
    controller.dispose();

    const paste = dispatchPaste(fixture.editorDom, { items: [], files: [makeFile('shot.png')] });
    expect(paste.defaultPrevented).toBe(false);
    const drop = dispatchDrag(fixture.editorDom, 'drop', {
      types: ['Files'],
      files: [makeFile('shot.png')],
    });
    expect(drop.defaultPrevented).toBe(false);
    await controller.importNativePaths(['C:\\pics\\after-dispose.png']);
    await controller.whenIdle();
    expect(calls.save).toHaveLength(0);
    expect(calls.importFile).toHaveLength(0);
    expect(fixture.state.toasts).toEqual([]);
  });

  it('wires Tauri native drag-drop, imports only native events and unlistens on dispose', async () => {
    const fixture = createHost();
    const open = vi.fn(async (_paths: string[]) => {});
    fixture.host.openDroppedDocuments = open;
    const { gateway, calls } = createFakeGateway();
    webviewMock.handler = null;
    webviewMock.attachError = null;
    webviewMock.listenCalls = 0;
    webviewMock.unlistenCalls = 0;
    const original = Object.getOwnPropertyDescriptor(window, '__TAURI_INTERNALS__');
    Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {} });
    try {
      const controller = new ImageAssetController(fixture.host, { gateway });
      await settleUi();
      expect(controller.isNativeDragDropActive).toBe(true);
      expect(webviewMock.listenCalls).toBe(1);
      expect(webviewMock.handler).not.toBeNull();

      // With the native listener active, DOM file drops are skipped so the
      // same gesture can never be imported twice.
      const domDrop = dispatchDrag(fixture.editorDom, 'drop', {
        types: ['Files'],
        files: [makeFile('dom.png')],
      });
      expect(domDrop.defaultPrevented).toBe(false);

      emitWebviewEvent({ type: 'enter', paths: ['/enter.md'], position: { x: 0, y: 0 } });
      emitWebviewEvent({ type: 'over', position: { x: 0, y: 0 } });
      emitWebviewEvent({ type: 'drop', paths: ['/native.md'], position: { x: 0, y: 0 } });
      emitWebviewEvent({
        type: 'drop',
        paths: ['C:\\pics\\native.png', 'C:\\notes\\skip.pdf'],
        position: { x: 0, y: 0 },
      });
      await controller.whenIdle();
      expect(open.mock.calls).toEqual([[['/native.md']]]);
      expect(calls.save).toHaveLength(0);
      expect(calls.importFile).toEqual([
        { documentPath: 'C:\\docs\\note.md', sourcePath: 'C:\\pics\\native.png' },
      ]);
      expect(fixture.fakeEditor.images).toEqual([{ src: 'assets/native.png', alt: 'native' }]);

      controller.dispose();
      expect(webviewMock.unlistenCalls).toBe(1);
      expect(controller.isNativeDragDropActive).toBe(false);
      emitWebviewEvent({ type: 'drop', paths: ['C:\\pics\\after.png'], position: { x: 0, y: 0 } });
      emitWebviewEvent({ type: 'drop', paths: ['/after.md'], position: { x: 0, y: 0 } });
      await controller.whenIdle();
      expect(calls.importFile).toHaveLength(1);
      expect(open).toHaveBeenCalledTimes(1);
    } finally {
      if (original) {
        Object.defineProperty(window, '__TAURI_INTERNALS__', original);
      } else {
        delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
      }
    }
  });

  it('falls back to DOM drops when the native listener cannot be attached', async () => {
    const fixture = createHost();
    const { gateway, calls } = createFakeGateway();
    webviewMock.handler = null;
    webviewMock.attachError = new Error('native unavailable');
    webviewMock.listenCalls = 0;
    webviewMock.unlistenCalls = 0;
    const original = Object.getOwnPropertyDescriptor(window, '__TAURI_INTERNALS__');
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {} });
    try {
      const controller = track(new ImageAssetController(fixture.host, { gateway }));
      await settleUi();
      expect(controller.isNativeDragDropActive).toBe(false);
      expect(warnSpy).toHaveBeenCalled();

      const drop = dispatchDrag(fixture.editorDom, 'drop', {
        types: ['Files'],
        files: [makeFile('fallback.png', 'fallback-bytes', 'image/png')],
      });
      expect(drop.defaultPrevented).toBe(true);
      await controller.whenIdle();
      expect(calls.save).toHaveLength(1);
      expect(fixture.fakeEditor.images).toEqual([{ src: 'assets/saved-1.png', alt: 'fallback' }]);
    } finally {
      warnSpy.mockRestore();
      if (original) {
        Object.defineProperty(window, '__TAURI_INTERNALS__', original);
      } else {
        delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
      }
    }
  });
});

/* -------------------------------------------------------------------------- */
/* Resource manager UI                                                        */
/* -------------------------------------------------------------------------- */

async function settleUi(): Promise<void> {
  for (let i = 0; i < 16; i += 1) {
    await Promise.resolve();
  }
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  for (let i = 0; i < 16; i += 1) {
    await Promise.resolve();
  }
}

function setInputValue(input: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

// The modal renderer is a lazy chunk in production (loaded with the dialog
// bundle). Preload it once so the synchronous ModalHost rendering contract
// exercised below behaves exactly as it does after that preload.
beforeAll(async () => {
  await preloadModalRuntime();
});

function openManagerForTest(options: ImageManagerOptions): { host: ModalHost; closed: Promise<void> } {
  const container = document.createElement('div');
  document.body.append(container);
  const host = new ModalHost(container);
  cleanups.push(() => {
    try {
      host.close(false);
    } catch {
      // The dialog may already be closed.
    }
  });
  const closed = openImageManager(host, options);
  return { host, closed };
}

function makeRealEditor(markdown: string): Editor {
  const element = document.createElement('div');
  document.body.appendChild(element);
  const editor = new Editor({
    element,
    extensions: createEditorExtensions(),
    content: markdown,
    contentType: 'markdown',
  });
  cleanups.push(() => editor.destroy());
  cleanups.push(() => element.remove());
  return editor;
}

describe('image resource manager UI', () => {
  it('shows an accessible saved-document explanation for unsaved files without listing', async () => {
    const { gateway, calls } = createFakeGateway();
    const { host, closed } = openManagerForTest({
      documentPath: null,
      getMarkdown: () => '',
      mode: 'wysiwyg',
      editor: null,
      onToast: () => {},
      gateway,
    });
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    const labelledBy = dialog?.getAttribute('aria-labelledby');
    expect(labelledBy).toBeTruthy();
    expect(labelledBy ? document.getElementById(labelledBy)?.textContent : null).toBe('图片资源');
    expect(document.querySelector('.image-manager')?.textContent).toContain('请先保存文档后管理图片资源');
    const trashButton = document.querySelector<HTMLButtonElement>('[data-action="trash-unreferenced"]');
    expect(trashButton?.disabled).toBe(true);
    await settleUi();
    expect(calls.list).toEqual([]);

    const close = document.querySelector<HTMLButtonElement>('[data-action="close"]');
    expect(close).not.toBeNull();
    close?.click();
    await closed;
    expect(host.isOpen).toBe(false);
  });

  it('classifies rows, only lets unreferenced ones be selected and moves them to the recycle folder', async () => {
    const assets: ImageAsset[] = [
      { relativePath: 'assets/used.png', fileName: 'used.png', bytes: 2048, mime: 'image/png' },
      { relativePath: 'assets/unused-a.png', fileName: 'unused-a.png', bytes: 1536, mime: 'image/png' },
      { relativePath: 'assets/unused-b.webp', fileName: 'unused-b.webp', bytes: 999, mime: 'image/webp' },
    ];
    const markdown = '![已用](assets/used.png)\n\n![丢失](assets/gone.png)\n';
    const toasts: Array<{ message: string; kind: string }> = [];
    let changed = 0;
    const { gateway, calls } = createFakeGateway({ list: async () => assets });
    openManagerForTest({
      documentPath: 'C:\\docs\\note.md',
      getMarkdown: () => markdown,
      mode: 'wysiwyg',
      editor: null,
      onToast: (message, kind) => toasts.push({ message, kind }),
      onChanged: () => {
        changed += 1;
      },
      gateway,
    });
    await settleUi();

    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('图片资源');
    expect(document.querySelectorAll('[data-asset-path]')).toHaveLength(3);
    expect(
      document.querySelector('[data-asset-path="assets/used.png"]')?.getAttribute('data-asset-status'),
    ).toBe('referenced');
    expect(
      document.querySelector('[data-asset-path="assets/unused-a.png"]')?.getAttribute('data-asset-status'),
    ).toBe('unused');
    // Only the two unreferenced rows have selection checkboxes.
    expect(document.querySelectorAll('[data-role="asset-select"]')).toHaveLength(2);
    expect(document.querySelector('[data-asset-path="assets/used.png"] input[type="checkbox"]')).toBeNull();
    expect(document.querySelector('[data-missing-ref="assets/gone.png"]')).not.toBeNull();
    expect(document.querySelector('.image-manager')?.textContent).toContain('引用缺失');
    expect(document.querySelector('[data-missing-ref] input[type="checkbox"]')).toBeNull();

    const trashButton = document.querySelector<HTMLButtonElement>('[data-action="trash-unreferenced"]');
    expect(trashButton).not.toBeNull();
    expect(trashButton?.disabled).toBe(true);
    expect(trashButton?.textContent).toContain('移到回收目录 (0)');

    const selectAll = document.querySelector<HTMLInputElement>('input[aria-label="全选未引用"]');
    expect(selectAll).not.toBeNull();
    selectAll?.click();
    await settleUi();
    expect(trashButton?.disabled).toBe(false);
    expect(trashButton?.textContent).toContain('移到回收目录 (2)');

    // Unselect one row; only the remaining unreferenced asset is trashed.
    const checkbox = document.querySelector<HTMLInputElement>(
      '[data-asset-path="assets/unused-b.webp"] input[type="checkbox"]',
    );
    checkbox?.click();
    await settleUi();
    expect(trashButton?.textContent).toContain('移到回收目录 (1)');

    trashButton?.click();
    await settleUi();
    expect(calls.trash).toEqual([
      { documentPath: 'C:\\docs\\note.md', relativePaths: ['assets/unused-a.png'] },
    ]);
    expect(document.querySelector('[data-asset-path="assets/unused-a.png"]')).toBeNull();
    expect(document.querySelector('[data-asset-path="assets/unused-b.webp"]')).not.toBeNull();
    expect(document.querySelector('[data-asset-path="assets/used.png"]')).not.toBeNull();
    expect(toasts).toEqual([
      { message: '已移动 1 个未引用图片到回收目录', kind: 'success' },
    ]);
    expect(changed).toBe(1);
    expect(trashButton?.textContent).toContain('移到回收目录 (0)');
    expect(trashButton?.disabled).toBe(true);
  });

  it('renames an asset and rewrites rich editor image nodes when no callback is supplied', async () => {
    const editor = makeRealEditor('![图](assets/old.png)\n');
    let assets: ImageAsset[] = [
      { relativePath: 'assets/old.png', fileName: 'old.png', bytes: 100, mime: 'image/png' },
    ];
    const toasts: Array<{ message: string; kind: string }> = [];
    let changed = 0;
    const { gateway, calls } = createFakeGateway({
      list: async () => assets,
      rename: async (_documentPath, relativePath, newFileName) => {
        const newRel = `assets/${newFileName}`;
        assets = assets.map(asset =>
          asset.relativePath === relativePath
            ? { ...asset, relativePath: newRel, fileName: newFileName }
            : asset,
        );
        return newRel;
      },
    });
    openManagerForTest({
      documentPath: 'C:\\docs\\note.md',
      getMarkdown: () => editor.getMarkdown(),
      mode: 'wysiwyg',
      editor,
      onToast: (message, kind) => toasts.push({ message, kind }),
      onChanged: () => {
        changed += 1;
      },
      gateway,
    });
    await settleUi();

    const renameButton = document.querySelector<HTMLButtonElement>(
      '[data-asset-path="assets/old.png"] button',
    );
    expect(renameButton).not.toBeNull();
    renameButton?.click();
    await settleUi();
    const input = document.querySelector<HTMLInputElement>('[data-role="rename-input"]');
    expect(input).not.toBeNull();
    if (!input) {
      return;
    }
    setInputValue(input, 'new name.png');
    await settleUi();
    input.closest('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(document.querySelector('[data-asset-path="assets/new-name.png"]')).not.toBeNull());

    expect(calls.rename).toEqual([
      { documentPath: 'C:\\docs\\note.md', relativePath: 'assets/old.png', newFileName: 'new-name.png' },
    ]);
    const srcs: string[] = [];
    editor.state.doc.descendants(node => {
      if (node.type.name === 'image') {
        srcs.push(String(node.attrs.src));
      }
    });
    expect(srcs).toEqual(['assets/new-name.png']);
    expect(document.querySelector('[data-asset-path="assets/old.png"]')).toBeNull();
    expect(document.querySelector('[data-missing-ref]')).toBeNull();
    expect(toasts).toEqual([]);
    expect(changed).toBe(1);
  });

  it('delegates reference rewriting to onRenameReference in source mode', async () => {
    let markdown = '![图](assets/old.png)\n';
    let assets: ImageAsset[] = [
      { relativePath: 'assets/old.png', fileName: 'old.png', bytes: 100, mime: 'image/png' },
    ];
    const calls: Array<[string, string]> = [];
    const toasts: Array<{ message: string; kind: string }> = [];
    const { gateway, calls: gatewayCalls } = createFakeGateway({
      list: async () => assets,
      rename: async (_documentPath, relativePath, newFileName) => {
        const newRel = `assets/${newFileName}`;
        assets = assets.map(asset =>
          asset.relativePath === relativePath
            ? { ...asset, relativePath: newRel, fileName: newFileName }
            : asset,
        );
        return newRel;
      },
    });
    openManagerForTest({
      documentPath: 'C:\\docs\\note.md',
      getMarkdown: () => markdown,
      mode: 'source',
      editor: null,
      onToast: (message, kind) => toasts.push({ message, kind }),
      onRenameReference: (oldRel, newRel) => {
        calls.push([oldRel, newRel]);
        markdown = replaceImageReferencesInMarkdown(markdown, oldRel, newRel);
        return 1;
      },
      gateway,
    });
    await settleUi();

    document.querySelector<HTMLButtonElement>('[data-asset-path="assets/old.png"] button')?.click();
    await settleUi();
    const input = document.querySelector<HTMLInputElement>('[data-role="rename-input"]');
    expect(input).not.toBeNull();
    if (!input) {
      return;
    }
    setInputValue(input, 'renamed.png');
    await settleUi();
    input.closest('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => {
      expect(document.querySelector('[data-asset-path="assets/renamed.png"]')?.getAttribute('data-asset-status'))
        .toBe('referenced');
    });

    expect(gatewayCalls.rename).toEqual([
      { documentPath: 'C:\\docs\\note.md', relativePath: 'assets/old.png', newFileName: 'renamed.png' },
    ]);
    expect(calls).toEqual([['assets/old.png', 'assets/renamed.png']]);
    expect(markdown).toBe('![图](assets/renamed.png)\n');
    expect(document.querySelector('[data-missing-ref]')).toBeNull();
    expect(toasts).toEqual([]);
  });

  it('shows rename collisions inline and keeps the row editable', async () => {
    const assets: ImageAsset[] = [
      { relativePath: 'assets/old.png', fileName: 'old.png', bytes: 100, mime: 'image/png' },
    ];
    const toasts: Array<{ message: string; kind: string }> = [];
    const { gateway } = createFakeGateway({
      list: async () => assets,
      rename: async () => {
        throw new Error('assets 中已存在同名文件');
      },
    });
    openManagerForTest({
      documentPath: 'C:\\docs\\note.md',
      getMarkdown: () => '',
      mode: 'wysiwyg',
      editor: null,
      onToast: (message, kind) => toasts.push({ message, kind }),
      gateway,
    });
    await settleUi();

    document.querySelector<HTMLButtonElement>('[data-asset-path="assets/old.png"] button')?.click();
    await settleUi();
    const input = document.querySelector<HTMLInputElement>('[data-role="rename-input"]');
    expect(input).not.toBeNull();
    if (!input) {
      return;
    }
    setInputValue(input, 'taken.png');
    await settleUi();
    input.closest('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settleUi();

    expect(document.querySelector('.image-manager__row-error')?.textContent).toContain(
      'assets 中已存在同名文件',
    );
    expect(document.querySelector('[data-asset-path="assets/old.png"]')).not.toBeNull();
    const stillEditing = document.querySelector<HTMLInputElement>('[data-role="rename-input"]');
    expect(stillEditing).not.toBeNull();
    expect(stillEditing?.disabled).toBe(false);
    expect(toasts).toContainEqual({
      message: '重命名失败：assets 中已存在同名文件',
      kind: 'error',
    });
  });
});

/* -------------------------------------------------------------------------- */
/* Origin identity guard (host.getDocumentId)                                 */
/* -------------------------------------------------------------------------- */

describe('ImageAssetController origin identity guard', () => {
  it('drops a pending import when the origin changes even if path, mode and textarea look identical', async () => {
    const fixture = createHost();
    fixture.state.mode = 'source';
    fixture.state.docPath = 'C:\\docs\\note.md';
    let originId: string | null = 'tab-a';
    const host: ImageAssetHost = { ...fixture.host, getDocumentId: () => originId };
    const gate = createDeferred();
    const { gateway, calls } = createFakeGateway({
      async save() {
        await gate.promise;
        return { relativePath: 'assets/late.png', fileName: 'late.png', bytes: 1, mime: 'image/png' };
      },
    });
    const controller = track(new ImageAssetController(host, { gateway }));
    const inputs: Event[] = [];
    fixture.textarea.addEventListener('input', event => inputs.push(event));
    fixture.textarea.focus();
    const file = makeFile('late.png', 'late-bytes');
    const event = dispatchPaste(fixture.textarea, { items: [fileItem(file)], files: [file] });
    expect(event.defaultPrevented).toBe(true);
    await flushMicrotasks();
    expect(calls.save).toHaveLength(1);
    expect(calls.save[0].documentPath).toBe('C:\\docs\\note.md');

    // The tab was closed and the very same path reopened in a fresh tab: the
    // path, mode ('source') and the persistent #source-editor element all look
    // unchanged, only the origin identity differs.
    originId = 'tab-b';
    gate.resolve();
    await controller.whenIdle();
    expect(fixture.textarea.value).toBe('');
    expect(inputs).toHaveLength(0);
    expect(fixture.state.toasts).toEqual([{ message: '文档已变更，图片未插入', kind: 'info' }]);
  });

  it('still inserts into the source textarea when the origin stays the same', async () => {
    const fixture = createHost();
    fixture.state.mode = 'source';
    fixture.state.docPath = 'C:\\docs\\note.md';
    const exec = installFakeTextareaExec();
    const host: ImageAssetHost = { ...fixture.host, getDocumentId: () => 'tab-a' };
    const gate = createDeferred();
    const { gateway } = createFakeGateway({
      async save() {
        await gate.promise;
        return { relativePath: 'assets/late.png', fileName: 'late.png', bytes: 1, mime: 'image/png' };
      },
    });
    const controller = track(new ImageAssetController(host, { gateway }));
    const inputs: Event[] = [];
    fixture.textarea.addEventListener('input', event => inputs.push(event));
    fixture.textarea.focus();
    const file = makeFile('late.png', 'late-bytes');
    dispatchPaste(fixture.textarea, { items: [fileItem(file)], files: [file] });
    await flushMicrotasks();
    gate.resolve();
    await controller.whenIdle();
    expect(fixture.textarea.value).toBe('![late](assets/late.png)');
    expect(inputs).toHaveLength(1);
    expect(exec.calls).toEqual([
      { command: 'insertText', value: '![late](assets/late.png)', from: 0, to: 0 },
    ]);
    expect(fixture.state.toasts).toEqual([]);
  });
});

/* -------------------------------------------------------------------------- */
/* Review regressions: #3 escaped backticks and code-span alt labels          */
/* -------------------------------------------------------------------------- */

describe('Markdown parsing of escaped backticks and code-span alt text (#3)', () => {
  const asset: ImageAsset = {
    relativePath: 'assets/a.png',
    fileName: 'a.png',
    bytes: 10,
    mime: 'image/png',
  };

  it('does not open an inline code span at a backslash-escaped backtick', () => {
    const markdown = 'Press \\` then ![shot](assets/a.png) then \\` now';
    expect(extractMarkdownImageSources(markdown)).toEqual(['assets/a.png']);
    expect(parseRelativeAssetReferences(markdown)).toEqual(['assets/a.png']);
    expect(replaceImageReferencesInMarkdown(markdown, 'assets/a.png', 'assets/b.png', { caseInsensitive: true })).toBe(
      'Press \\` then ![shot](assets/b.png) then \\` now',
    );
    expect(classifyImageAssets([asset], markdown, { caseInsensitive: true }).unused).toEqual([]);
    expect(classifyImageAssets([asset], markdown, { caseInsensitive: false }).unused).toEqual([]);
    const plan = planImageReferenceRewrite(markdown, 'assets/a.png', 'assets/b.png', { caseInsensitive: true });
    expect(plan.replacementCount).toBe(1);
    expect(plan.renderedReferenceCount).toBe(1);
    expect(plan.unresolved).toEqual([]);
    expect(plan.markdown).toBe('Press \\` then ![shot](assets/b.png) then \\` now');
  });

  it('still ignores genuine code spans, including escaped backticks inside a span', () => {
    const markdown = 'Code `![hidden](assets/hidden.png)` and ``a \\` ![hidden2](assets/hidden2.png)`` end.';
    expect(extractMarkdownImageSources(markdown)).toEqual([]);
    expect(parseRelativeAssetReferences(markdown)).toEqual([]);
    expect(replaceImageReferencesInMarkdown(markdown, 'assets/hidden.png', 'assets/x.png', { caseInsensitive: true })).toBe(markdown);
    expect(replaceImageReferencesInMarkdown(markdown, 'assets/hidden2.png', 'assets/y.png', { caseInsensitive: true })).toBe(markdown);
    // The raw fallback still protects the mentioned assets from cleanup.
    const hidden: ImageAsset = { ...asset, relativePath: 'assets/hidden.png', fileName: 'hidden.png' };
    expect(classifyImageAssets([hidden], markdown, { caseInsensitive: true }).unused).toEqual([]);
  });

  it('keeps code spans containing a closing bracket inside alt text and reference labels', () => {
    const markdown = [
      '![a `]` b](assets/a.png)',
      '',
      '![x `]` y][pic]',
      '',
      '[pic]: assets/b.png',
      '',
    ].join('\n');
    expect(extractMarkdownImageSources(markdown)).toEqual(['assets/a.png', 'assets/b.png']);
    expect(parseRelativeAssetReferences(markdown)).toEqual(['assets/a.png', 'assets/b.png']);
    const replacedA = replaceImageReferencesInMarkdown(markdown, 'assets/a.png', 'assets/new-a.png', { caseInsensitive: true });
    expect(replacedA).toContain('![a `]` b](assets/new-a.png)');
    const replacedB = replaceImageReferencesInMarkdown(markdown, 'assets/b.png', 'assets/new-b.png', { caseInsensitive: true });
    expect(replacedB).toContain('![x `]` y][pic]');
    expect(replacedB).toContain('[pic]: assets/new-b.png');
    expect(replacedB).toContain('![a `]` b](assets/a.png)');

    const twoAssets: ImageAsset[] = [
      asset,
      { ...asset, relativePath: 'assets/b.png', fileName: 'b.png' },
    ];
    const result = classifyImageAssets(twoAssets, markdown, { caseInsensitive: true });
    expect(result.referenced.map(item => item.relativePath)).toEqual(['assets/a.png', 'assets/b.png']);
    expect(result.missing).toEqual([]);

    // Escaped bracket in alt still closes correctly only when unescaped.
    expect(extractMarkdownImageSources('![a \\] b](assets/escaped.png)')).toEqual(['assets/escaped.png']);
  });
});

/* -------------------------------------------------------------------------- */
/* Review regressions: #4A case-insensitive rename/classification semantics    */
/* -------------------------------------------------------------------------- */

describe('case-variant reference semantics (#4A)', () => {
  const oldRel = 'assets/Photo.PNG';
  const newRel = 'assets/Banner.PNG';
  const markdown = [
    '![exact](assets/Photo.PNG)',
    '![lower](assets/photo.png "Lower title")',
    '![upper](assets/PHOTO.PNG)',
    '![other](assets/other.png)',
  ].join('\n');

  it('rewrites unique case variants on case-insensitive platforms only', () => {
    const insensitive = replaceImageReferencesInMarkdown(markdown, oldRel, newRel, {
      caseInsensitive: true,
      existingAssetPaths: [oldRel],
    });
    expect(insensitive).toContain('![exact](assets/Banner.PNG)');
    expect(insensitive).toContain('![lower](assets/Banner.PNG "Lower title")');
    expect(insensitive).toContain('![upper](assets/Banner.PNG)');
    expect(insensitive).toContain('![other](assets/other.png)');

    const sensitive = replaceImageReferencesInMarkdown(markdown, oldRel, newRel, {
      caseInsensitive: false,
      existingAssetPaths: [oldRel],
    });
    expect(sensitive).toContain('![exact](assets/Banner.PNG)');
    expect(sensitive).toContain('![lower](assets/photo.png "Lower title")');
    expect(sensitive).toContain('![upper](assets/PHOTO.PNG)');
    expect(sensitive).toContain('![other](assets/other.png)');
  });

  it('only rewrites exact case when a case-colliding asset group is ambiguous', () => {
    const ambiguous = replaceImageReferencesInMarkdown(markdown, oldRel, newRel, {
      caseInsensitive: true,
      existingAssetPaths: [oldRel, 'assets/photo.png'],
    });
    expect(ambiguous).toContain('![exact](assets/Banner.PNG)');
    expect(ambiguous).toContain('![lower](assets/photo.png "Lower title")');
    expect(ambiguous).toContain('![upper](assets/PHOTO.PNG)');
  });

  it('updates rich image nodes with case variants according to the same options', () => {
    const richMarkdown = [
      '![exact](assets/Photo.PNG)',
      '',
      '![lower](assets/photo.png "T")',
      '',
      '![upper](assets/PHOTO.PNG)',
      '',
      '![other](assets/other.png)',
    ].join('\n');
    const collect = (editor: Editor) => {
      const images: Array<{ src: string; alt: string; title: unknown }> = [];
      editor.state.doc.descendants(node => {
        if (node.type.name === 'image') {
          images.push({ src: String(node.attrs.src), alt: String(node.attrs.alt), title: node.attrs.title });
        }
      });
      return images;
    };

    const insensitiveEditor = makeRealEditor(richMarkdown);
    expect(renameRichImageReferences(insensitiveEditor, oldRel, newRel, {
      caseInsensitive: true,
      existingAssetPaths: [oldRel],
    })).toBe(3);
    expect(collect(insensitiveEditor)).toEqual([
      { src: newRel, alt: 'exact', title: null },
      { src: newRel, alt: 'lower', title: 'T' },
      { src: newRel, alt: 'upper', title: null },
      { src: 'assets/other.png', alt: 'other', title: null },
    ]);

    const sensitiveEditor = makeRealEditor(richMarkdown);
    expect(renameRichImageReferences(sensitiveEditor, oldRel, newRel, {
      caseInsensitive: false,
      existingAssetPaths: [oldRel],
    })).toBe(1);
    expect(collect(sensitiveEditor).map(image => image.src)).toEqual([
      newRel,
      'assets/photo.png',
      'assets/PHOTO.PNG',
      'assets/other.png',
    ]);
  });

  it('aligns classification with platform case semantics', () => {
    const assets: ImageAsset[] = [
      { relativePath: oldRel, fileName: 'Photo.PNG', bytes: 10, mime: 'image/png' },
    ];
    const doc = '![lower](assets/photo.png)';
    const insensitive = classifyImageAssets(assets, doc, { caseInsensitive: true });
    expect(insensitive.referenced.map(item => item.relativePath)).toEqual([oldRel]);
    expect(insensitive.missing).toEqual([]);

    const sensitive = classifyImageAssets(assets, doc, { caseInsensitive: false });
    expect(sensitive.unused.map(item => item.relativePath)).toEqual([oldRel]);
    expect(sensitive.missing.map(item => item.relativePath)).toEqual(['assets/photo.png']);
  });
});

/* -------------------------------------------------------------------------- */
/* Review regressions: #4B container references + safe preflight              */
/* -------------------------------------------------------------------------- */

describe('container references and rename preflight safety (#4B)', () => {
  const assetA: ImageAsset = {
    relativePath: 'assets/a.png',
    fileName: 'a.png',
    bytes: 10,
    mime: 'image/png',
  };
  const opts: ImageReferenceMatchOptions = { caseInsensitive: true };

  it('parses and rewrites reference definitions nested in blockquotes and list items', () => {
    const blockquote = '> ![alt][pic]\n>\n> [pic]: assets/a.png\n';
    expect(extractMarkdownImageSources(blockquote)).toEqual(['assets/a.png']);
    expect(parseRelativeAssetReferences(blockquote)).toEqual(['assets/a.png']);
    expect(replaceImageReferencesInMarkdown(blockquote, 'assets/a.png', 'assets/b.png', opts)).toBe(
      '> ![alt][pic]\n>\n> [pic]: assets/b.png\n',
    );
    expect(classifyImageAssets([assetA], blockquote, opts).referenced).toHaveLength(1);
    const plan = planImageReferenceRewrite(blockquote, 'assets/a.png', 'assets/b.png', opts);
    expect(plan.replacementCount).toBe(1);
    expect(plan.renderedReferenceCount).toBe(1);
    expect(plan.unresolved).toEqual([]);
    expect(plan.markdown).toBe('> ![alt][pic]\n>\n> [pic]: assets/b.png\n');

    const nestedQuote = '> > ![alt][pic]\n> >\n> > [pic]: assets/a.png\n';
    expect(parseRelativeAssetReferences(nestedQuote)).toEqual(['assets/a.png']);
    expect(replaceImageReferencesInMarkdown(nestedQuote, 'assets/a.png', 'assets/b.png', opts)).toBe(
      '> > ![alt][pic]\n> >\n> > [pic]: assets/b.png\n',
    );

    const list = '- ![alt][pic]\n- [pic]: assets/a.png\n';
    expect(parseRelativeAssetReferences(list)).toEqual(['assets/a.png']);
    expect(replaceImageReferencesInMarkdown(list, 'assets/a.png', 'assets/b.png', opts)).toBe(
      '- ![alt][pic]\n- [pic]: assets/b.png\n',
    );
  });

  it('rewrites only the destination of a definition and preserves image-looking title literals', () => {
    const withUsage = '[pic]: assets/a.png "see ![alt](assets/a.png)"\n\n![real][pic]\n';
    expect(extractMarkdownImageSources(withUsage)).toEqual(['assets/a.png']);
    expect(replaceImageReferencesInMarkdown(withUsage, 'assets/a.png', 'assets/b.png', opts)).toBe(
      '[pic]: assets/b.png "see ![alt](assets/a.png)"\n\n![real][pic]\n',
    );
    const plan = planImageReferenceRewrite(withUsage, 'assets/a.png', 'assets/b.png', opts);
    expect(plan.replacementCount).toBe(1);
    expect(plan.renderedReferenceCount).toBe(1);
    expect(plan.unresolved).toEqual([]);
    expect(classifyImageAssets([assetA], withUsage, opts).referenced).toHaveLength(1);

    const withoutUsage = '[pic]: assets/a.png "see ![alt](assets/a.png)"\n';
    expect(extractMarkdownImageSources(withoutUsage)).toEqual([]);
    expect(replaceImageReferencesInMarkdown(withoutUsage, 'assets/a.png', 'assets/b.png', opts)).toBe(
      '[pic]: assets/b.png "see ![alt](assets/a.png)"\n',
    );
    const unusedPlan = planImageReferenceRewrite(withoutUsage, 'assets/a.png', 'assets/b.png', opts);
    expect(unusedPlan.replacementCount).toBe(1);
    expect(unusedPlan.renderedReferenceCount).toBe(0);
    expect(unusedPlan.unresolved).toEqual([]);
    // Raw fallback protects the asset even though it only appears in a definition/title.
    expect(classifyImageAssets([assetA], withoutUsage, opts).referenced).toHaveLength(1);
  });

  it('flags residual live link/image-like references that the tokenizer cannot rewrite', () => {
    const link = '[下载](assets/a.png)\n';
    const plan = planImageReferenceRewrite(link, 'assets/a.png', 'assets/b.png', opts);
    expect(plan.replacementCount).toBe(0);
    expect(plan.renderedReferenceCount).toBe(0);
    expect(plan.mentioned).toBe(true);
    expect(plan.unresolved).toHaveLength(1);
    expect(plan.unresolved[0].excerpt).toContain('[下载](assets/a.png)');
    expect(plan.markdown).toBe(link);
    expect(replaceImageReferencesInMarkdown(link, 'assets/a.png', 'assets/b.png', opts)).toBe(link);

    const srcset = '<img srcset="assets/a.png 1x">\n';
    expect(planImageReferenceRewrite(srcset, 'assets/a.png', 'assets/b.png', opts).unresolved).toHaveLength(1);
    // Autolinks to the asset path are not image syntax and are not rewritten,
    // but they still count as unresolved live link-like mentions.
    expect(planImageReferenceRewrite('<assets/a.png>\n', 'assets/a.png', 'assets/b.png', opts).unresolved).toHaveLength(1);

    // Multi-line reference definitions are not rewritten; the adjacent-line
    // context still flags the residual path as unresolved so rename refuses.
    const multiLineDefinition = '[pic]:\n  assets/a.png\n\n![x][pic]\n';
    const multiPlan = planImageReferenceRewrite(multiLineDefinition, 'assets/a.png', 'assets/b.png', opts);
    expect(multiPlan.replacementCount).toBe(0);
    expect(multiPlan.mentioned).toBe(true);
    expect(multiPlan.unresolved).toHaveLength(1);
    expect(multiPlan.unresolved[0].excerpt).toContain('assets/a.png');

    // Plain prose without live image/link syntax is safe: mentioned but not blocking.
    const prose = '说明文字里的 assets/a.png 不应阻止无害改名。\n';
    const prosePlan = planImageReferenceRewrite(prose, 'assets/a.png', 'assets/b.png', opts);
    expect(prosePlan.mentioned).toBe(true);
    expect(prosePlan.unresolved).toEqual([]);
    expect(prosePlan.replacementCount).toBe(0);
  });
});

/* -------------------------------------------------------------------------- */
/* Review regressions: #5 code blocks / container fences / title literals     */
/* -------------------------------------------------------------------------- */

describe('code block and literal preservation (#5)', () => {
  const asset: ImageAsset = {
    relativePath: 'assets/a.png',
    fileName: 'a.png',
    bytes: 10,
    mime: 'image/png',
  };
  const oldRel = 'assets/a.png';
  const newRel = 'assets/new.png';
  const opts: ImageReferenceMatchOptions = { caseInsensitive: true };

  it('ignores four-space indented code blocks and protects them conservatively in classification', () => {
    const markdown = '    ![indented](assets/a.png)\n';
    expect(extractMarkdownImageSources(markdown)).toEqual([]);
    expect(parseRelativeAssetReferences(markdown)).toEqual([]);
    expect(replaceImageReferencesInMarkdown(markdown, oldRel, newRel, opts)).toBe(markdown);
    const classification = classifyImageAssets([asset], markdown, opts);
    expect(classification.referenced).toHaveLength(1);
    expect(classification.unused).toEqual([]);
    const plan = planImageReferenceRewrite(markdown, oldRel, newRel, opts);
    expect(plan.replacementCount).toBe(0);
    expect(plan.renderedReferenceCount).toBe(0);
    expect(plan.mentioned).toBe(true);
    expect(plan.unresolved).toEqual([]);
    expect(plan.markdown).toBe(markdown);

    const blockquoteCode = '>     ![indented quote](assets/a.png)\n';
    expect(extractMarkdownImageSources(blockquoteCode)).toEqual([]);
    expect(replaceImageReferencesInMarkdown(blockquoteCode, oldRel, newRel, opts)).toBe(blockquoteCode);
    expect(planImageReferenceRewrite(blockquoteCode, oldRel, newRel, opts).unresolved).toEqual([]);
  });

  it('treats a four-space line directly after paragraph text as continuation (real image), not code', () => {
    const markdown = 'paragraph text\n    ![continuation](assets/a.png)\n';
    expect(extractMarkdownImageSources(markdown)).toEqual(['assets/a.png']);
    expect(replaceImageReferencesInMarkdown(markdown, oldRel, newRel, opts)).toBe(
      'paragraph text\n    ![continuation](assets/new.png)\n',
    );
  });

  it('recognizes fenced code nested in blockquotes and list items', () => {
    const quoteFence = '> ~~~\n> ![code](assets/a.png)\n> ~~~\n';
    expect(extractMarkdownImageSources(quoteFence)).toEqual([]);
    expect(parseRelativeAssetReferences(quoteFence)).toEqual([]);
    expect(replaceImageReferencesInMarkdown(quoteFence, oldRel, newRel, opts)).toBe(quoteFence);
    const plan = planImageReferenceRewrite(quoteFence, oldRel, newRel, opts);
    expect(plan.replacementCount).toBe(0);
    expect(plan.unresolved).toEqual([]);
    expect(plan.markdown).toBe(quoteFence);
    // Conservative raw fallback still marks the asset referenced for cleanup.
    expect(classifyImageAssets([asset], quoteFence, opts).referenced).toHaveLength(1);

    const listFence = '- ~~~\n  ![code](assets/a.png)\n  ~~~\n';
    expect(extractMarkdownImageSources(listFence)).toEqual([]);
    expect(replaceImageReferencesInMarkdown(listFence, oldRel, newRel, opts)).toBe(listFence);
    expect(planImageReferenceRewrite(listFence, oldRel, newRel, opts).unresolved).toEqual([]);

    const mixed = '> ~~~\n> ![code](assets/a.png)\n> ~~~\n\n![real](assets/a.png)\n';
    expect(extractMarkdownImageSources(mixed)).toEqual(['assets/a.png']);
    expect(replaceImageReferencesInMarkdown(mixed, oldRel, newRel, opts)).toBe(
      '> ~~~\n> ![code](assets/a.png)\n> ~~~\n\n![real](assets/new.png)\n',
    );
    const mixedPlan = planImageReferenceRewrite(mixed, oldRel, newRel, opts);
    expect(mixedPlan.replacementCount).toBe(1);
    expect(mixedPlan.renderedReferenceCount).toBe(1);
    expect(mixedPlan.unresolved).toEqual([]);
  });

  it('does not treat indented code inside a list item as a live image', () => {
    const markdown = '- item\n\n      ![code](assets/a.png)\n\n![real](assets/a.png)\n';
    expect(extractMarkdownImageSources(markdown)).toEqual(['assets/a.png']);
    expect(replaceImageReferencesInMarkdown(markdown, oldRel, newRel, opts)).toBe(
      '- item\n\n      ![code](assets/a.png)\n\n![real](assets/new.png)\n',
    );
  });
});

/* -------------------------------------------------------------------------- */
/* Review regressions: #4B/#6 manager preflight, rollback, in-flight closing  */
/* -------------------------------------------------------------------------- */

describe('image manager rename safety and in-flight close guards (#4B/#6)', () => {
  const oldAsset: ImageAsset = {
    relativePath: 'assets/old.png',
    fileName: 'old.png',
    bytes: 100,
    mime: 'image/png',
  };

  async function startRenameTo(input: HTMLInputElement, newName: string): Promise<void> {
    setInputValue(input, newName);
    await settleUi();
    input.closest('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settleUi();
  }

  it('refuses a rename before touching disk when a live reference cannot be rewritten', async () => {
    const markdown = '[下载](assets/old.png)\n';
    const toasts: Array<{ message: string; kind: string }> = [];
    const { gateway, calls } = createFakeGateway({ list: async () => [oldAsset] });
    openManagerForTest({
      documentPath: 'C:\\docs\\note.md',
      getMarkdown: () => markdown,
      mode: 'source',
      editor: null,
      onToast: (message, kind) => toasts.push({ message, kind }),
      gateway,
    });
    await settleUi();
    document.querySelector<HTMLButtonElement>('[data-asset-path="assets/old.png"] button')?.click();
    await settleUi();
    const input = document.querySelector<HTMLInputElement>('[data-role="rename-input"]');
    expect(input).not.toBeNull();
    if (!input) return;
    await startRenameTo(input, 'renamed.png');

    expect(calls.rename).toEqual([]);
    expect(calls.list).toHaveLength(1);
    expect(markdown).toBe('[下载](assets/old.png)\n');
    expect(document.querySelector('[data-asset-path="assets/old.png"]')).not.toBeNull();
    const inlineError = document.querySelector('.image-manager__row-error')?.textContent ?? '';
    expect(inlineError).toContain('已取消重命名');
    expect(toasts).toEqual([]);
    const closeButton = document.querySelector<HTMLButtonElement>('[data-action="close"]');
    expect(closeButton?.disabled).toBe(false);
  });

  it('refuses renaming a referenced asset in source mode without a reference updater', async () => {
    const markdown = '![图](assets/old.png)\n';
    const { gateway, calls } = createFakeGateway({ list: async () => [oldAsset] });
    openManagerForTest({
      documentPath: 'C:\\docs\\note.md',
      getMarkdown: () => markdown,
      mode: 'source',
      editor: null,
      onToast: () => {},
      gateway,
    });
    await settleUi();
    document.querySelector<HTMLButtonElement>('[data-asset-path="assets/old.png"] button')?.click();
    await settleUi();
    const input = document.querySelector<HTMLInputElement>('[data-role="rename-input"]');
    expect(input).not.toBeNull();
    if (!input) return;
    await startRenameTo(input, 'renamed.png');

    expect(calls.rename).toEqual([]);
    expect(markdown).toBe('![图](assets/old.png)\n');
    expect(document.querySelector('[data-asset-path="assets/old.png"]')).not.toBeNull();
    expect(document.querySelector('.image-manager__row-error')?.textContent).toContain('当前为源码模式');
  });

  it('still allows a file-only rename in source mode when nothing references the asset', async () => {
    let assets: ImageAsset[] = [{ ...oldAsset, relativePath: 'assets/unused.png', fileName: 'unused.png' }];
    const toasts: Array<{ message: string; kind: string }> = [];
    let changed = 0;
    const { gateway, calls } = createFakeGateway({
      list: async () => assets,
      rename: async (_doc, relativePath, newFileName) => {
        const newRel = `assets/${newFileName}`;
        assets = assets.map(item => (item.relativePath === relativePath ? { ...item, relativePath: newRel, fileName: newFileName } : item));
        return newRel;
      },
    });
    openManagerForTest({
      documentPath: 'C:\\docs\\note.md',
      getMarkdown: () => '',
      mode: 'source',
      editor: null,
      onToast: (message, kind) => toasts.push({ message, kind }),
      onChanged: () => {
        changed += 1;
      },
      gateway,
    });
    await settleUi();
    document.querySelector<HTMLButtonElement>('[data-asset-path="assets/unused.png"] button')?.click();
    await settleUi();
    const input = document.querySelector<HTMLInputElement>('[data-role="rename-input"]');
    expect(input).not.toBeNull();
    if (!input) return;
    await startRenameTo(input, 'fresh.png');

    expect(calls.rename).toHaveLength(1);
    expect(calls.rename[0]).toMatchObject({ relativePath: 'assets/unused.png', newFileName: 'fresh.png' });
    expect(document.querySelector('[data-asset-path="assets/fresh.png"]')).not.toBeNull();
    expect(toasts).toEqual([]);
    expect(changed).toBe(1);
  });

  it('blocks every dismissal route while a rename is in flight, then applies references before closing', async () => {
    const gate = createDeferred();
    let assets: ImageAsset[] = [oldAsset];
    let markdown = '![图](assets/old.png)\n';
    const toasts: Array<{ message: string; kind: string }> = [];
    const updates: Array<[string, string]> = [];
    const receivedOptions: Array<ImageReferenceMatchOptions | undefined> = [];
    let changed = 0;
    const { gateway, calls } = createFakeGateway({
      list: async () => assets,
      rename: async (_doc, relativePath, newFileName) => {
        await gate.promise;
        const newRel = `assets/${newFileName}`;
        assets = assets.map(item => (item.relativePath === relativePath ? { ...item, relativePath: newRel, fileName: newFileName } : item));
        return newRel;
      },
    });
    const { host, closed } = openManagerForTest({
      documentPath: 'C:\\docs\\note.md',
      getMarkdown: () => markdown,
      mode: 'source',
      editor: null,
      onToast: (message, kind) => toasts.push({ message, kind }),
      onChanged: () => {
        changed += 1;
      },
      onRenameReference: (oldRel, newRel, options) => {
        updates.push([oldRel, newRel]);
        receivedOptions.push(options);
        markdown = replaceImageReferencesInMarkdown(markdown, oldRel, newRel, options);
        return 1;
      },
      gateway,
    });
    await settleUi();
    document.querySelector<HTMLButtonElement>('[data-asset-path="assets/old.png"] button')?.click();
    await settleUi();
    const input = document.querySelector<HTMLInputElement>('[data-role="rename-input"]');
    expect(input).not.toBeNull();
    if (!input) return;
    await startRenameTo(input, 'renamed.png');

    // Backend rename is pending: no reference update yet, UI is locked.
    expect(calls.rename).toHaveLength(1);
    expect(updates).toEqual([]);
    const settled = { value: false };
    void closed.then(() => {
      settled.value = true;
    });
    const manager = document.querySelector('.image-manager');
    const closeButton = document.querySelector<HTMLButtonElement>('[data-action="close"]');
    expect(manager?.getAttribute('aria-busy')).toBe('true');
    expect(closeButton?.disabled).toBe(true);
    expect(document.querySelector('[data-slot="dialog-content"]')?.getAttribute('data-busy')).toBe('true');

    // Footer close (disabled click).
    closeButton?.click();
    await settleUi();
    expect(document.querySelector('.image-manager')).not.toBeNull();
    expect(host.isOpen).toBe(true);
    expect(settled.value).toBe(false);

    // Top-right X (Radix Dialog Close).
    const xButton = document.querySelector<HTMLButtonElement>('[data-slot="dialog-close"]');
    expect(xButton).not.toBeNull();
    xButton?.click();
    await settleUi();
    expect(document.querySelector('.image-manager')).not.toBeNull();
    expect(host.isOpen).toBe(true);
    expect(settled.value).toBe(false);

    // Escape key.
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }),
    );
    await settleUi();
    expect(document.querySelector('.image-manager')).not.toBeNull();
    expect(host.isOpen).toBe(true);
    expect(settled.value).toBe(false);

    // Backdrop/outside pointer interaction.
    const overlay = document.querySelector('[data-slot="dialog-overlay"]');
    overlay?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
    overlay?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await settleUi();
    expect(document.querySelector('.image-manager')).not.toBeNull();
    expect(host.isOpen).toBe(true);
    expect(settled.value).toBe(false);

    // Completing the backend rename updates references before unlocking close.
    gate.resolve();
    await settleUi();
    expect(updates).toEqual([['assets/old.png', 'assets/renamed.png']]);
    expect(receivedOptions[0]?.existingAssetPaths).toEqual(['assets/old.png']);
    expect(typeof receivedOptions[0]?.caseInsensitive).toBe('boolean');
    expect(markdown).toBe('![图](assets/renamed.png)\n');
    expect(document.querySelector('[data-asset-path="assets/renamed.png"]')).not.toBeNull();
    expect(document.querySelector('[data-asset-path="assets/old.png"]')).toBeNull();
    expect(document.querySelector('.image-manager')?.getAttribute('aria-busy')).toBeNull();
    expect(closeButton?.disabled).toBe(false);
    expect(changed).toBe(1);
    expect(toasts).toEqual([]);

    // The same X button dismissal works once the operation has completed.
    xButton?.click();
    await closed;
    expect(settled.value).toBe(true);
    expect(host.isOpen).toBe(false);
  });

  it('blocks closing while trash is in flight and completes cleanup before unlocking', async () => {
    const gate = createDeferred();
    const unusedAsset: ImageAsset = {
      ...oldAsset,
      relativePath: 'assets/unused.png',
      fileName: 'unused.png',
    };
    const toasts: Array<{ message: string; kind: string }> = [];
    let changed = 0;
    const { gateway, calls } = createFakeGateway({
      list: async () => [unusedAsset],
      trash: async (_doc, paths) => {
        await gate.promise;
        return [...paths];
      },
    });
    const { host, closed } = openManagerForTest({
      documentPath: 'C:\\docs\\note.md',
      getMarkdown: () => '',
      mode: 'wysiwyg',
      editor: null,
      onToast: (message, kind) => toasts.push({ message, kind }),
      onChanged: () => {
        changed += 1;
      },
      gateway,
    });
    await settleUi();
    document.querySelector<HTMLInputElement>('[data-asset-path="assets/unused.png"] input[type="checkbox"]')?.click();
    await settleUi();
    const trashButton = document.querySelector<HTMLButtonElement>('[data-action="trash-unreferenced"]');
    expect(trashButton?.disabled).toBe(false);
    trashButton?.click();
    await settleUi();

    expect(calls.trash).toHaveLength(1);
    const settled = { value: false };
    void closed.then(() => {
      settled.value = true;
    });
    const closeButton = document.querySelector<HTMLButtonElement>('[data-action="close"]');
    expect(document.querySelector('.image-manager')?.getAttribute('aria-busy')).toBe('true');
    expect(closeButton?.disabled).toBe(true);
    expect(document.querySelector('[data-asset-path="assets/unused.png"]')).not.toBeNull();

    closeButton?.click();
    document.querySelector<HTMLButtonElement>('[data-slot="dialog-close"]')?.click();
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }),
    );
    await settleUi();
    expect(document.querySelector('.image-manager')).not.toBeNull();
    expect(host.isOpen).toBe(true);
    expect(settled.value).toBe(false);

    gate.resolve();
    await settleUi();
    expect(document.querySelector('[data-asset-path="assets/unused.png"]')).toBeNull();
    expect(toasts).toEqual([{ message: '已移动 1 个未引用图片到回收目录', kind: 'success' }]);
    expect(changed).toBe(1);
    expect(closeButton?.disabled).toBe(false);
    expect(document.querySelector('.image-manager')?.getAttribute('aria-busy')).toBeNull();

    closeButton?.click();
    await closed;
    expect(host.isOpen).toBe(false);
  });

  it('rolls the disk rename back when the host reference updater throws', async () => {
    const markdown = '![图](assets/old.png)\n';
    const toasts: Array<{ message: string; kind: string }> = [];
    let changed = 0;
    const { gateway, calls } = createFakeGateway({
      list: async () => [oldAsset],
      rename: async (_doc, _relativePath, newFileName) => `assets/${newFileName}`,
    });
    openManagerForTest({
      documentPath: 'C:\\docs\\note.md',
      getMarkdown: () => markdown,
      mode: 'source',
      editor: null,
      onToast: (message, kind) => toasts.push({ message, kind }),
      onChanged: () => {
        changed += 1;
      },
      onRenameReference: () => {
        throw new Error('宿主更新失败');
      },
      gateway,
    });
    await settleUi();
    document.querySelector<HTMLButtonElement>('[data-asset-path="assets/old.png"] button')?.click();
    await settleUi();
    const input = document.querySelector<HTMLInputElement>('[data-role="rename-input"]');
    expect(input).not.toBeNull();
    if (!input) return;
    await startRenameTo(input, 'renamed.png');

    expect(calls.rename).toEqual([
      { documentPath: 'C:\\docs\\note.md', relativePath: 'assets/old.png', newFileName: 'renamed.png' },
      { documentPath: 'C:\\docs\\note.md', relativePath: 'assets/renamed.png', newFileName: 'old.png' },
    ]);
    expect(markdown).toBe('![图](assets/old.png)\n');
    expect(document.querySelector('[data-asset-path="assets/old.png"]')).not.toBeNull();
    expect(document.querySelector('[data-asset-path="assets/renamed.png"]')).toBeNull();
    expect(document.querySelector('.image-manager__row-error')?.textContent).toContain('已恢复原文件名');
    expect(document.querySelector('.image-manager__row-error')?.textContent).toContain('宿主更新失败');
    expect(toasts.some(item => item.kind === 'error' && item.message.includes('已恢复原文件名') && item.message.includes('宿主更新失败'))).toBe(true);
    expect(changed).toBe(0);
    expect(document.querySelector<HTMLButtonElement>('[data-action="close"]')?.disabled).toBe(false);
  });

  it('reports explicit manual repair guidance when rollback also fails', async () => {
    const markdown = '![图](assets/old.png)\n';
    const toasts: Array<{ message: string; kind: string }> = [];
    let changed = 0;
    const { gateway, calls } = createFakeGateway({
      list: async () => [oldAsset],
      rename: async (_doc, relativePath, newFileName) => {
        if (relativePath === 'assets/old.png') {
          return `assets/${newFileName}`;
        }
        throw new Error('回滚被拒绝');
      },
    });
    openManagerForTest({
      documentPath: 'C:\\docs\\note.md',
      getMarkdown: () => markdown,
      mode: 'source',
      editor: null,
      onToast: (message, kind) => toasts.push({ message, kind }),
      onChanged: () => {
        changed += 1;
      },
      onRenameReference: () => {
        throw new Error('宿主更新失败');
      },
      gateway,
    });
    await settleUi();
    document.querySelector<HTMLButtonElement>('[data-asset-path="assets/old.png"] button')?.click();
    await settleUi();
    const input = document.querySelector<HTMLInputElement>('[data-role="rename-input"]');
    expect(input).not.toBeNull();
    if (!input) return;
    await startRenameTo(input, 'renamed.png');

    expect(calls.rename.map(call => [call.relativePath, call.newFileName])).toEqual([
      ['assets/old.png', 'renamed.png'],
      ['assets/renamed.png', 'old.png'],
    ]);
    // Disk now holds the new name: the row mirrors reality while the document
    // still needs manual repair, with explicit guidance shown inline and toasted.
    expect(document.querySelector('[data-asset-path="assets/renamed.png"]')).not.toBeNull();
    expect(document.querySelector('[data-asset-path="assets/old.png"]')).toBeNull();
    expect(document.querySelector('[data-role="rename-input"]')).toBeNull();
    const alert = document.querySelector('.image-manager__alert')?.textContent ?? '';
    expect(alert).toContain('图片已重命名为 assets/renamed.png');
    expect(alert).toContain('宿主更新失败');
    expect(alert).toContain('回滚被拒绝');
    expect(alert).toContain('请手动将文档中的 assets/old.png 替换为 assets/renamed.png');
    expect(toasts.some(item => item.kind === 'error' && item.message.includes('请手动将文档中的 assets/old.png'))).toBe(true);
    expect(markdown).toBe('![图](assets/old.png)\n');
    expect(changed).toBe(1);
    expect(document.querySelector<HTMLButtonElement>('[data-action="close"]')?.disabled).toBe(false);
  });

  it('keeps disk and document at the new name when the updater throws after fully rewriting', async () => {
    let markdown = '![图](assets/old.png)\n';
    let assets: ImageAsset[] = [oldAsset];
    const toasts: Array<{ message: string; kind: string }> = [];
    let changed = 0;
    const { gateway, calls } = createFakeGateway({
      list: async () => assets,
      rename: async (_doc, relativePath, newFileName) => {
        const newRel = `assets/${newFileName}`;
        assets = assets.map(item => (item.relativePath === relativePath ? { ...item, relativePath: newRel, fileName: newFileName } : item));
        return newRel;
      },
    });
    openManagerForTest({
      documentPath: 'C:\\docs\\note.md',
      getMarkdown: () => markdown,
      mode: 'source',
      editor: null,
      onToast: (message, kind) => toasts.push({ message, kind }),
      onChanged: () => {
        changed += 1;
      },
      onRenameReference: (oldRel, newRel, options) => {
        markdown = replaceImageReferencesInMarkdown(markdown, oldRel, newRel, options);
        throw new Error('回调尾部错误');
      },
      gateway,
    });
    await settleUi();
    document.querySelector<HTMLButtonElement>('[data-asset-path="assets/old.png"] button')?.click();
    await settleUi();
    const input = document.querySelector<HTMLInputElement>('[data-role="rename-input"]');
    expect(input).not.toBeNull();
    if (!input) return;
    await startRenameTo(input, 'renamed.png');

    // The document was fully rewritten before the throw, so no rollback rename
    // is attempted; both sides stay at the new name and the callback error is surfaced.
    expect(calls.rename).toHaveLength(1);
    expect(markdown).toBe('![图](assets/renamed.png)\n');
    expect(document.querySelector('[data-asset-path="assets/renamed.png"]')).not.toBeNull();
    expect(document.querySelector('[data-asset-path="assets/old.png"]')).toBeNull();
    expect(toasts.some(item => item.kind === 'error' && item.message.includes('宿主回调报告错误') && item.message.includes('回调尾部错误'))).toBe(true);
    expect(changed).toBe(1);
    expect(document.querySelector<HTMLButtonElement>('[data-action="close"]')?.disabled).toBe(false);
  });

  it('rolls back when the updater resolves without actually changing the live document', async () => {
    const markdown = '![图](assets/old.png)\n';
    const toasts: Array<{ message: string; kind: string }> = [];
    const { gateway, calls } = createFakeGateway({
      list: async () => [oldAsset],
      rename: async (_doc, _relativePath, newFileName) => `assets/${newFileName}`,
    });
    openManagerForTest({
      documentPath: 'C:\\docs\\note.md',
      getMarkdown: () => markdown,
      mode: 'source',
      editor: null,
      onToast: (message, kind) => toasts.push({ message, kind }),
      onRenameReference: () => 1,
      gateway,
    });
    await settleUi();
    document.querySelector<HTMLButtonElement>('[data-asset-path="assets/old.png"] button')?.click();
    await settleUi();
    const input = document.querySelector<HTMLInputElement>('[data-role="rename-input"]');
    expect(input).not.toBeNull();
    if (!input) return;
    await startRenameTo(input, 'renamed.png');

    expect(calls.rename.map(call => [call.relativePath, call.newFileName])).toEqual([
      ['assets/old.png', 'renamed.png'],
      ['assets/renamed.png', 'old.png'],
    ]);
    expect(document.querySelector('[data-asset-path="assets/old.png"]')).not.toBeNull();
    expect(document.querySelector('[data-asset-path="assets/renamed.png"]')).toBeNull();
    expect(document.querySelector('.image-manager__row-error')?.textContent).toContain('仍存在未更新的图片引用');
    expect(toasts.some(item => item.kind === 'error' && item.message.includes('已恢复原文件名'))).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/* Review regressions: #7 native modal drop guard                             */
/* -------------------------------------------------------------------------- */

describe('ImageAssetController interaction guard (#7)', () => {
  it('ignores Tauri native drops while a modal is open and imports normally after it closes', async () => {
    const fixture = createHost();
    let blocked = true;
    const open = vi.fn(async (_paths: string[]) => {});
    const host: ImageAssetHost = { ...fixture.host, isInteractionBlocked: () => blocked, openDroppedDocuments: open };
    const { gateway, calls } = createFakeGateway();
    webviewMock.handler = null;
    webviewMock.attachError = null;
    webviewMock.listenCalls = 0;
    webviewMock.unlistenCalls = 0;
    const original = Object.getOwnPropertyDescriptor(window, '__TAURI_INTERNALS__');
    Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {} });
    try {
      const controller = track(new ImageAssetController(host, { gateway }));
      await settleUi();
      expect(controller.isNativeDragDropActive).toBe(true);

      // Modal open: native drop is ignored without toast, gateway call or editor access.
      emitWebviewEvent({ type: 'drop', paths: ['C:\\pics\\blocked.png'], position: { x: 0, y: 0 } });
      emitWebviewEvent({ type: 'drop', paths: ['/blocked.md', '/pic.png'], position: { x: 0, y: 0 } });
      await settleUi();
      await controller.whenIdle();
      expect(open).not.toHaveBeenCalled();
      expect(calls.importFile).toHaveLength(0);
      expect(calls.save).toHaveLength(0);
      expect(fixture.fakeEditor.images).toEqual([]);
      expect(fixture.fakeEditor.calls).toEqual([]);
      expect(fixture.state.toasts).toEqual([]);

      // Direct DOM paste/drop also respects the guard while it is active.
      const domFile = makeFile('blocked-dom.png', 'dom-bytes', 'image/png');
      dispatchPaste(fixture.editorDom, { items: [fileItem(domFile)], files: [domFile] });
      dispatchDrag(fixture.editorDom, 'drop', { types: ['Files'], files: [domFile] });
      await controller.whenIdle();
      expect(calls.save).toHaveLength(0);
      expect(fixture.fakeEditor.images).toEqual([]);
      expect(fixture.state.toasts).toEqual([]);

      // Modal closes: the next native drop imports and inserts normally.
      blocked = false;
      emitWebviewEvent({ type: 'drop', paths: ['C:\\pics\\allowed.png'], position: { x: 0, y: 0 } });
      await controller.whenIdle();
      expect(calls.importFile).toEqual([
        { documentPath: 'C:\\docs\\note.md', sourcePath: 'C:\\pics\\allowed.png' },
      ]);
      expect(fixture.fakeEditor.images).toEqual([{ src: 'assets/allowed.png', alt: 'allowed' }]);

      // Opening a modal again blocks the next native drop as well.
      blocked = true;
      emitWebviewEvent({ type: 'drop', paths: ['C:\\pics\\blocked-again.png'], position: { x: 0, y: 0 } });
      await controller.whenIdle();
      expect(calls.importFile).toHaveLength(1);
      expect(fixture.fakeEditor.images).toHaveLength(1);
    } finally {
      if (original) {
        Object.defineProperty(window, '__TAURI_INTERNALS__', original);
      } else {
        delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
      }
    }
  });

  it('does not insert a queued image if a modal opens while its save is in flight', async () => {
    const fixture = createHost();
    let blocked = false;
    const host: ImageAssetHost = { ...fixture.host, isInteractionBlocked: () => blocked };
    const gate = createDeferred();
    const { gateway, calls } = createFakeGateway({
      async save(_doc, dataBase64) {
        if (dataBase64 === b64(utf8('late-bytes'))) {
          await gate.promise;
          return { relativePath: 'assets/late.png', fileName: 'late.png', bytes: 1, mime: 'image/png' };
        }
        return { relativePath: 'assets/open.png', fileName: 'open.png', bytes: 1, mime: 'image/png' };
      },
    });
    const controller = track(new ImageAssetController(host, { gateway }));
    const lateFile = makeFile('late.png', 'late-bytes');
    dispatchPaste(fixture.editorDom, { items: [], files: [lateFile] });
    await flushMicrotasks();
    expect(calls.save).toHaveLength(1);

    blocked = true;
    gate.resolve();
    await controller.whenIdle();
    expect(fixture.fakeEditor.images).toEqual([]);
    expect(fixture.state.toasts).toEqual([]);

    blocked = false;
    const openFile = makeFile('open.png', 'open-bytes');
    dispatchPaste(fixture.editorDom, { items: [], files: [openFile] });
    await controller.whenIdle();
    expect(fixture.fakeEditor.images).toEqual([{ src: 'assets/open.png', alt: 'open' }]);
  });

  it('keeps legacy behaviour when the optional guard is absent', async () => {
    const fixture = createHost();
    expect('isInteractionBlocked' in fixture.host).toBe(false);
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(fixture.host, { gateway }));
    const file = makeFile('legacy.png', 'legacy-bytes');
    dispatchPaste(fixture.editorDom, { items: [], files: [file] });
    await controller.whenIdle();
    expect(calls.save).toHaveLength(1);
    expect(fixture.fakeEditor.images).toEqual([{ src: 'assets/saved-1.png', alt: 'legacy' }]);
  });
});

/* -------------------------------------------------------------------------- */
/* Controller source insertion: undoable native path and explicit fallback    */
/* -------------------------------------------------------------------------- */

describe('ImageAssetController source insertion undo handling', () => {
  it('warns explicitly and emits exactly one input when only the non-undoable fallback is available', async () => {
    const fixture = createHost();
    fixture.state.mode = 'source';
    fixture.state.editor = null;
    fixture.textarea.value = 'hello world';
    fixture.textarea.setSelectionRange(5, 5);
    const exec = installFakeTextareaExec('missing');
    let inputEvents = 0;
    let bubbles = false;
    fixture.pane.addEventListener('input', event => {
      inputEvents += 1;
      bubbles = event.bubbles;
    });
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(fixture.host, { gateway }));
    const file = makeFile('降级图.png', 'fallback-bytes', 'image/png');
    dispatchPaste(fixture.textarea, { items: [fileItem(file)], files: [file] });
    await controller.whenIdle();

    expect(calls.save).toHaveLength(1);
    expect(exec.calls).toHaveLength(0);
    expect(fixture.textarea.value).toBe('hello![降级图](assets/saved-1.png) world');
    // The helper's synthetic input is the only one; no duplicate manual dispatch.
    expect(inputEvents).toBe(1);
    expect(bubbles).toBe(true);
    expect(fixture.state.toasts).toEqual([
      { message: '图片已插入，但当前环境不支持原生撤销，无法用 Ctrl+Z 撤回', kind: 'info' },
    ]);
    expect(fixture.fakeEditor.images).toEqual([]);
  });

  it('refuses a read-only source textarea and reports the saved asset with manual Markdown guidance', async () => {
    const fixture = createHost();
    fixture.state.mode = 'source';
    fixture.state.editor = null;
    fixture.textarea.value = '原文';
    fixture.textarea.setSelectionRange(1, 1);
    fixture.textarea.readOnly = true;
    const exec = installFakeTextareaExec('native');
    let inputEvents = 0;
    fixture.pane.addEventListener('input', () => {
      inputEvents += 1;
    });
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(fixture.host, { gateway }));
    const file = makeFile('锁定.png', 'readonly-bytes', 'image/png');
    dispatchPaste(fixture.textarea, { items: [fileItem(file)], files: [file] });
    await controller.whenIdle();

    // The asset was saved, but neither the native command nor a fallback ran.
    expect(calls.save).toHaveLength(1);
    expect(exec.calls).toHaveLength(0);
    expect(fixture.textarea.value).toBe('原文');
    expect(fixture.textarea.selectionStart).toBe(1);
    expect(fixture.textarea.selectionEnd).toBe(1);
    expect(inputEvents).toBe(0);
    expect(fixture.state.toasts).toEqual([
      {
        message: '图片已保存，但无法插入源码编辑器（源码编辑区当前不可编辑）。请手动插入：![锁定](assets/saved-1.png)',
        kind: 'error',
      },
    ]);
    expect(fixture.fakeEditor.images).toEqual([]);
  });
});

/* -------------------------------------------------------------------------- */
/* Windows clipboard duplicate paste regressions                              */
/* -------------------------------------------------------------------------- */

describe('Windows clipboard paste dedupe', () => {
  function pngBytes(): Uint8Array {
    const bytes = new Uint8Array(792);
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d];
    signature.forEach((value, index) => {
      bytes[index] = value;
    });
    for (let i = signature.length; i < bytes.length; i += 1) {
      bytes[i] = (i * 17 + 5) & 0xff;
    }
    return bytes;
  }

  function bmpBytes(): Uint8Array {
    const bytes = new Uint8Array(160);
    bytes[0] = 0x42;
    bytes[1] = 0x4d;
    for (let i = 2; i < bytes.length; i += 1) {
      bytes[i] = (i * 29 + 3) & 0xff;
    }
    return bytes;
  }

  function applyAsBytes(bytes: Uint8Array, seed: number): Uint8Array {
    const copy = bytes.slice();
    for (let i = 12; i < copy.length; i += 1) {
      copy[i] = (copy[i] + seed * (i % 7 + 1)) & 0xff;
    }
    return copy;
  }

  it('compares payload bytes exactly', () => {
    expect(areBytesEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true);
    expect(areBytesEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]))).toBe(false);
    expect(areBytesEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3]))).toBe(false);
    expect(areBytesEqual(new Uint8Array(), new Uint8Array())).toBe(true);
  });

  it('collapses the real Chromium/WebView2 items snapshot and .files mirror with different lastModified', async () => {
    const png = pngBytes();
    let snapshotClock = 1798086180678;
    const nextItemSnapshot = () => makeFile('image.png', png, 'image/png', snapshotClock++);
    const mirrorSnapshot = makeFile('image.png', png, 'image/png', 1798086180677);

    // Collector-level behavior: same physical bitmap exposed through both views
    // (each getAsFile() call would return a fresh snapshot with a new timestamp).
    const transfer = {
      items: [{ kind: 'file', type: 'image/png', getAsFile: nextItemSnapshot }],
      files: [mirrorSnapshot],
    } as unknown as DataTransfer;
    const collected = collectClipboardImageFiles(transfer);
    expect(collected).toHaveLength(1);
    expect(collected[0].name).toBe('image.png');

    const fixture = createHost();
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(fixture.host, { gateway }));
    const event = dispatchPaste(fixture.editorDom, {
      items: [{ kind: 'file', type: 'image/png', getAsFile: nextItemSnapshot }],
      files: [mirrorSnapshot],
    });
    expect(event.defaultPrevented).toBe(true);
    await controller.whenIdle();

    expect(calls.save).toHaveLength(1);
    expect(calls.save[0]).toMatchObject({ suggestedName: 'image.png', dataBase64: b64(png) });
    expect(fixture.fakeEditor.images).toEqual([{ src: 'assets/saved-1.png', alt: 'image' }]);
    expect(fixture.state.toasts).toEqual([]);
  });

  it('collapses duplicate snapshots with different names/metadata only when actual bytes are identical', async () => {
    const png = pngBytes();
    const first = makeFile('image.png', png, 'image/png', 1798086180678);
    const second = makeFile('image-bmp.png', png, 'image/png', 1798086189111);
    const third = makeFile('image.png', png, 'image/png', 1798086189222);

    // Names differ (collector keeps both), but identical bytes are removed in the controller.
    const collected = collectClipboardImageFiles({
      items: [fileItem(first), fileItem(third)],
      files: [second],
    } as unknown as DataTransfer);
    expect(collected.length).toBeGreaterThanOrEqual(2);

    const fixture = createHost();
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(fixture.host, { gateway }));
    dispatchPaste(fixture.editorDom, {
      items: [{ kind: 'file', type: 'image/png', getAsFile: () => first }, { kind: 'file', type: 'image/png', getAsFile: () => third }],
      files: [second],
    });
    await controller.whenIdle();
    expect(calls.save).toHaveLength(1);
    expect(calls.save[0].dataBase64).toBe(b64(png));
    expect(fixture.fakeEditor.images).toHaveLength(1);
  });

  it('keeps one preferred representation when one Windows clipboard image surfaces as PNG and BMP encodings', async () => {
    const png = pngBytes();
    const bmp = bmpBytes();
    const pngSnapshot = () => makeFile('image.png', png, 'image/png', 1798086180678);
    const bmpSnapshot = () => makeFile('image.bmp', bmp, 'image/bmp', 1798086180679);

    const collected = collectClipboardImageFiles({
      items: [
        { kind: 'file', type: 'image/bmp', getAsFile: bmpSnapshot },
        { kind: 'file', type: 'image/png', getAsFile: pngSnapshot },
      ],
      files: [bmpSnapshot(), pngSnapshot()],
    } as unknown as DataTransfer);
    expect(collected).toHaveLength(1);
    expect(collected[0].name).toBe('image.png');
    expect(collected[0].type).toBe('image/png');

    const fixture = createHost();
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(fixture.host, { gateway }));
    dispatchPaste(fixture.editorDom, {
      items: [
        { kind: 'file', type: 'image/bmp', getAsFile: bmpSnapshot },
        { kind: 'file', type: 'image/png', getAsFile: pngSnapshot },
      ],
      files: [bmpSnapshot(), pngSnapshot()],
    });
    await controller.whenIdle();
    expect(calls.save).toHaveLength(1);
    expect(calls.save[0]).toMatchObject({ suggestedName: 'image.png', dataBase64: b64(png) });
    expect(fixture.fakeEditor.images).toEqual([{ src: 'assets/saved-1.png', alt: 'image' }]);
  });

  it('preserves all files in a genuine multi-file clipboard paste including same-size identical-timestamp images', async () => {
    const png = pngBytes();
    const firstBytes = applyAsBytes(png, 1);
    const secondBytes = applyAsBytes(png, 2);
    expect(firstBytes.byteLength).toBe(secondBytes.byteLength);
    const first = makeFile('alpha.png', firstBytes, 'image/png', 1798086300000);
    const second = makeFile('beta.png', secondBytes, 'image/png', 1798086300000);
    const jpegContent = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const jpeg = makeFile('gamma.jpg', jpegContent, 'image/jpeg', 1798086211925);
    const files = [first, second, jpeg];
    const items = files.map(file => fileItem(file));

    const collected = collectClipboardImageFiles({ items, files } as unknown as DataTransfer);
    expect(collected).toEqual(files);

    const fixture = createHost();
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(fixture.host, { gateway }));
    dispatchPaste(fixture.editorDom, { items, files });
    await controller.whenIdle();

    expect(calls.save).toHaveLength(3);
    expect(calls.save.map(call => call.suggestedName)).toEqual(['alpha.png', 'beta.png', 'gamma.jpg']);
    expect(calls.save.map(call => call.dataBase64)).toEqual([
      b64(firstBytes),
      b64(secondBytes),
      b64(jpegContent),
    ]);
    expect(fixture.fakeEditor.images).toEqual([
      { src: 'assets/saved-1.png', alt: 'alpha' },
      { src: 'assets/saved-2.png', alt: 'beta' },
      { src: 'assets/saved-3.png', alt: 'gamma' },
    ]);
    expect(fixture.state.toasts).toEqual([]);
  });

  it('does not swallow two rapid legitimate pastes of the same clipboard image', async () => {
    const png = pngBytes();
    let snapshot = 0;
    const freshPayload = () => ({
      items: [{
        kind: 'file',
        type: 'image/png',
        getAsFile: () => makeFile('image.png', png, 'image/png', 1798086400000 + snapshot++),
      }],
      files: [makeFile('image.png', png, 'image/png', 1798086400000 + snapshot++)],
    });
    const fixture = createHost();
    const { gateway, calls } = createFakeGateway();
    const controller = track(new ImageAssetController(fixture.host, { gateway }));

    // Back-to-back trusted paste gestures (same physical clipboard contents);
    // each one is a distinct user action and must save/insert once.
    dispatchPaste(fixture.editorDom, freshPayload());
    dispatchPaste(fixture.editorDom, freshPayload());
    await controller.whenIdle();

    expect(calls.save).toHaveLength(2);
    expect(calls.save.every(call => call.dataBase64 === b64(png))).toBe(true);
    expect(fixture.fakeEditor.images).toEqual([
      { src: 'assets/saved-1.png', alt: 'image' },
      { src: 'assets/saved-2.png', alt: 'image' },
    ]);
    expect(fixture.state.toasts).toEqual([]);

    // A third paste after the queue settles is also kept.
    dispatchPaste(fixture.editorDom, freshPayload());
    await controller.whenIdle();
    expect(calls.save).toHaveLength(3);
    expect(fixture.fakeEditor.images).toHaveLength(3);
  });
});


