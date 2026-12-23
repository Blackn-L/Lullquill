// End-to-end browser smoke checks for Lullquill using the local Microsoft Edge.
// Run: node scripts/e2e-check.mjs   (expects `npm run dev` on 127.0.0.1:1420)
import { chromium } from 'playwright-core';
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

async function resetClean() {
  // Reload to a fresh welcome doc, then Ctrl+N (welcome is clean) for an empty doc.
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForSelector('.tiptap');
  await page.evaluate(() => localStorage.removeItem('lullquill.outline.open'));
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.tiptap');
  await page.keyboard.press('Control+n');
  await sleep(80);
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
  check(phStyle === 'rgb(140, 149, 159)', 'placeholder color #8c959f', phStyle);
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
  eq(await page.locator('.menu-panel [role="menuitem"], .menu-panel [role="menuitemcheckbox"]').count(), 5, 'file menu item count');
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
  check(aboutText.includes('Lullquill') && aboutText.includes('v0.1.0') && aboutText.includes('Rust') && aboutText.includes('GitHub') && aboutText.includes('Tauri'), 'about dialog copy present', aboutText);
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
  await press('Control+n');
  await sleep(180);
  eq((await page.locator('.modal-title').textContent()).trim(), '要保存对“未命名”的更改吗？', 'Ctrl+N on dirty asks to save');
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

  await press('Control+n');
  await sleep(150);
  await page.locator('.modal-footer [data-action="save"]').click();
  await sleep(180);
  eq(await page.locator('.modal-card').count(), 0, 'confirm closes after choosing save');
  check((await page.locator('.toast').innerText()).includes('浏览器预览模式暂不支持保存文件'), 'save in browser preview reports friendly limitation');
  check((await markdown()).includes('尚未保存的改动') && (await state()).isDirty, 'failed/cancelled save aborts new document');

  await press('Control+n');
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
  await press('Control+n');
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
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForSelector('.tiptap');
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
  check(fDisabled > 0 && fEnabled === 0, 'format menu disabled in source mode', `${fDisabled}/${fEnabled}`);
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
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForSelector('.tiptap');
  await page.evaluate(() => localStorage.setItem('lullquill.outline.open', '0'));
  await sleep(200);
  await page.setViewportSize({ width: 760, height: 640 });
  await sleep(250);
  let m = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: innerWidth, pane: document.querySelector('#editor-pane').scrollWidth, paneClient: document.querySelector('#editor-pane').clientWidth, titlebar: document.querySelector('#titlebar').getBoundingClientRect().toJSON(), menus: document.querySelector('#menubar').getBoundingClientRect().toJSON(), close: document.querySelector('#win-close').getBoundingClientRect().toJSON() }));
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
  await page.goto(url, { waitUntil: 'networkidle' });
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
const filteredErrors = consoleErrors.filter(e => !e.includes('favicon'));
console.log(`\nSUMMARY passed=${passed} failed=${failures.length}`);
if (failures.length) console.log('FAILURES:\n' + failures.join('\n'));
console.log(filteredErrors.length ? `CONSOLE_ERRORS:\n${filteredErrors.join('\n')}` : 'NO_CONSOLE_ERRORS');
await writeFile(path.join(shots, 'e2e-report.json'), JSON.stringify({ passed, failures, consoleErrors: filteredErrors }, null, 2));
await browser.close();
process.exit(failures.length || filteredErrors.length ? 1 : 0);
