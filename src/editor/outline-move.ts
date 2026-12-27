import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { extractSourceHeadings, type SourceHeading } from '../lib/markdown';
import { dispatchBlockEdit } from './block-edit';
import { replaceTextareaRangeUndoable } from './source-edit';

interface Heading {
  level: number;
  /** Counts towards outline indices, but belongs to its enclosing block. */
  nested?: boolean;
}

type Side = 'before' | 'after';

function independent(headings: readonly Heading[], index: number): boolean {
  const heading = headings[index];
  return Number.isInteger(index) && !!heading && !heading.nested &&
    Number.isInteger(heading.level) && heading.level >= 1 && heading.level <= 6;
}

// The first non-descendant is either a sibling or the edge of this parent.
function boundary(headings: readonly Heading[], from: number, delta: -1 | 1): number {
  let index = from + delta;
  while (headings[index] && (headings[index].nested || headings[index].level > headings[from].level)) {
    index += delta;
  }
  return index;
}

export function outlineMoveTarget(headings: readonly Heading[], from: number, delta: -1 | 1): number | null {
  if (!independent(headings, from) || (delta !== -1 && delta !== 1)) return null;
  const index = boundary(headings, from, delta);
  return headings[index]?.level === headings[from].level ? index : null;
}

// Every move swaps two adjoining ranges [start, middle) and [middle, end).
// Count all outline entries in both ranges, including descendants and duplicates.
function moveRanges(headings: readonly Heading[], from: number, to: number, side: Side) {
  if (from === to || !independent(headings, from) || !independent(headings, to)) return null;
  if (headings[from].level !== headings[to].level || (side !== 'before' && side !== 'after')) return null;
  for (let i = Math.min(from, to) + 1; i < Math.max(from, to); i++) {
    if (!headings[i].nested && headings[i].level < headings[from].level) return null;
  }

  const insert = side === 'before' ? to : boundary(headings, to, 1);
  const after = boundary(headings, from, 1);
  if (insert === from || insert === after) return null;
  if (insert < from) return { start: insert, middle: from, end: after, newIndex: insert };
  return { start: from, middle: after, end: insert, newIndex: from + (insert - after) };
}

export function canMoveOutline(headings: readonly Heading[], from: number, to: number, side: Side): boolean {
  return moveRanges(headings, from, to, side) !== null;
}

function richHeadings(doc: PMNode) {
  const headings: Array<Heading & { pos: number }> = [];
  doc.descendants((node, pos, parent) => {
    if (node.type.name === 'heading') {
      headings.push({ level: Number(node.attrs.level) || 1, pos, nested: parent !== doc });
    }
    return !node.isTextblock;
  });
  return headings;
}

function sourceHeadings(editor: Editor, text: string): Array<SourceHeading & Heading> | null {
  const headings = extractSourceHeadings(text);
  // A two-space list continuation can look exactly like an independent ATX
  // heading to the outline scan. Only consult the block lexer for indentation.
  if (!headings.some(heading => text[heading.pos] === ' ')) return headings;
  const topLevel = new Set<number>();
  try {
    const markdown = editor.markdown;
    if (!markdown) return null;
    let offset = 0;
    for (const token of markdown.instance.lexer(text)) {
      if (!text.startsWith(token.raw, offset)) return null;
      if (token.type === 'heading') topLevel.add(offset);
      offset += token.raw.length;
    }
  } catch {
    return null;
  }
  return headings.map(heading => ({ ...heading, nested: !topLevel.has(heading.pos) }));
}

// Keep the separator between sections and the exact EOF suffix in place.
// Trailing spaces on the last content line can be a Markdown hard break.
function contentEnd(text: string, end: number): number {
  while (end > 0) {
    const newline = text.lastIndexOf('\n', end - 1);
    if (newline < 0 || /[^ \t]/.test(text.slice(newline + 1, end))) break;
    end = newline;
  }
  return end;
}

export function moveOutlineSection(
  editor: Editor,
  source: HTMLTextAreaElement | null,
  from: number,
  to: number,
  side: Side,
): number | null {
  if (source) {
    const text = source.value;
    const headings = sourceHeadings(editor, text);
    if (!headings) return null;
    const move = moveRanges(headings, from, to, side);
    if (!move) return null;
    const start = headings[move.start].pos;
    const middle = headings[move.middle].pos;
    const leftEnd = contentEnd(text, middle);
    const end = contentEnd(text, headings[move.end]?.pos ?? text.length);
    const replacement = text.slice(middle, end) + text.slice(leftEnd, middle) + text.slice(start, leftEnd);

    // A new neighbour can pull an indented heading into a list, or an
    // unfinished fence at EOF can swallow the chapters now following it.
    const next = text.slice(0, start) + replacement + text.slice(end);
    const reordered = sourceHeadings(editor, next);
    if (!reordered || reordered.length !== headings.length) return null;
    const expected = headings.slice(0, move.start).concat(
      headings.slice(move.middle, move.end),
      headings.slice(move.start, move.middle),
      headings.slice(move.end),
    );
    if (reordered.some((heading, i) => heading.nested !== expected[i].nested ||
      heading.level !== expected[i].level || heading.text !== expected[i].text)) return null;

    if (!replaceTextareaRangeUndoable(source, start, end, replacement).changed) return null;
    const moved = reordered[move.newIndex];
    const markerEnd = next.indexOf('#', moved.pos) + moved.level;
    const caret = next.indexOf(moved.text, markerEnd);
    source.focus({ preventScroll: true });
    source.setSelectionRange(caret, caret);
    return move.newIndex;
  }

  if (editor.isDestroyed || !editor.isEditable) return null;
  const { doc, tr } = editor.state;
  const headings = richHeadings(doc);
  const move = moveRanges(headings, from, to, side);
  if (!move) return null;
  const start = headings[move.start].pos;
  const middle = headings[move.middle].pos;
  // Keep StarterKit's empty trailing caret paragraph at EOF across repeated moves.
  const last = doc.lastChild;
  const trailing = last?.type.name === 'paragraph' && !last.content.size ? last.nodeSize : 0;
  const end = headings[move.end]?.pos ?? doc.content.size - trailing;
  const left = doc.content.cut(start, middle);
  const right = doc.content.cut(middle, end);
  tr.replaceWith(start, end, right.append(left));
  if (tr.doc.eq(doc)) return null;
  const caret = start + (from < to ? right.size : 0) + 1;
  tr.setSelection(TextSelection.create(tr.doc, caret));
  dispatchBlockEdit(editor.view, tr.scrollIntoView());
  editor.view.focus();
  return move.newIndex;
}
