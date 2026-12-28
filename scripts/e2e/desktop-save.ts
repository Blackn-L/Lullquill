import {
  check, createNativeDesktop, editKeys, eq, readManifestFor, required, section, storedRecentFiles, url,
} from './harness.ts';

await section('desktop-saveas-conflict-bind', async () => {
  {
    const mock = await createNativeDesktop();
    try {
      const p = mock.page;
      const A = 'C:\\mock\\A.md';
      const B = 'C:\\mock\\B.md';
      const originalA = '# A\n\ndisk A original\n';
      const originalB = '# B\n\ndisk B original\n';
      mock.setFile(A, originalA);
      mock.setFile(B, originalB);
      await p.goto(url, { waitUntil: 'networkidle' });
      await mock.waitReady();
      await mock.openFileByDialog(A);
      const tabId = required((await mock.workspace()).activeTabId, 'active tab id');

      // Regression: ordinary save of the original path still uses its recorded fingerprint.
      await p.locator('.tiptap').click();
      await p.keyboard.press(editKeys.documentEnd);
      await p.keyboard.insertText(' first normal save');
      await mock.sleep(160);
      mock.calls = [];
      await p.keyboard.press('ControlOrMeta+s');
      await p.waitForFunction(() => window.__lqTest.api.getState().isDirty === false, null, { timeout: 5000 });
      await mock.sleep(260);
      let writes = mock.writeCalls();
      check(writes.length === 1, 'ordinary Ctrl+S performs one checked write', JSON.stringify(writes));
      eq(writes[0].args.path, A, 'ordinary save writes original path A');
      eq(writes[0].args.expectedFingerprint, mock.fp(originalA), 'ordinary save expects A recorded fingerprint');
      eq(writes[0].args.overwrite, false, 'ordinary save does not force overwrite');
      const savedA = mock.files.get(A);

      // Save As A -> B: B changes after fileStamp(B) before checked write.
      await p.locator('.tiptap').click();
      await p.keyboard.press(editKeys.documentEnd);
      await p.keyboard.insertText(' second local for B');
      await mock.sleep(160);
      const fpBAtStamp = mock.fp(originalB);
      const bChangedAtConflict = '# B\n\nB changed between stamp and write\n';
      let mutatedB = false;
      mock.beforeInvoke = async (cmd, _args, m) => {
        if (cmd === 'write_markdown_file_checked' && !mutatedB) {
          mutatedB = true;
          m.setFile(B, bChangedAtConflict);
        }
      };
      mock.nextSave = B;
      mock.calls = [];
      await p.keyboard.press('ControlOrMeta+Shift+s');
      await p.waitForSelector('.modal-card', { timeout: 5000 });
      await mock.sleep(140);
      writes = mock.writeCalls();
      eq(writes.length, 1, 'Save As conflict attempt issued one write');
      eq(writes[0].args.path, B, 'Save As conflict attempt targeted B');
      eq(writes[0].args.expectedFingerprint, fpBAtStamp, 'Save As expected B fingerprint from file_stamp(B)');
      eq(writes[0].args.overwrite, false, 'Save As conflict attempt was not forced');
      eq(await p.locator('.modal-title').textContent().then(t => t?.trim()), '文件已在外部修改', 'B race opens external modification dialog for the attempted target');
      check((await p.locator('.modal-card').innerText()).includes(B), 'conflict dialog names target B');
      eq(mock.files.get(A), savedA, 'A disk file is untouched while resolving B conflict');
      check((await mock.markdown()).includes('second local for B') && (await mock.state()).isDirty, 'local draft remains dirty in tab still bound to A');

      await p.locator('.modal-footer [data-action="overwrite"]').click();
      await p.waitForFunction(() => window.__lqTest.api.getState().isDirty === false && window.__lqTest.api.getState().path === 'C:\\mock\\B.md', null, { timeout: 5000 });
      await mock.sleep(340);
      writes = mock.writeCalls();
      eq(writes.length, 2, 'overwrite performs exactly one checked retry');
      eq(writes[1].args.path, B, 'overwrite retry writes B, never the original A');
      eq(writes[1].args.overwrite, false, 'overwrite retry checks the confirmed fingerprint');
      eq(writes[1].args.expectedFingerprint, mock.fp(bChangedAtConflict), 'overwrite retry expects the disk state shown in the dialog');
      check(writes.every(call => call.args.path === B), 'every write in the Save As resolution targets B only', JSON.stringify(writes.map(call => call.args.path)));
      eq(mock.files.get(A), savedA, 'Save As overwrite never modifies original file A');
      const finalB = required(mock.files.get(B), B);
      check(Boolean(finalB && finalB.includes('first normal save') && finalB.includes('second local for B')), 'B receives the full local draft', finalB);
      const st = await mock.state();
      eq(st.path, B, 'tab rebinds path to B after overwrite');
      eq(st.title, 'B.md', 'tab title becomes B.md after overwrite');
      eq(st.diskFingerprint, mock.fp(finalB), 'tab fingerprint matches newly written B');
      eq(await p.locator('.modal-card').count(), 0, 'conflict dialog closed after overwrite');
      check((await mock.toastTexts()).some(text => text.includes('已覆盖磁盘文件')), 'overwrite success toast is shown');
      const ws = await mock.workspace();
      eq(ws.tabs.find(tab => tab.id === tabId)?.path, B, 'workspace tab record is bound to B');
    } finally {
      await mock.close();
    }
  }

  {
    // Reload choice for Save As conflict B: reads B (even if B changed during dialog) and rebinds the tab to B.
    const mock = await createNativeDesktop();
    try {
      const p = mock.page;
      const A = 'C:\\mock\\A.md';
      const B = 'C:\\mock\\B.md';
      const originalA = '# A\n\ndisk A original\n';
      mock.setFile(A, originalA);
      mock.setFile(B, '# B\n\nB initial\n');
      await p.goto(url, { waitUntil: 'networkidle' });
      await mock.waitReady();
      await mock.openFileByDialog(A);
      const tabId = required((await mock.workspace()).activeTabId, 'active tab id');
      await p.locator('.tiptap').click();
      await p.keyboard.press(editKeys.documentEnd);
      await p.keyboard.insertText(' local draft that must not leak to A');
      await mock.sleep(160);
      let mutated = false;
      mock.beforeInvoke = async (cmd, _args, m) => {
        if (cmd === 'write_markdown_file_checked' && !mutated) {
          mutated = true;
          m.setFile(B, '# B\n\nB changed at conflict\n');
        }
      };
      mock.nextSave = B;
      mock.calls = [];
      await p.keyboard.press('ControlOrMeta+Shift+s');
      await p.waitForSelector('.modal-card', { timeout: 5000 });
      await mock.sleep(140);
      eq(mock.writeCalls().length, 1, 'Save As B race produced one conflict attempt before reload');
      eq(mock.writeCalls()[0].args.path, B, 'conflict attempt was for B');
      mock.beforeInvoke = null;
      const latestB = '# B\n\nB changed again during dialog\n';
      mock.setFile(B, latestB);
      await p.locator('.modal-footer [data-action="reload"]').click();
      await p.waitForFunction(() => {
        const s = window.__lqTest.api.getState();
        return s.path === 'C:\\mock\\B.md' && s.isDirty === false && window.__lqTest.api.getMarkdown().includes('B changed again during dialog');
      }, null, { timeout: 5000 });
      await mock.sleep(360);
      eq(await p.locator('.modal-card').count(), 0, 'reload resolves Save As conflict without a second prompt');
      const st = await mock.state();
      eq(st.title, 'B.md', 'reload binds title to B.md');
      eq(mock.files.get(A), originalA, 'reload from B never reads or writes original A');
      const md = await mock.markdown();
      check(md.includes('B changed again during dialog') && !md.includes('local draft that must not leak'), 'reload mounts latest disk B content and discards local draft', md);
      const ws = await mock.workspace();
      const tab = required(ws.tabs.find(item => item.id === tabId), 'reloaded tab');
      eq(tab.path, B, 'reloaded tab path is rebound to B');
      eq(tab.title, 'B.md', 'reloaded tab workspace title is B.md');
      eq(tab.diskFingerprint, mock.fp(latestB), 'reloaded tab fingerprint matches latest B content');
      check(Boolean(tab.baselineMarkdown.includes('B changed again during dialog') && tab.draftMarkdown.includes('B changed again during dialog') && !tab.baselineMarkdown.includes('local draft')), 'reloaded baseline and draft are both B content', JSON.stringify(tab));
      eq(st.diskFingerprint, mock.fp(latestB), 'active state fingerprint matches latest B');
      const writesB = mock.writeCalls();
      eq(writesB.length, 1, 'reload performs no overwrite write');
      eq(writesB[0].args.path, B, 'only attempted B write occurred during conflict');
      check(!mock.recovery.get(tabId)?.content.includes('local draft that must not leak to A'), 'dirty local recovery snapshot for tab is cleared by reload');
      eq(mock.files.get(B), latestB, 'B on disk remains latest external version');
      check((await mock.toastTexts()).some(text => text.includes('已重新载入磁盘版本')), 'reload-from-conflict toast is shown');
      const storedRecent = await storedRecentFiles(p);
      check(storedRecent?.[0]?.path === B, 'rebound B is promoted in recent files', JSON.stringify(storedRecent));
      const manifest = await readManifestFor(p);
      check(Boolean(manifest && manifest.tabs.some(item => item.id === tabId && item.path === B)), 'session metadata persists rebound B path');
    } finally {
      await mock.close();
    }
  }
});

