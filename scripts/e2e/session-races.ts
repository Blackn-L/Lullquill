import path from 'node:path';
import type { Page } from 'playwright-core';
import {
  check, createNativeDesktop, eq, mockRoot, nativeDeferred, section, url, WORKSPACE_STORAGE_KEYS,
  type NativeDesktop,
} from './harness.ts';
import type { CommandArgs } from './native-desktop.ts';

const firstFile = path.join(mockRoot, 'a.md');
const secondFile = path.join(mockRoot, 'b.md');

async function seed(mock: NativeDesktop, paths: string[]) {
  const tabs = paths.map((path, index) => ({ id: 'draft-' + index, path, title: mock.basename(path) }));
  for (const tab of tabs) mock.setFile(tab.path, 'Disk ' + tab.title + '\n');
  const manifest = { version: 1, savedAt: 1, tabs, activeTabId: tabs[0].id };
  await mock.page.addInitScript(
    ({ key, data }) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(data));
    },
    { key: WORKSPACE_STORAGE_KEYS[0], data: manifest },
  );
  await mock.page.goto(url);
  await mock.page.waitForSelector('.tiptap');
}

function pauseCommand(mock: NativeDesktop, command: keyof CommandArgs, occurrence = 1) {
  const gate = nativeDeferred();
  let calls = 0;
  mock.beforeInvoke = async (...[cmd]) => {
    if (cmd !== command) return;
    calls += 1;
    if (calls === occurrence) await gate.promise;
  };
  return {
    async wait() {
      if (!(await mock.waitUntil(() => calls >= occurrence))) throw new Error('Expected IPC ' + command);
    },
    release: () => gate.resolve(),
    fail: (message: string) => gate.reject(new Error(message)),
  };
}

function regression(name: string, run: (mock: NativeDesktop, page: Page) => Promise<void>) {
  return section('session-race-' + name, async () => {
    const mock = await createNativeDesktop();
    try {
      await run(mock, mock.page);
    } finally {
      await mock.close();
    }
  });
}

for (const dismiss of ['later', 'system-close']) {
  await regression('recovery-' + dismiss, async (mock, page) => {
    const content = 'Draft from last session\n';
    mock.recovery.set('draft-0', { id: 'draft-0', title: 'a.md', path: firstFile, content, updatedAt: 1000 });
    await seed(mock, [firstFile]);
    await page.waitForSelector('.recovery-summary__preview');
    if (dismiss === 'later') {
      await page.keyboard.press('Escape');
      await page.locator('.modal-card').waitFor({ state: 'detached' });
    }
    await mock.requestSystemClose();
    check(await mock.waitUntil(() => mock.forceCloseCount === 1), 'Clean session closed');
    eq(mock.recovery.get('draft-0')?.content, content, 'Undecided file-backed recovery survives ' + dismiss);
    await page.reload();
    await page.locator('.modal-footer [data-action="restore"]').click();
    check(await mock.waitUntil(async () => (await mock.markdown()) === content),
      'Deferred draft reopens on the next launch');
    check((await mock.state()).isDirty, 'Restored draft still needs an explicit save');
  });
}

await regression('edit-with-deferred-draft', async (mock, page) => {
  const oldDraft = 'Deferred recovery\n';
  mock.recovery.set('draft-0', { id: 'draft-0', title: 'a.md', path: firstFile, content: oldDraft, updatedAt: 1000 });
  await seed(mock, [firstFile, secondFile]);
  await page.waitForSelector('.recovery-summary__preview');
  await page.keyboard.press('Escape');
  await page.locator('.modal-card').waitFor({ state: 'detached' });
  await page.locator('.tiptap').click();
  await page.keyboard.insertText('New edit');
  const live = (await mock.workspace()).activeTabId;
  await page.locator('.tab-item', { hasText: 'b.md' }).click();
  check(Boolean(live && live !== 'draft-0'), 'New draft gets a distinct identity');
  check(await mock.waitUntil(() => Boolean(live && mock.recovery.get(live)?.content.includes('New edit'))),
    'New edit is recoverable after switching tabs');
  eq(mock.recovery.get('draft-0')?.content, oldDraft, 'Editing the same file preserves deferred recovery');
});

