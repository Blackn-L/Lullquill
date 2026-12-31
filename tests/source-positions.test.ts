import { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { afterAll, describe, expect, it } from 'vitest';
import { createEditorExtensions } from '../src/editor/extensions';
import { sourcePositions } from '../src/editor/source-positions';
import { normalizeMarkdown } from '../src/lib/markdown';

const editor = new Editor({ extensions: createEditorExtensions() });
afterAll(() => editor.destroy());

describe('Markdown and rich text positions', () => {
  it.each([
    ['a repeated phrase in a list', '重复\n\n- 重复\n- **重复**\n', '重复'],
    ['a numbered item after a bold ending', '1. **第一**\n2. 请阅读正文', '请阅读正文'],
    ['a quoted list with a code ending', '> 1. `第一`\n> 2. 请阅读正文', '请阅读正文'],
    ['an escaped bracket after bold markers', '**[重要]** 请阅读正文', '请阅读正文'],
    ['an escaped star inside bold markers', '**\\*星号** 请阅读正文', '请阅读正文'],
    ['an escaped star after bold markers', '**首行**\\* 请阅读正文', '请阅读正文'],
    ['an entity inside bold markers', '**&lt;注意&gt;** 请阅读正文', '请阅读正文'],
    ['an entity after bold markers', '**强调**&gt; 请阅读正文', '请阅读正文'],
    ['a code fence with blank lines', '段落\n\n```ts\nconst s = "🌍"\n\n  test()\n```\n', 'test()'],
    ['the same number in several cells', '| A | B |\n| --- | --- |\n| 12,742 | 12,742 |\n', '12,742'],
    ['a caption following an embedded image', 'before\n\n![图](data:image/png;base64,' + 'A'.repeat(500) + ')\n\n图注', '图注'],
    ['a link destination that repeats the following word', '[read](https://example.org/repeat)repeat', 'repeat'],
    ['a title after a nested destination', '[read](https://example.org/a(b)c "repeat")repeat', 'repeat'],
    ['a bold link with a repeated word in the URL', '[**重复**](https://example.org/后面)后面', '后面'],
    ['a quoted image followed by its caption', '> a\n>\n> ![url](photo.png)\n>\n> url', 'url'],
    ['a heading below blank lines and markup', '\n\n**first**\n\n\n\n## 章节二\n', '章节二'],
    ['a word following escaped punctuation', '> 特殊 \\* 和 &amp; **内容**', '内容'],
  ])('maps both directions for %s', (_description, raw, target) => {
    editor.commands.setContent(normalizeMarkdown(raw), { contentType: 'markdown' });
    const { doc } = editor.state;
    let start = -1;
    doc.descendants((node, pos) => {
      if (node.text?.includes(target)) start = pos + node.text.lastIndexOf(target);
    });
    expect(start).toBeGreaterThan(0);
    for (const source of [raw, normalizeMarkdown(editor.getMarkdown())]) {
      const positions = sourcePositions(doc, source);
      const offset = source.lastIndexOf(target);
      expect(positions.toSource(start)).toBe(offset);
      expect(positions.toSource(start + target.length, true)).toBe(offset + target.length);
      expect(positions.toRich(offset + 1)).toBe(start + 1);
    }
  });

  it('maps the full range of a large embedded image without exhausting the regexp stack', () => {
    const src = 'data:image/png;base64,' + 'A'.repeat(8 * 1024 * 1024);
    // Images are inline: even a standalone image lives inside a paragraph.
    const image = editor.schema.node('image', { src, alt: '图' });
    const doc = editor.schema.node('doc', null, [editor.schema.node('paragraph', null, [image])]);
    const markdown = '![图](' + src + ')';
    const positions = sourcePositions(doc, markdown);
    expect(positions.toSource(1)).toBe(0);
    expect(positions.toSource(2, true)).toBe(markdown.length);
    expect(positions.toRich(markdown.length)).toBe(2);
  });

  it.each([
    ['a paragraph mixing text and an image', '前 ![图](assets/a.png) 后\n', '前 ', ' 后'],
    ['a list item', '- 项 ![图](assets/a.png) 尾\n', '项 ', ' 尾'],
    ['a table cell', '| A | B |\n| --- | --- |\n| 前 ![图](assets/a.png) 后 | 单元格 |\n', '前 ', ' 后'],
    ['a heading', '## 标题 ![图](assets/a.png) 尾\n', '标题 ', ' 尾'],
  ])('maps the full image syntax and its surrounding text in %s', (_description, raw, before, after) => {
    editor.commands.setContent(normalizeMarkdown(raw), { contentType: 'markdown' });
    const { doc } = editor.state;
    const source = normalizeMarkdown(editor.getMarkdown());
    const imageStart = source.indexOf('![图](assets/a.png)');
    expect(imageStart).toBeGreaterThan(0);
    let imagePos = -1;
    let beforePos = -1;
    let afterPos = -1;
    doc.descendants((node, pos) => {
      if (node.type.name === 'image') imagePos = pos;
      if (node.isText && node.text?.includes(before)) beforePos = pos + node.text.indexOf(before);
      if (node.isText && node.text?.includes(after)) afterPos = pos + node.text.indexOf(after);
    });
    expect(imagePos).toBeGreaterThan(0);
    const positions = sourcePositions(doc, source);
    // The image occupies one rich position whose source span is the whole syntax.
    expect(positions.toSource(imagePos)).toBe(imageStart);
    expect(positions.toSource(imagePos + 1, true)).toBe(imageStart + '![图](assets/a.png)'.length);
    expect(positions.toRich(imageStart)).toBe(imagePos);
    expect(positions.toRich(imageStart + '![图](assets/a.png)'.length)).toBe(imagePos + 1);
    // Text on both sides keeps its own offsets.
    expect(positions.toSource(beforePos)).toBe(source.indexOf(before));
    expect(positions.toSource(afterPos)).toBe(source.lastIndexOf(after));
  });

  it('keeps later text aligned after an encoded alert marker inside a blockquote', () => {
    const raw = [
      '> [!NOTE]',
      '> **v0.1.6** 新增说明。',
      '',
      '## 后文',
      '',
      '末尾段落。',
    ].join('\n');
    editor.commands.setContent(raw, { contentType: 'markdown' });
    const source = normalizeMarkdown(editor.getMarkdown());
    expect(source).toContain('> &#91;!NOTE\\]');
    const doc = editor.state.doc;
    const positions = sourcePositions(doc, source);
    let noteStart = -1;
    let afterHeading = -1;
    let lastParagraph = -1;
    doc.descendants((node, pos) => {
      if (!node.isText || !node.text) return;
      if (node.text.startsWith('[!NOTE]')) noteStart = pos;
      if (node.text.includes('后文')) afterHeading = pos + node.text.indexOf('后文');
      if (node.text.includes('末尾段落')) lastParagraph = pos + node.text.indexOf('末尾段落');
    });
    expect(noteStart).toBeGreaterThan(0);
    expect(positions.toSource(noteStart)).toBe(source.indexOf('&#91;!NOTE'));
    expect(positions.toSource(noteStart + 1, true)).toBe(source.indexOf('&#91;') + '&#91;'.length);
    expect(positions.toSource(afterHeading)).toBe(source.indexOf('后文'));
    expect(positions.toSource(lastParagraph)).toBe(source.indexOf('末尾段落'));
    expect(positions.toRich(source.indexOf('后文'))).toBe(afterHeading);
  });

  it('maps escaped punctuation and HTML entities to their full source spans', () => {
    const raw = '甲 \\* 乙 &amp; 丙 &lt; 丁 &gt; 戊 \\[ 己 \\] 庚 \\~ 辛';
    editor.commands.setContent(raw, { contentType: 'markdown' });
    const source = normalizeMarkdown(editor.getMarkdown());
    expect(source).toBe('甲 \\* 乙 &amp; 丙 &lt; 丁 &gt; 戊 \\[ 己 \\] 庚 \\~ 辛\n');
    const doc = editor.state.doc;
    const positions = sourcePositions(doc, source);
    const rich = '甲 * 乙 & 丙 < 丁 > 戊 [ 己 ] 庚 ~ 辛';
    let start = -1;
    doc.descendants((node, pos) => {
      if (node.isText && node.text === rich) start = pos;
    });
    expect(start).toBeGreaterThan(0);
    for (const [char, encoded] of [
      ['*', '\\*'], ['&', '&amp;'], ['<', '&lt;'], ['>', '&gt;'],
      ['[', '\\['], [']', '\\]'], ['~', '\\~'],
    ] as const) {
      const richOffset = start + rich.indexOf(char);
      const sourceOffset = source.indexOf(encoded);
      expect(positions.toSource(richOffset), char).toBe(sourceOffset);
      expect(positions.toSource(richOffset + 1, true), char).toBe(sourceOffset + encoded.length);
    }
  });

  it('does not decode entities or escapes inside code', () => {
    const raw = '`&amp; \\*`\n\n```text\n&amp; \\*\n```\n\n后文\n';
    editor.commands.setContent(raw, { contentType: 'markdown' });
    const source = normalizeMarkdown(editor.getMarkdown());
    const doc = editor.state.doc;
    const positions = sourcePositions(doc, source);
    let inlineStart = -1;
    let blockStart = -1;
    let afterCode = -1;
    doc.descendants((node, pos) => {
      if (node.isText && node.marks.some(mark => mark.type.name === 'code')) inlineStart = pos;
      if (node.type.name === 'codeBlock') blockStart = pos + 1;
      if (node.isText && node.text === '后文') afterCode = pos;
    });
    const inlineSource = source.indexOf('`&amp; \\*`') + 1;
    expect(positions.toSource(inlineStart)).toBe(inlineSource);
    expect(positions.toSource(inlineStart + '&amp; \\*'.length, true)).toBe(inlineSource + '&amp; \\*'.length);
    const blockSource = source.indexOf('```text\n') + '```text\n'.length;
    expect(positions.toSource(blockStart)).toBe(blockSource);
    expect(positions.toSource(blockStart + '&amp; \\*'.length, true)).toBe(blockSource + '&amp; \\*'.length);
    expect(positions.toSource(afterCode)).toBe(source.indexOf('后文'));
  });

  it('advances past outer link targets wrapped around images', () => {
    const raw = '[![图](photo.png)](https://example.org/a(b))\n\n后文\n';
    editor.commands.setContent(raw, { contentType: 'markdown' });
    const source = normalizeMarkdown(editor.getMarkdown());
    const doc = editor.state.doc;
    const positions = sourcePositions(doc, source);
    let heading = -1;
    doc.descendants((node, pos) => {
      if (node.isText && node.text === '后文') heading = pos;
    });
    expect(positions.toSource(heading)).toBe(source.indexOf('后文'));
  });
  it('keeps an empty cell distinct from the next one', () => {
    const source = '| A | B |\n| --- | --- |\n|   | 填写 |\n';
    editor.commands.setContent(source, { contentType: 'markdown' });
    const { doc } = editor.state;
    let start = -1;
    doc.descendants((node, pos, parent) => {
      if (node.isTextblock && !node.content.size && parent?.type.name === 'tableCell') start = pos + 1;
    });
    const { toSource, toRich } = sourcePositions(doc, source);
    expect(toSource(start)).toBeGreaterThan(source.lastIndexOf('\n|') + 1);
    expect(toSource(start)).toBeLessThan(source.indexOf('填写'));
    expect(toRich(toSource(start))).toBe(start);
  });

  function richTextOffset(doc: PMNode, needle: string, side: 'before' | 'after', boundary: number): number {
    let found = -1;
    doc.descendants((node, pos) => {
      if (found >= 0) return false;
      if (!node.isText || !node.text) return true;
      if (side === 'before' ? pos >= boundary : pos <= boundary) return false;
      const index = node.text.indexOf(needle);
      if (index >= 0) found = pos + index;
      return false;
    });
    return found;
  }

  function imagePositions(doc: PMNode): number[] {
    const positions: number[] = [];
    doc.descendants((node, pos) => {
      if (node.type.name === 'image') positions.push(pos);
    });
    return positions;
  }

  function expectSingleNodeRange(positions: ReturnType<typeof sourcePositions>, rich: number, source: number, sourceLength: number) {
    expect(positions.toSource(rich)).toBe(source);
    expect(positions.toSource(rich + 1, true)).toBe(source + sourceLength);
    expect(positions.toRich(source)).toBe(rich);
    expect(positions.toRich(source + sourceLength)).toBe(rich + 1);
  }

  it('maps an image tightly following bold text to its full source range', () => {
    const raw = '**粗体**![图](assets/a.png)后\n';
    editor.commands.setContent(normalizeMarkdown(raw), { contentType: 'markdown' });
    const { doc } = editor.state;
    const source = normalizeMarkdown(editor.getMarkdown());
    const [imagePos] = imagePositions(doc);
    expect(imagePos).toBe(3);
    const positions = sourcePositions(doc, source);
    expect(positions.toSource(imagePos)).toBe(6);
    expect(positions.toSource(imagePos + 1, true)).toBe(24);
    expect(positions.toRich(6)).toBe(imagePos);
    expect(positions.toRich(24)).toBe(imagePos + 1);
    const after = richTextOffset(doc, '后', 'after', imagePos);
    expect(positions.toSource(after)).toBe(24);
    expect(positions.toSource(after + 1, true)).toBe(25);
    expect(positions.toRich(24)).toBe(after);
  });

  it.each([
    ['bold with trailing text', '**粗体**![图](assets/a.png)后\n', '粗体', '后'],
    ['italic without trailing text', '*斜体*![图](assets/a.png)\n', '斜体', null],
    ['strikethrough', '~~删除~~![图](assets/a.png) 后\n', '删除', '后'],
    ['inline code', '`码`![图](assets/a.png)后\n', '码', '后'],
    ['plain text then bold', '前 **粗**![图](assets/a.png) 后\n', '粗', '后'],
    ['a heading', '## **标题**![图](assets/a.png) 尾\n', '标题', '尾'],
    ['a list item', '- **项**![图](assets/a.png) 尾\n', '项', '尾'],
    ['a blockquote', '> **引**![图](assets/a.png) 尾\n', '引', '尾'],
  ])('maps an image immediately after marked text in %s', (_description, raw, marked, afterText) => {
    editor.commands.setContent(normalizeMarkdown(raw), { contentType: 'markdown' });
    const { doc } = editor.state;
    const source = normalizeMarkdown(editor.getMarkdown());
    const syntax = '![图](assets/a.png)';
    const imageStart = source.indexOf(syntax);
    const imageEnd = imageStart + syntax.length;
    const [imagePos] = imagePositions(doc);
    expect(imageStart).toBeGreaterThan(0);
    expect(imagePos).toBeGreaterThan(0);
    const positions = sourcePositions(doc, source);

    // The marked text before the image keeps its own offsets.
    const markedRich = richTextOffset(doc, marked, 'before', imagePos);
    const markedSource = source.indexOf(marked);
    expect(markedRich).toBeGreaterThan(0);
    expect(positions.toSource(markedRich)).toBe(markedSource);
    expect(positions.toSource(markedRich + marked.length, true)).toBe(markedSource + marked.length);
    expect(positions.toRich(markedSource)).toBe(markedRich);

    // The image occupies one rich position spanning the whole Markdown image.
    expectSingleNodeRange(positions, imagePos, imageStart, syntax.length);
    expect(positions.toSource(imagePos + 1, true)).toBe(imageEnd);
    expect(source.slice(positions.toSource(imagePos), positions.toSource(imagePos + 1, true))).toBe(syntax);

    if (afterText) {
      const afterRich = richTextOffset(doc, afterText, 'after', imagePos);
      const afterSource = source.indexOf(afterText, imageEnd);
      expect(afterRich).toBeGreaterThan(imagePos);
      expect(positions.toSource(afterRich)).toBe(afterSource);
      expect(positions.toSource(afterRich + afterText.length, true)).toBe(afterSource + afterText.length);
      expect(positions.toRich(afterSource)).toBe(afterRich);
    }
  });

  it('maps a table cell image right after bold text and keeps later cells aligned', () => {
    const raw = '| A | B |\n| --- | --- |\n| **表**![图](assets/a.png) 后 | 单元格 |\n';
    editor.commands.setContent(normalizeMarkdown(raw), { contentType: 'markdown' });
    const { doc } = editor.state;
    const source = normalizeMarkdown(editor.getMarkdown());
    const syntax = '![图](assets/a.png)';
    const imageStart = source.indexOf(syntax);
    const imageEnd = imageStart + syntax.length;
    const [imagePos] = imagePositions(doc);
    expect(imageStart).toBeGreaterThan(0);
    expect(imagePos).toBeGreaterThan(0);
    const positions = sourcePositions(doc, source);

    expectSingleNodeRange(positions, imagePos, imageStart, syntax.length);
    const boldRich = richTextOffset(doc, '表', 'before', imagePos);
    expect(boldRich).toBeGreaterThan(0);
    expect(positions.toSource(boldRich)).toBe(source.indexOf('表'));
    const afterRich = richTextOffset(doc, '后', 'after', imagePos);
    const afterSource = source.indexOf('后', imageEnd);
    expect(positions.toSource(afterRich)).toBe(afterSource);
    expect(positions.toSource(afterRich + 1, true)).toBe(afterSource + 1);
    expect(positions.toRich(afterSource)).toBe(afterRich);
    // The next cell in the same row stays aligned after the image.
    const cellRich = richTextOffset(doc, '单元格', 'after', imagePos);
    const cellSource = source.indexOf('单元格', afterSource);
    expect(cellRich).toBeGreaterThan(afterRich);
    expect(cellSource).toBeGreaterThan(afterSource);
    expect(positions.toSource(cellRich)).toBe(cellSource);
    expect(positions.toSource(cellRich + 3, true)).toBe(cellSource + 3);
    expect(positions.toRich(cellSource)).toBe(cellRich);
    expect(positions.toRich(cellSource + 1)).toBe(cellRich + 1);
  });

  it('maps an image at the start of a blockquote continuation line and the text around it', () => {
    const raw = '> 前\n> ![图](assets/a.png)\n> 后\n';
    editor.commands.setContent(raw, { contentType: 'markdown' });
    const { doc } = editor.state;
    const source = normalizeMarkdown(editor.getMarkdown());
    expect(source).toBe(raw);
    const [imagePos] = imagePositions(doc);
    expect(imagePos).toBeGreaterThan(0);
    const positions = sourcePositions(doc, source);

    // Exact positions: image syntax is [6, 24), 前 at 2, 后 at 27.
    expect(positions.toSource(imagePos)).toBe(6);
    expect(positions.toSource(imagePos + 1, true)).toBe(24);
    expect(positions.toRich(6)).toBe(imagePos);
    expect(positions.toRich(24)).toBe(imagePos + 1);
    expect(source.slice(positions.toSource(imagePos), positions.toSource(imagePos + 1, true))).toBe('![图](assets/a.png)');
    const before = richTextOffset(doc, '前', 'before', imagePos);
    expect(positions.toSource(before)).toBe(2);
    expect(positions.toSource(before + 1, true)).toBe(3);
    expect(positions.toRich(2)).toBe(before);
    const after = richTextOffset(doc, '后', 'after', imagePos);
    expect(positions.toSource(after)).toBe(27);
    expect(positions.toSource(after + 1, true)).toBe(28);
    expect(positions.toRich(27)).toBe(after);
    expect(positions.toRich(28)).toBe(after + 1);
  });

  it.each([
    ['nested blockquote', '> > 前\n> > ![图](assets/a.png)\n> > 后\n', ['![图](assets/a.png)'], '前', '后'],
    ['inline code on the previous line', '> `code`\n> ![图](assets/a.png)\n> 后\n', ['![图](assets/a.png)'], null, '后'],
    ['bold on the previous line', '> **粗体**\n> ![图](assets/a.png)\n> 后\n', ['![图](assets/a.png)'], '粗体', '后'],
    ['a link on the previous line', '> [链接](https://example.org)\n> ![图](assets/a.png)\n> 后\n', ['![图](assets/a.png)'], '链接', '后'],
    ['a hard break before the image', '> 前  \n> ![图](assets/a.png) 后\n', ['![图](assets/a.png)'], '前', '后'],
    ['two images on separate lines', '> 前\n> ![a](assets/a.png)\n> ![b](assets/b.png)\n> 后\n', ['![a](assets/a.png)', '![b](assets/b.png)'], '前', '后'],
    ['bold text tightly before the image', '> 前\n> **粗**![图](assets/a.png) 后\n', ['![图](assets/a.png)'], '前', '后'],
  ])('maps images on blockquote continuation lines: %s', (_description, raw, syntaxes, beforeText, afterText) => {
    editor.commands.setContent(raw, { contentType: 'markdown' });
    const { doc } = editor.state;
    const source = normalizeMarkdown(editor.getMarkdown());
    expect(source).toBe(raw);
    const images = imagePositions(doc);
    expect(images).toHaveLength(syntaxes.length);
    const positions = sourcePositions(doc, source);
    let cursor = 0;
    for (const [index, imagePos] of images.entries()) {
      const syntax = syntaxes[index];
      const start = source.indexOf(syntax, cursor);
      expect(start, syntax).toBeGreaterThanOrEqual(cursor);
      expectSingleNodeRange(positions, imagePos, start, syntax.length);
      cursor = start + syntax.length;
    }
    if (beforeText) {
      const before = richTextOffset(doc, beforeText, 'before', images[0]);
      const beforeSource = source.indexOf(beforeText);
      expect(before).toBeGreaterThan(0);
      expect(positions.toSource(before)).toBe(beforeSource);
      expect(positions.toSource(before + beforeText.length, true)).toBe(beforeSource + beforeText.length);
      expect(positions.toRich(beforeSource)).toBe(before);
    }
    const after = richTextOffset(doc, afterText, 'after', images[images.length - 1]);
    const afterSource = source.lastIndexOf(afterText);
    expect(after).toBeGreaterThan(images[images.length - 1]);
    expect(positions.toSource(after)).toBe(afterSource);
    expect(positions.toSource(after + afterText.length, true)).toBe(afterSource + afterText.length);
    expect(positions.toRich(afterSource)).toBe(after);
  });

  it.each([
    ['bullet list', '- 前\n  ![图](assets/a.png)\n  后\n', '- 前\n![图](assets/a.png)\n后\n'],
    ['ordered list', '1. 前\n   ![图](assets/a.png)\n   后\n', '1. 前\n ![图](assets/a.png)\n 后\n'],
    ['task item', '- [ ] 前\n  ![图](assets/a.png)\n  后\n', '- [ ] 前\n  ![图](assets/a.png)\n  后\n'],
    ['quoted bullet list', '> - 前\n>   ![图](assets/a.png)\n>   后\n', '> - 前\n> ![图](assets/a.png)\n> 后\n'],
    ['quoted task item', '> - [ ] 前\n>   ![图](assets/a.png)\n>   后\n', '> - [ ] 前\n>   ![图](assets/a.png)\n>   后\n'],
    ['quoted ordered list', '> 1. 前\n>    ![图](assets/a.png)\n>    后\n', '> 1. 前\n>  ![图](assets/a.png)\n>  后\n'],
    ['task item after a hard break', '- [ ] 前  \n  ![图](assets/a.png) 后\n', '- [ ] 前  \n  ![图](assets/a.png) 后\n'],
    ['task item with two continuation images', '- [ ] 前\n  ![a](assets/a.png)\n  ![b](assets/b.png)\n  后\n', '- [ ] 前\n  ![a](assets/a.png)\n  ![b](assets/b.png)\n  后\n'],
    ['nested task item', '- [ ] 外层\n  - [ ] 前\n    ![图](assets/a.png)\n    后\n', '- [ ] 外层\n  - [ ] 前\n    ![图](assets/a.png)\n    后\n'],
  ])('maps images on list continuation lines: %s', (_description, raw, expectedSource) => {
    editor.commands.setContent(normalizeMarkdown(raw), { contentType: 'markdown' });
    const { doc } = editor.state;
    const source = normalizeMarkdown(editor.getMarkdown());
    expect(source).toBe(expectedSource);
    const images = imagePositions(doc);
    expect(images.length).toBeGreaterThan(0);
    const positions = sourcePositions(doc, source);
    const syntaxes = [...source.matchAll(/!\[[^\]]*\]\([^)]*\)/g)].map(match => match[0]);
    expect(syntaxes).toHaveLength(images.length);
    for (const [index, imagePos] of images.entries()) {
      const syntax = syntaxes[index];
      const start = source.indexOf(syntax);
      expectSingleNodeRange(positions, imagePos, start, syntax.length);
    }
    const before = richTextOffset(doc, '前', 'before', images[0]);
    const beforeSource = source.indexOf('前');
    expect(before).toBeGreaterThan(0);
    expect(positions.toSource(before)).toBe(beforeSource);
    expect(positions.toSource(before + 1, true)).toBe(beforeSource + 1);
    expect(positions.toRich(beforeSource)).toBe(before);
    const last = images[images.length - 1];
    const after = richTextOffset(doc, '后', 'after', last);
    const afterSource = source.lastIndexOf('后');
    expect(after).toBeGreaterThan(last);
    expect(positions.toSource(after)).toBe(afterSource);
    expect(positions.toSource(after + 1, true)).toBe(afterSource + 1);
    expect(positions.toRich(afterSource)).toBe(after);
  });

  it.each([
    ['inline math', '> 前\n> $x^2$ 后\n', 'mathInline', '$x^2$'],
    ['footnote reference', '> 前\n> [^1] 后\n>\n> [^1]: 脚注\n', 'preservedInline', '[^1]'],
    ['reference link', '> 前\n> [链接][r] 后\n>\n> [r]: https://example.org\n', 'preservedInline', '[链接][r]'],
    ['reference image', '> 前\n> ![图][r] 后\n>\n> [r]: assets/a.png\n', 'preservedInline', '![图][r]'],
  ])('keeps %s at the start of a blockquote continuation line aligned', (_description, raw, nodeName, syntax) => {
    editor.commands.setContent(raw, { contentType: 'markdown' });
    const { doc } = editor.state;
    const source = normalizeMarkdown(editor.getMarkdown());
    expect(source).toBe(raw);
    let atomPos = -1;
    doc.descendants((node, pos) => {
      if (node.type.name === nodeName && (node.attrs.latex === 'x^2' || node.attrs.raw === syntax)) atomPos = pos;
    });
    const start = source.indexOf(syntax);
    expect(atomPos).toBeGreaterThan(0);
    expect(start).toBeGreaterThan(0);
    const positions = sourcePositions(doc, source);
    expectSingleNodeRange(positions, atomPos, start, syntax.length);
    const after = richTextOffset(doc, '后', 'after', atomPos);
    const afterSource = source.lastIndexOf('后');
    expect(after).toBeGreaterThan(atomPos);
    expect(positions.toSource(after)).toBe(afterSource);
    expect(positions.toSource(after + 1, true)).toBe(afterSource + 1);
    expect(positions.toRich(afterSource)).toBe(after);
  });

  it.each([
    ['link', '> 前\n> [链接](https://example.org) 后\n', '链接'],
    ['inline code', '> 前\n> `代码` 后\n', '代码'],
    ['bold', '> 前\n> **粗体** 后\n', '粗体'],
  ])('keeps marked %s at the start of a blockquote continuation line aligned', (_description, raw, text) => {
    editor.commands.setContent(raw, { contentType: 'markdown' });
    const { doc } = editor.state;
    const source = normalizeMarkdown(editor.getMarkdown());
    expect(source).toBe(raw);
    const before = richTextOffset(doc, '前', 'before', Number.MAX_SAFE_INTEGER);
    const marked = richTextOffset(doc, text, 'after', before);
    const after = richTextOffset(doc, '后', 'after', marked);
    const positions = sourcePositions(doc, source);
    expect(positions.toSource(before)).toBe(source.indexOf('前'));
    const markedSource = source.indexOf(text);
    expect(positions.toSource(marked)).toBe(markedSource);
    expect(positions.toSource(marked + text.length, true)).toBe(markedSource + text.length);
    expect(positions.toRich(markedSource)).toBe(marked);
    const afterSource = source.lastIndexOf('后');
    expect(positions.toSource(after)).toBe(afterSource);
    expect(positions.toSource(after + 1, true)).toBe(afterSource + 1);
    expect(positions.toRich(afterSource)).toBe(after);
  });

  it('maps a linked image and a following plain image against the raw Markdown', () => {
    const raw = '[![img](a.png)](https://e.org/x) and ![real](b.png) after\n';
    editor.commands.setContent(raw, { contentType: 'markdown' });
    const { doc } = editor.state;
    const images = imagePositions(doc);
    expect(images).toHaveLength(2);
    const marks: string[][] = [];
    doc.descendants(node => {
      if (node.type.name === 'image') marks.push(node.marks.map(mark => mark.type.name));
    });
    expect(marks).toEqual([['link'], []]);
    const positions = sourcePositions(doc, raw);
    const syntaxes = ['![img](a.png)', '![real](b.png)'];
    let searchFrom = 0;
    for (const [index, imagePos] of images.entries()) {
      const syntax = syntaxes[index];
      const start = raw.indexOf(syntax, searchFrom);
      expect(start).toBeGreaterThanOrEqual(searchFrom);
      expect(positions.toSource(imagePos)).toBe(start);
      expect(positions.toSource(imagePos + 1, true)).toBe(start + syntax.length);
      expect(positions.toRich(start)).toBe(imagePos);
      expect(positions.toRich(start + syntax.length)).toBe(imagePos + 1);
      expect(raw.slice(positions.toSource(imagePos), positions.toSource(imagePos + 1, true))).toBe(syntax);
      searchFrom = start + syntax.length;
    }
    const between = richTextOffset(doc, ' and ', 'after', images[0]);
    const betweenSource = raw.indexOf(' and ');
    expect(positions.toSource(between)).toBe(betweenSource);
    expect(positions.toSource(between + 5, true)).toBe(betweenSource + 5);
    expect(positions.toRich(betweenSource)).toBe(between);
    const after = richTextOffset(doc, ' after', 'after', images[1]);
    const afterSource = raw.indexOf(' after', betweenSource + 5);
    expect(positions.toSource(after)).toBe(afterSource);
    expect(positions.toSource(after + 6, true)).toBe(afterSource + 6);
    expect(positions.toRich(afterSource)).toBe(after);
  });

  it('maps an image after an empty link against the raw Markdown without stalling', () => {
    const raw = '[](https://e.org/x)![img](a.png) after\n';
    editor.commands.setContent(raw, { contentType: 'markdown' });
    const { doc } = editor.state;
    const images = imagePositions(doc);
    expect(images).toHaveLength(1);
    const syntax = '![img](a.png)';
    const start = raw.indexOf(syntax);
    expect(start).toBe(19);
    const positions = sourcePositions(doc, raw);
    expect(positions.toSource(images[0])).toBe(start);
    expect(positions.toSource(images[0] + 1, true)).toBe(start + syntax.length);
    expect(positions.toRich(start)).toBe(images[0]);
    expect(positions.toRich(start + syntax.length)).toBe(images[0] + 1);
    expect(raw.slice(positions.toSource(images[0]), positions.toSource(images[0] + 1, true))).toBe(syntax);
    const after = richTextOffset(doc, ' after', 'after', images[0]);
    const afterSource = raw.indexOf(' after');
    expect(afterSource).toBe(32);
    expect(positions.toSource(after)).toBe(afterSource);
    expect(positions.toSource(after + 6, true)).toBe(afterSource + 6);
    expect(positions.toRich(afterSource)).toBe(after);
    expect(positions.toRich(afterSource + 6)).toBe(after + 6);
  });

  it('maps text and the next image after a preserved atom wrapped in an outer link', () => {
    const raw = '[$x^2$](https://e.org/x) and ![real](b.png) after\n';
    editor.commands.setContent(raw, { contentType: 'markdown' });
    const { doc } = editor.state;
    const positions = sourcePositions(doc, raw);
    let atomPos = -1;
    doc.descendants((node, pos) => {
      if (node.type.name === 'mathInline') atomPos = pos;
    });
    expect(atomPos).toBeGreaterThan(0);
    const atomSource = raw.indexOf('$x^2$');
    expect(positions.toSource(atomPos)).toBe(atomSource);
    expect(positions.toSource(atomPos + 1, true)).toBe(atomSource + 5);
    expect(positions.toRich(atomSource)).toBe(atomPos);
    const [imagePos] = imagePositions(doc);
    const syntax = '![real](b.png)';
    const imageStart = raw.indexOf(syntax);
    expect(positions.toSource(imagePos)).toBe(imageStart);
    expect(positions.toSource(imagePos + 1, true)).toBe(imageStart + syntax.length);
    expect(positions.toRich(imageStart)).toBe(imagePos);
    expect(positions.toRich(imageStart + syntax.length)).toBe(imagePos + 1);
    const between = richTextOffset(doc, ' and ', 'after', atomPos);
    const betweenSource = raw.indexOf(' and ');
    expect(positions.toSource(between)).toBe(betweenSource);
    expect(positions.toSource(between + 5, true)).toBe(betweenSource + 5);
    expect(positions.toRich(betweenSource)).toBe(between);
    const after = richTextOffset(doc, ' after', 'after', imagePos);
    const afterSource = raw.indexOf(' after');
    expect(positions.toSource(after)).toBe(afterSource);
    expect(positions.toSource(after + 6, true)).toBe(afterSource + 6);
    expect(positions.toRich(afterSource)).toBe(after);
  });

  it('keeps a literal ](…) suffix after a plain image mapped character by character', () => {
    const raw = '![a](x.png)](foo) after\n';
    editor.commands.setContent(raw, { contentType: 'markdown' });
    const { doc } = editor.state;
    const [imagePos] = imagePositions(doc);
    const positions = sourcePositions(doc, raw);
    expect(positions.toSource(imagePos)).toBe(0);
    expect(positions.toSource(imagePos + 1, true)).toBe(11);
    expect(positions.toRich(0)).toBe(imagePos);
    expect(positions.toRich(11)).toBe(imagePos + 1);
    const suffix = '](foo) after';
    const textPos = richTextOffset(doc, suffix, 'after', imagePos);
    const suffixSource = raw.indexOf(suffix);
    expect(textPos).toBe(imagePos + 1);
    expect(suffixSource).toBe(11);
    for (let index = 0; index < suffix.length; index += 1) {
      expect(positions.toSource(textPos + index), suffix[index]).toBe(suffixSource + index);
      expect(positions.toRich(suffixSource + index), suffix[index]).toBe(textPos + index);
    }
    expect(positions.toSource(textPos + suffix.length, true)).toBe(suffixSource + suffix.length);
  });

  it('keeps a literal ](…) suffix after a preserved atom mapped character by character', () => {
    const raw = '$x^2$](literal) after\n';
    editor.commands.setContent(raw, { contentType: 'markdown' });
    const { doc } = editor.state;
    let atomPos = -1;
    doc.descendants((node, pos) => {
      if (node.type.name === 'mathInline') atomPos = pos;
    });
    expect(atomPos).toBeGreaterThan(0);
    const positions = sourcePositions(doc, raw);
    expect(positions.toSource(atomPos)).toBe(0);
    expect(positions.toSource(atomPos + 1, true)).toBe(5);
    expect(positions.toRich(0)).toBe(atomPos);
    expect(positions.toRich(5)).toBe(atomPos + 1);
    const suffix = '](literal) after';
    const textPos = richTextOffset(doc, suffix, 'after', atomPos);
    const suffixSource = raw.indexOf(suffix);
    expect(textPos).toBe(atomPos + 1);
    expect(suffixSource).toBe(5);
    for (let index = 0; index < suffix.length; index += 1) {
      expect(positions.toSource(textPos + index), suffix[index]).toBe(suffixSource + index);
      expect(positions.toRich(suffixSource + index), suffix[index]).toBe(textPos + index);
    }
    expect(positions.toSource(textPos + suffix.length, true)).toBe(suffixSource + suffix.length);
  });

  it('keeps a preserved atom wrapped in an outer link with text before it aligned', () => {
    const raw = '[文字 $x^2$](https://e.org/x) after\n';
    editor.commands.setContent(raw, { contentType: 'markdown' });
    const { doc } = editor.state;
    let atomPos = -1;
    doc.descendants((node, pos) => {
      if (node.type.name === 'mathInline') atomPos = pos;
    });
    expect(atomPos).toBeGreaterThan(0);
    const positions = sourcePositions(doc, raw);
    const atomSource = raw.indexOf('$x^2$');
    expect(atomSource).toBe(4);
    expect(positions.toSource(atomPos)).toBe(atomSource);
    expect(positions.toSource(atomPos + 1, true)).toBe(atomSource + 5);
    expect(positions.toRich(atomSource)).toBe(atomPos);
    const after = richTextOffset(doc, ' after', 'after', atomPos);
    const afterSource = raw.indexOf(' after');
    expect(positions.toSource(after)).toBe(afterSource);
    expect(positions.toSource(after + 6, true)).toBe(afterSource + 6);
    expect(positions.toRich(afterSource)).toBe(after);
  });
});

