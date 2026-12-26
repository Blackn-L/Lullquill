import path from 'node:path';
import {
  check, eq, insert, markdown, page, press, resetClean, section, shots, sleep, state, type,
} from './harness.ts';
import { findUi } from './find-ui.ts';

await section('find-replace-table-tools', async () => {
  await page.setViewportSize({ width: 840, height: 600 });
  await resetClean();
  await page.evaluate(() => {
    const { editor } = window.__lqTest;
    const table = '| header | B | C |\n| --- | --- | --- |\n' + '| row | 2 | 3 |\n'.repeat(24);
    editor.commands.setContent(table, { contentType: 'markdown' });
  });
  await page.locator('.tiptap th').first().click();
  const trigger = page.locator('#table-tools-trigger');
  const menu = page.locator('#table-tools-menu');
  await trigger.waitFor({ state: 'visible' });
  const initialTop = await trigger.evaluate(el => el.getBoundingClientRect().top);

  await press('Shift+F10');
  await menu.waitFor({ state: 'visible' });
  await press('Control+h');
  await page.locator('#find-query').fill('header');
  await page.locator('#replace-query').fill('updated');
  await sleep(200);
  check(await menu.isHidden() && await page.locator('#replace-query:focus').count() === 1, 'opening replace dismisses the menu and accepts keyboard input');
  await trigger.click();
  await menu.waitFor({ state: 'visible' });
  const target = await page.evaluate(() => {
    const { rect } = window.__lqTest;
    const button = rect('[data-find-action="replace-one"]');
    const x = button.l + button.w / 2;
    const y = button.t + button.h / 2;
    const hit = document.elementFromPoint(x, y)?.closest('button');
    return {
      x, y, action: hit?.dataset.findAction, trigger: rect('#table-tools-trigger'), menu: rect('#table-tools-menu'),
      bar: rect('#find-bar'), pane: rect('#editor-pane'),
    };
  });
  check(target.trigger.t >= target.bar.b && target.menu.t >= target.bar.b && target.menu.b <= target.pane.b,
    'table button and menu stay inside the pane below the docked find bar', JSON.stringify(target));
  eq(target.action, 'replace-one', 'a click on Replace reaches the intended button');
  await page.mouse.click(target.x, target.y);
  await sleep(140);
  eq(await menu.isHidden(), true, 'clicking Replace dismisses the table menu');
  eq(await page.locator('.tiptap tr').count(), 25, 'replacing a heading preserves every table row');
  eq(await page.locator('.tiptap th').first().textContent(), 'updated', 'Replace edits the first cell');
  eq(await page.evaluate(() => window.__lqTest.active.id), 'replace-query', 'the replacement field keeps focus after the click');
  await press('Escape');
  await sleep(120);
  eq(await trigger.evaluate(el => el.getBoundingClientRect().top), initialTop, 'closing find restores the table button position');
});

await section('find-replace-rich-scroll', async () => {
  await page.setViewportSize({ width: 760, height: 600 });
  await resetClean();
  await page.evaluate(() => {
    const { editor } = window.__lqTest;
    const text = '沿岸向南。\n\n'.repeat(60);
    editor.commands.setContent(text + '远处的灯塔。\n\n灯塔旁的港口。\n\n' + text, { contentType: 'markdown' });
    editor.commands.setTextSelection(1);
  });
  await press('ControlOrMeta+f');
  await page.locator('#find-query').fill('灯塔');
  const hit = page.locator('.find-match--active');
  const position = await hit.evaluate(el => {
    const pane = window.__lqTest.element('#editor-pane');
    return {
      top: el.getBoundingClientRect().top - pane.getBoundingClientRect().top,
      height: pane.clientHeight,
      scroll: pane.scrollTop,
    };
  });
  check(Math.abs(position.top - position.height * 0.3) <= 2, 'a distant rich match leaves context above and below', JSON.stringify(position));
  await press('Enter');
  eq(await page.locator('#editor-pane').evaluate(pane => pane.scrollTop), position.scroll, 'a nearby visible rich match keeps its position');
  await press('Escape');
});

