import path from 'node:path';
import { applyThemeViaMenu, contrastOn, opaqueBackdrop, overOpaque } from './colors.ts';
import {
  check, createNativeDesktop, eq, insert, isWindows, markdown, menuItem, openMenu, page, press, resetClean, section,
  nativeDeferred, shots, sleep, state, url,
} from './harness.ts';

// Windows draws its own titlebar buttons. The other shells use the app's quit shortcut.
function closeWindow() {
  return isWindows ? page.locator('#win-close').click() : press('ControlOrMeta+q');
}

await section('menus-and-dialogs', async () => {
  await resetClean();
  const fileBtn = page.locator('.menubar__button', { hasText: '文件' });
  await fileBtn.click();
  await sleep(120);
  eq(await fileBtn.getAttribute('aria-expanded'), 'true', 'menu button expanded on click');
  eq(await page.locator('.menu-panel[role="menu"]').count(), 1, 'one role=menu panel');
  eq(await page.locator('.menu-panel [role="menuitem"], .menu-panel [role="menuitemcheckbox"]').count(), 13, 'file menu item count');
  const firstFocused = await page.evaluate(() => document.activeElement?.getAttribute('data-menu-item'));
  eq(firstFocused, 'file.new', 'opening menu focuses first item');
  await page.screenshot({ path: path.join(shots, '20-menu-file-1180.png') });

  // Hover switch while open.
  await page.locator('.menubar__button', { hasText: '段落' }).hover();
  await sleep(120);
  eq(await page.locator('.menu-panel').getAttribute('aria-labelledby'), 'menubar-button-paragraph', 'hover switches open menu');
  eq(await fileBtn.getAttribute('aria-expanded'), 'false', 'previous menu button collapsed');
  await page.screenshot({ path: path.join(shots, '21-menu-paragraph-1180.png') });

  const firstAfterHover = await page.evaluate(() => document.activeElement?.getAttribute('data-menu-item'));
  eq(firstAfterHover, 'paragraph.paragraph', 'hover-switch keeps keyboard focus inside the new menu');
  // Arrow navigation + Escape focus restore.
  await press('ArrowDown');
  const afterArrows = await page.evaluate(() => document.activeElement?.getAttribute('data-menu-item'));
  eq(afterArrows, 'paragraph.h1', 'ArrowDown moves highlight through menu items');
  await press('Escape');
  await sleep(80);
  eq(await page.locator('.menu-panel').count(), 0, 'Escape closes menu');
  eq(await page.locator('.menubar__button', { hasText: '段落' }).evaluate(el => document.activeElement === el), true, 'focus returns to menubar trigger');
  eq(await page.locator('.menubar__button[aria-expanded="true"]').count(), 0, 'all menubar buttons collapsed');

  // Regression: open File -> hover Edit -> focus lost to body -> Esc must still close.
  await page.locator('.menubar__button', { hasText: '文件' }).click();
  await sleep(70);
  await page.locator('.menubar__button', { hasText: '编辑' }).hover();
  await sleep(100);
  eq(await page.locator('.menu-panel').getAttribute('aria-labelledby'), 'menubar-button-edit', 'hover switches to Edit panel');
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
  eq(await page.evaluate(() => document.activeElement === document.body), true, 'focus deliberately dropped to body in regression scenario');
  await press('Escape');
  await sleep(100);
  eq(await page.locator('.menu-panel').count(), 0, 'document-level Esc closes menu even when focus was body');
  eq(await page.locator('.menubar__button', { hasText: '编辑' }).evaluate(el => document.activeElement === el), true, 'Esc after hover-switch restores focus to the current menu button');
  eq(await page.locator('.menubar__button[aria-expanded="true"]').count(), 0, 'no expanded buttons remain after regression Esc');

  // Click outside closes.
  await openMenu('编辑');
  await page.locator('#editor-pane').click({ position: { x: 600, y: 300 } });
  await sleep(80);
  eq(await page.locator('.menu-panel').count(), 0, 'clicking outside closes menu');

  // Keyboard open and execute via Enter: Help -> 快捷键速查 is focused first.
  await page.locator('.menubar__button', { hasText: '帮助' }).focus();
  await press('ArrowDown');
  await sleep(100);
  eq(await page.evaluate(() => document.activeElement?.getAttribute('data-menu-item')), 'help.shortcuts', 'ArrowDown on menubar opens menu with first item focused');
  eq(await menuItem('help.updates').count(), 0, 'browser preview has no desktop update command');
  await press('ArrowDown');
  eq(await page.evaluate(() => document.activeElement?.getAttribute('data-menu-item')), 'help.about', 'ArrowDown moves to second Help item');
  await press('ArrowUp');
  eq(await page.evaluate(() => document.activeElement?.getAttribute('data-menu-item')), 'help.shortcuts', 'ArrowUp returns to first item');
  await press('Enter');
  await sleep(220);
  eq(await page.locator('.modal-card').getAttribute('role'), 'dialog', 'help/shortcuts opened dialog');
  eq((await page.locator('.modal-title').textContent())?.trim(), '快捷键速查', 'shortcuts dialog title');
  check((await page.locator('.shortcut-group').count()) >= 6, 'shortcuts grouped by category');
  check((await page.locator('.shortcut-row kbd').count()) >= 25, 'shortcut kbd pills rendered');
  const cols = await page.locator('.shortcut-groups').evaluate(el => getComputedStyle(el).columnCount);
  eq(cols, '2', 'shortcuts use two columns');
  const kbdBg = await page.locator('.shortcut-row kbd').first().evaluate(el => getComputedStyle(el).backgroundColor);
  eq(kbdBg, 'rgb(246, 248, 250)', 'kbd pill background #f6f8fa');
  await page.screenshot({ path: path.join(shots, '22-shortcuts-modal-1180.png') });
  await press('Shift+Tab');
  check(await page.locator('.modal-body:focus').count(), 'keyboard reaches the shortcut list');
  await press('End');
  await page.waitForFunction(() => {
    const body = window.__lqTest.element('.modal-body');
    return body.scrollTop + body.clientHeight >= body.scrollHeight - 1;
  }, null, { timeout: 2000 });
  // Focus trap: shift+tab repeatedly stays inside dialog.
  for (let i = 0; i < 12; i += 1) await press('Shift+Tab');
  check(await page.locator('.modal-card').evaluate(el => el.contains(document.activeElement)), 'Tab focus stays trapped in dialog');
  await press('Escape');
  await sleep(100);
  eq(await page.locator('.modal-card').count(), 0, 'Escape closes shortcuts dialog');

  // View menu checkable items.
  await openMenu('视图');
  const outlineItem = await menuItem('view.outline');
  eq(await outlineItem.getAttribute('role'), 'menuitemcheckbox', 'view items are menuitemcheckbox');
  eq(await outlineItem.getAttribute('aria-checked'), 'false', 'outline unchecked initially');
  eq(await (await menuItem('view.source')).getAttribute('aria-checked'), 'false', 'source unchecked initially');
  await page.screenshot({ path: path.join(shots, '23-menu-view-1180.png') });
  await outlineItem.click();
  await sleep(300);
  eq(await page.locator('#outline').getAttribute('aria-hidden'), 'false', 'view menu action opened outline');
  await openMenu('视图');
  eq(await (await menuItem('view.outline')).getAttribute('aria-checked'), 'true', 'outline checked after opening');
  await press('Escape');
  await page.locator('#outline-toggle').click();
  await sleep(260);

  // About dialog via help menu click.
  await openMenu('帮助');
  await menuItem('help.about').click();
  await sleep(220);
  eq((await page.locator('.modal-title').textContent())?.trim(), '关于 Lullquill', 'about dialog title');
  const aboutText = await page.locator('.modal-card').innerText();
  check(aboutText.includes('Lullquill') && aboutText.includes('v0.1.10') && aboutText.includes('Rust') && aboutText.includes('GitHub') && aboutText.includes('Tauri'), 'about dialog copy present', aboutText);
  check((await page.locator('.about-logo svg').count()) === 1, 'about shows brand logo');
  await page.screenshot({ path: path.join(shots, '24-about-modal-1180.png') });
  await page.locator('.modal-footer .btn--primary').click();
  await sleep(100);
  eq(await page.locator('.modal-card').count(), 0, 'about dialog closes via 关闭');

  // Menus should support keyboard Enter on a checkable view item.
  await openMenu('视图');
  await press('Enter');
  await sleep(320);
  eq(await page.locator('#outline').getAttribute('aria-hidden'), 'false', 'Enter activates focused outline menu item');
  await page.locator('#outline-toggle').click();
  await sleep(250);

  // Browser fallback: window controls toast, never throw.
  if (isWindows) {
    await page.locator('#win-min').click();
    await sleep(100);
    check((await page.locator('.toast').innerText()).includes('浏览器预览模式'), 'minimize in browser preview shows friendly toast');
    await page.locator('#win-max').click();
    await sleep(100);
    check((await page.locator('.toast').innerText()).includes('浏览器预览模式'), 'maximize in browser preview shows friendly toast');
  } else {
    eq(await page.locator('.window-controls').count(), 0, 'the native shell owns window controls');
  }
  await closeWindow();
  await sleep(100);
  check((await page.locator('.toast').innerText()).includes('无法关闭窗口'), 'close in browser preview shows friendly toast');
  eq((await state()).isDirty, false, 'browser preview close leaves doc intact');
  await page.screenshot({ path: path.join(shots, '25-toast-browser-fallback-1180.png') });

  // Toast copy sits on the inverse (dark) surface in every theme. Selected
  // toast text must keep the card's light ink instead of the global dark
  // ::selection ink, and the highlight must stay distinct from the card.
  const readToastSelection = () => page.evaluate(() => {
    const toast = window.__lqTest.element('.toast');
    const text = toast.querySelector('.toast__text');
    if (!(text instanceof HTMLElement)) throw new Error('Toast message element is missing');
    const toastStyle = getComputedStyle(toast);
    const selection = getComputedStyle(text, '::selection');
    return {
      theme: document.documentElement.dataset.theme ?? '',
      toastColor: toastStyle.color,
      toastBg: toastStyle.backgroundColor,
      textColor: getComputedStyle(text).color,
      selectionColor: selection.color,
      selectionBg: selection.backgroundColor,
    };
  });
  const checkToastSelection = async (themeId: string) => {
    const sample = await readToastSelection();
    eq(sample.theme, themeId, `${themeId}: toast selection is sampled under its own theme`);
    eq(sample.textColor, sample.toastColor, `${themeId}: toast message inherits the toast text colour`);
    eq(sample.selectionColor, sample.toastColor, `${themeId}: selected toast text keeps the toast text colour`);
    const surface = opaqueBackdrop(sample.toastBg);
    const highlight = overOpaque(sample.selectionBg, surface);
    const ratio = contrastOn(sample.selectionColor, highlight);
    check(ratio >= 4.5, `${themeId}: selected toast text stays >=4.5:1 on its highlight (${ratio.toFixed(2)}:1)`, `${sample.selectionColor} on ${sample.selectionBg} over ${sample.toastBg}`);
    const shift = Math.max(...highlight.map((channel, index) => Math.abs(channel - surface[index])));
    check(shift >= 8, `${themeId}: toast selection highlight differs from the toast background (max channel shift ${shift.toFixed(1)})`, `highlight rgb(${highlight.map(value => value.toFixed(1)).join(', ')}) vs surface rgb(${surface.join(', ')})`);
  };

  // Each theme re-triggers the same browser-fallback notice, so every sample
  // is read from a live toast painted with that theme's tokens.
  for (const themeId of ['github-light', 'github-dark', 'paper'] as const) {
    await applyThemeViaMenu(themeId);
    await closeWindow();
    await page.locator('.toast').filter({ hasText: '无法关闭窗口' }).waitFor();
    await checkToastSelection(themeId);
  }
  await applyThemeViaMenu('github-light');

  // Sonner starts its exit animation after the 2.4 s notice timer expires.
  await page.locator('.toast').waitFor({ state: 'detached', timeout: 3500 });
  eq(await page.locator('.toast').count(), 0, 'toast auto-dismisses');
});

