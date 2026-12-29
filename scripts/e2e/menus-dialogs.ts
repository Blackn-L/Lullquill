import path from 'node:path';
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
  check(aboutText.includes('Lullquill') && aboutText.includes('v0.1.9') && aboutText.includes('Rust') && aboutText.includes('GitHub') && aboutText.includes('Tauri'), 'about dialog copy present', aboutText);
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
  // Sonner starts its exit animation after the 2.4 s notice timer expires.
  await page.locator('.toast').waitFor({ state: 'detached', timeout: 3500 });
  eq(await page.locator('.toast').count(), 0, 'toast auto-dismisses');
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
