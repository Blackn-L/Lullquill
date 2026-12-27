/**
 * Lullquill theme registry and runtime — framework-free core.
 *
 * The CSS contract lives in src/styles/tokens.css: every theme block defines
 * raw palette primitives (--lq-raw-*) and the exact same complete set of
 * semantic tokens (REQUIRED_THEME_TOKENS below). Adding a theme means adding
 * one CSS block, one definition here, and nothing in components.
 *
 * Nothing in this module may import React: it is part of the native TS
 * controller's entry chunk, which must stay free of the React runtime. React
 * islands subscribe through `useTheme` in ./use-theme instead.
 */

export const THEME_STORAGE_KEY = 'lullquill.theme';
export const DEFAULT_THEME_ID = 'github-light';

export const THEME_IDS = ['github-light', 'github-dark', 'paper'] as const;
export type ThemeId = (typeof THEME_IDS)[number];
export type ThemePreference = ThemeId | 'system';
export type ThemeColorScheme = 'light' | 'dark';

export interface ThemeDefinition {
  readonly id: ThemeId;
  /** Human-readable label shown in the status-bar switcher. */
  readonly label: string;
  /** Short flavour text for menus and documentation. */
  readonly description: string;
  readonly colorScheme: ThemeColorScheme;
  /** Browser/WebView chrome colour written to <meta name="theme-color">. */
  readonly themeColor: string;
  /** Three preview swatches: canvas, action/accent, ink. */
  readonly swatches: readonly [string, string, string];
}

export const THEMES: readonly ThemeDefinition[] = [
  {
    id: 'github-light',
    label: 'GitHub 浅色',
    description: '明亮白纸 · 经典 GitHub 配色',
    colorScheme: 'light',
    themeColor: '#ffffff',
    swatches: ['#ffffff', '#0969da', '#1f2328'],
  },
  {
    id: 'github-dark',
    label: 'GitHub 深色',
    description: '深邃夜色 · 柔和蓝光',
    colorScheme: 'dark',
    themeColor: '#0d1117',
    swatches: ['#0d1117', '#388bfd', '#e6edf3'],
  },
  {
    id: 'paper',
    label: '暖纸',
    description: '米白纸页 · 赤陶与墨色',
    colorScheme: 'light',
    themeColor: '#faf6ec',
    swatches: ['#faf6ec', '#a4471f', '#2b2620'],
  },
] as const;

export const THEME_BY_ID: Readonly<Record<ThemeId, ThemeDefinition>> = Object.freeze(
  Object.fromEntries(THEMES.map(theme => [theme.id, theme])) as Record<ThemeId, ThemeDefinition>,
);

/**
 * The complete semantic contract every theme must define. Raw --lq-raw-*
 * palette primitives are intentionally excluded: each theme owns its palette.
 */
export const REQUIRED_THEME_TOKENS: readonly string[] = [
  // Core surfaces and text hierarchy
  '--lq-canvas',
  '--lq-surface',
  '--lq-surface-raised',
  '--lq-surface-hover',
  '--lq-surface-active',
  '--lq-surface-hover-subtle',
  '--lq-surface-inverse',
  '--lq-text-on-inverse',
  '--lq-text',
  '--lq-text-muted',
  '--lq-text-on-tint',
  '--lq-text-faint',
  '--lq-text-on-accent',
  '--lq-text-on-danger',
  // Borders
  '--lq-border',
  '--lq-border-soft',
  '--lq-border-strong',
  '--lq-border-subtle',
  '--lq-border-overlay',
  '--lq-border-button-hover',
  // Action, links, selection and focus
  '--lq-accent',
  '--lq-accent-hover',
  '--lq-accent-active',
  '--lq-accent-soft',
  '--lq-link',
  '--lq-link-underline',
  '--lq-accent-tint',
  '--lq-accent-tint-hover',
  '--lq-selection-bg',
  '--lq-selection-text',
  '--lq-focus-ring',
  '--lq-focus-ring-primary',
  '--lq-focus-ring-menu',
  '--lq-focus-ring-soft',
  '--lq-focus-ring-image',
  '--lq-focus-ring-checkbox',
  '--lq-focus-halo',
  // Feedback, status and window chrome
  '--lq-danger',
  '--lq-danger-hover',
  '--lq-danger-soft',
  '--lq-danger-soft-active',
  '--lq-danger-ring',
  '--lq-success',
  '--lq-attention',
  '--lq-window-close-bg',
  '--lq-window-close-active-bg',
  '--lq-window-close-fg',
  '--lq-toast-icon-success',
  '--lq-toast-icon-info',
  '--lq-toast-icon-error',
  // Form controls and buttons
  '--lq-control-bg',
  '--lq-control-border',
  '--lq-control-hover-bg',
  '--lq-input-bg',
  '--lq-input-border',
  '--lq-input-border-hover',
  '--lq-input-placeholder',
  '--lq-button-bg',
  '--lq-button-text',
  '--lq-button-border',
  '--lq-button-hover-bg',
  '--lq-button-active-bg',
  '--lq-button-border-hover',
  // Editor, code, tables and scrollbars
  '--lq-inline-code-bg',
  '--lq-inline-code-text',
  '--lq-code-bg',
  '--lq-code-text',
  '--lq-mark-bg',
  '--lq-mark-text',
  '--lq-table-header-bg',
  '--lq-table-border',
  '--lq-table-selected-bg',
  '--lq-table-selected-header-bg',
  '--lq-table-selected-overlay',
  '--lq-scrollbar-thumb',
  '--lq-scrollbar-thumb-hover',
  // Syntax highlighting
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
  '--lq-syntax-addition',
  '--lq-syntax-addition-bg',
  '--lq-syntax-deletion',
  '--lq-syntax-deletion-bg',
  // Elevation, overlays and scrims
  '--lq-shadow-kbd-inset',
  '--lq-shadow-tab',
  '--lq-shadow-menu',
  '--lq-shadow-toolbar',
  '--lq-shadow-modal',
  '--lq-shadow-toast',
  '--lq-shadow-outline',
  '--lq-shadow-logo',
  '--lq-backdrop',
  // Editor and interface typography
  '--lq-font-sans',
  '--lq-font-mono',
  '--lq-editor-font-family',
  '--lq-editor-font-size',
  '--lq-editor-font-weight',
  '--lq-editor-line-height',
  '--lq-editor-letter-spacing',
  '--lq-editor-heading-weight',
  '--lq-code-font-family',
  '--lq-code-font-size',
  '--lq-code-line-height',
  '--lq-source-font-family',
  '--lq-source-font-size',
  '--lq-source-line-height',
] as const;

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && (THEME_IDS as readonly string[]).includes(value);
}

