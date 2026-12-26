import { check, createNativeDesktop, editKeys, eq, mockRoot, section, url } from './harness.ts';

await section('desktop-tab-history-and-reopen', async () => {
  const mock = await createNativeDesktop();
  try {
    const page = mock.page;
    const a = mockRoot + '/甲/同名.md';
    const b = mockRoot + '/乙/同名.md';
    const body = Array.from({ length: 100 }, (_, i) => '段落 ' + i + ' 正文').join('\n\n') + '\n';
    await page.setViewportSize({ width: 620, height: 610 });
    await page.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    await mock.openFileByDialog(a, body);
    await page.keyboard.insertText('甲');
    await mock.openFileByDialog(b, '甲' + body);
    await page.keyboard.insertText('乙');
    const activate = async (shortcut: string, path: string) => {
      await page.keyboard.press(shortcut);
      await page.waitForFunction(expected => window.__lqTest.api.getState().path === expected &&
        document.activeElement?.classList.contains('tiptap'), path, { timeout: 3000 });
    };
    await activate('Control+Shift+Tab', a);
    await page.keyboard.press(editKeys.undo);
    eq(await mock.markdown(), body, 'undo on A restores its own clean content');
    eq((await mock.state()).isDirty, false, 'undo on A clears its dirty marker');
    await activate('Control+Tab', b);
    eq(await mock.markdown(), '乙甲' + body, 'B keeps its own edit');
    await page.keyboard.press(editKeys.undo);
    eq((await mock.state()).isDirty, false, 'undo on B reaches its own baseline');
    await activate('Control+Shift+Tab', a);
    await page.keyboard.press(editKeys.redo);
    eq(await mock.markdown(), '甲' + body, 'A retains redo after an undo in B');
    await page.keyboard.press(editKeys.undo);
    const scroll = await page.evaluate(() => {
      window.__lqTest.editor.commands.setTextSelection({ from: 2, to: 4 });
      const pane = window.__lqTest.element('#editor-pane');
      pane.scrollTop = 3276;
      return pane.scrollTop;
    });
    await activate('ControlOrMeta+w', b);
    await activate('ControlOrMeta+Shift+t', a);
    await mock.sleep(180);
    const restored = await page.evaluate(() => {
      const { from, to } = window.__lqTest.editor.state.selection;
      return { from, to, scroll: window.__lqTest.element('#editor-pane').scrollTop };
    });
    check(restored.from === 2 && restored.to === 4 && scroll > 0 && Math.abs(scroll - restored.scroll) <= 1,
      'reopen keeps the selection and independently scrolled reading position', JSON.stringify(restored));
    await page.keyboard.press(editKeys.redo);
    eq(await mock.markdown(), body, 'reopen cannot resurrect edits undone before close');

    // WebView2 leaves its native undo stack intact on an equal-value assignment.
    // Make two source tabs identical through typing, then undo on the clean tab.
    await activate('Control+Tab', b);
    await page.keyboard.press('ControlOrMeta+/');
    await activate('Control+Shift+Tab', a);
    await page.keyboard.press('ControlOrMeta+/');
    await page.locator('#source-editor').fill(body);
    await page.locator('#source-editor').evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 0));
    await page.keyboard.insertText('甲');
    await page.keyboard.press('Control+Tab');
    await page.waitForFunction(expected => window.__lqTest.api.getState().path === expected, b);
    await page.keyboard.press(editKeys.undo);
    eq(await page.locator('#source-editor').inputValue(), '甲' + body, 'native source undo never crosses tab boundaries');

    await page.evaluate(() => {
      const source = window.__lqTest.source;
      source.setSelectionRange(12, 14, 'backward');
      source.scrollTop = 1620;
    });
    await page.keyboard.press('ControlOrMeta+w');
    await page.waitForFunction(expected => window.__lqTest.api.getState().path === expected, a);
    await page.keyboard.press('ControlOrMeta+Shift+t');
    await page.waitForFunction(expected => window.__lqTest.api.getState().path === expected, b);
    const source = await page.evaluate(() => {
      const { selectionStart, selectionEnd, scrollTop, selectionDirection } = window.__lqTest.source;
      return { selectionStart, selectionEnd, scrollTop, selectionDirection };
    });
    check(source.selectionStart === 12 && source.selectionEnd === 14 && source.selectionDirection === 'backward' &&
      Math.abs(source.scrollTop - 1620) <= 1, 'reopening in source mode restores reverse selection and scroll', JSON.stringify(source));
  } finally {
    await mock.close();
  }
});
