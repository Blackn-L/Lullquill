import {
  check, createNativeDesktop, editKeys, eq, markdown, page, press, required, resetClean, section, url,
} from './harness.ts';

await section('writing-layout-chinese', async () => {
  await resetClean();
  const dialog = page.locator('.modal--typeset');
  const open = async () => {
    await page.locator('#menubar-button-format').click();
    await page.locator('[data-menu-item="format.chinese"]').click();
    await dialog.waitFor();
  };
  const apply = dialog.getByRole('button', { name: '应用排版' });
  const raw = '使用**Rust**开发,文件有128KB。\n\n下一段API说明。';
  await page.evaluate(raw => {
    const editor = window.__lqTest.editor;
    editor.commands.setContent(raw, { contentType: 'markdown' });
    editor.commands.setTextSelection({ from: 1, to: 1 + editor.state.doc.firstChild!.content.size });
  }, raw);
  const original = await markdown();
  await open();
  eq(await dialog.locator('select').inputValue(), 'selection', 'Chinese typography starts with the current selection');
  eq(await dialog.locator('dd').last().textContent(), '使用 Rust 开发，文件有 128 KB。', 'preview includes all three rules');
  await dialog.locator('[name="units"]').uncheck();
  eq(await dialog.locator('dd').last().textContent(), '使用 Rust 开发，文件有 128KB。', 'unit spacing can be disabled independently');
  await dialog.locator('select').selectOption('document');
  eq(await dialog.locator('dl').count(), 2, 'full document preview includes the other paragraph');
  check(await dialog.locator('mark.typeset-space').count() > 0, 'inserted spaces are visible in the comparison');
  await dialog.getByRole('button', { name: '全不选' }).click();
  check(await apply.isDisabled(), 'applying an empty set is disabled');
  await dialog.getByRole('checkbox', { name: '第 2 段' }).check();
  await apply.click();
  eq((await markdown()).trim(), '使用**Rust**开发,文件有128KB。\n\n下一段 API 说明。', 'only the checked paragraph changes');
  await press(editKeys.undo);
  await open();
  await press('Escape');
  eq(await markdown(), original, 'cancel leaves the original untouched');
  await open();
  await apply.click();
  eq((await markdown()).trim(), '使用 **Rust** 开发，文件有 128 KB。\n\n下一段API说明。', 'applying to selection preserves marks and all other paragraphs');
  check(await page.evaluate(() => window.__lqTest.editor.isFocused && window.getSelection()?.toString() === '使用 Rust 开发，文件有 128 KB。'),
    'formatted text stays selected in the editor');
  await press(editKeys.undo);
  eq(await markdown(), original, 'one undo restores all rich typography changes');

  await press('ControlOrMeta+/');
  const source = page.locator('#source-editor');
  const code = '~~~text\n保留API,128KB\n~~~';
  const draft = '文稿API,大小128KB。\n\n' + code;
  await source.fill(draft);
  await open();
  await apply.click();
  eq(await source.inputValue(), '文稿 API，大小 128 KB。\n\n' + code, 'source typography keeps code literal');
  await open();
  check(await apply.isDisabled(), 'unchanged preview prevents a second application');
  await press('Escape');
  await press(editKeys.undo);
  eq(await source.inputValue(), draft, 'one native undo restores the previous Markdown');
});

await section('writing-layout-outline', async () => {
  await resetClean();
  const first = '## 春\n\n春雨\n\n### 枝头\n\n**新叶**';
  const second = '## 夏\n\n夏天\n\n### 树下\n\n阴凉';
  const original = ['# 四季', first, second, '## 秋', '秋风'].join('\n\n');
  const reordered = ['# 四季', second, first, '## 秋', '秋风'].join('\n\n');
  await page.evaluate(raw => {
    window.__lqTest.editor.commands.setContent(raw, { contentType: 'markdown' });
  }, original);
  await page.locator('#outline-toggle').click();
  const row = (text: string) => page.locator('#outline-list').getByRole('button', { name: text, exact: true });
  const drag = async () => {
    const from = required(await row('春').boundingBox(), 'first heading');
    const to = required(await row('夏').boundingBox(), 'next heading');
    await page.mouse.move(from.x + 20, from.y + 12);
    await page.mouse.down();
    await page.mouse.move(to.x + 20, to.y + to.height * .8, { steps: 6 });
  };
  await row('春').hover();
  await drag();
  eq(await page.locator('.outline__item[data-drop="after"]').innerText(), '树下', 'drop indicator follows the whole sibling subtree');
  await press('Escape');
  await page.mouse.up();
  eq((await markdown()).trim(), original, 'Escape cancels a pending move');
  await drag();
  await page.mouse.up();
  eq((await markdown()).trim(), reordered, 'dragging moves rich body and child headings together');
  eq(await page.locator('.outline__link.is-active').innerText(), '春', 'drag keeps the moved heading active');
  await press(editKeys.undo);
  eq((await markdown()).trim(), original, 'one undo restores chapter order');
  await row('夏').focus();
  await press('Alt+ArrowUp');
  eq((await markdown()).trim(), reordered, 'keyboard sorting also moves a rich chapter');
  await press(editKeys.undo);
  await press('ControlOrMeta+/');
  const source = page.locator('#source-editor');
  await source.waitFor();
  const before = await source.inputValue();
  await row('春').focus();
  await press('Alt+ArrowDown');
  eq((await source.inputValue()).trim(), reordered, 'keyboard moves an entire chapter in source mode');
  eq(await page.locator('.outline__link:focus').textContent(), '春', 'keyboard sorting follows the chapter');
  await press(editKeys.undo);
  eq(await source.inputValue(), before, 'source undo works with the outline focused');
  await row('春').hover();
  await drag();
  await page.mouse.up();
  eq((await source.inputValue()).trim(), reordered, 'pointer sorting reorders Markdown source');
  await press(editKeys.undo);
  await row('枝头').focus();
  await press('Alt+ArrowDown');
  eq(await source.inputValue(), before, 'a child cannot move into another parent');
  await page.locator('#outline-close').click();
  await press('ControlOrMeta+/');
});

