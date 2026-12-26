import { check, createNativeDesktop, editKeys, eq, required, section, url } from './harness.ts';

// D1: a clean load whose Markdown ends in a non-paragraph block (heading,
// list, task list, image, code block, hr, table) must stay clean through
// focus/click/selection-only transactions, produce no recovery snapshot, yet
// keep the trailing paragraph editable and mark real input dirty.
await section('desktop-clean-trailing-blocks', async () => {
  const mock = await createNativeDesktop();
  try {
    const p = mock.page;
    const dir = 'C:\\mock\\clean-trailing';
    const files = {
      heading: { path: `${dir}\\heading.md`, content: '# 标题\n\n正文段落\n\n## 结尾标题\n' },
      bullet: { path: `${dir}\\bullet.md`, content: '- 一\n- 二\n' },
      ordered: { path: `${dir}\\ordered.md`, content: '1. 一\n2. 二\n' },
      task: { path: `${dir}\\task.md`, content: '- [ ] 待办\n- [x] 完成\n' },
      image: { path: `${dir}\\image.md`, content: '![图](https://example.com/a.png)\n' },
      code: { path: `${dir}\\code.md`, content: '```js\nconst a = 1;\n```\n' },
      hr: { path: `${dir}\\hr.md`, content: '---\n' },
      table: { path: `${dir}\\table.md`, content: '| A | B |\n| --- | --- |\n| 1 | 2 |\n' },
    };
    for (const file of Object.values(files)) mock.setFile(file.path, file.content);
    await p.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();

    const tabFor = async (filePath: string) => {
      const ws = await mock.workspace();
      return required(ws.tabs.find(tab => tab.path === filePath), filePath);
    };
    const readUi = () => p.evaluate(() => {
      const tip = document.querySelector('.tiptap');
      const last = tip?.lastElementChild;
      return {
        activeTag: document.activeElement?.tagName ?? null,
        activeInEditor: Boolean(document.activeElement?.closest?.('.tiptap')),
        lastTag: last?.tagName ?? null,
        lastText: (last?.textContent ?? '').trim(),
        tipText: tip?.textContent ?? '',
        dirtyDotVisible: window.__lqTest.element('.tab-item.is-active .tab-dirty').offsetWidth > 0,
        dirtyTabs: document.querySelectorAll('.tab-item.is-dirty').length,
        saveText: document.querySelector('#save-state-text')?.textContent?.trim() ?? null,
      };
    });

    // 1) Every trailing block type opens clean and survives focus, pointer
    // click, caret movement and a wait longer than the 1.2s autosave debounce.
    for (const [name, file] of Object.entries(files)) {
      await mock.openFileByDialog(file.path);
      const opened = await mock.state();
      const openedTab = await tabFor(file.path);
      check(
        opened.isDirty === false && openedTab?.isDirty === false && opened.revision === 0,
        `${name}: opens clean without any update transaction`,
        JSON.stringify({ isDirty: opened.isDirty, tabDirty: openedTab?.isDirty, revision: opened.revision }),
      );
      await p.locator('.tiptap').click();
      await p.keyboard.press('ArrowDown');
      await p.keyboard.press(editKeys.lineEnd);
      await mock.sleep(1400);
      const st = await mock.state();
      const ws = await mock.workspace();
      const tab = required(ws.tabs.find(candidate => candidate.path === file.path), file.path);
      const ui = await readUi();
      check(
        st.isDirty === false && tab.isDirty === false && st.revision === 0,
        `${name}: stays clean after focus/click/selection and 1.4s wait`,
        JSON.stringify({ isDirty: st.isDirty, tabDirty: tab.isDirty, revision: st.revision }),
      );
      check(!mock.recovery.has(tab.id), `${name}: no recovery snapshot for an untouched file`, JSON.stringify(mock.recovery.get(tab.id) ?? null));
      check(ui.lastTag === 'P' && ui.lastText === '', `${name}: DOM keeps the trailing empty paragraph after the final block`, JSON.stringify(ui));
      check(ui.dirtyDotVisible === false && ui.dirtyTabs === 0 && ui.saveText === '已保存', `${name}: UI shows saved and no dirty markers`, JSON.stringify(ui));
    }

    // 2) Real input in the trailing paragraph after a heading: dirty
    // immediately, recovery snapshot after debounce, undo back to clean.
    await p.locator('.tab-item', { hasText: 'heading.md' }).click();
    await mock.sleep(240);
    await p.locator('.tiptap').click();
    await p.keyboard.press(editKeys.documentEnd);
    const tabLayout = () => p.evaluate(() => {
      const { rect } = window.__lqTest;
      return [rect('.tab-item.is-active .tab-title').l, rect('.tab-close.is-active').l, rect('.tab-new').l];
    });
    const cleanLayout = await tabLayout();
    await p.keyboard.type(' typed-after-heading');
    await mock.sleep(140);
    eq(JSON.stringify(await tabLayout()), JSON.stringify(cleanLayout), 'first edit keeps filename, close and new-tab buttons in place');
    let st = await mock.state();
    let tab = await tabFor(files.heading.path);
    let ui = await readUi();
    check(
      st.isDirty === true && tab.isDirty === true && st.revision > 0 && ui.dirtyDotVisible && ui.dirtyTabs === 1,
      'heading: real typing immediately marks the document dirty',
      JSON.stringify({ isDirty: st.isDirty, tabDirty: tab.isDirty, revision: st.revision, ui }),
    );
    check(ui.lastTag === 'P' && ui.lastText === 'typed-after-heading', 'heading: typing continues in the trailing paragraph after the heading', JSON.stringify(ui));
    await mock.sleep(1500);
    let snapshot = mock.recovery.get(tab.id);
    check(
      Boolean(snapshot && snapshot.content.includes('typed-after-heading') && snapshot.content.includes('结尾标题')),
      'heading: real typing produces a recovery snapshot after the debounce',
      JSON.stringify(snapshot ?? null),
    );
    await p.keyboard.press(editKeys.undo);
    await mock.sleep(320);
    st = await mock.state();
    tab = await tabFor(files.heading.path);
    ui = await readUi();
    check(
      st.isDirty === false && tab.isDirty === false && ui.lastTag === 'P' && ui.lastText === '' && ui.dirtyDotVisible === false,
      'heading: undo back to the loaded baseline is clean and keeps the trailing paragraph',
      JSON.stringify({ isDirty: st.isDirty, tabDirty: tab.isDirty, ui }),
    );
    check(!mock.recovery.has(tab.id), 'heading: undo to clean clears the recovery snapshot', JSON.stringify(mock.recovery.get(tab.id) ?? null));
    await p.keyboard.press(editKeys.undo);
    await mock.sleep(160);
    st = await mock.state();
    ui = await readUi();
    check(
      st.isDirty === false && ui.lastTag === 'P' && ui.lastText === '',
      'heading: a further undo below the baseline neither dirties nor removes the trailing paragraph',
      JSON.stringify({ isDirty: st.isDirty, ui }),
    );

    // Save the real edit: written to disk, clean, snapshot cleared, stays clean.
    await p.keyboard.type(' saved-tail');
    await mock.sleep(140);
    check((await mock.state()).isDirty === true, 'heading: typing again after undo is dirty');
    await p.keyboard.press('ControlOrMeta+s');
    const savedClean = await mock.waitUntil(async () => (await mock.state()).isDirty === false, 5000);
    await mock.sleep(360);
    tab = await tabFor(files.heading.path);
    st = await mock.state();
    const savedDisk = mock.files.get(files.heading.path) ?? '';
    check(savedClean && st.isDirty === false && tab.isDirty === false, 'heading: save returns to clean', JSON.stringify({ savedClean, isDirty: st.isDirty, tabDirty: tab.isDirty }));
    check(savedDisk.startsWith('# 标题') && savedDisk.includes('saved-tail') && savedDisk.includes('结尾标题'), 'heading: save writes the edited trailing paragraph after the heading', savedDisk);
    check(!mock.recovery.has(tab.id), 'heading: save clears the recovery snapshot');
    await mock.sleep(1400);
    check((await mock.state()).isDirty === false && !mock.recovery.has(tab.id), 'heading: stays clean with no recovery snapshot after saving and waiting');

    // 3) The trailing paragraph is usable after every other non-paragraph block.
    for (const key of ['bullet', 'ordered', 'task', 'image', 'code', 'hr', 'table'] as const) {
      const file = files[key];
      await p.locator('.tab-item', { hasText: mock.basename(file.path) }).click();
      await mock.sleep(260);
      await p.locator('.tiptap').click();
      await p.keyboard.press(editKeys.documentEnd);
      await p.keyboard.type(` tail-${key}`);
      await mock.sleep(150);
      const typed = await mock.state();
      const typedUi = await readUi();
      const md = await mock.markdown();
      check(
        typed.isDirty === true && md.includes(`tail-${key}`) && typedUi.lastTag === 'P' && typedUi.lastText === `tail-${key}`,
        `${key}: can keep writing in the trailing paragraph after the block`,
        JSON.stringify({ isDirty: typed.isDirty, md, ui: typedUi }),
      );
      await p.keyboard.press(editKeys.undo);
      await mock.sleep(220);
      const undone = await mock.state();
      const undoneUi = await readUi();
      check(
        undone.isDirty === false && undoneUi.lastTag === 'P' && undoneUi.lastText === '',
        `${key}: undo returns to the clean loaded baseline`,
        JSON.stringify({ isDirty: undone.isDirty, ui: undoneUi }),
      );
    }

    // 4) Clean external reload into list-ending and heading-ending files.
    const EXT = `${dir}\\external.md`;
    await mock.openFileByDialog(EXT, '# 外部标题\n\n正文\n');
    await mock.sleep(220);
    mock.setFile(EXT, '- 外部一\n- 外部二\n');
    await p.evaluate(() => window.dispatchEvent(new Event('focus')));
    const reloadedList = await mock.waitUntil(async () => (await mock.markdown()).includes('外部一'), 6000);
    await mock.sleep(320);
    st = await mock.state();
    let extTab = await tabFor(EXT);
    ui = await readUi();
    check(
      reloadedList && st.isDirty === false && extTab?.isDirty === false && st.revision === 0 && ui.lastTag === 'P' && ui.lastText === '',
      'external reload to a list-ending file stays clean and keeps the trailing paragraph',
      JSON.stringify({ reloadedList, isDirty: st.isDirty, tabDirty: extTab?.isDirty, revision: st.revision, ui }),
    );
    await p.locator('.tiptap').click();
    await mock.sleep(1500);
    check(
      (await mock.state()).isDirty === false && !mock.recovery.has(extTab.id),
      'external reload: focus/click and the debounce wait still leave no dirty state or snapshot',
    );
    mock.setFile(EXT, '# 新的外部标题\n');
    await p.evaluate(() => window.dispatchEvent(new Event('focus')));
    const reloadedHeading = await mock.waitUntil(async () => (await mock.markdown()).includes('新的外部标题'), 6000);
    await mock.sleep(320);
    st = await mock.state();
    extTab = await tabFor(EXT);
    ui = await readUi();
    check(
      reloadedHeading && st.isDirty === false && extTab?.isDirty === false && st.revision === 0 && ui.lastTag === 'P' && ui.lastText === '',
      'external reload to a heading-ending file stays clean and keeps the trailing paragraph',
      JSON.stringify({ reloadedHeading, isDirty: st.isDirty, tabDirty: extTab?.isDirty, revision: st.revision, ui }),
    );
    await p.keyboard.press(editKeys.documentEnd);
    await p.keyboard.type(' after-reload');
    await mock.sleep(140);
    check((await mock.state()).isDirty === true && (await readUi()).lastText === 'after-reload', 'external reload: real input after reload is dirty in the trailing paragraph');
    // Undo back to the reloaded baseline so no dirty external draft is offered
    // by the later recovery-restart scenario in this shared mock.
    await p.keyboard.press(editKeys.undo);
    await mock.sleep(280);
    check((await mock.state()).isDirty === false, 'external reload: undo back to the reloaded baseline is clean');

    // 5) Source mode: saving list-ending raw source, then returning to WYSIWYG,
    // must use the same canonical baseline and stay clean.
    const SRC = `${dir}\\source.md`;
    await mock.openFileByDialog(SRC, '# 源码标题\n');
    await mock.sleep(220);
    await p.keyboard.press('ControlOrMeta+/');
    await mock.sleep(200);
    let srcState = await mock.state();
    check(srcState.mode === 'source' && srcState.isDirty === false, 'source mode: clean load enters source mode clean');
    await p.evaluate(() => {
      const ta = window.__lqTest.source;
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    });
    await p.keyboard.insertText('- 源一\n- 源二\n');
    await mock.sleep(240);
    check((await mock.state()).isDirty === true, 'source mode: editing raw Markdown is dirty');
    await p.keyboard.press('ControlOrMeta+s');
    const sourceSaved = await mock.waitUntil(async () => (await mock.state()).isDirty === false, 5000);
    await mock.sleep(320);
    check(sourceSaved && (mock.files.get(SRC) ?? '').includes('- 源一') && (mock.files.get(SRC) ?? '').includes('- 源二'), 'source mode: Ctrl+S writes the list-ending source', mock.files.get(SRC));
    await p.keyboard.press('ControlOrMeta+/');
    await mock.sleep(340);
    const afterSource = await mock.state();
    const srcTab = await tabFor(SRC);
    const srcUi = await readUi();
    check(
      afterSource.mode === 'wysiwyg' && afterSource.isDirty === false && srcTab?.isDirty === false && srcUi.lastTag === 'P' && srcUi.activeInEditor,
      'source mode: returning to WYSIWYG after saving list-ending content is clean with a trailing paragraph',
      JSON.stringify({ mode: afterSource.mode, isDirty: afterSource.isDirty, tabDirty: srcTab?.isDirty, ui: srcUi }),
    );
    await mock.sleep(1500);
    check(
      (await mock.state()).isDirty === false && !mock.recovery.has(srcTab.id),
      'source mode: remounted list-ending document produces no dirty state or recovery snapshot',
    );

    // 6) Recovery: a recovered draft whose saved baseline ends in a heading
    // stays dirty until saved, then re-bases cleanly.
    const REC = `${dir}\\recover.md`;
    await mock.openFileByDialog(REC, '# 恢复标题\n');
    await mock.sleep(220);
    await p.locator('.tiptap').click();
    await p.keyboard.press(editKeys.documentEnd);
    await p.keyboard.type(' recovered-tail');
    await mock.sleep(1500);
    const recTab = await tabFor(REC);
    check(
      Boolean(mock.recovery.get(recTab.id)?.content.includes('recovered-tail')),
      'recovery: heading-ending dirty draft has a snapshot before simulated crash',
      JSON.stringify(mock.recovery.get(recTab.id) ?? null),
    );
    await p.reload({ waitUntil: 'networkidle' });
    await p.waitForSelector('.modal-card', { timeout: 8000 });
    await mock.sleep(220);
    const recPrompt = await p.locator('.modal-card').innerText();
    check(recPrompt.includes('recovered-tail'), 'recovery: heading-ending draft is offered after restart', recPrompt.slice(0, 220));
    await p.locator('.modal-footer [data-action="restore"]').click();
    await p.waitForFunction(() => document.querySelector('.modal-card') === null, null, { timeout: 5000 });
    await mock.sleep(320);
    let restoredState = await mock.state();
    let restoredTab = (await mock.workspace()).tabs.find(candidate => candidate.id === recTab.id);
    check(
      restoredState.isDirty === true && restoredTab?.isDirty === true && (await mock.markdown()).includes('recovered-tail'),
      'recovery: restored heading-ending draft stays dirty against its parsed baseline',
      JSON.stringify({ isDirty: restoredState.isDirty, tabDirty: restoredTab?.isDirty }),
    );
    // Put focus back in the mounted editor, then save the restored draft.
    await p.locator('.tiptap').click();
    await mock.sleep(120);
    await p.keyboard.press('ControlOrMeta+s');
    const recoveredSaved = await mock.waitUntil(async () => (await mock.state()).isDirty === false, 5000);
    await mock.sleep(360);
    restoredState = await mock.state();
    restoredTab = (await mock.workspace()).tabs.find(candidate => candidate.id === recTab.id);
    check(
      recoveredSaved && restoredState.isDirty === false && restoredTab?.isDirty === false && (mock.files.get(REC) ?? '').includes('recovered-tail'),
      'recovery: saving the restored draft is clean and written to disk',
      JSON.stringify({ isDirty: restoredState.isDirty, tabDirty: restoredTab?.isDirty, disk: mock.files.get(REC) }),
    );
    check(!mock.recovery.has(recTab.id), 'recovery: saving the restored draft clears its snapshot');
    await mock.sleep(1400);
    check((await mock.state()).isDirty === false && !mock.recovery.has(recTab.id), 'recovery: saved restored document stays clean after the debounce wait');

    // 7) Reopen the app: the saved heading-ending file restores clean with its
    // trailing paragraph and no recovery prompt.
    await p.reload({ waitUntil: 'networkidle' });
    await mock.waitReady();
    await mock.sleep(340);
    const reopenedState = await mock.state();
    const reopenedWs = await mock.workspace();
    const reopenedTab = reopenedWs.tabs.find(candidate => candidate.id === recTab.id);
    const reopenedUi = await readUi();
    check(
      reopenedState.title === 'recover.md' && reopenedState.isDirty === false && reopenedTab?.isDirty === false && reopenedState.revision === 0,
      'reopen: saved heading-ending file restores clean without an update transaction',
      JSON.stringify({ title: reopenedState.title, isDirty: reopenedState.isDirty, tabDirty: reopenedTab?.isDirty, revision: reopenedState.revision }),
    );
    check(reopenedUi.lastTag === 'P' && reopenedUi.lastText === 'recovered-tail' && !mock.recovery.has(recTab.id) && (await p.locator('.modal-card').count()) === 0, 'reopen: saved trailing paragraph content is present, with no snapshot or recovery prompt remaining', JSON.stringify(reopenedUi));
  } finally {
    await mock.close();
  }
});

