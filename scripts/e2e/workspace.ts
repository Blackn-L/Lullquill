import path from 'node:path';
import {
  check, editKeys, eq, insert, markdown, menuItem, openMenu, page, press, readManifestFor,
  recoveryMap, resetClean, resetFreshWelcome, required, section, shots, sleep, state, storedRecentFiles,
  workspaceState,
} from './harness.ts';

await section('tabs-and-session', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });
  await resetClean();
  await sleep(120);
  const ws0 = await workspaceState();
  eq(ws0.tabs.length, 1, 'starts with one explicit empty tab');
  eq(ws0.activeTabId, ws0.tabs[0].id, 'workspace reports the active tab id');
  const firstId = ws0.tabs[0].id;

  eq(await page.locator('#tab-bar').isVisible(), true, 'tab bar always visible');
  eq(await page.locator('#tab-bar').getAttribute('role'), 'tablist', 'tab bar is a tablist');
  eq(await page.locator('.tab-item').count(), 1, 'one tab item rendered');
  eq(await page.locator('.tab-item.is-active').getAttribute('data-tab-id'), firstId, 'active tab carries its id');
  eq(await page.locator('.tab-item.is-active').getAttribute('role'), 'tab', 'tab item uses role=tab');
  eq(await page.locator('.tab-item.is-active').getAttribute('aria-selected'), 'true', 'active tab sets aria-selected');
  eq(await page.locator('[data-tab-action="new"]').isVisible(), true, 'new-tab button visible');
  eq(await page.locator('.tab-close').count(), 1, 'each tab exposes a close button');
  eq(await page.locator('.tab-item.is-dirty').count(), 0, 'fresh tab is not dirty');
  const tabBarHeight = await page.locator('#tab-bar').evaluate(el => el.getBoundingClientRect().height);
  check(tabBarHeight >= 30 && tabBarHeight <= 40, 'tab bar is quiet and compact', String(tabBarHeight));
  const tabBg = await page.locator('#tab-bar').evaluate(el => getComputedStyle(el).backgroundColor);
  eq(tabBg, 'rgb(246, 248, 250)', 'tab bar is tokenized for the light theme');

  await page.locator('.tiptap').click();
  await insert('第一页独有的内容');
  await sleep(140);
  let ws = await workspaceState();
  eq(ws.tabs[0].isDirty, true, 'typing marks active tab dirty in workspace state');
  check((await page.locator('.tab-item.is-active').getAttribute('class'))?.includes('is-dirty'), 'active tab shows dirty class');
  eq(await page.locator('.tab-item.is-active .tab-dirty').isVisible(), true, 'active tab dirty indicator visible');
  check(((await page.locator('.tab-item.is-active').getAttribute('title')) || '').includes('未保存'), 'tab title attribute marks unsaved');

  await press('ControlOrMeta+n');
  await sleep(180);
  ws = await workspaceState();
  eq(ws.tabs.length, 2, 'Ctrl+N adds a tab while keeping the first');
  const secondId = ws.tabs[1].id;
  eq(ws.activeTabId, secondId, 'new tab becomes active');
  eq(await page.locator('.tab-item').count(), 2, 'two tab items rendered');
  eq(await page.locator('.tab-item.is-active').getAttribute('data-tab-id'), secondId, 'second tab is marked active');
  eq((await state()).isDirty, false, 'new tab starts clean');
  eq(await markdown(), '', 'new tab is empty');
  eq((await state()).path, null, 'new tab is untitled');
  check(((await page.locator(`.tab-item[data-tab-id="${firstId}"]`).getAttribute('class')) || '').includes('is-dirty'), 'inactive first tab keeps its dirty indicator');

  await press('ControlOrMeta+n');
  await sleep(120);
  eq((await workspaceState()).tabs.length, 2, 'Ctrl+N reuses an active untouched empty untitled tab');
  eq((await workspaceState()).activeTabId, secondId, 'reuse keeps the same active tab');
  await page.locator('[data-tab-action="new"]').click();
  await sleep(120);
  eq((await workspaceState()).tabs.length, 2, '+ button reuses an untouched empty tab (clean reuse path only; creation is covered by tab-new-button-native)');

  await page.locator('.tiptap').click();
  await insert('第二页独立内容');
  await sleep(140);
  ws = await workspaceState();
  eq(ws.tabs.find(tab => tab.id === firstId)?.isDirty, true, 'first tab remains dirty after typing in second');
  eq(ws.tabs.find(tab => tab.id === secondId)?.isDirty, true, 'second tab dirty');
  eq(await page.locator('.tab-item.is-dirty').count(), 2, 'both tabs show dirty indicators');

  await page.locator(`.tab-item[data-tab-id="${firstId}"] .tab-title`).click();
  await sleep(260);
  eq((await workspaceState()).activeTabId, firstId, 'clicking first tab activates it');
  const firstMd = await markdown();
  check(firstMd.includes('第一页独有的内容') && !firstMd.includes('第二页独立内容'), 'first tab shows only its own content', firstMd);
  eq((await state()).isDirty, true, 'first tab restores its dirty state');
  ws = await workspaceState();
  check(ws.tabs.find(tab => tab.id === secondId)?.draftMarkdown.includes('第二页独立内容'), 'outgoing dirty tab draft flushed to canonical Markdown', JSON.stringify(ws.tabs.map(tab => tab.draftMarkdown)));

  await press('Control+Tab');
  await sleep(260);
  eq((await workspaceState()).activeTabId, secondId, 'Ctrl+Tab cycles to the next tab');
  const secondMd = await markdown();
  check(secondMd.includes('第二页独立内容') && !secondMd.includes('第一页独有的内容'), 'second tab shows only its own content', secondMd);
  await press('Control+Shift+Tab');
  await sleep(260);
  eq((await workspaceState()).activeTabId, firstId, 'Ctrl+Shift+Tab cycles to the previous tab');
  check((await markdown()).includes('第一页独有的内容'), 'first content intact after keyboard cycling');

  // Caret metadata is saved and restored across a tab round trip.
  const caretSet = await page.evaluate(() => {
    const e = window.__lqTest.editor;
    e.commands.setTextSelection(3);
    return e.state.selection.from;
  });
  eq(caretSet, 3, 'setup placed caret inside first tab');
  await sleep(360);
  let stored = await readManifestFor(page);
  check(stored && stored.tabs.find(tab => tab.id === firstId)?.selection?.from === 3, 'cursor metadata persisted in workspace session', JSON.stringify(stored));
  await page.locator(`.tab-item[data-tab-id="${secondId}"]`).click();
  await sleep(220);
  await page.locator(`.tab-item[data-tab-id="${firstId}"]`).click();
  await sleep(280);
  eq(await page.evaluate(() => window.__lqTest.editor.state.selection.from), 3, 'caret restored when returning to the rich tab');
  eq((await state()).isDirty, true, 'first tab still dirty after round trip');

  await openMenu('文件');
  check((await menuItem('file.new').innerText()).includes('新建标签页'), 'file menu new item labels tab creation');
  eq(await menuItem('file.recent').count(), 1, 'file menu exposes recent files');
  await press('Escape');
  await sleep(100);
  await openMenu('文件');
  await menuItem('file.recent').click();
  await sleep(240);
  eq((await page.locator('.modal-title').textContent())?.trim(), '快速打开', 'quick open dialog opens from the File menu');
  eq(await page.locator('.recent-item').getAttribute('data-tab-id'), secondId, 'the other draft is available without recent files');
  eq(await page.locator('[data-action="clear-recent"]').isDisabled(), true, 'clear recents is disabled for an empty list');
  await page.locator('.modal--quick-open .modal-x').click();
  await sleep(140);
  eq(await page.locator('.modal-card').count(), 0, 'recent files dialog closes');

  stored = await readManifestFor(page);
  check(stored && stored.version === 1 && stored.tabs.length === 2 && stored.activeTabId === firstId && typeof stored.savedAt === 'number', 'workspace manifest has version/tabs/activeTabId/savedAt', JSON.stringify(stored));
  const rawWorkspace = await page.evaluate(() => localStorage.getItem('lullquill.workspace.v1') || '');
  check(!rawWorkspace.includes('第一页独有的内容') && !rawWorkspace.includes('第二页独立内容'), 'workspace localStorage contains no document bodies');
  check(stored?.tabs.every(tab => !('content' in tab) && !('baselineMarkdown' in tab) && !('draftMarkdown' in tab)), 'workspace tabs store metadata only');

  await sleep(1500);
  const rec = await recoveryMap();
  const r1 = rec[firstId];
  const r2 = rec[secondId];
  check(Boolean(r1 && r2), 'both dirty tabs have recovery snapshots', JSON.stringify(Object.keys(rec)));
  check(r1.id === firstId && r1.path === null && r1.title === '未命名' && typeof r1.updatedAt === 'number' && r1.content.includes('第一页独有的内容'), 'first recovery snapshot has id/path/title/content/updatedAt', JSON.stringify(r1));
  check(r2.content.includes('第二页独立内容'), 'second recovery snapshot contains its own draft', JSON.stringify(r2));

  // Closing an inactive dirty tab activates it first and prompts for that tab.
  await page.locator(`.tab-close[data-tab-id="${secondId}"]`).click();
  await sleep(240);
  eq((await page.locator('.modal-title').textContent())?.trim(), '要保存对“未命名”的更改吗？', 'closing an inactive dirty tab confirms for that tab');
  eq((await workspaceState()).activeTabId, secondId, 'closing dirty inactive tab activates it before prompting');
  eq(await page.locator('.tab-item').count(), 2, 'tabs remain while confirm is open');
  await page.locator('.modal-footer [data-action="cancel"]').click();
  await sleep(160);
  eq(await page.locator('.modal-card').count(), 0, 'cancel closes the unsaved dialog');
  eq((await workspaceState()).tabs.length, 2, 'cancel keeps both tabs');

  await press('ControlOrMeta+w');
  await sleep(220);
  eq((await page.locator('.modal-title').textContent())?.trim(), '要保存对“未命名”的更改吗？', 'Ctrl+W asks before closing a dirty tab');
  await page.locator('.modal-footer [data-action="discard"]').click();
  await sleep(320);
  let wsAfter = await workspaceState();
  eq(wsAfter.tabs.length, 1, 'discard closes only the chosen dirty tab');
  eq(wsAfter.activeTabId, firstId, 'remaining tab becomes active');
  eq(wsAfter.tabs[0].id, firstId, 'first tab survived');
  check((await markdown()).includes('第一页独有的内容'), 'remaining dirty tab content intact');
  let recAfter = await recoveryMap();
  eq(Boolean(recAfter[secondId]), false, 'discarding a closed tab deletes its recovery snapshot');
  check(Boolean(recAfter[firstId]), 'the other tab recovery snapshot remains');

  await page.locator('.tab-close[data-active="true"]').click();
  await sleep(200);
  await page.locator('.modal-footer [data-action="discard"]').click();
  await sleep(340);
  wsAfter = await workspaceState();
  eq(wsAfter.tabs.length, 1, 'closing the last tab creates one fresh tab');
  check(wsAfter.activeTabId === wsAfter.tabs[0].id && wsAfter.tabs[0].id !== firstId, 'fresh tab has a new id');
  eq(wsAfter.tabs[0].isDirty, false, 'fresh replacement tab is clean');
  eq(await markdown(), '', 'fresh replacement tab is empty');
  recAfter = await recoveryMap();
  eq(Boolean(recAfter[firstId]), false, 'closing last dirty tab discards its recovery snapshot');

  // Clean explicit untitled empty tabs restore by id across reload.
  const freshId = wsAfter.activeTabId;
  await sleep(180);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.tiptap');
  await page.waitForFunction(() => window.__lullquill?.getWorkspaceState().ready === true);
  await sleep(200);
  const restored = await workspaceState();
  eq(restored.tabs.length, 1, 'clean untitled session restores one tab');
  eq(restored.activeTabId, freshId, 'clean session restores saved active tab id');
  eq(restored.tabs[0].isDirty, false, 'restored clean tab remains clean');
  eq(await markdown(), '', 'restored clean untitled tab is empty');
  eq(await page.locator('.modal-card').count(), 0, 'no recovery prompt for a clean session');
});

