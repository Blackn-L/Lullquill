import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { createEditorExtensions, settleTrailingNode } from '../src/editor/extensions';
import { normalizeMarkdown } from '../src/lib/markdown';
import { placeCaretInParagraph, pressEnter, typeText } from './helpers/tiptap-input';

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
    autofocus: false,
  });
  settleTrailingNode(editor);
  editors.push(editor);
  elements.push(element);
  return editor;
}

afterEach(() => {
  while (editors.length) {
    editors.pop()?.destroy();
  }
  while (elements.length) {
    elements.pop()?.remove();
  }
});

function childTypes(node: ProseMirrorNode): string[] {
  const names: string[] = [];
  node.forEach(child => names.push(child.type.name));
  return names;
}

interface ItemView {
  type: string;
  text: string;
  checked: boolean | null;
  children: string[];
}

function itemsOf(list: ProseMirrorNode): ItemView[] {
  const items: ItemView[] = [];
  list.forEach(item => {
    items.push({
      type: item.type.name,
      text: item.firstChild?.textContent ?? '',
      checked: item.type.name === 'taskItem' ? Boolean(item.attrs.checked) : null,
      children: childTypes(item),
    });
  });
  return items;
}

function markdownOf(editor: Editor): string {
  return normalizeMarkdown(editor.getMarkdown());
}