/** Unknown, stale or corrupt stored values always fall back to github-light. */
export function normalizeThemeId(value: unknown): ThemeId {
  return isThemeId(value) ? value : DEFAULT_THEME_ID;
}

function normalizePreference(value: unknown): ThemePreference {
  return value === 'system' ? value : normalizeThemeId(value);
}

export type ThemeStorage = Pick<Storage, 'getItem' | 'setItem'>;

function resolveStorage(explicit?: ThemeStorage | null): ThemeStorage | null {
  if (explicit !== undefined) {
    return explicit;
  }
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    // Privacy modes and sandboxed WebViews can throw on mere property access.
    return null;
  }
}

/** Read the persisted theme; never throws when storage is unavailable. */
export function readStoredTheme(storage?: ThemeStorage | null): ThemePreference {
  try {
    return normalizePreference(resolveStorage(storage)?.getItem(THEME_STORAGE_KEY));
  } catch {
    return DEFAULT_THEME_ID;
  }
}

/** Persist the choice, including system mode, independently of the active palette. */
export function writeStoredTheme(id: ThemePreference, storage?: ThemeStorage | null): boolean {
  try {
    const target = resolveStorage(storage);
    if (!target) {
      return false;
    }
    target.setItem(THEME_STORAGE_KEY, normalizePreference(id));
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Runtime store
// ---------------------------------------------------------------------------

let currentPreference: ThemePreference | null = null;
let currentThemeId: ThemeId | null = null;
let systemQuery: MediaQueryList | null = null;
const listeners = new Set<() => void>();

export function getThemePreference(): ThemePreference {
  return currentPreference ??= readStoredTheme();
}

function onSystemChange(): void {
  if (currentPreference === 'system') applyTheme('system');
}

function resolveTheme(preference: ThemePreference): ThemeId {
  if (preference !== 'system') {
    systemQuery?.removeEventListener('change', onSystemChange);
    systemQuery = null;
    return preference;
  }
  if (!systemQuery && typeof window !== 'undefined' && window.matchMedia) {
    systemQuery = window.matchMedia('(prefers-color-scheme: dark)');
    systemQuery.addEventListener('change', onSystemChange);
  }
  return systemQuery?.matches ? 'github-dark' : 'github-light';
}

/** Currently applied theme id; falls back to persisted/default before init. */
export function getThemeId(): ThemeId {
  return currentThemeId ??= resolveTheme(getThemePreference());
}

export function getTheme(): ThemeDefinition {
  return THEME_BY_ID[getThemeId()];
}

export interface ApplyThemeOptions {
  /** Write the selection to storage. Defaults to false so boot never writes. */
  persist?: boolean;
  storage?: ThemeStorage | null;
}

/**
 * Apply a theme to <html>: data-theme drives every CSS token, .dark mirrors
 * the colour scheme for Radix/shadcn `dark:` variants, and browser chrome
 * metadata follows the active theme.
 */
export function applyTheme(id: unknown, options: ApplyThemeOptions = {}): ThemeDefinition {
  const preference = normalizePreference(id);
  const theme = THEME_BY_ID[resolveTheme(preference)];
  const changed = currentThemeId !== theme.id || currentPreference !== preference;
  currentPreference = preference;
  currentThemeId = theme.id;

  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.dataset.theme = theme.id;
    root.classList.toggle('dark', theme.colorScheme === 'dark');
    root.style.colorScheme = theme.colorScheme;

    const head = document.head;
    if (head) {
      let themeMeta = head.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
      if (!themeMeta) {
        themeMeta = document.createElement('meta');
        themeMeta.name = 'theme-color';
        head.appendChild(themeMeta);
      }
      themeMeta.content = theme.themeColor;
      const schemeMeta = head.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
      if (schemeMeta) {
        schemeMeta.content = theme.colorScheme;
      }
    }
  }

  if (options.persist) {
    writeStoredTheme(preference, options.storage);
  }
  if (changed) {
    listeners.forEach(listener => listener());
  }
  return theme;
}

/** Apply the safely loaded preference before the first application render. */
export function initTheme(storage?: ThemeStorage | null): ThemeDefinition {
  return applyTheme(readStoredTheme(storage), { persist: false, storage });
}

/** User selection: validate, apply immediately, persist best-effort. */
export function setTheme(id: unknown, storage?: ThemeStorage | null): ThemeDefinition {
  return applyTheme(id, { persist: true, storage });
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
