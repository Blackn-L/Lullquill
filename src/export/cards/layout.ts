import type { CardBlock, CardBook, CardContent, CardOptions } from './types';
import { ellipsize, LONG_ERROR, MAX_HEIGHT, sans, typeset, WIDTH, type Line, type Measure } from './typeset';

// Stay below WebKit's 16 megapixel canvas limit.
const heights = { '3:4': 1440, '1:1': 1080, '9:16': 1920, long: MAX_HEIGHT };
const palettes = {
  paper: { background: '#fcf8ef', text: '#2e2a24', accent: '#8b4828', faint: '#75685a' },
  white: { background: '#ffffff', text: '#172330', accent: '#135889', faint: '#536273' },
  night: { background: '#172228', text: '#f1f2eb', accent: '#edc486', faint: '#acb5b5' },
};

type Picture = Extract<CardBlock, { kind: 'image' }>;
type TextLayout = ReturnType<typeof typeset>;
type Item =
  | { kind: 'text'; y: number; line: Line; x: number }
  | { kind: 'rule'; y: number }
  | (Picture & { y: number; width: number; height: number });

function fitPicture(block: Picture, width: number, height: number) {
  const { naturalWidth, naturalHeight } = block.image;
  if (!naturalWidth || !naturalHeight) throw new Error('图片无法读取，请检查原图。');
  const scale = Math.min(width / naturalWidth, height / naturalHeight);
  return { ...block, width: naturalWidth * scale, height: naturalHeight * scale };
}

function prepare(content: CardContent, options: CardOptions) {
  const blocks = content.blocks.filter(block => !('runs' in block) || block.runs.some(run => run.text.trim()));
  if (!blocks.some(block => block.kind === 'image' || 'runs' in block)) {
    throw new Error('没有可导出的图文内容。');
  }
  if (!options.cover) return { blocks };

  const title = options.coverTitle.trim() || content.title.trim();
  const picture = options.coverImage ? blocks.find(block => block.kind === 'image') : undefined;
  if (picture) blocks.splice(blocks.indexOf(picture), 1);
  const first = blocks.find(block => 'runs' in block || block.kind === 'image');
  if (first?.kind === 'heading') {
    const heading = first.runs.map(run => run.text).join('').replace(/\s+/g, ' ').trim();
    if (heading === content.title.trim() || heading === title) blocks.splice(blocks.indexOf(first), 1);
  }
  return { blocks, title, picture };
}

function keepLines(block: TextLayout) {
  if (block.kind === 'heading' || (block.kind === 'quote' && block.lines.length <= 4)) return block.lines.length;
  return block.lines.length <= 3 ? block.lines.length : 2;
}

export function paginate(content: CardContent, options: CardOptions, measure: Measure) {
  const { ratio, margin, byHeading } = options;
  const long = ratio === 'long';
  const square = ratio === '1:1';
  const height = heights[ratio];
  const width = WIDTH - margin * 2;
  const top = margin + (square ? -14 : 20);
  // Page numbers use the bottom margin and never create a second page.
  const bottom = margin + (options.signature.trim() ? 34 : 0);
  const limit = height - bottom;
  const capacity = limit - top;
  const gap = square ? 30 : 48;
  const headingGap = square ? 36 : 54;
  const pages: Item[][] = [];
  let page: Item[] = [];
  let y = top;
  let last: CardBlock['kind'] | undefined;
  let rule = false;

  function finishPage() {
    // Explicit line breaks and blank code lines can otherwise fill a sheet by themselves.
    if (page.some(item => item.kind === 'image' ||
      (item.kind === 'text' && item.line.spans.some(span => span.text.trim())))) pages.push(page);
  }

  function turn() {
    if (long) throw new Error(LONG_ERROR);
    finishPage();
    page = [];
    y = top;
    last = undefined;
    rule = false;
  }

  function drawLines(block: TextLayout, start: number, count: number, centered = false) {
    for (const line of block.lines.slice(start, start + count)) {
      const x = centered ? (WIDTH - line.width) / 2 : margin + line.indent;
      page.push({ kind: 'text', line, x, y: y + block.step / 2 });
      y += block.step;
    }
  }

  const { blocks, title, picture } = prepare(content, options);
  if (title || picture) {
    const heading: CardBlock = { kind: 'heading', level: 1, runs: [{ text: title ?? '' }] };
    const space = picture && title ? headingGap : 0;
    const maxTitle = capacity * (picture ? 0.55 : 1);
    let size = square ? 88 : 112;
    let cover = typeset(heading, options, measure, { size, maxTitle });
    while (cover.lines.length * cover.step > maxTitle) {
      size -= 4;
      if (size < 36) throw new Error('封面标题过长，请缩短封面标题。');
      cover = typeset(heading, options, measure, { size, maxTitle });
    }
    const titleHeight = cover.lines.length * cover.step;
    const image = picture && fitPicture(picture, width, capacity - space - titleHeight);
    if (!long) y += (capacity - titleHeight - space - (image?.height ?? 0)) / 2;
    drawLines(cover, 0, cover.lines.length, true);
    if (image) {
      page.push({ ...image, y: y + space });
      y += space + image.height;
    }
    if (long) last = 'heading';
    else turn();
  }

  function layoutBlock(block: CardBlock) {
    if ('runs' in block) return typeset(block, options, measure);
    if (block.kind === 'image') return fitPicture(block, width, long ? Infinity : Math.min(capacity, height * 0.62));
    return block.kind === 'break' ? { kind: 'break' } as const : { kind: 'rule' } as const;
  }

  // Look ahead just one block so overlong documents can stop at the height limit.
  let next = blocks.length ? layoutBlock(blocks[0]) : undefined;
  for (let index = 1; next; index++) {
    const block = next;
    next = index < blocks.length ? layoutBlock(blocks[index]) : undefined;
    const { kind } = block;
    if (kind === 'break') {
      if (!long) turn();
      continue;
    }
    if (kind === 'rule') {
      rule = page.length > 0;
      continue;
    }
    if (!long && byHeading && kind === 'heading' && block.level <= 2) turn();
    const spacing = kind === 'heading' || last === 'heading' ? headingGap :
      kind === 'list' && last === 'list' ? 14 : gap;
    const before = rule ? gap * 2 + 2 : page.length ? spacing : 0;

    // Reserve the start of the following block so headings don't end a page alone.
    let required = kind === 'image' ? block.height * 0.7 : keepLines(block) * block.step;
    if (kind === 'heading' && next) {
      if ('lines' in next) required += headingGap + keepLines(next) * next.step;
      if (next.kind === 'image') required += headingGap + next.height * 0.7;
    }
    if (page.length && y + before + required > limit) turn();
    if (rule) page.push({ kind: 'rule', y: y + gap });
    if (page.length) y += before;
    rule = false;

    if (kind === 'image') {
      let room = limit - y;
      if (long && block.height > room) turn();
      if (!long && last === 'heading' && next?.kind === 'paragraph') {
        const spare = room - gap - next.lines.length * next.step;
        if (spare >= Math.min(block.height * 0.7, height * 0.28)) room = spare;
      }
      const image = fitPicture(block, width, Math.min(room, block.height));
      page.push({ ...image, y });
      y += image.height;
    } else {
      let start = 0;
      while (start < block.lines.length) {
        const left = block.lines.length - start;
        let count = Math.min(left, Math.floor((limit - y) / block.step));
        if (left - count === 1 && count > 2) count--;
        drawLines(block, start, count);
        start += count;
        if (start < block.lines.length) turn();
      }
    }
    last = kind;
  }
  finishPage();
  return { pages, height: long ? Math.ceil(y + bottom) : height };
}

