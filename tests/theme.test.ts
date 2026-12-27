import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  applyTheme,
  DEFAULT_THEME_ID,
  getThemeId,
  getThemePreference,
  initTheme,
  isThemeId,
  normalizeThemeId,
  readStoredTheme,
  REQUIRED_THEME_TOKENS,
  setTheme,
  subscribeTheme,
  THEME_BY_ID,
  THEME_IDS,
  THEME_STORAGE_KEY,
  THEMES,
  writeStoredTheme,
  type ThemeId,
  type ThemeStorage,
} from '../src/lib/theme-store';

const root = process.cwd();
const read = (relative: string) => readFileSync(path.join(root, relative), 'utf8');
const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const tokensCss = stripComments(read('src/styles/tokens.css'));
const indexCss = stripComments(read('src/index.css'));

interface ThemeBlock {
  declarations: Map<string, string>;
  duplicateNames: string[];
  colorScheme: string | null;
}

function parseThemeBlock(id: string): ThemeBlock {
  const match = tokensCss.match(new RegExp(`\\[data-theme='${id}'\\]\\s*\\{([\\s\\S]*?)\\n\\}`));
  if (!match) {
    throw new Error(`Missing [data-theme='${id}'] block in src/styles/tokens.css`);
  }
  const body = match[1];
  const declarations = new Map<string, string>();
  const duplicateNames: string[] = [];
  for (const decl of body.matchAll(/(--lq-[\w-]+)\s*:\s*([^;]+);/g)) {
    if (declarations.has(decl[1])) {
      duplicateNames.push(decl[1]);
    }
    declarations.set(decl[1], decl[2].trim());
  }
  const scheme = body.match(/(?:^|\n)\s*color-scheme:\s*([\w-]+)\s*;/);
  return { declarations, duplicateNames, colorScheme: scheme?.[1] ?? null };
}

const blocks = new Map(THEME_IDS.map(id => [id, parseThemeBlock(id)]));

function resolveToken(block: ThemeBlock, name: string, stack: string[] = []): string {
  if (stack.includes(name)) {
    throw new Error(`Circular token reference: ${[...stack, name].join(' -> ')}`);
  }
  const value = block.declarations.get(name);
  if (value === undefined) {
    throw new Error(`Token ${name} is not defined in this theme`);
  }
  return value.replace(/var\((--lq-[\w-]+)\)/g, (_match, ref: string) => resolveToken(block, ref, [...stack, name]));
}

function resolved(id: ThemeId, name: string): string {
  return resolveToken(blocks.get(id)!, name).trim().toLowerCase();
}

function hexToRgb(hex: string): [number, number, number] {
  const value = hex.replace('#', '');
  const full =
    value.length === 3
      ? value
          .split('')
          .map(ch => ch + ch)
          .join('')
      : value;
  if (!/^[0-9a-f]{6}$/.test(full)) {
    throw new Error(`Expected an opaque hex colour, got ${hex}`);
  }
  return [0, 2, 4].map(offset => Number.parseInt(full.slice(offset, offset + 2), 16)) as [number, number, number];
}

