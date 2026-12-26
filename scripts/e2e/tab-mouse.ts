import { type WorkspaceState, check, createNativeDesktop, eq, isMac, required, section, url } from './harness.ts';

// D5: an overflowing, scrollbar-less tab strip maps ordinary vertical mouse
// wheels to horizontal scrollLeft. Real Edge wheel input is dispatched over a
// real tab title; modifier chords, native horizontal gestures and a strip that
// does not overflow are left to the browser.
await section('tab-wheel-horizontal-scroll', async () => {
  const mock = await createNativeDesktop();
  try {
    const p = mock.page;
    const dir = 'C:\\qa\\d5-tabs\\';
    const names = Array.from({ length: 22 }, (_, index) => `d5-tab-${String(index + 1).padStart(2, '0')}.md`);
    for (let index = 0; index < names.length; index += 1) {
      mock.setFile(dir + names[index], `# D5 tab ${index + 1}\n\nMarkdown body for the horizontal tab wheel regression.\n`);
    }
    await p.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();

    const readStrip = () => p.evaluate(() => {
      const viewport = window.__lqTest.element('#tab-viewport');
      const vpRect = viewport.getBoundingClientRect();
      const titles = Array.from(viewport.querySelectorAll('.tab-title'));
      const visible = titles.find(title => {
        const rect = title.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        const hit = document.elementFromPoint(x, y);
        return rect.width > 0 && rect.left >= vpRect.left - 0.5 && rect.right <= vpRect.right + 0.5 && Boolean(hit && hit.closest('.tab-item'));
      }) || titles[0];
      const rect = visible ? visible.getBoundingClientRect() : null;
      const x = rect ? rect.left + rect.width / 2 : -1;
      const y = rect ? rect.top + rect.height / 2 : -1;
      const hit = document.elementFromPoint(x, y);
      const tab = visible ? visible.closest('.tab-item') : null;
      return {
        tabs: document.querySelectorAll('.tab-item').length,
        scrollWidth: viewport.scrollWidth,
        clientWidth: viewport.clientWidth,
        scrollLeft: viewport.scrollLeft,
        maxScrollLeft: viewport.scrollWidth - viewport.clientWidth,
        titleX: x,
        titleY: y,
        titleText: visible ? (visible.textContent || '').trim() : null,
        titleTabId: tab ? tab.getAttribute('data-tab-id') : null,
        titleInsideViewport: Boolean(rect && rect.left >= vpRect.left - 0.5 && rect.right <= vpRect.right + 0.5),
        hitIsTab: Boolean(hit && hit.closest('.tab-item')),
        hitTag: hit ? hit.tagName : null,
        hitText: hit ? (hit.textContent || '').trim().slice(0, 30) : null,
      };
    });
    const installWheelProbe = () => p.evaluate(() => {
      const viewport = window.__lqTest.element('#tab-viewport');
      const log: Window['__lqD5WheelLog'] = [];
      window.__lqD5WheelLog = log;
      viewport.addEventListener('wheel', wheel => {
        log.push({
          deltaX: wheel.deltaX,
          deltaY: wheel.deltaY,
          deltaMode: wheel.deltaMode,
          shiftKey: wheel.shiftKey,
          ctrlKey: wheel.ctrlKey,
          metaKey: wheel.metaKey,
          altKey: wheel.altKey,
          prevented: wheel.defaultPrevented,
        });
      });
    });
    const clearWheelLog = () => p.evaluate(() => { window.__lqD5WheelLog.length = 0; });
    const lastWheel = () => p.evaluate(() => {
      const log = window.__lqD5WheelLog || [];
      return log[log.length - 1] ?? null;
    });
    const setScrollLeft = async (value: number) => {
      await p.evaluate(left => { window.__lqTest.element('#tab-viewport').scrollLeft = left; }, value);
      await mock.sleep(70);
    };
    const moveOntoTitle = async () => {
      const strip = await readStrip();
      await p.mouse.move(strip.titleX, strip.titleY);
      await mock.sleep(80);
      return readStrip();
    };
    const wheelAndSettle = async (dx: number, dy: number) => {
      await p.mouse.wheel(dx, dy);
      await mock.sleep(140);
    };

    await installWheelProbe();

    // 1) One welcome tab does not overflow: an ordinary vertical wheel is inert.
    const single = await moveOntoTitle();
    check(single.tabs === 1 && single.scrollWidth <= single.clientWidth, 'D5 non-overflow setup: one welcome tab fits the strip', JSON.stringify(single));
    check(single.titleInsideViewport && single.hitIsTab, 'D5 non-overflow setup: pointer rests on a visible tab title', JSON.stringify(single));
    await clearWheelLog();
    await wheelAndSettle(0, 400);
    const singleAfter = await readStrip();
    const singleEvent = await lastWheel();
    check(singleAfter.scrollLeft === 0, 'D5 non-overflow: vertical wheel leaves scrollLeft at 0', JSON.stringify({ before: single.scrollLeft, after: singleAfter }));
    check(Boolean(singleEvent) && singleEvent.deltaY > 0 && singleEvent.prevented === false, 'D5 non-overflow: vertical wheel is not consumed by the bridge', JSON.stringify(singleEvent));

    // 2) Open 22 real mock Markdown files; with the welcome tab the strip has 23 tabs.
    for (const name of names) {
      await mock.openFileByDialog(dir + name);
    }
    await p.waitForFunction(() => document.querySelectorAll('.tab-item').length === 23, null, { timeout: 5000 });
    const ws = await mock.workspace();
    eq(ws.tabs.length, 23, 'D5 setup: welcome + 22 real files produce 23 tabs');
    check(ws.tabs.filter(tab => tab.path !== null).length === 22, 'D5 setup: all 22 mock Markdown files are open as file-backed tabs', JSON.stringify(ws.tabs.map(tab => tab.path)));

    await setScrollLeft(0);
    let strip = await moveOntoTitle();
    check(strip.scrollWidth > strip.clientWidth && strip.maxScrollLeft > 500, 'D5 setup: 23 tabs truly overflow the 1180px strip', JSON.stringify(strip));
    check(strip.scrollLeft === 0 && strip.titleInsideViewport && strip.hitIsTab, 'D5 setup: pointer is over a visible tab title at scrollLeft 0', JSON.stringify(strip));

    // 3) Real vertical wheel down scrolls right; the next wheel up scrolls back left.
    await clearWheelLog();
    await wheelAndSettle(0, 400);
    const afterDown = await readStrip();
    const downEvent = await lastWheel();
    check(Boolean(downEvent) && downEvent.deltaY > 0 && downEvent.deltaMode === 0 && downEvent.prevented === true, 'D5 overflow: real downward wheel is consumed by the tab strip', JSON.stringify(downEvent));
    check(afterDown.scrollLeft > strip.scrollLeft && afterDown.scrollLeft <= afterDown.maxScrollLeft + 0.5, 'D5 overflow: wheel deltaY > 0 scrolls the strip right', JSON.stringify({ before: strip.scrollLeft, after: afterDown.scrollLeft, event: downEvent, max: afterDown.maxScrollLeft }));

    await clearWheelLog();
    await wheelAndSettle(0, -200);
    const afterUp = await readStrip();
    const upEvent = await lastWheel();
    check(Boolean(upEvent) && upEvent.deltaY < 0 && upEvent.prevented === true, 'D5 overflow: real upward wheel is consumed by the tab strip', JSON.stringify(upEvent));
    check(afterUp.scrollLeft < afterDown.scrollLeft && afterUp.scrollLeft >= 0, 'D5 overflow: negative deltaY scrolls the strip back left', JSON.stringify({ before: afterDown.scrollLeft, after: afterUp.scrollLeft, event: upEvent }));
    check(Number.isFinite(afterUp.scrollLeft) && afterUp.scrollLeft <= afterUp.maxScrollLeft + 0.5, 'D5 overflow: scrollLeft stays finite and within [0, max] after wheel up', JSON.stringify(afterUp));

    // 4) Large positive delta clamps at the right edge; large negative returns to 0.
    await clearWheelLog();
    await wheelAndSettle(0, 5000);
    const atEnd = await readStrip();
    const endEvent = await lastWheel();
    check(atEnd.maxScrollLeft === atEnd.scrollWidth - atEnd.clientWidth && atEnd.maxScrollLeft > 500, 'D5 boundary: maxScrollLeft equals scrollWidth - clientWidth', JSON.stringify(atEnd));
    check(atEnd.scrollLeft > afterUp.scrollLeft && Math.abs(atEnd.scrollLeft - atEnd.maxScrollLeft) <= 1, 'D5 boundary: large wheel down reaches but never passes the rightmost position', JSON.stringify({ before: afterUp.scrollLeft, after: atEnd.scrollLeft, max: atEnd.maxScrollLeft, event: endEvent }));
    check(atEnd.scrollLeft <= atEnd.maxScrollLeft + 0.5 && Boolean(endEvent) && endEvent.prevented === true, 'D5 boundary: clamped scrollLeft stays <= max and the wheel is consumed', JSON.stringify({ scrollLeft: atEnd.scrollLeft, max: atEnd.maxScrollLeft, event: endEvent }));

    await clearWheelLog();
    await wheelAndSettle(0, -5000);
    const backToStart = await readStrip();
    const startEvent = await lastWheel();
    check(Math.abs(backToStart.scrollLeft) <= 1 && backToStart.scrollLeft >= 0, 'D5 boundary: large wheel up returns to the left edge without going negative', JSON.stringify({ scrollLeft: backToStart.scrollLeft, event: startEvent }));

    // 5) Native horizontal wheel/trackpad deltas stay with the browser.
    await setScrollLeft(0);
    strip = await moveOntoTitle();
    await clearWheelLog();
    await p.mouse.wheel(300, 0);
    await mock.sleep(320);
    const nativeHorizontal = await readStrip();
    const horizontalEvent = await lastWheel();
    check(Boolean(horizontalEvent) && horizontalEvent.deltaX > 0 && horizontalEvent.prevented === false, 'D5 native: horizontal wheel delta is not consumed by the bridge', JSON.stringify(horizontalEvent));
    check(nativeHorizontal.scrollLeft > 0 && nativeHorizontal.scrollLeft <= nativeHorizontal.maxScrollLeft + 0.5, 'D5 native: horizontal wheel still scrolls the overflowing strip natively', JSON.stringify({ before: strip.scrollLeft, after: nativeHorizontal.scrollLeft, event: horizontalEvent }));

    // 6) Edge on Windows maps Shift+deltaY to horizontal scrolling. macOS
    // normally maps the axis before dispatch, which Playwright bypasses.
    await setScrollLeft(0);
    strip = await moveOntoTitle();
    await clearWheelLog();
    await p.keyboard.down('Shift');
    if (isMac) {
      await wheelAndSettle(0, 300);
      const vertical = await lastWheel();
      check(vertical?.shiftKey && vertical.deltaY > 0 && !vertical.prevented,
        'D5 Shift+wheel: unconverted vertical input is left to the browser', JSON.stringify(vertical));
      await clearWheelLog();
      await p.mouse.wheel(300, 0);
    } else {
      await p.mouse.wheel(0, 300);
    }
    await p.keyboard.up('Shift');
    await mock.sleep(200);
    const afterShift = await readStrip();
    const shiftEvent = await lastWheel();
    check(Boolean(shiftEvent) && shiftEvent.shiftKey === true && shiftEvent.prevented === false, 'D5 Shift+wheel: the bridge leaves Shift+wheel unconsumed', JSON.stringify(shiftEvent));
    check(Number.isFinite(afterShift.scrollLeft) && afterShift.scrollLeft >= 0 && afterShift.scrollLeft <= afterShift.maxScrollLeft + 0.5, 'D5 Shift+wheel: scrollLeft stays finite and within [0, max]', JSON.stringify({ before: strip.scrollLeft, after: afterShift.scrollLeft, event: shiftEvent }));
    check(afterShift.scrollLeft > strip.scrollLeft, 'D5 Shift+wheel: native horizontal mapping still moves the strip', JSON.stringify({ before: strip.scrollLeft, after: afterShift.scrollLeft, event: shiftEvent }));
  } finally {
    await mock.close();
  }
});

