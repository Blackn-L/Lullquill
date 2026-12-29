import { Editor } from '@tiptap/core';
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
    const doc = editor.schema.node('doc', null, [editor.schema.node('image', { src, alt: '图' })]);
    const markdown = '![图](' + src + ')';
    const positions = sourcePositions(doc, markdown);
    expect(positions.toSource(0)).toBe(0);
    expect(positions.toSource(1, true)).toBe(markdown.length);
    expect(positions.toRich(markdown.length)).toBe(1);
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
});