function context(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建图文画布。');
  return ctx;
}

function canvasMeasure(): Measure {
  const ctx = context(document.createElement('canvas'));
  const fonts = new Map<string, Map<string, number>>();
  return (font, text) => {
    let widths = fonts.get(font);
    if (!widths) {
      widths = new Map();
      fonts.set(font, widths);
    }
    let width = widths.get(text);
    if (width === undefined) {
      ctx.font = font;
      width = ctx.measureText(text).width;
      widths.set(text, width);
    }
    return width;
  };
}

export function layoutCards(content: CardContent, options: CardOptions): CardBook {
  const { margin, pageNumbers, signature } = options;
  const palette = palettes[options.theme];
  const measure = canvasMeasure();
  const { pages, height } = paginate(content, options, measure);
  const numbered = pageNumbers && pages.length > 1;
  const footerFont = '32px ' + sans;
  const footerWidth = WIDTH - margin * 2;
  const counterWidth = numbered ? measure(footerFont, pages.length + '  /  ' + pages.length) + 48 : 0;
  const author = ellipsize(signature.trim(), footerFont, footerWidth - counterWidth, measure);
  return {
    pages: pages.map(items => ({
      width: WIDTH,
      height,
      text: items.map(item => {
        if (item.kind === 'image') return item.alt || '图片';
        if (item.kind === 'rule') return '';
        return item.line.spans.map(span => span.text).join('');
      }).join('\n'),
    })),
    draw(canvas, index) {
      const items = pages[index];
      if (!items) throw new Error('没有可导出的页面。');
      canvas.width = WIDTH;
      canvas.height = height;
      const ctx = context(canvas);
      ctx.fillStyle = palette.background;
      ctx.fillRect(0, 0, WIDTH, height);
      ctx.textBaseline = 'middle';
      ctx.imageSmoothingQuality = 'high';
      for (const item of items) {
        if (item.kind === 'image') {
          ctx.drawImage(item.image, (WIDTH - item.width) / 2, item.y, item.width, item.height);
        } else if (item.kind === 'rule') {
          ctx.fillStyle = palette.faint;
          ctx.fillRect(margin, item.y, footerWidth, 2);
        } else {
          let x = item.x;
          for (const span of item.line.spans) {
            ctx.fillStyle = span.accent ? palette.accent : palette.text;
            ctx.font = span.font;
            ctx.fillText(span.text, x, item.y, span.width);
            if (span.strike) ctx.fillRect(x, item.y, span.width, 3);
            x += span.width;
          }
        }
      }
      const baseline = height - margin / 2 - (author ? 23 : 0);
      ctx.font = footerFont;
      ctx.fillStyle = palette.faint;
      if (author) ctx.fillText(author, margin, baseline, footerWidth - counterWidth);
      if (numbered) {
        ctx.textAlign = 'right';
        ctx.fillText(`${index + 1}  /  ${pages.length}`, WIDTH - margin, baseline);
      }
    },
  };
}