await section('desktop-overwrite-recreate-race', async () => {
  {
    // B exists at dialog; it is deleted before the checked overwrite retry.
    const mock = await createNativeDesktop();
    try {
      const p = mock.page;
      const A = 'C:\\mock\\A.md';
      const B = 'C:\\mock\\B.md';
      const originalA = '# A\n\ndisk A original\n';
      mock.setFile(A, originalA);
      mock.setFile(B, '# B\n\ndisk B initial\n');
      await p.goto(url, { waitUntil: 'networkidle' });
      await mock.waitReady();
      await mock.openFileByDialog(A);
      await p.locator('.tiptap').click();
      await p.keyboard.press(editKeys.documentEnd);
      await p.keyboard.insertText(' local race draft');
      await mock.sleep(160);
      let mutated = false;
      mock.beforeInvoke = async (cmd, _args, m) => {
        if (cmd === 'write_markdown_file_checked' && !mutated) {
          mutated = true;
          m.setFile(B, '# B\n\nB conflict snapshot\n');
        }
      };
      mock.nextSave = B;
      mock.calls = [];
      await p.keyboard.press('ControlOrMeta+Shift+s');
      await p.waitForSelector('.modal-card', { timeout: 5000 });
      await mock.sleep(140);
      mock.beforeInvoke = null;
      mock.deleteFile(B); // disappears while the overwrite dialog is still open
      await p.locator('.modal-footer [data-action="overwrite"]').click();
      await p.waitForFunction(() => {
        const title = document.querySelector('.modal-title')?.textContent?.trim();
        return title === '文件已在外部删除或移动';
      }, null, { timeout: 5000 });
      await mock.sleep(180);
      const writes = mock.writeCalls();
      eq(writes.length, 2, 'checked retry detects the target vanished');
      check(writes.every(call => call.args.path === B && call.args.overwrite === false), 'no forced write was issued before re-asking', JSON.stringify(writes));
      check((await p.locator('.modal-card').innerText()).includes(B), 're-asked missing dialog still names target B');
      eq(mock.files.has(B), false, 'B remains missing until an explicit recreate choice');
      eq(mock.files.get(A), originalA, 'original A is untouched throughout Save As B race');
      const st = await mock.state();
      eq(st.path, A, 'cancelled re-prompt leaves tab bound to original A');
      check(st.isDirty && (await mock.markdown()).includes('local race draft'), 'local draft remains dirty after cancelled re-prompt');
      await p.locator('.modal-footer [data-action="cancel"]').click();
      await mock.sleep(220);
      eq(await p.locator('.modal-card').count(), 0, 'cancel closes re-asked missing dialog');
      eq(mock.files.has(B), false, 'cancel after target vanished does not create B');
      eq(mock.writeCalls().length, 2, 'cancel after target vanished stops retries');
    } finally {
      await mock.close();
    }
  }

  {
    // A deletion during the retry must trigger another prompt before recreation.
    const mock = await createNativeDesktop();
    try {
      const p = mock.page;
      const A = 'C:\\mock\\A.md';
      const originalA = '# A\n\ndisk A original\n';
      mock.setFile(A, originalA);
      await p.goto(url, { waitUntil: 'networkidle' });
      await mock.waitReady();
      await mock.openFileByDialog(A);
      const tabId = required((await mock.workspace()).activeTabId, 'active tab id');
      await p.locator('.tiptap').click();
      await p.keyboard.press(editKeys.documentEnd);
      await p.keyboard.insertText(' local survives deletion');
      await mock.sleep(160);
      const localMarkdown = await mock.markdown();
      const externalA = '# A\n\nexternal changed A\n';
      mock.setFile(A, externalA);
      mock.calls = [];
      await p.keyboard.press('ControlOrMeta+s');
      await p.waitForSelector('.modal-card', { timeout: 5000 });
      await mock.sleep(140);
      eq((await p.locator('.modal-title').textContent())?.trim(), '文件已在外部修改', 'ordinary save against changed A opens modified conflict');
      mock.beforeInvoke = async (cmd, args, m) => {
        if (cmd === 'write_markdown_file_checked' && args.path === A) {
          m.beforeInvoke = null;
          m.deleteFile(A);
        }
      };
      await p.locator('.modal-footer [data-action="overwrite"]').click();
      await p.waitForFunction(() => document.querySelector('.modal-title')?.textContent?.trim() === '文件已在外部删除或移动', null, { timeout: 5000 });
      await mock.sleep(200);
      let writes = mock.writeCalls();
      eq(writes.length, 2, 'checked overwrite that meets a new conflict does not write or silently retry');
      eq(writes[0].args.overwrite, false, 'first attempt was normal checked save');
      eq(writes[0].args.expectedFingerprint, mock.fp(originalA), 'first attempt expected original A fingerprint');
      eq(writes[1].args.overwrite, false, 'confirmed overwrite remains conditional');
      eq(writes[1].args.path, A, 'confirmed overwrite targeted original A');
      eq(mock.files.has(A), false, 'A is still missing after checked conflict; no recreate happened silently');
      const missingButtons = (await p.locator('.modal-footer .btn').allTextContents()).map(text => text.trim());
      check(missingButtons.includes('重新创建文件') && missingButtons.includes('另存为…') && missingButtons.includes('取消') && !missingButtons.includes('覆盖磁盘文件'), 'new missing conflict asks recreate/saveAs/cancel', JSON.stringify(missingButtons));
      eq((await mock.state()).isDirty, true, 'tab remains dirty after checked conflict re-prompt');
      check((await mock.markdown()).includes('local survives deletion'), 'local content intact while re-prompted');
      await p.locator('.modal-footer [data-action="recreate"]').click();
      await p.waitForFunction(() => window.__lqTest.api.getState().isDirty === false, null, { timeout: 5000 });
      await mock.sleep(320);
      writes = mock.writeCalls();
      eq(writes.length, 3, 'only explicit recreate adds the third write');
      eq(writes[2].args.overwrite, false, 'explicit recreate refuses an unexpected existing file');
      eq(writes[2].args.expectedFingerprint, null, 'explicit recreate of missing target sends expectedFingerprint=null');
      eq(writes[2].args.path, A, 'explicit recreate targets A');
      eq(mock.files.get(A), localMarkdown, 'explicit recreate writes local draft to recreated A');
      const st = await mock.state();
      eq(st.isDirty, false, 'explicit recreate leaves tab clean');
      eq(st.path, A, 'explicit recreate keeps path A');
      eq(st.diskFingerprint, mock.fp(required(mock.files.get(A), A)), 'explicit recreate updates fingerprint');
      eq((await mock.workspace()).tabs.find(tab => tab.id === tabId)?.isDirty, false, 'workspace tab clean after explicit recreate');
    } finally {
      await mock.close();
    }
  }

  {
    // Existing target changes again during dialog: the checked write must reject the unseen state.
    const mock = await createNativeDesktop();
    try {
      const p = mock.page;
      const A = 'C:\\mock\\A.md';
      const B = 'C:\\mock\\B.md';
      mock.setFile(A, '# A\n\ndisk A original\n');
      mock.setFile(B, '# B\n\ndisk B initial\n');
      await p.goto(url, { waitUntil: 'networkidle' });
      await mock.waitReady();
      await mock.openFileByDialog(A);
      await p.locator('.tiptap').click();
      await p.keyboard.press(editKeys.documentEnd);
      await p.keyboard.insertText(' local for B third state');
      await mock.sleep(160);
      const localMarkdownForB = await mock.markdown();
      let mutated = false;
      mock.beforeInvoke = async (cmd, _args, m) => {
        if (cmd === 'write_markdown_file_checked' && !mutated) {
          mutated = true;
          m.setFile(B, '# B\n\nB second state\n');
        }
      };
      mock.nextSave = B;
      mock.calls = [];
      await p.keyboard.press('ControlOrMeta+Shift+s');
      await p.waitForSelector('.modal-card', { timeout: 5000 });
      await mock.sleep(140);
      mock.beforeInvoke = null;
      const thirdState = '# B\n\nB third state while dialog open\n';
      mock.setFile(B, thirdState);
      await p.locator('.modal-footer [data-action="overwrite"]').click();
      // Still the same dialog target B, but now based on the third state: no write occurred yet.
      await mock.sleep(280);
      eq(await p.locator('.modal-title').textContent().then(t => t?.trim()), '文件已在外部修改', 'changed B re-opens modified conflict for same target');
      check((await p.locator('.modal-card').innerText()).includes(B), 're-asked dialog still names B');
      eq(mock.writeCalls().length, 2, 'the changed B rejected the first retry');
      eq(mock.files.get(B), thirdState, 'B third state untouched before second confirmation');
      await p.locator('.modal-footer [data-action="overwrite"]').click();
      await p.waitForFunction(() => window.__lqTest.api.getState().path === 'C:\\mock\\B.md' && window.__lqTest.api.getState().isDirty === false, null, { timeout: 5000 });
      await mock.sleep(320);
      const writes = mock.writeCalls();
      eq(writes.length, 3, 'second explicit confirmation performs one more checked retry');
      eq(writes[2].args.path, B, 'confirmed overwrite still targets B only');
      eq(writes[2].args.overwrite, false, 'confirmed overwrite remains conditional');
      eq(writes[2].args.expectedFingerprint, mock.fp(thirdState), 'confirmed overwrite expects third state shown to user');
      eq(mock.files.get(B), localMarkdownForB, 'B receives local draft after second confirmation');
      eq(mock.files.get(A), '# A\n\ndisk A original\n', 'original A remains untouched');
    } finally {
      await mock.close();
    }
  }
});

