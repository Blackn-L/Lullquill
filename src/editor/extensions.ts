import {
  Extension,
  InputRule,
  mergeAttributes,
  type Extensions,
  type JSONContent,
} from '@tiptap/core';

interface MarkdownRenderHelpers {
  renderChildren: (node: JSONContent | JSONContent[]) => string;
}
import { convertFileSrc } from '@tauri-apps/api/core';
import { CodeBlockLowlight } from '@tiptap/extension-code-block-lowlight';
import { Image } from '@tiptap/extension-image';
import { Link } from '@tiptap/extension-link';
import { Placeholder } from '@tiptap/extension-placeholder';
import { TableKit } from '@tiptap/extension-table';
import { TaskItem } from '@tiptap/extension-task-item';
import { TaskList } from '@tiptap/extension-task-list';
import { Markdown } from '@tiptap/markdown';
import { TextSelection } from '@tiptap/pm/state';
import type { Node as PMNode } from '@tiptap/pm/model';
import StarterKit from '@tiptap/starter-kit';
import { common, createLowlight } from 'lowlight';
import {
  formatMarkdownDestination,
  isRelativeImageSrc,
  isSafeEditorHref,
} from '../lib/url';
import { SearchHighlight } from './search';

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

const ResolvedImage = Image.extend({
  renderMarkdown: node => renderImageMarkdown(node),
  renderHTML({ HTMLAttributes }) {
    const attrs = { ...HTMLAttributes };
    const rawSrc = typeof attrs.src === 'string' ? attrs.src : '';
    const baseDir = currentAssetBaseDir;
    if (baseDir && rawSrc && isRelativeImageSrc(rawSrc) && isTauriEnv()) {
      try {
        attrs.src = convertFileSrc(joinNativePath(baseDir, rawSrc));
      } catch {
        // Keep the original relative path; the node attribute must always stay
        // Markdown-compatible even if the asset protocol is unavailable.
      }
    }
    return ['img', mergeAttributes(this.options.HTMLAttributes, attrs)];
  },
});

// Task items ship an input rule that assumes an enclosing list already exists.
// Lullquill replaces it with the list-aware rule below so `[ ] `, `- [ ] ` and
// `1. [x] ` all work at the beginning of a line.
const TaskItemWithoutBuiltInRule = TaskItem.extend({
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

          if (listItemDepth > 0) {
            const listDepth = listItemDepth - 1;
            const listNodeBefore = $start.node(listDepth);
            if (listNodeBefore.type.name !== 'bulletList' && listNodeBefore.type.name !== 'orderedList') {
              return null;
            }
            const listPos = $start.before(listDepth);
            const itemIndex = $start.index(listDepth);

            // Delete the matched marker first. All positions below are
            // resolved against tr.doc *after* the deletion so node sizes and
            // offsets match the document that replaceWith will receive.
            tr.delete(range.from, range.to);
            const listNode = tr.doc.nodeAt(listPos);
            if (!listNode || listNode.type.name !== listNodeBefore.type.name) {
              return null;
            }

            const taskItems: PMNode[] = [];
            let currentFound = false;
            listNode.forEach((child, _offset, index) => {
              if (child.type.name !== 'listItem') {
                return;
              }
              const isCurrent = index === itemIndex;
              if (isCurrent) {
                currentFound = true;
              }
              taskItems.push(
                taskItemType.create(
                  { checked: isCurrent ? checked : false },
                  child.content,
                ),
              );
            });

            if (!currentFound || taskItems.length === 0) {
              return null;
            }

            const replacement = taskListType.create(null, taskItems);
            tr.replaceWith(listPos, listPos + listNode.nodeSize, replacement);

            let cursorPos = listPos + 3;
            for (let i = 0; i < itemIndex && i < taskItems.length; i += 1) {
              cursorPos += taskItems[i].nodeSize;
            }
            tr.setSelection(TextSelection.create(tr.doc, cursorPos));
            return;
          }

          // Already inside a task item (for example the fresh item created by
          // pressing Enter): a leading `[ ] ` / `[x] ` marker updates this
          // item's checked state instead of staying as literal text. The
          // listItem branch above still wins for ordinary nested lists that
          // live inside a task item.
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

export interface EditorExtensionOptions {
  /** Folder of the currently open document, used to resolve relative images. */
  baseDir?: string | null;
}

export function createEditorExtensions(options: EditorExtensionOptions = {}): Extensions {
  currentAssetBaseDir = options.baseDir ?? null;
  return [
    StarterKit.configure({
      codeBlock: false,
      underline: false,
      heading: { levels: [1, 2, 3, 4, 5, 6] },
      link: false,
    }),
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
    CodeBlockLowlight.configure({
      lowlight,
      defaultLanguage: null,
      enableTabIndentation: true,
      tabSize: 2,
      exitOnTripleEnter: true,
      exitOnArrowDown: true,
    }),
    TableKit.configure({
      table: {
        resizable: false,
        lastColumnResizable: false,
        renderWrapper: true,
        allowTableNodeSelection: true,
      },
    }),
    TaskList,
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
    Markdown.configure({
      indentation: { style: 'space', size: 2 },
    }),
    TaskInputRule,
    SearchHighlight,
  ];
}
