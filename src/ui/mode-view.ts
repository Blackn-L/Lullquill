import type { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { sourcePositions } from '../editor/source-positions';
import type { SourceViewRange } from '../lib/close-active';
import { measureSource } from './source-layout';

interface ReadingPosition {
  offset: number;
  top: number;
}

// A reader can scroll far from the selection. Anchor the visible passage
// independently in that case, keeping the real selection for the next edit.
export function richReadingPosition(editor: Editor, pane: HTMLElement): ReadingPosition {
  const { view, state } = editor;
  const rect = pane.getBoundingClientRect();
  let pos = state.selection.head;
  let top = view.coordsAtPos(pos).top - rect.top;
  if (top < 0 || top >= pane.clientHeight) {
    const visible = view.posAtCoords({ left: rect.left + rect.width / 2, top: rect.top + rect.height * 0.3 });
    if (visible) {
      pos = visible.pos;
      top = view.coordsAtPos(pos).top - rect.top;
    }
  }
  return { offset: pos, top };
}

export function sourceRangeForRichView(
  editor: Editor,
  textarea: HTMLTextAreaElement,
  reading: ReadingPosition,
): SourceViewRange {
  const { doc, selection } = editor.state;
  const { toSource } = sourcePositions(doc, textarea.value);
  const start = toSource(selection.from);
  const end = selection.empty ? start : toSource(selection.to, true);
  const scrollTop = measureSource(textarea, top => top(toSource(reading.offset)) - reading.top);
  return {
    selectionStart: start,
    selectionEnd: end,
    selectionDirection: selection.anchor > selection.head ? 'backward' : 'forward',
    scrollTop,
  };
}

export function sourceReadingPosition(
  textarea: HTMLTextAreaElement,
  width = textarea.clientWidth,
  scrollTop = textarea.scrollTop,
): ReadingPosition {
  const { clientHeight, selectionDirection, selectionStart, selectionEnd } = textarea;
  const head = selectionDirection === 'backward' ? selectionStart : selectionEnd;
  return measureSource(textarea, top => {
    const y = top(head) - scrollTop;
    if (y >= 0 && y < clientHeight) return { offset: head, top: y };
    // Search rendered lines rather than counting newlines: long paragraphs wrap.
    const target = scrollTop + clientHeight * 0.3;
    let low = 0;
    let high = textarea.textLength;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (top(mid) < target) low = mid + 1;
      else high = mid;
    }
    return { offset: low, top: top(low) - scrollTop };
  }, width);
}

/** Width changes rewrap all the lines above the reader. Keep a text position
 * rather than a percentage, which drifts on mixed prose, code and tables. */
export function trackReadingPosition(
  pane: HTMLElement,
  surface: HTMLElement,
  source: HTMLTextAreaElement,
  getEditor: () => Editor | null,
): () => void {
  let richWidth = surface.clientWidth;
  let sourceWidth = source.clientWidth;
  let sourceTop = source.scrollTop;
  let richAnchor: (ReadingPosition & { doc: ProseMirrorNode; scrollTop: number }) | null = null;
  let sourceAnchor: (ReadingPosition & { doc: ProseMirrorNode }) | null = null;

  function rememberSource() {
    // Some engines already adjust scrollTop during textarea reflow.
    if (source.clientWidth !== sourceWidth) return;
    if (sourceTop !== source.scrollTop) sourceAnchor = null;
    sourceTop = source.scrollTop;
  }

  function resetSourceAnchor() {
    sourceAnchor = null;
  }

  function rememberRich() {
    const editor = getEditor();
    if (!editor || !source.hidden || !pane.scrollTop) {
      richAnchor = null;
      return;
    }
    // Layout can emit a scroll event before ResizeObserver delivers the new width.
    if (surface.clientWidth !== richWidth) return;
    if (richAnchor?.doc === editor.state.doc && richAnchor.scrollTop === pane.scrollTop) return;
    const reading = richReadingPosition(editor, pane);
    richAnchor = reading.top >= 0 && reading.top < pane.clientHeight
      ? { ...reading, doc: editor.state.doc, scrollTop: pane.scrollTop }
      : null;
  }

  const observer = new ResizeObserver(() => {
    const nextRichWidth = surface.clientWidth;
    const nextSourceWidth = source.clientWidth;
    const editor = getEditor();
    if (!nextRichWidth || richAnchor?.doc !== editor?.state.doc) richAnchor = null;
    if (nextRichWidth !== richWidth && editor && richAnchor) {
      const top = editor.view.coordsAtPos(richAnchor.offset).top - pane.getBoundingClientRect().top;
      pane.scrollTop += top - richAnchor.top;
      richAnchor.scrollTop = pane.scrollTop;
    }
    if (!nextSourceWidth || sourceAnchor?.doc !== editor?.state.doc) sourceAnchor = null;
    if (editor && sourceWidth && nextSourceWidth && nextSourceWidth !== sourceWidth && sourceTop) {
      // A textarea can be measured at its old width on demand. Keep this
      // full-text layout off the input and scrolling paths.
      const reading = sourceAnchor ?? sourceReadingPosition(source, sourceWidth, sourceTop);
      sourceAnchor = { ...reading, doc: editor.state.doc };
      source.scrollTop = measureSource(source, top => top(reading.offset) - reading.top);
    }
    richWidth = nextRichWidth;
    sourceWidth = nextSourceWidth;
    sourceTop = source.scrollTop;
  });
  pane.addEventListener('scroll', rememberRich, { passive: true });
  source.addEventListener('scroll', rememberSource, { passive: true });
  source.addEventListener('input', resetSourceAnchor);
  source.addEventListener('selectionchange', resetSourceAnchor);
  observer.observe(surface);
  observer.observe(source);
  return () => {
    observer.disconnect();
    pane.removeEventListener('scroll', rememberRich);
    source.removeEventListener('scroll', rememberSource);
    source.removeEventListener('input', resetSourceAnchor);
    source.removeEventListener('selectionchange', resetSourceAnchor);
  };
}

export function restoreRichView(
  editor: Editor,
  pane: HTMLElement,
  source: SourceViewRange & { rawText: string },
  reading: ReadingPosition,
): void {
  const { doc, tr } = editor.state;
  const { toRich } = sourcePositions(doc, source.rawText);
  const start = doc.resolve(toRich(source.selectionStart));
  const end = doc.resolve(toRich(source.selectionEnd));
  const [anchor, head] = source.selectionDirection === 'backward' ? [end, start] : [start, end];
  const selection = end.pos === start.pos + 1 && start.nodeAfter?.type.name === 'image'
    ? new NodeSelection(start)
    : TextSelection.between(anchor, head);
  editor.view.dispatch(tr.setSelection(selection).setMeta('addToHistory', false));
  editor.view.focus();
  const top = editor.view.coordsAtPos(toRich(reading.offset)).top - pane.getBoundingClientRect().top;
  pane.scrollTop += top - reading.top;
}
