import path from 'node:path';
import { check, createNativeDesktop, eq, mockRoot, nativeDeferred, section, url } from './harness.ts';

await section('document-drop', async () => {
  const mock = await createNativeDesktop();
  const gate = nativeDeferred();
  const editGate = nativeDeferred();
  try {
    const p = mock.page;
    const first = path.join(mockRoot, '第一篇.MD');
    const second = path.join(mockRoot, 'two.txt');
    mock.setFile(first, 'First body.\n');
    mock.setFile(second, 'Second body.\n');
    const drop = (paths: string[]) => mock.emitNativeEvent('tauri://drag-drop', {
      paths, position: { x: 120, y: 180 },
    });
    const reads = () => mock.calls.flatMap(call => call.cmd === 'read_markdown_file' ? [call.args.path] : []);

    await p.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    await p.locator('.tab-new').click();
    await p.locator('.tiptap').click();
    await p.keyboard.insertText('保留这份草稿');
    await p.waitForFunction(() => window.__lqTest.api.getState().isDirty);
    const before = await mock.workspace();
    mock.calls = [];

    await p.keyboard.press('ControlOrMeta+k');
    await p.locator('#link-text').waitFor({ timeout: 5000 });
    eq(await drop([first]), true, 'the Tauri webview listener receives native drops');
    await p.keyboard.press('Escape');
    await p.locator('#link-text').waitFor({ state: 'hidden' });
    eq(reads().length, 0, 'a modal blocks document drops');

    mock.beforeInvoke = async (cmd, args, _mock) => {
      if (cmd === 'read_markdown_file' && args.path === first) await gate.promise;
    };
    await drop([path.join(mockRoot, 'pic.png'), first, first, path.join(mockRoot, 'skip.pdf'), second]);
    await mock.waitUntil(() => reads().length > 0);
    eq(reads().join(','), first, 'the second document waits for the first read');
    gate.resolve();
    await p.waitForFunction(target => window.__lqTest.api.getState().path === target, second, { timeout: 5000 });
    eq(reads().join(','), [first, second].join(','), 'the native drop opens distinct documents in order');
    const after = await mock.workspace();
    eq(after.tabs.length, before.tabs.length + 2, 'only the two supported files get new tabs');
    const draft = after.tabs.find(tab => tab.id === before.activeTabId);
    check(draft?.isDirty && draft.path === null && draft.draftMarkdown.trim() === '保留这份草稿',
      'a mixed drop preserves the unsaved draft without inserting the image');
    check(after.tabs.filter(tab => tab.path === first || tab.path === second).every(tab => !tab.isDirty),
      'the dropped documents stay clean');

    await drop([first]);
    await p.waitForFunction(target => window.__lqTest.api.getState().path === target, first, { timeout: 5000 });
    eq((await mock.workspace()).activeTabId, after.tabs.find(tab => tab.path === first)?.id, 'dropping an open file focuses its existing tab');
    eq(reads().length, 2, 'reactivating an open file skips disk reads');

    // A late read and the rest of its batch must yield to typing in the editor.
    const slow = path.join(mockRoot, 'slow.mkd');
    mock.setFile(slow, 'Slow document.\n');
    mock.beforeInvoke = async (cmd, args, _mock) => {
      if (cmd === 'read_markdown_file' && args.path === slow) await editGate.promise;
    };
    await drop([slow, second]);
    check(await mock.waitUntil(() => reads().includes(slow)), 'the dropped file is waiting on the slow read');
    await p.locator('.tiptap').click();
    await p.keyboard.insertText('继续写作');
    await p.waitForFunction(() => window.__lqTest.api.getState().isDirty);
    editGate.resolve();
    await mock.sleep(250);
    const edited = await mock.workspace();
    eq((await mock.state()).path, first, 'editing during a slow drop keeps the current tab active');
    check(!edited.tabs.some(tab => tab.path === slow) && (await mock.markdown()).includes('继续写作'),
      'the stale read leaves the new text in place');
  } finally {
    gate.resolve();
    editGate.resolve();
    await mock.close();
  }
});
