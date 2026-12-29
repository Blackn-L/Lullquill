import { check, createNativeDesktop, eq, nativeDeferred, readManifestFor, section, url } from './harness.ts';

await section('desktop-startup-single-instance', async () => {
  const mock = await createNativeDesktop();
  const readGate = nativeDeferred();
  try {
    const p = mock.page;
    await p.addInitScript(() => Object.defineProperty(navigator, 'platform', { value: 'Win32' }));
    const first = 'C:\\笔记\\第一篇.md';
    const second = 'C:\\笔记\\第二篇.md';
    const third = 'C:\\笔记\\第三篇.md';
    const last = 'C:\\笔记\\最后 一篇.md';
    for (const path of [first, second, third, last]) mock.setFile(path, '# ' + mock.basename(path));
    const launch = async (...paths: string[]) => {
      mock.pendingOpenFiles.push(...paths);
      if (!await mock.emitNativeEvent('open-files-available')) throw new Error('missing open-files listener');
    };
    const waitForFile = (path: string) => p.waitForFunction(
      target => window.__lqTest.api.getState().path === target, path, { timeout: 5000 });
    const reads = () => mock.calls.flatMap(call => call.cmd === 'read_markdown_file' ? [call.args.path] : []);
    mock.pendingOpenFiles.push(first, second);
    mock.beforeInvoke = async (cmd, args, _mock) => {
      if (cmd === 'read_markdown_file' && args.path === second) await readGate.promise;
    };
    await p.goto(url, { waitUntil: 'networkidle' });
    await waitForFile(first);
    await p.locator('.tiptap').click();
    await p.keyboard.insertText('未保存的修改');
    await launch('C:\\笔记\\missing.md', third);
    await launch('c:/笔记/第一篇.md');
    eq(reads().join(','), [first, second].join(','), 'later launches wait for a slow startup read');
    readGate.resolve();
    await p.waitForFunction(target => {
      const api = window.__lqTest.api;
      return api.getWorkspaceState().tabs.length === 3 && api.getState().path === target;
    }, first, { timeout: 5000 });
    const workspace = await mock.workspace();
    eq(workspace.tabs.map(tab => tab.path).join(','), [first, second, third].join(','), 'launches share ordered tabs and skip unreadable files');
    eq(reads().length, 4, 'a duplicate Windows path switches back without reading from disk');
    check((await mock.markdown()).includes('未保存的修改') && (await mock.state()).isDirty, 'reactivating a dirty tab preserves its draft');

    await p.locator('#menubar-button-help').click();
    await p.locator('[data-menu-item="help.about"]').click();
    await p.locator('.modal-card').waitFor();
    await launch(last);
    check(await mock.waitUntil(() => !mock.pendingOpenFiles.length), 'a launch during a dialog is received');
    eq((await mock.state()).path, first, 'the dialog retains its original document');
    await p.keyboard.press('Escape');
    await waitForFile(last);
    eq((await mock.workspace()).tabs.length, 4, 'queued file opens after dismissal');

    await mock.requestSystemClose();
    const cancel = p.locator('.modal-footer [data-action="cancel"]');
    await cancel.waitFor();
    await launch(second);
    check(await mock.waitUntil(() => !mock.pendingOpenFiles.length), 'a launch during close confirmation is received');
    eq((await mock.state()).path, first, 'the dirty tab remains selected for close confirmation');
    await cancel.click();
    await waitForFile(second);
    eq((await mock.workspace()).tabs.length, 4, 'cancelling close resumes the queued launch in the same workspace');
    eq(mock.writeCalls().length, 0, 'launches never save over the draft');
  } finally {
    readGate.resolve();
    await mock.close();
  }
});

