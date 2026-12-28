import path from 'node:path';
import {
  check, editKeys, eq, insert, markdown, page, press, resetClean, section, shots, sleep, state,
} from './harness.ts';

await section('initial-layout', async () => {
  const s = await state();
  eq(s.mode, 'wysiwyg', 'starts in WYSIWYG mode');
  eq(s.title, '未命名', 'welcome title is 未命名');
  eq(s.isDirty, false, 'welcome starts clean');
  eq(await page.locator('#titlebar-doc').isVisible(), false, 'normal titlebar leaves the filename to the tab');
  eq(await page.locator('.tab-item.is-active .tab-title').textContent(), '未命名', 'active tab shows document name');
  eq(await page.locator('#dirty-dot').isVisible(), false, 'dirty dot hidden initially');
  eq((await page.locator('#save-state-text').textContent())?.trim(), '', 'welcome has no saved announcement');
  check(/字数 \d+ · 字符 \d+/.test(await page.locator('#word-stats').textContent() ?? ''), 'word stats visible');
  eq(await page.locator('.tiptap h1').count(), 1, 'welcome H1 rendered');
  eq(await page.locator('.tiptap h2').count(), 4, 'welcome has four H2 sections');
  eq(await page.locator('.tiptap pre code.language-rust').count(), 1, 'Rust code block with language class');
  check((await page.locator('.tiptap pre .hljs-keyword').count()) > 0, 'syntax highlighting spans present');
  eq(await page.locator('.tiptap .tableWrapper table').count(), 1, 'table rendered inside .tableWrapper');
  eq(await page.locator('.tiptap th').count(), 3, 'table header cells');
  eq(await page.locator('.tiptap [data-type="taskList"] li').count(), 3, 'task items rendered');
  check((await page.locator('.tiptap a[href="https://github.com"]').count()) === 1, 'external link href exists');
  const scroll = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, win: innerWidth, pane: window.__lqTest.element('#editor-pane').scrollWidth, paneClient: window.__lqTest.element('#editor-pane').clientWidth }));
  check(scroll.doc <= scroll.win && scroll.pane <= scroll.paneClient + 1, 'no horizontal overflow at 1180', JSON.stringify(scroll));
  await page.screenshot({ path: path.join(shots, '10-welcome-top-1180.png') });

  // Scroll down to inspect code + table + hr.
  await page.evaluate(() => { window.__lqTest.element('#editor-pane').scrollTop = 760; });
  await sleep(350);
  await page.screenshot({ path: path.join(shots, '11-welcome-lower-1180.png') });
  await page.evaluate(() => { window.__lqTest.element('#editor-pane').scrollTop = 1e6; });
  await sleep(350);
  await page.screenshot({ path: path.join(shots, '12-welcome-bottom-1180.png') });
  check(await page.locator('#titlebar').evaluate(el => el.classList.contains('is-scrolled')), 'titlebar gets subtle divider when scrolled');
  await page.evaluate(() => { window.__lqTest.element('#editor-pane').scrollTop = 0; });
  await sleep(300);
});