describe('task marker input rule on ordinary lists', () => {
  it('converts only the newly typed item after exiting a bullet list; old items stay ordinary and Enter continues the task list', () => {
    const editor = makeEditor('');
    editor.commands.focus();
    typeText(editor, '- ');
    typeText(editor, 'one');
    pressEnter(editor);
    typeText(editor, 'two');
    pressEnter(editor);
    pressEnter(editor); // leave the list: caret is in the following paragraph

    typeText(editor, '- '); // TipTap joins this new bullet with the adjacent list
    typeText(editor, '[ ] ');
    typeText(editor, '待办');

    expect(childTypes(editor.state.doc)).toEqual(['bulletList', 'taskList', 'paragraph']);
    const before = editor.state.doc.child(0);
    const taskList = editor.state.doc.child(1);
    expect(itemsOf(before)).toEqual([
      { type: 'listItem', text: 'one', checked: null, children: ['paragraph'] },
      { type: 'listItem', text: 'two', checked: null, children: ['paragraph'] },
    ]);
    expect(itemsOf(taskList)).toEqual([
      { type: 'taskItem', text: '待办', checked: false, children: ['paragraph'] },
    ]);
    // Caret is inside the converted task item's paragraph, not the old list.
    expect(editor.state.selection.$from.parent.type.name).toBe('paragraph');
    expect(editor.state.selection.$from.parent.textContent).toBe('待办');
    expect(editor.state.selection.$from.parentOffset).toBe(2);
    expect(markdownOf(editor)).toBe('- one\n- two\n\n- [ ] 待办\n');

    // The DOM reflects two separate lists and only one checkbox.
    const dom = editor.view.dom;
    expect(Array.from(dom.querySelectorAll('ul:not([data-type]) > li')).map(li => li.textContent)).toEqual(['one', 'two']);
    expect(dom.querySelectorAll('ul[data-type="taskList"] > li').length).toBe(1);
    expect(dom.querySelectorAll('ul[data-type="taskList"] input[type="checkbox"]').length).toBe(1);

    // Enter keeps producing task items in the converted list only.
    pressEnter(editor);
    typeText(editor, '第二项');
    expect(childTypes(editor.state.doc)).toEqual(['bulletList', 'taskList', 'paragraph']);
    expect(itemsOf(editor.state.doc.child(0)).map(item => item.text)).toEqual(['one', 'two']);
    expect(itemsOf(editor.state.doc.child(1))).toEqual([
      { type: 'taskItem', text: '待办', checked: false, children: ['paragraph'] },
      { type: 'taskItem', text: '第二项', checked: false, children: ['paragraph'] },
    ]);
    expect(markdownOf(editor)).toBe('- one\n- two\n\n- [ ] 待办\n- [ ] 第二项\n');

    // `[x] ` inside the new task item toggles only that item and removes the marker.
    placeCaretInParagraph(editor, '第二项');
    typeText(editor, '[x] ');
    expect(itemsOf(editor.state.doc.child(1)).map(item => item.checked)).toEqual([false, true]);
    expect(itemsOf(editor.state.doc.child(1)).map(item => item.text)).toEqual(['待办', '第二项']);
    expect(markdownOf(editor)).toBe('- one\n- two\n\n- [ ] 待办\n- [x] 第二项\n');

    // The serialized GFM reparses into the same two lists with no extra old-item checkboxes.
    const serialized = markdownOf(editor);
    const reparsed = makeEditor(serialized);
    expect(childTypes(reparsed.state.doc)).toEqual(['bulletList', 'taskList', 'paragraph']);
    expect(itemsOf(reparsed.state.doc.child(0))).toEqual(itemsOf(editor.state.doc.child(0)));
    expect(itemsOf(reparsed.state.doc.child(1))).toEqual(itemsOf(editor.state.doc.child(1)));
    expect(markdownOf(reparsed)).toBe(serialized);
  });

  it('converts only the current item in the middle of a bullet list, preserving siblings and nested children on both sides', () => {
    const editor = makeEditor('- alpha\n  - alpha child\n- beta\n  - beta child\n- gamma\n  - gamma child\n');
    placeCaretInParagraph(editor, 'beta');
    typeText(editor, '[x] ');

    expect(childTypes(editor.state.doc)).toEqual(['bulletList', 'taskList', 'bulletList', 'paragraph']);
    const [beforeList, taskList, afterList] = [editor.state.doc.child(0), editor.state.doc.child(1), editor.state.doc.child(2)];
    expect(beforeList.type.name).toBe('bulletList');
    expect(itemsOf(beforeList)).toEqual([
      { type: 'listItem', text: 'alpha', checked: null, children: ['paragraph', 'bulletList'] },
    ]);
    expect(itemsOf(beforeList.child(0).child(1)).map(item => item.text)).toEqual(['alpha child']);
    expect(taskList.type.name).toBe('taskList');
    expect(itemsOf(taskList)).toEqual([
      { type: 'taskItem', text: 'beta', checked: true, children: ['paragraph', 'bulletList'] },
    ]);
    expect(itemsOf(taskList.child(0).child(1))).toEqual([
      { type: 'listItem', text: 'beta child', checked: null, children: ['paragraph'] },
    ]);
    expect(afterList.type.name).toBe('bulletList');
    expect(itemsOf(afterList)).toEqual([
      { type: 'listItem', text: 'gamma', checked: null, children: ['paragraph', 'bulletList'] },
    ]);
    expect(itemsOf(afterList.child(0).child(1)).map(item => item.text)).toEqual(['gamma child']);

    // Caret starts in the converted task item paragraph.
    const { $from } = editor.state.selection;
    expect($from.parent.type.name).toBe('paragraph');
    expect($from.parent.textContent).toBe('beta');
    expect($from.parentOffset).toBe(0);
    expect($from.node($from.depth - 1).type.name).toBe('taskItem');
    expect($from.node($from.depth - 2).type.name).toBe('taskList');

    const serialized = markdownOf(editor);
    expect(serialized).toBe('- alpha\n  - alpha child\n\n- [x] beta\n  - beta child\n\n- gamma\n  - gamma child\n');

    const reparsed = makeEditor(serialized);
    expect(childTypes(reparsed.state.doc)).toEqual(['bulletList', 'taskList', 'bulletList', 'paragraph']);
    expect(itemsOf(reparsed.state.doc.child(0))).toEqual(itemsOf(beforeList));
    expect(itemsOf(reparsed.state.doc.child(1))).toEqual(itemsOf(taskList));
    expect(itemsOf(reparsed.state.doc.child(2))).toEqual(itemsOf(afterList));
    expect(markdownOf(reparsed)).toBe(serialized);
  });

  it('splits an ordered list around the current item and keeps numbering for following siblings', () => {
    const editor = makeEditor('1. first\n2. second\n3. third\n4. fourth\n');
    placeCaretInParagraph(editor, 'second');
    typeText(editor, '[x] ');

    expect(childTypes(editor.state.doc)).toEqual(['orderedList', 'taskList', 'orderedList', 'paragraph']);
    const beforeList = editor.state.doc.child(0);
    const taskList = editor.state.doc.child(1);
    const afterList = editor.state.doc.child(2);
    expect(beforeList.attrs.start).toBe(1);
    expect(itemsOf(beforeList).map(item => item.text)).toEqual(['first']);
    expect(itemsOf(taskList)).toEqual([
      { type: 'taskItem', text: 'second', checked: true, children: ['paragraph'] },
    ]);
    // Original item index 1 keeps the third item numbered 3, then 4.
    expect(afterList.attrs.start).toBe(3);
    expect(itemsOf(afterList)).toEqual([
      { type: 'listItem', text: 'third', checked: null, children: ['paragraph'] },
      { type: 'listItem', text: 'fourth', checked: null, children: ['paragraph'] },
    ]);

    const serialized = markdownOf(editor);
    expect(serialized).toBe('1. first\n\n- [x] second\n\n3. third\n4. fourth\n');
    const reparsed = makeEditor(serialized);
    expect(childTypes(reparsed.state.doc)).toEqual(['orderedList', 'taskList', 'orderedList', 'paragraph']);
    expect(reparsed.state.doc.child(2).attrs.start).toBe(3);
    expect(itemsOf(reparsed.state.doc.child(2)).map(item => item.text)).toEqual(['third', 'fourth']);
    expect(markdownOf(reparsed)).toBe(serialized);
  });

  it('preserves a custom ordered-list start for both split sides', () => {
    const editor = makeEditor('5. five\n6. six\n7. seven\n');
    placeCaretInParagraph(editor, 'six');
    typeText(editor, '[ ] ');

    expect(childTypes(editor.state.doc)).toEqual(['orderedList', 'taskList', 'orderedList', 'paragraph']);
    expect(editor.state.doc.child(0).attrs.start).toBe(5);
    expect(itemsOf(editor.state.doc.child(0)).map(item => item.text)).toEqual(['five']);
    expect(itemsOf(editor.state.doc.child(1))).toEqual([
      { type: 'taskItem', text: 'six', checked: false, children: ['paragraph'] },
    ]);
    expect(editor.state.doc.child(2).attrs.start).toBe(7);
    expect(itemsOf(editor.state.doc.child(2)).map(item => item.text)).toEqual(['seven']);
    expect(markdownOf(editor)).toBe('5. five\n\n- [ ] six\n\n7. seven\n');
  });

  it('converts only the current item of an ordinary list nested inside a task item, leaving the parent task and its siblings intact', () => {
    const editor = makeEditor('- [x] 父任务\n  - 子一\n  - 子二\n  - 子三\n');
    placeCaretInParagraph(editor, '子二');
    typeText(editor, '[ ] ');

    expect(childTypes(editor.state.doc)).toEqual(['taskList', 'paragraph']);
    const outerTaskList = editor.state.doc.child(0);
    expect(itemsOf(outerTaskList)).toEqual([
      {
        type: 'taskItem',
        text: '父任务',
        checked: true,
        children: ['paragraph', 'bulletList', 'taskList', 'bulletList'],
      },
    ]);
    const outerItem = outerTaskList.child(0);
    expect(outerItem.attrs.checked).toBe(true);
    expect(itemsOf(outerItem.child(1))).toEqual([
      { type: 'listItem', text: '子一', checked: null, children: ['paragraph'] },
    ]);
    expect(itemsOf(outerItem.child(2))).toEqual([
      { type: 'taskItem', text: '子二', checked: false, children: ['paragraph'] },
    ]);
    expect(itemsOf(outerItem.child(3))).toEqual([
      { type: 'listItem', text: '子三', checked: null, children: ['paragraph'] },
    ]);

    // Caret is inside the newly converted nested task item.
    let $from = editor.state.selection.$from;
    expect($from.parent.type.name).toBe('paragraph');
    expect($from.parent.textContent).toBe('子二');
    expect($from.node($from.depth - 1).type.name).toBe('taskItem');
    expect($from.node($from.depth - 2).type.name).toBe('taskList');
    expect($from.node($from.depth - 3).type.name).toBe('taskItem');
    expect($from.node($from.depth - 3).attrs.checked).toBe(true);

    const serialized = markdownOf(editor);
    expect(serialized).toBe('- [x] 父任务\n  - 子一\n  - [ ] 子二\n  - 子三\n');
    const reparsed = makeEditor(serialized);
    expect(childTypes(reparsed.state.doc)).toEqual(['taskList', 'paragraph']);
    expect(itemsOf(reparsed.state.doc.child(0))).toEqual(itemsOf(outerTaskList));
    expect(markdownOf(reparsed)).toBe(serialized);

    // `[x] ` in the nested task item toggles only that item; parent stays checked.
    typeText(editor, '[x] ');
    expect(editor.state.doc.child(0).child(0).attrs.checked).toBe(true);
    expect(itemsOf(editor.state.doc.child(0).child(0).child(2))).toEqual([
      { type: 'taskItem', text: '子二', checked: true, children: ['paragraph'] },
    ]);
    expect(itemsOf(editor.state.doc.child(0).child(0).child(1)).map(item => item.text)).toEqual(['子一']);
    expect(itemsOf(editor.state.doc.child(0).child(0).child(3)).map(item => item.text)).toEqual(['子三']);
    expect(markdownOf(editor)).toBe('- [x] 父任务\n  - 子一\n  - [x] 子二\n  - 子三\n');
    $from = editor.state.selection.$from;
    expect($from.parent.textContent).toBe('子二');
  });

  it('toggles only a task item nested inside an ordinary list item instead of rewriting the outer list', () => {
    const editor = makeEditor('- outer\n  - [ ] nested task\n  - [x] second task\n');
    placeCaretInParagraph(editor, 'nested task');
    typeText(editor, '[x] ');

    expect(childTypes(editor.state.doc)).toEqual(['bulletList', 'paragraph']);
    const outerList = editor.state.doc.child(0);
    expect(itemsOf(outerList)).toEqual([
      { type: 'listItem', text: 'outer', checked: null, children: ['paragraph', 'taskList'] },
    ]);
    const nestedTasks = outerList.child(0).child(1);
    expect(nestedTasks.type.name).toBe('taskList');
    expect(itemsOf(nestedTasks)).toEqual([
      { type: 'taskItem', text: 'nested task', checked: true, children: ['paragraph'] },
      { type: 'taskItem', text: 'second task', checked: true, children: ['paragraph'] },
    ]);
    expect(markdownOf(editor)).toBe('- outer\n  - [x] nested task\n  - [x] second task\n');
  });
});

