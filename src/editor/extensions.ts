import {
  commands as coreCommands,
  Extension,
  getMarkAttributes,
  getMarkType,
  getNodeType,
  InputRule,
  isMarkActive,
  isTextSelection,
  mergeAttributes,
  objectIncludes,
  type Editor,
  type Extensions,
  type JSONContent,
} from '@tiptap/core';

interface MarkdownRenderHelpers {
  renderChildren: (node: JSONContent | JSONContent[]) => string;
}
import { convertFileSrc } from '@tauri-apps/api/core';
import { Code } from '@tiptap/extension-code';
import { CodeBlockLowlight } from '@tiptap/extension-code-block-lowlight';
import { HardBreak } from '@tiptap/extension-hard-break';
import { Image } from '@tiptap/extension-image';
import { Link } from '@tiptap/extension-link';
import { Paragraph } from '@tiptap/extension-paragraph';
import { Placeholder } from '@tiptap/extension-placeholder';
import { TableKit } from '@tiptap/extension-table';
import { ORDERED_LIST_MARKER_PATTERN, ListItem, TaskItem, TaskList } from '@tiptap/extension-list';
import { Markdown } from '@tiptap/markdown';
import {
  NodeSelection,
  Plugin,
  TextSelection,
  type EditorState,
  type Selection,
  type Transaction,
} from '@tiptap/pm/state';
import type { Fragment, Mark, MarkType, Node as PMNode, NodeType, ResolvedPos } from '@tiptap/pm/model';
import { AddMarkStep, AddNodeMarkStep, ReplaceAroundStep, ReplaceStep, Transform } from '@tiptap/pm/transform';
import StarterKit from '@tiptap/starter-kit';
import { common, createLowlight } from 'lowlight';
import { localRasterPath } from '../images/image-assets';
import {
  formatMarkdownDestination,
  isRelativeImageSrc,
  isSafeEditorHref,
} from '../lib/url';
import { CodeWrapping } from './code-block-actions';
import {
  EMPTY_PARAGRAPH_MARKDOWN,
  stripHardBreakPlaceholder,
  withHardBreakPlaceholderStripped,
} from './hard-break-placeholder';
import { MarkdownTable } from './markdown-table';
import { createMathExtensions } from './math';
import { LullquillOrderedListMarkdown, resolveNestedTaskTail } from './ordered-list-markdown';
import { createPreservedMarkdown } from './preserved-markdown';
import { SearchHighlight } from './search';
import { convertListItemToTask } from './task-marker';
import { createTocExtensions } from './toc';

export const lowlight = createLowlight(common);

function isTauriEnv(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/** Build a native-looking absolute path for the asset protocol. */
export function joinNativePath(baseDir: string, relative: string): string {
  const windows = /^[A-Za-z]:/.test(baseDir) || baseDir.includes('\\');
  if (windows) {
    const base = baseDir.replace(/[\\/]+$/, '');
    const child = relative.replace(/^[\\/]+/, '').replace(/[\\/]+/g, '\\');
    return `${base}\\${child}`;
  }
  const base = baseDir.replace(/\/+$/, '');
  const child = relative.replace(/^\/+/, '');
  return `${base}/${child}`;
}

/** Folder of the active document; updated whenever an editor is mounted. */
let currentAssetBaseDir: string | null = null;

export function setAssetBaseDir(dir: string | null): void {
  currentAssetBaseDir = dir;
}

function renderImageMarkdown(node: JSONContent): string {
  const src = formatMarkdownDestination(String(node.attrs?.src ?? ''));
  const alt = String(node.attrs?.alt ?? '').replace(/([\\[\]])/g, '\\$1');
  const rawTitle = String(node.attrs?.title ?? '');
  const title = rawTitle ? ` "${rawTitle.replace(/["\\]/g, '\\$&')}"` : '';
  const image = `![${alt}](${src}${title})`;
  // Images may only carry the link mark (see ResolvedImage); keep the outer
  // link in the saved Markdown instead of silently dropping it.
  const link = node.marks?.find(mark => mark.type === 'link');
  if (!link) return image;
  const href = formatMarkdownDestination(String(link.attrs?.href ?? ''));
  const rawLinkTitle = String(link.attrs?.title ?? '');
  const linkTitle = rawLinkTitle ? ` "${rawLinkTitle.replace(/["\\]/g, '\\$&')}"` : '';
  return `[${image}](${href}${linkTitle})`;
}

function renderLinkMarkdown(node: JSONContent, h: MarkdownRenderHelpers): string {
  const href = formatMarkdownDestination(String(node.attrs?.href ?? ''));
  const rawTitle = String(node.attrs?.title ?? '');
  const title = rawTitle ? ` "${rawTitle.replace(/["\\]/g, '\\$&')}"` : '';
  return `[${h.renderChildren(node)}](${href}${title})`;
}

// The stock Code mark uses `excludes: '_'`, which rejects every other mark,
// link included. Markdown may legitimately wrap inline code in a link
// (`[`code`](url)`), so code only allows link alongside it and keeps excluding
// every other mark in the runtime schema. The guard test in
// tests/code-link-mark.test.ts compares this list with the schema's marks, so
// a new mark must be added here (or deliberately allowed) when it is
// registered. StarterKit's built-in code mark is disabled below; this
// extension replaces it.
const LullquillCode = Code.extend({
  // `code` keeps excluding itself, as the default did. Runtime marks: link,
  // bold, italic, strike, angleText.
  excludes: 'code bold italic strike angleText',
});

/** Structural equality for the plain JSON attribute values of two marks. */
function sameMarkAttributes(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (typeof left !== 'object' || left === null || typeof right !== 'object' || right === null) return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
      left.every((value, index) => sameMarkAttributes(value, right[index]));
  }
  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const leftKeys = Object.keys(leftRecord).filter(key => leftRecord[key] !== undefined);
  const rightKeys = Object.keys(rightRecord).filter(key => rightRecord[key] !== undefined);
  return leftKeys.length === rightKeys.length && leftKeys.every(key =>
    Object.prototype.hasOwnProperty.call(rightRecord, key) && sameMarkAttributes(leftRecord[key], rightRecord[key]));
}

