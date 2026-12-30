import { Editor } from '@tiptap/core';
import { CellSelection, selectedRect, TableMap, isInTable } from '@tiptap/pm/tables';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditorExtensions, settleTrailingNode } from '../src/editor/extensions';
import { insertMarkdownFromClipboard, insertPlainText } from '../src/editor/paste';
import { canRunTableAction, runTableAction } from '../src/editor/table-actions';
import { isCodeWrapped, selectedCodeBlock, setCodeLanguage, toggleCodeWrap } from '../src/editor/code-block-actions';

const editors: Editor[] = [];
function makeEditor(markdown = '') {
  const element = document.createElement('div');
  document.body.append(element);
  const editor = new Editor({ element, extensions: createEditorExtensions(), content: markdown, contentType: 'markdown' });
  editors.push(editor);
  settleTrailingNode(editor);
  return editor;
}

afterEach(() => {
  for (const editor of editors.splice(0)) {
    const element = editor.view.dom.parentElement;
    editor.destroy();
    element?.remove();
  }
});

const sample = '| 名称 | 单价 |\n| :--- | ---: |\n| **苹果** | 18 |\n| 梨 | 9 |';
function selectCell(editor: Editor, row: number, col: number) {
  const table = editor.state.doc.firstChild!;
  editor.commands.setTextSelection(1 + TableMap.get(table).positionAt(row, col, table) + 2);
}

function cells(editor: Editor) {
  return editor.state.doc.firstChild!.children.map(row => row.children.map(cell => cell.textContent));
}

describe('explicit plain text paste', () => {
  it('keeps literal marks, HTML, URLs, blank lines and tabs inside the surrounding text', () => {
    const editor = makeEditor('前后');
    editor.commands.setTextSelection(2);
    const before = editor.state.doc;
    insertPlainText(editor, '# 标题\r\n\r\n**原样**\t<b>文字</b>\nhttps://example.org ');
    const blocks = editor.state.doc.children;
    expect(blocks.map(block => block.textContent)).toEqual(['前# 标题', '', '**原样**\t<b>文字</b>', 'https://example.org 后']);
    expect(blocks.every(block => block.type.name === 'paragraph' && block.children.every(node => !node.marks.length))).toBe(true);
    expect(editor.commands.undo()).toBe(true);
    expect(editor.state.doc.eq(before)).toBe(true);
  });

  it('replaces a selection without inheriting marks or converting TSV into a table', () => {
    const editor = makeEditor('**替换**');
    editor.commands.setTextSelection({ from: 1, to: 3 });
    insertPlainText(editor, '项目\t数量');
    expect(editor.state.doc.firstChild!.firstChild!.marks).toEqual([]);
    expect(editor.state.doc.firstChild!.textContent).toBe('项目\t数量');
  });

  it('keeps literal headings and list markers as paragraphs on reopening the saved Markdown', () => {
    const editor = makeEditor();
    insertPlainText(editor, '# 题目\n- 列表\n+ 附录\n1. 数字\n9.\n---\n**强调**');
    const reopened = makeEditor(editor.getMarkdown());
    expect(reopened.getJSON()).toEqual(editor.getJSON());
  });

  it('keeps pasted brackets, formula delimiters, links and indentation literal across a save', () => {
    const editor = makeEditor();
    insertPlainText(editor, [
      '[TOC]', '[链接](https://example.org)', '价格 $5 和 $10', '公式 $x$',
      '$$', 'a + b', '$$', '    四个空格', '\t制表符',
    ].join('\n'));
    const saved = editor.getMarkdown();
    const reopened = makeEditor(saved);
    expect(reopened.getJSON()).toEqual(editor.getJSON());
    expect(saved).toContain('价格 $5 和 $10');
    expect(reopened.getMarkdown()).toBe(saved);
  });
});

