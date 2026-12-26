import { page, sleep } from './harness.ts';

/** Parse computed CSS colours: rgb()/rgba(), color(srgb r g b / a) and #rgb/#rrggbb. */
export function parseCssColor(value: string) {
  if (!value) throw new Error('Missing colour value');
  const text = String(value).trim().toLowerCase();
  let match = text.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (match) {
    const digits = match[1].length === 3 ? match[1].split('').map(ch => ch + ch).join('') : match[1];
    return [0, 2, 4].map(offset => Number.parseInt(digits.slice(offset, offset + 2), 16)).concat(1);
  }
  match = text.match(/^rgba?\(([^)]+)\)$/);
  if (match) {
    const parts = match[1].split(/[,\s/]+/).filter(Boolean).map(Number);
    return [parts[0], parts[1], parts[2], parts.length > 3 ? parts[3] : 1];
  }
  match = text.match(/^color\(srgb\s+([^)]+)\)$/);
  if (match) {
    const [channels, alpha] = match[1].split('/');
    const parts = channels.trim().split(/\s+/).map(Number);
    return [parts[0] * 255, parts[1] * 255, parts[2] * 255, alpha ? Number(alpha.trim()) : 1];
  }
  if (text === 'transparent') return [0, 0, 0, 0];
  throw new Error(`Unsupported computed colour: ${value}`);
}

/** Composite a (possibly translucent) colour over an opaque backdrop; returns sRGB [r,g,b]. */
export function overOpaque(color: string | number[], backdrop = [255, 255, 255]) {
  const parsed = Array.isArray(color) ? color : parseCssColor(color);
  const [r, g, b, alpha = 1] = parsed;
  const a = Number.isFinite(alpha) ? alpha : 1;
  return [r * a + backdrop[0] * (1 - a), g * a + backdrop[1] * (1 - a), b * a + backdrop[2] * (1 - a)];
}

function wcagLuminance(rgb: number[]) {
  const [r, g, b] = rgb;
  const linear = [r, g, b].map(value => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

export function contrastOn(foreground: string, backdropRgb: number[]) {
  const fg = overOpaque(foreground, backdropRgb);
  const bg = overOpaque(backdropRgb);
  const lf = wcagLuminance(fg);
  const lb = wcagLuminance(bg);
  return (Math.max(lf, lb) + 0.05) / (Math.min(lf, lb) + 0.05);
}

export function opaqueBackdrop(color: string) {
  return overOpaque(color);
}

export function hexToRgbString(hex: string) {
  const [r, g, b] = parseCssColor(hex.trim());
  return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
}

/** Last colour token of a computed box-shadow list (the focus ring is the outermost inset layer). */
export function matchesLastColour(shadow: string) {
  const colours = String(shadow).match(/rgba?\([^)]+\)|color\(srgb[^)]+\)/g);
  if (!colours || colours.length === 0) throw new Error(`No colour in box-shadow: ${shadow}`);
  return colours[colours.length - 1];
}

export async function applyThemeViaMenu(themeId: string) {
  await page.waitForSelector('#theme-tag');
  await page.locator('#theme-tag').click();
  await page.waitForSelector(`[data-theme-option="${themeId}"]`);
  await page.locator(`[data-theme-option="${themeId}"]`).click();
  await sleep(240);
  const applied = await page.evaluate(() => document.documentElement.dataset.theme);
  if (applied !== themeId) throw new Error(`Theme ${themeId} did not apply (got ${applied})`);
}
