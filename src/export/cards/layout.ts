import { MAX_CARDS, type CardAnchor, type CardBlock, type CardBook, type CardContent, type CardOptions } from './types';
import { cardStyle, sans } from './templates';
import { ellipsize, LONG_ERROR, MAX_HEIGHT, typeset, WIDTH, type Line, type Measure } from './typeset';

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
  | { kind: 'text'; y: number; line: Line; x: number; role: TextLayout['kind']; step: number }
  | { kind: 'rule'; y: number }
  | (Picture & { x: number; y: number; width: number; height: number });

function fitPicture(block: Picture, width: number, height: number) {
  const { naturalWidth, naturalHeight } = block.image;
  if (!naturalWidth || !naturalHeight) throw new Error('图片无法读取，请检查原图。');
  const scale = Math.min(width / naturalWidth, height / naturalHeight);
  return { ...block, width: naturalWidth * scale, height: naturalHeight * scale };
}

function prepare(content: CardContent, options: CardOptions) {
  const indexed = content.blocks.map((block, blockIndex) => ({ block, blockIndex }))
    .filter(({ block }) => !('runs' in block) || block.runs.some(run => run.text.trim()));
  const firstContent = () => indexed.find(({ block }) => 'runs' in block || block.kind === 'image');
  if (!firstContent()) throw new Error('没有可导出的图文内容。');

  let title = '';
  let picture: Picture | undefined;
  if (options.cover) {
    title = options.coverTitle.trim() || content.title.trim();
    const photo = options.coverImage && indexed.find(({ block }) => block.kind === 'image');
    if (photo && photo.block.kind === 'image') {
      picture = photo.block;
      indexed.splice(indexed.indexOf(photo), 1);
    }
    const first = firstContent();
    if (first?.block.kind === 'heading') {
      const heading = first.block.runs.map(run => run.text).join('').replace(/\s+/g, ' ').trim();
      if (heading === content.title.trim() || heading === title) indexed.splice(indexed.indexOf(first), 1);
    }
  }

  // Collapse separators onto the next visible block before deciding which breaks to override.
  const blocks = [];
  let manual = false;
  let rule = false;
  for (const { block, blockIndex } of indexed) {
    if (block.kind === 'break') manual = true;
    else if (block.kind === 'rule') rule = true;
    else if ('runs' in block || block.kind === 'image') {
      const byHeading = options.byHeading && block.kind === 'heading' && block.level <= 2;
      const breakBefore: boolean = options.ratio !== 'long' && blocks.length > 0 &&
        (options.breaks?.get(blockIndex) ?? (manual || byHeading));
      blocks.push({ block, blockIndex, breakBefore, rule });
      manual = rule = false;
    }
  }
  return { blocks, title, picture };
}

function keepLines(block: TextLayout) {
  if (block.kind === 'heading' || (block.kind === 'quote' && block.lines.length <= 4)) return block.lines.length;
  return block.lines.length <= 3 ? block.lines.length : 2;
}

function visible(line: Line) {
  return line.spans.some(span => span.text.trim());
}

function hasContent(item: Item) {
  return item.kind === 'image' || (item.kind === 'text' && visible(item.line));
}

function itemBottom(item: Item) {
  if (item.kind === 'image') return item.y + item.height;
  if (item.kind === 'text') return item.y + item.step / 2;
  return item.y;
}

