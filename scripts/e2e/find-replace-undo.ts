import {
  check, editKeys, editableHTML, eq, markdown, page, press, resetClean, section, sleep, state,
  type,
} from './harness.ts';
import { findUi, sourceSelectionText } from './find-ui.ts';

await section('find-replace-rich-marks', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });
  await resetClean();

  const loadMarkdown = async (md: string) => {
    await page.evaluate(source => {
      const ed = window.__lqTest.editor;
      ed.commands.setContent(source, { contentType: 'markdown' });
      ed.commands.focus();
    }, md);
    await sleep(140);
  };
  const openReplaceWith = async (query: string, replacement: string) => {
    await press('ControlOrMeta+h');
    await sleep(110);
    await page.locator('#find-query').fill(query);
    await page.locator('#replace-query').fill(replacement);
    await sleep(90);
  };
  const replaceOne = async () => {
    await page.locator('#find-bar [data-find-action="replace-one"]').click();
    await sleep(170);
  };
  const undoViaKeyboard = async () => {
    await press('Escape');
    await sleep(90);
    await press(editKeys.undo);
    await sleep(190);
  };
  const linkInfo = () => page.evaluate(() => {
    const a = document.querySelector('.tiptap a');
    return a ? { text: a.textContent, href: a.getAttribute('href'), target: a.getAttribute('target') } : null;
  });

  // ---- Bold: partial / whole / empty replacement preserve the mark ----------
  await loadMarkdown('**hello** world');
  await openReplaceWith('ell', 'ipp');
  await replaceOne();
  eq(await editableHTML(), '<p><strong>hippo</strong> world</p>', 'partial bold replacement keeps one intact bold run (hello→hippo via ell→ipp)');
  await undoViaKeyboard();
  eq(await editableHTML(), '<p><strong>hello</strong> world</p>', 'Ctrl+Z restores the original bold word after partial replacement');

  await openReplaceWith('hello', 'hi');
  await replaceOne();
  eq(await editableHTML(), '<p><strong>hi</strong> world</p>', 'replacing a whole bold word keeps the bold mark on the replacement');
  await undoViaKeyboard();
  eq(await editableHTML(), '<p><strong>hello</strong> world</p>', 'undo restores the whole-word bold replacement');

  await openReplaceWith('ell', '');
  await replaceOne();
  eq(await editableHTML(), '<p><strong>ho</strong> world</p>', 'empty replacement inside bold keeps bold on the remaining characters');
  await undoViaKeyboard();
  eq(await editableHTML(), '<p><strong>hello</strong> world</p>', 'undo restores deleted bold characters');

  // ---- Italic: partial / whole / empty --------------------------------------
  await loadMarkdown('*hello* world');
  await openReplaceWith('ell', 'ipp');
  await replaceOne();
  eq(await editableHTML(), '<p><em>hippo</em> world</p>', 'partial italic replacement keeps one intact italic run');
  await undoViaKeyboard();
  eq(await editableHTML(), '<p><em>hello</em> world</p>', 'undo restores italic text');

  await openReplaceWith('hello', 'hi');
  await replaceOne();
  eq(await editableHTML(), '<p><em>hi</em> world</p>', 'whole-word italic replacement keeps italic');
  await undoViaKeyboard();
  await openReplaceWith('hello', '');
  await replaceOne();
  eq(await editableHTML(), '<p> world</p>', 'deleting a whole italic word removes it cleanly');
  await undoViaKeyboard();
  eq(await editableHTML(), '<p><em>hello</em> world</p>', 'undo restores the deleted italic word');

  // ---- Link: partial / whole keep href, target and mark ---------------------
  await loadMarkdown('[hello world](https://example.com) tail');
  await openReplaceWith('ell', 'ipp');
  await replaceOne();
  eq(JSON.stringify(await linkInfo()), JSON.stringify({ text: 'hippo world', href: 'https://example.com', target: '_blank' }), 'partial link replacement keeps the anchor and its attributes');
  check((await markdown()).includes('[hippo world](https://example.com) tail'), 'link markdown round-trips after partial replacement', await markdown());
  await undoViaKeyboard();
  eq((await linkInfo())?.text, 'hello world', 'undo restores link text');

  await openReplaceWith('hello world', 'hi');
  await replaceOne();
  eq(JSON.stringify(await linkInfo()), JSON.stringify({ text: 'hi', href: 'https://example.com', target: '_blank' }), 'whole link-text replacement keeps the anchor, href and target');
  check((await markdown()).includes('[hi](https://example.com) tail'), 'replacing the entire link label keeps Markdown link syntax and destination', await markdown());
  await undoViaKeyboard();
  eq((await linkInfo())?.text, 'hello world', 'undo restores the full link label');

  // ---- Inline code: partial / whole keep code mark ---------------------------
  await loadMarkdown('`let alpha = 1` tail');
  await openReplaceWith('lph', 'LPH');
  await replaceOne();
  const codeAfterPartial = await page.evaluate(() => ({ code: document.querySelector('.tiptap code')?.textContent, text: document.querySelector('.tiptap p')?.textContent }));
  eq(JSON.stringify(codeAfterPartial), JSON.stringify({ code: 'let aLPHa = 1', text: 'let aLPHa = 1 tail' }), 'partial inline-code replacement keeps one intact code run (find decorations aside)');
  check((await markdown()).includes('`let aLPHa = 1` tail'), 'inline code markdown keeps one code span after partial replacement', await markdown());
  await undoViaKeyboard();
  eq(await editableHTML(), '<p><code>let alpha = 1</code> tail</p>', 'undo restores inline-code text');

  await openReplaceWith('let alpha = 1', 'const beta = 2');
  await replaceOne();
  eq(await editableHTML(), '<p><code>const beta = 2</code> tail</p>', 'replacing the entire inline-code span keeps the code mark');
  check((await markdown()).includes('`const beta = 2` tail'), 'inline code keeps backtick syntax and surrounding text intact', await markdown());
  await undoViaKeyboard();
  eq(await editableHTML(), '<p><code>let alpha = 1</code> tail</p>', 'undo restores the original inline code');

  // ---- Cross-mark strategy is explicit and legal -----------------------------
  await loadMarkdown('**hello** and *hello*');
  await openReplaceWith('hello and hello', 'X');
  await replaceOne();
  eq(await editableHTML(), '<p><strong>X</strong></p>', 'cross-mark replacement inherits only the mark at the first replaced character (starts in bold → bold X)');
  await undoViaKeyboard();
  await loadMarkdown('plain **bold**');
  await openReplaceWith('in bo', 'X');
  await replaceOne();
  eq(await editableHTML(), '<p>plaX<strong>ld</strong></p>', 'cross-mark replacement starting in plain text stays plain and keeps the untouched bold suffix');
  await undoViaKeyboard();
  eq(await editableHTML(), '<p>plain <strong>bold</strong></p>', 'undo restores both sides of the cross-mark replacement');

  // ---- Replace All keeps each mark and is one undo step ----------------------
  const mixed = '**alpha** one *alpha* [alpha](https://example.com) `alpha`';
  await loadMarkdown(mixed);
  const htmlBeforeAll = await editableHTML();
  await openReplaceWith('alpha', 'beta');
  await page.locator('#find-bar [data-find-action="replace-all"]').click();
  await sleep(230);
  const htmlAfterAll = await editableHTML();
  check(htmlAfterAll.includes('<strong>beta</strong>'), 'Replace All keeps bold on its match', htmlAfterAll);
  check(htmlAfterAll.includes('<em>beta</em>'), 'Replace All keeps italic on its match', htmlAfterAll);
  check((await linkInfo())?.text === 'beta' && (await linkInfo())?.href === 'https://example.com', 'Replace All keeps link mark and href on its match', JSON.stringify(await linkInfo()));
  check(htmlAfterAll.includes('<code>beta</code>'), 'Replace All keeps inline code on its match', htmlAfterAll);
  check((await page.locator('.toast').innerText()).includes('已替换 4 处'), 'marked Replace All reports four replacements');
  await undoViaKeyboard();
  eq(await editableHTML(), htmlBeforeAll, 'one Ctrl+Z undoes the entire marked Replace All transaction');
  await sleep(80);

  // Empty Replace All deletes all marked matches in one undo step.
  await openReplaceWith('alpha', '');
  await page.locator('#find-bar [data-find-action="replace-all"]').click();
  await sleep(230);
  check(!(await editableHTML()).includes('alpha') && (await editableHTML()).includes('one'), 'empty Replace All removes every marked match', await editableHTML());
  await undoViaKeyboard();
  eq(await editableHTML(), htmlBeforeAll, 'one undo restores every mark after empty Replace All');
});