await section('find-replace-source-soft-wrap-scroll', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });
  await resetClean();
  await sleep(220);
  await page.locator('.tiptap').click();
  await sleep(70);
  await press('ControlOrMeta+/');
  await sleep(220);
  const words = (from: number, count: number) => Array.from({ length: count }, (_, i) => `w${from + i}`).join(' ');
  // ONE logical line (no hard newlines). Everything below is soft-wrapped.
  const longLine = [
    'needle start',
    words(0, 900),
    'needle nearONE',
    'needle nearTWO',
    words(900, 300),
    'tail words needle veryDeep',
    words(1200, 1700),
    'final words needle last needle end',
  ].join(' ');
  check(!longLine.includes('\n'), 'soft-wrap fixture is a single logical line with no hard newlines');
  await page.locator('#source-editor').fill(longLine);
  await sleep(260);
  await page.evaluate(() => {
    const ta = window.__lqTest.source;
    ta.setSelectionRange(0, 0);
    ta.scrollTop = 0;
  });
  await sleep(100);

  const layout = () => page.evaluate(() => {
    const ta = window.__lqTest.source;
    const taRect = ta.getBoundingClientRect();
    const active = document.querySelector('.find-source-overlay .find-source-match--active');
    let top = null;
    let bottom = null;
    if (active) {
      const rects = Array.from(active.getClientRects()).filter(r => r.width > 0 || r.height > 0);
      if (rects.length) {
        top = Math.min(...rects.map(r => r.top));
        bottom = Math.max(...rects.map(r => r.bottom));
      } else {
        const r = active.getBoundingClientRect();
        top = r.top;
        bottom = r.bottom;
      }
    }
    return {
      count: document.getElementById('find-count')?.textContent ?? null,
      activeText: active?.textContent ?? null,
      scrollTop: ta.scrollTop,
      maxScrollTop: Math.max(0, ta.scrollHeight - ta.clientHeight),
      scrollHeight: ta.scrollHeight,
      clientHeight: ta.clientHeight,
      newlines: ta.value.split('\n').length - 1,
      viewTop: top === null ? null : top - taRect.top,
      viewBottom: bottom === null ? null : bottom - taRect.top,
      visible: top !== null && bottom !== null && top - taRect.top >= -0.5 && bottom - taRect.top <= ta.clientHeight + 0.5,
      selectionStart: ta.selectionStart,
      selectionEnd: ta.selectionEnd,
      activeId: document.activeElement?.id ?? null,
    };
  });

  await press('ControlOrMeta+f');
  await sleep(100);
  await type('needle');
  await sleep(160);
  let view = await layout();
  check(view.newlines === 0 && view.clientHeight > 0, 'source textarea renders only soft-wrapped visual lines', JSON.stringify({ newlines: view.newlines, h: view.clientHeight, scrollHeight: view.scrollHeight }));
  check(view.count === '1/6' && view.activeText === 'needle', 'long soft-wrapped line finds all six matches with first active', `${view.count} ${view.activeText}`);
  check(view.scrollTop === 0 && view.visible, 'first match at the top is already visible; no initial scroll', JSON.stringify(view));

  // Forward to a match on a far-away soft-wrapped visual line.
  await press('Enter');
  await sleep(160);
  const far = await layout();
  const targetBand = far.clientHeight * 0.3;
  check(far.count === '2/6' && far.activeText === 'needle', 'Enter advances to the far match on the wrapped line', `${far.count} ${far.activeText}`);
  check(far.scrollTop > 300, 'document scrollTop moves to reveal a far soft-wrapped match (not stuck at 0)', JSON.stringify({ scrollTop: far.scrollTop, max: far.maxScrollTop }));
  check(far.visible && far.viewTop !== null && Math.abs(far.viewTop - targetBand) <= 8, 'far active match is scrolled into the comfortable band and visible in the textarea viewport', JSON.stringify({ viewTop: far.viewTop, viewBottom: far.viewBottom, band: targetBand, h: far.clientHeight }));
  check(far.activeId === 'find-query', 'focus stays in the find bar while the textarea scrolls', JSON.stringify({ activeId: far.activeId, selection: [far.selectionStart, far.selectionEnd] }));

  // Next match is already visible in this viewport: must NOT jump.
  await press('Enter');
  await sleep(160);
  const nearVisible = await layout();
  check(nearVisible.count === '3/6' && nearVisible.visible, 'next nearby match is visible', JSON.stringify(nearVisible));
  eq(nearVisible.scrollTop, far.scrollTop, 'already-visible next match does not move scrollTop');
  await press('Shift+Enter');
  await sleep(160);
  const backNear = await layout();
  check(backNear.count === '2/6' && backNear.visible, 'Shift+Enter back to the previous visible match');
  eq(backNear.scrollTop, far.scrollTop, 'already-visible previous match does not move scrollTop either');

  // Back above the viewport: scrolls up, clamped at the top boundary.
  await press('Shift+Enter');
  await sleep(160);
  const top = await layout();
  check(top.count === '1/6' && top.visible, 'Shift+Enter back to the first match makes it visible again', JSON.stringify(top));
  eq(top.scrollTop, 0, 'scrolling up to the first match clamps cleanly at scrollTop 0');

  // Backward wrap from first to last: reveal a match near the bottom boundary.
  await press('Shift+Enter');
  await sleep(180);
  const wrappedLast = await layout();
  check(wrappedLast.count === '6/6' && wrappedLast.activeText === 'needle', 'Shift+Enter wraps backwards from first to the last soft-wrapped match', `${wrappedLast.count} ${wrappedLast.activeText}`);
  check(wrappedLast.scrollTop > far.scrollTop, 'backward wrap scrolls down to the bottom-region match', JSON.stringify({ scrollTop: wrappedLast.scrollTop, far: far.scrollTop, max: wrappedLast.maxScrollTop }));
  check(wrappedLast.scrollTop <= wrappedLast.maxScrollTop && wrappedLast.visible, 'bottom-boundary scroll is clamped and the last match remains visible', JSON.stringify({ scrollTop: wrappedLast.scrollTop, max: wrappedLast.maxScrollTop, viewTop: wrappedLast.viewTop, viewBottom: wrappedLast.viewBottom, h: wrappedLast.clientHeight }));

  // Forward wrap from last back to first scrolls up again.
  await press('Enter');
  await sleep(170);
  const wrappedFirst = await layout();
  check(wrappedFirst.count === '1/6' && wrappedFirst.visible && wrappedFirst.scrollTop === 0, 'Enter wraps forward from last back to the first match and scrolls to top', JSON.stringify(wrappedFirst));
  await page.screenshot({ path: path.join(shots, '135-find-source-soft-wrap-scroll.png') });
  await press('Escape');
  await sleep(90);
});

