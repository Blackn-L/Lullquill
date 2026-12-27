import { describe, expect, it, vi } from 'vitest';
import { layoutCards, paginate } from '../src/export/cards/layout';
import { DEFAULT_CARD_OPTIONS, type CardBlock, type CardOptions } from '../src/export/cards/types';
import { typeset, type Line } from '../src/export/cards/typeset';

const paragraph = (text: string): CardBlock => ({ kind: 'paragraph', runs: [{ text }] });
const heading = (text: string, level = 1): CardBlock => ({ kind: 'heading', level, runs: [{ text }] });
const picture: CardBlock = {
  kind: 'image', image: { naturalWidth: 300, naturalHeight: 900 } as HTMLImageElement, alt: '插画',
};
const manual: CardBlock = { kind: 'break' };
const rule: CardBlock = { kind: 'rule' };
const lineText = (line: Line) => line.spans.map(span => span.text).join('');
const measure = () => 50;
const templates = ['classic', 'magazine', 'notes', 'minimal'] as const;

function layout(blocks: CardBlock[], options: Partial<CardOptions> = {}) {
  return paginate({ title: '题目', warnings: [], blocks }, { ...DEFAULT_CARD_OPTIONS, ...options }, measure);
}

function textPages(blocks: CardBlock[], options: Partial<CardOptions> = {}) {
  return layout(blocks, options).pages.map(page => page.map(item => {
    if (item.kind === 'text') return lineText(item.line);
    return item.kind === 'image' ? item.alt : '—';
  }));
}

describe('card line breaking', () => {
  function lines(...texts: string[]) {
    const runs = texts.map((text, i) => ({ text, bold: i === 1 }));
    return typeset({ kind: 'paragraph', runs }, DEFAULT_CARD_OPTIONS, () => 100).lines.map(lineText);
  }

  it('respects opening and closing punctuation, words and graphemes across marks', () => {
    expect(lines('一二三四五六七八「', '九十」')).toEqual(['一二三四五六七八', '「九十」']);
    expect(lines('一二三四五六七八九', '！」', '接下来')).toEqual(['一二三四五六七八', '九！」接下来']);
    expect(lines('Read a lo', 'ng', ' word')).toEqual(['Read a ', 'long word']);
    expect(lines('一二三四五六七八👩', '🏽‍💻e', '\u0301甲乙丙')).toEqual(['一二三四五六七八👩🏽‍💻', 'e\u0301甲乙丙']);
  });

  it('wraps unbroken code and preserves indentation and explicit newlines', () => {
    const text = '  ' + 'a'.repeat(50) + '\n\n  end';
    const { lines } = typeset({ kind: 'code', runs: [{ text }] }, DEFAULT_CARD_OPTIONS, measure);
    expect(lines.every(line => line.width <= 900)).toBe(true);
    expect(lines.map(lineText).join('')).toBe(text.replaceAll('\n', ''));
    expect(lines.map(lineText).slice(-2)).toEqual(['', '  end']);
  });
});