await section('desktop-window-caption', async () => {
  // Only the Windows shell binds caption dragging and maximize/restore.
  if (!isWindows) return;
  const mock = await createNativeDesktop();
  const p = mock.page;
  const titlebar = p.locator('#titlebar');
  const winMax = p.locator('#win-max');
  const drags = () => mock.calls.filter(call => call.cmd === 'start_drag');
  const toggles = () => mock.calls.filter(call => call.cmd === 'toggle_maximize_window');
  const winMaxState = () => winMax.evaluate(el => ({
    label: el.getAttribute('aria-label'),
    state: el.getAttribute('data-state'),
  }));
  // Native invocations cross the page-to-Node binding asynchronously. Wait for
  // the expected commands to land, then round-trip a sentinel invoke through
  // the same binding so anything still queued has been recorded before counting.
  const expectCalls = async (
    expected: { drags: number; toggles: number }, dragLabel: string, toggleLabel: string,
  ) => {
    await mock.waitUntil(() => drags().length === expected.drags && toggles().length === expected.toggles, 2000);
    await mock.flushInvokes();
    eq(drags().length, expected.drags, dragLabel);
    eq(toggles().length, expected.toggles, toggleLabel);
  };
  const expectWinMax = async (label: string, dataState: string, context: string) => {
    await mock.waitUntil(async () => {
      const actual = await winMaxState();
      return actual.label === label && actual.state === dataState;
    }, 2000);
    const actual = await winMaxState();
    eq(actual.label, label, `${context}: #win-max aria-label is ${label}`);
    eq(actual.state, dataState, `${context}: #win-max data-state is ${dataState}`);
  };
  try {
    p.setDefaultTimeout(8000);
    await p.goto(url);
    await mock.waitReady();
    // The caption's middle is empty in the normal shell: brand and menubar sit
    // on the left, window controls on the right, and #titlebar-doc is hidden
    // outside focus mode. Pick a point whose topmost hit target is the caption
    // itself, so neither a menu nor a button can swallow the press.
    const blank = await titlebar.evaluate(el => {
      const rect = el.getBoundingClientRect();
      for (let fraction = 0.5; fraction >= 0.3; fraction -= 0.02) {
        const x = rect.left + rect.width * fraction;
        const y = rect.top + rect.height / 2;
        if (document.elementFromPoint(x, y) === el) {
          return { x: x - rect.left, y: y - rect.top, clientX: x, clientY: y };
        }
      }
      throw new Error('no uncovered caption area');
    });
    check(blank.x > 0 && blank.y > 0, 'caption offers an uncovered blank point', JSON.stringify(blank));
    const point = { x: blank.clientX, y: blank.clientY };

    // 1. Double-click on the blank caption as explicit presses. The first
    //    press (detail 1) asks for a drag; the second (detail 2) must toggle
    //    maximize while the button is still held, before any DOM `dblclick`
    //    could fire on release. A `dblclick`-only binding shows zero toggles
    //    here, which is the real Windows bug: the modal caption-drag loop
    //    swallows the mouseup entirely.
    mock.calls = [];
    await p.mouse.move(point.x, point.y);
    await p.mouse.down(); // detail 1
    await p.mouse.up();
    await p.mouse.down({ clickCount: 2 }); // detail 2, still held
    await expectCalls(
      { drags: 1, toggles: 1 },
      'double-click: first press starts exactly one drag',
      'double-click: second press while held toggles maximize exactly once',
    );
    await expectWinMax('还原窗口', 'restored', 'double-click on blank caption');
    eq(mock.maximized, true, 'double-click: mock native window is maximized');
    await p.mouse.up({ clickCount: 2 });
    await mock.waitUntil(() => drags().length === 1 && toggles().length === 1, 2000);
    await mock.flushInvokes();
    eq(drags().length, 1, 'double-click: releasing the second press leaves exactly one drag');
    eq(toggles().length, 1, 'double-click: releasing the second press still leaves exactly one toggle');

    // 2. A single press on the blank caption only starts a drag.
    mock.calls = [];
    await p.mouse.move(point.x, point.y);
    await p.mouse.down();
    await p.mouse.up();
    await expectCalls(
      { drags: 1, toggles: 0 },
      'single click on the caption starts exactly one drag',
      'single click on the caption does not toggle maximize',
    );
    const afterSingle = await winMaxState();
    eq(afterSingle.label, '还原窗口', 'single click leaves #win-max aria-label as 还原窗口');
    eq(afterSingle.state, 'restored', 'single click leaves #win-max data-state as restored');

    // 3. Menubar buttons are not caption surface: a double-click on one must
    //    neither drag nor toggle. The menu closing is the observable completion
    //    condition; then the sentinel drains the native queue before counting.
    mock.calls = [];
    await p.locator('#menubar-button-file').dblclick();
    if (await p.locator('.menu-panel').count()) await p.keyboard.press('Escape');
    const menuClosed = await mock.waitUntil(async () => (await p.locator('.menu-panel').count()) === 0, 2000);
    check(menuClosed, 'double-click on a menubar button: menu is closed before native calls are asserted');
    await mock.flushInvokes();
    eq(drags().length, 0, 'double-click on a menubar button does not start a drag');
    eq(toggles().length, 0, 'double-click on a menubar button does not toggle maximize');
    const afterMenubar = await winMaxState();
    eq(afterMenubar.label, '还原窗口', 'menubar double-click leaves #win-max aria-label as 还原窗口');
    eq(afterMenubar.state, 'restored', 'menubar double-click leaves #win-max data-state as restored');

    // The maximize button still toggles once per click. This is also the
    // toggle-back step: the mock returns the flipped state, so the button must
    // leave the restored feedback and show the maximize feedback again.
    mock.calls = [];
    await winMax.click();
    await expectCalls(
      { drags: 0, toggles: 1 },
      '#win-max click is not treated as a caption drag',
      '#win-max click toggles maximize exactly once',
    );
    await expectWinMax('最大化窗口', 'maximized', '#win-max click while restored');
    eq(mock.maximized, false, '#win-max click: mock native window is no longer maximized');

    // 4. Triple-click on the blank caption, pressed as detail 1, 2, then 3.
    //    The first two presses already act as a double-click; the third press
    //    (detail 3) must add neither command. The second press stays held until
    //    its toggle lands, and the third stays held while the sentinel proves
    //    nothing was queued.
    await titlebar.evaluate(el => {
      el.setAttribute('data-press-details', '');
      el.addEventListener('mousedown', event => {
        const { detail } = event as MouseEvent;
        el.setAttribute('data-press-details', `${el.getAttribute('data-press-details') ?? ''}${detail},`);
      });
    });
    mock.calls = [];
    await p.mouse.move(point.x, point.y);
    await p.mouse.down({ clickCount: 1 }); // detail 1
    await p.mouse.up({ clickCount: 1 });
    await p.mouse.down({ clickCount: 2 }); // detail 2, still held
    await expectCalls(
      { drags: 1, toggles: 1 },
      'triple click: only the first press starts a drag',
      'triple click: second press while held toggles maximize exactly once',
    );
    await expectWinMax('还原窗口', 'restored', 'triple click on blank caption');
    await p.mouse.up({ clickCount: 2 });
    // A release may still dispatch click/dblclick; let any resulting invoke
    // land before taking the baseline for the third press.
    await mock.waitUntil(() => drags().length === 1 && toggles().length === 1, 2000);
    await mock.flushInvokes();
    eq(drags().length, 1, 'triple click: releasing the second press does not start another drag');
    eq(toggles().length, 1, 'triple click: releasing the second press does not toggle maximize again');
    await p.mouse.down({ clickCount: 3 }); // detail 3, still held
    await mock.flushInvokes();
    eq(drags().length, 1, 'triple click: third press while held does not start another drag');
    eq(toggles().length, 1, 'triple click: third press while held does not toggle maximize again');
    await p.mouse.up({ clickCount: 3 });
    await mock.flushInvokes();
    eq(drags().length, 1, 'triple click: releasing the third press does not start another drag');
    eq(toggles().length, 1, 'triple click: releasing the third press does not toggle maximize again');
    const details = ((await titlebar.getAttribute('data-press-details')) ?? '').split(',').filter(Boolean).join(',');
    eq(details, '1,2,3', 'a triple click reaches the caption as presses 1, 2 and 3');
    await expectWinMax('还原窗口', 'restored', 'triple click after release');

    // Capture the raw primary-button press stream as the page sees it. The
    // next two scenarios depend on Chromium really delivering `detail === 2`
    // to targets that are not the same element as the first press.
    await p.evaluate(() => {
      document.documentElement.dataset.captionPressLog = '';
      document.addEventListener('mousedown', event => {
        const root = document.documentElement;
        root.dataset.captionPressLog = `${root.dataset.captionPressLog ?? ''}${event.button}:${event.detail},`;
      }, true);
    });
    const pressLog = () => p.evaluate(() => document.documentElement.dataset.captionPressLog ?? '');

    // 5. Focus mode: the first press lands on the exit button, whose click
    //    handler leaves focus mode and hides it. The surface revealed underneath
    //    is the brand mark inside the caption, and Chromium still counts the
    //    second press at the same position as detail 2. The first press was not
    //    accepted caption surface (its mousedown was default-prevented), so the
    //    detail-2 press must be treated as a fresh caption press: it starts one
    //    drag and never toggles maximize.
    mock.calls = [];
    await p.keyboard.press('ControlOrMeta+Shift+F');
    const focusExit = p.locator('.titlebar__focus-exit');
    await focusExit.waitFor({ state: 'visible' });
    const exitPoint = await focusExit.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return { x: rect.left + 12, y: rect.top + rect.height / 2, left: rect.left, right: rect.right };
    });
    check(exitPoint.x > exitPoint.left && exitPoint.x < exitPoint.right,
      'focus exit: press point lies inside the exit button', JSON.stringify(exitPoint));
    const aimedAtExit = await p.evaluate(({ x, y }) => {
      const hit = document.elementFromPoint(x, y);
      return { exitButton: !!hit?.closest('.titlebar__focus-exit'), tag: hit?.tagName ?? null };
    }, exitPoint);
    check(aimedAtExit.exitButton, 'focus exit: the first press targets the exit button', JSON.stringify(aimedAtExit));
    const maximizedBeforeFocus = mock.maximized;
    await p.mouse.move(exitPoint.x, exitPoint.y);
    await p.mouse.down(); // detail 1 on the exit button
    await p.mouse.up();
    await focusExit.waitFor({ state: 'hidden' });
    eq(await p.locator('#app-shell.is-focus-mode').count(), 0, 'focus exit: first press leaves focus mode');
    const afterExitHit = await p.evaluate(({ x, y }) => {
      const hit = document.elementFromPoint(x, y);
      const bar = document.getElementById('titlebar');
      return {
        inTitlebar: !!hit && !!bar && bar.contains(hit),
        excluded: !!hit?.closest('button, a, input, textarea, nav, [role="menu"]'),
        brandMark: !!hit?.closest('.brand-mark'),
        target: hit ? `${hit.tagName.toLowerCase()}.${hit.getAttribute('class') ?? ''}` : null,
      };
    }, exitPoint);
    eq(afterExitHit.inTitlebar, true, 'focus exit: the same point now lies inside #titlebar');
    eq(afterExitHit.excluded, false, 'focus exit: the newly revealed target is not an excluded caption control');
    check(afterExitHit.brandMark, 'focus exit: the newly revealed target is the brand mark', JSON.stringify(afterExitHit));
    await mock.flushInvokes();
    eq(toggles().length, 0, 'focus exit: pressing the exit button itself does not toggle maximize');
    eq(drags().length, 0, 'focus exit: pressing the exit button itself starts no drag');
    await p.mouse.down({ clickCount: 2 }); // detail 2 on the newly revealed caption, still held
    await mock.flushInvokes();
    eq(await pressLog(), '0:1,0:2,', 'focus exit: exit-button press then caption press reach the page as details 1 and 2');
    eq(toggles().length, 0, 'focus exit: second press while held does not toggle maximize');
    eq(drags().length, 1, 'focus exit: second press while held starts exactly one fresh drag');
    eq(mock.maximized, maximizedBeforeFocus, 'focus exit: mock native window is not toggled while held');
    await p.mouse.up({ clickCount: 2 });
    await mock.flushInvokes();
    eq(toggles().length, 0, 'focus exit: releasing the second press still does not toggle maximize');
    eq(drags().length, 1, 'focus exit: releasing the second press leaves exactly one fresh drag');

    // 6. Caption boundary: a primary press inside the bottom edge is accepted
    //    caption surface. The next press lands 2px below the caption, outside
    //    #titlebar, so the document-level capture listener must disarm the
    //    caption state even though Chromium reports detail 2 there. Returning to
    //    the same caption point with detail 2 is then unpaired: it starts a new
    //    drag instead of toggling maximize.
    const edge = await titlebar.evaluate((el, x) => {
      const rect = el.getBoundingClientRect();
      const insideY = rect.bottom - 2;
      const outsideY = rect.bottom + 2;
      const insideHit = document.elementFromPoint(x, insideY);
      const outsideHit = document.elementFromPoint(x, outsideY);
      return {
        x,
        insideY,
        outsideY,
        insideIsTitlebar: insideHit === el,
        insideExcluded: !!insideHit?.closest('button, a, input, textarea, nav, [role="menu"]'),
        outsideInTitlebar: !!outsideHit && el.contains(outsideHit),
        outsideTag: outsideHit ? `${outsideHit.tagName.toLowerCase()}${outsideHit.id ? `#${outsideHit.id}` : ''}` : null,
      };
    }, point.x);
    check(edge.insideIsTitlebar && !edge.insideExcluded,
      'caption boundary: the inside point is uncovered caption surface 2px above the bottom edge', JSON.stringify(edge));
    check(!edge.outsideInTitlebar,
      'caption boundary: the outside point 2px below the bottom edge lies outside #titlebar', JSON.stringify(edge));
    await p.evaluate(() => {
      document.documentElement.dataset.captionPressLog = '';
    });
    const maximizedBeforeBoundary = mock.maximized;
    mock.calls = [];
    await p.mouse.move(edge.x, edge.insideY);
    await p.mouse.down({ clickCount: 1 }); // detail 1 inside the caption edge
    await p.mouse.up({ clickCount: 1 });
    await mock.flushInvokes();
    eq(toggles().length, 0, 'caption boundary: bottom-edge press does not toggle maximize');
    eq(drags().length, 1, 'caption boundary: bottom-edge press starts exactly one drag');
    await p.mouse.move(edge.x, edge.outsideY);
    await p.mouse.down({ clickCount: 2 }); // detail 2 just outside the caption
    await p.mouse.up({ clickCount: 2 });
    await mock.flushInvokes();
    eq(toggles().length, 0, 'caption boundary: press below the caption does not toggle maximize');
    eq(drags().length, 1, 'caption boundary: press below the caption starts no drag');
    await p.mouse.move(edge.x, edge.insideY);
    await p.mouse.down({ clickCount: 2 }); // detail 2 back on the caption, still held
    await mock.flushInvokes();
    eq(await pressLog(), '0:1,0:2,0:2,', 'caption boundary: inside, outside and returning presses reach the page as details 1, 2 and 2');
    eq(toggles().length, 0, 'caption boundary: returning with detail 2 while held does not toggle maximize');
    eq(drags().length, 2, 'caption boundary: returning with detail 2 while held starts exactly one fresh drag');
    eq(mock.maximized, maximizedBeforeBoundary, 'caption boundary: mock native window is not toggled while held');
    await p.mouse.up({ clickCount: 2 });
    await mock.flushInvokes();
    eq(toggles().length, 0, 'caption boundary: releasing the returning press still does not toggle maximize');
    eq(drags().length, 2, 'caption boundary: releasing the returning press leaves two drags in total');
  } finally {
    await mock.close();
  }
});

