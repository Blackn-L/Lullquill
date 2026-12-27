import path from 'node:path';
import {
  check, editKeys, eq, insert, isMac, markdown, menuItem, openMenu, page, press, recoveryMap, resetClean,
  resetFreshWelcome, required, section, shots, sleep, state, type, workspaceState,
} from './harness.ts';
import { activeRichText, findUi, sourceSelectionText } from './find-ui.ts';

await section('find-replace-rich', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });
  await resetClean();

  // Edit menu: existing commands stay intact, new entries route to the bar.
  await openMenu('编辑');
  const editIds = await page.locator('.menu-panel [data-menu-item]').evaluateAll(items => items.map(item => item.dataset.menuItem));
  check(
    JSON.stringify(editIds) === JSON.stringify(['edit.undo', 'edit.redo', 'edit.find', 'edit.replace', 'edit.cut', 'edit.copy', 'edit.copyRich', 'edit.paste', 'edit.pastePlain', 'edit.selectAll']),
    'Edit menu keeps existing items and places 查找…/替换… after undo/redo',
    JSON.stringify(editIds),
  );
  const findItem = menuItem('edit.find');
  const replaceItem = menuItem('edit.replace');
  const findKey = isMac ? '⌘F' : 'Ctrl+F';
  const replaceKey = isMac ? '⌃H' : 'Ctrl+H';
  check((await findItem.innerText()).includes('查找…') && (await findItem.locator('kbd').innerText()) === findKey, `edit.find shows 查找… with ${findKey}`);
  check((await replaceItem.innerText()).includes('替换…') && (await replaceItem.locator('kbd').innerText()) === replaceKey, `edit.replace shows 替换… with ${replaceKey}`);
  await findItem.click();
  await sleep(140);
  let ui = await findUi();
  check(ui.present && !ui.hidden && ui.activeId === 'find-query' && ui.replaceOpen === 'false', 'menu 编辑 → 查找… opens the find bar focused on the query', JSON.stringify(ui));
  eq(await page.locator('[data-find-action="toggle-replace"]').getAttribute('title'), `替换 (${replaceKey})`, 'replace disclosure matches the Edit menu shortcut');
  await press('Escape');
  await sleep(70);
  ui = await findUi();
  check(ui.hidden && ui.richMatches === 0 && ui.activeInEditor, 'Esc closes a menu-opened find bar and returns focus to the editor', JSON.stringify(ui));

  await openMenu('编辑');
  await menuItem('edit.replace').click();
  await sleep(140);
  ui = await findUi();
  check(!ui.hidden && ui.replaceOpen === 'true' && (await page.locator('#find-replace-row').isVisible()), 'menu 编辑 → 替换… opens the bar with the replace row', JSON.stringify(ui));
  await press('Escape');
  await sleep(70);
  eq((await findUi()).hidden, true, 'Esc closes the menu-opened replace bar');

  // Shortcut reference lists both new chords.
  await openMenu('帮助');
  await menuItem('help.shortcuts').click();
  await page.waitForSelector('.shortcut-groups', { timeout: 8000 });
  await sleep(120);
  const shortcutText = await page.locator('.shortcut-groups').innerText();
  check(shortcutText.includes('查找') && shortcutText.includes(findKey) && shortcutText.includes('替换') && shortcutText.includes(replaceKey), `shortcuts dialog lists 查找 ${findKey} and 替换 ${replaceKey}`, shortcutText.slice(0, 400));
  await press('Escape');
  await sleep(160);
  eq(await page.locator('.modal-card').count(), 0, 'shortcuts dialog closes again');

  // Ctrl+F over a multi-paragraph rich document.
  await page.locator('.tiptap').click();
  await insert('Alpha alpha ALPHA alphabet alpha_ alpha');
  await press('Enter');
  await insert('alpha end');
  await sleep(100);
  const docBeforeFind = await markdown();
  const revBeforeFind = (await state()).revision;

  await press('ControlOrMeta+f');
  await sleep(90);
  ui = await findUi();
  check(!ui.hidden && ui.activeId === 'find-query' && ui.replaceOpen === 'false' && ui.query === '', 'Ctrl+F opens a clean find bar focused on the query', JSON.stringify(ui));
  await type('alpha');
  await sleep(90);
  ui = await findUi();
  eq(ui.count, '1/7', 'case-insensitive count finds all seven occurrences');
  eq(ui.richMatches, 7, 'all seven rich matches are decorated');
  eq(ui.richActive, 1, 'exactly one rich match is active');
  eq(await activeRichText(), 'Alpha', 'first match is active initially');
  const perParagraph = await page.locator('.tiptap p').evaluateAll(paragraphs => paragraphs.map(p => p.querySelectorAll('.find-match').length));
  check(JSON.stringify(perParagraph) === JSON.stringify([6, 1]), 'highlights cover both paragraphs across the single editor', JSON.stringify(perParagraph));
  await page.screenshot({ path: path.join(shots, '129-find-bar-rich.png') });

  // Enter / Shift+Enter navigate and wrap.
  await press('Enter');
  await sleep(45);
  ui = await findUi();
  check(ui.count === '2/7' && (await activeRichText()) === 'alpha', 'Enter moves to the next match', `${ui.count} ${await activeRichText()}`);
  await press('Enter');
  await sleep(45);
  ui = await findUi();
  check(ui.count === '3/7' && (await activeRichText()) === 'ALPHA', 'Enter advances to the third match', `${ui.count} ${await activeRichText()}`);
  await press('Shift+Enter');
  await sleep(45);
  ui = await findUi();
  check(ui.count === '2/7' && (await activeRichText()) === 'alpha', 'Shift+Enter moves back to the previous match', `${ui.count} ${await activeRichText()}`);
  await press('Shift+Enter');
  await sleep(45);
  eq((await findUi()).count, '1/7', 'Shift+Enter returns to the first match');
  await press('Shift+Enter');
  await sleep(45);
  ui = await findUi();
  check(ui.count === '7/7' && (await activeRichText()) === 'alpha', 'Shift+Enter wraps to the last match', `${ui.count} ${await activeRichText()}`);
  await press('Enter');
  await sleep(45);
  ui = await findUi();
  check(ui.count === '1/7' && (await activeRichText()) === 'Alpha', 'Enter wraps back to the first match', `${ui.count} ${await activeRichText()}`);

  // Case / whole-word toggles recompute counts and decorations.
  await page.locator('#find-bar [data-find-action="toggle-case"]').click();
  await sleep(60);
  ui = await findUi();
  check(ui.caseOn === 'true' && ui.wordOn === 'false', 'Aa toggle reports pressed, whole-word stays off', JSON.stringify({ caseOn: ui.caseOn, wordOn: ui.wordOn }));
  check(ui.count === '1/5' && ui.richMatches === 5, 'case-sensitive search leaves five matches', `${ui.count} / ${ui.richMatches}`);
  eq(await activeRichText(), 'alpha', 'case-sensitive active match skips the capitalised occurrence');
  await page.locator('#find-bar [data-find-action="toggle-whole-word"]').click();
  await sleep(60);
  ui = await findUi();
  check(ui.caseOn === 'true' && ui.wordOn === 'true', 'both option toggles report pressed', JSON.stringify({ caseOn: ui.caseOn, wordOn: ui.wordOn }));
  check(ui.count === '1/3' && ui.richMatches === 3, 'case-sensitive whole-word search finds three standalone lowercase words', `${ui.count} / ${ui.richMatches}`);
  await page.locator('#find-bar [data-find-action="toggle-case"]').click();
  await sleep(60);
  ui = await findUi();
  check(ui.caseOn === 'false' && ui.count === '2/5' && ui.richMatches === 5, 'whole-word only search finds five standalone words and keeps the anchor on the same occurrence', `${ui.count} / ${ui.richMatches}`);
  eq(await activeRichText(), 'alpha', 'toggling case off keeps the anchored lowercase alpha active');
  await page.locator('#find-bar [data-find-action="toggle-whole-word"]').click();
  await sleep(60);
  ui = await findUi();
  check(ui.wordOn === 'false' && ui.count === '2/7' && ui.richMatches === 7, 'turning both options off restores seven matches around the same anchor', `${ui.count} / ${ui.richMatches}`);
  eq(await activeRichText(), 'alpha', 'anchor occurrence stays active after turning whole-word off');
  eq(ui.activeId, 'find-query', 'toolbar toggle clicks keep keyboard focus in the query field');

  // The bar owns plain editing chords while its inputs are focused.
  await press(editKeys.selectAll);
  const querySelection = await page.evaluate(() => {
    const input = document.querySelector<HTMLInputElement>('#find-query');
    if (!input) throw new Error('Missing find query input');
    return { start: input.selectionStart, end: input.selectionEnd, length: input.value.length, focused: document.activeElement === input };
  });
  check(querySelection.focused && querySelection.start === 0 && querySelection.end === querySelection.length && querySelection.length === 5, 'Ctrl+A inside the find bar selects the query text natively', JSON.stringify(querySelection));
  await type('z');
  await sleep(60);
  ui = await findUi();
  check(ui.query === 'z' && ui.count === '0/0' && ui.richMatches === 0, 'typing in the find input never reaches the editor', `${ui.query} ${ui.count} ${ui.richMatches}`);
  await press(editKeys.undo);
  await sleep(120);
  ui = await findUi();
  check(ui.query === 'alpha' && ui.count === '1/7' && ui.richMatches === 7, 'Ctrl+Z undoes text editing inside the find input natively and refreshes matches', `${ui.query} ${ui.count} ${ui.richMatches}`);
  await press('ControlOrMeta+b');
  await sleep(60);
  ui = await findUi();
  check(ui.activeId === 'find-query' && (await page.locator('.tiptap strong').count()) === 0, 'Ctrl+B inside the find bar does not toggle bold in the editor');
  eq(await markdown(), docBeforeFind, 'find navigation, option toggles and bar typing never edit the rich document');
  eq((await state()).revision, revBeforeFind, 'find decorations and option toggles do not count as document revisions');

  // Esc closes, clears every decoration and restores editor focus.
  await press('Escape');
  await sleep(80);
  ui = await findUi();
  check(ui.hidden && ui.richMatches === 0 && ui.richActive === 0 && ui.activeInEditor, 'Esc closes the rich find bar, clears highlights and restores editor focus', JSON.stringify(ui));

  // Opening find with an editor selection prefills the query.
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('hello world hello');
  await sleep(80);
  await page.evaluate(() => {
    const ed = window.__lqTest.editor;
    ed.commands.focus();
    ed.commands.setTextSelection({ from: 7, to: 12 });
  });
  eq(await page.evaluate(() => { const ed = window.__lqTest.editor; return ed.state.doc.textBetween(ed.state.selection.from, ed.state.selection.to); }), 'world', 'editor selection prepared for prefill');
  await press('ControlOrMeta+f');
  await sleep(90);
  ui = await findUi();
  check(ui.query === 'world' && ui.count === '1/1' && ui.richMatches === 1 && ui.activeId === 'find-query', 'Ctrl+F prefills the single-line editor selection', JSON.stringify({ query: ui.query, count: ui.count, richMatches: ui.richMatches }));
  eq(await activeRichText(), 'world', 'prefilled query highlights the selected word');
  await press('Escape');
  await sleep(80);
  ui = await findUi();
  check(ui.hidden && ui.richMatches === 0 && ui.activeInEditor, 'Esc after a prefilled search restores focus to the rich editor', JSON.stringify(ui));
  eq(await page.evaluate(() => { const ed = window.__lqTest.editor; return ed.state.doc.textBetween(ed.state.selection.from, ed.state.selection.to); }), 'world', 'closing find leaves the editor selection untouched');

  // Rich replace on a CLEAN welcome document: dirty indicator, stats, outline, autosave.
  await resetFreshWelcome();
  const welcomeId = required((await workspaceState()).activeTabId, 'active tab id');
  const cleanState = await state();
  eq(cleanState.isDirty, false, 'welcome document starts clean before replace');
  eq(await page.locator('.tab-item.is-active .tab-dirty').isVisible(), false, 'dirty dot hidden before replace');
  eq(await page.locator('.tab-item.is-active').evaluate(el => el.classList.contains('is-dirty')), false, 'active tab starts without dirty indicator');
  await press('Control+h');
  await sleep(90);
  ui = await findUi();
  check(!ui.hidden && ui.replaceOpen === 'true' && ui.activeId === 'find-query', 'Ctrl+H opens the rich find bar with replace row', JSON.stringify(ui));
  await type('注意力');
  await sleep(70);
  ui = await findUi();
  check(ui.count === '1/1' && ui.richMatches === 1, 'welcome document contains exactly one 注意力 match', `${ui.count} / ${ui.richMatches}`);
  await page.locator('#replace-query').fill('专注与写作');
  await sleep(40);
  eq((await findUi()).replacement, '专注与写作', 'replacement text is entered in the replace field');
  await page.screenshot({ path: path.join(shots, '130-find-replace-rich.png') });
  await page.locator('#find-bar [data-find-action="replace-all"]').click();
  await sleep(220);
  const replacedMarkdown = await markdown();
  check(replacedMarkdown.includes('专注与写作') && !replacedMarkdown.includes('注意力'), 'rich Replace All rewrites the matched text in the document', replacedMarkdown.slice(0, 120));
  check((await page.locator('.toast').innerText()).includes('已替换 1 处'), 'rich Replace All reports 已替换 1 处');
  ui = await findUi();
  check(ui.count === '0/0' && ui.richMatches === 0, 'replace-all refreshes the bar to zero matches', `${ui.count} / ${ui.richMatches}`);
  let afterReplace = await state();
  eq(afterReplace.isDirty, true, 'rich Replace All marks a previously clean document dirty');
  check(afterReplace.revision > cleanState.revision, 'rich Replace All goes through the normal editor update path');
  eq(await page.locator('.tab-item.is-active .tab-dirty').isVisible(), true, 'dirty dot appears after replace');
  eq((await page.locator('#save-state-text').textContent())?.trim(), '未保存', 'status switches to 未保存 after replace');
  eq(await page.locator('.tab-item.is-active').evaluate(el => el.classList.contains('is-dirty')), true, 'active tab shows its dirty indicator after replace');
  await sleep(280);
  afterReplace = await state();
  eq(afterReplace.stats.chars, cleanState.stats.chars + 2, 'word statistics refresh after replace (注意力 → 专注与写作 adds two characters)');
  check((await page.locator('#word-stats').textContent())?.includes(`字符 ${afterReplace.stats.chars}`), 'status bar renders the refreshed character count');

  // Replacing heading text refreshes the outline too.
  await page.locator('#find-query').fill('常用快捷键');
  await sleep(70);
  ui = await findUi();
  eq(ui.count, '1/1', 'heading text is found once for the second replacement');
  await page.locator('#replace-query').fill('常用按键');
  await page.locator('#find-bar [data-find-action="replace-all"]').click();
  await sleep(320);
  afterReplace = await state();
  const headingTexts = afterReplace.headings.map(heading => heading.text);
  check(headingTexts.includes('常用按键') && !headingTexts.includes('常用快捷键'), 'outline headings refresh after replacing heading text', JSON.stringify(headingTexts));
  check((await page.locator('.toast').innerText()).includes('已替换 1 处'), 'second rich Replace All reports its own replacement count');
  await sleep(1150);
  const welcomeRecovery = (await recoveryMap())[welcomeId];
  check(
    Boolean(welcomeRecovery && welcomeRecovery.content.includes('专注与写作') && welcomeRecovery.content.includes('常用按键')),
    'rich replacements are autosaved into the recovery draft after idle debounce',
    JSON.stringify(welcomeRecovery?.content?.slice(0, 120)),
  );
  await press('Escape');
  await sleep(80);
  ui = await findUi();
  check(ui.hidden && ui.activeInEditor && (await state()).isDirty, 'Esc closes rich replace, returns focus to the editor and keeps the document dirty', JSON.stringify(ui));

  // Replace one + Replace All keep $-sequences and regex metacharacters literal.
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('tag tag tag');
  await sleep(80);
  await press('ControlOrMeta+h');
  await sleep(80);
  await type('tag');
  await sleep(60);
  eq((await findUi()).count, '1/3', 'literal replace starts with three matches');
  await page.locator('#replace-query').click();
  await page.locator('#replace-query').fill('$&-$1-$$');
  await sleep(40);
  await press('Enter');
  await sleep(140);
  ui = await findUi();
  eq((await page.locator('.tiptap').innerText()).trim(), '$&-$1-$$ tag tag', 'Enter in the replace field replaces only the active match with literal $-sequences');
  check(ui.count === '1/2' && ui.richMatches === 2 && (await activeRichText()) === 'tag', 'replace-one advances to the next remaining match', `${ui.count} / ${ui.richMatches} / ${await activeRichText()}`);
  const mdAfterOne = await markdown();
  eq(mdAfterOne, '\\$&amp;-\\$1-\\$\\$ tag tag\n', 'Markdown protects literal replacement tokens from math parsing');
  const reopened = await page.evaluate(text => {
    const paragraph = window.__lqTest.editor.markdown!.parse(text).content?.[0];
    return paragraph?.content?.length === 1 ? paragraph.content[0].text : null;
  }, mdAfterOne);
  eq(reopened, '$&-$1-$$ tag tag', 'reopening the replacement keeps every dollar sign as ordinary text');
  eq((await state()).isDirty, true, 'single rich replacement marks the document dirty');
  await page.locator('#find-bar [data-find-action="replace-all"]').click();
  await sleep(220);
  eq((await page.locator('.tiptap').innerText()).trim(), '$&-$1-$$ $&-$1-$$ $&-$1-$$', 'Replace All replaces the remaining two matches with the literal replacement');
  check((await page.locator('.toast').innerText()).includes('已替换 2 处'), 'rich Replace All after replace-one reports 已替换 2 处');
  ui = await findUi();
  check(ui.count === '0/0' && ui.richMatches === 0 && ui.countState === 'empty', 'bar shows empty state after replacing every literal match', `${ui.count} / ${ui.richMatches} / ${ui.countState}`);
  await press('Escape');
  await sleep(80);
  ui = await findUi();
  check(ui.hidden && ui.activeInEditor, 'Esc closes replace and restores editor focus after replacements', JSON.stringify(ui));
});