async function saveAndWait(mock: NativeDesktop, saveAs = false) {
  await mock.page.keyboard.press(saveAs ? 'ControlOrMeta+Shift+s' : 'ControlOrMeta+s');
  check(await mock.waitUntil(async () => !(await mock.workspace()).savingTabIds.length), 'Save finished');
}

await regression('file-deferred-copy', async (mock, page) => {
  const content = 'Deferred recovery\n';
  mock.recovery.set('draft-0', { id: 'draft-0', title: 'a.md', path: firstFile, content, updatedAt: 1000 });
  await seed(mock, [firstFile]);
  await page.waitForSelector('.recovery-summary__preview');
  await page.keyboard.press('Escape');
  await page.locator('.modal-card').waitFor({ state: 'detached' });
  await page.locator('.tiptap').click();
  await page.keyboard.insertText('Newer edit');
  const saved = await mock.markdown();
  await saveAndWait(mock);
  await page.reload();
  await page.locator('.modal-footer [data-action="restore"]').click();
  check(await mock.waitUntil(async () => (await mock.markdown()) === content), 'Restored the older draft');
  const { tabs } = await mock.workspace();
  eq(tabs.filter(tab => tab.path === firstFile).length, 1, 'Only one tab owns the file');
  eq((await mock.state()).path, null, 'An older draft opens as a separate copy');
  check((await mock.state()).title.includes('恢复'), 'The copy is labelled as recovered');
  await saveAndWait(mock);
  eq(mock.files.get(firstFile), saved, 'Cancelling Save As keeps the newer file');
});

for (const operation of ['startup', 'open']) {
  await regression('file-read-' + operation, async (mock, page) => {
    const invoke = mock.nativeInvoke.bind(mock);
    mock.nativeInvoke = async (...request) => {
      const result = await invoke(...request);
      if (request[0] === 'read_markdown_file' && request[1].path === firstFile) {
        mock.setFile(firstFile, 'New external version\n');
      }
      return result;
    };
    await seed(mock, [operation === 'startup' ? firstFile : secondFile]);
    await mock.waitReady();
    if (operation === 'open') await mock.openFileByDialog(firstFile, 'Disk a.md\n');
    eq((await mock.state()).diskFingerprint, mock.fp('Disk a.md\n'), 'Baseline describes the bytes displayed');
    await page.locator('.tiptap').click();
    await page.keyboard.insertText('Local');
    await page.keyboard.press('ControlOrMeta+s');
    await mock.waitUntil(async () => !(await mock.workspace()).savingTabIds.length || await page.locator('.modal-card').isVisible());
    eq(mock.files.get(firstFile), 'New external version\n', 'A post-read change survives the next save');
    check(await page.locator('[data-action="reload"]').isVisible(), 'User gets the conflict choices');
  });
}

await regression('file-edit-during-reload', async (mock, page) => {
  await seed(mock, [firstFile]);
  await mock.waitReady();
  await page.keyboard.insertText('Before reload');
  mock.setFile(firstFile, 'External\n');
  await page.keyboard.press('ControlOrMeta+s');
  await page.waitForSelector('[data-action="reload"]');
  const read = pauseCommand(mock, 'read_markdown_file');
  await page.locator('[data-action="reload"]').click();
  await read.wait();
  await page.locator('.tiptap').click();
  await page.keyboard.insertText('After confirmation');
  const local = await mock.markdown();
  check(await mock.waitUntil(() => mock.recovery.get('draft-0')?.content === local), 'New input reached recovery');
  read.release();
  check(await mock.waitUntil(async () => !(await mock.workspace()).savingTabIds.length), 'Slow reload settled');
  eq(await mock.markdown(), local, 'Edits made after confirmation stay in the editor');
  check((await mock.state()).isDirty, 'New input remains unsaved');
  eq(mock.recovery.get('draft-0')?.content, local, 'Reload keeps recovery for newer edits');
});