await section('desktop-update-reminder', async () => {
  const mock = await createNativeDesktop();
  const p = mock.page;
  const help = p.locator('#menubar-button-help');
  const dialog = p.locator('.modal--updates');
  const automatic = dialog.getByRole('checkbox', { name: '每天自动检查更新' });
  const open = async () => {
    await help.click();
    await p.locator('[data-menu-item="help.updates"]').click();
    await dialog.waitFor();
  };
  try {
    p.setDefaultTimeout(8000);
    mock.availableUpdate = '0.1.10';
    await p.goto(url);
    await mock.waitReady();
    await p.locator('.tiptap').focus();
    await p.keyboard.insertText('继续写作');
    const draft = await mock.markdown();
    await p.locator('#menubar-button-help[data-update-available]').waitFor();
    check(await p.locator('.tiptap:focus').count() && !await dialog.count(),
      'a background update marks Help without taking focus');
    eq(await mock.markdown(), draft, 'background check preserves the dirty draft');
    eq(await help.getAttribute('title'), 'Lullquill v0.1.10 可用', 'the indicator names the release');
    await open();
    await dialog.getByText('发现新版本 v0.1.10').waitFor();
    eq(await automatic.isChecked(), true, 'automatic checks are on by default');
    await dialog.getByText('前往下载').click();
    const opened = mock.calls.find(call => call.cmd === 'open_external');
    eq(opened?.args.url, 'https://github.com/Blackn-L/Lullquill/releases/tag/v0.1.10',
      'download opens only the matching official release in the system browser');
    await dialog.getByText('跳过此版本').click();
    await dialog.waitFor({ state: 'hidden' });
    eq(await help.getAttribute('data-update-available'), null, 'skipping clears the reminder');
    await open();
    await dialog.getByText('恢复此版本提醒').waitFor();
    check(await dialog.getByText('前往下载').isVisible(), 'manual checks still offer a skipped version');
    await automatic.uncheck();
    await p.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    eq(await mock.markdown(), draft, 'closing update options leaves the editor intact');
    mock.beforeInvoke = (...[cmd]) => {
      if (cmd === 'check_for_updates') throw new Error('offline');
    };
    await open();
    await dialog.getByText('暂时无法检查更新').waitFor();
    check(!await automatic.isChecked(), 'manual offline checks work with reminders turned off');
    mock.beforeInvoke = null;
    mock.availableUpdate = null;
    await dialog.getByText('重试').click();
    await dialog.getByText('当前无需更新').waitFor();
    eq(await help.getAttribute('data-update-available'), null, 'retry clears stale results');
    await p.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    check(await help.evaluate(el => el === document.activeElement), 'Escape returns focus to Help');
  } finally {
    await mock.close();
  }
});

