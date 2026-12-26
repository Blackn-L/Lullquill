import { applyThemeViaMenu, contrastOn, opaqueBackdrop } from './colors.ts';
import { check, eq, isWindows, menuItem, openMenu, page, press, resetClean, section, state } from './harness.ts';

await section('focus-mode', async () => {
  const viewport = { width: 1180, height: 800 };
  await page.setViewportSize(viewport);
  await resetClean();
  const pane = page.locator('#editor-pane');
  const exit = page.getByRole('button', { name: '退出专注写作' });
  const toggle = 'ControlOrMeta+Shift+f';
  await page.evaluate(() => {
    const editor = window.__lqTest.editor;
    editor.commands.setContent('# 专注写作\n\n' + '可滚动的正文。\n\n'.repeat(80), { contentType: 'markdown' });
    editor.commands.setTextSelection({ from: 1, to: 5 });
  });
  await page.locator('#outline-toggle').click();
  // The outline command focuses TipTap and reveals the caret on the next frame.
  await page.waitForSelector('.tiptap:focus');
  const before = await pane.evaluate(el => {
    el.scrollTop = el.scrollHeight;
    return { top: el.scrollTop, height: el.clientHeight };
  });
  check(before.top > 0, 'the rich document scrolls to its last page');
  const revision = (await state()).revision;
  await openMenu('视图');
  eq(await menuItem('view.focus').getAttribute('aria-checked'), 'false', 'focus mode starts unchecked');
  await menuItem('view.focus').click();
  check(await exit.isVisible(), 'the focus mode exit is visible');
  check(await page.locator('#doc-title').isVisible() && await page.locator('#dirty-dot').isVisible(), 'focus mode moves title and dirty marker to the caption');
  for (const selector of ['#menubar', '#outline-toggle', '#workspace-tabs', '.statusbar', '#outline']) {
    check(await page.locator(selector).isHidden(), `${selector} is hidden during focus mode`);
  }
  eq(await page.locator('#win-close').isVisible(), isWindows, 'Windows caption controls stay available');
  check(await pane.evaluate(el => el.clientHeight) > before.height, 'the editor takes the freed space');
  eq(await page.evaluate(() => window.getSelection()?.toString()), '专注写作', 'menu activation restores the rich selection');
  await press('Escape');
  check(await exit.isHidden(), 'Escape exits focus mode');
  check(await page.locator('#outline').isVisible(), 'the previously open outline returns');
  eq(await pane.evaluate(el => el.scrollTop), before.top, 'the clamped rich last page is restored');
  eq((await state()).revision, revision, 'focus mode leaves the document revision intact');

  await press(toggle);
  await press('ControlOrMeta+f');
  check(await page.locator('#find-query').isVisible(), 'find keeps its own row in focus mode');
  await press('Escape');
  check(await exit.isVisible() && await page.locator('#find-query').isHidden(), 'first Escape dismisses find only');
  await press('Escape');
  check(await exit.isHidden(), 'second Escape leaves focus mode');

  await page.locator('#outline-toggle').click();
  await press('ControlOrMeta+/');
  await openMenu('编辑');
  check(await menuItem('edit.copyRich').isEnabled(), 'rich copy is available in source mode');
  await press('Escape');
  const sourceTop = await page.evaluate(() => {
    const source = window.__lqTest.source;
    source.focus();
    source.setSelectionRange(2, 6, 'backward');
    source.scrollTop = 420;
    return source.scrollTop;
  });
  await press(toggle);
  await exit.click();
  const source = await page.evaluate(() => {
    const el = window.__lqTest.source;
    return {
      focused: document.activeElement === el, top: el.scrollTop, direction: el.selectionDirection,
      selection: el.value.slice(el.selectionStart, el.selectionEnd),
    };
  });
  check(source.focused && source.selection === '专注写作' && source.direction === 'backward', 'button exit preserves the backward source selection');
  eq(source.top, sourceTop, 'button exit preserves the source scroll position');
  eq(await page.locator('#outline-toggle').getAttribute('aria-pressed'), 'false', 'a closed outline stays closed');

  await press(toggle);
  await page.keyboard.insertText('新的章节标题');
  await exit.focus();
  await press('Enter');
  check(await page.evaluate(() => {
    const el = window.__lqTest.source;
    return document.activeElement === el && el.selectionStart === el.selectionEnd &&
      el.value.slice(0, el.selectionStart) === '# 新的章节标题';
  }), 'keyboard exit keeps the new source text and caret after typing');

  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  try {
    for (const theme of ['github-dark', 'paper', 'github-light']) {
      await applyThemeViaMenu(theme);
      await press(toggle);
      const info = await exit.evaluate(button => {
        const rect = button.getBoundingClientRect();
        return {
          fits: rect.left >= 0 && rect.right <= innerWidth && rect.height >= 24,
          ink: getComputedStyle(button).color,
          canvas: getComputedStyle(window.__lqTest.element('#titlebar')).backgroundColor,
        };
      });
      check(info.fits && contrastOn(info.ink, opaqueBackdrop(info.canvas)) >= 4.5, `${theme} exit fits and is readable at 320px`);
      await press(toggle);
      check(await exit.isHidden(), 'the focus shortcut toggles back to the normal layout');
    }
  } finally {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.setViewportSize(viewport);
  }
});
