import { check, editKeys, eq, insert, menuItem, openMenu, page, press, resetClean, section, state } from './harness.ts';

async function toggle(expected: boolean) {
  await openMenu('视图');
  const item = menuItem('view.typewriter');
  eq(await item.getAttribute('aria-checked'), String(expected), 'menu reflects the current typewriter setting');
  await item.click();
}

async function settle() {
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

async function composeAtEnd(selector: string) {
  const surface = page.locator(selector);
  const session = await page.context().newCDPSession(page);
  try {
    const top = await surface.evaluate(el => {
      el.scrollTop -= 90;
      return el.scrollTop;
    });
    await session.send('Input.imeSetComposition', { text: 'shuru', selectionStart: 5, selectionEnd: 5 });
    await settle();
    eq(await surface.evaluate(el => el.scrollTop), top, 'IME preedit keeps its position');
    await session.send('Input.insertText', { text: '输入' });
  } finally {
    await session.detach();
  }
}

async function richCentered(label: string) {
  await settle();
  const distance = await page.evaluate(() => {
    const { editor, element } = window.__lqTest;
    const caret = editor.view.coordsAtPos(editor.state.selection.head);
    const pane = element('#editor-pane').getBoundingClientRect();
    return (caret.top + caret.bottom - pane.top - pane.bottom) / 2;
  });
  check(Math.abs(distance) < 3, label, String(distance));
}

async function sourceCentered(label: string, line: 'first' | 'last' | 'previous') {
  await settle();
  const distance = await page.evaluate(line => {
    const { source } = window.__lqTest;
    const style = getComputedStyle(source);
    const halfLine = parseFloat(style.lineHeight) / 2;
    const last = source.scrollHeight - parseFloat(style.paddingBottom) - halfLine;
    const y = line === 'first' ? parseFloat(style.paddingTop) + halfLine
      : line === 'last' ? last : last - 2 * halfLine;
    return y - source.scrollTop - source.clientHeight / 2;
  }, line);
  check(Math.abs(distance) < 3, label, String(distance));
}

await section('typewriter', async () => {
  const viewport = { width: 1180, height: 800 };
  await page.setViewportSize(viewport);
  await resetClean();
  const pane = page.locator('#editor-pane');
  const source = page.locator('#source-editor');
  const padding = () => page.locator('.editor-column').evaluate(el => getComputedStyle(el).paddingTop);
  const initial = await padding();
  await page.evaluate(() => {
    const { editor } = window.__lqTest;
    editor.commands.setContent('# 标题\n\n' + '段落正文。\n\n'.repeat(80) + '末行', { contentType: 'markdown' });
    editor.commands.setTextSelection(1);
  });
  const revision = (await state()).revision;
  await toggle(false);
  await richCentered('enabling centres the first heading');
  eq((await state()).revision, revision, 'enabling does not edit the document');
  await insert('新');
  await richCentered('typing on the first line stays centred');
  await press(editKeys.documentEnd);
  await richCentered('keyboard navigation centres the last line');
  await press('Enter');
  await insert('结尾');
  await richCentered('the new last paragraph stays centred');
  await composeAtEnd('#editor-pane');
  await richCentered('rich composition commit resumes centring');
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true, value: { readText: async () => '一\n二\n三\n四' },
    });
  });
  try {
    await openMenu('编辑');
    await menuItem('edit.pastePlain').click();
    eq(await page.locator('.tiptap p').last().textContent(), '四', 'plain paste inserts the final line');
    await richCentered('multiline plain paste centres the new caret without a native input event');
  } finally {
    await page.evaluate(() => Reflect.deleteProperty(navigator, 'clipboard'));
  }
  const beforeSelect = await pane.evaluate(el => el.scrollTop);
  await press('Shift+ArrowUp');
  await settle();
  eq(await pane.evaluate(el => el.scrollTop), beforeSelect, 'extending a rich selection leaves the page in place');
  await press(editKeys.documentEnd);
  await settle();
  await pane.evaluate(el => { el.scrollTop = 120; });
  await settle();
  eq(await pane.evaluate(el => el.scrollTop), 120, 'manual reading stays put away from the caret');
  await insert('。');
  await richCentered('typing resumes following the caret');
  await press('ControlOrMeta+n');
  await page.waitForSelector('.tiptap:focus');
  await insert('新标签');
  await richCentered('the new tab follows its own caret');
  await page.locator('.tab-item').first().click();
  await page.waitForSelector('.tiptap:focus');
  await press(editKeys.documentEnd);
  await insert('终');
  await richCentered('the restored tab follows its own caret');
  await press('ControlOrMeta+/');
  await source.waitFor();
  await press(editKeys.documentStart);
  await insert('首');
  await sourceCentered('the first source line is centred', 'first');
  await press(editKeys.documentEnd);
  await press('Enter');
  await sourceCentered('the empty final source line is centred', 'last');

  try {
    await page.setViewportSize({ width: 320, height: 640 });
    await press('ControlOrMeta+Shift+f');
    await insert('软换行文本'.repeat(40) + '\n查找目标');
    await sourceCentered('wrapped source in narrow focus mode reaches the last line', 'last');
    await press('ArrowUp');
    await sourceCentered('keyboard movement follows visual lines', 'previous');
    await press(editKeys.documentEnd);
    await settle();
    await composeAtEnd('#source-editor');
    await sourceCentered('source composition commit resumes centring', 'last');
    await press('ControlOrMeta+f');
    await page.locator('#find-query').fill('标题');
    await page.waitForSelector('.find-source-match--active');
    await settle();
    check(await page.evaluate(() => {
      const { source, element } = window.__lqTest;
      const rect = element('.find-source-match--active').getBoundingClientRect();
      const box = source.getBoundingClientRect();
      return rect.top >= box.top && rect.bottom <= box.bottom &&
        getComputedStyle(element('.find-source-overlay__mirror')).paddingTop === getComputedStyle(source).paddingTop;
    }), 'find reveals the source match with matching padding');
    await press('Escape');
    await press('Escape');
  } finally {
    await page.setViewportSize(viewport);
  }
  await source.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(1, 4, 'backward'));
  await toggle(true);
  check(await page.evaluate(() => {
    const { source } = window.__lqTest;
    return document.activeElement === source && source.selectionStart === 1 && source.selectionEnd === 4 &&
      source.selectionDirection === 'backward' && parseFloat(getComputedStyle(source).paddingTop) < source.clientHeight / 4;
  }), 'disabling preserves the backward selection and restores normal source padding');

  // Jump twice without editing. Only the typewriter gutters change between jumps.
  await source.fill('开头\n\n' + '一段正文\n\n'.repeat(50) + '## 中间章节\n\n' + '另一段正文\n\n'.repeat(50));
  await press('ControlOrMeta+Shift+l');
  const chapter = page.locator('.outline__link', { hasText: '中间章节' });
  const readingTop = async () => {
    await chapter.click();
    await settle();
    return source.evaluate(el => el.scrollTop - parseFloat(getComputedStyle(el).paddingTop));
  };
  await page.emulateMedia({ reducedMotion: 'reduce' });
  try {
    const regular = await readingTop();
    await toggle(false);
    const centered = await readingTop();
    check(Math.abs(regular - centered) < 2, 'source outline recalculates the reading line after toggling typewriter');
    await toggle(true);
  } finally {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
  }
  await page.locator('#outline-close').click();
  await press('ControlOrMeta+/');
  eq(await padding(), initial, 'rich padding returns to normal too');
});
