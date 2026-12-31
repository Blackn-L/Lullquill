import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { createEditorExtensions, isMarkActiveIgnoringImages } from '../src/editor/extensions';
import { normalizeMarkdown } from '../src/lib/markdown';

const mounted: Array<{ editor: Editor; element: HTMLElement }> = [];

afterEach(() => {
  for (const { editor, element } of mounted.splice(0)) {
    editor.destroy();
    element.remove();
  }
});

/** Mount a rich editor on Markdown, the same way a document is opened. */
function mount(markdown: string): Editor {
  const element = document.createElement('div');
  document.body.append(element);
  const editor = new Editor({ element, extensions: createEditorExtensions() });
  editor.commands.setContent(markdown, { contentType: 'markdown' });
  mounted.push({ editor, element });
  return editor;
}

function inlineRuns(editor: Editor): Array<{ text: string; marks: string[] }> {
  const runs: Array<{ text: string; marks: string[] }> = [];
  editor.state.doc.descendants(node => {
    if (!node.isText) return;
    runs.push({ text: node.text ?? '', marks: node.marks.map(mark => mark.type.name) });
  });
  return runs;
}

function expectSchemaValid(editor: Editor): void {
  expect(() => editor.state.doc.check()).not.toThrow();
}

interface LinkedCodeNode {
  text: string;
  marks: string[];
  href: string | null;
  title: string | null;
}

/** Every text node that carries both the code and the link mark, in order. */
function linkedCodeNodes(editor: Editor): LinkedCodeNode[] {
  const result: LinkedCodeNode[] = [];
  editor.state.doc.descendants(node => {
    if (!node.isText) return;
    const marks = node.marks.map(mark => mark.type.name);
    if (!marks.includes('code') || !marks.includes('link')) return;
    const link = node.marks.find(mark => mark.type.name === 'link')!;
    result.push({
      text: node.text ?? '',
      marks,
      href: link.attrs.href ?? null,
      title: link.attrs.title ?? null,
    });
  });
  return result;
}

describe('行内代码标记的 schema 约束', () => {
  it('code 继续排斥运行时 schema 中除 code 与 link 外的每个标记，且不与 link 相互排斥', () => {
    const editor = mount('');
    const { marks } = editor.schema;
    const code = marks.code;
    const link = marks.link;
    expect(code).toBeDefined();
    expect(link).toBeDefined();

    // Every mark except code and link. A new mark registered in the schema is
    // not excluded by `code` until LullquillCode.excludes lists it, so this
    // inventory and the loop below fail until the new mark is handled.
    const others = Object.values(marks)
      .filter(type => type !== code && type !== link)
      .map(type => type.name)
      .sort();
    expect(others).toEqual(['angleText', 'bold', 'italic', 'strike']);
    for (const name of others) {
      expect(code.excludes(marks[name]!), `code 必须继续排斥 ${name}`).toBe(true);
    }
    expect(code.excludes(code)).toBe(true);
    expect(code.excludes(link)).toBe(false);
    expect(link.excludes(code)).toBe(false);
  });
});

describe('链接包住行内代码的 Markdown', () => {
  const url = 'https://example.org/docs';

  it('解析 [`代码`](url) 得到 schema 合法、标记按 rank 排列的文本节点', () => {
    const editor = mount(`[\`代码\`](${url})\n`);
    const { doc } = editor.state;
    expectSchemaValid(editor);

    const paragraph = doc.firstChild!;
    expect(paragraph.type.name).toBe('paragraph');
    expect(paragraph.childCount).toBe(1);
    const text = paragraph.firstChild!;
    expect(text.isText).toBe(true);
    expect(text.text).toBe('代码');

    const names = text.marks.map(mark => mark.type.name);
    expect(names).toEqual(['link', 'code']);
    // `rank` is a runtime field of ProseMirror's MarkType that its published
    // typings keep internal. It decides the canonical order of node.marks.
    const ranks = text.marks.map(mark => (mark.type as unknown as { rank: number }).rank);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(text.marks.find(mark => mark.type.name === 'link')?.attrs.href).toBe(url);
    expect(editor.view.dom.querySelector('a code')?.textContent).toBe('代码');
    expect(editor.getMarkdown()).toBe(`[\`代码\`](${url})`);
  });

  it.each([
    ['单个代码链接', `[\`代码\`](${url})`],
    ['链接里多个代码片段', `[\`甲\` 和 \`乙\`](${url})`],
    ['链接前后有普通文字', `前 [\`代码\`](${url}) 后`],
    ['代码片段含反引号', `[\`\`a\`b\`\`](${url})`],
    ['代码与粗体混排的链接', `[**粗体** \`代码\`](${url})`],
  ])('%s：解析、保存与再次打开都满足 schema 且 Markdown 稳定', (_label, markdown) => {
    const editor = mount(`${markdown}\n`);
    expectSchemaValid(editor);
    const saved = editor.getMarkdown();
    expect(saved).toBe(markdown);

    editor.commands.setContent(`${saved}\n`, { contentType: 'markdown' });
    expectSchemaValid(editor);
    expect(editor.getMarkdown()).toBe(saved);
  });
});

