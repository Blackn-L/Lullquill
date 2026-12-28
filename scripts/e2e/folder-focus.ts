import path from 'node:path';
import { check, createNativeDesktop, eq, mockRoot, nativeDeferred, section, url } from './harness.ts';

// D3: selecting a folder-menu row (mouse or keyboard Enter/Space) leaves focus
// in the target editor; Escape/outside dismissal still returns it to the trigger.
await section('folder-menu-editor-focus', async () => {
  const mock = await createNativeDesktop();
  try {
    const p = mock.page;
    const dir = path.join(mockRoot, 'focus-menu');
    const A = path.join(dir, 'alpha.md');
    const B = path.join(dir, 'Beta.MD');
    const D = path.join(dir, 'delta.md');
    const G = path.join(dir, 'gamma.md');
    mock.setFile(A, 'Alpha body paragraph.\n');
    mock.setFile(B, 'Beta body paragraph.\n');
    mock.setFile(D, 'Delta body paragraph.\n');
    mock.setFile(G, 'Gamma body paragraph.\n');
    await p.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    await p.waitForSelector('#folder-menu-trigger', { timeout: 6000 });
    const trigger = p.locator('#folder-menu-trigger');
    await mock.openFileByDialog(A);
    await mock.openFileByDialog(B);
    await p.locator('.tab-item', { hasText: 'alpha.md' }).click();
    await p.waitForFunction(() => window.__lqTest.api.getState().title === 'alpha.md', null, { timeout: 5000 });
    await mock.sleep(260);

    const activeInfo = () => p.evaluate(() => {
      const el = document.activeElement;
      return {
        tag: el?.tagName ?? null,
        id: el?.id ?? '',
        className: typeof el?.className === 'string' ? el.className : '',
        inEditor: Boolean(el && (el.closest?.('.tiptap') || el.id === 'source-editor')),
        isProseMirror: Boolean(el?.classList?.contains('ProseMirror')),
        tipText: document.querySelector('.tiptap')?.textContent ?? '',
      };
    });
    const menuOpen = () => p.locator('.folder-menu').count();
    const focusedRowName = () => p.evaluate(() => document.activeElement?.querySelector?.('.folder-menu__file-name')?.textContent ?? '');
    const focusedControl = () => p.evaluate(() => {
      const el = document.activeElement;
      return el?.querySelector?.('.folder-menu__file-name')?.textContent || el?.getAttribute?.('aria-label') || '';
    });
    const pressDown = async () => {
      await p.keyboard.press('ArrowDown');
      await mock.sleep(90);
    };

    // 1) Mouse click on an already-open sibling.
    await trigger.click();
    await p.waitForSelector('.folder-menu [data-folder-path]');
    await mock.sleep(160);
    await p.locator('.folder-menu [data-folder-path]', { hasText: 'Beta.MD' }).click();
    await p.waitForFunction(() => window.__lqTest.api.getState().title === 'Beta.MD', null, { timeout: 5000 });
    await mock.sleep(300);
    let active = await activeInfo();
    check(active.isProseMirror && active.inEditor, 'D3 mouse select: focus lands on the target ProseMirror editor, not the folder trigger', JSON.stringify(active));
    eq(await menuOpen(), 0, 'D3 mouse select: menu is closed');
    await p.keyboard.type(' mouse-lead');
    await mock.sleep(200);
    active = await activeInfo();
    check(active.tipText.startsWith(' mouse-lead') && (await mock.markdown()).includes('mouse-lead'), 'D3 mouse select: immediate typing including a leading space lands in the editor', JSON.stringify(active.tipText.slice(0, 60)));
    eq(await menuOpen(), 0, 'D3 mouse select: leading space does not activate the trigger or reopen the menu');
    check((await mock.state()).isDirty === true, 'D3 mouse select: typing after selection dirties the target document');

    // 2) Keyboard Enter on an already-open sibling (first row after ArrowDown open).
    await trigger.focus();
    await p.keyboard.press('ArrowDown');
    await p.waitForSelector('.folder-menu [data-folder-path]');
    await mock.sleep(200);
    eq(await focusedRowName(), 'alpha.md', 'D3 keyboard open: ArrowDown focuses the first row');
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => window.__lqTest.api.getState().title === 'alpha.md', null, { timeout: 5000 });
    await mock.sleep(300);
    active = await activeInfo();
    check(active.isProseMirror && active.inEditor, 'D3 keyboard Enter on already-open row: focus lands on the target editor', JSON.stringify(active));
    eq(await menuOpen(), 0, 'D3 keyboard Enter: menu is closed');
    await p.keyboard.type(' enter-open');
    await mock.sleep(200);
    active = await activeInfo();
    check(active.tipText.startsWith(' enter-open') && (await mock.markdown()).includes('enter-open'), 'D3 keyboard Enter: immediate typing including a leading space lands in the editor', JSON.stringify(active.tipText.slice(0, 60)));
    eq(await menuOpen(), 0, 'D3 keyboard Enter: leading space does not reopen the menu');

    // 3) Keyboard Space on a closed sibling opens it in a new tab and focuses it.
    await trigger.focus();
    await p.keyboard.press('ArrowDown');
    await p.waitForSelector('.folder-menu [data-folder-path]');
    await mock.sleep(180);
    // Radix roving focus visits each file main item and its sibling ellipsis
    // trigger in DOM order: alpha main -> alpha more -> Beta main -> ...
    const trail: string[] = [];
    for (let step = 0; step < 4; step++) {
      await pressDown();
      trail.push(await focusedControl());
    }
    eq(trail.join('|'), '更多操作：alpha.md|Beta.MD|更多操作：Beta.MD|delta.md', 'D3 keyboard navigation passes through each row ellipsis trigger before the next file');
    eq(await focusedRowName(), 'delta.md', 'D3 keyboard navigation reaches the closed delta.md main row');
    await p.keyboard.press('Space');
    await p.waitForFunction(() => window.__lqTest.api.getState().title === 'delta.md', null, { timeout: 5000 });
    await mock.sleep(340);
    active = await activeInfo();
    check(active.isProseMirror && active.inEditor, 'D3 keyboard Space on closed row: focus lands on the newly opened editor', JSON.stringify(active));
    eq(await menuOpen(), 0, 'D3 keyboard Space: menu is closed');
    const wsAfterDelta = await mock.workspace();
    check(wsAfterDelta.tabs.filter(tab => tab.path === D).length === 1 && wsAfterDelta.tabs.some(tab => tab.path === D), 'D3 keyboard Space: closed sibling opens in exactly one new tab');
    await p.keyboard.type(' space-new');
    await mock.sleep(200);
    active = await activeInfo();
    check(active.tipText.startsWith(' space-new') && (await mock.markdown()).includes('space-new'), 'D3 keyboard Space: immediate typing including a leading space lands in the new editor', JSON.stringify(active.tipText.slice(0, 60)));
    eq(await menuOpen(), 0, 'D3 keyboard Space: leading space does not reopen the menu');

    // 4) Keyboard Enter on another closed sibling (last row).
    await trigger.focus();
    await p.keyboard.press('ArrowDown');
    await p.waitForSelector('.folder-menu [data-folder-path]');
    await mock.sleep(180);
    for (let step = 0; step < 6; step++) await pressDown();
    await mock.sleep(70);
    eq(await focusedRowName(), 'gamma.md', 'D3 keyboard navigation reaches the closed gamma.md main row');
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => window.__lqTest.api.getState().title === 'gamma.md', null, { timeout: 5000 });
    await mock.sleep(340);
    active = await activeInfo();
    check(active.isProseMirror && active.inEditor, 'D3 keyboard Enter on closed row: focus lands on the newly opened editor', JSON.stringify(active));
    eq(await menuOpen(), 0, 'D3 keyboard Enter on closed row: menu is closed');
    await p.keyboard.type(' enter-new');
    await mock.sleep(200);
    active = await activeInfo();
    check(active.tipText.startsWith(' enter-new') && (await mock.markdown()).includes('enter-new'), 'D3 keyboard Enter on closed row: immediate typing including a leading space lands in the new editor', JSON.stringify(active.tipText.slice(0, 60)));
    eq(await menuOpen(), 0, 'D3 keyboard Enter on closed row: leading space does not reopen the menu');

    // 5) Selecting the already-active row is harmless and still leaves focus in the editor.
    const beforeSelf = await mock.workspace();
    await trigger.click();
    await p.waitForSelector('.folder-menu [data-folder-path]');
    await mock.sleep(180);
    await p.locator('.folder-menu [data-folder-path][data-active="true"]').click();
    await p.waitForFunction(() => !document.querySelector('.folder-menu'), null, { timeout: 5000 });
    await mock.sleep(300);
    active = await activeInfo();
    const afterSelf = await mock.workspace();
    check(afterSelf.tabs.length === beforeSelf.tabs.length && afterSelf.activeTabId === beforeSelf.activeTabId && (await mock.state()).title === 'gamma.md', 'D3 active row: selecting the current row keeps tabs and active document unchanged');
    check(active.isProseMirror && active.inEditor, 'D3 active row: focus returns to the editor', JSON.stringify(active));
    await p.keyboard.type(' self-space');
    await mock.sleep(200);
    active = await activeInfo();
    check(active.tipText.includes('self-space') && (await mock.markdown()).includes('self-space'), 'D3 active row: typing including a leading space continues in the same editor', JSON.stringify(active.tipText.slice(0, 80)));
    eq(await menuOpen(), 0, 'D3 active row: leading space does not reopen the menu');

    // 6) Escape and outside dismissal still return focus to the trigger.
    await trigger.click();
    await p.waitForSelector('.folder-menu [data-folder-path]');
    await mock.sleep(160);
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !document.querySelector('.folder-menu'));
    await mock.sleep(180);
    active = await activeInfo();
    eq(active.id, 'folder-menu-trigger', 'D3 Escape: focus returns to the folder trigger');
    await trigger.click();
    await p.waitForSelector('.folder-menu [data-folder-path]');
    await mock.sleep(160);
    // Radix's modal menu makes the rest of the page inert, so use a raw
    // pointer press outside the portaled menu to exercise outside dismissal.
    await p.mouse.click(24, 320);
    await p.waitForFunction(() => !document.querySelector('.folder-menu'));
    await mock.sleep(240);
    active = await activeInfo();
    eq(active.id, 'folder-menu-trigger', 'D3 outside dismissal: focus returns to the folder trigger');
  } finally {
    await mock.close();
  }
});

