import { afterEach, describe, expect, it, vi } from 'vitest';
import { Editor, type JSONContent } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { createEditorExtensions, settleTrailingNode } from '../src/editor/extensions';
import { LullquillOrderedListMarkdown } from '../src/editor/ordered-list-markdown';
import { normalizeMarkdown } from '../src/lib/markdown';
import { RevisionTracker } from '../src/lib/revision';
import { placeCaretInParagraph, pressEnter, typeText } from './helpers/tiptap-input';

const editors: Editor[] = [];
const elements: HTMLElement[] = [];

function mount(content: string | JSONContent, contentType: 'markdown' | 'json', stock = false): Editor {
  const element = document.createElement('div');
  document.body.appendChild(element);
  let extensions = createEditorExtensions();
  if (stock) {
    extensions = extensions.filter(extension => extension.name !== 'lullquillOrderedListMarkdown');
  }
  const editor = new Editor({ element, extensions, content, contentType, autofocus: false });
  settleTrailingNode(editor);
  editors.push(editor);
  elements.push(element);
  return editor;
}

function make(markdown: string, stock = false): Editor {
  return mount(markdown, 'markdown', stock);
}

function makeJson(content: JSONContent): Editor {
  return mount(content, 'json');
}

afterEach(() => {
  while (editors.length) editors.pop()?.destroy();
  while (elements.length) elements.pop()?.remove();
});

function attrsKey(node: ProseMirrorNode): string {
  const entries = Object.entries(node.attrs).sort(([left], [right]) => left.localeCompare(right));
  return entries.length > 0 ? `{${entries.map(([key, value]) => `${key}=${JSON.stringify(value)}`).join(',')}}` : '';
}

function tree(node: ProseMirrorNode): string {
  if (node.isText) return JSON.stringify(node.text ?? '');
  const children: string[] = [];
  node.forEach(child => children.push(tree(child)));
  return `${node.type.name}${attrsKey(node)}(${children.join(', ')})`;
}

function docTree(editor: Editor): string {
  return tree(editor.state.doc);
}

function md(editor: Editor): string {
  return normalizeMarkdown(editor.getMarkdown());
}

function childTypes(node: ProseMirrorNode): string[] {
  const names: string[] = [];
  node.forEach(child => names.push(child.type.name));
  return names;
}

function listItems(list: ProseMirrorNode): Array<{ text: string; checked: boolean | null; type: string }> {
  const items: Array<{ text: string; checked: boolean | null; type: string }> = [];
  list.forEach(item => {
    items.push({
      type: item.type.name,
      text: item.firstChild?.textContent ?? '',
      checked: item.type.name === 'taskItem' ? Boolean(item.attrs.checked) : null,
    });
  });
  return items;
}

function paragraph(text: string): JSONContent {
  return text ? { type: 'paragraph', content: [{ type: 'text', text }] } : { type: 'paragraph' };
}

function alphaOrdered(start: number, type: 'a' | 'A', texts: string[]): JSONContent {
  return {
    type: 'doc',
    content: [
      {
        type: 'orderedList',
        attrs: { start, type },
        content: texts.map(text => ({ type: 'listItem', content: [paragraph(text)] })),
      },
    ],
  };
}

function expectCleanRoundTrip(editor: Editor): Editor {
  const serialized = md(editor);
  const fresh = make(serialized);
  expect(docTree(fresh), 'fresh parse matches the live tree').toBe(docTree(editor));
  expect(md(fresh), 'second serialization is byte-stable').toBe(serialized);
  const tracker = new RevisionTracker();
  tracker.markSaved(editor.state.doc);
  expect(tracker.isDirty(fresh.state.doc), 'RevisionTracker: remount is clean against live baseline').toBe(false);
  return fresh;
}

