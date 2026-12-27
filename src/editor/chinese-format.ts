import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { TextSelection, type Transaction } from '@tiptap/pm/state';
import { StepMap } from '@tiptap/pm/transform';
import { dispatchBlockEdit } from './block-edit';
import { markdownEdits } from './chinese-format-markdown';
import { textEdits, type ChineseFormatOptions, type FormatEdit } from './chinese-format-text';
import { replaceTextareaRangeUndoable } from './source-edit';

interface Change {
  before: string;
  after: string;
}

interface ChineseFormatPlan {
  changes: Change[];
  apply(): boolean;
}

// A space belongs to the selection only when both neighbours are selected.
function inside(edit: FormatEdit, from: number, to: number): boolean {
  return edit.from === edit.to
    ? edit.from > from && edit.from < to
    : edit.from >= from && edit.to <= to;
}

function rewrite(text: string, edits: FormatEdit[], from = 0, to = text.length, base = 0): string {
  let result = '';
  let cursor = from;
  for (const edit of edits) {
    result += text.slice(cursor - base, edit.from - base) + edit.text;
    cursor = edit.to;
  }
  return result + text.slice(cursor - base, to - base);
}

// Batched replacements have coarser step maps than the actual character edits.
// Retain the original offsets to map selections inside a rewritten passage.
function positionMap(edits: FormatEdit[]): StepMap {
  return new StepMap(edits.flatMap(edit => [edit.from, edit.to - edit.from, edit.text.length]));
}

function sourcePlan(source: HTMLTextAreaElement, options: ChineseFormatOptions, selectionOnly: boolean): ChineseFormatPlan {
  const original = source.value;
  const from = selectionOnly ? source.selectionStart : 0;
  const to = selectionOnly ? source.selectionEnd : original.length;
  const edits = markdownEdits(original, options).filter(edit => inside(edit, from, to));
  const changes: Change[] = [];
  let index = 0;
  while (index < edits.length) {
    const first = index;
    const pos = edits[first].from;
    const lineStart = original.lastIndexOf('\n', pos - 1) + 1;
    const newline = original.indexOf('\n', pos);
    const lineEnd = newline < 0 ? original.length : newline;
    while (index < edits.length && edits[index].from < lineEnd) index++;
    changes.push({
      before: original.slice(lineStart, lineEnd),
      after: rewrite(original, edits.slice(first, index), lineStart, lineEnd),
    });
  }

  return {
    changes,
    apply() {
      if (!edits.length || source.value !== original) return false;
      const { selectionStart, selectionEnd, selectionDirection, scrollTop, scrollLeft } = source;
      const result = replaceTextareaRangeUndoable(source, from, to, rewrite(original, edits, from, to));
      if (!result.changed) return false;
      const map = positionMap(edits);
      source.setSelectionRange(
        map.map(selectionStart, 1),
        map.map(selectionEnd, selectionStart === selectionEnd ? 1 : -1),
        selectionDirection,
      );
      source.scrollTop = scrollTop;
      source.scrollLeft = scrollLeft;
      return true;
    },
  };
}

// One replacement per changed text node. A separate step for each character
// would keep thousands of intermediate documents alive through dispatch/undo.
function replaceTextNodes(tr: Transaction, edits: FormatEdit[]) {
  let end = edits.length;
  while (end > 0) {
    const last = edits[end - 1];
    const pos = tr.before.resolve(last.from);
    const node = pos.parent.child(pos.index());
    const base = last.from - pos.textOffset;
    let first = end - 1;
    while (first > 0 && edits[first - 1].from >= base) first--;

    const initial = edits[first];
    const content: PMNode[] = [];
    const { schema } = node.type;
    // A boundary space sits outside **bold** or [links](...), but keeps
    // enclosing marks shared by both sides.
    const boundary = initial.from === base && initial.from === initial.to;
    if (boundary) {
      const previous = pos.parent.child(pos.index() - 1);
      const common = node.marks.filter(mark => mark.isInSet(previous.marks));
      content.push(schema.text(initial.text, common));
    }
    const rest = edits.slice(boundary ? first + 1 : first, end);
    if (rest.length) {
      const text = rewrite(node.text!, rest, initial.from, last.to, base);
      content.push(schema.text(text, node.marks));
    }
    tr.replaceWith(initial.from, last.to, content);
    end = first;
  }
}

function richPlan(editor: Editor, options: ChineseFormatOptions, selectionOnly: boolean): ChineseFormatPlan {
  const { doc, selection } = editor.state;
  const edits: FormatEdit[] = [];
  const changes: Change[] = [];
  doc.descendants((block, pos) => {
    if (block.type.spec.code || block.isAtom) return false;
    if (!block.isTextblock) return true;
    let before = '';
    let after = '';
    let run = '';
    let start = pos + 1;
    function flush() {
      if (!run) return;
      const local: FormatEdit[] = [];
      for (const edit of textEdits(run, options)) {
        const absolute = { from: start + edit.from, to: start + edit.to, text: edit.text };
        if (selectionOnly && !selection.ranges.some(range => inside(absolute, range.$from.pos, range.$to.pos))) continue;
        local.push(edit);
        edits.push(absolute);
      }
      before += run;
      after += rewrite(run, local);
      run = '';
    }
    block.forEach((child, offset) => {
      if (child.isText && !child.marks.some(mark => mark.type.spec.code)) {
        if (!run) start = pos + 1 + offset;
        run += child.text;
      } else {
        flush();
        const literal = child.text ?? child.attrs.raw ?? (child.type.name === 'hardBreak' ? '\n' : '\uFFFC');
        before += literal;
        after += literal;
      }
    });
    flush();
    if (before !== after) changes.push({ before, after });
    return false;
  });

  return {
    changes,
    apply() {
      if (!edits.length || editor.isDestroyed || !editor.isEditable || editor.state.doc !== doc) return false;
      const { tr, selection, storedMarks } = editor.state;
      replaceTextNodes(tr, edits);
      const map = positionMap(edits);
      if (selection instanceof TextSelection && !selection.empty) {
        const from = map.map(selection.from, 1);
        const to = map.map(selection.to, -1);
        const backwards = selection.anchor > selection.head;
        tr.setSelection(TextSelection.create(tr.doc, backwards ? to : from, backwards ? from : to));
      } else {
        tr.setSelection(selection.map(tr.doc, map));
      }
      if (storedMarks) tr.setStoredMarks(storedMarks);
      dispatchBlockEdit(editor.view, tr.setMeta('preventAutolink', true));
      return true;
    },
  };
}

export function createChineseFormatPlan(
  editor: Editor,
  source: HTMLTextAreaElement | null,
  options: ChineseFormatOptions,
  selectionOnly: boolean,
): ChineseFormatPlan {
  return source ? sourcePlan(source, options, selectionOnly) : richPlan(editor, options, selectionOnly);
}
