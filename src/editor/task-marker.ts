import type { Node as ProseMirrorNode, NodeType } from '@tiptap/pm/model';

/** Replacement pieces for an ordinary list whose current item becomes a task item. */
interface SplitListResult {
  /** Ordinary siblings before the converted item, in the original list type. */
  before: ProseMirrorNode | null;
  /** The converted item as a single-item task list. */
  taskList: ProseMirrorNode;
  /** Ordinary siblings after the converted item, in the original list type. */
  after: ProseMirrorNode | null;
}

/** Transaction-ready result of converting one ordinary list item into a task item. */
export interface ListItemTaskConversion {
  /** Nodes replacing the parent's children from `replaceFromOffset` to `replaceToOffset`. */
  nodes: ProseMirrorNode[];
  /** Replacement start relative to the start of the original ordinary list node. */
  replaceFromOffset: number;
  /** Replacement end relative to the start of the original ordinary list node. */
  replaceToOffset: number;
  /** Caret position relative to the start of the original ordinary list node. */
  cursorOffset: number;
}

function isOrdinaryList(node: ProseMirrorNode): boolean {
  return node.type.name === 'bulletList' || node.type.name === 'orderedList';
}

/** Ordered siblings keep counting from the original list instead of restarting at 1. */
function orderedListAttrsAfter(listNode: ProseMirrorNode, itemIndex: number): Record<string, unknown> {
  if (listNode.type.name !== 'orderedList') {
    return listNode.attrs;
  }
  const start = typeof listNode.attrs.start === 'number' && Number.isFinite(listNode.attrs.start) ? listNode.attrs.start : 1;
  return { ...listNode.attrs, start: start + itemIndex + 1 };
}

/**
 * Split one ordinary list so that only the item at `itemIndex` is converted to
 * a task item. Every sibling (including nested content) stays in an ordinary
 * list of the original type: `[before-list, taskList, after-list]`, omitting
 * empty sides. Returns null when the list is not an ordinary list of plain
 * list items, so the caller can leave the document untouched.
 */
function splitListForTaskItem(
  listNode: ProseMirrorNode,
  itemIndex: number,
  checked: boolean,
  taskListType: NodeType,
  taskItemType: NodeType,
): SplitListResult | null {
  if (!isOrdinaryList(listNode) || itemIndex < 0 || itemIndex >= listNode.childCount) {
    return null;
  }
  const items: ProseMirrorNode[] = [];
  for (let index = 0; index < listNode.childCount; index += 1) {
    const child = listNode.child(index);
    if (child.type.name !== 'listItem') {
      return null;
    }
    items.push(child);
  }
  const current = items[itemIndex];
  const beforeItems = items.slice(0, itemIndex);
  const afterItems = items.slice(itemIndex + 1);
  const before = beforeItems.length > 0 ? listNode.type.create(listNode.attrs, beforeItems) : null;
  const after =
    afterItems.length > 0 ? listNode.type.create(orderedListAttrsAfter(listNode, itemIndex), afterItems) : null;
  const taskItem = taskItemType.create({ checked }, current.content);
  const taskList = taskListType.create(null, [taskItem]);
  return { before, taskList, after };
}

/**
 * Convert only the item at `itemIndex` of an ordinary list into a task item.
 *
 * The converted task list is normalised with immediately adjacent task lists
 * in the same parent: Markdown serialises adjacent task lists with blank lines
 * and parsers read them back as one list, so keeping two neighbouring
 * taskList nodes would make a WYSIWYG save differ from a source-mode remount.
 * This can happen on either side when the converted item is the first or last
 * item of its ordinary list and a task list already sits next to it.
 *
 * `paragraphOffsetInItem` is the offset of the matched paragraph from the start
 * of the current list item's content, measured after the marker was deleted
 * (preceding blocks are unchanged by deleting text inside that paragraph). It
 * lets the caret land in the actual paragraph that was typed in, including a
 * non-first paragraph or a paragraph nested in a blockquote or inner list.
 */
export function convertListItemToTask(options: {
  parent: ProseMirrorNode;
  listIndex: number;
  listNode: ProseMirrorNode;
  itemIndex: number;
  checked: boolean;
  paragraphOffsetInItem: number;
  taskListType: NodeType;
  taskItemType: NodeType;
}): ListItemTaskConversion | null {
  const { parent, listIndex, listNode, itemIndex, checked, paragraphOffsetInItem, taskListType, taskItemType } = options;
  if (listIndex < 0 || listIndex >= parent.childCount || parent.child(listIndex) !== listNode) {
    return null;
  }
  const split = splitListForTaskItem(listNode, itemIndex, checked, taskListType, taskItemType);
  if (!split) {
    return null;
  }

  let leadingReplacedSize = 0;
  let trailingReplacedSize = 0;
  const taskItems: ProseMirrorNode[] = [];
  const previousTaskLists: ProseMirrorNode[] = [];
  const nextTaskLists: ProseMirrorNode[] = [];

  // Merging preceding task lists is only possible when no ordinary before
  // list separates them from the new task list. There may be several adjacent
  // task lists in a row (for example parsed `- [x] C\n\n- [ ] D`), so absorb
  // the whole contiguous run, preserving order.
  if (!split.before) {
    let cursor = listIndex - 1;
    while (cursor >= 0) {
      const previous = parent.child(cursor);
      if (previous.type !== taskListType) {
        break;
      }
      previousTaskLists.unshift(previous);
      leadingReplacedSize += previous.nodeSize;
      cursor -= 1;
    }
  }
  for (const list of previousTaskLists) {
    list.forEach(item => taskItems.push(item));
  }
  const convertedItemOrdinal = taskItems.length;
  taskItems.push(split.taskList.child(0));

  // Likewise absorb every contiguous following task list when the current
  // ordinary item was the last one in its list.
  if (!split.after) {
    let cursor = listIndex + 1;
    while (cursor < parent.childCount) {
      const next = parent.child(cursor);
      if (next.type !== taskListType) {
        break;
      }
      nextTaskLists.push(next);
      trailingReplacedSize += next.nodeSize;
      cursor += 1;
    }
  }
  for (const list of nextTaskLists) {
    list.forEach(item => taskItems.push(item));
  }

  const mergedTaskList = taskListType.create(null, taskItems);
  const nodes: ProseMirrorNode[] = [];
  if (split.before) {
    nodes.push(split.before);
  }
  nodes.push(mergedTaskList);
  if (split.after) {
    nodes.push(split.after);
  }

  const taskListStartOffset = -leadingReplacedSize + (split.before ? split.before.nodeSize : 0);
  let precedingTaskItemSize = 0;
  for (let index = 0; index < convertedItemOrdinal; index += 1) {
    precedingTaskItemSize += taskItems[index].nodeSize;
  }
  // taskList open + preceding task items + taskItem open + target paragraph's
  // offset inside the item + paragraph open = caret at the paragraph text start.
  const cursorOffset = taskListStartOffset + 3 + precedingTaskItemSize + paragraphOffsetInItem;

  return {
    nodes,
    replaceFromOffset: -leadingReplacedSize,
    replaceToOffset: listNode.nodeSize + trailingReplacedSize,
    cursorOffset,
  };
}