describe('相邻行内代码节点的 Markdown 序列化边界', () => {
  const U = 'https://u.test';
  const V = 'https://v.test';
  const W = 'https://w.test';
  const linked = (text: string, href: string, title: string | null = null): LinkedCodeNode => ({
    text,
    marks: ['link', 'code'],
    href,
    title,
  });

  // `code` has no attributes, so the stock renderer treats two adjacent
  // code-marked nodes as one continuing mark even when their link marks
  // differ, wrapping both links in one code span. Each row must save every
  // code span and link with its own delimiters and reopen to the same nodes.
  const paragraphCases: Array<{ label: string; markdown: string; saved: string; linked: LinkedCodeNode[] }> = [
    {
      label: '两个相邻的代码链接各有不同地址',
      markdown: '[`a`](https://u.test)[`b`](https://v.test)',
      saved: '[`a`](https://u.test)[`b`](https://v.test)\n',
      linked: [linked('a', U), linked('b', V)],
    },
    {
      label: '三个相邻的代码链接各有不同地址',
      markdown: '[`a`](https://u.test)[`b`](https://v.test)[`c`](https://w.test)',
      saved: '[`a`](https://u.test)[`b`](https://v.test)[`c`](https://w.test)\n',
      linked: [linked('a', U), linked('b', V), linked('c', W)],
    },
    {
      label: '带链接的代码紧接未链接的代码',
      markdown: '[`a`](https://u.test)`b`',
      saved: '[`a`](https://u.test)`b`\n',
      linked: [linked('a', U)],
    },
    {
      label: '未链接的代码紧接带链接的代码',
      markdown: '`a`[`b`](https://v.test)',
      saved: '`a`[`b`](https://v.test)\n',
      linked: [linked('b', V)],
    },
    {
      label: '两个相邻代码链接前后紧接普通文字',
      markdown: '前[`a`](https://u.test)[`b`](https://v.test)后',
      saved: '前[`a`](https://u.test)[`b`](https://v.test)后\n',
      linked: [linked('a', U), linked('b', V)],
    },
    {
      label: '代码内容含空格的相邻代码链接',
      markdown: '[`a b`](https://u.test)[`c d`](https://v.test)',
      saved: '[`a b`](https://u.test)[`c d`](https://v.test)\n',
      linked: [linked('a b', U), linked('c d', V)],
    },
    {
      label: '同地址但标题属性不同的相邻代码链接',
      markdown: '[`a`](https://u.test "one")[`b`](https://u.test "two")',
      saved: '[`a`](https://u.test "one")[`b`](https://u.test "two")\n',
      linked: [linked('a', U, 'one'), linked('b', U, 'two')],
    },
    {
      label: '同地址且只有一侧带标题的相邻代码链接',
      markdown: '[`a`](https://u.test)[`b`](https://u.test "two")',
      saved: '[`a`](https://u.test)[`b`](https://u.test "two")\n',
      linked: [linked('a', U), linked('b', U, 'two')],
    },
    {
      label: '不同地址且一侧带标题的相邻代码链接',
      markdown: '[`a`](https://u.test "one")[`b`](https://v.test)',
      saved: '[`a`](https://u.test "one")[`b`](https://v.test)\n',
      linked: [linked('a', U, 'one'), linked('b', V)],
    },
    {
      label: '对照：单个代码链接',
      markdown: '[`a`](https://u.test)',
      saved: '[`a`](https://u.test)\n',
      linked: [linked('a', U)],
    },
    {
      label: '对照：两个代码链接之间有普通空格',
      markdown: '[`a`](https://u.test) [`b`](https://v.test)',
      saved: '[`a`](https://u.test) [`b`](https://v.test)\n',
      linked: [linked('a', U), linked('b', V)],
    },
    {
      label: '对照：同一链接内的多个代码片段',
      markdown: '[`a` 和 `b`](https://u.test)',
      saved: '[`a` 和 `b`](https://u.test)\n',
      linked: [linked('a', U), linked('b', U)],
    },
    {
      label: '对照：同地址无标题的相邻代码链接合并为同一链接',
      markdown: '[`a`](https://u.test)[`b`](https://u.test)',
      saved: '[`ab`](https://u.test)\n',
      linked: [linked('ab', U)],
    },
    {
      label: '对照：带链接代码紧邻普通文字',
      markdown: '头[`a`](https://u.test)尾',
      saved: '头[`a`](https://u.test)尾\n',
      linked: [linked('a', U)],
    },
    {
      label: '对照：带链接代码紧邻普通链接',
      markdown: '[普通一](https://u.test)[`a`](https://v.test)[普通二](https://w.test)',
      saved: '[普通一](https://u.test)[`a`](https://v.test)[普通二](https://w.test)\n',
      linked: [linked('a', V)],
    },
  ];

  it.each(paragraphCases)('$label：保存为独立代码链接，重开后逐节点相等且二次保存稳定', ({ markdown, saved, linked: expected }) => {
    const editor = mount(`${markdown}\n`);
    expectSchemaValid(editor);
    expect(linkedCodeNodes(editor)).toEqual(expected);
    const before = editor.state.doc.toJSON();

    // Paragraph saves carry no trailing newline; normalizeMarkdown compares the
    // canonicalised file that is written to disk.
    expect(editor.getMarkdown()).toBe(saved.slice(0, -1));
    const once = normalizeMarkdown(editor.getMarkdown());
    expect(once).toBe(saved);

    const reopened = mount(once);
    expectSchemaValid(reopened);
    expect(linkedCodeNodes(reopened)).toEqual(expected);
    expect(reopened.state.doc.toJSON()).toEqual(before);
    expect(normalizeMarkdown(reopened.getMarkdown())).toBe(saved);
  });

  // The wrapper lives on the Markdown manager, so every block renderer that
  // serializes inline children goes through it. Heading, list, task and quote
  // renderers add a trailing blank line/paragraph in their raw output; the
  // normalized file and the reopened document are what must stay stable.
  const exactContexts: Array<{ label: string; markdown: string; saved: string; linked: LinkedCodeNode[] }> = [
    {
      label: '一级标题',
      markdown: '# [`a`](https://u.test)[`b`](https://v.test)',
      saved: '# [`a`](https://u.test)[`b`](https://v.test)\n',
      linked: [linked('a', U), linked('b', V)],
    },
    {
      label: '二级标题（前后普通文字）',
      markdown: '## 前 [`a`](https://u.test)[`b`](https://v.test) 后',
      saved: '## 前 [`a`](https://u.test)[`b`](https://v.test) 后\n',
      linked: [linked('a', U), linked('b', V)],
    },
    {
      label: '引用块',
      markdown: '> [`a`](https://u.test)[`b`](https://v.test)',
      saved: '> [`a`](https://u.test)[`b`](https://v.test)\n',
      linked: [linked('a', U), linked('b', V)],
    },
    {
      label: '无序列表项',
      markdown: '- [`a`](https://u.test)[`b`](https://v.test)',
      saved: '- [`a`](https://u.test)[`b`](https://v.test)\n',
      linked: [linked('a', U), linked('b', V)],
    },
    {
      label: '任务项',
      markdown: '- [ ] [`a`](https://u.test)[`b`](https://v.test)',
      saved: '- [ ] [`a`](https://u.test)[`b`](https://v.test)\n',
      linked: [linked('a', U), linked('b', V)],
    },
  ];

  it.each(exactContexts)('$label中的相邻代码链接：保存重开后逐节点相等且二次保存稳定', ({ markdown, saved, linked: expected }) => {
    const editor = mount(`${markdown}\n`);
    expectSchemaValid(editor);
    expect(linkedCodeNodes(editor)).toEqual(expected);
    const before = editor.state.doc.toJSON();

    const once = normalizeMarkdown(editor.getMarkdown());
    expect(once).toBe(saved);

    const reopened = mount(once);
    expectSchemaValid(reopened);
    expect(linkedCodeNodes(reopened)).toEqual(expected);
    expect(reopened.state.doc.toJSON()).toEqual(before);
    expect(normalizeMarkdown(reopened.getMarkdown())).toBe(saved);
  });

  it.each([
    ['表格体单元格', '| 列 |\n| --- |\n| [`a`](https://u.test)[`b`](https://v.test) |\n'],
    ['表格表头单元格', '| [`a`](https://u.test)[`b`](https://v.test) |\n| --- |\n| 内容 |\n'],
  ] as const)('%s中的相邻代码链接：保存重开后逐节点相等且二次保存稳定', (_label, markdown) => {
    const expected = [linked('a', U), linked('b', V)];
    const editor = mount(markdown);
    expectSchemaValid(editor);
    expect(linkedCodeNodes(editor)).toEqual(expected);
    const before = editor.state.doc.toJSON();

    const once = normalizeMarkdown(editor.getMarkdown());
    // GFM tables pad every cell to one column width; the cell itself must hold
    // the two independent code links rather than one backtick span.
    expect(once).toContain('[`a`](https://u.test)[`b`](https://v.test)');
    expect(once).not.toContain('`[a]');

    const reopened = mount(once);
    expectSchemaValid(reopened);
    expect(linkedCodeNodes(reopened)).toEqual(expected);
    expect(reopened.state.doc.toJSON()).toEqual(before);
    expect(normalizeMarkdown(reopened.getMarkdown())).toBe(once);
  });

  it('在空编辑器粘贴两个相邻的 <a><code> 链接：保存重开后逐节点相等且二次保存稳定', () => {
    const editor = mount('');
    expect(editor.view.pasteHTML(
      '<p><a href="https://u.test"><code>a</code></a><a href="https://v.test"><code>b</code></a></p>',
    )).toBe(true);
    expectSchemaValid(editor);
    const expected = [linked('a', U), linked('b', V)];
    expect(linkedCodeNodes(editor)).toEqual(expected);
    const pasted = editor.state.doc.toJSON();

    const once = normalizeMarkdown(editor.getMarkdown());
    expect(once).toBe('[`a`](https://u.test)[`b`](https://v.test)\n');

    const reopened = mount(once);
    expectSchemaValid(reopened);
    expect(linkedCodeNodes(reopened)).toEqual(expected);
    expect(reopened.state.doc.toJSON()).toEqual(pasted);
    expect(normalizeMarkdown(reopened.getMarkdown())).toBe(once);
  });
});