await section('recent-files-dialog', async () => {
  await resetFreshWelcome();
  const now = Date.now();
  const seeded = [
    { path: 'C:\\Notes\\Plan.md', title: 'Plan.md', openedAt: now - 90000 },
    { path: 'C:\\Notes\\Spec.md', title: 'Spec.md', openedAt: now - 5000 },
  ];
  await page.evaluate(({ entries }) => {
    localStorage.setItem('lullquill.recent.v1', JSON.stringify(entries));
  }, { entries: seeded });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.tiptap');
  await page.waitForFunction(() => window.__lullquill?.getWorkspaceState().ready === true);
  await sleep(180);
  const ws = await workspaceState();
  eq(ws.recentFiles.length, 2, 'recent list hydrates from its local key');
  eq(ws.recentFiles[0].title, 'Spec.md', 'recent list is ordered newest first');
  eq(ws.recentFiles[1].path, 'C:\\Notes\\Plan.md', 'recent entry keeps its full path');
  await openMenu('文件');
  await menuItem('file.recent').click();
  await sleep(260);
  eq((await page.locator('.modal-title').textContent())?.trim(), '快速打开', 'quick open dialog title');
  eq(await page.locator('.recent-item').count(), 2, 'recent dialog lists stored entries');
  eq((await page.locator('.recent-item').first().locator('.recent-item__title').textContent())?.trim(), 'Spec.md', 'recent dialog shows newest title first');
  eq(await page.locator('.recent-item__path').first().textContent(), 'C:\\Notes', 'quick open shows the parent directory below the filename');
  eq(await page.locator('.recent-item').first().getAttribute('title'), 'C:\\Notes\\Spec.md', 'quick open retains the full path on hover');
  check(((await page.locator('.recent-item').first().locator('.recent-item__time').textContent()) || '').trim().length >= 8, 'recent dialog shows formatted time');
  eq(await page.locator('[data-action="clear-recent"]').isDisabled(), false, 'clear recents enabled with entries');
  await page.screenshot({ path: path.join(shots, '104-recent-files-dialog.png') });
  await page.locator('[data-action="clear-recent"]').click();
  await sleep(180);
  eq(await page.locator('.recent-item').count(), 0, 'clear removes all recent entries from the dialog');
  check((await page.locator('.recent-empty').innerText()).includes('暂无最近文件'), 'clear leaves the empty state visible');
  eq(await page.locator('[data-action="clear-recent"]').isDisabled(), true, 'clear disables itself once empty');
  eq((await workspaceState()).recentFiles.length, 0, 'clear updates app recent state');
  const storedRecent = await storedRecentFiles(page);
  check(Array.isArray(storedRecent) && storedRecent.length === 0, 'clear persists an empty recent list');
  await page.locator('.modal--quick-open .modal-x').click();
  await sleep(140);
  eq(await page.locator('.modal-card').count(), 0, 'recent dialog closes after clearing');
});

