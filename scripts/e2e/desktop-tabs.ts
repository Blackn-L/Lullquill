import { check, createNativeDesktop, eq, required, section, url } from './harness.ts';

// The "+" button is static template chrome outside role=tablist. These native
// simulation groups prove it is actually wired: real pointer clicks and
// keyboard Enter/Space must create tabs from dirty and existing-file documents,
// while an untouched clean scratch tab is still reused.
await section('tab-new-button-native', async () => {
  const mock = await createNativeDesktop();
  try {
    const p = mock.page;
    const existing = 'C:\\notes\\existing-file.md';
    mock.setFile(existing, '# Existing\n\nSaved body.\n');
    await p.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    await mock.openFileByDialog(existing);
    let ws = await mock.workspace();
    const existingTab = ws.tabs.find(tab => tab.path === existing);
    check(Boolean(existingTab), 'existing file opened into a tab');
    eq(ws.activeTabId, existingTab?.id, 'clean existing file is the active tab before +');
    eq((await mock.state()).isDirty, false, 'existing file starts clean');
    const beforeExistingClick = ws.tabs.length;

    // 1) Real pointer click on "+" while a clean existing-file document is active.
    await p.locator('.tab-new').click();
    await mock.sleep(240);
    ws = await mock.workspace();
    eq(ws.tabs.length, beforeExistingClick + 1, 'mouse click on + with an existing-file document adds a tab');
    let active = ws.tabs.find(tab => tab.id === ws.activeTabId);
    check(active && active.path === null && active.title === '未命名' && active.isDirty === false && active.draftMarkdown === '', 'new tab from existing file is clean, empty and untitled', JSON.stringify(active));
    check(ws.tabs.some(tab => tab.id === existingTab?.id && tab.path === existing && tab.isDirty === false), 'existing file tab is preserved after +');
    check((await mock.markdown()) === '' && (await mock.state()).path === null && (await mock.state()).isDirty === false, 'editor mounts the new empty untitled document');

    // 2) Real pointer click on "+" while the active scratch tab is dirty.
    await p.locator('.tiptap').click();
    await p.keyboard.insertText('脏页内容一');
    await mock.sleep(200);
    ws = await mock.workspace();
    const dirtyMouseId = required(ws.activeTabId, 'active tab id');
    eq(ws.tabs.find(tab => tab.id === dirtyMouseId)?.isDirty, true, 'scratch tab is dirty before mouse +');
    const beforeDirtyClick = ws.tabs.length;
    await p.locator('.tab-new').click();
    await mock.sleep(240);
    ws = await mock.workspace();
    eq(ws.tabs.length, beforeDirtyClick + 1, 'mouse click on + with a dirty document adds a tab');
    active = ws.tabs.find(tab => tab.id === ws.activeTabId);
    check(active && active.id !== dirtyMouseId && active.path === null && active.title === '未命名' && active.isDirty === false && active.draftMarkdown === '', 'new tab after dirty mouse + is a distinct clean empty untitled tab', JSON.stringify(active));
    const keptDirtyMouse = ws.tabs.find(tab => tab.id === dirtyMouseId);
    check(keptDirtyMouse?.isDirty === true && keptDirtyMouse.draftMarkdown.includes('脏页内容一'), 'dirty document keeps its content after mouse +', JSON.stringify(keptDirtyMouse));
    eq(await mock.markdown(), '', 'new tab after dirty mouse + is empty');

    // 3) Keyboard Enter on the focused "+" while the current scratch tab is dirty.
    await p.locator('.tiptap').click();
    await p.keyboard.insertText('脏页内容二');
    await mock.sleep(200);
    ws = await mock.workspace();
    const dirtyEnterId = required(ws.activeTabId, 'active tab id');
    const beforeEnter = ws.tabs.length;
    await p.locator('.tab-new').focus();
    await p.keyboard.press('Enter');
    await mock.sleep(240);
    ws = await mock.workspace();
    eq(ws.tabs.length, beforeEnter + 1, 'keyboard Enter on focused + with a dirty document adds a tab');
    active = ws.tabs.find(tab => tab.id === ws.activeTabId);
    check(active && active.id !== dirtyEnterId && active.path === null && active.title === '未命名' && active.isDirty === false && active.draftMarkdown === '', 'Enter-created tab is distinct, clean and untitled', JSON.stringify(active));
    const keptDirtyEnter = ws.tabs.find(tab => tab.id === dirtyEnterId);
    check(keptDirtyEnter?.isDirty === true && keptDirtyEnter.draftMarkdown.includes('脏页内容二'), 'dirty document keeps its content after keyboard Enter +', JSON.stringify(keptDirtyEnter));

    // 4) Keyboard Space on the focused "+" while the current scratch tab is dirty.
    await p.locator('.tiptap').click();
    await p.keyboard.insertText('脏页内容三');
    await mock.sleep(200);
    ws = await mock.workspace();
    const dirtySpaceId = required(ws.activeTabId, 'active tab id');
    const beforeSpace = ws.tabs.length;
    await p.locator('.tab-new').focus();
    await p.keyboard.press('Space');
    await mock.sleep(240);
    ws = await mock.workspace();
    eq(ws.tabs.length, beforeSpace + 1, 'keyboard Space on focused + with a dirty document adds a tab');
    active = ws.tabs.find(tab => tab.id === ws.activeTabId);
    check(active && active.id !== dirtySpaceId && active.path === null && active.title === '未命名' && active.isDirty === false && active.draftMarkdown === '', 'Space-created tab is distinct, clean and untitled', JSON.stringify(active));
    const keptDirtySpace = ws.tabs.find(tab => tab.id === dirtySpaceId);
    check(keptDirtySpace?.isDirty === true && keptDirtySpace.draftMarkdown.includes('脏页内容三'), 'dirty document keeps its content after keyboard Space +', JSON.stringify(keptDirtySpace));

    // 5) The clean untouched scratch tab still reuses the same tab (same as Ctrl+N).
    ws = await mock.workspace();
    const cleanScratchId = required(ws.activeTabId, 'active tab id');
    const countWithCleanScratch = ws.tabs.length;
    eq(ws.tabs.find(tab => tab.id === cleanScratchId)?.isDirty, false, 'latest + tab is clean before reuse checks');
    await p.locator('.tab-new').click();
    await mock.sleep(180);
    ws = await mock.workspace();
    check(ws.tabs.length === countWithCleanScratch && ws.activeTabId === cleanScratchId, '+ mouse click reuses an untouched clean empty untitled tab', JSON.stringify({ count: ws.tabs.length, active: ws.activeTabId }));
    await p.locator('.tab-new').focus();
    await p.keyboard.press('Enter');
    await mock.sleep(180);
    ws = await mock.workspace();
    check(ws.tabs.length === countWithCleanScratch && ws.activeTabId === cleanScratchId, '+ keyboard Enter also reuses an untouched clean empty untitled tab', JSON.stringify({ count: ws.tabs.length, active: ws.activeTabId }));
  } finally {
    await mock.close();
  }
});