await section('desktop-startup-race', async () => {
  const mock = await createNativeDesktop();
  try {
    const p = mock.page;
    const A = 'C:\\old\\A.md';
    const B = 'C:\\old\\B.md';
    const C = 'C:\\old\\C.md';
    await p.addInitScript(() => {
      let nextId = 0;
      try {
        Object.defineProperty(Crypto.prototype, 'randomUUID', {
          configurable: true,
          value: () => `det-${nextId++}`,
        });
      } catch {}
    });
    mock.setFile(A, '# A\n\ndisk A version\n');
    mock.setFile(B, '# B\n\ndisk B version\n');
    mock.setFile(C, '# C\n\ndisk C original\n');
    await p.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    const initial = await mock.workspace();
    eq(initial.tabs[0].id, 'det-0', 'deterministic first id assigned to fresh welcome placeholder');

    // Seed the old session and recovery store only after the first boot.
    mock.recovery.set('det-0', { id: 'det-0', path: A, title: 'A.md', content: '# A\n\nOLD CRASH DRAFT MUST NOT WIN\n', updatedAt: 9000 });
    mock.recovery.set('old-b', { id: 'old-b', path: B, title: 'B.md', content: '# B\n\nOld B recovered draft\n', updatedAt: 5000 });
    mock.recovery.set('orphan-draft', { id: 'orphan-draft', path: null, title: 'Orphan', content: 'orphan body\n', updatedAt: 4000 });
    const seededWorkspace = {
      version: 1,
      tabs: [
        { id: 'det-0', path: A, title: 'A.md' },
        { id: 'old-b', path: B, title: 'B.md' },
      ],
      activeTabId: 'det-0',
      savedAt: 1,
    };
    await p.evaluate(data => {
      localStorage.clear();
      localStorage.setItem('lullquill.workspace.v1', JSON.stringify(data));
    }, seededWorkspace);
    const staleList = Array.from(mock.recovery.values()).map(snapshot => ({ ...snapshot })).sort((a, b) => b.updatedAt - a.updatedAt);
    const listGate = nativeDeferred();
    const listSeen = nativeDeferred();
    const readBGate = nativeDeferred();
    const readBSeen = nativeDeferred();
    mock.beforeInvoke = async (cmd, args, m) => {
      if (cmd === 'list_recovery_snapshots' && !listSeen.claimed) {
        listSeen.claimed = true;
        // Simulate a slow backend scan whose result predates edits saved while it was in flight.
        m.listOverride = structuredClone(staleList);
        listSeen.resolve();
        await listGate.promise;
      }
      if (cmd === 'read_markdown_file' && args.path === B) {
        readBSeen.resolve();
        await readBGate.promise;
      }
    };

    await p.reload({ waitUntil: 'networkidle' });
    await listSeen.promise;
    await p.waitForSelector('.tiptap');
    await p.waitForFunction(() => window.__lullquill?.getWorkspaceState().ready === false, null, { timeout: 5000 });
    let ws = await mock.workspace();
    eq(ws.ready, false, 'startup restore is still pending behind the async barrier');
    eq(ws.tabs[0].id, 'det-0', 'welcome placeholder id collides with saved old tab id det-0');

    // User input while the initial recovery list is still blocked.
    await p.locator('.tiptap').click();
    await p.keyboard.insertText('抢先输入 det-0');
    await mock.sleep(140);
    ws = await mock.workspace();
    eq(ws.tabs[0].isDirty, true, 'typing during startup restore marks the live placeholder dirty');
    await p.keyboard.press('ControlOrMeta+n');
    await mock.sleep(220);
    ws = await mock.workspace();
    eq(ws.tabs.map(tab => tab.id).join(','), 'det-0,det-1', 'Ctrl+N during restore keeps live dirty tab and adds new tab');
    eq(ws.activeTabId, 'det-1', 'new user tab is active while restore is pending');
    // Recovery commands share one FIFO queue: the held list is still in flight, so saves queued behind it cannot land yet.
    eq(mock.recovery.get('det-0')?.content.includes('OLD CRASH DRAFT MUST NOT WIN'), true, 'held FIFO list still blocks later recovery saves until it settles');

    await p.locator('.tiptap').click();
    await p.keyboard.insertText('新标签 det-1');
    await mock.sleep(140);
    await mock.openFileByDialog(C);
    ws = await mock.workspace();
    eq(ws.tabs.length, 3, 'Ctrl+O during restore adds opened file alongside live tabs');
    eq(ws.activeTabId, 'det-2', 'opened file tab is active');

    listGate.resolve();
    await readBSeen.promise;
    const flushedLive = await mock.waitUntil(() => Boolean(
      mock.recovery.get('det-0')?.content.includes('抢先输入 det-0')
      && !mock.recovery.get('det-0')?.content.includes('OLD CRASH DRAFT')
      && mock.recovery.get('det-1')?.content.includes('新标签 det-1'),
    ));
    check(flushedLive, 'flush snapshots queued during the held list are persisted in FIFO order once it settles, replacing colliding old id with live draft', JSON.stringify([mock.recovery.get('det-0'), mock.recovery.get('det-1')]));
    // User edits the newly opened file while restored old file B is still being read.
    await p.locator('.tiptap').click();
    await p.keyboard.insertText('打开后编辑 det-2');
    await mock.sleep(160);
    readBGate.resolve();
    await p.waitForFunction(() => {
      const w = window.__lullquill?.getWorkspaceState();
      return w && w.ready === true && w.tabs.length === 4;
    }, null, { timeout: 8000 });
    await p.waitForFunction(() => Boolean(document.querySelector('.modal-card')), null, { timeout: 5000 });
    await mock.sleep(160);

    ws = await mock.workspace();
    eq(ws.tabs.map(tab => tab.id).join(','), 'old-b,det-0,det-1,det-2', 'startup merge keeps restored non-colliding tab and all live user tabs; live id wins collision');
    eq(ws.activeTabId, 'det-2', 'live user-opened dirty tab stays active after restore completes');
    const oldB = ws.tabs.find(tab => tab.id === 'old-b');
    const liveDet0 = ws.tabs.find(tab => tab.id === 'det-0');
    const liveDet1 = ws.tabs.find(tab => tab.id === 'det-1');
    const liveDet2 = ws.tabs.find(tab => tab.id === 'det-2');
    check(Boolean(oldB && oldB.path === B && oldB.isDirty === false && oldB.baselineMarkdown.includes('disk B version')), 'restored old-B tab remains clean against its disk baseline', JSON.stringify(oldB));
    check(Boolean(liveDet0 && liveDet0.isDirty && liveDet0.draftMarkdown.includes('抢先输入 det-0') && !liveDet0.draftMarkdown.includes('OLD CRASH DRAFT')), 'colliding id keeps the live dirty draft, not restored metadata', JSON.stringify(liveDet0));
    check(Boolean(liveDet1 && liveDet1.isDirty && liveDet1.draftMarkdown.includes('新标签 det-1')), 'new tab created during startup restore retains its draft');
    check(Boolean(liveDet2 && liveDet2.isDirty && liveDet2.path === C && liveDet2.draftMarkdown.includes('打开后编辑 det-2')), 'file opened and edited during restore stays dirty bound to its path', JSON.stringify(liveDet2));
    eq((await mock.state()).path, C, 'active global state still mirrors the live opened document');
    check((await mock.markdown()).includes('打开后编辑 det-2'), 'active editor content was not overwritten by restored tabs');
    const recAfterMerge = mock.recovery;
    check(Boolean(recAfterMerge.get('det-1')?.content.includes('新标签 det-1') && recAfterMerge.get('det-2')?.content.includes('打开后编辑 det-2')), 'restored launch re-listed recovery snapshots including drafts saved during startup', JSON.stringify([...recAfterMerge.keys()]));
    check(Boolean(recAfterMerge.get('det-0')?.content.includes('抢先输入 det-0') && !recAfterMerge.get('det-0')?.content.includes('OLD CRASH DRAFT')), 'old snapshot under colliding id was replaced by the user draft, not vice versa');

    let promptText = await p.locator('.modal-card').innerText();
    check(promptText.includes('Old B recovered draft') && promptText.includes(B), 'first recovery prompt after merge is the restored old-B draft', promptText.slice(0, 240));
    check(!promptText.includes('OLD CRASH DRAFT') && !promptText.includes('抢先输入 det-0') && !promptText.includes('新标签 det-1') && !promptText.includes('打开后编辑 det-2'), 'live dirty tabs are not offered over themselves and stale old id draft is gone');
    await p.keyboard.press('Escape'); // dismiss keeps the old-B snapshot for a later launch
    await p.waitForFunction(() => {
      const card = document.querySelector<HTMLElement>('.modal-card');
      return card && card.innerText.includes('orphan body');
    }, null, { timeout: 5000 });
    await mock.sleep(100);
    await p.locator('.modal-footer [data-action="discard"]').click();
    await mock.sleep(320);
    eq(await p.locator('.modal-card').count(), 0, 'sequential desktop recovery prompts finish after the startup merge');
    eq(mock.recovery.has('old-b'), true, 'dismissed old-B recovery snapshot is kept for later');
    eq(mock.recovery.has('orphan-draft'), false, 'discarded orphan snapshot is deleted');
    check(['det-0', 'det-1', 'det-2'].every(id => mock.recovery.has(id)), 'all live dirty recovery snapshots remain stored after prompts');
    const manifest = await readManifestFor(p);
    check(manifest && manifest.tabs.some(tab => tab.id === 'det-0') && manifest.tabs.some(tab => tab.id === 'old-b') && manifest.tabs.some(tab => tab.id === 'det-2' && tab.path === C) && manifest.activeTabId === 'det-2', 'merged workspace metadata persists restored and live tabs with live active id', JSON.stringify(manifest));
  } finally {
    await mock.close();
  }
});

