import {
  check, editKeys, eq, insert, page, press, resetClean, resetFreshWelcome, section, sleep,
} from './harness.ts';

await section('outline-composited-animation', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });
  await resetFreshWelcome();
  const unique = (values: number[]) => [...new Set(values.map(value => Math.round(value * 100) / 100))];

  const transitions = await page.evaluate(() => {
    const outer = window.__lqTest.element('#outline');
    const inner = window.__lqTest.element('.outline__inner', outer);
    const co = getComputedStyle(outer);
    const ci = getComputedStyle(inner);
    return { outerProperty: co.transitionProperty, outerDuration: co.transitionDuration, innerProperty: ci.transitionProperty, innerDuration: ci.transitionDuration };
  });
  eq(transitions.innerProperty, 'transform', 'outline slide transitions only the composited transform');
  eq(transitions.innerDuration, '0.18s', 'outline slide keeps the 180ms duration');
  check(transitions.outerDuration.split(',').every(value => Number.parseFloat(value) === 0), 'outline box animates no layout property (transition-duration 0s)', JSON.stringify(transitions));

  type OutlineFrame = { t: number; cls: string; w: number; bw: number; innerX: number; paneX: number };
  const openFrames = await page.evaluate(async () => {
    const outer = window.__lqTest.element('#outline');
    const inner = window.__lqTest.element('.outline__inner', outer);
    const pane = window.__lqTest.element('#editor-pane');
    const frames: Array<OutlineFrame & { paneW: number }> = [];
    window.__lqTest.element('#outline-toggle').click();
    const start = performance.now();
    await new Promise<void>(resolve => {
      const tick = () => {
        const co = getComputedStyle(outer);
        const matrix = new DOMMatrixReadOnly(getComputedStyle(inner).transform);
        frames.push({ t: performance.now() - start, cls: outer.className, w: outer.getBoundingClientRect().width, bw: Number.parseFloat(co.borderRightWidth), innerX: matrix.m41, paneX: pane.getBoundingClientRect().x, paneW: pane.getBoundingClientRect().width });
        if (performance.now() - start < 360) requestAnimationFrame(tick); else resolve(undefined);
      };
      requestAnimationFrame(tick);
    });
    return frames;
  });
  const openWidths = unique(openFrames.map(frame => frame.w));
  const openPaneX = unique(openFrames.map(frame => frame.paneX));
  const openInner = openFrames.map(frame => frame.innerX);
  check(openWidths.length === 1 && Math.abs(openWidths[0] - 268) < 0.5, 'outline opening: width jumps once to 268px and stays (no per-frame layout)', JSON.stringify(openWidths));
  check(openPaneX.length === 1 && Math.abs(openPaneX[0] - 268) < 0.5, 'outline opening: editor pane shifts once and stays put during the slide', JSON.stringify(openPaneX));
  check(openFrames.every(frame => Math.abs(frame.bw - 1) < 0.01), 'outline opening: border-right-width is static at 1px', JSON.stringify(unique(openFrames.map(frame => frame.bw))));
  check(unique(openInner).length >= 4 && Math.min(...openInner) <= -150 && Math.max(...openInner) === 0, 'outline opening: inner panel is composited from translateX(-100%) to 0 over multiple frames', JSON.stringify({ frames: openInner.length, distinct: unique(openInner).length, min: Math.min(...openInner), max: Math.max(...openInner) }));
  const openSettled = await page.evaluate(() => {
    const outer = window.__lqTest.element('#outline');
    return { cls: outer.className, aria: outer.getAttribute('aria-hidden'), inert: outer.hasAttribute('inert'), innerX: new DOMMatrixReadOnly(getComputedStyle(window.__lqTest.element('.outline__inner', outer)).transform).m41, paneX: window.__lqTest.element('#editor-pane').getBoundingClientRect().x };
  });
  check(openSettled.cls === 'outline is-open' && openSettled.aria === 'false' && !openSettled.inert && openSettled.innerX === 0 && Math.abs(openSettled.paneX - 268) < 0.5, 'outline opening settles open, reachable and laid out beside the editor', JSON.stringify(openSettled));

  const closeFrames = await page.evaluate(async () => {
    const outer = window.__lqTest.element('#outline');
    const inner = window.__lqTest.element('.outline__inner', outer);
    const pane = window.__lqTest.element('#editor-pane');
    const frames: Array<OutlineFrame & { aria: string | null; inert: boolean }> = [];
    window.__lqTest.element('#outline-toggle').click();
    const start = performance.now();
    await new Promise<void>(resolve => {
      const tick = () => {
        const co = getComputedStyle(outer);
        const matrix = new DOMMatrixReadOnly(getComputedStyle(inner).transform);
        frames.push({ t: performance.now() - start, cls: outer.className, w: outer.getBoundingClientRect().width, bw: Number.parseFloat(co.borderRightWidth), innerX: matrix.m41, paneX: pane.getBoundingClientRect().x, aria: outer.getAttribute('aria-hidden'), inert: outer.hasAttribute('inert') });
        if (performance.now() - start < 400) requestAnimationFrame(tick); else resolve(undefined);
      };
      requestAnimationFrame(tick);
    });
    return frames;
  });
  const closing = closeFrames.filter(frame => frame.cls.includes('is-closing'));
  check(closing.length >= 5, 'outline closing keeps .is-closing for a multi-frame slide', `frames=${closing.length}`);
  check(closing.every(frame => Math.abs(frame.w - 268) < 0.5) && closing.every(frame => Math.abs(frame.paneX - 268) < 0.5), 'outline closing: open width and editor position stay constant while sliding out', JSON.stringify({ widths: unique(closing.map(frame => frame.w)), paneX: unique(closing.map(frame => frame.paneX)) }));
  check(closing.every(frame => Math.abs(frame.bw - 1) < 0.01), 'outline closing: border-right-width stays 1px during the slide', JSON.stringify(unique(closing.map(frame => frame.bw))));
  const closingInner = closing.map(frame => frame.innerX);
  check(unique(closingInner).length >= 4 && Math.max(...closingInner) >= -40 && Math.min(...closingInner) <= -250, 'outline closing: inner panel glides 0 -> -100% with transform frames', JSON.stringify({ frames: closingInner.length, distinct: unique(closingInner).length, max: Math.max(...closingInner), min: Math.min(...closingInner) }));
  check(closing.every(frame => frame.aria === 'true' && frame.inert) && !closeFrames[closeFrames.length - 1].cls.includes('is-closing') && !closeFrames[closeFrames.length - 1].cls.includes('is-open') && closeFrames[closeFrames.length - 1].w === 0 && closeFrames[closeFrames.length - 1].paneX === 0, 'outline closing: inert/aria-hidden apply immediately, then the box collapses once after the slide', JSON.stringify({ last: closeFrames[closeFrames.length - 1], widths: unique(closeFrames.map(frame => frame.w)), paneX: unique(closeFrames.map(frame => frame.paneX)) }));

  // Reopening mid-slide reverses from the live transform without a width jump.
  await page.locator('#outline-toggle').click();
  await sleep(300);
  const rapid = await page.evaluate(async () => {
    const outer = window.__lqTest.element('#outline');
    const inner = window.__lqTest.element('.outline__inner', outer);
    const frames: Array<{ w: number; x: number; cls: string }> = [];
    window.__lqTest.element('#outline-toggle').click();
    await new Promise(resolve => setTimeout(resolve, 70));
    const reverseX = new DOMMatrixReadOnly(getComputedStyle(inner).transform).m41;
    window.__lqTest.element('#outline-toggle').click();
    const start = performance.now();
    await new Promise<void>(resolve => {
      const tick = () => {
        const matrix = new DOMMatrixReadOnly(getComputedStyle(inner).transform);
        frames.push({ w: outer.getBoundingClientRect().width, x: matrix.m41, cls: outer.className });
        if (performance.now() - start < 320) requestAnimationFrame(tick); else resolve(undefined);
      };
      requestAnimationFrame(tick);
    });
    return { reverseX, frames, cls: outer.className, w: outer.getBoundingClientRect().width, aria: outer.getAttribute('aria-hidden'), inert: outer.hasAttribute('inert'), finalX: new DOMMatrixReadOnly(getComputedStyle(inner).transform).m41 };
  });
  check(rapid.reverseX < -20 && rapid.reverseX > -268, 'rapid reopen catches the outline mid-slide', String(rapid.reverseX));
  check(rapid.frames.every(frame => Math.abs(frame.w - 268) < 0.5) && rapid.finalX === 0 && rapid.cls === 'outline is-open' && rapid.aria === 'false' && !rapid.inert, 'rapid reopen keeps the 268px box and finishes at translateX(0) without flicker', JSON.stringify({ widths: unique(rapid.frames.map(frame => frame.w)), xs: unique(rapid.frames.map(frame => Math.round(frame.x))), finalX: rapid.finalX, cls: rapid.cls }));

  // Reduced motion: opening and closing settle synchronously with no slide.
  await page.locator('#outline-toggle').click();
  await sleep(320);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await sleep(80);
  const reduced = await page.evaluate(async () => {
    const outer = window.__lqTest.element('#outline');
    const inner = window.__lqTest.element('.outline__inner', outer);
    const read = () => ({ cls: outer.className, w: outer.getBoundingClientRect().width, x: new DOMMatrixReadOnly(getComputedStyle(inner).transform).m41, aria: outer.getAttribute('aria-hidden'), inert: outer.hasAttribute('inert') });
    window.__lqTest.element('#outline-toggle').click();
    const openNow = read();
    await new Promise(resolve => setTimeout(resolve, 70));
    const openLater = read();
    window.__lqTest.element('#outline-toggle').click();
    const closeNow = read();
    await new Promise(resolve => setTimeout(resolve, 70));
    const closeLater = read();
    return { openNow, openLater, closeNow, closeLater };
  });
  check(reduced.openNow.cls === 'outline is-open' && Math.abs(reduced.openNow.w - 268) < 0.5 && reduced.openNow.x === 0 && reduced.openNow.aria === 'false' && !reduced.openNow.inert, 'reduced motion: opening lands open at once without an animated slide', JSON.stringify(reduced.openNow));
  check(reduced.closeNow.w === 0 && !reduced.closeNow.cls.includes('is-closing') && !reduced.closeNow.cls.includes('is-open') && reduced.closeNow.aria === 'true' && reduced.closeNow.inert && reduced.closeLater.w === 0 && reduced.closeLater.cls === 'outline', 'reduced motion: closing collapses immediately and stays inert/aria-hidden', JSON.stringify(reduced));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await sleep(80);

  // Narrow overlay layout: the outline floats above a full-width editor, the
  // slide is still transform-only, clicks still jump to headings, and closing
  // removes it from the viewport after the slide.
  await page.setViewportSize({ width: 390, height: 800 });
  await sleep(250);
  await resetFreshWelcome();
  await page.locator('#outline-toggle').click();
  await sleep(320);
  const narrowOpen = await page.evaluate(() => {
    const outer = window.__lqTest.element('#outline');
    const inner = window.__lqTest.element('.outline__inner', outer);
    const pane = window.__lqTest.element('#editor-pane');
    const ob = outer.getBoundingClientRect();
    const pb = pane.getBoundingClientRect();
    const ib = inner.getBoundingClientRect();
    return { cls: outer.className, outline: { x: ob.x, w: ob.width }, inner: { x: ib.x, w: ib.width }, pane: { x: pb.x, w: pb.width }, links: document.querySelectorAll('.outline__link').length, aria: outer.getAttribute('aria-hidden'), inert: outer.hasAttribute('inert') };
  });
  check(narrowOpen.cls === 'outline is-open' && narrowOpen.aria === 'false' && !narrowOpen.inert && Math.abs(narrowOpen.outline.x) < 0.5 && Math.abs(narrowOpen.outline.w - 268) < 0.5 && Math.abs(narrowOpen.inner.x) < 0.5 && Math.abs(narrowOpen.pane.x) < 0.5 && Math.abs(narrowOpen.pane.w - 390) < 0.6 && narrowOpen.links === 5, 'narrow outline opens as a 268px overlay above the full-width editor without hiding entries', JSON.stringify(narrowOpen));
  await page.locator('.outline__link', { hasText: '为代码而生' }).click();
  await sleep(850);
  eq(await page.locator('.outline__link.is-active').textContent(), '为代码而生', 'narrow outline click still sets the active heading');
  const narrowSel = await page.evaluate(() => { const e = window.__lqTest.editor; const { $from } = e.state.selection; return { type: $from.parent.type.name, text: $from.parent.textContent, scrollTop: window.__lqTest.element('#editor-pane').scrollTop }; });
  check(narrowSel.type === 'heading' && narrowSel.text === '为代码而生' && narrowSel.scrollTop > 100, 'narrow outline click still moves the caret and scrolls the editor to the heading', JSON.stringify(narrowSel));
  eq(await page.locator('#outline').getAttribute('aria-hidden'), 'true', 'the narrow overlay closes to expose the destination');
  await page.locator('#outline-toggle').click();
  await sleep(300);
  await page.locator('#outline-close').click();
  await sleep(80);
  const narrowClosing = await page.evaluate(() => { const outer = window.__lqTest.element('#outline'); const pane = window.__lqTest.element('#editor-pane').getBoundingClientRect(); return { cls: outer.className, w: outer.getBoundingClientRect().width, paneX: pane.x, paneW: pane.width, aria: outer.getAttribute('aria-hidden'), inert: outer.hasAttribute('inert') }; });
  check(narrowClosing.cls.includes('is-closing') && Math.abs(narrowClosing.w - 268) < 0.5 && Math.abs(narrowClosing.paneX) < 0.5 && narrowClosing.aria === 'true' && narrowClosing.inert, 'narrow outline keeps its overlay box while sliding out and is inert immediately', JSON.stringify(narrowClosing));
  await sleep(320);
  const narrowClosed = await page.evaluate(() => { const outer = window.__lqTest.element('#outline'); const pane = window.__lqTest.element('#editor-pane').getBoundingClientRect(); const ob = outer.getBoundingClientRect(); return { cls: outer.className, w: ob.width, right: ob.right, paneX: pane.x, paneW: pane.width, aria: outer.getAttribute('aria-hidden'), inert: outer.hasAttribute('inert') }; });
  check(narrowClosed.cls === 'outline' && narrowClosed.w === 0 && narrowClosed.right <= 0.5 && narrowClosed.aria === 'true' && narrowClosed.inert && Math.abs(narrowClosed.paneX) < 0.5 && Math.abs(narrowClosed.paneW - 390) < 0.6, 'narrow outline collapses out of view and leaves the full-width editor untouched', JSON.stringify(narrowClosed));
  await page.setViewportSize({ width: 1180, height: 800 });
  await sleep(220);
});

