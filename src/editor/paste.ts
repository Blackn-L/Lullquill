import type { Editor, JSONContent } from '@tiptap/core';
import { isInlineOnlyMarkdown, looksLikeMarkdown } from '../lib/markdown';

/**
 * Insert clipboard Markdown as rich content. Returns false when the text is
 * ordinary plain text so the editor's default paste pipeline can handle it.
 */
export function insertMarkdownFromClipboard(editor: Editor, plainText: string): boolean {
  if (!plainText || !looksLikeMarkdown(plainText)) {
    return false;
  }
  const manager = editor.markdown;
  if (!manager) {
    return false;
  }

  try {
    const parsed = manager.parse(plainText.replace(/\r\n?/g, '\n'));
    const blocks: JSONContent[] = parsed.content ?? [];
    if (blocks.length === 0) {
      return false;
    }

    // A single line of inline Markdown pasted mid-paragraph must stay inline
    // instead of becoming a separate paragraph block.
    if (isInlineOnlyMarkdown(plainText)) {
      const first = blocks[0];
      if (blocks.length === 1 && first.type === 'paragraph' && Array.isArray(first.content)) {
        if (first.content.length === 0) {
          return false;
        }
        return editor.commands.insertContent(first.content);
      }
    }

    return editor.commands.insertContent(blocks);
  } catch (error) {
    console.warn('[Lullquill] Markdown paste fallback', error);
    return false;
  }
}