describe('card pagination', () => {
  it('applies overrides to original indices and merges adjacent manual and heading breaks', () => {
    const blocks = [manual, heading('甲'), manual, manual, paragraph(' '), heading('乙', 2),
      manual, paragraph('丙'), heading('丁'), paragraph('戊'), rule, manual];
    const breaks = new Map([[1, true], [5, false], [7, false], [8, false], [9, true]]);
    expect(textPages(blocks)).toEqual([['甲'], ['乙'], ['丙'], ['丁', '戊']]);
    expect(textPages(blocks, { breaks })).toEqual([['甲', '乙', '丙', '丁'], ['戊']]);
    const flags = (options: Partial<CardOptions>) => layout(blocks, options).anchors.flat()
      .map(anchor => [anchor.blockIndex, anchor.breakBefore]);
    expect(flags({})).toEqual([[1, false], [5, true], [7, true], [8, true], [9, false]]);
    expect(flags({ breaks })).toEqual([[1, false], [5, false], [7, false], [8, false], [9, true]]);
    expect(layout(blocks, { ratio: 'long', breaks })).toEqual(layout(blocks, { ratio: 'long', byHeading: false }));
    expect(flags({ ratio: 'long', breaks }).every(([, forced]) => !forced)).toBe(true);
  });

  it('keeps automatic overflow after cancellation and marks only the first visible line', () => {
    const blocks = [paragraph('甲'.repeat(18 * 15)), manual, paragraph('乙'.repeat(18 * 32))];
    const { pages, anchors } = layout(blocks, { breaks: new Map([[2, false]]) });
    expect(pages).toHaveLength(4);
    expect(anchors).toEqual([
      [{ blockIndex: 0, y: 110, breakBefore: false, pageStart: true }],
      [{ blockIndex: 2, y: 110, breakBefore: false, pageStart: true }], [], [],
    ]);
    const leading = layout([paragraph('甲'), manual, paragraph('\n'.repeat(31) + '乙')]);
    expect(leading.pages).toHaveLength(2);
    expect(leading.anchors[1]).toEqual([{ blockIndex: 2, y: 191, breakBefore: true, pageStart: true }]);
  });

  it('can split at the first anchor below continuation lines, including an image', () => {
    for (const block of [paragraph('乙'), picture]) {
      const blocks = [paragraph('甲'.repeat(18 * 16)), block, paragraph('丙')];
      const { anchors } = layout(blocks);
      expect(anchors[1][0]).toMatchObject({ blockIndex: 1, breakBefore: false, pageStart: false });
      const split = layout(blocks, { breaks: new Map([[1, true]]) });
      expect(split.anchors[1]).toEqual([]);
      expect(split.anchors[2][0]).toMatchObject({ blockIndex: 1, breakBefore: true, pageStart: true });
      expect(split.anchors[2][1]).toMatchObject({ blockIndex: 2, breakBefore: false, pageStart: false });
    }
  });

  it('rejects visual breaks beyond 500 nonempty pages and can retry with the same source', () => {
    const blocks = [...Array.from({ length: 499 }, () => heading('章')), paragraph('前'), paragraph('后'), manual];
    const breaks = new Map([[499, true]]);
    expect(layout(blocks, { breaks }).pages).toHaveLength(500);
    breaks.set(500, true);
    expect(() => layout(blocks, { breaks })).toThrow(/超过 500 页/);
    breaks.delete(500);
    expect(layout(blocks, { breaks }).pages).toHaveLength(500);
    expect(() => layout(blocks, { breaks, cover: true })).toThrow(/超过 500 页/);
  });

  it('does not reserve space for a paragraph explicitly separated from a heading', () => {
    const blocks = [paragraph('甲'.repeat(18 * 12)), heading('小节', 3), paragraph('下一页\n第二行')];
    const pages = textPages(blocks, { breaks: new Map([[2, true]]) });
    expect(pages[0].at(-1)).toBe('小节');
    expect(pages[1]).toEqual(['下一页', '第二行']);
  });

  it.each(templates)('tracks body lines and pictures through a %s cover without renumbering', template => {
    const blocks = [paragraph(' '), heading('题目'), paragraph('正文'), picture, rule, picture, paragraph('后记')];
    const options = { template, breaks: new Map([[3, true], [5, true]]) };
    const { pages, anchors } = layout(blocks, { ...options, cover: true });
    expect(anchors[0]).toEqual([]);
    expect(anchors.flat().map(start => start.blockIndex)).toEqual([2, 5, 6]);
    expect(anchors[1][0].breakBefore).toBe(false);
    const photo = pages[2][0];
    expect(photo.kind).toBe('image');
    expect(anchors[2][0]).toEqual({ blockIndex: 5, y: photo.y, breakBefore: true, pageStart: true });
    const body = layout(blocks, options);
    expect(body.anchors.flat().map(start => start.blockIndex)).toEqual([1, 2, 3, 5, 6]);
    expect(body.anchors.flat().filter(start => start.breakBefore).map(start => start.blockIndex)).toEqual([3, 5]);
    const long = layout(blocks, { ...options, cover: true, ratio: 'long' });
    expect(long.pages).toHaveLength(1);
    expect(long.anchors[0].map(start => start.blockIndex)).toEqual([2, 5, 6]);
  });

  it('starts H1 and H2 on fresh pages, even when adjacent, and ignores redundant breaks', () => {
    const blocks = [manual, heading('甲'), heading('乙', 2), heading('丙', 3), rule, paragraph('丁'),
      manual, manual, heading('戊'), manual];
    expect(textPages(blocks)).toEqual([['甲'], ['乙', '丙', '—', '丁'], ['戊']]);
    expect(textPages(blocks, { byHeading: false })).toEqual([['甲', '乙', '丙', '—', '丁'], ['戊']]);
    expect(textPages(blocks, { ratio: 'long' })).toEqual([['甲', '乙', '丙', '—', '丁', '戊']]);
    expect(textPages([paragraph('甲' + '\n'.repeat(45) + '乙')])).toHaveLength(2);
  });

  it('does not push a full single page over the edge or shift a cover for page numbers', () => {
    const full = [paragraph('文'.repeat(18 * 15))];
    expect(layout(full).pages).toHaveLength(1);
    expect(layout(full)).toEqual(layout(full, { pageNumbers: false }));
    for (const ratio of ['1:1', 'long'] as const) {
      const blocks = [heading('题目'), picture];
      expect(layout(blocks, { ratio, cover: true })).toEqual(layout(blocks, { ratio, cover: true, pageNumbers: false }));
    }
  });

  it('moves headings with their following lines, keeps short quotes and avoids widows', () => {
    const lead = paragraph('文'.repeat(18 * 11));
    const quote: CardBlock = { kind: 'quote', runs: [{ text: '引文\n另起一行\n三\n四' }] };
    expect(textPages([lead, heading('小节', 3), paragraph('上\n下')])[1]).toEqual(['小节', '上', '下']);
    expect(textPages([lead, quote])[1]).toEqual(['引文', '另起一行', '三', '四']);
    expect(textPages([paragraph('文'.repeat(18 * 16))]).map(page => page.length)).toEqual([14, 2]);
  });

  it('promotes only the first picture and matching opening heading, never matching prose', () => {
    const blocks = [heading('题目'), paragraph('题目'), picture, paragraph('尾声'), picture];
    const cover = { cover: true, coverTitle: '另题' };
    expect(textPages(blocks, cover)).toEqual([['另题', '插画'], ['题目', '尾声', '插画']]);
    expect(textPages(blocks, { ...cover, coverImage: false })).toEqual([['另题'], ['题目', '插画', '尾声'], ['插画']]);
    expect(textPages([paragraph('题目'), heading('题目')], { cover: true })).toEqual([['题目'], ['题目'], ['题目']]);
    expect(textPages([heading('题目'), picture], { cover: true })).toEqual([['题目', '插画']]);
    expect(textPages(blocks, { ...cover, ratio: 'long' })).toEqual([['另题', '插画', '题目', '尾声', '插画']]);
  });

  it.each([['1:1', 1080], ['3:4', 1440], ['9:16', 1920]] as const)('fits tall images and text on %s', (ratio, height) => {
    const book = layout([heading('题目'), picture, paragraph('文'.repeat(200))],
      { ratio, margin: 140, fontSize: 64, lineHeight: 2, signature: '作者' });
    expect(book.height).toBe(height);
    for (const page of book.pages) {
      expect(page.length).toBeGreaterThan(0);
      for (const item of page) {
        if (item.kind === 'image') {
          expect(item.height / item.width).toBeCloseTo(3);
          expect(item.y + item.height).toBeLessThanOrEqual(height - 140);
        } else if (item.kind === 'text') {
          expect(item.x + item.line.width).toBeLessThanOrEqual(940);
          expect(item.y).toBeLessThan(height - 140);
        }
      }
    }
  });

  it('rejects empty input and stops measuring oversized long images early', () => {
    expect(() => layout([manual, paragraph('  '), rule], { cover: true })).toThrow('没有可导出');
    let measured = 0;
    const content = { title: '', warnings: [], blocks: [paragraph('文'.repeat(100_000))] };
    expect(() => paginate(content, { ...DEFAULT_CARD_OPTIONS, ratio: 'long' }, () => {
      measured++;
      return 50;
    })).toThrow(/长图.*15000.*分页/);
    expect(measured).toBeLessThan(4000);
  });
});