describe('硬换行段落的源码映射', () => {
  const breakHtml = '<br>';

  function load(raw: string): { doc: PMNode; source: string } {
    editor.commands.setContent(raw, { contentType: 'markdown' });
    return { doc: editor.state.doc, source: normalizeMarkdown(editor.getMarkdown()) };
  }

  function textStart(doc: PMNode, text: string): number {
    let found = -1;
    doc.descendants((node, pos) => {
      if (found >= 0) return false;
      if (node.isText && node.text?.includes(text)) found = pos + node.text.indexOf(text);
      return true;
    });
    expect(found).toBeGreaterThan(0);
    return found;
  }

  function hardBreakPositions(doc: PMNode): number[] {
    const positions: number[] = [];
    doc.descendants((node, pos) => {
      if (node.type.name === 'hardBreak') positions.push(pos);
    });
    return positions;
  }

  it('maps next after a leading <br> to source [6, 10) and back', () => {
    const raw = '<br>\n\nnext';
    const { doc, source } = load(raw);
    const next = textStart(doc, 'next');
    expect(source.startsWith('<br>\n\nnext')).toBe(true);
    for (const candidate of [raw, source]) {
      const positions = sourcePositions(doc, candidate);
      expect([positions.toSource(next), positions.toSource(next + 4, true)]).toEqual([6, 10]);
      expect(positions.toRich(6)).toBe(next);
      expect(positions.toRich(7)).toBe(next + 1);
      expect(positions.toRich(10)).toBe(next + 4);
    }
  });

  it('records every <br> span for consecutive hard breaks before later text', () => {
    const raw = '<br><br><br>\n\nnext';
    const { doc, source } = load(raw);
    expect(source.startsWith('<br><br><br>\n\nnext')).toBe(true);
    const breaks = hardBreakPositions(doc);
    expect(breaks).toHaveLength(3);
    const next = textStart(doc, 'next');
    const positions = sourcePositions(doc, source);
    const spans = [[0, 4], [4, 8], [8, 12]] as const;
    for (const [index, pos] of breaks.entries()) {
      const [start, end] = spans[index];
      expect(positions.toSource(pos), `break ${index} start`).toBe(start);
      expect(positions.toSource(pos + 1, true), `break ${index} end`).toBe(end);
      expect(positions.toRich(start), `break ${index} back start`).toBe(pos);
      expect(positions.toRich(end), `break ${index} back end`).toBe(pos + 1);
    }
    expect([positions.toSource(next), positions.toSource(next + 4, true)]).toEqual([14, 18]);
    expect(positions.toRich(14)).toBe(next);
    expect(positions.toRich(18)).toBe(next + 4);
  });

  it.each([
    ['非首段的纯硬换行段落', '前文\n\n<br>\n\nnext\n'],
    ['无序列表', '- <br>\n- next\n'],
    ['有序列表', '1. <br>\n2. next\n'],
    ['任务列表', '- [ ] <br>\n- [ ] next\n'],
    ['表格前一个单元格只有硬换行', '| <br> | next |\n| --- | --- |\n| a | b |\n'],
    ['引用块', '> <br>\n>\n> next\n'],
  ])('maps %s and the following text in both directions', (_name, raw) => {
    const { doc, source } = load(raw);
    const breaks = hardBreakPositions(doc);
    expect(breaks).toHaveLength(1);
    const breakPos = breaks[0];
    const next = textStart(doc, 'next');
    for (const candidate of [raw, source]) {
      const breakOffset = candidate.indexOf(breakHtml);
      const nextSource = candidate.indexOf('next');
      expect(breakOffset, candidate).toBeGreaterThanOrEqual(0);
      expect(breakOffset + breakHtml.length, candidate).toBeLessThan(nextSource);
      const positions = sourcePositions(doc, candidate);
      expect(positions.toSource(breakPos), `${candidate} break start`).toBe(breakOffset);
      expect(positions.toSource(breakPos + 1, true), `${candidate} break end`).toBe(breakOffset + breakHtml.length);
      expect(positions.toRich(breakOffset), `${candidate} break back`).toBe(breakPos);
      expect(positions.toRich(breakOffset + breakHtml.length), `${candidate} break back end`).toBe(breakPos + 1);
      expect(positions.toSource(next), `${candidate} next start`).toBe(nextSource);
      expect(positions.toSource(next + 4, true), `${candidate} next end`).toBe(nextSource + 4);
      for (let offset = 0; offset <= 4; offset += 1) {
        expect(positions.toRich(nextSource + offset), `${candidate} next + ${offset}`).toBe(next + offset);
      }

      // Rich selection -> source selection -> rich selection stays identical.
      const sourceSelection = [positions.toSource(next), positions.toSource(next + 4, true)] as const;
      expect(candidate.slice(sourceSelection[0], sourceSelection[1])).toBe('next');
      expect(sourceSelection).toEqual([nextSource, nextSource + 4]);
      expect([positions.toRich(sourceSelection[0]), positions.toRich(sourceSelection[1])]).toEqual([next, next + 4]);
    }
  });

  it.each([
    '- **A**<br>\n- next',
    '1. **A**<br><br>\n2. next',
    '- [ ] ~~A~~<br>\n- [x] next',
    '|**X**<br>|next|\n|--|--|\n|ab|cd|',
    '|*`X`*<br>|next|\n|--|--|\n|ab|cd|',
    '&nbsp;<br>\n\nnext',
  ])('maps text after marked runs and hard breaks in %s', raw => {
    const { doc, source } = load(raw);
    const pos = textStart(doc, 'next');
    for (const candidate of [raw, source]) {
      const offset = candidate.indexOf('next');
      const positions = sourcePositions(doc, candidate);
      expect(positions.toSource(pos)).toBe(offset);
      expect(positions.toSource(pos + 4, true)).toBe(offset + 4);
      for (let i = 0; i <= 4; i++) expect(positions.toRich(offset + i)).toBe(pos + i);
    }
  });

  it('round-trips a selection from the hard break through source and back to rich text', () => {
    const raw = '<br>\n\nnext';
    const { doc, source } = load(raw);
    const [breakPos] = hardBreakPositions(doc);
    const next = textStart(doc, 'next');
    const positions = sourcePositions(doc, source);
    const richFrom = breakPos;
    const richTo = next + 4;
    const sourceFrom = positions.toSource(richFrom);
    const sourceTo = positions.toSource(richTo, true);
    expect(source.slice(sourceFrom, sourceTo)).toBe('<br>\n\nnext');
    expect(sourceFrom).toBe(0);
    expect(sourceTo).toBe(10);
    expect(positions.toRich(sourceFrom)).toBe(richFrom);
    expect(positions.toRich(sourceTo)).toBe(richTo);
  });

  it('maps sampled breaks across a paragraph with 12000 consecutive hard breaks in both directions', () => {
    const count = 12000;
    const breaks = Array.from({ length: count }, () => editor.schema.nodes.hardBreak.create());
    const doc = editor.schema.nodes.doc.create(null, editor.schema.nodes.paragraph.create(null, breaks));
    const source = '<br>'.repeat(count);
    const positions = sourcePositions(doc, source);
    for (const pos of [1, 2, 3, count / 2, count - 1, count]) {
      const start = 4 * (pos - 1);
      const end = start + 4;
      expect(positions.toSource(pos), `break ${pos} start`).toBe(start);
      expect(positions.toSource(pos + 1, true), `break ${pos} end`).toBe(end);
      expect(positions.toRich(start), `break ${pos} back start`).toBe(pos);
      expect(positions.toRich(end), `break ${pos} back end`).toBe(pos + 1);
    }
  });
});