await section('desktop-update-install', async () => {
  const mock = await createNativeDesktop();
  const p = mock.page;
  const dialog = p.locator('.modal--updates');
  const open = async () => {
    await p.locator('#menubar-button-help').click();
    await p.locator('[data-menu-item="help.updates"]').click();
    await dialog.waitFor();
  };
  const installs = () => mock.calls.filter(call => call.cmd === 'install_update');
  const download = dialog.getByRole('button', { name: '下载更新' });
  const restart = dialog.getByRole('button', { name: '更新并重启' });
  const delayed = nativeDeferred();
  try {
    mock.availableUpdate = '0.1.10';
    p.setDefaultTimeout(8000);
    await p.goto(url);
    await mock.waitReady();
    await p.locator('.tiptap').focus();
    await p.keyboard.insertText('保留这份草稿');
    const draft = await mock.markdown();
    await open();
    await download.waitFor();
    check(!mock.calls.some(call => call.cmd === 'download_update'), 'checking requires no package download');
    mock.beforeInvoke = async (...[cmd]) => {
      if (cmd === 'download_update') await delayed.promise;
    };
    await download.click();
    await dialog.getByText('取消下载').click();
    await download.waitFor();
    delayed.resolve();
    const started = mock.calls.find(call => call.cmd === 'download_update');
    const cancelled = mock.calls.find(call => call.cmd === 'cancel_update');
    check(!!started && cancelled?.args.requestId === started.args.requestId, 'cancel matches the active download');
    mock.beforeInvoke = (...[cmd]) => {
      if (cmd === 'download_update') throw new Error('更新包签名校验失败');
    };
    await download.click();
    await dialog.getByRole('alert').waitFor();
    eq(await restart.count(), 0, 'signature failure cannot install');
    mock.beforeInvoke = null;
    await dialog.getByText('重新下载').click();
    await restart.waitFor();
    eq(installs().length, 0, 'successful download waits for explicit restart');
    await dialog.getByText('稍后').click();
    await open();
    await restart.click();
    await p.locator('.modal--confirm [data-action="cancel"]').click();
    eq(await mock.markdown(), draft, 'cancel before restart preserves unsaved text');
    eq(installs().length, 0, 'cancelled restart does not install');
    await open();
    await restart.click();
    await p.locator('.modal--confirm [data-action="save"]').click();
    await p.locator('.modal--confirm').waitFor({ state: 'hidden' });
    eq(installs().length, 0, 'cancelled Save As aborts the update');
    mock.nextSave = '/mock/before-update.md';
    mock.beforeInvoke = (...[cmd]) => {
      if (cmd === 'install_update') throw new Error('安装失败');
    };
    await open();
    await restart.click();
    await p.locator('.modal--confirm [data-action="save"]').click();
    await p.locator('.toast').filter({ hasText: '更新失败' }).waitFor();
    eq(mock.files.get(mock.nextSave), draft, 'the document is saved before installation');
    check(await p.evaluate(() => !document.body.inert), 'installation failure restores interaction');
    mock.beforeInvoke = null;
    await open();
    await download.click();
    await restart.click();
    await p.waitForFunction(() => document.body.inert);
    eq(installs().at(-1)?.args.version, '0.1.10', 'retry installs the confirmed version');
    eq(installs().length, 2, 'one install attempt per confirmed restart');
    eq(mock.forceCloseCount, 0, 'only the updater exits the app');
  } finally {
    delayed.resolve();
    await mock.close();
  }
});