await section('find-replace-source-undo', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });
  await resetClean();
  await sleep(220);
  await page.locator('.tiptap').click();
  await sleep(70);
  await press('ControlOrMeta+/');
  await sleep(220);
  eq((await state()).mode, 'source', 'source mode ready for native undo checks');
  const sourceEditor = page.locator('#source-editor');
  const sourceValue = () => sourceEditor.inputValue();

  // Real user typing builds native undo history (no programmatic value setter).
  await sourceEditor.click();
  await page.keyboard.type('first alpha ', { delay: 12 });
  await sleep(720);
  await page.keyboard.type('second alpha tail', { delay: 12 });
  await sleep(140);
  const typedFull = 'first alpha second alpha tail';
  eq(await sourceValue(), typedFull, 'native typing produced the starting source text');

  // Replace one via Enter in the replace field (execCommand native path).
  const revBeforeReplace = (await state()).revision;
  await press('ControlOrMeta+h');
  await sleep(100);
  await type('alpha');
  await sleep(70);
  await page.locator('#replace-query').fill('X');
  await sleep(40);
  eq((await findUi()).activeId, 'replace-query', 'replace field owns focus before Enter');
  await press('Enter');
  await sleep(200);
  eq(await sourceValue(), 'first X second alpha tail', 'source replace-one edits the raw textarea natively');
  let ui = await findUi();
  check(ui.activeId === 'replace-query' && ui.count === '1/1' && ui.sourceActive === 1, 'source replace-one returns focus to the replace field and refreshes count/mirror', JSON.stringify(ui));
  let st = await state();
  eq(st.sourceText, 'first X second alpha tail', 'native execCommand input event reaches the app input pipeline (sourceText synced)');
  eq(st.revision, revBeforeReplace + 1, 'source replace-one dispatches exactly one input event');
  eq(st.isDirty, true, 'source replace-one keeps the document dirty');
  eq(await sourceSelectionText(), 'alpha', 'source replace-one selects the next remaining match');

  // Esc restores textarea focus; Ctrl+Z undoes only the replacement first.
  await press('Escape');
  await sleep(90);
  eq((await findUi()).activeId, 'source-editor', 'Esc returns focus to the source textarea before undoing');
  await press(editKeys.undo);
  await sleep(190);
  eq(await sourceValue(), typedFull, 'Ctrl+Z #1 reverts the source replacement to the pre-replace text');
  st = await state();
  eq(st.sourceText, typedFull, 'native undo input event syncs app sourceText back to the old value');
  await press(editKeys.undo);
  await sleep(190);
  const afterEarlyUndo = await sourceValue();
  check(
    afterEarlyUndo.length > 0 && afterEarlyUndo.length < typedFull.length && typedFull.startsWith(afterEarlyUndo),
    'Ctrl+Z #2 immediately continues into earlier typing history (no invisible stale bar-input undo entries)',
    JSON.stringify({ expectedPrefixOf: typedFull, got: afterEarlyUndo }),
  );
  eq((await state()).sourceText, afterEarlyUndo, 'earlier history undo also syncs app state');
  await press(editKeys.redo);
  await sleep(190);
  eq(await sourceValue(), typedFull, 'Ctrl+Y redoes the earlier typing');
  await press(editKeys.redo);
  await sleep(190);
  eq(await sourceValue(), 'first X second alpha tail', 'Ctrl+Y redoes the find replacement as its own native step');

  // Each replaceCurrent is its own undo step; earlier typing remains deeper in history.
  await resetClean();
  await sleep(220);
  await page.locator('.tiptap').click();
  await sleep(70);
  await press('ControlOrMeta+/');
  await sleep(220);
  await sourceEditor.click();
  await page.keyboard.type('one alpha ', { delay: 10 });
  await sleep(720);
  await page.keyboard.type('two alpha three', { delay: 10 });
  await sleep(140);
  const typedTwo = 'one alpha two alpha three';
  eq(await sourceValue(), typedTwo, 'second native typing scenario prepared');
  await press('ControlOrMeta+h');
  await sleep(100);
  await type('alpha');
  await sleep(60);
  await page.locator('#replace-query').fill('Z');
  await page.locator('#replace-query').focus();
  const revBeforeTwo = (await state()).revision;
  await press('Enter');
  await sleep(190);
  eq(await sourceValue(), 'one Z two alpha three', 'first of two consecutive source replacements applied');
  ui = await findUi();
  check(ui.activeId === 'replace-query' && ui.count === '1/1', 'focus/count stay on the bar between consecutive replacements', JSON.stringify(ui));
  await press('Enter');
  await sleep(190);
  eq(await sourceValue(), 'one Z two Z three', 'second consecutive source replacement applied through Enter');
  eq((await state()).revision, revBeforeTwo + 2, 'two replacements dispatch exactly two input events');
  eq((await findUi()).count, '0/0', 'bar count reaches zero after both replacements');
  await press('Escape');
  await sleep(90);
  await press(editKeys.undo);
  await sleep(190);
  eq(await sourceValue(), 'one Z two alpha three', 'Ctrl+Z undoes only the second replacement (each replace-one is its own step)');
  await press(editKeys.undo);
  await sleep(190);
  eq(await sourceValue(), 'one alpha two alpha three', 'second Ctrl+Z undoes only the first replacement');
  await press(editKeys.undo);
  await sleep(190);
  const afterTwoUndo = await sourceValue();
  check(
    afterTwoUndo.length > 0 && afterTwoUndo.length < typedTwo.length && typedTwo.startsWith(afterTwoUndo),
    'third Ctrl+Z reaches earlier native typing history',
    JSON.stringify({ expectedPrefixOf: typedTwo, got: afterTwoUndo }),
  );
  eq((await state()).sourceText, afterTwoUndo, 'app state follows the earlier-history undo too');

  // Replace All = one native edit / one undo step, preserving earlier typing.
  await resetClean();
  await sleep(220);
  await page.locator('.tiptap').click();
  await sleep(70);
  await press('ControlOrMeta+/');
  await sleep(220);
  await sourceEditor.click();
  await page.keyboard.type('red alpha ', { delay: 10 });
  await sleep(720);
  await page.keyboard.type('green alpha blue', { delay: 10 });
  await sleep(140);
  const typedAll = 'red alpha green alpha blue';
  eq(await sourceValue(), typedAll, 'replace-all native typing scenario prepared');
  await press('ControlOrMeta+h');
  await sleep(100);
  await type('alpha');
  await sleep(60);
  await page.locator('#replace-query').fill('X');
  await sleep(40);
  const revBeforeAll = (await state()).revision;
  await page.locator('#find-bar [data-find-action="replace-all"]').click();
  await sleep(230);
  eq(await sourceValue(), 'red X green X blue', 'source Replace All rewrites both matches natively');
  ui = await findUi();
  check(ui.activeId === 'replace-query' && ui.count === '0/0', 'Replace All button keeps focus in the bar and refreshes count', JSON.stringify(ui));
  eq((await state()).revision, revBeforeAll + 1, 'source Replace All dispatches exactly one native input event');
  check((await page.locator('.toast').innerText()).includes('已替换 2 处'), 'native source Replace All still reports its replacement count');
  await press('Escape');
  await sleep(90);
  eq((await findUi()).activeId, 'source-editor', 'Esc returns focus to the textarea after Replace All');
  await press(editKeys.undo);
  await sleep(190);
  eq(await sourceValue(), 'red alpha green alpha blue', 'one Ctrl+Z reverts the whole Replace All edit');
  eq((await state()).sourceText, 'red alpha green alpha blue', 'app state syncs after undoing Replace All');
  await press(editKeys.undo);
  await sleep(190);
  const afterAllUndo = await sourceValue();
  check(
    afterAllUndo.length > 0 && afterAllUndo.length < typedAll.length && typedAll.startsWith(afterAllUndo),
    'another Ctrl+Z still reaches earlier typing before Replace All',
    JSON.stringify({ expectedPrefixOf: typedAll, got: afterAllUndo }),
  );
});