for (const action of ['overwrite', 'recreate']) {
  await regression('file-recheck-' + action, async (mock, page) => {
    await seed(mock, [firstFile]);
    await mock.waitReady();
    await page.keyboard.insertText('Local');
    if (action === 'overwrite') mock.setFile(firstFile, 'Version shown in dialog\n');
    else mock.deleteFile(firstFile);
    await page.keyboard.press('ControlOrMeta+s');
    await page.waitForSelector('.modal-footer [data-action="' + action + '"]');
    const retry = pauseCommand(mock, 'write_markdown_file_checked');
    await page.locator('.modal-footer [data-action="' + action + '"]').click();
    await retry.wait();
    mock.setFile(firstFile, 'Unseen version\n');
    retry.release();
    await mock.waitUntil(async () => !(await mock.workspace()).savingTabIds.length || await page.locator('[data-action="overwrite"]').isVisible());
    eq(mock.files.get(firstFile), 'Unseen version\n', 'The retry preserves the unseen version');
    check((await mock.state()).isDirty, 'The local draft is still dirty');
    check(await page.locator('[data-action="overwrite"]').isVisible(), 'The unseen version needs its own confirmation');
  });
}

for (const intent of ['save', 'save-as']) {
  await regression('file-queued-' + intent, async (mock, page) => {
    await seed(mock, [firstFile]);
    await mock.waitReady();
    await page.keyboard.insertText('First');
    const first = await mock.markdown();
    const write = pauseCommand(mock, 'write_markdown_file_checked');
    await page.keyboard.press('ControlOrMeta+s');
    await write.wait();
    await page.keyboard.press('ControlOrMeta+s');
    const saveAs = intent === 'save-as';
    if (saveAs) mock.nextSave = secondFile;
    else await page.keyboard.insertText('Second');
    const latest = await mock.markdown();
    await page.keyboard.press(saveAs ? 'ControlOrMeta+Shift+s' : 'ControlOrMeta+s');
    eq(mock.writeCalls().length, 1, 'Only one write runs at a time');
    write.release();
    check(await mock.waitUntil(async () => !(await mock.workspace()).savingTabIds.length), 'Save queue drained');
    eq(mock.writeCalls().length, 2, 'Only identical requests coalesce');
    eq(mock.files.get(firstFile), saveAs ? first : latest, 'The original path has the requested version');
    if (saveAs) eq(mock.files.get(secondFile), latest, 'Save As ran after the original save');
    eq((await mock.state()).isDirty, false, 'The requested revision reached disk');
  });
}

await regression('file-path-ownership', async (mock, page) => {
  await seed(mock, [firstFile, secondFile]);
  await mock.waitReady();
  await page.keyboard.insertText('Local');
  mock.nextSave = secondFile;
  await saveAndWait(mock, true);
  eq(mock.files.get(secondFile), 'Disk b.md\n', 'Save As protects files owned by other tabs');
  eq((await mock.state()).path, firstFile, 'Conflicting Save As keeps the original binding');
  check((await mock.state()).isDirty, 'Draft stays dirty after a refused rebind');
});

await regression('file-save-as-during-open', async (mock, page) => {
  await seed(mock, [firstFile]);
  await mock.waitReady();
  mock.setFile(secondFile, 'Original B\n');
  mock.nextSave = secondFile;
  mock.nextOpen = secondFile;
  const write = pauseCommand(mock, 'write_markdown_file_checked');
  await page.keyboard.press('ControlOrMeta+Shift+s');
  await write.wait();
  await page.keyboard.press('ControlOrMeta+o');
  check(await mock.waitUntil(async () =>
    (await mock.toastTexts()).some(text => text.includes('正在保存')) ||
    (await mock.workspace()).tabs.some(tab => tab.path === secondFile)), 'Concurrent open settled');
  write.release();
  check(await mock.waitUntil(async () => !(await mock.workspace()).savingTabIds.length), 'Save As settled');
  eq((await mock.workspace()).tabs.filter(tab => tab.path === secondFile).length, 1, 'Save As owns the only binding');
  eq((await mock.state()).path, secondFile, 'Save As kept focus on the original tab');
  eq(await mock.markdown(), mock.files.get(secondFile), 'The mounted document matches the completed write');
});

