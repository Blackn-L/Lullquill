import { check, editKeys, eq, markdown, page, press, required, resetClean, section } from './harness.ts';

await section('outline-actions-duplicate-folds', async () => {
  await resetClean();
  const first = '## 同名\n\n甲\n\n### 甲子';
  const second = '## 同名\n\n乙\n\n### 乙子\n\n#### 乙孙';
  const original = first + '\n\n' + second;
  await page.evaluate(raw => window.__lqTest.editor.commands.setContent(raw, { contentType: 'markdown' }), original);
  await page.locator('#outline-toggle').click();
  const row = (i: number) => page.locator(`[data-outline-index="${i}"]`);
  const visible = async () => (await page.locator('.outline__link:visible').allTextContents()).join('/');
  const command = (name: string) => page.locator('.outline-menu').getByRole('menuitem', { name }).click();
  await page.locator('.outline__fold').first().click();
  for (const mode of ['rich', 'source']) {
    if (mode === 'source') await press('ControlOrMeta+/');
    const from = required(await row(0).boundingBox(), 'first duplicate');
    const to = required(await row(2).boundingBox(), 'second duplicate');
    await page.mouse.move(from.x + 48, from.y + 10);
    await page.mouse.down();
    await page.mouse.move(to.x + 48, to.y + to.height * .8, { steps: 5 });
    await page.mouse.up();
    eq(await visible(), '同名/乙子/乙孙/同名', mode + ' drag carries just the folded duplicate');
    await row(3).press('Alt+ArrowUp');
    eq(await visible(), '同名/同名/乙子/乙孙', mode + ' keyboard move restores fold order');
    await row(0).press('Shift+F10');
    await command('下移');
    eq(await visible(), '同名/乙子/乙孙/同名', mode + ' menu move follows the same subtree');
    await press(editKeys.undo);
    await page.locator('.tiptap:focus, #source-editor:focus').waitFor();
    await row(4).waitFor();
    eq(await visible(), '同名/同名/乙子/乙孙', mode + ' undo restores fold order');
    await row(0).click({ button: 'right' });
    await command('删除章节…');
    await command('确认删除章节及子章节');
    await row(3).waitFor({ state: 'detached' });
    eq(await visible(), '同名/乙子/乙孙', mode + ' deletion leaves the surviving duplicate expanded');
    await press(editKeys.undo);
    await row(4).waitFor();
    eq(await visible(), '同名/同名/乙子/乙孙', mode + ' undo restores the deleted fold');
    await press(editKeys.redo);
    await row(3).waitFor({ state: 'detached' });
    eq(await visible(), '同名/乙子/乙孙', mode + ' redo removes only the deleted fold');
    await press(editKeys.undo);
    await row(4).waitFor();
    eq((await markdown()).trim(), original, mode + ' duplicate contents survive the full undo cycle');
  }
});

