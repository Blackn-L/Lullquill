import { check, eq, page, pasteText, resetClean, required, section, sleep } from './harness.ts';
import { applyThemeViaMenu, contrastOn, opaqueBackdrop, overOpaque } from './colors.ts';

// ProseMirror renders a hit inside a link as <a><span class="find-match">:
// the link is the ancestor, not a nested mark. An ordinary hit there must pin
// ink instead of inheriting --lq-link, while the anchor itself stays link-blue.
await section('find-link-hit-contrast', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });
  const expectedLinkColour = { 'github-light': 'rgb(9, 105, 218)', 'github-dark': 'rgb(88, 166, 255)', paper: 'rgb(150, 66, 28)' };
  for (const themeId of ['github-light', 'github-dark', 'paper'] as const) {
    await resetClean();
    await applyThemeViaMenu(themeId);
    await page.locator('.tiptap').click();
    await pasteText('Intro [TOKEN link](https://example.com) middle TOKEN plain and `TOKEN` inline code.');
    await page.waitForSelector('.tiptap a[href="https://example.com"]');
    await page.keyboard.press('ControlOrMeta+f');
    await sleep(220);
    await page.locator('#find-query').fill('TOKEN');
    await sleep(300);

    const readFind = () => page.evaluate(() => {
      const paneBg = getComputedStyle(window.__lqTest.element('.editor-pane')).backgroundColor;
      const editorColor = getComputedStyle(window.__lqTest.element('.tiptap')).color;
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
    const ratioFor = (hit: Awaited<ReturnType<typeof readFind>>[number]) => contrastOn(hit.color, overOpaque(hit.bg, opaqueBackdrop(hit.paneBg)));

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
        const oldInherited = contrastOn(required(ordinaryLink.anchorColor, 'anchor colour'), overOpaque(ordinaryLink.bg, opaqueBackdrop(ordinaryLink.paneBg)));
        check(oldInherited < 4.5 && oldInherited > 3.5, `github-light: inherited link blue on warm tint is the original failure (${oldInherited.toFixed(2)}:1)`, ordinaryLink.anchorColor ?? undefined);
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
