import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Accessibility contract for the theme tokens and focus/highlight CSS.
 *
 * The colour maths mirrors how Chromium composites the actual rules:
 *   - hex / rgb() tokens are opaque;
 *   - rgba() tokens and `color-mix(in srgb, X N%, transparent)` are composited
 *     over the surface they are painted on (sRGB, 8-bit rounded like CSS);
 *   - contrast is WCAG 2.x relative luminance.
 *
 * Runtime computed-style coverage (real Edge keyboard / pointer events) lives
 * in scripts/e2e-check.ts under `accessibility-regressions` and
 * `narrow-reflow-and-targets`. These tests pin the token and source contracts
 * so a future token edit fails fast without needing a browser.
 */

const root = process.cwd();
const read = (relative: string) => readFileSync(path.join(root, relative), 'utf8');
const stripCssComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const stripCodeComments = (code: string) =>
  code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

type RGB = [number, number, number];
type RGBA = [number, number, number, number];

const THEME_IDS = ['github-light', 'github-dark', 'paper'] as const;
type ThemeId = (typeof THEME_IDS)[number];
const tokensCss = stripCssComments(read('src/styles/tokens.css'));
const shellCss = stripCssComments(read('src/styles/shell.css'));
const editorCss = stripCssComments(read('src/styles/editor.css'));
const overlaysCss = stripCssComments(read('src/styles/overlays.css'));
const findCss = stripCssComments(read('src/styles/find.css'));
const workspaceCss = stripCssComments(read('src/styles/workspace.css'));
const baseCss = stripCssComments(read('src/styles/base.css'));

function declarationsOf(id: ThemeId): Map<string, string> {
  const match = tokensCss.match(new RegExp(`\\[data-theme='${id}'\\]\\s*\\{([\\s\\S]*?)\\n\\}`));
  if (!match) {
    throw new Error(`Missing [data-theme='${id}'] block in src/styles/tokens.css`);
  }
  const map = new Map<string, string>();
  for (const decl of match[1].matchAll(/(--lq-[\w-]+)\s*:\s*([^;]+);/g)) {
    map.set(decl[1], decl[2].trim());
  }
  return map;
}

const blocks = new Map(THEME_IDS.map(id => [id, declarationsOf(id)]));

function resolve(id: ThemeId, name: string, stack: string[] = []): string {
  if (stack.includes(name)) {
    throw new Error(`Circular token reference: ${[...stack, name].join(' -> ')}`);
  }
  const block = blocks.get(id)!;
  const value = block.get(name);
  if (value === undefined) {
    throw new Error(`${id}: token ${name} is not defined`);
  }
  return value.replace(/var\((--lq-[\w-]+)\)/g, (_m, ref: string) => resolve(id, ref, [...stack, name])).trim();
}

function parseColor(value: string): RGBA {
  const text = value.trim().toLowerCase();
  const hex = text.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (hex) {
    const digits = hex[1].length === 3 ? hex[1].split('').map(c => c + c).join('') : hex[1];
    return [0, 2, 4].map(offset => Number.parseInt(digits.slice(offset, offset + 2), 16)).concat(1) as RGBA;
  }
  const rgb = text.match(/^rgba?\(([^)]+)\)$/);
  if (rgb) {
    const parts = rgb[1].split(/[,\s/]+/).filter(Boolean).map(Number);
    return [parts[0], parts[1], parts[2], parts.length > 3 ? parts[3] : 1];
  }
  throw new Error(`Unsupported colour syntax in test: ${value}`);
}

function token(id: ThemeId, name: string): RGBA {
  return parseColor(resolve(id, name));
}

function alphaOver(fg: RGBA, bg: RGB): RGB {
  const a = fg[3];
  return [0, 1, 2].map(i => Math.round(fg[i] * a + bg[i] * (1 - a))) as RGB;
}

function mix(a: RGB, b: RGB, weightOfA: number): RGB {
  return [0, 1, 2].map(i => Math.round(a[i] * weightOfA + b[i] * (1 - weightOfA))) as RGB;
}