describe('Markdown clipboard', () => {
  it.each([
    '| 需求|人|\n|---|---|\n|A|B|<Static>|',
    '- 普通\n- [ ] <T>\n      |A|B|\n      |---|---|\n      |1|2|丢失|',
    '**正文** [](notes.md)',
  ])('keeps all text if converting %s would lose content', raw => {
    const editor = makeEditor();
    const before = editor.state.doc;
    expect(insertMarkdownFromClipboard(editor, raw)).toBe(true);
    const reopened = makeEditor(editor.getMarkdown());
    expect(reopened.state.doc.children.map(node => node.textContent).join('\n')).toBe(raw);
    expect(editor.commands.undo()).toBe(true);
    expect(editor.state.doc.eq(before)).toBe(true);
  });

  it('converts a linked image and keeps its outer link across a save', () => {
    const raw = '[![许可](badge.png)](LICENSE)';
    const editor = makeEditor();
    expect(insertMarkdownFromClipboard(editor, raw)).toBe(true);
    const images: string[][] = [];
    editor.state.doc.descendants(node => {
      if (node.type.name === 'image') images.push(node.marks.map(mark => mark.type.name));
    });
    expect(images).toEqual([['link']]);
    expect(editor.getMarkdown().trim()).toBe(raw);
    const reopened = makeEditor(editor.getMarkdown());
    expect(reopened.state.doc.toJSON()).toEqual(editor.state.doc.toJSON());
  });

  it('still converts tables with a code pipe and an identifier', () => {
    const editor = makeEditor();
    expect(insertMarkdownFromClipboard(editor, '| 需求|人|\n|---|---|\n|`a|b`|<Static>|')).toBe(true);
    expect(cells(editor)).toEqual([['需求', '人'], ['a|b', '<Static>']]);
    expect(editor.getMarkdown()).toContain('<Static>');
  });

  it('retains the distinct spellings of copied placeholders and escaped text', () => {
    const raw = 'List<T> 和 &lt;T&gt;';
    const editor = makeEditor(raw);
    const end = editor.state.doc.firstChild!.content.size + 1;
    editor.commands.setTextSelection({ from: 1, to: end });
    const clip = editor.view.serializeForClipboard(editor.state.selection.content());
    editor.commands.setTextSelection(end);
    expect(editor.view.pasteHTML(clip.dom.innerHTML)).toBe(true);
    expect(editor.getMarkdown().trim()).toBe(raw + raw);
  });
});

describe('TSV clipboard', () => {
  it('pastes a rectangular range as literal text, keeps empty cells and undoes only the paste', () => {
    const editor = makeEditor();
    editor.commands.insertContent('之前');
    const before = editor.state.doc;
    expect(insertMarkdownFromClipboard(editor, '名称\t数量\t备注\r\nA|B\t3\t\r\n**原样**\t\t<标签>\r\n')).toBe(true);
    const table = editor.state.doc.child(1);
    expect(table.child(0).children.map(cell => cell.type.name)).toEqual(Array(3).fill('tableHeader'));
    expect(table.child(1).children.map(cell => cell.textContent)).toEqual(['A|B', '3', '']);
    expect(table.child(2).child(0).firstChild!.firstChild!.marks).toEqual([]);
    const after = editor.state.doc;
    expect(makeEditor(editor.getMarkdown()).state.doc.child(1).toJSON()).toEqual(table.toJSON());
    expect(editor.commands.undo()).toBe(true);
    expect(editor.state.doc.eq(before)).toBe(true);
    expect(editor.commands.redo()).toBe(true);
    expect(editor.state.doc.eq(after)).toBe(true);
  });

  it('fills and expands a table from the current cell, preserving headers, marks and alignment', () => {
    const editor = makeEditor(sample);
    selectCell(editor, 2, 1);
    const before = editor.state.doc;
    expect(insertMarkdownFromClipboard(editor, '6\t青梨\n4\t红梨')).toBe(true);
    expect(cells(editor)).toEqual([['名称', '单价', ''], ['苹果', '18', ''], ['梨', '6', '青梨'], ['', '4', '红梨']]);
    const table = editor.state.doc.firstChild!;
    expect(table.firstChild!.lastChild!.type.name).toBe('tableHeader');
    expect(table.lastChild!.child(1).attrs.align).toBe('right');
    expect(editor.getMarkdown()).toContain('**苹果**');
    expect(makeEditor(editor.getMarkdown()).state.doc.firstChild!.toJSON()).toEqual(table.toJSON());
    expect(editor.state.selection).toBeInstanceOf(CellSelection);
    editor.commands.undo();
    expect(editor.state.doc.eq(before)).toBe(true);
    expect(selectedRect(editor.state)).toMatchObject({ top: 2, left: 1 });
  });

  it('overwrites from the top left of a backwards range without nesting a table', () => {
    const editor = makeEditor(sample);
    const map = TableMap.get(editor.state.doc.firstChild!);
    editor.commands.setCellSelection({ anchorCell: map.map[3] + 1, headCell: map.map[0] + 1 });
    expect(insertMarkdownFromClipboard(editor, '品种\t价格')).toBe(true);
    expect(cells(editor)[0]).toEqual(['品种', '价格']);
    expect(cells(editor)[1]).toEqual(['苹果', '18']);
    expect(editor.state.doc.firstChild!.firstChild!.firstChild!.type.name).toBe('tableHeader');
    selectCell(editor, 1, 0);
    expect(insertMarkdownFromClipboard(editor, '\t10')).toBe(true);
    expect(cells(editor)[1]).toEqual(['', '10']);
  });

  it('keeps ordinary prose and tab indentation on the existing paste path', () => {
    const editor = makeEditor();
    for (const value of ['a b\nc d', 'a\tb\nc', '\tif a\n\tthen b', '\t']) {
      expect(insertMarkdownFromClipboard(editor, value)).toBe(false);
    }
    expect(insertMarkdownFromClipboard(editor, '**加粗**')).toBe(true);
    expect(editor.getMarkdown()).toContain('**加粗**');
  });
});