describe('N1/N4/N5: ordinary ordered-list inputs keep TipTap stock tokenizer behavior', () => {
  it('avoids splitting the remaining document at each block boundary', () => {
    const { tokenize } = LullquillOrderedListMarkdown.config.markdownTokenizer!;
    const lexer = { inlineTokens: () => [], blockTokens: () => [] };
    const tail = '\n\nOrdinary paragraph.'.repeat(4000);
    const blocks = [
      'Paragraph',
      '1. item',
      'i. one\nj. two',
      'i. P\n   ~~~md\n   9. B\n   ~~~\nii. Q',
      'c. A\n\n- [x] B\n\ne. C',
      'c. A\n\n- [x] B',
    ].map(prefix => prefix + tail);
    // Count whole-suffix splits directly so slower CI machines use the same budget.
    const split = vi.spyOn(String.prototype, 'split');
    try {
      for (const block of blocks) tokenize(block, [], lexer);
      expect(split.mock.contexts.some(input => blocks.includes(String(input)))).toBe(false);
    } finally {
      split.mockRestore();
    }
  });

  it('keeps 4/5/8-space nested ordered lists, blockquote parents and alpha/Roman children identical to stock', () => {
    const nestedSources = [
      '1. parent\n    1. one\n    2. two\n    3. three\n2. next\n',
      '1. parent\n     1. one\n     2. two\n     3. three\n2. next\n',
      '1. parent\n        1. one\n        2. two\n        3. three\n2. next\n',
      '1. parent\n    a. one\n    b. two\n    c. three\n2. next\n',
      '1. parent\n    i. one\n    ii. two\n    iii. three\n2. next\n',
      '> 1. parent\n>    1. one\n>    2. two\n>    3. three\n> 2. next\n',
      '- parent\n    1. one\n    2. two\n    3. three\n- next\n',
      '- [x] parent\n    1. one\n    2. two\n    3. three\n',
    ];
    for (const source of nestedSources) {
      const actual = make(source);
      const stock = make(source, true);
      expect(docTree(actual), `N1 tree equals stock for ${JSON.stringify(source)}`).toBe(docTree(stock));
      expect(md(actual), `N1 markdown equals stock for ${JSON.stringify(source)}`).toBe(md(stock));
      // Every N1 fixture is stock-stable; the actual app must stay stable too.
      expect(docTree(make(md(actual))), `N1 fresh parse equals live for ${JSON.stringify(source)}`).toBe(docTree(actual));
      expect(md(make(md(actual))), `N1 serialization stable for ${JSON.stringify(source)}`).toBe(md(actual));
    }

    // The reported 4-space case: one flat nested list (one, two, three), not
    // one/two nested under one; serialization keeps the stock 3-space indent.
    const fourSpace = make('1. parent\n    1. one\n    2. two\n    3. three\n2. next\n');
    const parentItem = fourSpace.state.doc.child(0).child(0);
    expect(childTypes(parentItem)).toEqual(['paragraph', 'orderedList']);
    expect(listItems(parentItem.child(1)).map(item => item.text)).toEqual(['one', 'two', 'three']);
    expect(md(fourSpace)).toBe('1. parent\n   1. one\n   2. two\n   3. three\n2. next\n');
  });

  it('keeps lazy continuations, leading-space base lists, indented rules, fences and unrelated task lists identical to stock', () => {
    const sources = [
      // N4: leading-space ordered list with same-level lazy continuation.
      ' 1. first\n continued\n 2. second\n',
      // N5: indented rule and fence inside an ordinary ordered item.
      '1. one\n   ---\n2. two\n',
      '1. parent\n   ```js\n   const a = 1;\n   ```\n2. next\n',
      '1. item\n   ```\n   1. inside\n   2. code\n   ```\n2. next\n',
      // Stock lazy/fence/quote behavior for ordinary inputs.
      '1. first\n   continued\n2. second\n',
      '1. parent\n   more parent\n   1. child\n2. next\n',
      '1. one\n2. two\n> quote\n',
      '1. one\n2. two\n- bullet\n',
      '1. one\n2. two\n\nparagraph after\n',
      // Unambiguous Roman lists stay stock Roman.
      'v. five\nvi. six\n',
      'C. hundred\nCI. hundredone\n',
      // Ordinary ordered item with a nested task child (no ordered sibling at that indent).
      '1. parent\n   - [ ] task\n2. next\n',
      '1. parent\n   - [x] task\n2. next\n',
      // Unrelated top-level task list after a complete ordinary ordered list.
      '1. one\n2. two\n\n- [ ] unrelated\n',
      // Task-like and ordered-looking lines inside a top-level fence are not a mixed shape.
      '```\n1. one\n- [ ] fake\n```\n',
      // Guard scope: an unrelated nested mixed bullet/task block after the
      // ordinary ordered list ends must not make that earlier list custom.
      '1. parent\n    1. one\n    2. two\n    3. three\n2. next\n\n- unrelated\n  1. nested ordered\n  - [x] task\n  2. tail\n',
      '1. one\n2. two\n\n> unrelated\n> 1. nested\n> - [ ] task\n> 3. tail\n',
    ];
    for (const source of sources) {
      const actual = make(source);
      const stock = make(source, true);
      expect(docTree(actual), `tree equals stock for ${JSON.stringify(source)}`).toBe(docTree(stock));
      expect(md(actual), `markdown equals stock for ${JSON.stringify(source)}`).toBe(md(stock));
      // Reloading the serialized form follows the same stock behavior.
      expect(docTree(make(md(actual))), `fresh tree equals stock fresh for ${JSON.stringify(source)}`).toBe(docTree(make(md(stock), true)));
    }

    // N4 exact stock baseline: the leading-space lazy line loses its single
    // leading space when serialized, and the fresh parse agrees with that baseline.
    const lazy = make(' 1. first\n continued\n 2. second\n');
    const lazyFresh = make(md(lazy));
    expect(docTree(lazyFresh)).toBe(docTree(lazy));
    expect(md(lazyFresh)).toBe(md(lazy));
    expect(md(lazy)).toBe('1. first\ncontinued\n2. second\n');

    // N5: the stock path never promotes the indented rule into a top-level <hr>.
    const rule = make('1. one\n   ---\n2. two\n');
    expect(rule.state.doc.child(0).type.name).toBe('orderedList');
    expect(rule.state.doc.childCount).toBe(2);
    expect(childTypes(rule.state.doc.child(0))).toEqual(['listItem', 'listItem']);
    expect(md(rule)).toBe('1. one\n ---\n2. two\n');
    const ruleFresh = make(md(rule));
    expect(ruleFresh.state.doc.child(0).type.name).toBe('orderedList');
    expect(ruleFresh.state.doc.child(0).childCount).toBe(2);
  });
});