// Reopening a saved workspace whose active tab is empty must never flash the
// first-run welcome document while the desktop session is read asynchronously.
await section('desktop-saved-empty-startup', async () => {
  const mock = await createNativeDesktop();
  try {
    const p = mock.page;
    await p.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    const fresh = await p.evaluate(() => ({
      text: document.querySelector('.tiptap')?.textContent ?? '',
      markdown: window.__lqTest.api.getMarkdown(),
      ready: window.__lqTest.api.getWorkspaceState().ready,
    }));
    check(fresh.ready && fresh.markdown.includes('欢迎使用 Lullquill') && fresh.text.includes('欢迎使用 Lullquill'), 'a genuinely fresh launch still shows the welcome document', JSON.stringify({ ready: fresh.ready, text: fresh.text.slice(0, 60) }));

    const savedEmpty = {
      version: 1,
      tabs: [{ id: 'saved-empty-tab', path: null, title: '未命名' }],
      activeTabId: 'saved-empty-tab',
      savedAt: 2,
    };
    await p.evaluate(data => {
      localStorage.clear();
      localStorage.setItem('lullquill.workspace.v1', JSON.stringify(data));
    }, savedEmpty);

    const listSeen = nativeDeferred();
    const listGate = nativeDeferred();
    mock.beforeInvoke = async (cmd, _args, _mock) => {
      if (cmd === 'list_recovery_snapshots' && !listSeen.claimed) {
        listSeen.claimed = true;
        listSeen.resolve();
        await listGate.promise;
      }
    };

    await p.reload({ waitUntil: 'networkidle' });
    await listSeen.promise;
    await p.waitForSelector('.tiptap');
    await p.waitForFunction(() => window.__lullquill?.getWorkspaceState().ready === false, null, { timeout: 5000 });
    await mock.sleep(140);
    const pending = await p.evaluate(() => ({
      text: document.querySelector('.tiptap')?.textContent ?? '',
      markdown: window.__lqTest.api.getMarkdown(),
      ready: window.__lqTest.api.getWorkspaceState().ready,
      tabId: window.__lqTest.api.getWorkspaceState().activeTabId,
      placeholder: document.querySelector('.tiptap p')?.getAttribute('data-placeholder') ?? null,
      html: document.querySelector('.tiptap')?.innerHTML ?? '',
    }));
    check(pending.ready === false, 'saved-workspace reload is still waiting behind the async recovery barrier', JSON.stringify({ ready: pending.ready, tabId: pending.tabId }));
    check(!pending.text.includes('欢迎使用') && !pending.markdown.includes('欢迎使用') && pending.text.trim() === '' && pending.markdown === '', 'while restore is pending, a saved workspace shows an empty placeholder instead of the welcome document', JSON.stringify({ text: pending.text.slice(0, 80), markdown: pending.markdown.slice(0, 80), html: pending.html.slice(0, 120) }));
    check(pending.placeholder === '开始写作，或直接粘贴 Markdown…', 'the pending empty editor still shows only the normal writing placeholder hint', JSON.stringify(pending.placeholder));

    listGate.resolve();
    await p.waitForFunction(() => window.__lullquill?.getWorkspaceState().ready === true, null, { timeout: 8000 });
    await mock.sleep(180);
    const restored = await p.evaluate(() => ({
      text: document.querySelector('.tiptap')?.textContent ?? '',
      markdown: window.__lqTest.api.getMarkdown(),
      tabs: window.__lqTest.api.getWorkspaceState().tabs.map(tab => ({ id: tab.id, path: tab.path, isDirty: tab.isDirty })),
      activeTabId: window.__lqTest.api.getWorkspaceState().activeTabId,
    }));
    check(restored.tabs.length === 1 && restored.tabs[0].id === 'saved-empty-tab' && restored.tabs[0].path === null && restored.tabs[0].isDirty === false && restored.activeTabId === 'saved-empty-tab', 'restore settles on the saved clean empty tab', JSON.stringify(restored.tabs));
    check(restored.text.trim() === '' && restored.markdown === '', 'after restore the empty document stays empty without ever clearing welcome content', JSON.stringify({ text: restored.text.slice(0, 80), markdown: restored.markdown.slice(0, 80) }));
  } finally {
    await mock.close();
  }
});
