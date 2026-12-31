import type { MarkdownParseHelpers, MarkdownToken } from '@tiptap/core';

/** Leading placeholder MarkdownParagraph.renderMarkdown writes before hard breaks. */
export const EMPTY_PARAGRAPH_MARKDOWN = '&nbsp;';
const HARD_BREAK_HTML = '<br>';

/**
 * Drop the leading placeholder from a hard-break-only paragraph's inline
 * tokens. Only the exact, unescaped entity emitted by our serializer counts:
 * the first token must be a text token whose raw source is `&nbsp;` and every
 * remaining token must be an html `<br>` token. User-typed literal `&nbsp;`
 * reaches us as `&amp;nbsp;` and a real U+00A0 keeps its own raw character, so
 * both stay ordinary text.
 */
export function stripHardBreakPlaceholder(tokens: MarkdownToken[]): MarkdownToken[] {
  if (tokens.length < 2) return tokens;
  const [first, ...rest] = tokens;
  if (first.type !== 'text' || first.raw !== EMPTY_PARAGRAPH_MARKDOWN) return tokens;
  if (!rest.every(token => token.type === 'html' && token.raw === HARD_BREAK_HTML)) return tokens;
  return rest;
}

/**
 * Wrap markdown parse helpers so parsers that build paragraphs themselves
 * (compact list items, task items, table cells) strip the same placeholder
 * through their `parseInline` calls instead of bypassing MarkdownParagraph.
 */
export function withHardBreakPlaceholderStripped(helpers: MarkdownParseHelpers): MarkdownParseHelpers {
  return {
    ...helpers,
    parseInline: tokens => helpers.parseInline(stripHardBreakPlaceholder(tokens)),
  };
}
