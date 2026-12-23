import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import { createEditorExtensions } from '../src/editor/extensions';
import { normalizeMarkdown } from '../src/lib/markdown';
import { WELCOME_MARKDOWN } from '../src/lib/welcome';

const editors: Editor[] = [];
const elements: HTMLElement[] = [];

function makeEditor(markdown: string): Editor {
  const element = document.createElement('div');
  document.body.appendChild(element);
  const editor = new Editor({
    element,
    extensions: createEditorExtensions(),
    content: markdown,
    contentType: 'markdown',
  });
  editors.push(editor);
  elements.push(element);
  return editor;
}

function roundTrip(markdown: string): string {
  const editor = makeEditor(markdown);
  return normalizeMarkdown(editor.getMarkdown());
}

afterEach(() => {
  while (editors.length) {
    editors.pop()?.destroy();
  }
  while (elements.length) {
    elements.pop()?.remove();
  }
});

describe('Markdown round trips through the TipTap editor', () => {
  it('welcome document is clean and stable', () => {
    const editor = makeEditor(WELCOME_MARKDOWN);
    const first = normalizeMarkdown(editor.getMarkdown());
    const second = roundTrip(first);
    expect(first).toContain('# 欢迎使用 Lullquill');
    expect(first).toContain('```rust');
    expect(first).toContain('| 操作');
    expect(second).toBe(first);
  });

  it('inline marks, nested lists, tasks and blockquote', () => {
    const input = [
      '## 中文标题',
      '',
      '段落包含 **加粗**、*斜体*、~~删除线~~ 与 `行内代码`，还有特殊字符 <>&。',
      '',
      '> 引用第一段',
      '>',
      '> - 引用中的列表',
      '',
      '- 一级 A',
      '  - 二级 B',
      '    1. 三级有序',
      '    2. 第二项',
      '- 一级 C',
      '',
      '- [x] 已完成任务',
      '- [ ] 未完成任务',
      '',
    ].join('\n');
    const output = roundTrip(input);
    expect(output).toContain('**加粗**');
    expect(output).toContain('*斜体*');
    expect(output).toContain('~~删除线~~');
    expect(output).toContain('`行内代码`');
    // TipTap escapes HTML-significant characters as named entities; the text
    // must still round-trip to the same literal characters.
    expect(output).toContain('&lt;&gt;&amp;');
    expect(makeEditor(output).state.doc.textContent).toContain('<>&');
    expect(output).toContain('- [x] 已完成任务');
    expect(output).toContain('- [ ] 未完成任务');
    expect(output).toContain('> 引用第一段');
    expect(output).toContain('二级 B');
    expect(output).toContain('    1. 三级有序');
    expect(roundTrip(output)).toBe(output);
  });

  it('code fence keeps language, blank lines and trailing spaces', () => {
    const input = [
      '```rust',
      'fn main() {  ',
      '    let a = 1;',
      '',
      '',
      '    println!("你好 <&> \\"世界\\"");',
      '}',
      '```',
      '',
    ].join('\n');
    const output = roundTrip(input);
    expect(output).toBe(input);
  });

  it('GFM aligned table, hr and surrounding paragraphs', () => {
    const input = [
      '# 表格测试',
      '',
      '前文。',
      '',
      '| 左对齐 | 居中 | 右对齐 |',
      '| :--- | :---: | ---: |',
      '| a | `b` | 中文 |',
      '| 1 | **2** | 3 |',
      '',
      '---',
      '',
      '后文。',
      '',
    ].join('\n');
    const output = roundTrip(input);
    expect(output).toContain('---');
    expect(output).toContain('后文。');
    const delimiterLine = output.split('\n').find(line => line.includes('| :---'));
    expect(delimiterLine).toBeDefined();
    const markers = (delimiterLine ?? '').split('|').slice(1, -1).map(cell => cell.trim());
    expect(markers[0]).toMatch(/^:-{3,}$/);
    expect(markers[1]).toMatch(/^:-{3,}:$/);
    expect(markers[2]).toMatch(/^-{3,}:$/);
    // The aligned column widths are padded, but a second pass is byte-stable.
    expect(roundTrip(output)).toBe(output);
  });

  it('links and images with normal URLs', () => {
    const input = [
      '访问 [GitHub](https://github.com) 与 [邮件](mailto:hi@example.com)。',
      '',
      '![示例图](https://example.com/a.png)',
      '',
      '![相对图](./images/a.png)',
      '',
    ].join('\n');
    const output = roundTrip(input);
    expect(output).toContain('[GitHub](https://github.com)');
    expect(output).toContain('[邮件](mailto:hi@example.com)');
    expect(output).toContain('![示例图](https://example.com/a.png)');
    expect(output).toContain('![相对图](./images/a.png)');
    expect(roundTrip(output)).toBe(output);
  });

  it('preserves balanced parentheses and safely formats spaces in links and images', () => {
    const input = [
      '见 [维基](https://en.wikipedia.org/wiki/Markdown_(disambiguation)) 页面。',
      '',
      '[带 空格 的链接](https://example.com/a)',
      '',
      '[带标题的链接](https://example.com "示例标题")',
      '',
      '[长地址](<https://example.com/my page>)',
      '',
      '![带括号](https://example.com/a_(b).png)',
      '',
      '![带空格](<https://example.com/my image.png>)',
      '',
    ].join('\n');
    const editor = makeEditor(input);
    const output = normalizeMarkdown(editor.getMarkdown());
    const linkHrefs: string[] = [];
    const imageSrcs: string[] = [];
    editor.state.doc.descendants(node => {
      if (node.type.name === 'image') imageSrcs.push(String(node.attrs.src));
      const link = node.marks.find(mark => mark.type.name === 'link');
      if (link && node.isText) linkHrefs.push(String(link.attrs.href));
    });
    // Balanced parentheses and spaces in link labels survive verbatim.
    expect(output).toContain('[维基](https://en.wikipedia.org/wiki/Markdown_(disambiguation))');
    expect(output).toContain('[带 空格 的链接](https://example.com/a)');
    expect(output).toContain('[带标题的链接](https://example.com "示例标题")');
    // Whitespace in a destination is percent-encoded so it stays valid GFM.
    expect(output).toContain('[长地址](https://example.com/my%20page)');
    expect(output).toContain('![带括号](https://example.com/a_(b).png)');
    expect(output).toContain('![带空格](https://example.com/my%20image.png)');
    expect(linkHrefs).toContain('https://en.wikipedia.org/wiki/Markdown_(disambiguation)');
    expect(imageSrcs).toContain('https://example.com/a_(b).png');

    // A second open sees real links/images, and saving again is byte-stable.
    const second = makeEditor(output);
    let secondLinks = 0;
    let secondImages = 0;
    second.state.doc.descendants(node => {
      if (node.type.name === 'image') secondImages += 1;
      if (node.marks.some(mark => mark.type.name === 'link')) secondLinks += 1;
    });
    expect(secondLinks).toBeGreaterThan(0);
    expect(secondImages).toBe(2);
    expect(normalizeMarkdown(second.getMarkdown())).toBe(output);
    expect(second.getHTML()).toContain('href="https://en.wikipedia.org/wiki/Markdown_(disambiguation)"');
    expect(second.getHTML()).toContain('src="https://example.com/my%20image.png"');
  });

  it('empty and whitespace-only documents normalise to empty', () => {
    expect(roundTrip('')).toBe('');
    expect(roundTrip('   \n\n\t')).toBe('');
    expect(roundTrip('\n\n\n')).toBe('');
  });

  it('consecutive blank lines around blocks are normalised', () => {
    const input = '\n\n\n第一段\n\n\n\n第二段\n\n\n- 列表\n\n\n\n---\n\n\n\n结尾\n\n\n\n';
    const output = roundTrip(input);
    expect(output).toBe('第一段\n\n第二段\n\n- 列表\n\n---\n\n结尾\n');
  });
});
