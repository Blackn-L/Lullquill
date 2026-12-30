import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { createEditorExtensions, settleTrailingNode, withTrailingParagraph } from '../src/editor/extensions';
import { normalizeMarkdown } from '../src/lib/markdown';
import { RevisionTracker } from '../src/lib/revision';

const editors: Editor[] = [];
const elements: HTMLElement[] = [];

interface Mounted {
  editor: Editor;
  updates: () => number;
}

/** Mirror app.mountEditor: real extensions + markdown content, not yet settled. */
function makeEditor(markdown: string): Mounted {
  const element = document.createElement('div');
  document.body.appendChild(element);
  let updates = 0;
  const editor = new Editor({
    element,
    extensions: createEditorExtensions(),
    content: markdown,
    contentType: 'markdown',
    autofocus: false,
    onUpdate: () => {
      updates += 1;
    },
  });
  editors.push(editor);
  elements.push(element);
  return { editor, updates: () => updates };
}

function childNames(doc: ProseMirrorNode): string[] {
  const names: string[] = [];
  doc.forEach(child => names.push(child.type.name));
  return names;
}

afterEach(() => {
  while (editors.length) {
    editors.pop()?.destroy();
  }
  while (elements.length) {
    elements.pop()?.remove();
  }
});

// Every fixture ends with a block that StarterKit's TrailingNode does not
// treat as a safe final block, so a mounted editor appends a trailing paragraph.
// A standalone image is not such a block: it is inline inside a paragraph.
const TRAILING_BLOCK_FIXTURES: Array<{ name: string; markdown: string; lastBlock: string }> = [
  { name: 'heading', markdown: '# 标题\n', lastBlock: 'heading' },
  { name: 'bullet list', markdown: '- 一\n- 二\n', lastBlock: 'bulletList' },
  { name: 'ordered list', markdown: '1. 一\n2. 二\n', lastBlock: 'orderedList' },
  { name: 'task list', markdown: '- [ ] 待办\n- [x] 完成\n', lastBlock: 'taskList' },
  { name: 'code block', markdown: '```js\nconst a = 1;\n```\n', lastBlock: 'codeBlock' },
  { name: 'thematic break', markdown: '---\n', lastBlock: 'horizontalRule' },
  { name: 'table', markdown: '| A | B |\n| --- | --- |\n| 1 | 2 |\n', lastBlock: 'table' },
  { name: 'blockquote', markdown: '> 引用\n', lastBlock: 'blockquote' },
];

