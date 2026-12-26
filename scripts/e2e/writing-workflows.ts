import path from 'node:path';
import { check, createNativeDesktop, eq, mockRoot, section, url } from './harness.ts';

await section('writing-workflows-navigation', async () => {
  const mock = await createNativeDesktop();
  const page = mock.page;
  const a = path.join(mockRoot, '甲', '计划.md');
  const b = path.join(mockRoot, '乙', '计划.md');
  const quick = page.locator('.modal--quick-open input[role="combobox"]');
  const caret = () => page.evaluate(() => window.__lqTest.editor.state.selection.head);
  try {
    page.setDefaultTimeout(5000);
    mock.setFile(b, '# 另一篇\n\n## 第二章\n\n结尾\n');
    mock.setFile(path.join(mockRoot, '甲', '附录.md'), '附录\n');
    await page.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    await mock.openFileByDialog(a, '# 计划书\n\n[TOC]\n\n[下一篇](../乙/计划.md#第二章)\n\n## 细节\n\n甲\n\n## 细节\n\n乙\n');
    const origin = await caret();
    await page.locator('[data-toc] a').last().click();
    eq(await caret(), (await mock.state()).headings[2].pos + 1, 'TOC jumps to the second occurrence of a repeated heading');
    await page.keyboard.press('ControlOrMeta+BracketLeft');
    eq(await caret(), origin, 'back restores the original position in the same article');

    await page.locator('.tiptap a', { hasText: '下一篇' }).click({ modifiers: ['ControlOrMeta'] });
    await page.waitForFunction(target => window.__lqTest.api.getState().path === target, b);
    eq(await caret(), (await mock.state()).headings[1].pos + 1, 'a relative link opens the specified chapter');
    eq((await page.locator('.tab-folder').allTextContents()).join(','), '甲,乙', 'only the two same-name files show their folders in the tab strip');
    await page.keyboard.press('ControlOrMeta+BracketLeft');
    await page.waitForFunction(target => window.__lqTest.api.getState().path === target, a);
    eq(await caret(), origin, 'back restores the pre-click selection across files');

    await page.keyboard.press('ControlOrMeta+Shift+o');
    await quick.waitFor();
    await page.locator('.recent-item__title', { hasText: '附录.md' }).waitFor();
    eq(await page.locator('.recent-item__title', { hasText: '计划.md' }).count(), 2, 'quick open merges recent and open entries by full path');
    eq(await page.locator('.quick-row[aria-selected=true] .recent-item').getAttribute('data-recent-path'), b,
      'quick open selects the previously visited file');
    const fieldTop = () => quick.evaluate(el => el.getBoundingClientRect().top);
    const top = await fieldTop();
    const selected = page.locator('.quick-row[aria-selected=true]');
    await quick.press('ArrowDown');
    eq(await selected.getAttribute('id'), await quick.getAttribute('aria-activedescendant'), 'the keyboard selection follows the active result');
    check(await selected.evaluate(el => {
      const style = getComputedStyle(el);
      return style.backgroundColor !== 'rgba(0, 0, 0, 0)' && style.boxShadow === 'none' && style.borderLeftWidth === '0px';
    }), 'the selected result uses a single background without a left accent');
    await quick.fill('附录');
    eq(await page.locator('.quick-row').count(), 1, 'filtering can narrow the list to one result');
    eq(await fieldTop(), top, 'the search field stays put as the list shrinks');
    await quick.fill('查无此文');
    const clear = page.getByRole('button', { name: '清除搜索' });
    await clear.waitFor();
    eq(await fieldTop(), top, 'the empty state keeps the search field in place');
    check(await page.locator('.recent-clear').isHidden(), 'a filtered list cannot clear the entire history');
    await clear.click();
    check(await quick.evaluate(el => el === document.activeElement) && (await mock.workspace()).recentFiles.length === 2,
      'clearing a query returns focus to the input and keeps recent files');
    await quick.press('Enter');
    eq((await mock.state()).path, b, 'Enter returns to the other identically named document');
    await page.keyboard.press('ControlOrMeta+Shift+o');
    await quick.fill('第二章');
    await page.locator('[data-heading-index="1"]').waitFor();
    await quick.press('Enter');
    eq(await caret(), (await mock.state()).headings[1].pos + 1, 'quick open can jump directly to a heading');
    await page.keyboard.press('ControlOrMeta+Shift+o');
    await quick.fill('甲');
    await page.locator('.quick-row .recent-remove').first().click();
    check(!(await mock.workspace()).recentFiles.some(file => file.path === a), 'single removal forgets only the chosen recent path');
    eq(await page.locator('.quick-row .recent-item').count(), 1, 'the open tab remains available after forgetting its path');
    await quick.press('Escape');
    eq((await mock.state()).path, b, 'Escape retains the active document');
  } finally {
    await mock.close();
  }
});

