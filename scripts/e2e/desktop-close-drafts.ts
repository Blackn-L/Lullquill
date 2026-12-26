import type { Page } from 'playwright-core';
import type { PersistedWorkspace } from '../../src/lib/workspace.ts';
import {
  check, createNativeDesktop, editKeys, eq, nativeDeferred, required, section, url, waitPromptFor,
} from './harness.ts';

// D6 raw source drafts: Setext headings, raw HTML, entities, comments and
// front matter must survive an aborted close byte-for-byte. The preserved raw
// draft is never parsed/serialized through TipTap, whether it stays dirty or
// was saved clean before a later background prompt is cancelled.
await section('desktop-close-restores-raw-source-draft', async () => {
  const rawBlock = [
    '',
    'New section',
    '-----------',
    '',
    'More text here. Tom & Jerry <3.',
    '',
    '<div class="callout">Raw HTML <b>Important</b> stays literal.</div>',
    '',
    '<!-- TODO: keep this comment -->',
    '',
    '---',
    'title: Raw front matter',
    'tags: [a, b]',
    '---',
    '',
  ].join('\n');
  const cOriginal = '# C heading\n\nC body paragraph.\n';
  const expectedRaw = cOriginal + rawBlock;
  const readRawSource = (p: Page) => p.evaluate(() => {
    const el = window.__lqTest.source;
    const state = window.__lqTest.api.getState();
    const ws = window.__lqTest.api.getWorkspaceState();
    const c = ws.tabs.find(tab => tab.path && tab.path.endsWith('c.md'));
    let manifest: PersistedWorkspace | null = null;
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key === null) continue;
      try {
        const value = JSON.parse(localStorage.getItem(key) || 'null');
        if (value && value.version === 1 && Array.isArray(value.tabs)) manifest = value;
      } catch {}
    }
    return {
      mode: state.mode,
      title: state.title,
      isDirty: state.isDirty,
      activeId: document.activeElement?.id ?? '',
      sourceHidden: el.hidden,
      value: el.value,
      selectionStart: el.selectionStart,
      selectionEnd: el.selectionEnd,
      selectionDirection: el.selectionDirection,
      selected: el.value.slice(el.selectionStart, el.selectionEnd),
      scrollTop: el.scrollTop,
      headings: state.headings.length,
      headingTexts: state.headings.map(heading => heading.text),
      c: c ? { id: c.id, isDirty: c.isDirty, forceDirty: c.forceDirty, draftMarkdown: c.draftMarkdown, baselineMarkdown: c.baselineMarkdown, selection: c.selection, scrollTop: c.scrollTop } : null,
      manifestActive: manifest?.activeTabId ?? null,
      manifestC: c ? manifest?.tabs?.find(tab => tab.id === c.id) : null,
      tabs: ws.tabs.map(tab => ({ id: tab.id, path: tab.path, isDirty: tab.isDirty, forceDirty: tab.forceDirty, draftMarkdown: tab.draftMarkdown, baselineMarkdown: tab.baselineMarkdown })),
    };
  });
  const selectMore = (p: Page) => p.evaluate(() => {
    const el = window.__lqTest.source;
    const start = el.value.indexOf('More text here.');
    el.focus();
    el.setSelectionRange(start, start + 4, 'forward');
    el.dispatchEvent(new Event('select', { bubbles: true }));
    el.dispatchEvent(new Event('keyup', { bubbles: true }));
    return { start, end: start + 4, value: el.value, direction: el.selectionDirection };
  });
  const hasRawSyntax = (value: string) =>
    value.includes('New section\n-----------\n') && !value.includes('## New section') &&
    value.includes('More text here. Tom & Jerry <3.') &&
    value.includes('<div class="callout">Raw HTML <b>Important</b> stays literal.</div>') &&
    value.includes('<!-- TODO: keep this comment -->') &&
    value.includes('---\ntitle: Raw front matter\ntags: [a, b]\n---\n');

  // 1) Original dirty raw source is not prompted yet: background b is asked
  // first and cancelled. The raw draft, dirty state, snapshot and view survive.
  {
    const mock = await createNativeDesktop();
    try {
      const p = mock.page;
      const dir = 'C:\\mock\\exit-raw-source\\';
      const B = `${dir}b.md`;
      const C = `${dir}c.md`;
      mock.setFile(B, 'B body paragraph.\n');
      mock.setFile(C, cOriginal);
      await p.goto(url, { waitUntil: 'networkidle' });
      await mock.waitReady();
      // b first in tab order, c is the active original.
      await mock.openFileByDialog(B);
      await mock.openFileByDialog(C);
      const activate = async (name: string) => {
        await p.locator('.tab-item', { hasText: name }).click();
        await p.waitForFunction(expected => window.__lqTest.api.getState().title === expected, name, { timeout: 5000 });
        await mock.sleep(190);
      };
      await activate('b.md');
      await p.locator('.tiptap').click();
      await p.keyboard.press(editKeys.documentEnd);
      await p.keyboard.insertText(' EDIT-B');
      await mock.sleep(180);
      await activate('c.md');
      await p.keyboard.press('ControlOrMeta+/');
      await mock.sleep(240);
      await p.locator('#source-editor').click();
      await p.keyboard.press(editKeys.documentEnd);
      await p.keyboard.insertText(rawBlock);
      await mock.sleep(300);
      const placed = await selectMore(p);
      await mock.sleep(220);
      const before = await readRawSource(p);
      check(before.mode === 'source' && before.value === expectedRaw && placed.value === expectedRaw && hasRawSyntax(before.value), 'D6 raw cancel setup: c holds the uncanonicalized raw source draft', JSON.stringify({ len: before.value.length, expectedLen: expectedRaw.length, placed }));
      check(before.isDirty === true && before.c?.isDirty === true && before.c?.draftMarkdown === expectedRaw && before.c?.baselineMarkdown === cOriginal, 'D6 raw cancel setup: c is genuinely dirty against the original disk baseline', JSON.stringify({ stateDirty: before.isDirty, c: before.c && { dirty: before.c.isDirty, draftLen: before.c.draftMarkdown.length, baseLen: before.c.baselineMarkdown.length } }));
      eq(before.selectionStart, placed.start, 'D6 raw cancel setup: selection starts at More');
      eq(before.selectionEnd, placed.end, 'D6 raw cancel setup: selection covers the original word More');
      eq(before.selectionDirection, 'forward', 'D6 raw cancel setup: selection direction is recorded');
      const ids: Record<string, string> = {};
      for (const tab of before.tabs) {
        if (tab.path === B) ids.b = tab.id;
        if (tab.path === C) ids.c = tab.id;
      }

      await mock.requestSystemClose();
      await waitPromptFor(p, 'b.md');
      await mock.sleep(140);
      await p.locator('.modal-footer [data-action="cancel"]').click();
      await p.waitForFunction(() => {
        const state = window.__lqTest.api.getState();
        return state.mode === 'source' && state.title === 'c.md';
      }, null, { timeout: 5000 });
      await mock.sleep(360);
      const after = await readRawSource(p);
      eq(after.mode, 'source', 'D6 raw cancel: c returns in source mode');
      eq(after.sourceHidden, false, 'D6 raw cancel: source textarea is visible');
      eq(after.activeId, 'source-editor', 'D6 raw cancel: source editor owns focus');
      eq(after.value, expectedRaw, 'D6 raw cancel: textarea value is byte-for-byte the preserved raw draft R');
      eq(after.value.length, expectedRaw.length, 'D6 raw cancel: raw length is unchanged (no rich canonicalization)');
      check(hasRawSyntax(after.value), 'D6 raw cancel: Setext heading, raw HTML, & entity, comment and front matter all stay literal', JSON.stringify(after.value.slice(0, 160)));
      eq(after.selectionStart, before.selectionStart, 'D6 raw cancel: selectionStart still points into the same raw word');
      eq(after.selectionEnd, before.selectionEnd, 'D6 raw cancel: selectionEnd still points into the same raw word');
      eq(after.selectionDirection, before.selectionDirection, 'D6 raw cancel: selectionDirection is restored');
      eq(after.selected, 'More', 'D6 raw cancel: selected text is still More, not shifted into adjacent characters');
      check(after.headings >= 1 && after.headingTexts.includes('C heading'), 'D6 raw cancel: source outline is rebuilt from the restored raw draft', JSON.stringify({ headings: after.headings, headingTexts: after.headingTexts }));
      check(after.isDirty === true && after.c?.isDirty === true && after.c?.forceDirty === false, 'D6 raw cancel: c remains dirty against the disk baseline', JSON.stringify({ stateDirty: after.isDirty, c: after.c && { dirty: after.c.isDirty, force: after.c.forceDirty } }));
      eq(after.c?.draftMarkdown, expectedRaw, 'D6 raw cancel: tab.draftMarkdown is restored to raw R, not a rich serialization');
      eq(after.c?.baselineMarkdown, cOriginal, 'D6 raw cancel: baseline stays the original disk content');
      check(after.manifestActive === ids.c && after.manifestC?.selection?.mode === 'source' && after.manifestC?.selection?.from === before.selectionStart && after.manifestC?.selection?.to === before.selectionEnd, 'D6 raw cancel: persisted manifest keeps c active and its raw-source selection', JSON.stringify({ active: after.manifestActive, c: ids.c, entry: after.manifestC }));
      check(
        mock.files.get(C) === cOriginal && mock.recovery.get(ids.c)?.content === expectedRaw && (mock.recovery.get(ids.b)?.content ?? '').includes('EDIT-B'),
        'D6 raw cancel: disk c is untouched, dirty c recovery snapshot is raw R, dirty b snapshot is retained',
        JSON.stringify({ diskLen: mock.files.get(C)?.length, recoveryKeys: [...mock.recovery.keys()], recoveryCLen: mock.recovery.get(ids.c)?.content?.length }),
      );

      // 1b) A later close discards earlier b, switches back to raw c and fails
      // its save. Raw c must stay dirty/byte-identical with its snapshot; b's
      // earlier explicit discard remains effective.
      mock.beforeInvoke = async (cmd, args, _mock) => {
        if (cmd === 'write_markdown_file_checked' && args.path === C) throw '模拟写入失败（原始源码草稿）';
      };
      await mock.requestSystemClose();
      await waitPromptFor(p, 'b.md');
      await mock.sleep(140);
      await p.locator('.modal-footer [data-action="discard"]').click();
      await waitPromptFor(p, 'c.md');
      await mock.sleep(160);
      const duringPrompt = await readRawSource(p);
      check(duringPrompt.mode === 'source' && duringPrompt.value === expectedRaw, 'D6 raw save-failure: prompting original c remounts the raw source draft without TipTap canonicalization', JSON.stringify({ mode: duringPrompt.mode, len: duringPrompt.value.length }));
      await p.locator('.modal-footer [data-action="save"]').click();
      await p.waitForFunction(() => document.querySelector('.modal-card') === null, null, { timeout: 5000 });
      await p.waitForFunction(() => Array.from(document.querySelectorAll('.toast')).some(el => el.textContent?.includes('保存失败')), null, { timeout: 4000 });
      await mock.sleep(360);
      const afterFailure = await readRawSource(p);
      const bAfterFailure = afterFailure.tabs.find(tab => tab.id === ids.b);
      check(afterFailure.mode === 'source' && afterFailure.value === expectedRaw && afterFailure.selected === 'More' && afterFailure.selectionStart === before.selectionStart && afterFailure.selectionEnd === before.selectionEnd, 'D6 raw save-failure: c stays source with byte-identical raw R and the original More selection', JSON.stringify({ mode: afterFailure.mode, len: afterFailure.value.length, selected: afterFailure.selected, start: afterFailure.selectionStart, end: afterFailure.selectionEnd }));
      check(afterFailure.isDirty === true && afterFailure.c?.isDirty === true && afterFailure.c?.draftMarkdown === expectedRaw && afterFailure.c?.baselineMarkdown === cOriginal, 'D6 raw save-failure: c stays dirty with raw draft and original baseline', JSON.stringify(afterFailure.c && { dirty: afterFailure.c.isDirty, draftLen: afterFailure.c.draftMarkdown.length, base: afterFailure.c.baselineMarkdown }));
      check(mock.files.get(C) === cOriginal && mock.recovery.get(ids.c)?.content === expectedRaw && !mock.recovery.has(ids.b) && bAfterFailure?.isDirty === false && bAfterFailure?.draftMarkdown === 'B body paragraph.\n' && bAfterFailure?.baselineMarkdown === 'B body paragraph.\n', 'D6 raw save-failure: disk c untouched, c snapshot raw R retained, earlier discarded b stays clean baseline without snapshot', JSON.stringify({ disk: mock.files.get(C), recovery: [...mock.recovery.keys()], b: bAfterFailure }));
      eq(mock.forceCloseCount, 0, 'D6 raw save-failure: force_close is not called');
    } finally {
      await mock.close();
    }
  }

  // 2) Original raw c is saved during close (after earlier d is discarded),
  // then background e is cancelled. c must return clean with the same raw R
  // and a later Ctrl+S must not rewrite disk with the rich canonical C.
  {
    const mock = await createNativeDesktop();
    try {
      const p = mock.page;
      const dir = 'C:\\mock\\exit-raw-saved\\';
      const D = `${dir}d.md`;
      const C = `${dir}c.md`;
      const E = `${dir}e.md`;
      mock.setFile(D, 'D body paragraph.\n');
      mock.setFile(C, cOriginal);
      mock.setFile(E, 'E body paragraph.\n');
      await p.goto(url, { waitUntil: 'networkidle' });
      await mock.waitReady();
      // d before original c, e after c: exercises switch-back-to-original for the prompt.
      for (const file of [D, C, E]) await mock.openFileByDialog(file);
      const activate = async (name: string) => {
        await p.locator('.tab-item', { hasText: name }).click();
        await p.waitForFunction(expected => window.__lqTest.api.getState().title === expected, name, { timeout: 5000 });
        await mock.sleep(190);
      };
      await activate('d.md');
      await p.locator('.tiptap').click();
      await p.keyboard.press(editKeys.documentEnd);
      await p.keyboard.insertText(' EDIT-D');
      await mock.sleep(180);
      await activate('e.md');
      await p.locator('.tiptap').click();
      await p.keyboard.press(editKeys.documentEnd);
      await p.keyboard.insertText(' EDIT-E');
      await mock.sleep(180);
      await activate('c.md');
      await p.keyboard.press('ControlOrMeta+/');
      await mock.sleep(240);
      await p.locator('#source-editor').click();
      await p.keyboard.press(editKeys.documentEnd);
      await p.keyboard.insertText(rawBlock);
      await mock.sleep(300);
      const placed = await selectMore(p);
      await mock.sleep(220);
      const before = await readRawSource(p);
      check(before.mode === 'source' && before.value === expectedRaw && placed.value === expectedRaw && before.isDirty === true && before.c?.isDirty === true, 'D6 raw saved setup: original c is active dirty raw source', JSON.stringify({ mode: before.mode, len: before.value.length, dirty: before.isDirty, cDirty: before.c?.isDirty }));
      const ids: Record<string, string> = {};
      for (const tab of before.tabs) {
        if (tab.path === D) ids.d = tab.id;
        if (tab.path === C) ids.c = tab.id;
        if (tab.path === E) ids.e = tab.id;
      }

      await mock.requestSystemClose();
      await waitPromptFor(p, 'd.md');
      await mock.sleep(140);
      await p.locator('.modal-footer [data-action="discard"]').click();
      await waitPromptFor(p, 'c.md');
      await mock.sleep(180);
      const duringSavePrompt = await readRawSource(p);
      check(duringSavePrompt.mode === 'source' && duringSavePrompt.value === expectedRaw && hasRawSyntax(duringSavePrompt.value), 'D6 raw saved: switching back to original c for its prompt keeps the raw source draft intact', JSON.stringify({ mode: duringSavePrompt.mode, len: duringSavePrompt.value.length }));
      await p.locator('.modal-footer [data-action="save"]').click();
      await waitPromptFor(p, 'e.md');
      await mock.sleep(180);
      eq(mock.files.get(C), expectedRaw, 'D6 raw saved: saving c writes raw R byte-for-byte to disk');
      check((mock.files.get(C) ?? '') !== '# C heading\n\n## New section\n\nMore text here. Tom & Jerry <3.\n', 'D6 raw saved: disk is not a TipTap-canonicalized rewrite of the raw Markdown');
      await p.locator('.modal-footer [data-action="cancel"]').click();
      await p.waitForFunction(() => document.querySelector('.modal-card') === null, null, { timeout: 5000 });
      await p.waitForFunction(() => {
        const state = window.__lqTest.api.getState();
        return state.mode === 'source' && state.title === 'c.md';
      }, null, { timeout: 5000 });
      await mock.sleep(380);
      const after = await readRawSource(p);
      const dAfter = after.tabs.find(tab => tab.id === ids.d);
      const eAfter = after.tabs.find(tab => tab.id === ids.e);
      eq(after.mode, 'source', 'D6 raw saved then cancel: c returns in source mode');
      eq(after.sourceHidden, false, 'D6 raw saved then cancel: source textarea is visible');
      eq(after.activeId, 'source-editor', 'D6 raw saved then cancel: source editor owns focus');
      eq(after.value, expectedRaw, 'D6 raw saved then cancel: textarea value is still raw R byte-for-byte');
      check(hasRawSyntax(after.value), 'D6 raw saved then cancel: Setext, raw HTML, entity, comment and front matter remain literal', JSON.stringify(after.value.slice(0, 160)));
      eq(after.selected, 'More', 'D6 raw saved then cancel: original More word is still selected');
      eq(after.selectionStart, before.selectionStart, 'D6 raw saved then cancel: selectionStart restored');
      eq(after.selectionEnd, before.selectionEnd, 'D6 raw saved then cancel: selectionEnd restored');
      eq(after.selectionDirection, before.selectionDirection, 'D6 raw saved then cancel: selectionDirection restored');
      check(after.isDirty === false && after.c?.isDirty === false && after.c?.forceDirty === false, 'D6 raw saved then cancel: c is clean in state and tab', JSON.stringify({ stateDirty: after.isDirty, c: after.c && { dirty: after.c.isDirty, force: after.c.forceDirty } }));
      check(after.c?.draftMarkdown === expectedRaw && after.c?.baselineMarkdown === expectedRaw, 'D6 raw saved then cancel: draft and baseline are both raw R, not rich canonical C', JSON.stringify(after.c && { draftLen: after.c.draftMarkdown.length, baselineLen: after.c.baselineMarkdown.length, draftHasSetext: after.c.draftMarkdown.includes('-----------'), baselineHasSetext: after.c.baselineMarkdown.includes('-----------') }));
      check(after.manifestActive === ids.c && after.manifestC?.selection?.mode === 'source' && after.manifestC?.selection?.from === before.selectionStart && after.manifestC?.selection?.to === before.selectionEnd, 'D6 raw saved then cancel: manifest keeps c active with restored raw-source selection', JSON.stringify({ active: after.manifestActive, c: ids.c, entry: after.manifestC }));
      check(
        mock.files.get(C) === expectedRaw && !mock.recovery.has(ids.c) && !mock.recovery.has(ids.d) &&
          dAfter?.isDirty === false && dAfter?.draftMarkdown === 'D body paragraph.\n' &&
          mock.files.get(D) === 'D body paragraph.\n' &&
          eAfter?.isDirty === true && eAfter?.draftMarkdown.includes('EDIT-E') && (mock.recovery.get(ids.e)?.content ?? '').includes('EDIT-E') &&
          mock.files.get(E) === 'E body paragraph.\n',
        'D6 raw saved then cancel: disk c is raw R with no recovery snapshot; discarded d stays clean and cancelled e keeps dirty draft/snapshot/disk',
        JSON.stringify({ diskCLen: mock.files.get(C)?.length, recovery: [...mock.recovery.keys()], d: dAfter, e: eAfter }),
      );

      // Saving again from restored source must not canonicalize/rewrite disk.
      await p.keyboard.press('ControlOrMeta+s');
      await mock.sleep(700);
      const afterSaveAgain = await readRawSource(p);
      check(
        afterSaveAgain.mode === 'source' && afterSaveAgain.value === expectedRaw &&
          afterSaveAgain.isDirty === false && afterSaveAgain.c?.draftMarkdown === expectedRaw && afterSaveAgain.c?.baselineMarkdown === expectedRaw &&
          mock.files.get(C) === expectedRaw && !mock.recovery.has(ids.c),
        'D6 raw saved then cancel: a later Ctrl+S from restored source keeps raw R on disk and remains clean with no snapshot',
        JSON.stringify({ mode: afterSaveAgain.mode, valueLen: afterSaveAgain.value.length, dirty: afterSaveAgain.isDirty, diskLen: mock.files.get(C)?.length, recovery: [...mock.recovery.keys()] }),
      );

      // 2b) force_close refusal after resolving e leaves saved raw c clean in source.
      mock.forceCloseError = '模拟关闭被拒绝（原始源码草稿）';
      await mock.requestSystemClose();
      await waitPromptFor(p, 'e.md');
      await mock.sleep(140);
      await p.locator('.modal-footer [data-action="discard"]').click();
      await p.waitForFunction(() => document.querySelector('.modal-card') === null, null, { timeout: 5000 });
      await p.waitForFunction(() => Array.from(document.querySelectorAll('.toast')).some(el => el.textContent?.includes('无法关闭窗口')), null, { timeout: 4000 });
      await mock.sleep(340);
      const afterRefused = await readRawSource(p);
      const eRefused = afterRefused.tabs.find(tab => tab.id === ids.e);
      check(
        mock.forceCloseCount === 1 && afterRefused.mode === 'source' && afterRefused.sourceHidden === false && afterRefused.activeId === 'source-editor' &&
          afterRefused.value === expectedRaw && afterRefused.selected === 'More' && afterRefused.isDirty === false && afterRefused.c?.isDirty === false &&
          afterRefused.c?.draftMarkdown === expectedRaw && afterRefused.c?.baselineMarkdown === expectedRaw &&
          afterRefused.manifestActive === ids.c && mock.files.get(C) === expectedRaw && !mock.recovery.has(ids.c) && !mock.recovery.has(ids.e) &&
          eRefused?.isDirty === false && eRefused?.draftMarkdown === 'E body paragraph.\n' && mock.files.get(E) === 'E body paragraph.\n',
        'D6 raw force_close refused: saved raw c returns clean in source with R/selection/manifest intact; discarded e stays clean baseline without snapshots',
        JSON.stringify({ forceClose: mock.forceCloseCount, mode: afterRefused.mode, len: afterRefused.value.length, selected: afterRefused.selected, dirty: afterRefused.isDirty, c: afterRefused.c && { dirty: afterRefused.c.isDirty, draftLen: afterRefused.c.draftMarkdown.length, baseLen: afterRefused.c.baselineMarkdown.length }, diskLen: mock.files.get(C)?.length, recovery: [...mock.recovery.keys()], e: eRefused }),
      );
    } finally {
      await mock.close();
    }
  }

  // 3) The source editor remains editable while Save is writing. An aborted
  // close must keep those newer live keystrokes instead of restoring the raw
  // snapshot captured when the close started.
  {
    const mock = await createNativeDesktop();
    try {
      const p = mock.page;
      const C = 'C:\\mock\\exit-raw-live\\c.md';
      mock.setFile(C, cOriginal);
      await p.goto(url, { waitUntil: 'networkidle' });
      await mock.waitReady();
      await mock.openFileByDialog(C);
      await p.keyboard.press('ControlOrMeta+/');
      await mock.sleep(240);
      await p.locator('#source-editor').click();
      await p.keyboard.press(editKeys.documentEnd);
      await p.keyboard.insertText(rawBlock);
      await mock.sleep(260);
      const setup = await readRawSource(p);
      const cId = required(setup.c, 'c.md tab').id;
      check(setup.mode === 'source' && setup.value === expectedRaw && setup.isDirty === true && Boolean(cId), 'D6 save-in-flight setup: raw source draft is dirty before close', JSON.stringify({ mode: setup.mode, len: setup.value.length, dirty: setup.isDirty, cId }));

      const writeSeen = nativeDeferred();
      const writeGate = nativeDeferred();
      mock.beforeInvoke = async (cmd, args, _mock) => {
        if (cmd === 'write_markdown_file_checked' && args.path === C) {
          writeSeen.resolve();
          await writeGate.promise;
        }
      };

      await mock.requestSystemClose();
      await waitPromptFor(p, 'c.md');
      await mock.sleep(140);
      await p.locator('.modal-footer [data-action="save"]').click();
      await writeSeen.promise;
      await mock.sleep(140);
      const inFlight = await p.evaluate(() => ({
        savingIds: window.__lqTest.api.getWorkspaceState().savingTabIds.slice(),
        mode: window.__lqTest.api.getState().mode,
        modalCount: document.querySelectorAll('.modal-card').length,
      }));
      check(inFlight.mode === 'source' && inFlight.modalCount === 0 && cId && inFlight.savingIds.includes(cId), 'D6 save-in-flight: save is genuinely pending after the prompt closed', JSON.stringify(inFlight));

      // The dialog is gone and the source surface still owns keyboard input.
      await p.locator('#source-editor').click();
      await p.keyboard.press(editKeys.documentEnd);
      await p.keyboard.insertText(' NEW-EDIT');
      await mock.sleep(140);
      const whileSaving = await readRawSource(p);
      const newDraft = expectedRaw + ' NEW-EDIT';
      check(whileSaving.value === newDraft && whileSaving.isDirty === true, 'D6 save-in-flight: typing during the write is accepted into the live raw source', JSON.stringify({ len: whileSaving.value.length, endsWithNewEdit: whileSaving.value.endsWith(' NEW-EDIT'), dirty: whileSaving.isDirty }));

      writeGate.resolve();
      const saveSettled = await mock.waitUntil(async () => {
        const ws = await mock.workspace();
        return ws.savingTabIds.length === 0;
      }, 6000);
      await mock.sleep(420);
      const after = await readRawSource(p);
      check(saveSettled && mock.forceCloseCount === 0, 'D6 save-in-flight: write settles but the stale save aborts closing', JSON.stringify({ saveSettled, forceCloseCount: mock.forceCloseCount }));
      eq(after.mode, 'source', 'D6 save-in-flight: aborted close stays in source mode');
      eq(after.activeId, 'source-editor', 'D6 save-in-flight: source editor keeps focus after the abort');
      eq(after.value, newDraft, 'D6 save-in-flight: textarea keeps the newer live keystrokes byte-for-byte');
      eq(after.selectionStart, newDraft.length, 'D6 save-in-flight: live caret at the end is not reset to the old snapshot');
      eq(mock.files.get(C), expectedRaw, 'D6 save-in-flight: the completed write contains only the earlier captured R, not newer input');
      check(after.isDirty === true && after.c?.isDirty === true && after.c?.baselineMarkdown === expectedRaw && (after.c?.draftMarkdown ?? '').includes(' NEW-EDIT'), 'D6 save-in-flight: tab remains dirty against the saved R with the newer draft intact', JSON.stringify({ stateDirty: after.isDirty, c: after.c && { dirty: after.c.isDirty, baselineLen: after.c.baselineMarkdown.length, draftHasNewEdit: after.c.draftMarkdown.includes(' NEW-EDIT') } }));
      const snapshotKept = await mock.waitUntil(() => (mock.recovery.get(cId)?.content ?? '').includes(' NEW-EDIT'), 6000);
      check(snapshotKept, 'D6 save-in-flight: recovery snapshot captures the newer live draft, not the stale snapshot', JSON.stringify({ hasNewEdit: (mock.recovery.get(cId)?.content ?? '').includes(' NEW-EDIT'), len: mock.recovery.get(cId)?.content?.length ?? 0 }));

      // A subsequent explicit save persists the newer draft and cleanly rebases.
      await p.keyboard.press('ControlOrMeta+s');
      const savedAgain = await mock.waitUntil(async () => (await mock.state()).isDirty === false, 6000);
      await mock.sleep(360);
      const finalState = await readRawSource(p);
      check(savedAgain && (mock.files.get(C) ?? '').includes(' NEW-EDIT') && (mock.files.get(C) ?? '').includes('<div class="callout">') && finalState.value === newDraft && finalState.isDirty === false && !mock.recovery.has(cId), 'D6 save-in-flight: later Ctrl+S writes the preserved raw draft and clears dirty/recovery', JSON.stringify({ savedAgain, diskLen: mock.files.get(C)?.length, diskHasNewEdit: (mock.files.get(C) ?? '').includes(' NEW-EDIT'), valueLen: finalState.value.length, dirty: finalState.isDirty, recovery: [...mock.recovery.keys()] }));
    } finally {
      await mock.close();
    }
  }
});