await section('recovery-drafts', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });
  await resetClean();
  let ws = await workspaceState();
  const draftId = required(ws.activeTabId, 'active tab id');
  await page.locator('.tiptap').click();
  await insert('崩溃前尚未保存的草稿内容');
  await sleep(160);
  eq((await state()).isDirty, true, 'draft is dirty before crash simulation');
  eq(Boolean((await recoveryMap())[draftId]), false, 'no recovery snapshot before debounce elapses');
  await sleep(1380);
  let rec = await recoveryMap();
  check(Boolean(rec[draftId]) && rec[draftId].content.includes('崩溃前尚未保存的草稿内容'), 'autosave writes a local recovery draft after idle debounce', JSON.stringify(rec));
  const rawWorkspace = await page.evaluate(() => localStorage.getItem('lullquill.workspace.v1') || '');
  check(!rawWorkspace.includes('崩溃前尚未保存的草稿内容'), 'dirty content is not duplicated into the workspace manifest');

  // Simulated crash: reload without saving; the recovery store survives.
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.modal-card', { timeout: 6000 });
  await sleep(140);
  eq((await page.locator('.modal-title').textContent())?.trim(), '发现未保存的草稿', 'recovery prompt appears after reload of an autosaved dirty tab');
  const promptText = await page.locator('.modal-card').innerText();
  check(promptText.includes('崩溃前尚未保存的草稿内容') && promptText.includes('未命名'), 'recovery prompt explains recovered draft with title and preview', promptText.slice(0, 280));
  check(promptText.includes('草稿保存于'), 'recovery prompt shows saved time');
  eq(await page.locator('[data-action="restore"]').isVisible(), true, 'restore draft action visible');
  check(((await page.locator('[data-action="restore"]').getAttribute('class')) || '').includes('btn--primary'), 'restore draft is the primary action');
  eq(await page.locator('[data-action="discard"]').count(), 1, 'discard draft action present');
  await page.screenshot({ path: path.join(shots, '100-recovery-draft-dialog.png') });

  await page.locator('[data-action="restore"]').click();
  await sleep(420);
  eq(await page.locator('.modal-card').count(), 0, 'restore closes recovery dialog');
  ws = await workspaceState();
  eq(ws.tabs.length, 1, 'recovered draft reuses placeholder as the single tab');
  eq(ws.tabs[0].id, draftId, 'recovered tab keeps snapshot id');
  eq(ws.tabs[0].isDirty, true, 'recovered draft is dirty in workspace state');
  eq((await state()).isDirty, true, 'recovered active doc reports unsaved');
  eq((await state()).path, null, 'recovered untitled draft has no native path');
  check((await markdown()).includes('崩溃前尚未保存的草稿内容'), 'recovered content is mounted in the editor');
  check(Boolean((await recoveryMap())[draftId]?.content.includes('崩溃前尚未保存的草稿内容')), 'recovery snapshot kept while restored draft remains dirty');

  // Autosave continues for restored drafts.
  await page.locator('.tiptap').click();
  await press(editKeys.documentEnd);
  await insert('，继续补充的一句话');
  await sleep(1420);
  rec = await recoveryMap();
  check(Boolean(rec[draftId]?.content.includes('继续补充的一句话')), 'restored draft continues to autosave new edits', JSON.stringify(rec[draftId]));
  await page.screenshot({ path: path.join(shots, '101-recovered-draft-restored.png') });

  // Crash again, then discard this time.
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.modal-card', { timeout: 6000 });
  await sleep(140);
  await page.locator('[data-action="discard"]').click();
  await sleep(340);
  eq(await page.locator('.modal-card').count(), 0, 'discard closes recovery dialog');
  rec = await recoveryMap();
  eq(Boolean(rec[draftId]), false, 'discard deletes the recovery snapshot');
  ws = await workspaceState();
  check(ws.tabs.length === 1 && ws.tabs[0].isDirty === false, 'discard leaves a clean untitled tab');
  eq((await state()).isDirty, false, 'discard leaves clean active state');
  check(!(await markdown()).includes('崩溃前尚未保存的草稿内容'), 'discarded draft is not present in editor');

  // Several recovery drafts are offered one after another, newest first.
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('多草稿一：先写的');
  await sleep(100);
  await press('ControlOrMeta+n');
  await sleep(200);
  await page.locator('.tiptap').click();
  await insert('多草稿二：后写的');
  await sleep(1460);
  ws = await workspaceState();
  eq(ws.tabs.length, 2, 'two dirty drafts prepared for sequential recovery');
  const multiIds = ws.tabs.map(tab => tab.id);
  rec = await recoveryMap();
  check(multiIds.every(id => Boolean(rec[id])), 'both dirty tabs have snapshots for multi-draft recovery', JSON.stringify(Object.keys(rec)));
  const ordered = [rec[multiIds[0]], rec[multiIds[1]]].sort((a, b) => b.updatedAt - a.updatedAt);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.modal-card', { timeout: 6000 });
  await sleep(150);
  check((await page.locator('.modal-card').innerText()).includes(ordered[0].content.trim()), 'newest recovery draft is offered first');
  await page.locator('[data-action="restore"]').click();
  await sleep(300);
  eq(await page.locator('.modal-card').count(), 1, 'next recovery prompt appears sequentially after restore');
  check((await page.locator('.modal-card').innerText()).includes(ordered[1].content.trim()), 'second prompt shows the remaining draft');
  await page.locator('[data-action="discard"]').click();
  await sleep(340);
  eq(await page.locator('.modal-card').count(), 0, 'sequential recovery prompts finish');
  ws = await workspaceState();
  eq(ws.tabs.length, 1, 'only the restored draft remains after discarding the other');
  eq(ws.tabs[0].id, ordered[0].id, 'newest snapshot restored with its id');
  eq(ws.tabs[0].isDirty, true, 'restored multi-draft tab is dirty and active');
  check((await markdown()).includes(ordered[0].content.trim()), 'restored multi-draft content is mounted');
  rec = await recoveryMap();
  check(Boolean(rec[ordered[0].id]) && !rec[ordered[1].id], 'restored snapshot is kept and discarded snapshot deleted');
});