/**
 * True when two adjacent text nodes both carry `code` but do not describe the
 * same link. `code` has no attributes, so @tiptap/markdown otherwise treats
 * the mark as continuing across such a boundary.
 */
function hasUnsafeCodeBoundary(previous: JSONContent, next: JSONContent): boolean {
  if (previous.type !== 'text' || next.type !== 'text') return false;
  const previousMarks = previous.marks ?? [];
  const nextMarks = next.marks ?? [];
  if (!previousMarks.some(mark => mark.type === 'code') || !nextMarks.some(mark => mark.type === 'code')) {
    return false;
  }
  const previousLink = previousMarks.find(mark => mark.type === 'link');
  const nextLink = nextMarks.find(mark => mark.type === 'link');
  if (!previousLink && !nextLink) return false;
  if (!previousLink || !nextLink) return true;
  return !sameMarkAttributes(previousLink.attrs, nextLink.attrs);
}

interface MarkdownRenderInternals {
  renderNodesWithMarkBoundaries?: (
    nodes: JSONContent[],
    parentNode: JSONContent,
    separator?: string,
    level?: number,
  ) => string;
}

const wrappedMarkdownManagers = new WeakSet<object>();

function wrapMarkdownCodeLinkBoundaries(editor: Editor): void {
  const manager = editor.markdown as unknown as MarkdownRenderInternals | null | undefined;
  if (!manager || wrappedMarkdownManagers.has(manager)) return;
  const render = manager.renderNodesWithMarkBoundaries;
  if (typeof render !== 'function') return;
  wrappedMarkdownManagers.add(manager);
  manager.renderNodesWithMarkBoundaries = (nodes, parentNode, separator = '', level = 0) => {
    const segments: JSONContent[][] = [];
    let start = 0;
    for (let index = 1; index < nodes.length; index += 1) {
      if (!hasUnsafeCodeBoundary(nodes[index - 1], nodes[index])) continue;
      segments.push(nodes.slice(start, index));
      start = index;
    }
    if (segments.length === 0) return render.call(manager, nodes, parentNode, separator, level);
    segments.push(nodes.slice(start));
    return segments
      .map(segment => render.call(manager, segment, parentNode, separator, level))
      .join(separator);
  };
}

// @tiptap/markdown decides where a mark closes by comparing it with the next
// node. `code` has no attributes, so two adjacent code-marked text nodes look
// like one continuing mark even when their link marks differ:
// [`a`](u)[`b`](v), [`a`](u)`b`, `a`[`b`](v). The stock Code renderer then
// keeps one backtick span open across both nodes, the link syntax of the other
// node becomes part of the code text, and reopening the file loses those
// links for good. Render each run separated by such a boundary on its own so
// code and link both close and reopen there; the original separator still
// joins the pieces. The wrapped method is private in @tiptap/markdown's
// typings, so skip the wrapper when it is absent (tests/code-link-mark.test.ts
// guards the round trip).
//
// Markdown installs `editor.markdown` in its own beforeCreate hook. This
// extension is listed after it with the same priority, so its hook runs later
// and the wrapper is in place before any caller can serialize, including
// synchronous `getMarkdown()` right after construction. TipTap defers
// `onCreate` to a timer, so that hook only serves as a fallback.
const MarkdownCodeLinkBoundaries = Extension.create({
  name: 'markdownCodeLinkBoundaries',
  onBeforeCreate() {
    wrapMarkdownCodeLinkBoundaries(this.editor);
  },
  onCreate() {
    wrapMarkdownCodeLinkBoundaries(this.editor);
  },
});

// The stock Link/Image serializers write raw destinations. Spaces, unbalanced
// parentheses and angle brackets would break the Markdown on the next open, so
// Lullquill keeps the same nodes but formats their destinations safely.
const MarkdownLink = Link.extend({
  parseMarkdown(token, helpers) {
    const content = helpers.parseInline(token.tokens ?? []);
    const attrs = { href: token.href, title: token.title || null };
    // The stock link parser only puts the link mark on text nodes. An image
    // inside a link is an inline atom and must carry the same link mark so it
    // stays a link in the editor, DOM and saved Markdown.
    const linked = content.map(node =>
      node.type === 'image' ? { ...node, marks: [...(node.marks ?? []), { type: 'link', attrs }] } : node);
    return helpers.applyMark('link', linked, attrs);
  },
  renderMarkdown: (node, h) => renderLinkMarkdown(node, h),
});

// The stock serializer escapes inline marks only. A literal block marker
// pasted into a paragraph must stay text when the saved file is reopened.
const orderedPrefix = new RegExp('^( {0,3}(?:' + ORDERED_LIST_MARKER_PATTERN + '))([.)])(?=[ \\t]|$)');
// The stock Paragraph parser unwraps a lone image token into a block image.
// Lullquill's image node is inline, so every paragraph stays a paragraph whose
// inline content is valid for the schema. The remaining stock behaviour (the
// &nbsp; empty-paragraph marker) is kept below.
const NBSP_CHAR = '\u00A0';

