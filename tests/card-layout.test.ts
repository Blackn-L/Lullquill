import { describe, expect, it } from 'vitest';
import { paginate } from '../src/export/cards/layout';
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
