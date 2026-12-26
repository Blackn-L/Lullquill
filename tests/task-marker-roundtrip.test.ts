import { afterEach, describe, expect, it } from 'vitest';
import { Editor, type JSONContent } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { createEditorExtensions, settleTrailingNode, withTrailingParagraph } from '../src/editor/extensions';
import { normalizeMarkdown } from '../src/lib/markdown';
import { RevisionTracker } from '../src/lib/revision';
import { placeCaretInParagraph, pressEnter, typeText } from './helpers/tiptap-input';

const editors: Editor[] = [];
const elements: HTMLElement[] = [];

function mount(content: string | JSONContent, contentType: 'markdown' | 'json'): Editor {
  const element = document.createElement('div');
  document.body.appendChild(element);
  const editor = new Editor({
    element,
    extensions: createEditorExtensions(),
    content,
    contentType,
    autofocus: false,
  });
  settleTrailingNode(editor);
  editors.push(editor);
  elements.push(element);
  return editor;
}

function makeEditor(markdown: string): Editor {
  return mount(markdown, 'markdown');
}

afterEach(() => {
  while (editors.length) {
    editors.pop()?.destroy();
  }
  while (elements.length) {
    elements.pop()?.remove();
  }
});

function attrsKey(node: ProseMirrorNode): string {
  const entries = Object.entries(node.attrs).sort(([left], [right]) => left.localeCompare(right));
  return entries.length > 0 ? `{${entries.map(([key, value]) => `${key}=${JSON.stringify(value)}`).join(',')}}` : '';
}

/** Exact node type / attrs / text / marks tree for cross-editor comparison. */
function tree(node: ProseMirrorNode): string {
  if (node.isText) {
    const marks = node.marks.map(mark => `${mark.type.name}${attrsKey(mark as unknown as ProseMirrorNode)}`).join('+');
    return `${marks ? `[${marks}]` : ''}${JSON.stringify(node.text ?? '')}`;
  }
  const children: string[] = [];
  node.forEach(child => children.push(tree(child)));
  return `${node.type.name}${attrsKey(node)}(${children.join(', ')})`;
}

function docTree(editor: Editor): string {
  return tree(editor.state.doc);
}

function markdownOf(editor: Editor): string {
  return normalizeMarkdown(editor.getMarkdown());
}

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

/**
 * The review contract: serialize the live edit, parse it in a brand-new editor,
 * compare exact trees/attrs, then confirm both RevisionTracker baselines used by
 * the app (live saved doc and parsed Markdown) consider the round trip clean.
 */
function expectRoundTrip(editor: Editor): { serialized: string; fresh: Editor } {
  const serialized = markdownOf(editor);
  const fresh = makeEditor(serialized);
  expect(docTree(fresh), 'fresh editor parses the serialized Markdown into the live tree').toBe(docTree(editor));
  expect(markdownOf(fresh), 'a second serialization is byte-stable').toBe(serialized);

  const liveBaseline = new RevisionTracker();
  liveBaseline.markSaved(editor.state.doc);
  expect(liveBaseline.isDirty(fresh.state.doc), 'RevisionTracker: remounted doc is clean against the live baseline').toBe(false);

  const parsed = editor.markdown?.parse(serialized);
  expect(parsed, 'the Markdown manager parses the serialized document').toBeTruthy();
  const parsedBaseline = withTrailingParagraph(editor.schema.nodeFromJSON(parsed));
  const parsedTracker = new RevisionTracker();
  parsedTracker.markSaved(parsedBaseline);
  expect(parsedTracker.isDirty(editor.state.doc), 'live doc is clean against the parsed Markdown baseline').toBe(false);
  expect(parsedTracker.isDirty(fresh.state.doc), 'freshly parsed doc is clean against the parsed Markdown baseline').toBe(false);
  return { serialized, fresh };
}

function selectionAncestors(editor: Editor): string[] {
  const { $from } = editor.state.selection;
  const names: string[] = ['doc'];
  for (let depth = 1; depth <= $from.depth; depth += 1) {
    names.push($from.node(depth).type.name);
  }
  return names;
}