const MarkdownParagraph = Paragraph.extend({
  parseMarkdown(token, helpers) {
    // TipTap builds ordered-list paragraphs during block tokenization,
    // before definitions later in the file are known. Marked paragraphs
    // have a text field and already use its deferred inline queue.
    if (token.text === undefined && token.raw?.includes('[') && helpers.tokenizeInline) {
      token = { ...token, tokens: helpers.tokenizeInline(token.raw) };
    }
    // renderMarkdown writes a paragraph made only of hard breaks as
    // `&nbsp;<br>...`. The raw token decides whether the first `&nbsp;` is
    // our placeholder or user content (`&amp;nbsp;` / a real NBSP stay).
    const tokens = stripHardBreakPlaceholder(token.tokens || []);
    const content = helpers.parseInline(tokens);
    // Special case from @tiptap/extension-paragraph: a paragraph containing
    // only &nbsp; (or a literal NBSP) is an empty paragraph placeholder.
    const hasExplicitEmptyParagraphMarker = tokens.length === 1 && tokens[0].type === 'text' &&
      (tokens[0].raw === EMPTY_PARAGRAPH_MARKDOWN || tokens[0].text === EMPTY_PARAGRAPH_MARKDOWN ||
        tokens[0].raw === NBSP_CHAR || tokens[0].text === NBSP_CHAR);
    if (hasExplicitEmptyParagraphMarker && content.length === 1 && content[0].type === 'text' &&
        (content[0].text === EMPTY_PARAGRAPH_MARKDOWN || content[0].text === NBSP_CHAR)) {
      return helpers.createNode('paragraph', undefined, []);
    }
    return helpers.createNode('paragraph', undefined, content);
  },

  renderMarkdown(node, helpers, context) {
    const content = node.content;
    // A paragraph holding nothing but hard breaks has no text to anchor the
    // breaks. Left to the stock serializer it becomes a line starting with
    // `<br>`, which reopens as a preserved block-level HTML block. Prefix the
    // breaks with the empty-paragraph placeholder instead; the raw-token
    // parser above strips it again, so save/reopen stays stable.
    if (content && content.length > 0 && content.every(child => child.type === 'hardBreak')) {
      return EMPTY_PARAGRAPH_MARKDOWN + '<br>'.repeat(content.length);
    }
    let text = this.parent!(node, helpers, context);
    // Hard breaks at the very start have the same two-space form; a leading
    // two-space line break is trimmed away on reopen, so write each leading
    // break as inline HTML. Count them on the node: the parent renders every
    // leading break as its own `"  \n"` prefix.
    let leadingHardBreaks = 0;
    while (content?.[leadingHardBreaks]?.type === 'hardBreak') leadingHardBreaks += 1;
    let leadingHtml = '';
    for (let index = 0; index < leadingHardBreaks && text.startsWith('  \n'); index += 1) {
      leadingHtml += '<br>';
      text = text.slice(3);
    }
    text = leadingHtml + text;
    // Hard breaks at the very end of a paragraph cannot use the two-space
    // form: a physical newline there is trimmed or becomes a blank line on
    // reopen, and with several breaks the final `<br>` would stand alone as a
    // block-level HTML block. Count the whole trailing run and emit the same
    // number of inline `<br>` tags in one pass, before TaskItem and other
    // parent serializers indent continuation lines.
    let trailingHardBreaks = 0;
    for (let i = (content?.length ?? 0) - 1; i >= 0 && content?.[i]?.type === 'hardBreak'; i -= 1) {
      trailingHardBreaks += 1;
    }
    if (trailingHardBreaks > 0) {
      const trailing = '  \n'.repeat(trailingHardBreaks);
      if (text.endsWith(trailing)) {
        text = text.slice(0, -trailing.length) + '<br>'.repeat(trailingHardBreaks);
      }
    }
    // Only escape automatic links and math in plain text. Real links, code
    // and formula nodes have already supplied their own Markdown delimiters.
    const child = node.content?.[0];
    if (node.content?.length === 1 && child?.type === 'text' && !child.marks?.length) {
      if (/\$\$|\$(?![\s$&])[^$\n]*[^\s$]\$(?!\d)/.test(text)) text = text.replaceAll('$', '\\$');
      text = text
        .replace(/\b(https?|ftp):(?=\/\/)/gi, '$1\\:')
        .replace(/\b(www)\.(?=\w)/gi, '$1\\.')
        .replace(/@(?=[\w-]+\.[\w-])/g, '\\@');
    }
    // A leading \[ is a TeX display delimiter. A tab or four spaces start
    // indented code. Encode the first ambiguous character as literal text.
    return text
      .replace(/^( {0,3})\\\[/gm, '$1&#91;')
      .replace(/^( {0,3})\t/, '$1&#9;')
      .replace(/^ {4}/, '&#32;   ')
      .replace(/^( {0,3})(#{1,6}|[+-])(?=[ \t]|$)/, '$1\\$2')
      .replace(/^( {0,3})(-{3,})(?=[ \t]*$)/, '$1\\$2')
      .replace(orderedPrefix, '$1\\$2');
  },
});

const MarkdownHardBreak = HardBreak.extend({
  renderMarkdown(node, helpers, context) {
    // A physical newline would end the ATX heading. Paragraphs handle their
    // trailing hard break in MarkdownParagraph.renderMarkdown.
    return context.parentType === 'heading' ? '<br>' : this.parent!(node, helpers, context);
  },
});

const MarkdownCodeBlock = CodeBlockLowlight.extend({
  parseMarkdown(token, helpers) {
    // Marked has already identified the fence and dedented the body. TipTap
    // tests the opening marker at offset zero, even inside a list or quote.
    return this.parent!({ ...token, raw: token.raw?.trimStart() }, helpers);
  },

  addInputRules() {
    const rules: InputRule[] = this.parent?.() ?? [];
    const targetType = this.type;
    // The code-block input rules (` ``` ` / `~~~`) run setBlockType straight
    // on the transaction, bypassing the setNode command guard in ResolvedImage.
    // A paragraph that still holds an image must stay a paragraph: converting
    // it would clear the image, even when the caret is beside rather than on it.
    return rules.map(rule => new InputRule({
      find: rule.find,
      undoable: rule.undoable,
      handler: props => {
        const imageType = targetType.schema.nodes.image;
        if (imageType) {
          const block = props.state.doc.resolve(props.range.from).parent;
          if (block.isTextblock && !targetType.contentMatch.matchType(imageType) && containsImage(block, imageType)) {
            return null;
          }
        }
        return rule.handler(props);
      },
    }));
  },

  renderMarkdown(node, helpers) {
    const body = helpers.renderChildren(node.content ?? []);
    const language = node.attrs?.language ?? '';
    const marker = language.includes('`') ? '~' : '`';
    let width = 3;
    for (const match of body.matchAll(/^ {0,3}(`{3,}|~{3,})[ \t]*$/gm)) {
      if (match[1][0] === marker) width = Math.max(width, match[1].length + 1);
    }
    const fence = marker.repeat(width);
    return fence + language + '\n' + body + '\n' + fence;
  },
});

const IMAGE_ALLOWED_MARK = 'link';

function containsMarkedImage(fragment: Fragment, imageType: NodeType): boolean {
  for (let i = 0; i < fragment.childCount; i += 1) {
    const child = fragment.child(i);
    if (child.type === imageType) {
      if (child.marks.length) return true;
    } else if (child.content.size && containsMarkedImage(child.content, imageType)) {
      return true;
    }
  }
  return false;
}

function mayAttachImageMarks(transaction: Transaction, imageType: NodeType): boolean {
  if (!transaction.docChanged) return false;
  return transaction.steps.some(step => {
    if (step instanceof AddMarkStep || step instanceof AddNodeMarkStep) return true;
    if (step instanceof ReplaceStep || step instanceof ReplaceAroundStep) {
      return containsMarkedImage(step.slice.content, imageType);
    }
    return false;
  });
}

/** Remove every mark except the semantic link mark from image nodes. */
function stripDisallowedImageMarks(tr: Transform, doc: PMNode, imageType: NodeType): number {
  let removed = 0;
  doc.descendants((node, pos) => {
    if (node.type !== imageType) return;
    for (const mark of node.marks) {
      if (mark.type.name === IMAGE_ALLOWED_MARK) continue;
      tr.removeMark(pos, pos + node.nodeSize, mark);
      removed += 1;
    }
  });
  return removed;
}

function listItemAncestorType(doc: PMNode, pos: number): string | null {
  const $pos = doc.resolve(pos);
  for (let depth = $pos.depth; depth >= 1; depth -= 1) {
    const name = $pos.node(depth).type.name;
    if (name === 'listItem' || name === 'taskItem') return name;
  }
  return null;
}

/** True when `node` is an image or contains one anywhere in its subtree. */
function containsImage(node: PMNode, imageType: NodeType): boolean {
  if (node.type === imageType) return true;
  let found = false;
  node.descendants(child => {
    if (found) return false;
    if (child.type === imageType) {
      found = true;
      return false;
    }
    return true;
  });
  return found;
}

/**
 * Whether converting the text blocks touched by `selection` to `targetType`
 * would drop an inline image. Blocks such as codeBlock only accept text, and
 * ProseMirror's setBlockType clears content the new type cannot hold, so the
 * conversion must be refused before any step is created.
 */
function selectionBlocksTypeChange(
  doc: PMNode,
  selection: Selection,
  targetType: NodeType,
  imageType: NodeType,
): boolean {
  if (targetType.contentMatch.matchType(imageType)) return false;
  let blocked = false;
  for (const range of selection.ranges) {
    doc.nodesBetween(range.$from.pos, range.$to.pos, node => {
      if (blocked) return false;
      // Inspect the whole text block, not just the selected part: setBlockType
      // replaces the entire paragraph even when the caret sits beside an image.
      if (node.isTextblock && containsImage(node, imageType)) {
        blocked = true;
        return false;
      }
      return !blocked;
    });
    if (blocked) return true;
  }
  return false;
}

/**
 * True when the current selection touches a text block that contains an
 * inline image and converting those blocks to codeBlock would clear it. The
 * editor's setNode guard uses the same check; UI callers use this exported
 * predicate to tell an image refusal apart from other command failures.
 */
export function codeBlockConversionBlockedByImage(editor: Editor): boolean {
  const targetType = editor.schema.nodes.codeBlock;
  const imageType = editor.schema.nodes.image;
  if (!targetType || !imageType) return false;
  return selectionBlocksTypeChange(editor.state.doc, editor.state.selection, targetType, imageType);
}

/** True when any inline image is covered by the selection ranges. */
function selectionTouchesImages(doc: PMNode, selection: Selection, imageType: NodeType): boolean {
  for (const range of selection.ranges) {
    let found = false;
    doc.nodesBetween(range.$from.pos, range.$to.pos, node => {
      if (node.type === imageType) {
        found = true;
        return false;
      }
      return !found;
    });
    if (found) return true;
  }
  return false;
}

/**
 * TipTap's `isMarkActive` counts every inline node that carries marks, so an
 * image linked to a URL contributes to the selection range when checking a
 * text mark such as bold. That makes bold look inactive on a mixed selection
 * and a second toggle can never switch it off. For non-link marks only text
 * nodes (and other non-image inline content) decide whether the mark is
 * active; image marks are ignored entirely.
 */
export function isMarkActiveIgnoringImages(
  state: EditorState,
  typeOrName: MarkType | string,
  attributes: Record<string, any> = {},
  imageType: NodeType | null | undefined = state.schema.nodes.image,
): boolean {
  const type = getMarkType(typeOrName, state.schema);
  const { empty, ranges } = state.selection;
  if (empty || !imageType) return isMarkActive(state, type, attributes);
  let selectionRange = 0;
  const markRanges: Array<{ mark: Mark; from: number; to: number }> = [];
  ranges.forEach(({ $from, $to }) => {
    const from = $from.pos;
    const to = $to.pos;
    state.doc.nodesBetween(from, to, (node, pos) => {
      // Ignore selected text inside nodes whose schema disallows this mark type.
      if (node.inlineContent && !node.type.allowsMarkType(type)) return false;
      if (node.type === imageType) return;
      if (!node.isText && !node.marks.length) return;
      const relativeFrom = Math.max(from, pos);
      const relativeTo = Math.min(to, pos + node.nodeSize);
      const range = relativeTo - relativeFrom;
      selectionRange += range;
      markRanges.push(...node.marks.map(mark => ({ mark, from: relativeFrom, to: relativeTo })));
    });
  });
  if (selectionRange === 0) return false;
  const matchedRange = markRanges
    .filter(markRange => type.name === markRange.mark.type.name)
    .filter(markRange => objectIncludes(markRange.mark.attrs, attributes, { strict: false }))
    .reduce((sum, markRange) => sum + markRange.to - markRange.from, 0);
  // A mark that excludes `type` makes content carrying it unable to be active
  // for `type`. `code` still excludes every mark except `link`: code-only
  // text does not count against a link query, while linked code carries both
  // marks and counts for each of them.
  const excludedRange = markRanges
    .filter(markRange => markRange.mark.type !== type && markRange.mark.type.excludes(type))
    .reduce((sum, markRange) => sum + markRange.to - markRange.from, 0);
  const range = matchedRange > 0 ? matchedRange + excludedRange : matchedRange;
  return range >= selectionRange;
}

/**
 * The applicability check from TipTap's `setMark`, with image nodes skipped:
 * images never take part in non-link marks and must not keep the command
 * "applicable" when nothing else in the selection can hold the mark.
 */
function canSetMarkWithoutImages(
  state: EditorState,
  tr: Transaction,
  newMarkType: MarkType,
  imageType: NodeType,
): boolean {
  const { selection } = tr;
  let cursor: ResolvedPos | null = null;
  if (isTextSelection(selection)) cursor = selection.$cursor;
  if (cursor) {
    const currentMarks = state.storedMarks ?? cursor.marks();
    const parentAllowsMarkType = cursor.parent.type.allowsMarkType(newMarkType);
    return (
      parentAllowsMarkType &&
      (!!newMarkType.isInSet(currentMarks) ||
        !currentMarks.some(mark => mark.type.excludes(newMarkType)))
    );
  }
  const { ranges } = selection;
  return ranges.some(({ $from, $to }) => {
    let someNodeSupportsMark = $from.depth === 0
      ? state.doc.inlineContent && state.doc.type.allowsMarkType(newMarkType)
      : false;
    state.doc.nodesBetween($from.pos, $to.pos, (node, _pos, parent) => {
      if (someNodeSupportsMark) return false;
      if (node.isInline && node.type !== imageType) {
        const parentAllowsMarkType = !parent || parent.type.allowsMarkType(newMarkType);
        const currentMarksAllowMarkType = !!newMarkType.isInSet(node.marks) ||
          !node.marks.some(otherMark => otherMark.type.excludes(newMarkType));
        someNodeSupportsMark = parentAllowsMarkType && currentMarksAllowMarkType;
      }
      return !someNodeSupportsMark;
    });
    return someNodeSupportsMark;
  });
}

const ResolvedImage = Image.extend({
  // Images only accept the semantic link mark: Markdown serializes it as
  // [![alt](src)](href). Text marks (bold/italic/strike/code) have no spelling
  // on an image and are rejected below.
  marks: 'link',
  onBeforeCreate() {
    // Initial HTML content is parsed before any transaction exists, so the
    // HTML parser's text marks on images (for example <strong><img></strong>)
    // cannot be cleaned by a transaction plugin. Normalise the initial doc
    // synchronously as soon as it is created.
    type ImageAwareEditor = {
      createDoc: () => PMNode;
      state: EditorState;
      isActive: (
        nameOrAttributes: string | Record<string, any>,
        attributesOrUndefined?: Record<string, any>,
      ) => boolean;
    };
    const editor = this.editor as unknown as ImageAwareEditor;
    const imageType = this.type;
    const createDoc = editor.createDoc;
    editor.createDoc = function createCleanDoc(this: { createDoc: () => PMNode }) {
      const doc = createDoc.call(this);
      const tr = new Transform(doc);
      return stripDisallowedImageMarks(tr, doc, imageType) > 0 ? tr.doc : doc;
    };
    // `editor.isActive('bold')` delegates to TipTap's stock isMarkActive,
    // which counts a linked image as unmarked content and therefore reports
    // false for a mixed selection that toggleMark treats as bold. Route mark
    // queries through the same image-ignoring helper as the toggle command.
    // Node queries, link queries and attribute-only queries keep stock logic.
    const originalIsActive = editor.isActive;
    editor.isActive = function isImageAwareActive(
      this: typeof editor,
      nameOrAttributes: string | Record<string, any>,
      attributesOrUndefined?: Record<string, any>,
    ): boolean {
      const name = typeof nameOrAttributes === 'string' ? nameOrAttributes : null;
      const attributes = typeof nameOrAttributes === 'string' ? attributesOrUndefined ?? {} : nameOrAttributes;
      const state = this.state;
      if (name && name !== IMAGE_ALLOWED_MARK) {
        const markType = state.schema.marks[name];
        if (markType && selectionTouchesImages(state.doc, state.selection, imageType)) {
          return isMarkActiveIgnoringImages(state, markType, attributes, imageType);
        }
      }
      return originalIsActive.call(this, nameOrAttributes, attributesOrUndefined);
    };
  },
  addProseMirrorPlugins() {
    const imageType = this.type;
    return [
      new Plugin({
        // A transaction that only adds disallowed marks to images has no net
        // effect once cleaned. Drop it before it can create an empty history
        // entry, so one undo always reverts the previous real edit.
        filterTransaction(transaction, state) {
          if (!mayAttachImageMarks(transaction, imageType)) return true;
          const cleaned = new Transform(transaction.doc);
          if (stripDisallowedImageMarks(cleaned, transaction.doc, imageType) === 0) return true;
          return !cleaned.doc.eq(state.doc);
        },
        // Mark steps can still attach text marks to inline leaf nodes when
        // text and an image are selected together. Strip only those marks;
        // the link mark on images stays.
        appendTransaction(transactions, _oldState, newState) {
          if (!transactions.some(transaction => mayAttachImageMarks(transaction, imageType))) return null;
          const tr = newState.tr;
          return stripDisallowedImageMarks(tr, newState.doc, imageType) > 0 ? tr : null;
        },
      }),
    ];
  },
  addCommands() {
    return {
      // Keep the parent Image extension's setImage command.
      ...this.parent?.(),
      // Text blocks such as codeBlock cannot hold inline images. Converting a
      // block that still contains one would make ProseMirror's setBlockType
      // clear the image, so refuse the conversion before any step is created.
      // This guards toggleCodeBlock/setCodeBlock/setNode and every shortcut or
      // menu entry that goes through them.
      setNode: (typeOrName, attributes = {}) => props => {
        const targetType = getNodeType(typeOrName, props.state.schema);
        if (
          targetType.isTextblock &&
          selectionBlocksTypeChange(props.tr.doc, props.tr.selection, targetType, this.type)
        ) {
          return false;
        }
        return coreCommands.setNode(typeOrName, attributes)(props);
      },
      // The stock setMark hands the mark to every inline node, images
      // included. Images only accept the semantic link mark, so a text mark
      // such as bold or code would be attached to an image here and then
      // stripped again by the cleanup plugins. Apply non-link marks to the
      // other inline nodes only; link marks still go through the stock
      // command unchanged.
      setMark: (typeOrName, attributes = {}) => props => {
        const { tr, state, dispatch } = props;
        const type = getMarkType(typeOrName, state.schema);
        const imageType = this.type;
        if (type.name === IMAGE_ALLOWED_MARK || !selectionTouchesImages(tr.doc, tr.selection, imageType)) {
          return coreCommands.setMark(typeOrName, attributes)(props);
        }
        const { selection } = tr;
        const { empty, ranges } = selection;
        if (dispatch) {
          if (empty) {
            const oldAttributes = getMarkAttributes(state, type);
            tr.addStoredMark(type.create({ ...oldAttributes, ...attributes }));
          } else {
            const doc = tr.doc;
            ranges.forEach(range => {
              const from = range.$from.pos;
              const to = range.$to.pos;
              doc.nodesBetween(from, to, (node, pos) => {
                if (!node.isInline || node.type === imageType) return;
                const trimmedFrom = Math.max(pos, from);
                const trimmedTo = Math.min(pos + node.nodeSize, to);
                const someHasMark = node.marks.find(mark => mark.type === type);
                if (someHasMark) {
                  node.marks.forEach(mark => {
                    if (type === mark.type) {
                      tr.addMark(trimmedFrom, trimmedTo, type.create({ ...mark.attrs, ...attributes }));
                    }
                  });
                } else {
                  tr.addMark(trimmedFrom, trimmedTo, type.create(attributes));
                }
              });
            });
          }
        }
        return canSetMarkWithoutImages(state, tr, type, imageType);
      },
      // TipTap's toggleMark asks isMarkActive whether the mark is active over
      // the whole selection. A linked image counts as marked content there,
      // so bold on "text + linked image" never reads as active and a second
      // toggle adds bold again instead of removing it. When images are in the
      // selection, only non-image content decides for text marks; the link
      // mark still counts images as usual.
      toggleMark: (typeOrName, attributes = {}, options = {}) => props => {
        const { tr, state, commands } = props;
        const imageType = this.type;
        if (!selectionTouchesImages(tr.doc, tr.selection, imageType)) {
          return coreCommands.toggleMark(typeOrName, attributes, options)(props);
        }
        const type = getMarkType(typeOrName, state.schema);
        const { extendEmptyMarkRange = false } = options;
        const isActive = type.name === IMAGE_ALLOWED_MARK
          ? isMarkActive(state, type, attributes)
          : isMarkActiveIgnoringImages(state, type, attributes, imageType);
        if (isActive) {
          return commands.unsetMark(type, { extendEmptyMarkRange });
        }
        return commands.setMark(type, attributes);
      },
      // `editor.commands.enter()` normally replays keydown through TipTap's
      // keyboardShortcut capture, which keeps steps but drops a selection set
      // by a shortcut handler. Handle the selected-image case on the command's
      // own transaction so the caret lands in the new block for both real key
      // presses and programmatic enter().
      enter: () => ({ tr, state, commands }) => {
        const { selection } = state;
        if (selection instanceof NodeSelection && selection.node.type === this.type) {
          tr.setSelection(TextSelection.create(tr.doc, selection.to));
          // The caret sits right after the image with no inherited text marks.
          tr.setStoredMarks([]);
          // Refresh TipTap's chainable state so the split command and its mark
          // handling read the updated selection, not the old NodeSelection.
          void state.tr;
          // Inside a list or task item, behave exactly like Enter with the
          // caret after the image: the item itself splits into a new sibling.
          const listType = listItemAncestorType(tr.doc, selection.to);
          if (listType) return commands.splitListItem(listType);
          return commands.splitBlock();
        }
        return commands.keyboardShortcut('Enter');
      },
    };
  },
  addKeyboardShortcuts() {
    const insertHardBreakAfterImage = () => {
      const { selection } = this.editor.state;
      if (!(selection instanceof NodeSelection) || selection.node.type !== this.type) return false;
      // Move the caret after the image first: setHardBreak on a NodeSelection
      // would delete the selected image and replace it with the break.
      return this.editor.chain().setTextSelection(selection.to).setHardBreak().run();
    };
    return {
      Enter: () => {
        const { selection } = this.editor.state;
        if (!(selection instanceof NodeSelection) || selection.node.type !== this.type) return false;
        // Put the caret right after the selected inline image before splitting:
        // the image stays in the upper block and typing continues in the new one.
        return this.editor.commands.enter();
      },
      'Shift-Enter': insertHardBreakAfterImage,
      'Mod-Enter': insertHardBreakAfterImage,
    };
  },
  renderMarkdown: node => renderImageMarkdown(node),
  renderHTML({ HTMLAttributes }) {
    const attrs = { ...HTMLAttributes };
    const rawSrc = typeof attrs.src === 'string' ? attrs.src : '';
    const baseDir = currentAssetBaseDir;
    if (baseDir && rawSrc && isRelativeImageSrc(rawSrc) && isTauriEnv()) {
      try {
        attrs.src = convertFileSrc(joinNativePath(baseDir, localRasterPath(rawSrc) ?? rawSrc));
      } catch {
        // Keep the original relative path; the node attribute must always stay
        // Markdown-compatible even if the asset protocol is unavailable.
      }
    }
    // ProseMirror sets attributes in order, so apply loading hints before src.
    return ['img', mergeAttributes({ loading: 'lazy', decoding: 'async' }, this.options.HTMLAttributes, attrs)];
  },
});

// Compact list items build their opening paragraph straight from inline
// tokens instead of routing it through MarkdownParagraph. Wrap the stock
// parser's helpers so the hard-break placeholder follows the same raw-token
// rule there; loose items already go through MarkdownParagraph.
const MarkdownListItem = ListItem.extend({
  parseMarkdown(token, helpers) {
    return this.parent!(token, withHardBreakPlaceholderStripped(helpers));
  },
});

// Marked offers the entire remaining document at every block. Reuse TipTap's
// anchored marker check before parseIndentedBlocks splits it into lines.
const taskListTokenizer = TaskList.config.markdownTokenizer!;
const MarkdownTaskList = TaskList.extend({
  markdownTokenizer: {
    ...taskListTokenizer,
    tokenize(src, tokens, lexer) {
      if (typeof taskListTokenizer.start === 'function' && taskListTokenizer.start(src) < 0) {
        return undefined;
      }
      return taskListTokenizer.tokenize(src, tokens, lexer);
    },
  },
});

// Task items ship an input rule that assumes an enclosing list already exists.
// Lullquill replaces it with the list-aware rule below so `[ ] `, `- [ ] ` and
// `1. [x] ` all work at the beginning of a line.
const TaskItemWithoutBuiltInRule = TaskItem.extend({
  parseMarkdown(token, helpers) {
    // Task items tokenize their main text as early as ordered-list items.
    if (token.text?.includes('[') && helpers.tokenizeInline) {
      token = { ...token, tokens: helpers.tokenizeInline(token.text) };
    }
    // Task items build their paragraph from inline tokens directly as well;
    // strip the hard-break placeholder with the same raw-token rule.
    return this.parent!(resolveNestedTaskTail(token), withHardBreakPlaceholderStripped(helpers));
  },

  addInputRules() {
    return [];
  },
});

function findAncestorDepth($pos: import('@tiptap/pm/model').ResolvedPos, name: string): number {
  for (let depth = $pos.depth; depth >= 1; depth -= 1) {
    if ($pos.node(depth).type.name === name) {
      return depth;
    }
  }
  return -1;
}

const TASK_MARKER_RE = /^\s*\[([ xX]?)\]\s$/;

const TaskInputRule = Extension.create({
  name: 'lullquillTaskInputRule',
  priority: 1000,

  addInputRules() {
    return [
      new InputRule({
        find: TASK_MARKER_RE,
        handler: ({ state, range, match }) => {
          const { tr, schema } = state;
          const taskListType = schema.nodes.taskList;
          const taskItemType = schema.nodes.taskItem;
          const paragraphType = schema.nodes.paragraph;
          if (!taskListType || !taskItemType || !paragraphType) {
            return null;
          }

          const checked = String(match[1] ?? '').toLowerCase() === 'x';
          const $start = tr.doc.resolve(range.from);
          if ($start.parent.type !== paragraphType) {
            return null;
          }

          const paragraphDepth = $start.depth;
          const listItemDepth = findAncestorDepth($start, 'listItem');
          const taskItemDepth = findAncestorDepth($start, 'taskItem');

          // The nearest enclosing list item decides what the marker means. An
          // ordinary list item nested inside a task item still converts its own
          // item, while a task item nested under an ordinary item toggles only
          // itself instead of rewriting its outer list.
          if (listItemDepth > taskItemDepth) {
            const listDepth = listItemDepth - 1;
            const listNodeBefore = $start.node(listDepth);
            if (listNodeBefore.type.name !== 'bulletList' && listNodeBefore.type.name !== 'orderedList') {
              return null;
            }
            const listPos = $start.before(listDepth);
            const itemIndex = $start.index(listDepth);
            // Offset of the matched paragraph inside the current item's
            // content. Deleting the marker only shortens that paragraph, so
            // preceding blocks keep this offset valid for the converted item.
            const paragraphOffsetInItem = $start.before(paragraphDepth) - ($start.before(listItemDepth) + 1);

            // Delete the matched marker first. All positions below are
            // resolved against tr.doc *after* the deletion so node sizes and
            // offsets match the document that replaceWith will receive.
            tr.delete(range.from, range.to);
            const listNode = tr.doc.nodeAt(listPos);
            if (!listNode || listNode.type.name !== listNodeBefore.type.name) {
              return null;
            }
            const $list = tr.doc.resolve(listPos);
            const parentNode = $list.parent;
            const listIndex = $list.index();

            // Only the item being typed in becomes a task item. Its siblings
            // keep their original list type (and ordered numbering); the
            // helper also merges touching task lists and returns the caret
            // position for the actual paragraph that was typed in.
            const conversion = convertListItemToTask({
              parent: parentNode,
              listIndex,
              listNode,
              itemIndex,
              checked,
              paragraphOffsetInItem,
              taskListType,
              taskItemType,
            });
            if (!conversion) {
              return null;
            }
            tr.replaceWith(
              listPos + conversion.replaceFromOffset,
              listPos + conversion.replaceToOffset,
              conversion.nodes,
            );
            tr.setSelection(TextSelection.create(tr.doc, listPos + conversion.cursorOffset));
            return;
          }

          // Already inside a task item (for example the fresh item created by
          // pressing Enter): a leading `[ ] ` / `[x] ` marker updates this
          // item's checked state instead of staying as literal text. Ordinary
          // lists nested inside a task item take the branch above.
          if (taskItemDepth > 0) {
            const taskItemPos = $start.before(taskItemDepth);
            tr.delete(range.from, range.to);
            const taskItemAfter = tr.doc.nodeAt(taskItemPos);
            if (!taskItemAfter || taskItemAfter.type !== taskItemType) {
              return null;
            }
            tr.setNodeMarkup(taskItemPos, undefined, {
              ...taskItemAfter.attrs,
              checked,
            });
            // Keep the caret in the now marker-free paragraph of this item.
            tr.setSelection(TextSelection.create(tr.doc, range.from));
            return;
          }

          // A plain paragraph: check the replacement was legal before editing.
          const paragraphPos = $start.before(paragraphDepth);
          const indexInParent = $start.index(paragraphDepth - 1);
          const parentNode = $start.node(paragraphDepth - 1);
          if (!parentNode.canReplaceWith(indexInParent, indexInParent + 1, taskListType)) {
            return null;
          }

          tr.delete(range.from, range.to);
          const paragraphAfterDelete = tr.doc.nodeAt(paragraphPos);
          if (!paragraphAfterDelete || paragraphAfterDelete.type !== paragraphType) {
            return null;
          }
          const newTaskItem = taskItemType.create({ checked }, [paragraphType.create()]);
          const newTaskList = taskListType.create(null, [newTaskItem]);
          tr.replaceWith(paragraphPos, paragraphPos + paragraphAfterDelete.nodeSize, newTaskList);
          tr.setSelection(TextSelection.create(tr.doc, paragraphPos + 3));
          return;
        },
      }),
    ];
  },
});

/**
 * Canonical in-editor shape of a parsed Markdown document. StarterKit's
 * TrailingNode keeps an empty paragraph after a final non-paragraph block so
 * the caret can continue below it; baselines parsed from Markdown must use the
 * same shape as the mounted editor or a clean document compares unequal.
 */
export function withTrailingParagraph(doc: PMNode): PMNode {
  const paragraphType = doc.type.schema.nodes.paragraph;
  if (!paragraphType || doc.lastChild?.type === paragraphType) {
    return doc;
  }
  return doc.copy(doc.content.addToEnd(paragraphType.create()));
}

/**
 * Materialise StarterKit's trailing paragraph on a freshly created editor.
 *
 * TrailingNode initialises its plugin state from the parsed document
 * (`shouldInsert` is true when the last block is not a paragraph) but only
 * inserts that paragraph from `appendTransaction` when the next transaction
 * runs. TipTap emits `update` whenever an appended transaction changes the
 * document, so without this step the first focus, click or selection-only
 * transaction after a load would make a never-edited document look edited.
 *
 * Dispatching one no-op transaction lets the plugin append its own paragraph
 * before the saved baseline is recorded. `preventUpdate` keeps onUpdate silent
 * and `addToHistory: false` keeps this normalisation out of undo history
 * (prosemirror-history ignores appended transactions whose root carries it).
 * The plugin state then reports "last block is a paragraph", so later
 * selection transactions append nothing and only real edits change the doc.
 */
export function settleTrailingNode(editor: Editor): boolean {
  const before = editor.state.doc;
  editor.view.dispatch(editor.state.tr.setMeta('preventUpdate', true).setMeta('addToHistory', false));
  return editor.state.doc !== before;
}

export interface EditorExtensionOptions {
  /** Folder of the currently open document, used to resolve relative images. */
  baseDir?: string | null;
}

export function createEditorExtensions(options: EditorExtensionOptions = {}): Extensions {
  setAssetBaseDir(options.baseDir ?? null);
  const preserved = createPreservedMarkdown();
  return [
    StarterKit.configure({
      paragraph: false,
      code: false,
      codeBlock: false,
      hardBreak: false,
      listItem: false,
      underline: false,
      heading: { levels: [1, 2, 3, 4, 5, 6] },
      link: false,
    }),
    LullquillCode,
    MarkdownParagraph,
    MarkdownListItem,
    MarkdownHardBreak,
    MarkdownLink.configure({
      openOnClick: false,
      enableClickSelection: false,
      autolink: true,
      linkOnPaste: true,
      markdownLinks: true,
      HTMLAttributes: {
        rel: 'noopener noreferrer nofollow',
        target: '_blank',
      },
      isAllowedUri: (url, ctx) => isSafeEditorHref(url) || ctx.defaultValidate(url),
    }),
    MarkdownCodeBlock.configure({
      lowlight,
      defaultLanguage: null,
      enableTabIndentation: true,
      tabSize: 2,
      exitOnTripleEnter: true,
      exitOnArrowDown: true,
    }),
    MarkdownTable.configure({
      resizable: false,
      lastColumnResizable: false,
      renderWrapper: true,
      allowTableNodeSelection: true,
    }),
    TableKit.configure({ table: false }),
    MarkdownTaskList,
    TaskItemWithoutBuiltInRule.configure({
      nested: true,
      a11y: {
        checkboxLabel: node => `${node.attrs.checked ? '已完成' : '未完成'}：${node.textContent || '任务'}`,
      },
    }),
    // Markdown images are inline content: a paragraph, heading, list item or
    // table cell may mix them with text and other inline nodes.
    ResolvedImage.configure({
      allowBase64: true,
      inline: true,
    }),
    Placeholder.configure({
      placeholder: '开始写作，或直接粘贴 Markdown…',
    }),
    ...preserved.extensions,
    ...createTocExtensions(),
    ...createMathExtensions(),
    Markdown.configure({
      marked: preserved.marked,
      indentation: { style: 'space', size: 2 },
    }),
    MarkdownCodeLinkBoundaries,
    LullquillOrderedListMarkdown,
    TaskInputRule,
    CodeWrapping,
    SearchHighlight,
  ];
}