describe('链接与行内代码共存后的标记切换', () => {
  const url = 'https://example.org/docs';

  it('对带链接的整段文字按行内代码：链接保留，再按一次只去掉代码标记', () => {
    const editor = mount(`[文字](${url})\n`);
    editor.commands.setTextSelection({ from: 1, to: 3 });
    expect(editor.isActive('link')).toBe(true);

    expect(editor.commands.toggleCode()).toBe(true);
    expectSchemaValid(editor);
    expect(inlineRuns(editor)).toEqual([{ text: '文字', marks: ['link', 'code'] }]);
    expect(editor.isActive('link')).toBe(true);
    expect(editor.isActive('code')).toBe(true);
    expect(editor.view.dom.querySelector('a code')?.textContent).toBe('文字');
    expect(editor.getMarkdown()).toBe(`[\`文字\`](${url})`);

    expect(editor.commands.toggleCode()).toBe(true);
    expectSchemaValid(editor);
    expect(inlineRuns(editor)).toEqual([{ text: '文字', marks: ['link'] }]);
    expect(editor.isActive('link')).toBe(true);
    expect(editor.isActive('code')).toBe(false);
    expect(editor.view.dom.querySelector('code')).toBeNull();
    expect(editor.getMarkdown()).toBe(`[文字](${url})`);
  });

  it('只对链接中的一部分文字按行内代码：整段链接不丢，只有选中部分带代码标记', () => {
    const editor = mount(`[甲乙丙](${url})\n`);
    editor.commands.setTextSelection({ from: 2, to: 3 });

    expect(editor.commands.toggleCode()).toBe(true);
    expectSchemaValid(editor);
    expect(inlineRuns(editor)).toEqual([
      { text: '甲', marks: ['link'] },
      { text: '乙', marks: ['link', 'code'] },
      { text: '丙', marks: ['link'] },
    ]);
    expect(editor.isActive('link')).toBe(true);
    expect(editor.isActive('code')).toBe(true);
    expect(editor.getMarkdown()).toBe(`[甲\`乙\`丙](${url})`);

    // Re-select the code part and toggle it off again.
    editor.commands.setTextSelection({ from: 2, to: 3 });
    expect(editor.isActive('code')).toBe(true);
    expect(editor.commands.toggleCode()).toBe(true);
    expectSchemaValid(editor);
    expect(inlineRuns(editor)).toEqual([{ text: '甲乙丙', marks: ['link'] }]);
    expect(editor.getMarkdown()).toBe(`[甲乙丙](${url})`);
  });

  it('去掉已有链接的链接标记：只移除 link，行内代码保留', () => {
    const editor = mount(`[\`代码\`](${url})\n`);
    expectSchemaValid(editor);
    editor.commands.setTextSelection({ from: 1, to: 3 });

    expect(editor.commands.unsetLink()).toBe(true);
    expectSchemaValid(editor);
    expect(inlineRuns(editor)).toEqual([{ text: '代码', marks: ['code'] }]);
    expect(editor.isActive('link')).toBe(false);
    expect(editor.isActive('code')).toBe(true);
    expect(editor.view.dom.querySelector('a')).toBeNull();
    expect(editor.getMarkdown()).toBe('`代码`');
  });

  it('含带链接图片的选区按行内代码：图片只保留 link，文字保留 link 并获得 code', () => {
    const editor = mount(`[![图](a.png)](${url})[文字](${url})\n`);
    expectSchemaValid(editor);
    editor.commands.setTextSelection({ from: 1, to: editor.state.doc.content.size - 1 });
    expect(editor.isActive('link')).toBe(true);

    expect(editor.commands.toggleCode()).toBe(true);
    expectSchemaValid(editor);
    const images: ProseMirrorNode[] = [];
    editor.state.doc.descendants(node => {
      if (node.type.name === 'image') images.push(node);
    });
    expect(images).toHaveLength(1);
    expect(images[0].marks.map(mark => mark.type.name)).toEqual(['link']);
    expect(inlineRuns(editor)).toEqual([{ text: '文字', marks: ['link', 'code'] }]);
    expect(editor.view.dom.querySelector('a img')?.closest('code')).toBeNull();
    expect(editor.getMarkdown()).toBe(`[![图](a.png)](${url})[\`文字\`](${url})`);
  });
});

