import type { SourceHeading } from '../lib/markdown';

/** Computed text metrics copied to the source-mode mirror so lines wrap identically. */
const MIRROR_STYLE_PROPERTIES = [
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'font-variant',
  'font-stretch',
  'font-kerning',
  'font-feature-settings',
  'font-variation-settings',
  'font-optical-sizing',
  'line-height',
  'letter-spacing',
  'word-spacing',
  'text-align',
  'text-transform',
  'text-indent',
  'text-rendering',
  'white-space',
  'text-wrap',
  'text-wrap-mode',
  'text-wrap-style',
  'overflow-wrap',
  'word-break',
  'line-break',
  'tab-size',
  'hyphens',
  'direction',
  'unicode-bidi',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
] as const;

/** Copy every metric that influences line wrapping from the live textarea. */
export function copySourceStyles(textarea: HTMLTextAreaElement, mirror: HTMLDivElement): void {
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') return;
  try {
    const computed = window.getComputedStyle(textarea);
    for (const property of MIRROR_STYLE_PROPERTIES) {
      mirror.style.setProperty(property, computed.getPropertyValue(property));
    }
  } catch {
    // Without computed styles the overlay simply remains empty-looking; typing is unaffected.
  }
}

/** Measure the rendered lines without changing the selection or undo history. */
export function measureSourceHeadings(textarea: HTMLTextAreaElement, headings: SourceHeading[]): number[] {
  if (!headings.length) return [];
  return measureSource(textarea, top => headings.map(({ pos }) => top(pos)));
}

/** Share a single layout pass for headings, caret and reading position. */
export function measureSource<T>(
  textarea: HTMLTextAreaElement,
  read: (top: (offset: number) => number) => T,
  width = textarea.clientWidth,
  value = textarea.value,
): T {
  const mirror = document.createElement('div');
  mirror.setAttribute('aria-hidden', 'true');
  mirror.style.cssText = 'position:fixed; top:0; left:0; visibility:hidden; pointer-events:none';
  mirror.style.width = `${width}px`;
  copySourceStyles(textarea, mirror);
  // Give the caret on the final empty line a measurable rectangle.
  const text = document.createTextNode(value + '\u200b');
  mirror.append(text);
  document.body.append(mirror);
  try {
    const range = document.createRange();
    const origin = mirror.getBoundingClientRect().top;
    return read(offset => {
      // Analysis can still describe the previous revision during the debounce.
      const pos = Math.min(offset, text.length - 1);
      range.setStart(text, pos);
      range.setEnd(text, pos + 1);
      return range.getBoundingClientRect().top - origin;
    });
  } finally {
    mirror.remove();
  }
}

// Value ranges are available in newer WebViews, ahead of lib.dom.
interface ValueRangeSource extends HTMLTextAreaElement {
  createValueRange?(start: number, end: number): {
    getBoundingClientRect(): DOMRect;
    disconnect(): void;
  };
}

// Keep context on both sides for wrapping, even in a file without newlines.
const CARET_CONTEXT = 2048;

/** Find the beginning of an already wrapped row so the next mirror can
 * start there without changing the breaks that lead up to the caret. */
function rowStart(top: (pos: number) => number, pos: number, lineHeight: number): number {
  const target = top(pos) - lineHeight / 2;
  let low = 0;
  let high = pos;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (top(mid) < target) low = mid + 1;
    else high = mid;
  }
  return low;
}

/** Typewriter padding places the first and last lines at the scroll limits. */
export class SourceCaret {
  private anchor?: { prefix: string; height: number; width: number; font: string };

  centeredScrollTop(source: ValueRangeSource): number {
    const pos = source.selectionStart;
    if (!pos) return 0;
    if (pos === source.textLength) return source.scrollHeight - source.clientHeight;

    const value = source.value;
    // Native ranges can snap an empty line to an adjacent glyph.
    if (source.createValueRange && (value[pos] !== '\n' || value[pos - 1] !== '\n')) {
      const range = source.createValueRange(pos, pos);
      const rect = range.getBoundingClientRect();
      range.disconnect();
      if (rect.height) {
        const box = source.getBoundingClientRect();
        return source.scrollTop + (rect.top + rect.bottom - box.top - box.bottom) / 2;
      }
    }

    // Reuse the height before the edited paragraph. A cached soft break
    // needs extra space before the edit, since the preceding word can rewrap.
    const width = source.clientWidth;
    const { font, lineHeight } = getComputedStyle(source);
    const cached = this.anchor;
    const reuse = cached && cached.width === width && cached.font === font &&
      cached.prefix.length <= pos && value.startsWith(cached.prefix) &&
      (cached.prefix.endsWith('\n') || pos - cached.prefix.length >= CARET_CONTEXT / 2);
    const offset = reuse ? cached.prefix.length : 0;
    const height = reuse ? cached.height : 0;
    const fragment = value.slice(offset, pos + CARET_CONTEXT);
    const head = pos - offset;
    const end = fragment.indexOf('\n', head);
    const text = end < 0 ? fragment : fragment.slice(0, end);
    return measureSource(source, top => {
      let start = text.lastIndexOf('\n') + 1;
      if (head - start > CARET_CONTEXT * 2) {
        start = rowStart(top, head - CARET_CONTEXT, parseFloat(lineHeight));
      }
      const origin = height - top(0);
      if (start) {
        this.anchor = { prefix: value.slice(0, offset + start), height: origin + top(start), width, font };
      }
      return origin + top(head);
    }, width, text);
  }
}
