import type { Editor } from '@tiptap/core';

/**
 * Deliver text through the same `handleTextInput` view props the browser
 * drives, so TipTap input rules (and their priority order) run for real.
 */
export function typeText(editor: Editor, text: string): void {
  for (const char of [...text]) {
    const { from, to } = editor.state.selection;
    const handled = editor.view.someProp('handleTextInput', handler =>
      handler(editor.view, from, to, char, () => editor.state.tr.insertText(char, from, to)),
    );
    if (!handled) {
      editor.view.dispatch(editor.state.tr.insertText(char, from, to));
    }
  }
}

/** Run the real Enter keymap bindings (list splitting, task items, ...). */
export function pressEnter(editor: Editor): void {
  editor.commands.enter();
}

/** Put the caret at the start (plus `offset`) of the paragraph with exact text. */
export function placeCaretInParagraph(editor: Editor, text: string, offset = 0): void {
  let target = -1;
  editor.state.doc.descendants((node, pos) => {
    if (target < 0 && node.type.name === 'paragraph' && node.textContent === text) {
      target = pos + 1 + offset;
    }
    return target < 0;
  });
  if (target < 0) {
    throw new Error(`Paragraph not found: ${text}`);
  }
  editor.chain().focus().setTextSelection(target).run();
}
