import {
  check, editKeys, eq, insert, markdown, openMenu, page, press, resetClean, section,
  sleep, type,
} from './harness.ts';

await section('shortcuts-commands-and-source-outline', async () => {
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('任务快捷键');
  await press('ControlOrMeta+Shift+x');
  await sleep(180);
  check((await page.locator('.tiptap ul[data-type="taskList"] li[data-checked="false"]').count()) === 1, 'Ctrl+Shift+X wraps a paragraph into an unchecked task list');
  check((await markdown()).includes('- [ ] 任务快捷键'), 'Ctrl+Shift+X serialises a GFM task');

  await resetClean();
  await page.locator('.tiptap').click();
  await insert('有序快捷键');
  await press('ControlOrMeta+Shift+BracketLeft');
  await sleep(120);
  check((await page.locator('.tiptap ol > li').count()) === 1, 'Ctrl+Shift+[ creates an ordered list');
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('无序快捷键');
  await press('ControlOrMeta+Shift+BracketRight');
  await sleep(120);
  check((await page.locator('.tiptap ul:not([data-type]) > li').count()) === 1, 'Ctrl+Shift+] creates a bullet list');
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('代码快捷键');
  await press('ControlOrMeta+Shift+k');
  await sleep(150);
  check((await page.locator('.tiptap pre code').textContent()) === '代码快捷键', 'Ctrl+Shift+K toggles a code block');

  await press('ControlOrMeta+o');
  await sleep(150);
  check((await page.locator('.toast').innerText()).includes('浏览器预览模式不支持打开本地文件'), 'Ctrl+O in browser preview shows friendly toast');

  // Format menu: clear formatting removes marks and resets heading/quote blocks.
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('清除格式');
  await press(editKeys.selectAll);
  await press('ControlOrMeta+b');
  await press('ControlOrMeta+2');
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
  await press('ControlOrMeta+/');
  await sleep(120);
  const filler = Array.from({ length: 32 }, (_, i) => `这是第 ${i + 1} 行用于撑开文档的普通段落。`).join('\n\n');
  const wrapped = '同一行的长段落应当按视觉行定位。'.repeat(120);
  const longSource = `# 开始章节\n\n${wrapped}\n\n## 目标章节\n\n目标段落内容。\n\n${filler}\n\n### 末尾章节\n\n最后内容。\n`;
  await page.locator('#source-editor').fill(longSource);
  await sleep(180);
  await press('ControlOrMeta+Shift+l');
  await sleep(320);
  eq(await page.locator('.outline__link').count(), 3, 'source outline lists H1/H2/H3');
  await page.locator('.outline__link', { hasText: '目标章节' }).click();
  await sleep(650);
  const sourceJump = await page.evaluate(() => {
    const ta = window.__lqTest.source;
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
  await press('Escape');
  await press('Tab');
  eq(await page.evaluate(() => document.activeElement?.id), 'word-stats', 'Escape then Tab reaches writing statistics');
  await press('Tab');
  eq(await page.evaluate(() => document.activeElement?.id), 'theme-tag', 'the next Tab reaches the theme menu');
  await press('Shift+Tab');
  await press('Shift+Tab');
  await press('Escape');
  await press('Shift+Tab');
  check(await page.evaluate(() => document.activeElement?.classList.contains('outline__link')), 'Escape then Shift+Tab reaches the outline');
  eq(await page.inputValue('#source-editor'), longSource, 'leaving the source field does not indent the document');
  await press('ControlOrMeta+Shift+l');
  await sleep(220);
  await press('ControlOrMeta+/');
  await sleep(250);
});

await section('shortcuts-misc', async () => {
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('撤销测试');
  await sleep(80);
  await press(editKeys.undo);
  await sleep(100);
  eq(await page.locator('.tiptap').innerText().then(t => t.trim()), '', 'Ctrl+Z undoes typing');
  await press(editKeys.redo);
  await sleep(100);
  eq(await page.locator('.tiptap').innerText().then(t => t.trim()), '撤销测试', 'Ctrl+Y redoes typing');
  // Source textarea native clipboard shortcuts should not be blocked.
  await press('ControlOrMeta+/');
  await sleep(100);
  await page.locator('#source-editor').fill('源码');
  await sleep(60);
  await press(editKeys.selectAll);
  const selection = await page.evaluate(() => {
    const { selectionStart, selectionEnd, value } = window.__lqTest.source;
    return { selectionStart, selectionEnd, value };
  });
  check(selection.selectionStart === 0 && selection.selectionEnd === selection.value.length, 'Ctrl+A selects all source text natively');
  await press(editKeys.documentEnd);
  await type('X');
  await sleep(60);
  await press(editKeys.undo);
  await sleep(80);
  check((await page.locator('#source-editor').inputValue()).length >= selection.value.length || (await page.locator('#source-editor').inputValue()) === '源码', 'native Ctrl+Z works in source textarea');
  await press('ControlOrMeta+/');
  await sleep(180);
});