await section('writing-layout-cards', async () => {
  const mock = await createNativeDesktop();
  const p = mock.page;
  try {
    p.setDefaultTimeout(5000);
    await p.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    await p.keyboard.press('ControlOrMeta+/');
    const draft = '# 标题\n\n第一段\n\n第二段\n\n<!-- page -->\n\n第三段\n\n## 末章\n\n尾声';
    const source = p.locator('#source-editor');
    await source.fill(draft);
    await source.evaluate(() => window.__lqTest.source.select());
    await p.locator('#menubar-button-file').click();
    await p.locator('[data-menu-item="file.exportCards"]').click();
    const stage = p.locator('.cards-stage canvas');
    const indicator = p.locator('.cards-paging [aria-live]');
    await stage.waitFor();
    eq(await indicator.textContent(), '1 / 3', 'original manual and heading breaks are visible');
    const renders = new Set<string>();
    for (const template of ['classic', 'magazine', 'notes', 'minimal']) {
      await p.locator('#cards-template').selectOption(template);
      renders.add(await stage.evaluate(canvas => (canvas as HTMLCanvasElement).toDataURL()));
    }
    eq(renders.size, 4, 'four templates produce distinct previews');
    await p.locator('#cards-adjust').click();
    await p.setViewportSize({ width: 320, height: 480 });
    await p.waitForFunction(() => {
      const page = window.__lqTest.rect('.cards-stage canvas');
      const overlay = window.__lqTest.rect('.cards-breaks');
      return page.w > 200 && Math.abs(page.w - overlay.w) < 1 && Math.abs(page.t - overlay.t) < 1;
    });
    check(await p.locator('.modal--cards').evaluate(el => el.scrollWidth <= el.clientWidth),
      'pagination stays aligned with the scrollable canvas in a narrow window');
    await p.getByRole('button', { name: '在段前分页，第二段' }).click();
    eq(await indicator.textContent(), '2 / 4', 'visual split follows the new page');
    eq(await p.locator('.cards-thumbnails button').count(), 4, 'thumbnail strip reflects the split');
    await p.locator('.cards-thumbnails button').nth(2).click();
    await p.getByRole('button', { name: '取消段前分页，第三段' }).click();
    eq(await indicator.textContent(), '2 / 3', 'manual break can be merged for export');
    check((await stage.getAttribute('aria-label'))?.includes('第二段\n第三段'), 'merged text is visible on the selected page');
    await p.locator('#cards-next').click();
    await p.getByRole('button', { name: '取消段前分页，末章' }).click();
    eq(await indicator.textContent(), '2 / 2', 'heading break can be merged');
    await p.locator('#cards-save-all').click();
    await p.locator('.cards-notice', { hasText: '已导出' }).waitFor();
    const exported = required(mock.calls.find(call => call.cmd === 'export_card_images'), 'export command');
    eq(exported.args.images.length, 2, 'export uses the visually paginated book');
    await p.locator('#cards-reset-breaks').click();
    eq(await indicator.textContent(), '2 / 3', 'reset restores source and heading page breaks');
    await p.getByRole('button', { name: '取消段前分页，第三段' }).click();
    await p.locator('#cards-scope').selectOption('document');
    await stage.waitFor();
    eq(await indicator.textContent(), '1 / 3', 'changes from a selection do not leak to document pagination');
    await p.locator('#cards-ratio').selectOption('long');
    eq(await p.locator('#cards-adjust, .cards-breaks, .cards-thumbnails').count(), 0, 'long images hide pagination controls');
    await p.keyboard.press('Escape');
    eq(await source.inputValue(), draft, 'temporary pagination never writes to Markdown');
  } finally {
    await mock.close();
  }
});