// UX polish U1: middle-clicking a tab closes it exactly like its close button.
// Clean active/inactive tabs close without switching; a dirty tab opens the
// existing save/discard/cancel confirmation and never loses content silently.
// Real Playwright middle-button clicks exercise the native desktop contract.
await section('ux-middle-click-close-native', async () => {
  const mock = await createNativeDesktop();
  try {
    const p = mock.page;
    const dir = 'C:\\notes\\ux1\\';
    const A = dir + 'alpha.md';
    const B = dir + 'beta.md';
    const C = dir + 'gamma.md';
    const SAVED = dir + 'middle-saved.md';
    mock.setFile(A, '# Alpha\n\nalpha body\n');
    mock.setFile(B, '# Beta\n\nbeta body\n');
    mock.setFile(C, '# Gamma\n\ngamma body\n');
    await p.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    await mock.openFileByDialog(A);
    await mock.openFileByDialog(B);
    await mock.openFileByDialog(C);
    let ws = await mock.workspace();
    const idOf = (snapshot: WorkspaceState, filePath: string) => snapshot.tabs.find(tab => tab.path === filePath)?.id;
    const idA = idOf(ws, A);
    const idB = idOf(ws, B);
    const idC = idOf(ws, C);
    check(Boolean(idA && idB && idC), 'U1 setup: three saved files are open as clean tabs', JSON.stringify(ws.tabs.map(tab => ({ id: tab.id, path: tab.path, dirty: tab.isDirty }))));
    eq(ws.activeTabId, idC, 'U1 setup: gamma.md is active');
    const welcomeId = ws.tabs.find(tab => tab.path === null)?.id;
    if (welcomeId) {
      // Remove the first-run placeholder through its ordinary left-click close
      // button, leaving only the three saved file tabs for the checks below.
      await p.locator(`.tab-close[data-tab-id="${welcomeId}"]`).click();
      await mock.sleep(260);
      ws = await mock.workspace();
    }
    eq(ws.tabs.map(tab => tab.path).join(','), [A, B, C].join(','), 'U1 setup: left-click close button removed the placeholder and kept the three file tabs');
    eq(ws.activeTabId, idC, 'U1 setup: active tab is unchanged after closing the background placeholder');

    await p.evaluate(() => {
      const log: Window['__lqMiddleLog'] = [];
      window.__lqMiddleLog = log;
      for (const type of ['mousedown', 'mouseup', 'auxclick', 'click'] as const) {
        window.addEventListener(type, mouse => {
          const target = mouse.target instanceof Element ? mouse.target : null;
          log.push({
            type: mouse.type,
            button: mouse.button,
            prevented: mouse.defaultPrevented,
            target: target?.closest('.tab-close') ? 'close' : target?.closest('.tab-item') ? 'tab' : (target?.tagName ?? ''),
          });
        });
      }
    });
    const clearProbe = () => p.evaluate(() => { window.__lqMiddleLog.length = 0; });
    const readProbe = () => p.evaluate(() => window.__lqMiddleLog.slice());
    const expectMiddlePrevented = async (label: string) => {
      const log = await readProbe();
      const down = log.find(entry => entry.type === 'mousedown' && entry.button === 1);
      const aux = log.find(entry => entry.type === 'auxclick' && entry.button === 1);
      check(Boolean(down && down.prevented === true), `${label}: middle mousedown default is prevented (no autoscroll or focus theft)`, JSON.stringify(log));
      check(Boolean(aux && aux.prevented === true), `${label}: middle auxclick default is prevented (no paste/navigation)`, JSON.stringify(log));
      check(!log.some(entry => entry.type === 'click' && entry.button === 1), `${label}: middle click never fires the primary activation click`, JSON.stringify(log));
    };

    // Guard: the new middle-button handlers must not disturb primary left
    // clicks or native keyboard activation of the tab buttons.
    await p.locator(`.tab-item[data-tab-id="${idA}"]`).click();
    await mock.sleep(240);
    ws = await mock.workspace();
    eq(ws.activeTabId, idA, 'U1 guard: ordinary left click on a background tab still activates it');
    await p.locator(`.tab-item[data-tab-id="${idC}"]`).focus();
    await p.keyboard.press('Enter');
    await mock.sleep(240);
    ws = await mock.workspace();
    eq(ws.activeTabId, idC, 'U1 guard: keyboard Enter on a focused tab still activates it');
    check((await mock.markdown()).includes('gamma body'), 'U1 guard: keyboard-activated tab shows its own document');
    eq(ws.tabs.length, 3, 'U1 guard: left click and keyboard activation close no tabs');

    // 1) Clean inactive saved tab: closes in the background, active stays put.
    await clearProbe();
    await p.locator(`.tab-item[data-tab-id="${idB}"]`).click({ button: 'middle' });
    await mock.sleep(280);
    ws = await mock.workspace();
    check(!ws.tabs.some(tab => tab.id === idB), 'U1: middle click closes a clean inactive tab');
    eq(ws.tabs.length, 2, 'U1: only the middle-clicked background tab closed');
    eq(ws.activeTabId, idC, 'U1: middle click on a clean background tab does not switch the active tab');
    check((await mock.markdown()).includes('gamma body') && !(await mock.markdown()).includes('beta body'), 'U1: active editor keeps showing gamma after the background close');
    eq(await p.locator('.modal-card').count(), 0, 'U1: clean background middle close asks no confirmation');
    await expectMiddlePrevented('U1 clean inactive');

    // 2) Clean active saved tab: closes and falls back to the remaining tab.
    await clearProbe();
    await p.locator(`.tab-item[data-tab-id="${idC}"]`).click({ button: 'middle' });
    await mock.sleep(280);
    ws = await mock.workspace();
    check(!ws.tabs.some(tab => tab.id === idC), 'U1: middle click closes the clean active tab');
    eq(ws.tabs.map(tab => tab.id).join(','), String(idA), 'U1: only alpha.md remains after closing active gamma.md');
    eq(ws.activeTabId, idA, 'U1: the remaining clean tab becomes active after an active middle close');
    check((await mock.markdown()).includes('alpha body'), 'U1: editor now shows the remaining alpha document');
    eq((await mock.state()).isDirty, false, 'U1: remaining document is still clean');
    eq(await p.locator('.modal-card').count(), 0, 'U1: clean active middle close asks no confirmation');
    await expectMiddlePrevented('U1 clean active');

    // 3) Dirty inactive tab: existing confirmation appears; cancel keeps the draft.
    await p.keyboard.press('ControlOrMeta+n');
    await mock.sleep(220);
    ws = await mock.workspace();
    const dirtyId = required(ws.activeTabId, 'active tab id');
    check(Boolean(dirtyId) && dirtyId !== idA, 'U1 setup: Ctrl+N created a new untitled tab beside alpha.md');
    await p.locator('.tiptap').click();
    await p.keyboard.insertText('中键脏草稿内容');
    await mock.sleep(200);
    ws = await mock.workspace();
    check(ws.tabs.find(tab => tab.id === dirtyId)?.isDirty === true, 'U1 setup: scratch tab is dirty before middle click');
    await p.keyboard.press('ControlOrMeta+n');
    await mock.sleep(240);
    ws = await mock.workspace();
    const otherId = required(ws.activeTabId, 'active tab id');
    check(ws.tabs.length === 3 && otherId !== dirtyId, 'U1 setup: a second blank scratch tab is active, making the dirty tab inactive', JSON.stringify(ws.tabs.map(tab => ({ id: tab.id, dirty: tab.isDirty, path: tab.path }))));

    await clearProbe();
    await p.locator(`.tab-item[data-tab-id="${dirtyId}"]`).click({ button: 'middle' });
    await p.waitForSelector('.modal-card', { timeout: 5000 });
    await mock.sleep(160);
    eq((await p.locator('.modal-title').textContent())?.trim(), '要保存对“未命名”的更改吗？', 'U1: middle click on a dirty tab opens the existing unsaved confirmation');
    check((await mock.workspace()).tabs.some(tab => tab.id === dirtyId), 'U1: dirty tab is not closed while its confirmation is open');
    check(mock.recovery.get(dirtyId)?.content.includes('中键脏草稿内容') === true, 'U1: dirty draft is already protected by a recovery snapshot before the prompt', JSON.stringify(mock.recovery.get(dirtyId)));
    eq((await mock.workspace()).activeTabId, dirtyId, 'U1: dirty inactive close follows existing closeTab behavior and activates the tab being confirmed');
    await expectMiddlePrevented('U1 dirty prompt');
    await p.locator('.modal-footer [data-action="cancel"]').click();
    await mock.sleep(220);
    eq(await p.locator('.modal-card').count(), 0, 'U1: cancel closes the unsaved dialog');
    ws = await mock.workspace();
    check(ws.tabs.some(tab => tab.id === dirtyId && tab.isDirty === true && tab.draftMarkdown.includes('中键脏草稿内容')), 'U1: cancel keeps the dirty tab and its full draft', JSON.stringify(ws.tabs.find(tab => tab.id === dirtyId)));
    check((await mock.markdown()).includes('中键脏草稿内容'), 'U1: canceled middle close leaves the dirty content in the editor');

    // 4) Dirty tab confirmed with "discard": closes and clears only that draft.
    await clearProbe();
    await p.locator(`.tab-item[data-tab-id="${dirtyId}"]`).click({ button: 'middle' });
    await p.waitForSelector('.modal-card', { timeout: 5000 });
    await mock.sleep(140);
    eq((await p.locator('.modal-title').textContent())?.trim(), '要保存对“未命名”的更改吗？', 'U1: middle click on the active dirty tab also asks before closing');
    await expectMiddlePrevented('U1 dirty discard prompt');
    await p.locator('.modal-footer [data-action="discard"]').click();
    await mock.waitUntil(() => !mock.recovery.has(dirtyId), 5000);
    await mock.sleep(260);
    ws = await mock.workspace();
    check(!ws.tabs.some(tab => tab.id === dirtyId), 'U1: choosing discard closes the middle-clicked dirty tab');
    check(ws.tabs.some(tab => tab.id === otherId && tab.isDirty === false) && ws.tabs.some(tab => tab.id === idA && tab.isDirty === false), 'U1: other clean tabs survive the discard');
    eq(ws.activeTabId, otherId, 'U1: the remaining blank tab becomes active after discarding the dirty one');
    eq(mock.recovery.has(dirtyId), false, 'U1: discard removes the closed tab recovery snapshot');
    check(!(await mock.markdown()).includes('中键脏草稿内容'), 'U1: discarded draft is no longer in the editor');

    // 5) Dirty tab confirmed with "save": writes the draft, then closes it.
    await p.locator('.tiptap').click();
    await p.keyboard.insertText('中键保存后关闭的内容');
    await mock.sleep(200);
    ws = await mock.workspace();
    eq(ws.tabs.find(tab => tab.id === otherId)?.isDirty, true, 'U1 setup: blank tab is dirty before the save-on-middle-close check');
    mock.nextSave = SAVED;
    await clearProbe();
    await p.locator(`.tab-item[data-tab-id="${otherId}"]`).click({ button: 'middle' });
    await p.waitForSelector('.modal-card', { timeout: 5000 });
    await mock.sleep(140);
    await expectMiddlePrevented('U1 dirty save prompt');
    await p.locator('.modal-footer [data-action="save"]').click();
    const savedClosed = await mock.waitUntil(() => !mock.recovery.has(otherId) && Boolean(mock.files.get(SAVED)), 6000);
    await mock.sleep(320);
    ws = await mock.workspace();
    check(savedClosed && ws.tabs.length === 1 && ws.tabs[0].id === idA, 'U1: choosing save writes the draft and then closes the middle-clicked tab', JSON.stringify({ savedClosed, tabs: ws.tabs.map(tab => ({ id: tab.id, path: tab.path })) }));
    check((mock.files.get(SAVED) ?? '').includes('中键保存后关闭的内容'), 'U1: saved file contains the dirty draft text', JSON.stringify(mock.files.get(SAVED)));
    eq(ws.activeTabId, idA, 'U1: the original alpha.md tab remains active after the saved tab closes');
    eq(mock.recovery.has(otherId), false, 'U1: saving clears the closed tab recovery snapshot');

    // 6) The sibling close-button overlay covers the tab's trailing edge and
    // also accepts a middle click, closing the same clean background tab.
    await p.keyboard.press('ControlOrMeta+n');
    await mock.sleep(240);
    ws = await mock.workspace();
    const scratchAfterSave = required(ws.activeTabId, 'active tab id');
    check(ws.tabs.length === 2 && scratchAfterSave !== idA && ws.activeTabId === scratchAfterSave, 'U1 setup: a new scratch tab is active beside clean alpha.md', JSON.stringify(ws.tabs.map(tab => ({ id: tab.id, path: tab.path }))));
    await clearProbe();
    await p.locator(`.tab-close[data-tab-id="${idA}"]`).click({ button: 'middle' });
    await mock.sleep(280);
    ws = await mock.workspace();
    check(ws.tabs.length === 1 && ws.tabs[0].id === scratchAfterSave && ws.activeTabId === scratchAfterSave, 'U1: middle click on the close-button overlay closes that clean background tab without switching', JSON.stringify({ tabs: ws.tabs.map(tab => ({ id: tab.id, path: tab.path })), active: ws.activeTabId }));
    eq((await mock.state()).isDirty, false, 'U1: remaining scratch tab stays clean after overlay middle close');
    await expectMiddlePrevented('U1 clean inactive close overlay');
  } finally {
    await mock.close();
  }
});
