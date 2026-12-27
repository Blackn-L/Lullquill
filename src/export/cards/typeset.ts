import type { CardBlock, CardOptions, CardRun } from './types';
import { cardStyle, sans, serif } from './templates';

export const WIDTH = 1080;
export const MAX_HEIGHT = 15000;
export const LONG_ERROR = `长图高度超过 ${MAX_HEIGHT} 像素，请改用分页比例。`;
export { sans };
const mono = '"SFMono-Regular",Consolas,monospace';
const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('zh', { granularity: 'grapheme' }) : null;

// Older WebKit can still iterate by Unicode code point without splitting surrogates.
function* codePoints(text: string) {
  let index = 0;
  for (const segment of text) {
    yield { segment, index };
    index += segment.length;
  }
}

function graphemes(text: string) {
  return segmenter?.segment(text) ?? codePoints(text);
}

export type Measure = (font: string, text: string) => number;
type TextBlock = Extract<CardBlock, { runs: CardRun[] }>;

interface Span {
  font: string;
  accent: boolean;
  strike?: boolean;
  text: string;
  width: number;
}

export interface Line {
  spans: Span[];
  width: number;
  indent: number;
}

function typography(block: TextBlock, options: CardOptions, displaySize?: number) {
  const { fontSize, lineHeight, font } = options;
  const { margin, heading, quote } = cardStyle(options);
  const family = font === 'serif' ? serif : sans;
  if (displaySize !== undefined && block.kind !== 'heading') {
    return { size: displaySize, step: Math.round(displaySize * 1.42), family, bold: false, margin };
  }
  if (options.quote && block.kind !== 'code') {
    return { size: quote.size, step: Math.round(quote.size * lineHeight), family, bold: quote.bold, margin };
  }
  if (block.kind === 'heading') {
    const level = Math.min(block.level, 3);
    const size = displaySize ?? Math.max(heading.sizes[level - 1], fontSize + 4);
    const step = Math.round(size * (level === 1 ? heading.leading : 1.45));
    return { size, step, family: heading.family, bold: heading.bold, margin };
  }
  if (block.kind === 'quote') {
    return { ...quote, step: Math.round(quote.size * (lineHeight + 0.03)), margin: margin + quote.inset };
  }
  if (block.kind === 'code') {
    const size = Math.round(fontSize * 0.82);
    return { size, step: Math.round(size * lineHeight), family: mono, bold: false, margin };
  }
  return { size: fontSize, step: Math.round(fontSize * lineHeight), family, bold: false, margin };
}