await section('outline', async () => {
  await page.locator('#outline-toggle').click();
  await sleep(320);
  eq(await page.locator('#outline-toggle').getAttribute('aria-pressed'), 'true', 'outline toggle pressed');
  eq(await page.locator('#outline').getAttribute('aria-hidden'), 'false', 'outline aria-hidden false');
  eq(await page.locator('.outline__link').count(), 5, 'five outline entries');
  eq(await page.locator('.outline__link.is-active').textContent(), '欢迎使用 Lullquill', 'first heading active initially');
  const widths = await page.evaluate(() => {
    const paneEl = window.__lqTest.element('#editor-pane');
    const paneRect = paneEl.getBoundingClientRect();
    return {
      outline: window.__lqTest.element('#outline').getBoundingClientRect().width,
      pane: paneRect.width,
      paneContentRight: paneRect.left + paneEl.clientWidth,
      column: window.__lqTest.element('.editor-column').getBoundingClientRect().toJSON(),
    };
  });
  check(Math.abs(widths.outline - 268) < 1, 'outline width 268', JSON.stringify(widths));
  check(Math.abs((widths.column.x - widths.outline) - (widths.paneContentRight - widths.column.right)) < 2, 'column centered in remaining pane', JSON.stringify(widths));
  await page.screenshot({ path: path.join(shots, '13-outline-open-1180.png') });

  await page.locator('.outline__link', { hasText: '为代码而生' }).click();
  await sleep(850);
  eq(await page.locator('.outline__link.is-active').textContent(), '为代码而生', 'clicking outline sets active heading');
  const sel = await page.evaluate(() => {
    const e = window.__lqTest.editor;
    const { $from } = e.state.selection;
    return { text: $from.parent.textContent, type: $from.parent.type.name, scrollTop: window.__lqTest.element('#editor-pane').scrollTop };
  });
  check(sel.type === 'heading' && sel.text === '为代码而生', 'cursor moved into clicked heading', JSON.stringify(sel));
  check(sel.scrollTop > 100, 'editor scrolled to heading', JSON.stringify(sel));
  const headingVisible = await page.locator('.tiptap h2', { hasText: '为代码而生' }).evaluate(el => { const r = el.getBoundingClientRect(); const p = window.__lqTest.element('#editor-pane').getBoundingClientRect(); return r.top >= p.top && r.bottom <= p.bottom; });
  check(headingVisible, 'clicked heading visible in editor viewport');

  // Scroll to bottom: cursor heading leaves viewport, highlight should follow scroll to last heading.
  await page.evaluate(() => { window.__lqTest.element('#editor-pane').scrollTop = 1e6; });
  await sleep(400);
  eq(await page.locator('.outline__link.is-active').textContent(), '常用快捷键', 'active heading follows scroll near bottom');

  // Arrow/cursor update: click top H1 in editor.
  await page.evaluate(() => { window.__lqTest.element('#editor-pane').scrollTop = 0; });
  await sleep(300);
  await page.locator('.tiptap h1').click();
  await sleep(100);
  eq(await page.locator('.outline__link.is-active').textContent(), '欢迎使用 Lullquill', 'active heading follows cursor');

  // Persistence of sidebar open preference (not document body).
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.tiptap');
  await sleep(250);
  eq(await page.locator('#outline').getAttribute('aria-hidden'), 'false', 'outline open preference survives reload');
  await page.locator('#outline-close').click();
  await sleep(260);
  eq(await page.locator('#outline-toggle').getAttribute('aria-pressed'), 'false', 'outline closes via close button');
  eq(await page.evaluate(() => localStorage.getItem('lullquill.outline.open')), '0', 'outline closed preference stored');
});

await section('responsive-column', async () => {
  const measure = () => page.evaluate(() => {
    const pane = window.__lqTest.element('#editor-pane');
    const column = window.__lqTest.element('.editor-column');
    const tiptap = window.__lqTest.element('.tiptap');
    const paneRect = pane.getBoundingClientRect();
    const columnRect = column.getBoundingClientRect();
    const paneContentRight = paneRect.left + pane.clientWidth;
    return {
      columnWidth: columnRect.width,
      contentWidth: tiptap.getBoundingClientRect().width,
      centerDelta: Math.abs((columnRect.left - paneRect.left) - (paneContentRight - columnRect.right)),
      overflow: document.documentElement.scrollWidth > innerWidth || pane.scrollWidth > pane.clientWidth + 1,
      viewportWidth: innerWidth,
    };
  });

  try {
    for (const viewport of [
      { width: 1180, height: 800, expected: 860 },
      { width: 1920, height: 1080, expected: 921.6 },
      { width: 2560, height: 1440, expected: 1120 },
    ]) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await sleep(80);
      const layout = await measure();
      check(Math.abs(layout.columnWidth - viewport.expected) < 1, `${viewport.width}px viewport gives the editor a ${viewport.expected}px column`, JSON.stringify(layout));
      check(Math.abs(layout.contentWidth - (viewport.expected - 80)) < 1, `${viewport.width}px viewport keeps ${viewport.expected - 80}px of text measure`, JSON.stringify(layout));
      check(layout.centerDelta < 2, `${viewport.width}px viewport centres the editor column in the pane`, JSON.stringify(layout));
      eq(layout.overflow, false, `${viewport.width}px viewport has no horizontal overflow`);
    }

    const wide = await measure();
    check(wide.contentWidth / wide.viewportWidth > 0.4, '2560px full-screen text occupies more than 40% of the viewport', JSON.stringify(wide));
    await page.screenshot({ path: path.join(shots, '17-editor-column-2560.png') });

    await page.locator('#outline-toggle').click();
    await sleep(320);
    const outlined = await measure();
    check(Math.abs(outlined.columnWidth - 1120) < 1, '2560px outline-open keeps the 1120px column', JSON.stringify(outlined));
    check(outlined.centerDelta < 2, '2560px outline-open recentres the wider column in the remaining pane', JSON.stringify(outlined));
    eq(outlined.overflow, false, '2560px outline-open has no horizontal overflow');
    await page.screenshot({ path: path.join(shots, '18-editor-column-2560-outline.png') });
    await page.locator('#outline-close').click();
    await sleep(260);
    eq(await page.locator('#outline-toggle').getAttribute('aria-pressed'), 'false', 'responsive-column check leaves the outline closed');
  } finally {
    await page.setViewportSize({ width: 1180, height: 800 });
    await sleep(120);
  }
});