// Seven narrow tabs overflow the horizontal strip. Editing the rightmost
// active tab shows its dirty dot and widens it; revealActiveTab must keep the
// whole active tab and its sibling close hit target inside the scroller.
await section('tab-overflow-reveal-native', async () => {
  const mock = await createNativeDesktop();
  try {
    const p = mock.page;
    await p.setViewportSize({ width: 360, height: 640 });
    const dir = 'C:\\notes\\';
    const names = ['project-notes.md', 'weekly-review.md', 'design-draft.md', 'meeting-summary.md', 'release-checklist.md', 'quarterly-plan.md'];
    for (let i = 0; i < names.length; i += 1) {
      mock.setFile(dir + names[i], `# ${names[i]}\n\nbody ${i}\n`);
    }
    await p.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    for (const name of names) {
      await mock.openFileByDialog(dir + name);
    }
    await p.waitForFunction(() => document.querySelectorAll('.tab-item').length === 7, null, { timeout: 5000 });
    let ws = await mock.workspace();
    eq(ws.tabs.length, 7, 'seven tabs open at 360px (welcome + six existing files)');
    check(ws.tabs.find(tab => tab.id === ws.activeTabId)?.path === dir + names[names.length - 1], 'rightmost existing file is active');

    const readGeometry = () => p.evaluate(() => {
      const rect = (el: Element) => window.__lqTest.rect(el, 2);
      const viewport = window.__lqTest.element('#tab-viewport');
      const bar = window.__lqTest.element('#tab-bar');
      const tab = window.__lqTest.element('.tab-item.is-active');
      const closes = Array.from(document.querySelectorAll<HTMLElement>('.tab-close'));
      const close = closes.find(candidate => candidate.dataset.tabId === tab.dataset.tabId);
      if (!close) throw new Error('Missing active tab close button');
      const cb = close.getBoundingClientRect();
      const hit = document.elementFromPoint((cb.left + cb.right) / 2, (cb.top + cb.bottom) / 2);
      return {
        vp: rect(viewport),
        tab: rect(tab),
        close: rect(close),
        barScrollWidth: bar.scrollWidth,
        vpClientWidth: viewport.clientWidth,
        vpScrollLeft: +viewport.scrollLeft.toFixed(2),
        docSW: document.documentElement.scrollWidth,
        innerW: innerWidth,
        dirty: tab.classList.contains('is-dirty'),
        closeActive: close.dataset.active,
        closeOpacity: getComputedStyle(close).opacity,
        hitIsClose: Boolean(hit && close.contains(hit)),
        closes: closes.map(candidate => {
          const tabEl = window.__lqTest.element(`.tab-item[data-tab-id="${candidate.dataset.tabId}"]`);
          const tr = tabEl.getBoundingClientRect();
          const cr = candidate.getBoundingClientRect();
          return { title: candidate.getAttribute('aria-label'), tabL: +tr.left.toFixed(2), tabR: +tr.right.toFixed(2), closeL: +cr.left.toFixed(2), closeR: +cr.right.toFixed(2), inset: +(tr.right - cr.right).toFixed(2), inside: cr.left >= tr.left - 0.5 && cr.right <= tr.right + 0.5 };
        }),
        closesAligned: closes.every(candidate => {
          const tabEl = window.__lqTest.element(`.tab-item[data-tab-id="${candidate.dataset.tabId}"]`);
          const tr = tabEl.getBoundingClientRect();
          const cr = candidate.getBoundingClientRect();
          return cr.left >= tr.left - 0.5 && cr.right <= tr.right + 0.5 && Math.abs((tr.right - cr.right) - 3) <= 0.25;
        }),
      };
    });

    const clean = await readGeometry();
    check(clean.barScrollWidth > clean.vpClientWidth + 100 && clean.vpScrollLeft > 0, 'tab strip overflows and has scrolled to the rightmost active tab', JSON.stringify({ scrollWidth: clean.barScrollWidth, clientWidth: clean.vpClientWidth, scrollLeft: clean.vpScrollLeft }));
    check(!clean.dirty && clean.closeActive === 'true' && clean.closeOpacity === '1', 'before edit: rightmost tab is clean with an active close button');
    check(clean.tab.l >= clean.vp.l - 0.5 && clean.tab.r <= clean.vp.r + 0.5 && clean.close.l >= clean.vp.l - 0.5 && clean.close.r <= clean.vp.r + 0.5, 'before edit: clean rightmost active tab and close target are fully visible', JSON.stringify({ vp: clean.vp, tab: clean.tab, close: clean.close }));
    check(clean.closesAligned, 'before edit: every overlay close button sits inside its tab box at 3px inset', JSON.stringify(clean.closes));

    // First edit on the rightmost tab: its dirty dot appears and the tab grows.
    await p.locator('.tiptap').click();
    await p.keyboard.insertText('末页首次输入');
    await mock.sleep(240);
    const dirty = await readGeometry();
    check(dirty.dirty, 'rightmost active tab becomes dirty on first edit');
    const widthDelta = dirty.tab.w - clean.tab.w;
    check(widthDelta >= 10, `dirty dot widens the active rightmost tab by >=10px (${clean.tab.w} -> ${dirty.tab.w})`);
    check(dirty.vpScrollLeft > clean.vpScrollLeft + 4, 'first edit scrolls the strip to reveal the newly widened active tab', `scrollLeft ${clean.vpScrollLeft} -> ${dirty.vpScrollLeft}`);
    check(dirty.tab.l >= dirty.vp.l - 0.5 && dirty.tab.r <= dirty.vp.r + 0.5 && dirty.close.l >= dirty.vp.l - 0.5 && dirty.close.r <= dirty.vp.r + 0.5 && dirty.close.t >= dirty.tab.t - 0.5 && dirty.close.b <= dirty.tab.b + 0.5, 'after first edit: widened dirty rightmost tab and its close hit target are fully inside the scroller', JSON.stringify({ vp: dirty.vp, tab: dirty.tab, close: dirty.close }));
    check(dirty.vp.r - dirty.tab.r >= -0.5 && dirty.close.r <= dirty.tab.r - 2 && Math.abs(dirty.tab.r - dirty.close.r - 3) <= 0.25, 'after first edit: active tab right edge stays inside the scroller and the 3px close inset is preserved', JSON.stringify({ rightMargin: +(dirty.vp.r - dirty.tab.r).toFixed(2), closeInset: +(dirty.tab.r - dirty.close.r).toFixed(2) }));
    check(dirty.hitIsClose, 'after first edit: close button center is hit-testable, not clipped or covered');
    check(dirty.closesAligned, 'after dirty width change: all close overlays remain aligned inside their tabs', JSON.stringify(dirty.closes));
    check(Math.abs(dirty.docSW - dirty.innerW) <= 0.6 && dirty.innerW === 360, 'dirty rightmost tab adds no document horizontal overflow', JSON.stringify({ docSW: dirty.docSW, innerW: dirty.innerW }));

    const strip = await p.evaluateHandle(() => {
      let changes = 0;
      const observer = new MutationObserver(records => { changes += records.length; });
      observer.observe(window.__lqTest.element('#tab-viewport'), { subtree: true, childList: true, attributes: true });
      return () => {
        observer.disconnect();
        return changes;
      };
    });
    await p.keyboard.type('more');
    eq(await strip.evaluate(stop => stop()), 0, 'typing into an already dirty file leaves the tab strip intact');
    await strip.dispose();

    // Resize after a manual scroll-away must bring the widened active tab back.
    await p.evaluate(() => { window.__lqTest.element('#tab-viewport').scrollLeft = 0; });
    await mock.sleep(80);
    const scrolledAway = await readGeometry();
    check(scrolledAway.vpScrollLeft === 0 && scrolledAway.tab.r > scrolledAway.vp.r + 10, 'manual scroll-away hides the rightmost active tab (setup for resize reveal)', JSON.stringify({ scrollLeft: scrolledAway.vpScrollLeft, tabRight: scrolledAway.tab.r, vpRight: scrolledAway.vp.r }));
    await p.setViewportSize({ width: 380, height: 640 });
    await mock.sleep(320);
    const resized = await readGeometry();
    check(resized.innerW === 380 && resized.vpScrollLeft > 0 && resized.tab.l >= resized.vp.l - 0.5 && resized.tab.r <= resized.vp.r + 0.5 && resized.close.l >= resized.vp.l - 0.5 && resized.close.r <= resized.vp.r + 0.5 && resized.hitIsClose, 'window resize re-reveals the widened dirty active tab and its close target', JSON.stringify({ vp: resized.vp, tab: resized.tab, close: resized.close, scrollLeft: resized.vpScrollLeft }));
  } finally {
    await mock.close();
  }
});
