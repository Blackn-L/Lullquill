import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Source contract for the About dialog's GitHub invitation. Runtime behaviour
 * (open_external routing, rejection containment, the no-op preview behaviour,
 * focus ring and responsive geometry) is exercised in Edge against the running
 * app; these checks keep the markup, bridge wiring and token-only styling from
 * drifting.
 */

const root = process.cwd();
const read = (relative: string) => readFileSync(path.join(root, relative), 'utf8');
const stripCssComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const dialogsCode = read('src/ui/dialogs.tsx');
const overlaysCss = stripCssComments(read('src/styles/overlays.css'));
const pkg = JSON.parse(read('package.json')) as { homepage?: string };

const REPOSITORY_URL = 'https://github.com/Blackn-L/Lullquill';

describe('About dialog GitHub invitation', () => {
  it('links to the real repository as a safe, labelled anchor with a Star call to action', () => {
    expect(pkg.homepage).toBe(REPOSITORY_URL);
    expect(dialogsCode).toContain(`const ABOUT_REPOSITORY_URL = '${REPOSITORY_URL}';`);

    const aboutStart = dialogsCode.indexOf('function AboutDialog(');
    const aboutEnd = dialogsCode.indexOf('export function openAboutDialog(');
    expect(aboutStart).toBeGreaterThan(-1);
    expect(aboutEnd).toBeGreaterThan(aboutStart);
    const about = dialogsCode.slice(aboutStart, aboutEnd);

    expect(about).toMatch(
      /<a\s+className="about-github"\s+href=\{ABOUT_REPOSITORY_URL\}\s+target="_blank"\s+rel="noopener noreferrer"\s+onClick=\{openAboutRepository\}\s+aria-label="[^"]+"\s*>/,
    );
    expect(about).toContain('在 GitHub 上为 Lullquill 点个 Star');
    expect(about).toContain('github.com/');
    expect(about).toContain('Blackn-L/Lullquill');

    // Icons are decorative (hidden from assistive tech); the visible copy is the name.
    expect(dialogsCode).toContain("import { ArrowUpRight, Star } from 'lucide-react';");
    expect(about).toContain('<Star size={15} strokeWidth={1.8} fill="currentColor" aria-hidden="true" />');
    expect(about).toContain('className="about-github__arrow"');
    expect(about).toContain('aria-hidden="true" />');
    // Both names must exist in the installed lucide-react build.
    const iconTypes = read('node_modules/lucide-react/dist/lucide-react.d.ts');
    expect(iconTypes).toMatch(/^declare const Star: LucideIcon;$/m);
    expect(iconTypes).toMatch(/^declare const ArrowUpRight: LucideIcon;$/m);
  });

  it('routes the click through openExternal only on desktop and never opens a tab or window in preview', () => {
    expect(dialogsCode).toMatch(/import \{[^}]*\bdesktop\b[^}]*\} from '@\/bridge';/);
    const handlerStart = dialogsCode.indexOf('function openAboutRepository(');
    const handlerEnd = dialogsCode.indexOf('function AboutDialog(');
    expect(handlerStart).toBeGreaterThan(-1);
    expect(handlerEnd).toBeGreaterThan(handlerStart);
    const handler = dialogsCode.slice(handlerStart, handlerEnd);

    expect(handler).toContain('event.preventDefault();');
    expect(handler).toContain('if (!desktop.isTauri) {');
    expect(handler).toContain('void desktop.openExternal(ABOUT_REPOSITORY_URL).catch(() => {');
    // The preview guard returns before any desktop call, and there is no
    // new-tab/window fallback: the app itself never hosts or opens web pages.
    expect(handler.indexOf('if (!desktop.isTauri)')).toBeLessThan(handler.indexOf('desktop.openExternal('));
    expect(handler).not.toContain('window.open');
    expect(handler).not.toContain('_blank');
    expect(dialogsCode).not.toContain('window.open');
    expect(dialogsCode).not.toMatch(/location\.(assign|replace|href)\s*\(/);
  });

  it('styles the invitation as a >=40px semantic-token target with a visible focus ring', () => {
    const rules = overlaysCss.match(/\.about-github[^{]*\{[^}]*\}/g) ?? [];
    expect(rules.length).toBeGreaterThan(5);

    const base = overlaysCss.match(/(?:^|\n)\.about-github \{([^}]*)\}/)?.[1] ?? '';
    const minHeight = Number(base.match(/min-height:\s*(\d+)px;/)?.[1]);
    expect(minHeight).toBeGreaterThanOrEqual(40);
    expect(base).toContain('background: var(--lq-accent-tint);');
    expect(base).toContain('color: var(--lq-text);');
    expect(base).toContain('text-decoration: none;');

    const focus = overlaysCss.match(/\.about-github:focus-visible \{([^}]*)\}/)?.[1] ?? '';
    expect(focus).toContain('outline: 2px solid var(--lq-focus-ring);');
    expect(focus).toContain('outline-offset: 2px;');

    // No palette literals or raw primitives: the link follows all three themes.
    const aboutGithubCss = rules.join('\n');
    expect(aboutGithubCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|oklch\(/);
    expect(aboutGithubCss).not.toMatch(/var\(--lq-raw-/);
    for (const token of [
      '--lq-accent-tint',
      '--lq-accent-tint-hover',
      '--lq-accent-soft',
      '--lq-accent',
      '--lq-text-on-accent',
      '--lq-border',
      '--lq-border-strong',
      '--lq-text',
      '--lq-text-muted',
      '--lq-focus-ring',
    ]) {
      expect(aboutGithubCss, `missing var(${token})`).toContain(`var(${token})`);
    }
  });
});
