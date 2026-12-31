import {
  Extension,
  type MarkdownLexerConfiguration,
  type MarkdownToken,
} from '@tiptap/core';
import { detectMarkerType, getListMarker, markerToStart, ORDERED_LIST_MARKER_PATTERN } from '@tiptap/extension-list';

interface OrderedLineMatch {
  indent: string;
  marker: string;
  typeMarker: string | undefined;
  content: string;
}

const ORDERED_LINE_RE = new RegExp(String.raw`^([ \t]*)(${ORDERED_LIST_MARKER_PATTERN})[.)][ \t]+(.*)$`);
const BULLET_LINE_RE = /^[-+*][ \t]+/;
const LAZY_INTERRUPTERS: RegExp[] = [
  /^#{1,6}(?:[ \t]|$)/,
  BULLET_LINE_RE,
  /^(?:```|~~~)/,
  /^\$\$/,
  /^(?:(?:-[ \t]*){3,}|(?:_[ \t]*){3,}|(?:\*[ \t]*){3,})$/,
  /^>/,
];

function matchOrderedLine(line: string): OrderedLineMatch | null {
  const match = line.match(ORDERED_LINE_RE);
  if (!match) {
    return null;
  }
  const [, indent, marker, content] = match;
  const typeMarker = detectMarkerType(marker);
  if (!typeMarker && !/^\d+$/.test(marker)) {
    return null;
  }
  return { indent, marker, typeMarker, content };
}

function leadingIndent(line: string): number {
  return line.length - line.trimStart().length;
}

function dedent(line: string, amount: number): string {
  let index = 0;
  while (index < line.length && index < amount && (line[index] === ' ' || line[index] === '\t')) {
    index += 1;
  }
  return line.slice(index);
}

function interruptsLazyContinuation(line: string): boolean {
  const trimmed = line.trimStart();
  if (matchOrderedLine(trimmed)) {
    return true;
  }
  return LAZY_INTERRUPTERS.some(pattern => pattern.test(trimmed));
}

/**
 * Split an item's content into its opening paragraph and the blocks that
 * follow it. Marked's paragraph tokenizer does not know alpha/Roman ordered
 * markers interrupt a paragraph, so `parent\n   a. one` would otherwise become
 * one paragraph instead of a paragraph plus a nested list. This mirrors
 * TipTap's own splitItemContent rules.
 */
function splitItemContent(contentLines: string[]): { paragraphLines: string[]; blockLines: string[] } {
  const paragraphLines: string[] = [];
  const blockLines: string[] = [];
  let reachedBlockBoundary = false;
  for (const line of contentLines) {
    if (reachedBlockBoundary) {
      blockLines.push(line);
      continue;
    }
    if (/^[ \t]*$/.test(line)) {
      reachedBlockBoundary = true;
      blockLines.push(line);
      continue;
    }
    if (paragraphLines.length > 0) {
      const trimmed = line.trimStart();
      const thematicBreak = /^(?:(?:-[ \t]*){3,}|(?:_[ \t]*){3,}|(?:\*[ \t]*){3,})$/.test(trimmed);
      const startsBlock =
        matchOrderedLine(trimmed) !== null ||
        BULLET_LINE_RE.test(trimmed) ||
        /^#{1,6}(?:[ \t]|$)/.test(trimmed) ||
        (thematicBreak && !trimmed.startsWith('-')) ||
        /^>\s?/.test(trimmed) ||
        /^(?:```|~~~)/.test(trimmed) ||
        /^\$\$/.test(trimmed);
      if (startsBlock) {
        reachedBlockBoundary = true;
        blockLines.push(line);
        continue;
      }
    }
    paragraphLines.push(line);
  }
  return { paragraphLines, blockLines };
}

function previousSiblingIsTaskList(tokens: MarkdownToken[], end = tokens.length): boolean {
  for (let index = end - 1; index >= 0; index -= 1) {
    const token = tokens[index];
    if (token.type === 'space') {
      continue;
    }
    return token.type === 'taskList';
  }
  return false;
}

function isAmbiguous(marker: string): boolean {
  return /^[ivxlcdm]$/i.test(marker);
}