await section('dirty-and-confirm', async () => {
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('尚未保存的改动');
  await sleep(100);
  await press('ControlOrMeta+w');
  await sleep(180);
  eq((await page.locator('.modal-title').textContent())?.trim(), '要保存对“未命名”的更改吗？', 'Ctrl+W on dirty asks to save');
  eq((await page.locator('.modal-text').textContent())?.trim(), '如果不保存，你的更改将会丢失。', 'confirm description');
  eq(await page.evaluate(() => document.activeElement?.getAttribute('data-action')), 'save', 'save is default focused button');
  const actionLabels = await page.locator('.modal-footer .btn').allTextContents();
  check(JSON.stringify(actionLabels.map(s => s.trim())) === JSON.stringify(['取消', '不保存', '保存']), 'confirm buttons order', JSON.stringify(actionLabels));
  await page.screenshot({ path: path.join(shots, '30-unsaved-confirm-1180.png') });

  await press('Escape');
  await sleep(120);
  eq(await page.locator('.modal-card').count(), 0, 'Escape cancels confirm');
  check((await markdown()).includes('尚未保存的改动') && (await state()).isDirty, 'cancel keeps dirty document');

  await closeWindow();
  await sleep(150);
  eq((await page.locator('.modal-title').textContent())?.trim(), '要保存对“未命名”的更改吗？', 'window close on dirty also asks');
  await page.locator('.modal-footer [data-action="cancel"]').click();
  await sleep(120);
  check((await markdown()).includes('尚未保存的改动') && (await state()).isDirty, 'cancel close keeps document');

  await press('ControlOrMeta+w');
  await sleep(150);
  await page.locator('.modal-footer [data-action="save"]').click();
  await sleep(180);
  eq(await page.locator('.modal-card').count(), 0, 'confirm closes after choosing save');
  check((await page.locator('.toast').innerText()).includes('浏览器预览模式暂不支持保存文件'), 'save in browser preview reports friendly limitation');
  check((await markdown()).includes('尚未保存的改动') && (await state()).isDirty, 'failed/cancelled save aborts closing tab');

  await press('ControlOrMeta+w');
  await sleep(150);
  await page.locator('.modal-footer [data-action="discard"]').click();
  await sleep(180);
  eq(await page.locator('.modal-card').count(), 0, 'discard closes confirm');
  eq((await state()).isDirty, false, 'discard -> new clean doc');
  eq(await markdown(), '', 'discarded doc replaced by empty doc');
  eq((await page.locator('#doc-title').textContent())?.trim(), '未命名', 'new doc title reset');
  eq(await page.locator('#dirty-dot').isVisible(), false, 'dirty dot hidden on new doc');

  // Escape/click outside confirmation cancels.
  await page.locator('.tiptap').click();
  await insert('第二次改动');
  await press('ControlOrMeta+w');
  await sleep(140);
  await page.mouse.click(30, 300);
  await sleep(100);
  eq(await page.locator('.modal-card').count(), 0, 'backdrop click cancels confirm');
  check((await markdown()).includes('第二次改动'), 'backdrop cancel keeps document');
});