describe('independent covers', () => {
  const blocks = [heading('题目'), picture, paragraph('正文'), picture];
  const cover = { cover: true, coverSubtitle: '副题', coverAuthor: '林间', signature: '正文署名' };

  it.each(templates)('keeps auto compatible and isolates the %s cover from body styles', coverTemplate => {
    const auto = layout(blocks, { ...cover, template: coverTemplate });
    expect(auto).toEqual(layout(blocks, { ...cover, template: coverTemplate, coverTemplate: undefined }));
    const mixed = layout(blocks, { ...cover, template: 'minimal', coverTemplate });
    expect(mixed.pages[0]).toEqual(auto.pages[0]);
    expect(mixed.pages.slice(1)).toEqual(layout(blocks.slice(2), { template: 'minimal', signature: cover.signature }).pages);
    expect(mixed.anchors.flat().map(anchor => anchor.blockIndex)).toEqual([2, 3]);
    expect(mixed.pages[0].filter(item => item.kind === 'text').map(item => lineText(item.line)))
      .toEqual(['题目', '副题', '林间']);
    expect(mixed.pages[0]).toEqual(layout(blocks, { ...cover, coverTemplate, signature: '' }).pages[0]);
    const long = layout(blocks, { ...cover, template: 'minimal', coverTemplate, ratio: 'long' });
    expect(long.pages).toHaveLength(1);
    expect(long.anchors[0].map(anchor => anchor.blockIndex)).toEqual([2, 3]);
    expect(long.pages[0].filter(item => item.kind === 'image')).toHaveLength(2);
  });

  it.each(templates)('wraps and scales all %s fields with a tall photo on square paper', coverTemplate => {
    const options = { ...cover, coverTemplate, coverTitle: '题'.repeat(31), coverSubtitle: '副'.repeat(30),
      coverAuthor: '作'.repeat(20), ratio: '1:1' as const, margin: 140, fontSize: 64, lineHeight: 2 };
    const { pages } = paginate({ blocks, title: '题目', warnings: [] }, { ...DEFAULT_CARD_OPTIONS, ...options },
      font => Number(font.match(/(\d+)px/)![1]));
    const text = pages[0].filter(item => item.kind === 'text');
    expect(text.map(item => lineText(item.line)).join('')).toBe(options.coverTitle + options.coverSubtitle + options.coverAuthor);
    let end = 0;
    for (const item of pages[0]) {
      if (item.kind === 'rule') continue;
      const top = item.kind === 'image' ? item.y : item.y - item.step / 2;
      expect(top).toBeGreaterThanOrEqual(end);
      end = top + (item.kind === 'image' ? item.height : item.step);
      expect(item.x).toBeGreaterThanOrEqual(0);
      expect(item.x + (item.kind === 'image' ? item.width : item.line.width)).toBeLessThanOrEqual(1080);
    }
    expect(end).toBeLessThanOrEqual(940);
    expect(() => layout(blocks, { ...options, coverAuthor: '作'.repeat(500) })).toThrow(/封面.*过长/);
  });
});

