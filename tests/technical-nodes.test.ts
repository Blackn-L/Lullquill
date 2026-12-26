import { Editor } from '@tiptap/core';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEditorExtensions, settleTrailingNode } from '../src/editor/extensions';
import { insertMermaid } from '../src/editor/math';
import { captureDocument, safeArticle } from '../src/export/render';
import { prepareTechnicalOutput } from '../src/export/technical';
import { normalizeMarkdown } from '../src/lib/markdown';
import { typeText } from './helpers/tiptap-input';

const editors: Editor[] = [];

beforeAll(() => {
  // happy-dom omits compatMode. Match index.html's HTML5 doctype for KaTeX.
  Object.defineProperty(document, 'compatMode', { value: 'CSS1Compat', configurable: true });
});

function mount(content: string) {
  const extensions = createEditorExtensions();
  const editor = new Editor({ content, extensions, contentType: 'markdown' });
  editors.push(editor);
  settleTrailingNode(editor);
  return editor;
}

afterEach(() => {
  while (editors.length) editors.pop()?.destroy();
});

describe('technical Markdown nodes', () => {
  it('preserves delimiters, indentation and TeX exactly after an unrelated edit', async () => {
    const source = [
      '公式 $x_1 + \\frac{1}{2}$ 或 \\(a_{ij} < b\\)，价格 $5 和 $10。',
      '$$\n  \\sum_{i=0}^n x_i  \n$$',
      '\\[\n\\sqrt{x}\n\\]',
      '$$ x^2 $$',
      '末段',
    ].join('\n\n');
    const editor = mount(source);
    expect(editor.view.dom.querySelectorAll('[data-math="inline"]')).toHaveLength(2);
    expect(editor.view.dom.querySelectorAll('[data-math="block"]')).toHaveLength(3);
    const doc = editor.state.doc;
    await vi.waitFor(() => expect(editor.view.dom.querySelectorAll('[data-math] .katex')).toHaveLength(5));
    expect(editor.state.doc).toBe(doc);
    editor.commands.insertContentAt(doc.content.size - 1, '。');
    expect(normalizeMarkdown(editor.getMarkdown())).toBe(source + '。\n');
  });

  it('skips code, escaped delimiters, prices and incomplete expressions', () => {
    const editor = mount('价格 $4.99 到 $12，\\$x\\$，\u0060$x$\u0060 和 $y\n\n~~~tex\n$$x$$\n~~~');
    expect(editor.view.dom.querySelector('[data-math]')).toBeNull();
    expect(editor.state.doc.lastChild?.type.name).toBe('paragraph');
  });

  it('recognizes typed expressions and keeps the code block editable', () => {
    const editor = mount('');
    typeText(editor, '式 $x_1$');
    expect(editor.state.doc.firstChild?.lastChild?.type.name).toBe('mathInline');
    const block = mount('');
    typeText(block, '$$x^2$$');
    expect(block.state.doc.firstChild?.type.name).toBe('mathBlock');
    typeText(block, '正文');
    expect(normalizeMarkdown(block.getMarkdown())).toBe('$$x^2$$\n\n正文\n');
    const diagram = mount('');
    expect(insertMermaid(diagram)).toBe(true);
    expect(diagram.state.doc.firstChild?.attrs.language).toBe('mermaid');
    expect(diagram.view.dom.querySelector('pre code.language-mermaid')?.textContent).toContain('flowchart');
    expect(diagram.view.dom.querySelector('.mermaid-preview')).not.toBeNull();
    diagram.view.dispatch(diagram.state.tr.setNodeAttribute(0, 'language', 'text'));
    expect(diagram.view.dom.querySelector('.mermaid-preview')).toBeNull();
    expect(diagram.getMarkdown()).toContain('A[开始] --> B[完成]');
  });

  it('exports only MathML, retains broken source and neutralizes trusted KaTeX commands', async () => {
    const source = '$\\frac{1}{2}$\n\n$$\nx^2\n$$\n\n$\\broken{$ 和 $\\includegraphics{https://example.test/x}$';
    const editor = mount(source);
    const article = safeArticle(captureDocument(editor, null, false));
    await prepareTechnicalOutput(article);
    expect(article.querySelector('[data-math="inline"] math mfrac')).not.toBeNull();
    expect(article.querySelector('[data-math="block"] math msup')).not.toBeNull();
    expect(article.textContent).toContain('$\\broken{$');
    expect(article.querySelector('img, a, script, svg, .katex, [href], [src]')).toBeNull();
    expect(editor.view.dom.querySelector('img[src], a, script')).toBeNull();
  });
});
