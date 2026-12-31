import { Mark, type JSONContent, type MarkdownToken } from '@tiptap/core';
import { MarkdownManager } from '@tiptap/markdown';
import { HTML_BREAK_RE, isBareIdentifier } from '../lib/markdown';

const grammar = new MarkdownManager().instance;
const gfm = new grammar.Lexer({ gfm: true }).options.tokenizer!;

function tagDepth(raw: string, name: string): number {
  const tag = /^<(\/?)([\w-]+)(?=[\s>])/.exec(raw);
  if (!tag || tag[2].toLowerCase() !== name || raw.endsWith('/>')) return 0;
  return tag[1] ? -1 : 1;
}

function matchingClose(raw: string, offset: number, name: string): number | undefined {
  if (!raw.includes('</', offset)) return;
  const body: MarkdownToken[] = grammar.Lexer.lex(raw.slice(offset), { gfm: true });
  let depth = 1;
  for (const block of body) {
    let pos = offset;
    offset += block.raw!.length;
    // GFM may absorb a standalone closing line as a final table row or a
    // lazy list continuation. Explicit cells and list items stay local.
    if (block.type === 'table' || block.type === 'list') {
      for (const match of block.raw!.matchAll(/^ {0,3}(<\/[a-z][\w-]*[ \t]*>)[ \t]*$/gim)) {
        depth += tagDepth(match[1], name);
        if (depth === 0) return pos + match.index + match[0].trimEnd().length;
      }
      continue;
    }
    // Removing the opener can make the indented body look like a new
    // code block. A fence is explicit, indentation alone isn't.
    const rawBody = block.type === 'html' || block.codeBlockStyle === 'indented';
    if (!rawBody && block.type !== 'paragraph') continue;
    const tags = rawBody ? grammar.Lexer.lexInline(block.raw!, { gfm: true }) : block.tokens ?? [];
    for (const tag of tags) {
      pos += tag.raw!.length;
      if (tag.type === 'html' && tag.raw) depth += tagDepth(tag.raw, name);
      if (depth === 0) return pos;
    }
  }
}

// GFM can include thousands of sibling elements in one block. Try just
// the first plausible boundary and verify it with the same lexer. A nested
// close, comment or code example may require the full block instead.
function firstElement(source: string, start: number, name: string) {
  for (const match of source.slice(start).matchAll(/\n[ \t]*\n|<!|<\/([a-z][\w-]*)[ \t]*>[ \t]*(?=\n)/gi)) {
    if (!match[1]) break;
    if (match[1].toLowerCase() !== name) continue;
    const raw = source.slice(0, start + match.index + match[0].length);
    const block = gfm.rules.block.html.exec(raw);
    if (block && !block[1] && block[0] === raw && matchingClose(raw, start, name) === raw.trimEnd().length) {
      return { raw };
    }
    break;
  }
}

export function htmlBlockAt(source: string) {
  if (!/^ {0,3}</.test(source)) return;
  const tag = gfm.rules.inline.tag.exec(source.trimStart())?.[0] ?? '';
  const name = /^<([a-z][\w-]*)/i.exec(tag)?.[1].toLowerCase();
  const start = source.indexOf('<') + tag.length;
  // A standalone hard break belongs to a paragraph, just like consecutive
  // breaks. Let the inline lexer parse it instead of preserving an HTML block.
  if (HTML_BREAK_RE.test(tag)) return;
  const standalone = !name || tag.endsWith('/>');
  if (!standalone) {
    const first = firstElement(source, start, name);
    if (first) return first;
  }
  const block = gfm.rules.block.html.exec(source);
  if (!block) return;
  const raw = block[0];
  // Keep the grammar's boundaries for raw-text blocks, comments and declarations.
  if (block[1] || !tag || !/^<\/?[a-z]/i.test(tag)) return { raw };

  const end = standalone ? start : matchingClose(raw, start, name);
  if (end === undefined && isBareIdentifier(tag)) return;

  // GFM extends even a complete element to the next blank line. Give
  // Markdown on the next line (e.g. a table) back to the block parser.
  const boundary = end ?? start;
  const tail = /^[ \t]*\n/.exec(raw.slice(boundary));
  if (!tail) return { raw };
  const next = boundary + tail[0].length;
  // An unclosed tag with attributes may still wrap raw content. Only
  // split it from a table with its own header and delimiter row.
  if (end === undefined && !gfm.rules.block.table.test(raw.slice(next))) return { raw };
  return { raw: raw.slice(0, next - 1) };
}

