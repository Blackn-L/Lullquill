import type { Editor } from '@tiptap/core';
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

export function sourceReadingPosition(textarea: HTMLTextAreaElement): ReadingPosition {
  const { scrollTop, clientHeight, selectionDirection, selectionStart, selectionEnd } = textarea;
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
  });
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
