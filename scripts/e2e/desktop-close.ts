import {
  check, createNativeDesktop, editKeys, eq, readManifestFor, tabIdsFor, section, url, waitPromptFor,
} from './harness.ts';

// D6: resolving dirty background tabs during window close must not rewrite the
// persisted active tab to whichever tab was asked last. Genuine keyboard edits
// make the background tabs dirty; every exit path restores the original tab.
await section('desktop-close-restores-active', async () => {
  const prepareExitScenario = async () => {
    const mock = await createNativeDesktop();
    const p = mock.page;
    const dir = 'C:\\mock\\exit';
    const keys = ['a', 'b', 'c', 'd', 'e', 'f'];
    const paths: Record<string, string> = {};
    const contents: Record<string, string> = {};
    for (const key of keys) {
      paths[key] = `${dir}\\${key}.md`;
      contents[key] = `${key.toUpperCase()} body paragraph.\n`;
      mock.setFile(paths[key], contents[key]);
    }
    await p.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    for (const key of keys) await mock.openFileByDialog(paths[key]);
    const activate = async (key: string) => {
      await p.locator('.tab-item', { hasText: `${key}.md` }).click();
      await p.waitForFunction(expected => window.__lqTest.api.getState().title === expected, `${key}.md`, { timeout: 5000 });
      await mock.sleep(240);
    };
    // b, d and e are background dirty tabs created by real typing only.
    for (const key of ['b', 'd', 'e']) {
      await activate(key);
      await p.locator('.tiptap').click();
      await p.keyboard.press(editKeys.documentEnd);
      await p.keyboard.insertText(` EDIT-${key.toUpperCase()}`);
      await mock.sleep(160);
      const st = await mock.state();
      if (!(st.isDirty === true && st.title === `${key}.md`)) throw new Error(`setup failed: ${key}.md was not dirtied by real typing`);
    }
    // Return to the middle clean tab c.md so it becomes the persisted active tab.
    await activate('c');
    await mock.sleep(300);
    const ws = await mock.workspace();
    const ids = tabIdsFor(ws, paths);
    return { mock, p, keys, paths, contents, ids };
  };

  // 1) Success path: save b.md, discard d.md, save e.md; commit from c.md and survive restart.
  {
    const { mock, p, keys, paths, contents, ids } = await prepareExitScenario();
    try {
      const ws0 = await mock.workspace();
      const manifest0 = await readManifestFor(p);
      check(
        ws0.activeTabId === ids.c && (await mock.state()).title === 'c.md' && manifest0?.activeTabId === ids.c,
        'D6 setup: c.md is active in memory and in the manifest before closing',
        JSON.stringify({ active: ws0.activeTabId, expected: ids.c, manifest: manifest0?.activeTabId }),
      );
      check(
        ws0.tabs.find(tab => tab.id === ids.b)?.isDirty === true &&
          ws0.tabs.find(tab => tab.id === ids.d)?.isDirty === true &&
          ws0.tabs.find(tab => tab.id === ids.e)?.isDirty === true &&
          ws0.tabs.find(tab => tab.id === ids.c)?.isDirty === false,
        'D6 setup: b/d/e are genuinely dirty background tabs while c.md is clean',
        JSON.stringify(ws0.tabs.map(tab => ({ id: tab.id, title: tab.title, dirty: tab.isDirty }))),
      );
      await mock.requestSystemClose();
      await waitPromptFor(p, 'b.md');
      await mock.sleep(140);
      check((await p.locator('.modal-card').innerText()).includes('b.md'), 'D6 success: first prompt is for background dirty b.md');
      await p.locator('.modal-footer [data-action="save"]').click();
      await waitPromptFor(p, 'd.md');
      await mock.sleep(140);
      await p.locator('.modal-footer [data-action="discard"]').click();
      await waitPromptFor(p, 'e.md');
      await mock.sleep(140);
      await p.locator('.modal-footer [data-action="save"]').click();
      const closed = await mock.waitUntil(async () => mock.forceCloseCount === 1, 6000);
      await mock.sleep(420);
      const ws = await mock.workspace();
      const st = await mock.state();
      const manifest = await readManifestFor(p);
      const byId = (id: string) => ws.tabs.find(tab => tab.id === id);
      check(closed && mock.forceCloseCount === 1, 'D6 success: close commits and calls force_close once');
      eq(st.title, 'c.md', 'D6 success: UI returns to originally active c.md before closing');
      eq(ws.activeTabId, ids.c, 'D6 success: workspace active tab is original c.md, not last prompted e.md');
      eq(manifest?.activeTabId, ids.c, 'D6 success: persisted manifest activeTabId is original c.md');
      check(ws.tabs.filter(tab => tab.path !== null).map(tab => tab.path).join(',') === keys.map(key => paths[key]).join(','), 'D6 success: opened tab order is unchanged', JSON.stringify(ws.tabs.map(tab => tab.path)));
      check(
        (mock.files.get(paths.b) ?? '').includes('EDIT-B') && (mock.files.get(paths.e) ?? '').includes('EDIT-E'),
        'D6 success: tabs chosen for save were written to disk without losing edits',
        JSON.stringify({ b: mock.files.get(paths.b), e: mock.files.get(paths.e) }),
      );
      eq(mock.files.get(paths.d), contents.d, 'D6 success: discarded d.md never writes to disk');
      check(
        mock.files.get(paths.a) === contents.a && mock.files.get(paths.c) === contents.c && mock.files.get(paths.f) === contents.f,
        'D6 success: clean files a/c/f are untouched on disk',
      );
      check(
        byId(ids.b)?.isDirty === false && byId(ids.b)?.draftMarkdown.includes('EDIT-B') && byId(ids.e)?.isDirty === false && byId(ids.e)?.draftMarkdown.includes('EDIT-E'),
        'D6 success: saved tabs are clean with their saved content',
        JSON.stringify([byId(ids.b), byId(ids.e)]),
      );
      check(
        byId(ids.d)?.isDirty === false && !byId(ids.d)?.draftMarkdown.includes('EDIT-D') && byId(ids.d)?.draftMarkdown === byId(ids.d)?.baselineMarkdown,
        'D6 success: discarded d.md is reset to its clean baseline',
        JSON.stringify(byId(ids.d)),
      );
      check(
        !mock.recovery.has(ids.b) && !mock.recovery.has(ids.d) && !mock.recovery.has(ids.e) && !mock.recovery.has(ids.c),
        'D6 success: recovery snapshots are cleared for saved, discarded and clean tabs',
        JSON.stringify([...mock.recovery.keys()]),
      );
      check(st.isDirty === false && (await mock.markdown()).includes('C body paragraph'), 'D6 success: original c.md stays mounted and clean');

      // Restart from the persisted manifest: order and active tab both survive.
      await p.reload({ waitUntil: 'networkidle' });
      await mock.waitReady();
      await mock.sleep(300);
      const restarted = await mock.workspace();
      const restartedState = await mock.state();
      check(
        restarted.activeTabId === ids.c && restartedState.title === 'c.md',
        'D6 success restart: c.md is the restored active tab and title',
        JSON.stringify({ active: restarted.activeTabId, expected: ids.c, title: restartedState.title }),
      );
      check(restarted.tabs.map(tab => tab.path).join(',') === keys.map(key => paths[key]).join(','), 'D6 success restart: tab order is restored');
      eq(await p.locator('.modal-card').count(), 0, 'D6 success restart: no recovery prompts remain after the resolved close');
      check(
        restarted.tabs.find(tab => tab.id === ids.b)?.draftMarkdown.includes('EDIT-B') && restarted.tabs.find(tab => tab.id === ids.e)?.draftMarkdown.includes('EDIT-E'),
        'D6 success restart: saved background tabs reload their saved content',
        JSON.stringify(restarted.tabs.filter(tab => [ids.b, ids.e].includes(tab.id)).map(tab => tab.draftMarkdown)),
      );
    } finally {
      await mock.close();
    }
  }

  // 2) Cancel path: discard b.md, then cancel on d.md. Original c.md is restored;
  // b.md stays discarded/clean, d.md and e.md stay dirty with snapshots.
  {
    const { mock, p, paths, contents, ids } = await prepareExitScenario();
    try {
      await mock.requestSystemClose();
      await waitPromptFor(p, 'b.md');
      await mock.sleep(140);
      await p.locator('.modal-footer [data-action="discard"]').click();
      await waitPromptFor(p, 'd.md');
      await mock.sleep(140);
      await p.locator('.modal-footer [data-action="cancel"]').click();
      await p.waitForFunction(() => document.querySelector('.modal-card') === null, null, { timeout: 5000 });
      await mock.sleep(480);
      const ws = await mock.workspace();
      const st = await mock.state();
      const manifest = await readManifestFor(p);
      const byId = (id: string) => ws.tabs.find(tab => tab.id === id);
      eq(mock.forceCloseCount, 0, 'D6 cancel: force_close is not called');
      eq(ws.activeTabId, ids.c, 'D6 cancel: workspace returns to original c.md');
      eq(st.title, 'c.md', 'D6 cancel: titlebar shows original c.md');
      eq(manifest?.activeTabId, ids.c, 'D6 cancel: manifest activeTabId is restored to original c.md');
      check(
        byId(ids.b)?.isDirty === false && byId(ids.b)?.draftMarkdown === byId(ids.b)?.baselineMarkdown && !byId(ids.b)?.draftMarkdown.includes('EDIT-B'),
        'D6 cancel: already-discarded b.md stays clean at its baseline',
        JSON.stringify(byId(ids.b)),
      );
      check(!mock.recovery.has(ids.b), 'D6 cancel: discarded b.md snapshot stays deleted', JSON.stringify([...mock.recovery.keys()]));
      eq(mock.files.get(paths.b), contents.b, 'D6 cancel: discarded b.md never writes to disk');
      check(
        byId(ids.d)?.isDirty === true && byId(ids.d)?.draftMarkdown.includes('EDIT-D') && byId(ids.e)?.isDirty === true && byId(ids.e)?.draftMarkdown.includes('EDIT-E'),
        'D6 cancel: cancelled d.md and unprocessed e.md keep their dirty drafts',
        JSON.stringify([byId(ids.d), byId(ids.e)]),
      );
      check(
        (mock.recovery.get(ids.d)?.content ?? '').includes('EDIT-D') && (mock.recovery.get(ids.e)?.content ?? '').includes('EDIT-E'),
        'D6 cancel: dirty d.md and e.md keep their recovery snapshots',
        JSON.stringify([...mock.recovery.keys()]),
      );
      check(byId(ids.c)?.isDirty === false && (await mock.markdown()).includes('C body paragraph'), 'D6 cancel: original c.md is mounted clean and unchanged');
      check(ws.tabs.filter(tab => tab.path !== null).map(tab => tab.path).join(',') === ['a', 'b', 'c', 'd', 'e', 'f'].map(key => paths[key]).join(','), 'D6 cancel: opened tab order is unchanged', JSON.stringify(ws.tabs.map(tab => tab.path)));
    } finally {
      await mock.close();
    }
  }

  // 3) Save-failure path: b.md saves, d.md save throws. Close aborts, original
  // c.md is restored and persisted; d/e drafts and snapshots are kept.
  {
    const { mock, p, paths, contents, ids } = await prepareExitScenario();
    try {
      mock.beforeInvoke = async (cmd, args, _mock) => {
        if (cmd === 'write_markdown_file_checked' && args.path === paths.d) {
          throw '模拟磁盘写入失败（D6 回归）';
        }
      };
      await mock.requestSystemClose();
      await waitPromptFor(p, 'b.md');
      await mock.sleep(140);
      await p.locator('.modal-footer [data-action="save"]').click();
      await waitPromptFor(p, 'd.md');
      await mock.sleep(140);
      await p.locator('.modal-footer [data-action="save"]').click();
      await p.waitForFunction(() => document.querySelector('.modal-card') === null, null, { timeout: 5000 });
      await mock.sleep(520);
      const ws = await mock.workspace();
      const st = await mock.state();
      const manifest = await readManifestFor(p);
      const byId = (id: string) => ws.tabs.find(tab => tab.id === id);
      eq(mock.forceCloseCount, 0, 'D6 save-failure: close is aborted and force_close is not called');
      eq(ws.activeTabId, ids.c, 'D6 save-failure: workspace returns to original c.md');
      eq(st.title, 'c.md', 'D6 save-failure: titlebar shows original c.md');
      eq(manifest?.activeTabId, ids.c, 'D6 save-failure: manifest activeTabId is restored to original c.md');
      check(
        byId(ids.b)?.isDirty === false && byId(ids.b)?.draftMarkdown.includes('EDIT-B') && (mock.files.get(paths.b) ?? '').includes('EDIT-B'),
        'D6 save-failure: earlier saved b.md stays written and clean',
        JSON.stringify({ tab: byId(ids.b), disk: mock.files.get(paths.b) }),
      );
      check(
        byId(ids.d)?.isDirty === true && byId(ids.d)?.draftMarkdown.includes('EDIT-D') && mock.files.get(paths.d) === contents.d,
        'D6 save-failure: failed d.md stays dirty with its draft and untouched disk',
        JSON.stringify({ tab: byId(ids.d), disk: mock.files.get(paths.d) }),
      );
      check(
        byId(ids.e)?.isDirty === true && byId(ids.e)?.draftMarkdown.includes('EDIT-E'),
        'D6 save-failure: not-yet-asked e.md stays dirty with its draft',
        JSON.stringify(byId(ids.e)),
      );
      check(
        (mock.recovery.get(ids.d)?.content ?? '').includes('EDIT-D') && (mock.recovery.get(ids.e)?.content ?? '').includes('EDIT-E'),
        'D6 save-failure: dirty d.md and e.md keep their recovery snapshots',
        JSON.stringify([...mock.recovery.keys()]),
      );
      check((await mock.toastTexts()).some(text => text.includes('保存失败')), 'D6 save-failure: user sees the save failure toast', JSON.stringify(await mock.toastTexts()));
      eq(ws.savingTabIds.length, 0, 'D6 save-failure: save operation is cleaned up');
      check(ws.tabs.filter(tab => tab.path !== null).map(tab => tab.path).join(',') === ['a', 'b', 'c', 'd', 'e', 'f'].map(key => paths[key]).join(','), 'D6 save-failure: opened tab order is unchanged', JSON.stringify(ws.tabs.map(tab => tab.path)));
      check(byId(ids.c)?.isDirty === false && (await mock.markdown()).includes('C body paragraph'), 'D6 save-failure: original c.md is mounted clean and unchanged');
    } finally {
      await mock.close();
    }
  }
});
