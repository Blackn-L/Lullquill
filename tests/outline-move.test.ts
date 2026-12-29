import { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditorExtensions, settleTrailingNode } from '../src/editor/extensions';
import {
  canMoveOutline, moveOutlineSection, outlineMoveTarget, outlineSection, sourceOutlineHeadings,
} from '../src/editor/outline-move';
import { headingIds } from '../src/lib/heading-links';
import { extractSourceHeadings, normalizeMarkdown } from '../src/lib/markdown';

const editors: Editor[] = [];
const originalExec = Object.getOwnPropertyDescriptor(document, 'execCommand');

function mount(content = '') {
  const element = document.createElement('div');
  document.body.append(element);
  const editor = new Editor({ element, extensions: createEditorExtensions(), content, contentType: 'markdown' });
  editors.push(editor);
  settleTrailingNode(editor);
  return editor;
}

function sourceEditor(text: string) {
  const source = document.createElement('textarea');
  document.body.append(source);
  source.value = text;
  // happy-dom has no native insertText. Exercise the real undoable edit helper.
  const exec = vi.fn((command: string, _showUI: boolean, value: string) => {
    if (command !== 'insertText' || document.activeElement !== source) return false;
    source.setRangeText(value, source.selectionStart, source.selectionEnd, 'end');
    source.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  });
  Object.defineProperty(document, 'execCommand', { configurable: true, value: exec });
  return { editor: mount('# 无关旧内容'), source, exec };
}

afterEach(() => {
  while (editors.length) editors.pop()!.destroy();
  document.body.replaceChildren();
  if (originalExec) Object.defineProperty(document, 'execCommand', originalExec);
  else Reflect.deleteProperty(document, 'execCommand');
});

describe('outline insertion points', () => {
  const headings = [1, 3, 5, 4, 3, 3, 2, 3, 1, 3].map(level => ({ level }));

  it('skips descendants in both directions and stops at a shallower parent', () => {
    expect(outlineMoveTarget(headings, 1, 1)).toBe(4);
    expect(outlineMoveTarget(headings, 4, -1)).toBe(1);
    expect(outlineMoveTarget(headings, 5, 1)).toBeNull();
    expect(outlineMoveTarget(headings, 7, -1)).toBeNull();
    expect(outlineMoveTarget(headings, 8, -1)).toBe(0);
    expect(outlineMoveTarget(headings, 0, -1)).toBeNull();
    expect(outlineMoveTarget(headings, 9, 1)).toBeNull();
  });

  it('ignores container headings even if they appear to start a new parent', () => {
    const outline = [{ level: 2 }, { level: 1, nested: true }, { level: 2 }];
    expect(outlineMoveTarget(outline, 0, 1)).toBe(2);
    expect(outlineMoveTarget(outline, 2, -1)).toBe(0);
    expect(outlineMoveTarget(outline, 1, 1)).toBeNull();
    expect(canMoveOutline(outline, 0, 2, 'after')).toBe(true);
    expect(canMoveOutline(outline, 0, 2, 'before')).toBe(false);
  });

  it('distinguishes either side of a whole chapter, including adjacent no-ops', () => {
    expect(canMoveOutline(headings, 1, 4, 'before')).toBe(false);
    expect(canMoveOutline(headings, 4, 1, 'after')).toBe(false);
    expect(canMoveOutline(headings, 1, 4, 'after')).toBe(true);
    expect(canMoveOutline(headings, 4, 1, 'before')).toBe(true);
    expect(canMoveOutline(headings, 1, 5, 'before')).toBe(true);
    expect(canMoveOutline(headings, 5, 1, 'after')).toBe(true);
    for (const [from, to] of [[1, 1], [1, 2], [1, 7], [9, 4], [1, 10], [-1, 0], [0.5, 1]]) {
      expect(canMoveOutline(headings, from, to, 'before')).toBe(false);
      expect(canMoveOutline(headings, from, to, 'after')).toBe(false);
    }
  });
});