describe('task marker input rule keeps existing creation and toggle shortcuts', () => {
  it('creates tasks from an empty paragraph with `- [ ] `, `[x] ` and `1. [x] `', () => {
    const unchecked = makeEditor('');
    unchecked.commands.focus();
    typeText(unchecked, '- [ ] ');
    typeText(unchecked, '待办一');
    pressEnter(unchecked);
    typeText(unchecked, '待办二');
    expect(childTypes(unchecked.state.doc)).toEqual(['taskList', 'paragraph']);
    expect(itemsOf(unchecked.state.doc.child(0))).toEqual([
      { type: 'taskItem', text: '待办一', checked: false, children: ['paragraph'] },
      { type: 'taskItem', text: '待办二', checked: false, children: ['paragraph'] },
    ]);
    expect(markdownOf(unchecked)).toBe('- [ ] 待办一\n- [ ] 待办二\n');

    const direct = makeEditor('');
    direct.commands.focus();
    typeText(direct, '[x] ');
    typeText(direct, '已办');
    expect(childTypes(direct.state.doc)).toEqual(['taskList', 'paragraph']);
    expect(itemsOf(direct.state.doc.child(0))).toEqual([
      { type: 'taskItem', text: '已办', checked: true, children: ['paragraph'] },
    ]);
    expect(markdownOf(direct)).toBe('- [x] 已办\n');

    const ordered = makeEditor('');
    ordered.commands.focus();
    typeText(ordered, '1. [x] ');
    typeText(ordered, '完成');
    expect(childTypes(ordered.state.doc)).toEqual(['taskList', 'paragraph']);
    expect(itemsOf(ordered.state.doc.child(0))).toEqual([
      { type: 'taskItem', text: '完成', checked: true, children: ['paragraph'] },
    ]);
    expect(markdownOf(ordered)).toBe('- [x] 完成\n');
  });

  it('toggles only the current item when `[ ] ` is typed inside an existing checked task item', () => {
    const editor = makeEditor('- [x] 已勾选\n- [ ] 未勾选\n');
    placeCaretInParagraph(editor, '已勾选');
    typeText(editor, '[ ] ');

    expect(childTypes(editor.state.doc)).toEqual(['taskList', 'paragraph']);
    expect(itemsOf(editor.state.doc.child(0))).toEqual([
      { type: 'taskItem', text: '已勾选', checked: false, children: ['paragraph'] },
      { type: 'taskItem', text: '未勾选', checked: false, children: ['paragraph'] },
    ]);
    expect(markdownOf(editor)).toBe('- [ ] 已勾选\n- [ ] 未勾选\n');
  });
});