describe('Roman parents with nested Markdown', () => {
  it.each(['ii. Q\n', ''])('keeps ordered-looking fence contents literal with suffix %j', suffix => {
    const editor = make(`i. P\n   ~~~md\n   1. A\n   9. B\n   ~~~\n${suffix}`);
    const outer = editor.state.doc.child(0);
    expect(outer.attrs).toMatchObject({ type: 'i', start: 1 });
    expect(childTypes(outer.child(0))).toEqual(['paragraph', 'codeBlock']);
    const code = outer.child(0).child(1);
    expect(code.attrs.language).toBe('md');
    expect(code.textContent).toBe('1. A\n9. B');
    expect(md(editor)).toBe('i. P\n   ```md\n   1. A\n   9. B\n   ```\n' + suffix);
    expectCleanRoundTrip(editor);
  });

  it('keeps the nested alpha list and plain bullet as siblings', () => {
    const source = 'i. P\n   c. A\n   d. B\n   - C\nii. Q\n';
    const editor = make(source);
    const outer = editor.state.doc.child(0);
    expect(outer.attrs).toMatchObject({ type: 'i', start: 1 });
    expect(listItems(outer).map(item => item.text)).toEqual(['P', 'Q']);
    const parent = outer.child(0);
    expect(childTypes(parent)).toEqual(['paragraph', 'orderedList', 'bulletList']);
    expect(parent.child(1).attrs).toMatchObject({ type: 'a', start: 3 });
    expect(listItems(parent.child(1)).map(item => item.text)).toEqual(['A', 'B']);
    expect(parent.child(2).textContent).toBe('C');
    expect(md(editor)).toBe(source);
    expectCleanRoundTrip(editor);
  });

  it('preserves a Roman item with a fence below a decimal parent', () => {
    const source = '1. P\n   i. A\n      ```md\n      1. X\n      9. Y\n      ```\n   ii. B\n2. Q\n';
    const editor = make(source);
    const nested = editor.state.doc.child(0).child(0).child(1);
    expect(nested.attrs).toMatchObject({ type: 'i', start: 1 });
    expect(childTypes(nested.child(0))).toEqual(['paragraph', 'codeBlock']);
    expect(nested.child(0).child(1).textContent).toBe('1. X\n9. Y');
    expect(md(editor)).toBe(source);
    expectCleanRoundTrip(editor);
  });
});