describe('F1: split ordered lists round-trip through Markdown', () => {
  it('round-trips a converted middle item in a nested decimal ordered list with start=3 intact', () => {
    const editor = makeEditor('1. parent\n   1. one\n   2. two\n   3. three\n2. next\n');
    placeCaretInParagraph(editor, 'two', 0);
    typeText(editor, '[x] ');

    const outer = editor.state.doc.child(0);
    expect(outer.type.name).toBe('orderedList');
    const parentItem = outer.child(0);
    expect(childTypes(parentItem)).toEqual(['paragraph', 'orderedList', 'taskList', 'orderedList']);
    expect(itemsOf(parentItem.child(1)).map(item => item.text)).toEqual(['one']);
    expect(itemsOf(parentItem.child(2))).toEqual([
      { type: 'taskItem', text: 'two', checked: true, children: ['paragraph'] },
    ]);
    const tail = parentItem.child(3);
    expect(tail.type.name).toBe('orderedList');
    expect(tail.attrs.start).toBe(3);
    expect(itemsOf(tail)).toEqual([
      { type: 'listItem', text: 'three', checked: null, children: ['paragraph'] },
    ]);
    expect(itemsOf(outer.child(1)).map(item => item.text)).toEqual(['next']);
    expect(selectionAncestors(editor).slice(-3)).toEqual(['taskList', 'taskItem', 'paragraph']);
    expect(editor.state.selection.$from.parent.textContent).toBe('two');

    const serialized = markdownOf(editor);
    expect(serialized).toBe('1. parent\n   1. one\n   - [x] two\n   3. three\n2. next\n');
    const { fresh } = expectRoundTrip(editor);

    // Continue the tail in the reopened document: numbering stays 3, then 4.
    placeCaretInParagraph(fresh, 'three', 'three'.length);
    pressEnter(fresh);
    typeText(fresh, 'four');
    const continued = markdownOf(fresh);
    expect(continued).toBe('1. parent\n   1. one\n   - [x] two\n   3. three\n   4. four\n2. next\n');
    const continuedTail = fresh.state.doc.child(0).child(0).child(3);
    expect(continuedTail.attrs.start).toBe(3);
    expect(itemsOf(continuedTail).map(item => item.text)).toEqual(['three', 'four']);
    const reopened = makeEditor(continued);
    expect(docTree(reopened)).toBe(docTree(fresh));
    expect(markdownOf(reopened)).toBe(continued);
  });

  it('round-trips converting the first or last item of the same nested decimal list', () => {
    const source = '1. parent\n   1. one\n   2. two\n   3. three\n2. next\n';

    const first = makeEditor(source);
    placeCaretInParagraph(first, 'one', 0);
    typeText(first, '[x] ');
    const firstParent = first.state.doc.child(0).child(0);
    expect(childTypes(firstParent)).toEqual(['paragraph', 'taskList', 'orderedList']);
    expect(itemsOf(firstParent.child(1))).toEqual([
      { type: 'taskItem', text: 'one', checked: true, children: ['paragraph'] },
    ]);
    expect(firstParent.child(2).attrs.start).toBe(2);
    expect(itemsOf(firstParent.child(2)).map(item => item.text)).toEqual(['two', 'three']);
    expect(markdownOf(first)).toBe('1. parent\n   - [x] one\n   2. two\n   3. three\n2. next\n');
    expectRoundTrip(first);

    const last = makeEditor(source);
    placeCaretInParagraph(last, 'three', 0);
    typeText(last, '[ ] ');
    const lastParent = last.state.doc.child(0).child(0);
    expect(childTypes(lastParent)).toEqual(['paragraph', 'orderedList', 'taskList']);
    expect(itemsOf(lastParent.child(1)).map(item => item.text)).toEqual(['one', 'two']);
    expect(itemsOf(lastParent.child(2))).toEqual([
      { type: 'taskItem', text: 'three', checked: false, children: ['paragraph'] },
    ]);
    expect(markdownOf(last)).toBe('1. parent\n   1. one\n   2. two\n   - [ ] three\n2. next\n');
    expectRoundTrip(last);
  });

  it('round-trips the alpha variant and continues with d. four instead of corrupting attrs to Roman 100', () => {
    const editor = makeEditor('- parent\n  a. one\n  b. two\n  c. three\n- next\n');
    placeCaretInParagraph(editor, 'two', 0);
    typeText(editor, '[x] ');

    const outer = editor.state.doc.child(0);
    expect(outer.type.name).toBe('bulletList');
    const parentItem = outer.child(0);
    expect(childTypes(parentItem)).toEqual(['paragraph', 'orderedList', 'taskList', 'orderedList']);
    expect(itemsOf(parentItem.child(1)).map(item => item.text)).toEqual(['one']);
    expect(parentItem.child(1).attrs.type).toBe('a');
    expect(itemsOf(parentItem.child(2))).toEqual([
      { type: 'taskItem', text: 'two', checked: true, children: ['paragraph'] },
    ]);
    const tail = parentItem.child(3);
    expect(tail.type.name).toBe('orderedList');
    expect(tail.attrs.start).toBe(3);
    expect(tail.attrs.type).toBe('a');
    expect(itemsOf(tail)).toEqual([
      { type: 'listItem', text: 'three', checked: null, children: ['paragraph'] },
    ]);
    expect(itemsOf(outer.child(1)).map(item => item.text)).toEqual(['next']);
    expect(markdownOf(editor)).toBe('- parent\n  a. one\n  - [x] two\n  c. three\n- next\n');

    const { fresh } = expectRoundTrip(editor);
    const reopenedTail = fresh.state.doc.child(0).child(0).child(3);
    expect(reopenedTail.attrs.start).toBe(3);
    expect(reopenedTail.attrs.type).toBe('a');

    placeCaretInParagraph(fresh, 'three', 'three'.length);
    pressEnter(fresh);
    typeText(fresh, 'four');
    const continued = markdownOf(fresh);
    expect(continued).toBe('- parent\n  a. one\n  - [x] two\n  c. three\n  d. four\n- next\n');
    expect(continued).not.toContain('ci.');
    const continuedTail = fresh.state.doc.child(0).child(0).child(3);
    expect(continuedTail.attrs.start).toBe(3);
    expect(continuedTail.attrs.type).toBe('a');
    expect(itemsOf(continuedTail).map(item => item.text)).toEqual(['three', 'four']);
    const reopened = makeEditor(continued);
    expect(docTree(reopened)).toBe(docTree(fresh));
    expect(markdownOf(reopened)).toBe(continued);
  });

  it('round-trips split ordered lists nested under bullet, task, custom-start and deeper parents', () => {
    const cases: Array<{ name: string; source: string; target: string; marker: string; expectTail?: { start: number; type?: string } }> = [
      {
        name: 'outer bullet > inner decimal ordered',
        source: '- parent\n  1. one\n  2. two\n  3. three\n- next\n',
        target: 'two',
        marker: '[x] ',
        expectTail: { start: 3 },
      },
      {
        name: 'outer task > inner decimal ordered',
        source: '- [x] parent\n  1. one\n  2. two\n  3. three\n',
        target: 'two',
        marker: '[x] ',
        expectTail: { start: 3 },
      },
      {
        name: 'outer task > inner alpha ordered',
        source: '- [x] parent\n  a. one\n  b. two\n  c. three\n',
        target: 'two',
        marker: '[x] ',
        expectTail: { start: 3, type: 'a' },
      },
      {
        name: 'custom-start outer decimal > inner alpha ordered',
        source: '5. parent\n   a. one\n   b. two\n   c. three\n6. next\n',
        target: 'two',
        marker: '[x] ',
        expectTail: { start: 3, type: 'a' },
      },
      {
        name: 'outer decimal ordered > inner bullet',
        source: '1. parent\n   - one\n   - two\n   - three\n2. next\n',
        target: 'two',
        marker: '[ ] ',
      },
      {
        name: 'outer task > inner bullet > inner decimal ordered',
        source: '- [x] parent\n  - child\n    1. one\n    2. two\n    3. three\n',
        target: 'two',
        marker: '[x] ',
        expectTail: { start: 3 },
      },
      {
        name: 'outer bullet > inner bullet > inner decimal ordered',
        source: '- parent\n  - child\n    1. one\n    2. two\n    3. three\n',
        target: 'two',
        marker: '[x] ',
        expectTail: { start: 3 },
      },
    ];

    for (const testCase of cases) {
      const editor = makeEditor(testCase.source);
      placeCaretInParagraph(editor, testCase.target, 0);
      typeText(editor, testCase.marker);
      const taskItems: Array<{ text: string; checked: boolean }> = [];
      editor.state.doc.descendants(node => {
        if (node.type.name === 'taskItem') {
          taskItems.push({ text: node.firstChild?.textContent ?? '', checked: Boolean(node.attrs.checked) });
        }
        return true;
      });
      const converted = taskItems.filter(item => item.text === testCase.target);
      expect(converted, `${testCase.name}: only the target item becomes a task`).toEqual([
        { text: testCase.target, checked: testCase.marker.includes('[x]') },
      ]);
      const { fresh } = expectRoundTrip(editor);
      expect(docTree(fresh)).toBe(docTree(editor));
      if (testCase.expectTail) {
        const tails: ProseMirrorNode[] = [];
        fresh.state.doc.descendants(node => {
          if (node.type.name === 'orderedList' && node.attrs.start === testCase.expectTail?.start) {
            tails.push(node);
          }
          return true;
        });
        expect(tails.length, `${testCase.name}: tail ordered list with original numbering`).toBeGreaterThan(0);
        if (testCase.expectTail.type) {
          expect(tails[0]?.attrs.type, `${testCase.name}: tail keeps marker type`).toBe(testCase.expectTail.type);
        }
      }
    }
  });

  it('keeps stock numeric, alpha and Roman ordered lists round-tripping', () => {
    for (const source of [
      '1. one\n2. two\n3. three\n',
      '5. five\n6. six\n7. seven\n',
      'a. one\nb. two\nc. three\n',
      'b. two\nc. three\nd. four\n',
      'e. five\nf. six\ng. seven\n',
      'i. one\nii. two\niii. three\n',
      'c. three\nci. four\n',
      'e. parent\n   a. one\n   b. two\n   c. three\nf. next\n',
      '- [x] parent\n  a. one\n  b. two\n  c. three\n',
    ]) {
      const editor = makeEditor(source);
      expectRoundTrip(editor);
      expect(markdownOf(editor)).toBe(normalizeMarkdown(source));
    }
  });
});

