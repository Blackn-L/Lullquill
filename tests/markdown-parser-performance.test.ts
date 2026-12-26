import { Editor } from '@tiptap/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditorExtensions } from '../src/editor/extensions';

describe('Markdown block parsing', () => {
  let editor: Editor;

  beforeEach(() => {
    editor = new Editor({ element: null, extensions: createEditorExtensions() });
  });

  afterEach(() => editor.destroy());

  it.each([
    ['paragraph', 'Ordinary paragraph.', '\n\n'],
    ['heading', '# Heading', '\n'],
    ['table', 'Name | Value\n--- | ---\nExample | `a|b`', '\n\n'],
  ])('avoids splitting the remaining document at each %s', (type, block, separator) => {
    const count = 128;
    const source = Array(count).fill(block).join(separator);
    const split = vi.spyOn(String.prototype, 'split');
    try {
      const doc = editor.markdown!.parse(source);
      // Allow a document-wide pass, but catch repeated splits of large suffixes.
      const largeSplits = split.mock.contexts.filter(input => String(input).length > source.length / 2);
      expect(doc.content?.map(node => node.type)).toEqual(Array(count).fill(type));
      expect(largeSplits.length).toBeLessThanOrEqual(1);
    } finally {
      split.mockRestore();
    }
  });

  it.each([
    ['- [ ] ', false],
    ['  +\t[X]\t', true],
    ['*  [x]  ', true],
  ])('keeps nested tasks and plain siblings under %j', (marker, checked) => {
    const parsed = editor.markdown!.parse(`${marker}parent\n    - [ ] child\n    - plain`);
    const list = editor.schema.nodeFromJSON(parsed).child(0);
    expect(list.type.name).toBe('taskList');
    const item = list.child(0);
    expect(item.attrs.checked).toBe(checked);
    expect(item.child(0).textContent).toBe('parent');
    expect(item.child(1).type.name).toBe('taskList');
    expect(item.child(1).child(0).attrs.checked).toBe(false);
    expect(item.child(2).type.name).toBe('bulletList');
  });

  it('preserves code pipes in a single-column table with a bare header and the following heading', () => {
    const parsed = editor.markdown!.parse('Value\n| :---: |\n| `a|b` |\n\nAfter\n---');
    const doc = editor.schema.nodeFromJSON(parsed);
    const table = doc.child(0);
    expect(table.type.name).toBe('table');
    const cell = table.child(1).child(0);
    expect(cell.attrs.align).toBe('center');
    expect(cell.textContent).toBe('a|b');
    expect(doc.child(1).type.name).toBe('heading');
    expect(doc.child(1).textContent).toBe('After');
  });
});
