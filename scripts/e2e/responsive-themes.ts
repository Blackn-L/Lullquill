import path from 'node:path';
import { check, eq, page, press, resetFreshWelcome, section, shots, sleep } from './harness.ts';

await section('responsive-screens', async () => {
  await resetFreshWelcome();
  await page.evaluate(() => localStorage.setItem('lullquill.outline.open', '0'));
  await sleep(200);
  await page.setViewportSize({ width: 760, height: 640 });
  await sleep(250);
  const m = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: innerWidth, pane: window.__lqTest.element('#editor-pane').scrollWidth, paneClient: window.__lqTest.element('#editor-pane').clientWidth, titlebar: window.__lqTest.element('#titlebar').getBoundingClientRect().toJSON(), menus: window.__lqTest.element('#menubar').getBoundingClientRect().toJSON(), close: document.querySelector('#win-close')?.getBoundingClientRect().toJSON() }));
  check(m.doc <= m.win && m.pane <= m.paneClient + 1, 'no horizontal overflow at 760×640', JSON.stringify(m));
  await page.screenshot({ path: path.join(shots, '80-welcome-760x640.png') });
  await page.locator('#outline-toggle').click();
  await sleep(320);
  const withOutline = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: innerWidth, pane: window.__lqTest.element('#editor-pane').getBoundingClientRect().toJSON(), column: window.__lqTest.element('.editor-column').getBoundingClientRect().toJSON(), outline: window.__lqTest.element('#outline').getBoundingClientRect().toJSON() }));
  check(withOutline.doc <= withOutline.win, 'no horizontal overflow at 760 with outline', JSON.stringify(withOutline));
  await page.screenshot({ path: path.join(shots, '81-outline-760x640.png') });
  await page.locator('#outline-toggle').click();
  await sleep(280);

  await page.setViewportSize({ width: 640, height: 600 });
  await sleep(250);
  await page.screenshot({ path: path.join(shots, '82-welcome-640x600.png') });
  const small = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: innerWidth, pane: window.__lqTest.element('#editor-pane').scrollWidth, paneClient: window.__lqTest.element('#editor-pane').clientWidth }));
  check(small.doc <= small.win, 'no document horizontal overflow at 640', JSON.stringify(small));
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

await section('themes-and-narrow', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });
  await resetFreshWelcome();
  await page.evaluate(() => localStorage.removeItem('lullquill.theme'));
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.tiptap');
  await sleep(220);
  const themeState = () => page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    dark: document.documentElement.classList.contains('dark'),
    stored: localStorage.getItem('lullquill.theme'),
    canvas: getComputedStyle(document.documentElement).backgroundColor,
    label: window.__lqTest.element('#theme-tag').getAttribute('aria-label') ?? '',
  }));
  let t = await themeState();
  eq(t.theme, 'github-light', 'default theme is GitHub Light');
  eq(t.dark, false, 'light theme does not set dark class');
  check(t.label.includes('GitHub 浅色'), 'theme trigger exposes current theme label', t.label);

  await page.locator('#theme-tag').click();
  await sleep(140);
  eq(await page.locator('[role="menuitemradio"]').count(), 4, 'theme menu offers three palettes and system mode');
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

  const system = page.locator('[data-theme-option="system"]');
  await page.locator('#theme-tag').click();
  await system.click();
  t = await themeState();
  eq(t.stored, 'system', 'system mode persists even when its palette matches the manual choice');
  check(t.label.includes('跟随系统') && t.label.includes('GitHub 深色'), 'trigger exposes system mode and resolved dark palette');
  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('#theme-tag').click();
  eq(await system.getAttribute('aria-checked'), 'true', 'saved system preference is selected after reload');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForSelector('#theme-tag[data-theme="github-light"]');
  t = await themeState();
  check(t.theme === 'github-light' && !t.dark && t.label.includes('GitHub 浅色'), 'system changes update the open menu and trigger');
  eq(t.stored, 'system', 'system changes preserve the preference');
  eq(await system.getAttribute('aria-checked'), 'true', 'system radio stays checked across palette changes');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForSelector('#theme-tag[data-theme="github-dark"]');
  await page.locator('[data-theme-option="github-dark"]').click();
  await page.emulateMedia({ colorScheme: 'light' });
  await page.evaluate(() => new Promise(requestAnimationFrame));
  t = await themeState();
  check(t.stored === 'github-dark' && t.dark && !t.label.includes('跟随系统'), 'choosing the active palette manually stops following the system');
  await page.emulateMedia({ colorScheme: null });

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
    const tag = window.__lqTest.element('#theme-tag');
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
