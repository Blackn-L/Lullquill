import { Editor } from '@tiptap/core';
import { CellSelection } from '@tiptap/pm/tables';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditorExtensions } from '../src/editor/extensions';
import { copyRichText } from '../src/export/clipboard';
import { captureDocument, exportHtml, isRasterDataUrl, safeArticle } from '../src/export/render';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aZkAAAAASUVORK5CYII=';
const TABLE = '| 甲 | 乙 |\n| :--- | ---: |\n| 一 | 二 |\n| 三 | 四 |';
let editor: Editor;

function makeEditor(content = ''): Editor {
  editor = new Editor({
    element: document.createElement('div'),
    extensions: createEditorExtensions({ baseDir: '/private/folder' }),
    content,
    contentType: 'markdown',
  });
  return editor;
}

afterEach(() => {
  editor?.destroy();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('captureDocument', () => {
  it('captures the marked selection or full document without editing the live state', () => {
    makeEditor('前**中间**后\n\n第二行');
    expect(captureDocument(editor, null, true).textContent).toBe('前中间后第二行');
    editor.commands.setTextSelection({ from: 2, to: 4 });
    const before = editor.state;
    const selection = captureDocument(editor, null, true);
    expect(selection.matches('article.tiptap')).toBe(true);
    expect(selection.textContent).toBe('中间');
    expect(selection.querySelector('strong')?.textContent).toBe('中间');
    expect(captureDocument(editor, null, false).textContent).toBe('前中间后第二行');
    expect(captureDocument(editor, '# 当前源码', true).querySelector('h1')?.textContent).toBe('当前源码');
    expect(captureDocument(editor, '', false).textContent).toBe('');
    expect(editor.state).toBe(before);
  });

  it('wraps selected table rows and preserves only the selected cells', () => {
    makeEditor(TABLE);
    const cells: number[] = [];
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'tableCell') cells.push(pos);
    });
    const selection = CellSelection.create(editor.state.doc, cells[1], cells[3]);
    editor.view.dispatch(editor.state.tr.setSelection(selection));
    const article = captureDocument(editor, null, true);
    expect(Array.from(article.querySelectorAll('table td'), td => td.textContent)).toEqual(['二', '四']);
  });

  it('only turns standalone page comments into breaks for image export', () => {
    const raw = [
      '第一页', '<!-- page -->', '第二页', '行内 <!-- page --> 文字', '<!-- 私人批注 -->',
      '---', '~~~md\n<!-- page -->\n~~~',
    ].join('\n\n');
    makeEditor(raw);
    const { state, markdown, schema } = editor;
    editor.commands.setContent('其他文稿');
    for (const source of [raw, null]) {
      const snapshot = { state, markdown, schema };
      const cards = safeArticle(captureDocument(snapshot, source, false, 'cards'));
      expect(cards.querySelectorAll('[data-card-break]')).toHaveLength(1);
      expect(cards.querySelector('[data-card-break]')?.nextElementSibling?.textContent).toBe('第二页');
      expect(cards.querySelector('pre')?.textContent).toBe('<!-- page -->');
      expect(cards.querySelector('hr')).not.toBeNull();
      expect(cards.textContent).not.toMatch(/私人批注|其他文稿/);
      const normal = captureDocument(snapshot, source, false);
      expect(normal.querySelector('[data-card-break], [data-preserved="comment"]')).toBeNull();
    }
  });

  it('uses a separate document and raw src for both modes, leaving asset resolution intact', () => {
    const convertFileSrc = vi.fn(() => 'http://asset.localhost/private/folder/a.png');
    vi.stubGlobal('__TAURI_INTERNALS__', { convertFileSrc });
    makeEditor('![本地](a.png)');
    convertFileSrc.mockClear();
    const rich = captureDocument(editor, null, false);
    const source = captureDocument(editor, '![原始](assets/a%20b.png)\n\n![远程](https://example.org/b.png)', false);
    expect(rich.ownerDocument).not.toBe(document);
    expect(source.ownerDocument).not.toBe(document);
    expect(rich.querySelector('img')?.getAttribute('src')).toBe('a.png');
    expect(Array.from(source.querySelectorAll('img'), img => img.getAttribute('src')))
      .toEqual(['assets/a%20b.png', 'https://example.org/b.png']);
    expect(convertFileSrc).not.toHaveBeenCalled();
    expect(editor.getHTML()).toContain('asset.localhost');
    expect(convertFileSrc).toHaveBeenCalledWith('/private/folder/a.png', 'asset');
  });
});