describe('selection excerpts', () => {
  const quote = { quote: true, quoteSource: '  出处  ', cover: true, coverTitle: '封面', signature: '正文署名' };

  it.each(templates)('centers selected text, source and anchors across %s ratios', template => {
    const blocks = [heading('题目'), heading('雨后'), paragraph('一行\n下一行')];
    for (const ratio of ['1:1', '3:4', '9:16', 'long'] as const) {
      const { pages, anchors, height } = layout(blocks, { ...quote, template, ratio });
      expect(pages).toHaveLength(1);
      const text = pages[0].filter(item => item.kind === 'text');
      expect(text.map(item => lineText(item.line))).toEqual(['题目', '雨后', '一行', '下一行', '出处']);
      for (const item of text) expect(item.x * 2 + item.line.width).toBe(1080);
      const top = text[0].y - text[0].step / 2;
      expect(anchors[0].map(anchor => anchor.y)).toEqual(text.slice(0, 3).map(item => item.y - item.step / 2));
      expect(top).toBeGreaterThan(0);
      expect(top).toBe(height - text[4].y - text[4].step / 2);
      expect(text[4].step).toBeLessThan(text[0].step);
    }
  });

  it('balances a short selection at punctuation and preserves inline formatting and graphemes', () => {
    const runs = [{ text: '风从林间吹过，' }, { text: '树影落在信纸上。', italic: true }];
    const options = { ...DEFAULT_CARD_OPTIONS, quote: true, template: 'magazine' as const };
    const { lines } = typeset({ kind: 'paragraph', runs }, options, () => 59);
    expect(lines.map(lineText)).toEqual(runs.map(run => run.text));
    expect(lines[1].spans[0].font).toContain('italic');
    expect(textPages([paragraph('👩🏽‍💻')], { ...quote, quoteSource: ' ' })).toEqual([['👩🏽‍💻']]);
    expect(() => layout([paragraph('  ')], quote)).toThrow(/没有可导出/);
  });

  it.each(templates)('keeps all %s lines and attaches a wrapped source once on the final page', template => {
    const text = '文'.repeat(315);
    const quoteSource = '来源'.repeat(10);
    const options = { ...quote, template, ratio: '1:1' as const, margin: 140, fontSize: 64, lineHeight: 2, quoteSource };
    const blocks = [paragraph(text + '\n\n\n')];
    const { pages, anchors } = layout(blocks, options);
    expect(pages.length).toBeGreaterThan(1);
    expect(anchors.flat()).toHaveLength(1);
    expect(textPages(blocks, options).flat().join('')).toBe(text + quoteSource);
    for (const [index, page] of pages.entries()) {
      const lines = page.filter(item => item.kind === 'text');
      expect(lines[0].role).toBe('paragraph');
      expect(lines.at(-1)?.role).toBe(index === pages.length - 1 ? 'source' : 'paragraph');
      for (const item of lines) {
        expect(item.y - item.step / 2).toBeGreaterThanOrEqual(140);
        expect(item.y + item.step / 2).toBeLessThanOrEqual(940);
        expect(item.x).toBeGreaterThanOrEqual(140);
      }
    }
    const long = layout(blocks, { ...options, ratio: 'long' });
    expect(long.pages).toHaveLength(1);
    expect(long.height).toBeGreaterThan(1080);
    expect(long.height).toBeLessThanOrEqual(15000);
  });

  it('retains selected images and reports oversize sources or long images without clipping', () => {
    expect(textPages([heading('题目'), picture], quote).flat()).toEqual(['题目', '插画', '出处']);
    expect(() => layout([paragraph('短句')], { ...quote, quoteSource: '字'.repeat(900) })).toThrow(/出处过长/);
    expect(() => layout([paragraph('字'.repeat(5000))], { ...quote, ratio: 'long' })).toThrow(/长图.*15000/);
  });
});