describe('source chapter moves', () => {
  it('stops copies and deletions before a Setext sibling, including its first line', () => {
    const first = '## 同名\n\n甲段 🖋️\n\n### 子级\n\n甲子';
    const tail = '同名\n---\n\n乙段\n\n# 尾\n\n尾段';
    const { editor, source } = sourceEditor(first + '\n\n' + tail);
    const headings = sourceOutlineHeadings(editor, source.value)!;
    expect(headings.map(h => h.text)).toEqual(['同名', '子级', '同名', '尾']);
    expect(headings[2]).toMatchObject({ level: 2, line: 8, pos: first.length + 2 });
    const section = outlineSection(editor, source, headings, 0)!;
    expect(section.markdown()).toBe(first);
    expect(section.remove()).toBe(true);
    expect(source.value).toBe(tail);
  });

  it('moves a multiline Setext chapter intact and locates the caret without searching subsequent headings', () => {
    const first = '  第一行\n第二行\n===\n\n正文';
    const next = '# 下一章\n\n尾';
    const { editor, source } = sourceEditor(first + '\n\n' + next);
    expect(moveOutlineSection(editor, source, 0, 1, 'after')).toBe(1);
    expect(source.value).toBe(next + '\n\n' + first);
    expect(source.selectionStart).toBe(source.value.indexOf('第一行'));
  });

  it('uses the editor block rules for horizontal lines, protected text and unnamed headings', () => {
    const raw = [
      '---\ntitle: 元数据\n---', '# 开始', '---', '~~~\n假标题\n===\n~~~',
      '<!--\n注释\n---\n-->', '$$\n公式\n===\n$$', '#', '正文', '结尾\n===',
    ].join('\n\n');
    const { editor, source } = sourceEditor(raw);
    const headings = sourceOutlineHeadings(editor, source.value)!;
    expect(headings.map(h => h.text)).toEqual(['开始', '无标题', '结尾']);
    expect(outlineSection(editor, source, headings, 0)?.markdown()).toContain('公式');
    expect(outlineSection(editor, source, headings, 0)?.markdown()).not.toContain('正文');
  });

  it('shares visible heading labels and duplicate link IDs with rich text, retaining raw Markdown on move', () => {
    const first = '## [同名](#开头)\n\n甲';
    const next = '## **同名**\n\n乙';
    const { editor, source } = sourceEditor(first + '\n\n' + next);
    const headings = sourceOutlineHeadings(editor, source.value)!;
    expect(headingIds(headings.map(h => h.text))).toEqual(['同名', '同名-1']);
    expect(moveOutlineSection(editor, source, 0, 1, 'after')).toBe(1);
    expect(source.value).toBe(next + '\n\n' + first);
    expect(source.selectionStart).toBe(source.value.indexOf('[同名]'));
  });

  it('includes literal angle text in the source outline, including formatted and nested headings', () => {
    const raw = '# <Static>\n\n## **List<T>** API\n\n> ## [<Type>](./note.md)\n\n# <b>文字</b>';
    const editor = mount(raw);
    const titles = sourceOutlineHeadings(editor, raw)!.map(heading => heading.text);
    expect(titles).toEqual(['<Static>', 'List<T> API', '<Type>', '文字']);
  });

  it('counts nested headings and references in the same order as rich navigation', () => {
    const raw = [
      '## [同名](#开头)', '> **同名**\n> ---', '- ## 列表首段', '- 正文\n  ## [同名](a.md)',
      '## [同名][ref]', '## 同名', '[ref]: https://example.org',
    ].join('\n\n');
    const { editor } = sourceEditor(raw);
    const headings = sourceOutlineHeadings(editor, raw)!;
    const titles: string[] = [];
    mount(raw).state.doc.descendants(node => {
      if (node.type.name === 'heading') titles.push(node.textContent || '无标题');
    });
    expect(headings.map(h => h.text)).toEqual(titles);
    expect(headingIds(titles)).toEqual(['同名', '同名-1', '同名-2', '无标题', '同名-3']);
    expect(headings.filter(h => h.nested).map(h => h.line)).toEqual([2, 8]);
  });

  it.each(['', '\n', '\n\n', '\n \t\n'])('preserves separators and EOF %j in both directions', suffix => {
    const intro = '---\ntitle: 示例\n# 元数据\n---\n\n引言\n\n# 父\n父的正文\n\n';
    const first = '## 重名\n\n- 甲\n- 乙\n\n#### 子\n~~~md\n## 代码\n~~~\n\n行末  ';
    const gap = '\n \t\n\n';
    const second = '## 重名\n\n| 一 | 二 |\n| --- | --- |\n| 1 | 2 |\n\n### 子二\n\n正文';
    const original = intro + first + gap + second + suffix;
    const { editor, source, exec } = sourceEditor(original);
    const richDoc = editor.state.doc;
    const onInput = vi.fn();
    source.addEventListener('input', onInput);
    expect(moveOutlineSection(editor, source, 1, 3, 'after')).toBe(3);
    expect(source.value).toBe(intro + second + gap + first + suffix);
    expect(source.selectionStart).toBe(source.value.lastIndexOf('重名'));
    expect(source.selectionEnd).toBe(source.selectionStart);
    expect(exec).toHaveBeenCalledExactlyOnceWith('insertText', false, second + gap + first);
    expect(onInput).toHaveBeenCalledOnce();
    expect(moveOutlineSection(editor, source, 3, 1, 'before')).toBe(1);
    expect(source.value).toBe(original);
    expect(source.selectionStart).toBe(original.indexOf('重名'));
    expect(editor.state.doc).toBe(richDoc);
  });

  it('rotates across siblings without interpreting protected content as headings', () => {
    const first = '# 一\n\n<!--\n# 注释\n-->\n\n## 子';
    const second = '# 二\n\n<details>\n# 折叠\n</details>\n\n$$\n# 数学\n$$';
    const third = '# 三\n\n[^1]: 脚注\n  # 续行';
    const fourth = '# 四\n尾';
    const { editor, source } = sourceEditor([first, second, third, fourth].join('\n'));
    expect(moveOutlineSection(editor, source, 0, 4, 'before')).toBe(2);
    expect(source.value).toBe([second, third, first, fourth].join('\n'));
    expect(moveOutlineSection(editor, source, 4, 0, 'after')).toBe(1);
    expect(source.value).toBe([second, fourth, third, first].join('\n'));
  });

  it('keeps list continuations attached, including same-level nested headings', () => {
    const first = '# 甲\n\n- 条目\n  # 内嵌\n  附文\n\n> # 引用';
    const second = '  # 乙 ###\n\n尾';
    const { editor, source, exec } = sourceEditor(first + '\n\n' + second);
    expect(moveOutlineSection(editor, source, 1, 0, 'before')).toBeNull();
    expect(moveOutlineSection(editor, source, 0, 1, 'after')).toBeNull();
    expect(moveOutlineSection(editor, source, 2, 0, 'before')).toBeNull();
    expect(exec).not.toHaveBeenCalled();
    expect(moveOutlineSection(editor, source, 3, 0, 'before')).toBe(0);
    expect(source.value).toBe(second + '\n\n' + first);
    expect(source.selectionStart).toBe(second.indexOf('乙'));
  });

  it('rejects moves that would absorb a different heading into a list', () => {
    const text = '# 一\n\n- 条目\n\n# 二\n\n  # 三';
    const { editor, source, exec } = sourceEditor(text);
    expect(moveOutlineSection(editor, source, 1, 0, 'before')).toBeNull();
    expect(source.value).toBe(text);
    expect(exec).not.toHaveBeenCalled();
  });

  it('refuses unsafe boundaries, failed native edits and no-ops without changing selection', () => {
    const original = '# 甲\n# 乙';
    const { editor, source, exec } = sourceEditor(original + '\n~~~\n# 藏');
    expect(moveOutlineSection(editor, source, 0, 1, 'after')).toBeNull();
    source.value = original;
    source.setSelectionRange(1, 2);
    expect(moveOutlineSection(editor, source, 0, 1, 'before')).toBeNull();
    source.readOnly = true;
    expect(moveOutlineSection(editor, source, 0, 1, 'after')).toBeNull();
    source.readOnly = false;
    expect(exec).not.toHaveBeenCalled();
    exec.mockReturnValueOnce(false);
    expect(moveOutlineSection(editor, source, 0, 1, 'after')).toBeNull();
    expect(source.value).toBe(original);
    expect([source.selectionStart, source.selectionEnd]).toEqual([1, 2]);
  });
});

