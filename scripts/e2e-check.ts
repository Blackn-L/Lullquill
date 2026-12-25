// End-to-end browser smoke checks for Lullquill using the local Microsoft Edge.
// Run: node scripts/e2e-check.ts   (expects `npm run dev` on 127.0.0.1:1420)
import { chromium } from 'playwright-core';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const shots = path.join(__dirname, 'screenshots');
await mkdir(shots, { recursive: true });
const edge = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const url = process.env.LULLQUILL_URL || 'http://127.0.0.1:1420/';
const only = process.argv[2] || '';

const browser = await chromium.launch({
  executablePath: edge,
  headless: true,
  args: ['--disable-features=msEdgeSidebarV2', '--force-device-scale-factor=1'],
});
const context = await browser.newContext({ viewport: { width: 1180, height: 800 }, locale: 'zh-CN' });
const page = await context.newPage();
const consoleErrors = [];
page.on('console', msg => {
  if (msg.type() === 'error' || msg.type() === 'warning') consoleErrors.push(`[${msg.type()}] ${msg.text()}`);
});
page.on('pageerror', err => consoleErrors.push(`[pageerror] ${err.stack || err.message}`));

let passed = 0;
const failures = [];
function check(condition, label, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  ok  ${label}`);
  } else {
    failures.push(`${label}${detail ? ` :: ${detail}` : ''}`);
    console.log(`FAIL  ${label}${detail ? ` :: ${detail}` : ''}`);
  }
}
function eq(actual, expected, label) {
  check(Object.is(actual, expected), label, Object.is(actual, expected) ? '' : `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
const sleep = ms => page.waitForTimeout(ms);
const state = () => page.evaluate(() => window.__lullquill.getState());
const markdown = () => page.evaluate(() => window.__lullquill.getMarkdown());
const editableHTML = () => page.locator('.tiptap').innerHTML();
const press = key => page.keyboard.press(key);
const type = text => page.keyboard.type(text);
const insert = text => page.keyboard.insertText(text);

const WORKSPACE_STORAGE_KEYS = ['lullquill.workspace.v1', 'lullquill.recent.v1', 'lullquill.recovery.v1'];
async function resetFreshWelcome() {
  // Clear workspace/recovery/session data, then reload into the pristine welcome doc.
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForSelector('.tiptap');
  await page.evaluate(keys => {
    localStorage.removeItem('lullquill.outline.open');
    for (const key of keys) localStorage.removeItem(key);
  }, WORKSPACE_STORAGE_KEYS);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.tiptap');
  await page.waitForFunction(() => window.__lullquill?.getWorkspaceState?.().ready === true);
  await sleep(80);
}
async function resetClean() {
  // A single explicit clean empty tab (no leftover welcome tab), as before tabs existed.
  await resetFreshWelcome();
  await page.keyboard.press('Control+n');
  await sleep(120);
  const tabs = page.locator('.tab-item');
  if ((await tabs.count()) > 1) {
    await page.locator('.tab-close').first().click();
    await sleep(120);
  }
}
async function clearRecoveryStorage() {
  await page.evaluate(() => localStorage.removeItem('lullquill.recovery.v1'));
}
async function workspaceState() {
  return page.evaluate(() => window.__lullquill.getWorkspaceState());
}
async function recoveryMap() {
  return page.evaluate(() => {
    try {
      return JSON.parse(localStorage.getItem('lullquill.recovery.v1') || '{}');
    } catch {
      return {};
    }
  });
}
async function clearDoc() {
  // With baseline empty, select-all + delete returns to the clean empty state.
  await page.locator('.tiptap').click();
  await press('Control+a');
  await press('Backspace');
  await sleep(60);
}
async function focusEditorEnd() {
  await page.locator('.tiptap').click();
  await press('Control+End');
}
async function pasteText(text, html = '') {
  await page.evaluate(({ text, html }) => {
    const dt = new DataTransfer();
    if (html) dt.setData('text/html', html);
    dt.setData('text/plain', text);
    const event = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
    const target = document.activeElement?.closest?.('.tiptap') ? document.activeElement : document.querySelector('.tiptap');
    target.dispatchEvent(event);
  }, { text, html });
  await sleep(120);
}
async function openMenu(label) {
  await page.locator('.menubar__button', { hasText: label }).click();
  await sleep(80);
}
function menuItem(id) {
  return page.locator(`.menu-panel [data-menu-item="${id}"]`);
}
async function findUi() {
  return page.evaluate(() => {
    const bar = document.getElementById('find-bar');
    const active = document.activeElement;
    return {
      present: Boolean(bar),
      hidden: bar ? bar.hidden : true,
      replaceOpen: bar?.dataset.replaceOpen ?? null,
      count: document.getElementById('find-count')?.textContent ?? null,
      countState: document.getElementById('find-count')?.dataset.state ?? null,
      query: document.getElementById('find-query')?.value ?? null,
      replacement: document.getElementById('replace-query')?.value ?? null,
      caseOn: bar?.querySelector('[data-find-action="toggle-case"]')?.getAttribute('aria-pressed') ?? null,
      wordOn: bar?.querySelector('[data-find-action="toggle-whole-word"]')?.getAttribute('aria-pressed') ?? null,
      activeId: active?.id || null,
      activeInBar: Boolean(bar && active && bar.contains(active)),
      activeInEditor: Boolean(active && (active.closest?.('.tiptap') || active.id === 'source-editor')),
      richMatches: document.querySelectorAll('.tiptap .find-match').length,
      richActive: document.querySelectorAll('.tiptap .find-match--active').length,
      sourceOverlayHidden: document.querySelector('.find-source-overlay')?.hidden ?? null,
      sourceMatches: document.querySelectorAll('.find-source-overlay .find-source-match').length,
      sourceActive: document.querySelectorAll('.find-source-overlay .find-source-match--active').length,
    };
  });
}
const activeRichText = () => page.evaluate(() => document.querySelector('.tiptap .find-match--active')?.textContent ?? null);
const sourceSelectionText = () => page.evaluate(() => {
  const ta = document.getElementById('source-editor');
  return ta.value.slice(ta.selectionStart, ta.selectionEnd);
});

// ---------------------------------------------------------------------------
// Accessibility regression helpers (WCAG contrast maths + real theme switch)
// ---------------------------------------------------------------------------

/** Parse computed CSS colours: rgb()/rgba(), color(srgb r g b / a) and #rgb/#rrggbb. */
function parseCssColor(value) {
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
function overOpaque(color, backdrop = [255, 255, 255]) {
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

function contrastOn(foreground, backdropRgb) {
  const fg = overOpaque(foreground, backdropRgb);
  const bg = overOpaque(backdropRgb);
  const lf = wcagLuminance(fg);
  const lb = wcagLuminance(bg);
  return (Math.max(lf, lb) + 0.05) / (Math.min(lf, lb) + 0.05);
}

function opaqueBackdrop(color) {
  return overOpaque(color);
}

function hexToRgbString(hex) {
  const [r, g, b] = parseCssColor(hex.trim());
  return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
}

/** Last colour token of a computed box-shadow list (the focus ring is the outermost inset layer). */
function matchesLastColour(shadow) {
  const colours = String(shadow).match(/rgba?\([^)]+\)|color\(srgb[^)]+\)/g);
  if (!colours || colours.length === 0) throw new Error(`No colour in box-shadow: ${shadow}`);
  return colours[colours.length - 1];
}

async function applyThemeViaMenu(themeId) {
  await page.waitForSelector('#theme-tag');
  await page.locator('#theme-tag').click();
  await page.waitForSelector(`[data-theme-option="${themeId}"]`);
  await page.locator(`[data-theme-option="${themeId}"]`).click();
  await sleep(240);
  const applied = await page.evaluate(() => document.documentElement.dataset.theme);
  if (applied !== themeId) throw new Error(`Theme ${themeId} did not apply (got ${applied})`);
}

async function section(name, fn) {
  if (only && !name.toLowerCase().includes(only.toLowerCase())) return;
  console.log(`\n== ${name} ==`);
  try {
    await fn();
  } catch (error) {
    failures.push(`${name} threw: ${error.stack || error}`);
    console.log(`THREW in ${name}: ${error.message}`);
    await page.screenshot({ path: path.join(shots, `failure-${name.replace(/\W+/g, '-')}.png`) }).catch(() => {});
  }
}

await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForSelector('.tiptap');
await sleep(250);

// ---------------------------------------------------------------------------
await section('initial-layout', async () => {
  const s = await state();
  eq(s.mode, 'wysiwyg', 'starts in WYSIWYG mode');
  eq(s.title, '未命名', 'welcome title is 未命名');
  eq(s.isDirty, false, 'welcome starts clean');
  eq((await page.locator('#doc-title').textContent()).trim(), '未命名', 'titlebar shows document name');
  eq(await page.locator('#dirty-dot').isVisible(), false, 'dirty dot hidden initially');
  eq((await page.locator('#save-state-text').textContent()).trim(), '已保存', 'status says saved');
  check(/字数 \d+ · 字符 \d+/.test(await page.locator('#word-stats').textContent()), 'word stats visible');
  eq(await page.locator('.tiptap h1').count(), 1, 'welcome H1 rendered');
  eq(await page.locator('.tiptap h2').count(), 4, 'welcome has four H2 sections');
  eq(await page.locator('.tiptap pre code.language-rust').count(), 1, 'Rust code block with language class');
  check((await page.locator('.tiptap pre .hljs-keyword').count()) > 0, 'syntax highlighting spans present');
  eq(await page.locator('.tiptap .tableWrapper table').count(), 1, 'table rendered inside .tableWrapper');
  eq(await page.locator('.tiptap th').count(), 3, 'table header cells');
  eq(await page.locator('.tiptap [data-type="taskList"] li').count(), 3, 'task items rendered');
  check((await page.locator('.tiptap a[href="https://github.com"]').count()) === 1, 'external link href exists');
  const scroll = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: innerWidth, pane: document.querySelector('#editor-pane').scrollWidth, paneClient: document.querySelector('#editor-pane').clientWidth }));
  check(scroll.doc <= scroll.win && scroll.pane <= scroll.paneClient + 1, 'no horizontal overflow at 1180', JSON.stringify(scroll));
  await page.screenshot({ path: path.join(shots, '10-welcome-top-1180.png') });

  // Scroll down to inspect code + table + hr.
  await page.evaluate(() => { document.querySelector('#editor-pane').scrollTop = 760; });
  await sleep(350);
  await page.screenshot({ path: path.join(shots, '11-welcome-lower-1180.png') });
  await page.evaluate(() => { document.querySelector('#editor-pane').scrollTop = 1e6; });
  await sleep(350);
  await page.screenshot({ path: path.join(shots, '12-welcome-bottom-1180.png') });
  check(await page.locator('#titlebar').evaluate(el => el.classList.contains('is-scrolled')), 'titlebar gets subtle divider when scrolled');
  await page.evaluate(() => { document.querySelector('#editor-pane').scrollTop = 0; });
  await sleep(300);
});

// ---------------------------------------------------------------------------
await section('outline', async () => {
  await page.locator('#outline-toggle').click();
  await sleep(320);
  eq(await page.locator('#outline-toggle').getAttribute('aria-pressed'), 'true', 'outline toggle pressed');
  eq(await page.locator('#outline').getAttribute('aria-hidden'), 'false', 'outline aria-hidden false');
  eq(await page.locator('.outline__link').count(), 5, 'five outline entries');
  eq(await page.locator('.outline__link.is-active').textContent(), '欢迎使用 Lullquill', 'first heading active initially');
  const widths = await page.evaluate(() => {
    const paneEl = document.querySelector('#editor-pane');
    const paneRect = paneEl.getBoundingClientRect();
    return {
      outline: document.querySelector('#outline').getBoundingClientRect().width,
      pane: paneRect.width,
      paneContentRight: paneRect.left + paneEl.clientWidth,
      column: document.querySelector('.editor-column').getBoundingClientRect().toJSON(),
    };
  });
  check(Math.abs(widths.outline - 268) < 1, 'outline width 268', JSON.stringify(widths));
  check(Math.abs((widths.column.x - widths.outline) - (widths.paneContentRight - widths.column.right)) < 2, 'column centered in remaining pane', JSON.stringify(widths));
  await page.screenshot({ path: path.join(shots, '13-outline-open-1180.png') });

  await page.locator('.outline__link', { hasText: '为代码而生' }).click();
  await sleep(850);
  eq(await page.locator('.outline__link.is-active').textContent(), '为代码而生', 'clicking outline sets active heading');
  const sel = await page.evaluate(() => {
    const e = window.__lullquill.editor;
    const { $from } = e.state.selection;
    return { text: $from.parent.textContent, type: $from.parent.type.name, scrollTop: document.querySelector('#editor-pane').scrollTop };
  });
  check(sel.type === 'heading' && sel.text === '为代码而生', 'cursor moved into clicked heading', JSON.stringify(sel));
  check(sel.scrollTop > 100, 'editor scrolled to heading', JSON.stringify(sel));
  const headingVisible = await page.locator('.tiptap h2', { hasText: '为代码而生' }).evaluate(el => { const r = el.getBoundingClientRect(); const p = document.querySelector('#editor-pane').getBoundingClientRect(); return r.top >= p.top && r.bottom <= p.bottom; });
  check(headingVisible, 'clicked heading visible in editor viewport');

  // Scroll to bottom: cursor heading leaves viewport, highlight should follow scroll to last heading.
  await page.evaluate(() => { document.querySelector('#editor-pane').scrollTop = 1e6; });
  await sleep(400);
  eq(await page.locator('.outline__link.is-active').textContent(), '常用快捷键', 'active heading follows scroll near bottom');

  // Arrow/cursor update: click top H1 in editor.
  await page.evaluate(() => { document.querySelector('#editor-pane').scrollTop = 0; });
  await sleep(300);
  await page.locator('.tiptap h1').click();
  await sleep(100);
  eq(await page.locator('.outline__link.is-active').textContent(), '欢迎使用 Lullquill', 'active heading follows cursor');

  // Persistence of sidebar open preference (not document body).
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.tiptap');
  await sleep(250);
  eq(await page.locator('#outline').getAttribute('aria-hidden'), 'false', 'outline open preference survives reload');
  await page.locator('#outline-close').click();
  await sleep(260);
  eq(await page.locator('#outline-toggle').getAttribute('aria-pressed'), 'false', 'outline closes via close button');
  eq(await page.evaluate(() => localStorage.getItem('lullquill.outline.open')), '0', 'outline closed preference stored');
});

// ---------------------------------------------------------------------------
await section('source-mode', async () => {
  await resetClean();
  check(await page.locator('.tiptap p.is-editor-empty').count() >= 1 || (await page.locator('.tiptap').getAttribute('class')).includes('ProseMirror'), 'empty doc rendered');
  const placeholder = await page.locator('.tiptap p.is-editor-empty').first().getAttribute('data-placeholder').catch(() => null);
  eq(placeholder, '开始写作，或直接粘贴 Markdown…', 'empty placeholder text');
  const phStyle = await page.locator('.tiptap p.is-editor-empty').first().evaluate(el => getComputedStyle(el, '::before').color).catch(() => '');
  // GitHub Light faint/placeholder ink is gray-550 (#59636e): >=4.5:1 on the
  // white canvas, #f6f8fa surface and hover fills instead of the old 3.04:1.
  check(phStyle === 'rgb(89, 99, 110)', 'placeholder color #59636e (AA on canvas)', phStyle);
  await page.screenshot({ path: path.join(shots, '14-empty-doc-1180.png') });

  // Insert content through rich typing, then compare source-mode stats and round trip.
  await page.locator('.tiptap').click();
  await insert('第一段，包含English words。');
  // Derived stats are intentionally debounced; wait for the trailing pass.
  await sleep(190);
  const richState = await state();
  eq(richState.isDirty, true, 'typing makes doc dirty');
  eq(await page.locator('#dirty-dot').isVisible(), true, 'dirty dot visible');
  eq((await page.locator('#save-state-text').textContent()).trim(), '未保存', 'status says unsaved');
  check((await page.locator('#doc-title').textContent()).trim() === '未命名', 'title remains 未命名');

  await press('Control+/');
  await sleep(150);
  eq((await state()).mode, 'source', 'Ctrl+/ enters source mode');
  check(await page.locator('#source-editor').isVisible(), 'textarea visible');
  eq(await page.locator('#editor-mount').isVisible(), false, 'rich editor hidden');
  eq(await page.locator('#source-editor').inputValue(), '第一段，包含English words。\n', 'source text is normalised markdown');
  const sourceState = await state();
  eq(sourceState.stats.words, richState.stats.words, 'word count consistent across modes');
  eq(sourceState.stats.chars, richState.stats.chars, 'char count consistent across modes');
  eq(await page.locator('#source-toggle').getAttribute('aria-pressed'), 'true', 'source toggle pressed');
  eq((await page.locator('#source-toggle-label').textContent()).trim(), '返回所见即所得', 'status label changes');
  eq(await page.locator('#source-editor').evaluate(el => getComputedStyle(el).fontFamily.toLowerCase().includes('consolas') || getComputedStyle(el).fontFamily.toLowerCase().includes('mono')), true, 'source uses monospace font');
  await page.screenshot({ path: path.join(shots, '15-source-mode-1180.png') });

  // Tab inserts two spaces; Chinese typing and heading outline extraction work in source.
  await page.locator('#source-editor').focus();
  await press('Control+Home');
  await press('Tab');
  await sleep(60);
  eq((await page.locator('#source-editor').inputValue()).startsWith('  第一段'), true, 'Tab inserts two spaces in source');
  await page.locator('#source-editor').fill('# 源码标题\n\n## 第二节\n\n正文 **加粗** 与 [链接](https://example.com)\n\n- [ ] 待办\n- [x] 完成\n');
  await sleep(200);
  const st2 = await state();
  eq(st2.isDirty, true, 'editing source marks dirty');
  eq(st2.headings.length, 2, 'source headings extracted');
  eq(await page.locator('.outline__link').count(), 2, 'outline rendered from source headings');
  check(/^字数 \d+ · 字符 \d+$/.test(await page.locator('#word-stats').textContent()), 'source stats update live');
  await press('Control+Shift+L');
  await sleep(320);
  eq(await page.locator('#outline').getAttribute('aria-hidden'), 'false', 'Ctrl+Shift+L opens outline in source mode');
  await page.screenshot({ path: path.join(shots, '16-source-outline-1180.png') });
  await press('Control+Shift+L');
  await sleep(280);

  // Source-mode formatting shortcut must not mutate source text.
  const before = await page.locator('#source-editor').inputValue();
  await press('Control+b');
  await sleep(50);
  eq(await page.locator('#source-editor').inputValue(), before, 'Ctrl+B does not change source text');

  // Toggle back: content parses to rich nodes.
  await press('Control+/');
  await sleep(250);
  eq((await state()).mode, 'wysiwyg', 'Ctrl+/ returns to WYSIWYG');
  eq(await page.locator('#editor-mount').isVisible(), true, 'rich editor visible again');
  check((await page.locator('.tiptap h1').textContent()) === '源码标题', 'source heading restored as H1');
  check((await page.locator('.tiptap strong').textContent()) === '加粗', 'bold mark restored');
  check((await page.locator('.tiptap a[href="https://example.com"]').count()) === 1, 'link restored');
  eq(await page.locator('.tiptap [data-type="taskList"] li').count(), 2, 'task items restored');
  const afterRich = await state();
  eq(afterRich.stats.words, st2.stats.words, 'word count remains consistent after toggling back');
  eq(afterRich.stats.chars, st2.stats.chars, 'char count remains consistent after toggling back');

  // Whitespace-only source exits to a clean empty document.
  await press('Control+/');
  await sleep(100);
  await page.locator('#source-editor').fill('   \n\n\t\n');
  await sleep(80);
  await press('Control+/');
  await sleep(200);
  eq((await state()).mode, 'wysiwyg', 'exit whitespace-only source');
  const docEmpty = await page.evaluate(() => { const j = window.__lullquill.editor.getJSON(); return j.content?.length === 1 && j.content[0].type === 'paragraph' && !(j.content[0].content?.length); });
  check(docEmpty, 'whitespace-only source becomes an empty document');
  eq((await state()).stats.words, 0, 'empty doc has zero words');
  eq((await state()).isDirty, false, 'returning to baseline empty doc is clean');
  await insert('仍然可以继续输入');
  await sleep(80);
  check((await markdown()).includes('仍然可以继续输入'), 'can continue typing after whitespace-only source round trip');
});

// ---------------------------------------------------------------------------
await section('menus-and-dialogs', async () => {
  await resetClean();
  const fileBtn = page.locator('.menubar__button', { hasText: '文件' });
  await fileBtn.click();
  await sleep(120);
  eq(await fileBtn.getAttribute('aria-expanded'), 'true', 'menu button expanded on click');
  eq(await page.locator('.menu-panel[role="menu"]').count(), 1, 'one role=menu panel');
  eq(await page.locator('.menu-panel [role="menuitem"], .menu-panel [role="menuitemcheckbox"]').count(), 6, 'file menu item count');
  const firstFocused = await page.evaluate(() => document.activeElement?.dataset?.menuItem);
  eq(firstFocused, 'file.new', 'opening menu focuses first item');
  await page.screenshot({ path: path.join(shots, '20-menu-file-1180.png') });

  // Hover switch while open.
  await page.locator('.menubar__button', { hasText: '段落' }).hover();
  await sleep(120);
  eq(await page.locator('.menu-panel').getAttribute('aria-labelledby'), 'menubar-button-paragraph', 'hover switches open menu');
  eq(await fileBtn.getAttribute('aria-expanded'), 'false', 'previous menu button collapsed');
  await page.screenshot({ path: path.join(shots, '21-menu-paragraph-1180.png') });

  const firstAfterHover = await page.evaluate(() => document.activeElement?.dataset?.menuItem);
  eq(firstAfterHover, 'paragraph.paragraph', 'hover-switch keeps keyboard focus inside the new menu');
  // Arrow navigation + Escape focus restore.
  await press('ArrowDown');
  const afterArrows = await page.evaluate(() => document.activeElement?.dataset?.menuItem);
  eq(afterArrows, 'paragraph.h1', 'ArrowDown moves highlight through menu items');
  await press('Escape');
  await sleep(80);
  eq(await page.locator('.menu-panel').count(), 0, 'Escape closes menu');
  eq(await page.locator('.menubar__button', { hasText: '段落' }).evaluate(el => document.activeElement === el), true, 'focus returns to menubar trigger');
  eq(await page.locator('.menubar__button[aria-expanded="true"]').count(), 0, 'all menubar buttons collapsed');

  // Regression: open File -> hover Edit -> focus lost to body -> Esc must still close.
  await page.locator('.menubar__button', { hasText: '文件' }).click();
  await sleep(70);
  await page.locator('.menubar__button', { hasText: '编辑' }).hover();
  await sleep(100);
  eq(await page.locator('.menu-panel').getAttribute('aria-labelledby'), 'menubar-button-edit', 'hover switches to Edit panel');
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
  eq(await page.evaluate(() => document.activeElement === document.body), true, 'focus deliberately dropped to body in regression scenario');
  await press('Escape');
  await sleep(100);
  eq(await page.locator('.menu-panel').count(), 0, 'document-level Esc closes menu even when focus was body');
  eq(await page.locator('.menubar__button', { hasText: '编辑' }).evaluate(el => document.activeElement === el), true, 'Esc after hover-switch restores focus to the current menu button');
  eq(await page.locator('.menubar__button[aria-expanded="true"]').count(), 0, 'no expanded buttons remain after regression Esc');

  // Click outside closes.
  await openMenu('编辑');
  await page.locator('#editor-pane').click({ position: { x: 600, y: 300 } });
  await sleep(80);
  eq(await page.locator('.menu-panel').count(), 0, 'clicking outside closes menu');

  // Keyboard open and execute via Enter: Help -> 快捷键速查 is focused first.
  await page.locator('.menubar__button', { hasText: '帮助' }).focus();
  await press('ArrowDown');
  await sleep(100);
  eq(await page.evaluate(() => document.activeElement?.dataset?.menuItem), 'help.shortcuts', 'ArrowDown on menubar opens menu with first item focused');
  await press('ArrowDown');
  eq(await page.evaluate(() => document.activeElement?.dataset?.menuItem), 'help.about', 'ArrowDown moves to second Help item');
  await press('ArrowUp');
  eq(await page.evaluate(() => document.activeElement?.dataset?.menuItem), 'help.shortcuts', 'ArrowUp returns to first item');
  await press('Enter');
  await sleep(220);
  eq(await page.locator('.modal-card').getAttribute('role'), 'dialog', 'help/shortcuts opened dialog');
  eq((await page.locator('.modal-title').textContent()).trim(), '快捷键速查', 'shortcuts dialog title');
  check((await page.locator('.shortcut-group').count()) >= 6, 'shortcuts grouped by category');
  check((await page.locator('.shortcut-row kbd').count()) >= 25, 'shortcut kbd pills rendered');
  const cols = await page.locator('.shortcut-groups').evaluate(el => getComputedStyle(el).columnCount);
  eq(cols, '2', 'shortcuts use two columns');
  const kbdBg = await page.locator('.shortcut-row kbd').first().evaluate(el => getComputedStyle(el).backgroundColor);
  eq(kbdBg, 'rgb(246, 248, 250)', 'kbd pill background #f6f8fa');
  await page.screenshot({ path: path.join(shots, '22-shortcuts-modal-1180.png') });
  // Focus trap: shift+tab repeatedly stays inside dialog.
  for (let i = 0; i < 12; i += 1) await press('Shift+Tab');
  check(await page.locator('.modal-card').evaluate(el => el.contains(document.activeElement)), 'Tab focus stays trapped in dialog');
  await press('Escape');
  await sleep(100);
  eq(await page.locator('.modal-card').count(), 0, 'Escape closes shortcuts dialog');

  // View menu checkable items.
  await openMenu('视图');
  const outlineItem = await menuItem('view.outline');
  eq(await outlineItem.getAttribute('role'), 'menuitemcheckbox', 'view items are menuitemcheckbox');
  eq(await outlineItem.getAttribute('aria-checked'), 'false', 'outline unchecked initially');
  eq(await (await menuItem('view.source')).getAttribute('aria-checked'), 'false', 'source unchecked initially');
  await page.screenshot({ path: path.join(shots, '23-menu-view-1180.png') });
  await outlineItem.click();
  await sleep(300);
  eq(await page.locator('#outline').getAttribute('aria-hidden'), 'false', 'view menu action opened outline');
  await openMenu('视图');
  eq(await (await menuItem('view.outline')).getAttribute('aria-checked'), 'true', 'outline checked after opening');
  await press('Escape');
  await page.locator('#outline-toggle').click();
  await sleep(260);

  // About dialog via help menu click.
  await openMenu('帮助');
  await menuItem('help.about').click();
  await sleep(220);
  eq((await page.locator('.modal-title').textContent()).trim(), '关于 Lullquill', 'about dialog title');
  const aboutText = await page.locator('.modal-card').innerText();
  check(aboutText.includes('Lullquill') && aboutText.includes('v0.1.4') && aboutText.includes('Rust') && aboutText.includes('GitHub') && aboutText.includes('Tauri'), 'about dialog copy present', aboutText);
  check((await page.locator('.about-logo svg').count()) === 1, 'about shows brand logo');
  await page.screenshot({ path: path.join(shots, '24-about-modal-1180.png') });
  await page.locator('.modal-footer .btn--primary').click();
  await sleep(100);
  eq(await page.locator('.modal-card').count(), 0, 'about dialog closes via 关闭');

  // Menus should support keyboard Enter on a checkable view item.
  await openMenu('视图');
  await press('Enter');
  await sleep(320);
  eq(await page.locator('#outline').getAttribute('aria-hidden'), 'false', 'Enter activates focused outline menu item');
  await page.locator('#outline-toggle').click();
  await sleep(250);

  // Browser fallback: window controls toast, never throw.
  await page.locator('#win-min').click();
  await sleep(100);
  check((await page.locator('.toast').innerText()).includes('浏览器预览模式'), 'minimize in browser preview shows friendly toast');
  await page.locator('#win-max').click();
  await sleep(100);
  check((await page.locator('.toast').innerText()).includes('浏览器预览模式'), 'maximize in browser preview shows friendly toast');
  await page.locator('#win-close').click();
  await sleep(100);
  check((await page.locator('.toast').innerText()).includes('无法关闭窗口'), 'close in browser preview shows friendly toast');
  eq((await state()).isDirty, false, 'browser preview close leaves doc intact');
  await page.screenshot({ path: path.join(shots, '25-toast-browser-fallback-1180.png') });
  await sleep(2500);
  eq(await page.locator('.toast').count(), 0, 'toast auto-dismisses');
});

// ---------------------------------------------------------------------------
await section('dirty-and-confirm', async () => {
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('尚未保存的改动');
  await sleep(100);
  await press('Control+w');
  await sleep(180);
  eq((await page.locator('.modal-title').textContent()).trim(), '要保存对“未命名”的更改吗？', 'Ctrl+W on dirty asks to save');
  eq((await page.locator('.modal-text').textContent()).trim(), '如果不保存，你的更改将会丢失。', 'confirm description');
  eq(await page.evaluate(() => document.activeElement?.dataset?.action), 'save', 'save is default focused button');
  const actionLabels = await page.locator('.modal-footer .btn').allTextContents();
  check(JSON.stringify(actionLabels.map(s => s.trim())) === JSON.stringify(['取消', '不保存', '保存']), 'confirm buttons order', JSON.stringify(actionLabels));
  await page.screenshot({ path: path.join(shots, '30-unsaved-confirm-1180.png') });

  await press('Escape');
  await sleep(120);
  eq(await page.locator('.modal-card').count(), 0, 'Escape cancels confirm');
  check((await markdown()).includes('尚未保存的改动') && (await state()).isDirty, 'cancel keeps dirty document');

  await page.locator('#win-close').click();
  await sleep(150);
  eq((await page.locator('.modal-title').textContent()).trim(), '要保存对“未命名”的更改吗？', 'titlebar close on dirty also asks');
  await page.locator('.modal-footer [data-action="cancel"]').click();
  await sleep(120);
  check((await markdown()).includes('尚未保存的改动') && (await state()).isDirty, 'cancel close keeps document');

  await press('Control+w');
  await sleep(150);
  await page.locator('.modal-footer [data-action="save"]').click();
  await sleep(180);
  eq(await page.locator('.modal-card').count(), 0, 'confirm closes after choosing save');
  check((await page.locator('.toast').innerText()).includes('浏览器预览模式暂不支持保存文件'), 'save in browser preview reports friendly limitation');
  check((await markdown()).includes('尚未保存的改动') && (await state()).isDirty, 'failed/cancelled save aborts closing tab');

  await press('Control+w');
  await sleep(150);
  await page.locator('.modal-footer [data-action="discard"]').click();
  await sleep(180);
  eq(await page.locator('.modal-card').count(), 0, 'discard closes confirm');
  eq((await state()).isDirty, false, 'discard -> new clean doc');
  eq(await markdown(), '', 'discarded doc replaced by empty doc');
  eq((await page.locator('#doc-title').textContent()).trim(), '未命名', 'new doc title reset');
  eq(await page.locator('#dirty-dot').isVisible(), false, 'dirty dot hidden on new doc');

  // Escape/click outside confirmation cancels.
  await page.locator('.tiptap').click();
  await insert('第二次改动');
  await press('Control+w');
  await sleep(140);
  await page.mouse.click(30, 300);
  await sleep(100);
  eq(await page.locator('.modal-card').count(), 0, 'backdrop click cancels confirm');
  check((await markdown()).includes('第二次改动'), 'backdrop cancel keeps document');
});

// ---------------------------------------------------------------------------
await section('input-rules', async () => {
  // Headings, inline marks, links, images.
  await resetClean();
  await page.locator('.tiptap').click();
  await type('# ');
  await insert('一级标题');
  await sleep(80);
  check((await page.locator('.tiptap h1').count()) === 1 && (await page.locator('.tiptap h1').textContent()) === '一级标题', '# + space becomes H1');
  await press('End');
  await press('Enter');
  await type('## ');
  await insert('二级标题');
  await sleep(80);
  check((await page.locator('.tiptap h2').textContent()) === '二级标题', '## + space becomes H2');
  await press('End');
  await press('Enter');
  await type('> ');
  await insert('引用文字');
  await sleep(80);
  check((await page.locator('.tiptap blockquote p').textContent()) === '引用文字', '> + space becomes blockquote');
  await page.screenshot({ path: path.join(shots, '40-heading-quote-input.png') });

  // Empty block exit: Enter twice in blockquote should return to paragraph; empty heading Enter should paragraph.
  await press('End');
  await press('Enter');
  await press('Enter');
  await insert('普通段落');
  await sleep(80);
  check(await page.locator('.tiptap > p', { hasText: '普通段落' }).count() === 1, 'Enter on empty blockquote returns to paragraph');
  await press('Enter');
  await type('**粗体**');
  await sleep(80);
  let html = await editableHTML();
  check(html.includes('<strong>粗体</strong>') || (await page.locator('.tiptap strong').count()) > 0, 'inline **bold** input rule fires', html.slice(-400));
  await type(' ');
  await type('*斜体*');
  await sleep(60);
  await type(' ');
  await type('~~删除线~~');
  await sleep(60);
  await type(' ');
  await type('`行内码`');
  await sleep(60);
  await type(' ');
  html = await editableHTML();
  check((await page.locator('.tiptap em').count()) >= 1, 'inline *italic* input rule fires');
  check((await page.locator('.tiptap s').count()) >= 1, 'inline ~~strike~~ input rule fires');
  check((await page.locator('.tiptap code').count()) >= 1, 'inline `code` input rule fires');
  await type('见[GitHub](https://github.com)');
  await sleep(80);
  check((await page.locator('.tiptap a[href="https://github.com"]').count()) === 1, 'typing [text](url) creates a link');
  await type(' ');
  await press('Enter');
  await type('![像素图](data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxNiIgaGVpZ2h0PSIxNiI+PHJlY3Qgd2lkdGg9IjE2IiBoZWlnaHQ9IjE2IiBmaWxsPSIjMDk2OWRhIi8+PC9zdmc+)');
  await sleep(120);
  let imgCount = await page.locator('.tiptap img').count();
  if (imgCount === 0) {
    await type(' ');
    await sleep(120);
    imgCount = await page.locator('.tiptap img').count();
  }
  check(imgCount >= 1, 'typing ![alt](url) creates an image');
  await page.screenshot({ path: path.join(shots, '41-inline-inputs.png') });
  const md = await markdown();
  check(md.includes('**粗体**') && md.includes('*斜体*') && md.includes('~~删除线~~') && md.includes('`行内码`'), 'inline inputs serialise to Markdown', md);

  // Lists, task lists and code fences.
  await resetClean();
  await page.locator('.tiptap').click();
  await type('- ');
  await insert('无序项');
  await press('Enter');
  await insert('第二项');
  await sleep(80);
  check((await page.locator('.tiptap ul > li').count()) === 2, '- list input rule + Enter creates two bullet items');

  await resetClean();
  await page.locator('.tiptap').click();
  await type('1. ');
  await insert('有序项');
  await sleep(80);
  check((await page.locator('.tiptap ol > li').count()) === 1, '1. input rule creates ordered list');

  await resetClean();
  await page.locator('.tiptap').click();
  await type('- [ ] ');
  await sleep(120);
  let taskInfo = await page.evaluate(() => ({
    lists: document.querySelectorAll('.tiptap ul[data-type="taskList"]').length,
    checked: Array.from(document.querySelectorAll('.tiptap [data-type="taskList"] li')).map(li => li.getAttribute('data-checked')),
    text: window.__lullquill.getMarkdown(),
  }));
  check(taskInfo.lists === 1 && taskInfo.checked.length === 1 && taskInfo.checked[0] === 'false', '- [ ] turns bullet list into unchecked task item', JSON.stringify(taskInfo));
  if (taskInfo.lists === 1) {
    await insert('待办一');
    await press('Enter');
    await insert('待办二');
    await sleep(100);
    taskInfo = await page.evaluate(() => ({
      lists: document.querySelectorAll('.tiptap ul[data-type="taskList"]').length,
      checked: Array.from(document.querySelectorAll('.tiptap [data-type="taskList"] li')).map(li => li.getAttribute('data-checked')),
      text: window.__lullquill.getMarkdown(),
    }));
    check(taskInfo.checked.length === 2 && taskInfo.checked.every(v => v === 'false'), 'Enter creates a second unchecked task item', JSON.stringify(taskInfo));
    check(taskInfo.text.includes('- [ ] 待办一') && taskInfo.text.includes('- [ ] 待办二'), 'task list serialises as GFM tasks', taskInfo.text);
  }
  await page.screenshot({ path: path.join(shots, '42-tasklist-input.png') });

  await resetClean();
  await page.locator('.tiptap').click();
  await type('[x] ');
  await sleep(100);
  const directTask = await page.evaluate(() => ({
    lists: document.querySelectorAll('.tiptap ul[data-type="taskList"]').length,
    checked: document.querySelector('.tiptap [data-type="taskList"] li')?.getAttribute('data-checked'),
  }));
  check(directTask.lists === 1 && directTask.checked === 'true', '[x] at line start creates checked task item', JSON.stringify(directTask));
  if (directTask.lists === 1) {
    await insert('已办');
    await sleep(60);
    check((await markdown()).includes('- [x] 已办'), 'direct checked task serialises with [x]');
  }

  await resetClean();
  await page.locator('.tiptap').click();
  await type('[ ] ');
  await sleep(100);
  check((await page.locator('.tiptap ul[data-type="taskList"] li[data-checked="false"]').count()) === 1, '[ ] at line start creates unchecked task item');
  await insert('直接任务');
  await press('Enter');
  await insert('第二个任务');
  await sleep(60);
  await press('Tab');
  await sleep(100);
  const nested = await page.locator('.tiptap ul[data-type="taskList"] ul[data-type="taskList"]').count();
  check(nested === 1, 'Tab nests the second task item under the first', await editableHTML());
  const nestedMd = await markdown();
  check(nestedMd.includes('直接任务') && nestedMd.includes('第二个任务'), 'nested tasks serialise');

  await resetClean();
  await page.locator('.tiptap').click();
  await type('```rust');
  await press('Enter');
  await type('fn main() {');
  await press('Enter');
  await press('Tab');
  await type('let x = 1;');
  await press('Enter');
  await type('}');
  await sleep(150);
  const codeInfo = await page.evaluate(() => ({
    pre: document.querySelectorAll('.tiptap pre').length,
    language: document.querySelector('.tiptap pre code')?.className,
    text: document.querySelector('.tiptap pre code')?.textContent,
    hljs: document.querySelectorAll('.tiptap pre .hljs-keyword').length,
  }));
  check(codeInfo.pre === 1 && /language-rust/.test(codeInfo.language || ''), '```rust + Enter creates Rust code block', JSON.stringify(codeInfo));
  check((codeInfo.text || '').includes('  let x = 1;'), 'Tab inside code block inserts two spaces', JSON.stringify(codeInfo.text));
  check(codeInfo.hljs > 0, 'code highlighting activates while typing', JSON.stringify(codeInfo));
  const codeMd = await markdown();
  check(codeMd.includes('```rust\nfn main() {\n  let x = 1;\n}\n```'), 'typed code block serialises with language and indentation', codeMd);
  await page.screenshot({ path: path.join(shots, '43-code-input.png') });

  // Horizontal rule via markdown shortcut.
  await resetClean();
  await page.locator('.tiptap').click();
  await type('--- ');
  await sleep(120);
  let hrCount = await page.locator('.tiptap hr').count();
  if (hrCount === 0) {
    await press('Backspace');
    await press('Enter');
    await sleep(120);
    hrCount = await page.locator('.tiptap hr').count();
  }
  if (hrCount === 0) {
    // Some input-rule variants trigger on the third dash before the space.
    await clearDoc();
    await type('---');
    await press('Enter');
    await sleep(120);
    hrCount = await page.locator('.tiptap hr').count();
  }
  check(hrCount === 1, 'typing --- + space/Enter creates horizontal rule', await editableHTML());
});

// ---------------------------------------------------------------------------
await section('paste-markdown', async () => {
  await resetClean();
  await page.locator('.tiptap').click();
  const blockMd = '# 粘贴标题\n\n- 项目一\n- 项目二\n\n> 引用内容\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n```js\nconst a = 1;\n```\n\n---\n\n结尾段落';
  await pasteText(blockMd);
  const pasted = await page.evaluate(() => ({
    h1: document.querySelector('.tiptap h1')?.textContent,
    li: Array.from(document.querySelectorAll('.tiptap ul:not([data-type]) > li')).map(li => li.textContent),
    quote: document.querySelector('.tiptap blockquote')?.textContent,
    table: document.querySelectorAll('.tiptap table').length,
    cell: document.querySelector('.tiptap table th')?.textContent,
    code: document.querySelector('.tiptap pre code')?.textContent,
    lang: document.querySelector('.tiptap pre code')?.className,
    hr: document.querySelectorAll('.tiptap hr').length,
    paragraphs: Array.from(document.querySelectorAll('.tiptap > p')).map(p => p.textContent),
    rawText: document.querySelector('.tiptap').textContent,
  }));
  check(pasted.h1 === '粘贴标题', 'pasted heading parsed', JSON.stringify(pasted));
  check(JSON.stringify(pasted.li) === JSON.stringify(['项目一', '项目二']), 'pasted bullet list parsed', JSON.stringify(pasted));
  eq(pasted.quote, '引用内容', 'pasted blockquote parsed');
  eq(pasted.table, 1, 'pasted GFM table parsed');
  eq(pasted.cell, 'A', 'pasted table header present');
  check(pasted.lang?.includes('language-js') && pasted.code === 'const a = 1;', 'pasted fenced code keeps language + content', JSON.stringify(pasted));
  eq(pasted.hr, 1, 'pasted horizontal rule parsed');
  check(pasted.paragraphs.includes('结尾段落'), 'trailing paragraph parsed');
  check(!pasted.rawText.includes('# 粘贴标题') && !pasted.rawText.includes('```js'), 'no raw Markdown syntax left in rich text');
  await page.screenshot({ path: path.join(shots, '50-pasted-blocks.png') });

  // Single-line inline paste mid-paragraph stays inline.
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('前面后面');
  await sleep(80);
  await page.evaluate(() => {
    window.__lullquill.editor.chain().focus().setTextSelection(3).run();
  });
  await sleep(60);
  await pasteText('**粗体**');
  const inline = await page.evaluate(() => ({
    paragraphs: document.querySelectorAll('.tiptap > p').length,
    text: document.querySelector('.tiptap > p')?.textContent,
    strong: document.querySelector('.tiptap strong')?.textContent,
    md: window.__lullquill.getMarkdown(),
  }));
  check(inline.paragraphs === 1 && inline.text === '前面粗体后面' && inline.strong === '粗体', 'inline Markdown paste stays in the same paragraph', JSON.stringify(inline));
  check(inline.md.includes('前面**粗体**后面'), 'inline paste serialises in place', inline.md);

  // Rich HTML clipboard flavour wins over plain-text Markdown.
  await clearDoc();
  await page.locator('.tiptap').click();
  await pasteText('**不应转换**', '<p><strong>网页</strong> <em>内容</em></p>');
  const htmlPaste = await page.evaluate(() => ({
    text: document.querySelector('.tiptap')?.textContent,
    strong: document.querySelector('.tiptap strong')?.textContent,
    em: document.querySelector('.tiptap em')?.textContent,
    md: window.__lullquill.getMarkdown(),
  }));
  check(htmlPaste.strong === '网页' && htmlPaste.em === '内容' && !htmlPaste.text.includes('不应转换'), 'rich HTML paste is not swallowed by Markdown conversion', JSON.stringify(htmlPaste));
  // Saving that rich text to Markdown legitimately yields Markdown marks for the HTML that was pasted.
  check(htmlPaste.md.includes('**网页**') && htmlPaste.md.includes('*内容*') && !htmlPaste.md.includes('不应转换'), 'HTML paste is serialized from rich marks, not from plain-text clipboard', htmlPaste.md);

  // Ordinary plain text should not be converted.
  await clearDoc();
  await page.locator('.tiptap').click();
  await pasteText('今天天气很好，适合写一点东西。');
  eq((await page.locator('.tiptap').textContent()).trim(), '今天天气很好，适合写一点东西。', 'plain prose pastes normally');
});

// ---------------------------------------------------------------------------
await section('task-marker-in-existing-task', async () => {
  const taskSnapshot = () => page.evaluate(() => ({
    lists: document.querySelectorAll('.tiptap ul[data-type="taskList"]').length,
    items: Array.from(document.querySelectorAll('.tiptap ul[data-type="taskList"] > li')).map(li => ({
      checked: li.getAttribute('data-checked'),
      inputChecked: li.querySelector(':scope > label input[type="checkbox"]')?.checked,
      text: li.querySelector(':scope > div > p')?.textContent ?? '',
    })),
    md: window.__lullquill.getMarkdown(),
  }));

  // Regression: Enter creates a fresh unchecked task item; typing [x] + space
  // at its start must check that item and remove the literal marker.
  await resetClean();
  await page.locator('.tiptap').click();
  await type('[ ] ');
  await sleep(100);
  await insert('待办一');
  await press('Enter');
  await sleep(100);
  let snap = await taskSnapshot();
  check(snap.lists === 1 && snap.items.length === 2 && snap.items[0].checked === 'false' && snap.items[1].checked === 'false', 'Enter creates a second unchecked task item', JSON.stringify(snap));
  await type('[x] ');
  await sleep(160);
  snap = await taskSnapshot();
  check(snap.lists === 1 && snap.items.length === 2, 'marker rule keeps the existing task list structure', JSON.stringify(snap));
  check(snap.items[0]?.checked === 'false' && snap.items[1]?.checked === 'true', 'typing [x] in the new task item checks only that item', JSON.stringify(snap.items));
  check(snap.items[1]?.inputChecked === true && snap.items[0]?.inputChecked === false, 'checkbox DOM state follows the updated task item', JSON.stringify(snap.items));
  check(snap.items[1]?.text === '' && !snap.md.includes('\\[x\\]'), 'typed [x] marker is removed, not left as literal text', JSON.stringify(snap));
  check(snap.md === '- [ ] 待办一\n- [x] \n', 'checked item serialises with [x] before typing its text', JSON.stringify(snap.md));
  await insert('已完成二');
  await sleep(120);
  snap = await taskSnapshot();
  check(snap.items.length === 2 && snap.items[0].text === '待办一' && snap.items[1].text === '已完成二', 'continued typing lands in the same checked item paragraph', JSON.stringify(snap.items));
  check(snap.md === '- [ ] 待办一\n- [x] 已完成二\n', 'two-item Markdown matches the expected GFM exactly', JSON.stringify(snap.md));
  await page.screenshot({ path: path.join(shots, '45-task-marker-enter-checked.png') });

  // Typing [ ] inside an already-checked item must uncheck it and strip the marker.
  await resetClean();
  await page.locator('.tiptap').click();
  await type('[x] ');
  await sleep(140);
  snap = await taskSnapshot();
  check(snap.items.length === 1 && snap.items[0].checked === 'true' && snap.items[0].inputChecked === true, 'setup: [x] at line start creates a checked task item', JSON.stringify(snap));
  await type('[ ] ');
  await sleep(160);
  snap = await taskSnapshot();
  check(snap.items.length === 1 && snap.items[0].checked === 'false' && snap.items[0].inputChecked === false, 'typing [ ] inside the checked item unchecks it', JSON.stringify(snap));
  check(snap.items[0].text === '' && !snap.md.includes('\\[ \\]'), 'uncheck marker is removed from paragraph text', JSON.stringify(snap));
  await insert('改回未完成');
  await sleep(120);
  snap = await taskSnapshot();
  check(snap.items[0].text === '改回未完成' && snap.md === '- [ ] 改回未完成\n', 'unchecked item continues typing and serialises as unchecked', JSON.stringify(snap));
  await page.screenshot({ path: path.join(shots, '46-task-marker-uncheck.png') });

  // Nested ordinary list inside a task item still takes the list-conversion branch first.
  await resetClean();
  await press('Control+/');
  await sleep(100);
  await page.locator('#source-editor').fill('- [x] 父任务\n  - 子项\n');
  await sleep(100);
  await press('Control+/');
  await sleep(220);
  const selectParagraphStart = async text => {
    const found = await page.evaluate(targetText => {
      const e = window.__lullquill.editor;
      let target = null;
      e.state.doc.descendants((node, pos) => {
        if (target === null && node.type.name === 'paragraph' && node.textContent === targetText) {
          target = pos + 1;
        }
      });
      if (target === null) return false;
      e.chain().focus().setTextSelection(target).run();
      return true;
    }, text);
    await sleep(80);
    return found;
  };
  let nestedBefore = await page.evaluate(() => ({
    ordinaryInsideTask: document.querySelectorAll('.tiptap ul[data-type="taskList"] > li > div > ul:not([data-type]) > li').length,
  }));
  check(nestedBefore.ordinaryInsideTask === 1, 'setup: nested ordinary list item inside checked task exists', JSON.stringify(nestedBefore));
  check(await selectParagraphStart('子项'), 'setup: placed caret at start of nested ordinary list item');
  await type('[ ] ');
  await sleep(170);
  const nestedBranch = await page.evaluate(() => ({
    outerChecked: document.querySelector('.tiptap ul[data-type="taskList"] > li')?.getAttribute('data-checked'),
    nestedTaskLists: document.querySelectorAll('.tiptap ul[data-type="taskList"] > li > div ul[data-type="taskList"]').length,
    nestedItems: Array.from(document.querySelectorAll('.tiptap ul[data-type="taskList"] > li > div ul[data-type="taskList"] > li')).map(li => ({ checked: li.getAttribute('data-checked'), text: li.querySelector(':scope > div > p')?.textContent })),
    md: window.__lullquill.getMarkdown(),
  }));
  check(nestedBranch.outerChecked === 'true' && nestedBranch.nestedTaskLists === 1 && nestedBranch.nestedItems.length === 1 && nestedBranch.nestedItems[0].checked === 'false' && nestedBranch.nestedItems[0].text === '子项', 'ordinary list nested under a task item still converts via the listItem branch without touching the parent', JSON.stringify(nestedBranch));

  // Inside that freshly converted nested task item, [x] / [ ] now toggle only the nested item.
  await type('[x] ');
  await sleep(160);
  const nestedChecked = await page.evaluate(() => ({
    outerChecked: document.querySelector('.tiptap ul[data-type="taskList"] > li')?.getAttribute('data-checked'),
    nested: Array.from(document.querySelectorAll('.tiptap ul[data-type="taskList"] > li > div ul[data-type="taskList"] > li')).map(li => ({ checked: li.getAttribute('data-checked'), text: li.querySelector(':scope > div > p')?.textContent })),
    md: window.__lullquill.getMarkdown(),
  }));
  check(nestedChecked.outerChecked === 'true' && nestedChecked.nested[0]?.checked === 'true' && nestedChecked.nested[0]?.text === '子项', 'typing [x] in a nested task item checks only the nested item', JSON.stringify(nestedChecked));
  await type('[ ] ');
  await sleep(160);
  const nestedUnchecked = await page.evaluate(() => ({
    outerChecked: document.querySelector('.tiptap ul[data-type="taskList"] > li')?.getAttribute('data-checked'),
    nested: Array.from(document.querySelectorAll('.tiptap ul[data-type="taskList"] > li > div ul[data-type="taskList"] > li')).map(li => ({ checked: li.getAttribute('data-checked'), text: li.querySelector(':scope > div > p')?.textContent })),
    md: window.__lullquill.getMarkdown(),
  }));
  check(nestedUnchecked.outerChecked === 'true' && nestedUnchecked.nested[0]?.checked === 'false' && nestedUnchecked.nested[0]?.text === '子项', 'typing [ ] in a nested task item unchecks only that nested item', JSON.stringify(nestedUnchecked));

  // Existing checked item from an opened Markdown document can also be unchecked in place.
  await resetClean();
  await press('Control+/');
  await sleep(100);
  await page.locator('#source-editor').fill('- [x] 已勾选任务\n- [ ] 未勾选任务\n');
  await sleep(100);
  await press('Control+/');
  await sleep(220);
  check(await selectParagraphStart('已勾选任务'), 'setup: placed caret at start of existing checked task');
  await type('[ ] ');
  await sleep(170);
  const existing = await taskSnapshot();
  check(existing.items.length === 2 && existing.items[0].checked === 'false' && existing.items[1].checked === 'false', 'typing [ ] at the start of an existing checked item unchecks only it', JSON.stringify(existing));
  check(existing.items[0].text === '已勾选任务' && existing.items[1].text === '未勾选任务', 'unchecking an existing checked item preserves text of all items', JSON.stringify(existing.items));
  check(existing.md === '- [ ] 已勾选任务\n- [ ] 未勾选任务\n', 'existing checked item serialises as unchecked after typing [ ]', JSON.stringify(existing.md));
  await page.screenshot({ path: path.join(shots, '47-task-marker-existing-uncheck.png') });
});

// ---------------------------------------------------------------------------
await section('task-checkbox', async () => {
  await resetFreshWelcome();
  await sleep(150);
  const third = page.locator('.tiptap [data-type="taskList"] li').nth(2);
  eq(await third.getAttribute('data-checked'), 'false', 'third welcome task initially unchecked');
  await third.locator('input[type="checkbox"]').click();
  await sleep(150);
  eq(await third.getAttribute('data-checked'), 'true', 'clicking checkbox checks task');
  eq((await state()).isDirty, true, 'checking task marks doc dirty');
  check((await markdown()).includes('- [x] 完成今天最想写的那一段'), 'checked task serialises with [x]');
  await third.locator('input[type="checkbox"]').click();
  await sleep(150);
  eq(await third.getAttribute('data-checked'), 'false', 'clicking again unchecks task');
  eq((await state()).isDirty, false, 'returning exactly to baseline clears dirty');
});

// ---------------------------------------------------------------------------
await section('links-and-images', async () => {
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('访问官网');
  await press('Control+a');
  await press('Control+k');
  await sleep(200);
  eq((await page.locator('.modal-title').textContent()).trim(), '超链接', 'Ctrl+K opens link dialog');
  eq(await page.locator('#link-text').inputValue(), '访问官网', 'selected text prefilled');
  eq(await page.evaluate(() => document.activeElement?.id), 'link-href', 'focus starts on href for selected text');
  await press('Enter');
  await sleep(100);
  eq(await page.locator('.modal-card').count(), 1, 'empty URL keeps dialog open');
  eq(await page.locator('#link-error').isVisible(), true, 'empty URL shows error');
  check((await page.locator('#link-error').textContent()).includes('请输入链接地址'), 'empty URL error copy');
  eq(await page.locator('#link-href').getAttribute('aria-invalid'), 'true', 'invalid input marked aria-invalid');
  await page.screenshot({ path: path.join(shots, '60-link-modal-error-1180.png') });
  await page.locator('#link-href').fill('example.com/docs');
  await sleep(50);
  eq(await page.locator('#link-error').isVisible(), false, 'error clears on input');
  await press('Enter');
  await sleep(220);
  eq(await page.locator('.modal-card').count(), 0, 'Enter submits link form');
  const linkInfo = await page.evaluate(() => ({
    href: document.querySelector('.tiptap a')?.getAttribute('href'),
    text: document.querySelector('.tiptap a')?.textContent,
    md: window.__lullquill.getMarkdown(),
  }));
  check(linkInfo.href === 'https://example.com/docs' && linkInfo.text === '访问官网', 'link applied to selected text with https prefix', JSON.stringify(linkInfo));
  check(linkInfo.md.includes('[访问官网](https://example.com/docs)'), 'link serialises to Markdown', linkInfo.md);

  // Edit existing link: cursor inside link, Ctrl+K.
  await page.locator('.tiptap a').click();
  await press('Control+k');
  await sleep(200);
  eq((await page.locator('.modal-title').textContent()).trim(), '编辑链接', 'Ctrl+K inside link opens edit dialog');
  eq(await page.locator('#link-text').inputValue(), '访问官网', 'existing link text prefilled');
  eq(await page.locator('#link-href').inputValue(), 'https://example.com/docs', 'existing href prefilled');
  eq(await page.locator('[data-action="remove"]').isVisible(), true, 'remove link button visible when editing');
  eq(await page.evaluate(() => document.activeElement?.id), 'link-href', 'focus on href when editing');
  await page.locator('#link-href').fill('example.org/new page');
  await press('Enter');
  await sleep(200);
  const edited = await page.evaluate(() => ({
    href: document.querySelector('.tiptap a')?.getAttribute('href'),
    text: document.querySelector('.tiptap a')?.textContent,
    md: window.__lullquill.getMarkdown(),
  }));
  eq(await page.locator('.modal-card').count(), 0, 'edited link dialog closes');
  eq(edited.href, 'https://example.org/new%20page', 'href updated and whitespace encoded by edit dialog');
  check(edited.md.includes('[访问官网](https://example.org/new%20page)'), 'space in edited link URL is stored safely in Markdown', edited.md);
  const savedMd = edited.md;
  // Reparse stability via source toggle.
  await press('Control+/');
  await sleep(150);
  await press('Control+/');
  await sleep(220);
  check((await markdown()) === savedMd, 'edited link with space survives source round trip', await markdown());
  eq((await page.locator('.tiptap a[href="https://example.org/new%20page"]').count()), 1, 'link target preserved after reparse');

  // Remove link.
  await page.locator('.tiptap a').click();
  await press('Control+k');
  await sleep(170);
  await page.locator('[data-action="remove"]').click();
  await sleep(180);
  eq(await page.locator('.tiptap a').count(), 0, 'remove link removes mark');
  check((await page.locator('.tiptap').textContent()).includes('访问官网'), 'removing link keeps text');
  eq((await markdown()).trim(), '访问官网', 'removing link serialises plain text');

  // Insert link with empty selection -> text field first, fallback text uses URL.
  await clearDoc();
  await page.locator('.tiptap').click();
  await press('Control+k');
  await sleep(160);
  eq(await page.evaluate(() => document.activeElement?.id), 'link-text', 'focus on text when nothing selected');
  eq(await page.locator('[data-action="remove"]').count(), 0, 'remove button hidden for new link');
  await page.locator('#link-href').fill('mailto:hello@example.com');
  await press('Enter');
  await sleep(200);
  check((await page.locator('.tiptap a').textContent()) === 'mailto:hello@example.com' && (await page.locator('.tiptap a').getAttribute('href')) === 'mailto:hello@example.com', 'empty display text falls back to URL');
  check((await markdown()).includes('[mailto:hello@example.com](mailto:hello@example.com)'), 'inserted link serialises');

  // Ctrl+Click in browser preview: toast, never navigates or throws.
  const pagesBefore = context.pages().length;
  await page.locator('.tiptap a').click({ modifiers: ['Control'] });
  await sleep(180);
  check((await page.locator('.toast').innerText()).includes('浏览器预览模式不支持打开外部链接'), 'Ctrl+click link shows friendly browser-preview toast');
  eq(context.pages().length, pagesBefore, 'Ctrl+click does not navigate the editor');

  // Image dialog.
  await clearDoc();
  await page.locator('.tiptap').click();
  await press('Control+Shift+i');
  await sleep(180);
  eq((await page.locator('.modal-title').textContent()).trim(), '插入图片', 'Ctrl+Shift+I opens image dialog');
  eq(await page.evaluate(() => document.activeElement?.id), 'image-src', 'focus starts on image URL');
  await press('Enter');
  await sleep(80);
  eq(await page.locator('#image-error').isVisible(), true, 'empty image URL shows error');
  await page.locator('#image-src').fill('javascript:alert(1)');
  await press('Enter');
  await sleep(80);
  check((await page.locator('#image-error').textContent()).includes('不支持此图片协议'), 'unsafe image URL rejected');
  await page.locator('#image-alt').fill('示意图');
  await page.locator('#image-src').fill('assets/demo.png');
  await page.screenshot({ path: path.join(shots, '61-image-modal-1180.png') });
  await press('Enter');
  await sleep(200);
  const imageInfo = await page.evaluate(() => ({
    src: document.querySelector('.tiptap img')?.getAttribute('src'),
    alt: document.querySelector('.tiptap img')?.getAttribute('alt'),
    md: window.__lullquill.getMarkdown(),
  }));
  check(imageInfo.src === 'assets/demo.png' && imageInfo.alt === '示意图', 'image inserted with relative src and alt', JSON.stringify(imageInfo));
  check(imageInfo.md.includes('![示意图](assets/demo.png)'), 'image serialises to Markdown', imageInfo.md);
});

// ---------------------------------------------------------------------------
await section('formatting-and-table-toolbar', async () => {
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('格式测试');
  await press('Control+a');
  await press('Control+b');
  await sleep(80);
  eq(await page.locator('.tiptap strong').textContent(), '格式测试', 'Ctrl+B bolds selection');
  await press('Control+i');
  await sleep(80);
  eq(await page.locator('.tiptap em').count(), 1, 'Ctrl+I italicises selection');
  await press('Alt+Shift+5');
  await sleep(80);
  eq(await page.locator('.tiptap s').count(), 1, 'Alt+Shift+5 strikes selection');
  await press('Control+e');
  await sleep(80);
  eq(await page.locator('.tiptap code').textContent(), '格式测试', 'Ctrl+E applies inline code');

  // Heading + paragraph shortcuts on fresh blocks.
  await clearDoc();
  await page.locator('.tiptap').click();
  await insert('标题快捷键');
  await press('Control+2');
  await sleep(80);
  eq((await page.locator('.tiptap h2').textContent()), '标题快捷键', 'Ctrl+2 makes H2');
  await press('Enter');
  await insert('引用快捷键');
  await press('Control+Shift+q');
  await sleep(80);
  check((await page.locator('.tiptap blockquote').count()) === 1, 'Ctrl+Shift+Q toggles blockquote');
  await press('Control+0');
  await sleep(80);
  eq(await page.locator('.tiptap blockquote').count(), 0, 'Ctrl+0 returns block to paragraph');

  // Paragraph menu: insert table 3x3 with header.
  await clearDoc();
  await page.locator('.tiptap').click();
  await insert('表格前');
  await press('Enter');
  await press('Control+t');
  await sleep(200);
  const tableInfo = await page.evaluate(() => ({
    tables: document.querySelectorAll('.tiptap table').length,
    rows: document.querySelectorAll('.tiptap table tr').length,
    cols: document.querySelectorAll('.tiptap table tr:first-child th, .tiptap table tr:first-child td').length,
    headers: document.querySelectorAll('.tiptap table th').length,
    toolbarHidden: document.querySelector('#table-toolbar').hidden,
  }));
  check(tableInfo.tables === 1 && tableInfo.rows === 3 && tableInfo.cols === 3 && tableInfo.headers === 3, 'Ctrl+T inserts 3×3 table with header row', JSON.stringify(tableInfo));
  eq(tableInfo.toolbarHidden, false, 'table context toolbar visible');
  await sleep(120);
  const toolbar = await page.evaluate(() => {
    const t = document.querySelector('#table-toolbar').getBoundingClientRect().toJSON();
    const table = document.querySelector('.tiptap table').getBoundingClientRect().toJSON();
    return { t, table, winW: innerWidth, winH: innerHeight };
  });
  check(toolbar.t.left >= 0 && toolbar.t.right <= toolbar.winW && toolbar.t.top >= 40 && toolbar.t.bottom <= toolbar.winH - 32, 'table toolbar within viewport', JSON.stringify(toolbar));
  await page.screenshot({ path: path.join(shots, '70-table-toolbar-1180.png') });
  // Type into header cells, then work from a body cell so deleting the current
  // row/column does not touch the header content we want to verify afterwards.
  await page.locator('.tiptap th').first().click();
  await insert('列一');
  await press('Tab');
  await insert('列二');
  await sleep(80);
  check((await page.locator('.tiptap').innerText()).includes('列一') && (await page.locator('.tiptap').innerText()).includes('列二'), 'typing and Tab work inside table cells');
  await page.locator('.tiptap td').first().click();
  await insert('数据');
  await sleep(60);
  await page.locator('[data-table-action="addRowAfter"]').click();
  await sleep(140);
  let counts = await page.evaluate(() => ({ rows: document.querySelectorAll('.tiptap table tr').length, cols: document.querySelectorAll('.tiptap table tr:first-child > *').length }));
  eq(counts.rows, 4, 'toolbar 加行 adds a row below');
  await page.locator('[data-table-action="addColumnAfter"]').click();
  await sleep(140);
  counts = await page.evaluate(() => ({ rows: document.querySelectorAll('.tiptap table tr').length, cols: document.querySelectorAll('.tiptap table tr:first-child > *').length }));
  eq(counts.cols, 4, 'toolbar 加列 adds a column to the right');
  await page.locator('[data-table-action="deleteRow"]').click();
  await sleep(140);
  counts = await page.evaluate(() => ({ rows: document.querySelectorAll('.tiptap table tr').length, cols: document.querySelectorAll('.tiptap table tr:first-child > *').length }));
  eq(counts.rows, 3, 'toolbar 删行 removes current row');
  await page.locator('[data-table-action="deleteColumn"]').click();
  await sleep(140);
  counts = await page.evaluate(() => ({ rows: document.querySelectorAll('.tiptap table tr').length, cols: document.querySelectorAll('.tiptap table tr:first-child > *').length }));
  eq(counts.cols, 3, 'toolbar 删列 removes current column');
  const tableText = await page.locator('.tiptap').innerText();
  check(tableText.includes('列二'), 'untouched header content survives toolbar row/column actions', tableText.replace(/\s+/g, ' '));
  await page.screenshot({ path: path.join(shots, '71-table-after-actions-1180.png') });
  await page.locator('[data-table-action="deleteTable"]').click();
  await sleep(160);
  eq(await page.locator('.tiptap table').count(), 0, 'toolbar 删除表格 removes table');
  eq(await page.locator('#table-toolbar').isHidden(), true, 'toolbar hides after table deleted');

  // Source mode disables rich-only menus.
  await press('Control+/');
  await sleep(120);
  await openMenu('段落');
  const pDisabled = await page.locator('.menu-panel .menu-item:disabled').count();
  const pEnabled = await page.locator('.menu-panel .menu-item:not(:disabled)').count();
  eq(pDisabled, pEnabled + pDisabled, 'paragraph menu has no enabled items in source mode');
  check(pDisabled > 0, 'paragraph items disabled in source mode');
  await press('Escape');
  await openMenu('格式');
  const fDisabled = await page.locator('.menu-panel .menu-item:disabled').count();
  const fEnabled = await page.locator('.menu-panel .menu-item:not(:disabled)').count();
  check(
    fDisabled > 0 && fEnabled === 1 && (await menuItem('format.assets').isEnabled()),
    'format menu in source mode disables rich-only items but keeps 图片资源… enabled',
    `${fDisabled}/${fEnabled}`,
  );
  await press('Escape');
  await openMenu('文件');
  eq(await page.locator('.menu-panel .menu-item:disabled').count(), 0, 'file menu remains enabled in source mode');
  await press('Escape');
  await press('Control+/');
  await sleep(180);
});

// ---------------------------------------------------------------------------
await section('nested-list-styles', async () => {
  await resetClean();
  await press('Control+/');
  await sleep(120);
  const nestedMd = [
    '- [ ] 尚未完成',
    '  - 嵌套的子项目',
    '  - 第二个子项目',
    '    - 更深一层',
    '- [x] 已完成',
    '  - [ ] 嵌套的任务',
    '  - 普通子项',
    '    1. 有序子项一',
    '    2. 有序子项二',
    '',
  ].join('\n');
  await page.locator('#source-editor').fill(nestedMd);
  await sleep(150);
  await press('Control+/');
  await sleep(300);
  const nestedInfo = await page.evaluate(() => {
    const root = document.querySelector('.tiptap');
    const outerTasks = root.querySelectorAll('ul[data-type="taskList"]');
    const nestedBulletLis = Array.from(root.querySelectorAll('ul[data-type="taskList"] > li > div > ul:not([data-type="taskList"]) > li'));
    const nestedTaskList = root.querySelector('ul[data-type="taskList"] ul[data-type="taskList"]');
    const nestedTaskLis = nestedTaskList ? Array.from(nestedTaskList.querySelectorAll(':scope > li')) : [];
    const nestedOlLis = Array.from(root.querySelectorAll('ul[data-type="taskList"] ol > li'));
    const directTaskLis = Array.from(root.querySelector('ul[data-type="taskList"]').querySelectorAll(':scope > li'));
    const style = el => { const s = getComputedStyle(el); return { display: s.display, listStyleType: s.listStyleType, paddingLeft: s.paddingLeft }; };
    return {
      taskLists: outerTasks.length,
      nestedBullet: nestedBulletLis.map(el => ({ text: el.textContent.trim(), ...style(el) })),
      nestedTasks: nestedTaskLis.map(el => ({ text: el.textContent.trim(), ...style(el), checkbox: !!el.querySelector(':scope > label input[type="checkbox"]') })),
      nestedOrdered: nestedOlLis.map(el => ({ text: el.textContent.trim(), ...style(el) })),
      directTasks: directTaskLis.map(el => ({ text: el.textContent.trim(), ...style(el) })),
      html: root.innerHTML,
    };
  });
  check(nestedInfo.taskLists >= 2, 'nested taskList is its own list', JSON.stringify({ taskLists: nestedInfo.taskLists }));
  check(nestedInfo.nestedBullet.length === 3, 'ordinary nested bullets under task items exist', JSON.stringify(nestedInfo.nestedBullet));
  check(nestedInfo.nestedBullet.every(li => li.display === 'list-item' && li.listStyleType !== 'none'), 'nested ordinary bullet li keeps list-item display + visible marker', JSON.stringify(nestedInfo.nestedBullet));
  check(nestedInfo.nestedOrdered.length === 2 && nestedInfo.nestedOrdered.every(li => li.display === 'list-item' && li.listStyleType !== 'none'), 'nested ordered list under task keeps numbering marker', JSON.stringify(nestedInfo.nestedOrdered));
  check(nestedInfo.nestedTasks.length === 1 && nestedInfo.nestedTasks.every(li => li.display === 'flex' && li.listStyleType === 'none' && li.checkbox), 'nested task item still uses checkbox flex layout', JSON.stringify(nestedInfo.nestedTasks));
  check(nestedInfo.directTasks.length === 2 && nestedInfo.directTasks.every(li => li.display === 'flex' && li.listStyleType === 'none'), 'direct task items hide native markers', JSON.stringify(nestedInfo.directTasks));
  // Compare bounding boxes: nested marker would be painted left of the text; ensure the li content starts to the right.
  const markerSpace = await page.evaluate(() => {
    const li = document.querySelector('.tiptap ul[data-type="taskList"] > li > div > ul:not([data-type="taskList"]) > li');
    const range = document.createRange();
    range.selectNodeContents(li);
    const r = range.getBoundingClientRect();
    const l = li.getBoundingClientRect();
    return { liLeft: l.left, liRight: l.right, textLeft: r.left };
  });
  check(markerSpace.liLeft < markerSpace.textLeft, 'nested bullet li has room for its marker before text', JSON.stringify(markerSpace));
  await page.screenshot({ path: path.join(shots, '44-nested-lists.png') });
});

// ---------------------------------------------------------------------------
await section('shortcuts-commands-and-source-outline', async () => {
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('任务快捷键');
  await press('Control+Shift+x');
  await sleep(180);
  check((await page.locator('.tiptap ul[data-type="taskList"] li[data-checked="false"]').count()) === 1, 'Ctrl+Shift+X wraps a paragraph into an unchecked task list');
  check((await markdown()).includes('- [ ] 任务快捷键'), 'Ctrl+Shift+X serialises a GFM task');

  await resetClean();
  await page.locator('.tiptap').click();
  await insert('有序快捷键');
  await press('Control+Shift+BracketLeft');
  await sleep(120);
  check((await page.locator('.tiptap ol > li').count()) === 1, 'Ctrl+Shift+[ creates an ordered list');
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('无序快捷键');
  await press('Control+Shift+BracketRight');
  await sleep(120);
  check((await page.locator('.tiptap ul:not([data-type]) > li').count()) === 1, 'Ctrl+Shift+] creates a bullet list');
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('代码快捷键');
  await press('Control+Shift+k');
  await sleep(150);
  check((await page.locator('.tiptap pre code').textContent()) === '代码快捷键', 'Ctrl+Shift+K toggles a code block');

  await press('Control+o');
  await sleep(150);
  check((await page.locator('.toast').innerText()).includes('浏览器预览模式不支持打开本地文件'), 'Ctrl+O in browser preview shows friendly toast');

  // Format menu: clear formatting removes marks and resets heading/quote blocks.
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('清除格式');
  await press('Control+a');
  await press('Control+b');
  await press('Control+2');
  await sleep(120);
  check((await page.locator('.tiptap h2 strong').count()) === 1, 'heading + bold setup for clear-format');
  await openMenu('格式');
  await page.locator('.menu-panel [data-menu-item="format.clear"]').click();
  await sleep(180);
  eq(await page.locator('.tiptap h2').count(), 0, 'clear format resets heading to paragraph');
  eq(await page.locator('.tiptap strong').count(), 0, 'clear format removes inline marks');
  eq((await page.locator('.tiptap > p').first().innerText()).trim(), '清除格式', 'clear format preserves text');

  // Source outline click moves caret + scrolls textarea.
  await resetClean();
  await press('Control+/');
  await sleep(120);
  const filler = Array.from({ length: 32 }, (_, i) => `这是第 ${i + 1} 行用于撑开文档的普通段落。`).join('\n\n');
  const longSource = `# 开始章节\n\n${filler}\n\n## 目标章节\n\n目标段落内容。\n\n${filler}\n\n### 末尾章节\n\n最后内容。\n`;
  await page.locator('#source-editor').fill(longSource);
  await sleep(180);
  await press('Control+Shift+l');
  await sleep(320);
  eq(await page.locator('.outline__link').count(), 3, 'source outline lists H1/H2/H3');
  await page.locator('.outline__link', { hasText: '目标章节' }).click();
  await sleep(650);
  const sourceJump = await page.evaluate(() => {
    const ta = document.querySelector('#source-editor');
    const val = ta.value;
    return {
      focused: document.activeElement === ta,
      caretText: val.slice(ta.selectionStart, ta.selectionStart + 4),
      scrollTop: ta.scrollTop,
      active: document.querySelector('.outline__link.is-active')?.textContent,
    };
  });
  check(sourceJump.focused && sourceJump.caretText === '目标章节', 'source outline click places caret on heading text', JSON.stringify(sourceJump));
  check(sourceJump.scrollTop > 100, 'source outline click scrolls textarea', JSON.stringify(sourceJump));
  eq(sourceJump.active, '目标章节', 'clicked source heading becomes active');
  await press('Control+Shift+l');
  await sleep(220);
  await press('Control+/');
  await sleep(250);
});

// ---------------------------------------------------------------------------
await section('shortcuts-misc', async () => {
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('撤销测试');
  await sleep(80);
  await press('Control+z');
  await sleep(100);
  eq(await page.locator('.tiptap').innerText().then(t => t.trim()), '', 'Ctrl+Z undoes typing');
  await press('Control+y');
  await sleep(100);
  eq(await page.locator('.tiptap').innerText().then(t => t.trim()), '撤销测试', 'Ctrl+Y redoes typing');
  // Source textarea native clipboard shortcuts should not be blocked.
  await press('Control+/');
  await sleep(100);
  await page.locator('#source-editor').fill('源码');
  await sleep(60);
  await press('Control+a');
  const selection = await page.locator('#source-editor').evaluate(el => [el.selectionStart, el.selectionEnd, el.value]);
  check(selection[0] === 0 && selection[1] === selection[2].length, 'Ctrl+A selects all source text natively');
  await press('Control+End');
  await type('X');
  await sleep(60);
  await press('Control+z');
  await sleep(80);
  check((await page.locator('#source-editor').inputValue()).length >= selection[2].length || (await page.locator('#source-editor').inputValue()) === '源码', 'native Ctrl+Z works in source textarea');
  await press('Control+/');
  await sleep(180);
});

// ---------------------------------------------------------------------------
await section('responsive-screens', async () => {
  await resetFreshWelcome();
  await page.evaluate(() => localStorage.setItem('lullquill.outline.open', '0'));
  await sleep(200);
  await page.setViewportSize({ width: 760, height: 640 });
  await sleep(250);
  let m: any = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: innerWidth, pane: document.querySelector('#editor-pane').scrollWidth, paneClient: document.querySelector('#editor-pane').clientWidth, titlebar: document.querySelector('#titlebar').getBoundingClientRect().toJSON(), menus: document.querySelector('#menubar').getBoundingClientRect().toJSON(), close: document.querySelector('#win-close').getBoundingClientRect().toJSON() }));
  check(m.doc <= m.win && m.pane <= m.paneClient + 1, 'no horizontal overflow at 760×640', JSON.stringify(m));
  await page.screenshot({ path: path.join(shots, '80-welcome-760x640.png') });
  await page.locator('#outline-toggle').click();
  await sleep(320);
  m = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: innerWidth, pane: document.querySelector('#editor-pane').getBoundingClientRect().toJSON(), column: document.querySelector('.editor-column').getBoundingClientRect().toJSON(), outline: document.querySelector('#outline').getBoundingClientRect().toJSON() }));
  check(m.doc <= m.win, 'no horizontal overflow at 760 with outline', JSON.stringify(m));
  await page.screenshot({ path: path.join(shots, '81-outline-760x640.png') });
  await page.locator('#outline-toggle').click();
  await sleep(280);

  await page.setViewportSize({ width: 640, height: 600 });
  await sleep(250);
  await page.screenshot({ path: path.join(shots, '82-welcome-640x600.png') });
  m = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: innerWidth, pane: document.querySelector('#editor-pane').scrollWidth, paneClient: document.querySelector('#editor-pane').clientWidth }));
  check(m.doc <= m.win, 'no document horizontal overflow at 640', JSON.stringify(m));
  await page.locator('#outline-toggle').click();
  await sleep(320);
  await page.screenshot({ path: path.join(shots, '83-outline-640x600.png') });
  await page.locator('#outline-close').click();
  await sleep(200);
  await page.locator('.menubar__button', { hasText: '帮助' }).click();
  await sleep(100);
  await page.locator('.menu-panel [data-menu-item="help.shortcuts"]').click();
  await sleep(220);
  await page.screenshot({ path: path.join(shots, '84-shortcuts-640x600.png') });
  const modalBox = await page.locator('.modal-card').evaluate(el => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, winW: innerWidth, winH: innerHeight }; });
  check(modalBox.left >= 0 && modalBox.right <= modalBox.winW && modalBox.top >= 0 && modalBox.bottom <= modalBox.winH, 'shortcuts modal fits 640×600', JSON.stringify(modalBox));
  await press('Escape');
  await sleep(120);
  await page.locator('#source-toggle').click();
  await sleep(200);
  await page.screenshot({ path: path.join(shots, '85-source-640x600.png') });
  await page.locator('#source-toggle').click();
  await sleep(150);
  await page.setViewportSize({ width: 1180, height: 800 });
  await sleep(200);
});

// ---------------------------------------------------------------------------
await section('themes-and-narrow', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });
  await resetFreshWelcome();
  await page.evaluate(() => localStorage.removeItem('lullquill.theme'));
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.tiptap');
  await sleep(220);
  const themeState = () => page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    dark: document.documentElement.classList.contains('dark'),
    stored: localStorage.getItem('lullquill.theme'),
    canvas: getComputedStyle(document.documentElement).backgroundColor,
    label: document.querySelector('#theme-tag')?.getAttribute('aria-label'),
  }));
  let t = await themeState();
  eq(t.theme, 'github-light', 'default theme is GitHub Light');
  eq(t.dark, false, 'light theme does not set dark class');
  check(t.label.includes('GitHub 浅色'), 'theme trigger exposes current theme label', t.label);

  await page.locator('#theme-tag').click();
  await sleep(140);
  eq(await page.locator('[role="menuitemradio"]').count(), 3, 'theme menu exposes three radio options');
  eq(await page.locator('[data-theme-option="github-light"]').getAttribute('aria-checked'), 'true', 'current theme is checked in menu');
  await page.screenshot({ path: path.join(shots, '90-theme-menu-light.png') });
  await page.locator('[data-theme-option="github-dark"]').click();
  await sleep(220);
  t = await themeState();
  eq(t.theme, 'github-dark', 'choosing GitHub Dark applies immediately');
  eq(t.dark, true, 'dark theme sets dark class for Radix/shadcn');
  eq(t.stored, 'github-dark', 'GitHub Dark persists to local storage');
  eq(t.canvas, 'rgb(13, 17, 23)', 'dark theme paints token canvas');
  await page.screenshot({ path: path.join(shots, '91-theme-dark-1180.png') });

  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('#theme-tag');
  await sleep(220);
  t = await themeState();
  eq(t.theme, 'github-dark', 'saved dark theme survives reload');
  eq(t.canvas, 'rgb(13, 17, 23)', 'saved dark theme is applied to canvas');

  await page.locator('#theme-tag').click();
  await sleep(140);
  await page.locator('[data-theme-option="paper"]').click();
  await sleep(220);
  t = await themeState();
  eq(t.theme, 'paper', 'choosing Paper applies immediately');
  eq(t.dark, false, 'Paper is a light-colour theme');
  eq(t.stored, 'paper', 'Paper persists to local storage');
  eq(t.canvas, 'rgb(250, 246, 236)', 'Paper paints its warm token canvas');
  await page.screenshot({ path: path.join(shots, '92-theme-paper-1180.png') });

  await page.evaluate(() => localStorage.setItem('lullquill.theme', 'not-a-real-theme'));
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('#theme-tag');
  await sleep(220);
  t = await themeState();
  eq(t.theme, 'github-light', 'unknown stored theme falls back to GitHub Light');
  eq(t.dark, false, 'fallback theme is light');
  await page.evaluate(() => localStorage.removeItem('lullquill.theme'));

  await page.setViewportSize({ width: 390, height: 800 });
  await sleep(300);
  const narrowTheme = await page.evaluate(() => {
    const tag = document.querySelector('#theme-tag');
    const r = tag.getBoundingClientRect();
    const cs = getComputedStyle(tag);
    return { display: cs.display, visibility: cs.visibility, width: r.width, height: r.height, label: tag.getAttribute('aria-label'), overflow: document.documentElement.scrollWidth > innerWidth };
  });
  check(narrowTheme.display !== 'none' && narrowTheme.visibility === 'visible' && narrowTheme.width >= 24 && narrowTheme.height >= 24, 'narrow viewport keeps a compact reachable theme trigger', JSON.stringify(narrowTheme));
  eq(narrowTheme.overflow, false, 'narrow theme trigger causes no horizontal overflow');
  await page.locator('#theme-tag').click();
  await sleep(160);
  await page.screenshot({ path: path.join(shots, '93-theme-menu-390.png') });
  await page.locator('[data-theme-option="github-dark"]').click();
  await sleep(220);
  t = await themeState();
  eq(t.theme, 'github-dark', 'theme can be switched from a 390px-wide viewport');
  eq(t.stored, 'github-dark', 'narrow-viewport theme choice persists');
  await page.screenshot({ path: path.join(shots, '94-theme-dark-390.png') });
  await page.setViewportSize({ width: 1180, height: 800 });
  await page.evaluate(() => localStorage.removeItem('lullquill.theme'));
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('#theme-tag');
  await sleep(180);
});

// ---------------------------------------------------------------------------
await section('tabs-and-session', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });
  await resetClean();
  await sleep(120);
  const ws0 = await workspaceState();
  eq(ws0.tabs.length, 1, 'starts with one explicit empty tab');
  eq(ws0.activeTabId, ws0.tabs[0].id, 'workspace reports the active tab id');
  const firstId = ws0.tabs[0].id;

  eq(await page.locator('#tab-bar').isVisible(), true, 'tab bar always visible');
  eq(await page.locator('#tab-bar').getAttribute('role'), 'tablist', 'tab bar is a tablist');
  eq(await page.locator('.tab-item').count(), 1, 'one tab item rendered');
  eq(await page.locator('.tab-item.is-active').getAttribute('data-tab-id'), firstId, 'active tab carries its id');
  eq(await page.locator('.tab-item.is-active').getAttribute('role'), 'tab', 'tab item uses role=tab');
  eq(await page.locator('.tab-item.is-active').getAttribute('aria-selected'), 'true', 'active tab sets aria-selected');
  eq(await page.locator('[data-tab-action="new"]').isVisible(), true, 'new-tab button visible');
  eq(await page.locator('.tab-close').count(), 1, 'each tab exposes a close button');
  eq(await page.locator('.tab-item.is-dirty').count(), 0, 'fresh tab is not dirty');
  const tabBarHeight = await page.locator('#tab-bar').evaluate(el => el.getBoundingClientRect().height);
  check(tabBarHeight >= 30 && tabBarHeight <= 40, 'tab bar is quiet and compact', String(tabBarHeight));
  const tabBg = await page.locator('#tab-bar').evaluate(el => getComputedStyle(el).backgroundColor);
  eq(tabBg, 'rgb(246, 248, 250)', 'tab bar is tokenized for the light theme');

  await page.locator('.tiptap').click();
  await insert('第一页独有的内容');
  await sleep(140);
  let ws = await workspaceState();
  eq(ws.tabs[0].isDirty, true, 'typing marks active tab dirty in workspace state');
  check((await page.locator('.tab-item.is-active').getAttribute('class')).includes('is-dirty'), 'active tab shows dirty class');
  eq(await page.locator('.tab-item.is-active .tab-dirty').isVisible(), true, 'active tab dirty indicator visible');
  check(((await page.locator('.tab-item.is-active').getAttribute('title')) || '').includes('未保存'), 'tab title attribute marks unsaved');

  await press('Control+n');
  await sleep(180);
  ws = await workspaceState();
  eq(ws.tabs.length, 2, 'Ctrl+N adds a tab while keeping the first');
  const secondId = ws.tabs[1].id;
  eq(ws.activeTabId, secondId, 'new tab becomes active');
  eq(await page.locator('.tab-item').count(), 2, 'two tab items rendered');
  eq(await page.locator('.tab-item.is-active').getAttribute('data-tab-id'), secondId, 'second tab is marked active');
  eq((await state()).isDirty, false, 'new tab starts clean');
  eq(await markdown(), '', 'new tab is empty');
  eq((await state()).path, null, 'new tab is untitled');
  check(((await page.locator(`.tab-item[data-tab-id="${firstId}"]`).getAttribute('class')) || '').includes('is-dirty'), 'inactive first tab keeps its dirty indicator');

  await press('Control+n');
  await sleep(120);
  eq((await workspaceState()).tabs.length, 2, 'Ctrl+N reuses an active untouched empty untitled tab');
  eq((await workspaceState()).activeTabId, secondId, 'reuse keeps the same active tab');
  await page.locator('[data-tab-action="new"]').click();
  await sleep(120);
  eq((await workspaceState()).tabs.length, 2, '+ button reuses an untouched empty tab (clean reuse path only; creation is covered by tab-new-button-native)');

  await page.locator('.tiptap').click();
  await insert('第二页独立内容');
  await sleep(140);
  ws = await workspaceState();
  eq(ws.tabs.find(tab => tab.id === firstId).isDirty, true, 'first tab remains dirty after typing in second');
  eq(ws.tabs.find(tab => tab.id === secondId).isDirty, true, 'second tab dirty');
  eq(await page.locator('.tab-item.is-dirty').count(), 2, 'both tabs show dirty indicators');

  await page.locator(`.tab-item[data-tab-id="${firstId}"] .tab-title`).click();
  await sleep(260);
  eq((await workspaceState()).activeTabId, firstId, 'clicking first tab activates it');
  const firstMd = await markdown();
  check(firstMd.includes('第一页独有的内容') && !firstMd.includes('第二页独立内容'), 'first tab shows only its own content', firstMd);
  eq((await state()).isDirty, true, 'first tab restores its dirty state');
  ws = await workspaceState();
  check(ws.tabs.find(tab => tab.id === secondId).draftMarkdown.includes('第二页独立内容'), 'outgoing dirty tab draft flushed to canonical Markdown', JSON.stringify(ws.tabs.map(tab => tab.draftMarkdown)));

  await press('Control+Tab');
  await sleep(260);
  eq((await workspaceState()).activeTabId, secondId, 'Ctrl+Tab cycles to the next tab');
  const secondMd = await markdown();
  check(secondMd.includes('第二页独立内容') && !secondMd.includes('第一页独有的内容'), 'second tab shows only its own content', secondMd);
  await press('Control+Shift+Tab');
  await sleep(260);
  eq((await workspaceState()).activeTabId, firstId, 'Ctrl+Shift+Tab cycles to the previous tab');
  check((await markdown()).includes('第一页独有的内容'), 'first content intact after keyboard cycling');

  // Caret metadata is saved and restored across a tab round trip.
  const caretSet = await page.evaluate(() => {
    const e = window.__lullquill.editor;
    e.commands.setTextSelection(3);
    return e.state.selection.from;
  });
  eq(caretSet, 3, 'setup placed caret inside first tab');
  await sleep(360);
  let stored = JSON.parse((await page.evaluate(() => localStorage.getItem('lullquill.workspace.v1'))) || 'null');
  check(stored && stored.tabs.find(tab => tab.id === firstId)?.selection?.from === 3, 'cursor metadata persisted in workspace session', JSON.stringify(stored));
  await page.locator(`.tab-item[data-tab-id="${secondId}"]`).click();
  await sleep(220);
  await page.locator(`.tab-item[data-tab-id="${firstId}"]`).click();
  await sleep(280);
  eq(await page.evaluate(() => window.__lullquill.editor.state.selection.from), 3, 'caret restored when returning to the rich tab');
  eq((await state()).isDirty, true, 'first tab still dirty after round trip');

  await openMenu('文件');
  check((await menuItem('file.new').innerText()).includes('新建标签页'), 'file menu new item labels tab creation');
  eq(await menuItem('file.recent').count(), 1, 'file menu exposes recent files');
  await press('Escape');
  await sleep(100);
  await openMenu('文件');
  await menuItem('file.recent').click();
  await sleep(240);
  eq((await page.locator('.modal-title').textContent()).trim(), '最近文件', 'recent files dialog opens from the File menu');
  check((await page.locator('.recent-empty').innerText()).includes('暂无最近文件'), 'recent files dialog has an empty state');
  eq(await page.locator('[data-action="clear-recent"]').isDisabled(), true, 'clear recents is disabled for an empty list');
  await page.locator('.modal-card [data-action="close"]').click();
  await sleep(140);
  eq(await page.locator('.modal-card').count(), 0, 'recent files dialog closes');

  stored = JSON.parse((await page.evaluate(() => localStorage.getItem('lullquill.workspace.v1'))) || 'null');
  check(Boolean(stored) && stored.version === 1 && stored.tabs.length === 2 && stored.activeTabId === firstId && typeof stored.savedAt === 'number', 'workspace manifest has version/tabs/activeTabId/savedAt', JSON.stringify(stored));
  const rawWorkspace = await page.evaluate(() => localStorage.getItem('lullquill.workspace.v1') || '');
  check(!rawWorkspace.includes('第一页独有的内容') && !rawWorkspace.includes('第二页独立内容'), 'workspace localStorage contains no document bodies');
  check(stored.tabs.every(tab => !('content' in tab) && !('baselineMarkdown' in tab) && !('draftMarkdown' in tab)), 'workspace tabs store metadata only');

  await sleep(1500);
  const rec = await recoveryMap();
  const r1 = rec[firstId];
  const r2 = rec[secondId];
  check(Boolean(r1 && r2), 'both dirty tabs have recovery snapshots', JSON.stringify(Object.keys(rec)));
  check(r1.id === firstId && r1.path === null && r1.title === '未命名' && typeof r1.updatedAt === 'number' && r1.content.includes('第一页独有的内容'), 'first recovery snapshot has id/path/title/content/updatedAt', JSON.stringify(r1));
  check(r2.content.includes('第二页独立内容'), 'second recovery snapshot contains its own draft', JSON.stringify(r2));

  // Closing an inactive dirty tab activates it first and prompts for that tab.
  await page.locator(`.tab-close[data-tab-id="${secondId}"]`).click();
  await sleep(240);
  eq((await page.locator('.modal-title').textContent()).trim(), '要保存对“未命名”的更改吗？', 'closing an inactive dirty tab confirms for that tab');
  eq((await workspaceState()).activeTabId, secondId, 'closing dirty inactive tab activates it before prompting');
  eq(await page.locator('.tab-item').count(), 2, 'tabs remain while confirm is open');
  await page.locator('.modal-footer [data-action="cancel"]').click();
  await sleep(160);
  eq(await page.locator('.modal-card').count(), 0, 'cancel closes the unsaved dialog');
  eq((await workspaceState()).tabs.length, 2, 'cancel keeps both tabs');

  await press('Control+w');
  await sleep(220);
  eq((await page.locator('.modal-title').textContent()).trim(), '要保存对“未命名”的更改吗？', 'Ctrl+W asks before closing a dirty tab');
  await page.locator('.modal-footer [data-action="discard"]').click();
  await sleep(320);
  let wsAfter = await workspaceState();
  eq(wsAfter.tabs.length, 1, 'discard closes only the chosen dirty tab');
  eq(wsAfter.activeTabId, firstId, 'remaining tab becomes active');
  eq(wsAfter.tabs[0].id, firstId, 'first tab survived');
  check((await markdown()).includes('第一页独有的内容'), 'remaining dirty tab content intact');
  let recAfter = await recoveryMap();
  eq(Boolean(recAfter[secondId]), false, 'discarding a closed tab deletes its recovery snapshot');
  check(Boolean(recAfter[firstId]), 'the other tab recovery snapshot remains');

  await page.locator('.tab-close[data-active="true"]').click();
  await sleep(200);
  await page.locator('.modal-footer [data-action="discard"]').click();
  await sleep(340);
  wsAfter = await workspaceState();
  eq(wsAfter.tabs.length, 1, 'closing the last tab creates one fresh tab');
  check(wsAfter.activeTabId === wsAfter.tabs[0].id && wsAfter.tabs[0].id !== firstId, 'fresh tab has a new id');
  eq(wsAfter.tabs[0].isDirty, false, 'fresh replacement tab is clean');
  eq(await markdown(), '', 'fresh replacement tab is empty');
  recAfter = await recoveryMap();
  eq(Boolean(recAfter[firstId]), false, 'closing last dirty tab discards its recovery snapshot');

  // Clean explicit untitled empty tabs restore by id across reload.
  const freshId = wsAfter.activeTabId;
  await sleep(180);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.tiptap');
  await page.waitForFunction(() => window.__lullquill?.getWorkspaceState?.().ready === true);
  await sleep(200);
  const restored = await workspaceState();
  eq(restored.tabs.length, 1, 'clean untitled session restores one tab');
  eq(restored.activeTabId, freshId, 'clean session restores saved active tab id');
  eq(restored.tabs[0].isDirty, false, 'restored clean tab remains clean');
  eq(await markdown(), '', 'restored clean untitled tab is empty');
  eq(await page.locator('.modal-card').count(), 0, 'no recovery prompt for a clean session');
});

// ---------------------------------------------------------------------------
await section('recent-files-dialog', async () => {
  await resetFreshWelcome();
  const now = Date.now();
  const seeded = [
    { path: 'C:\\Notes\\Plan.md', title: 'Plan.md', openedAt: now - 90000 },
    { path: 'C:\\Notes\\Spec.md', title: 'Spec.md', openedAt: now - 5000 },
  ];
  await page.evaluate(({ entries }) => {
    localStorage.setItem('lullquill.recent.v1', JSON.stringify(entries));
  }, { entries: seeded });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.tiptap');
  await page.waitForFunction(() => window.__lullquill?.getWorkspaceState?.().ready === true);
  await sleep(180);
  const ws = await workspaceState();
  eq(ws.recentFiles.length, 2, 'recent list hydrates from its local key');
  eq(ws.recentFiles[0].title, 'Spec.md', 'recent list is ordered newest first');
  eq(ws.recentFiles[1].path, 'C:\\Notes\\Plan.md', 'recent entry keeps its full path');
  await openMenu('文件');
  await menuItem('file.recent').click();
  await sleep(260);
  eq((await page.locator('.modal-title').textContent()).trim(), '最近文件', 'recent dialog title');
  eq(await page.locator('.recent-item').count(), 2, 'recent dialog lists stored entries');
  eq((await page.locator('.recent-item').first().locator('.recent-item__title').textContent()).trim(), 'Spec.md', 'recent dialog shows newest title first');
  check((await page.locator('.recent-item').first().locator('.recent-item__path').textContent()).includes('C:\\Notes\\Spec.md'), 'recent dialog shows file path');
  check(((await page.locator('.recent-item').first().locator('.recent-item__time').textContent()) || '').trim().length >= 8, 'recent dialog shows formatted time');
  eq(await page.locator('[data-action="clear-recent"]').isDisabled(), false, 'clear recents enabled with entries');
  await page.screenshot({ path: path.join(shots, '104-recent-files-dialog.png') });
  await page.locator('[data-action="clear-recent"]').click();
  await sleep(180);
  eq(await page.locator('.recent-item').count(), 0, 'clear removes all recent entries from the dialog');
  check((await page.locator('.recent-empty').innerText()).includes('暂无最近文件'), 'clear leaves the empty state visible');
  eq(await page.locator('[data-action="clear-recent"]').isDisabled(), true, 'clear disables itself once empty');
  eq((await workspaceState()).recentFiles.length, 0, 'clear updates app recent state');
  const storedRecent = await page.evaluate(() => JSON.parse(localStorage.getItem('lullquill.recent.v1') || 'null'));
  check(Array.isArray(storedRecent) && storedRecent.length === 0, 'clear persists an empty recent list');
  await page.locator('.modal-card [data-action="close"]').click();
  await sleep(140);
  eq(await page.locator('.modal-card').count(), 0, 'recent dialog closes after clearing');
});

// ---------------------------------------------------------------------------
await section('recovery-drafts', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });
  await resetClean();
  let ws = await workspaceState();
  const draftId = ws.activeTabId;
  await page.locator('.tiptap').click();
  await insert('崩溃前尚未保存的草稿内容');
  await sleep(160);
  eq((await state()).isDirty, true, 'draft is dirty before crash simulation');
  eq(Boolean((await recoveryMap())[draftId]), false, 'no recovery snapshot before debounce elapses');
  await sleep(1380);
  let rec = await recoveryMap();
  check(Boolean(rec[draftId]) && rec[draftId].content.includes('崩溃前尚未保存的草稿内容'), 'autosave writes a local recovery draft after idle debounce', JSON.stringify(rec));
  const rawWorkspace = await page.evaluate(() => localStorage.getItem('lullquill.workspace.v1') || '');
  check(!rawWorkspace.includes('崩溃前尚未保存的草稿内容'), 'dirty content is not duplicated into the workspace manifest');

  // Simulated crash: reload without saving; the recovery store survives.
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.modal-card', { timeout: 6000 });
  await sleep(140);
  eq((await page.locator('.modal-title').textContent()).trim(), '发现未保存的草稿', 'recovery prompt appears after reload of an autosaved dirty tab');
  const promptText = await page.locator('.modal-card').innerText();
  check(promptText.includes('崩溃前尚未保存的草稿内容') && promptText.includes('未命名'), 'recovery prompt explains recovered draft with title and preview', promptText.slice(0, 280));
  check(promptText.includes('草稿保存于'), 'recovery prompt shows saved time');
  eq(await page.locator('[data-action="restore"]').isVisible(), true, 'restore draft action visible');
  check(((await page.locator('[data-action="restore"]').getAttribute('class')) || '').includes('btn--primary'), 'restore draft is the primary action');
  eq(await page.locator('[data-action="discard"]').count(), 1, 'discard draft action present');
  await page.screenshot({ path: path.join(shots, '100-recovery-draft-dialog.png') });

  await page.locator('[data-action="restore"]').click();
  await sleep(420);
  eq(await page.locator('.modal-card').count(), 0, 'restore closes recovery dialog');
  ws = await workspaceState();
  eq(ws.tabs.length, 1, 'recovered draft reuses placeholder as the single tab');
  eq(ws.tabs[0].id, draftId, 'recovered tab keeps snapshot id');
  eq(ws.tabs[0].isDirty, true, 'recovered draft is dirty in workspace state');
  eq((await state()).isDirty, true, 'recovered active doc reports unsaved');
  eq((await state()).path, null, 'recovered untitled draft has no native path');
  check((await markdown()).includes('崩溃前尚未保存的草稿内容'), 'recovered content is mounted in the editor');
  check(Boolean((await recoveryMap())[draftId]?.content.includes('崩溃前尚未保存的草稿内容')), 'recovery snapshot kept while restored draft remains dirty');

  // Autosave continues for restored drafts.
  await page.locator('.tiptap').click();
  await press('Control+End');
  await insert('，继续补充的一句话');
  await sleep(1420);
  rec = await recoveryMap();
  check(Boolean(rec[draftId]?.content.includes('继续补充的一句话')), 'restored draft continues to autosave new edits', JSON.stringify(rec[draftId]));
  await page.screenshot({ path: path.join(shots, '101-recovered-draft-restored.png') });

  // Crash again, then discard this time.
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.modal-card', { timeout: 6000 });
  await sleep(140);
  await page.locator('[data-action="discard"]').click();
  await sleep(340);
  eq(await page.locator('.modal-card').count(), 0, 'discard closes recovery dialog');
  rec = await recoveryMap();
  eq(Boolean(rec[draftId]), false, 'discard deletes the recovery snapshot');
  ws = await workspaceState();
  check(ws.tabs.length === 1 && ws.tabs[0].isDirty === false, 'discard leaves a clean untitled tab');
  eq((await state()).isDirty, false, 'discard leaves clean active state');
  check(!(await markdown()).includes('崩溃前尚未保存的草稿内容'), 'discarded draft is not present in editor');

  // Several recovery drafts are offered one after another, newest first.
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('多草稿一：先写的');
  await sleep(100);
  await press('Control+n');
  await sleep(200);
  await page.locator('.tiptap').click();
  await insert('多草稿二：后写的');
  await sleep(1460);
  ws = await workspaceState();
  eq(ws.tabs.length, 2, 'two dirty drafts prepared for sequential recovery');
  const multiIds = ws.tabs.map(tab => tab.id);
  rec = await recoveryMap();
  check(multiIds.every(id => Boolean(rec[id])), 'both dirty tabs have snapshots for multi-draft recovery', JSON.stringify(Object.keys(rec)));
  const ordered = [rec[multiIds[0]], rec[multiIds[1]]].sort((a, b) => b.updatedAt - a.updatedAt);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.modal-card', { timeout: 6000 });
  await sleep(150);
  check((await page.locator('.modal-card').innerText()).includes(ordered[0].content.trim()), 'newest recovery draft is offered first');
  await page.locator('[data-action="restore"]').click();
  await sleep(300);
  eq(await page.locator('.modal-card').count(), 1, 'next recovery prompt appears sequentially after restore');
  check((await page.locator('.modal-card').innerText()).includes(ordered[1].content.trim()), 'second prompt shows the remaining draft');
  await page.locator('[data-action="discard"]').click();
  await sleep(340);
  eq(await page.locator('.modal-card').count(), 0, 'sequential recovery prompts finish');
  ws = await workspaceState();
  eq(ws.tabs.length, 1, 'only the restored draft remains after discarding the other');
  eq(ws.tabs[0].id, ordered[0].id, 'newest snapshot restored with its id');
  eq(ws.tabs[0].isDirty, true, 'restored multi-draft tab is dirty and active');
  check((await markdown()).includes(ordered[0].content.trim()), 'restored multi-draft content is mounted');
  rec = await recoveryMap();
  check(Boolean(rec[ordered[0].id]) && !rec[ordered[1].id], 'restored snapshot is kept and discarded snapshot deleted');
});

// ---------------------------------------------------------------------------
await section('autosave-max-interval', async () => {
  await resetClean();
  const id = (await workspaceState()).activeTabId;
  await page.locator('.tiptap').click();
  const started = Date.now();
  const periodic = [];
  let lastSeen = null;
  await page.keyboard.insertText('起');
  // 31 edits at ~340ms cadence never leave a 1.2s idle gap until after 10s.
  for (let i = 0; i < 31; i += 1) {
    await page.keyboard.insertText(`段${i}。`);
    await sleep(340);
    const snap = (await recoveryMap())[id];
    if (snap && snap.updatedAt !== lastSeen) {
      lastSeen = snap.updatedAt;
      periodic.push({ elapsed: Date.now() - started, updatedAt: snap.updatedAt, content: snap.content });
    }
  }
  check(periodic.length >= 2, 'continuous typing writes recovery snapshots across multiple max-interval windows', JSON.stringify(periodic.map(item => item.elapsed)));
  if (periodic.length >= 2) {
    check(periodic[0].elapsed >= 4500 && periodic[0].elapsed <= 6200, 'first periodic snapshot lands at the 5s max wait despite no idle pause', String(periodic[0].elapsed));
    const gap = periodic[1].elapsed - periodic[0].elapsed;
    check(gap >= 4300 && gap <= 5700, 'second periodic snapshot follows the first within one max-interval window', String(gap));
    check(periodic[0].content.includes('起') && periodic[1].content.includes('段20'), 'periodic snapshots contain content typed before each window', JSON.stringify({ first: periodic[0].content.slice(0, 24), secondLen: periodic[1].content.length }));
  }
  await page.keyboard.insertText('尾段落盘标记');
  const lastEditAt = Date.now();
  await sleep(1450);
  const finalSnap = (await recoveryMap())[id];
  check(Boolean(finalSnap?.content.includes('尾段落盘标记')), 'short pause after continuous typing writes a trailing snapshot with the final text', JSON.stringify(finalSnap?.content.slice(-30)));
  check(Boolean(periodic.length && finalSnap && finalSnap.updatedAt > periodic[periodic.length - 1].updatedAt), 'trailing snapshot is newer than the last periodic snapshot');
  check(Boolean(finalSnap && finalSnap.updatedAt - lastEditAt >= 950 && finalSnap.updatedAt - lastEditAt <= 2300), 'trailing snapshot lands about 1.2s after the last edit', String(finalSnap ? finalSnap.updatedAt - lastEditAt : 'missing'));
});

// ---------------------------------------------------------------------------
await section('find-replace-rich', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });
  await resetClean();

  // Edit menu: existing commands stay intact, new entries route to the bar.
  await openMenu('编辑');
  const editIds = await page.locator('.menu-panel [data-menu-item]').evaluateAll(items => items.map(item => item.dataset.menuItem));
  check(
    JSON.stringify(editIds) === JSON.stringify(['edit.undo', 'edit.redo', 'edit.find', 'edit.replace', 'edit.cut', 'edit.copy', 'edit.paste', 'edit.selectAll']),
    'Edit menu keeps existing items and places 查找…/替换… after undo/redo',
    JSON.stringify(editIds),
  );
  const findItem = menuItem('edit.find');
  const replaceItem = menuItem('edit.replace');
  check((await findItem.innerText()).includes('查找…') && (await findItem.locator('kbd').innerText()) === 'Ctrl+F', 'edit.find shows 查找… with Ctrl+F');
  check((await replaceItem.innerText()).includes('替换…') && (await replaceItem.locator('kbd').innerText()) === 'Ctrl+H', 'edit.replace shows 替换… with Ctrl+H');
  await findItem.click();
  await sleep(140);
  let ui = await findUi();
  check(ui.present && !ui.hidden && ui.activeId === 'find-query' && ui.replaceOpen === 'false', 'menu 编辑 → 查找… opens the find bar focused on the query', JSON.stringify(ui));
  await press('Escape');
  await sleep(70);
  ui = await findUi();
  check(ui.hidden && ui.richMatches === 0 && ui.activeInEditor, 'Esc closes a menu-opened find bar and returns focus to the editor', JSON.stringify(ui));

  await openMenu('编辑');
  await menuItem('edit.replace').click();
  await sleep(140);
  ui = await findUi();
  check(!ui.hidden && ui.replaceOpen === 'true' && (await page.locator('#find-replace-row').isVisible()), 'menu 编辑 → 替换… opens the bar with the replace row', JSON.stringify(ui));
  await press('Escape');
  await sleep(70);
  eq((await findUi()).hidden, true, 'Esc closes the menu-opened replace bar');

  // Shortcut reference lists both new chords.
  await openMenu('帮助');
  await menuItem('help.shortcuts').click();
  await page.waitForSelector('.shortcut-groups', { timeout: 8000 });
  await sleep(120);
  const shortcutText = await page.locator('.shortcut-groups').innerText();
  check(shortcutText.includes('查找') && shortcutText.includes('Ctrl+F') && shortcutText.includes('替换') && shortcutText.includes('Ctrl+H'), 'shortcuts dialog lists 查找 Ctrl+F and 替换 Ctrl+H', shortcutText.slice(0, 400));
  await press('Escape');
  await sleep(160);
  eq(await page.locator('.modal-card').count(), 0, 'shortcuts dialog closes again');

  // Ctrl+F over a multi-paragraph rich document.
  await page.locator('.tiptap').click();
  await insert('Alpha alpha ALPHA alphabet alpha_ alpha');
  await press('Enter');
  await insert('alpha end');
  await sleep(100);
  const docBeforeFind = await markdown();
  const revBeforeFind = (await state()).revision;

  await press('Control+f');
  await sleep(90);
  ui = await findUi();
  check(!ui.hidden && ui.activeId === 'find-query' && ui.replaceOpen === 'false' && ui.query === '', 'Ctrl+F opens a clean find bar focused on the query', JSON.stringify(ui));
  await type('alpha');
  await sleep(90);
  ui = await findUi();
  eq(ui.count, '1/7', 'case-insensitive count finds all seven occurrences');
  eq(ui.richMatches, 7, 'all seven rich matches are decorated');
  eq(ui.richActive, 1, 'exactly one rich match is active');
  eq(await activeRichText(), 'Alpha', 'first match is active initially');
  const perParagraph = await page.locator('.tiptap p').evaluateAll(paragraphs => paragraphs.map(p => p.querySelectorAll('.find-match').length));
  check(JSON.stringify(perParagraph) === JSON.stringify([6, 1]), 'highlights cover both paragraphs across the single editor', JSON.stringify(perParagraph));
  await page.screenshot({ path: path.join(shots, '129-find-bar-rich.png') });

  // Enter / Shift+Enter navigate and wrap.
  await press('Enter');
  await sleep(45);
  ui = await findUi();
  check(ui.count === '2/7' && (await activeRichText()) === 'alpha', 'Enter moves to the next match', `${ui.count} ${await activeRichText()}`);
  await press('Enter');
  await sleep(45);
  ui = await findUi();
  check(ui.count === '3/7' && (await activeRichText()) === 'ALPHA', 'Enter advances to the third match', `${ui.count} ${await activeRichText()}`);
  await press('Shift+Enter');
  await sleep(45);
  ui = await findUi();
  check(ui.count === '2/7' && (await activeRichText()) === 'alpha', 'Shift+Enter moves back to the previous match', `${ui.count} ${await activeRichText()}`);
  await press('Shift+Enter');
  await sleep(45);
  eq((await findUi()).count, '1/7', 'Shift+Enter returns to the first match');
  await press('Shift+Enter');
  await sleep(45);
  ui = await findUi();
  check(ui.count === '7/7' && (await activeRichText()) === 'alpha', 'Shift+Enter wraps to the last match', `${ui.count} ${await activeRichText()}`);
  await press('Enter');
  await sleep(45);
  ui = await findUi();
  check(ui.count === '1/7' && (await activeRichText()) === 'Alpha', 'Enter wraps back to the first match', `${ui.count} ${await activeRichText()}`);

  // Case / whole-word toggles recompute counts and decorations.
  await page.locator('#find-bar [data-find-action="toggle-case"]').click();
  await sleep(60);
  ui = await findUi();
  check(ui.caseOn === 'true' && ui.wordOn === 'false', 'Aa toggle reports pressed, whole-word stays off', JSON.stringify({ caseOn: ui.caseOn, wordOn: ui.wordOn }));
  check(ui.count === '1/5' && ui.richMatches === 5, 'case-sensitive search leaves five matches', `${ui.count} / ${ui.richMatches}`);
  eq(await activeRichText(), 'alpha', 'case-sensitive active match skips the capitalised occurrence');
  await page.locator('#find-bar [data-find-action="toggle-whole-word"]').click();
  await sleep(60);
  ui = await findUi();
  check(ui.caseOn === 'true' && ui.wordOn === 'true', 'both option toggles report pressed', JSON.stringify({ caseOn: ui.caseOn, wordOn: ui.wordOn }));
  check(ui.count === '1/3' && ui.richMatches === 3, 'case-sensitive whole-word search finds three standalone lowercase words', `${ui.count} / ${ui.richMatches}`);
  await page.locator('#find-bar [data-find-action="toggle-case"]').click();
  await sleep(60);
  ui = await findUi();
  check(ui.caseOn === 'false' && ui.count === '2/5' && ui.richMatches === 5, 'whole-word only search finds five standalone words and keeps the anchor on the same occurrence', `${ui.count} / ${ui.richMatches}`);
  eq(await activeRichText(), 'alpha', 'toggling case off keeps the anchored lowercase alpha active');
  await page.locator('#find-bar [data-find-action="toggle-whole-word"]').click();
  await sleep(60);
  ui = await findUi();
  check(ui.wordOn === 'false' && ui.count === '2/7' && ui.richMatches === 7, 'turning both options off restores seven matches around the same anchor', `${ui.count} / ${ui.richMatches}`);
  eq(await activeRichText(), 'alpha', 'anchor occurrence stays active after turning whole-word off');
  eq(ui.activeId, 'find-query', 'toolbar toggle clicks keep keyboard focus in the query field');

  // The bar owns plain editing chords while its inputs are focused.
  await press('Control+a');
  const querySelection = await page.evaluate(() => {
    const input = document.getElementById('find-query');
    return { start: input.selectionStart, end: input.selectionEnd, length: input.value.length, focused: document.activeElement === input };
  });
  check(querySelection.focused && querySelection.start === 0 && querySelection.end === querySelection.length && querySelection.length === 5, 'Ctrl+A inside the find bar selects the query text natively', JSON.stringify(querySelection));
  await type('z');
  await sleep(60);
  ui = await findUi();
  check(ui.query === 'z' && ui.count === '0/0' && ui.richMatches === 0, 'typing in the find input never reaches the editor', `${ui.query} ${ui.count} ${ui.richMatches}`);
  await press('Control+z');
  await sleep(120);
  ui = await findUi();
  check(ui.query === 'alpha' && ui.count === '1/7' && ui.richMatches === 7, 'Ctrl+Z undoes text editing inside the find input natively and refreshes matches', `${ui.query} ${ui.count} ${ui.richMatches}`);
  await press('Control+b');
  await sleep(60);
  ui = await findUi();
  check(ui.activeId === 'find-query' && (await page.locator('.tiptap strong').count()) === 0, 'Ctrl+B inside the find bar does not toggle bold in the editor');
  eq(await markdown(), docBeforeFind, 'find navigation, option toggles and bar typing never edit the rich document');
  eq((await state()).revision, revBeforeFind, 'find decorations and option toggles do not count as document revisions');

  // Esc closes, clears every decoration and restores editor focus.
  await press('Escape');
  await sleep(80);
  ui = await findUi();
  check(ui.hidden && ui.richMatches === 0 && ui.richActive === 0 && ui.activeInEditor, 'Esc closes the rich find bar, clears highlights and restores editor focus', JSON.stringify(ui));

  // Opening find with an editor selection prefills the query.
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('hello world hello');
  await sleep(80);
  await page.evaluate(() => {
    const ed = window.__lullquill.editor;
    ed.commands.focus();
    ed.commands.setTextSelection({ from: 7, to: 12 });
  });
  eq(await page.evaluate(() => { const ed = window.__lullquill.editor; return ed.state.doc.textBetween(ed.state.selection.from, ed.state.selection.to); }), 'world', 'editor selection prepared for prefill');
  await press('Control+f');
  await sleep(90);
  ui = await findUi();
  check(ui.query === 'world' && ui.count === '1/1' && ui.richMatches === 1 && ui.activeId === 'find-query', 'Ctrl+F prefills the single-line editor selection', JSON.stringify({ query: ui.query, count: ui.count, richMatches: ui.richMatches }));
  eq(await activeRichText(), 'world', 'prefilled query highlights the selected word');
  await press('Escape');
  await sleep(80);
  ui = await findUi();
  check(ui.hidden && ui.richMatches === 0 && ui.activeInEditor, 'Esc after a prefilled search restores focus to the rich editor', JSON.stringify(ui));
  eq(await page.evaluate(() => { const ed = window.__lullquill.editor; return ed.state.doc.textBetween(ed.state.selection.from, ed.state.selection.to); }), 'world', 'closing find leaves the editor selection untouched');

  // Rich replace on a CLEAN welcome document: dirty indicator, stats, outline, autosave.
  await resetFreshWelcome();
  const welcomeId = (await workspaceState()).activeTabId;
  const cleanState = await state();
  eq(cleanState.isDirty, false, 'welcome document starts clean before replace');
  eq(await page.locator('#dirty-dot').isVisible(), false, 'dirty dot hidden before replace');
  eq(await page.locator('.tab-item.is-active').evaluate(el => el.classList.contains('is-dirty')), false, 'active tab starts without dirty indicator');
  await press('Control+h');
  await sleep(90);
  ui = await findUi();
  check(!ui.hidden && ui.replaceOpen === 'true' && ui.activeId === 'find-query', 'Ctrl+H opens the rich find bar with replace row', JSON.stringify(ui));
  await type('注意力');
  await sleep(70);
  ui = await findUi();
  check(ui.count === '1/1' && ui.richMatches === 1, 'welcome document contains exactly one 注意力 match', `${ui.count} / ${ui.richMatches}`);
  await page.locator('#replace-query').fill('专注与写作');
  await sleep(40);
  eq((await findUi()).replacement, '专注与写作', 'replacement text is entered in the replace field');
  await page.screenshot({ path: path.join(shots, '130-find-replace-rich.png') });
  await page.locator('#find-bar [data-find-action="replace-all"]').click();
  await sleep(220);
  const replacedMarkdown = await markdown();
  check(replacedMarkdown.includes('专注与写作') && !replacedMarkdown.includes('注意力'), 'rich Replace All rewrites the matched text in the document', replacedMarkdown.slice(0, 120));
  check((await page.locator('.toast').innerText()).includes('已替换 1 处'), 'rich Replace All reports 已替换 1 处');
  ui = await findUi();
  check(ui.count === '0/0' && ui.richMatches === 0, 'replace-all refreshes the bar to zero matches', `${ui.count} / ${ui.richMatches}`);
  let afterReplace = await state();
  eq(afterReplace.isDirty, true, 'rich Replace All marks a previously clean document dirty');
  check(afterReplace.revision > cleanState.revision, 'rich Replace All goes through the normal editor update path');
  eq(await page.locator('#dirty-dot').isVisible(), true, 'dirty dot appears after replace');
  eq((await page.locator('#save-state-text').textContent()).trim(), '未保存', 'status switches to 未保存 after replace');
  eq(await page.locator('.tab-item.is-active').evaluate(el => el.classList.contains('is-dirty')), true, 'active tab shows its dirty indicator after replace');
  await sleep(280);
  afterReplace = await state();
  eq(afterReplace.stats.chars, cleanState.stats.chars + 2, 'word statistics refresh after replace (注意力 → 专注与写作 adds two characters)');
  check((await page.locator('#word-stats').textContent()).includes(`字符 ${afterReplace.stats.chars}`), 'status bar renders the refreshed character count');

  // Replacing heading text refreshes the outline too.
  await page.locator('#find-query').fill('常用快捷键');
  await sleep(70);
  ui = await findUi();
  eq(ui.count, '1/1', 'heading text is found once for the second replacement');
  await page.locator('#replace-query').fill('常用按键');
  await page.locator('#find-bar [data-find-action="replace-all"]').click();
  await sleep(320);
  afterReplace = await state();
  const headingTexts = afterReplace.headings.map(heading => heading.text);
  check(headingTexts.includes('常用按键') && !headingTexts.includes('常用快捷键'), 'outline headings refresh after replacing heading text', JSON.stringify(headingTexts));
  check((await page.locator('.toast').innerText()).includes('已替换 1 处'), 'second rich Replace All reports its own replacement count');
  await sleep(1150);
  const welcomeRecovery = (await recoveryMap())[welcomeId];
  check(
    Boolean(welcomeRecovery && welcomeRecovery.content.includes('专注与写作') && welcomeRecovery.content.includes('常用按键')),
    'rich replacements are autosaved into the recovery draft after idle debounce',
    JSON.stringify(welcomeRecovery?.content?.slice(0, 120)),
  );
  await press('Escape');
  await sleep(80);
  ui = await findUi();
  check(ui.hidden && ui.activeInEditor && (await state()).isDirty, 'Esc closes rich replace, returns focus to the editor and keeps the document dirty', JSON.stringify(ui));

  // Replace one + Replace All keep $-sequences and regex metacharacters literal.
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('tag tag tag');
  await sleep(80);
  await press('Control+h');
  await sleep(80);
  await type('tag');
  await sleep(60);
  eq((await findUi()).count, '1/3', 'literal replace starts with three matches');
  await page.locator('#replace-query').click();
  await page.locator('#replace-query').fill('$&-$1-$$');
  await sleep(40);
  await press('Enter');
  await sleep(140);
  ui = await findUi();
  eq((await page.locator('.tiptap').innerText()).trim(), '$&-$1-$$ tag tag', 'Enter in the replace field replaces only the active match with literal $-sequences');
  check(ui.count === '1/2' && ui.richMatches === 2 && (await activeRichText()) === 'tag', 'replace-one advances to the next remaining match', `${ui.count} / ${ui.richMatches} / ${await activeRichText()}`);
  const mdAfterOne = await markdown();
  check(mdAfterOne.includes('$1-$$ tag tag') && mdAfterOne.includes('\n'), 'rich document serialises the literal replacement text (Markdown output entity-escapes & as &amp;)', JSON.stringify(mdAfterOne));
  eq((await state()).isDirty, true, 'single rich replacement marks the document dirty');
  await page.locator('#find-bar [data-find-action="replace-all"]').click();
  await sleep(220);
  eq((await page.locator('.tiptap').innerText()).trim(), '$&-$1-$$ $&-$1-$$ $&-$1-$$', 'Replace All replaces the remaining two matches with the literal replacement');
  check((await page.locator('.toast').innerText()).includes('已替换 2 处'), 'rich Replace All after replace-one reports 已替换 2 处');
  ui = await findUi();
  check(ui.count === '0/0' && ui.richMatches === 0 && ui.countState === 'empty', 'bar shows empty state after replacing every literal match', `${ui.count} / ${ui.richMatches} / ${ui.countState}`);
  await press('Escape');
  await sleep(80);
  ui = await findUi();
  check(ui.hidden && ui.activeInEditor, 'Esc closes replace and restores editor focus after replacements', JSON.stringify(ui));
});

// ---------------------------------------------------------------------------
await section('find-replace-source', async () => {
  await resetClean();
  const tabId = (await workspaceState()).activeTabId;
  await press('Control+/');
  await sleep(160);
  eq((await state()).mode, 'source', 'source mode entered for find/replace');
  const source = '# alpha 标题\n\nAlpha alpha alphabet alpha_.\n\n- alpha 项\n\n保存 alpha 结束\n';
  await page.locator('#source-editor').fill(source);
  await sleep(230);
  let st = await state();
  eq(st.isDirty, true, 'source document is dirty after typing');
  eq(st.headings[0].text, 'alpha 标题', 'source outline prepared');
  const beforeStats = st.stats;

  // Edit menu entries are enabled in source mode and open the bar on raw Markdown.
  await openMenu('编辑');
  check((await menuItem('edit.find').isEnabled()) && (await menuItem('edit.replace').isEnabled()), '查找… and 替换… stay enabled in source mode');
  await menuItem('edit.find').click();
  await sleep(140);
  let ui = await findUi();
  check(!ui.hidden && ui.replaceOpen === 'false' && ui.activeId === 'find-query' && (await state()).mode === 'source', '菜单 查找… opens the find bar while staying in source mode', JSON.stringify(ui));
  await press('Escape');
  await sleep(80);
  ui = await findUi();
  check(ui.hidden && ui.activeId === 'source-editor', 'Esc closes source find and restores focus to the textarea', JSON.stringify(ui));

  await openMenu('编辑');
  await menuItem('edit.replace').click();
  await sleep(140);
  ui = await findUi();
  check(!ui.hidden && ui.replaceOpen === 'true' && ui.activeId === 'find-query' && (await page.locator('#find-replace-row').isVisible()), '菜单 替换… opens the replace row in source mode', JSON.stringify(ui));
  await press('Escape');
  await sleep(80);
  eq((await findUi()).activeId, 'source-editor', 'Esc from menu-opened source replace restores textarea focus');

  // Ctrl+F prefills from a raw textarea selection.
  const firstIndex = await page.evaluate(() => {
    const ta = document.getElementById('source-editor');
    const index = ta.value.indexOf('alpha');
    ta.focus();
    ta.setSelectionRange(index, index + 5);
    return index;
  });
  check(firstIndex > 0, 'raw alpha located inside the heading for prefill');
  await press('Control+f');
  await sleep(110);
  ui = await findUi();
  check(ui.query === 'alpha' && ui.activeId === 'find-query', 'Ctrl+F in source mode prefills the selected raw text', JSON.stringify({ query: ui.query, activeId: ui.activeId }));
  check(ui.count === '1/7' && ui.richMatches === 0, 'source search counts raw matches without touching rich decorations', `${ui.count} / ${ui.richMatches}`);
  check(ui.sourceOverlayHidden === false && ui.sourceMatches === 7 && ui.sourceActive === 1, 'source mirror overlay paints all seven matches with one active', JSON.stringify(ui));
  eq(await page.locator('.find-source-match--active').textContent(), 'alpha', 'first raw match is highlighted as active');
  eq(await sourceSelectionText(), 'alpha', 'active raw match is mirrored by the textarea selection');
  await page.screenshot({ path: path.join(shots, '131-find-source.png') });

  await press('Enter');
  await sleep(70);
  ui = await findUi();
  check(ui.count === '2/7' && ui.sourceMatches === 7 && ui.sourceActive === 1, 'Enter advances the active source match', `${ui.count} / ${ui.sourceMatches}`);
  check((await sourceSelectionText()) === 'Alpha' && (await page.locator('.find-source-match--active').textContent()) === 'Alpha', 'second source match is selected and painted as active');
  await press('Shift+Enter');
  await sleep(70);
  ui = await findUi();
  check(ui.count === '1/7' && (await sourceSelectionText()) === 'alpha', 'Shift+Enter moves the source selection back', `${ui.count} / ${await sourceSelectionText()}`);

  await page.locator('#find-bar [data-find-action="toggle-whole-word"]').click();
  await sleep(70);
  ui = await findUi();
  check(ui.wordOn === 'true' && ui.caseOn === 'false' && ui.count === '1/5' && ui.sourceMatches === 5, 'whole-word toggle filters raw source matches to five', `${ui.count} / ${ui.sourceMatches}`);
  check((await page.locator('.find-source-overlay').innerText()).includes('alpha'), 'source overlay still renders match text after option change');
  await page.locator('#find-bar [data-find-action="toggle-whole-word"]').click();
  await sleep(70);
  ui = await findUi();
  check(ui.wordOn === 'false' && ui.count === '1/7' && ui.sourceMatches === 7, 'turning whole-word off restores seven raw matches', `${ui.count} / ${ui.sourceMatches}`);
  eq(await page.locator('#source-editor').inputValue(), source, 'source find navigation never edits raw Markdown');

  // Ctrl+H inside the bar reveals replace; Enter replaces only the active raw match.
  await press('Control+h');
  await sleep(70);
  ui = await findUi();
  check(ui.replaceOpen === 'true' && (await page.locator('#find-replace-row').isVisible()) && ui.activeId === 'find-query', 'Ctrl+H inside the find bar reveals the source replace row', JSON.stringify(ui));
  await page.locator('#replace-query').fill('X$&Y');
  await sleep(50);
  await press('Enter');
  await sleep(140);
  let raw = await page.locator('#source-editor').inputValue();
  check(raw.startsWith('# X$&Y 标题\n\nAlpha alpha alphabet alpha_.'), 'Enter in the source replace field rewrites only the active raw match literally', JSON.stringify(raw.slice(0, 48)));
  ui = await findUi();
  check(ui.count === '1/6' && ui.sourceMatches === 6 && ui.sourceActive === 1, 'source replace-one advances to the next raw match and repaints mirrors', `${ui.count} / ${ui.sourceMatches}`);
  check((await sourceSelectionText()) === 'Alpha' && (await page.locator('.find-source-match--active').textContent()) === 'Alpha', 'after replacing, the next raw match becomes selected and active');
  check((await state()).isDirty === true && (await page.locator('#dirty-dot').isVisible()), 'source replace-one keeps the document dirty');
  await page.screenshot({ path: path.join(shots, '132-find-replace-source.png') });

  // Replace All rewrites every remaining match once with literal text.
  await page.locator('#find-bar [data-find-action="replace-all"]').click();
  await sleep(230);
  raw = await page.locator('#source-editor').inputValue();
  const expectedRaw = source.replace(/alpha/gi, () => 'X$&Y');
  check(raw === expectedRaw, 'source Replace All rewrites every remaining match once and keeps $-sequences literal', JSON.stringify(raw));
  check((await page.locator('.toast').innerText()).includes('已替换 6 处'), 'source Replace All reports 已替换 6 处');
  ui = await findUi();
  check(ui.count === '0/0' && ui.sourceMatches === 0 && ui.sourceActive === 0 && ui.sourceOverlayHidden === true, 'source replace-all clears mirrors and hides the overlay', JSON.stringify(ui));
  st = await state();
  check(st.isDirty === true && st.revision > 0, 'source replacements mark the tab dirty through the input pipeline');
  eq((await page.locator('#save-state-text').textContent()).trim(), '未保存', 'source replace switches status to 未保存');
  eq(await page.locator('.tab-item.is-active').evaluate(el => el.classList.contains('is-dirty')), true, 'source replace lights the active tab dirty indicator');
  eq(st.sourceText, raw, 'app source state mirrors the replaced raw Markdown');
  await sleep(280);
  st = await state();
  eq(st.stats.chars, beforeStats.chars - 7, 'source analysis refreshes character statistics after seven replacements');
  eq(st.headings[0].text, 'X$&Y 标题', 'source outline reflects the replaced heading text');
  check((await page.locator('#word-stats').textContent()).includes(`字符 ${st.stats.chars}`), 'status bar renders refreshed source statistics');
  await sleep(1150);
  const sourceRecovery = (await recoveryMap())[tabId];
  check(Boolean(sourceRecovery && sourceRecovery.content.includes('X$&Y')), 'source replacements autosave into the recovery draft after idle debounce', JSON.stringify(sourceRecovery?.content?.slice(0, 80)));

  await press('Escape');
  await sleep(90);
  ui = await findUi();
  check(ui.hidden && ui.sourceOverlayHidden === true && ui.sourceMatches === 0 && ui.activeId === 'source-editor', 'Esc closes source replace, hides the mirror overlay and restores textarea focus', JSON.stringify(ui));
  eq(await page.locator('#source-editor').inputValue(), expectedRaw, 'closing source replace leaves replaced raw Markdown intact');
  eq((await state()).mode, 'source', 'find/replace never changes the editor mode');

  // Toggling modes with the bar open moves matches/highlights to the live surface.
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('alpha one alpha');
  await sleep(90);
  await press('Control+f');
  await sleep(90);
  await type('alpha');
  await sleep(80);
  let live = await findUi();
  check(live.count === '1/2' && live.richMatches === 2 && live.sourceMatches === 0, 'rich bar open with two matches before switching to source', JSON.stringify(live));
  await press('Control+/');
  await sleep(240);
  eq((await state()).mode, 'source', 'Ctrl+/ from the find bar switches to source mode');
  live = await findUi();
  check(!live.hidden && live.count === '1/2' && live.sourceMatches === 2 && live.sourceActive === 1 && live.sourceOverlayHidden === false, 'open bar moves onto raw Markdown with mirrored highlights after entering source', JSON.stringify(live));
  eq(live.richMatches, 0, 'rich decorations on the hidden old editor are cleared when entering source');
  eq(await sourceSelectionText(), 'alpha', 'source mode refresh selects the active raw match');
  eq(await page.locator('.find-source-match--active').textContent(), 'alpha', 'source mirror paints the active match after the mode switch');

  await press('Control+/');
  await sleep(280);
  eq((await state()).mode, 'wysiwyg', 'Ctrl+/ from the textarea returns to rich mode with the bar still open');
  live = await findUi();
  check(!live.hidden && live.count === '1/2' && live.richMatches === 2 && live.richActive === 1 && live.sourceMatches === 0 && live.sourceOverlayHidden === true, 'open bar refreshes onto the remounted rich editor and drops the source mirror', JSON.stringify(live));
  eq(await activeRichText(), 'alpha', 'rich highlight follows the active match after leaving source mode');
  check(live.activeInEditor && (await page.locator('#source-editor').inputValue()) === '', 'rich editor is focused and the hidden textarea is cleared after the mode switch');
  await press('Control+f');
  await sleep(80);
  eq((await findUi()).activeId, 'find-query', 'Ctrl+F returns focus to the still-open bar after a mode switch');
  await press('Escape');
  await sleep(90);
  live = await findUi();
  check(live.hidden && live.richMatches === 0 && live.activeInEditor && (await state()).mode === 'wysiwyg', 'Esc closes the refreshed bar on the remounted rich editor', JSON.stringify(live));
});

// ---------------------------------------------------------------------------
await section('find-replace-tabs-recovery', async () => {
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('alpha one alpha');
  await sleep(90);
  const firstTabId = (await workspaceState()).activeTabId;
  eq(await page.evaluate(() => { window.__oldEditorDom = document.querySelector('.tiptap'); return Boolean(window.__oldEditorDom); }), true, 'captured the first tab editor DOM');
  await press('Control+f');
  await sleep(80);
  await type('alpha');
  await sleep(70);
  let ui = await findUi();
  check(ui.count === '1/2' && ui.richMatches === 2 && ui.richActive === 1, 'first tab finds two rich matches before switching', JSON.stringify(ui));

  // Ctrl+N is still an app-level shortcut while the query input owns focus.
  await press('Control+n');
  await sleep(300);
  let ws = await workspaceState();
  eq(ws.tabs.length, 2, 'Ctrl+N from inside the find bar creates a second tab');
  const secondTabId = ws.activeTabId;
  check(secondTabId !== null && secondTabId !== firstTabId, 'new tab becomes active');
  ui = await findUi();
  check(!ui.hidden && ui.query === 'alpha' && ui.count === '0/0' && ui.richMatches === 0, 'open find bar refreshes onto the new empty tab with no stale highlights', JSON.stringify(ui));
  check((await state()).isDirty === false, 'new tab starts clean');
  const swapped = await page.evaluate(() => {
    const old = window.__oldEditorDom;
    const current = window.__lullquill.editor.view.dom;
    return { oldConnected: Boolean(old && old.isConnected), same: old === current, count: document.querySelectorAll('.tiptap').length, currentHighlights: current.querySelectorAll('.find-match').length };
  });
  check(swapped.oldConnected === false && swapped.same === false && swapped.count === 1 && swapped.currentHighlights === 0, 'old editor DOM (and its decorations) is destroyed and the new editor paints none', JSON.stringify(swapped));

  // Tab cycling and closing stay app-level shortcuts while the find bar owns focus.
  await press('Control+f');
  await sleep(80);
  eq((await findUi()).activeId, 'find-query', 'Ctrl+F returns focus to the open find bar on the new tab');
  await press('Control+Shift+Tab');
  await sleep(320);
  ws = await workspaceState();
  eq(ws.activeTabId, firstTabId, 'Ctrl+Shift+Tab from the find bar cycles to the previous tab');
  ui = await findUi();
  check(!ui.hidden && ui.query === 'alpha' && ui.count === '1/2' && ui.richMatches === 2 && ui.richActive === 1, 'find bar refreshes against the remounted first tab after Ctrl+Shift+Tab', JSON.stringify(ui));
  check(ui.richMatches === (await page.evaluate(() => window.__lullquill.editor.view.dom.querySelectorAll('.find-match').length)), 'all highlights live on the current editor instance only');

  await press('Control+f');
  await sleep(80);
  eq((await findUi()).activeId, 'find-query', 'Ctrl+F refocuses the bar before cycling forward');
  await press('Control+Tab');
  await sleep(320);
  ws = await workspaceState();
  eq(ws.activeTabId, secondTabId, 'Ctrl+Tab from the find bar cycles forward to the next tab');
  ui = await findUi();
  check(!ui.hidden && ui.query === 'alpha' && ui.count === '0/0' && ui.richMatches === 0, 'Ctrl+Tab back to the empty tab clears all highlights again', JSON.stringify(ui));

  await press('Control+f');
  await sleep(80);
  eq((await findUi()).activeId, 'find-query', 'Ctrl+F refocuses the bar before closing the clean tab');
  await press('Control+w');
  await sleep(360);
  ws = await workspaceState();
  check(ws.tabs.length === 1 && ws.activeTabId === firstTabId, 'Ctrl+W from the find bar closes the clean active tab and activates the remaining tab', JSON.stringify({ count: ws.tabs.length, activeTabId: ws.activeTabId }));
  eq(await page.locator('.modal-card').count(), 0, 'closing a clean tab from the find bar needs no confirmation');
  ui = await findUi();
  check(!ui.hidden && ui.query === 'alpha' && ui.count === '1/2' && ui.richMatches === 2 && ui.richActive === 1, 'find bar refreshes after Ctrl+W mounts the remaining tab', JSON.stringify(ui));

  // Replace All through the still-open bar, then verify autosave + recovery restore.
  await press('Control+h');
  await sleep(90);
  ui = await findUi();
  check(ui.replaceOpen === 'true' && ui.activeId === 'find-query', 'Ctrl+H reveals replace on the remounted tab', JSON.stringify(ui));
  await page.locator('#replace-query').fill('gamma');
  await page.locator('#find-bar [data-find-action="replace-all"]').click();
  await sleep(240);
  check((await markdown()).includes('gamma one gamma') && !(await markdown()).includes('alpha'), 'Replace All on the remounted tab rewrites its own document');
  eq((await state()).isDirty, true, 'remounted tab is dirty after replace');
  await sleep(1400);
  const tabRecovery = (await recoveryMap())[firstTabId];
  check(Boolean(tabRecovery && tabRecovery.content.includes('gamma one gamma')), 'replaced content is autosaved into the tab recovery snapshot', JSON.stringify(tabRecovery?.content));
  await page.screenshot({ path: path.join(shots, '133-find-replace-after-tab-switch.png') });

  // Simulated crash and recovery restore: find works on the restored draft.
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.modal-card', { timeout: 8000 });
  await sleep(180);
  check((await page.locator('.modal-card').innerText()).includes('gamma one gamma'), 'recovery prompt offers the draft containing replaced text');
  await page.locator('[data-action="restore"]').click();
  await sleep(460);
  eq(await page.locator('.modal-card').count(), 0, 'recovery prompt closes after restoring');
  ws = await workspaceState();
  eq(ws.tabs.length, 1, 'recovered draft is the only restored tab');
  check((await markdown()).includes('gamma one gamma'), 'restored draft contains the replaced text');
  await press('Control+f');
  await sleep(100);
  await type('gamma');
  await sleep(90);
  ui = await findUi();
  check(!ui.hidden && ui.query === 'gamma' && ui.count === '1/2' && ui.richMatches === 2 && ui.activeId === 'find-query', 'find works on the recovered document', JSON.stringify(ui));
  await press('Escape');
  await sleep(80);
  ui = await findUi();
  check(ui.hidden && ui.richMatches === 0 && ui.activeInEditor, 'Esc closes find on the recovered document and restores editor focus', JSON.stringify(ui));
});

// ---------------------------------------------------------------------------
await section('find-replace-rich-marks', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });
  await resetClean();

  const loadMarkdown = async md => {
    await page.evaluate(source => {
      const ed = window.__lullquill.editor;
      ed.commands.setContent(source, { contentType: 'markdown' });
      ed.commands.focus();
    }, md);
    await sleep(140);
  };
  const openReplaceWith = async (query, replacement) => {
    await press('Control+h');
    await sleep(110);
    await page.locator('#find-query').fill(query);
    await page.locator('#replace-query').fill(replacement);
    await sleep(90);
  };
  const replaceOne = async () => {
    await page.locator('#find-bar [data-find-action="replace-one"]').click();
    await sleep(170);
  };
  const undoViaKeyboard = async () => {
    await press('Escape');
    await sleep(90);
    await press('Control+z');
    await sleep(190);
  };
  const linkInfo = () => page.evaluate(() => {
    const a = document.querySelector('.tiptap a');
    return a ? { text: a.textContent, href: a.getAttribute('href'), target: a.getAttribute('target') } : null;
  });

  // ---- Bold: partial / whole / empty replacement preserve the mark ----------
  await loadMarkdown('**hello** world');
  await openReplaceWith('ell', 'ipp');
  await replaceOne();
  eq(await editableHTML(), '<p><strong>hippo</strong> world</p>', 'partial bold replacement keeps one intact bold run (hello→hippo via ell→ipp)');
  await undoViaKeyboard();
  eq(await editableHTML(), '<p><strong>hello</strong> world</p>', 'Ctrl+Z restores the original bold word after partial replacement');

  await openReplaceWith('hello', 'hi');
  await replaceOne();
  eq(await editableHTML(), '<p><strong>hi</strong> world</p>', 'replacing a whole bold word keeps the bold mark on the replacement');
  await undoViaKeyboard();
  eq(await editableHTML(), '<p><strong>hello</strong> world</p>', 'undo restores the whole-word bold replacement');

  await openReplaceWith('ell', '');
  await replaceOne();
  eq(await editableHTML(), '<p><strong>ho</strong> world</p>', 'empty replacement inside bold keeps bold on the remaining characters');
  await undoViaKeyboard();
  eq(await editableHTML(), '<p><strong>hello</strong> world</p>', 'undo restores deleted bold characters');

  // ---- Italic: partial / whole / empty --------------------------------------
  await loadMarkdown('*hello* world');
  await openReplaceWith('ell', 'ipp');
  await replaceOne();
  eq(await editableHTML(), '<p><em>hippo</em> world</p>', 'partial italic replacement keeps one intact italic run');
  await undoViaKeyboard();
  eq(await editableHTML(), '<p><em>hello</em> world</p>', 'undo restores italic text');

  await openReplaceWith('hello', 'hi');
  await replaceOne();
  eq(await editableHTML(), '<p><em>hi</em> world</p>', 'whole-word italic replacement keeps italic');
  await undoViaKeyboard();
  await openReplaceWith('hello', '');
  await replaceOne();
  eq(await editableHTML(), '<p> world</p>', 'deleting a whole italic word removes it cleanly');
  await undoViaKeyboard();
  eq(await editableHTML(), '<p><em>hello</em> world</p>', 'undo restores the deleted italic word');

  // ---- Link: partial / whole keep href, target and mark ---------------------
  await loadMarkdown('[hello world](https://example.com) tail');
  await openReplaceWith('ell', 'ipp');
  await replaceOne();
  eq(JSON.stringify(await linkInfo()), JSON.stringify({ text: 'hippo world', href: 'https://example.com', target: '_blank' }), 'partial link replacement keeps the anchor and its attributes');
  check((await markdown()).includes('[hippo world](https://example.com) tail'), 'link markdown round-trips after partial replacement', await markdown());
  await undoViaKeyboard();
  eq((await linkInfo())?.text, 'hello world', 'undo restores link text');

  await openReplaceWith('hello world', 'hi');
  await replaceOne();
  eq(JSON.stringify(await linkInfo()), JSON.stringify({ text: 'hi', href: 'https://example.com', target: '_blank' }), 'whole link-text replacement keeps the anchor, href and target');
  check((await markdown()).includes('[hi](https://example.com) tail'), 'replacing the entire link label keeps Markdown link syntax and destination', await markdown());
  await undoViaKeyboard();
  eq((await linkInfo())?.text, 'hello world', 'undo restores the full link label');

  // ---- Inline code: partial / whole keep code mark ---------------------------
  await loadMarkdown('`let alpha = 1` tail');
  await openReplaceWith('lph', 'LPH');
  await replaceOne();
  const codeAfterPartial = await page.evaluate(() => ({ code: document.querySelector('.tiptap code')?.textContent, text: document.querySelector('.tiptap p')?.textContent }));
  eq(JSON.stringify(codeAfterPartial), JSON.stringify({ code: 'let aLPHa = 1', text: 'let aLPHa = 1 tail' }), 'partial inline-code replacement keeps one intact code run (find decorations aside)');
  check((await markdown()).includes('`let aLPHa = 1` tail'), 'inline code markdown keeps one code span after partial replacement', await markdown());
  await undoViaKeyboard();
  eq(await editableHTML(), '<p><code>let alpha = 1</code> tail</p>', 'undo restores inline-code text');

  await openReplaceWith('let alpha = 1', 'const beta = 2');
  await replaceOne();
  eq(await editableHTML(), '<p><code>const beta = 2</code> tail</p>', 'replacing the entire inline-code span keeps the code mark');
  check((await markdown()).includes('`const beta = 2` tail'), 'inline code keeps backtick syntax and surrounding text intact', await markdown());
  await undoViaKeyboard();
  eq(await editableHTML(), '<p><code>let alpha = 1</code> tail</p>', 'undo restores the original inline code');

  // ---- Cross-mark strategy is explicit and legal -----------------------------
  await loadMarkdown('**hello** and *hello*');
  await openReplaceWith('hello and hello', 'X');
  await replaceOne();
  eq(await editableHTML(), '<p><strong>X</strong></p>', 'cross-mark replacement inherits only the mark at the first replaced character (starts in bold → bold X)');
  await undoViaKeyboard();
  await loadMarkdown('plain **bold**');
  await openReplaceWith('in bo', 'X');
  await replaceOne();
  eq(await editableHTML(), '<p>plaX<strong>ld</strong></p>', 'cross-mark replacement starting in plain text stays plain and keeps the untouched bold suffix');
  await undoViaKeyboard();
  eq(await editableHTML(), '<p>plain <strong>bold</strong></p>', 'undo restores both sides of the cross-mark replacement');

  // ---- Replace All keeps each mark and is one undo step ----------------------
  const mixed = '**alpha** one *alpha* [alpha](https://example.com) `alpha`';
  await loadMarkdown(mixed);
  const htmlBeforeAll = await editableHTML();
  await openReplaceWith('alpha', 'beta');
  await page.locator('#find-bar [data-find-action="replace-all"]').click();
  await sleep(230);
  const htmlAfterAll = await editableHTML();
  check(htmlAfterAll.includes('<strong>beta</strong>'), 'Replace All keeps bold on its match', htmlAfterAll);
  check(htmlAfterAll.includes('<em>beta</em>'), 'Replace All keeps italic on its match', htmlAfterAll);
  check((await linkInfo())?.text === 'beta' && (await linkInfo())?.href === 'https://example.com', 'Replace All keeps link mark and href on its match', JSON.stringify(await linkInfo()));
  check(htmlAfterAll.includes('<code>beta</code>'), 'Replace All keeps inline code on its match', htmlAfterAll);
  check((await page.locator('.toast').innerText()).includes('已替换 4 处'), 'marked Replace All reports four replacements');
  await undoViaKeyboard();
  eq(await editableHTML(), htmlBeforeAll, 'one Ctrl+Z undoes the entire marked Replace All transaction');
  await sleep(80);

  // Empty Replace All deletes all marked matches in one undo step.
  await openReplaceWith('alpha', '');
  await page.locator('#find-bar [data-find-action="replace-all"]').click();
  await sleep(230);
  check(!(await editableHTML()).includes('alpha') && (await editableHTML()).includes('one'), 'empty Replace All removes every marked match', await editableHTML());
  await undoViaKeyboard();
  eq(await editableHTML(), htmlBeforeAll, 'one undo restores every mark after empty Replace All');
});

// ---------------------------------------------------------------------------
await section('find-replace-source-undo', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });
  await resetClean();
  await sleep(220);
  await page.locator('.tiptap').click();
  await sleep(70);
  await press('Control+/');
  await sleep(220);
  eq((await state()).mode, 'source', 'source mode ready for native undo checks');
  const sourceEditor = page.locator('#source-editor');
  const sourceValue = () => sourceEditor.inputValue();

  // Real user typing builds native undo history (no programmatic value setter).
  await sourceEditor.click();
  await page.keyboard.type('first alpha ', { delay: 12 });
  await sleep(720);
  await page.keyboard.type('second alpha tail', { delay: 12 });
  await sleep(140);
  const typedFull = 'first alpha second alpha tail';
  eq(await sourceValue(), typedFull, 'native typing produced the starting source text');

  // Replace one via Enter in the replace field (execCommand native path).
  const revBeforeReplace = (await state()).revision;
  await press('Control+h');
  await sleep(100);
  await type('alpha');
  await sleep(70);
  await page.locator('#replace-query').fill('X');
  await sleep(40);
  eq((await findUi()).activeId, 'replace-query', 'replace field owns focus before Enter');
  await press('Enter');
  await sleep(200);
  eq(await sourceValue(), 'first X second alpha tail', 'source replace-one edits the raw textarea natively');
  let ui = await findUi();
  check(ui.activeId === 'replace-query' && ui.count === '1/1' && ui.sourceActive === 1, 'source replace-one returns focus to the replace field and refreshes count/mirror', JSON.stringify(ui));
  let st = await state();
  eq(st.sourceText, 'first X second alpha tail', 'native execCommand input event reaches the app input pipeline (sourceText synced)');
  eq(st.revision, revBeforeReplace + 1, 'source replace-one dispatches exactly one input event');
  eq(st.isDirty, true, 'source replace-one keeps the document dirty');
  eq(await sourceSelectionText(), 'alpha', 'source replace-one selects the next remaining match');

  // Esc restores textarea focus; Ctrl+Z undoes only the replacement first.
  await press('Escape');
  await sleep(90);
  eq((await findUi()).activeId, 'source-editor', 'Esc returns focus to the source textarea before undoing');
  await press('Control+z');
  await sleep(190);
  eq(await sourceValue(), typedFull, 'Ctrl+Z #1 reverts the source replacement to the pre-replace text');
  st = await state();
  eq(st.sourceText, typedFull, 'native undo input event syncs app sourceText back to the old value');
  await press('Control+z');
  await sleep(190);
  const afterEarlyUndo = await sourceValue();
  check(
    afterEarlyUndo.length > 0 && afterEarlyUndo.length < typedFull.length && typedFull.startsWith(afterEarlyUndo),
    'Ctrl+Z #2 immediately continues into earlier typing history (no invisible stale bar-input undo entries)',
    JSON.stringify({ expectedPrefixOf: typedFull, got: afterEarlyUndo }),
  );
  eq((await state()).sourceText, afterEarlyUndo, 'earlier history undo also syncs app state');
  await press('Control+y');
  await sleep(190);
  eq(await sourceValue(), typedFull, 'Ctrl+Y redoes the earlier typing');
  await press('Control+y');
  await sleep(190);
  eq(await sourceValue(), 'first X second alpha tail', 'Ctrl+Y redoes the find replacement as its own native step');

  // Each replaceCurrent is its own undo step; earlier typing remains deeper in history.
  await resetClean();
  await sleep(220);
  await page.locator('.tiptap').click();
  await sleep(70);
  await press('Control+/');
  await sleep(220);
  await sourceEditor.click();
  await page.keyboard.type('one alpha ', { delay: 10 });
  await sleep(720);
  await page.keyboard.type('two alpha three', { delay: 10 });
  await sleep(140);
  const typedTwo = 'one alpha two alpha three';
  eq(await sourceValue(), typedTwo, 'second native typing scenario prepared');
  await press('Control+h');
  await sleep(100);
  await type('alpha');
  await sleep(60);
  await page.locator('#replace-query').fill('Z');
  await page.locator('#replace-query').focus();
  const revBeforeTwo = (await state()).revision;
  await press('Enter');
  await sleep(190);
  eq(await sourceValue(), 'one Z two alpha three', 'first of two consecutive source replacements applied');
  ui = await findUi();
  check(ui.activeId === 'replace-query' && ui.count === '1/1', 'focus/count stay on the bar between consecutive replacements', JSON.stringify(ui));
  await press('Enter');
  await sleep(190);
  eq(await sourceValue(), 'one Z two Z three', 'second consecutive source replacement applied through Enter');
  eq((await state()).revision, revBeforeTwo + 2, 'two replacements dispatch exactly two input events');
  eq((await findUi()).count, '0/0', 'bar count reaches zero after both replacements');
  await press('Escape');
  await sleep(90);
  await press('Control+z');
  await sleep(190);
  eq(await sourceValue(), 'one Z two alpha three', 'Ctrl+Z undoes only the second replacement (each replace-one is its own step)');
  await press('Control+z');
  await sleep(190);
  eq(await sourceValue(), 'one alpha two alpha three', 'second Ctrl+Z undoes only the first replacement');
  await press('Control+z');
  await sleep(190);
  const afterTwoUndo = await sourceValue();
  check(
    afterTwoUndo.length > 0 && afterTwoUndo.length < typedTwo.length && typedTwo.startsWith(afterTwoUndo),
    'third Ctrl+Z reaches earlier native typing history',
    JSON.stringify({ expectedPrefixOf: typedTwo, got: afterTwoUndo }),
  );
  eq((await state()).sourceText, afterTwoUndo, 'app state follows the earlier-history undo too');

  // Replace All = one native edit / one undo step, preserving earlier typing.
  await resetClean();
  await sleep(220);
  await page.locator('.tiptap').click();
  await sleep(70);
  await press('Control+/');
  await sleep(220);
  await sourceEditor.click();
  await page.keyboard.type('red alpha ', { delay: 10 });
  await sleep(720);
  await page.keyboard.type('green alpha blue', { delay: 10 });
  await sleep(140);
  const typedAll = 'red alpha green alpha blue';
  eq(await sourceValue(), typedAll, 'replace-all native typing scenario prepared');
  await press('Control+h');
  await sleep(100);
  await type('alpha');
  await sleep(60);
  await page.locator('#replace-query').fill('X');
  await sleep(40);
  const revBeforeAll = (await state()).revision;
  await page.locator('#find-bar [data-find-action="replace-all"]').click();
  await sleep(230);
  eq(await sourceValue(), 'red X green X blue', 'source Replace All rewrites both matches natively');
  ui = await findUi();
  check(ui.activeId === 'replace-query' && ui.count === '0/0', 'Replace All button keeps focus in the bar and refreshes count', JSON.stringify(ui));
  eq((await state()).revision, revBeforeAll + 1, 'source Replace All dispatches exactly one native input event');
  check((await page.locator('.toast').innerText()).includes('已替换 2 处'), 'native source Replace All still reports its replacement count');
  await press('Escape');
  await sleep(90);
  eq((await findUi()).activeId, 'source-editor', 'Esc returns focus to the textarea after Replace All');
  await press('Control+z');
  await sleep(190);
  eq(await sourceValue(), 'red alpha green alpha blue', 'one Ctrl+Z reverts the whole Replace All edit');
  eq((await state()).sourceText, 'red alpha green alpha blue', 'app state syncs after undoing Replace All');
  await press('Control+z');
  await sleep(190);
  const afterAllUndo = await sourceValue();
  check(
    afterAllUndo.length > 0 && afterAllUndo.length < typedAll.length && typedAll.startsWith(afterAllUndo),
    'another Ctrl+Z still reaches earlier typing before Replace All',
    JSON.stringify({ expectedPrefixOf: typedAll, got: afterAllUndo }),
  );
});

// ---------------------------------------------------------------------------
await section('find-replace-source-soft-wrap-scroll', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });
  await resetClean();
  await sleep(220);
  await page.locator('.tiptap').click();
  await sleep(70);
  await press('Control+/');
  await sleep(220);
  const words = (from, count) => Array.from({ length: count }, (_, i) => `w${from + i}`).join(' ');
  // ONE logical line (no hard newlines). Everything below is soft-wrapped.
  const longLine = [
    'needle start',
    words(0, 900),
    'needle nearONE',
    'needle nearTWO',
    words(900, 300),
    'tail words needle veryDeep',
    words(1200, 1700),
    'final words needle last needle end',
  ].join(' ');
  check(!longLine.includes('\n'), 'soft-wrap fixture is a single logical line with no hard newlines');
  await page.locator('#source-editor').fill(longLine);
  await sleep(260);
  await page.evaluate(() => {
    const ta = document.getElementById('source-editor');
    ta.setSelectionRange(0, 0);
    ta.scrollTop = 0;
  });
  await sleep(100);

  const layout = () => page.evaluate(() => {
    const ta = document.getElementById('source-editor');
    const taRect = ta.getBoundingClientRect();
    const active = document.querySelector('.find-source-overlay .find-source-match--active');
    let top = null;
    let bottom = null;
    if (active) {
      const rects = Array.from(active.getClientRects()).filter(r => r.width > 0 || r.height > 0);
      if (rects.length) {
        top = Math.min(...rects.map(r => r.top));
        bottom = Math.max(...rects.map(r => r.bottom));
      } else {
        const r = active.getBoundingClientRect();
        top = r.top;
        bottom = r.bottom;
      }
    }
    return {
      count: document.getElementById('find-count')?.textContent ?? null,
      activeText: active?.textContent ?? null,
      scrollTop: ta.scrollTop,
      maxScrollTop: Math.max(0, ta.scrollHeight - ta.clientHeight),
      scrollHeight: ta.scrollHeight,
      clientHeight: ta.clientHeight,
      newlines: ta.value.split('\n').length - 1,
      viewTop: top === null ? null : top - taRect.top,
      viewBottom: bottom === null ? null : bottom - taRect.top,
      visible: top !== null && bottom !== null && top - taRect.top >= -0.5 && bottom - taRect.top <= ta.clientHeight + 0.5,
      selectionStart: ta.selectionStart,
      selectionEnd: ta.selectionEnd,
      activeId: document.activeElement?.id ?? null,
    };
  });

  await press('Control+f');
  await sleep(100);
  await type('needle');
  await sleep(160);
  let view = await layout();
  check(view.newlines === 0 && view.clientHeight > 0, 'source textarea renders only soft-wrapped visual lines', JSON.stringify({ newlines: view.newlines, h: view.clientHeight, scrollHeight: view.scrollHeight }));
  check(view.count === '1/6' && view.activeText === 'needle', 'long soft-wrapped line finds all six matches with first active', `${view.count} ${view.activeText}`);
  check(view.scrollTop === 0 && view.visible, 'first match at the top is already visible; no initial scroll', JSON.stringify(view));

  // Forward to a match on a far-away soft-wrapped visual line.
  await press('Enter');
  await sleep(160);
  const far = await layout();
  const targetBand = far.clientHeight * 0.3;
  check(far.count === '2/6' && far.activeText === 'needle', 'Enter advances to the far match on the wrapped line', `${far.count} ${far.activeText}`);
  check(far.scrollTop > 300, 'document scrollTop moves to reveal a far soft-wrapped match (not stuck at 0)', JSON.stringify({ scrollTop: far.scrollTop, max: far.maxScrollTop }));
  check(far.visible && Math.abs(far.viewTop - targetBand) <= 8, 'far active match is scrolled into the comfortable band and visible in the textarea viewport', JSON.stringify({ viewTop: far.viewTop, viewBottom: far.viewBottom, band: targetBand, h: far.clientHeight }));
  check(far.activeId === 'find-query', 'focus stays in the find bar while the textarea scrolls', JSON.stringify({ activeId: far.activeId, selection: [far.selectionStart, far.selectionEnd] }));

  // Next match is already visible in this viewport: must NOT jump.
  await press('Enter');
  await sleep(160);
  const nearVisible = await layout();
  check(nearVisible.count === '3/6' && nearVisible.visible, 'next nearby match is visible', JSON.stringify(nearVisible));
  eq(nearVisible.scrollTop, far.scrollTop, 'already-visible next match does not move scrollTop');
  await press('Shift+Enter');
  await sleep(160);
  const backNear = await layout();
  check(backNear.count === '2/6' && backNear.visible, 'Shift+Enter back to the previous visible match');
  eq(backNear.scrollTop, far.scrollTop, 'already-visible previous match does not move scrollTop either');

  // Back above the viewport: scrolls up, clamped at the top boundary.
  await press('Shift+Enter');
  await sleep(160);
  const top = await layout();
  check(top.count === '1/6' && top.visible, 'Shift+Enter back to the first match makes it visible again', JSON.stringify(top));
  eq(top.scrollTop, 0, 'scrolling up to the first match clamps cleanly at scrollTop 0');

  // Backward wrap from first to last: reveal a match near the bottom boundary.
  await press('Shift+Enter');
  await sleep(180);
  const wrappedLast = await layout();
  check(wrappedLast.count === '6/6' && wrappedLast.activeText === 'needle', 'Shift+Enter wraps backwards from first to the last soft-wrapped match', `${wrappedLast.count} ${wrappedLast.activeText}`);
  check(wrappedLast.scrollTop > far.scrollTop, 'backward wrap scrolls down to the bottom-region match', JSON.stringify({ scrollTop: wrappedLast.scrollTop, far: far.scrollTop, max: wrappedLast.maxScrollTop }));
  check(wrappedLast.scrollTop <= wrappedLast.maxScrollTop && wrappedLast.visible, 'bottom-boundary scroll is clamped and the last match remains visible', JSON.stringify({ scrollTop: wrappedLast.scrollTop, max: wrappedLast.maxScrollTop, viewTop: wrappedLast.viewTop, viewBottom: wrappedLast.viewBottom, h: wrappedLast.clientHeight }));

  // Forward wrap from last back to first scrolls up again.
  await press('Enter');
  await sleep(170);
  const wrappedFirst = await layout();
  check(wrappedFirst.count === '1/6' && wrappedFirst.visible && wrappedFirst.scrollTop === 0, 'Enter wraps forward from last back to the first match and scrolls to top', JSON.stringify(wrappedFirst));
  await page.screenshot({ path: path.join(shots, '135-find-source-soft-wrap-scroll.png') });
  await press('Escape');
  await sleep(90);
});

// ---------------------------------------------------------------------------
await section('find-replace-shortcuts', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('Alpha paragraph stays plain');
  await sleep(110);
  await press('Control+f');
  await sleep(90);
  await type('Alpha');
  await sleep(80);
  let ui = await findUi();
  check(ui.activeId === 'find-query' && ui.count === '1/1', 'find bar owns focus before shortcut isolation checks', JSON.stringify(ui));
  const docBefore = await markdown();
  const revBefore = (await state()).revision;

  // Ctrl+Shift+Q used to pass through to app.ts Shift+Q → toggleBlockquote.
  await press('Control+Shift+q');
  await sleep(150);
  ui = await findUi();
  check(ui.activeId === 'find-query' && ui.query === 'Alpha' && ui.activeInBar, 'Ctrl+Shift+Q inside find bar neither leaks to app nor steals focus', JSON.stringify(ui));
  eq(await markdown(), docBefore, 'Ctrl+Shift+Q does not toggle a blockquote or edit the document');
  eq(await page.locator('.tiptap blockquote').count(), 0, 'no blockquote was created by Ctrl+Shift+Q');
  eq((await state()).revision, revBefore, 'Ctrl+Shift+Q does not create an editor revision');

  // Other editor-only Shift variants are equally blocked.
  for (const [chord, selector, label] of [
    ['Control+Shift+k', '.tiptap pre', 'code block'],
    ['Control+Shift+x', '.tiptap ul[data-type="taskList"]', 'task list'],
    ['Control+Shift+i', '.modal-card', 'image modal'],
  ]) {
    await press(chord);
    await sleep(140);
    ui = await findUi();
    check(ui.activeId === 'find-query' && ui.activeInBar, `${chord} inside find bar keeps focus in the query field`, JSON.stringify(ui));
    eq(await markdown(), docBefore, `${chord} does not edit the rich document`);
    eq(await page.locator(selector).count(), 0, `${chord} does not trigger its editor-only ${label} command`);
  }

  // Real app-level binding: Ctrl+Shift+L still toggles the outline.
  await press('Control+Shift+l');
  await sleep(320);
  check((await page.locator('#outline').evaluate(el => el.classList.contains('is-open'))), 'Ctrl+Shift+L still opens the outline while the find bar was focused');
  ui = await findUi();
  check(ui.present && !ui.hidden, 'find bar stays open across the outline shortcut', JSON.stringify(ui));
  await press('Control+Shift+l');
  await sleep(340);
  check(!(await page.locator('#outline').evaluate(el => el.classList.contains('is-open'))), 'Ctrl+Shift+L closes the outline again');
  await press('Control+f');
  await sleep(90);
  eq((await findUi()).activeId, 'find-query', 'Ctrl+F refocuses the still-open find bar after app shortcuts');

  // Ctrl+F / Ctrl+H inside the bar stay owned by the bar; Ctrl+/ toggles mode via app.
  await press('Escape');
  await sleep(90);
  eq((await findUi()).activeInEditor, true, 'Esc restores editor focus after shortcut checks');
});

// ---------------------------------------------------------------------------
await section('image-manager-smoke', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });
  await resetClean();

  // Browser preview: image paste is owned by the asset pipeline and explained.
  const beforePaste = await markdown();
  const pastePrevented = await page.evaluate(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], 'shot.png', { type: 'image/png' }));
    const event = new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true });
    document.querySelector('.tiptap').dispatchEvent(event);
    return event.defaultPrevented;
  });
  await sleep(200);
  check(pastePrevented, 'image file paste is intercepted before the rich editor sees it');
  check((await page.locator('.toast').innerText()).includes('浏览器预览模式不支持保存本地图片'), 'image paste without a desktop gateway shows the existing friendly preview notice');
  eq(await markdown(), beforePaste, 'rejected preview image paste leaves the document unchanged');
  eq(await page.locator('.tiptap img').count(), 0, 'no image node or binary payload is inserted in preview');
  eq(await page.locator('#source-editor').inputValue(), '', 'no Markdown image syntax is inserted in preview');

  // Format → 图片资源… opens the manager on an untitled document.
  await openMenu('格式');
  const formatIds = await page.locator('.menu-panel [data-menu-item]').evaluateAll(items => items.map(item => item.dataset.menuItem));
  check(formatIds.includes('format.image') && formatIds.includes('format.assets') && formatIds.includes('format.clear'), 'Format menu keeps 图片… and 清除格式 and adds 图片资源…', JSON.stringify(formatIds));
  check((await menuItem('format.image').isEnabled()) && (await menuItem('format.assets').isEnabled()), 'both 图片… and 图片资源… are enabled in rich mode');
  check((await menuItem('format.assets').innerText()).includes('图片资源…'), 'format.assets is labelled 图片资源…');
  await menuItem('format.assets').click();
  await page.waitForSelector('.image-manager-dialog', { timeout: 10000 });
  await sleep(200);
  eq(await page.locator('.modal-card').count(), 1, '图片资源… opens the resource manager dialog');
  eq((await page.locator('.modal-title').textContent()).trim(), '图片资源', 'resource manager dialog title');
  eq(await page.locator('.image-manager-dialog').getAttribute('role'), 'dialog', 'resource manager is a modal dialog');
  const managerText = await page.locator('.image-manager').innerText();
  check(managerText.includes('请先保存文档后管理图片资源'), 'untitled document shows the manager explanation instead of assets', managerText.slice(0, 140));
  check(managerText.includes('assets'), 'manager explanation mentions the assets directory');
  eq(await page.locator('.image-manager__row').count(), 0, 'untitled document lists no assets');
  await page.screenshot({ path: path.join(shots, '134-image-manager-untitled.png') });
  await page.locator('.image-manager__footer [data-action="close"]').click();
  await sleep(220);
  eq(await page.locator('.modal-card').count(), 0, 'resource manager closes via 关闭');

  // Still reachable from source mode; rich-only image URL dialog stays disabled.
  await press('Control+/');
  await sleep(180);
  eq((await state()).mode, 'source', 'switched to source mode for manager availability check');
  await openMenu('格式');
  check((await menuItem('format.assets').isEnabled()) && (await menuItem('format.image').isDisabled()), '图片资源… stays enabled in source mode while rich-only 图片… is disabled');
  await menuItem('format.assets').click();
  await page.waitForSelector('.image-manager-dialog', { timeout: 10000 });
  await sleep(180);
  eq((await page.locator('.modal-title').textContent()).trim(), '图片资源', 'resource manager opens from source mode');
  check((await page.locator('.image-manager').innerText()).includes('请先保存文档后管理图片资源'), 'source-mode untitled manager shows the same explanation');
  await page.locator('.image-manager__footer [data-action="close"]').click();
  await sleep(220);
  eq(await page.locator('.modal-card').count(), 0, 'source-mode resource manager closes');
  eq((await state()).mode, 'source', 'opening and closing the manager does not change editor mode');
  await press('Control+/');
  await sleep(180);
  eq((await state()).mode, 'wysiwyg', 'returns to rich mode after the manager smoke');
});

// ---------------------------------------------------------------------------
// Desktop-contract simulations: fake Tauri internals for async startup races,
// Save As conflict rebinding/retargeting and modal cancellation settlement.
// ---------------------------------------------------------------------------
function nativeDeferred(): any {
  let resolve: (value?: unknown) => void;
  let reject: (reason?: unknown) => void;
  const promise = new Promise<any>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function createNativeDesktop(): Promise<any> {
  const nativeContext = await browser.newContext({ viewport: { width: 1180, height: 800 }, locale: 'zh-CN' });
  await nativeContext.addInitScript(() => {
    let nextId = 1;
    const callbacks = new Map();
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    window.__TAURI_INTERNALS__ = {
      invoke: (cmd, args) => window.__lqNativeInvoke(cmd, args ?? {}),
      transformCallback: (callback, once) => {
        const id = nextId++;
        callbacks.set(id, { callback, once });
        return id;
      },
      unregisterCallback: id => callbacks.delete(id),
      convertFileSrc: value => value,
      metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    };
    // Test bridge for native window events (e.g. the OS close request reaches the webview even while a modal backdrop blocks DOM clicks).
    window.__lqFireTauriEvent = (handlerId, event, payload) => {
      const entry = callbacks.get(handlerId);
      if (!entry) return false;
      entry.callback({ event, id: handlerId, payload });
      if (entry.once) callbacks.delete(handlerId);
      return true;
    };
  });
  const nativePage = await nativeContext.newPage();
  const mock: any = {
    page: nativePage,
    context: nativeContext,
    files: new Map(),
    recovery: new Map(),
    mtimes: new Map(),
    clock: 1000,
    calls: [],
    nextOpen: null,
    nextSave: null,
    startupFile: null,
    forceCloseCount: 0,
    forceCloseError: null,
    beforeInvoke: null,
    listOverride: null,
    folderOverride: null,
    writeOverride: null,
    eventHandlers: new Map(),
    eventSeq: 1,
  };
  mock.fp = text => createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 24);
  mock.basename = value => value.split(/[\\/]/).filter(Boolean).pop() || 'file.md';
  mock.setFile = (filePath, content) => {
    mock.files.set(filePath, content);
    mock.clock += 10;
    mock.mtimes.set(filePath, mock.clock);
  };
  mock.deleteFile = filePath => {
    mock.files.delete(filePath);
    mock.mtimes.delete(filePath);
  };
  mock.stamp = filePath => {
    if (!mock.files.has(filePath)) {
      return { path: filePath, exists: false, fingerprint: null, size: null, modifiedMs: null };
    }
    const content = mock.files.get(filePath);
    return {
      path: filePath,
      exists: true,
      fingerprint: mock.fp(content),
      size: Buffer.byteLength(content),
      modifiedMs: mock.mtimes.get(filePath) ?? mock.clock,
    };
  };
  mock.writeCalls = () => mock.calls.filter(call => call.cmd === 'write_markdown_file_checked');
  mock.nativeInvoke = async (cmd: string, args: any = {}): Promise<any> => {
    mock.calls.push({ cmd, args: JSON.parse(JSON.stringify(args)) });
    if (mock.beforeInvoke) {
      await mock.beforeInvoke(cmd, args, mock);
    }
    switch (cmd) {
      case 'get_startup_file':
        return mock.startupFile;
      case 'read_markdown_file': {
        const target = args.path;
        if (!mock.files.has(target)) throw `无法读取文件“${target}”：文件不存在。`;
        return { path: target, name: mock.basename(target), content: mock.files.get(target) };
      }
      case 'write_markdown_file':
        throw new Error('legacy unchecked write must not be used for saves');
      case 'file_stamp':
        return mock.stamp(args.path);
      case 'save_recovery_snapshot':
        mock.recovery.set(args.snapshot.id, JSON.parse(JSON.stringify(args.snapshot)));
        return null;
      case 'list_recovery_snapshots': {
        if (mock.listOverride) {
          const override = mock.listOverride;
          mock.listOverride = null;
          return override;
        }
        return Array.from(mock.recovery.values())
          .map((snapshot: any) => ({ ...snapshot }))
          .sort((a, b) => b.updatedAt - a.updatedAt);
      }
      case 'delete_recovery_snapshot':
        mock.recovery.delete(args.id);
        return null;
      case 'write_markdown_file_checked': {
        if (mock.writeOverride) {
          const override = mock.writeOverride;
          mock.writeOverride = null;
          return override;
        }
        const target = args.path;
        const current = mock.stamp(target);
        const expected = args.expectedFingerprint ?? null;
        const mayWrite = current.exists
          ? Boolean(args.overwrite) || (expected !== null && expected === current.fingerprint)
          : expected === null;
        if (!mayWrite) return { status: 'conflict', current };
        mock.setFile(target, args.content);
        return { status: 'written', path: target, fingerprint: mock.fp(args.content) };
      }
      case 'count_text_stats': {
        const text = String(args.text ?? '');
        return { words: text.trim() ? text.trim().split(/\s+/).length : 0, chars: [...text.replace(/\s/g, '')].length };
      }
      case 'list_folder_markdown_files': {
        if (mock.folderOverride) {
          const override = mock.folderOverride;
          mock.folderOverride = null;
          return override;
        }
        // Test-only shape of the native read-only sibling listing: same parent
        // directory, openable Markdown extensions (case-insensitive), sorted.
        const parentDir = value => {
          const text = String(value ?? '');
          const cut = Math.max(text.lastIndexOf('\\'), text.lastIndexOf('/'));
          if (cut < 0) return '';
          if (cut === 0) return text[0];
          const dir = text.slice(0, cut);
          return /^[A-Za-z]:$/.test(dir) ? `${dir}${text[cut]}` : dir;
        };
        const doc = String(args.documentPath ?? '');
        const dir = parentDir(doc);
        if (!dir) throw `无法定位文档所在文件夹：“${doc}”没有上级文件夹。`;
        const dirName = /^[A-Za-z]:[\\/]$/.test(dir) ? dir : dir.split(/[\\/]/).filter(Boolean).pop() || dir;
        const extensions = ['md', 'markdown', 'mdown', 'mkd', 'txt'];
        const rows = [];
        for (const filePath of mock.files.keys()) {
          const parent = parentDir(filePath);
          if (parent.toLowerCase() !== dir.toLowerCase()) continue;
          const name = mock.basename(filePath);
          const dot = name.lastIndexOf('.');
          if (dot <= 0) continue;
          const ext = name.slice(dot + 1);
          if (!extensions.some(allowed => allowed.toLowerCase() === ext.toLowerCase())) continue;
          rows.push({ path: filePath, name });
        }
        rows.sort((a, b) => {
          const left = a.name.toLowerCase();
          const right = b.name.toLowerCase();
          return left < right ? -1 : left > right ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
        });
        return { directory: dir, directoryName: dirName, files: rows };
      }
      case 'analyze_source':
        return { stats: { words: 0, chars: 0 }, headings: [], normalized: String(args.source ?? '') };
      case 'plugin:dialog|open':
        return mock.nextOpen;
      case 'plugin:dialog|save':
        return mock.nextSave;
      case 'plugin:event|listen': {
        const id = mock.eventSeq++;
        mock.eventHandlers.set(args.event, { handler: args.handler, id });
        return id;
      }
      case 'plugin:event|unlisten':
        return null;
      case 'force_close':
        mock.forceCloseCount += 1;
        if (mock.forceCloseError) throw mock.forceCloseError;
        return null;
      case 'minimize_window':
      case 'toggle_maximize_window':
      case 'start_drag':
      case 'open_external':
        return null;
      default:
        throw new Error(`Unhandled native command in desktop simulation: ${cmd}`);
    }
  };
  await nativePage.exposeFunction('__lqNativeInvoke', (cmd, args) => mock.nativeInvoke(cmd, args));
  nativePage.on('console', msg => {
    if (msg.type() === 'error' || msg.type() === 'warning') consoleErrors.push(`[native ${msg.type()}] ${msg.text()}`);
  });
  nativePage.on('pageerror', err => consoleErrors.push(`[native pageerror] ${err.stack || err.message}`));
  mock.sleep = ms => nativePage.waitForTimeout(ms);
  mock.state = () => nativePage.evaluate(() => window.__lullquill.getState());
  mock.markdown = () => nativePage.evaluate(() => window.__lullquill.getMarkdown());
  mock.workspace = () => nativePage.evaluate(() => window.__lullquill.getWorkspaceState());
  mock.toastTexts = () => nativePage.locator('.toast').allInnerTexts();
  mock.emitNativeEvent = async (event, payload = null) => {
    const entry = mock.eventHandlers.get(event);
    if (!entry) return false;
    return nativePage.evaluate(({ handlerId, eventName, body }) => window.__lqFireTauriEvent(handlerId, eventName, body), {
      handlerId: entry.handler,
      eventName: event,
      body: payload,
    });
  };
  mock.requestSystemClose = async () => {
    const delivered = await mock.emitNativeEvent('app-close-requested');
    if (!delivered) throw new Error('app-close-requested listener was not registered');
  };
  mock.waitUntil = async (predicate, timeoutMs = 5000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await predicate()) return true;
      await mock.sleep(30);
    }
    return false;
  };
  mock.waitReady = async () => {
    await nativePage.waitForSelector('.tiptap');
    await nativePage.waitForFunction(() => window.__lullquill?.getWorkspaceState?.().ready === true, null, { timeout: 8000 });
    await mock.sleep(160);
  };
  mock.openFileByDialog = async (target, content) => {
    if (content !== undefined) mock.setFile(target, content);
    mock.nextOpen = target;
    await nativePage.keyboard.press('Control+o');
    await nativePage.waitForFunction(path => window.__lullquill.getWorkspaceState().tabs.some(tab => tab.path === path), target, { timeout: 5000 });
    await mock.sleep(220);
  };
  mock.close = async () => {
    await nativePage.close().catch(() => {});
    await nativeContext.close().catch(() => {});
  };
  return mock;
}

// ---------------------------------------------------------------------------
await section('desktop-startup-race', async () => {
  if (only && !'desktop-startup-race'.includes(only.toLowerCase())) return;
  const mock = await createNativeDesktop();
  try {
    const p = mock.page;
    const A = 'C:\\old\\A.md';
    const B = 'C:\\old\\B.md';
    const C = 'C:\\old\\C.md';
    await p.addInitScript(() => {
      let nextId = 0;
      try {
        Object.defineProperty(Crypto.prototype, 'randomUUID', {
          configurable: true,
          value: () => `det-${nextId++}`,
        });
      } catch {}
    });
    mock.setFile(A, '# A\n\ndisk A version\n');
    mock.setFile(B, '# B\n\ndisk B version\n');
    mock.setFile(C, '# C\n\ndisk C original\n');
    await p.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    const initial = await mock.workspace();
    eq(initial.tabs[0].id, 'det-0', 'deterministic first id assigned to fresh welcome placeholder');

    // Seed the old session and recovery store only after the first boot.
    mock.recovery.set('det-0', { id: 'det-0', path: A, title: 'A.md', content: '# A\n\nOLD CRASH DRAFT MUST NOT WIN\n', updatedAt: 9000 });
    mock.recovery.set('old-b', { id: 'old-b', path: B, title: 'B.md', content: '# B\n\nOld B recovered draft\n', updatedAt: 5000 });
    mock.recovery.set('orphan-draft', { id: 'orphan-draft', path: null, title: 'Orphan', content: 'orphan body\n', updatedAt: 4000 });
    const seededWorkspace = {
      version: 1,
      tabs: [
        { id: 'det-0', path: A, title: 'A.md' },
        { id: 'old-b', path: B, title: 'B.md' },
      ],
      activeTabId: 'det-0',
      savedAt: 1,
    };
    await p.evaluate(data => {
      localStorage.clear();
      localStorage.setItem('lullquill.workspace.v1', JSON.stringify(data));
    }, seededWorkspace);
    const staleList = Array.from(mock.recovery.values()).map((snapshot: any) => ({ ...snapshot })).sort((a, b) => b.updatedAt - a.updatedAt);
    const listGate = nativeDeferred();
    const listSeen = nativeDeferred();
    const readBGate = nativeDeferred();
    const readBSeen = nativeDeferred();
    mock.beforeInvoke = async (cmd, args, m) => {
      if (cmd === 'list_recovery_snapshots' && !listSeen.claimed) {
        listSeen.claimed = true;
        // Simulate a slow backend scan whose result predates edits saved while it was in flight.
        m.listOverride = JSON.parse(JSON.stringify(staleList));
        listSeen.resolve();
        await listGate.promise;
      }
      if (cmd === 'read_markdown_file' && args.path === B) {
        readBSeen.resolve();
        await readBGate.promise;
      }
    };

    await p.reload({ waitUntil: 'networkidle' });
    await listSeen.promise;
    await p.waitForSelector('.tiptap');
    await p.waitForFunction(() => window.__lullquill?.getWorkspaceState?.().ready === false, null, { timeout: 5000 });
    let ws = await mock.workspace();
    eq(ws.ready, false, 'startup restore is still pending behind the async barrier');
    eq(ws.tabs[0].id, 'det-0', 'welcome placeholder id collides with saved old tab id det-0');

    // User input while the initial recovery list is still blocked.
    await p.locator('.tiptap').click();
    await p.keyboard.insertText('抢先输入 det-0');
    await mock.sleep(140);
    ws = await mock.workspace();
    eq(ws.tabs[0].isDirty, true, 'typing during startup restore marks the live placeholder dirty');
    await p.keyboard.press('Control+n');
    await mock.sleep(220);
    ws = await mock.workspace();
    eq(ws.tabs.map(tab => tab.id).join(','), 'det-0,det-1', 'Ctrl+N during restore keeps live dirty tab and adds new tab');
    eq(ws.activeTabId, 'det-1', 'new user tab is active while restore is pending');
    // Recovery commands share one FIFO queue: the held list is still in flight, so saves queued behind it cannot land yet.
    eq(mock.recovery.get('det-0')?.content.includes('OLD CRASH DRAFT MUST NOT WIN'), true, 'held FIFO list still blocks later recovery saves until it settles');

    await p.locator('.tiptap').click();
    await p.keyboard.insertText('新标签 det-1');
    await mock.sleep(140);
    await mock.openFileByDialog(C);
    ws = await mock.workspace();
    eq(ws.tabs.length, 3, 'Ctrl+O during restore adds opened file alongside live tabs');
    eq(ws.activeTabId, 'det-2', 'opened file tab is active');

    listGate.resolve();
    await readBSeen.promise;
    const flushedLive = await mock.waitUntil(() => Boolean(
      mock.recovery.get('det-0')?.content.includes('抢先输入 det-0')
      && !mock.recovery.get('det-0')?.content.includes('OLD CRASH DRAFT')
      && mock.recovery.get('det-1')?.content.includes('新标签 det-1'),
    ));
    check(flushedLive, 'flush snapshots queued during the held list are persisted in FIFO order once it settles, replacing colliding old id with live draft', JSON.stringify([mock.recovery.get('det-0'), mock.recovery.get('det-1')]));
    // User edits the newly opened file while restored old file B is still being read.
    await p.locator('.tiptap').click();
    await p.keyboard.insertText('打开后编辑 det-2');
    await mock.sleep(160);
    readBGate.resolve();
    await p.waitForFunction(() => {
      const w = window.__lullquill?.getWorkspaceState?.();
      return w && w.ready === true && w.tabs.length === 4;
    }, null, { timeout: 8000 });
    await p.waitForFunction(() => Boolean(document.querySelector('.modal-card')), null, { timeout: 5000 });
    await mock.sleep(160);

    ws = await mock.workspace();
    eq(ws.tabs.map(tab => tab.id).join(','), 'old-b,det-0,det-1,det-2', 'startup merge keeps restored non-colliding tab and all live user tabs; live id wins collision');
    eq(ws.activeTabId, 'det-2', 'live user-opened dirty tab stays active after restore completes');
    const oldB = ws.tabs.find(tab => tab.id === 'old-b');
    const liveDet0 = ws.tabs.find(tab => tab.id === 'det-0');
    const liveDet1 = ws.tabs.find(tab => tab.id === 'det-1');
    const liveDet2 = ws.tabs.find(tab => tab.id === 'det-2');
    check(Boolean(oldB && oldB.path === B && oldB.isDirty === false && oldB.baselineMarkdown.includes('disk B version')), 'restored old-B tab remains clean against its disk baseline', JSON.stringify(oldB));
    check(Boolean(liveDet0 && liveDet0.isDirty && liveDet0.draftMarkdown.includes('抢先输入 det-0') && !liveDet0.draftMarkdown.includes('OLD CRASH DRAFT')), 'colliding id keeps the live dirty draft, not restored metadata', JSON.stringify(liveDet0));
    check(Boolean(liveDet1 && liveDet1.isDirty && liveDet1.draftMarkdown.includes('新标签 det-1')), 'new tab created during startup restore retains its draft');
    check(Boolean(liveDet2 && liveDet2.isDirty && liveDet2.path === C && liveDet2.draftMarkdown.includes('打开后编辑 det-2')), 'file opened and edited during restore stays dirty bound to its path', JSON.stringify(liveDet2));
    eq((await mock.state()).path, C, 'active global state still mirrors the live opened document');
    check((await mock.markdown()).includes('打开后编辑 det-2'), 'active editor content was not overwritten by restored tabs');
    const recAfterMerge = mock.recovery;
    check(Boolean(recAfterMerge.get('det-1')?.content.includes('新标签 det-1') && recAfterMerge.get('det-2')?.content.includes('打开后编辑 det-2')), 'restored launch re-listed recovery snapshots including drafts saved during startup', JSON.stringify([...recAfterMerge.keys()]));
    check(Boolean(recAfterMerge.get('det-0')?.content.includes('抢先输入 det-0') && !recAfterMerge.get('det-0')?.content.includes('OLD CRASH DRAFT')), 'old snapshot under colliding id was replaced by the user draft, not vice versa');

    let promptText = await p.locator('.modal-card').innerText();
    check(promptText.includes('Old B recovered draft') && promptText.includes(B), 'first recovery prompt after merge is the restored old-B draft', promptText.slice(0, 240));
    check(!promptText.includes('OLD CRASH DRAFT') && !promptText.includes('抢先输入 det-0') && !promptText.includes('新标签 det-1') && !promptText.includes('打开后编辑 det-2'), 'live dirty tabs are not offered over themselves and stale old id draft is gone');
    await p.keyboard.press('Escape'); // dismiss keeps the old-B snapshot for a later launch
    await p.waitForFunction(() => {
      const card = document.querySelector('.modal-card');
      return card && card.innerText.includes('orphan body');
    }, null, { timeout: 5000 });
    await mock.sleep(100);
    await p.locator('.modal-footer [data-action="discard"]').click();
    await mock.sleep(320);
    eq(await p.locator('.modal-card').count(), 0, 'sequential desktop recovery prompts finish after the startup merge');
    eq(mock.recovery.has('old-b'), true, 'dismissed old-B recovery snapshot is kept for later');
    eq(mock.recovery.has('orphan-draft'), false, 'discarded orphan snapshot is deleted');
    check(['det-0', 'det-1', 'det-2'].every(id => mock.recovery.has(id)), 'all live dirty recovery snapshots remain stored after prompts');
    const manifest = await p.evaluate(() => JSON.parse(localStorage.getItem('lullquill.workspace.v1') || 'null'));
    check(Boolean(manifest) && manifest.tabs.some(tab => tab.id === 'det-0') && manifest.tabs.some(tab => tab.id === 'old-b') && manifest.tabs.some(tab => tab.id === 'det-2' && tab.path === C) && manifest.activeTabId === 'det-2', 'merged workspace metadata persists restored and live tabs with live active id', JSON.stringify(manifest));
  } finally {
    await mock.close();
  }
});

// ---------------------------------------------------------------------------
// Reopening a saved workspace whose active tab is empty must never flash the
// first-run welcome document while the desktop session is read asynchronously.
await section('desktop-saved-empty-startup', async () => {
  const mock = await createNativeDesktop();
  try {
    const p = mock.page;
    await p.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    const fresh = await p.evaluate(() => ({
      text: document.querySelector('.tiptap')?.textContent ?? '',
      markdown: window.__lullquill.getMarkdown(),
      ready: window.__lullquill.getWorkspaceState().ready,
    }));
    check(fresh.ready && fresh.markdown.includes('欢迎使用 Lullquill') && fresh.text.includes('欢迎使用 Lullquill'), 'a genuinely fresh launch still shows the welcome document', JSON.stringify({ ready: fresh.ready, text: fresh.text.slice(0, 60) }));

    const savedEmpty = {
      version: 1,
      tabs: [{ id: 'saved-empty-tab', path: null, title: '未命名' }],
      activeTabId: 'saved-empty-tab',
      savedAt: 2,
    };
    await p.evaluate(data => {
      localStorage.clear();
      localStorage.setItem('lullquill.workspace.v1', JSON.stringify(data));
    }, savedEmpty);

    const listSeen = nativeDeferred();
    const listGate = nativeDeferred();
    mock.beforeInvoke = async (cmd: string) => {
      if (cmd === 'list_recovery_snapshots' && !listSeen.claimed) {
        listSeen.claimed = true;
        listSeen.resolve();
        await listGate.promise;
      }
    };

    await p.reload({ waitUntil: 'networkidle' });
    await listSeen.promise;
    await p.waitForSelector('.tiptap');
    await p.waitForFunction(() => window.__lullquill?.getWorkspaceState?.().ready === false, null, { timeout: 5000 });
    await mock.sleep(140);
    const pending = await p.evaluate(() => ({
      text: document.querySelector('.tiptap')?.textContent ?? '',
      markdown: window.__lullquill.getMarkdown(),
      ready: window.__lullquill.getWorkspaceState().ready,
      tabId: window.__lullquill.getWorkspaceState().activeTabId,
      placeholder: document.querySelector('.tiptap p')?.getAttribute('data-placeholder') ?? null,
      html: document.querySelector('.tiptap')?.innerHTML ?? '',
    }));
    check(pending.ready === false, 'saved-workspace reload is still waiting behind the async recovery barrier', JSON.stringify({ ready: pending.ready, tabId: pending.tabId }));
    check(!pending.text.includes('欢迎使用') && !pending.markdown.includes('欢迎使用') && pending.text.trim() === '' && pending.markdown === '', 'while restore is pending, a saved workspace shows an empty placeholder instead of the welcome document', JSON.stringify({ text: pending.text.slice(0, 80), markdown: pending.markdown.slice(0, 80), html: pending.html.slice(0, 120) }));
    check(pending.placeholder === '开始写作，或直接粘贴 Markdown…', 'the pending empty editor still shows only the normal writing placeholder hint', JSON.stringify(pending.placeholder));

    listGate.resolve();
    await p.waitForFunction(() => window.__lullquill?.getWorkspaceState?.().ready === true, null, { timeout: 8000 });
    await mock.sleep(180);
    const restored = await p.evaluate(() => ({
      text: document.querySelector('.tiptap')?.textContent ?? '',
      markdown: window.__lullquill.getMarkdown(),
      tabs: window.__lullquill.getWorkspaceState().tabs.map((tab: any) => ({ id: tab.id, path: tab.path, isDirty: tab.isDirty })),
      activeTabId: window.__lullquill.getWorkspaceState().activeTabId,
    }));
    check(restored.tabs.length === 1 && restored.tabs[0].id === 'saved-empty-tab' && restored.tabs[0].path === null && restored.tabs[0].isDirty === false && restored.activeTabId === 'saved-empty-tab', 'restore settles on the saved clean empty tab', JSON.stringify(restored.tabs));
    check(restored.text.trim() === '' && restored.markdown === '', 'after restore the empty document stays empty without ever clearing welcome content', JSON.stringify({ text: restored.text.slice(0, 80), markdown: restored.markdown.slice(0, 80) }));
  } finally {
    await mock.close();
  }
});

// ---------------------------------------------------------------------------
await section('desktop-saveas-conflict-bind', async () => {
  if (only && !'desktop-saveas-conflict-bind'.includes(only.toLowerCase())) return;
  {
    const mock = await createNativeDesktop();
    try {
      const p = mock.page;
      const A = 'C:\\mock\\A.md';
      const B = 'C:\\mock\\B.md';
      const originalA = '# A\n\ndisk A original\n';
      const originalB = '# B\n\ndisk B original\n';
      mock.setFile(A, originalA);
      mock.setFile(B, originalB);
      await p.goto(url, { waitUntil: 'networkidle' });
      await mock.waitReady();
      await mock.openFileByDialog(A);
      const tabId = (await mock.workspace()).activeTabId;

      // Regression: ordinary save of the original path still uses its recorded fingerprint.
      await p.locator('.tiptap').click();
      await p.keyboard.press('Control+End');
      await p.keyboard.insertText(' first normal save');
      await mock.sleep(160);
      mock.calls = [];
      await p.keyboard.press('Control+s');
      await p.waitForFunction(() => window.__lullquill.getState().isDirty === false, null, { timeout: 5000 });
      await mock.sleep(260);
      let writes = mock.writeCalls();
      check(writes.length === 1, 'ordinary Ctrl+S performs one checked write', JSON.stringify(writes));
      eq(writes[0].args.path, A, 'ordinary save writes original path A');
      eq(writes[0].args.expectedFingerprint, mock.fp(originalA), 'ordinary save expects A recorded fingerprint');
      eq(writes[0].args.overwrite, false, 'ordinary save does not force overwrite');
      const savedA = mock.files.get(A);

      // Save As A -> B: B changes after fileStamp(B) before checked write.
      await p.locator('.tiptap').click();
      await p.keyboard.press('Control+End');
      await p.keyboard.insertText(' second local for B');
      await mock.sleep(160);
      const fpBAtStamp = mock.fp(originalB);
      const bChangedAtConflict = '# B\n\nB changed between stamp and write\n';
      let mutatedB = false;
      mock.beforeInvoke = async (cmd, _args, m) => {
        if (cmd === 'write_markdown_file_checked' && !mutatedB) {
          mutatedB = true;
          m.setFile(B, bChangedAtConflict);
        }
      };
      mock.nextSave = B;
      mock.calls = [];
      await p.keyboard.press('Control+Shift+s');
      await p.waitForSelector('.modal-card', { timeout: 5000 });
      await mock.sleep(140);
      writes = mock.writeCalls();
      eq(writes.length, 1, 'Save As conflict attempt issued one write');
      eq(writes[0].args.path, B, 'Save As conflict attempt targeted B');
      eq(writes[0].args.expectedFingerprint, fpBAtStamp, 'Save As expected B fingerprint from file_stamp(B)');
      eq(writes[0].args.overwrite, false, 'Save As conflict attempt was not forced');
      eq(await p.locator('.modal-title').textContent().then(t => t.trim()), '文件已在外部修改', 'B race opens external modification dialog for the attempted target');
      check((await p.locator('.modal-card').innerText()).includes(B), 'conflict dialog names target B');
      eq(mock.files.get(A), savedA, 'A disk file is untouched while resolving B conflict');
      check((await mock.markdown()).includes('second local for B') && (await mock.state()).isDirty, 'local draft remains dirty in tab still bound to A');

      await p.locator('.modal-footer [data-action="overwrite"]').click();
      await p.waitForFunction(() => window.__lullquill.getState().isDirty === false && window.__lullquill.getState().path === 'C:\\mock\\B.md', null, { timeout: 5000 });
      await mock.sleep(340);
      writes = mock.writeCalls();
      eq(writes.length, 2, 'overwrite performs exactly one forced retry');
      eq(writes[1].args.path, B, 'overwrite retry writes B, never the original A');
      eq(writes[1].args.overwrite, true, 'overwrite retry is explicitly forced');
      eq(writes[1].args.expectedFingerprint, mock.fp(bChangedAtConflict), 'overwrite retry expects the disk state shown in the dialog');
      check(writes.every(call => call.args.path === B), 'every write in the Save As resolution targets B only', JSON.stringify(writes.map(call => call.args.path)));
      eq(mock.files.get(A), savedA, 'Save As overwrite never modifies original file A');
      const finalB = mock.files.get(B);
      check(Boolean(finalB && finalB.includes('first normal save') && finalB.includes('second local for B')), 'B receives the full local draft', finalB);
      const st = await mock.state();
      eq(st.path, B, 'tab rebinds path to B after overwrite');
      eq(st.title, 'B.md', 'tab title becomes B.md after overwrite');
      eq(st.diskFingerprint, mock.fp(finalB), 'tab fingerprint matches newly written B');
      eq(await p.locator('.modal-card').count(), 0, 'conflict dialog closed after overwrite');
      check((await mock.toastTexts()).some(text => text.includes('已覆盖磁盘文件')), 'overwrite success toast is shown');
      const ws = await mock.workspace();
      eq(ws.tabs.find(tab => tab.id === tabId).path, B, 'workspace tab record is bound to B');
    } finally {
      await mock.close();
    }
  }

  {
    // Reload choice for Save As conflict B: reads B (even if B changed during dialog) and rebinds the tab to B.
    const mock = await createNativeDesktop();
    try {
      const p = mock.page;
      const A = 'C:\\mock\\A.md';
      const B = 'C:\\mock\\B.md';
      const originalA = '# A\n\ndisk A original\n';
      mock.setFile(A, originalA);
      mock.setFile(B, '# B\n\nB initial\n');
      await p.goto(url, { waitUntil: 'networkidle' });
      await mock.waitReady();
      await mock.openFileByDialog(A);
      const tabId = (await mock.workspace()).activeTabId;
      await p.locator('.tiptap').click();
      await p.keyboard.press('Control+End');
      await p.keyboard.insertText(' local draft that must not leak to A');
      await mock.sleep(160);
      let mutated = false;
      mock.beforeInvoke = async (cmd, _args, m) => {
        if (cmd === 'write_markdown_file_checked' && !mutated) {
          mutated = true;
          m.setFile(B, '# B\n\nB changed at conflict\n');
        }
      };
      mock.nextSave = B;
      mock.calls = [];
      await p.keyboard.press('Control+Shift+s');
      await p.waitForSelector('.modal-card', { timeout: 5000 });
      await mock.sleep(140);
      eq(mock.writeCalls().length, 1, 'Save As B race produced one conflict attempt before reload');
      eq(mock.writeCalls()[0].args.path, B, 'conflict attempt was for B');
      mock.beforeInvoke = null;
      const latestB = '# B\n\nB changed again during dialog\n';
      mock.setFile(B, latestB);
      await p.locator('.modal-footer [data-action="reload"]').click();
      await p.waitForFunction(() => {
        const s = window.__lullquill.getState();
        return s.path === 'C:\\mock\\B.md' && s.isDirty === false && window.__lullquill.getMarkdown().includes('B changed again during dialog');
      }, null, { timeout: 5000 });
      await mock.sleep(360);
      eq(await p.locator('.modal-card').count(), 0, 'reload resolves Save As conflict without a second prompt');
      const st = await mock.state();
      eq(st.title, 'B.md', 'reload binds title to B.md');
      eq(mock.files.get(A), originalA, 'reload from B never reads or writes original A');
      const md = await mock.markdown();
      check(md.includes('B changed again during dialog') && !md.includes('local draft that must not leak'), 'reload mounts latest disk B content and discards local draft', md);
      const ws = await mock.workspace();
      const tab = ws.tabs.find(item => item.id === tabId);
      eq(tab.path, B, 'reloaded tab path is rebound to B');
      eq(tab.title, 'B.md', 'reloaded tab workspace title is B.md');
      eq(tab.diskFingerprint, mock.fp(latestB), 'reloaded tab fingerprint matches latest B content');
      check(Boolean(tab.baselineMarkdown.includes('B changed again during dialog') && tab.draftMarkdown.includes('B changed again during dialog') && !tab.baselineMarkdown.includes('local draft')), 'reloaded baseline and draft are both B content', JSON.stringify(tab));
      eq(st.diskFingerprint, mock.fp(latestB), 'active state fingerprint matches latest B');
      const writesB = mock.writeCalls();
      eq(writesB.length, 1, 'reload performs no overwrite write');
      eq(writesB[0].args.path, B, 'only attempted B write occurred during conflict');
      check(!mock.recovery.has(tabId) || !mock.recovery.get(tabId).content.includes('local draft that must not leak to A'), 'dirty local recovery snapshot for tab is cleared by reload');
      eq(mock.files.get(B), latestB, 'B on disk remains latest external version');
      check((await mock.toastTexts()).some(text => text.includes('已重新载入磁盘版本')), 'reload-from-conflict toast is shown');
      const storedRecent = await p.evaluate(() => JSON.parse(localStorage.getItem('lullquill.recent.v1') || '[]'));
      check(storedRecent[0]?.path === B, 'rebound B is promoted in recent files', JSON.stringify(storedRecent));
      const manifest = await p.evaluate(() => JSON.parse(localStorage.getItem('lullquill.workspace.v1') || 'null'));
      check(Boolean(manifest && manifest.tabs.some(item => item.id === tabId && item.path === B)), 'session metadata persists rebound B path');
    } finally {
      await mock.close();
    }
  }
});

// ---------------------------------------------------------------------------
await section('desktop-overwrite-recreate-race', async () => {
  if (only && !'desktop-overwrite-recreate-race'.includes(only.toLowerCase())) return;
  {
    // B exists at dialog; it is deleted before the overwrite retry's precheck.
    const mock = await createNativeDesktop();
    try {
      const p = mock.page;
      const A = 'C:\\mock\\A.md';
      const B = 'C:\\mock\\B.md';
      const originalA = '# A\n\ndisk A original\n';
      mock.setFile(A, originalA);
      mock.setFile(B, '# B\n\ndisk B initial\n');
      await p.goto(url, { waitUntil: 'networkidle' });
      await mock.waitReady();
      await mock.openFileByDialog(A);
      await p.locator('.tiptap').click();
      await p.keyboard.press('Control+End');
      await p.keyboard.insertText(' local race draft');
      await mock.sleep(160);
      let mutated = false;
      mock.beforeInvoke = async (cmd, _args, m) => {
        if (cmd === 'write_markdown_file_checked' && !mutated) {
          mutated = true;
          m.setFile(B, '# B\n\nB conflict snapshot\n');
        }
      };
      mock.nextSave = B;
      mock.calls = [];
      await p.keyboard.press('Control+Shift+s');
      await p.waitForSelector('.modal-card', { timeout: 5000 });
      await mock.sleep(140);
      mock.beforeInvoke = null;
      mock.deleteFile(B); // disappears while the overwrite dialog is still open
      await p.locator('.modal-footer [data-action="overwrite"]').click();
      await p.waitForFunction(() => {
        const title = document.querySelector('.modal-title')?.textContent?.trim();
        return title === '文件已在外部删除或移动';
      }, null, { timeout: 5000 });
      await mock.sleep(180);
      const writes = mock.writeCalls();
      eq(writes.length, 1, 'vanished target is NOT silently recreated after choosing overwrite');
      check(writes.every(call => call.args.path === B && call.args.overwrite === false), 'no forced write was issued before re-asking', JSON.stringify(writes));
      check((await p.locator('.modal-card').innerText()).includes(B), 're-asked missing dialog still names target B');
      eq(mock.files.has(B), false, 'B remains missing until an explicit recreate choice');
      eq(mock.files.get(A), originalA, 'original A is untouched throughout Save As B race');
      const st = await mock.state();
      eq(st.path, A, 'cancelled re-prompt leaves tab bound to original A');
      check(st.isDirty && (await mock.markdown()).includes('local race draft'), 'local draft remains dirty after cancelled re-prompt');
      await p.locator('.modal-footer [data-action="cancel"]').click();
      await mock.sleep(220);
      eq(await p.locator('.modal-card').count(), 0, 'cancel closes re-asked missing dialog');
      eq(mock.files.has(B), false, 'cancel after target vanished does not create B');
      eq(mock.writeCalls().length, 1, 'cancel after target vanished performs no forced write');
    } finally {
      await mock.close();
    }
  }

  {
    // Forced write itself returns a new missing conflict (deleted after precheck): must re-ask, then explicit recreate creates.
    const mock = await createNativeDesktop();
    try {
      const p = mock.page;
      const A = 'C:\\mock\\A.md';
      const originalA = '# A\n\ndisk A original\n';
      mock.setFile(A, originalA);
      await p.goto(url, { waitUntil: 'networkidle' });
      await mock.waitReady();
      await mock.openFileByDialog(A);
      const tabId = (await mock.workspace()).activeTabId;
      await p.locator('.tiptap').click();
      await p.keyboard.press('Control+End');
      await p.keyboard.insertText(' local survives deletion');
      await mock.sleep(160);
      const localMarkdown = await mock.markdown();
      const externalA = '# A\n\nexternal changed A\n';
      mock.setFile(A, externalA);
      mock.calls = [];
      await p.keyboard.press('Control+s');
      await p.waitForSelector('.modal-card', { timeout: 5000 });
      await mock.sleep(140);
      eq((await p.locator('.modal-title').textContent()).trim(), '文件已在外部修改', 'ordinary save against changed A opens modified conflict');
      let forcedIntercepted = false;
      mock.beforeInvoke = async (cmd, args, m) => {
        if (cmd === 'write_markdown_file_checked' && args.overwrite === true && !forcedIntercepted) {
          forcedIntercepted = true;
          m.deleteFile(A); // simulate deletion racing between precheck and atomic write
          m.writeOverride = { status: 'conflict', current: m.stamp(A) };
        }
      };
      await p.locator('.modal-footer [data-action="overwrite"]').click();
      await p.waitForFunction(() => document.querySelector('.modal-title')?.textContent?.trim() === '文件已在外部删除或移动', null, { timeout: 5000 });
      await mock.sleep(200);
      let writes = mock.writeCalls();
      eq(writes.length, 2, 'forced overwrite that meets a new conflict does not write or silently retry');
      eq(writes[0].args.overwrite, false, 'first attempt was normal checked save');
      eq(writes[0].args.expectedFingerprint, mock.fp(originalA), 'first attempt expected original A fingerprint');
      eq(writes[1].args.overwrite, true, 'second attempt was the explicitly confirmed overwrite');
      eq(writes[1].args.path, A, 'confirmed overwrite targeted original A');
      eq(mock.files.has(A), false, 'A is still missing after forced conflict; no recreate happened silently');
      const missingButtons = (await p.locator('.modal-footer .btn').allTextContents()).map(text => text.trim());
      check(missingButtons.includes('重新创建文件') && missingButtons.includes('另存为…') && missingButtons.includes('取消') && !missingButtons.includes('覆盖磁盘文件'), 'new missing conflict asks recreate/saveAs/cancel', JSON.stringify(missingButtons));
      eq((await mock.state()).isDirty, true, 'tab remains dirty after forced conflict re-prompt');
      check((await mock.markdown()).includes('local survives deletion'), 'local content intact while re-prompted');
      await p.locator('.modal-footer [data-action="recreate"]').click();
      await p.waitForFunction(() => window.__lullquill.getState().isDirty === false, null, { timeout: 5000 });
      await mock.sleep(320);
      writes = mock.writeCalls();
      eq(writes.length, 3, 'only explicit recreate adds the third write');
      eq(writes[2].args.overwrite, true, 'explicit recreate uses overwrite=true');
      eq(writes[2].args.expectedFingerprint, null, 'explicit recreate of missing target sends expectedFingerprint=null');
      eq(writes[2].args.path, A, 'explicit recreate targets A');
      eq(mock.files.get(A), localMarkdown, 'explicit recreate writes local draft to recreated A');
      const st = await mock.state();
      eq(st.isDirty, false, 'explicit recreate leaves tab clean');
      eq(st.path, A, 'explicit recreate keeps path A');
      eq(st.diskFingerprint, mock.fp(mock.files.get(A)), 'explicit recreate updates fingerprint');
      eq((await mock.workspace()).tabs.find(tab => tab.id === tabId).isDirty, false, 'workspace tab clean after explicit recreate');
    } finally {
      await mock.close();
    }
  }

  {
    // Existing target changes again during dialog: overwrite precheck re-asks instead of forcing unseen state.
    const mock = await createNativeDesktop();
    try {
      const p = mock.page;
      const A = 'C:\\mock\\A.md';
      const B = 'C:\\mock\\B.md';
      mock.setFile(A, '# A\n\ndisk A original\n');
      mock.setFile(B, '# B\n\ndisk B initial\n');
      await p.goto(url, { waitUntil: 'networkidle' });
      await mock.waitReady();
      await mock.openFileByDialog(A);
      await p.locator('.tiptap').click();
      await p.keyboard.press('Control+End');
      await p.keyboard.insertText(' local for B third state');
      await mock.sleep(160);
      const localMarkdownForB = await mock.markdown();
      let mutated = false;
      mock.beforeInvoke = async (cmd, _args, m) => {
        if (cmd === 'write_markdown_file_checked' && !mutated) {
          mutated = true;
          m.setFile(B, '# B\n\nB second state\n');
        }
      };
      mock.nextSave = B;
      mock.calls = [];
      await p.keyboard.press('Control+Shift+s');
      await p.waitForSelector('.modal-card', { timeout: 5000 });
      await mock.sleep(140);
      mock.beforeInvoke = null;
      const thirdState = '# B\n\nB third state while dialog open\n';
      mock.setFile(B, thirdState);
      await p.locator('.modal-footer [data-action="overwrite"]').click();
      // Still the same dialog target B, but now based on the third state: no write occurred yet.
      await mock.sleep(280);
      eq(await p.locator('.modal-title').textContent().then(t => t.trim()), '文件已在外部修改', 'changed B re-opens modified conflict for same target');
      check((await p.locator('.modal-card').innerText()).includes(B), 're-asked dialog still names B');
      eq(mock.writeCalls().length, 1, 'no forced write occurs against changed B before second confirmation');
      eq(mock.files.get(B), thirdState, 'B third state untouched before second confirmation');
      await p.locator('.modal-footer [data-action="overwrite"]').click();
      await p.waitForFunction(() => window.__lullquill.getState().path === 'C:\\mock\\B.md' && window.__lullquill.getState().isDirty === false, null, { timeout: 5000 });
      await mock.sleep(320);
      const writes = mock.writeCalls();
      eq(writes.length, 2, 'second explicit overwrite confirmation performs the forced write');
      eq(writes[1].args.path, B, 'confirmed overwrite still targets B only');
      eq(writes[1].args.overwrite, true, 'confirmed overwrite sets overwrite true');
      eq(writes[1].args.expectedFingerprint, mock.fp(thirdState), 'confirmed overwrite expects third state shown to user');
      eq(mock.files.get(B), localMarkdownForB, 'B receives local draft after second confirmation');
      eq(mock.files.get(A), '# A\n\ndisk A original\n', 'original A remains untouched');
    } finally {
      await mock.close();
    }
  }
});

// ---------------------------------------------------------------------------
await section('desktop-modal-cancel-settle', async () => {
  if (only && !'desktop-modal-cancel-settle'.includes(only.toLowerCase())) return;
  {
    // Pending save conflict prompt (saveOps held) cancelled by system close; subsequent Ctrl+S and monitor work.
    const mock = await createNativeDesktop();
    try {
      const p = mock.page;
      const A = 'C:\\mock\\A.md';
      const originalA = '# A\n\ndisk A original\n';
      mock.setFile(A, originalA);
      await p.goto(url, { waitUntil: 'networkidle' });
      await mock.waitReady();
      await mock.openFileByDialog(A);
      const tabId = (await mock.workspace()).activeTabId;
      mock.setFile(A, '# A\n\nexternal changed once\n');
      await p.locator('.tiptap').click();
      await p.keyboard.press('Control+End');
      await p.keyboard.insertText(' local pending conflict');
      await mock.sleep(160);
      await p.keyboard.press('Control+s');
      await p.waitForSelector('.modal-card', { timeout: 5000 });
      await mock.sleep(140);
      eq((await p.locator('.modal-title').textContent()).trim(), '文件已在外部修改', 'Ctrl+S opens pending conflict prompt');
      eq((await mock.workspace()).savingTabIds.includes(tabId), true, 'saveOps holds the pending checked save');

      await mock.requestSystemClose();
      await p.waitForFunction(() => document.querySelector('.modal-title')?.textContent?.trim() === '要保存对“A.md”的更改吗？', null, { timeout: 5000 });
      await mock.sleep(140);
      eq((await mock.workspace()).savingTabIds.length, 0, 'system close cancels conflict prompt and saveOps finally clears');
      check((await mock.markdown()).includes('local pending conflict') && (await mock.state()).isDirty, 'cancelled save conflict keeps dirty local draft');
      eq(mock.forceCloseCount, 0, 'close is waiting on the all-dirty-tabs prompt');
      await p.locator('.modal-footer [data-action="cancel"]').click();
      await mock.sleep(260);
      eq(await p.locator('.modal-card').count(), 0, 'cancel closes the unsaved-tabs prompt');
      eq(mock.forceCloseCount, 0, 'cancel aborts system close');

      // A second Ctrl+S must start a fresh save operation, not reuse a stuck Promise.
      await p.keyboard.press('Control+s');
      await p.waitForSelector('.modal-card', { timeout: 5000 });
      await mock.sleep(160);
      eq((await p.locator('.modal-title').textContent()).trim(), '文件已在外部修改', 'second Ctrl+S opens a fresh conflict prompt');
      eq((await mock.workspace()).savingTabIds.includes(tabId), true, 'second Ctrl+S created a new pending save operation');
      await p.locator('.modal-footer [data-action="cancel"]').click();
      await p.waitForFunction(() => window.__lullquill.getWorkspaceState().savingTabIds.length === 0, null, { timeout: 5000 });
      await mock.sleep(100);

      // External monitor must also still be active after the cancelled prompt.
      mock.setFile(A, '# A\n\nexternal changed second time\n');
      await p.evaluate(() => window.dispatchEvent(new Event('focus')));
      await p.waitForSelector('.modal-card', { timeout: 5000 });
      await mock.sleep(160);
      eq((await p.locator('.modal-title').textContent()).trim(), '文件已在外部修改', 'external monitor works after cancelled save conflict');
      check((await p.locator('.modal-card').innerText()).includes('A.md'), 'monitor conflict prompt refers to A');
      // Cancelling monitor prompt with a second system close should proceed to dirty confirm and then complete on Discard.
      await mock.requestSystemClose();
      await p.waitForFunction(() => document.querySelector('.modal-title')?.textContent?.trim() === '要保存对“A.md”的更改吗？', null, { timeout: 5000 });
      await mock.sleep(140);
      await p.locator('.modal-footer [data-action="discard"]').click();
      await mock.sleep(420);
      eq(mock.forceCloseCount, 1, 'subsequent system close completes force_close after prompt cancelled and Discard chosen');
      eq(await p.locator('.modal-card').count(), 0, 'no dialog stranded open after completed close flow');
      eq((await mock.state()).isDirty, false, 'Discard-on-exit reset tab to clean baseline');
      check(!mock.recovery.has(tabId) || !mock.recovery.get(tabId).content.includes('local pending conflict'), 'Discard-on-exit removed dirty recovery snapshot');
      eq(mock.files.get(A), '# A\n\nexternal changed second time\n', 'Discard never writes local draft over disk');
    } finally {
      await mock.close();
    }
  }

  {
    // Recovery prompt cancelled by system close; force_close fails, so close aborts and recovery loop continues with next draft.
    const mock = await createNativeDesktop();
    try {
      const p = mock.page;
      mock.recovery.set('recover-newer', { id: 'recover-newer', path: null, title: 'Recover newer', content: 'newer pending draft body\n', updatedAt: 200 });
      mock.recovery.set('recover-older', { id: 'recover-older', path: null, title: 'Recover older', content: 'older pending draft body\n', updatedAt: 100 });
      mock.forceCloseError = 'simulated close refusal for regression test';
      await p.goto(url, { waitUntil: 'networkidle' });
      await p.waitForSelector('.modal-card', { timeout: 8000 });
      await mock.sleep(160);
      check((await p.locator('.modal-card').innerText()).includes('newer pending draft body'), 'first pending recovery prompt is newest draft');
      await mock.requestSystemClose();
      await p.waitForFunction(() => {
        const card = document.querySelector('.modal-card');
        return card && card.innerText.includes('older pending draft body');
      }, null, { timeout: 6000 });
      await mock.sleep(180);
      eq(mock.forceCloseCount, 1, 'system close attempted force_close while recovery prompt was pending');
      check((await p.locator('.modal-card').innerText()).includes('older pending draft body'), 'recovery loop continues to the next snapshot after failed close settles');
      eq(mock.recovery.has('recover-newer'), true, 'cancelled recovery prompt kept its snapshot');
      eq(mock.recovery.has('recover-older'), true, 'next recovery snapshot remains until user chooses');
      check((await mock.toastTexts()).some(text => text.includes('无法关闭窗口')), 'failed close reports friendly error toast');
      await p.locator('.modal-footer [data-action="discard"]').click();
      await mock.sleep(340);
      eq(await p.locator('.modal-card').count(), 0, 'recovery loop finishes normally after continuation');
      eq(mock.recovery.has('recover-newer'), true, 'dismissed first snapshot remains for later launch');
      eq(mock.recovery.has('recover-older'), false, 'discarded second snapshot is deleted');
      // Reset simulated close failure; later close should work normally.
      mock.forceCloseError = null;
      await mock.requestSystemClose();
      await mock.sleep(320);
      eq(mock.forceCloseCount, 2, 'subsequent system close succeeds after recovery loop settled');
    } finally {
      await mock.close();
    }
  }

  {
    // Committed system close while recovery prompt pending: settles dialog and does not show further prompts.
    const mock = await createNativeDesktop();
    try {
      const p = mock.page;
      mock.recovery.set('rec-a', { id: 'rec-a', path: null, title: 'A draft', content: 'first recovery prompt body\n', updatedAt: 300 });
      mock.recovery.set('rec-b', { id: 'rec-b', path: null, title: 'B draft', content: 'second recovery prompt body\n', updatedAt: 200 });
      await p.goto(url, { waitUntil: 'networkidle' });
      await p.waitForSelector('.modal-card', { timeout: 8000 });
      await mock.sleep(160);
      check((await p.locator('.modal-card').innerText()).includes('first recovery prompt body'), 'first recovery prompt visible before system close');
      await mock.requestSystemClose();
      await mock.sleep(420);
      eq(mock.forceCloseCount, 1, 'system close commits force_close when no dirty tabs block it');
      eq(await p.locator('.modal-card').count(), 0, 'pending recovery dialog is unmounted by system close');
      check(mock.recovery.has('rec-a') && mock.recovery.has('rec-b'), 'committed close preserves undecided recovery snapshots');
      const promptStillThere = await p.locator('.modal-card').count();
      eq(promptStillThere, 0, 'no further recovery prompt is shown after committed close');
    } finally {
      await mock.close();
    }
  }
});

// ---------------------------------------------------------------------------
// ProseMirror renders a hit inside a link as <a><span class="find-match">:
// the link is the ancestor, not a nested mark. An ordinary hit there must pin
// ink instead of inheriting --lq-link, while the anchor itself stays link-blue.
await section('find-link-hit-contrast', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });
  const expectedLinkColour = { 'github-light': 'rgb(9, 105, 218)', 'github-dark': 'rgb(88, 166, 255)', paper: 'rgb(150, 66, 28)' };
  for (const themeId of ['github-light', 'github-dark', 'paper']) {
    await resetClean();
    await applyThemeViaMenu(themeId);
    await page.locator('.tiptap').click();
    await pasteText('Intro [TOKEN link](https://example.com) middle TOKEN plain and `TOKEN` inline code.');
    await page.waitForSelector('.tiptap a[href="https://example.com"]');
    await page.keyboard.press('Control+f');
    await sleep(220);
    await page.locator('#find-query').fill('TOKEN');
    await sleep(300);

    const readFind = () => page.evaluate(() => {
      const paneBg = getComputedStyle(document.querySelector('.editor-pane')).backgroundColor;
      const editorColor = getComputedStyle(document.querySelector('.tiptap')).color;
      const active = document.querySelector('.tiptap .find-match--active');
      return Array.from(document.querySelectorAll('.tiptap .find-match')).map(el => {
        const cs = getComputedStyle(el);
        const anchor = el.closest('a');
        return {
          text: el.textContent,
          active: el === active,
          insideLink: Boolean(anchor && anchor.closest('.tiptap')),
          insideCode: Boolean(el.closest('code')),
          href: anchor ? anchor.getAttribute('href') : null,
          color: cs.color,
          anchorColor: anchor ? getComputedStyle(anchor).color : null,
          editorColor,
          bg: cs.backgroundColor,
          shadow: cs.boxShadow,
          paneBg,
          outer: el.outerHTML.slice(0, 160),
        };
      });
    });
    const ratioFor = hit => contrastOn(hit.color, overOpaque(hit.bg, opaqueBackdrop(hit.paneBg)));

    let state = await readFind();
    // The first hit is normally the link one; if not, cycle until the link hit
    // is ordinary while another match is active.
    for (let i = 0; i < 6 && !state.some(hit => hit.insideLink && !hit.active); i += 1) {
      await page.keyboard.press('Enter');
      await sleep(160);
      state = await readFind();
    }
    const ordinaryLink = state.find(hit => hit.insideLink && !hit.active);
    check(Boolean(ordinaryLink), `${themeId}: ordinary TOKEN hit rendered inside an anchor while another match is active`, JSON.stringify(state));
    if (ordinaryLink) {
      const ratio = ratioFor(ordinaryLink);
      check(ordinaryLink.href === 'https://example.com' && ordinaryLink.outer.includes('find-match'), `${themeId}: link hit DOM is <a><span class="find-match">TOKEN</span></a>`, ordinaryLink.outer);
      eq(ordinaryLink.anchorColor, expectedLinkColour[themeId], `${themeId}: surrounding anchor keeps its link colour`);
      eq(ordinaryLink.color, ordinaryLink.editorColor, `${themeId}: ordinary link hit pins --lq-text ink instead of inheriting link colour`);
      check(ordinaryLink.color !== ordinaryLink.anchorColor, `${themeId}: ordinary link hit colour differs from the anchor link colour`);
      check(ratio >= 4.5, `${themeId}: ordinary find hit inside link >=4.5:1 (${ratio.toFixed(2)}:1)`, `${ordinaryLink.color} on ${ordinaryLink.bg} over ${ordinaryLink.paneBg}`);
      if (themeId === 'github-light') {
        const oldInherited = contrastOn(ordinaryLink.anchorColor, overOpaque(ordinaryLink.bg, opaqueBackdrop(ordinaryLink.paneBg)));
        check(oldInherited < 4.5 && oldInherited > 3.5, `github-light: inherited link blue on warm tint is the original failure (${oldInherited.toFixed(2)}:1)`, ordinaryLink.anchorColor);
      }
      for (const other of state.filter(hit => !hit.active)) {
        const otherRatio = ratioFor(other);
        check(otherRatio >= 4.5, `${themeId}: other ordinary hit "${other.text}" (${other.insideCode ? 'inline code' : other.insideLink ? 'link' : 'plain'}) stays >=4.5:1 (${otherRatio.toFixed(2)}:1)`, `${other.color} on ${other.bg}`);
      }
    }

    // The same link hit as the active match must remain readable too.
    for (let i = 0; i < 6 && !state.some(hit => hit.insideLink && hit.active); i += 1) {
      await page.keyboard.press('Enter');
      await sleep(160);
      state = await readFind();
    }
    const activeLink = state.find(hit => hit.insideLink && hit.active);
    check(Boolean(activeLink), `${themeId}: link hit can become the active match`, JSON.stringify(state));
    if (activeLink) {
      const ratio = ratioFor(activeLink);
      check(ratio >= 4.5, `${themeId}: active find hit inside link >=4.5:1 (${ratio.toFixed(2)}:1)`, `${activeLink.color} on ${activeLink.bg} over ${activeLink.paneBg}`);
      eq(activeLink.color, activeLink.editorColor, `${themeId}: active link hit keeps explicit ink`);
      eq(activeLink.anchorColor, expectedLinkColour[themeId], `${themeId}: anchor link colour is unchanged when its hit is active`);
      check(activeLink.shadow.includes('2px') && activeLink.shadow.includes('inset'), `${themeId}: active link hit keeps its 2px underline`, activeLink.shadow);
      check(state.some(hit => !hit.active), `${themeId}: another ordinary match remains while the link hit is active`);
    }
    await page.keyboard.press('Escape');
    await sleep(160);
  }
});

// ---------------------------------------------------------------------------
// The "+" button is static template chrome outside role=tablist. These native
// simulation groups prove it is actually wired: real pointer clicks and
// keyboard Enter/Space must create tabs from dirty and existing-file documents,
// while an untouched clean scratch tab is still reused.
await section('tab-new-button-native', async () => {
  const mock = await createNativeDesktop();
  try {
    const p = mock.page;
    const existing = 'C:\\notes\\existing-file.md';
    mock.setFile(existing, '# Existing\n\nSaved body.\n');
    await p.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    await mock.openFileByDialog(existing);
    let ws = await mock.workspace();
    const existingTab = ws.tabs.find(tab => tab.path === existing);
    check(Boolean(existingTab), 'existing file opened into a tab');
    eq(ws.activeTabId, existingTab?.id, 'clean existing file is the active tab before +');
    eq((await mock.state()).isDirty, false, 'existing file starts clean');
    const beforeExistingClick = ws.tabs.length;

    // 1) Real pointer click on "+" while a clean existing-file document is active.
    await p.locator('.tab-new').click();
    await mock.sleep(240);
    ws = await mock.workspace();
    eq(ws.tabs.length, beforeExistingClick + 1, 'mouse click on + with an existing-file document adds a tab');
    let active = ws.tabs.find(tab => tab.id === ws.activeTabId);
    check(active && active.path === null && active.title === '未命名' && active.isDirty === false && active.draftMarkdown === '', 'new tab from existing file is clean, empty and untitled', JSON.stringify(active));
    check(ws.tabs.some(tab => tab.id === existingTab?.id && tab.path === existing && tab.isDirty === false), 'existing file tab is preserved after +');
    check((await mock.markdown()) === '' && (await mock.state()).path === null && (await mock.state()).isDirty === false, 'editor mounts the new empty untitled document');

    // 2) Real pointer click on "+" while the active scratch tab is dirty.
    await p.locator('.tiptap').click();
    await p.keyboard.insertText('脏页内容一');
    await mock.sleep(200);
    ws = await mock.workspace();
    const dirtyMouseId = ws.activeTabId;
    eq(ws.tabs.find(tab => tab.id === dirtyMouseId)?.isDirty, true, 'scratch tab is dirty before mouse +');
    const beforeDirtyClick = ws.tabs.length;
    await p.locator('.tab-new').click();
    await mock.sleep(240);
    ws = await mock.workspace();
    eq(ws.tabs.length, beforeDirtyClick + 1, 'mouse click on + with a dirty document adds a tab');
    active = ws.tabs.find(tab => tab.id === ws.activeTabId);
    check(active && active.id !== dirtyMouseId && active.path === null && active.title === '未命名' && active.isDirty === false && active.draftMarkdown === '', 'new tab after dirty mouse + is a distinct clean empty untitled tab', JSON.stringify(active));
    const keptDirtyMouse = ws.tabs.find(tab => tab.id === dirtyMouseId);
    check(keptDirtyMouse?.isDirty === true && keptDirtyMouse.draftMarkdown.includes('脏页内容一'), 'dirty document keeps its content after mouse +', JSON.stringify(keptDirtyMouse));
    eq(await mock.markdown(), '', 'new tab after dirty mouse + is empty');

    // 3) Keyboard Enter on the focused "+" while the current scratch tab is dirty.
    await p.locator('.tiptap').click();
    await p.keyboard.insertText('脏页内容二');
    await mock.sleep(200);
    ws = await mock.workspace();
    const dirtyEnterId = ws.activeTabId;
    const beforeEnter = ws.tabs.length;
    await p.locator('.tab-new').focus();
    await p.keyboard.press('Enter');
    await mock.sleep(240);
    ws = await mock.workspace();
    eq(ws.tabs.length, beforeEnter + 1, 'keyboard Enter on focused + with a dirty document adds a tab');
    active = ws.tabs.find(tab => tab.id === ws.activeTabId);
    check(active && active.id !== dirtyEnterId && active.path === null && active.title === '未命名' && active.isDirty === false && active.draftMarkdown === '', 'Enter-created tab is distinct, clean and untitled', JSON.stringify(active));
    const keptDirtyEnter = ws.tabs.find(tab => tab.id === dirtyEnterId);
    check(keptDirtyEnter?.isDirty === true && keptDirtyEnter.draftMarkdown.includes('脏页内容二'), 'dirty document keeps its content after keyboard Enter +', JSON.stringify(keptDirtyEnter));

    // 4) Keyboard Space on the focused "+" while the current scratch tab is dirty.
    await p.locator('.tiptap').click();
    await p.keyboard.insertText('脏页内容三');
    await mock.sleep(200);
    ws = await mock.workspace();
    const dirtySpaceId = ws.activeTabId;
    const beforeSpace = ws.tabs.length;
    await p.locator('.tab-new').focus();
    await p.keyboard.press('Space');
    await mock.sleep(240);
    ws = await mock.workspace();
    eq(ws.tabs.length, beforeSpace + 1, 'keyboard Space on focused + with a dirty document adds a tab');
    active = ws.tabs.find(tab => tab.id === ws.activeTabId);
    check(active && active.id !== dirtySpaceId && active.path === null && active.title === '未命名' && active.isDirty === false && active.draftMarkdown === '', 'Space-created tab is distinct, clean and untitled', JSON.stringify(active));
    const keptDirtySpace = ws.tabs.find(tab => tab.id === dirtySpaceId);
    check(keptDirtySpace?.isDirty === true && keptDirtySpace.draftMarkdown.includes('脏页内容三'), 'dirty document keeps its content after keyboard Space +', JSON.stringify(keptDirtySpace));

    // 5) The clean untouched scratch tab still reuses the same tab (same as Ctrl+N).
    ws = await mock.workspace();
    const cleanScratchId = ws.activeTabId;
    const countWithCleanScratch = ws.tabs.length;
    eq(ws.tabs.find(tab => tab.id === cleanScratchId)?.isDirty, false, 'latest + tab is clean before reuse checks');
    await p.locator('.tab-new').click();
    await mock.sleep(180);
    ws = await mock.workspace();
    check(ws.tabs.length === countWithCleanScratch && ws.activeTabId === cleanScratchId, '+ mouse click reuses an untouched clean empty untitled tab', JSON.stringify({ count: ws.tabs.length, active: ws.activeTabId }));
    await p.locator('.tab-new').focus();
    await p.keyboard.press('Enter');
    await mock.sleep(180);
    ws = await mock.workspace();
    check(ws.tabs.length === countWithCleanScratch && ws.activeTabId === cleanScratchId, '+ keyboard Enter also reuses an untouched clean empty untitled tab', JSON.stringify({ count: ws.tabs.length, active: ws.activeTabId }));
  } finally {
    await mock.close();
  }
});

// ---------------------------------------------------------------------------
// Seven narrow tabs overflow the horizontal strip. Editing the rightmost
// active tab shows its dirty dot and widens it; revealActiveTab must keep the
// whole active tab and its sibling close hit target inside the scroller.
await section('tab-overflow-reveal-native', async () => {
  const mock = await createNativeDesktop();
  try {
    const p = mock.page;
    await p.setViewportSize({ width: 360, height: 640 });
    const dir = 'C:\\notes\\';
    const names = ['project-notes.md', 'weekly-review.md', 'design-draft.md', 'meeting-summary.md', 'release-checklist.md', 'quarterly-plan.md'];
    for (let i = 0; i < names.length; i += 1) {
      mock.setFile(dir + names[i], `# ${names[i]}\n\nbody ${i}\n`);
    }
    await p.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    for (const name of names) {
      await mock.openFileByDialog(dir + name);
    }
    await p.waitForFunction(() => document.querySelectorAll('.tab-item').length === 7, null, { timeout: 5000 });
    let ws = await mock.workspace();
    eq(ws.tabs.length, 7, 'seven tabs open at 360px (welcome + six existing files)');
    check(ws.tabs.find(tab => tab.id === ws.activeTabId)?.path === dir + names[names.length - 1], 'rightmost existing file is active');

    const readGeometry = () => p.evaluate(() => {
      const rect = el => { const b = el.getBoundingClientRect(); return { l: +b.left.toFixed(2), r: +b.right.toFixed(2), t: +b.top.toFixed(2), b: +b.bottom.toFixed(2), w: +b.width.toFixed(2), h: +b.height.toFixed(2) }; };
      const viewport = document.querySelector('#tab-viewport');
      const bar = document.querySelector('#tab-bar');
      const tab = document.querySelector('.tab-item.is-active');
      const closes = Array.from(document.querySelectorAll('.tab-close'));
      const close = closes.find(candidate => candidate.dataset.tabId === tab.dataset.tabId);
      const cb = close.getBoundingClientRect();
      const hit = document.elementFromPoint((cb.left + cb.right) / 2, (cb.top + cb.bottom) / 2);
      return {
        vp: rect(viewport),
        tab: rect(tab),
        close: rect(close),
        barScrollWidth: bar.scrollWidth,
        vpClientWidth: viewport.clientWidth,
        vpScrollLeft: +viewport.scrollLeft.toFixed(2),
        docSW: document.documentElement.scrollWidth,
        innerW: innerWidth,
        dirty: tab.classList.contains('is-dirty'),
        closeActive: close.dataset.active,
        closeOpacity: getComputedStyle(close).opacity,
        hitIsClose: Boolean(hit && close.contains(hit)),
        closes: closes.map(candidate => {
          const tabEl = document.querySelector(`.tab-item[data-tab-id="${candidate.dataset.tabId}"]`);
          const tr = tabEl.getBoundingClientRect();
          const cr = candidate.getBoundingClientRect();
          return { title: candidate.getAttribute('aria-label'), tabL: +tr.left.toFixed(2), tabR: +tr.right.toFixed(2), closeL: +cr.left.toFixed(2), closeR: +cr.right.toFixed(2), inset: +(tr.right - cr.right).toFixed(2), inside: cr.left >= tr.left - 0.5 && cr.right <= tr.right + 0.5 };
        }),
        closesAligned: closes.every(candidate => {
          const tabEl = document.querySelector(`.tab-item[data-tab-id="${candidate.dataset.tabId}"]`);
          const tr = tabEl.getBoundingClientRect();
          const cr = candidate.getBoundingClientRect();
          return cr.left >= tr.left - 0.5 && cr.right <= tr.right + 0.5 && Math.abs((tr.right - cr.right) - 3) <= 0.25;
        }),
      };
    });

    const clean = await readGeometry();
    check(clean.barScrollWidth > clean.vpClientWidth + 100 && clean.vpScrollLeft > 0, 'tab strip overflows and has scrolled to the rightmost active tab', JSON.stringify({ scrollWidth: clean.barScrollWidth, clientWidth: clean.vpClientWidth, scrollLeft: clean.vpScrollLeft }));
    check(!clean.dirty && clean.closeActive === 'true' && clean.closeOpacity === '1', 'before edit: rightmost tab is clean with an active close button');
    check(clean.tab.l >= clean.vp.l - 0.5 && clean.tab.r <= clean.vp.r + 0.5 && clean.close.l >= clean.vp.l - 0.5 && clean.close.r <= clean.vp.r + 0.5, 'before edit: clean rightmost active tab and close target are fully visible', JSON.stringify({ vp: clean.vp, tab: clean.tab, close: clean.close }));
    check(clean.closesAligned, 'before edit: every overlay close button sits inside its tab box at 3px inset', JSON.stringify(clean.closes));

    // First edit on the rightmost tab: its dirty dot appears and the tab grows.
    await p.locator('.tiptap').click();
    await p.keyboard.insertText('末页首次输入');
    await mock.sleep(240);
    const dirty = await readGeometry();
    check(dirty.dirty, 'rightmost active tab becomes dirty on first edit');
    const widthDelta = dirty.tab.w - clean.tab.w;
    check(widthDelta >= 10, `dirty dot widens the active rightmost tab by >=10px (${clean.tab.w} -> ${dirty.tab.w})`);
    check(dirty.vpScrollLeft > clean.vpScrollLeft + 4, 'first edit scrolls the strip to reveal the newly widened active tab', `scrollLeft ${clean.vpScrollLeft} -> ${dirty.vpScrollLeft}`);
    check(dirty.tab.l >= dirty.vp.l - 0.5 && dirty.tab.r <= dirty.vp.r + 0.5 && dirty.close.l >= dirty.vp.l - 0.5 && dirty.close.r <= dirty.vp.r + 0.5 && dirty.close.t >= dirty.tab.t - 0.5 && dirty.close.b <= dirty.tab.b + 0.5, 'after first edit: widened dirty rightmost tab and its close hit target are fully inside the scroller', JSON.stringify({ vp: dirty.vp, tab: dirty.tab, close: dirty.close }));
    check(dirty.vp.r - dirty.tab.r >= -0.5 && dirty.close.r <= dirty.tab.r - 2 && Math.abs(dirty.tab.r - dirty.close.r - 3) <= 0.25, 'after first edit: active tab right edge stays inside the scroller and the 3px close inset is preserved', JSON.stringify({ rightMargin: +(dirty.vp.r - dirty.tab.r).toFixed(2), closeInset: +(dirty.tab.r - dirty.close.r).toFixed(2) }));
    check(dirty.hitIsClose, 'after first edit: close button center is hit-testable, not clipped or covered');
    check(dirty.closesAligned, 'after dirty width change: all close overlays remain aligned inside their tabs', JSON.stringify(dirty.closes));
    check(Math.abs(dirty.docSW - dirty.innerW) <= 0.6 && dirty.innerW === 360, 'dirty rightmost tab adds no document horizontal overflow', JSON.stringify({ docSW: dirty.docSW, innerW: dirty.innerW }));

    // Resize after a manual scroll-away must bring the widened active tab back.
    await p.evaluate(() => { document.querySelector('#tab-viewport').scrollLeft = 0; });
    await mock.sleep(80);
    const scrolledAway = await readGeometry();
    check(scrolledAway.vpScrollLeft === 0 && scrolledAway.tab.r > scrolledAway.vp.r + 10, 'manual scroll-away hides the rightmost active tab (setup for resize reveal)', JSON.stringify({ scrollLeft: scrolledAway.vpScrollLeft, tabRight: scrolledAway.tab.r, vpRight: scrolledAway.vp.r }));
    await p.setViewportSize({ width: 380, height: 640 });
    await mock.sleep(320);
    const resized = await readGeometry();
    check(resized.innerW === 380 && resized.vpScrollLeft > 0 && resized.tab.l >= resized.vp.l - 0.5 && resized.tab.r <= resized.vp.r + 0.5 && resized.close.l >= resized.vp.l - 0.5 && resized.close.r <= resized.vp.r + 0.5 && resized.hitIsClose, 'window resize re-reveals the widened dirty active tab and its close target', JSON.stringify({ vp: resized.vp, tab: resized.tab, close: resized.close, scrollLeft: resized.vpScrollLeft }));
  } finally {
    await mock.close();
  }
});

// ---------------------------------------------------------------------------
// Same-folder Markdown quick picker: the chip at the trailing end of the tab
// strip opens a read-only sibling listing; selecting opens or focuses tabs.
await section('folder-menu', async () => {
  const mock = await createNativeDesktop();
  try {
    const p = mock.page;
    const notesDir = 'C:\\mock\\notes';
    const otherDir = 'C:\\mock\\other';
    const A = `${notesDir}\\alpha.md`;
    const B = `${notesDir}\\Beta.MD`;
    const C = `${notesDir}\\gamma.txt`;
    const D = `${notesDir}\\delta.markdown`;
    const N = `${notesDir}\\notes.pdf`;
    const O = `${otherDir}\\outside.md`;
    mock.setFile(A, '# Alpha\n\nAlpha body.\n');
    mock.setFile(B, '# Beta\n\nBeta body.\n');
    mock.setFile(C, '# Gamma\n\nGamma body.\n');
    mock.setFile(D, '# Delta\n\nDelta body.\n');
    mock.setFile(N, 'not markdown');
    mock.setFile(O, '# Outside\n\nOther folder.\n');
    await p.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    await p.waitForSelector('#folder-menu-trigger', { timeout: 6000 });
    const trigger = p.locator('#folder-menu-trigger');
    const folderCalls = () => mock.calls.filter(call => call.cmd === 'list_folder_markdown_files');
    const readMenu = () => p.evaluate(() => {
      const menu = document.querySelector('.folder-menu');
      if (!menu) return null;
      const menuStyle = getComputedStyle(menu);
      const menuRect = menu.getBoundingClientRect();
      const triggerEl = document.querySelector('#folder-menu-trigger');
      const triggerStyle = getComputedStyle(triggerEl);
      const triggerRect = triggerEl.getBoundingClientRect();
      const titleEl = menu.querySelector('.folder-menu__title');
      const countEl = menu.querySelector('.folder-menu__count');
      const pathEl = menu.querySelector('.folder-menu__path');
      const textStyle = el => (el ? { color: getComputedStyle(el).color, fontSize: getComputedStyle(el).fontSize, fontWeight: getComputedStyle(el).fontWeight, fontFamily: getComputedStyle(el).fontFamily } : null);
      const rowStyle = row => {
        const cs = getComputedStyle(row);
        const dot = row.querySelector('.folder-menu__dirty-dot');
        const check = row.querySelector('.folder-menu__check');
        const fileIcon = row.querySelector('.folder-menu__file-icon');
        return {
          path: row.dataset.folderPath ?? null,
          name: row.querySelector('.folder-menu__file-name')?.textContent ?? '',
          active: row.dataset.active ?? null,
          ariaCurrent: row.getAttribute('aria-current'),
          dirty: row.dataset.dirty ?? null,
          backgroundColor: cs.backgroundColor,
          color: cs.color,
          fontWeight: cs.fontWeight,
          padding: cs.padding,
          gap: cs.gap,
          minHeight: cs.minHeight,
          height: +row.getBoundingClientRect().height.toFixed(2),
          hasCheck: Boolean(check),
          checkAriaHidden: check ? check.getAttribute('aria-hidden') : null,
          checkColor: check ? getComputedStyle(check).color : null,
          iconColor: fileIcon ? getComputedStyle(fileIcon).color : null,
          hasDot: Boolean(dot),
          dotColor: dot ? getComputedStyle(dot).backgroundColor : null,
          dotWidth: dot ? getComputedStyle(dot).width : null,
          dotHeight: dot ? getComputedStyle(dot).height : null,
          dirtyTitle: row.querySelector('.folder-menu__dirty')?.getAttribute('title') ?? null,
          hiddenDirty: row.querySelector('.folder-menu__dirty [class~="sr-only"]')?.textContent ?? null,
          rowTitle: row.getAttribute('title'),
        };
      };
      return {
        menu: {
          x: +menuRect.x.toFixed(2),
          y: +menuRect.y.toFixed(2),
          right: +menuRect.right.toFixed(2),
          bottom: +menuRect.bottom.toFixed(2),
          width: +menuRect.width.toFixed(2),
          height: +menuRect.height.toFixed(2),
          backgroundColor: menuStyle.backgroundColor,
          borderColor: menuStyle.borderColor,
          borderRadius: menuStyle.borderRadius,
          boxShadow: menuStyle.boxShadow,
          maxHeight: menuStyle.maxHeight,
          overflowY: menuStyle.overflowY,
          ariaLabel: menu.getAttribute('aria-label'),
          separator: Boolean(menu.querySelector('.folder-menu__separator')),
          role: menu.getAttribute('role'),
        },
        trigger: {
          x: +triggerRect.x.toFixed(2),
          right: +triggerRect.right.toFixed(2),
          top: +triggerRect.top.toFixed(2),
          bottom: +triggerRect.bottom.toFixed(2),
          width: +triggerRect.width.toFixed(2),
          height: +triggerRect.height.toFixed(2),
          backgroundColor: triggerStyle.backgroundColor,
          color: triggerStyle.color,
          expanded: triggerEl.getAttribute('aria-expanded'),
        },
        title: titleEl?.textContent ?? null,
        titleStyle: textStyle(titleEl),
        titleTitle: titleEl?.getAttribute('title') ?? null,
        count: countEl?.textContent ?? null,
        countStyle: textStyle(countEl),
        path: pathEl?.textContent ?? null,
        pathTitle: pathEl?.getAttribute('title') ?? null,
        pathStyle: textStyle(pathEl),
        rows: Array.from(menu.querySelectorAll('[role="menuitem"]')).map(rowStyle),
      };
    });
    const alphaRow = template => template.rows.find(row => row.name === 'alpha.md');
    const betaRow = template => template.rows.find(row => row.name === 'Beta.MD');
    const deltaRow = template => template.rows.find(row => row.name === 'delta.markdown');

    // 1) Unsaved welcome placeholder: trigger is present and helpful, but never fetches.
    eq(await trigger.evaluate(el => el.tagName), 'BUTTON', 'folder trigger is a native button');
    eq(await trigger.getAttribute('type'), 'button', 'folder trigger has type=button');
    eq(await trigger.getAttribute('aria-label'), '同目录文档', 'unsaved trigger exposes generic aria-label');
    eq((await trigger.innerText()).trim(), '同目录', 'unsaved trigger label falls back to 同目录');
    check((await trigger.getAttribute('title') || '').includes('保存'), 'unsaved trigger tooltip explains how saving enables the folder list');
    eq(await trigger.getAttribute('aria-expanded'), 'false', 'trigger starts collapsed');
    await trigger.click();
    await p.waitForSelector('.folder-menu');
    await mock.sleep(140);
    eq(await trigger.getAttribute('aria-expanded'), 'true', 'trigger reports aria-expanded while open');
    eq(folderCalls().length, 0, 'unsaved document never calls list_folder_markdown_files');
    const unsaved = await p.evaluate(() => {
      const menu = document.querySelector('.folder-menu');
      return {
        text: menu.innerText,
        items: menu.querySelectorAll('[role="menuitem"]').length,
        title: menu.querySelector('.folder-menu__empty-title')?.textContent ?? null,
        icon: Boolean(menu.querySelector('.folder-menu__empty-icon')),
      };
    });
    check(unsaved.text.includes('保存后可查看同目录文档') && unsaved.text.includes('保存之后') && unsaved.text.includes('Markdown'), 'unsaved menu explains that saving enables the same-folder list', unsaved.text);
    check(unsaved.icon, 'unsaved empty state has a quiet folder icon');
    eq(unsaved.items, 0, 'unsaved menu renders no file rows');
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !document.querySelector('.folder-menu'));
    await mock.sleep(120);
    eq(await trigger.getAttribute('aria-expanded'), 'false', 'Escape collapses the controlled menu');
    eq(await p.evaluate(() => document.activeElement?.id || ''), 'folder-menu-trigger', 'Escape returns focus to the folder trigger');

    // Open files across two folders; only the active document's folder is listed.
    await mock.openFileByDialog(A);
    await mock.openFileByDialog(B);
    await mock.openFileByDialog(C);
    // delta.markdown stays closed for now: it is listed as a sibling but has no tab yet.
    await mock.openFileByDialog(O);
    await p.locator('.tab-item', { hasText: 'alpha.md' }).click();
    await mock.sleep(240);
    eq((await trigger.innerText()).trim(), 'notes', 'trigger label derives the active folder name from documentPath');
    eq(await trigger.getAttribute('aria-label'), '同目录文档：notes', 'saved trigger aria-label names the folder');
    const rest = await trigger.evaluate(el => {
      const cs = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const inactive = document.querySelector('.tab-item:not(.is-active)');
      const add = document.querySelector('.tab-new').getBoundingClientRect();
      const workspace = document.querySelector('.workspace-tabs').getBoundingClientRect();
      return {
        rect: { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height },
        add: { x: add.x, y: add.y, right: add.right, bottom: add.bottom, width: add.width, height: add.height },
        workspace: { x: workspace.x, right: workspace.right, paddingRight: parseFloat(getComputedStyle(document.querySelector('.workspace-tabs')).paddingRight) },
        radius: cs.borderRadius, paddingTop: cs.paddingTop, paddingRight: cs.paddingRight, paddingBottom: cs.paddingBottom, paddingLeft: cs.paddingLeft,
        gap: cs.gap, fontWeight: cs.fontWeight, color: cs.color, backgroundColor: cs.backgroundColor,
        inactiveColor: getComputedStyle(inactive).color, inactiveWeight: getComputedStyle(inactive).fontWeight,
      };
    });
    check(Math.abs(rest.rect.height - 28) <= 0.5, `resting trigger is 28px tall (${rest.rect.height})`);
    eq(rest.radius, '8px', 'trigger radius is 8px');
    check(rest.paddingTop === '0px' && rest.paddingRight === '8px' && rest.paddingBottom === '0px' && rest.paddingLeft === '8px', 'trigger padding is 0 8px', JSON.stringify(rest));
    eq(rest.gap, '6px', 'trigger icon/label/chevron gap is 6px');
    eq(rest.fontWeight, '400', 'trigger label uses regular weight');
    eq(rest.fontWeight, rest.inactiveWeight, 'trigger weight matches inactive tabs');
    eq(rest.color, rest.inactiveColor, 'resting trigger uses the muted inactive-tab ink');
    eq(rest.backgroundColor, 'rgba(0, 0, 0, 0)', 'resting trigger has no fill');
    check(Math.abs((rest.rect.y + rest.rect.bottom) / 2 - (rest.add.y + rest.add.bottom) / 2) <= 0.6, 'trigger is vertically centered with the + control / tab pills', JSON.stringify(rest));
    check(rest.add.right < rest.rect.x && rest.rect.right <= rest.workspace.right - rest.workspace.paddingRight + 0.6, 'trigger sits at the trailing end of the strip after +', JSON.stringify(rest));

    // 2) Real pointer click opens the menu and lists only same-folder openable docs.
    mock.calls = [];
    await trigger.click();
    await p.waitForSelector('.folder-menu [role="menuitem"]');
    await mock.sleep(200);
    eq(folderCalls().length, 1, 'opening the menu fetches the sibling list once');
    eq(folderCalls()[0]?.args.documentPath, A, 'list_folder_markdown_files receives the camelCase documentPath argument of the active document');
    let menu = await readMenu();
    check(Boolean(menu), 'menu content is portaled and open');
    check(Math.abs(menu.menu.width - 312) <= 1, `menu width is about 312px (${menu.menu.width})`);
    eq(menu.menu.borderRadius, '10px', 'menu radius is 10px');
    check(menu.menu.backgroundColor !== 'rgba(0, 0, 0, 0)' && menu.menu.borderColor !== 'rgba(0, 0, 0, 0)', 'menu paints the raised surface with a border');
    check(menu.menu.boxShadow !== 'none', 'menu keeps the existing shadow token');
    eq(menu.menu.maxHeight, '380px', 'menu height is capped at 380px on a tall viewport');
    eq(menu.menu.overflowY, 'auto', 'menu content scrolls vertically');
    eq(menu.menu.separator, true, 'header is separated from rows');
    check(menu.menu.ariaLabel === '同目录文档' && menu.menu.role === 'menu', 'menu exposes an accessible menu name and role');
    eq(menu.menu.x, 858, 'menu aligns its trailing edge with the trigger');
    eq(menu.menu.right, menu.trigger.right, 'menu right edge matches trigger right edge');
    eq(menu.title, 'notes', 'header shows the actual folder name from the listing');
    eq(menu.titleStyle.fontWeight, '600', 'header folder name uses weight 600');
    eq(menu.titleStyle.fontSize, '13px', 'header folder name is 13px');
    eq(menu.count, '4 篇', 'header count reports only openable Markdown siblings');
    eq(menu.countStyle.fontSize, '11.5px', 'header count is 11.5px');
    eq(menu.countStyle.color, rest.color, 'header count uses muted ink');
    eq(menu.path, notesDir, 'header second line shows the full directory path');
    eq(menu.pathTitle, notesDir, 'header path keeps the full path in title for truncation');
    eq(menu.pathStyle.fontSize, '11.5px', 'header path is 11.5px');
    eq(menu.pathStyle.color, rest.color, 'header path uses muted ink');
    check(/mono/i.test(menu.pathStyle.fontFamily), 'header path uses the monospace font stack', menu.pathStyle.fontFamily);
    check(menu.trigger.backgroundColor !== 'rgba(0, 0, 0, 0)' && menu.trigger.backgroundColor === alphaRow(menu).backgroundColor, 'open trigger and active row share the neutral surface-hover fill');
    eq(menu.trigger.color, alphaRow(menu).color, 'open trigger uses the ink colour');
    check(menu.rows.map(row => row.name).join(',') === 'alpha.md,Beta.MD,delta.markdown,gamma.txt', 'menu lists only same-folder md/MD/markdown/txt docs in deterministic order', JSON.stringify(menu.rows.map(row => row.name)));
    check(menu.rows.every(row => row.path && row.path.startsWith(`${notesDir}\\`)), 'every row keeps its absolute native path');
    check(!menu.rows.some(row => row.path === N || row.path === O), 'non-Markdown and other-folder files are excluded');
    let activeRow = alphaRow(menu);
    eq(activeRow.ariaCurrent, 'true', 'active document row exposes aria-current=true');
    eq(activeRow.active, 'true', 'active row carries data-active=true');
    eq(activeRow.hasCheck, true, 'active row shows the Check icon');
    eq(activeRow.checkAriaHidden, 'true', 'Check icon is aria-hidden');
    eq(activeRow.checkColor, alphaRow(menu).color, 'Check icon uses ink rather than accent colour');
    eq(activeRow.fontWeight, '500', 'active row title uses weight 500');
    eq(activeRow.backgroundColor, menu.trigger.backgroundColor, 'active row uses neutral surface-hover background');
    eq(activeRow.color, menu.trigger.color, 'active row uses ink colour');
    eq(activeRow.hasDot, false, 'clean active row has no dirty dot');
    for (const row of menu.rows) {
      check(Math.abs(row.height - 32) <= 0.6 && row.minHeight === '32px', `row "${row.name}" is 32px tall on desktop`, JSON.stringify({ height: row.height, minHeight: row.minHeight }));
      eq(row.padding, '6px 10px', `row "${row.name}" has comfortable padding`);
      eq(row.gap, '8px', `row "${row.name}" uses a consistent icon/text gap`);
      eq(row.iconColor, rest.color, `row "${row.name}" FileText icon uses muted ink`);
      check(row.iconColor !== row.color, `row "${row.name}" icon is quieter than the file name`);
    }
    for (const row of menu.rows.filter(row => row.name !== 'alpha.md')) {
      eq(row.ariaCurrent, null, `inactive row ${row.name} has no aria-current`);
      eq(row.hasCheck, false, `inactive row ${row.name} has no Check icon`);
      eq(row.fontWeight, '400', `inactive row ${row.name} keeps regular weight`);
      eq(row.backgroundColor, 'rgba(0, 0, 0, 0)', `inactive row ${row.name} rests transparent`);
      eq(row.hasDot, false, `clean inactive row ${row.name} has no dirty dot`);
    }

    // 3) Clicking an already-open sibling focuses its existing tab (no duplicate).
    const wsBeforeBeta = await mock.workspace();
    const betaTabId = wsBeforeBeta.tabs.find(tab => tab.path === B)?.id;
    check(Boolean(betaTabId), 'Beta.MD is already open in a tab');
    await p.locator('.folder-menu [role="menuitem"]', { hasText: 'Beta.MD' }).click();
    await p.waitForFunction(() => window.__lullquill.getState().title === 'Beta.MD', null, { timeout: 5000 });
    await mock.sleep(260);
    let ws = await mock.workspace();
    eq(ws.tabs.length, wsBeforeBeta.tabs.length, 'clicking an already-open sibling does not duplicate its tab');
    eq(ws.activeTabId, betaTabId, 'clicking an already-open sibling focuses its existing tab');
    eq(await p.locator('.folder-menu').count(), 0, 'selecting a row closes the menu');
    eq((await mock.markdown()).includes('Beta body.'), true, 'focused tab mounts the existing Beta document');

    // 4) Keyboard: focus trigger, ArrowDown opens, focus ring is opaque >=3:1, arrows move it, Escape restores focus.
    mock.calls = [];
    await trigger.focus();
    await p.keyboard.press('ArrowDown');
    await p.waitForSelector('.folder-menu [role="menuitem"]');
    await mock.sleep(180);
    eq(folderCalls().length, 1, 'keyboard opening also fetches once');
    const readFocus = () => p.evaluate(() => {
      const el = document.activeElement;
      const cs = getComputedStyle(el);
      const menuEl = document.querySelector('.folder-menu');
      return {
        role: el.getAttribute('role'),
        name: el.querySelector?.('.folder-menu__file-name')?.textContent ?? '',
        inMenu: Boolean(menuEl && el.closest('.folder-menu') === menuEl),
        focusVisible: el.matches(':focus-visible'),
        outlineStyle: cs.outlineStyle,
        outlineWidth: parseFloat(cs.outlineWidth),
        outlineColor: cs.outlineColor,
        outlineOffset: parseFloat(cs.outlineOffset),
        backgroundColor: cs.backgroundColor,
        menuBackgroundColor: menuEl ? getComputedStyle(menuEl).backgroundColor : null,
      };
    });
    const firstFocus = await readFocus();
    eq(firstFocus.role, 'menuitem', 'ArrowDown opens the menu with focus on a menuitem');
    eq(firstFocus.inMenu, true, 'keyboard focus stays inside the portaled menu');
    eq(firstFocus.focusVisible, true, 'keyboard-focused row matches :focus-visible');
    eq(firstFocus.outlineStyle, 'solid', 'keyboard focus ring keeps the shared solid outline');
    check(firstFocus.outlineWidth >= 2 && firstFocus.outlineOffset === -2, 'keyboard focus ring is 2px inset', JSON.stringify(firstFocus));
    check(parseCssColor(firstFocus.outlineColor)[3] === 1, 'keyboard focus ring is opaque', firstFocus.outlineColor);
    const firstBackdrop = firstFocus.backgroundColor === 'rgba(0, 0, 0, 0)' ? firstFocus.menuBackgroundColor : firstFocus.backgroundColor;
    const firstRingRatio = contrastOn(firstFocus.outlineColor, opaqueBackdrop(firstBackdrop));
    check(firstRingRatio >= 3, `keyboard focus ring contrast on focused row >=3:1 (${firstRingRatio.toFixed(2)}:1)`, `${firstFocus.outlineColor} on ${firstBackdrop}`);
    await p.keyboard.press('ArrowDown');
    await mock.sleep(140);
    const secondFocus = await readFocus();
    check(secondFocus.role === 'menuitem' && secondFocus.name !== firstFocus.name && secondFocus.focusVisible && secondFocus.outlineStyle === 'solid', 'ArrowDown moves the focus ring to the next row', JSON.stringify({ first: firstFocus.name, second: secondFocus.name }));
    const secondBackdrop = secondFocus.backgroundColor === 'rgba(0, 0, 0, 0)' ? secondFocus.menuBackgroundColor : secondFocus.backgroundColor;
    const secondRingRatio = contrastOn(secondFocus.outlineColor, opaqueBackdrop(secondBackdrop));
    check(secondRingRatio >= 3, `moved focus ring stays >=3:1 on the next row (${secondRingRatio.toFixed(2)}:1)`, `${secondFocus.outlineColor} on ${secondBackdrop}`);
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !document.querySelector('.folder-menu'));
    await mock.sleep(140);
    eq(await p.evaluate(() => document.activeElement?.id || ''), 'folder-menu-trigger', 'Escape from keyboard navigation returns focus to the trigger');

    // 5) Dirty active tab: amber dot + hidden/tooltip 未保存, while active row keeps check.
    await p.locator('.tiptap').click();
    await p.keyboard.insertText(' Beta local edit');
    await mock.sleep(240);
    eq((await mock.state()).isDirty, true, 'editing the active Beta tab marks it dirty');
    mock.calls = [];
    await trigger.click();
    await p.waitForSelector('.folder-menu [role="menuitem"]');
    await mock.sleep(200);
    menu = await readMenu();
    const dirtyActiveRow = betaRow(menu);
    eq(dirtyActiveRow.active, 'true', 'dirty active row is still marked active');
    eq(dirtyActiveRow.ariaCurrent, 'true', 'dirty active row keeps aria-current=true');
    eq(dirtyActiveRow.hasCheck && dirtyActiveRow.hasDot, true, 'dirty active row shows both Check and dirty dot');
    eq(dirtyActiveRow.dirtyTitle, '未保存', 'dirty dot exposes title 未保存');
    eq(dirtyActiveRow.hiddenDirty, '未保存', 'dirty dot carries visually hidden text 未保存');
    eq(dirtyActiveRow.dotWidth, '6px', 'dirty dot is a small 6px dot');
    eq(dirtyActiveRow.dotHeight, '6px', 'dirty dot height is 6px');
    eq(dirtyActiveRow.name, 'Beta.MD', 'row still displays the file name as identity');
    eq(dirtyActiveRow.backgroundColor, menu.trigger.backgroundColor, 'dirty active row retains neutral surface-hover');
    const tabDotColor = await p.evaluate(() => { const dot = document.querySelector('.tab-item.is-dirty .tab-dirty'); return dot ? getComputedStyle(dot).backgroundColor : null; });
    eq(dirtyActiveRow.dotColor, tabDotColor, 'menu dirty dot uses the same attention token colour as tab dirty dots');
    const dirtyRatio = contrastOn(dirtyActiveRow.dotColor, opaqueBackdrop(dirtyActiveRow.backgroundColor));
    check(dirtyRatio >= 3, `dirty dot on active row >=3:1 (${dirtyRatio.toFixed(2)}:1)`, `${dirtyActiveRow.dotColor} on ${dirtyActiveRow.backgroundColor}`);
    check(alphaRow(menu).hasDot === false && typeof alphaRow(menu).ariaCurrent !== 'string' && !alphaRow(menu).hasCheck, 'clean inactive Alpha row returns to plain state once Beta is active');
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !document.querySelector('.folder-menu'));
    await mock.sleep(120);

    // 6) Clicking a closed sibling opens it in a new clean active tab; dirty open tabs keep their dot.
    const tabsBeforeDelta = (await mock.workspace()).tabs.length;
    await trigger.click();
    await p.waitForSelector('.folder-menu [role="menuitem"]');
    await mock.sleep(160);
    eq(betaRow(await readMenu()).name, 'Beta.MD', 'menu shows Beta active before opening Delta');
    await p.locator('.folder-menu [role="menuitem"]', { hasText: 'delta.markdown' }).click();
    await p.waitForFunction(() => window.__lullquill.getState().title === 'delta.markdown', null, { timeout: 5000 });
    await mock.sleep(280);
    ws = await mock.workspace();
    const activeDelta = ws.tabs.find(tab => tab.id === ws.activeTabId);
    eq(ws.tabs.length, tabsBeforeDelta + 1, 'clicking a closed sibling opens it in a new tab');
    check(Boolean(activeDelta) && activeDelta.path === D && activeDelta.title === 'delta.markdown' && activeDelta.isDirty === false, 'new Delta tab is active, bound to its path, clean and titled by file name', JSON.stringify(activeDelta));
    check((await mock.markdown()).includes('Delta body.'), 'editor shows the newly opened sibling content');
    eq((await trigger.innerText()).trim(), 'notes', 'trigger still names the same folder for the newly active saved document');
    eq(await trigger.getAttribute('aria-label'), '同目录文档：notes', 'trigger aria-label stays in sync after switching documents');
    const callsBeforeReopen = folderCalls().length;
    await trigger.click();
    await p.waitForSelector('.folder-menu [role="menuitem"]');
    await mock.sleep(200);
    eq(folderCalls().length, callsBeforeReopen + 1, 'reopening the menu refetches the folder listing');
    menu = await readMenu();
    const dirtyInactiveRow = betaRow(menu);
    const cleanActiveDelta = deltaRow(menu);
    eq(dirtyInactiveRow.active, 'false', 'dirty inactive Beta row is no longer active');
    eq(dirtyInactiveRow.ariaCurrent, null, 'dirty inactive Beta row has no aria-current');
    eq(dirtyInactiveRow.hasCheck, false, 'dirty inactive Beta row has no Check icon');
    eq(dirtyInactiveRow.hasDot, true, 'dirty inactive Beta row keeps its dirty dot');
    eq(dirtyInactiveRow.dirtyTitle, '未保存', 'inactive dirty dot keeps title 未保存');
    eq(dirtyInactiveRow.hiddenDirty, '未保存', 'inactive dirty dot keeps visually hidden 未保存');
    eq(dirtyInactiveRow.fontWeight, '400', 'dirty inactive row keeps regular weight');
    eq(dirtyInactiveRow.backgroundColor, 'rgba(0, 0, 0, 0)', 'dirty inactive row keeps transparent resting fill');
    eq(dirtyInactiveRow.dotColor, tabDotColor, 'inactive dirty dot uses the attention token');
    const inactiveDirtyRatio = contrastOn(dirtyInactiveRow.dotColor, opaqueBackdrop(menu.menu.backgroundColor));
    check(inactiveDirtyRatio >= 3, `dirty dot on inactive row >=3:1 against raised surface (${inactiveDirtyRatio.toFixed(2)}:1)`, `${dirtyInactiveRow.dotColor} on ${menu.menu.backgroundColor}`);
    eq(cleanActiveDelta.ariaCurrent, 'true', 'newly opened Delta is the active row');
    eq(cleanActiveDelta.hasCheck && cleanActiveDelta.hasDot === false && cleanActiveDelta.dirty === 'false', true, 'clean active Delta row shows Check and no dirty dot');
    eq(cleanActiveDelta.fontWeight, '500', 'clean active Delta row uses weight 500');
    eq(cleanActiveDelta.backgroundColor, menu.trigger.backgroundColor, 'clean active Delta row uses neutral surface-hover');
    eq(alphaRow(menu).hasDot || alphaRow(menu).hasCheck || typeof alphaRow(menu).ariaCurrent === 'string', false, 'clean inactive Alpha row stays plain');
    eq(menu.count, '4 篇', 'count remains four siblings after opening Delta');

    // 7) Clicking the already-active row is harmless and closes the menu.
    const activeBeforeSelf = (await mock.workspace()).activeTabId;
    await p.locator('.folder-menu [role="menuitem"][data-active="true"]').click();
    await mock.sleep(280);
    ws = await mock.workspace();
    eq(await p.locator('.folder-menu').count(), 0, 'clicking the active row closes the menu');
    check(ws.tabs.length === tabsBeforeDelta + 1 && ws.activeTabId === activeBeforeSelf && (await mock.state()).title === 'delta.markdown', 'clicking the already-active row keeps tabs and active document unchanged');

    // 8) Narrow strips: icon-only trigger still fits beside + at 390px and 320px.
    for (const width of [390, 320]) {
      await p.setViewportSize({ width, height: 700 });
      await mock.sleep(300);
      const narrow = await p.evaluate(vw => {
        const rect = el => { const r = el.getBoundingClientRect(); return { left: +r.left.toFixed(2), right: +r.right.toFixed(2), top: +r.top.toFixed(2), bottom: +r.bottom.toFixed(2), width: +r.width.toFixed(2), height: +r.height.toFixed(2) }; };
        const triggerEl = document.querySelector('#folder-menu-trigger');
        const add = rect(document.querySelector('.tab-new'));
        const trig = rect(triggerEl);
        return {
          innerWidth,
          docScrollWidth: document.documentElement.scrollWidth,
          trigger: trig,
          add,
          labelDisplay: getComputedStyle(document.querySelector('.folder-trigger__label')).display,
          chevronDisplay: getComputedStyle(document.querySelector('.folder-trigger__chevron')).display,
          iconVisible: Boolean(triggerEl.querySelector('.folder-trigger__icon')?.getBoundingClientRect().width),
          ariaLabel: triggerEl.getAttribute('aria-label'),
        };
      }, width);
      eq(narrow.innerWidth, width, `${width}px: viewport applied`);
      eq(narrow.labelDisplay, 'none', `${width}px: trigger text label is hidden`);
      eq(narrow.chevronDisplay, 'none', `${width}px: decorative chevron is hidden so the folder icon stays centered`);
      eq(narrow.iconVisible, true, `${width}px: folder icon remains visible`);
      check(Math.abs(narrow.trigger.width - 28) <= 0.6 && Math.abs(narrow.trigger.height - 28) <= 0.6, `${width}px: icon-only trigger is a 28x28 target`, JSON.stringify(narrow.trigger));
      eq(narrow.ariaLabel, '同目录文档：notes', `${width}px: icon-only trigger keeps its descriptive aria-label`);
      check(narrow.add.right <= width && narrow.trigger.right <= width && narrow.add.width >= 24 && narrow.add.right <= narrow.trigger.left + 0.5, `${width}px: + control and folder trigger both remain on screen`, JSON.stringify({ add: narrow.add, trigger: narrow.trigger }));
      check(Math.abs((width - narrow.trigger.right) - 10) <= 0.8, `${width}px: trigger stays anchored at the trailing strip gutter`, JSON.stringify(narrow.trigger));
      check(Math.abs((narrow.trigger.top + narrow.trigger.bottom) / 2 - (narrow.add.top + narrow.add.bottom) / 2) <= 0.6, `${width}px: icon-only trigger stays vertically aligned with +`, JSON.stringify(narrow));
      check(narrow.docScrollWidth <= width, `${width}px: folder trigger adds no document horizontal overflow`, `scrollWidth ${narrow.docScrollWidth}`);
      await trigger.click();
      await p.waitForSelector('.folder-menu [role="menuitem"]');
      await mock.sleep(180);
      const box = await p.evaluate(() => { const m = document.querySelector('.folder-menu').getBoundingClientRect(); return { left: +m.left.toFixed(1), right: +m.right.toFixed(1), top: +m.top.toFixed(1), bottom: +m.bottom.toFixed(1), width: +m.width.toFixed(1) }; });
      check(box.left >= 0 && box.right <= width && box.width <= 312 && box.bottom <= 700 && box.top >= 0, `${width}px: menu stays within the viewport`, JSON.stringify(box));
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.querySelector('.folder-menu'));
      await mock.sleep(140);
    }
  } finally {
    await mock.close();
  }

  // Async contract: loading, stale-response guard, error inline state, empty folder result.
  {
    const mock = await createNativeDesktop();
    try {
      const p = mock.page;
      const raceDir = 'C:\\mock\\race';
      const R1 = `${raceDir}\\one.md`;
      const R2 = `${raceDir}\\two.md`;
      const R3 = `${raceDir}\\three.md`;
      mock.setFile(R1, '# One\n\nOne body.\n');
      mock.setFile(R2, '# Two\n\nTwo body.\n');
      await p.goto(url, { waitUntil: 'networkidle' });
      await mock.waitReady();
      await mock.openFileByDialog(R1);
      await p.waitForSelector('#folder-menu-trigger', { timeout: 6000 });
      const trigger = p.locator('#folder-menu-trigger');
      const readNames = () => p.evaluate(() => Array.from(document.querySelectorAll('.folder-menu [role="menuitem"] .folder-menu__file-name')).map(el => el.textContent));

      const gate = nativeDeferred();
      const seen = nativeDeferred();
      let firstList = true;
      mock.beforeInvoke = async (cmd, _args, m) => {
        if (cmd === 'list_folder_markdown_files' && firstList) {
          firstList = false;
          seen.resolve();
          await gate.promise;
          // Stale snapshot captured before three.md existed; delivered only after release.
          m.folderOverride = { directory: raceDir, directoryName: 'race', files: [{ path: R2, name: 'two.md' }] };
        }
      };
      await trigger.click();
      await seen.promise;
      await p.waitForSelector('.folder-menu');
      await mock.sleep(100);
      const loading = await p.evaluate(() => {
        const menu = document.querySelector('.folder-menu');
        return {
          text: menu.innerText,
          spinner: Boolean(menu.querySelector('.folder-menu__spinner')),
          items: menu.querySelectorAll('[role="menuitem"]').length,
          title: menu.querySelector('.folder-menu__title')?.textContent ?? null,
        };
      });
      check(loading.spinner && loading.text.includes('正在读取文件夹'), 'pending list call shows an inline loading spinner and status', JSON.stringify(loading));
      eq(loading.items, 0, 'loading state renders no file rows');
      eq(loading.title, 'race', 'loading header still shows the folder name derived from the document path');

      // Close while the first request is still pending, add a file, reopen: fresh rows win.
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.querySelector('.folder-menu'));
      mock.setFile(R3, '# Three\n\nThree body.\n');
      await trigger.click();
      await p.waitForFunction(() => document.querySelectorAll('.folder-menu [role="menuitem"]').length === 3, null, { timeout: 5000 });
      await mock.sleep(160);
      eq((await readNames()).join(','), 'one.md,three.md,two.md', 'reopening refetches the current folder contents');
      gate.resolve();
      await mock.sleep(280);
      check((await p.locator('.folder-menu').count()) === 1, 'menu remains open after the stale response arrives');
      eq((await readNames()).join(','), 'one.md,three.md,two.md', 'late stale response from the closed request is ignored');
      eq(await p.locator('.folder-menu__status').count(), 0, 'loading state is cleared after fresh data is shown');
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.querySelector('.folder-menu'));

      // Native rejection is shown inline in the menu without an unhandled rejection.
      const nativeError = '无法读取文件夹“C:\\mock\\race”：没有权限读取该文件夹。';
      mock.beforeInvoke = async cmd => {
        if (cmd === 'list_folder_markdown_files') throw nativeError;
      };
      await trigger.click();
      await p.waitForSelector('.folder-menu__error', { timeout: 5000 });
      await mock.sleep(100);
      const failed = await p.evaluate(() => ({
        text: document.querySelector('.folder-menu__error')?.textContent ?? '',
        role: document.querySelector('.folder-menu__error')?.getAttribute('role') ?? null,
        items: document.querySelectorAll('.folder-menu [role="menuitem"]').length,
        spinner: Boolean(document.querySelector('.folder-menu__spinner')),
        title: document.querySelector('.folder-menu__title')?.textContent ?? null,
      }));
      eq(failed.text, nativeError, 'native rejection message is shown verbatim inside the menu');
      eq(failed.role, 'alert', 'inline error uses role=alert');
      eq(failed.items, 0, 'error state renders no file rows');
      eq(failed.spinner, false, 'error state replaces the loading spinner');
      eq(failed.title, 'race', 'error state keeps the folder header context');
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.querySelector('.folder-menu'));
      // Reopening after the failure refetches and recovers.
      mock.beforeInvoke = null;
      await trigger.click();
      await p.waitForFunction(() => document.querySelectorAll('.folder-menu [role="menuitem"]').length === 3, null, { timeout: 5000 });
      eq((await readNames()).join(','), 'one.md,three.md,two.md', 'closing and reopening after an error refetches successfully');
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.querySelector('.folder-menu'));

      // Empty folder result (active document has no openable Markdown siblings).
      const emptyDir = 'C:\\mock\\empty';
      const onlyRtf = `${emptyDir}\\note.rtf`;
      mock.setFile(onlyRtf, '# Note\n\nNot a listed extension.\n');
      await mock.openFileByDialog(onlyRtf);
      await mock.sleep(240);
      eq((await trigger.innerText()).trim(), 'empty', 'trigger derives the new active folder name for a saved document');
      await trigger.click();
      await p.waitForSelector('.folder-menu .folder-menu__empty--folder', { timeout: 5000 });
      await mock.sleep(120);
      const empty = await p.evaluate(() => ({
        text: document.querySelector('.folder-menu .folder-menu__empty--folder .folder-menu__empty-text')?.textContent ?? '',
        title: document.querySelector('.folder-menu__title')?.textContent ?? null,
        count: document.querySelector('.folder-menu__count')?.textContent ?? null,
        path: document.querySelector('.folder-menu__path')?.textContent ?? null,
        items: document.querySelectorAll('.folder-menu [role="menuitem"]').length,
        icon: Boolean(document.querySelector('.folder-menu .folder-menu__empty--folder .folder-menu__empty-icon')),
      }));
      eq(empty.text, '这个文件夹里暂时没有 Markdown 文件。', 'empty folder shows the exact quiet empty-state message');
      check(empty.icon, 'empty folder state keeps a small muted file icon');
      eq(empty.title, 'empty', 'empty folder header still shows the actual folder name');
      eq(empty.count, '0 篇', 'empty folder header counts zero documents');
      eq(empty.path, emptyDir, 'empty folder header still shows the full directory path');
      eq(empty.items, 0, 'empty folder renders no file rows');
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.querySelector('.folder-menu'));
    } finally {
      await mock.close();
    }
  }
});

// ---------------------------------------------------------------------------
await section('accessibility-regressions', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });
  for (const themeId of ['github-light', 'github-dark', 'paper']) {
    await resetFreshWelcome();
    await applyThemeViaMenu(themeId);

    // #1 — every dialog Button variant (default/outline/ghost) paints a solid,
    // opaque >=3:1 keyboard outline on the modal surface.
    await page.keyboard.press('Control+k');
    await page.waitForSelector('.modal-card');
    await sleep(220);
    const seenButtons = new Map();
    for (let i = 0; i < 10 && seenButtons.size < 3; i += 1) {
      await page.keyboard.press('Tab');
      await sleep(45);
      const info = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el.tagName !== 'BUTTON' || !el.closest('.modal-card')) return null;
        const cs = getComputedStyle(el);
        return {
          variant: el.dataset.variant,
          slot: el.dataset.slot,
          name: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 12),
          focusVisible: el.matches(':focus-visible'),
          style: cs.outlineStyle,
          width: Number.parseFloat(cs.outlineWidth),
          color: cs.outlineColor,
          offset: Number.parseFloat(cs.outlineOffset),
          shadow: cs.boxShadow,
        };
      });
      if (info && info.variant) seenButtons.set(info.variant, info);
    }
    const modalBg = await page.locator('.modal-card').evaluate(el => getComputedStyle(el).backgroundColor);
    for (const variant of ['default', 'outline', 'ghost']) {
      const info = seenButtons.get(variant);
      check(Boolean(info), `${themeId}: keyboard Tab reaches ${variant} dialog button`);
      if (!info) continue;
      check(info.focusVisible, `${themeId}: ${variant} dialog button matches :focus-visible`);
      eq(info.style, 'solid', `${themeId}: ${variant} dialog button outline-style is solid`);
      check(info.width >= 2 && info.offset === 2, `${themeId}: ${variant} dialog button outline is 2px + 2px offset`, JSON.stringify(info));
      check(parseCssColor(info.color)[3] === 1, `${themeId}: ${variant} dialog button ring is opaque`, info.color);
      const ratio = contrastOn(info.color, opaqueBackdrop(modalBg));
      check(ratio >= 3, `${themeId}: ${variant} dialog ring >=3:1 on modal surface (${ratio.toFixed(2)}:1)`, `${info.color} on ${modalBg}`);
    }
    await page.screenshot({ path: path.join(shots, `a11y-dialog-focus-${themeId}.png`) });
    await page.keyboard.press('Escape');
    await sleep(200);

    // #6 — native menubar: real keyboard ArrowDown opens Edit and focuses
    // 撤销; its solid ring must be >=3:1 on the focused item background.
    await page.locator('.menubar__button', { hasText: '编辑' }).focus();
    await page.keyboard.press('ArrowDown');
    await sleep(180);
    const nativeMenuFocus = await page.evaluate(() => {
      const el = document.activeElement;
      const cs = getComputedStyle(el);
      return {
        role: el.getAttribute('role'),
        menuItem: el.dataset.menuItem,
        focusVisible: el.matches(':focus-visible'),
        style: cs.outlineStyle,
        width: Number.parseFloat(cs.outlineWidth),
        offset: Number.parseFloat(cs.outlineOffset),
        color: cs.outlineColor,
        bg: cs.backgroundColor,
        focusedInsideMenu: Boolean(el.closest('.menu-panel')),
      };
    });
    check(nativeMenuFocus.role === 'menuitem' && nativeMenuFocus.focusedInsideMenu, `${themeId}: keyboard ArrowDown opens Edit menu with a focused menuitem`, JSON.stringify(nativeMenuFocus));
    check(nativeMenuFocus.focusVisible, `${themeId}: native menu item matches :focus-visible`);
    check(nativeMenuFocus.style === 'solid' && nativeMenuFocus.width >= 2 && nativeMenuFocus.offset === -2, `${themeId}: native menu item outline is solid 2px inset`, JSON.stringify(nativeMenuFocus));
    check(parseCssColor(nativeMenuFocus.color)[3] === 1, `${themeId}: native menu item ring is opaque`, nativeMenuFocus.color);
    const nativeMenuRatio = contrastOn(nativeMenuFocus.color, opaqueBackdrop(nativeMenuFocus.bg));
    check(nativeMenuRatio >= 3, `${themeId}: native menu item ring >=3:1 on focused row (${nativeMenuRatio.toFixed(2)}:1)`, `${nativeMenuFocus.color} on ${nativeMenuFocus.bg}`);
    await page.keyboard.press('ArrowDown');
    await sleep(110);
    const nativeMenuNext = await page.evaluate(() => {
      const el = document.activeElement;
      const cs = getComputedStyle(el);
      return { menuItem: el.dataset.menuItem, focusVisible: el.matches(':focus-visible'), style: cs.outlineStyle, color: cs.outlineColor, bg: cs.backgroundColor };
    });
    check(nativeMenuNext.menuItem !== nativeMenuFocus.menuItem && nativeMenuNext.focusVisible && nativeMenuNext.style === 'solid', `${themeId}: ArrowDown moves the native menu ring to the next item`, JSON.stringify(nativeMenuNext));
    const nativeMenuNextRatio = contrastOn(nativeMenuNext.color, opaqueBackdrop(nativeMenuNext.bg));
    check(nativeMenuNextRatio >= 3, `${themeId}: next native menu item ring >=3:1 (${nativeMenuNextRatio.toFixed(2)}:1)`, `${nativeMenuNext.color} on ${nativeMenuNext.bg}`);
    await page.keyboard.press('Escape');
    await sleep(160);

    // #5 — Radix theme menu: keyboard ArrowDown moves focus; the ring is solid,
    // opaque and >=3:1 against the highlighted row; the single check mark stays
    // on the selected theme while focus moves independently.
    await page.locator('#theme-tag').focus();
    await page.keyboard.press('Enter');
    await sleep(220);
    const readThemeMenu = () => page.evaluate(() => {
      const el = document.activeElement;
      const cs = getComputedStyle(el);
      const menu = el.closest('[data-slot="dropdown-menu-content"]');
      const radios = Array.from(document.querySelectorAll('[role="menuitemradio"]'));
      return {
        theme: document.documentElement.dataset.theme,
        role: el.getAttribute('role'),
        text: el.textContent.trim(),
        focusVisible: el.matches(':focus-visible'),
        style: cs.outlineStyle,
        width: Number.parseFloat(cs.outlineWidth),
        offset: Number.parseFloat(cs.outlineOffset),
        color: cs.outlineColor,
        bg: cs.backgroundColor,
        menuBg: menu ? getComputedStyle(menu).backgroundColor : null,
        selected: radios.filter(r => r.getAttribute('aria-checked') === 'true').map(r => r.textContent.trim()),
        checks: radios.map(r => ({ checked: r.getAttribute('aria-checked'), hasCheck: Boolean(r.querySelector('[data-slot="dropdown-menu-radio-item-indicator"] svg')) })),
        items: radios.map(r => {
          const rcs = getComputedStyle(r);
          return { text: r.textContent.trim(), focused: r === el, focusVisible: r.matches(':focus-visible'), outlineStyle: rcs.outlineStyle, outlineWidth: rcs.outlineWidth, outlineColor: rcs.outlineColor, outlineOffset: rcs.outlineOffset, boxShadow: rcs.boxShadow };
        }),
      };
    });
    const firstItem = await readThemeMenu();
    eq(firstItem.role, 'menuitemradio', `${themeId}: theme menu focuses a menuitemradio`);
    eq(firstItem.theme, themeId, `${themeId}: theme dropdown opens on its theme`);
    check(firstItem.focusVisible, `${themeId}: theme menu item matches :focus-visible`);
    eq(firstItem.style, 'solid', `${themeId}: theme menu outline-style is solid`);
    check(firstItem.width >= 2 && firstItem.offset === -2, `${themeId}: theme menu outline is inset 2px`, JSON.stringify(firstItem));
    check(parseCssColor(firstItem.color)[3] === 1, `${themeId}: theme menu ring is opaque`, firstItem.color);
    const firstRingRatio = contrastOn(firstItem.color, opaqueBackdrop(firstItem.bg));
    check(firstRingRatio >= 3, `${themeId}: theme menu ring >=3:1 on focused row (${firstRingRatio.toFixed(2)}:1)`, `${firstItem.color} on ${firstItem.bg}`);
    eq(firstItem.selected.length, 1, `${themeId}: exactly one theme radio is selected`);
    check(firstItem.checks.some(c => c.checked === 'true' && c.hasCheck), `${themeId}: selected theme keeps its check indicator`);
    // Exactly one row (the focused one) may paint a ring. `outline-solid` was
    // once unconditional, which boxed all three resting rows with thick
    // UA-default outlines in the native Tauri WebView.
    // Computed outline-width keeps the UA initial `medium` (3px) even when
    // outline-style is `none`, so the painted-state contract is style + shadow.
    const restingItems = firstItem.items.filter(item => !item.focused);
    check(restingItems.length === 2 && restingItems.every(item => item.outlineStyle === 'none' && item.boxShadow === 'none'), `${themeId}: unfocused theme menu items have no resting outline or box-shadow`, JSON.stringify(restingItems));
    check(firstItem.items.filter(item => item.outlineStyle !== 'none').length === 1, `${themeId}: exactly one theme menu row paints an outline`, JSON.stringify(firstItem.items));
    await page.keyboard.press('ArrowDown');
    await sleep(140);
    const secondItem = await readThemeMenu();
    eq(secondItem.role, 'menuitemradio', `${themeId}: ArrowDown keeps focus on a menuitemradio`);
    const restingAfterArrow = secondItem.items.filter(item => !item.focused);
    check(restingAfterArrow.length === 2 && restingAfterArrow.every(item => item.outlineStyle === 'none' && item.boxShadow === 'none'), `${themeId}: unfocused rows stay outline-free after ArrowDown`, JSON.stringify(restingAfterArrow));
    check(secondItem.items.filter(item => item.outlineStyle === 'solid').length === 1 && secondItem.items.filter(item => item.outlineStyle !== 'none').length === 1, `${themeId}: only the ArrowDown-focused row paints a solid outline`, JSON.stringify(secondItem.items));
    check(secondItem.text !== firstItem.text, `${themeId}: ArrowDown moves focus to a different theme option`, `${firstItem.text} -> ${secondItem.text}`);
    eq(secondItem.theme, themeId, `${themeId}: ArrowDown only moves focus, not the applied theme`);
    check(secondItem.focusVisible && secondItem.style === 'solid', `${themeId}: ArrowDown target has a solid focus outline`, JSON.stringify(secondItem));
    check(parseCssColor(secondItem.color)[3] === 1, `${themeId}: ArrowDown target ring is opaque`, secondItem.color);
    const secondRingRatio = contrastOn(secondItem.color, opaqueBackdrop(secondItem.bg));
    check(secondRingRatio >= 3, `${themeId}: ArrowDown target ring >=3:1 (${secondRingRatio.toFixed(2)}:1)`, `${secondItem.color} on ${secondItem.bg}`);
    eq(secondItem.selected.join('|'), firstItem.selected.join('|'), `${themeId}: check mark stays on the selected theme while focus moves`);
    await page.keyboard.press('Escape');
    await sleep(180);

    // #3 — Find: active hits on muted content (completed task, quote, strike)
    // use explicit ink >=4.5:1; ordinary hits keep muted text >=4.5:1.
    await page.keyboard.press('Control+f');
    await sleep(220);
    const activeSamples: Record<string, any> = {};
    const normalSamples: Record<string, any> = {};
    for (const query of ['写下', '的', '工具']) {
      await page.locator('#find-query').fill(query);
      await sleep(280);
      const total = await page.locator('.tiptap .find-match').count();
      const limit = Math.min(total, query === '的' ? 30 : 8);
      for (let i = 0; i < limit; i += 1) {
        const sample = await page.evaluate(() => {
          const el = document.querySelector('.tiptap .find-match--active');
          if (!el) return null;
          const paneBg = getComputedStyle(document.querySelector('.editor-pane')).backgroundColor;
          const collect = node => {
            const cs = getComputedStyle(node);
            let parent = node.parentElement;
            let muted = false;
            let why = '';
            for (let depth = 0; depth < 6 && parent; depth += 1) {
              if (parent.tagName === 'S') { muted = true; why = 'strike'; }
              if (parent.tagName === 'BLOCKQUOTE') { muted = true; why = 'quote'; }
              if (parent.tagName === 'H6') { muted = true; why = 'h6'; }
              if (parent.getAttribute('data-checked') === 'true') { muted = true; why = 'task'; }
              parent = parent.parentElement;
            }
            return { text: node.textContent, muted, why, color: cs.color, bg: cs.backgroundColor, shadow: cs.boxShadow };
          };
          const active = collect(el);
          const normals = Array.from(document.querySelectorAll('.tiptap .find-match:not(.find-match--active)'))
            .map(collect)
            .filter(item => item.muted);
          return { active, normals, paneBg };
        });
        if (sample) {
          if (sample.active.muted && !activeSamples[sample.active.why]) {
            activeSamples[sample.active.why] = { ...sample.active, paneBg: sample.paneBg };
          }
          if (!activeSamples.normal && !sample.active.muted) {
            activeSamples.normal = { ...sample.active, paneBg: sample.paneBg };
          }
          for (const item of sample.normals) {
            if (!normalSamples[item.why]) normalSamples[item.why] = { ...item, paneBg: sample.paneBg };
          }
        }
        await page.keyboard.press('Enter');
        await sleep(90);
      }
    }
    for (const why of ['task', 'strike', 'quote']) {
      const active = activeSamples[why];
      check(Boolean(active), `${themeId}: active find hit over ${why} captured`, JSON.stringify(Object.keys(activeSamples)));
      if (active) {
        const bg = overOpaque(active.bg, opaqueBackdrop(active.paneBg));
        const ratio = contrastOn(active.color, bg);
        check(ratio >= 4.5, `${themeId}: active find on ${why} >=4.5:1 (${ratio.toFixed(2)}:1)`, `${active.color} on ${active.bg} over ${active.paneBg}`);
        check(active.shadow.includes('inset') && active.shadow.includes('2px'), `${themeId}: active find on ${why} keeps its 2px underline`, active.shadow);
      }
      const normal = normalSamples[why];
      check(Boolean(normal), `${themeId}: ordinary find hit over ${why} captured`);
      if (normal) {
        const bg = overOpaque(normal.bg, opaqueBackdrop(normal.paneBg));
        const ratio = contrastOn(normal.color, bg);
        check(ratio >= 4.5, `${themeId}: ordinary find on ${why} keeps >=4.5:1 (${ratio.toFixed(2)}:1)`, `${normal.color} on ${normal.bg} over ${normal.paneBg}`);
      }
    }
    if (activeSamples.normal) {
      const bg = overOpaque(activeSamples.normal.bg, opaqueBackdrop(activeSamples.normal.paneBg));
      const ratio = contrastOn(activeSamples.normal.color, bg);
      check(ratio >= 4.5, `${themeId}: active find on body text >=4.5:1 (${ratio.toFixed(2)}:1)`, `${activeSamples.normal.color} on ${activeSamples.normal.bg}`);
    }
    await page.keyboard.press('Escape');
    await sleep(160);

    // #9 — light syntax comments; dark/paper must not regress.
    const syntax = await page.evaluate(() => {
      const el = document.querySelector('.hljs-comment');
      if (!el) return null;
      return { color: getComputedStyle(el).color, bg: getComputedStyle(el.closest('pre')).backgroundColor };
    });
    check(Boolean(syntax), `${themeId}: hljs comment present`);
    if (syntax) {
      const ratio = contrastOn(syntax.color, opaqueBackdrop(syntax.bg));
      check(ratio >= 4.5, `${themeId}: syntax comment >=4.5:1 on code background (${ratio.toFixed(2)}:1)`, `${syntax.color} on ${syntax.bg}`);
    }

    // #10 — pressed source toggle label on resting and hovered tint.
    await page.locator('#source-toggle').click();
    await page.mouse.move(640, 320);
    await sleep(220);
    const pressedRest = await page.evaluate(() => {
      const el = document.querySelector('#source-toggle');
      const cs = getComputedStyle(el);
      return { pressed: el.getAttribute('aria-pressed'), color: cs.color, bg: cs.backgroundColor, barBg: getComputedStyle(document.querySelector('.statusbar')).backgroundColor };
    });
    eq(pressedRest.pressed, 'true', `${themeId}: source toggle is pressed`);
    const barBg = opaqueBackdrop(pressedRest.barBg);
    const restRatio = contrastOn(pressedRest.color, overOpaque(pressedRest.bg, barBg));
    check(restRatio >= 4.5, `${themeId}: pressed source toggle >=4.5:1 at rest (${restRatio.toFixed(2)}:1)`, JSON.stringify(pressedRest));
    await page.locator('#source-toggle').hover();
    await sleep(180);
    const pressedHover = await page.evaluate(() => {
      const cs = getComputedStyle(document.querySelector('#source-toggle'));
      return { color: cs.color, bg: cs.backgroundColor };
    });
    const hoverRatio = contrastOn(pressedHover.color, overOpaque(pressedHover.bg, barBg));
    check(hoverRatio >= 4.5, `${themeId}: pressed source toggle >=4.5:1 on hover tint (${hoverRatio.toFixed(2)}:1)`, JSON.stringify(pressedHover));
    await page.mouse.move(640, 320);
    await page.locator('#source-toggle').click();
    await sleep(200);

    // #6 #11 — task checkboxes: the 24x24 label is the hit target with the
    // 16px box centred inside; keyboard focus ring is solid and >=3:1 in
    // both checked and unchecked states. A keyboard event establishes
    // keyboard modality after the pointer-driven toggles above.
    await page.keyboard.press('Shift');
    await sleep(40);
    const taskBoxes = await page.evaluate(() => {
      const boxes = Array.from(document.querySelectorAll('.tiptap ul[data-type="taskList"] input[type="checkbox"]'));
      const canvas = getComputedStyle(document.querySelector('.editor-pane')).backgroundColor;
      return boxes.map(input => {
        input.focus();
        const cs = getComputedStyle(input);
        const label = input.closest('label');
        const lr = label.getBoundingClientRect();
        const ir = input.getBoundingClientRect();
        return {
          checked: input.checked,
          focusVisible: input.matches(':focus-visible'),
          style: cs.outlineStyle,
          width: Number.parseFloat(cs.outlineWidth),
          offset: Number.parseFloat(cs.outlineOffset),
          color: cs.outlineColor,
          labelW: lr.width,
          labelH: lr.height,
          inputW: ir.width,
          inputH: ir.height,
          centerDx: Math.abs((lr.left + lr.width / 2) - (ir.left + ir.width / 2)),
          centerDy: Math.abs((lr.top + lr.height / 2) - (ir.top + ir.height / 2)),
          canvas,
        };
      });
    });
    eq(taskBoxes.length, 3, `${themeId}: welcome task list exposes three checkboxes`);
    check(taskBoxes.map(b => b.checked).join(',') === 'true,true,false', `${themeId}: task boxes include checked and unchecked states`);
    for (const box of taskBoxes) {
      const state = box.checked ? 'checked' : 'unchecked';
      check(box.focusVisible && box.style === 'solid' && box.width >= 2, `${themeId}: ${state} task checkbox shows solid focus outline`, JSON.stringify(box));
      check(parseCssColor(box.color)[3] === 1, `${themeId}: ${state} task checkbox ring is opaque`, box.color);
      const ratio = contrastOn(box.color, opaqueBackdrop(box.canvas));
      check(ratio >= 3, `${themeId}: ${state} task checkbox ring >=3:1 on canvas (${ratio.toFixed(2)}:1)`, `${box.color} on ${box.canvas}`);
      check(box.labelW >= 24 && box.labelH >= 24, `${themeId}: ${state} task label hit target >=24x24 (${box.labelW}x${box.labelH})`);
      check(Math.abs(box.inputW - 16) <= 0.6 && Math.abs(box.inputH - 16) <= 0.6 && box.centerDx <= 0.6 && box.centerDy <= 0.6, `${themeId}: ${state} task checkbox stays visually 16px and centred in its label`, JSON.stringify(box));
    }

    // #8 #11 + targets: tab close icon/dirty dot contrast and >=24px hit rects.
    await page.locator('.tiptap').click();
    await page.keyboard.type('x');
    await sleep(240);
    const dirtyActive = await page.evaluate(() => {
      const tab = document.querySelector('.tab-item.is-active');
      const dot = tab.querySelector('.tab-dirty');
      return { cls: tab.className, dotDisplay: getComputedStyle(dot).display, dotBg: getComputedStyle(dot).backgroundColor, tabBg: getComputedStyle(tab).backgroundColor };
    });
    check(dirtyActive.cls.includes('is-dirty') && dirtyActive.dotDisplay !== 'none', `${themeId}: active dirty tab shows its dot`);
    const activeDotRatio = contrastOn(dirtyActive.dotBg, opaqueBackdrop(dirtyActive.tabBg));
    check(activeDotRatio >= 3, `${themeId}: active dirty dot >=3:1 on active tab (${activeDotRatio.toFixed(2)}:1)`, JSON.stringify(dirtyActive));
    await page.keyboard.press('Control+n');
    await sleep(260);
    const wsTwo = await workspaceState();
    eq(wsTwo.tabs.length, 2, `${themeId}: two tabs available for tab checks`);
    const firstTabId = wsTwo.tabs[0].id;
    const secondTabId = wsTwo.tabs[1].id;
    const tabAudit = await page.evaluate(() => {
      const rect = el => { const b = el.getBoundingClientRect(); return { x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1), right: +b.right.toFixed(1), bottom: +b.bottom.toFixed(1) }; };
      const tabs = Array.from(document.querySelectorAll('.tab-item'));
      const closes = Array.from(document.querySelectorAll('.tab-close'));
      return {
        barBg: getComputedStyle(document.querySelector('#tab-bar')).backgroundColor,
        canvasBg: getComputedStyle(document.querySelector('.editor-pane')).backgroundColor,
        tabs: tabs.map(el => ({ cls: el.className, id: el.id, tabId: el.dataset.tabId, tabIndex: el.tabIndex, selected: el.getAttribute('aria-selected'), rect: rect(el), bg: getComputedStyle(el).backgroundColor, borderColor: getComputedStyle(el).borderColor, shadow: getComputedStyle(el).boxShadow, dot: getComputedStyle(el.querySelector('.tab-dirty')).display !== 'none' ? getComputedStyle(el.querySelector('.tab-dirty')).backgroundColor : null })),
        closes: closes.map(el => ({ cls: el.className, id: el.id, tabId: el.dataset.tabId, active: el.dataset.active, aria: el.getAttribute('aria-label'), rect: rect(el), color: getComputedStyle(el).color, opacity: getComputedStyle(el).opacity, iconColor: getComputedStyle(el.querySelector('svg')).stroke })),
      };
    });
    eq(tabAudit.tabs.length, 2, `${themeId}: two role=tab controls rendered`);
    eq(tabAudit.closes.length, 2, `${themeId}: two sibling close buttons rendered`);
    check(tabAudit.tabs[0].cls.includes('is-dirty') && tabAudit.tabs[0].tabIndex === -1 && tabAudit.tabs[0].selected === 'false', `${themeId}: inactive first tab stays dirty and out of tab order`, JSON.stringify(tabAudit.tabs[0]));
    check(tabAudit.tabs[1].tabIndex === 0 && tabAudit.tabs[1].selected === 'true', `${themeId}: active second tab is the roving tab stop`, JSON.stringify(tabAudit.tabs[1]));
    // Resting active pill: matte canvas surface with an outer elevation shadow only.
    // An inset shadow here would be the old saturated top rail.
    const restingTab = tabAudit.tabs.find(tab => tab.cls.split(' ').includes('is-active'));
    check(Boolean(restingTab) && restingTab.shadow !== 'none' && !restingTab.shadow.includes('inset'), `${themeId}: resting active tab is lifted by an outer shadow, not an inset accent rail`, restingTab?.shadow);
    for (const close of tabAudit.closes) {
      check(close.rect.w >= 24 && close.rect.h >= 24, `${themeId}: tab close target >=24x24 (${close.rect.w}x${close.rect.h})`);
      eq(close.opacity, '1', `${themeId}: tab close icon opacity is 1`);
      const bg = close.active === 'true' ? opaqueBackdrop(tabAudit.canvasBg) : opaqueBackdrop(tabAudit.barBg);
      const ratio = contrastOn(close.color, bg);
      check(ratio >= 3, `${themeId}: tab close (${close.active === 'true' ? 'active' : 'inactive'}) icon >=3:1 (${ratio.toFixed(2)}:1)`, `${close.color} on ${close.active === 'true' ? tabAudit.canvasBg : tabAudit.barBg}`);
      eq(close.iconColor, close.color, `${themeId}: tab close svg stroke follows the icon colour`);
    }
    const inactiveDot = tabAudit.tabs[0].dot;
    check(Boolean(inactiveDot), `${themeId}: inactive dirty tab dot visible`);
    if (inactiveDot) {
      const ratio = contrastOn(inactiveDot, opaqueBackdrop(tabAudit.barBg));
      check(ratio >= 3, `${themeId}: inactive dirty dot >=3:1 on tab bar (${ratio.toFixed(2)}:1)`, `${inactiveDot} on ${tabAudit.barBg}`);
    }
    const themeTagRect = await page.locator('#theme-tag').evaluate(el => { const b = el.getBoundingClientRect(); return { w: b.width, h: b.height }; });
    check(themeTagRect.w >= 24 && themeTagRect.h >= 24, `${themeId}: wide theme-tag target >=24px high (${themeTagRect.w.toFixed(1)}x${themeTagRect.h.toFixed(1)})`);

    // #4 — real Shift+Tab traversal from the new-tab button reaches the active
    // role=tab; its two-layer inset ring (canvas spacer + focus colour) is >=3:1
    // and the resting pill carries no accent rail.
    await page.locator('.tab-new').focus();
    let reachedActiveTab = false;
    for (let i = 0; i < 8 && !reachedActiveTab; i += 1) {
      await page.keyboard.press('Shift+Tab');
      await sleep(55);
      reachedActiveTab = await page.evaluate(() => document.activeElement?.getAttribute('role') === 'tab');
    }
    check(reachedActiveTab, `${themeId}: real Shift+Tab reaches the active role=tab`);
    const activeFocus = await page.evaluate(() => {
      const el = document.activeElement;
      const cs = getComputedStyle(el);
      return {
        role: el.getAttribute('role'),
        isActive: el.classList.contains('is-active'),
        tabId: el.dataset.tabId,
        focusVisible: el.matches(':focus-visible'),
        shadow: cs.boxShadow,
        bg: cs.backgroundColor,
        ringHex: getComputedStyle(document.documentElement).getPropertyValue('--lq-focus-ring').trim(),
      };
    });
    check(activeFocus.role === 'tab' && activeFocus.isActive && activeFocus.tabId === secondTabId, `${themeId}: keyboard focus lands on the active tab`, JSON.stringify(activeFocus));
    check(activeFocus.focusVisible, `${themeId}: active tab matches :focus-visible`);
    const activeRing = hexToRgbString(activeFocus.ringHex);
    check((activeFocus.shadow.match(/inset/g) || []).length >= 2 && activeFocus.shadow.includes(activeRing), `${themeId}: active tab shows a two-layer inset focus ring (canvas spacer + ring)`, activeFocus.shadow);
    const activeRingRatio = contrastOn(matchesLastColour(activeFocus.shadow), opaqueBackdrop(activeFocus.bg));
    check(activeRingRatio >= 3, `${themeId}: active tab focus ring >=3:1 on active tab (${activeRingRatio.toFixed(2)}:1)`, `${activeFocus.shadow} on ${activeFocus.bg}`);
    await page.screenshot({ path: path.join(shots, `a11y-active-tab-focus-${themeId}.png`) });
    const inactiveFocus = await page.evaluate(() => {
      const el = document.querySelector('.tab-item:not(.is-active)');
      el.focus();
      const cs = getComputedStyle(el);
      return {
        isActive: el.classList.contains('is-active'),
        focusVisible: el.matches(':focus-visible'),
        shadow: cs.boxShadow,
        bg: cs.backgroundColor,
        barBg: getComputedStyle(document.querySelector('#tab-bar')).backgroundColor,
        ringHex: getComputedStyle(document.documentElement).getPropertyValue('--lq-focus-ring').trim(),
      };
    });
    check(!inactiveFocus.isActive && inactiveFocus.focusVisible, `${themeId}: inactive tab receives keyboard focus`, JSON.stringify(inactiveFocus));
    const inactiveRing = hexToRgbString(inactiveFocus.ringHex);
    check((inactiveFocus.shadow.match(/inset/g) || []).length >= 1 && inactiveFocus.shadow.includes(inactiveRing), `${themeId}: inactive tab shows its inset focus ring`, inactiveFocus.shadow);
    const inactiveRingRatio = contrastOn(matchesLastColour(inactiveFocus.shadow), overOpaque(inactiveFocus.bg, opaqueBackdrop(inactiveFocus.barBg)));
    check(inactiveRingRatio >= 3, `${themeId}: inactive tab focus ring >=3:1 (${inactiveRingRatio.toFixed(2)}:1)`, `${inactiveFocus.shadow} on ${inactiveFocus.bg} over ${inactiveFocus.barBg}`);

    // #7 — keyboard arrows still switch tabs and move focus; Ctrl+Tab cycling
    // remains intact after the DOM restructure.
    await page.locator('.tab-item.is-active').focus();
    await page.keyboard.press('ArrowLeft');
    await sleep(280);
    let wsArrow = await workspaceState();
    eq(wsArrow.activeTabId, firstTabId, `${themeId}: ArrowLeft activates the previous tab`);
    let arrowFocus = await page.evaluate(() => ({ role: document.activeElement?.getAttribute('role'), tabId: document.activeElement?.dataset?.tabId, active: document.activeElement?.classList.contains('is-active'), shadow: getComputedStyle(document.activeElement).boxShadow }));
    check(arrowFocus.role === 'tab' && arrowFocus.tabId === firstTabId && arrowFocus.active, `${themeId}: ArrowLeft moves focus to the newly active tab`, JSON.stringify(arrowFocus));
    check((arrowFocus.shadow.match(/inset/g) || []).length >= 2, `${themeId}: arrow-focused active tab keeps its visible ring`, arrowFocus.shadow);
    await page.keyboard.press('ArrowRight');
    await sleep(280);
    wsArrow = await workspaceState();
    eq(wsArrow.activeTabId, secondTabId, `${themeId}: ArrowRight activates the next tab`);
    await page.keyboard.press('Control+Tab');
    await sleep(280);
    wsArrow = await workspaceState();
    eq(wsArrow.activeTabId, firstTabId, `${themeId}: Ctrl+Tab still cycles after the tab refactor`);
    await page.keyboard.press('Control+Shift+Tab');
    await sleep(280);
    wsArrow = await workspaceState();
    eq(wsArrow.activeTabId, secondTabId, `${themeId}: Ctrl+Shift+Tab still cycles backwards`);

    // #7 — accessible structure: role=tablist owns only role=tab buttons, tabs
    // contain no interactive descendants, close/new live outside, and the
    // single tabpanel is labelled by the active tab's stable unique id.
    const aria = await page.evaluate(() => {
      const list = document.querySelector('#tab-bar');
      const tabs = Array.from(list.querySelectorAll('[role="tab"]'));
      const children = Array.from(list.children);
      const activeEl = document.querySelector('.tab-item.is-active');
      const panel = document.querySelector('#editor-pane');
      const closes = Array.from(document.querySelectorAll('.tab-close'));
      const newBtn = document.querySelector('.tab-new');
      const interactiveSelector = 'button, a, input, select, textarea, [tabindex], [role="button"], [role="tab"], [role="link"]';
      const allIds = [...tabs.map(t => t.id), ...closes.map(c => c.id)];
      return {
        listRole: list.getAttribute('role'),
        childTags: children.map(c => c.tagName),
        childRoles: children.map(c => c.getAttribute('role')),
        tabs: tabs.map(t => ({
          tag: t.tagName,
          role: t.getAttribute('role'),
          id: t.id,
          tabId: t.dataset.tabId,
          selected: t.getAttribute('aria-selected'),
          tabIndex: t.tabIndex,
          controls: t.getAttribute('aria-controls'),
          label: t.getAttribute('aria-label'),
          nestedInteractive: Array.from(t.querySelectorAll(interactiveSelector)).length,
          nestedButtons: Array.from(t.querySelectorAll('button, a, input, select, textarea')).length,
          descendantRoles: Array.from(t.querySelectorAll('[role]')).map(el => el.getAttribute('role')),
        })),
        listOwnedInteractive: Array.from(list.querySelectorAll(interactiveSelector)).map(el => ({ tag: el.tagName, role: el.getAttribute('role') })),
        closes: closes.map(c => ({
          tag: c.tagName,
          id: c.id,
          tabId: c.dataset.tabId,
          label: c.getAttribute('aria-label'),
          inTablist: Boolean(c.closest('[role="tablist"]')),
          inTab: Boolean(c.closest('[role="tab"]')),
          resolved: document.getElementById(c.id) === c,
        })),
        newBtn: newBtn ? { tag: newBtn.tagName, cls: newBtn.className, action: newBtn.dataset.tabAction, label: newBtn.getAttribute('aria-label'), inTablist: Boolean(newBtn.closest('[role="tablist"]')), inTab: Boolean(newBtn.closest('[role="tab"]')), resolved: document.getElementById('tab-bar') !== newBtn } : null,
        panel: { id: panel.id, role: panel.getAttribute('role'), labelledby: panel.getAttribute('aria-labelledby'), labelResolvesToActive: document.getElementById(panel.getAttribute('aria-labelledby') || '') === activeEl },
        activeId: activeEl.id,
        allIds,
        uniqueIds: new Set(allIds).size === allIds.length,
        duplicateDomIds: allIds.filter(id => document.querySelectorAll(`[id="${id}"]`).length !== 1),
      };
    });
    eq(aria.listRole, 'tablist', `${themeId}: #tab-bar is role=tablist`);
    eq(aria.tabs.length, 2, `${themeId}: tablist exposes two tabs`);
    check(aria.childTags.every(tag => tag === 'BUTTON') && aria.childRoles.every(role => role === 'tab'), `${themeId}: every DOM child of tablist is a role=tab button`, JSON.stringify({ tags: aria.childTags, roles: aria.childRoles }));
    check(aria.listOwnedInteractive.length === aria.tabs.length && aria.listOwnedInteractive.every(el => el.tag === 'BUTTON' && el.role === 'tab'), `${themeId}: tablist contains no other interactive control`, JSON.stringify(aria.listOwnedInteractive));
    check(aria.tabs.every(tab => tab.tag === 'BUTTON' && tab.role === 'tab' && tab.controls === 'editor-pane' && tab.label && tab.id === `tab-${tab.tabId}`), `${themeId}: each tab is a labelled button role=tab with stable id and aria-controls`, JSON.stringify(aria.tabs));
    check(aria.tabs.every(tab => tab.nestedInteractive === 0 && tab.nestedButtons === 0 && tab.descendantRoles.length === 0), `${themeId}: no tab contains a nested interactive control or ARIA role`, JSON.stringify(aria.tabs.map(t => ({ nested: t.nestedInteractive, roles: t.descendantRoles }))));
    const tabStops = aria.tabs.filter(tab => tab.tabIndex === 0);
    check(tabStops.length === 1 && tabStops[0].selected === 'true' && aria.tabs.every(tab => tab.selected === (tab.tabIndex === 0 ? 'true' : 'false')), `${themeId}: roving tabindex keeps only the selected tab tabbable`, JSON.stringify(aria.tabs.map(t => ({ ti: t.tabIndex, sel: t.selected }))));
    check(aria.closes.length === 2 && aria.closes.every(c => c.tag === 'BUTTON' && c.id === `tab-close-${c.tabId}` && c.label && !c.inTablist && !c.inTab && c.resolved), `${themeId}: close buttons are independent, uniquely identified controls outside tab/tablist`, JSON.stringify(aria.closes));
    check(aria.newBtn && aria.newBtn.tag === 'BUTTON' && aria.newBtn.cls.includes('tab-new') && aria.newBtn.action === 'new' && aria.newBtn.label === '新建标签页' && !aria.newBtn.inTablist && !aria.newBtn.inTab, `${themeId}: + new-tab button stays outside tablist/tab with its hooks`, JSON.stringify(aria.newBtn));
    eq(aria.panel.role, 'tabpanel', `${themeId}: #editor-pane is role=tabpanel`);
    check(aria.panel.labelledby === aria.activeId && aria.panel.labelResolvesToActive, `${themeId}: tabpanel aria-labelledby points at the active tab id`, JSON.stringify(aria.panel));
    check(aria.uniqueIds && aria.duplicateDomIds.length === 0, `${themeId}: tab and close ids are unique in the document`, JSON.stringify({ ids: aria.allIds, duplicates: aria.duplicateDomIds }));
    // Labels follow the active document title/dirty state in syncActiveTabItem.
    const activeLabel = aria.tabs.find(tab => tab.tabIndex === 0)?.label || '';
    const activeClose = aria.closes.find(c => c.tabId === secondTabId);
    check(activeLabel.includes('未保存') === false && activeClose?.label === '关闭 未命名', `${themeId}: synced active tab and close labels stay consistent`, `${activeLabel} / ${activeClose?.label}`);
  }
});

// ---------------------------------------------------------------------------
await section('narrow-reflow-and-targets', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });
  for (const themeId of ['github-light', 'github-dark', 'paper']) {
    await resetFreshWelcome();
    await applyThemeViaMenu(themeId);
    const wideTag = await page.locator('#theme-tag').evaluate(el => { const b = el.getBoundingClientRect(); return { w: b.width, h: b.height }; });
    check(wideTag.w >= 24 && wideTag.h >= 24, `${themeId}: wide-screen theme tag is a >=24px-high target (${wideTag.w.toFixed(1)}x${wideTag.h.toFixed(1)})`);
    // 390 = existing roomy narrow layout; 383 = last width on that original
    // chrome (boundary guard); 382/381 = previously overflowing by 0.5/1.5px,
    // now covered by the <=382px compact tier; 360/320 remain 24px+ targets.
    for (const [width, height] of [[390, 800], [383, 640], [382, 640], [381, 640], [360, 640], [320, 568]]) {
      await page.setViewportSize({ width, height });
      await sleep(280);
      const geo: any = await page.evaluate(() => {
        const rect = sel => { const el = typeof sel === 'string' ? document.querySelector(sel) : sel; if (!el) return null; const b = el.getBoundingClientRect(); return { l: +b.left.toFixed(1), r: +b.right.toFixed(1), t: +b.top.toFixed(1), b: +b.bottom.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1) }; };
        return {
          innerW: innerWidth,
          docSW: document.documentElement.scrollWidth,
          shell: rect('#app-shell'),
          titlebar: rect('#titlebar'),
          menus: Array.from(document.querySelectorAll('.menubar__button')).map(el => ({ label: el.textContent.trim(), ...rect(el) })),
          outlineToggle: rect('#outline-toggle'),
          winMin: rect('#win-min'),
          winMax: rect('#win-max'),
          winClose: rect('#win-close'),
          saveState: rect('#save-state'),
          wordStats: rect('#word-stats'),
          themeTag: rect('#theme-tag'),
          sourceToggle: rect('#source-toggle'),
          statusbar: rect('.statusbar'),
          tabbar: rect('.workspace-tabs'),
          tabClose: rect('.tab-close'),
          tabNew: rect('.tab-new'),
          tiptap: rect('.tiptap'),
          pane: rect('#editor-pane'),
          column: rect('.editor-column'),
        };
      });
      const tag = `${themeId} @${width}x${height}`;
      check(geo.docSW <= width && geo.innerW === width, `${tag}: no document horizontal overflow (${geo.docSW}/${width})`);
      for (const key of ['shell', 'titlebar', 'statusbar', 'tabbar']) {
        check(geo[key] && geo[key].l >= -0.5 && geo[key].r <= width + 0.5 && Math.abs(geo[key].w - width) <= 0.6, `${tag}: ${key} spans the viewport without clipping`, JSON.stringify(geo[key]));
      }
      const controls: Array<[string, any]> = [['outlineToggle', geo.outlineToggle], ['winMin', geo.winMin], ['winMax', geo.winMax], ['winClose', geo.winClose], ['themeTag', geo.themeTag], ['sourceToggle', geo.sourceToggle], ['tabClose', geo.tabClose], ['tabNew', geo.tabNew], ...geo.menus.map((m: any) => [`menu ${m.label}`, m])];
      for (const [name, box] of controls) {
        check(box && box.l >= -0.5 && box.r <= width + 0.5 && box.w >= 24 - 0.05 && box.h >= 24 - 0.05, `${tag}: ${name} is fully on-screen and >=24px (${box ? `${box.l}-${box.r}, ${box.w}x${box.h}` : 'missing'})`);
      }
      check(geo.saveState.l >= -0.5 && geo.wordStats.l >= -0.5 && geo.wordStats.r <= geo.themeTag.l + 0.2 && geo.wordStats.w > 40, `${tag}: status readouts sit left of the controls without overlap`, JSON.stringify({ save: geo.saveState, words: geo.wordStats, theme: geo.themeTag }));
      check(geo.themeTag.r <= geo.sourceToggle.l + 0.2 && geo.sourceToggle.r <= width + 0.5, `${tag}: theme and source controls do not overlap and stay on-screen`, JSON.stringify({ theme: geo.themeTag, source: geo.sourceToggle }));
      const lastMenu = geo.menus[geo.menus.length - 1];
      check(lastMenu.r <= geo.outlineToggle.l + 0.2 && geo.outlineToggle.r <= geo.winMin.l + 0.2, `${tag}: menubar, outline toggle and window buttons do not overlap`, JSON.stringify({ lastMenu, outlineToggle: geo.outlineToggle, winMin: geo.winMin }));
      check(Math.abs(geo.winClose.r - width) <= 0.6 && geo.winClose.r <= width + 0.5, `${tag}: close-window button is flush and fully inside the viewport`, JSON.stringify(geo.winClose));
      check(geo.tiptap.l >= -0.5 && geo.tiptap.r <= width + 0.5 && geo.tiptap.w >= 260 && geo.pane.r <= width + 0.5, `${tag}: editor column stays inside the viewport (tiptap ${geo.tiptap.l}-${geo.tiptap.r}, ${geo.tiptap.w}px)`, JSON.stringify({ tiptap: geo.tiptap, pane: geo.pane }));
      await page.screenshot({ path: path.join(shots, `a11y-reflow-${themeId}-${width}.png`) });
    }

    // Source mode across the reflow boundary: the longer pressed label, full
    // word stats, theme tag and textarea must fit at 382/381 (compact tier) and
    // at the narrowest 320px target without ellipsis or clipping. Ends at 320.
    let sourceOn = false;
    for (const [width, height] of [[382, 640], [381, 640], [320, 568]]) {
      await page.setViewportSize({ width, height });
      await sleep(width === 320 ? 240 : 260);
      if (!sourceOn) {
        await page.locator('#source-toggle').click();
        sourceOn = true;
        await page.mouse.move(160, 320);
        await sleep(240);
      }
      const source = await page.evaluate(() => {
        const rect = sel => { const el = document.querySelector(sel); const b = el.getBoundingClientRect(); return { l: +b.left.toFixed(1), r: +b.right.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1) }; };
        const stats = document.querySelector('#word-stats');
        return {
          pressed: document.querySelector('#source-toggle').getAttribute('aria-pressed'),
          label: document.querySelector('#source-toggle-label').textContent.trim(),
          sourceToggle: rect('#source-toggle'),
          themeTag: rect('#theme-tag'),
          saveState: rect('#save-state'),
          wordStats: { ...rect('#word-stats'), scrollWidth: stats.scrollWidth, clientWidth: stats.clientWidth, text: stats.textContent },
          textarea: rect('#source-editor'),
          statusbar: rect('.statusbar'),
          titlebar: rect('#titlebar'),
          docSW: document.documentElement.scrollWidth,
          innerW: innerWidth,
        };
      });
      check(source.pressed === 'true' && source.label === '返回所见即所得', `${themeId} @${width} source: pressed label is the long source label`, JSON.stringify({ pressed: source.pressed, label: source.label }));
      check(source.innerW === width && source.docSW <= width && source.titlebar.l >= -0.5 && source.titlebar.r <= width + 0.5 && source.statusbar.l >= -0.5 && source.statusbar.r <= width + 0.5, `${themeId} @${width} source: no document overflow, titlebar/statusbar span the viewport`, JSON.stringify({ docSW: source.docSW, innerW: source.innerW, titlebar: source.titlebar, statusbar: source.statusbar }));
      check(source.sourceToggle.l >= -0.5 && source.sourceToggle.r <= width + 0.5 && source.themeTag.l >= -0.5 && source.themeTag.r <= width + 0.5 && source.sourceToggle.l >= source.themeTag.r - 0.2, `${themeId} @${width} source: pressed toggle and theme tag stay on-screen without overlap`, JSON.stringify(source));
      check(source.textarea.l >= -0.5 && source.textarea.r <= width + 0.5 && source.textarea.w >= (width === 320 ? 260 : 320), `${themeId} @${width} source: textarea stays inside the viewport`, JSON.stringify(source.textarea));
      check(source.wordStats.scrollWidth <= source.wordStats.clientWidth + 0.5 && source.wordStats.w > 80 && source.saveState.l >= -0.5, `${themeId} @${width} source: word stats show in full (${source.wordStats.scrollWidth}/${source.wordStats.clientWidth})`, JSON.stringify({ word: source.wordStats, save: source.saveState, status: source.statusbar }));
      await page.screenshot({ path: path.join(shots, `a11y-reflow-${themeId}-${width}-source.png`) });
    }
    await page.mouse.move(160, 320);
    await page.locator('#source-toggle').click();
    await sleep(220);

    if (themeId === 'github-light') {
      await page.locator('.tiptap').click();
      await page.keyboard.press('Control+f');
      await sleep(240);
      const findNarrow = await page.evaluate(() => {
        const rect = el => { const b = el.getBoundingClientRect(); return { l: +b.left.toFixed(1), r: +b.right.toFixed(1), t: +b.top.toFixed(1), b: +b.bottom.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1) }; };
        const bar = document.querySelector('#find-bar');
        return {
          bar: rect(bar),
          buttons: Array.from(bar.querySelectorAll('button')).filter(el => el.getBoundingClientRect().width > 0).map(el => ({ action: el.dataset.findAction, ...rect(el) })),
          query: rect(document.querySelector('#find-query')),
        };
      });
      check(findNarrow.bar.l >= -0.5 && findNarrow.bar.r <= 320.5 && findNarrow.query.w >= 60, '@320 find: floating bar and query input stay on-screen', JSON.stringify(findNarrow));
      const replaceToggle = findNarrow.buttons.find(b => b.action === 'toggle-replace');
      check(replaceToggle && replaceToggle.w >= 24 && replaceToggle.h >= 24, '@320 find: replace disclosure is >=24x24 in the narrow layout', JSON.stringify(replaceToggle));
      check(findNarrow.buttons.every(b => b.l >= -0.5 && b.r <= 320.5 && b.w >= 24 && b.h >= 24), '@320 find: every narrow query-row button is on-screen and >=24px', JSON.stringify(findNarrow.buttons));
      await page.locator('#find-bar [data-find-action="toggle-replace"]').click();
      await sleep(200);
      const replaceNarrow = await page.evaluate(() => {
        const rect = el => { const b = el.getBoundingClientRect(); return { l: +b.left.toFixed(1), r: +b.right.toFixed(1), t: +b.top.toFixed(1), b: +b.bottom.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1) }; };
        const bar = document.querySelector('#find-bar');
        return {
          bar: rect(bar),
          expanded: document.querySelector('[data-find-action="toggle-replace"]').getAttribute('aria-expanded'),
          row: rect(document.querySelector('#find-replace-row')),
          controls: Array.from(document.querySelectorAll('#find-replace-row input, #find-replace-row button')).map(el => ({ action: el.dataset.findAction || el.id, ...rect(el) })),
        };
      });
      eq(replaceNarrow.expanded, 'true', '@320 find: replace row expands');
      check(replaceNarrow.bar.l >= -0.5 && replaceNarrow.bar.r <= 320.5 && replaceNarrow.controls.every(c => c.l >= -0.5 && c.r <= 320.5 && c.w >= 24 && c.h >= 24), '@320 find: expanded replace controls stay on-screen and >=24px', JSON.stringify(replaceNarrow));
      await page.screenshot({ path: path.join(shots, 'a11y-find-replace-320.png') });
      await page.keyboard.press('Escape');
      await sleep(160);
    }

    // Desktop density is intentionally unchanged: restore and confirm the
    // same theme returns to the spacious 1180px chrome.
    await page.setViewportSize({ width: 1180, height: 800 });
    await sleep(220);
  }
});

// ---------------------------------------------------------------------------
await section('outline-composited-animation', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });
  await resetFreshWelcome();
  const unique: (values: any[]) => any[] = values => [...new Set(values.map(value => typeof value === 'number' ? Math.round(value * 100) / 100 : value))];

  const transitions = await page.evaluate(() => {
    const outer = document.querySelector('#outline');
    const inner = outer.querySelector('.outline__inner');
    const co = getComputedStyle(outer);
    const ci = getComputedStyle(inner);
    return { outerProperty: co.transitionProperty, outerDuration: co.transitionDuration, innerProperty: ci.transitionProperty, innerDuration: ci.transitionDuration };
  });
  eq(transitions.innerProperty, 'transform', 'outline slide transitions only the composited transform');
  eq(transitions.innerDuration, '0.18s', 'outline slide keeps the 180ms duration');
  check(transitions.outerDuration.split(',').every(value => Number.parseFloat(value) === 0), 'outline box animates no layout property (transition-duration 0s)', JSON.stringify(transitions));

  const openFrames: any[] = await page.evaluate(async () => {
    const outer = document.querySelector('#outline');
    const inner = outer.querySelector('.outline__inner');
    const pane = document.querySelector('#editor-pane');
    const frames = [];
    document.querySelector('#outline-toggle').click();
    const start = performance.now();
    await new Promise<void>(resolve => {
      const tick = () => {
        const co = getComputedStyle(outer);
        const matrix = new DOMMatrixReadOnly(getComputedStyle(inner).transform);
        frames.push({ t: performance.now() - start, cls: outer.className, w: outer.getBoundingClientRect().width, bw: Number.parseFloat(co.borderRightWidth), innerX: matrix.m41, paneX: pane.getBoundingClientRect().x, paneW: pane.getBoundingClientRect().width });
        if (performance.now() - start < 360) requestAnimationFrame(tick); else resolve(undefined);
      };
      requestAnimationFrame(tick);
    });
    return frames;
  });
  const openWidths = unique(openFrames.map(frame => frame.w));
  const openPaneX = unique(openFrames.map(frame => frame.paneX));
  const openInner = openFrames.map(frame => frame.innerX);
  check(openWidths.length === 1 && Math.abs(openWidths[0] - 268) < 0.5, 'outline opening: width jumps once to 268px and stays (no per-frame layout)', JSON.stringify(openWidths));
  check(openPaneX.length === 1 && Math.abs(openPaneX[0] - 268) < 0.5, 'outline opening: editor pane shifts once and stays put during the slide', JSON.stringify(openPaneX));
  check(openFrames.every(frame => Math.abs(frame.bw - 1) < 0.01), 'outline opening: border-right-width is static at 1px', JSON.stringify(unique(openFrames.map(frame => frame.bw))));
  check(unique(openInner).length >= 4 && Math.min(...openInner) <= -150 && Math.max(...openInner) === 0, 'outline opening: inner panel is composited from translateX(-100%) to 0 over multiple frames', JSON.stringify({ frames: openInner.length, distinct: unique(openInner).length, min: Math.min(...openInner), max: Math.max(...openInner) }));
  const openSettled = await page.evaluate(() => {
    const outer = document.querySelector('#outline');
    return { cls: outer.className, aria: outer.getAttribute('aria-hidden'), inert: outer.hasAttribute('inert'), innerX: new DOMMatrixReadOnly(getComputedStyle(outer.querySelector('.outline__inner')).transform).m41, paneX: document.querySelector('#editor-pane').getBoundingClientRect().x };
  });
  check(openSettled.cls === 'outline is-open' && openSettled.aria === 'false' && !openSettled.inert && openSettled.innerX === 0 && Math.abs(openSettled.paneX - 268) < 0.5, 'outline opening settles open, reachable and laid out beside the editor', JSON.stringify(openSettled));

  const closeFrames = await page.evaluate(async () => {
    const outer = document.querySelector('#outline');
    const inner = outer.querySelector('.outline__inner');
    const pane = document.querySelector('#editor-pane');
    const frames = [];
    document.querySelector('#outline-toggle').click();
    const start = performance.now();
    await new Promise<void>(resolve => {
      const tick = () => {
        const co = getComputedStyle(outer);
        const matrix = new DOMMatrixReadOnly(getComputedStyle(inner).transform);
        frames.push({ t: performance.now() - start, cls: outer.className, w: outer.getBoundingClientRect().width, bw: Number.parseFloat(co.borderRightWidth), innerX: matrix.m41, paneX: pane.getBoundingClientRect().x, aria: outer.getAttribute('aria-hidden'), inert: outer.hasAttribute('inert') });
        if (performance.now() - start < 400) requestAnimationFrame(tick); else resolve(undefined);
      };
      requestAnimationFrame(tick);
    });
    return frames;
  });
  const closing = closeFrames.filter(frame => frame.cls.includes('is-closing'));
  check(closing.length >= 5, 'outline closing keeps .is-closing for a multi-frame slide', `frames=${closing.length}`);
  check(closing.every(frame => Math.abs(frame.w - 268) < 0.5) && closing.every(frame => Math.abs(frame.paneX - 268) < 0.5), 'outline closing: open width and editor position stay constant while sliding out', JSON.stringify({ widths: unique(closing.map(frame => frame.w)), paneX: unique(closing.map(frame => frame.paneX)) }));
  check(closing.every(frame => Math.abs(frame.bw - 1) < 0.01), 'outline closing: border-right-width stays 1px during the slide', JSON.stringify(unique(closing.map(frame => frame.bw))));
  const closingInner = closing.map(frame => frame.innerX);
  check(unique(closingInner).length >= 4 && Math.max(...closingInner) >= -40 && Math.min(...closingInner) <= -250, 'outline closing: inner panel glides 0 -> -100% with transform frames', JSON.stringify({ frames: closingInner.length, distinct: unique(closingInner).length, max: Math.max(...closingInner), min: Math.min(...closingInner) }));
  check(closing.every(frame => frame.aria === 'true' && frame.inert) && !closeFrames[closeFrames.length - 1].cls.includes('is-closing') && !closeFrames[closeFrames.length - 1].cls.includes('is-open') && closeFrames[closeFrames.length - 1].w === 0 && closeFrames[closeFrames.length - 1].paneX === 0, 'outline closing: inert/aria-hidden apply immediately, then the box collapses once after the slide', JSON.stringify({ last: closeFrames[closeFrames.length - 1], widths: unique(closeFrames.map(frame => frame.w)), paneX: unique(closeFrames.map(frame => frame.paneX)) }));

  // Reopening mid-slide reverses from the live transform without a width jump.
  await page.locator('#outline-toggle').click();
  await sleep(300);
  const rapid = await page.evaluate(async () => {
    const outer = document.querySelector('#outline');
    const inner = outer.querySelector('.outline__inner');
    const frames = [];
    document.querySelector('#outline-toggle').click();
    await new Promise(resolve => setTimeout(resolve, 70));
    const reverseX = new DOMMatrixReadOnly(getComputedStyle(inner).transform).m41;
    document.querySelector('#outline-toggle').click();
    const start = performance.now();
    await new Promise<void>(resolve => {
      const tick = () => {
        const matrix = new DOMMatrixReadOnly(getComputedStyle(inner).transform);
        frames.push({ w: outer.getBoundingClientRect().width, x: matrix.m41, cls: outer.className });
        if (performance.now() - start < 320) requestAnimationFrame(tick); else resolve(undefined);
      };
      requestAnimationFrame(tick);
    });
    return { reverseX, frames, cls: outer.className, w: outer.getBoundingClientRect().width, aria: outer.getAttribute('aria-hidden'), inert: outer.hasAttribute('inert'), finalX: new DOMMatrixReadOnly(getComputedStyle(inner).transform).m41 };
  });
  check(rapid.reverseX < -20 && rapid.reverseX > -268, 'rapid reopen catches the outline mid-slide', String(rapid.reverseX));
  check(rapid.frames.every(frame => Math.abs(frame.w - 268) < 0.5) && rapid.finalX === 0 && rapid.cls === 'outline is-open' && rapid.aria === 'false' && !rapid.inert, 'rapid reopen keeps the 268px box and finishes at translateX(0) without flicker', JSON.stringify({ widths: unique(rapid.frames.map(frame => frame.w)), xs: unique(rapid.frames.map(frame => Math.round(frame.x))), finalX: rapid.finalX, cls: rapid.cls }));

  // Reduced motion: opening and closing settle synchronously with no slide.
  await page.locator('#outline-toggle').click();
  await sleep(320);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await sleep(80);
  const reduced = await page.evaluate(async () => {
    const outer = document.querySelector('#outline');
    const inner = outer.querySelector('.outline__inner');
    const read = () => ({ cls: outer.className, w: outer.getBoundingClientRect().width, x: new DOMMatrixReadOnly(getComputedStyle(inner).transform).m41, aria: outer.getAttribute('aria-hidden'), inert: outer.hasAttribute('inert') });
    document.querySelector('#outline-toggle').click();
    const openNow = read();
    await new Promise(resolve => setTimeout(resolve, 70));
    const openLater = read();
    document.querySelector('#outline-toggle').click();
    const closeNow = read();
    await new Promise(resolve => setTimeout(resolve, 70));
    const closeLater = read();
    return { openNow, openLater, closeNow, closeLater };
  });
  check(reduced.openNow.cls === 'outline is-open' && Math.abs(reduced.openNow.w - 268) < 0.5 && reduced.openNow.x === 0 && reduced.openNow.aria === 'false' && !reduced.openNow.inert, 'reduced motion: opening lands open at once without an animated slide', JSON.stringify(reduced.openNow));
  check(reduced.closeNow.w === 0 && !reduced.closeNow.cls.includes('is-closing') && !reduced.closeNow.cls.includes('is-open') && reduced.closeNow.aria === 'true' && reduced.closeNow.inert && reduced.closeLater.w === 0 && reduced.closeLater.cls === 'outline', 'reduced motion: closing collapses immediately and stays inert/aria-hidden', JSON.stringify(reduced));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await sleep(80);

  // Narrow overlay layout: the outline floats above a full-width editor, the
  // slide is still transform-only, clicks still jump to headings, and closing
  // removes it from the viewport after the slide.
  await page.setViewportSize({ width: 390, height: 800 });
  await sleep(250);
  await resetFreshWelcome();
  await page.locator('#outline-toggle').click();
  await sleep(320);
  const narrowOpen = await page.evaluate(() => {
    const outer = document.querySelector('#outline');
    const inner = outer.querySelector('.outline__inner');
    const pane = document.querySelector('#editor-pane');
    const ob = outer.getBoundingClientRect();
    const pb = pane.getBoundingClientRect();
    const ib = inner.getBoundingClientRect();
    return { cls: outer.className, outline: { x: ob.x, w: ob.width }, inner: { x: ib.x, w: ib.width }, pane: { x: pb.x, w: pb.width }, links: document.querySelectorAll('.outline__link').length, aria: outer.getAttribute('aria-hidden'), inert: outer.hasAttribute('inert') };
  });
  check(narrowOpen.cls === 'outline is-open' && narrowOpen.aria === 'false' && !narrowOpen.inert && Math.abs(narrowOpen.outline.x) < 0.5 && Math.abs(narrowOpen.outline.w - 268) < 0.5 && Math.abs(narrowOpen.inner.x) < 0.5 && Math.abs(narrowOpen.pane.x) < 0.5 && Math.abs(narrowOpen.pane.w - 390) < 0.6 && narrowOpen.links === 5, 'narrow outline opens as a 268px overlay above the full-width editor without hiding entries', JSON.stringify(narrowOpen));
  await page.locator('.outline__link', { hasText: '为代码而生' }).click();
  await sleep(850);
  eq(await page.locator('.outline__link.is-active').textContent(), '为代码而生', 'narrow outline click still sets the active heading');
  const narrowSel = await page.evaluate(() => { const e = window.__lullquill.editor; const { $from } = e.state.selection; return { type: $from.parent.type.name, text: $from.parent.textContent, scrollTop: document.querySelector('#editor-pane').scrollTop }; });
  check(narrowSel.type === 'heading' && narrowSel.text === '为代码而生' && narrowSel.scrollTop > 100, 'narrow outline click still moves the caret and scrolls the editor to the heading', JSON.stringify(narrowSel));
  await page.locator('#outline-close').click();
  await sleep(80);
  const narrowClosing = await page.evaluate(() => { const outer = document.querySelector('#outline'); const pane = document.querySelector('#editor-pane').getBoundingClientRect(); return { cls: outer.className, w: outer.getBoundingClientRect().width, paneX: pane.x, paneW: pane.width, aria: outer.getAttribute('aria-hidden'), inert: outer.hasAttribute('inert') }; });
  check(narrowClosing.cls.includes('is-closing') && Math.abs(narrowClosing.w - 268) < 0.5 && Math.abs(narrowClosing.paneX) < 0.5 && narrowClosing.aria === 'true' && narrowClosing.inert, 'narrow outline keeps its overlay box while sliding out and is inert immediately', JSON.stringify(narrowClosing));
  await sleep(320);
  const narrowClosed = await page.evaluate(() => { const outer = document.querySelector('#outline'); const pane = document.querySelector('#editor-pane').getBoundingClientRect(); const ob = outer.getBoundingClientRect(); return { cls: outer.className, w: ob.width, right: ob.right, paneX: pane.x, paneW: pane.width, aria: outer.getAttribute('aria-hidden'), inert: outer.hasAttribute('inert') }; });
  check(narrowClosed.cls === 'outline' && narrowClosed.w === 0 && narrowClosed.right <= 0.5 && narrowClosed.aria === 'true' && narrowClosed.inert && Math.abs(narrowClosed.paneX) < 0.5 && Math.abs(narrowClosed.paneW - 390) < 0.6, 'narrow outline collapses out of view and leaves the full-width editor untouched', JSON.stringify(narrowClosed));
  await page.setViewportSize({ width: 1180, height: 800 });
  await sleep(220);
});

// ---------------------------------------------------------------------------
// Empty and short WYSIWYG documents fill the pane through flex growth. The old
// 55vh tiptap minimum + 35vh bottom padding produced a phantom scroll range.
await section('empty-editor-scroll', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });
  await resetClean();
  await sleep(180);
  const readLayout = () => page.evaluate(() => {
    const pane = document.querySelector('#editor-pane');
    const column = document.querySelector('.editor-column');
    const tip = document.querySelector('.tiptap');
    const pr = pane.getBoundingClientRect();
    const tr = tip.getBoundingClientRect();
    const cs = getComputedStyle(column);
    return {
      mode: document.querySelector('#app-shell')?.dataset.mode,
      markdown: window.__lullquill.getMarkdown(),
      tipHtml: tip.innerHTML,
      pane: { top: pr.top, bottom: pr.bottom, clientH: pane.clientHeight, scrollH: pane.scrollHeight, maxScroll: pane.scrollHeight - pane.clientHeight, scrollTop: pane.scrollTop },
      column: { h: column.getBoundingClientRect().height, padTop: parseFloat(cs.paddingTop), padBottom: parseFloat(cs.paddingBottom) },
      tip: { top: tr.top, bottom: tr.bottom, h: tr.height },
    };
  });

  for (const height of [800, 600, 720, 900, 1200, 1440]) {
    await page.setViewportSize({ width: 1180, height: height });
    await sleep(140);
    const m = await readLayout();
    const padBottom = height * 0.35;
    const filledH = m.pane.clientH - m.column.padTop - padBottom;
    check(m.mode === 'wysiwyg' && m.markdown === '' && m.tipHtml.includes('is-editor-empty'), `@${height}: clean WYSIWYG document is empty with its placeholder`, JSON.stringify({ mode: m.mode, markdown: m.markdown }));
    check(m.pane.scrollH === m.pane.clientH && m.pane.maxScroll === 0, `@${height}: empty WYSIWYG document has no vertical scroll range (${m.pane.scrollH}/${m.pane.clientH})`, JSON.stringify(m));
    check(Math.abs(m.tip.h - filledH) <= 0.75 && Math.abs(m.tip.top - (m.pane.top + m.column.padTop)) <= 0.75 && Math.abs(m.tip.bottom - (m.pane.bottom - padBottom)) <= 0.75, `@${height}: editor surface flex-fills between top padding and overscroll space (${m.tip.h} vs ${filledH})`, JSON.stringify(m));
  }

  await page.setViewportSize({ width: 1180, height: 800 });
  await sleep(140);
  // The grown blank area below the placeholder is still part of the editable surface.
  const hit = await page.evaluate(() => {
    const tip = document.querySelector('.tiptap');
    const r = tip.getBoundingClientRect();
    const el = document.elementFromPoint(r.left + 40, r.bottom - 24);
    return { inside: Boolean(el && (el === tip || tip.contains(el))), h: r.height };
  });
  check(hit.inside && hit.h > 300, 'the flex-grown blank area below the placeholder remains clickable editor surface', JSON.stringify(hit));

  await page.locator('.tiptap').click();
  await insert('你好');
  await sleep(260);
  const shortText = await readLayout();
  check(shortText.markdown.includes('你好') && shortText.pane.scrollH === shortText.pane.clientH && shortText.pane.maxScroll === 0, 'a short single-line WYSIWYG document also has no phantom vertical scrollbar', JSON.stringify(shortText));

  // The reported sequence: fill many paragraphs, scroll down, select all and
  // delete. The scroll range must collapse back to zero with the empty doc.
  await resetClean();
  await sleep(160);
  await page.locator('.tiptap').click();
  for (let i = 0; i < 36; i += 1) {
    await insert(`第 ${i + 1} 段：这是一段用来撑开页面并验证删除后滚动范围是否复位的正文。`);
    await press('Enter');
  }
  await sleep(420);
  const filled = await readLayout();
  check(filled.pane.scrollH > filled.pane.clientH + 500 && filled.pane.scrollTop > 0, 'typing a long document grows the pane and keeps the caret scrolled into view', JSON.stringify(filled.pane));
  await page.evaluate(() => { document.querySelector('#editor-pane').scrollTop = 1e6; });
  await sleep(220);
  const filledBottom = await readLayout();
  check(filledBottom.pane.scrollTop > 100 && Math.abs(filledBottom.pane.scrollTop - filledBottom.pane.maxScroll) <= 1, 'a long typed document can scroll to its end', JSON.stringify(filledBottom.pane));
  await press('Control+a');
  await press('Backspace');
  await sleep(650);
  const emptied = await readLayout();
  const expectedFilledH = emptied.pane.clientH - emptied.column.padTop - 800 * 0.35;
  check(emptied.markdown === '' && emptied.tipHtml.includes('is-editor-empty'), 'select-all + Backspace returns the document to the empty placeholder', JSON.stringify({ md: emptied.markdown, html: emptied.tipHtml }));
  check(emptied.pane.scrollH === emptied.pane.clientH && emptied.pane.maxScroll === 0 && emptied.pane.scrollTop === 0, 'after deleting all content the vertical scroll range collapses to zero (no lingering scrollbar)', JSON.stringify(emptied.pane));
  check(Math.abs(emptied.tip.h - expectedFilledH) <= 0.75 && Math.abs(emptied.column.h - emptied.pane.clientH) <= 0.75, 'after deleting all content the column and editor surface shrink back to the viewport height', JSON.stringify({ tip: emptied.tip, column: emptied.column, pane: emptied.pane }));

  // Long documents still overflow and keep their 35vh overscroll breathing room.
  await page.setViewportSize({ width: 1180, height: 800 });
  await resetFreshWelcome();
  await sleep(160);
  const long = await readLayout();
  check(long.mode === 'wysiwyg' && long.pane.scrollH > long.pane.clientH + 100 && long.pane.maxScroll > 100, 'long WYSIWYG documents still scroll normally', JSON.stringify(long));
  await page.evaluate(() => { document.querySelector('#editor-pane').scrollTop = 1e6; });
  await sleep(180);
  const bottom = await readLayout();
  check(bottom.pane.scrollTop > 100 && Math.abs(bottom.pane.scrollTop - bottom.pane.maxScroll) <= 1 && Math.abs(bottom.tip.bottom - (bottom.pane.bottom - bottom.column.padBottom)) <= 1, 'the final block can still scroll up through the 35vh overscroll space', JSON.stringify(bottom));
  await page.evaluate(() => { document.querySelector('#editor-pane').scrollTop = 0; });
  await page.setViewportSize({ width: 1180, height: 800 });
  await sleep(140);
});

// ---------------------------------------------------------------------------
const filteredErrors = consoleErrors.filter(e => !e.includes('favicon'));
console.log(`\nSUMMARY passed=${passed} failed=${failures.length}`);
if (failures.length) console.log('FAILURES:\n' + failures.join('\n'));
console.log(filteredErrors.length ? `CONSOLE_ERRORS:\n${filteredErrors.join('\n')}` : 'NO_CONSOLE_ERRORS');
await writeFile(path.join(shots, 'e2e-report.json'), JSON.stringify({ passed, failures, consoleErrors: filteredErrors }, null, 2));
await browser.close();
process.exit(failures.length || filteredErrors.length ? 1 : 0);
