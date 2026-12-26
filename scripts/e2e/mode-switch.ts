import { check, editKeys, eq, insert, markdown, page, press, resetClean, section, state } from './harness.ts';

await section('mode-switch-position', async () => {
  await resetClean();
  const toggle = 'ControlOrMeta+/';
  const pane = page.locator('#editor-pane');
  const source = page.locator('#source-editor');
  const repeated = '段落中的 12,742 也出现在表格里。\n\n'.repeat(45);
  const article = [
    '# 开始', repeated, '## 地球的直径',
    '```ts\nconst first = 12742\n\nconst second = 12742\n```',
    '| A | B |\n| --- | --- |\n| 12,742 | 12,742 |',
    '下一段', repeated,
  ].join('\n\n');
  await page.evaluate(text => {
    window.__lqTest.editor.commands.setContent(text, { contentType: 'markdown' });
  }, article);
  const cell = page.locator('.tiptap td').last();
  await cell.scrollIntoViewIfNeeded();
  await cell.click();
  await press(editKeys.lineEnd);
  await press('Shift+ArrowLeft');
  await press('Shift+ArrowLeft');
  const initial = await cell.evaluate(el => el.getBoundingClientRect().top);
  const before = await markdown();
  const revision = (await state()).revision;
  await press(toggle);
  const selected = await page.evaluate(() => {
    const ta = window.__lqTest.source;
    const row = ta.value.indexOf('| 12,742');
    const secondCell = ta.value.indexOf('12,742', row + '| 12,742'.length);
    return {
      text: ta.value.slice(ta.selectionStart, ta.selectionEnd),
      direction: ta.selectionDirection,
      offset: ta.selectionStart,
      expected: secondCell + 4,
      scroll: ta.scrollTop,
    };
  });
  check(selected.text === '42' && selected.direction === 'backward' && selected.offset === selected.expected &&
    selected.scroll > 0, 'source retains the backward selection in the second identical cell', JSON.stringify(selected));
  await page.locator('#source-toggle').click();
  const selection = await page.evaluate(() => {
    const { anchor, head } = window.__lqTest.editor.state.selection;
    return { backward: anchor > head, text: window.getSelection()?.toString() };
  });
  check(selection.backward && selection.text === '42', 'returning from source keeps the direction and content');
  eq(await markdown(), before, 'switching modes preserves the Markdown');
  eq((await state()).revision, revision, 'switching modes never creates an edit');
  check(Math.abs(await cell.evaluate(el => el.getBoundingClientRect().top) - initial) < 3, 'cell returns to the same reading line');

  await press(toggle);
  await insert('50');
  await press(toggle);
  eq(await cell.textContent(), '12,750', 'typing in source changes the intended cell');
  eq(await page.evaluate(() => window.__lqTest.editor.state.selection.$head.parentOffset), 6, 'rich caret follows the source edit');
  await insert(' km');
  eq(await cell.textContent(), '12,750 km', 'the next keystroke continues in the same cell');

  await press(toggle);
  await source.evaluate((el: HTMLTextAreaElement) => {
    const offset = el.value.indexOf('second =') + 3;
    el.setSelectionRange(offset, offset);
  });
  await press(toggle);
  check(await page.evaluate(() => {
    const { $head } = window.__lqTest.editor.state.selection;
    return $head.parent.type.name === 'codeBlock' && $head.parent.textContent.slice($head.parentOffset).startsWith('ond =');
  }), 'the source caret maps into the right line of the fenced code block');

  // The caret stays in the code block while the reader scrolls far away.
  const top = await pane.evaluate(el => {
    el.scrollTop = 400;
    return el.scrollTop;
  });
  await press(toggle);
  const scroll = await source.evaluate(el => el.scrollTop);
  check(scroll > 50 && scroll < 900, 'scrolling without moving the caret keeps the visible passage in source', String(scroll));
  await press(toggle);
  const after = await pane.evaluate(el => el.scrollTop);
  check(Math.abs(after - top) < 55, 'reading position survives the round trip with the caret offscreen', JSON.stringify({ top, after }));
});