export function paginate(content: CardContent, options: CardOptions, measure: Measure) {
  const { ratio, template = 'classic' } = options;
  const long = ratio === 'long';
  const height = heights[ratio];
  const style = cardStyle(options);
  const { top, gap, headingGap } = style;
  const imageWidth = WIDTH - style.imageMargin * 2;
  // Page numbers use the bottom margin and never create a second page.
  const bottom = style.bottom + (options.signature.trim() ? 34 : 0);
  const limit = height - bottom;
  const capacity = limit - top;
  const pages: Item[][] = [];
  const anchors: CardAnchor[][] = [];
  let page: Item[] = [];
  let starts: CardAnchor[] = [];
  let y = top;
  let last: CardBlock['kind'] | undefined;

  function finishPage() {
    // Explicit line breaks and blank code lines can otherwise fill a sheet by themselves.
    if (!page.some(hasContent)) return;
    // Unadjusted drafts can still be previewed and saved one page at a time.
    if (options.breaks?.size && pages.length >= MAX_CARDS) {
      throw new Error(`调整分页后超过 ${MAX_CARDS} 页，请减少分页或缩小字号。`);
    }
    pages.push(page);
    anchors.push(starts);
  }

  function markStart(blockIndex: number, breakBefore: boolean, top: number) {
    const pageStart = !starts.length && !page.some(hasContent);
    starts.push({ blockIndex, y: top, breakBefore, pageStart });
  }

  function turn() {
    if (long) throw new Error(LONG_ERROR);
    finishPage();
    page = [];
    starts = [];
    y = top;
    last = undefined;
  }

  function drawLines(block: TextLayout, start: number, count: number, cover = false) {
    const centered = (cover && template === 'classic') ||
      (template === 'notes' && block.kind === 'heading') ||
      (template === 'magazine' && block.kind === 'quote');
    for (const line of block.lines.slice(start, start + count)) {
      let x = block.margin + line.indent;
      if (centered) x = (WIDTH - line.width) / 2;
      if (cover && template === 'minimal') x = WIDTH - block.margin - line.width;
      page.push({ kind: 'text', line, x, y: y + block.step / 2, role: block.kind, step: block.step });
      y += block.step;
    }
  }

  function placePicture(image: ReturnType<typeof fitPicture>, cover = false) {
    const x = cover && template === 'minimal' ? WIDTH - style.imageMargin - image.width : (WIDTH - image.width) / 2;
    page.push({ ...image, x, y });
    y += image.height;
  }

  const { blocks, title, picture } = prepare(content, options);
  if (title || picture) {
    const heading: CardBlock = { kind: 'heading', level: 1, runs: [{ text: title }] };
    const space = picture && title ? headingGap : 0;
    const maxTitle = capacity * (picture ? 0.55 : 1);
    let size = style.coverSize;
    let cover = typeset(heading, options, measure, { size, maxTitle });
    while (cover.lines.length * cover.step > maxTitle) {
      size -= 4;
      if (size < 36) throw new Error('封面标题过长，请缩短封面标题。');
      cover = typeset(heading, options, measure, { size, maxTitle });
    }
    const titleHeight = cover.lines.length * cover.step;
    const image = picture && fitPicture(picture, imageWidth, capacity - space - titleHeight);
    if (!long) y += (capacity - titleHeight - space - (image?.height ?? 0)) * style.coverPosition;
    if (image && style.imageFirst) {
      placePicture(image, true);
      y += space;
    }
    drawLines(cover, 0, cover.lines.length, true);
    if (image && !style.imageFirst) {
      y += space;
      placePicture(image, true);
    }
    if (long) last = 'heading';
    else turn();
  }

  function layoutBlock(index: number) {
    const { block } = blocks[index];
    if ('runs' in block) return typeset(block, options, measure);
    return fitPicture(block, imageWidth, long ? Infinity : Math.min(capacity, height * 0.62));
  }

  // Look ahead just one block so overlong documents can stop at the height limit.
  let pending = blocks.length ? layoutBlock(0) : undefined;
  for (let index = 0; pending; index++) {
    const block = pending;
    pending = index + 1 < blocks.length ? layoutBlock(index + 1) : undefined;
    const following = blocks[index + 1];
    const next = following && !following.breakBefore && !following.rule ? pending : undefined;
    const { blockIndex, breakBefore, rule } = blocks[index];
    const { kind } = block;
    if (breakBefore) turn();
    const spacing = kind === 'heading' || last === 'heading' ? headingGap :
      kind === 'list' && last === 'list' ? 14 : gap;
    const before = rule ? gap * 2 + 2 : spacing;

    // Reserve the start of the following block so headings don't end a page alone.
    let required = kind === 'image' ? block.height * 0.7 : keepLines(block) * block.step;
    if (kind === 'heading' && next) {
      if ('lines' in next) required += headingGap + keepLines(next) * next.step;
      if (next.kind === 'image') required += headingGap + next.height * 0.7;
    }
    if (page.length && y + before + required > limit) turn();
    if (page.length) {
      if (rule) page.push({ kind: 'rule', y: y + gap });
      y += before;
    }

    if (kind === 'image') {
      let room = limit - y;
      if (long && block.height > room) turn();
      if (!long && last === 'heading' && next?.kind === 'paragraph') {
        const spare = room - gap - next.lines.length * next.step;
        if (spare >= Math.min(block.height * 0.7, height * 0.28)) room = spare;
      }
      markStart(blockIndex, breakBefore, y);
      placePicture(fitPicture(block, imageWidth, Math.min(room, block.height)));
    } else {
      let start = 0;
      const first = block.lines.findIndex(visible);
      while (start < block.lines.length) {
        const left = block.lines.length - start;
        let count = Math.min(left, Math.floor((limit - y) / block.step));
        if (left - count === 1 && count > 2) count--;
        if (first >= start && first < start + count) {
          markStart(blockIndex, breakBefore, y + (first - start) * block.step);
        }
        drawLines(block, start, count);
        start += count;
        if (start < block.lines.length) turn();
      }
    }
    last = kind;
  }
  finishPage();
  return { pages, anchors, height: long ? Math.ceil(y + bottom) : height };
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
  const { template = 'classic', pageNumbers, signature } = options;
  const { margin } = cardStyle(options);
  const palette = palettes[options.theme];
  const measure = canvasMeasure();
  const { pages, anchors, height } = paginate(content, options, measure);
  const numbered = pageNumbers && pages.length > 1;
  const footerFont = '32px ' + sans;
  const footerWidth = WIDTH - margin * 2;
  const counterWidth = numbered ? measure(footerFont, pages.length + '  /  ' + pages.length) + 48 : 0;
  const author = ellipsize(signature.trim(), footerFont, footerWidth - counterWidth, measure);
  return {
    pages: pages.map((items, index) => ({
      width: WIDTH,
      height,
      contentBottom: itemBottom(items[items.length - 1]),
      anchors: anchors[index],
      text: items.map(item => {
        if (item.kind === 'image') return item.alt || '图片';
        if (item.kind === 'rule') return '';
        return item.line.spans.map(span => span.text).join('');
      }).join('\n'),
    })),
    draw(canvas, index, scale = 1) {
      const items = pages[index];
      if (!items) throw new Error('没有可导出的页面。');
      const factor = scale > 0 && scale < 1 ? scale : 1;
      canvas.width = Math.max(1, Math.round(WIDTH * factor));
      canvas.height = Math.max(1, Math.round(height * factor));
      const ctx = context(canvas);
      if (factor !== 1) ctx.scale(canvas.width / WIDTH, canvas.height / height);
      ctx.fillStyle = palette.background;
      ctx.fillRect(0, 0, WIDTH, height);
      ctx.textBaseline = 'middle';
      ctx.imageSmoothingQuality = 'high';
      if (template === 'magazine') {
        const first = items[0];
        const top = first.kind === 'text' ? first.y - first.step / 2 : first.y;
        ctx.fillStyle = palette.text;
        ctx.fillRect(margin, top - 36, footerWidth, 5);
      }
      for (const [offset, item] of items.entries()) {
        if (item.kind === 'image') {
          if (template === 'notes') {
            ctx.strokeStyle = palette.faint + '66';
            ctx.lineWidth = 2;
            ctx.strokeRect(item.x - 10, item.y - 10, item.width + 20, item.height + 20);
          }
          ctx.drawImage(item.image, item.x, item.y, item.width, item.height);
        } else if (item.kind === 'rule') {
          const width = template === 'minimal' ? 64 : template === 'notes' ? 180 : footerWidth;
          ctx.fillStyle = palette.faint;
          ctx.fillRect((WIDTH - width) / 2, item.y, width, 2);
        } else {
          if (template === 'notes') {
            const next = items[offset + 1];
            if (item.role === 'quote') {
              ctx.fillStyle = palette.faint + '18';
              ctx.fillRect(margin, item.y - item.step / 2, footerWidth, item.step);
            } else if (item.role === 'heading' && (next?.kind !== 'text' || next.role !== 'heading')) {
              ctx.fillStyle = palette.faint;
              ctx.fillRect(WIDTH / 2 - 48, item.y + item.step / 2 + 14, 96, 2);
            } else if (item.role === 'paragraph' || item.role === 'list') {
              ctx.fillStyle = palette.faint + '32';
              ctx.fillRect(margin, item.y + item.step / 2 - 1, footerWidth, 1);
            }
          }
          let x = item.x;
          for (const span of item.line.spans) {
            ctx.fillStyle = span.accent ? palette.accent : palette.text;
            if (item.role === 'quote' && template !== 'classic') {
              ctx.fillStyle = template === 'minimal' ? palette.faint : palette.text;
            }
            ctx.font = span.font;
            ctx.fillText(span.text, x, item.y, span.width);
            if (span.strike) ctx.fillRect(x, item.y, span.width, 3);
            x += span.width;
          }
        }
      }
      const baseline = height - options.margin / 2 - (author ? 23 : 0);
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