await section('autosave-max-interval', async () => {
  await resetClean();
  const id = required((await workspaceState()).activeTabId, 'active tab id');
  await page.locator('.tiptap').click();
  const started = Date.now();
  const periodic = [];
  let lastSeen = null;
  await page.keyboard.insertText('起');
  // 31 edits at ~340ms cadence never leave a 1.2s idle gap until after 10s.
  for (let i = 0; i < 31; i += 1) {
    await page.keyboard.insertText(`段${i}。`);
    await sleep(340);
    const snap = (await recoveryMap())[id];
    if (snap && snap.updatedAt !== lastSeen) {
      lastSeen = snap.updatedAt;
      periodic.push({ elapsed: Date.now() - started, updatedAt: snap.updatedAt, content: snap.content });
    }
  }
  check(periodic.length >= 2, 'continuous typing writes recovery snapshots across multiple max-interval windows', JSON.stringify(periodic.map(item => item.elapsed)));
  if (periodic.length >= 2) {
    check(periodic[0].elapsed >= 4500 && periodic[0].elapsed <= 6200, 'first periodic snapshot lands at the 5s max wait despite no idle pause', String(periodic[0].elapsed));
    const gap = periodic[1].elapsed - periodic[0].elapsed;
    check(gap >= 4300 && gap <= 5700, 'second periodic snapshot follows the first within one max-interval window', String(gap));
    check(periodic[0].content.includes('起') && periodic[1].content.includes('段20'), 'periodic snapshots contain content typed before each window', JSON.stringify({ first: periodic[0].content.slice(0, 24), secondLen: periodic[1].content.length }));
  }
  await page.keyboard.insertText('尾段落盘标记');
  const lastEditAt = Date.now();
  await sleep(1450);
  const finalSnap = (await recoveryMap())[id];
  check(Boolean(finalSnap?.content.includes('尾段落盘标记')), 'short pause after continuous typing writes a trailing snapshot with the final text', JSON.stringify(finalSnap?.content.slice(-30)));
  check(Boolean(periodic.length && finalSnap && finalSnap.updatedAt > periodic[periodic.length - 1].updatedAt), 'trailing snapshot is newer than the last periodic snapshot');
  check(Boolean(finalSnap && finalSnap.updatedAt - lastEditAt >= 950 && finalSnap.updatedAt - lastEditAt <= 2300), 'trailing snapshot lands about 1.2s after the last edit', String(finalSnap ? finalSnap.updatedAt - lastEditAt : 'missing'));
});
