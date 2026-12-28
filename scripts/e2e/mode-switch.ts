import { check, editKeys, eq, insert, markdown, page, press, required, resetClean, section, sleep, state } from './harness.ts';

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

await section('mode-switch-scrolled-caret', async () => {
  await resetClean();
  const pane = page.locator('#editor-pane');
  const source = page.locator('#source-editor');
  const sections = Array.from({ length: 90 }, (_, i) => {
    const marker = `MARKER${i + 1}END`;
    return `## ${marker} 第 ${i + 1} 节\n\n第 ${i + 1} 段正文 ${marker}，用于验证从已滚动位置进入源码时不会跳到文末。`;
  });
  const article = [
    '# 文稿标题',
    '> [!NOTE]\n> **v0.1.7** 新增说明。详见[更新日志](CHANGELOG.md)。',
    ...sections,
  ].join('\n\n');
  await page.evaluate(text => {
    const editor = window.__lqTest.editor;
    editor.commands.setContent(text, { contentType: 'markdown' });
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    editor.commands.focus();
  }, article);
  await sleep(250);
  const richMax = await pane.evaluate(el => {
    el.scrollTop = 0;
    return el.scrollHeight - el.clientHeight;
  });
  await sleep(100);
  const box = required(await pane.boundingBox(), 'editor pane box');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 900);
  await sleep(250);
  const before = await page.evaluate(() => {
    const el = window.__lqTest.element('#editor-pane');
    const selection = window.__lqTest.editor.state.selection.head;
    const caretTop = window.__lqTest.editor.view.coordsAtPos(selection).top;
    const paneTop = el.getBoundingClientRect().top;
    return {
      scrollTop: el.scrollTop,
      max: el.scrollHeight - el.clientHeight,
      caretTop: Math.round(caretTop - paneTop),
      clientHeight: el.clientHeight,
    };
  });
  check(before.scrollTop > 200 && before.scrollTop < richMax - 200, 'rich pane scrolled away from the bottom', JSON.stringify({ ...before, richMax }));
  check(before.caretTop > before.clientHeight, 'rich caret remains far below the visible viewport', JSON.stringify(before));
  const richReading = await page.evaluate(() => {
    const reading = window.__lqTest.api.getReadingPosition();
    const doc = window.__lqTest.editor.state.doc;
    const near = doc.textBetween(Math.max(0, reading.offset - 120), Math.min(doc.content.size, reading.offset + 180), ' ');
    return { offset: reading.offset, near, marker: near.match(/MARKER\d+END/)?.[0] ?? '' };
  });
  check(Boolean(richReading.marker), 'rich reading position identifies a section marker', JSON.stringify(richReading));
  await press('ControlOrMeta+/');
  await sleep(250);
  const after = await source.evaluate((el: HTMLTextAreaElement) => {
    const max = el.scrollHeight - el.clientHeight;
    return {
      scrollTop: el.scrollTop,
      max,
      ratio: max > 0 ? Number((el.scrollTop / max).toFixed(3)) : 0,
      selectionStart: el.selectionStart,
      valueLength: el.value.length,
    };
  });
  const sourceReading = await page.evaluate(() => {
    const reading = window.__lqTest.api.getReadingPosition();
    const ta = window.__lqTest.source;
    return {
      offset: reading.offset,
      near: ta.value.slice(Math.max(0, reading.offset - 120), reading.offset + 180),
    };
  });
  const richRatio = Number((before.scrollTop / Math.max(1, before.max)).toFixed(3));
  check(after.ratio < 0.35, 'source mode keeps the scrolled reading position instead of jumping to the end', JSON.stringify({ richRatio, after }));
  check(Math.abs(after.ratio - richRatio) < 0.2, 'source reading position tracks the rich viewport', JSON.stringify({ richRatio, after }));
  check(sourceReading.near.includes(richReading.marker), 'source viewport still shows the same section after the encoded alert marker', JSON.stringify({ richReading, sourceReading }));
  check(after.selectionStart > after.valueLength * 0.9, 'source keeps the offscreen caret at the document end while preserving the viewport', JSON.stringify(after));
  await press('ControlOrMeta+/');
  await sleep(180);
  const roundTrip = await pane.evaluate(el => el.scrollTop);
  check(Math.abs(roundTrip - before.scrollTop) < 80, 'returning to rich mode restores the scrolled reading position', JSON.stringify({ before: before.scrollTop, roundTrip }));
});