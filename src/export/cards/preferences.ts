import { DEFAULT_CARD_OPTIONS, type CardFormat, type CardOptions } from './types';

// Last-used settings and named presets contain layout only. Never serialize a
// CardOptions object: it can also hold author names, selected text and breaks.
const key = (quote: boolean) => quote ? 'lullquill.cards.quote' : 'lullquill.cards.article';

function numberInRange(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && value >= min && value <= max ? value : fallback;
}

function template(value: unknown) {
  return value === 'magazine' || value === 'notes' || value === 'minimal' ? value : 'classic';
}

export function cardStyleSettings(value: Partial<CardOptions>, format: CardFormat) {
  const defaults = DEFAULT_CARD_OPTIONS;
  const options = {
    template: template(value.template),
    theme: value.theme === 'white' || value.theme === 'night' ? value.theme : defaults.theme,
    ratio: value.ratio === '1:1' || value.ratio === '9:16' || value.ratio === 'long' ? value.ratio : defaults.ratio,
    font: value.font === 'serif' ? 'serif' : defaults.font,
    fontSize: numberInRange(value.fontSize, 36, 64, defaults.fontSize),
    lineHeight: numberInRange(value.lineHeight, 1.3, 2, defaults.lineHeight),
    margin: numberInRange(value.margin, 54, 140, defaults.margin),
    byHeading: value.byHeading !== false,
    pageNumbers: value.pageNumbers !== false,
    cover: value.cover === true,
    coverImage: value.coverImage !== false,
    coverTemplate: !value.coverTemplate || value.coverTemplate === 'auto' ? 'auto' : template(value.coverTemplate),
  } satisfies Partial<CardOptions>;
  return { options, format: format === 'jpeg' ? format : 'png' } as const;
}

type Settings = ReturnType<typeof cardStyleSettings>;
export interface CardPreset extends Settings {
  name: string;
}

function read(key: string) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

export function lastCardSettings(quote: boolean): { options: CardOptions; format: CardFormat } {
  const saved = read(key(quote));
  const { options, format } = cardStyleSettings(saved?.options ?? {}, saved?.format);
  // A cover may use the document title, so only add one on explicit request.
  return { options: { ...DEFAULT_CARD_OPTIONS, ...options, cover: false, quote }, format };
}

export function rememberCardSettings(options: CardOptions, format: CardFormat): void {
  try {
    const name = key(!!options.quote);
    const value = JSON.stringify(cardStyleSettings({ ...options, cover: false }, format));
    if (localStorage.getItem(name) !== value) localStorage.setItem(name, value);
  } catch {
    // Export remains usable in a read-only WebView.
  }
}

export function readCardPresets(quote: boolean): CardPreset[] {
  const saved = read(key(quote) + '.presets');
  const presets = new Map<string, CardPreset>();
  if (Array.isArray(saved)) {
    for (const item of saved) {
      const name = typeof item?.name === 'string' ? item.name.trim() : '';
      if (name && item.options && typeof item.options === 'object') {
        presets.set(name, { name, ...cardStyleSettings(item.options, item.format) });
      }
    }
  }
  return [...presets.values()];
}

export function writeCardPreset(quote: boolean, name: string, settings: Settings | null): CardPreset[] {
  const presets = readCardPresets(quote).filter(item => item.name !== name);
  if (settings) presets.unshift({ name, ...cardStyleSettings(settings.options, settings.format) });
  localStorage.setItem(key(quote) + '.presets', JSON.stringify(presets));
  return presets;
}