describe('rich chapter moves', () => {
  it('moves a whole subtree in one undo group, isolated from typing on either side', () => {
    const intro = '引言\n\n# 上级\n\n父的正文';
    const first = '## 重名\n\n- **甲**\n- 乙\n\n#### 子\n\n<!-- 原样 -->';
    const second = '## 重名\n\n| 名称 | 数量 |\n| --- | ---: |\n| 甲 | 2 |\n\n### 子二\n\n#### 孙';
    const tail = '# 下一章\n\n尾';
    const editor = mount([intro, first, second, tail].join('\n\n'));
    editor.commands.insertContentAt(1, '前');
    const before = editor.state.doc;
    const updates = vi.fn();
    editor.on('update', updates);
    expect(moveOutlineSection(editor, null, 1, 3, 'after')).toBe(4);
    expect(updates).toHaveBeenCalledOnce();
    expect(updates.mock.calls[0][0].transaction.steps).toHaveLength(1);
    const after = editor.state.doc;
    const expected = mount(['前' + intro, second, first, tail].join('\n\n'));
    expect(after.toJSON()).toEqual(expected.getJSON());
    expect(editor.state.selection.$head.parent).toBe(before.child(3));
    expect(editor.state.selection.$head.parentOffset).toBe(0);
    editor.commands.insertContent('后');
    editor.commands.undo();
    expect(editor.state.doc.eq(after)).toBe(true);
    editor.commands.undo();
    expect(editor.state.doc.eq(before)).toBe(true);
    editor.commands.redo();
    expect(editor.state.doc.eq(after)).toBe(true);
  });

  it('counts nested outline entries without cutting through lists or quotes', () => {
    const first = '# 甲\n\n> # 引用\n>\n> 正文\n\n- 条目\n\n  # 内嵌';
    const editor = mount(first + '\n\n# 乙\n\n尾');
    const before = editor.state.doc;
    expect(moveOutlineSection(editor, null, 1, 0, 'before')).toBeNull();
    expect(moveOutlineSection(editor, null, 0, 2, 'after')).toBeNull();
    expect(editor.state.doc).toBe(before);
    expect(editor.can().undo()).toBe(false);
    expect(moveOutlineSection(editor, null, 0, 3, 'after')).toBe(1);
    expect(editor.state.doc.children.slice(2, 5)).toEqual(before.children.slice(0, 3));
    expect(editor.state.selection.$head.parent.textContent).toBe('甲');
    editor.commands.undo();
    expect(editor.state.doc.eq(before)).toBe(true);
  });

  it('avoids accumulating empty paragraphs when moving heading-only chapters', () => {
    const editor = mount('# 一\n\n# 二\n\n# 三');
    const original = editor.state.doc;
    expect(moveOutlineSection(editor, null, 2, 0, 'after')).toBe(1);
    expect(normalizeMarkdown(editor.getMarkdown())).toBe('# 一\n\n# 三\n\n# 二\n');
    expect(moveOutlineSection(editor, null, 1, 2, 'after')).toBe(2);
    expect(editor.state.doc.eq(original)).toBe(true);
  });

  it('does not create history for identical sections or cross-parent drops', () => {
    const editor = mount('# 一\n\n## 重名\n\n## 重名\n\n# 二\n\n## 重名');
    const before = editor.state;
    expect(moveOutlineSection(editor, null, 1, 2, 'after')).toBeNull();
    expect(moveOutlineSection(editor, null, 4, 1, 'before')).toBeNull();
    expect(editor.state).toBe(before);
    expect(editor.can().undo()).toBe(false);
  });
});

