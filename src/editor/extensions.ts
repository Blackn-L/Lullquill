import {
  Extension,
  InputRule,
  mergeAttributes,
  type Editor,
  type Extensions,
  type JSONContent,
} from '@tiptap/core';

interface MarkdownRenderHelpers {
  renderChildren: (node: JSONContent | JSONContent[]) => string;
}
import { convertFileSrc } from '@tauri-apps/api/core';
import { CodeBlockLowlight } from '@tiptap/extension-code-block-lowlight';
import { HardBreak } from '@tiptap/extension-hard-break';
import { Image } from '@tiptap/extension-image';
import { Link } from '@tiptap/extension-link';
import { Paragraph } from '@tiptap/extension-paragraph';
import { Placeholder } from '@tiptap/extension-placeholder';
import { TableKit } from '@tiptap/extension-table';
import { ORDERED_LIST_MARKER_PATTERN, TaskItem, TaskList } from '@tiptap/extension-list';
import { Markdown } from '@tiptap/markdown';
import { TextSelection } from '@tiptap/pm/state';
import type { Node as PMNode } from '@tiptap/pm/model';
import StarterKit from '@tiptap/starter-kit';
import { common, createLowlight } from 'lowlight';
import { localRasterPath } from '../images/image-assets';
import {
  formatMarkdownDestination,
  isRelativeImageSrc,
  isSafeEditorHref,
} from '../lib/url';
import { CodeWrapping } from './code-block-actions';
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
  return `![${alt}](${src}${title})`;
}

function renderLinkMarkdown(node: JSONContent, h: MarkdownRenderHelpers): string {
  const href = formatMarkdownDestination(String(node.attrs?.href ?? ''));
  const rawTitle = String(node.attrs?.title ?? '');
  const title = rawTitle ? ` "${rawTitle.replace(/["\\]/g, '\\$&')}"` : '';
  return `[${h.renderChildren(node)}](${href}${title})`;
}

// The stock Link/Image serializers write raw destinations. Spaces, unbalanced
// parentheses and angle brackets would break the Markdown on the next open, so
// Lullquill keeps the same nodes but formats their destinations safely.
const MarkdownLink = Link.extend({
  renderMarkdown: (node, h) => renderLinkMarkdown(node, h),
});

// The stock serializer escapes inline marks only. A literal block marker
// pasted into a paragraph must stay text when the saved file is reopened.
const orderedPrefix = new RegExp('^( {0,3}(?:' + ORDERED_LIST_MARKER_PATTERN + '))([.)])(?=[ \\t]|$)');
const MarkdownParagraph = Paragraph.extend({
  parseMarkdown(token, helpers) {
    // TipTap builds ordered-list paragraphs during block tokenization,
    // before definitions later in the file are known. Marked paragraphs
    // have a text field and already use its deferred inline queue.
    if (token.text === undefined && token.raw?.includes('[') && helpers.tokenizeInline) {
      token = { ...token, tokens: helpers.tokenizeInline(token.raw) };
    }
    return this.parent!(token, helpers);
  },

  renderMarkdown(node, helpers, context) {
    let text = this.parent!(node, helpers, context);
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
    // A physical newline would end the ATX heading.
    return context.parentType === 'heading' ? '<br>' : this.parent!(node, helpers, context);
  },
});

const MarkdownCodeBlock = CodeBlockLowlight.extend({
  parseMarkdown(token, helpers) {
    // Marked has already identified the fence and dedented the body. TipTap
    // tests the opening marker at offset zero, even inside a list or quote.
    return this.parent!({ ...token, raw: token.raw?.trimStart() }, helpers);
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

const ResolvedImage = Image.extend({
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
    return this.parent!(resolveNestedTaskTail(token), helpers);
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
      codeBlock: false,
      hardBreak: false,
      underline: false,
      heading: { levels: [1, 2, 3, 4, 5, 6] },
      link: false,
    }),
    MarkdownParagraph,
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
    ResolvedImage.configure({
      allowBase64: true,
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
    LullquillOrderedListMarkdown,
    TaskInputRule,
    CodeWrapping,
    SearchHighlight,
  ];
}
