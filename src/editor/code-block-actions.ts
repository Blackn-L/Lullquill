import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { dispatchBlockEdit } from './block-edit';

export function selectedCodeBlock(state: EditorState) {
  const { $from, $to } = state.selection;
  if ($from.parent.type.name !== 'codeBlock' || !$from.sameParent($to)) return null;
  return { node: $from.parent, pos: $from.before() };
}

export function setCodeLanguage(editor: Editor, language: string): void {
  const block = selectedCodeBlock(editor.state);
  if (!block || block.node.attrs.language === (language || null)) return;
  const tr = editor.state.tr.setNodeAttribute(block.pos, 'language', language || null);
  dispatchBlockEdit(editor.view, tr);
}

// View state only. Mapping node decorations tracks edits above and inside a
// wrapped block without polluting Markdown, undo history or dirty checks.
const wrapping = new PluginKey<DecorationSet>('codeWrapping');
const wrapPlugin = new Plugin<DecorationSet>({
  key: wrapping,
  state: {
    init: () => DecorationSet.empty,
    apply(tr, previous) {
      const mapped = previous.map(tr.mapping, tr.doc);
      const pos: number | undefined = tr.getMeta(wrapping);
      if (pos === undefined) return mapped;
      const node = tr.doc.nodeAt(pos);
      if (node?.type.name !== 'codeBlock') return mapped;
      const current = mapped.find(pos + 1, pos + 1);
      if (current.length) return mapped.remove(current);
      return mapped.add(tr.doc, [Decoration.node(pos, pos + node.nodeSize, { class: 'code-block--wrap' })]);
    },
  },
  props: { decorations: state => wrapping.getState(state) },
});

// TipTap reconfigures its extension plugins on every remount. A stable key
// keeps each parked tab's decorations when its editor view is recreated.
export const CodeWrapping = Extension.create({
  name: 'codeWrapping',
  addProseMirrorPlugins: () => [wrapPlugin],
});

export function isCodeWrapped(state: EditorState, pos: number): boolean {
  return Boolean(wrapping.getState(state)?.find(pos + 1, pos + 1).length);
}

export function toggleCodeWrap(editor: Editor): void {
  const block = selectedCodeBlock(editor.state);
  if (!block) return;
  editor.view.dispatch(editor.state.tr.setMeta(wrapping, block.pos).setMeta('addToHistory', false));
}