await section('source-mode', async () => {
  await resetClean();
  check(await page.locator('.tiptap p.is-editor-empty').count() >= 1 || (await page.locator('.tiptap').getAttribute('class'))?.includes('ProseMirror'), 'empty doc rendered');
  const placeholder = await page.locator('.tiptap p.is-editor-empty').first().getAttribute('data-placeholder').catch(() => null);
  eq(placeholder, '开始写作，或直接粘贴 Markdown…', 'empty placeholder text');
  const phStyle = await page.locator('.tiptap p.is-editor-empty').first().evaluate(el => getComputedStyle(el, '::before').color).catch(() => '');
  // GitHub Light faint/placeholder ink is gray-550 (#59636e): >=4.5:1 on the
  // white canvas, #f6f8fa surface and hover fills instead of the old 3.04:1.
  check(phStyle === 'rgb(89, 99, 110)', 'placeholder color #59636e (AA on canvas)', phStyle);
  await page.screenshot({ path: path.join(shots, '14-empty-doc-1180.png') });

  // Insert content through rich typing, then compare source-mode stats and round trip.
  await page.locator('.tiptap').click();
  await insert('第一段，包含English words。');
  // Derived stats are intentionally debounced; wait for the trailing pass.
  await sleep(190);
  const richState = await state();
  eq(richState.isDirty, true, 'typing makes doc dirty');
  eq(await page.locator('.tab-item.is-active .tab-dirty').isVisible(), true, 'tab dirty dot visible');
  eq(await page.locator('#dirty-dot').isVisible(), false, 'no duplicate titlebar marker');
  eq(await page.locator('.statusbar #save-state').count(), 0, 'no duplicate status in footer');
  eq((await page.locator('#save-state-text').textContent())?.trim(), '未保存', 'status says unsaved');
  check((await page.locator('#doc-title').textContent())?.trim() === '未命名', 'title remains 未命名');

  await press('ControlOrMeta+/');
  await sleep(150);
  eq((await state()).mode, 'source', 'Ctrl+/ enters source mode');
  check(await page.locator('#source-editor').isVisible(), 'textarea visible');
  eq(await page.locator('#editor-mount').isVisible(), false, 'rich editor hidden');
  eq(await page.locator('#source-editor').inputValue(), '第一段，包含English words。\n', 'source text is normalised markdown');
  const sourceState = await state();
  eq(sourceState.stats.words, richState.stats.words, 'word count consistent across modes');
  eq(sourceState.stats.chars, richState.stats.chars, 'char count consistent across modes');
  eq(await page.locator('#source-toggle').getAttribute('aria-pressed'), 'true', 'source toggle pressed');
  eq((await page.locator('#source-toggle-label').textContent())?.trim(), '返回所见即所得', 'status label changes');
  eq(await page.locator('#source-editor').evaluate(el => getComputedStyle(el).fontFamily.toLowerCase().includes('consolas') || getComputedStyle(el).fontFamily.toLowerCase().includes('mono')), true, 'source uses monospace font');
  await page.screenshot({ path: path.join(shots, '15-source-mode-1180.png') });

  // Tab inserts two spaces; Chinese typing and heading outline extraction work in source.
  await page.locator('#source-editor').focus();
  await press(editKeys.documentStart);
  await press('Tab');
  await sleep(60);
  eq((await page.locator('#source-editor').inputValue()).startsWith('  第一段'), true, 'Tab inserts two spaces in source');
  await page.locator('#source-editor').fill('# 源码标题\n\n## 第二节\n\n正文 **加粗** 与 [链接](https://example.com)\n\n- [ ] 待办\n- [x] 完成\n');
  await sleep(200);
  const st2 = await state();
  eq(st2.isDirty, true, 'editing source marks dirty');
  eq(st2.headings.length, 2, 'source headings extracted');
  eq(await page.locator('.outline__link', { hasText: '源码标题' }).count(), 0, 'editing with the outline closed defers new rows');
  check(/^字数 \d+ · 字符 \d+$/.test(await page.locator('#word-stats').textContent() ?? ''), 'source stats update live');
  await press('ControlOrMeta+Shift+L');
  await sleep(320);
  eq(await page.locator('#outline').getAttribute('aria-hidden'), 'false', 'Ctrl+Shift+L opens outline in source mode');
  eq(await page.locator('.outline__link').count(), 2, 'opening the outline renders the latest source headings');
  await page.screenshot({ path: path.join(shots, '16-source-outline-1180.png') });
  await press('ControlOrMeta+Shift+L');
  await sleep(280);

  // Source-mode formatting shortcut must not mutate source text.
  const before = await page.locator('#source-editor').inputValue();
  await press('ControlOrMeta+b');
  await sleep(50);
  eq(await page.locator('#source-editor').inputValue(), before, 'Ctrl+B does not change source text');

  // Toggle back: content parses to rich nodes.
  await press('ControlOrMeta+/');
  await sleep(250);
  eq((await state()).mode, 'wysiwyg', 'Ctrl+/ returns to WYSIWYG');
  eq(await page.locator('#editor-mount').isVisible(), true, 'rich editor visible again');
  check((await page.locator('.tiptap h1').textContent()) === '源码标题', 'source heading restored as H1');
  check((await page.locator('.tiptap strong').textContent()) === '加粗', 'bold mark restored');
  check((await page.locator('.tiptap a[href="https://example.com"]').count()) === 1, 'link restored');
  eq(await page.locator('.tiptap [data-type="taskList"] li').count(), 2, 'task items restored');
  const afterRich = await state();
  eq(afterRich.stats.words, st2.stats.words, 'word count remains consistent after toggling back');
  eq(afterRich.stats.chars, st2.stats.chars, 'char count remains consistent after toggling back');

  // Whitespace-only source exits to a clean empty document.
  await press('ControlOrMeta+/');
  await sleep(100);
  await page.locator('#source-editor').fill('   \n\n\t\n');
  await sleep(80);
  await press('ControlOrMeta+/');
  await sleep(200);
  eq((await state()).mode, 'wysiwyg', 'exit whitespace-only source');
  const docEmpty = await page.evaluate(() => { const j = window.__lqTest.editor.getJSON(); return j.content?.length === 1 && j.content[0].type === 'paragraph' && !(j.content[0].content?.length); });
  check(docEmpty, 'whitespace-only source becomes an empty document');
  eq((await state()).stats.words, 0, 'empty doc has zero words');
  eq((await state()).isDirty, false, 'returning to baseline empty doc is clean');
  await insert('仍然可以继续输入');
  await sleep(80);
  check((await markdown()).includes('仍然可以继续输入'), 'can continue typing after whitespace-only source round trip');
});