await section('desktop-modal-cancel-settle', async () => {
  {
    // Pending save conflict prompt (saveOps held) cancelled by system close; subsequent Ctrl+S and monitor work.
    const mock = await createNativeDesktop();
    try {
      const p = mock.page;
      const A = 'C:\\mock\\A.md';
      const originalA = '# A\n\ndisk A original\n';
      mock.setFile(A, originalA);
      await p.goto(url, { waitUntil: 'networkidle' });
      await mock.waitReady();
      await mock.openFileByDialog(A);
      const tabId = required((await mock.workspace()).activeTabId, 'active tab id');
      mock.setFile(A, '# A\n\nexternal changed once\n');
      await p.locator('.tiptap').click();
      await p.keyboard.press(editKeys.documentEnd);
      await p.keyboard.insertText(' local pending conflict');
      await mock.sleep(160);
      await p.keyboard.press('ControlOrMeta+s');
      await p.waitForSelector('.modal-card', { timeout: 5000 });
      await mock.sleep(140);
      eq((await p.locator('.modal-title').textContent())?.trim(), '文件已在外部修改', 'Ctrl+S opens pending conflict prompt');
      eq((await mock.workspace()).savingTabIds.includes(tabId), true, 'saveOps holds the pending checked save');

      await mock.requestSystemClose();
      await p.waitForFunction(() => document.querySelector('.modal-title')?.textContent?.trim() === '要保存对“A.md”的更改吗？', null, { timeout: 5000 });
      await mock.sleep(140);
      eq((await mock.workspace()).savingTabIds.length, 0, 'system close cancels conflict prompt and saveOps finally clears');
      check((await mock.markdown()).includes('local pending conflict') && (await mock.state()).isDirty, 'cancelled save conflict keeps dirty local draft');
      eq(mock.forceCloseCount, 0, 'close is waiting on the all-dirty-tabs prompt');
      await p.locator('.modal-footer [data-action="cancel"]').click();
      await mock.sleep(260);
      eq(await p.locator('.modal-card').count(), 0, 'cancel closes the unsaved-tabs prompt');
      eq(mock.forceCloseCount, 0, 'cancel aborts system close');

      // A second Ctrl+S must start a fresh save operation, not reuse a stuck Promise.
      await p.keyboard.press('ControlOrMeta+s');
      await p.waitForSelector('.modal-card', { timeout: 5000 });
      await mock.sleep(160);
      eq((await p.locator('.modal-title').textContent())?.trim(), '文件已在外部修改', 'second Ctrl+S opens a fresh conflict prompt');
      eq((await mock.workspace()).savingTabIds.includes(tabId), true, 'second Ctrl+S created a new pending save operation');
      await p.locator('.modal-footer [data-action="cancel"]').click();
      await p.waitForFunction(() => window.__lqTest.api.getWorkspaceState().savingTabIds.length === 0, null, { timeout: 5000 });
      await mock.sleep(100);

      // External monitor must also still be active after the cancelled prompt.
      mock.setFile(A, '# A\n\nexternal changed second time\n');
      await p.evaluate(() => window.dispatchEvent(new Event('focus')));
      await p.waitForSelector('.modal-card', { timeout: 5000 });
      await mock.sleep(160);
      eq((await p.locator('.modal-title').textContent())?.trim(), '文件已在外部修改', 'external monitor works after cancelled save conflict');
      check((await p.locator('.modal-card').innerText()).includes('A.md'), 'monitor conflict prompt refers to A');
      // Cancelling monitor prompt with a second system close should proceed to dirty confirm and then complete on Discard.
      await mock.requestSystemClose();
      await p.waitForFunction(() => document.querySelector('.modal-title')?.textContent?.trim() === '要保存对“A.md”的更改吗？', null, { timeout: 5000 });
      await mock.sleep(140);
      await p.locator('.modal-footer [data-action="discard"]').click();
      await mock.sleep(420);
      eq(mock.forceCloseCount, 1, 'subsequent system close completes force_close after prompt cancelled and Discard chosen');
      eq(await p.locator('.modal-card').count(), 0, 'no dialog stranded open after completed close flow');
      eq((await mock.state()).isDirty, false, 'Discard-on-exit reset tab to clean baseline');
      check(!mock.recovery.get(tabId)?.content.includes('local pending conflict'), 'Discard-on-exit removed dirty recovery snapshot');
      eq(mock.files.get(A), '# A\n\nexternal changed second time\n', 'Discard never writes local draft over disk');
    } finally {
      await mock.close();
    }
  }

  {
    // Recovery prompt cancelled by system close; force_close fails, so close aborts and recovery loop continues with next draft.
    const mock = await createNativeDesktop();
    try {
      const p = mock.page;
      mock.recovery.set('recover-newer', { id: 'recover-newer', path: null, title: 'Recover newer', content: 'newer pending draft body\n', updatedAt: 200 });
      mock.recovery.set('recover-older', { id: 'recover-older', path: null, title: 'Recover older', content: 'older pending draft body\n', updatedAt: 100 });
      mock.forceCloseError = 'simulated close refusal for regression test';
      await p.goto(url, { waitUntil: 'networkidle' });
      await p.waitForSelector('.modal-card', { timeout: 8000 });
      await mock.sleep(160);
      check((await p.locator('.modal-card').innerText()).includes('newer pending draft body'), 'first pending recovery prompt is newest draft');
      await mock.requestSystemClose();
      await p.waitForFunction(() => {
        const card = document.querySelector<HTMLElement>('.modal-card');
        return card && card.innerText.includes('older pending draft body');
      }, null, { timeout: 6000 });
      await mock.sleep(180);
      eq(mock.forceCloseCount, 1, 'system close attempted force_close while recovery prompt was pending');
      check((await p.locator('.modal-card').innerText()).includes('older pending draft body'), 'recovery loop continues to the next snapshot after failed close settles');
      eq(mock.recovery.has('recover-newer'), true, 'cancelled recovery prompt kept its snapshot');
      eq(mock.recovery.has('recover-older'), true, 'next recovery snapshot remains until user chooses');
      check((await mock.toastTexts()).some(text => text.includes('无法关闭窗口')), 'failed close reports friendly error toast');
      await p.locator('.modal-footer [data-action="discard"]').click();
      await mock.sleep(340);
      eq(await p.locator('.modal-card').count(), 0, 'recovery loop finishes normally after continuation');
      eq(mock.recovery.has('recover-newer'), true, 'dismissed first snapshot remains for later launch');
      eq(mock.recovery.has('recover-older'), false, 'discarded second snapshot is deleted');
      // Reset simulated close failure; later close should work normally.
      mock.forceCloseError = null;
      await mock.requestSystemClose();
      await mock.sleep(320);
      eq(mock.forceCloseCount, 2, 'subsequent system close succeeds after recovery loop settled');
    } finally {
      await mock.close();
    }
  }

  {
    // Committed system close while recovery prompt pending: settles dialog and does not show further prompts.
    const mock = await createNativeDesktop();
    try {
      const p = mock.page;
      mock.recovery.set('rec-a', { id: 'rec-a', path: null, title: 'A draft', content: 'first recovery prompt body\n', updatedAt: 300 });
      mock.recovery.set('rec-b', { id: 'rec-b', path: null, title: 'B draft', content: 'second recovery prompt body\n', updatedAt: 200 });
      await p.goto(url, { waitUntil: 'networkidle' });
      await p.waitForSelector('.modal-card', { timeout: 8000 });
      await mock.sleep(160);
      check((await p.locator('.modal-card').innerText()).includes('first recovery prompt body'), 'first recovery prompt visible before system close');
      await mock.requestSystemClose();
      await mock.sleep(420);
      eq(mock.forceCloseCount, 1, 'system close commits force_close when no dirty tabs block it');
      eq(await p.locator('.modal-card').count(), 0, 'pending recovery dialog is unmounted by system close');
      check(mock.recovery.has('rec-a') && mock.recovery.has('rec-b'), 'committed close preserves undecided recovery snapshots');
      const promptStillThere = await p.locator('.modal-card').count();
      eq(promptStillThere, 0, 'no further recovery prompt is shown after committed close');
    } finally {
      await mock.close();
    }
  }
});

