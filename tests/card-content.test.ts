import { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditorExtensions } from '../src/editor/extensions';
import { cardContent } from '../src/export/cards/content';
import type { CardBlock } from '../src/export/cards/types';
import { captureDocument, prepareOutput } from '../src/export/render';

function snapshot(html: string) {
  const article = document.implementation.createHTMLDocument().createElement('article');
  article.innerHTML = html;
  return article;
}

function text(block: CardBlock) {
  if ('runs' in block) return block.runs.map(run => run.text).join('');
  return block.kind === 'image' ? block.alt : block.kind;
}

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aZkAAAAASUVORK5CYII=';

function mockImages() {
  const decoded: string[] = [];
  vi.stubGlobal('Image', class {
    src = '';
    async decode() {
      decoded.push(this.src);
      if (this.src !== png) throw new Error('decode failed');
    }
  });
  return decoded;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('cardContent', () => {
  it('keeps bare selections, combined marks and explicit block boundaries', async () => {
    const article = snapshot([
      '选中<strong>粗<a href="https://example.org"><em>斜</em></a></strong><s>删</s><code>x</code>',
      '<blockquote><p>引<br>用</p><p>续</p></blockquote><hr><div data-card-break></div>',
      '<pre><code>  <span>if</span> (a)\n\tgo()  \n</code></pre>',
    ].join(''));
    const { title, blocks } = await cardContent(article, '摘录');
    expect(title).toBe('摘录');
    expect(blocks.map(block => block.kind)).toEqual(['paragraph', 'quote', 'quote', 'rule', 'break', 'code']);
    expect(blocks[0]).toMatchObject({ runs: [
      { text: '选中' }, { text: '粗', bold: true }, { text: '斜', bold: true, italic: true },
      { text: '删', strike: true }, { text: 'x', code: true },
    ] });
    expect(blocks.slice(1).map(text)).toEqual(['引\n用', '续', 'rule', 'break', '  if (a)\n\tgo()  \n']);
  });

  it('preserves generated navigation, task states, closed details and relocated footnotes', async () => {
    const editor = new Editor({ extensions: createEditorExtensions() });
    try {
      const source = [
        '[TOC]', '## **上**篇', '###### 子节', '注释[^A]', '[^A]: 第一行\n    第二行',
        '4. 甲\n   - 子项\n5. 乙', '- [x] 完成\n- [ ] 待办', '<details><summary>详情</summary>隐藏正文</details>',
      ].join('\n\n');
      const article = await prepareOutput(captureDocument(editor, source, false, 'cards'), undefined);
      const { title, blocks } = await cardContent(article, '文件');
      expect(title).toBe('上篇');
      expect(blocks.map(text)).toEqual([
        '目录', '• 上篇', '  • 子节', '上篇', '子节', '注释[A]', '4. 甲', '  • 子项', '5. 乙',
        '☑ 完成', '☐ 待办', '详情', '隐藏正文', '[A] ↩ 第一行\n第二行',
      ]);
      expect(blocks[3]).toMatchObject({ kind: 'heading', level: 2 });
      expect(blocks[4]).toMatchObject({ kind: 'heading', level: 6 });
    } finally {
      editor.destroy();
    }
  });

  it('keeps the original numbers at each level of a rich selection without empty parent markers', async () => {
    const editor = new Editor({
      extensions: createEditorExtensions(),
      content: `<ol start="10"><li>首</li><li><p>父</p>
        <ol start="6"><li>前</li><li><p>中</p><ul><li>子</li></ul></li><li>末</li></ol>
      </li><li>尾</li></ol>`,
    });
    try {
      const positions = new Map<string, number>();
      editor.state.doc.descendants((node, pos) => {
        if (node.isText) positions.set(node.textContent, pos);
      });
      async function selected(first: string, last: string) {
        editor.commands.setTextSelection({ from: positions.get(first)!, to: positions.get(last)! + 1 });
        const before = editor.state;
        const article = await prepareOutput(captureDocument(editor, null, true, 'cards'), undefined);
        expect(editor.state).toBe(before);
        return (await cardContent(article, '摘录')).blocks.map(text);
      }
      expect(await selected('中', '尾')).toEqual(['  7. 中', '    • 子', '  8. 末', '12. 尾']);
      expect(await selected('子', '子')).toEqual(['    • 子']);
      expect(await selected('子', '尾')).toEqual(['    • 子', '  8. 末', '12. 尾']);
      expect(await selected('父', '尾')).toEqual(['11. 父', '  6. 前', '  7. 中', '    • 子', '  8. 末', '12. 尾']);
    } finally {
      editor.destroy();
    }
  });

  it('keeps markers for image and code items and preserves mixed content around nested lists', async () => {
    mockImages();
    const article = snapshot(`<ol start="3">
      <li><img src="${png}" alt="图"><p>图注</p><ul><li>子项</li></ul><p>续段</p></li>
      <li><pre>代码</pre><p>说明</p></li>
    </ol>`);
    const { blocks } = await cardContent(article, '文稿');
    expect(blocks.map(text)).toEqual(['3. ', '图', '图注', '  • 子项', '续段', '4. ', '代码', '说明']);
  });

  it('reads LaTeX once in titles, cells and display math and preserves empty and multiline cells', async () => {
    const formula = '<span data-math="inline" data-latex="x^2"><math>x2<annotation>x^2</annotation></math></span>';
    const article = snapshot(`<h3>计算 ${formula}</h3>
      <table><thead><tr><th>甲</th><th>乙</th><th>丙</th></tr></thead>
      <tbody><tr><td><p>一</p><p>二</p></td><td></td><td>${formula}</td></tr></tbody></table>
      <div data-math="block" data-latex="\\sqrt{2}">重复内容</div>`);
    const { title, blocks, warnings } = await cardContent(article, '文档');
    expect(title).toBe('计算 x^2');
    expect(blocks.map(text)).toEqual(['计算 x^2', '甲 | 乙 | 丙', '一\n二 |  | x^2', '\\sqrt{2}']);
    expect(warnings).toEqual([expect.stringContaining('LaTeX'), expect.stringContaining('表格')]);
  });

  it('keeps image-only selections and the order and marks around images in nested content', async () => {
    const decoded = mockImages();
    const image = `<img alt="插图" src="${png}">`;
    const selection = await cardContent(snapshot(image), '图片');
    expect(selection.blocks).toMatchObject([{ kind: 'image', image: { src: png }, alt: '插图' }]);
    const article = snapshot(`<p><strong>前${image}后</strong></p>
      <table><tr><td>始<img src="${png}" alt="图表">终</td></tr></table>`);
    const before = article.innerHTML;
    const { blocks } = await cardContent(article, '文档');
    expect(blocks.map(text)).toEqual(['前', '插图', '后', '始', '图表', '终']);
    expect(blocks[2]).toMatchObject({ runs: [{ bold: true, text: '后' }] });
    expect(decoded).toEqual([png, png, png]);
    expect(article.innerHTML).toBe(before);
  });

  it('only decodes checked raster data and falls back in place on decode failure', async () => {
    const decoded = mockImages();
    const truncated = 'data:image/jpeg;base64,/9j/';
    const article = snapshot(`前<img src="https://example.invalid/a" alt="远程"><img src="data:image/png;base64,AAAA" alt="伪造"><img src="${truncated}">后`);
    const { blocks, warnings } = await cardContent(article, '文档');
    expect(decoded).toEqual([truncated]);
    expect(blocks.map(text)).toEqual(['前远程伪造［图片］后']);
    expect(warnings).toEqual([expect.stringContaining('图片')]);
  });

  it('treats selections with only whitespace or separators as an empty preview', async () => {
    const empty = await cardContent(snapshot('<p> </p><hr><div data-card-break></div>'), '空');
    expect(empty).toEqual({ blocks: [], title: '空', warnings: [] });
  });
});