// Only match siblings. A closing tag inside a code sample, link, quotation
// or table cell belongs to a different token list.
export function matchingOpener(tokens: MarkdownToken[], tag: string, level: 'inline' | 'block') {
  const name = /^<\/([a-z][\w-]*)\s*>$/i.exec(tag)?.[1].toLowerCase();
  if (!name) return;
  const candidate = level === 'inline' ? AngleText.name : 'paragraph';
  let depth = 1;
  for (let index = tokens.length - 1; index >= 0; index--) {
    const open = tokens[index];
    if (open.type !== candidate && open.attrs?.kind !== 'html') continue;
    const raw = open.raw!.trim();
    // Across paragraphs only standalone tags can delimit Markdown content.
    if (level === 'block' && gfm.rules.inline.tag.exec(raw)?.[0] !== raw) continue;
    depth -= tagDepth(raw, name);
    if (depth === 0) return open.type === candidate ? index : undefined;
  }
}

export function inlineHtmlToken(source: string, tokens: MarkdownToken[]): MarkdownToken | undefined {
  const tag = gfm.rules.inline.tag.exec(source)?.[0];
  // Non-ASCII identifiers are valid prose but not HTML tag names.
  const raw = tag ?? /^<[^<>\s]+>/.exec(source)?.[0];
  if (raw && isBareIdentifier(raw)) return { type: AngleText.name, raw };
  if (!tag || HTML_BREAK_RE.test(tag)) return;

  const index = matchingOpener(tokens, tag, 'inline');
  if (index !== undefined) {
    const open = tokens[index];
    open.type = 'preservedInline';
    open.attrs = { kind: 'html', raw: open.raw };
  }
  return { type: 'preservedInline', raw: tag, attrs: { kind: tag.startsWith('<!--') ? 'comment' : 'html', raw: tag } };
}

function isIdentifierRun(text: string): boolean {
  // ProseMirror coalesces adjacent text with the same mark.
  const identifiers = text.match(/<[^<>\s]+>/g);
  return identifiers?.join('') === text && identifiers.every(isBareIdentifier);
}

// A mark keeps the spelling of a literal <Name> distinct from &lt;Name&gt;,
// while the brackets and the name are all ordinary editable text.
export const AngleText = Mark.create({
  name: 'angleText',
  inclusive: false,
  keepOnSplit: false,
  code: true, // Ask the Markdown serializer to leave the brackets verbatim.
  parseHTML: () => [{
    tag: 'span[data-angle-text]',
    getAttrs: element => isIdentifierRun(element.textContent ?? '') ? {} : false,
  }],
  renderHTML: () => ['span', { 'data-angle-text': '' }, 0],
  parseMarkdown: (token, helpers) => helpers.createTextNode(token.raw!, [{ type: 'angleText' }]),
});

// ProseMirror can merge several names into one marked text node. Editing
// between them must only remove the verbatim mark from the inserted prose.
function identifierParts(node: JSONContent): JSONContent[] {
  const text = node.text ?? '';
  const marks = node.marks?.filter(mark => mark.type !== AngleText.name);
  const parts: JSONContent[] = [];
  let start = 0;
  for (const match of text.matchAll(/<[^<>\s]+>/g)) {
    if (!isBareIdentifier(match[0])) continue;
    if (match.index > start) parts.push({ ...node, marks, text: text.slice(start, match.index) });
    parts.push({ ...node, text: match[0] });
    start = match.index + match[0].length;
  }
  if (start < text.length) parts.push({ ...node, marks, text: text.slice(start) });
  return parts;
}

// Fence code on a render-only copy before TipTap moves whitespace outside
// marked text. Each run owns its delimiters, even across adjacent links.
// Keeping the code mark prevents the serializer escaping its contents.
function fenceInlineCode(node: JSONContent): JSONContent {
  if (node.type !== 'text' || !node.marks?.some(mark => mark.type === 'code')) return node;
  const text = node.text ?? '';
  let width = 1;
  for (const run of text.matchAll(/`+/g)) width = Math.max(width, run[0].length + 1);
  const fence = '`'.repeat(width);
  // CommonMark removes one space from both ends unless the span is all spaces.
  const pad = /^`|`$/.test(text) || (/^ .* $/.test(text) && /[^ ]/.test(text)) ? ' ' : '';
  const marks = node.marks.map(mark => mark.type === 'code' ? { ...mark, attrs: { fenced: true } } : mark);
  return { ...node, text: fence + pad + text + pad + fence, marks };
}

export function prepareInlineMarkdown(node: JSONContent): JSONContent {
  const children = node.content;
  if (!children) return fenceInlineCode(node);
  let content: JSONContent[] | undefined;
  children.forEach((child, index) => {
    if (child.marks?.some(mark => mark.type === AngleText.name) && !isIdentifierRun(child.text ?? '')) {
      content ??= children.slice(0, index);
      content.push(...identifierParts(child));
      return;
    }
    const checked = prepareInlineMarkdown(child);
    if (checked !== child) content ??= children.slice(0, index);
    content?.push(checked);
  });
  return content ? { ...node, content } : node;
}
