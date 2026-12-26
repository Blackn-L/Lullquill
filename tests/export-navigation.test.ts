import { Editor } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { createEditorExtensions } from '../src/editor/extensions';
import { initialToc } from '../src/export/navigation';
import { captureDocument, exportHtml, prepareOutput, safeArticle } from '../src/export/render';
import { headingIds } from '../src/lib/heading-links';

function snapshot(html: string) {
  const article = document.implementation.createHTMLDocument().createElement('article');
  article.innerHTML = html;
  return article;
}

function htmlDocument(article: HTMLElement) {
  return new DOMParser().parseFromString(exportHtml(article, '中文', 'github-dark'), 'text/html');
}

describe('document navigation', () => {
  it('uses editor heading text and exports real markers, footnotes and metadata in both modes', async () => {
    const draft = [
      '---\ntitle: private\n---', '# 标题', '[TOC]', '## 重名[^a]', '[^a]: 脚注正文', '## 重名',
      '<!-- private -->', '结尾',
    ].join('\n\n');
    const editor = new Editor({ extensions: createEditorExtensions(), content: draft, contentType: 'markdown' });
    try {
      const links = Array.from(editor.view.dom.querySelectorAll('[data-toc] a'), a => a.getAttribute('href'));
      expect(links).toHaveLength(3);
      for (const source of [draft, null]) {
        const article = captureDocument(editor, source, false);
        expect(initialToc(article)).toBe(true);
        const doc = htmlDocument(article);
        expect(doc.body.textContent).not.toContain('private');
        expect(doc.body.textContent?.trim().endsWith('脚注正文')).toBe(true);
        expect(doc.querySelector('sup a')?.getAttribute('href')).toBe('#lq-fn-1');
        expect(doc.querySelector('#lq-fn-1 a')?.getAttribute('href')).toBe('#lq-fnref-1');
        expect(Array.from(doc.querySelectorAll('nav a'), a => a.getAttribute('href'))).toEqual(links);
        const print = await prepareOutput(article, undefined);
        expect(print.querySelectorAll('nav')).toHaveLength(1);
        expect(print.querySelector('nav a')?.getAttribute('href')).toBe('#' + print.querySelector('h1')?.id);
      }
    } finally {
      editor.destroy();
    }
  });

  it('links nested entries to distinct editor IDs, including literal suffixes and skipped levels', () => {
    const article = snapshot(`
      <h1>中文 &amp; 标题</h1><h4>第一节</h4><h2>第一节</h2><h3>第一节-1</h3><h2>末尾</h2>
      <p><a href="#中文%20%26%20标题">开头</a><a href="#%zz">原链接</a></p>
    `);
    const doc = htmlDocument(article);
    expect(doc.documentElement.dataset.theme).toBe('github-dark');
    expect(doc.querySelector('h1 + nav')?.getAttribute('aria-label')).toBe('目录');
    const links = Array.from(doc.querySelectorAll('nav a'));
    const ids = headingIds(['中文 & 标题', '第一节', '第一节', '第一节-1', '末尾']);
    expect(links.map(link => link.getAttribute('href'))).toEqual(ids.map(id => '#' + id));
    expect(links.map(link => link.textContent)).toEqual(ids.map(id => doc.getElementById(id)?.textContent));
    expect(doc.querySelectorAll('nav > ul > li > ul > li')).toHaveLength(3);
    expect(doc.querySelector('p a')?.getAttribute('href')).toBe('#' + ids[0]);
    expect(doc.querySelector('p a:last-child')?.getAttribute('href')).toBe('#%zz');
    expect(article.querySelector('nav, [id]')).toBeNull();
  });

  it('uses only the first explicit marker and allows opting out for PDF', async () => {
    const article = snapshot('<h2>甲</h2><p>开场</p><nav data-toc>旧目录</nav><h2>乙</h2><div data-toc></div>');
    expect(initialToc(article)).toBe(true);
    for (const output of [htmlDocument(article), await prepareOutput(article, undefined)]) {
      expect(output.querySelectorAll('nav')).toHaveLength(1);
      expect(output.querySelectorAll('p + nav a')).toHaveLength(2);
      expect(output.querySelector('nav')?.textContent).toBe('目录甲乙');
    }
    const without = await prepareOutput(article, false);
    expect(without.querySelector('[data-toc], nav')).toBeNull();
    expect(without.textContent).toBe('甲开场乙');
  });

  it('keeps single-level documents quiet and drops empty markers', async () => {
    const single = snapshot('<h2>同级</h2><h2>同级</h2>');
    expect(initialToc(single)).toBe(false);
    expect(htmlDocument(single).querySelector('nav')).toBeNull();
    expect((await prepareOutput(single, true)).querySelectorAll('nav a')).toHaveLength(2);
    const empty = snapshot('<nav data-toc>[TOC]</nav><pre><code>[TOC]</code></pre>');
    expect(initialToc(empty)).toBeUndefined();
    expect(htmlDocument(empty).body.textContent).toBe('[TOC]');
  });
});

describe('print and offline HTML structure', () => {
  it('keeps an oversized highlighted block verbatim without expanding it into token spans', () => {
    const editor = new Editor({ extensions: createEditorExtensions() });
    const code = 'const value = "<长代码>";\n'.repeat(3200) + '// 末行';
    try {
      const article = captureDocument(editor, '~~~js\n' + code + '\n~~~', false);
      const block = htmlDocument(article).querySelector('pre code.language-js');
      expect(block?.textContent).toBe(code);
      expect(block?.childElementCount).toBe(0);
    } finally {
      editor.destroy();
    }
  });

  it('promotes header rows without splitting row spans or treating a header column as a row', () => {
    const article = snapshot(`
      <table><tbody><tr><th colspan="2">标题</th></tr><tr><td>一</td><td>二</td></tr></tbody></table>
      <table><tbody><tr><th>行首</th><td>正文</td></tr></tbody></table>
      <table><tbody><tr><th rowspan="2">合并</th><th>列</th></tr><tr><td>值</td></tr></tbody></table>
    `);
    const clean = safeArticle(article);
    expect(clean.querySelectorAll('thead')).toHaveLength(1);
    expect(clean.querySelector('thead th')?.getAttribute('colspan')).toBe('2');
    expect(clean.querySelectorAll('tbody tr')).toHaveLength(4);
    expect(clean.querySelector('tbody th[rowspan]')?.textContent).toBe('合并');
  });

  it('allows footnote links, disclosure blocks and formula source while discarding arbitrary attributes', () => {
    const article = snapshot(`
      <sup id="lq-fnref-2"><a href="#lq-fn-2">2</a></sup>
      <details open ontoggle="bad()"><summary id="app">说明</summary>
        <span data-math="inline" data-latex="x" onclick="bad()">x</span>
        <div data-math="other" data-latex="bad"></div>
      </details>
      <p id="lq-fn-2"><a href="#lq-fnref-2">返回</a></p><span id="lq-fn-a"></span>
    `);
    const clean = safeArticle(article);
    expect(clean.querySelectorAll('[id]')).toHaveLength(2);
    expect(clean.querySelectorAll('details[open] > summary')).toHaveLength(1);
    expect(clean.querySelector('[data-math]')?.getAttribute('data-latex')).toBe('x');
    expect(clean.outerHTML).not.toMatch(/bad|onclick|ontoggle/);
    expect(clean.querySelector('#lq-fn-2 a')?.getAttribute('href')).toBe('#lq-fnref-2');
  });
});