function isRoman(line: OrderedLineMatch): boolean {
  return line.typeMarker === 'i' || line.typeMarker === 'I';
}

function alphaAttributes(marker: string) {
  return {
    typeMarker: marker === marker.toLowerCase() ? 'a' : 'A',
    start: marker.toLowerCase().charCodeAt(0) - 'a'.charCodeAt(0) + 1,
  };
}

function readLine(src: string, start: number) {
  const newline = src.indexOf('\n', start);
  return newline === -1
    ? { text: src.slice(start), end: src.length }
    : { text: src.slice(start, newline), end: newline + 1 };
}

/**
 * TaskList parses its nested checkbox run and the following Markdown in two
 * separate lexer calls. At the task-item boundary the siblings are reunited,
 * so we can identify a generated alpha tail without guessing for other lists.
 */
export function resolveNestedTaskTail(item: MarkdownToken): MarkdownToken {
  const nested: MarkdownToken[] | undefined = item.nestedTokens;
  if (!nested || nested.length < 2) return item;
  const nestedTokens = nested.map((token, index) => {
    if (!token.ordered || token.items?.length !== 1 || !token.raw) return token;
    const marker = matchOrderedLine(readLine(token.raw, 0).text)?.marker;
    if (!marker || !isAmbiguous(marker) || !previousSiblingIsTaskList(nested, index)) return token;
    return { ...token, ...alphaAttributes(marker) };
  });
  return { ...item, nestedTokens };
}

const TASK_LINE_RE = /^[-+*][ \t]+\[[ xX]\](?:[ \t]|$)/;

function closingFence(trimmed: string, fence: { char: string; length: number }): boolean {
  let count = 0;
  while (count < trimmed.length && trimmed[count] === fence.char) {
    count += 1;
  }
  return count >= fence.length && trimmed.slice(count).trim() === '';
}

/**
 * Scan only the list and its possible continuation after a task conversion.
 * Marked offers the entire remaining document at each block boundary, so
 * even splitting that string into lines is quadratic.
 */
function inspectList(src: string, offset: number, first: OrderedLineMatch) {
  const baseIndent = first.indent.length;
  const roman = isRoman(first);
  let fence: { char: string; length: number } | null = null;
  const perIndent = new Map<number, 'ordered' | 'task'>();
  let nextMarker: string | null = null;
  let skippedTasks = 0;
  let needsNestedLexer = first.content.includes('\u00a0');
  while (offset < src.length) {
    const { text, end } = readLine(src, offset);
    offset = end;
    if (text.includes('\u00a0')) needsNestedLexer = true;
    const trimmed = text.trimStart();
    if (fence) {
      if (closingFence(trimmed, fence)) fence = null;
      continue;
    }
    if (!trimmed) continue;
    const indent = text.length - trimmed.length;
    if (indent < baseIndent) break;
    if (indent === baseIndent) {
      // A conversion can leave just one marker before a run of sibling tasks.
      // Count those items for numbering, without consuming them into the list.
      if (!nextMarker && TASK_LINE_RE.test(trimmed) && isAmbiguous(first.marker)) {
        skippedTasks += 1;
        continue;
      }
      const sibling = matchOrderedLine(text);
      if (!sibling) break;
      nextMarker ??= sibling.marker;
      if (skippedTasks || needsNestedLexer) break;
      perIndent.clear();
      continue;
    }
    if (skippedTasks) continue;
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      if (roman) needsNestedLexer = true;
      const marker = fenceMatch[1];
      fence = { char: marker[0], length: marker.length };
      continue;
    }
    const child = matchOrderedLine(trimmed);
    const kind = child ? 'ordered' : TASK_LINE_RE.test(trimmed) ? 'task' : null;
    if (!kind) continue;
    // A nested Roman marker also needs its own lookahead: c./d. is alpha.
    if (child && (roman || isRoman(child))) needsNestedLexer = true;
    if (perIndent.has(indent) && perIndent.get(indent) !== kind) needsNestedLexer = true;
    perIndent.set(indent, kind);
    if (needsNestedLexer && nextMarker) break;
  }
  return { needsNestedLexer, nextMarker, skippedTasks };
}