const opening = /^[「『（《【〈〔〖“‘([{]$/u;
const closing = /^[」』）》】〉〕〗”’、，。！？；：…,.!?:;%％)\]}]$/u;
const latin = /^[\p{Script=Latin}\p{Number}_'’]/u;

function canBreak(before: string, after: string) {
  return !opening.test(before) && !closing.test(after) && !(latin.test(before) && latin.test(after));
}

function breakAt(line: Span[], next: string) {
  // Search across formatting boundaries. Split an overlong word only as a last resort.
  let fallback = 0;
  for (let i = line.length; i > 0; i--) {
    const before = line[i - 1].text;
    const after = line[i]?.text ?? next;
    if (canBreak(before, after)) return i;
    if (!opening.test(before) && !closing.test(after)) fallback ||= i;
  }
  return fallback || line.length;
}

function joinSpans(chars: Span[]) {
  const spans: Span[] = [];
  let width = 0;
  for (const char of chars) {
    const prev = spans[spans.length - 1];
    if (prev && prev.font === char.font && prev.accent === char.accent && prev.strike === char.strike) {
      prev.text += char.text;
      prev.width += char.width;
    } else {
      spans.push({ ...char });
    }
    width += char.width;
  }
  return { spans, width };
}

export function typeset(block: TextBlock, options: CardOptions, measure: Measure, display?: { size: number; maxTitle: number }) {
  const style = typography(block, options, display?.size);
  const maxWidth = WIDTH - 2 * style.margin;
  const code = block.kind === 'code';
  const runs = block.runs.map(run => {
    const size = run.code && !code ? Math.round(style.size * 0.87) : style.size;
    const weight = run.bold || style.bold ? 700 : 400;
    const family = run.code ? mono : style.family;
    return {
      text: run.text,
      font: `${run.italic ? 'italic ' : ''}${weight} ${size}px ${family}`,
      accent: Boolean(run.bold || run.italic || run.code || code || (block.kind === 'quote' && !options.quote)),
      strike: run.strike,
    };
  });
  const text = runs.map(run => run.text).join('');
  const marker = block.kind === 'list' && text.match(/^( *)(?:\d+[.)]|[•◦▪☐☑*-]) +/u);
  const hanging = marker ? Math.min(maxWidth / 3, measure(runs[0].font, marker[0])) : 0;
  const lines: Line[] = [];
  const chars: Span[] = [];
  let width = 0;
  let indent = marker ? Math.min(hanging, measure(runs[0].font, marker[1])) : 0;
  let previous: Span[] = [];

  function flush(count?: number) {
    const row = chars.splice(0, count ?? chars.length);
    // Balance display titles and avoid a lone character on the final line of prose.
    if (!count && !code && previous.length && row.length &&
        (block.kind === 'heading' || options.quote || display || width < 3 * style.size)) {
      const last = lines[lines.length - 1];
      let moved = 0;
      let split = previous.length;
      for (let i = previous.length - 1; i > 0; i--) {
        moved += previous[i].width;
        if (width + moved > maxWidth - indent) break;
        const difference = last.width - width - 2 * moved;
        const before = previous[i - 1].text;
        const after = previous[i].text;
        const valid = after.trim() && canBreak(before, after);
        // A natural pause reads better than an exactly even split in a short excerpt.
        if (options.quote && valid && closing.test(before) && Math.abs(difference) <= 2 * style.size) {
          split = i;
          break;
        }
        if (difference < 0) break;
        if (valid) split = i;
      }
      if (split < previous.length) {
        row.unshift(...previous.splice(split));
        lines[lines.length - 1] = { ...joinSpans(previous), indent: last.indent };
      }
    }
    const line = joinSpans(row);
    lines.push({ ...line, indent });
    if (!display && options.ratio === 'long' && lines.length * style.step > MAX_HEIGHT) throw new Error(LONG_ERROR);
    previous = count ? row : [];
    width = count ? width - line.width : 0;
    indent = hanging;
  }

  // Segment the whole block so even an inline style change cannot split a grapheme.
  let runIndex = 0;
  let end = runs[0]?.text.length ?? 0;
  for (const { segment, index } of graphemes(text)) {
    if (display && lines.length * style.step > display.maxTitle) break;
    if (/^[\r\n]/.test(segment)) {
      flush();
      continue;
    }
    while (index >= end) end += runs[++runIndex].text.length;
    const run = runs[runIndex];
    const value = segment === '\t' ? '    ' : segment;
    const advance = Math.min(measure(run.font, value), maxWidth - hanging);
    while (chars.length && width + advance > maxWidth - indent) {
      flush(breakAt(chars, value));
    }
    if (!code && !chars.length && !value.trim()) continue;
    chars.push({ ...run, text: value, width: advance });
    width += advance;
  }
  if (chars.length) flush();
  if (options.quote && !display) {
    while (lines.length && !lines.at(-1)?.spans.some(span => span.text.trim())) lines.pop();
  }
  return {
    kind: block.kind, level: block.kind === 'heading' ? block.level : 0,
    lines, step: style.step, margin: style.margin,
  };
}

export function ellipsize(text: string, font: string, width: number, measure: Measure) {
  if (measure(font, text) <= width) return text;
  let result = '';
  let used = measure(font, '…');
  for (const { segment } of graphemes(text)) {
    used += measure(font, segment);
    if (used > width) break;
    result += segment;
  }
  return result + '…';
}