describe('N2: generated alpha tails keep their type without hijacking genuine Roman lists', () => {
  it.each([
    ['i', 'ii'],
    ['I', 'II'],
    ['x', 'xi'],
    ['c', 'ci'],
  ])('continues a standalone %s. as a Roman list', (first, next) => {
    const input = first + '. one\n';
    const editor = make(input);
    expect(docTree(editor)).toEqual(docTree(make(input, true)));
    placeCaretInParagraph(editor, 'one', 3);
    pressEnter(editor);
    typeText(editor, 'two');
    expect(md(editor)).toBe(input + next + '. two\n');
    expectCleanRoundTrip(editor);
  });

  it('keeps the Roman prefix when a middle item becomes a task', () => {
    const editor = make('i. first\nii. second\niii. third\n');
    placeCaretInParagraph(editor, 'second', 0);
    typeText(editor, '[ ] ');
    expect(editor.state.doc.firstChild?.attrs).toMatchObject({ start: 1, type: 'i' });
    expectCleanRoundTrip(editor);
  });

  it('continues a split c. prefix with d. after converting the middle item and reopening', () => {
    const editor = make('c. A\nd. B\ne. C\n');
    placeCaretInParagraph(editor, 'B');
    typeText(editor, '[x] ');
    expect(childTypes(editor.state.doc)).toEqual(['orderedList', 'taskList', 'orderedList', 'paragraph']);
    expect(editor.state.doc.child(0).attrs).toMatchObject({ type: 'a', start: 3 });
    expect(editor.state.doc.child(2).attrs).toMatchObject({ type: 'a', start: 5 });
    expect(md(editor)).toBe('c. A\n\n- [x] B\n\ne. C\n');

    const fresh = expectCleanRoundTrip(editor);
    placeCaretInParagraph(fresh, 'A', 1);
    pressEnter(fresh);
    typeText(fresh, 'next');
    expect(md(fresh)).toBe('c. A\nd. next\n\n- [x] B\n\ne. C\n');
    expectCleanRoundTrip(fresh);
  });

  it.each([
    ['I', 'II'],
    ['1', '2'],
  ])('counts converted siblings under %s. when resolving an uppercase alpha prefix', (first, second) => {
    const editor = make(`${first}. P\n   C. A\n   D. B\n   E. C\n   F. D\n${second}. Q\n`);
    placeCaretInParagraph(editor, 'B');
    typeText(editor, '[x] ');
    placeCaretInParagraph(editor, 'C');
    typeText(editor, '[ ] ');
    const parent = editor.state.doc.child(0).child(0);
    expect(childTypes(parent)).toEqual(['paragraph', 'orderedList', 'taskList', 'orderedList']);
    expect(parent.child(1).attrs).toMatchObject({ type: 'A', start: 3 });
    expect(parent.child(3).attrs).toMatchObject({ type: 'A', start: 6 });
    expect(md(editor)).toBe(`${first}. P\n   C. A\n   - [x] B\n   - [ ] C\n   F. D\n${second}. Q\n`);
    expectCleanRoundTrip(editor);
  });

  it.each([
    'c. A\n\n- [x] task\n\nf. unrelated\n',
    'c. A\n\n- [x] task\n  e. nested\n',
    'c. A\n\n- [x] task\n\nparagraph\n\ne. unrelated\n',
  ])('keeps a Roman prefix without a matching continuation at its level in %j', source => {
    const editor = make(source);
    expect(editor.state.doc.child(0).attrs).toMatchObject({ type: 'i', start: 100 });
    expectCleanRoundTrip(editor);
  });

  it('keeps the alpha type and continues correctly when the first item of an unambiguous alpha list is converted', () => {
    const cases: Array<{ source: string; marker: string; tailStart: number; tailType: 'a' | 'A'; second: string; third: string }> = [
      { source: 'b. first\nc. second\n', marker: '[ ] ', tailStart: 3, tailType: 'a', second: 'c. second', third: 'd. third' },
      { source: 'h. first\ni. second\n', marker: '[ ] ', tailStart: 9, tailType: 'a', second: 'i. second', third: 'j. third' },
      { source: 'k. first\nl. second\n', marker: '[x] ', tailStart: 12, tailType: 'a', second: 'l. second', third: 'm. third' },
      { source: 'u. first\nv. second\n', marker: '[ ] ', tailStart: 22, tailType: 'a', second: 'v. second', third: 'w. third' },
      { source: 'w. first\nx. second\n', marker: '[x] ', tailStart: 24, tailType: 'a', second: 'x. second', third: 'y. third' },
      { source: 'B. first\nC. second\n', marker: '[ ] ', tailStart: 3, tailType: 'A', second: 'C. second', third: 'D. third' },
    ];
    for (const testCase of cases) {
      const editor = make(testCase.source);
      placeCaretInParagraph(editor, 'first', 0);
      typeText(editor, testCase.marker);
      expect(childTypes(editor.state.doc)).toEqual(['taskList', 'orderedList', 'paragraph']);
      const tail = editor.state.doc.child(1);
      expect(tail.type.name, testCase.source).toBe('orderedList');
      expect(tail.attrs.start, testCase.source).toBe(testCase.tailStart);
      expect(tail.attrs.type, testCase.source).toBe(testCase.tailType);
      expect(listItems(tail).map(item => item.text)).toEqual(['second']);
      const expectedMd = `- [${testCase.marker.includes('[x]') ? 'x' : ' '}] first\n\n${testCase.second}\n`;
      expect(md(editor), testCase.source).toBe(expectedMd);

      const fresh = expectCleanRoundTrip(editor);
      const freshTail = fresh.state.doc.child(1);
      expect(freshTail.attrs.start).toBe(testCase.tailStart);
      expect(freshTail.attrs.type).toBe(testCase.tailType);
      placeCaretInParagraph(fresh, 'second', 'second'.length);
      pressEnter(fresh);
      typeText(fresh, 'third');
      expect(md(fresh), `${testCase.source}: continuing the tail keeps its alpha marker`).toContain(testCase.third);
      expect(md(fresh)).not.toContain('ci.');
      expect(md(fresh)).not.toContain('di.');
      const continuedTail = fresh.state.doc.child(1);
      expect(continuedTail.attrs.start).toBe(testCase.tailStart);
      expect(continuedTail.attrs.type).toBe(testCase.tailType);
      expect(listItems(continuedTail).map(item => item.text)).toEqual(['second', 'third']);
      const reopened = make(md(fresh));
      expect(docTree(reopened)).toBe(docTree(fresh));
      expect(md(reopened)).toBe(md(fresh));
    }
  });

  it('keeps alpha attrs for ambiguous single-item tails constructed from c./d., C./D. and L./M. alpha lists', () => {
    const cases: Array<{ start: number; type: 'a' | 'A'; first: string; second: string; third: string; expectedTailStart: number }> = [
      { start: 3, type: 'a', first: 'c. first', second: 'd. second', third: 'e. third', expectedTailStart: 4 },
      { start: 3, type: 'A', first: 'C. first', second: 'D. second', third: 'E. third', expectedTailStart: 4 },
      { start: 12, type: 'A', first: 'L. first', second: 'M. second', third: 'N. third', expectedTailStart: 13 },
    ];
    for (const testCase of cases) {
      const editor = makeJson(alphaOrdered(testCase.start, testCase.type, ['first', 'second']));
      placeCaretInParagraph(editor, 'first', 0);
      typeText(editor, '[ ] ');
      expect(childTypes(editor.state.doc)).toEqual(['taskList', 'orderedList', 'paragraph']);
      const tail = editor.state.doc.child(1);
      expect(tail.attrs.start).toBe(testCase.expectedTailStart);
      expect(tail.attrs.type).toBe(testCase.type);
      expect(md(editor)).toBe(`- [ ] first\n\n${testCase.second}\n`);
      const fresh = expectCleanRoundTrip(editor);
      const freshTail = fresh.state.doc.child(1);
      expect(freshTail.attrs.start).toBe(testCase.expectedTailStart);
      expect(freshTail.attrs.type).toBe(testCase.type);
      placeCaretInParagraph(fresh, 'second', 'second'.length);
      pressEnter(fresh);
      typeText(fresh, 'third');
      expect(md(fresh)).toContain(testCase.third);
      const continuedTail = fresh.state.doc.child(1);
      expect(continuedTail.attrs.start).toBe(testCase.expectedTailStart);
      expect(continuedTail.attrs.type).toBe(testCase.type);
      const reopened = make(md(fresh));
      expect(docTree(reopened)).toBe(docTree(fresh));
      expect(md(reopened)).toBe(md(fresh));
    }
  });

  it('keeps genuine Roman lists after a task list as Roman instead of rewriting ci. to an alpha marker', () => {
    const sources = [
      'a. one\n\n- [x] task\n\nc. roman hundred\nci. roman hundred one\n',
      '1. one\n\n- [x] task\n\nc. roman hundred\nci. roman hundred one\n',
      'a. one\n\n- [x] t1\n\n- [ ] t2\n\nc. roman hundred\nci. roman hundred one\n',
      'a. one\n\n- [x] task\n\nC. roman hundred\nCI. roman hundred one\n',
    ];
    for (const source of sources) {
      const actual = make(source);
      const stock = make(source, true);
      expect(docTree(actual), `N2 Roman counterexample equals stock: ${JSON.stringify(source)}`).toBe(docTree(stock));
      expect(md(actual), `N2 Roman counterexample markdown equals stock: ${JSON.stringify(source)}`).toBe(md(stock));
      const orderedLists: ProseMirrorNode[] = [];
      actual.state.doc.forEach(child => {
        if (child.type.name === 'orderedList') orderedLists.push(child);
      });
      const tail = orderedLists.at(-1);
      expect(tail?.type.name).toBe('orderedList');
      expect(tail?.attrs).toMatchObject(source.includes('C. roman') ? { start: 100, type: 'I' } : { start: 100, type: 'i' });
      expect(listItems(tail as ProseMirrorNode).map(item => item.text)).toEqual(['roman hundred', 'roman hundred one']);
      expect(md(actual)).toContain(source.includes('C. roman') ? 'CI. roman hundred one' : 'ci. roman hundred one');
      const fresh = expectCleanRoundTrip(actual);
      expect(docTree(fresh)).toBe(docTree(stock));
    }
  });

  it('round-trips two-letter alpha first-item conversions and continues with the next alpha marker', () => {
    const cases: Array<{ source: string; expectedTailStart: number; expectedTailType: 'a' | 'A'; next: string }> = [
      { source: 'y. first\nz. second\naa. third\nab. fourth\n', expectedTailStart: 26, expectedTailType: 'a', next: 'ac. fifth' },
      { source: 'z. first\naa. second\nab. third\n', expectedTailStart: 27, expectedTailType: 'a', next: 'ac. fifth' },
      { source: 'aa. first\nab. second\nac. third\n', expectedTailStart: 28, expectedTailType: 'a', next: 'ad. fifth' },
      { source: 'Y. first\nZ. second\nAA. third\nAB. fourth\n', expectedTailStart: 26, expectedTailType: 'A', next: 'AC. fifth' },
    ];
    for (const testCase of cases) {
      const editor = make(testCase.source);
      placeCaretInParagraph(editor, 'first', 0);
      typeText(editor, '[ ] ');
      expect(childTypes(editor.state.doc)).toEqual(['taskList', 'orderedList', 'paragraph']);
      const tail = editor.state.doc.child(1);
      expect(tail.attrs.start, testCase.source).toBe(testCase.expectedTailStart);
      expect(tail.attrs.type, testCase.source).toBe(testCase.expectedTailType);
      const fresh = expectCleanRoundTrip(editor);
      const lastText = listItems(fresh.state.doc.child(1)).at(-1)?.text ?? '';
      placeCaretInParagraph(fresh, lastText, lastText.length);
      pressEnter(fresh);
      typeText(fresh, 'fifth');
      expect(md(fresh), testCase.source).toContain(testCase.next);
      const continued = fresh.state.doc.child(1);
      expect(continued.attrs.start).toBe(testCase.expectedTailStart);
      expect(continued.attrs.type).toBe(testCase.expectedTailType);
      const reopened = make(md(fresh));
      expect(docTree(reopened)).toBe(docTree(fresh));
      expect(md(reopened)).toBe(md(fresh));
    }
  });
});