describe('outline section actions', () => {
  const intro = '引言\n\n# 重名\n\n前文\n\n';
  const chapter = '# 重名\n\n**正文**\n\n### 子\n\n<!-- 原样 -->';
  const tail = '# 尾\n\n后文';
  const text = intro + chapter + '\n\n' + tail;
  const headings = extractSourceHeadings(text);

  it('copies the selected rich subtree and deletes it as one undo group', () => {
    const editor = mount(text);
    const original = editor.state.doc;
    const section = outlineSection(editor, null, headings, 1)!;
    expect(section.markdown()).toBe(chapter);
    expect(section.remove()).toBe(true);
    expect(normalizeMarkdown(editor.getMarkdown())).toBe(intro + tail + '\n');
    expect(section.remove()).toBe(false);
    editor.commands.undo();
    expect(editor.state.doc.eq(original)).toBe(true);
  });

  it('deletes the only rich section with a valid caret and supports undo', () => {
    const editor = mount('# 唯一');
    const section = outlineSection(editor, null, [{ level: 1, text: '唯一' }], 0)!;
    expect(section.markdown()).toBe('# 唯一');
    expect(section.remove()).toBe(true);
    expect(editor.isEmpty).toBe(true);
    expect(editor.state.selection.$head.parent.isTextblock).toBe(true);
    editor.commands.undo();
    expect(editor.state.doc.firstChild?.textContent).toBe('唯一');
  });

  it('copies exact source with hard breaks and removes just one range through insertText', () => {
    const raw = text.replace('**正文**', '**正文**  \n换行').replace('-->', '-->  ');
    const { editor, source, exec } = sourceEditor(raw);
    const section = outlineSection(editor, source, headings, 1)!;
    expect(section.markdown()).toBe(raw.slice(intro.length, raw.indexOf('\n\n' + tail)));
    expect(section.remove()).toBe(true);
    expect(source.value).toBe(intro + tail);
    expect(exec).toHaveBeenCalledExactlyOnceWith('insertText', false, '');
    expect(section.remove()).toBe(false);
  });

  it('refuses stale rendered headings, stale body offsets and non-undoable edits', () => {
    const { editor, source, exec } = sourceEditor(text);
    expect(outlineSection(editor, source, headings.slice(1), 0)).toBeNull();
    const section = outlineSection(editor, source, headings, 1)!;
    source.value = '更新' + text;
    expect(section.remove()).toBe(false);
    expect(section.markdown()).toBeNull();
    source.readOnly = true;
    const fresh = outlineSection(editor, source, headings, 1)!;
    expect(fresh.remove()).toBe(false);
    expect(exec).not.toHaveBeenCalled();
    source.readOnly = false;
    exec.mockReturnValueOnce(false);
    expect(fresh.remove()).toBe(false);
    expect(source.value).toBe('更新' + text);

    const rich = mount(text);
    const old = outlineSection(rich, null, headings, 1)!;
    rich.commands.insertContentAt(1, '编辑');
    expect(old.remove()).toBe(false);
    expect(old.markdown()).toBeNull();
  });

  it('never cuts a container heading or changes the nesting of the next heading', () => {
    const raw = '# 父\n\n- 项目\n  # 内嵌\n\n# 中\n\n  # 尾';
    const { editor, source, exec } = sourceEditor(raw);
    const outline = extractSourceHeadings(raw);
    const nested = outlineSection(editor, source, outline, 1)!;
    expect(nested.markdown()).toBeNull();
    expect(nested.remove()).toBe(false);
    expect(outlineSection(editor, source, outline, 2)!.remove()).toBe(false);
    expect(exec).not.toHaveBeenCalled();
    const rich = mount('# 父\n\n> # 内嵌');
    const entries = [outline[0], { ...outline[1], nested: true }];
    expect(outlineSection(rich, null, entries, 1)!.remove()).toBe(false);
    expect(outlineSection(rich, null, entries, 0)!.markdown()).toContain('> # 内嵌');
  });
});
