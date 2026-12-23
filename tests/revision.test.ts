import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import { createEditorExtensions } from '../src/editor/extensions';
import { RevisionTracker } from '../src/lib/revision';
import { WELCOME_MARKDOWN } from '../src/lib/welcome';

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
  });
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

describe('RevisionTracker', () => {
  it('tracks edits structurally without serializing and returns clean after undo', () => {
    const editor = makeEditor(WELCOME_MARKDOWN);
    const tracker = new RevisionTracker();
    tracker.markSaved(editor.state.doc);

    expect(tracker.isDirty(editor.state.doc)).toBe(false);
    const initialVisits = tracker.visits;
    expect(initialVisits).toBeGreaterThan(20);

    // Insert at the very end: only the last block and its ancestors change.
    const end = editor.state.doc.content.size - 1;
    editor.commands.insertContentAt(end, '新改动');
    const edited = editor.state.doc;
    expect(tracker.isDirty(edited)).toBe(true);
    expect(tracker.visits - initialVisits).toBeLessThan(12);

    // Repeated checks of the same immutable snapshot hit the cache.
    const afterEditVisits = tracker.visits;
    expect(tracker.isDirty(edited)).toBe(true);
    expect(tracker.visits).toBe(afterEditVisits);

    expect(editor.commands.undo()).toBe(true);
    expect(tracker.isDirty(editor.state.doc)).toBe(false);
  });

  it('uses a new baseline after save and keeps the saved snapshot immutable', () => {
    const editor = makeEditor('# 标题\n\n正文');
    const tracker = new RevisionTracker();
    tracker.markSaved(editor.state.doc);

    editor.commands.insertContentAt(editor.state.doc.content.size - 1, 'A');
    const savedSnapshot = editor.state.doc;
    tracker.markSaved(savedSnapshot);
    expect(tracker.isDirty(editor.state.doc)).toBe(false);

    editor.commands.insertContentAt(editor.state.doc.content.size - 1, 'B');
    expect(tracker.isDirty(editor.state.doc)).toBe(true);
    // The snapshot taken before the later edit is still clean against itself.
    expect(tracker.isDirty(savedSnapshot)).toBe(false);
  });

  it('detects attribute and mark changes, not only plain text', () => {
    const editor = makeEditor('一段文字');
    const tracker = new RevisionTracker();
    tracker.markSaved(editor.state.doc);

    editor.commands.selectAll();
    editor.commands.setMark('link', { href: 'https://example.com/a' });
    const linked = editor.state.doc;
    expect(tracker.isDirty(linked)).toBe(true);

    editor.commands.setMark('link', { href: 'https://example.com/b' });
    expect(tracker.isDirty(editor.state.doc)).toBe(true);

    // Re-applying the same attributes and marks is structurally identical.
    tracker.markSaved(linked);
    expect(tracker.isDirty(linked)).toBe(false);
  });

  it('treats an independently parsed identical document as clean', () => {
    const first = makeEditor('# 标题\n\n- [x] 任务\n- [ ] 待办');
    const second = makeEditor('# 标题\n\n- [x] 任务\n- [ ] 待办');
    const tracker = new RevisionTracker();
    tracker.markSaved(first.state.doc);
    expect(tracker.isDirty(second.state.doc)).toBe(false);
  });

  it('stays dirty until a baseline exists', () => {
    const editor = makeEditor('');
    const tracker = new RevisionTracker();
    expect(tracker.isDirty(editor.state.doc)).toBe(true);
  });
});