await section('writing-workflows-reading', async () => {
  const mock = await createNativeDesktop();
  const page = mock.page;
  const outline = page.locator('#outline-toggle');
  const current = page.locator('.outline__link[aria-current="location"]');
  const headingTop = () => page.locator('.tiptap h2').nth(61).evaluate(heading =>
    heading.getBoundingClientRect().top - window.__lqTest.element('#editor-pane').getBoundingClientRect().top);
  const settle = () => page.evaluate(() => new Promise<void>(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const resize = async (width: number) => {
    await page.setViewportSize({ width, height: 620 });
    await settle();
  };
  try {
    page.setDefaultTimeout(5000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    await resize(900);
    const paragraph = '透过清晨的薄雾，沿着防波堤往前走，远处的灯塔越来越清晰。'.repeat(3);
    const text = Array.from({ length: 90 }, (_, i) =>
      '## 第 ' + (i + 1) + ' 节\n\n' + paragraph.repeat(i % 3 + 1) + '\n\n' + paragraph).join('\n\n');
    await mock.openFileByDialog(path.join(mockRoot, '沿海旅行.md'), text);
    const caret = await page.evaluate(() => window.__lqTest.editor.state.selection.head);
    await page.locator('#editor-pane').evaluate((pane, top) => { pane.scrollTop += top - 70; }, await headingTop());
    await settle();
    await outline.click();
    await settle();
    eq(await current.textContent(), '第 62 节', 'opening the outline follows the reader instead of an offscreen caret');
    const top = await headingTop();
    check(top > 0 && top < 150, 'the current section stays visible when the outline opens', String(top));
    await page.keyboard.press('ControlOrMeta+Shift+f');
    await settle();
    await page.keyboard.press('Escape');
    await settle();
    check(Math.abs(await headingTop() - top) < 2, 'entering and leaving focus mode preserves the passage');
    await resize(701);
    eq(await outline.getAttribute('aria-pressed'), 'true', 'the outline stays docked at 701px');
    await resize(700);
    eq(await outline.getAttribute('aria-pressed'), 'false', 'a narrower window never covers the text with an automatic overlay');
    await outline.click();
    check(await current.evaluate(el => el === document.activeElement), 'the temporary outline focuses the current chapter');
    await page.keyboard.press('Escape');
    eq(await outline.getAttribute('aria-pressed'), 'false', 'Escape dismisses the temporary outline');
    await resize(900);
    eq(await outline.getAttribute('aria-pressed'), 'true', 'widening restores the docked preference');
    check(Math.abs(await headingTop() - top) < 2, 'restoring the window width returns to the same line');
    eq(await page.evaluate(() => window.__lqTest.editor.state.selection.head), caret, 'the reading position remains independent of the caret');

    await page.keyboard.press('ControlOrMeta+Shift+o');
    const quick = page.locator('.quick-search input');
    await quick.fill('第 72 节');
    await quick.press('Escape');
    await page.locator('.tiptap:focus').waitFor();
    await settle();
    check(Math.abs(await headingTop() - top) < 2, 'cancelling quick open restores editor focus without scrolling to the caret');

    await page.keyboard.press('ControlOrMeta+f');
    await page.locator('#find-query').fill('第 72 节');
    await page.locator('.find-match--active').waitFor();
    const matchScroll = await page.locator('#editor-pane').evaluate(el => el.scrollTop);
    await page.keyboard.press('Escape');
    await settle();
    eq(await page.locator('#editor-pane').evaluate(el => el.scrollTop), matchScroll, 'closing find leaves the last result in view');

    await page.keyboard.press('ControlOrMeta+/');
    await settle();
    const scroll = await page.evaluate(() => {
      const source = window.__lqTest.source;
      source.setSelectionRange(0, 2, 'backward');
      return source.scrollTop;
    });
    await resize(700);
    await resize(360);
    await resize(900);
    check(await page.evaluate(top => {
      const source = window.__lqTest.source;
      return top > 0 && Math.abs(source.scrollTop - top) < 2 && source.selectionStart === 0 &&
        source.selectionEnd === 2 && source.selectionDirection === 'backward';
    }, scroll), 'rewrapping source text preserves both the passage and a backward selection');
  } finally {
    await mock.close();
  }
});

await section('writing-workflows-versions', async () => {
  const mock = await createNativeDesktop();
  const page = mock.page;
  const original = '# 旧文\n\n原本的段落\n';
  const file = path.join(mockRoot, '文章.md');
  try {
    page.setDefaultTimeout(5000);
    await page.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    await mock.openFileByDialog(file, original);
    await page.evaluate(() => { window.__lqTest.editor.commands.setTextSelection({ from: 1, to: 3 }); });
    const stats = page.locator('#word-stats');
    check((await stats.innerText()).startsWith('选区 字数 2'), 'selected text is counted in the existing status area');
    await stats.click();
    const rows = page.locator('.modal--writing-stats tbody tr');
    await rows.first().waitFor();
    check((await rows.allInnerTexts()).join('').includes('旧文'), 'the writing report includes chapter counts');
    await page.keyboard.press('Escape');
    await page.locator('.tiptap').focus();
    await page.keyboard.insertText('新文');
    await page.keyboard.press('ControlOrMeta+s');
    const saved = original.replace('旧文', '新文');
    check(await mock.waitUntil(() => mock.files.get(file) === saved), 'a normal save creates a new revision');

    await page.locator('.menubar__button', { hasText: '文件' }).click();
    await page.locator('[data-menu-item="file.versions"]').click();
    await page.locator('.modal--versions .version-text').first().waitFor();
    await page.getByRole('button', { name: '恢复为新草稿' }).click();
    await page.waitForFunction(() => window.__lqTest.api.getState().path === null);
    eq(await mock.markdown(), original, 'version recovery opens the earlier text');
    check((await mock.state()).isDirty && (await mock.workspace()).tabs.some(tab => tab.path === file && !tab.isDirty),
      'the restored draft is dirty and the saved tab stays clean');
    eq(mock.files.get(file), saved, 'recovering a version preserves the current file on disk');
  } finally {
    await mock.close();
  }
});