// D2: typing a task marker only converts the item being typed in. Real
// keyboard input rules must leave neighbouring ordinary items (and nested
// children) untouched.
await section('desktop-task-marker-lists', async () => {
  const mock = await createNativeDesktop();
  try {
    const p = mock.page;
    await p.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    await p.keyboard.press('ControlOrMeta+n');
    await mock.sleep(240);
    eq((await mock.state()).title, '未命名', 'D2: new blank document is active');
    eq(await mock.markdown(), '', 'D2: new document starts empty');
    await p.locator('.tiptap').click();
    await p.keyboard.type('- one');
    await p.keyboard.press('Enter');
    await p.keyboard.type('two');
    await p.keyboard.press('Enter');
    await p.keyboard.press('Enter');
    await p.keyboard.type('- [ ] ');
    await mock.sleep(180);
    await p.keyboard.insertText('待办');
    await mock.sleep(220);

    const readTaskUi = () => p.evaluate(() => ({
      ordinaryLists: document.querySelectorAll('.tiptap ul:not([data-type])').length,
      ordinary: Array.from(document.querySelectorAll('.tiptap ul:not([data-type]) > li')).map(li => li.textContent),
      ordinaryCheckboxes: document.querySelectorAll('.tiptap ul:not([data-type]) input[type="checkbox"]').length,
      taskLists: document.querySelectorAll('.tiptap ul[data-type="taskList"]').length,
      tasks: Array.from(document.querySelectorAll('.tiptap ul[data-type="taskList"] > li')).map(li => ({
        checked: li.getAttribute('data-checked'),
        text: li.querySelector(':scope > div > p')?.textContent ?? li.textContent,
      })),
      checkboxes: document.querySelectorAll('.tiptap input[type="checkbox"]').length,
      md: window.__lqTest.api.getMarkdown(),
    }));
    let snap = await readTaskUi();
    check(
      snap.ordinaryLists === 1 && JSON.stringify(snap.ordinary) === JSON.stringify(['one', 'two']) && snap.ordinaryCheckboxes === 0,
      'D2: old ordinary items stay a plain bullet list without checkboxes',
      JSON.stringify(snap),
    );
    check(
      snap.taskLists === 1 && snap.tasks.length === 1 && snap.tasks[0].checked === 'false' && snap.tasks[0].text === '待办' && snap.checkboxes === 1,
      'D2: only the newly typed item becomes a task item',
      JSON.stringify(snap),
    );
    eq(snap.md, '- one\n- two\n\n- [ ] 待办\n', 'D2: serialized GFM is two separate lists with only the new item as a task');
    const ws = await mock.workspace();
    const activeTab = ws.tabs.find(tab => tab.id === ws.activeTabId);
    check(activeTab?.isDirty && activeTab.draftMarkdown.includes('- one\n- two') && activeTab.draftMarkdown.includes('- [ ] 待办'), 'D2: workspace draft keeps old items ordinary', JSON.stringify(activeTab?.draftMarkdown));

    await p.keyboard.press('Enter');
    await p.keyboard.insertText('第二项');
    await mock.sleep(220);
    snap = await readTaskUi();
    check(
      snap.ordinaryLists === 1 && JSON.stringify(snap.ordinary) === JSON.stringify(['one', 'two']) && snap.ordinaryCheckboxes === 0,
      'D2: pressing Enter keeps old ordinary items untouched',
      JSON.stringify(snap),
    );
    check(
      snap.taskLists === 1 && snap.tasks.length === 2 && snap.tasks.every(task => task.checked === 'false') && snap.tasks.map(task => task.text).join('|') === '待办|第二项' && snap.checkboxes === 2,
      'D2: Enter continues the new task list with unchecked task items',
      JSON.stringify(snap),
    );
    eq(snap.md, '- one\n- two\n\n- [ ] 待办\n- [ ] 第二项\n', 'D2: continued task list serializes as GFM');

    // Existing multi-item ordinary list: only the middle item converts.
    const LIST = 'C:\\mock\\lists\\three.md';
    await mock.openFileByDialog(LIST, '- alpha\n- beta\n- gamma\n');
    await mock.sleep(260);
    const betaItem = p.locator('.tiptap ul:not([data-type]) > li', { hasText: 'beta' }).first();
    await betaItem.click();
    await p.keyboard.press(editKeys.lineStart);
    await p.keyboard.type('[x] ');
    await mock.sleep(240);
    const mid = await p.evaluate(() => ({
      ordinaryLists: document.querySelectorAll('.tiptap ul:not([data-type])').length,
      ordinary: Array.from(document.querySelectorAll('.tiptap ul:not([data-type]) > li')).map(li => li.textContent),
      tasks: Array.from(document.querySelectorAll('.tiptap ul[data-type="taskList"] > li')).map(li => ({
        checked: li.getAttribute('data-checked'),
        text: li.querySelector(':scope > div > p')?.textContent ?? li.textContent,
      })),
      checkboxes: document.querySelectorAll('.tiptap input[type="checkbox"]').length,
      md: window.__lqTest.api.getMarkdown(),
    }));
    check(
      mid.ordinaryLists === 2 && JSON.stringify(mid.ordinary) === JSON.stringify(['alpha', 'gamma']) && mid.tasks.length === 1 && mid.tasks[0].checked === 'true' && mid.tasks[0].text === 'beta' && mid.checkboxes === 1,
      'D2 existing list: only the middle item becomes a checked task; siblings stay ordinary in two lists',
      JSON.stringify(mid),
    );
    check(
      mid.md.includes('- alpha') && mid.md.includes('- gamma') && mid.md.includes('- [x] beta') && !mid.md.includes('[ ] alpha') && !mid.md.includes('[ ] gamma') && !mid.md.includes('[x] alpha') && !mid.md.includes('[x] gamma'),
      'D2 existing list: GFM output has no old-item checkboxes',
      mid.md,
    );
    await p.keyboard.press(editKeys.lineEnd);
    await p.keyboard.press('Enter');
    await p.keyboard.insertText('新任务');
    await mock.sleep(220);
    const midAfter = await p.evaluate(() => ({
      ordinary: Array.from(document.querySelectorAll('.tiptap ul:not([data-type]) > li')).map(li => li.textContent),
      tasks: Array.from(document.querySelectorAll('.tiptap ul[data-type="taskList"] > li')).map(li => ({
        checked: li.getAttribute('data-checked'),
        text: li.querySelector(':scope > div > p')?.textContent ?? li.textContent,
      })),
      md: window.__lqTest.api.getMarkdown(),
    }));
    check(
      JSON.stringify(midAfter.ordinary) === JSON.stringify(['alpha', 'gamma']) && JSON.stringify(midAfter.tasks) === JSON.stringify([{ checked: 'true', text: 'beta' }, { checked: 'false', text: '新任务' }]),
      'D2 existing list: Enter continues the task list while old siblings remain ordinary',
      JSON.stringify(midAfter),
    );
  } finally {
    await mock.close();
  }
});
