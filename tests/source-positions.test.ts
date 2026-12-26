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