await section('find-replace-source-pane-bounds', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });
  await resetClean();
  await page.locator('#source-toggle').click();
  await page.locator('#source-editor').fill('# 标题\n\nhello\nhello\nhello\nhello\nhello\n');
  await page.locator('#source-editor').evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 0));
  await press('Control+h');
  await page.locator('#find-query').fill('hello');
  await page.waitForSelector('.find-source-match--active');
  await page.locator('#outline-toggle').click();
  await sleep(300);
  const aligned = await page.evaluate(() => {
    const { rect } = window.__lqTest;
    return Math.abs(rect('.find-source-overlay').l - rect('#source-editor').l) <= 1;
  });
  check(aligned, 'source highlights follow the centred textarea when the outline shifts it');

  await page.setViewportSize({ width: 380, height: 260 });
  await sleep(320);
  eq(await page.locator('#outline').getAttribute('aria-hidden'), 'true', 'narrowing a search hides the overlapping outline');
  await page.locator('#find-query').focus();
  for (let i = 0; i < 5; i += 1) {
    await press('Enter');
    await page.waitForFunction(() => {
      const { rect } = window.__lqTest;
      const pane = rect('#editor-pane');
      const active = rect('.find-source-match--active');
      return active.t >= pane.t - 1 && active.b <= pane.b + 1;
    });
    eq(await page.locator('#find-count').textContent(), `${(i + 1) % 5 + 1}/5`, 'compact source match is visible and advances');
  }
  await press('Escape');
  await page.setViewportSize({ width: 1180, height: 800 });
});