describe('F2: adjacent task lists are normalised to a round-trippable shape', () => {
  it('merges the converted last bullet with an existing following task list for all checked combinations', () => {
    for (const existingChecked of [true, false]) {
      for (const convertedChecked of [true, false]) {
        const existing = `[${existingChecked ? 'x' : ' '}]`;
        const converted = `[${convertedChecked ? 'x' : ' '}]`;
        const editor = makeEditor(`- first bullet\n- second bullet\n- ${existing} existing\n`);
        placeCaretInParagraph(editor, 'second bullet', 0);
        typeText(editor, `${converted} `);

        expect(childTypes(editor.state.doc)).toEqual(['bulletList', 'taskList', 'paragraph']);
        expect(itemsOf(editor.state.doc.child(0))).toEqual([
          { type: 'listItem', text: 'first bullet', checked: null, children: ['paragraph'] },
        ]);
        expect(itemsOf(editor.state.doc.child(1))).toEqual([
          { type: 'taskItem', text: 'second bullet', checked: convertedChecked, children: ['paragraph'] },
          { type: 'taskItem', text: 'existing', checked: existingChecked, children: ['paragraph'] },
        ]);
        const expected = `- first bullet\n\n- ${converted} second bullet\n- ${existing} existing\n`;
        expect(markdownOf(editor)).toBe(expected);
        const { fresh } = expectRoundTrip(editor);
        expect(childTypes(fresh.state.doc)).toEqual(['bulletList', 'taskList', 'paragraph']);
        expect(itemsOf(fresh.state.doc.child(1))).toEqual(itemsOf(editor.state.doc.child(1)));
      }
    }
  });

  it('merges symmetrically with an existing task list before the ordinary list when the first bullet converts', () => {
    for (const existingChecked of [true, false]) {
      const existing = `[${existingChecked ? 'x' : ' '}]`;
      const editor = makeEditor(`- ${existing} existing\n- first bullet\n- second bullet\n`);
      placeCaretInParagraph(editor, 'first bullet', 0);
      typeText(editor, '[ ] ');

      expect(childTypes(editor.state.doc)).toEqual(['taskList', 'bulletList', 'paragraph']);
      expect(itemsOf(editor.state.doc.child(0))).toEqual([
        { type: 'taskItem', text: 'existing', checked: existingChecked, children: ['paragraph'] },
        { type: 'taskItem', text: 'first bullet', checked: false, children: ['paragraph'] },
      ]);
      expect(itemsOf(editor.state.doc.child(1))).toEqual([
        { type: 'listItem', text: 'second bullet', checked: null, children: ['paragraph'] },
      ]);
      expect(markdownOf(editor)).toBe(`- ${existing} existing\n- [ ] first bullet\n\n- second bullet\n`);
      expectRoundTrip(editor);
    }
  });

  it('merges both sides when a single ordinary item between two task lists becomes a task', () => {
    const editor = makeEditor('- [ ] top\n- middle bullet\n- [x] bottom\n');
    placeCaretInParagraph(editor, 'middle bullet', 0);
    typeText(editor, '[ ] ');

    expect(childTypes(editor.state.doc)).toEqual(['taskList', 'paragraph']);
    expect(itemsOf(editor.state.doc.child(0))).toEqual([
      { type: 'taskItem', text: 'top', checked: false, children: ['paragraph'] },
      { type: 'taskItem', text: 'middle bullet', checked: false, children: ['paragraph'] },
      { type: 'taskItem', text: 'bottom', checked: true, children: ['paragraph'] },
    ]);
    const { $from } = editor.state.selection;
    expect($from.parent.type.name).toBe('paragraph');
    expect($from.parent.textContent).toBe('middle bullet');
    expect($from.parentOffset).toBe(0);
    expect($from.node($from.depth - 1).type.name).toBe('taskItem');
    expect($from.node($from.depth - 1).firstChild?.textContent).toBe('middle bullet');
    expect(markdownOf(editor)).toBe('- [ ] top\n- [ ] middle bullet\n- [x] bottom\n');
    expectRoundTrip(editor);
  });
});

