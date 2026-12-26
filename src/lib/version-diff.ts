/** Limits apply only to the comparison. Copy and restore always use the original string. */
const MAX_CHARACTERS = 2 * 1024 * 1024;
const MAX_LINES = 30_000;
const MAX_CELLS = 2_000_000;
const MAX_ROWS = 400;
const MAX_ROW_LENGTH = 2000;

type LineKind = 'before' | 'current' | 'same' | 'gap';
interface DiffLine {
  kind: LineKind;
  text: string;
  line: number;
}

function splitLines(text: string): string[] | null {
  if (text.length > MAX_CHARACTERS) return null;
  if (!text) return [];
  const lines = text.replace(/\r\n?/g, '\n').split('\n', MAX_LINES + 1);
  return lines.length > MAX_LINES ? null : lines;
}

/** Trim common ends first so small edits in a long document stay cheap. */
export function versionDiff(before: string, current: string) {
  const rows: DiffLine[] = [];
  const left = splitLines(before);
  const right = splitLines(current);
  if (!left || !right) return { rows, notice: '文档过长，无法逐行比较。可查看原文。' };

  let start = 0;
  while (start < left.length && left[start] === right[start]) start++;
  let endLeft = left.length;
  let endRight = right.length;
  while (endLeft > start && endRight > start && left[endLeft - 1] === right[endRight - 1]) {
    endLeft--;
    endRight--;
  }
  if (start === endLeft && start === endRight) return { rows, notice: '与当前内容相同。' };

  // Bound both the LCS matrix and the DOM. For extensive rewrites show the changed block.
  const width = endRight - start + 1;
  const cells = width * (endLeft - start + 1);
  let truncated = false;
  function add(kind: LineKind, text: string, line: number) {
    if (text.length > MAX_ROW_LENGTH) {
      text = text.slice(0, MAX_ROW_LENGTH) + '…';
      truncated = true;
    }
    rows.push({ kind, text, line });
  }

  if (cells > MAX_CELLS) {
    // Reserve space for both sides, even when the first block is thousands of lines.
    for (let i = start; i < Math.min(endLeft, start + MAX_ROWS / 2); i++) add('before', left[i], i + 1);
    for (let j = start; j < Math.min(endRight, start + MAX_ROWS / 2); j++) add('current', right[j], j + 1);
    return { rows, notice: '改动较多，仅显示两段开头的部分内容。' };
  }
  const lengths = new Uint16Array(cells);
  for (let i = endLeft - 1; i >= start; i--) {
    for (let j = endRight - 1; j >= start; j--) {
      const at = (i - start) * width + j - start;
      lengths[at] = left[i] === right[j]
        ? lengths[at + width + 1] + 1
        : Math.max(lengths[at + width], lengths[at + 1]);
    }
  }

  let i = Math.max(0, start - 2);
  let j = i;
  while (i < endLeft || j < endRight) {
    if (rows.length >= MAX_ROWS) {
      truncated = true;
      break;
    }
    if (i < endLeft && j < endRight && left[i] === right[j]) {
      const from = i;
      while (i < endLeft && j < endRight && left[i] === right[j]) {
        i++;
        j++;
      }
      for (let k = from; k < i; k++) {
        if (k === from + 2 && i - from > 5) {
          add('gap', '…', 0);
          k = i - 3;
        } else {
          add('same', left[k], k + 1);
        }
      }
      continue;
    }
    const at = (i - start) * width + j - start;
    if (j === endRight || (i < endLeft && lengths[at + width] >= lengths[at + 1])) {
      add('before', left[i], i + 1);
      i++;
    } else {
      add('current', right[j], j + 1);
      j++;
    }
  }
  if (i === endLeft && j === endRight) {
    for (let k = i; k < Math.min(left.length, i + 2); k++) add('same', left[k], k + 1);
  }
  return { rows, notice: truncated ? '仅显示部分内容。' : '' };
}
