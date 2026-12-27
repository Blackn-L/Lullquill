import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cardStyleSettings, lastCardSettings, readCardPresets, rememberCardSettings, writeCardPreset,
} from '../src/export/cards/preferences';
import { DEFAULT_CARD_OPTIONS } from '../src/export/cards/types';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('card settings', () => {
  it('keeps only layout, with cover creation limited to explicitly applied presets', () => {
    const options = {
      ...DEFAULT_CARD_OPTIONS, template: 'minimal', ratio: '9:16', fontSize: 42, byHeading: false,
      cover: true, coverTitle: '临时标题', coverSubtitle: '临时副标题', coverAuthor: '临时作者',
      signature: '临时署名', quoteSource: '临时出处', breaks: new Map([[4, true]]),
    } as const;
    rememberCardSettings(options, 'jpeg');
    writeCardPreset(false, '新模板', cardStyleSettings(options, 'jpeg'));
    expect(lastCardSettings(false)).toMatchObject({
      options: { ...DEFAULT_CARD_OPTIONS, template: 'minimal', ratio: '9:16', fontSize: 42, byHeading: false },
      format: 'jpeg',
    });
    expect(readCardPresets(false)[0].options.cover).toBe(true);
    for (let i = 0; i < localStorage.length; i++) {
      expect(localStorage.getItem(localStorage.key(i)!)).not.toMatch(/临时|breaks/);
    }
    expect(readCardPresets(true)).toEqual([]);
    expect(lastCardSettings(true).options).toEqual({ ...DEFAULT_CARD_OPTIONS, quote: true });
  });

  it('updates and removes a named template without disturbing other presets', () => {
    const original = cardStyleSettings(DEFAULT_CARD_OPTIONS, 'png');
    writeCardPreset(true, '读书', original);
    writeCardPreset(true, '日记', original);
    writeCardPreset(true, '读书', cardStyleSettings({ theme: 'night', font: 'serif' }, 'jpeg'));
    expect(readCardPresets(true)).toMatchObject([
      { name: '读书', options: { theme: 'night', font: 'serif' }, format: 'jpeg' },
      { name: '日记', ...original },
    ]);
    expect(writeCardPreset(true, '读书', null)).toEqual([{ name: '日记', ...original }]);
  });

  it('recovers from bad storage and surfaces a failed explicit save', () => {
    localStorage.setItem('lullquill.cards.article', '{"options":{"margin":5000,"template":"other","fontSize":0}}');
    localStorage.setItem('lullquill.cards.article.presets', '{');
    expect(lastCardSettings(false).options).toEqual(DEFAULT_CARD_OPTIONS);
    expect(readCardPresets(false)).toEqual([]);
    vi.stubGlobal('localStorage', null);
    expect(lastCardSettings(false).options).toEqual(DEFAULT_CARD_OPTIONS);
    expect(() => rememberCardSettings(DEFAULT_CARD_OPTIONS, 'png')).not.toThrow();
    expect(() => writeCardPreset(false, '日记', cardStyleSettings({}, 'png'))).toThrow();
  });
});