await section('desktop-save-heading-filename', async () => {
  const mock = await createNativeDesktop();
  try {
    const p = mock.page;
    await p.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    await p.keyboard.press('ControlOrMeta+n');
    await mock.sleep(180);
    await p.evaluate(() => {
      window.__lqTest.editor.commands.setContent('# **项目** 计划\n\n正文', { contentType: 'markdown' });
    });
    await mock.sleep(180);

    const first = 'C:\\mock\\项目 计划.md';
    mock.nextSave = first;
    mock.calls = [];
    await p.keyboard.press('ControlOrMeta+s');
    await p.waitForFunction(path => {
      const s = window.__lqTest.api.getState();
      return s.isDirty === false && s.path === path;
    }, first, { timeout: 5000 });
    await mock.sleep(140);
    const pick = mock.calls.find(call => call.cmd === 'plugin:dialog|save');
    eq(
      pick?.cmd === 'plugin:dialog|save' ? pick.args.options.defaultPath : undefined,
      '项目 计划.md',
      'new document Save pre-fills the first H1 as the filename',
    );
    check(mock.files.get(first)?.includes('# **项目** 计划') === true, 'saving with the H1 filename writes the live document');

    // Save As keeps the current filename after the document is no longer new.
    await p.evaluate(() => {
      window.__lqTest.editor.commands.setContent('# 新标题\n\n正文', { contentType: 'markdown' });
    });
    await mock.sleep(160);
    const second = 'C:\\mock\\项目 计划 副本.md';
    mock.nextSave = second;
    mock.calls = [];
    await p.keyboard.press('ControlOrMeta+Shift+s');
    await p.waitForFunction(path => {
      const s = window.__lqTest.api.getState();
      return s.isDirty === false && s.path === path;
    }, second, { timeout: 5000 });
    await mock.sleep(140);
    const saveAsPick = mock.calls.find(call => call.cmd === 'plugin:dialog|save');
    eq(
      saveAsPick?.cmd === 'plugin:dialog|save' ? saveAsPick.args.options.defaultPath : undefined,
      '项目 计划.md',
      'Save As on an existing file keeps the current filename even if the H1 changed',
    );

    // Without an H1, a new document falls back to 未命名.md.
    await p.keyboard.press('ControlOrMeta+n');
    await mock.sleep(180);
    await p.evaluate(() => {
      window.__lqTest.editor.commands.setContent('没有一级标题\n\n## 二级标题', { contentType: 'markdown' });
    });
    await mock.sleep(160);
    const fallback = 'C:\\mock\\未命名.md';
    mock.nextSave = fallback;
    mock.calls = [];
    await p.keyboard.press('ControlOrMeta+s');
    await p.waitForFunction(path => {
      const s = window.__lqTest.api.getState();
      return s.isDirty === false && s.path === path;
    }, fallback, { timeout: 5000 });
    await mock.sleep(140);
    const fallbackPick = mock.calls.find(call => call.cmd === 'plugin:dialog|save');
    eq(
      fallbackPick?.cmd === 'plugin:dialog|save' ? fallbackPick.args.options.defaultPath : undefined,
      '未命名.md',
      'new document without an H1 still proposes 未命名.md',
    );
  } finally {
    await mock.close();
  }
});