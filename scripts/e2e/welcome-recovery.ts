import type { Page } from 'playwright-core';
import {
  type NativeDesktop, check, createNativeDesktop, eq, insert, markdown, nativeDeferred,
  page, readManifestFor, recoveryMap, resetFreshWelcome, required, section, sleep, state, url,
  workspaceState,
} from './harness.ts';

// UX polish U2: Ctrl+N / "+" on the untouched first-run welcome placeholder
// converts that same tab into an ordinary clean blank untitled document. It
// must not stack a second tab also named 未命名, and later typing/reopening
// must behave like any normal untitled document (never welcome again).
await section('ux-welcome-new-tab', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });
  const readWelcomeUi = () => page.evaluate(() => {
    const root = document.querySelector('.tiptap');
    return {
      text: root?.textContent ?? '',
      html: root?.innerHTML ?? '',
      markdown: window.__lqTest.api.getMarkdown(),
      placeholder: root?.querySelector('p')?.getAttribute('data-placeholder') ?? null,
      saveText: document.getElementById('save-state-text')?.textContent?.trim() ?? '',
      saveState: document.getElementById('save-state')?.getAttribute('data-state') ?? '',
      docTitle: document.getElementById('doc-title')?.textContent?.trim() ?? '',
      tabTitles: Array.from(document.querySelectorAll('.tab-title')).map(el => (el.textContent ?? '').trim()),
    };
  });

  // 1) Real keyboard Ctrl+N on the fresh browser welcome.
  await resetFreshWelcome();
  let ws = await workspaceState();
  eq(ws.tabs.length, 1, 'U2 setup: fresh browser welcome has one placeholder tab');
  const welcomeId = ws.tabs[0].id;
  check((await markdown()).includes('欢迎使用 Lullquill') && (await page.locator('.tiptap').innerText()).includes('把注意力还给文字'), 'U2 setup: fresh launch shows the welcome document before Ctrl+N');
  check(ws.tabs[0].title === '未命名' && ws.tabs[0].path === null && ws.tabs[0].isDirty === false, 'U2 setup: welcome placeholder is a clean untitled tab');

  await page.keyboard.press('ControlOrMeta+n');
  await sleep(220);
  ws = await workspaceState();
  eq(ws.tabs.length, 1, 'U2 Ctrl+N: fresh welcome still leaves exactly one tab (no duplicate 未命名)');
  eq(ws.tabs[0].id, welcomeId, 'U2 Ctrl+N: the welcome placeholder is converted in place, keeping its tab id');
  eq(ws.activeTabId, welcomeId, 'U2 Ctrl+N: the converted tab is active');
  eq(ws.tabs[0].title, '未命名', 'U2 Ctrl+N: converted tab is titled 未命名');
  eq(ws.tabs[0].path, null, 'U2 Ctrl+N: converted tab is untitled');
  eq(ws.tabs[0].isDirty, false, 'U2 Ctrl+N: converted tab is clean');
  eq(ws.tabs[0].baselineMarkdown, '', 'U2 Ctrl+N: converted tab has an ordinary empty baseline, not the welcome body');
  eq(ws.tabs[0].draftMarkdown, '', 'U2 Ctrl+N: converted tab draft is empty');
  let ui = await readWelcomeUi();
  eq(ui.markdown, '', 'U2 Ctrl+N: editor Markdown is empty after conversion');
  check(ui.text.trim() === '' && !ui.text.includes('欢迎') && !ui.html.includes('欢迎使用') && !ui.html.includes('把注意力还给文字'), 'U2 Ctrl+N: no welcome body remains in the editor DOM', JSON.stringify({ text: ui.text.slice(0, 80), html: ui.html.slice(0, 160) }));
  eq(ui.placeholder, '开始写作，或直接粘贴 Markdown…', 'U2 Ctrl+N: converted tab shows only the normal empty-editor placeholder hint');
  eq(ui.saveText, '', 'U2 Ctrl+N: new document has no saved announcement');
  eq(ui.saveState, 'untitled', 'U2 Ctrl+N: blank tab has no disk baseline');
  eq(ui.docTitle, '未命名', 'U2 Ctrl+N: titlebar shows 未命名');
  eq(ui.tabTitles.length, 1, 'U2 Ctrl+N: exactly one tab title is rendered');
  eq(ui.tabTitles[0], '未命名', 'U2 Ctrl+N: the single rendered tab is 未命名');

  // Reopen the clean converted tab: it must restore as an ordinary blank tab,
  // not as the ephemeral welcome placeholder again.
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.tiptap');
  await page.waitForFunction(() => window.__lullquill?.getWorkspaceState().ready === true);
  await sleep(240);
  ws = await workspaceState();
  eq(ws.tabs.length, 1, 'U2 reopen clean: converted tab restores as one tab');
  eq(ws.tabs[0].id, welcomeId, 'U2 reopen clean: restored tab keeps the converted id');
  check(ws.tabs[0].title === '未命名' && ws.tabs[0].path === null && ws.tabs[0].isDirty === false && ws.tabs[0].baselineMarkdown === '', 'U2 reopen clean: restored tab is an ordinary clean empty untitled document', JSON.stringify(ws.tabs[0]));
  ui = await readWelcomeUi();
  check(ui.markdown === '' && ui.text.trim() === '' && !ui.html.includes('欢迎使用'), 'U2 reopen clean: reopened tab is blank and never reverts to the welcome document', JSON.stringify({ markdown: ui.markdown.slice(0, 80), text: ui.text.slice(0, 80) }));
  eq(ui.placeholder, '开始写作，或直接粘贴 Markdown…', 'U2 reopen clean: normal empty-editor placeholder is shown after reopen');

  // Type into the converted tab: ordinary dirty state and recovery autosave.
  await page.locator('.tiptap').click();
  await insert('转换后直接输入的内容');
  await sleep(200);
  ws = await workspaceState();
  eq(ws.activeTabId, welcomeId, 'U2 type: typed text goes into the converted tab');
  check(ws.tabs[0].isDirty === true && ws.tabs[0].draftMarkdown.includes('转换后直接输入的内容'), 'U2 type: converted tab becomes dirty with the typed draft', JSON.stringify(ws.tabs[0]));
  check(ws.tabs[0].title === '未命名' && ws.tabs[0].path === null, 'U2 type: dirty converted tab is still an ordinary untitled document');
  eq((await state()).isDirty, true, 'U2 type: active state reports unsaved changes');
  await sleep(1400);
  let rec = await recoveryMap();
  check(rec[welcomeId]?.content.includes('转换后直接输入的内容') === true, 'U2 type: converted untitled tab autosaves a recovery snapshot under its own id', JSON.stringify(rec[welcomeId]));
  const manifestAfterTyping = await readManifestFor(page);
  check(manifestAfterTyping && manifestAfterTyping.tabs.some(tab => tab.id === welcomeId && tab.path === null && tab.title === '未命名'), 'U2 type: workspace manifest persists the converted tab as a normal untitled tab', JSON.stringify(manifestAfterTyping));

  // Reopen the dirty converted tab: recovery restores the typed draft, not welcome.
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.modal-card', { timeout: 6000 });
  await sleep(160);
  check((await page.locator('.modal-card').innerText()).includes('转换后直接输入的内容'), 'U2 reopen dirty: recovery offers the typed draft of the converted untitled tab');
  await page.locator('[data-action="restore"]').click();
  await sleep(460);
  ws = await workspaceState();
  eq(ws.tabs.length, 1, 'U2 reopen dirty: restored converted draft uses one tab');
  eq(ws.tabs[0].id, welcomeId, 'U2 reopen dirty: restored draft keeps the converted tab id');
  check(ws.tabs[0].title === '未命名' && ws.tabs[0].path === null && ws.tabs[0].isDirty === true, 'U2 reopen dirty: restored draft is a dirty untitled document', JSON.stringify(ws.tabs[0]));
  ui = await readWelcomeUi();
  check(ui.markdown.includes('转换后直接输入的内容') && !ui.markdown.includes('欢迎使用 Lullquill') && !ui.text.includes('把注意力还给文字'), 'U2 reopen dirty: restored content is the typed draft, not the welcome document', JSON.stringify({ markdown: ui.markdown.slice(0, 120), text: ui.text.slice(0, 120) }));

  // 2) Real mouse click on "+" on a fresh welcome.
  await resetFreshWelcome();
  ws = await workspaceState();
  const plusWelcomeId = ws.tabs[0].id;
  check((await markdown()).includes('欢迎使用 Lullquill'), 'U2 + setup: fresh welcome is shown before clicking +');
  await page.locator('.tab-new').click();
  await sleep(240);
  ws = await workspaceState();
  eq(ws.tabs.length, 1, 'U2 +: clicking + on fresh welcome keeps exactly one tab');
  eq(ws.tabs[0].id, plusWelcomeId, 'U2 +: the same welcome placeholder is converted in place');
  eq(ws.activeTabId, plusWelcomeId, 'U2 +: converted tab is active');
  check(ws.tabs[0].title === '未命名' && ws.tabs[0].path === null && ws.tabs[0].isDirty === false && ws.tabs[0].baselineMarkdown === '' && ws.tabs[0].draftMarkdown === '', 'U2 +: converted tab is an ordinary clean empty untitled document', JSON.stringify(ws.tabs[0]));
  ui = await readWelcomeUi();
  check(ui.markdown === '' && ui.text.trim() === '' && !ui.html.includes('欢迎使用') && !ui.html.includes('把注意力还给文字'), 'U2 +: welcome body is gone and the editor is blank', JSON.stringify({ markdown: ui.markdown.slice(0, 80), text: ui.text.slice(0, 80) }));
  eq(ui.placeholder, '开始写作，或直接粘贴 Markdown…', 'U2 +: normal empty-editor placeholder is shown');
  eq(ui.saveText, '', 'U2 +: new document has no saved announcement');
  eq(ui.tabTitles.length, 1, 'U2 +: exactly one 未命名 tab is rendered');
  eq(ui.tabTitles[0], '未命名', 'U2 +: rendered tab title is 未命名');

  // A second Ctrl+N on the now-normal blank untitled tab focuses itself.
  await page.keyboard.press('ControlOrMeta+n');
  await sleep(200);
  ws = await workspaceState();
  check(ws.tabs.length === 1 && ws.activeTabId === plusWelcomeId && ws.tabs[0].id === plusWelcomeId, 'U2 +: converted tab behaves like a normal empty untitled tab (Ctrl+N reuses it instead of stacking)');
  check(!(await markdown()).includes('欢迎使用 Lullquill'), 'U2 +: second Ctrl+N never brings the welcome document back');

  await page.locator('.tiptap').click();
  await insert('加号转换后的输入');
  await sleep(200);
  ws = await workspaceState();
  check(ws.tabs.length === 1 && ws.tabs[0].id === plusWelcomeId && ws.tabs[0].isDirty === true && ws.tabs[0].draftMarkdown.includes('加号转换后的输入') && ws.tabs[0].title === '未命名', 'U2 +: converted tab accepts typing as a normal dirty untitled document', JSON.stringify(ws.tabs[0]));
  await sleep(1400);
  rec = await recoveryMap();
  check(rec[plusWelcomeId]?.content.includes('加号转换后的输入') === true, 'U2 +: converted tab autosaves the typed draft like any other document', JSON.stringify(rec[plusWelcomeId]));
});