describe('standalone HTML and print content', () => {
  it('preserves rich blocks, task state, alignment and highlighted code for both themes', () => {
    const article = captureDocument(makeEditor(), [
      '# 标题', '> 引用', '4. 第四\n5. 第五', '- [x] 完成\n- [ ] 待办', TABLE,
      '```js\nconst text = "<img>";\n```',
    ].join('\n\n'), false);
    for (const theme of ['github-light', 'paper'] as const) {
      const html = exportHtml(article, '测试 & 标题', theme);
      expect(html).toMatch(/^<!doctype html>/i);
      const doc = new DOMParser().parseFromString(html, 'text/html');
      expect(doc.documentElement.dataset.theme).toBe(theme);
      expect(doc.title).toBe('测试 & 标题');
      expect(doc.querySelector('style')?.textContent).toContain('.hljs-keyword');
      expect(doc.querySelector('blockquote')?.textContent).toBe('引用');
      expect(doc.querySelector('ol')?.getAttribute('start')).toBe('4');
      expect(doc.querySelectorAll('ul[data-type="taskList"] input[disabled]')).toHaveLength(2);
      expect(doc.querySelector('input[checked]')?.getAttribute('aria-label')).toBe('已完成');
      expect(doc.querySelectorAll('table td')).toHaveLength(4);
      expect(doc.querySelector<HTMLElement>('table th:last-child')?.style.textAlign).toBe('right');
      expect(doc.querySelector('pre code.language-js .hljs-keyword')?.textContent).toBe('const');
      expect(doc.querySelector('pre')?.textContent).toBe('const text = "<img>";');
      expect(doc.querySelector('img')).toBeNull();
    }
  });

  it('drops active content, external resources, local links and unsafe styles after image substitution', () => {
    const article = captureDocument(makeEditor(), '[安全](https://example.org) [邮件](mailto:a@example.org) [本地](./note.md)', false);
    article.insertAdjacentHTML('beforeend', `
      <p onclick="alert(1)" style="background:url(https://bad.example)">
        <a href="java&#x09;script:alert(1)">脚本</a><a href="file:///private/note">文件</a>
        <a href="https://asset.localhost/private/note">资源</a><a href="//bad.example">外链</a>
      </p>
      <style>@import "https://bad.example";</style><script>alert(1)</script>
      <iframe srcdoc="bad"></iframe><svg onload="alert(1)"></svg><input type="image" src="bad">
      <img alt="远程" src="https://bad.example" srcset="/private/image">
      <img alt="本地" src="asset://localhost/private/image">
      <img alt="矢量" src="data:image/svg+xml;base64,PHN2Zy8+">
      <img alt="位图" src="${PNG}" srcset="https://bad.example" onerror="alert(1)">`);
    const clean = safeArticle(article);
    expect(clean.querySelectorAll('img')).toHaveLength(1);
    expect(clean.querySelector('img')?.getAttribute('src')).toBe(PNG);
    expect(clean.textContent).toContain('远程');
    expect(clean.querySelectorAll('[href]')).toHaveLength(2);
    expect(clean.querySelector('a')?.getAttribute('rel')).toContain('noreferrer');
    expect(clean.outerHTML).not.toMatch(/private|asset:|alert|srcset|bad\.example|note\.md|<svg|<iframe|<input|<script|style=/);
    const title = '标题</title><script>攻击</script>';
    const html = exportHtml(article, title, 'paper');
    expect(html).toContain("default-src 'none'");
    expect(html).toContain("img-src data:");
    expect(html).not.toMatch(/<script|bad\.example|private|srcset|alert|asset\.localhost/i);
    expect(new DOMParser().parseFromString(html, 'text/html').title).toBe(title);
    expect(exportHtml(article, 'C:\\private\\note.md', 'paper')).not.toContain('private');
    expect(article.querySelectorAll('img')).toHaveLength(4);
  });

  it('checks the header and magic bytes of embedded images', () => {
    expect(isRasterDataUrl(PNG)).toBe(true);
    expect(isRasterDataUrl('data:image/bmp;base64,' + btoa('BM' + '\0'.repeat(12) + '(\0\0\0'))).toBe(true);
    expect(isRasterDataUrl('data:image/bmp;base64,' + btoa('BM'))).toBe(false);
    expect(isRasterDataUrl(PNG.replace('png', 'jpeg'))).toBe(false);
    expect(isRasterDataUrl('data:image/png;base64,PHN2Zy8+')).toBe(false);
    expect(isRasterDataUrl('data:image/svg+xml;base64,PHN2Zy8+')).toBe(false);
    expect(isRasterDataUrl(PNG + ' invalid')).toBe(false);
  });
});