await section('find-replace-source', async () => {
  await resetClean();
  const tabId = required((await workspaceState()).activeTabId, 'active tab id');
  await press('ControlOrMeta+/');
  await sleep(160);
  eq((await state()).mode, 'source', 'source mode entered for find/replace');
  const source = '# alpha 标题\n\nAlpha alpha alphabet alpha_.\n\n- alpha 项\n\n保存 alpha 结束\n';
  await page.locator('#source-editor').fill(source);
  await sleep(230);
  let st = await state();
  eq(st.isDirty, true, 'source document is dirty after typing');
  eq(st.headings[0].text, 'alpha 标题', 'source outline prepared');
  const beforeStats = st.stats;

  // Edit menu entries are enabled in source mode and open the bar on raw Markdown.
  await openMenu('编辑');
  check((await menuItem('edit.find').isEnabled()) && (await menuItem('edit.replace').isEnabled()), '查找… and 替换… stay enabled in source mode');
  await menuItem('edit.find').click();
  await sleep(140);
  let ui = await findUi();
  check(!ui.hidden && ui.replaceOpen === 'false' && ui.activeId === 'find-query' && (await state()).mode === 'source', '菜单 查找… opens the find bar while staying in source mode', JSON.stringify(ui));
  await press('Escape');
  await sleep(80);
  ui = await findUi();
  check(ui.hidden && ui.activeId === 'source-editor', 'Esc closes source find and restores focus to the textarea', JSON.stringify(ui));

  await openMenu('编辑');
  await menuItem('edit.replace').click();
  await sleep(140);
  ui = await findUi();
  check(!ui.hidden && ui.replaceOpen === 'true' && ui.activeId === 'find-query' && (await page.locator('#find-replace-row').isVisible()), '菜单 替换… opens the replace row in source mode', JSON.stringify(ui));
  await press('Escape');
  await sleep(80);
  eq((await findUi()).activeId, 'source-editor', 'Esc from menu-opened source replace restores textarea focus');

  // Ctrl+F prefills from a raw textarea selection.
  const firstIndex = await page.evaluate(() => {
    const ta = window.__lqTest.source;
    const index = ta.value.indexOf('alpha');
    ta.focus();
    ta.setSelectionRange(index, index + 5);
    return index;
  });
  check(firstIndex > 0, 'raw alpha located inside the heading for prefill');
  await press('ControlOrMeta+f');
  await sleep(110);
  ui = await findUi();
  check(ui.query === 'alpha' && ui.activeId === 'find-query', 'Ctrl+F in source mode prefills the selected raw text', JSON.stringify({ query: ui.query, activeId: ui.activeId }));
  check(ui.count === '1/7' && ui.richMatches === 0, 'source search counts raw matches without touching rich decorations', `${ui.count} / ${ui.richMatches}`);
  check(ui.sourceOverlayHidden === false && ui.sourceMatches === 7 && ui.sourceActive === 1, 'source mirror overlay paints all seven matches with one active', JSON.stringify(ui));
  eq(await page.locator('.find-source-match--active').textContent(), 'alpha', 'first raw match is highlighted as active');
  eq(await sourceSelectionText(), 'alpha', 'active raw match is mirrored by the textarea selection');
  await page.screenshot({ path: path.join(shots, '131-find-source.png') });

  await press('Enter');
  await sleep(70);
  ui = await findUi();
  check(ui.count === '2/7' && ui.sourceMatches === 7 && ui.sourceActive === 1, 'Enter advances the active source match', `${ui.count} / ${ui.sourceMatches}`);
  check((await sourceSelectionText()) === 'Alpha' && (await page.locator('.find-source-match--active').textContent()) === 'Alpha', 'second source match is selected and painted as active');
  await press('Shift+Enter');
  await sleep(70);
  ui = await findUi();
  check(ui.count === '1/7' && (await sourceSelectionText()) === 'alpha', 'Shift+Enter moves the source selection back', `${ui.count} / ${await sourceSelectionText()}`);

  await page.locator('#find-bar [data-find-action="toggle-whole-word"]').click();
  await sleep(70);
  ui = await findUi();
  check(ui.wordOn === 'true' && ui.caseOn === 'false' && ui.count === '1/5' && ui.sourceMatches === 5, 'whole-word toggle filters raw source matches to five', `${ui.count} / ${ui.sourceMatches}`);
  check((await page.locator('.find-source-overlay').innerText()).includes('alpha'), 'source overlay still renders match text after option change');
  await page.locator('#find-bar [data-find-action="toggle-whole-word"]').click();
  await sleep(70);
  ui = await findUi();
  check(ui.wordOn === 'false' && ui.count === '1/7' && ui.sourceMatches === 7, 'turning whole-word off restores seven raw matches', `${ui.count} / ${ui.sourceMatches}`);
  eq(await page.locator('#source-editor').inputValue(), source, 'source find navigation never edits raw Markdown');

  // Ctrl+H inside the bar reveals replace; Enter replaces only the active raw match.
  await press('ControlOrMeta+h');
  await sleep(70);
  ui = await findUi();
  check(ui.replaceOpen === 'true' && (await page.locator('#find-replace-row').isVisible()) && ui.activeId === 'find-query', 'Ctrl+H inside the find bar reveals the source replace row', JSON.stringify(ui));
  await page.locator('#replace-query').fill('X$&Y');
  await sleep(50);
  await press('Enter');
  await sleep(140);
  let raw = await page.locator('#source-editor').inputValue();
  check(raw.startsWith('# X$&Y 标题\n\nAlpha alpha alphabet alpha_.'), 'Enter in the source replace field rewrites only the active raw match literally', JSON.stringify(raw.slice(0, 48)));
  ui = await findUi();
  check(ui.count === '1/6' && ui.sourceMatches === 6 && ui.sourceActive === 1, 'source replace-one advances to the next raw match and repaints mirrors', `${ui.count} / ${ui.sourceMatches}`);
  check((await sourceSelectionText()) === 'Alpha' && (await page.locator('.find-source-match--active').textContent()) === 'Alpha', 'after replacing, the next raw match becomes selected and active');
  check((await state()).isDirty === true && (await page.locator('.tab-item.is-active .tab-dirty').isVisible()), 'source replace-one keeps the document dirty');
  await page.screenshot({ path: path.join(shots, '132-find-replace-source.png') });

  // Replace All rewrites every remaining match once with literal text.
  await page.locator('#find-bar [data-find-action="replace-all"]').click();
  await sleep(230);
  raw = await page.locator('#source-editor').inputValue();
  const expectedRaw = source.replace(/alpha/gi, () => 'X$&Y');
  check(raw === expectedRaw, 'source Replace All rewrites every remaining match once and keeps $-sequences literal', JSON.stringify(raw));
  check((await page.locator('.toast').innerText()).includes('已替换 6 处'), 'source Replace All reports 已替换 6 处');
  ui = await findUi();
  check(ui.count === '0/0' && ui.sourceMatches === 0 && ui.sourceActive === 0 && ui.sourceOverlayHidden === true, 'source replace-all clears mirrors and hides the overlay', JSON.stringify(ui));
  st = await state();
  check(st.isDirty === true && st.revision > 0, 'source replacements mark the tab dirty through the input pipeline');
  eq((await page.locator('#save-state-text').textContent())?.trim(), '未保存', 'source replace switches status to 未保存');
  eq(await page.locator('.tab-item.is-active').evaluate(el => el.classList.contains('is-dirty')), true, 'source replace lights the active tab dirty indicator');
  eq(st.sourceText, raw, 'app source state mirrors the replaced raw Markdown');
  await sleep(280);
  st = await state();
  eq(st.stats.chars, beforeStats.chars - 7, 'source analysis refreshes character statistics after seven replacements');
  eq(st.headings[0].text, 'X$&Y 标题', 'source outline reflects the replaced heading text');
  check((await page.locator('#word-stats').textContent())?.includes(`字符 ${st.stats.chars}`), 'status bar renders refreshed source statistics');
  await sleep(1150);
  const sourceRecovery = (await recoveryMap())[tabId];
  check(Boolean(sourceRecovery && sourceRecovery.content.includes('X$&Y')), 'source replacements autosave into the recovery draft after idle debounce', JSON.stringify(sourceRecovery?.content?.slice(0, 80)));

  await press('Escape');
  await sleep(90);
  ui = await findUi();
  check(ui.hidden && ui.sourceOverlayHidden === true && ui.sourceMatches === 0 && ui.activeId === 'source-editor', 'Esc closes source replace, hides the mirror overlay and restores textarea focus', JSON.stringify(ui));
  eq(await page.locator('#source-editor').inputValue(), expectedRaw, 'closing source replace leaves replaced raw Markdown intact');
  eq((await state()).mode, 'source', 'find/replace never changes the editor mode');

  // Toggling modes with the bar open moves matches/highlights to the live surface.
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('alpha one alpha');
  await sleep(90);
  await press('ControlOrMeta+f');
  await sleep(90);
  await type('alpha');
  await sleep(80);
  let live = await findUi();
  check(live.count === '1/2' && live.richMatches === 2 && live.sourceMatches === 0, 'rich bar open with two matches before switching to source', JSON.stringify(live));
  await press('ControlOrMeta+/');
  await sleep(240);
  eq((await state()).mode, 'source', 'Ctrl+/ from the find bar switches to source mode');
  live = await findUi();
  check(!live.hidden && live.count === '1/2' && live.sourceMatches === 2 && live.sourceActive === 1 && live.sourceOverlayHidden === false, 'open bar moves onto raw Markdown with mirrored highlights after entering source', JSON.stringify(live));
  eq(live.richMatches, 0, 'rich decorations on the hidden old editor are cleared when entering source');
  eq(await sourceSelectionText(), 'alpha', 'source mode refresh selects the active raw match');
  eq(await page.locator('.find-source-match--active').textContent(), 'alpha', 'source mirror paints the active match after the mode switch');

  await press('ControlOrMeta+/');
  await sleep(280);
  eq((await state()).mode, 'wysiwyg', 'Ctrl+/ from the textarea returns to rich mode with the bar still open');
  live = await findUi();
  check(!live.hidden && live.count === '1/2' && live.richMatches === 2 && live.richActive === 1 && live.sourceMatches === 0 && live.sourceOverlayHidden === true, 'open bar refreshes onto the remounted rich editor and drops the source mirror', JSON.stringify(live));
  eq(await activeRichText(), 'alpha', 'rich highlight follows the active match after leaving source mode');
  check(live.activeInEditor && (await page.locator('#source-editor').inputValue()) === '', 'rich editor is focused and the hidden textarea is cleared after the mode switch');
  await press('ControlOrMeta+f');
  await sleep(80);
  eq((await findUi()).activeId, 'find-query', 'Ctrl+F returns focus to the still-open bar after a mode switch');
  await press('Escape');
  await sleep(90);
  live = await findUi();
  check(live.hidden && live.richMatches === 0 && live.activeInEditor && (await state()).mode === 'wysiwyg', 'Esc closes the refreshed bar on the remounted rich editor', JSON.stringify(live));
});