describe('N6/N7: handwritten 4-space mixed lists and nested isolated alpha tails', () => {
  it('keeps handwritten 4-space task/ordered sibling mixes stable without rewriting their hierarchy', () => {
    // Stock already parses these task-first shapes as siblings.
    const stockIdentical = [
      '1. parent\n    - [ ] task\n    1. one\n    2. two\n2. next\n',
      'a. parent\n    - [x] task\n    i. roman one\n    ii. roman two\nb. next\n',
    ];
    for (const source of stockIdentical) {
      const actual = make(source);
      const stock = make(source, true);
      expect(docTree(actual), `N6 tree equals stock: ${JSON.stringify(source)}`).toBe(docTree(stock));
      expect(md(actual), `N6 canonical markdown equals stock: ${JSON.stringify(source)}`).toBe(md(stock));
      const fresh = expectCleanRoundTrip(actual);
      expect(docTree(fresh), `N6 reload equals stock: ${JSON.stringify(source)}`).toBe(docTree(stock));
    }
    // Ordered-first mixes are normalised to real siblings rather than being
    // folded into the preceding ordered item; the live tree is our canonical
    // reference and survives repeated saves in Lullquill.
    const orderedFirst: Array<{ source: string; expectedChildren: string[] }> = [
      {
        source: '1. parent\n    1. one\n    2. two\n    - [x] task\n2. next\n',
        expectedChildren: ['paragraph', 'orderedList', 'taskList'],
      },
      {
        source: '1. parent\n    - [ ] first\n    1. one\n    2. two\n    - [x] last\n2. next\n',
        expectedChildren: ['paragraph', 'taskList', 'orderedList', 'taskList'],
      },
    ];
    for (const { source, expectedChildren } of orderedFirst) {
      const actual = make(source);
      expect(childTypes(actual.state.doc.child(0).child(0)), source).toEqual(expectedChildren);
      const fresh = expectCleanRoundTrip(actual);
      expect(md(fresh), source).toBe(md(actual));
    }
  });

  it('keeps an isolated alpha tail inside a parent task item as alpha and continues with the next letter', () => {
    const cases = [
      { source: '- [x] parent\n  h. first\n  i. second\n', start: 9, type: 'a' as const, next: 'j. third' },
      { source: '- [x] parent\n  b. first\n  c. second\n', start: 3, type: 'a' as const, next: 'd. third' },
      { source: '- [ ] parent\n  H. first\n  I. second\n', start: 9, type: 'A' as const, next: 'J. third' },
    ];
    for (const testCase of cases) {
      const editor = make(testCase.source);
      placeCaretInParagraph(editor, 'first', 0);
      typeText(editor, '[ ] ');
      const tails: ProseMirrorNode[] = [];
      editor.state.doc.descendants(node => {
        if (node.type.name === 'orderedList') tails.push(node);
      });
      expect(tails, testCase.source).toHaveLength(1);
      expect(tails[0].attrs, testCase.source).toMatchObject({ start: testCase.start, type: testCase.type });
      expect(listItems(tails[0]).map(item => item.text), testCase.source).toEqual(['second']);
      const outer = editor.state.doc.child(0);
      expect(outer.type.name, testCase.source).toBe('taskList');
      expect(outer.firstChild?.attrs.checked, testCase.source).toBe(!testCase.source.includes('[ ] parent'));

      const fresh = expectCleanRoundTrip(editor);
      const freshTails: ProseMirrorNode[] = [];
      fresh.state.doc.descendants(node => {
        if (node.type.name === 'orderedList') freshTails.push(node);
      });
      expect(freshTails).toHaveLength(1);
      expect(freshTails[0].attrs, testCase.source).toMatchObject({ start: testCase.start, type: testCase.type });
      placeCaretInParagraph(fresh, 'second', 'second'.length);
      pressEnter(fresh);
      typeText(fresh, 'third');
      expect(md(fresh), testCase.source).toContain(testCase.next);
      const continuedTails: ProseMirrorNode[] = [];
      fresh.state.doc.descendants(node => {
        if (node.type.name === 'orderedList') continuedTails.push(node);
      });
      expect(continuedTails[0].attrs, testCase.source).toMatchObject({ start: testCase.start, type: testCase.type });
      const reopened = make(md(fresh));
      expect(docTree(reopened), testCase.source).toBe(docTree(fresh));
      expect(md(reopened), testCase.source).toBe(md(fresh));
    }
  });
});