// UX polish U3: a fresh desktop launch starts with a blank editable placeholder
// and never shows onboarding copy while get_startup_file is unresolved. A
// startup file reuses/opens directly; only a confirmed null answer on a
// genuinely fresh profile fills the welcome document into the same placeholder;
// live input always wins over the deferred welcome.
await section('ux-desktop-fresh-startup-welcome-native', async () => {
  const readEditor = (p: Page) => p.evaluate(() => {
    const api = window.__lqTest.api;
    const ws = api.getWorkspaceState();
    const st = api.getState();
    const root = document.querySelector('.tiptap');
    return {
      text: root?.textContent ?? '',
      html: root?.innerHTML ?? '',
      markdown: api.getMarkdown(),
      placeholder: root?.querySelector('p')?.getAttribute('data-placeholder') ?? null,
      ready: ws.ready,
      tabs: ws.tabs.map(tab => ({ id: tab.id, path: tab.path, title: tab.title, isDirty: tab.isDirty, draftMarkdown: tab.draftMarkdown })),
      activeTabId: ws.activeTabId,
      title: st.title,
      dirty: st.isDirty,
      path: st.path,
      saveText: document.getElementById('save-state-text')?.textContent?.trim() ?? '',
    };
  });
  const installFlashProbe = (p: Page) => p.evaluate(() => {
    const state = { beforeRelease: false, ever: false, releaseAt: 0 };
    window.__lqWelcomeFlash = state;
    const scan = () => {
      const text = document.querySelector('.tiptap')?.textContent ?? '';
      if (text.includes('欢迎使用 Lullquill') || text.includes('把注意力还给文字')) {
        state.ever = true;
        if (state.releaseAt === 0) state.beforeRelease = true;
      }
    };
    scan();
    const observer = new MutationObserver(scan);
    const mount = document.querySelector('#editor-mount');
    if (mount) observer.observe(mount, { childList: true, subtree: true, characterData: true });
    window.__lqWelcomeObserver = observer;
  });
  const markRelease = (p: Page) => p.evaluate(() => {
    const state = window.__lqWelcomeFlash;
    if (state) state.releaseAt = Date.now();
  });
  const readFlash = (p: Page) => p.evaluate(() => {
    const state = window.__lqWelcomeFlash;
    const observer = window.__lqWelcomeObserver;
    if (observer) observer.disconnect();
    return { beforeRelease: Boolean(state?.beforeRelease), ever: Boolean(state?.ever) };
  });
  const gateStartupFile = (mock: NativeDesktop) => {
    const seen = nativeDeferred();
    const gate = nativeDeferred();
    mock.beforeInvoke = async (cmd, _args, _mock) => {
      if (cmd === 'get_startup_file' && !seen.claimed) {
        seen.claimed = true;
        seen.resolve();
        await gate.promise;
      }
    };
    return { seen, gate };
  };
  const expectPendingBlank = (snapshot: Awaited<ReturnType<typeof readEditor>>, label: string) => {
    check(
      snapshot.ready === true &&
        snapshot.tabs.length === 1 &&
        snapshot.activeTabId === snapshot.tabs[0].id &&
        snapshot.title === '未命名' &&
        snapshot.path === null &&
        snapshot.dirty === false &&
        snapshot.saveText === '',
      `${label}: pending fresh placeholder is a single clean untitled tab without a saved announcement`,
      JSON.stringify({ ready: snapshot.ready, tabs: snapshot.tabs, active: snapshot.activeTabId, title: snapshot.title, path: snapshot.path, dirty: snapshot.dirty, saveText: snapshot.saveText }),
    );
    check(
      snapshot.text.trim() === '' &&
        snapshot.markdown === '' &&
        !snapshot.text.includes('欢迎') &&
        !snapshot.html.includes('欢迎使用') &&
        !snapshot.markdown.includes('欢迎使用'),
      `${label}: pending fresh placeholder is empty and contains no welcome copy in the editor or Markdown`,
      JSON.stringify({ text: snapshot.text.slice(0, 80), markdown: snapshot.markdown.slice(0, 80), html: snapshot.html.slice(0, 140) }),
    );
    check(
      snapshot.placeholder === '开始写作，或直接粘贴 Markdown…',
      `${label}: pending fresh placeholder shows only the normal writing hint`,
      JSON.stringify(snapshot.placeholder),
    );
  };

  // A) Fresh profile, no saved workspace, get_startup_file delayed, then returns a file.
  {
    const mock = await createNativeDesktop();
    try {
      const p = mock.page;
      const F = 'C:\\ux3\\launch.md';
      mock.setFile(F, '# 启动文件\n\n来自启动参数的内容。\n');
      mock.startupFile = F;
      const { seen, gate } = gateStartupFile(mock);
      await p.goto(url, { waitUntil: 'networkidle' });
      await seen.promise;
      await p.waitForSelector('.tiptap');
      await mock.sleep(160);
      await installFlashProbe(p);
      let snap = await readEditor(p);
      expectPendingBlank(snap, 'U3 file-gated');
      const pendingId = required(snap.activeTabId, 'active tab id');
      await mock.sleep(180);
      snap = await readEditor(p);
      expectPendingBlank(snap, 'U3 file-gated still held');
      eq(snap.activeTabId, pendingId, 'U3 file-gated: placeholder stays the same tab while waiting');

      await markRelease(p);
      gate.resolve();
      const opened = await mock.waitUntil(async () => {
        const state = await mock.workspace();
        return state.tabs.length === 1 && state.tabs[0].path === F && (await mock.markdown()).includes('来自启动参数的内容');
      }, 8000);
      await mock.sleep(260);
      snap = await readEditor(p);
      let ws = await mock.workspace();
      const st = await mock.state();
      check(opened && ws.tabs.length === 1, 'U3 file: startup file reuses the fresh placeholder and opens as the single tab', JSON.stringify(ws.tabs.map(tab => ({ id: tab.id, path: tab.path, title: tab.title }))));
      check(ws.tabs[0].path === F && ws.tabs[0].title === 'launch.md' && ws.tabs[0].isDirty === false && ws.tabs[0].draftMarkdown.includes('来自启动参数的内容'), 'U3 file: opened startup file tab is clean and bound to the file with its content', JSON.stringify(ws.tabs[0]));
      eq(ws.activeTabId, ws.tabs[0].id, 'U3 file: opened startup file is the active tab');
      check(st.path === F && st.title === 'launch.md' && st.isDirty === false, 'U3 file: active state reports the clean startup file', JSON.stringify({ path: st.path, title: st.title, dirty: st.isDirty }));
      check(snap.markdown.includes('来自启动参数的内容') && !snap.markdown.includes('欢迎使用') && !snap.text.includes('把注意力还给文字') && snap.saveText === '已保存', 'U3 file: editor shows only the startup file content in saved state, never the welcome document', JSON.stringify({ markdown: snap.markdown.slice(0, 120), saveText: snap.saveText }));
      const flash = await readFlash(p);
      check(flash.beforeRelease === false && flash.ever === false, 'U3 file: welcome copy was never rendered before or after the startup file arrived', JSON.stringify(flash));
    } finally {
      await mock.close();
    }
  }

  // B) Control: fresh profile, no saved workspace, get_startup_file delayed, returns null.
  {
    const mock = await createNativeDesktop();
    try {
      const p = mock.page;
      mock.startupFile = null;
      const { seen, gate } = gateStartupFile(mock);
      await p.goto(url, { waitUntil: 'networkidle' });
      await seen.promise;
      await p.waitForSelector('.tiptap');
      await mock.sleep(160);
      await installFlashProbe(p);
      let snap = await readEditor(p);
      expectPendingBlank(snap, 'U3 null-gated');
      const pendingId = required(snap.activeTabId, 'active tab id');

      await markRelease(p);
      gate.resolve();
      const welcomed = await mock.waitUntil(async () => (await mock.markdown()).includes('欢迎使用 Lullquill'), 8000);
      await mock.sleep(220);
      snap = await readEditor(p);
      const ws = await mock.workspace();
      check(welcomed && ws.tabs.length === 1, 'U3 null: genuinely fresh launch with no startup file still settles on one tab');
      eq(ws.activeTabId, pendingId, 'U3 null: welcome document fills the same placeholder tab in place');
      check(ws.tabs[0].id === pendingId && ws.tabs[0].title === '未命名' && ws.tabs[0].path === null && ws.tabs[0].isDirty === false, 'U3 null: welcome tab keeps the clean untitled placeholder identity', JSON.stringify({ id: ws.tabs[0].id, title: ws.tabs[0].title, dirty: ws.tabs[0].isDirty }));
      check(snap.markdown.includes('欢迎使用 Lullquill') && snap.text.includes('把注意力还给文字') && snap.text.includes('所见即所得，专注写作'), 'U3 null: control launch eventually shows the full welcome document', JSON.stringify({ text: snap.text.slice(0, 100) }));
      check(snap.title === '未命名' && snap.dirty === false && snap.path === null && snap.saveText === '', 'U3 null: welcome document is clean without a saved announcement', JSON.stringify({ title: snap.title, dirty: snap.dirty, path: snap.path, saveText: snap.saveText }));
      const flash = await readFlash(p);
      check(flash.beforeRelease === false, 'U3 null: welcome copy never appeared while get_startup_file was still gated', JSON.stringify(flash));
      check(flash.ever === true, 'U3 null: welcome copy appeared only after the null startup-file answer was released', JSON.stringify(flash));
    } finally {
      await mock.close();
    }
  }

  // C) Input race: typing while get_startup_file is delayed must never be overwritten by welcome.
  {
    const mock = await createNativeDesktop();
    try {
      const p = mock.page;
      mock.startupFile = null;
      const { seen, gate } = gateStartupFile(mock);
      await p.goto(url, { waitUntil: 'networkidle' });
      await seen.promise;
      await p.waitForSelector('.tiptap');
      await mock.sleep(160);
      await installFlashProbe(p);
      let snap = await readEditor(p);
      expectPendingBlank(snap, 'U3 input-race setup');
      const pendingId = required(snap.activeTabId, 'active tab id');

      await p.locator('.tiptap').click();
      await p.keyboard.insertText('检测前抢先输入');
      await mock.sleep(200);
      let st = await mock.state();
      let ws = await mock.workspace();
      check(st.isDirty === true && ws.tabs.length === 1 && ws.tabs[0].draftMarkdown.includes('检测前抢先输入'), 'U3 input-race setup: typing during the held startup check dirties the live placeholder', JSON.stringify(ws.tabs[0]));

      await markRelease(p);
      gate.resolve();
      await mock.sleep(520);
      snap = await readEditor(p);
      ws = await mock.workspace();
      st = await mock.state();
      check(snap.text.includes('检测前抢先输入') && snap.markdown.includes('检测前抢先输入'), 'U3 input-race: live input typed before the startup answer survives release', JSON.stringify({ text: snap.text.slice(0, 100), markdown: snap.markdown.slice(0, 100) }));
      check(!snap.text.includes('欢迎使用') && !snap.markdown.includes('欢迎使用 Lullquill') && !snap.html.includes('欢迎使用'), 'U3 input-race: deferred welcome never replaces the user input', JSON.stringify({ text: snap.text.slice(0, 100), markdown: snap.markdown.slice(0, 100) }));
      check(ws.tabs.length === 1 && ws.activeTabId === pendingId && ws.tabs[0].isDirty === true && st.isDirty === true && st.title === '未命名' && st.path === null, 'U3 input-race: typed placeholder remains the single dirty untitled document', JSON.stringify({ tabs: ws.tabs, active: ws.activeTabId, state: { dirty: st.isDirty, title: st.title, path: st.path } }));
      const flash = await readFlash(p);
      check(flash.beforeRelease === false && flash.ever === false, 'U3 input-race: welcome copy was never rendered at any point', JSON.stringify(flash));
      const savedDraft = await mock.waitUntil(() => mock.recovery.get(pendingId)?.content.includes('检测前抢先输入') === true, 5000);
      check(savedDraft, 'U3 input-race: the preserved live input autosaves to recovery under the same tab id', JSON.stringify(mock.recovery.get(pendingId)));
    } finally {
      await mock.close();
    }
  }

  // D) Live input racing a real startup file: the typed draft is kept as its own
  // dirty tab and the startup file opens clean and active; welcome never appears.
  {
    const mock = await createNativeDesktop();
    try {
      const p = mock.page;
      const F = 'C:\\ux3\\raced-file.md';
      mock.setFile(F, '# 启动参数文件\n\n启动参数文件正文。\n');
      mock.startupFile = F;
      const { seen, gate } = gateStartupFile(mock);
      await p.goto(url, { waitUntil: 'networkidle' });
      await seen.promise;
      await p.waitForSelector('.tiptap');
      await mock.sleep(160);
      await installFlashProbe(p);
      let snap = await readEditor(p);
      expectPendingBlank(snap, 'U3 file+input setup');
      const draftId = required(snap.activeTabId, 'active tab id');

      await p.locator('.tiptap').click();
      await p.keyboard.insertText('启动文件到达前的实时输入');
      await mock.sleep(200);
      check((await mock.state()).isDirty === true, 'U3 file+input setup: live placeholder is dirty before the startup file arrives');

      await markRelease(p);
      gate.resolve();
      const settled = await mock.waitUntil(async () => {
        const state = await mock.workspace();
        const active = state.tabs.find(tab => tab.id === state.activeTabId);
        return state.tabs.length === 2 && active?.path === F && (await mock.markdown()).includes('启动参数文件正文');
      }, 8000);
      await mock.sleep(300);
      snap = await readEditor(p);
      const ws = await mock.workspace();
      const live = ws.tabs.find(tab => tab.id === draftId);
      const fileTab = ws.tabs.find(tab => tab.path === F);
      check(settled && ws.tabs.length === 2, 'U3 file+input: live input is kept alongside the opened startup file', JSON.stringify(ws.tabs.map(tab => ({ id: tab.id, path: tab.path, dirty: tab.isDirty }))));
      check(live && live.isDirty === true && live.path === null && live.title === '未命名' && live.draftMarkdown.includes('启动文件到达前的实时输入'), 'U3 file+input: the user\'s live draft stays a separate dirty untitled tab with its text', JSON.stringify(live));
      check(fileTab && fileTab.id !== draftId && fileTab.isDirty === false && fileTab.title === 'raced-file.md' && fileTab.draftMarkdown.includes('启动参数文件正文'), 'U3 file+input: startup file opens clean in its own tab', JSON.stringify(fileTab));
      eq(ws.activeTabId, fileTab?.id, 'U3 file+input: the startup file becomes the active tab');
      check(snap.markdown.includes('启动参数文件正文') && !snap.markdown.includes('欢迎使用') && !snap.text.includes('把注意力还给文字') && snap.saveText === '已保存', 'U3 file+input: active editor shows only the clean startup file, never welcome', JSON.stringify({ markdown: snap.markdown.slice(0, 120), saveText: snap.saveText }));
      const savedDraft = await mock.waitUntil(() => mock.recovery.get(draftId)?.content.includes('启动文件到达前的实时输入') === true, 5000);
      check(savedDraft, 'U3 file+input: the live draft is flushed to recovery before detaching for the startup file', JSON.stringify(mock.recovery.get(draftId)));
      const flash = await readFlash(p);
      check(flash.beforeRelease === false && flash.ever === false, 'U3 file+input: welcome copy was never rendered at any point', JSON.stringify(flash));
    } finally {
      await mock.close();
    }
  }

  // E) Ctrl+N while a fresh desktop startup is still waiting for get_startup_file:
  // the blank placeholder is claimed as a normal blank tab and the deferred
  // welcome is cancelled when the check later returns null.
  {
    const mock = await createNativeDesktop();
    try {
      const p = mock.page;
      mock.startupFile = null;
      const { seen, gate } = gateStartupFile(mock);
      await p.goto(url, { waitUntil: 'networkidle' });
      await seen.promise;
      await p.waitForSelector('.tiptap');
      await mock.sleep(160);
      await installFlashProbe(p);
      let snap = await readEditor(p);
      expectPendingBlank(snap, 'U2 desktop-pending setup');
      const pendingId = required(snap.activeTabId, 'active tab id');

      await p.keyboard.press('ControlOrMeta+n');
      await mock.sleep(240);
      let ws = await mock.workspace();
      snap = await readEditor(p);
      check(ws.tabs.length === 1 && ws.activeTabId === pendingId && ws.tabs[0].id === pendingId, 'U2 desktop-pending: Ctrl+N converts the waiting blank placeholder in place instead of stacking tabs', JSON.stringify(ws.tabs));
      check(ws.tabs[0].title === '未命名' && ws.tabs[0].path === null && ws.tabs[0].isDirty === false && ws.tabs[0].baselineMarkdown === '' && ws.tabs[0].draftMarkdown === '', 'U2 desktop-pending: converted tab is an ordinary clean empty untitled document', JSON.stringify(ws.tabs[0]));
      check(snap.markdown === '' && snap.text.trim() === '' && snap.placeholder === '开始写作，或直接粘贴 Markdown…' && snap.saveText === '', 'U2 desktop-pending: converted tab shows only the normal empty-editor hint', JSON.stringify({ markdown: snap.markdown, placeholder: snap.placeholder, saveText: snap.saveText }));

      await markRelease(p);
      gate.resolve();
      await mock.sleep(480);
      snap = await readEditor(p);
      ws = await mock.workspace();
      check(!snap.text.includes('欢迎使用') && !snap.markdown.includes('欢迎使用 Lullquill') && snap.text.trim() === '' && snap.markdown === '', 'U2 desktop-pending: cancelled welcome never fills after get_startup_file returns null', JSON.stringify({ text: snap.text.slice(0, 80), markdown: snap.markdown.slice(0, 80) }));
      check(ws.tabs.length === 1 && ws.activeTabId === pendingId && snap.placeholder === '开始写作，或直接粘贴 Markdown…' && snap.saveText === '', 'U2 desktop-pending: tab stays the single clean ordinary blank tab after startup settles', JSON.stringify({ tabs: ws.tabs, placeholder: snap.placeholder, saveText: snap.saveText }));

      await p.locator('.tiptap').click();
      await p.keyboard.insertText('桌面待定期间新建');
      await mock.sleep(200);
      const st = await mock.state();
      ws = await mock.workspace();
      check(st.isDirty === true && ws.tabs.length === 1 && ws.activeTabId === pendingId && ws.tabs[0].isDirty === true && ws.tabs[0].title === '未命名' && ws.tabs[0].path === null && ws.tabs[0].draftMarkdown.includes('桌面待定期间新建'), 'U2 desktop-pending: converted tab accepts typing as a normal dirty untitled document', JSON.stringify(ws.tabs[0]));
      const savedDraft = await mock.waitUntil(() => mock.recovery.get(pendingId)?.content.includes('桌面待定期间新建') === true, 5000);
      check(savedDraft, 'U2 desktop-pending: converted tab autosaves the typed draft under its id', JSON.stringify(mock.recovery.get(pendingId)));
      const flash = await readFlash(p);
      check(flash.beforeRelease === false && flash.ever === false, 'U2 desktop-pending: welcome copy was never rendered during or after Ctrl+N', JSON.stringify(flash));
    } finally {
      await mock.close();
    }
  }
});