describe('F3: the caret lands in the paragraph that matched the marker', () => {
  it('keeps the caret in the non-first paragraph of a converted list item and preserves the whole item', () => {
    const editor = makeEditor('- first para\n\n  second para\n\n- next item\n');
    placeCaretInParagraph(editor, 'second para', 0);
    typeText(editor, '[x] ');

    expect(childTypes(editor.state.doc)).toEqual(['taskList', 'bulletList', 'paragraph']);
    const converted = editor.state.doc.child(0).child(0);
    expect(itemsOf(editor.state.doc.child(0))).toEqual([
      { type: 'taskItem', text: 'first para', checked: true, children: ['paragraph', 'paragraph'] },
    ]);
    expect(converted.child(0).textContent).toBe('first para');
    expect(converted.child(1).textContent).toBe('second para');
    expect(itemsOf(editor.state.doc.child(1)).map(item => item.text)).toEqual(['next item']);
    let { $from } = editor.state.selection;
    expect($from.parent.type.name).toBe('paragraph');
    expect($from.parent.textContent).toBe('second para');
    expect($from.parentOffset).toBe(0);
    expect(selectionAncestors(editor)).toEqual(['doc', 'taskList', 'taskItem', 'paragraph']);

    typeText(editor, 'TYPED');
    const afterTyping = editor.state.doc.child(0).child(0);
    expect(afterTyping.child(0).textContent).toBe('first para');
    expect(afterTyping.child(1).textContent).toBe('TYPEDsecond para');
    $from = editor.state.selection.$from;
    expect($from.parent.textContent).toBe('TYPEDsecond para');
    expect($from.parentOffset).toBe('TYPED'.length);
    expect(markdownOf(editor)).toBe('- [x] first para\n\n  TYPEDsecond para\n\n- next item\n');
    expectRoundTrip(editor);
  });

  it('keeps the caret in a blockquote paragraph inside the converted list item', () => {
    const editor = makeEditor('- first para\n\n  > quoted target\n\n- next item\n');
    placeCaretInParagraph(editor, 'quoted target', 0);
    typeText(editor, '[x] ');

    const converted = editor.state.doc.child(0).child(0);
    expect(childTypes(converted)).toEqual(['paragraph', 'blockquote']);
    expect(converted.child(0).textContent).toBe('first para');
    expect(converted.child(1).type.name).toBe('blockquote');
    expect(converted.child(1).child(0).textContent).toBe('quoted target');
    let { $from } = editor.state.selection;
    expect($from.parent.type.name).toBe('paragraph');
    expect($from.parent.textContent).toBe('quoted target');
    expect($from.parentOffset).toBe(0);
    expect(selectionAncestors(editor)).toEqual(['doc', 'taskList', 'taskItem', 'blockquote', 'paragraph']);

    typeText(editor, 'TYPED');
    const afterTyping = editor.state.doc.child(0).child(0);
    expect(afterTyping.child(0).textContent).toBe('first para');
    expect(afterTyping.child(1).child(0).textContent).toBe('TYPEDquoted target');
    $from = editor.state.selection.$from;
    expect($from.parent.textContent).toBe('TYPEDquoted target');
    expect($from.parentOffset).toBe('TYPED'.length);
    expect(markdownOf(editor)).toBe('- [x] first para\n  > TYPEDquoted target\n\n- next item\n');
    expectRoundTrip(editor);
  });

  it('keeps the caret in a nested ordinary list item and converts only that nested item', () => {
    const editor = makeEditor('- parent\n  - child one\n  - child two\n\n    child two second para\n\n  - child three\n- next\n');
    placeCaretInParagraph(editor, 'child two second para', 0);
    typeText(editor, '[x] ');

    const outerItem = editor.state.doc.child(0).child(0);
    expect(outerItem.child(0).textContent).toBe('parent');
    expect(childTypes(outerItem)).toEqual(['paragraph', 'bulletList', 'taskList', 'bulletList']);
    expect(itemsOf(outerItem.child(1)).map(item => item.text)).toEqual(['child one']);
    expect(itemsOf(outerItem.child(2))).toEqual([
      { type: 'taskItem', text: 'child two', checked: true, children: ['paragraph', 'paragraph'] },
    ]);
    expect(itemsOf(outerItem.child(3)).map(item => item.text)).toEqual(['child three']);
    expect(itemsOf(editor.state.doc.child(0).child(1)).map(item => item.text)).toEqual(['next']);
    let { $from } = editor.state.selection;
    expect($from.parent.type.name).toBe('paragraph');
    expect($from.parent.textContent).toBe('child two second para');
    expect($from.parentOffset).toBe(0);
    expect(selectionAncestors(editor)).toEqual([
      'doc',
      'bulletList',
      'listItem',
      'taskList',
      'taskItem',
      'paragraph',
    ]);

    typeText(editor, 'TYPED');
    const nestedTask = editor.state.doc.child(0).child(0).child(2).child(0);
    expect(nestedTask.child(0).textContent).toBe('child two');
    expect(nestedTask.child(1).textContent).toBe('TYPEDchild two second para');
    const outerAfter = editor.state.doc.child(0).child(0);
    expect(outerAfter.child(0).textContent).toBe('parent');
    expect(itemsOf(outerAfter.child(1)).map(item => item.text)).toEqual(['child one']);
    expect(itemsOf(outerAfter.child(3)).map(item => item.text)).toEqual(['child three']);
    $from = editor.state.selection.$from;
    expect($from.parent.textContent).toBe('TYPEDchild two second para');
    expect($from.parentOffset).toBe('TYPED'.length);
    expectRoundTrip(editor);
  });

  it('keeps the caret in the second paragraph when the first paragraph of the item is empty', () => {
    const content: JSONContent = {
      type: 'doc',
      content: [
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [
                { type: 'paragraph' },
                { type: 'paragraph', content: [{ type: 'text', text: 'second para' }] },
              ],
            },
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'next item' }] }],
            },
          ],
        },
        { type: 'paragraph' },
      ],
    };
    const editor = mount(content, 'json');
    placeCaretInParagraph(editor, 'second para', 0);
    typeText(editor, '[x] ');

    let converted = editor.state.doc.child(0).child(0);
    expect(childTypes(converted)).toEqual(['paragraph', 'paragraph']);
    expect(converted.child(0).textContent).toBe('');
    expect(converted.child(1).textContent).toBe('second para');
    let { $from } = editor.state.selection;
    expect($from.parent.textContent).toBe('second para');
    expect($from.parentOffset).toBe(0);
    expect(selectionAncestors(editor)).toEqual(['doc', 'taskList', 'taskItem', 'paragraph']);

    typeText(editor, 'TYPED');
    converted = editor.state.doc.child(0).child(0);
    expect(converted.child(0).textContent).toBe('');
    expect(converted.child(1).textContent).toBe('TYPEDsecond para');
    $from = editor.state.selection.$from;
    expect($from.parent.textContent).toBe('TYPEDsecond para');
    expect($from.parentOffset).toBe('TYPED'.length);
    expect(itemsOf(editor.state.doc.child(0))).toEqual([
      { type: 'taskItem', text: '', checked: true, children: ['paragraph', 'paragraph'] },
    ]);
  });

  it('keeps the caret in the right paragraph when the converted item also merges with an adjacent task list', () => {
    const trailing = makeEditor('- first para\n\n  second para\n\n- [x] existing\n');
    placeCaretInParagraph(trailing, 'second para', 0);
    typeText(trailing, '[x] ');
    typeText(trailing, 'TYPED');

    expect(childTypes(trailing.state.doc)).toEqual(['taskList', 'paragraph']);
    const trailingItems = itemsOf(trailing.state.doc.child(0));
    expect(trailingItems).toEqual([
      { type: 'taskItem', text: 'first para', checked: true, children: ['paragraph', 'paragraph'] },
      { type: 'taskItem', text: 'existing', checked: true, children: ['paragraph'] },
    ]);
    expect(trailing.state.doc.child(0).child(0).child(0).textContent).toBe('first para');
    expect(trailing.state.doc.child(0).child(0).child(1).textContent).toBe('TYPEDsecond para');
    expect(trailing.state.doc.child(0).child(1).child(0).textContent).toBe('existing');
    expect(trailing.state.selection.$from.parent.textContent).toBe('TYPEDsecond para');
    expectRoundTrip(trailing);

    const leading = makeEditor('- [x] existing\n- first para\n\n  second para\n- other\n');
    placeCaretInParagraph(leading, 'second para', 0);
    typeText(leading, '[ ] ');
    typeText(leading, 'TYPED');

    expect(childTypes(leading.state.doc)).toEqual(['taskList', 'bulletList', 'paragraph']);
    expect(itemsOf(leading.state.doc.child(0))).toEqual([
      { type: 'taskItem', text: 'existing', checked: true, children: ['paragraph'] },
      { type: 'taskItem', text: 'first para', checked: false, children: ['paragraph', 'paragraph'] },
    ]);
    expect(leading.state.doc.child(0).child(1).child(0).textContent).toBe('first para');
    expect(leading.state.doc.child(0).child(1).child(1).textContent).toBe('TYPEDsecond para');
    expect(itemsOf(leading.state.doc.child(1)).map(item => item.text)).toEqual(['other']);
    expect(leading.state.selection.$from.parent.textContent).toBe('TYPEDsecond para');
    expectRoundTrip(leading);
  });
});

