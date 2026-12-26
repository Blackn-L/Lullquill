import {
  Extension,
  type MarkdownLexerConfiguration,
  type MarkdownToken,
} from '@tiptap/core';

type OrderedMarkerType = 'a' | 'A' | 'i' | 'I';

interface OrderedLineMatch {
  indent: string;
  marker: string;
  separator: string;
  spacing: string;
  content: string;
}

const ROMAN_NUMERALS: Array<[number, string]> = [
  [1000, 'm'],
  [900, 'cm'],
  [500, 'd'],
  [400, 'cd'],
  [100, 'c'],
  [90, 'xc'],
  [50, 'l'],
  [40, 'xl'],
  [10, 'x'],
  [9, 'ix'],
  [5, 'v'],
  [4, 'iv'],
  [1, 'i'],
];

const ALPHA = 'abcdefghijklmnopqrstuvwxyz';
const ORDERED_LINE_RE = /^([ \t]*)(\d+|[ivxlcdmIVXLCDM]+|[a-zA-Z]{1,2})([.)])([ \t]+)(.*)$/;
const BULLET_LINE_RE = /^[-+*][ \t]+/;
const LAZY_INTERRUPTERS: RegExp[] = [
  /^#{1,6}(?:[ \t]|$)/,
  BULLET_LINE_RE,
  /^(?:```|~~~)/,
  /^\$\$/,
  /^(?:(?:-[ \t]*){3,}|(?:_[ \t]*){3,}|(?:\*[ \t]*){3,})$/,
  /^>/,
];

function toRoman(value: number): string {
  let remaining = value;
  let result = '';
  for (const [amount, numeral] of ROMAN_NUMERALS) {
    while (remaining >= amount) {
      result += numeral;
      remaining -= amount;
    }
  }
  return result;
}

function fromRoman(marker: string): number {
  const lower = marker.toLowerCase();
  let index = 0;
  let result = 0;
  while (index < lower.length) {
    let matched = false;
    for (const [value, numeral] of ROMAN_NUMERALS) {
      if (lower.startsWith(numeral, index)) {
        result += value;
        index += numeral.length;
        matched = true;
        break;
      }
    }
    if (!matched) {
      return 0;
    }
  }
  return result;
}

function isValidRoman(marker: string): boolean {
  if (!/^[ivxlcdmIVXLCDM]+$/.test(marker)) {
    return false;
  }
  const value = fromRoman(marker);
  if (value <= 0) {
    return false;
  }
  return marker === marker.toLowerCase() ? toRoman(value) === marker : toRoman(value).toUpperCase() === marker;
}

function alphaMarker(value: number): string {
  if (value <= 26) {
    return ALPHA[value - 1] ?? '';
  }
  const first = Math.floor((value - 1) / 26) - 1;
  const second = (value - 1) % 26;
  if (first < 0) {
    return ALPHA[second] ?? '';
  }
  return `${ALPHA[first] ?? ''}${ALPHA[second] ?? ''}`;
}

function fromAlpha(marker: string): number {
  const lower = marker.toLowerCase();
  if (lower.length === 1) {
    return lower.charCodeAt(0) - 'a'.charCodeAt(0) + 1;
  }
  if (lower.length === 2) {
    const first = lower.charCodeAt(0) - 'a'.charCodeAt(0);
    const second = lower.charCodeAt(1) - 'a'.charCodeAt(0);
    return (first + 1) * 26 + second + 1;
  }
  return 0;
}

function detectMarkerType(marker: string): OrderedMarkerType | undefined {
  if (!marker || /^\d+$/.test(marker)) {
    return undefined;
  }
  if (isValidRoman(marker)) {
    return marker === marker.toLowerCase() ? 'i' : 'I';
  }
  if (/^[a-z]{1,2}$/.test(marker)) {
    return 'a';
  }
  if (/^[A-Z]{1,2}$/.test(marker)) {
    return 'A';
  }
  return undefined;
}

function markerToStart(marker: string): number {
  if (/^\d+$/.test(marker)) {
    return Number.parseInt(marker, 10);
  }
  const type = detectMarkerType(marker);
  if (type === 'i' || type === 'I') {
    return fromRoman(marker);
  }
  if (type === 'a' || type === 'A') {
    const start = fromAlpha(marker);
    return start > 0 ? start : 1;
  }
  return 1;
}

function matchOrderedLine(line: string): OrderedLineMatch | null {
  const match = line.match(ORDERED_LINE_RE);
  if (!match) {
    return null;
  }
  const [, indent, marker, separator, spacing, content] = match;
  if (!/^\d+$/.test(marker) && !detectMarkerType(marker)) {
    return null;
  }
  return { indent, marker, separator, spacing, content };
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
    if (line.trim() === '') {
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

function previousSiblingIsTaskList(tokens: MarkdownToken[]): boolean {
  if (!Array.isArray(tokens)) {
    return false;
  }
  for (let index = tokens.length - 1; index >= 0; index -= 1) {
    const token = tokens[index];
    if (token.type === 'space') {
      continue;
    }
    return token.type === 'taskList';
  }
  return false;
}

/** Single letters that are valid Roman numerals are also valid alpha markers. */
function isAmbiguousSingleLetterMarker(marker: string): boolean {
  if (!/^[a-zA-Z]$/.test(marker)) {
    return false;
  }
  const type = detectMarkerType(marker);
  return type === 'i' || type === 'I';
}

function nextSiblingOrderedMarker(lines: string[], baseIndent: number): string | null {
  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.trim() === '') {
      continue;
    }
    const indent = leadingIndent(line);
    if (indent > baseIndent) {
      continue;
    }
    if (indent < baseIndent) {
      return null;
    }
    const match = matchOrderedLine(line);
    return match ? match.marker : null;
  }
  return null;
}

/**
 * Decide what an ambiguous single-letter marker means when the list is part
 * of D2's split output:
 * - a following sibling that is the next alpha marker (`c.` -> `d.`) => alpha;
 * - a following sibling that is the next Roman numeral (`c.` -> `ci.`) => Roman;
 * - no following sibling at all and the immediately preceding sibling token is
 *   the task list produced by the conversion => alpha (the generated tail has
 *   only one item left).
 * Anything else keeps TipTap's stock interpretation.
 */
function classifyAmbiguousMarker(
  lines: string[],
  baseIndent: number,
  marker: string,
): 'alpha' | 'roman' | null {
  if (!isAmbiguousSingleLetterMarker(marker)) {
    return null;
  }
  const nextMarker = nextSiblingOrderedMarker(lines, baseIndent);
  if (nextMarker === null) {
    return null;
  }
  const upper = marker !== marker.toLowerCase();
  const alphaNext = alphaMarker(fromAlpha(marker) + 1);
  if (nextMarker === (upper ? alphaNext.toUpperCase() : alphaNext)) {
    return 'alpha';
  }
  const romanNext = toRoman(fromRoman(marker) + 1);
  if (nextMarker === (upper ? romanNext.toUpperCase() : romanNext)) {
    return 'roman';
  }
  return null;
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
 * True only for the mixed shape D2 can generate inside an ordered item:
 * nested ordered items and a sibling task list at the same deeper indentation
 * (for example `   1. one` / `   - [x] two` / `   3. three`). Ordinary nested
 * ordered lists without a task line, nested task children without ordered
 * siblings, and anything inside a fenced code block stay with stock TipTap.
 */
function hasNestedMixedOrderedTaskSiblings(lines: string[], baseIndent: number): boolean {
  let fence: { char: string; length: number } | null = null;
  let perIndent = new Map<number, { ordered: boolean; task: boolean }>();
  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index];
    const trimmed = line.trimStart();
    if (fence) {
      if (closingFence(trimmed, fence)) {
        fence = null;
      }
      continue;
    }
    if (trimmed === '') {
      continue;
    }
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      fence = { char: marker[0], length: marker.length };
      continue;
    }
    const indent = leadingIndent(line);
    if (indent === baseIndent && matchOrderedLine(line)) {
      // A new item of this ordered list starts its own nested content scope.
      perIndent = new Map();
      continue;
    }
    if (indent <= baseIndent) {
      // A non-blank line at (or left of) the list marker column that is not a
      // sibling ordered item ends this ordered list. Anything after it belongs
      // to later blocks and must not make this ordinary list look "mixed".
      return false;
    }
    let entry = perIndent.get(indent);
    if (!entry) {
      entry = { ordered: false, task: false };
      perIndent.set(indent, entry);
    }
    if (matchOrderedLine(line)) {
      entry.ordered = true;
    } else if (TASK_LINE_RE.test(trimmed)) {
      entry.task = true;
    }
    if (entry.ordered && entry.task) {
      return true;
    }
  }
  return false;
}

/**
 * Guard for the custom ordered tokenizer. Ordinary ordered lists (numeric,
 * alpha, Roman, 4-space nesting, fences, lazy lines, indented rules, leading
 * spaces...) are left entirely to TipTap's stock tokenizer. The custom parser
 * only runs for:
 * 1. an ambiguous single-letter tail whose immediately preceding sibling token
 *    is the task list from D2's conversion; or
 * 2. an ordered list whose own item contains nested ordered items and a
 *    sibling task line at the same deeper indentation (D2's nested mixed shape).
 */
export function shouldUseCustomOrderedTokenizer(src: string, tokens: MarkdownToken[]): boolean {
  const lines = src.split('\n');
  const first = lines[0] ? matchOrderedLine(lines[0]) : null;
  if (!first) {
    return false;
  }
  const baseIndent = first.indent.length;
  const ambiguous = isAmbiguousSingleLetterMarker(first.marker);
  const isolatedSingleLetter = ambiguous && nextSiblingOrderedMarker(lines, baseIndent) === null;
  // Ambiguous markers may occur inside a parent task list where the nested
  // lexer has no preceding sibling tokens. A following marker resolves the
  // sequence (alpha `c./d.`, `i./j.` vs Roman `c./ci.`, `i./ii.`); with no
  // following marker the generated single-item tail defaults to alpha.
  // Genuine Roman continuations stay Roman through classifyAmbiguousMarker.
  const resolvableSequence = ambiguous && classifyAmbiguousMarker(lines, baseIndent, first.marker) !== null;
  if (ambiguous && (previousSiblingIsTaskList(tokens) || isolatedSingleLetter || resolvableSequence)) {
    return true;
  }
  return hasNestedMixedOrderedTaskSiblings(lines, baseIndent);
}

/**
 * Ordered-list block tokenizer for Lullquill.
 *
 * TipTap 3.35.3's stock ordered tokenizer flattens every ordered marker at any
 * indentation and treats any indented non-ordered line as continuation text of
 * the previous ordered item. In a nested ordered list split around a task
 * item, `- [x] two` was therefore swallowed into `1. one`, and the following
 * `3. three` became the next item of the same nested list (renumbered 2). It
 * also parses an isolated alpha marker such as `c.` as Roman 100.
 *
 * This tokenizer keeps the same token shape and marker support (numeric,
 * alpha, Roman) but parses one nesting level per call: an item's indented
 * continuation lines are dedented and handed back to the regular block lexer,
 * so nested ordered / task / bullet lists stay siblings inside the item
 * exactly as written.
 *
 * It is a targeted fallback only: shouldUseCustomOrderedTokenizer() sends every
 * ordinary ordered list to TipTap's stock tokenizer unchanged. Ambiguous
 * single-letter tails resolve from the next sibling marker (alpha next vs
 * Roman next), or default to alpha only for a single-item generated tail whose
 * immediately preceding sibling token is the conversion's task list.
 */
export function tokenizeOrderedList(
  src: string,
  _tokens: MarkdownToken[],
  lexer: MarkdownLexerConfiguration,
): MarkdownToken | undefined {
  const lines = src.split('\n');
  const first = lines[0] ? matchOrderedLine(lines[0]) : null;
  if (!first) {
    return undefined;
  }
  const baseIndent = first.indent.length;
  const firstParsed = detectMarkerType(first.marker);
  let listType: OrderedMarkerType | undefined = firstParsed;
  let listStart = markerToStart(first.marker);
  if ((listType === 'i' || listType === 'I') && isAmbiguousSingleLetterMarker(first.marker)) {
    const upper = first.marker !== first.marker.toLowerCase();
    const kind = classifyAmbiguousMarker(lines, baseIndent, first.marker);
    const generatedSingleTail =
      kind === null &&
      nextSiblingOrderedMarker(lines, baseIndent) === null;
    if (kind === 'alpha' || generatedSingleTail) {
      listType = upper ? 'A' : 'a';
      listStart = fromAlpha(first.marker);
    }
    // 'roman' (or an unrelated following marker) keeps TipTap's stock Roman
    // interpretation, so a genuine Roman list after a task list is untouched.
  }

  const offsets: number[] = [0];
  for (let index = 0; index < lines.length; index += 1) {
    offsets.push(offsets[index] + lines[index].length + (index < lines.length - 1 ? 1 : 0));
  }

  const items: MarkdownToken[] = [];
  let index = 0;
  while (index < lines.length) {
    const match = matchOrderedLine(lines[index]);
    if (!match || match.indent.length !== baseIndent) {
      break;
    }
    const contentIndent = match.indent.length + match.marker.length + match.separator.length + match.spacing.length;
    const itemLines = [match.content];
    const rawLines = [lines[index]];
    const continuationLines: Array<{ index: number; line: string }> = [];
    index += 1;
    let pendingBlanks: string[] = [];

    while (index < lines.length) {
      const nextLine = lines[index];
      if (nextLine.trim() === '') {
        pendingBlanks.push(nextLine);
        index += 1;
        continue;
      }
      const nextIndent = leadingIndent(nextLine);
      if (nextIndent > baseIndent) {
        if (pendingBlanks.length > 0) {
          itemLines.push(...pendingBlanks.map(() => ''));
          rawLines.push(...pendingBlanks);
          pendingBlanks = [];
        }
        continuationLines.push({ index: itemLines.length, line: nextLine });
        itemLines.push(nextLine);
        rawLines.push(nextLine);
        index += 1;
        continue;
      }
      const sibling = matchOrderedLine(nextLine);
      if (sibling && sibling.indent.length === baseIndent) {
        rawLines.push(...pendingBlanks);
        pendingBlanks = [];
        break;
      }
      if (pendingBlanks.length === 0 && !interruptsLazyContinuation(nextLine)) {
        itemLines.push(nextLine);
        rawLines.push(nextLine);
        index += 1;
        continue;
      }
      rawLines.push(...pendingBlanks);
      pendingBlanks = [];
      break;
    }
    rawLines.push(...pendingBlanks);

    // Remove the block's own common indentation, not a fixed marker width.
    // Valid nested lists may be indented four spaces under `1. ` (stock accepts
    // 3–8); dedenting only three would leave a phantom one-space level and turn
    // hand-written task/ordered siblings into nested children.
    const commonIndent =
      continuationLines.length > 0
        ? Math.min(...continuationLines.map(entry => leadingIndent(entry.line)))
        : contentIndent;
    for (const entry of continuationLines) {
      itemLines[entry.index] = dedent(entry.line, commonIndent);
    }
    const { paragraphLines, blockLines } = splitItemContent(itemLines);
    const itemTokens: MarkdownToken[] = [];
    const mainText = paragraphLines.join('\n').trim();
    if (mainText) {
      itemTokens.push({ type: 'paragraph', raw: mainText, tokens: lexer.inlineTokens(mainText) });
    }
    const additionalContent = blockLines.join('\n').trim();
    if (additionalContent) {
      itemTokens.push(...lexer.blockTokens(additionalContent));
    }
    items.push({ type: 'list_item', raw: rawLines.join('\n'), tokens: itemTokens });
  }

  if (items.length === 0) {
    return undefined;
  }
  return {
    type: 'list',
    ordered: true,
    start: listStart,
    typeMarker: listType,
    items,
    raw: src.slice(0, offsets[Math.min(index, lines.length)]),
  };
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
    tokenize: (src, tokens, lexer) =>
      shouldUseCustomOrderedTokenizer(src, tokens) ? tokenizeOrderedList(src, tokens, lexer) : undefined,
  },
});