describe('Markdown table operations', () => {
  it('moves rows across the header boundary and columns with their alignment, following the caret', () => {
    const editor = makeEditor(sample);
    selectCell(editor, 1, 0);
    const before = editor.state.doc;
    runTableAction(editor, 'moveRowUp');
    expect(cells(editor)[0]).toEqual(['苹果', '18']);
    expect(editor.state.doc.firstChild!.firstChild!.firstChild!.type.name).toBe('tableHeader');
    expect(canRunTableAction('moveRowUp', selectedRect(editor.state))).toBe(false);
    runTableAction(editor, 'moveColumnRight');
    expect(cells(editor)).toEqual([['18', '苹果'], ['单价', '名称'], ['9', '梨']]);
    expect(editor.state.selection.$head.parent.textContent).toBe('苹果');
    expect(editor.state.doc.firstChild!.firstChild!.firstChild!.attrs.align).toBe('right');
    expect(makeEditor(editor.getMarkdown()).getJSON()).toEqual(editor.getJSON());
    editor.commands.insertContent('红');
    editor.commands.undo();
    expect(cells(editor)[0]).toEqual(['18', '苹果']);
    editor.commands.undo();
    expect(cells(editor)[0]).toEqual(['苹果', '18']);
    editor.commands.undo();
    expect(editor.state.doc.eq(before)).toBe(true);
  });

  it('aligns full columns across a cell selection and carries alignment into inserted rows', () => {
    const editor = makeEditor(sample);
    const before = editor.state.doc;
    const map = TableMap.get(before.firstChild!);
    editor.commands.setCellSelection({ anchorCell: 1 + map.map[2], headCell: 1 + map.map[3] });
    expect(canRunTableAction('moveColumnRight', selectedRect(editor.state))).toBe(false);
    runTableAction(editor, 'alignCenter');
    expect(editor.getMarkdown()).toMatch(/\| :-+: \| :-+: \|/);
    expect(isInTable(editor.state)).toBe(true);
    runTableAction(editor, 'addRowAfter');
    const table = editor.state.doc.firstChild!;
    expect(table.childCount).toBe(4);
    for (const row of table.children) expect(row.children.map(cell => cell.attrs.align)).toEqual(['center', 'center']);
    editor.commands.undo();
    editor.commands.undo();
    expect(editor.state.doc.eq(before)).toBe(true);
  });
});

describe('code block tools', () => {
  it('keeps view-only wrapping through edits and a language change, preserving code and undo', () => {
    const editor = makeEditor('段落\n\n```js\nconst a = 1;  \n\n// 尾\n```\n\n```text\nother\n```');
    const start = editor.state.doc.child(0).nodeSize;
    editor.commands.setTextSelection(start + 2);
    const before = editor.getMarkdown();
    toggleCodeWrap(editor);
    expect(editor.getMarkdown()).toBe(before);
    expect(editor.can().undo()).toBe(false);
    expect(editor.view.dom.querySelectorAll('pre.code-block--wrap')).toHaveLength(1);
    const container = editor.view.dom.parentElement!;
    editor.unmount();
    editor.mount(container);
    expect(editor.view.dom.querySelectorAll('pre.code-block--wrap')).toHaveLength(1);
    setCodeLanguage(editor, 'mermaid');
    expect(editor.view.dom.querySelector('.mermaid-preview')).toBeTruthy();
    expect(editor.getMarkdown()).toBe(before.replace('```js', '```mermaid'));
    expect(isCodeWrapped(editor.state, start)).toBe(true);
    editor.commands.undo();
    expect(editor.view.dom.querySelector('.mermaid-preview')).toBeNull();
    expect(editor.getMarkdown()).toBe(before);
    editor.view.dispatch(editor.state.tr.insertText('前', 1));
    expect(isCodeWrapped(editor.state, start + 1)).toBe(true);
    expect(selectedCodeBlock(editor.state)?.node.textContent).toBe('const a = 1;  \n\n// 尾');
    setCodeLanguage(editor, '');
    expect(editor.getMarkdown()).toContain('```\nconst a');
    toggleCodeWrap(editor);
    expect(isCodeWrapped(editor.state, start + 1)).toBe(false);
  });

  it('pastes Markdown-like TSV literally inside a code block', () => {
    const editor = makeEditor('```ts\n\n```');
    editor.commands.setTextSelection(1);
    const text = '**literal**\tB\r\n1\t2';
    expect(insertMarkdownFromClipboard(editor, text)).toBe(true);
    expect(editor.state.doc.firstChild!.textContent).toBe(text.replace('\r\n', '\n'));
    expect(editor.state.doc.firstChild!.attrs.language).toBe('ts');
    editor.commands.insertContent('end');
    editor.commands.undo();
    expect(editor.state.doc.firstChild!.textContent).toBe(text.replace('\r\n', '\n'));
    editor.commands.undo();
    expect(editor.state.doc.firstChild!.textContent).toBe('');
  });
});