await regression('file-queued-close', async (mock, page) => {
  await seed(mock, [firstFile]);
  await mock.waitReady();
  await page.keyboard.insertText('First');
  const write = pauseCommand(mock, 'write_markdown_file_checked');
  await page.keyboard.press('ControlOrMeta+s');
  await write.wait();
  await page.keyboard.insertText('Second');
  const requested = await mock.markdown();
  await page.keyboard.press('ControlOrMeta+s');
  await page.keyboard.insertText('Third');
  const unsaved = await mock.markdown();
  await mock.requestSystemClose();
  write.release();
  await page.waitForSelector('.modal-footer [data-action="cancel"]', { timeout: 5000 });
  eq(mock.files.get(firstFile), requested, 'The queue writes only the requested revision');
  eq(mock.recovery.get('draft-0')?.content, unsaved, 'Close snapshots the last edit made after the save');
  await page.locator('.modal-footer [data-action="cancel"]').click();
  eq(await mock.markdown(), unsaved, 'Cancelling close keeps later edits');
  eq(mock.forceCloseCount, 0, 'Close waited for both writes and still asked about the third edit');
});

await regression('file-queued-failed-destination', async (mock, page) => {
  await seed(mock, [firstFile]);
  await mock.waitReady();
  await page.keyboard.insertText('First');
  mock.nextSave = secondFile;
  const write = pauseCommand(mock, 'write_markdown_file_checked');
  await page.keyboard.press('ControlOrMeta+Shift+s');
  await write.wait();
  for (const text of ['Second', 'Third']) {
    await page.keyboard.insertText(text);
    await page.keyboard.press('ControlOrMeta+s');
  }
  const draft = await mock.markdown();
  write.fail('Destination unavailable');
  check(await mock.waitUntil(async () => !(await mock.workspace()).savingTabIds.length), 'Failed queue settled');
  eq(mock.files.get(firstFile), 'Disk a.md\n', 'Dependent saves never fall back to the original path');
  eq((await mock.state()).isDirty, true, 'A failed destination leaves the draft dirty');
  eq(await mock.markdown(), draft, 'All later edits remain in the editor');
  await saveAndWait(mock, true);
  eq(mock.files.get(secondFile), draft, 'An explicit retry can claim the destination');
});

await regression('file-queued-deferred-id', async (mock, page) => {
  const content = 'Deferred draft\n';
  mock.recovery.set('draft-0', { id: 'draft-0', path: firstFile, title: 'a.md', content, updatedAt: 1 });
  await seed(mock, [firstFile]);
  await page.waitForSelector('.recovery-summary__preview');
  await page.keyboard.press('Escape');
  await page.locator('.modal-card').waitFor({ state: 'detached' });
  mock.nextSave = secondFile;
  const write = pauseCommand(mock, 'write_markdown_file_checked');
  await page.keyboard.press('ControlOrMeta+Shift+s');
  await write.wait();
  await page.locator('.tiptap').click();
  await page.keyboard.insertText('New local draft');
  const draft = await mock.markdown();
  const workspace = await mock.workspace();
  check(workspace.activeTabId !== 'draft-0', 'Editing claimed a fresh ID');
  eq(workspace.savingTabIds[0], workspace.activeTabId, 'Save As follows the tab through the ID change');
  await page.keyboard.press('ControlOrMeta+s');
  write.release();
  check(await mock.waitUntil(async () => !(await mock.workspace()).savingTabIds.length), 'Both requests settled');
  eq((await mock.state()).path, secondFile, 'The successful destination becomes the new binding');
  eq(mock.files.get(firstFile), 'Disk a.md\n', 'The original document survives the queued save');
  eq(mock.files.get(secondFile), draft, 'The second save uses the completed Save As path');
  eq(mock.recovery.get('draft-0')?.content, content, 'The independent old draft is still recoverable');
});