describe('含图片选区的标记活跃判断按新规则区分 link 与其它标记', () => {
  it('带链接文字旁有未链接行内代码时，link 不再判定为覆盖整段选区', () => {
    const url = 'https://example.org';
    const editor = mount(`[![图](a.png)](${url})[链接](${url})\`代码\`\n`);
    expectSchemaValid(editor);
    editor.commands.setTextSelection({ from: 1, to: editor.state.doc.content.size - 1 });
    expect(inlineRuns(editor)).toEqual([
      { text: '链接', marks: ['link'] },
      { text: '代码', marks: ['code'] },
    ]);
    expect(isMarkActiveIgnoringImages(editor.state, 'link')).toBe(false);
    expect(isMarkActiveIgnoringImages(editor.state, 'code')).toBe(false);
  });

  it('带链接的行内代码计入 link，code 仍被其它标记排斥', () => {
    const url = 'https://example.org';
    const linkedCode = mount(`[![图](a.png)](${url})[\`代码\`](${url})\n`);
    expectSchemaValid(linkedCode);
    linkedCode.commands.setTextSelection({ from: 1, to: linkedCode.state.doc.content.size - 1 });
    expect(isMarkActiveIgnoringImages(linkedCode.state, 'link')).toBe(true);
    expect(isMarkActiveIgnoringImages(linkedCode.state, 'code')).toBe(true);

    // code still excludes bold, so code text alongside bold text does not
    // count against a bold query on a selection that also holds an image.
    const bold = mount(`[![图](a.png)](${url})**粗体**\`代码\`\n`);
    expectSchemaValid(bold);
    expect(inlineRuns(bold)).toEqual([
      { text: '粗体', marks: ['bold'] },
      { text: '代码', marks: ['code'] },
    ]);
    bold.commands.setTextSelection({ from: 1, to: bold.state.doc.content.size - 1 });
    expect(isMarkActiveIgnoringImages(bold.state, 'bold')).toBe(true);
    expect(isMarkActiveIgnoringImages(bold.state, 'link')).toBe(false);
  });
});