describe('N3: conversion merges every contiguous adjacent task list', () => {
  const p = (text = ''): JSONContent =>
    text ? { type: 'paragraph', content: [{ type: 'text', text }] } : { type: 'paragraph' };
  const task = (text: string, checked: boolean, extra: JSONContent[] = []): JSONContent => ({
    type: 'taskItem',
    attrs: { checked },
    content: [p(text), ...extra],
  });
  const tl = (...items: JSONContent[]): JSONContent => ({ type: 'taskList', content: items });
  const ul = (...items: JSONContent[]): JSONContent => ({ type: 'bulletList', content: items });
  const li = (...content: JSONContent[]): JSONContent => ({ type: 'listItem', content });
  const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content: [...content, p()] });

  it('reproduces the reachable paragraph + two following task lists flow through normal editor commands', () => {
    const editor = makeEditor('para\n\n- [x] C\n\n- [ ] D\n');
    expect(childTypes(editor.state.doc)).toEqual(['paragraph', 'taskList', 'taskList', 'paragraph']);

    placeCaretInParagraph(editor, 'para', 0);
    expect(editor.chain().focus().toggleBulletList().run()).toBe(true);
    placeCaretInParagraph(editor, 'para', 'para'.length);
    pressEnter(editor);
    typeText(editor, 'y');
    placeCaretInParagraph(editor, 'y', 0);
    typeText(editor, '[ ] ');

    expect(childTypes(editor.state.doc)).toEqual(['bulletList', 'taskList', 'paragraph']);
    expect(itemsOf(editor.state.doc.child(0)).map(item => item.text)).toEqual(['para']);
    expect(itemsOf(editor.state.doc.child(1))).toEqual([
      { type: 'taskItem', text: 'y', checked: false, children: ['paragraph'] },
      { type: 'taskItem', text: 'C', checked: true, children: ['paragraph'] },
      { type: 'taskItem', text: 'D', checked: false, children: ['paragraph'] },
    ]);
    const { $from } = editor.state.selection;
    expect($from.parent.textContent).toBe('y');
    expect($from.parentOffset).toBe(0);
    expect($from.node($from.depth - 1).firstChild?.textContent).toBe('y');
    expect(markdownOf(editor)).toBe('- para\n\n- [ ] y\n- [x] C\n- [ ] D\n');
    expectRoundTrip(editor);
  });

  it('absorbs multiple task lists before, after and on both sides while keeping order, checked state and caret', () => {
    const cases: Array<{
      name: string;
      content: JSONContent;
      target: string;
      marker: string;
      topTypes: string[];
      expected: Array<{ text: string; checked: boolean }>;
      remainingOrdinary?: string[];
    }> = [
      {
        name: 'two previous task lists, convert first bullet',
        content: doc(tl(task('A', true)), tl(task('B', false)), ul(li(p('x')), li(p('y')))),
        target: 'x',
        marker: '[x] ',
        topTypes: ['taskList', 'bulletList', 'paragraph'],
        expected: [
          { text: 'A', checked: true },
          { text: 'B', checked: false },
          { text: 'x', checked: true },
        ],
        remainingOrdinary: ['y'],
      },
      {
        name: 'two following task lists, convert last bullet',
        content: doc(ul(li(p('x')), li(p('y'))), tl(task('C', true)), tl(task('D', false))),
        target: 'y',
        marker: '[ ] ',
        topTypes: ['bulletList', 'taskList', 'paragraph'],
        expected: [
          { text: 'y', checked: false },
          { text: 'C', checked: true },
          { text: 'D', checked: false },
        ],
        remainingOrdinary: ['x'],
      },
      {
        name: 'two previous task lists, convert only bullet',
        content: doc(tl(task('A', true)), tl(task('B', false)), ul(li(p('only')))),
        target: 'only',
        marker: '[x] ',
        topTypes: ['taskList', 'paragraph'],
        expected: [
          { text: 'A', checked: true },
          { text: 'B', checked: false },
          { text: 'only', checked: true },
        ],
      },
      {
        name: 'two following task lists, convert only bullet',
        content: doc(ul(li(p('only'))), tl(task('C', true)), tl(task('D', false))),
        target: 'only',
        marker: '[x] ',
        topTypes: ['taskList', 'paragraph'],
        expected: [
          { text: 'only', checked: true },
          { text: 'C', checked: true },
          { text: 'D', checked: false },
        ],
      },
      {
        name: 'two task lists on each side, convert only bullet',
        content: doc(tl(task('A', true)), tl(task('B', false)), ul(li(p('only'))), tl(task('C', true)), tl(task('D', false))),
        target: 'only',
        marker: '[x] ',
        topTypes: ['taskList', 'paragraph'],
        expected: [
          { text: 'A', checked: true },
          { text: 'B', checked: false },
          { text: 'only', checked: true },
          { text: 'C', checked: true },
          { text: 'D', checked: false },
        ],
      },
    ];

    for (const testCase of cases) {
      const editor = mount(testCase.content, 'json');
      placeCaretInParagraph(editor, testCase.target, 0);
      typeText(editor, testCase.marker);
      const taskIndex = testCase.topTypes.indexOf('taskList');
      const ordinaryIndex = testCase.topTypes.indexOf('bulletList');
      const merged = editor.state.doc.child(taskIndex);
      expect(childTypes(editor.state.doc), testCase.name).toEqual(testCase.topTypes);
      expect(merged.type.name, testCase.name).toBe('taskList');
      expect(itemsOf(merged).map(item => ({ text: item.text, checked: item.checked })), testCase.name).toEqual(testCase.expected);
      if (testCase.remainingOrdinary) {
        expect(itemsOf(editor.state.doc.child(ordinaryIndex)).map(item => item.text), testCase.name).toEqual(testCase.remainingOrdinary);
      }
      expect(editor.state.selection.$from.parent.textContent, `${testCase.name}: caret starts in the converted item`).toBe(testCase.target);
      expect(editor.state.selection.$from.parentOffset).toBe(0);

      typeText(editor, 'TYPED');
      const typedItems = itemsOf(editor.state.doc.child(taskIndex)).map(item => ({ text: item.text, checked: item.checked }));
      expect(typedItems, testCase.name).toEqual(
        testCase.expected.map(item => ({ ...item, text: item.text === testCase.target ? `TYPED${item.text}` : item.text })),
      );
      expect(editor.state.selection.$from.parent.textContent, `${testCase.name}: typed text lands in the converted item`).toBe(`TYPED${testCase.target}`);
      expect(editor.state.selection.$from.parentOffset).toBe('TYPED'.length);
      expectRoundTrip(editor);
    }
  });

  it('absorbs multiple contiguous task lists inside taskItem and ordinary listItem parents', () => {
    const insideTask = mount(
      doc(
        tl(
          task('parent', true, [
            tl(task('A', true)),
            tl(task('B', false)),
            ul(li(p('only'))),
            tl(task('C', true)),
            tl(task('D', false)),
          ]),
        ),
      ),
      'json',
    );
    placeCaretInParagraph(insideTask, 'only', 0);
    typeText(insideTask, '[x] ');
    typeText(insideTask, 'TYPED');
    const parentTask = insideTask.state.doc.child(0).child(0);
    expect(parentTask.type.name).toBe('taskItem');
    expect(parentTask.attrs.checked).toBe(true);
    expect(parentTask.child(0).textContent).toBe('parent');
    expect(childTypes(parentTask)).toEqual(['paragraph', 'taskList']);
    expect(itemsOf(parentTask.child(1))).toEqual([
      { type: 'taskItem', text: 'A', checked: true, children: ['paragraph'] },
      { type: 'taskItem', text: 'B', checked: false, children: ['paragraph'] },
      { type: 'taskItem', text: 'TYPEDonly', checked: true, children: ['paragraph'] },
      { type: 'taskItem', text: 'C', checked: true, children: ['paragraph'] },
      { type: 'taskItem', text: 'D', checked: false, children: ['paragraph'] },
    ]);
    expect(insideTask.state.selection.$from.parent.textContent).toBe('TYPEDonly');
    expect(insideTask.state.selection.$from.parentOffset).toBe('TYPED'.length);
    expectRoundTrip(insideTask);

    const insideOrdinary = mount(
      doc(ul(li(p('parent'), tl(task('A', true)), tl(task('B', false)), ul(li(p('only'))), tl(task('C', true)), tl(task('D', false))))),
      'json',
    );
    placeCaretInParagraph(insideOrdinary, 'only', 0);
    typeText(insideOrdinary, '[ ] ');
    typeText(insideOrdinary, 'TYPED');
    const parentItem = insideOrdinary.state.doc.child(0).child(0);
    expect(parentItem.type.name).toBe('listItem');
    expect(parentItem.child(0).textContent).toBe('parent');
    expect(childTypes(parentItem)).toEqual(['paragraph', 'taskList']);
    expect(itemsOf(parentItem.child(1))).toEqual([
      { type: 'taskItem', text: 'A', checked: true, children: ['paragraph'] },
      { type: 'taskItem', text: 'B', checked: false, children: ['paragraph'] },
      { type: 'taskItem', text: 'TYPEDonly', checked: false, children: ['paragraph'] },
      { type: 'taskItem', text: 'C', checked: true, children: ['paragraph'] },
      { type: 'taskItem', text: 'D', checked: false, children: ['paragraph'] },
    ]);
    expect(insideOrdinary.state.selection.$from.parent.textContent).toBe('TYPEDonly');
    expect(insideOrdinary.state.selection.$from.parentOffset).toBe('TYPED'.length);
    expectRoundTrip(insideOrdinary);
  });
});