describe('copyRichText', () => {
  function mockClipboard() {
    class Item {
      constructor(readonly data: Record<string, Promise<Blob>>) {}
    }
    const write = vi.fn(async (_items: Item[]) => {});
    vi.stubGlobal('ClipboardItem', Item);
    vi.stubGlobal('navigator', { clipboard: { write } });
    return write;
  }

  it('starts the write during the gesture and supplies both formats after images resolve', async () => {
    const article = captureDocument(makeEditor(), [
      '**加粗**', '- [x] 已完成', TABLE, '![图片](assets/local.png)', '![外部](https://bad.example/image)',
    ].join('\n\n'), false);
    const write = mockClipboard();
    let resolve!: (value: HTMLElement) => void;
    const pending = copyRichText(new Promise(done => { resolve = done; }));
    expect(write).toHaveBeenCalledOnce();
    article.querySelector('img')!.setAttribute('src', PNG);
    resolve(article);
    await pending;
    const { data } = write.mock.calls[0][0][0];
    const rich = await data['text/html'];
    const plain = await data['text/plain'];
    expect(rich.type).toBe('text/html');
    expect(plain.type).toBe('text/plain');
    const html = await rich.text();
    expect(html).toContain('<strong>加粗</strong>');
    expect(html).toContain(PNG);
    expect(html).toContain('border-collapse');
    expect(html).not.toMatch(/bad\.example|local\.png/);
    expect(await plain.text()).toBe('加粗\n[x] 已完成\n甲\t乙\n一\t二\n三\t四\n图片\n外部');
  });

  it('reports a denied clipboard write', async () => {
    const article = captureDocument(makeEditor('正文'), null, false);
    mockClipboard().mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
    await expect(copyRichText(Promise.resolve(article))).rejects.toThrow('剪贴板权限');
  });

  it('preserves the reason for an image preparation failure', async () => {
    mockClipboard();
    const failure = new Error('图片处理失败');
    await expect(copyRichText(Promise.reject(failure))).rejects.toBe(failure);
  });

  it('uses both types on legacy copy events and reports a missing event as failure', async () => {
    const article = captureDocument(makeEditor('**文本**'), null, false);
    vi.stubGlobal('ClipboardItem', undefined);
    const data = new DataTransfer();
    const exec = vi.fn(() => {
      document.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data }));
      return true;
    });
    Object.defineProperty(document, 'execCommand', { configurable: true, value: exec });
    try {
      await copyRichText(Promise.resolve(article));
      expect(data.getData('text/html')).toContain('<strong>文本</strong>');
      expect(data.getData('text/plain')).toBe('文本');
      exec.mockReturnValue(false);
      await expect(copyRichText(Promise.resolve(article))).rejects.toThrow('复制富文本');
    } finally {
      Reflect.deleteProperty(document, 'execCommand');
    }
  });
});
