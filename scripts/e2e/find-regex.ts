import { check, editKeys, eq, insert, markdown, page, press, resetClean, section } from './harness.ts';

await section('find-regex', async () => {
  await page.setViewportSize({ width: 320, height: 680 });
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('item-12 ITEM-34 item-56x');
  const original = await markdown();
  const query = page.locator('#find-query');
  const replacement = page.locator('#replace-query');
  const feedback = page.locator('#find-feedback');
  const replaceAll = page.locator('[data-find-action="replace-all"]');
  const waitForCount = async (count: string) => {
    await page.waitForFunction(expected => document.querySelector('#find-count')?.textContent === expected,
      count, { timeout: 5000 });
  };

  await press('ControlOrMeta+h');
  await press('Alt+r');
  await query.fill('(?<word>item)-(\\d+)');
  await waitForCount('1/3');
  await page.locator('[data-find-action="toggle-whole-word"]').click();
  await waitForCount('1/2');
  await page.locator('[data-find-action="toggle-case"]').click();
  await waitForCount('1/1');
  await page.locator('[data-find-action="toggle-case"]').click();
  await waitForCount('1/2');
  await replacement.fill('$2:$<word>');
  check((await feedback.innerText()).includes('12:item'), 'preview expands numbered and named captures');
  await query.press('Shift+Enter');
  check((await feedback.innerText()).includes('34:ITEM'), 'preview follows reverse navigation');
  eq(await markdown(), original, 'preview keeps the document intact');
  check(await page.locator('#find-bar').evaluate(bar => bar.scrollWidth <= bar.clientWidth),
    'regex controls and preview fit at 320px');

  await replaceAll.click();
  eq(await markdown(), original.replace('item-12 ITEM-34', '12:item 34:ITEM'),
    'rich replace-all expands each hit separately');
  await press('Escape');
  await press(editKeys.undo);
  eq(await markdown(), original, 'one undo restores rich replacements');

  await press('ControlOrMeta+h');
  await query.fill('item-(\\d+)');
  await waitForCount('1/2');
  await press('ControlOrMeta+/');
  const source = page.locator('#source-editor');
  await source.waitFor({ state: 'visible' });
  await page.waitForSelector('.find-source-match--active');
  const before = await source.inputValue();
  await replacement.fill('id=$1');
  await replacement.press('Enter');
  await waitForCount('1/1');
  eq(await source.inputValue(), before.replace('item-12', 'id=12'), 'Enter expands the current source hit');
  await press('Escape');
  await press(editKeys.undo);
  eq(await source.inputValue(), before, 'one native undo restores the source');

  await source.fill('a'.repeat(100) + '!');
  await press('ControlOrMeta+h');
  await page.locator('[data-find-action="toggle-whole-word"]').click();
  await query.fill('(');
  await page.getByText('正则表达式无效', { exact: false }).waitFor({ timeout: 5000 });
  check(await replaceAll.isDisabled(), 'invalid expression disables replacement');
  await query.fill('(?=a)');
  await page.getByText('仅匹配空位置', { exact: false }).waitFor({ timeout: 5000 });
  check(await replaceAll.isDisabled(), 'zero-width hits cannot trigger an empty replacement loop');
  await query.fill('(a+)+$');
  await page.getByText('正则查找超时', { exact: false }).waitFor({ timeout: 5000 });
  check(await replaceAll.isDisabled(), 'backtracking timeout leaves no partial results');
  await query.fill('a+');
  await waitForCount('1/1');
  eq(await source.inputValue(), 'a'.repeat(100) + '!', 'fresh worker recovers after timeout');
  await query.fill('a');
  await waitForCount('1/100');
  await source.fill('a'.repeat(2001));
  await feedback.filter({ hasText: '匹配超过' }).waitFor({ timeout: 5000 });
  check(await replaceAll.isDisabled(), 'too many hits cannot trigger a partial replace-all');
  await query.focus();
  await press('Escape');
});

await section('find-regex-marks', async () => {
  await page.setViewportSize({ width: 1180, height: 760 });
  await resetClean();
  await page.evaluate(() => {
    const editor = window.__lqTest.editor;
    editor.commands.setContent('**tag**12\n\ntag\n\n34', { contentType: 'markdown' });
    editor.commands.focus('start');
  });
  const original = await markdown();
  await press('ControlOrMeta+h');
  await page.locator('[data-find-action="toggle-regex"]').click();
  await page.locator('#find-query').fill('(tag)\\s*(\\d+)');
  await page.waitForSelector('#find-count[data-state="results"]', { timeout: 5000 });
  eq(await page.locator('#find-count').textContent(), '1/1',
    'regex spans marks while paragraph boundaries stop a match');
  await page.locator('#replace-query').fill('$&');
  await page.locator('[data-find-action="replace-one"]').click();
  eq(await markdown(), original, 'identity replacement preserves mixed marks');
  await page.locator('#replace-query').fill('$2-$1');
  await page.locator('[data-find-action="replace-one"]').click();
  check((await markdown()).includes('**12-tag**'), 'capture replacement inherits the first character’s marks');
  await press('Escape');
  await press(editKeys.undo);
  eq(await markdown(), original, 'undo restores both sides of a mixed-mark match');
});
