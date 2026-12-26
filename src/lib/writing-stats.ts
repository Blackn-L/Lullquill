import type { Editor } from '@tiptap/core';
import { countTextStats, formatStats, type TextStats } from './text';
import '../styles/word-stats.css';

/** Count the literal selection on the visible surface. Typing with a collapsed
 * caret must not read the textarea value, serialize the document or parse Markdown. */
export function selectionStats(editor: Editor | null, source: HTMLTextAreaElement | null): TextStats | null {
  if (source) {
    const { selectionStart, selectionEnd } = source;
    if (selectionStart === selectionEnd) return null;
    return countTextStats(source.value.slice(selectionStart, selectionEnd));
  }
  if (!editor || editor.state.selection.empty) return null;
  const { doc, selection } = editor.state;
  // A table selection can span several disjoint cell ranges.
  const text = selection.ranges.map(({ $from, $to }) => doc.textBetween($from.pos, $to.pos, '\n', ' '));
  return countTextStats(text.join('\n'));
}

export function formatWritingStats(
  total: TextStats,
  editor: Editor | null,
  source: HTMLTextAreaElement | null,
): string {
  const selected = selectionStats(editor, source);
  return selected ? `选区 ${formatStats(selected)}` : formatStats(total);
}