function luminance(hex: string): number {
  const channels = hexToRgb(hex).map(channel => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(foreground: string, background: string): number {
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

class MemoryStorage implements ThemeStorage {
  readonly values = new Map<string, string>();
  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

const unreadableStorage: ThemeStorage = {
  getItem() {
    throw new Error('storage blocked');
  },
  setItem() {
    throw new Error('quota exceeded');
  },
};

describe('theme registry', () => {
  it('registers three distinct built-in themes with github-light as default', () => {
    expect(THEMES.map(theme => theme.id)).toEqual(['github-light', 'github-dark', 'paper']);
    expect(DEFAULT_THEME_ID).toBe('github-light');
    expect(new Set(THEMES.map(theme => theme.label)).size).toBe(THEMES.length);
    expect(THEME_IDS.every(id => THEME_BY_ID[id]?.id === id)).toBe(true);
    expect(THEMES.find(theme => theme.id === 'github-light')?.colorScheme).toBe('light');
    expect(THEMES.find(theme => theme.id === 'github-dark')?.colorScheme).toBe('dark');
    expect(THEMES.find(theme => theme.id === 'paper')?.colorScheme).toBe('light');
    for (const theme of THEMES) {
      expect(theme.label.length).toBeGreaterThan(0);
      expect(theme.description.length).toBeGreaterThan(0);
      expect(theme.themeColor).toMatch(/^#[0-9a-f]{6}$/);
      expect(theme.swatches).toHaveLength(3);
    }
  });

  it('validates ids and falls back to github-light for unknown values', () => {
    expect(isThemeId('paper')).toBe(true);
    expect(isThemeId('neon')).toBe(false);
    expect(isThemeId(null)).toBe(false);
    expect(normalizeThemeId('github-dark')).toBe('github-dark');
    expect(normalizeThemeId('neon')).toBe('github-light');
    expect(normalizeThemeId(undefined)).toBe('github-light');
    expect(normalizeThemeId(42)).toBe('github-light');
  });

  it('lists each required semantic token exactly once', () => {
    expect(REQUIRED_THEME_TOKENS.length).toBeGreaterThan(80);
    expect(new Set(REQUIRED_THEME_TOKENS).size).toBe(REQUIRED_THEME_TOKENS.length);
    expect(REQUIRED_THEME_TOKENS.every(name => name.startsWith('--lq-') && !name.startsWith('--lq-raw-'))).toBe(true);
  });
});

describe('theme token contract (src/styles/tokens.css)', () => {
  it.each(THEME_IDS)('%s defines the complete semantic token set and no duplicates', id => {
    const block = blocks.get(id)!;
    expect(block.duplicateNames).toEqual([]);
    const semanticNames = [...block.declarations.keys()].filter(name => !name.startsWith('--lq-raw-'));
    expect(new Set(semanticNames)).toEqual(new Set(REQUIRED_THEME_TOKENS));
    expect(semanticNames).toHaveLength(REQUIRED_THEME_TOKENS.length);
    expect(block.colorScheme).toBe(THEME_BY_ID[id].colorScheme);
    const rawNames = [...block.declarations.keys()].filter(name => name.startsWith('--lq-raw-'));
    expect(rawNames.length).toBeGreaterThan(20);
  });

  it.each(THEME_IDS)('%s resolves every semantic token to a concrete value', id => {
    const block = blocks.get(id)!;
    for (const name of REQUIRED_THEME_TOKENS) {
      const value = resolveToken(block, name).trim();
      expect(value.length, `${id} ${name}`).toBeGreaterThan(0);
      expect(value, `${id} ${name}`).not.toContain('var(');
    }
  });

  it('keeps themes visually distinct and maps metadata onto their tokens', () => {
    for (const theme of THEMES) {
      expect(resolved(theme.id, '--lq-canvas')).toBe(theme.themeColor.toLowerCase());
      expect([resolved(theme.id, '--lq-canvas'), resolved(theme.id, '--lq-accent'), resolved(theme.id, '--lq-text')]).toEqual(
        theme.swatches.map(swatch => swatch.toLowerCase()),
      );
    }
    const canvases = new Set(THEMES.map(theme => resolved(theme.id, '--lq-canvas')));
    const accents = new Set(THEMES.map(theme => resolved(theme.id, '--lq-accent')));
    const syntaxKeywords = new Set(THEMES.map(theme => resolved(theme.id, '--lq-syntax-keyword')));
    expect(canvases.size).toBe(THEMES.length);
    expect(accents.size).toBe(THEMES.length);
    expect(syntaxKeywords.size).toBe(THEMES.length);
  });

  it('pins the github-light defaults the existing E2E checks rely on', () => {
    expect(resolved('github-light', '--lq-canvas')).toBe('#ffffff');
    expect(resolved('github-light', '--lq-text')).toBe('#1f2328');
    expect(resolved('github-light', '--lq-text-muted')).toBe('#59636e');
    expect(resolved('github-light', '--lq-text-faint')).toBe('#59636e');
    expect(resolved('github-light', '--lq-accent')).toBe('#0969da');
    expect(resolved('github-light', '--lq-surface')).toBe('#f6f8fa');
    expect(resolved('github-light', '--lq-syntax-keyword')).toBe('#cf222e');
    expect(resolved('github-light', '--lq-syntax-string')).toBe('#0a3069');
    expect(resolved('github-light', '--lq-syntax-function')).toBe('#8250df');
  });

  it('gives the active tab pill its own matte elevation shadow in every theme', () => {
    expect(resolved('github-light', '--lq-shadow-tab')).toBe('0 1px 2px rgba(31, 35, 40, 0.08)');
    expect(resolved('github-dark', '--lq-shadow-tab')).toBe('0 1px 2px rgba(1, 4, 9, 0.42)');
    expect(resolved('paper', '--lq-shadow-tab')).toBe('0 1px 2px rgba(60, 45, 25, 0.1)');
  });

  it('gives dark and paper their own editor typography and syntax palettes', () => {
    expect(resolved('github-dark', '--lq-editor-line-height')).toBe('1.6');
    expect(resolved('paper', '--lq-editor-line-height')).toBe('1.7');
    expect(resolved('github-dark', '--lq-code-bg')).toBe('#161b22');
    expect(resolved('github-dark', '--lq-syntax-keyword')).toBe('#ff7b72');
    expect(resolved('github-dark', '--lq-syntax-string')).toBe('#a5d6ff');
    expect(resolved('paper', '--lq-code-bg')).toBe('#f3ecdc');
    expect(resolved('paper', '--lq-syntax-keyword')).toBe('#a3372a');
    expect(resolved('paper', '--lq-syntax-string')).toBe('#4c6b2c');
    expect(resolved('github-light', '--lq-editor-font-family')).toContain('"segoe ui"');
    expect(resolved('github-light', '--lq-editor-font-family')).toContain('"microsoft yahei ui"');
    expect(resolved('github-light', '--lq-editor-font-family')).not.toContain('geist');
  });

  it.each(THEME_IDS)('%s meets WCAG AA for body, muted and action text', id => {
    const canvas = resolved(id, '--lq-canvas');
    const surface = resolved(id, '--lq-surface');
    const raised = resolved(id, '--lq-surface-raised');
    const text = resolved(id, '--lq-text');
    const muted = resolved(id, '--lq-text-muted');
    const accent = resolved(id, '--lq-accent');
    const onAccent = resolved(id, '--lq-text-on-accent');
    const inverse = resolved(id, '--lq-surface-inverse');
    const onInverse = resolved(id, '--lq-text-on-inverse');
    const danger = resolved(id, '--lq-danger');
    expect(contrast(text, canvas)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(text, surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(muted, canvas)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(muted, surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(muted, raised)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(onAccent, accent)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(onInverse, inverse)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(danger, raised)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['github-dark', 'paper'] as const)('%s keeps faint ink and syntax colours readable on code surfaces', id => {
    const canvas = resolved(id, '--lq-canvas');
    const codeBg = resolved(id, '--lq-code-bg');
    expect(contrast(resolved(id, '--lq-text-faint'), canvas)).toBeGreaterThanOrEqual(4.5);
    // Faint ink is used on surface (empty outline, source shortcut hint) and
    // on hover/active controls too, not only on the editor canvas.
    for (const surface of ['--lq-surface', '--lq-surface-hover', '--lq-surface-active']) {
      expect(contrast(resolved(id, '--lq-text-faint'), resolved(id, surface)), `${id} faint on ${surface}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(resolved(id, '--lq-text-on-danger'), resolved(id, '--lq-danger')), `${id} ink on danger`).toBeGreaterThanOrEqual(4.5);
    for (const token of [
      '--lq-syntax-comment',
      '--lq-syntax-keyword',
      '--lq-syntax-string',
      '--lq-syntax-number',
      '--lq-syntax-function',
      '--lq-syntax-type',
      '--lq-syntax-variable',
      '--lq-syntax-tag',
      '--lq-syntax-meta',
      '--lq-syntax-punctuation',
    ] as const) {
      expect(contrast(resolved(id, token), codeBg), `${id} ${token}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(resolved(id, '--lq-syntax-addition'), resolved(id, '--lq-syntax-addition-bg'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(resolved(id, '--lq-syntax-deletion'), resolved(id, '--lq-syntax-deletion-bg'))).toBeGreaterThanOrEqual(4.5);
  });
});

describe('Tailwind / shadcn mapping and legacy styles', () => {
  it('maps shadcn slots onto Lullquill semantic tokens without stock defaults', () => {
    expect(indexCss).toContain('@theme inline');
    expect(indexCss).toContain('--color-primary: var(--lq-accent);');
    expect(indexCss).toContain('--color-primary-foreground: var(--lq-text-on-accent);');
    expect(indexCss).toContain('--color-accent: var(--lq-surface-hover);');
    expect(indexCss).toContain('--color-accent-foreground: var(--lq-text);');
    expect(indexCss).toContain('--color-destructive: var(--lq-danger);');
    expect(indexCss).toContain('--color-ring: var(--lq-focus-ring);');
    expect(indexCss).toContain('--color-popover: var(--lq-surface-raised);');
    expect(indexCss).toContain('--font-sans: var(--lq-font-sans);');
    expect(indexCss).toContain('--font-mono: var(--lq-font-mono);');
    expect(indexCss).not.toMatch(/oklch\(/);
    expect(indexCss).not.toMatch(/fontsource|Geist/i);
    expect(tokensCss).not.toMatch(/oklch\(/);
    expect(tokensCss).not.toMatch(/(^|\s)--accent\s*:/);
  });

  it('keeps legacy stylesheets free of hard-coded colours and old variable names', () => {
    const files = ['base.css', 'shell.css', 'editor.css', 'overlays.css'];
    const declaredLocally = new Set<string>();
    const contents = new Map<string, string>();
    for (const file of files) {
      const css = stripComments(read(`src/styles/${file}`));
      contents.set(file, css);
      for (const def of css.matchAll(/(--lq-[\w-]+)\s*:/g)) {
        declaredLocally.add(def[1]);
      }
    }
    for (const [file, css] of contents) {
      expect(css, `${file} hard-coded colour`).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|oklch\(/);
      expect(css, `${file} legacy variable`).not.toMatch(/var\(--(?:bg|text|muted|faint|accent|surface|border|danger|success|attention|font-sans|font-mono|titlebar-h|status-h|outline-w|ease-out|column-pad|modal-width)[\w-]*\)/);
      for (const ref of css.matchAll(/var\((--lq-[\w-]+)\)/g)) {
        const name = ref[1];
        const known = declaredLocally.has(name) || tokensCss.includes(`${name}:`);
        expect(known, `${file} references unknown ${name}`).toBe(true);
      }
    }
    // Tailwind utilities own the button/input skins now; legacy overlay CSS
    // must not reintroduce a second set of button rules.
    expect(contents.get('overlays.css')).not.toMatch(/\.btn\b/);
  });

  it('ships the default theme attribute in index.html so first paint is github-light', () => {
    const html = read('index.html');
    expect(html).toMatch(/<html[^>]*data-theme="github-light"/);
    expect(html).toMatch(/<meta name="theme-color" content="#ffffff"/);
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)/);
  });
});

describe('theme storage helpers', () => {
  it('returns github-light when nothing is stored and round-trips valid ids', () => {
    const storage = new MemoryStorage();
    expect(readStoredTheme(storage)).toBe('github-light');
    expect(writeStoredTheme('paper', storage)).toBe(true);
    expect(storage.getItem(THEME_STORAGE_KEY)).toBe('paper');
    expect(readStoredTheme(storage)).toBe('paper');
    expect(writeStoredTheme('github-dark', storage)).toBe(true);
    expect(readStoredTheme(storage)).toBe('github-dark');
  });

  it('falls back to github-light for corrupt or stale stored values', () => {
    const storage = new MemoryStorage();
    for (const bad of ['neon', '', 'GITHUB-DARK', '{"theme":"paper"}']) {
      storage.setItem(THEME_STORAGE_KEY, bad);
      expect(readStoredTheme(storage)).toBe('github-light');
    }
  });

  it('normalizes invalid ids before persisting', () => {
    const storage = new MemoryStorage();
    expect(writeStoredTheme('nope' as ThemeId, storage)).toBe(true);
    expect(storage.getItem(THEME_STORAGE_KEY)).toBe('github-light');
  });

  it('stays silent when storage is missing, throws, or rejects writes', () => {
    expect(readStoredTheme(null)).toBe('github-light');
    expect(writeStoredTheme('paper', null)).toBe(false);
    expect(readStoredTheme(unreadableStorage)).toBe('github-light');
    expect(writeStoredTheme('paper', unreadableStorage)).toBe(false);
    expect(() => readStoredTheme(unreadableStorage)).not.toThrow();
    expect(() => writeStoredTheme('paper', unreadableStorage)).not.toThrow();
  });
});

describe('theme runtime', () => {
  it('resolves the saved system preference before app startup and follows it until a manual choice', async () => {
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const matches = vi.spyOn(query, 'matches', 'get').mockReturnValue(true);
    const media = vi.spyOn(window, 'matchMedia').mockReturnValue(query);
    const register = vi.spyOn(query, 'addEventListener');
    const unregister = vi.spyOn(query, 'removeEventListener');
    const storage = window.localStorage;
    const seen: string[] = [];
    const unsubscribe = subscribeTheme(() => seen.push(`${getThemePreference()}:${getThemeId()}`));
    try {
      writeStoredTheme('system', storage);
      await import('../src/theme-init');
      expect(document.documentElement.dataset.theme).toBe('github-dark');
      expect(document.documentElement.classList.contains('dark')).toBe(true);
      expect(document.documentElement.style.colorScheme).toBe('dark');
      expect(initTheme().id).toBe('github-dark');
      initTheme();
      expect(media).toHaveBeenCalledWith('(prefers-color-scheme: dark)');
      expect(register).toHaveBeenCalledTimes(1);
      matches.mockReturnValue(false);
      query.dispatchEvent(new Event('change'));
      expect(document.documentElement.dataset.theme).toBe('github-light');
      expect(readStoredTheme()).toBe('system');
      setTheme('github-light');
      expect(unregister).toHaveBeenCalledTimes(1);
      matches.mockReturnValue(true);
      query.dispatchEvent(new Event('change'));
      expect(getThemeId()).toBe('github-light');
      expect(readStoredTheme()).toBe('github-light');
      expect(seen).toEqual(['system:github-dark', 'system:github-light', 'github-light:github-light']);
    } finally {
      unsubscribe();
      applyTheme(DEFAULT_THEME_ID);
      storage.removeItem(THEME_STORAGE_KEY);
      vi.restoreAllMocks();
    }
  });

  it('applies each registered theme to <html>, metadata and color-scheme', () => {
    const storage = new MemoryStorage();
    for (const theme of THEMES) {
      applyTheme(theme.id, { storage });
      const root = document.documentElement;
      expect(root.dataset.theme).toBe(theme.id);
      expect(root.classList.contains('dark')).toBe(theme.colorScheme === 'dark');
      expect(root.style.colorScheme).toBe(theme.colorScheme);
      expect(document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content).toBe(theme.themeColor);
      // applyTheme itself never persists unless asked; user selections do.
      expect(storage.getItem(THEME_STORAGE_KEY)).toBeNull();
    }
  });

  it('initTheme restores a saved choice and falls back safely on corrupt storage', () => {
    const storage = new MemoryStorage();
    storage.setItem(THEME_STORAGE_KEY, 'paper');
    expect(initTheme(storage).id).toBe('paper');
    expect(document.documentElement.dataset.theme).toBe('paper');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe('light');

    storage.setItem(THEME_STORAGE_KEY, 'not-a-theme');
    expect(initTheme(storage).id).toBe('github-light');
    expect(document.documentElement.dataset.theme).toBe('github-light');
    expect(document.documentElement.style.colorScheme).toBe('light');
    expect(document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content).toBe('#ffffff');
  });

  it('initTheme tolerates unavailable storage', () => {
    expect(initTheme(unreadableStorage).id).toBe('github-light');
    expect(initTheme(null).id).toBe('github-light');
    expect(document.documentElement.dataset.theme).toBe('github-light');
  });

  it('setTheme applies immediately, persists the choice and validates input', () => {
    const storage = new MemoryStorage();
    setTheme('github-dark', storage);
    expect(getThemeId()).toBe('github-dark');
    expect(storage.getItem(THEME_STORAGE_KEY)).toBe('github-dark');
    expect(document.documentElement.dataset.theme).toBe('github-dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe('dark');

    setTheme('paper', storage);
    expect(storage.getItem(THEME_STORAGE_KEY)).toBe('paper');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content).toBe('#faf6ec');

    setTheme('tofu', storage);
    expect(getThemeId()).toBe('github-light');
    expect(storage.getItem(THEME_STORAGE_KEY)).toBe('github-light');

    // A throwing storage backend must not break the visual switch.
    expect(() => setTheme('github-dark', unreadableStorage)).not.toThrow();
    expect(getThemeId()).toBe('github-dark');
    expect(document.documentElement.dataset.theme).toBe('github-dark');
  });

  it('persists to and restores from real window.localStorage', () => {
    window.localStorage.clear();
    initTheme();
    expect(getThemeId()).toBe('github-light');
    setTheme('github-dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('github-dark');
    initTheme();
    expect(getThemeId()).toBe('github-dark');
    window.localStorage.removeItem(THEME_STORAGE_KEY);
    initTheme();
    expect(getThemeId()).toBe('github-light');
  });

  it('notifies subscribers only when the applied theme actually changes', () => {
    setTheme('github-light', null);
    const seen: ThemeId[] = [];
    const unsubscribe = subscribeTheme(() => seen.push(getThemeId()));
    setTheme('github-light', null);
    setTheme('paper', null);
    setTheme('paper', null);
    setTheme('github-dark', null);
    unsubscribe();
    setTheme('github-light', null);
    expect(seen).toEqual(['paper', 'github-dark']);
  });
});