for (const origin of ['switch', 'restore']) {
  await regression('file-source-' + origin, async (mock, page) => {
    const raw = 'Disk a.md\n\n[guide]: https://example.org/guide "Guide"\n';
    if (origin === 'restore') {
      mock.recovery.set('draft-0', { id: 'draft-0', title: 'a.md', path: firstFile, content: raw, updatedAt: 1000 });
    }
    await seed(mock, [firstFile, secondFile]);
    await mock.waitReady();
    if (origin === 'switch') {
      await page.locator('#source-toggle').click();
      await page.locator('#source-editor').fill(raw);
      await page.locator('.tab-item', { hasText: 'b.md' }).click();
      await page.locator('.tab-item', { hasText: 'a.md' }).click();
    } else {
      await page.locator('[data-action="restore"]').click();
      await page.locator('.modal-card').waitFor({ state: 'detached' });
    }
    eq(await mock.markdown(), raw, 'Source-only definition survives remount');
    check((await mock.state()).isDirty, 'Lossy rich parsing cannot clear dirty state');
    eq(mock.recovery.get('draft-0')?.content, raw, 'The original draft remains recoverable');
    await saveAndWait(mock);
    eq(mock.files.get(firstFile), raw, 'Saving writes the definition');
    await page.locator('.tab-item', { hasText: 'b.md' }).click();
    await page.locator('.tab-item', { hasText: 'a.md' }).click();
    await saveAndWait(mock);
    eq(mock.files.get(firstFile), raw, 'Repeated save after remount preserves the definition');
  });
}

await regression('edit-during-source-save', async (mock, page) => {
  await seed(mock, [firstFile]);
  await mock.waitReady();
  await page.locator('#source-toggle').click();
  await page.locator('#source-editor').fill('Source draft\n');
  const write = pauseCommand(mock, 'write_markdown_file_checked');
  await mock.requestSystemClose();
  await page.locator('.modal-footer [data-action="save"]').click();
  await write.wait();
  await page.locator('#source-toggle').click();
  await page.locator('.tiptap').click();
  await page.keyboard.insertText(' NEW-RICH-EDIT');
  write.release();
  check(await mock.waitUntil(async () => !(await mock.workspace()).savingTabIds.length), 'Write completed');
  check(await mock.waitUntil(() => Boolean(mock.recovery.get('draft-0')?.content.includes('NEW-RICH-EDIT'))),
    'Recovery contains the edit made in rich mode');
  eq(mock.forceCloseCount, 0, 'A stale save aborts close');
  check((await mock.markdown()).includes('NEW-RICH-EDIT'), 'Live editing wins over the stale source snapshot');
  eq(mock.files.get(firstFile), 'Source draft\n', 'Disk received only the captured edit');
});

await regression('edit-after-discard', async (mock, page) => {
  await seed(mock, [firstFile, secondFile]);
  await mock.waitReady();
  await page.keyboard.insertText('A edit');
  await page.locator('.tab-item', { hasText: 'b.md' }).click();
  await mock.requestSystemClose();
  await page.waitForSelector('.modal-card');
  const deletion = pauseCommand(mock, 'delete_recovery_snapshot');
  await page.locator('.modal-footer [data-action="discard"]').click();
  await deletion.wait();
  await page.locator('.tab-item', { hasText: 'b.md' }).click();
  await page.locator('.tiptap').click();
  await page.keyboard.insertText('Late input');
  deletion.release();
  check(await mock.waitUntil(() => Boolean(mock.recovery.get('draft-1')?.content.includes('Late input'))),
    'The late edit is recoverable');
  eq(mock.forceCloseCount, 0, 'A newly dirty tab prevents final close');
});