// D3 async: a closed sibling needs a real disk read. Until it finishes, focus
// must stay on the folder trigger (never the old editor), typing must not leak
// into the old document, and a failed read must leave focus on the trigger.
await section('folder-menu-async-focus', async () => {
  const mock = await createNativeDesktop();
  try {
    const p = mock.page;
    const dir = path.join(mockRoot, 'focus-menu-async');
    const A = path.join(dir, 'alpha.md');
    const E = path.join(dir, 'epsilon.md');
    const Z = path.join(dir, 'zeta.md');
    mock.setFile(A, 'Alpha body paragraph.\n');
    mock.setFile(E, 'Epsilon body paragraph.\n');
    mock.setFile(Z, 'Zeta body paragraph.\n');
    await p.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    const trigger = p.locator('#folder-menu-trigger');
    await mock.openFileByDialog(A);
    await mock.sleep(220);

    const activeInfo = () => p.evaluate(() => {
      const el = document.activeElement;
      return {
        tag: el?.tagName ?? null,
        id: el?.id ?? '',
        inEditor: Boolean(el && (el.closest?.('.tiptap') || el.id === 'source-editor')),
        isProseMirror: Boolean(el?.classList?.contains('ProseMirror')),
        tipText: document.querySelector('.tiptap')?.textContent ?? '',
        title: window.__lqTest.api.getState().title,
      };
    });
    const openRow = async (name: string | RegExp) => {
      await trigger.click();
      await p.waitForSelector('.folder-menu [data-folder-path]');
      await mock.sleep(140);
      await p.locator('.folder-menu [data-folder-path]', { hasText: name }).click();
      await p.waitForFunction(() => !document.querySelector('.folder-menu'), null, { timeout: 3000 });
    };

    // 1) Slow successful read: focus stays on the trigger while the gate holds.
    const gate = nativeDeferred();
    let reads = 0;
    mock.beforeInvoke = async (cmd, args, _mock) => {
      if (cmd === 'read_markdown_file' && args.path === E) {
        reads += 1;
        await gate.promise;
      }
    };
    await openRow('epsilon.md');
    await p.waitForFunction(() => document.activeElement?.id === 'folder-menu-trigger', null, { timeout: 3000 });
    let active = await activeInfo();
    check(active.id === 'folder-menu-trigger' && !active.inEditor, 'D3 async pending: focus stays on the folder trigger, never the old editor', JSON.stringify(active));
    eq(reads, 1, 'D3 async pending: epsilon read is really blocked at the gate');
    eq((await mock.workspace()).tabs.some(tab => tab.path === E), false, 'D3 async pending: epsilon tab is not mounted before the read completes');
    await p.keyboard.type('LEAK');
    await mock.sleep(180);
    active = await activeInfo();
    const pendingState = await mock.state();
    const pendingWs = await mock.workspace();
    const pendingAlpha = pendingWs.tabs.find(tab => tab.path === A);
    check(active.id === 'folder-menu-trigger' && !active.inEditor && active.tipText.startsWith('Alpha body paragraph.') && !active.tipText.includes('LEAK'), 'D3 async pending: typing LEAK during the read does not reach the old editor', JSON.stringify(active));
    check(pendingState.title === 'alpha.md' && pendingState.isDirty === false && pendingAlpha?.isDirty === false && !(pendingAlpha?.draftMarkdown ?? '').includes('LEAK'), 'D3 async pending: alpha stays clean and unchanged while epsilon loads', JSON.stringify({ title: pendingState.title, dirty: pendingState.isDirty, alpha: pendingAlpha }));

    gate.resolve();
    await p.waitForFunction(() => window.__lqTest.api.getState().title === 'epsilon.md', null, { timeout: 5000 });
    await mock.sleep(220);
    active = await activeInfo();
    const afterWs = await mock.workspace();
    const alphaTab = afterWs.tabs.find(tab => tab.path === A);
    const epsilonTab = afterWs.tabs.find(tab => tab.path === E);
    check(active.isProseMirror && active.inEditor && active.title === 'epsilon.md', 'D3 async release: the newly mounted epsilon editor receives focus', JSON.stringify(active));
    check(alphaTab?.isDirty === false && !(alphaTab?.draftMarkdown ?? '').includes('LEAK') && (alphaTab?.draftMarkdown ?? '').includes('Alpha body paragraph.'), 'D3 async release: alpha remains clean with no leaked LEAK text', JSON.stringify(alphaTab));
    check(epsilonTab?.isDirty === false && !(epsilonTab?.draftMarkdown ?? '').includes('LEAK') && (epsilonTab?.draftMarkdown ?? '').includes('Epsilon body paragraph.'), 'D3 async release: epsilon opens clean and did not receive the earlier LEAK input', JSON.stringify(epsilonTab));
    eq(afterWs.tabs.filter(tab => tab.path === E).length, 1, 'D3 async release: epsilon opens in exactly one tab');
    eq(await p.locator('.folder-menu').count(), 0, 'D3 async release: menu stays closed');

    // 2) Failed read: toast is shown, focus returns to the trigger, alpha stays clean.
    await p.locator('.tab-item', { hasText: 'alpha.md' }).click();
    await p.waitForFunction(() => window.__lqTest.api.getState().title === 'alpha.md', null, { timeout: 5000 });
    await mock.sleep(180);
    mock.beforeInvoke = async (cmd, args, _mock) => {
      if (cmd === 'read_markdown_file' && args.path === Z) {
        await mock.sleep(120);
        throw '模拟同目录读取失败';
      }
    };
    await openRow('zeta.md');
    await p.waitForFunction(() => document.activeElement?.id === 'folder-menu-trigger', null, { timeout: 3000 });
    await p.waitForFunction(() => Array.from(document.querySelectorAll('.toast')).some(el => el.textContent?.includes('打开失败')), null, { timeout: 4000 });
    await mock.sleep(140);
    active = await activeInfo();
    const failState = await mock.state();
    const failWs = await mock.workspace();
    const failAlpha = failWs.tabs.find(tab => tab.path === A);
    const failToasts = await mock.toastTexts();
    check(active.id === 'folder-menu-trigger' && !active.inEditor && active.tipText.startsWith('Alpha body paragraph.') && !active.tipText.includes('LEAK'), 'D3 read failure: focus returns to the folder trigger and typing never reached alpha', JSON.stringify(active));
    check(failToasts.some(text => text.includes('打开失败') && text.includes('模拟同目录读取失败')), 'D3 read failure: user sees the open-failed toast', JSON.stringify(failToasts));
    check(failState.title === 'alpha.md' && failState.isDirty === false && failAlpha?.isDirty === false && !(failAlpha?.draftMarkdown ?? '').includes('LEAK'), 'D3 read failure: alpha remains the active clean document', JSON.stringify({ title: failState.title, dirty: failState.isDirty, alpha: failAlpha }));
    check(!failWs.tabs.some(tab => tab.path === Z) && failWs.tabs.filter(tab => tab.path === E).length === 1, 'D3 read failure: no zeta tab is created and epsilon is untouched', JSON.stringify(failWs.tabs.map(tab => tab.path)));

    // 3) A late read from an earlier pick must not override a later user choice.
    const ETA = path.join(dir, 'eta.md');
    mock.setFile(ETA, 'Eta body paragraph.\n');
    const staleGate = nativeDeferred();
    mock.beforeInvoke = async (cmd, args, _mock) => {
      if (cmd === 'read_markdown_file' && args.path === ETA) await staleGate.promise;
    };
    await openRow(/^eta\.md$/);
    await p.waitForFunction(() => document.activeElement?.id === 'folder-menu-trigger', null, { timeout: 3000 });
    await p.locator('.tab-item', { hasText: 'epsilon.md' }).click();
    await p.waitForFunction(() => window.__lqTest.api.getState().title === 'epsilon.md', null, { timeout: 5000 });
    await mock.sleep(160);
    staleGate.resolve();
    await mock.sleep(450);
    active = await activeInfo();
    const supersededWs = await mock.workspace();
    check(
      active.title === 'epsilon.md' && active.isProseMirror && active.inEditor && !supersededWs.tabs.some(tab => tab.path === ETA),
      'D3 async superseded: switching to another tab during eta loading keeps epsilon active and eta unopened',
      JSON.stringify({ active, tabs: supersededWs.tabs.map(tab => tab.path) }),
    );

    // 4) ABA: leaving alpha and returning to alpha must not revive the old pick.
    const THETA = path.join(dir, 'theta.md');
    mock.setFile(THETA, 'Theta body paragraph.\n');
    const abaGate = nativeDeferred();
    mock.beforeInvoke = async (cmd, args, _mock) => {
      if (cmd === 'read_markdown_file' && args.path === THETA) await abaGate.promise;
    };
    await p.locator('.tab-item', { hasText: 'alpha.md' }).click();
    await p.waitForFunction(() => window.__lqTest.api.getState().title === 'alpha.md', null, { timeout: 5000 });
    await mock.sleep(180);
    await openRow(/^theta\.md$/);
    await p.waitForFunction(() => document.activeElement?.id === 'folder-menu-trigger', null, { timeout: 3000 });
    await p.locator('.tab-item', { hasText: 'epsilon.md' }).click();
    await p.waitForFunction(() => window.__lqTest.api.getState().title === 'epsilon.md', null, { timeout: 5000 });
    await mock.sleep(140);
    await p.locator('.tab-item', { hasText: 'alpha.md' }).click();
    await p.waitForFunction(() => window.__lqTest.api.getState().title === 'alpha.md', null, { timeout: 5000 });
    await mock.sleep(160);
    const abaReturned = await activeInfo();
    abaGate.resolve();
    await mock.sleep(500);
    active = await activeInfo();
    const abaWs = await mock.workspace();
    check(
      abaReturned.title === 'alpha.md' && active.title === 'alpha.md' && active.isProseMirror && active.inEditor &&
        abaWs.activeTabId === abaWs.tabs.find(tab => tab.path === A)?.id && !abaWs.tabs.some(tab => tab.path === THETA),
      'D3 async ABA: alpha -> epsilon -> alpha does not revive the stale theta read; alpha stays active/focused and theta unopened',
      JSON.stringify({ abaReturned, active, activeTabId: abaWs.activeTabId, tabs: abaWs.tabs.map(tab => tab.path) }),
    );
  } finally {
    await mock.close();
  }
});