// UX polish U4: the recovery dialog preview replaces inline data images with a
// readable placeholder before truncation. Storage and restored content keep
// the original draft untouched.
await section('ux-recovery-preview-embedded-image-native', async () => {
  const mock = await createNativeDesktop();
  try {
    const p = mock.page;
    const payload = 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldY'.repeat(1200);
    const rawContent = `# 设计稿\n\n像素点预览 ![像素点](data:image/png;base64,${payload}) 以及 <img src="data:image/svg+xml;base64,${payload}" alt="矢量图"> 结尾。`;
    const snapshot = { id: 'ux4-image-draft', path: null, title: '未命名', content: rawContent, updatedAt: 1700000000000 };
    mock.recovery.set(snapshot.id, structuredClone(snapshot));
    await p.goto(url, { waitUntil: 'networkidle' });
    await p.waitForSelector('.modal-card', { timeout: 8000 });
    await mock.sleep(180);
    eq((await p.locator('.modal-title').textContent())?.trim(), '发现未保存的草稿', 'U4: recovery dialog opens for the embedded-image draft');
    const preview = await p.evaluate(() => {
      const el = document.querySelector('.recovery-summary__preview');
      return { text: el?.textContent ?? '', html: el?.innerHTML ?? '', present: Boolean(el) };
    });
    check(preview.present, 'U4: recovery summary renders a preview element');
    check(preview.text.includes('设计稿') && preview.text.includes('像素点预览') && preview.text.includes('结尾。'), 'U4: preview keeps ordinary heading and prose around the embedded images', JSON.stringify(preview.text));
    check(preview.text.includes('![像素点](内嵌图片)'), 'U4: Markdown PNG data image previews as its alt text plus the readable placeholder', JSON.stringify(preview.text));
    check(preview.text.includes('![矢量图](内嵌图片)'), 'U4: raw HTML SVG data image previews as a readable placeholder', JSON.stringify(preview.text));
    check(!preview.text.includes('base64,') && !preview.text.includes('base64') && !preview.text.includes('data:image') && !preview.text.includes('<img'), 'U4: preview leaks neither base64 payloads nor raw data-image HTML', JSON.stringify(preview.text));
    check(!preview.text.includes('QUJDREVGR0g') && !preview.html.includes('base64') && preview.text.length <= 161, 'U4: oversized base64 never reaches the preview DOM and the excerpt stays bounded', JSON.stringify({ length: preview.text.length }));
    const stored = mock.recovery.get(snapshot.id);
    check(stored && stored.content === rawContent && stored.content.includes(`data:image/png;base64,${payload}`) && stored.content.includes(`data:image/svg+xml;base64,${payload}`), 'U4: the stored recovery snapshot keeps the original raw Markdown and full embedded data untouched');
    await p.locator('.modal-footer [data-action="discard"]').click();
    await mock.sleep(360);
    eq(await p.locator('.modal-card').count(), 0, 'U4: recovery dialog closes after discarding');
    eq(mock.recovery.has(snapshot.id), false, 'U4: discarding the previewed snapshot deletes it as before');
  } finally {
    await mock.close();
  }
});