await section('outline-actions', async () => {
  await resetClean();
  const spring = '## 春\n\n**新叶**\n\n### 花\n\n花开';
  const summer = '## 夏\n\n蝉鸣\n\n### 花\n\n荷塘';
  const original = ['# 四季', spring, summer].join('\n\n');
  const moved = ['# 四季', summer, spring].join('\n\n');
  await page.evaluate(raw => {
    window.__lqTest.editor.commands.setContent(raw, { contentType: 'markdown' });
    let clipboard = '';
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => { clipboard = text; }, readText: async () => clipboard },
    });
  }, original);

  const row = (index: number) => page.locator('[data-outline-index="' + index + '"]');
  const menu = page.locator('.outline-menu');
  const command = (name: string) => menu.getByRole('menuitem', { name });
  const levels = page.getByRole('button', { name: '大纲折叠与展开' });
  const visible = page.locator('.outline__link:visible');
  const current = page.locator('.outline__link[aria-current="location"]');
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  try {
    await page.locator('#outline-toggle').click();
    await row(2).click();
    await page.getByRole('button', { name: '折叠「春」' }).click();
    eq(await current.textContent(), '春', 'hidden active heading highlights its closest visible ancestor');
    eq(await visible.count(), 4, 'folding a single branch keeps its sibling visible');
    await levels.click();
    await command('全部折叠').click();
    eq(await visible.count(), 1, 'collapse all leaves only the root');
    eq(await current.textContent(), '四季', 'active ancestor follows nested collapse');
    await levels.press('ArrowDown');
    await command('展开到 2 级').click();
    eq(await visible.allTextContents().then(rows => rows.join('/')), '四季/春/夏', 'expand to H2 preserves source indices');

    const from = required(await row(1).boundingBox(), 'spring');
    const to = required(await row(3).boundingBox(), 'summer');
    await page.mouse.move(from.x + 50, from.y + 10);
    await page.mouse.down();
    await page.mouse.move(to.x + 50, to.y + to.height * .8, { steps: 5 });
    eq(await page.locator('.outline__item[data-drop="after"]:visible').innerText(), '夏', 'drop marker follows a folded subtree');
    await page.mouse.up();
    eq((await markdown()).trim(), moved, 'drag moves hidden descendants with the parent');
    await press(editKeys.undo);
    await levels.click();
    await command('全部展开').click();
    eq(await visible.count(), 5, 'expand all restores both descendant rows');

    for (const mode of ['rich', 'source']) {
      if (mode === 'source') {
        await press('ControlOrMeta+/');
        await page.locator('#source-editor').waitFor();
      }
      await row(4).press('Shift+F10');
      await press('Enter');
      eq(await clipboard(), '#花-1', mode + ' keyboard menu uses the duplicate-aware fragment');
      await row(1).click({ button: 'right' });
      await command('复制章节为 Markdown').click();
      eq(await clipboard(), spring, mode + ' copies the entire chapter without the next sibling');
      await row(1).click({ button: 'right' });
      check(await command('上移').isDisabled(), mode + ' prevents crossing a parent boundary');
      await command('下移').click();
      eq((await markdown()).trim(), moved, mode + ' moves the selected subtree down');
      await row(3).press('Shift+F10');
      await command('上移').click();
      eq((await markdown()).trim(), original, mode + ' moves the selected subtree up');
      await row(1).press('Shift+F10');
      await command('删除章节…').click();
      await press('Escape');
      eq((await markdown()).trim(), original, mode + ' Escape cancels deletion');
      check(await row(1).evaluate(el => document.activeElement === el), mode + ' returns focus to the opener');
      await row(1).click({ button: 'right' });
      await command('删除章节…').click();
      await command('确认删除章节及子章节').click();
      eq((await markdown()).trim(), '# 四季\n\n' + summer, mode + ' confirmation deletes the subtree');
      await press(editKeys.undo);
      eq((await markdown()).trim(), original, mode + ' one undo restores the whole subtree');
    }

    const source = page.locator('#source-editor');
    const first = '## [同名](#尾)\n\n甲\n\n### 子节\n\n甲子';
    const rest = '同名\n---\n\n乙\n\n# 尾\n\n尾段';
    const mixed = first + '\n\n' + rest;
    await source.fill(mixed);
    await row(3).filter({ hasText: '尾' }).waitFor();
    await row(2).press('Shift+F10');
    await command('复制标题链接').click();
    eq(await clipboard(), '#同名-1', 'a linked title and a Setext title share the rich anchor sequence');
    await row(0).press('Shift+F10');
    await command('复制章节为 Markdown').click();
    eq(await clipboard(), first, 'source copy stops at a Setext sibling');
    await row(0).press('Shift+F10');
    await command('删除章节…').click();
    await command('确认删除章节及子章节').click();
    eq(await source.inputValue(), rest, 'source deletion keeps the Setext sibling and its body');
    await press(editKeys.undo);
    await row(3).filter({ hasText: '尾' }).waitFor();
    eq(await source.inputValue(), mixed, 'undo restores mixed heading syntax exactly');

    await page.setViewportSize({ width: 320, height: 400 });
    await page.locator('#outline-toggle').click();
    await row(3).press('Shift+F10');
    const bounds = required(await menu.boundingBox(), 'narrow menu');
    check(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= 320 && bounds.y + bounds.height <= 400,
      'narrow context menu stays in the viewport');
    await press('Escape');
    check(await row(3).isVisible() && !await menu.isVisible(), 'first Escape leaves the narrow outline open');
    await page.locator('#outline-close').click();
    await press('ControlOrMeta+/');
  } finally {
    await page.evaluate(() => Reflect.deleteProperty(navigator, 'clipboard'));
    await page.setViewportSize({ width: 1180, height: 800 });
  }
});