/**
 * TipTap flattens ordered markers before parsing fences and sibling blocks.
 * Parse affected lists one level at a time and let the block lexer handle
 * each item's dedented children.
 */
function tokenizeOrderedList(
  src: string,
  tokens: MarkdownToken[],
  lexer: MarkdownLexerConfiguration,
): MarkdownToken | undefined {
  const opening = readLine(src, 0);
  const first = matchOrderedLine(opening.text);
  if (!first) return undefined;

  const baseIndent = first.indent.length;
  const { needsNestedLexer, nextMarker, skippedTasks } = inspectList(src, opening.end, first);
  const alpha = isAmbiguous(first.marker) ? alphaAttributes(first.marker) : null;
  // A single marker stays Roman unless it is a task tail or the sequence
  // proves it is alphabetic (c, d or c, checkbox, e). getListMarker is zero-based.
  const singleItem = nextMarker === null || skippedTasks > 0;
  const useAlpha = alpha && (
    (singleItem && previousSiblingIsTaskList(tokens)) ||
    nextMarker === getListMarker(alpha.typeMarker, alpha.start + skippedTasks, '')
  );
  if (!needsNestedLexer && !useAlpha) return undefined;
  const attrs = useAlpha
    ? alpha
    : { typeMarker: first.typeMarker, start: markerToStart(first.marker) };

  const items: MarkdownToken[] = [];
  let offset = 0;
  while (offset < src.length) {
    const line = readLine(src, offset);
    const match = matchOrderedLine(line.text);
    if (!match || match.indent.length !== baseIndent) break;

    const start = offset;
    offset = line.end;
    const itemLines = [match.content];
    const continuationIndexes: number[] = [];
    let commonIndent = Infinity;
    let blanks = 0;
    while (offset < src.length) {
      const next = readLine(src, offset);
      if (/^[ \t]*$/.test(next.text)) {
        blanks += 1;
        offset = next.end;
        continue;
      }
      const indent = leadingIndent(next.text);
      if (indent > baseIndent) {
        while (blanks > 0) {
          itemLines.push('');
          blanks -= 1;
        }
        commonIndent = Math.min(commonIndent, indent);
        continuationIndexes.push(itemLines.length);
      } else if (blanks || interruptsLazyContinuation(next.text)) {
        break;
      }
      itemLines.push(next.text);
      offset = next.end;
    }

    // Four-space and wider handwritten nested lists share the same parent.
    for (const index of continuationIndexes) {
      itemLines[index] = dedent(itemLines[index], commonIndent);
    }
    const { paragraphLines, blockLines } = splitItemContent(itemLines);
    const itemTokens: MarkdownToken[] = [];
    const mainText = paragraphLines.join('\n').replace(/^[ \t\n]+|[ \t\n]+$/g, '');
    if (mainText) {
      itemTokens.push({ type: 'paragraph', raw: mainText, tokens: lexer.inlineTokens(mainText) });
    }
    const additionalContent = blockLines.join('\n').replace(/^[ \t\n]+|[ \t\n]+$/g, '');
    if (additionalContent) {
      itemTokens.push(...lexer.blockTokens(additionalContent));
    }
    const raw = src.slice(start, offset).replace(/\n$/, '');
    items.push({ type: 'list_item', raw, tokens: itemTokens });
  }

  return { type: 'list', ordered: true, ...attrs, items, raw: src.slice(0, offset) };
}

/**
 * Registered after StarterKit's list extensions (low priority) so marked tries
 * this block tokenizer before TipTap's stock ordered-list tokenizer. It only
 * replaces Markdown tokenization; schema, commands and serializers stay stock.
 */
export const LullquillOrderedListMarkdown = Extension.create({
  name: 'lullquillOrderedListMarkdown',
  priority: 1,

  markdownTokenizer: {
    name: 'lullquillOrderedList',
    level: 'block',
    // Like TipTap's stock ordered tokenizer: marked already breaks paragraphs
    // at start-of-line list markers, so never probe mid-line.
    start: () => -1,
    tokenize: tokenizeOrderedList,
  },
});