describe('card templates and thumbnails', () => {
  const quote: CardBlock = { kind: 'quote', runs: [{ text: '山中一夜雨' }] };
  const wide: CardBlock = {
    kind: 'image', image: { naturalWidth: 1600, naturalHeight: 800 } as HTMLImageElement, alt: '山水',
  };

  it('draws cover and body decorations and signatures only in their own sections', () => {
    const ctx = {
      measureText: () => ({ width: 50 }), scale: vi.fn(), drawImage: vi.fn(), strokeRect: vi.fn(),
      fillRect: vi.fn(), fillText: vi.fn(),
    };
    const canvas = document.createElement('canvas');
    const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
    const options = { ...DEFAULT_CARD_OPTIONS, cover: true, template: 'magazine', coverTemplate: 'notes',
      coverAuthor: '封面作者', signature: '正文署名', pageNumbers: false } satisfies CardOptions;
    const content = { title: '题目', blocks: [wide, paragraph('正文'), wide], warnings: [] };
    function draw(book: ReturnType<typeof layoutCards>, index: number) {
      ctx.fillRect.mockClear();
      ctx.strokeRect.mockClear();
      ctx.fillText.mockClear();
      book.draw(canvas, index, 0.25);
      return ctx.fillText.mock.calls.map(([text]) => text);
    }
    try {
      const book = layoutCards(content, options);
      expect(draw(book, 0)).toEqual(['题目', '封面作者']);
      expect(ctx.strokeRect).toHaveBeenCalledOnce();
      expect(draw(book, 1)).toEqual(['正文', '正文署名']);
      expect(ctx.strokeRect).not.toHaveBeenCalled();
      const long = layoutCards(content, { ...options, ratio: 'long' });
      expect(draw(long, 0)).toEqual(['题目', '封面作者', '正文', '正文署名']);
      expect(ctx.strokeRect).toHaveBeenCalledOnce();
      const bar = ctx.fillRect.mock.calls.find(call => call[3] === 5);
      expect(bar?.[1]).toBeGreaterThan(ctx.fillText.mock.calls[1][2]);
      expect(bar?.[1]).toBeLessThan(ctx.fillText.mock.calls[2][2]);
      const excerpt = layoutCards({ ...content, blocks: [paragraph('摘录')] }, { ...options, quote: true, quoteSource: '出处' });
      expect(draw(excerpt, 0)).toEqual(['摘录', '出处']);
    } finally {
      spy.mockRestore();
    }
  });

  it('preserves classic by default and gives each template its own composition', () => {
    const blocks = [heading('题目'), wide, heading('小节'), quote, wide];
    expect(layout(blocks, { template: undefined })).toEqual(layout(blocks, { template: 'classic' }));
    const books = templates.map(template => layout(blocks, { template, cover: true }));
    const titlePositions = [];
    const quotePositions = [];
    const imageWidths = [];
    for (const { pages } of books) {
      const title = pages[0].find(item => item.kind === 'text')!;
      const quotation = pages[1].find(item => item.kind === 'text' && item.role === 'quote')!;
      const image = pages[1].find(item => item.kind === 'image')!;
      titlePositions.push(title.x);
      quotePositions.push(quotation.y);
      imageWidths.push(image.width);
    }
    expect(new Set(titlePositions).size).toBe(3);
    expect(new Set(quotePositions).size).toBe(4);
    expect(new Set(imageWidths).size).toBe(4);
  });

  it.each(templates)('fits custom %s typography, images and a signature on a square page', template => {
    const blocks = [heading('题目'), wide, heading('小节'), quote, paragraph('字'.repeat(100)), picture];
    const { pages, anchors } = layout(blocks, {
      template, cover: true, ratio: '1:1', margin: 140, signature: '作者', font: 'serif', fontSize: 64, lineHeight: 2,
    });
    expect(anchors.flat().map(start => start.blockIndex)).toEqual([2, 3, 4, 5]);
    for (const page of pages) {
      let bottom = 0;
      for (const item of page) {
        if (item.kind === 'rule') continue;
        const top = item.kind === 'text' ? item.y - item.step / 2 : item.y;
        expect(top).toBeGreaterThanOrEqual(bottom);
        bottom = top + (item.kind === 'text' ? item.step : item.height);
        expect(bottom).toBeLessThanOrEqual(1080 - 140 - 34);
        expect(item.x).toBeGreaterThanOrEqual(0);
        expect(item.x + (item.kind === 'text' ? item.line.width : item.width)).toBeLessThanOrEqual(1080);
        if (item.kind === 'text' && item.role === 'paragraph') {
          expect(item.line.spans[0].font).toContain('64px "Songti SC"');
          expect(item.step).toBe(128);
        }
      }
    }
  });

  it('uses the same full-size coordinates for thumbnails and export across paper colors', () => {
    const ctx = {
      measureText: () => ({ width: 50 }), scale: vi.fn(), drawImage: vi.fn(), strokeRect: vi.fn(),
      fillRect: vi.fn(), fillText: vi.fn(), fillStyle: '',
    };
    const canvas = document.createElement('canvas');
    const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
    try {
      const colors = new Set<string>();
      ctx.fillRect.mockImplementation((x, y, width, height) => {
        if (x === 0 && y === 0 && width === 1080 && height === 1440) colors.add(ctx.fillStyle);
      });
      for (const template of templates) {
        for (const theme of ['paper', 'white', 'night'] as const) {
          const blocks = [heading('题目'), paragraph('正文'), quote, wide];
          const book = layoutCards({ title: '题目', blocks, warnings: [] }, { ...DEFAULT_CARD_OPTIONS, template, theme });
          const page = book.pages[0];
          expect(page.text).toBe('题目\n正文\n山中一夜雨\n山水');
          expect(page.anchors?.map(start => start.blockIndex)).toEqual([0, 1, 2, 3]);
          book.draw(canvas, 0, 0.25);
          expect([canvas.width, canvas.height]).toEqual([270, 360]);
          expect(ctx.scale).toHaveBeenLastCalledWith(0.25, 0.25);
          const thumbnail = ctx.drawImage.mock.lastCall;
          expect(thumbnail?.[2]).toBe(page.anchors?.[3].y);
          book.draw(canvas, 0);
          expect([canvas.width, canvas.height]).toEqual([1080, 1440]);
          expect(ctx.drawImage.mock.lastCall).toEqual(thumbnail);
        }
      }
      expect(colors.size).toBe(3);
      expect(ctx.scale).toHaveBeenCalledTimes(12);
    } finally {
      spy.mockRestore();
    }
  });
});
