import path from 'node:path';
import { check, eq, isWindows, page, resetFreshWelcome, section, shots, sleep } from './harness.ts';
import { applyThemeViaMenu } from './colors.ts';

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
      const geo = await page.evaluate(windows => {
        const { rect } = window.__lqTest;
        return {
          innerW: innerWidth,
          docSW: document.documentElement.scrollWidth,
          shell: rect('#app-shell'),
          titlebar: rect('#titlebar'),
          menus: Array.from(document.querySelectorAll('.menubar__button')).map(el => ({ label: el.textContent.trim(), ...rect(el) })),
          outlineToggle: rect('#outline-toggle'),
          windowButtons: windows ? {
            winMin: rect('#win-min'),
            winMax: rect('#win-max'),
            winClose: rect('#win-close'),
          } : null,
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
      }, isWindows);
      const tag = `${themeId} @${width}x${height}`;
      check(geo.docSW <= width && geo.innerW === width, `${tag}: no document horizontal overflow (${geo.docSW}/${width})`);
      for (const key of ['shell', 'titlebar', 'statusbar', 'tabbar'] as const) {
        check(geo[key] && geo[key].l >= -0.5 && geo[key].r <= width + 0.5 && Math.abs(geo[key].w - width) <= 0.6, `${tag}: ${key} spans the viewport without clipping`, JSON.stringify(geo[key]));
      }
      const controls: Array<[string, typeof geo.outlineToggle]> = [
        ['outlineToggle', geo.outlineToggle],
        ...Object.entries(geo.windowButtons ?? {}),
        ['themeTag', geo.themeTag],
        ['sourceToggle', geo.sourceToggle],
        ['tabClose', geo.tabClose],
        ['tabNew', geo.tabNew],
      ];
      for (const menu of geo.menus) controls.push([`menu ${menu.label}`, menu]);
      for (const [name, box] of controls) {
        check(box && box.l >= -0.5 && box.r <= width + 0.5 && box.w >= 24 - 0.05 && box.h >= 24 - 0.05, `${tag}: ${name} is fully on-screen and >=24px (${box ? `${box.l}-${box.r}, ${box.w}x${box.h}` : 'missing'})`);
      }
      check(geo.saveState.l >= -0.5 && geo.wordStats.l >= -0.5 && geo.wordStats.r <= geo.themeTag.l + 0.2 && geo.wordStats.w > 40, `${tag}: status readouts sit left of the controls without overlap`, JSON.stringify({ save: geo.saveState, words: geo.wordStats, theme: geo.themeTag }));
      check(geo.themeTag.r <= geo.sourceToggle.l + 0.2 && geo.sourceToggle.r <= width + 0.5, `${tag}: theme and source controls do not overlap and stay on-screen`, JSON.stringify({ theme: geo.themeTag, source: geo.sourceToggle }));
      const lastMenu = geo.menus[geo.menus.length - 1];
      check(lastMenu.r <= geo.outlineToggle.l + 0.2 && geo.outlineToggle.r <= (geo.windowButtons?.winMin.l ?? width) + 0.2, `${tag}: menubar, outline toggle and window buttons do not overlap`, JSON.stringify({ lastMenu, outlineToggle: geo.outlineToggle, winMin: geo.windowButtons?.winMin }));
      if (geo.windowButtons) {
        const { winClose } = geo.windowButtons;
        check(Math.abs(winClose.r - width) <= 0.6 && winClose.r <= width + 0.5, `${tag}: close-window button is flush and fully inside the viewport`, JSON.stringify(winClose));
      }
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
        const { rect } = window.__lqTest;
        const stats = window.__lqTest.element('#word-stats');
        return {
          pressed: window.__lqTest.element('#source-toggle').getAttribute('aria-pressed'),
          label: window.__lqTest.element('#source-toggle-label').textContent.trim(),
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
      await page.keyboard.press('ControlOrMeta+f');
      await sleep(240);
      const findNarrow = await page.evaluate(() => {
        const { rect } = window.__lqTest;
        const bar = window.__lqTest.element('#find-bar');
        return {
          bar: rect(bar),
          buttons: Array.from(bar.querySelectorAll('button')).filter(el => el.getBoundingClientRect().width > 0).map(el => ({ action: el.dataset.findAction, ...rect(el) })),
          query: rect('#find-query'),
        };
      });
      check(findNarrow.bar.l >= -0.5 && findNarrow.bar.r <= 320.5 && findNarrow.query.w >= 60, '@320 find: search row and query input stay on-screen', JSON.stringify(findNarrow));
      const replaceToggle = findNarrow.buttons.find(b => b.action === 'toggle-replace');
      check(replaceToggle && replaceToggle.w >= 24 && replaceToggle.h >= 24, '@320 find: replace disclosure is >=24x24 in the narrow layout', JSON.stringify(replaceToggle));
      check(findNarrow.buttons.every(b => b.l >= -0.5 && b.r <= 320.5 && b.w >= 24 && b.h >= 24), '@320 find: every narrow query-row button is on-screen and >=24px', JSON.stringify(findNarrow.buttons));
      await page.locator('#find-bar [data-find-action="toggle-replace"]').click();
      await sleep(200);
      const replaceNarrow = await page.evaluate(() => {
        const { rect } = window.__lqTest;
        const bar = window.__lqTest.element('#find-bar');
        return {
          bar: rect(bar),
          pane: rect('#editor-pane'),
          expanded: window.__lqTest.element('[data-find-action="toggle-replace"]').getAttribute('aria-expanded'),
          row: rect('#find-replace-row'),
          controls: Array.from(document.querySelectorAll<HTMLElement>('#find-replace-row input, #find-replace-row button')).map(el => ({ action: el.dataset.findAction || el.id, ...rect(el) })),
        };
      });
      eq(replaceNarrow.expanded, 'true', '@320 find: replace row expands');
      check(replaceNarrow.bar.b <= replaceNarrow.pane.t && replaceNarrow.pane.h > 0, '@320 find: wrapped controls reserve space above the editor', JSON.stringify(replaceNarrow));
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