await section('find-replace-shortcuts', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('Alpha paragraph stays plain');
  await sleep(110);
  await press('ControlOrMeta+f');
  await sleep(90);
  await type('Alpha');
  await sleep(80);
  let ui = await findUi();
  check(ui.activeId === 'find-query' && ui.count === '1/1', 'find bar owns focus before shortcut isolation checks', JSON.stringify(ui));
  const docBefore = await markdown();
  const revBefore = (await state()).revision;

  // Ctrl+Shift+Q used to pass through to app.ts Shift+Q → toggleBlockquote.
  await press('ControlOrMeta+Shift+q');
  await sleep(150);
  ui = await findUi();
  check(ui.activeId === 'find-query' && ui.query === 'Alpha' && ui.activeInBar, 'Ctrl+Shift+Q inside find bar neither leaks to app nor steals focus', JSON.stringify(ui));
  eq(await markdown(), docBefore, 'Ctrl+Shift+Q does not toggle a blockquote or edit the document');
  eq(await page.locator('.tiptap blockquote').count(), 0, 'no blockquote was created by Ctrl+Shift+Q');
  eq((await state()).revision, revBefore, 'Ctrl+Shift+Q does not create an editor revision');

  // Other editor-only Shift variants are equally blocked.
  for (const [chord, selector, label] of [
    ['ControlOrMeta+Shift+k', '.tiptap pre', 'code block'],
    ['ControlOrMeta+Shift+x', '.tiptap ul[data-type="taskList"]', 'task list'],
    ['ControlOrMeta+Shift+i', '.modal-card', 'image modal'],
  ]) {
    await press(chord);
    await sleep(140);
    ui = await findUi();
    check(ui.activeId === 'find-query' && ui.activeInBar, `${chord} inside find bar keeps focus in the query field`, JSON.stringify(ui));
    eq(await markdown(), docBefore, `${chord} does not edit the rich document`);
    eq(await page.locator(selector).count(), 0, `${chord} does not trigger its editor-only ${label} command`);
  }

  // Real app-level binding: Ctrl+Shift+L still toggles the outline.
  await press('ControlOrMeta+Shift+l');
  await sleep(320);
  check((await page.locator('#outline').evaluate(el => el.classList.contains('is-open'))), 'Ctrl+Shift+L still opens the outline while the find bar was focused');
  ui = await findUi();
  check(ui.present && !ui.hidden, 'find bar stays open across the outline shortcut', JSON.stringify(ui));
  await press('ControlOrMeta+Shift+l');
  await sleep(340);
  check(!(await page.locator('#outline').evaluate(el => el.classList.contains('is-open'))), 'Ctrl+Shift+L closes the outline again');
  await press('ControlOrMeta+f');
  await sleep(90);
  eq((await findUi()).activeId, 'find-query', 'Ctrl+F refocuses the still-open find bar after app shortcuts');

  // Ctrl+F / Ctrl+H inside the bar stay owned by the bar; Ctrl+/ toggles mode via app.
  await press('Escape');
  await sleep(90);
  eq((await findUi()).activeInEditor, true, 'Esc restores editor focus after shortcut checks');
});
