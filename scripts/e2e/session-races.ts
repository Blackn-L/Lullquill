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