describe('clean load baseline with TrailingNode', () => {
  it('settles the trailing paragraph without an update and stays clean through focus and selection-only transactions', () => {
    for (const fixture of TRAILING_BLOCK_FIXTURES) {
      const { editor, updates } = makeEditor(fixture.markdown);
      const before = childNames(editor.state.doc);
      expect(before[before.length - 1], `${fixture.name}: fixture ends in the expected block`).toBe(fixture.lastBlock);

      const changed = settleTrailingNode(editor);
      expect(changed, `${fixture.name}: trailing paragraph was materialised`).toBe(true);
      expect(updates(), `${fixture.name}: settling must not emit update`).toBe(0);

      const baselineDoc = editor.state.doc;
      expect(childNames(baselineDoc), `${fixture.name}: original blocks preserved before the trailing paragraph`).toEqual([
        ...before,
        'paragraph',
      ]);
      expect(baselineDoc.lastChild?.textContent).toBe('');
      const canonical = normalizeMarkdown(editor.getMarkdown());

      const tracker = new RevisionTracker();
      tracker.markSaved(baselineDoc);
      expect(tracker.isDirty(editor.state.doc)).toBe(false);

      // Focus, a no-op selection transaction and click-like caret moves all
      // dispatch root transactions. None of them may append or mark dirty.
      editor.commands.focus();
      editor.view.dispatch(editor.state.tr.setSelection(editor.state.selection));
      const caret = editor.state.doc.content.size - 1;
      editor.commands.setTextSelection(caret);
      editor.view.dispatch(editor.state.tr.setSelection(editor.state.selection));
      editor.commands.focus('start');
      editor.commands.focus('end');

      expect(tracker.isDirty(editor.state.doc), `${fixture.name}: untouched after focus/selection`).toBe(false);
      expect(updates(), `${fixture.name}: selection-only transactions must not emit update`).toBe(0);
      expect(childNames(editor.state.doc)).toEqual(childNames(baselineDoc));
      expect(normalizeMarkdown(editor.getMarkdown())).toBe(canonical);
    }
  });

  it('keeps a standalone image inside its paragraph, so it ends the document like any paragraph', () => {
    const markdown = '![图](https://example.com/a.png)\n';
    const { editor, updates } = makeEditor(markdown);
    const before = childNames(editor.state.doc);
    expect(before).toEqual(['paragraph']);
    const paragraph = editor.state.doc.firstChild!;
    expect(paragraph.childCount).toBe(1);
    expect(paragraph.firstChild?.type.name).toBe('image');
    expect(paragraph.type.validContent(paragraph.content)).toBe(true);
    expect(() => editor.state.doc.check()).not.toThrow();

    // A paragraph is already a safe final block: TrailingNode adds nothing,
    // so no transaction runs and the load stays clean.
    expect(settleTrailingNode(editor)).toBe(false);
    expect(childNames(editor.state.doc)).toEqual(['paragraph']);
    expect(updates()).toBe(0);
    const tracker = new RevisionTracker();
    tracker.markSaved(editor.state.doc);
    editor.commands.focus();
    editor.view.dispatch(editor.state.tr.setSelection(editor.state.selection));
    expect(tracker.isDirty(editor.state.doc)).toBe(false);
    expect(updates()).toBe(0);
    expect(normalizeMarkdown(editor.getMarkdown())).toBe(markdown);
  });

  it('leaves paragraph-ending documents untouched and clean', () => {
    const { editor, updates } = makeEditor('正文\n');
    const before = editor.state.doc;
    expect(settleTrailingNode(editor)).toBe(false);
    expect(editor.state.doc).toBe(before);
    const tracker = new RevisionTracker();
    tracker.markSaved(editor.state.doc);

    editor.commands.focus();
    editor.view.dispatch(editor.state.tr.setSelection(editor.state.selection));
    expect(tracker.isDirty(editor.state.doc)).toBe(false);
    expect(updates()).toBe(0);
    expect(childNames(editor.state.doc)).toEqual(['paragraph']);
  });

  it('marks real typing dirty immediately and undo returns to the clean baseline without undoing normalisation', () => {
    for (const fixture of TRAILING_BLOCK_FIXTURES) {
      const { editor, updates } = makeEditor(fixture.markdown);
      settleTrailingNode(editor);
      const tracker = new RevisionTracker();
      tracker.markSaved(editor.state.doc);
      const baselineDoc = editor.state.doc;
      const baselineMarkdown = normalizeMarkdown(editor.getMarkdown());

      // Type into the trailing paragraph the plugin created after the block.
      editor.commands.insertContentAt(editor.state.doc.content.size - 1, '继续写');
      expect(updates(), `${fixture.name}: real input emits update`).toBe(1);
      expect(tracker.isDirty(editor.state.doc), `${fixture.name}: real input is dirty`).toBe(true);
      const editedMarkdown = normalizeMarkdown(editor.getMarkdown());
      expect(editedMarkdown.endsWith('继续写\n'), `${fixture.name}: text lands after the final block`).toBe(true);
      expect(editedMarkdown).not.toBe(baselineMarkdown);

      expect(editor.commands.undo()).toBe(true);
      expect(tracker.isDirty(editor.state.doc), `${fixture.name}: undo back to baseline is clean`).toBe(false);
      expect(editor.state.doc.eq(baselineDoc)).toBe(true);
      expect(normalizeMarkdown(editor.getMarkdown())).toBe(baselineMarkdown);
      expect(childNames(editor.state.doc).at(-1), `${fixture.name}: trailing paragraph survives undo`).toBe('paragraph');

      // The baseline paragraph was never pushed onto the undo stack, so a
      // further undo is a no-op and cannot silently dirty the document.
      const settledMarkdown = normalizeMarkdown(editor.getMarkdown());
      editor.commands.undo();
      expect(tracker.isDirty(editor.state.doc), `${fixture.name}: undo below baseline stays clean`).toBe(false);
      expect(normalizeMarkdown(editor.getMarkdown())).toBe(settledMarkdown);
    }
  });

  it('keeps a real Enter keypress dirty after the trailing paragraph is settled', () => {
    const { editor, updates } = makeEditor('```js\nconst a = 1;\n```\n');
    settleTrailingNode(editor);
    const tracker = new RevisionTracker();
    tracker.markSaved(editor.state.doc);

    editor.commands.focus('end');
    editor.commands.enter();
    expect(updates()).toBeGreaterThan(0);
    expect(tracker.isDirty(editor.state.doc)).toBe(true);
    expect(childNames(editor.state.doc).filter(name => name === 'paragraph').length).toBeGreaterThanOrEqual(2);
  });

  it('re-bases after save: saved edits are clean, later edits are dirty and undo returns to the saved baseline', () => {
    const { editor } = makeEditor('# 标题\n');
    settleTrailingNode(editor);
    const tracker = new RevisionTracker();
    tracker.markSaved(editor.state.doc);

    editor.commands.insertContentAt(editor.state.doc.content.size - 1, '第一段修改');
    const savedDoc = editor.state.doc;
    const savedMarkdown = normalizeMarkdown(editor.getMarkdown());
    tracker.markSaved(savedDoc);
    expect(tracker.isDirty(editor.state.doc)).toBe(false);

    // Saving does not close the history group; start a separate typing burst
    // so one undo returns to the saved snapshot rather than before the save.
    editor.view.dispatch(closeHistory(editor.state.tr));
    editor.commands.insertContentAt(editor.state.doc.content.size - 1, '第二段修改');
    expect(tracker.isDirty(editor.state.doc)).toBe(true);
    expect(editor.commands.undo()).toBe(true);
    expect(tracker.isDirty(editor.state.doc)).toBe(false);
    expect(normalizeMarkdown(editor.getMarkdown())).toBe(savedMarkdown);
    expect(editor.state.doc.eq(savedDoc)).toBe(true);
  });

  it('keeps parsed baselines and source-mode remounts aligned with the mounted editor', () => {
    for (const fixture of TRAILING_BLOCK_FIXTURES) {
      const first = makeEditor(fixture.markdown);
      settleTrailingNode(first.editor);
      const tracker = new RevisionTracker();
      tracker.markSaved(first.editor.state.doc);
      const canonical = normalizeMarkdown(first.editor.getMarkdown());

      // app.docFromMarkdown builds baselines from parsed Markdown; they must
      // carry the same trailing paragraph as the mounted editor.
      const parsed = first.editor.markdown?.parse(fixture.markdown);
      expect(parsed, `${fixture.name}: markdown parser available`).toBeTruthy();
      const parsedBaseline = withTrailingParagraph(first.editor.schema.nodeFromJSON(parsed));
      expect(childNames(parsedBaseline), `${fixture.name}: parsed baseline shape`).toEqual(
        childNames(first.editor.state.doc),
      );
      expect(tracker.isDirty(parsedBaseline), `${fixture.name}: parsed baseline is clean`).toBe(false);

      // exitSourceMode remounts from serialized Markdown without re-marking
      // the tracker baseline: the settled remount must still be clean.
      const remounted = makeEditor(canonical);
      settleTrailingNode(remounted.editor);
      expect(childNames(remounted.editor.state.doc)).toEqual(childNames(first.editor.state.doc));
      expect(tracker.isDirty(remounted.editor.state.doc), `${fixture.name}: source remount is clean`).toBe(false);
      expect(normalizeMarkdown(remounted.editor.getMarkdown())).toBe(canonical);

      // Save the typed content, then remount from the saved Markdown (source
      // save baseline is parsed, not the live rich doc): still clean.
      first.editor.commands.insertContentAt(first.editor.state.doc.content.size - 1, '新内容');
      tracker.markSaved(first.editor.state.doc);
      const savedMarkdown = normalizeMarkdown(first.editor.getMarkdown());
      const savedRemount = makeEditor(savedMarkdown);
      settleTrailingNode(savedRemount.editor);
      expect(tracker.isDirty(savedRemount.editor.state.doc), `${fixture.name}: saved source remount is clean`).toBe(
        false,
      );
      expect(normalizeMarkdown(savedRemount.editor.getMarkdown())).toBe(savedMarkdown);
    }
  });

  it('withTrailingParagraph is idempotent and still reports real edits to earlier blocks as dirty', () => {
    const { editor } = makeEditor('# 标题\n');
    settleTrailingNode(editor);
    expect(withTrailingParagraph(editor.state.doc)).toBe(editor.state.doc);
    const tracker = new RevisionTracker();
    tracker.markSaved(editor.state.doc);

    // Editing the heading itself (not only the trailing paragraph) is dirty.
    editor.commands.insertContentAt(3, '改');
    expect(tracker.isDirty(editor.state.doc)).toBe(true);
    expect(childNames(editor.state.doc)).toEqual(['heading', 'paragraph']);
    expect(editor.commands.undo()).toBe(true);
    expect(tracker.isDirty(editor.state.doc)).toBe(false);
  });
});
