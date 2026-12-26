import type { Page } from 'playwright-core';
import {
  check, createNativeDesktop, editKeys, eq, readManifestFor, tabIdsFor, section, url, waitPromptFor,
} from './harness.ts';

// D6 source-view restoration: an aborted close that switched away to a dirty
// background tab must return to the original tab in source mode with its real
// caret range, direction and scroll position, without changing dirty/recovery
// semantics. Cancel, save failure and force_close refusal all restore it.
await section('desktop-close-restores-source-view', async () => {
  const readSourceView = (p: Page) => p.evaluate(() => {
    const el = window.__lqTest.source;
    const state = window.__lqTest.api.getState();
    return {
      mode: state.mode,
      title: state.title,
      sourceHidden: el.hidden,
      activeId: document.activeElement?.id ?? '',
      value: el.value,
      selectionStart: el.selectionStart,
      selectionEnd: el.selectionEnd,
      selectionDirection: el.selectionDirection,
      scrollTop: el.scrollTop,
      scrollMax: Math.max(0, el.scrollHeight - el.clientHeight),
      isDirty: state.isDirty,
      headings: state.headings.length,
    };
  });
  const positionSourceView = (p: Page) => p.evaluate(() => {
    const el = window.__lqTest.source;
    const value = el.value;
    el.focus();
    const start = Math.min(23, Math.max(0, value.length - 48));
    const end = Math.min(start + 31, value.length);
    el.setSelectionRange(start, end, 'backward');
    el.scrollTop = Math.min(260, Math.max(0, el.scrollHeight - el.clientHeight));
    el.dispatchEvent(new Event('select', { bubbles: true }));
    el.dispatchEvent(new Event('keyup', { bubbles: true }));
    el.dispatchEvent(new Event('scroll', { bubbles: true }));
    return { start, end, direction: el.selectionDirection, scrollTop: el.scrollTop };
  });
  type SourceView = Awaited<ReturnType<typeof readSourceView>>;
  const checkSourceRestored = (label: string, before: SourceView, after: SourceView) => {
    eq(after.mode, 'source', `${label}: original c.md is back in source mode`);
    eq(after.sourceHidden, false, `${label}: source textarea is visible again`);
    eq(after.activeId, 'source-editor', `${label}: keyboard focus is on the restored source editor`);
    eq(after.title, 'c.md', `${label}: title is the original c.md`);
    eq(after.selectionStart, before.selectionStart, `${label}: selectionStart is restored`);
    eq(after.selectionEnd, before.selectionEnd, `${label}: selectionEnd is restored`);
    eq(after.selectionDirection, before.selectionDirection, `${label}: selectionDirection is restored`);
    check(Math.abs(after.scrollTop - before.scrollTop) <= 1, `${label}: source scrollTop is restored`, JSON.stringify({ expected: before.scrollTop, actual: after.scrollTop, max: after.scrollMax }));
    eq(after.value, before.value, `${label}: source text matches the original c.md`);
    eq(after.isDirty, false, `${label}: original clean c.md is still clean`);
    eq(after.headings, before.headings, `${label}: source outline headings are rebuilt for the restored view`);
  };

  {
    const mock = await createNativeDesktop();
    try {
      const p = mock.page;
      const dir = 'C:\\mock\\exit-source\\';
      const paths = { a: `${dir}a.md`, b: `${dir}b.md`, c: `${dir}c.md`, d: `${dir}d.md` };
      const cSource = [
        '# C heading',
        '',
        'C body paragraph.',
        ...Array.from({ length: 180 }, (_, index) => `C line ${index + 1}: scrollable source content.`),
      ].join('\n') + '\n';
      mock.setFile(paths.a, 'A body paragraph.\n');
      mock.setFile(paths.b, 'B body paragraph.\n');
      mock.setFile(paths.c, cSource);
      mock.setFile(paths.d, 'D body paragraph.\n');
      await p.goto(url, { waitUntil: 'networkidle' });
      await mock.waitReady();
      for (const filePath of Object.values(paths)) await mock.openFileByDialog(filePath);
      const activate = async (key: string) => {
        await p.locator('.tab-item', { hasText: `${key}.md` }).click();
        await p.waitForFunction(expected => window.__lqTest.api.getState().title === expected, `${key}.md`, { timeout: 5000 });
        await mock.sleep(200);
      };
      // b is a genuinely dirty background tab; original c is clean source mode.
      await activate('b');
      await p.locator('.tiptap').click();
      await p.keyboard.press(editKeys.documentEnd);
      await p.keyboard.insertText(' EDIT-B');
      await mock.sleep(180);
      await activate('c');
      await p.keyboard.press('ControlOrMeta+/');
      await mock.sleep(240);
      eq((await mock.state()).mode, 'source', 'D6 source setup: c is in source mode');
      const placed = await positionSourceView(p);
      await mock.sleep(180);
      const before = await readSourceView(p);
      const ws0 = await mock.workspace();
      const ids = tabIdsFor(ws0, paths);
      check(
        before.scrollMax > 100 && before.scrollTop > 50 && before.selectionEnd - before.selectionStart >= 10 && before.selectionDirection === 'backward',
        'D6 source setup: c has a real backward selection and non-zero scroll position',
        JSON.stringify({ placed, before: { ...before, value: before.value.slice(0, 48) } }),
      );
      check(before.mode === 'source' && before.activeId === 'source-editor' && before.isDirty === false, 'D6 source setup: c is active, clean, and focused in source mode', JSON.stringify({ mode: before.mode, activeId: before.activeId, isDirty: before.isDirty }));

      // 1) Cancel at background b: restore c's source mode, selection, scroll and manifest.
      await mock.requestSystemClose();
      await waitPromptFor(p, 'b.md');
      await mock.sleep(140);
      eq((await mock.state()).mode, 'wysiwyg', 'D6 source cancel: prompting background b temporarily mounts b in WYSIWYG');
      await p.locator('.modal-footer [data-action="cancel"]').click();
      await p.waitForFunction(() => {
        const state = window.__lqTest.api.getState();
        return state.mode === 'source' && state.title === 'c.md';
      }, null, { timeout: 5000 });
      await mock.sleep(340);
      const afterCancel = await readSourceView(p);
      checkSourceRestored('D6 source cancel', before, afterCancel);
      const wsCancel = await mock.workspace();
      const manifestCancel = await readManifestFor(p);
      const byIdCancel = (id: string) => wsCancel.tabs.find(tab => tab.id === id);
      const cEntryCancel = manifestCancel?.tabs?.find(tab => tab.id === ids.c);
      check(wsCancel.activeTabId === ids.c && manifestCancel?.activeTabId === ids.c, 'D6 source cancel: memory and persisted manifest both select original c.md', JSON.stringify({ active: wsCancel.activeTabId, manifest: manifestCancel?.activeTabId, c: ids.c }));
      check(
        byIdCancel(ids.c)?.isDirty === false && byIdCancel(ids.c)?.forceDirty === false && byIdCancel(ids.c)?.draftMarkdown === byIdCancel(ids.c)?.baselineMarkdown,
        'D6 source cancel: original clean c.md stays clean against its baseline',
        JSON.stringify(byIdCancel(ids.c)),
      );
      check(
        byIdCancel(ids.b)?.isDirty === true && byIdCancel(ids.b)?.draftMarkdown.includes('EDIT-B') && (mock.recovery.get(ids.b)?.content ?? '').includes('EDIT-B') && !mock.recovery.has(ids.c),
        'D6 source cancel: dirty b.md keeps its draft and recovery snapshot while clean c.md has none',
        JSON.stringify({ b: byIdCancel(ids.b), recovery: [...mock.recovery.keys()] }),
      );
      check(
        cEntryCancel?.selection?.mode === 'source' && cEntryCancel?.selection?.from === before.selectionStart && cEntryCancel?.selection?.to === before.selectionEnd &&
          Math.abs((cEntryCancel?.scrollTop ?? 0) - Math.round(before.scrollTop)) <= 1 && byIdCancel(ids.c)?.selection?.mode === 'source',
        'D6 source cancel: tab and persisted manifest remember the restored source selection and scroll',
        JSON.stringify({ manifestEntry: cEntryCancel, tabSelection: byIdCancel(ids.c)?.selection, tabScroll: byIdCancel(ids.c)?.scrollTop, before: { start: before.selectionStart, end: before.selectionEnd, scrollTop: before.scrollTop } }),
      );

      // 2) Save failure on b aborts the close and restores the same source view.
      mock.beforeInvoke = async (cmd, args, _mock) => {
        if (cmd === 'write_markdown_file_checked' && args.path === paths.b) throw '模拟写入失败（源码视图恢复）';
      };
      await mock.requestSystemClose();
      await waitPromptFor(p, 'b.md');
      await mock.sleep(140);
      await p.locator('.modal-footer [data-action="save"]').click();
      await p.waitForFunction(() => document.querySelector('.modal-card') === null, null, { timeout: 5000 });
      await p.waitForFunction(() => {
        const state = window.__lqTest.api.getState();
        return state.mode === 'source' && state.title === 'c.md';
      }, null, { timeout: 5000 });
      await mock.sleep(340);
      const afterFailure = await readSourceView(p);
      checkSourceRestored('D6 source save-failure', before, afterFailure);
      const wsFailure = await mock.workspace();
      const manifestFailure = await readManifestFor(p);
      const byIdFailure = (id: string) => wsFailure.tabs.find(tab => tab.id === id);
      check(wsFailure.activeTabId === ids.c && manifestFailure?.activeTabId === ids.c, 'D6 source save-failure: memory and persisted manifest restore original c.md', JSON.stringify({ active: wsFailure.activeTabId, manifest: manifestFailure?.activeTabId, c: ids.c }));
      check(
        mock.forceCloseCount === 0 && wsFailure.savingTabIds.length === 0 && byIdFailure(ids.b)?.isDirty === true &&
          byIdFailure(ids.b)?.draftMarkdown.includes('EDIT-B') && mock.files.get(paths.b) === 'B body paragraph.\n' &&
          (mock.recovery.get(ids.b)?.content ?? '').includes('EDIT-B') && !mock.recovery.has(ids.c),
        'D6 source save-failure: b stays dirty with its draft, snapshot and untouched disk; c has no snapshot',
        JSON.stringify({ forceClose: mock.forceCloseCount, saving: wsFailure.savingTabIds, b: byIdFailure(ids.b), diskB: mock.files.get(paths.b), recovery: [...mock.recovery.keys()] }),
      );
      const failureToasts = await mock.toastTexts();
      check(failureToasts.some(text => text.includes('保存失败')), 'D6 source save-failure: user still sees the save-failed toast', JSON.stringify(failureToasts));

      // 3) force_close refusal after resolving b also leaves c restored in source mode.
      mock.beforeInvoke = null;
      mock.forceCloseError = '模拟关闭被拒绝（源码视图恢复）';
      await mock.requestSystemClose();
      await waitPromptFor(p, 'b.md');
      await mock.sleep(140);
      await p.locator('.modal-footer [data-action="discard"]').click();
      await p.waitForFunction(() => document.querySelector('.modal-card') === null, null, { timeout: 5000 });
      await p.waitForFunction(() => {
        const state = window.__lqTest.api.getState();
        return state.mode === 'source' && state.title === 'c.md';
      }, null, { timeout: 5000 });
      await p.waitForFunction(() => Array.from(document.querySelectorAll('.toast')).some(el => el.textContent?.includes('无法关闭窗口')), null, { timeout: 4000 });
      await mock.sleep(300);
      const afterRefused = await readSourceView(p);
      checkSourceRestored('D6 source force_close refused', before, afterRefused);
      const wsRefused = await mock.workspace();
      const manifestRefused = await readManifestFor(p);
      const byIdRefused = (id: string) => wsRefused.tabs.find(tab => tab.id === id);
      check(
        mock.forceCloseCount === 1 && wsRefused.activeTabId === ids.c && manifestRefused?.activeTabId === ids.c,
        'D6 source force_close refused: close was rejected and original c.md stays active in memory and manifest',
        JSON.stringify({ forceClose: mock.forceCloseCount, active: wsRefused.activeTabId, manifest: manifestRefused?.activeTabId, c: ids.c }),
      );
      check(
        byIdRefused(ids.b)?.isDirty === false && byIdRefused(ids.b)?.draftMarkdown === byIdRefused(ids.b)?.baselineMarkdown &&
          !(byIdRefused(ids.b)?.draftMarkdown ?? '').includes('EDIT-B') && mock.files.get(paths.b) === 'B body paragraph.\n' &&
          !mock.recovery.has(ids.b) && !mock.recovery.has(ids.c) && byIdRefused(ids.c)?.isDirty === false,
        'D6 source force_close refused: discarded b stays clean at baseline with no snapshot; c stays clean',
        JSON.stringify({ b: byIdRefused(ids.b), c: byIdRefused(ids.c), recovery: [...mock.recovery.keys()], diskB: mock.files.get(paths.b) }),
      );
      check(
        manifestRefused?.tabs?.find(tab => tab.id === ids.c)?.selection?.mode === 'source' &&
          manifestRefused?.tabs?.find(tab => tab.id === ids.c)?.selection?.from === before.selectionStart &&
          manifestRefused?.tabs?.find(tab => tab.id === ids.c)?.selection?.to === before.selectionEnd,
        'D6 source force_close refused: persisted manifest still remembers the restored source selection',
        JSON.stringify(manifestRefused?.tabs?.find(tab => tab.id === ids.c)),
      );
    } finally {
      await mock.close();
    }
  }

  // 4) Original c.md itself is dirty in source mode and is discarded; a later
  // cancel on background d.md must restore c.md as clean baseline in source
  // view, clamped to the baseline text, without resurrecting its draft/snapshot.
  {
    const mock = await createNativeDesktop();
    try {
      const p = mock.page;
      const dir = 'C:\\mock\\exit-source-discard\\';
      const paths = { a: `${dir}a.md`, b: `${dir}b.md`, c: `${dir}c.md`, d: `${dir}d.md` };
      const cOriginal = '# C heading\n\nC body paragraph.\n';
      mock.setFile(paths.a, 'A body paragraph.\n');
      mock.setFile(paths.b, 'B body paragraph.\n');
      mock.setFile(paths.c, cOriginal);
      mock.setFile(paths.d, 'D body paragraph.\n');
      await p.goto(url, { waitUntil: 'networkidle' });
      await mock.waitReady();
      for (const filePath of Object.values(paths)) await mock.openFileByDialog(filePath);
      const activate = async (key: string) => {
        await p.locator('.tab-item', { hasText: `${key}.md` }).click();
        await p.waitForFunction(expected => window.__lqTest.api.getState().title === expected, `${key}.md`, { timeout: 5000 });
        await mock.sleep(200);
      };
      // d is dirty background; original c is dirty in source mode.
      await activate('d');
      await p.locator('.tiptap').click();
      await p.keyboard.press(editKeys.documentEnd);
      await p.keyboard.insertText(' EDIT-D');
      await mock.sleep(180);
      await activate('c');
      await p.keyboard.press('ControlOrMeta+/');
      await mock.sleep(220);
      await p.locator('#source-editor').click();
      await p.keyboard.press(editKeys.documentEnd);
      await p.keyboard.insertText(' SOURCE-C');
      await mock.sleep(240);
      const dirtyBefore = await readSourceView(p);
      const ws0 = await mock.workspace();
      const ids = tabIdsFor(ws0, paths);
      const dirtyTabBefore = ws0.tabs.find(tab => tab.id === ids.c);
      check(
        dirtyBefore.mode === 'source' && dirtyBefore.isDirty === true && dirtyBefore.value.includes('SOURCE-C') && dirtyTabBefore?.isDirty === true,
        'D6 source discard setup: original c.md is genuinely dirty in source mode',
        JSON.stringify({ mode: dirtyBefore.mode, isDirty: dirtyBefore.isDirty, draftHasEdit: dirtyTabBefore?.draftMarkdown?.includes('SOURCE-C') }),
      );

      await mock.requestSystemClose();
      await waitPromptFor(p, 'c.md');
      await mock.sleep(140);
      await p.locator('.modal-footer [data-action="discard"]').click();
      await waitPromptFor(p, 'd.md');
      await mock.sleep(140);
      await p.locator('.modal-footer [data-action="cancel"]').click();
      await p.waitForFunction(() => document.querySelector('.modal-card') === null, null, { timeout: 5000 });
      await p.waitForFunction(() => {
        const state = window.__lqTest.api.getState();
        return state.mode === 'source' && state.title === 'c.md';
      }, null, { timeout: 5000 });
      await mock.sleep(340);
      const afterDiscardCancel = await readSourceView(p);
      const wsAfter = await mock.workspace();
      const manifestAfter = await readManifestFor(p);
      const cTab = wsAfter.tabs.find(tab => tab.id === ids.c);
      const dTab = wsAfter.tabs.find(tab => tab.id === ids.d);
      eq(afterDiscardCancel.mode, 'source', 'D6 source discard then cancel: original c.md returns in source mode');
      eq(afterDiscardCancel.sourceHidden, false, 'D6 source discard then cancel: source textarea is visible');
      eq(afterDiscardCancel.activeId, 'source-editor', 'D6 source discard then cancel: source editor owns focus');
      check(
        !afterDiscardCancel.value.includes('SOURCE-C') && afterDiscardCancel.value.includes('C body paragraph.') &&
          afterDiscardCancel.selectionStart >= 0 && afterDiscardCancel.selectionEnd <= afterDiscardCancel.value.length &&
          afterDiscardCancel.selectionStart <= afterDiscardCancel.selectionEnd && Number.isFinite(afterDiscardCancel.scrollTop),
        'D6 source discard then cancel: baseline text is shown with selection safely clamped into it',
        JSON.stringify({ selectionStart: afterDiscardCancel.selectionStart, selectionEnd: afterDiscardCancel.selectionEnd, valueLength: afterDiscardCancel.value.length, scrollTop: afterDiscardCancel.scrollTop }),
      );
      check(
        afterDiscardCancel.isDirty === false && cTab?.isDirty === false && cTab?.forceDirty === false &&
          cTab?.draftMarkdown === cTab?.baselineMarkdown && !(cTab?.draftMarkdown ?? '').includes('SOURCE-C') &&
          mock.files.get(paths.c) === cOriginal && !mock.recovery.has(ids.c),
        'D6 source discard then cancel: discarded c.md stays clean baseline with untouched disk and no recovery snapshot',
        JSON.stringify({ isDirty: afterDiscardCancel.isDirty, c: cTab, disk: mock.files.get(paths.c), recovery: [...mock.recovery.keys()] }),
      );
      check(
        wsAfter.activeTabId === ids.c && manifestAfter?.activeTabId === ids.c &&
          cTab?.selection?.mode === 'source' && cTab?.selection?.from === afterDiscardCancel.selectionStart &&
          cTab?.selection?.to === afterDiscardCancel.selectionEnd && Number.isFinite(cTab?.scrollTop),
        'D6 source discard then cancel: active tab, manifest and source selection/scroll are consistent',
        JSON.stringify({ active: wsAfter.activeTabId, manifest: manifestAfter?.activeTabId, selection: cTab?.selection, scrollTop: cTab?.scrollTop, after: { start: afterDiscardCancel.selectionStart, end: afterDiscardCancel.selectionEnd } }),
      );
      check(
        dTab?.isDirty === true && dTab?.draftMarkdown.includes('EDIT-D') && (mock.recovery.get(ids.d)?.content ?? '').includes('EDIT-D') && mock.forceCloseCount === 0,
        'D6 source discard then cancel: background d.md keeps its dirty draft and recovery snapshot; close was not committed',
        JSON.stringify({ d: dTab, recovery: [...mock.recovery.keys()], forceClose: mock.forceCloseCount }),
      );
    } finally {
      await mock.close();
    }
  }
});