// Empty and short WYSIWYG documents fill the pane through flex growth. The old
// 55vh tiptap minimum + 35vh bottom padding produced a phantom scroll range.
await section('empty-editor-scroll', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });
  await resetClean();
  await sleep(180);
  const readLayout = () => page.evaluate(() => {
    const pane = window.__lqTest.element('#editor-pane');
    const column = window.__lqTest.element('.editor-column');
    const tip = window.__lqTest.element('.tiptap');
    const pr = pane.getBoundingClientRect();
    const tr = tip.getBoundingClientRect();
    const cs = getComputedStyle(column);
    return {
      mode: document.querySelector<HTMLElement>('#app-shell')?.dataset.mode,
      markdown: window.__lqTest.api.getMarkdown(),
      tipHtml: tip.innerHTML,
      pane: { top: pr.top, bottom: pr.bottom, clientH: pane.clientHeight, scrollH: pane.scrollHeight, maxScroll: pane.scrollHeight - pane.clientHeight, scrollTop: pane.scrollTop },
      column: { h: column.getBoundingClientRect().height, padTop: parseFloat(cs.paddingTop), padBottom: parseFloat(cs.paddingBottom) },
      tip: { top: tr.top, bottom: tr.bottom, h: tr.height },
    };
  });

  for (const height of [800, 600, 720, 900, 1200, 1440]) {
    await page.setViewportSize({ width: 1180, height: height });
    await sleep(140);
    const m = await readLayout();
    const padBottom = height * 0.35;
    const filledH = m.pane.clientH - m.column.padTop - padBottom;
    check(m.mode === 'wysiwyg' && m.markdown === '' && m.tipHtml.includes('is-editor-empty'), `@${height}: clean WYSIWYG document is empty with its placeholder`, JSON.stringify({ mode: m.mode, markdown: m.markdown }));
    check(m.pane.scrollH === m.pane.clientH && m.pane.maxScroll === 0, `@${height}: empty WYSIWYG document has no vertical scroll range (${m.pane.scrollH}/${m.pane.clientH})`, JSON.stringify(m));
    check(Math.abs(m.tip.h - filledH) <= 0.75 && Math.abs(m.tip.top - (m.pane.top + m.column.padTop)) <= 0.75 && Math.abs(m.tip.bottom - (m.pane.bottom - padBottom)) <= 0.75, `@${height}: editor surface flex-fills between top padding and overscroll space (${m.tip.h} vs ${filledH})`, JSON.stringify(m));
  }

  await page.setViewportSize({ width: 1180, height: 800 });
  await sleep(140);
  // The grown blank area below the placeholder is still part of the editable surface.
  const hit = await page.evaluate(() => {
    const tip = window.__lqTest.element('.tiptap');
    const r = tip.getBoundingClientRect();
    const el = document.elementFromPoint(r.left + 40, r.bottom - 24);
    return { inside: Boolean(el && (el === tip || tip.contains(el))), h: r.height };
  });
  check(hit.inside && hit.h > 300, 'the flex-grown blank area below the placeholder remains clickable editor surface', JSON.stringify(hit));

  await page.locator('.tiptap').click();
  await insert('你好');
  await sleep(260);
  const shortText = await readLayout();
  check(shortText.markdown.includes('你好') && shortText.pane.scrollH === shortText.pane.clientH && shortText.pane.maxScroll === 0, 'a short single-line WYSIWYG document also has no phantom vertical scrollbar', JSON.stringify(shortText));

  // The reported sequence: fill many paragraphs, scroll down, select all and
  // delete. The scroll range must collapse back to zero with the empty doc.
  await resetClean();
  await sleep(160);
  await page.locator('.tiptap').click();
  for (let i = 0; i < 36; i += 1) {
    await insert(`第 ${i + 1} 段：这是一段用来撑开页面并验证删除后滚动范围是否复位的正文。`);
    await press('Enter');
  }
  await sleep(420);
  const filled = await readLayout();
  check(filled.pane.scrollH > filled.pane.clientH + 500 && filled.pane.scrollTop > 0, 'typing a long document grows the pane and keeps the caret scrolled into view', JSON.stringify(filled.pane));
  await page.evaluate(() => { window.__lqTest.element('#editor-pane').scrollTop = 1e6; });
  await sleep(220);
  const filledBottom = await readLayout();
  check(filledBottom.pane.scrollTop > 100 && Math.abs(filledBottom.pane.scrollTop - filledBottom.pane.maxScroll) <= 1, 'a long typed document can scroll to its end', JSON.stringify(filledBottom.pane));
  await press(editKeys.selectAll);
  await press('Backspace');
  await sleep(650);
  const emptied = await readLayout();
  const expectedFilledH = emptied.pane.clientH - emptied.column.padTop - 800 * 0.35;
  check(emptied.markdown === '' && emptied.tipHtml.includes('is-editor-empty'), 'select-all + Backspace returns the document to the empty placeholder', JSON.stringify({ md: emptied.markdown, html: emptied.tipHtml }));
  check(emptied.pane.scrollH === emptied.pane.clientH && emptied.pane.maxScroll === 0 && emptied.pane.scrollTop === 0, 'after deleting all content the vertical scroll range collapses to zero (no lingering scrollbar)', JSON.stringify(emptied.pane));
  check(Math.abs(emptied.tip.h - expectedFilledH) <= 0.75 && Math.abs(emptied.column.h - emptied.pane.clientH) <= 0.75, 'after deleting all content the column and editor surface shrink back to the viewport height', JSON.stringify({ tip: emptied.tip, column: emptied.column, pane: emptied.pane }));

  // Long documents still overflow and keep their 35vh overscroll breathing room.
  await page.setViewportSize({ width: 1180, height: 800 });
  await resetFreshWelcome();
  await sleep(160);
  const long = await readLayout();
  check(long.mode === 'wysiwyg' && long.pane.scrollH > long.pane.clientH + 100 && long.pane.maxScroll > 100, 'long WYSIWYG documents still scroll normally', JSON.stringify(long));
  await page.evaluate(() => { window.__lqTest.element('#editor-pane').scrollTop = 1e6; });
  await sleep(180);
  const bottom = await readLayout();
  check(bottom.pane.scrollTop > 100 && Math.abs(bottom.pane.scrollTop - bottom.pane.maxScroll) <= 1 && Math.abs(bottom.tip.bottom - (bottom.pane.bottom - bottom.column.padBottom)) <= 1, 'the final block can still scroll up through the 35vh overscroll space', JSON.stringify(bottom));
  await page.evaluate(() => { window.__lqTest.element('#editor-pane').scrollTop = 0; });
  await page.setViewportSize({ width: 1180, height: 800 });
  await sleep(140);
});