function luminance(color: RGB): number {
  const channels = color.map(value => {
    const srgb = value / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(a: RGB, b: RGB): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const rgb = (c: RGBA): RGB => [c[0], c[1], c[2]];

function expectContrast(fg: RGBA, bg: RGB, minimum: number, label: string): void {
  const value = contrast(rgb(fg), bg);
  expect(value, `${label}: ${value.toFixed(2)}:1`).toBeGreaterThanOrEqual(minimum);
}

describe('light faint ink and placeholder tokens (#2)', () => {
  it('resolves github-light faint/placeholder to gray-550 instead of gray-450', () => {
    expect(resolve('github-light', '--lq-text-faint').toLowerCase()).toBe('#59636e');
    expect(resolve('github-light', '--lq-input-placeholder').toLowerCase()).toBe('#59636e');
    // The old faint was 2.7-3.0:1 on the real surfaces; keep it only as a border primitive.
    expect(resolve('github-light', '--lq-control-border').toLowerCase()).toBe('#8c959f');
  });

  it.each(THEME_IDS)('%s faint and placeholder text clear 4.5:1 on every actual background', id => {
    for (const fgToken of ['--lq-text-faint', '--lq-input-placeholder'] as const) {
      for (const surface of [
        '--lq-canvas',
        '--lq-surface',
        '--lq-surface-raised',
        '--lq-surface-hover',
        '--lq-surface-active',
        '--lq-surface-hover-subtle',
        '--lq-input-bg',
      ] as const) {
        const fg = token(id, fgToken);
        expect(fg[3], `${id} ${fgToken} must be opaque`).toBe(1);
        expectContrast(fg, rgb(token(id, surface)), 4.5, `${id} ${fgToken} on ${surface}`);
      }
    }
  });
});

describe('field boundaries and current heading', () => {
  it.each(THEME_IDS)('%s keeps resting, hovered and focused fields distinct on both sides', id => {
    for (const edge of ['--lq-input-border', '--lq-input-border-hover', '--lq-focus-ring']) {
      for (const surface of ['--lq-input-bg', '--lq-surface', '--lq-surface-raised']) {
        expectContrast(token(id, edge), rgb(token(id, surface)), 3, `${id} ${edge} on ${surface}`);
      }
    }
    expectContrast(token(id, '--lq-accent-hover'), rgb(token(id, '--lq-surface-active')), 4.5, `${id} current heading hover`);
  });
});

describe('syntax comment, attention and pressed toggle tokens (#8 #9 #10)', () => {
  it.each(THEME_IDS)('%s syntax comment clears 4.5:1 on the code surface', id => {
    expectContrast(token(id, '--lq-syntax-comment'), rgb(token(id, '--lq-code-bg')), 4.5, `${id} comment`);
  });

  it('keeps dark and paper syntax comments unchanged and moves only github-light to gray-550', () => {
    expect(resolve('github-light', '--lq-syntax-comment').toLowerCase()).toBe('#59636e');
    expect(resolve('github-light', '--lq-raw-ghl-syn-comment').toLowerCase()).toBe('#59636e');
    expect(resolve('github-dark', '--lq-syntax-comment').toLowerCase()).toBe('#8b949e');
    expect(resolve('paper', '--lq-syntax-comment').toLowerCase()).toBe('#756552');
  });

  it.each(THEME_IDS)('%s attention amber is readable as text on surfaces and >=3:1 as a dot everywhere', id => {
    const amber = token(id, '--lq-attention');
    expect(amber[3], `${id} attention opaque`).toBe(1);
    for (const surface of ['--lq-canvas', '--lq-surface', '--lq-surface-raised'] as const) {
      expectContrast(amber, rgb(token(id, surface)), 4.5, `${id} attention as text on ${surface}`);
    }
    for (const surface of ['--lq-surface-hover', '--lq-surface-active', '--lq-surface-hover-subtle'] as const) {
      expectContrast(amber, rgb(token(id, surface)), 3, `${id} attention dot on ${surface}`);
    }
  });

  it('locks github-light attention to the darker amber and leaves dark/paper untouched', () => {
    expect(resolve('github-light', '--lq-attention').toLowerCase()).toBe('#9a6700');
    expect(resolve('github-dark', '--lq-attention').toLowerCase()).toBe('#d29922');
    expect(resolve('paper', '--lq-attention').toLowerCase()).toBe('#8a5a00');
  });

  it.each(THEME_IDS)('%s pressed source toggle clears 4.5:1 on resting and hovered tint', id => {
    const link = token(id, '--lq-link');
    const ink = token(id, '--lq-text');
    const tint = token(id, '--lq-accent-tint');
    const tintHover = token(id, '--lq-accent-tint-hover');
    const bar = rgb(token(id, '--lq-surface'));
    const pressed = mix(rgb(link), rgb(ink), 0.8);
    expectContrast([...pressed, 1], alphaOver(tint, bar), 4.5, `${id} pressed resting`);
    expectContrast([...pressed, 1], alphaOver(tintHover, bar), 4.5, `${id} pressed hover`);
    // The original raw link colour on the light tint was 4.38:1; the mix must be the rule used.
    expect(shellCss).toContain('color: color-mix(in srgb, var(--lq-link) 80%, var(--lq-text));');
  });
});

describe('focus ring tokens are opaque and >=3:1 (#1 #5 #6)', () => {
  const ringTokens = [
    '--lq-focus-ring',
    '--lq-focus-ring-primary',
    '--lq-focus-ring-menu',
    '--lq-focus-ring-soft',
    '--lq-focus-ring-image',
    '--lq-focus-ring-checkbox',
  ] as const;

  it.each(THEME_IDS)('%s defines every focus indicator as an opaque colour', id => {
    for (const name of ringTokens) {
      const value = resolve(id, name);
      expect(value, `${id} ${name}`).not.toMatch(/rgba\(/);
      expect(parseColor(value)[3], `${id} ${name} alpha`).toBe(1);
    }
  });

  it.each(THEME_IDS)('%s primary dialog button ring and menu rings clear 3:1 on adjacent surfaces', id => {
    const primary = token(id, '--lq-focus-ring-primary');
    expectContrast(primary, rgb(token(id, '--lq-surface-raised')), 3, `${id} primary ring on modal card`);
    const focus = token(id, '--lq-focus-ring');
    for (const surface of [
      '--lq-canvas',
      '--lq-surface',
      '--lq-surface-raised',
      '--lq-surface-hover',
      '--lq-surface-hover-subtle',
      '--lq-danger-soft',
    ] as const) {
      expectContrast(focus, rgb(token(id, surface)), 3, `${id} focus ring on ${surface}`);
    }
    const menu = token(id, '--lq-focus-ring-menu');
    expectContrast(menu, rgb(token(id, '--lq-surface-hover-subtle')), 3, `${id} menu ring on focused item`);
  });

  it.each(THEME_IDS)('%s checkbox ring clears 3:1 on canvas and control fill (checked and unchecked)', id => {
    const ring = token(id, '--lq-focus-ring-checkbox');
    expectContrast(ring, rgb(token(id, '--lq-canvas')), 3, `${id} checkbox ring on canvas`);
    expectContrast(ring, rgb(token(id, '--lq-control-bg')), 3, `${id} checkbox ring on control fill`);
    expectContrast(ring, rgb(token(id, '--lq-surface')), 3, `${id} checkbox ring on surface`);
  });
});

describe('find highlight contrast maths (#3)', () => {
  it.each(THEME_IDS)('%s active hit uses explicit ink >=4.5:1 (inherited muted would fail)', id => {
    const canvas = rgb(token(id, '--lq-canvas'));
    const activeBg = alphaOver([...rgb(token(id, '--lq-accent')), 0.42], canvas);
    const ink = token(id, '--lq-text');
    const muted = token(id, '--lq-text-muted');
    expectContrast(ink, activeBg, 4.5, `${id} ink on active hit`);
    // Regression witness: the inherited muted colour is why the explicit foreground exists.
    expect(contrast(rgb(muted), activeBg), `${id} muted on active hit (old failure)`).toBeLessThan(4.5);
  });

  it.each(THEME_IDS)('%s ordinary hit keeps muted text >=4.5:1 and a >=3:1 underline', id => {
    const canvas = rgb(token(id, '--lq-canvas'));
    const normalBg = alphaOver([...rgb(token(id, '--lq-attention')), 0.2], canvas);
    const ink = token(id, '--lq-text');
    const muted = token(id, '--lq-text-muted');
    const attention = token(id, '--lq-attention');
    expectContrast(muted, normalBg, 4.5, `${id} muted on ordinary hit`);
    expectContrast(ink, normalBg, 4.5, `${id} ink on ordinary hit`);
    expectContrast(attention, normalBg, 3, `${id} ordinary hit underline`);
  });

  it.each(THEME_IDS)('%s ordinary hit inside a link pins ink >=4.5:1 while the raw link blue only works in dark/paper', id => {
    const canvas = rgb(token(id, '--lq-canvas'));
    const normalBg = alphaOver([...rgb(token(id, '--lq-attention')), 0.2], canvas);
    const ink = token(id, '--lq-text');
    const link = token(id, '--lq-link');
    expectContrast(ink, normalBg, 4.5, `${id} ordinary link hit ink on warm tint`);
    const inheritedLink = contrast(rgb(link), normalBg);
    if (id === 'github-light') {
      // Regression witness: <a><span class="find-match"> inherited this blue.
      expect(inheritedLink, `light raw link on ordinary hit: ${inheritedLink.toFixed(2)}:1`).toBeLessThan(4.5);
      expect(inheritedLink).toBeGreaterThan(3.5);
    } else {
      expect(inheritedLink, `${id} raw link on ordinary hit is already AA`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps the rich-text override and the transparent source mirror rules separate', () => {
    expect(findCss).toContain('color-mix(in srgb, var(--lq-attention) 20%, transparent)');
    expect(findCss).not.toContain('var(--lq-attention) 28%');
    expect(findCss).toMatch(/\.tiptap \.find-match\.find-match--active\s*\{\s*color: var\(--lq-text\);/);
    // Ancestor direction: <a><span class="find-match">TOKEN</span></a> pins ink only on the hit span.
    expect(findCss).toMatch(/\.tiptap a \.find-match\s*\{\s*color: var\(--lq-text\);\s*\}/);
    expect(findCss).toMatch(/\.tiptap \.find-match :is\(a, code\),/);
    // Links outside hits keep their normal --lq-link colour.
    expect(editorCss).toMatch(/\.tiptap a \{\s*color: var\(--lq-link\);/);
    expect(editorCss).not.toMatch(/\.tiptap a \{\s*color: var\(--lq-text\);/);
    expect(findCss).toMatch(/\.find-source-overlay__mirror\s*\{[^}]*color: transparent;[^}]*-webkit-text-fill-color: transparent;/);
    // The source-mode spans must inherit from the transparent mirror rather than
    // receiving the rich-text opaque ink colour.
    const activeSourceRule = findCss.match(/\.find-source-match\.find-source-match--active\s*\{([^}]*)\}/);
    expect(activeSourceRule?.[1]).toBeDefined();
    expect(activeSourceRule?.[1]).toContain('color: inherit;');
    expect(activeSourceRule?.[1]).not.toContain('var(--lq-text)');
  });

  it.each(THEME_IDS)('%s source-mode mirror keeps real textarea ink readable under painted hits', id => {
    // The mirror only paints translucent backgrounds above the textarea. The
    // visible glyphs are the real --lq-text ink on --lq-canvas, tinted by the
    // same alpha layer; both composite over the canvas and must stay >=4.5:1.
    const canvas = rgb(token(id, '--lq-canvas'));
    const ink = rgb(token(id, '--lq-text'));
    const accent = rgb(token(id, '--lq-accent'));
    const attention = rgb(token(id, '--lq-attention'));
    const activeBg = alphaOver([...accent, 0.42], canvas);
    const activeText = alphaOver([...accent, 0.42], ink);
    const normalBg = alphaOver([...attention, 0.2], canvas);
    const normalText = alphaOver([...attention, 0.2], ink);
    expectContrast([...activeText, 1], activeBg, 4.5, `${id} source active mirror text`);
    expectContrast([...normalText, 1], normalBg, 4.5, `${id} source ordinary mirror text`);
  });
});

describe('button and Radix menu source contracts (#1 #5)', () => {
  const buttonCode = stripCodeComments(read('src/components/ui/button.tsx'));
  const menuCode = stripCodeComments(read('src/components/ui/dropdown-menu.tsx'));

  it('never pairs Tailwind outline-none with focus-visible outline utilities', () => {
    expect(buttonCode).not.toMatch(/\boutline-none\b/);
    expect(buttonCode).not.toMatch(/\boutline-hidden\b/);
    expect(buttonCode).toContain('focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2');
    expect(buttonCode).toContain('Slot.Root');
  });

  it('gives every cva variant an opaque token outline colour', () => {
    const colours = [...buttonCode.matchAll(/focus-visible:outline-lq-[\w-]+/g)].map(m => m[0]);
    expect(colours).toHaveLength(6);
    expect(buttonCode).toContain('focus-visible:outline-lq-focus-ring-primary');
    expect(buttonCode.match(/focus-visible:outline-lq-focus-ring"/g)?.length).toBe(5);
  });

  it('gives Radix item, checkbox, radio and sub-trigger the same solid keyboard ring', () => {
    expect(menuCode).not.toContain('outline-hidden');
    const ringUses = menuCode.match(/menuItemFocusRing/g) ?? [];
    expect(ringUses.length).toBeGreaterThanOrEqual(5); // 1 definition + 4 item roles
    // outline-solid must be variant-scoped: unconditional it boxes every resting row.
    expect(menuCode).toContain('focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-lq-focus-ring');
    expect(menuCode).not.toMatch(/(?<!focus-visible:)outline-solid/);
    expect(buttonCode).not.toMatch(/(?<!focus-visible:)outline-solid/);
  });
});

describe('target size and responsive CSS contracts (#4 #7 #11 #12 #13)', () => {
  it('keeps the 24px targets on default density and raises them for coarse pointers', () => {
    expect(workspaceCss).toMatch(/\.tab-close \{[^}]*width: 24px;[^}]*height: 24px;/);
    expect(workspaceCss).toMatch(/\.tab-close \{[^}]*color: var\(--lq-text-muted\);[^}]*opacity: 1;/);
    expect(findCss.match(/\.find-bar__replace-toggle \{[^}]*width: 24px;[^}]*min-width: 24px;/g)?.length).toBeGreaterThanOrEqual(2);
    expect(editorCss).toMatch(/label \{\s*display: inline-flex;[\s\S]*?width: 24px;\s*height: 24px;/);
    expect(shellCss).toMatch(/\.theme-tag \{[^}]*height: 26px;/);
    expect(shellCss).toContain('@media (pointer: coarse) and (min-width: 700px)');
    expect(shellCss).toContain('@media (pointer: coarse)');
    expect(findCss).toContain('@media (pointer: coarse)');
    expect(editorCss).toContain('@media (pointer: coarse)');
    expect(workspaceCss).toContain('@media (pointer: coarse)');
    expect(overlaysCss).toContain('@media (pointer: coarse)');
    expect(read('src/components/ui/button.tsx')).toContain('pointer-coarse:min-h-11 pointer-coarse:min-w-11');
  });

  it('keeps the active tab focus ring as a layered inset ring, with no accent rail at rest', () => {
    const activeFocus = workspaceCss.match(
      /\.tab-item\.is-active:focus-visible \{\s*box-shadow:\s*inset 0 0 0 1px var\(--lq-canvas\),\s*inset 0 0 0 3px var\(--lq-focus-ring\);/,
    );
    expect(activeFocus).not.toBeNull();
    expect(workspaceCss.indexOf('.tab-item.is-active:focus-visible')).toBeGreaterThan(workspaceCss.indexOf('.tab-item.is-active {'));

    // Resting and hovered active tabs are a matte canvas pill lifted only by
    // the semantic elevation token. An accent / inset top line here is the
    // saturated blue rail this refinement removed.
    const activeRest = workspaceCss.match(/\.tab-item\.is-active,\s*\.tab-item\.is-active:hover \{([^}]*)\}/);
    expect(activeRest).not.toBeNull();
    expect(activeRest![1]).toContain('border-color: var(--lq-border-soft);');
    expect(activeRest![1]).toContain('background: var(--lq-canvas);');
    expect(activeRest![1]).toContain('color: var(--lq-text);');
    expect(activeRest![1]).toMatch(/box-shadow:\s*var\(--lq-shadow-tab\);/);
    expect(activeRest![1]).not.toContain('--lq-accent');
    expect(activeRest![1]).not.toContain('inset');
    // No other active-tab rule may quietly reintroduce the accent colour.
    expect(workspaceCss).not.toMatch(/\.tab-item\.is-active[^{]*\{[^}]*var\(--lq-accent\)/);
  });

  it('bleeds the tab scroller clip box 3px around the pill row so the elevation shadow paints', () => {
    const viewport = workspaceCss.match(/\.workspace-tabs__viewport \{([^}]*)\}/)?.[1] ?? '';
    expect(viewport).toContain('height: 36px;');
    expect(viewport).toContain('margin: -3px;');
    expect(viewport).toContain('padding: 3px;');
    expect(viewport).toContain('overflow-y: hidden;');
    // 36px border box minus 6px padding = the original 30px pill row; negative
    // margins cancel the bleed so strip layout and the 38px bar are unchanged.
    expect(workspaceCss).toContain('--lq-tabbar-h: 38px;');
  });

  it('pins the single shrinkable shell column and the <=382px compact chrome', () => {
    expect(shellCss).toContain('grid-template-columns: minmax(0, 1fr);');
    expect(shellCss).toContain('@media (max-width: 382px)');
    const narrow = shellCss.slice(shellCss.indexOf('@media (max-width: 382px)'));
    expect(narrow).toMatch(/\.win-btn \{\s*width: 30px;/);
    expect(narrow).toMatch(/\.menubar__button \{[^}]*font-size: 12px;/);
  });

  it('scales the editor measure from laptop to 2K while keeping the 860px floor', () => {
    const columnRule = shellCss.match(/\n\.editor-column \{([^}]*)\}/)?.[1] ?? '';
    expect(columnRule).toMatch(/max-width:\s*clamp\(860px,\s*48vw,\s*1120px\);/);
    expect(columnRule).not.toContain('max-width: 860px;');
  });

  it('animates the outline with transform only and keeps the collapsing box class', () => {
    const outlineRule = shellCss.match(/\n\.outline \{([^}]*)\}/)?.[1] ?? '';
    expect(outlineRule).not.toContain('transition');
    expect(shellCss).not.toMatch(/transition:[^;]*\bwidth\b/);
    expect(shellCss).not.toMatch(/transition:[^;]*border-right-width/);
    expect(shellCss).toMatch(/\.outline\.is-open,\s*\.outline\.is-closing \{[^}]*width: var\(--lq-outline-w\);[^}]*border-right-width: 1px;/);
    expect(shellCss).toMatch(/\.outline__inner \{[^}]*transform: translateX\(-100%\);\s*transition: transform 180ms var\(--lq-ease-out\);/);
    expect(shellCss).toContain('.outline.is-open .outline__inner {\n  transform: translateX(0);');
    expect(shellCss).toMatch(/\.outline\.is-closing \.outline__inner \{\s*transform: translateX\(-100%\);/);
    const app = read('src/app.ts');
    expect(app).toContain("el.classList.add('is-closing');");
    expect(app).toContain("event.propertyName === 'transform'");
    expect(app).toContain("el.classList.remove('is-closing');");
    expect(app).toContain('if (prefersReducedMotion()) {');
  });

  it('wires the static + button to newDocument and reveals the active tab on every width change', () => {
    const app = read('src/app.ts');
    expect(app).toContain("this.tabNew = this.must<HTMLButtonElement>('.tab-new');");
    expect(app).toMatch(/this\.on\(this\.tabNew, 'click', \(\) => \{\s*void this\.newDocument\(\);\s*\}\);/);
    // renderTabs rebuild, syncActiveTabItem dirty/title patch, window resize and ResizeObserver all reveal.
    expect((app.match(/this\.revealActiveTab\(\);/g) ?? []).length).toBeGreaterThanOrEqual(4);
    expect(app).toMatch(/new ResizeObserver\(\(\) => \{\s*this\.layoutTabClosers\(\);\s*this\.revealActiveTab\(\);\s*\}\)/);
    const sync = app.slice(app.indexOf('private syncActiveTabItem(): void {'), app.indexOf('private focusTabItem(tabId: string): void {'));
    expect(sync).toContain('this.layoutTabClosers();');
    expect(sync).toContain('this.revealActiveTab();');
    // The scroller still reveals the active tab with an 8px margin, matching renderTabs behaviour.
    const reveal = app.slice(app.indexOf('private revealActiveTab(): void {'), app.indexOf('private tabElementId(tabId: string): string {'));
    expect(reveal).toContain('const margin = 8;');
    expect(reveal).toContain('scroller.scrollLeft + rightOffset - scroller.clientWidth + margin');
    expect(sync).toContain('this.layoutTabClosers();');
    expect(sync).toContain('this.revealActiveTab();');
    const layout = app.slice(app.indexOf('private layoutTabClosers(): void {'), app.indexOf('/** Track title/width changes'));
    expect(layout).toContain("this.tabClosers.getBoundingClientRect().left");
    expect(layout).toContain('tab.getBoundingClientRect().right - layerLeft');
  });

  it('keeps base reduced-motion behaviour and the tab ARIA scaffolding in app.ts', () => {
    expect(baseCss).toContain('@media (prefers-reduced-motion: reduce)');
    const app = read('src/app.ts');
    expect(app).toContain('<main class="workspace">');
    expect(app).toContain('<div class="editor-pane" id="editor-pane" role="tabpanel">');
    expect(app).toContain('id="tab-bar" role="tablist" aria-label="文档标签页"');
    expect(app).toContain('id="tab-closers" role="group" aria-label="关闭标签页"');
    expect(app).toContain('class="tab-new" data-tab-action="new"');
    expect(app).toContain("this.editorPane.setAttribute('aria-labelledby', this.tabElementId(this.activeTabId));");
    expect(app).toContain("item.setAttribute('role', 'tab');");
    expect(app).toContain("this.tabClosers.appendChild(close);");
  });
});
