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
): T {
  const mirror = document.createElement('div');
  mirror.setAttribute('aria-hidden', 'true');
  mirror.style.cssText = 'position:fixed; top:0; left:0; visibility:hidden; pointer-events:none';
  mirror.style.width = `${width}px`;
  copySourceStyles(textarea, mirror);
  // Give the caret on the final empty line a measurable rectangle.
  const text = document.createTextNode(textarea.value + '\u200b');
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