await regression('edit-during-final-restore', async (mock, page) => {
  await seed(mock, [firstFile, secondFile]);
  await mock.waitReady();
  await page.keyboard.insertText('A edit');
  await page.locator('.tab-item', { hasText: 'b.md' }).click();
  await mock.requestSystemClose();
  await page.waitForSelector('.modal-card');
  // First deletion discards A. The second settles A's recovery after remounting B.
  const deletion = pauseCommand(mock, 'delete_recovery_snapshot', 2);
  await page.locator('.modal-footer [data-action="discard"]').click();
  await deletion.wait();
  eq((await mock.state()).title, 'b.md', 'Original tab remounted before recovery cleanup finishes');
  await page.locator('.tiptap').click();
  await page.keyboard.insertText('Edited after restore');
  deletion.release();
  check(await mock.waitUntil(() => Boolean(mock.recovery.get('draft-1')?.content.includes('Edited after restore'))),
    'Edit during final cleanup reaches recovery');
  eq(mock.forceCloseCount, 0, 'Final validation notices input during restoration');
});

await regression('exact-source-range', async (mock, page) => {
  await seed(mock, [firstFile, secondFile]);
  await mock.waitReady();
  await page.keyboard.insertText('A edit');
  await page.locator('.tab-item', { hasText: 'b.md' }).click();
  await page.locator('#source-toggle').click();
  const raw = '\n\nHeading\n\n\n\nsecond paragraph\n\n\n\nend';
  const source = page.locator('#source-editor');
  await source.fill(raw);
  await source.evaluate((el: HTMLTextAreaElement) => {
    const offset = el.value.indexOf('second');
    el.setSelectionRange(offset, offset + 6, 'backward');
  });
  await mock.requestSystemClose();
  await page.locator('.modal-footer [data-action="cancel"]').click();
  await source.waitFor({ state: 'visible' });
  eq(await source.inputValue(), raw, 'Aborting close keeps exact leading, inner and trailing whitespace');
  eq(await source.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd)),
    'second', 'Restored selection still addresses the same text');
});

for (const operation of ['type', 'new']) {
  await regression('restore-' + operation, async (mock, page) => {
    const typing = operation === 'type';
    const ipc = typing ? pauseCommand(mock, 'list_recovery_snapshots', 2) : pauseCommand(mock, 'read_markdown_file');
    await seed(mock, [firstFile]);
    await ipc.wait();
    if (typing) {
      await page.locator('.tiptap').click();
      await page.keyboard.insertText('Written during restore');
    } else {
      await page.keyboard.press('ControlOrMeta+n');
    }
    const live = (await mock.workspace()).activeTabId;
    ipc.release();
    await mock.waitReady();
    const workspace = await mock.workspace();
    eq(workspace.tabs.length, 2, 'Saved and explicitly claimed tabs coexist');
    eq(workspace.activeTabId, live, 'The user keeps the active untitled tab');
    if (typing && live) {
      check((await mock.markdown()).includes('Written during restore'), 'Input during the final scan survives');
      check(await mock.waitUntil(() => Boolean(mock.recovery.get(live)?.content.includes('Written during restore'))),
        'The new draft reaches recovery');
    }
  });
}

await regression('find-during-folder-open', async (mock, page) => {
  await seed(mock, [firstFile]);
  await mock.waitReady();
  mock.setFile(secondFile, 'B content\n');
  const read = pauseCommand(mock, 'read_markdown_file');
  await page.locator('#folder-menu-trigger').click();
  await page.locator('.folder-menu [role="menuitem"]', { hasText: 'b.md' }).click();
  await read.wait();
  await page.waitForFunction(() => document.activeElement?.id === 'folder-menu-trigger');
  await page.keyboard.press('ControlOrMeta+f');
  await page.locator('#find-query').fill('find');
  read.release();
  check(await mock.waitUntil(async () => (await mock.state()).title === 'b.md'), 'Selected file opened');
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.keyboard.insertText(' further');
  eq(await page.locator('#find-query').inputValue(), 'find further', 'Search field retains subsequent input');
  eq(await mock.markdown(), 'B content\n', 'Search text never enters the opened document');
});