await section('find-replace-tabs-recovery', async () => {
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('alpha one alpha');
  await sleep(90);
  const firstTabId = required((await workspaceState()).activeTabId, 'active tab id');
  eq(await page.evaluate(() => { window.__oldEditorDom = document.querySelector('.tiptap'); return Boolean(window.__oldEditorDom); }), true, 'captured the first tab editor DOM');
  await press('ControlOrMeta+f');
  await sleep(80);
  await type('alpha');
  await sleep(70);
  let ui = await findUi();
  check(ui.count === '1/2' && ui.richMatches === 2 && ui.richActive === 1, 'first tab finds two rich matches before switching', JSON.stringify(ui));

  // Ctrl+N is still an app-level shortcut while the query input owns focus.
  await press('ControlOrMeta+n');
  await sleep(300);
  let ws = await workspaceState();
  eq(ws.tabs.length, 2, 'Ctrl+N from inside the find bar creates a second tab');
  const secondTabId = required(ws.activeTabId, 'active tab id');
  check(secondTabId !== null && secondTabId !== firstTabId, 'new tab becomes active');
  ui = await findUi();
  check(!ui.hidden && ui.query === 'alpha' && ui.count === '0/0' && ui.richMatches === 0, 'open find bar refreshes onto the new empty tab with no stale highlights', JSON.stringify(ui));
  check((await state()).isDirty === false, 'new tab starts clean');
  const swapped = await page.evaluate(() => {
    const old = window.__oldEditorDom;
    const current = window.__lqTest.editor.view.dom;
    return { oldConnected: Boolean(old && old.isConnected), same: old === current, count: document.querySelectorAll('.tiptap').length, currentHighlights: current.querySelectorAll('.find-match').length };
  });
  check(swapped.oldConnected === false && swapped.same === false && swapped.count === 1 && swapped.currentHighlights === 0, 'old editor DOM (and its decorations) is destroyed and the new editor paints none', JSON.stringify(swapped));

  // Tab cycling and closing stay app-level shortcuts while the find bar owns focus.
  await press('ControlOrMeta+f');
  await sleep(80);
  eq((await findUi()).activeId, 'find-query', 'Ctrl+F returns focus to the open find bar on the new tab');
  await press('Control+Shift+Tab');
  await sleep(320);
  ws = await workspaceState();
  eq(ws.activeTabId, firstTabId, 'Ctrl+Shift+Tab from the find bar cycles to the previous tab');
  ui = await findUi();
  check(!ui.hidden && ui.query === 'alpha' && ui.count === '1/2' && ui.richMatches === 2 && ui.richActive === 1, 'find bar refreshes against the remounted first tab after Ctrl+Shift+Tab', JSON.stringify(ui));
  check(ui.richMatches === (await page.evaluate(() => window.__lqTest.editor.view.dom.querySelectorAll('.find-match').length)), 'all highlights live on the current editor instance only');

  await press('ControlOrMeta+f');
  await sleep(80);
  eq((await findUi()).activeId, 'find-query', 'Ctrl+F refocuses the bar before cycling forward');
  await press('Control+Tab');
  await sleep(320);
  ws = await workspaceState();
  eq(ws.activeTabId, secondTabId, 'Ctrl+Tab from the find bar cycles forward to the next tab');
  ui = await findUi();
  check(!ui.hidden && ui.query === 'alpha' && ui.count === '0/0' && ui.richMatches === 0, 'Ctrl+Tab back to the empty tab clears all highlights again', JSON.stringify(ui));

  await press('ControlOrMeta+f');
  await sleep(80);
  eq((await findUi()).activeId, 'find-query', 'Ctrl+F refocuses the bar before closing the clean tab');
  await press('ControlOrMeta+w');
  await sleep(360);
  ws = await workspaceState();
  check(ws.tabs.length === 1 && ws.activeTabId === firstTabId, 'Ctrl+W from the find bar closes the clean active tab and activates the remaining tab', JSON.stringify({ count: ws.tabs.length, activeTabId: ws.activeTabId }));
  eq(await page.locator('.modal-card').count(), 0, 'closing a clean tab from the find bar needs no confirmation');
  ui = await findUi();
  check(!ui.hidden && ui.query === 'alpha' && ui.count === '1/2' && ui.richMatches === 2 && ui.richActive === 1, 'find bar refreshes after Ctrl+W mounts the remaining tab', JSON.stringify(ui));

  // Replace All through the still-open bar, then verify autosave + recovery restore.
  await press('ControlOrMeta+h');
  await sleep(90);
  ui = await findUi();
  check(ui.replaceOpen === 'true' && ui.activeId === 'find-query', 'Ctrl+H reveals replace on the remounted tab', JSON.stringify(ui));
  await page.locator('#replace-query').fill('gamma');
  await page.locator('#find-bar [data-find-action="replace-all"]').click();
  await sleep(240);
  check((await markdown()).includes('gamma one gamma') && !(await markdown()).includes('alpha'), 'Replace All on the remounted tab rewrites its own document');
  eq((await state()).isDirty, true, 'remounted tab is dirty after replace');
  await sleep(1400);
  const tabRecovery = (await recoveryMap())[firstTabId];
  check(Boolean(tabRecovery && tabRecovery.content.includes('gamma one gamma')), 'replaced content is autosaved into the tab recovery snapshot', JSON.stringify(tabRecovery?.content));
  await page.screenshot({ path: path.join(shots, '133-find-replace-after-tab-switch.png') });

  // Simulated crash and recovery restore: find works on the restored draft.
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.modal-card', { timeout: 8000 });
  await sleep(180);
  check((await page.locator('.modal-card').innerText()).includes('gamma one gamma'), 'recovery prompt offers the draft containing replaced text');
  await page.locator('[data-action="restore"]').click();
  await sleep(460);
  eq(await page.locator('.modal-card').count(), 0, 'recovery prompt closes after restoring');
  ws = await workspaceState();
  eq(ws.tabs.length, 1, 'recovered draft is the only restored tab');
  check((await markdown()).includes('gamma one gamma'), 'restored draft contains the replaced text');
  await press('ControlOrMeta+f');
  await sleep(100);
  await type('gamma');
  await sleep(90);
  ui = await findUi();
  check(!ui.hidden && ui.query === 'gamma' && ui.count === '1/2' && ui.richMatches === 2 && ui.activeId === 'find-query', 'find works on the recovered document', JSON.stringify(ui));
  await press('Escape');
  await sleep(80);
  ui = await findUi();
  check(ui.hidden && ui.richMatches === 0 && ui.activeInEditor, 'Esc closes find on the recovered document and restores editor focus', JSON.stringify(ui));
});
