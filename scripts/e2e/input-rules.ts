import path from 'node:path';
import {
  check, clearDoc, editKeys, editableHTML, eq, insert, markdown, page, pasteText, press,
  resetClean, resetFreshWelcome, section, shots, sleep, state, type,
} from './harness.ts';

await section('input-rules', async () => {
  // Headings, inline marks, links, images.
  await resetClean();
  await page.locator('.tiptap').click();
  await type('# ');
  await insert('一级标题');
  await sleep(80);
  check((await page.locator('.tiptap h1').count()) === 1 && (await page.locator('.tiptap h1').textContent()) === '一级标题', '# + space becomes H1');
  await press(editKeys.lineEnd);
  await press('Enter');
  await type('## ');
  await insert('二级标题');
  await sleep(80);
  check((await page.locator('.tiptap h2').textContent()) === '二级标题', '## + space becomes H2');
  await press(editKeys.lineEnd);
  await press('Enter');
  await type('> ');
  await insert('引用文字');
  await sleep(80);
  check((await page.locator('.tiptap blockquote p').textContent()) === '引用文字', '> + space becomes blockquote');
  await page.screenshot({ path: path.join(shots, '40-heading-quote-input.png') });

  // Empty block exit: Enter twice in blockquote should return to paragraph; empty heading Enter should paragraph.
  await press(editKeys.lineEnd);
  await press('Enter');
  await press('Enter');
  await insert('普通段落');
  await sleep(80);
  check(await page.locator('.tiptap > p', { hasText: '普通段落' }).count() === 1, 'Enter on empty blockquote returns to paragraph');
  await press('Enter');
  await type('**粗体**');
  await sleep(80);
  let html = await editableHTML();
  check(html.includes('<strong>粗体</strong>') || (await page.locator('.tiptap strong').count()) > 0, 'inline **bold** input rule fires', html.slice(-400));
  await type(' ');
  await type('*斜体*');
  await sleep(60);
  await type(' ');
  await type('~~删除线~~');
  await sleep(60);
  await type(' ');
  await type('`行内码`');
  await sleep(60);
  await type(' ');
  html = await editableHTML();
  check((await page.locator('.tiptap em').count()) >= 1, 'inline *italic* input rule fires');
  check((await page.locator('.tiptap s').count()) >= 1, 'inline ~~strike~~ input rule fires');
  check((await page.locator('.tiptap code').count()) >= 1, 'inline `code` input rule fires');
  await type('见[GitHub](https://github.com)');
  await sleep(80);
  check((await page.locator('.tiptap a[href="https://github.com"]').count()) === 1, 'typing [text](url) creates a link');
  await type(' ');
  await press('Enter');
  await type('![像素图](data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxNiIgaGVpZ2h0PSIxNiI+PHJlY3Qgd2lkdGg9IjE2IiBoZWlnaHQ9IjE2IiBmaWxsPSIjMDk2OWRhIi8+PC9zdmc+)');
  await sleep(120);
  // Only real images carry src; ProseMirror's caret-separator <img> does not.
  let imgCount = await page.locator('.tiptap img[src]').count();
  if (imgCount === 0) {
    await type(' ');
    await sleep(120);
    imgCount = await page.locator('.tiptap img[src]').count();
  }
  check(imgCount >= 1, 'typing ![alt](url) creates an image');
  await page.screenshot({ path: path.join(shots, '41-inline-inputs.png') });
  const md = await markdown();
  check(md.includes('**粗体**') && md.includes('*斜体*') && md.includes('~~删除线~~') && md.includes('`行内码`'), 'inline inputs serialise to Markdown', md);

  // Lists, task lists and code fences.
  await resetClean();
  await page.locator('.tiptap').click();
  await type('- ');
  await insert('无序项');
  await press('Enter');
  await insert('第二项');
  await sleep(80);
  check((await page.locator('.tiptap ul > li').count()) === 2, '- list input rule + Enter creates two bullet items');

  await resetClean();
  await page.locator('.tiptap').click();
  await type('1. ');
  await insert('有序项');
  await sleep(80);
  check((await page.locator('.tiptap ol > li').count()) === 1, '1. input rule creates ordered list');

  await resetClean();
  await page.locator('.tiptap').click();
  await type('- [ ] ');
  await sleep(120);
  let taskInfo = await page.evaluate(() => ({
    lists: document.querySelectorAll('.tiptap ul[data-type="taskList"]').length,
    checked: Array.from(document.querySelectorAll('.tiptap [data-type="taskList"] li')).map(li => li.getAttribute('data-checked')),
    text: window.__lqTest.api.getMarkdown(),
  }));
  check(taskInfo.lists === 1 && taskInfo.checked.length === 1 && taskInfo.checked[0] === 'false', '- [ ] turns bullet list into unchecked task item', JSON.stringify(taskInfo));
  if (taskInfo.lists === 1) {
    await insert('待办一');
    await press('Enter');
    await insert('待办二');
    await sleep(100);
    taskInfo = await page.evaluate(() => ({
      lists: document.querySelectorAll('.tiptap ul[data-type="taskList"]').length,
      checked: Array.from(document.querySelectorAll('.tiptap [data-type="taskList"] li')).map(li => li.getAttribute('data-checked')),
      text: window.__lqTest.api.getMarkdown(),
    }));
    check(taskInfo.checked.length === 2 && taskInfo.checked.every(v => v === 'false'), 'Enter creates a second unchecked task item', JSON.stringify(taskInfo));
    check(taskInfo.text.includes('- [ ] 待办一') && taskInfo.text.includes('- [ ] 待办二'), 'task list serialises as GFM tasks', taskInfo.text);
  }
  await page.screenshot({ path: path.join(shots, '42-tasklist-input.png') });

  await resetClean();
  await page.locator('.tiptap').click();
  await type('[x] ');
  await sleep(100);
  const directTask = await page.evaluate(() => ({
    lists: document.querySelectorAll('.tiptap ul[data-type="taskList"]').length,
    checked: document.querySelector('.tiptap [data-type="taskList"] li')?.getAttribute('data-checked'),
  }));
  check(directTask.lists === 1 && directTask.checked === 'true', '[x] at line start creates checked task item', JSON.stringify(directTask));
  if (directTask.lists === 1) {
    await insert('已办');
    await sleep(60);
    check((await markdown()).includes('- [x] 已办'), 'direct checked task serialises with [x]');
  }

  await resetClean();
  await page.locator('.tiptap').click();
  await type('[ ] ');
  await sleep(100);
  check((await page.locator('.tiptap ul[data-type="taskList"] li[data-checked="false"]').count()) === 1, '[ ] at line start creates unchecked task item');
  await insert('直接任务');
  await press('Enter');
  await insert('第二个任务');
  await sleep(60);
  await press('Tab');
  await sleep(100);
  const nested = await page.locator('.tiptap ul[data-type="taskList"] ul[data-type="taskList"]').count();
  check(nested === 1, 'Tab nests the second task item under the first', await editableHTML());
  const nestedMd = await markdown();
  check(nestedMd.includes('直接任务') && nestedMd.includes('第二个任务'), 'nested tasks serialise');

  await resetClean();
  await page.locator('.tiptap').click();
  await type('```rust');
  await press('Enter');
  await type('fn main() {');
  await press('Enter');
  await press('Tab');
  await type('let x = 1;');
  await press('Enter');
  await type('}');
  await sleep(150);
  const codeInfo = await page.evaluate(() => ({
    pre: document.querySelectorAll('.tiptap pre').length,
    language: document.querySelector('.tiptap pre code')?.className,
    text: document.querySelector('.tiptap pre code')?.textContent,
    hljs: document.querySelectorAll('.tiptap pre .hljs-keyword').length,
  }));
  check(codeInfo.pre === 1 && /language-rust/.test(codeInfo.language || ''), '```rust + Enter creates Rust code block', JSON.stringify(codeInfo));
  check((codeInfo.text || '').includes('  let x = 1;'), 'Tab inside code block inserts two spaces', JSON.stringify(codeInfo.text));
  check(codeInfo.hljs > 0, 'code highlighting activates while typing', JSON.stringify(codeInfo));
  const codeMd = await markdown();
  check(codeMd.includes('```rust\nfn main() {\n  let x = 1;\n}\n```'), 'typed code block serialises with language and indentation', codeMd);
  await page.screenshot({ path: path.join(shots, '43-code-input.png') });

  // Horizontal rule via markdown shortcut.
  await resetClean();
  await page.locator('.tiptap').click();
  await type('--- ');
  await sleep(120);
  let hrCount = await page.locator('.tiptap hr').count();
  if (hrCount === 0) {
    await press('Backspace');
    await press('Enter');
    await sleep(120);
    hrCount = await page.locator('.tiptap hr').count();
  }
  if (hrCount === 0) {
    // Some input-rule variants trigger on the third dash before the space.
    await clearDoc();
    await type('---');
    await press('Enter');
    await sleep(120);
    hrCount = await page.locator('.tiptap hr').count();
  }
  check(hrCount === 1, 'typing --- + space/Enter creates horizontal rule', await editableHTML());
});

await section('paste-markdown', async () => {
  await resetClean();
  await page.locator('.tiptap').click();
  const blockMd = '# 粘贴标题\n\n- 项目一\n- 项目二\n\n> 引用内容\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n```js\nconst a = 1;\n```\n\n---\n\n结尾段落';
  await pasteText(blockMd);
  const pasted = await page.evaluate(() => ({
    h1: document.querySelector('.tiptap h1')?.textContent,
    li: Array.from(document.querySelectorAll('.tiptap ul:not([data-type]) > li')).map(li => li.textContent),
    quote: document.querySelector('.tiptap blockquote')?.textContent,
    table: document.querySelectorAll('.tiptap table').length,
    cell: document.querySelector('.tiptap table th')?.textContent,
    code: document.querySelector('.tiptap pre code')?.textContent,
    lang: document.querySelector('.tiptap pre code')?.className,
    hr: document.querySelectorAll('.tiptap hr').length,
    paragraphs: Array.from(document.querySelectorAll('.tiptap > p')).map(p => p.textContent),
    rawText: window.__lqTest.element('.tiptap').textContent,
  }));
  check(pasted.h1 === '粘贴标题', 'pasted heading parsed', JSON.stringify(pasted));
  check(JSON.stringify(pasted.li) === JSON.stringify(['项目一', '项目二']), 'pasted bullet list parsed', JSON.stringify(pasted));
  eq(pasted.quote, '引用内容', 'pasted blockquote parsed');
  eq(pasted.table, 1, 'pasted GFM table parsed');
  eq(pasted.cell, 'A', 'pasted table header present');
  check(pasted.lang?.includes('language-js') && pasted.code === 'const a = 1;', 'pasted fenced code keeps language + content', JSON.stringify(pasted));
  eq(pasted.hr, 1, 'pasted horizontal rule parsed');
  check(pasted.paragraphs.includes('结尾段落'), 'trailing paragraph parsed');
  check(!pasted.rawText.includes('# 粘贴标题') && !pasted.rawText.includes('```js'), 'no raw Markdown syntax left in rich text');
  await page.screenshot({ path: path.join(shots, '50-pasted-blocks.png') });

  // Single-line inline paste mid-paragraph stays inline.
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('前面后面');
  await sleep(80);
  await page.evaluate(() => {
    window.__lqTest.editor.chain().focus().setTextSelection(3).run();
  });
  await sleep(60);
  await pasteText('**粗体**');
  const inline = await page.evaluate(() => ({
    paragraphs: document.querySelectorAll('.tiptap > p').length,
    text: document.querySelector('.tiptap > p')?.textContent,
    strong: document.querySelector('.tiptap strong')?.textContent,
    md: window.__lqTest.api.getMarkdown(),
  }));
  check(inline.paragraphs === 1 && inline.text === '前面粗体后面' && inline.strong === '粗体', 'inline Markdown paste stays in the same paragraph', JSON.stringify(inline));
  check(inline.md.includes('前面**粗体**后面'), 'inline paste serialises in place', inline.md);

  // Rich HTML clipboard flavour wins over plain-text Markdown.
  await clearDoc();
  await page.locator('.tiptap').click();
  await pasteText('**不应转换**', '<p><strong>网页</strong> <em>内容</em></p>');
  const htmlPaste = await page.evaluate(() => ({
    text: document.querySelector('.tiptap')?.textContent,
    strong: document.querySelector('.tiptap strong')?.textContent,
    em: document.querySelector('.tiptap em')?.textContent,
    md: window.__lqTest.api.getMarkdown(),
  }));
  check(htmlPaste.strong === '网页' && htmlPaste.em === '内容' && htmlPaste.text !== undefined && !htmlPaste.text.includes('不应转换'), 'rich HTML paste is not swallowed by Markdown conversion', JSON.stringify(htmlPaste));
  // Saving that rich text to Markdown legitimately yields Markdown marks for the HTML that was pasted.
  check(htmlPaste.md.includes('**网页**') && htmlPaste.md.includes('*内容*') && !htmlPaste.md.includes('不应转换'), 'HTML paste is serialized from rich marks, not from plain-text clipboard', htmlPaste.md);

  // Ordinary plain text should not be converted.
  await clearDoc();
  await page.locator('.tiptap').click();
  await pasteText('今天天气很好，适合写一点东西。');
  eq((await page.locator('.tiptap').textContent())?.trim(), '今天天气很好，适合写一点东西。', 'plain prose pastes normally');

  await clearDoc();
  await page.locator('.tiptap').click();
  const uneven = '| 需求|人|\n|---|---|\n|A|B|<Static>|';
  await pasteText(uneven);
  eq((await page.locator('.tiptap > p').allTextContents()).join('\n'), uneven,
    'a paste that would drop the last cell retains all three fields as text');
});

await section('task-marker-in-existing-task', async () => {
  const taskSnapshot = () => page.evaluate(() => ({
    lists: document.querySelectorAll('.tiptap ul[data-type="taskList"]').length,
    items: Array.from(document.querySelectorAll('.tiptap ul[data-type="taskList"] > li')).map(li => ({
      checked: li.getAttribute('data-checked'),
      inputChecked: li.querySelector<HTMLInputElement>(':scope > label input[type="checkbox"]')?.checked,
      text: li.querySelector(':scope > div > p')?.textContent ?? '',
    })),
    md: window.__lqTest.api.getMarkdown(),
  }));

  // Regression: Enter creates a fresh unchecked task item; typing [x] + space
  // at its start must check that item and remove the literal marker.
  await resetClean();
  await page.locator('.tiptap').click();
  await type('[ ] ');
  await sleep(100);
  await insert('待办一');
  await press('Enter');
  await sleep(100);
  let snap = await taskSnapshot();
  check(snap.lists === 1 && snap.items.length === 2 && snap.items[0].checked === 'false' && snap.items[1].checked === 'false', 'Enter creates a second unchecked task item', JSON.stringify(snap));
  await type('[x] ');
  await sleep(160);
  snap = await taskSnapshot();
  check(snap.lists === 1 && snap.items.length === 2, 'marker rule keeps the existing task list structure', JSON.stringify(snap));
  check(snap.items[0]?.checked === 'false' && snap.items[1]?.checked === 'true', 'typing [x] in the new task item checks only that item', JSON.stringify(snap.items));
  check(snap.items[1]?.inputChecked === true && snap.items[0]?.inputChecked === false, 'checkbox DOM state follows the updated task item', JSON.stringify(snap.items));
  check(snap.items[1]?.text === '' && !snap.md.includes('\\[x\\]'), 'typed [x] marker is removed, not left as literal text', JSON.stringify(snap));
  check(snap.md === '- [ ] 待办一\n- [x] \n', 'checked item serialises with [x] before typing its text', JSON.stringify(snap.md));
  await insert('已完成二');
  await sleep(120);
  snap = await taskSnapshot();
  check(snap.items.length === 2 && snap.items[0].text === '待办一' && snap.items[1].text === '已完成二', 'continued typing lands in the same checked item paragraph', JSON.stringify(snap.items));
  check(snap.md === '- [ ] 待办一\n- [x] 已完成二\n', 'two-item Markdown matches the expected GFM exactly', JSON.stringify(snap.md));
  await page.screenshot({ path: path.join(shots, '45-task-marker-enter-checked.png') });

  // Typing [ ] inside an already-checked item must uncheck it and strip the marker.
  await resetClean();
  await page.locator('.tiptap').click();
  await type('[x] ');
  await sleep(140);
  snap = await taskSnapshot();
  check(snap.items.length === 1 && snap.items[0].checked === 'true' && snap.items[0].inputChecked === true, 'setup: [x] at line start creates a checked task item', JSON.stringify(snap));
  await type('[ ] ');
  await sleep(160);
  snap = await taskSnapshot();
  check(snap.items.length === 1 && snap.items[0].checked === 'false' && snap.items[0].inputChecked === false, 'typing [ ] inside the checked item unchecks it', JSON.stringify(snap));
  check(snap.items[0].text === '' && !snap.md.includes('\\[ \\]'), 'uncheck marker is removed from paragraph text', JSON.stringify(snap));
  await insert('改回未完成');
  await sleep(120);
  snap = await taskSnapshot();
  check(snap.items[0].text === '改回未完成' && snap.md === '- [ ] 改回未完成\n', 'unchecked item continues typing and serialises as unchecked', JSON.stringify(snap));
  await page.screenshot({ path: path.join(shots, '46-task-marker-uncheck.png') });

  // Nested ordinary list inside a task item still takes the list-conversion branch first.
  await resetClean();
  await press('ControlOrMeta+/');
  await sleep(100);
  await page.locator('#source-editor').fill('- [x] 父任务\n  - 子项\n');
  await sleep(100);
  await press('ControlOrMeta+/');
  await sleep(220);
  const selectParagraphStart = async (text: string) => {
    const found = await page.evaluate(targetText => {
      const e = window.__lqTest.editor;
      let target: number | null = null;
      e.state.doc.descendants((node, pos) => {
        if (target === null && node.type.name === 'paragraph' && node.textContent === targetText) {
          target = pos + 1;
        }
      });
      if (target === null) return false;
      e.chain().focus().setTextSelection(target).run();
      return true;
    }, text);
    await sleep(80);
    return found;
  };
  let nestedBefore = await page.evaluate(() => ({
    ordinaryInsideTask: document.querySelectorAll('.tiptap ul[data-type="taskList"] > li > div > ul:not([data-type]) > li').length,
  }));
  check(nestedBefore.ordinaryInsideTask === 1, 'setup: nested ordinary list item inside checked task exists', JSON.stringify(nestedBefore));
  check(await selectParagraphStart('子项'), 'setup: placed caret at start of nested ordinary list item');
  await type('[ ] ');
  await sleep(170);
  const nestedBranch = await page.evaluate(() => ({
    outerChecked: document.querySelector('.tiptap ul[data-type="taskList"] > li')?.getAttribute('data-checked'),
    nestedTaskLists: document.querySelectorAll('.tiptap ul[data-type="taskList"] > li > div ul[data-type="taskList"]').length,
    nestedItems: Array.from(document.querySelectorAll('.tiptap ul[data-type="taskList"] > li > div ul[data-type="taskList"] > li')).map(li => ({ checked: li.getAttribute('data-checked'), text: li.querySelector(':scope > div > p')?.textContent })),
    md: window.__lqTest.api.getMarkdown(),
  }));
  check(nestedBranch.outerChecked === 'true' && nestedBranch.nestedTaskLists === 1 && nestedBranch.nestedItems.length === 1 && nestedBranch.nestedItems[0].checked === 'false' && nestedBranch.nestedItems[0].text === '子项', 'ordinary list nested under a task item still converts via the listItem branch without touching the parent', JSON.stringify(nestedBranch));

  // Inside that freshly converted nested task item, [x] / [ ] now toggle only the nested item.
  await type('[x] ');
  await sleep(160);
  const nestedChecked = await page.evaluate(() => ({
    outerChecked: document.querySelector('.tiptap ul[data-type="taskList"] > li')?.getAttribute('data-checked'),
    nested: Array.from(document.querySelectorAll('.tiptap ul[data-type="taskList"] > li > div ul[data-type="taskList"] > li')).map(li => ({ checked: li.getAttribute('data-checked'), text: li.querySelector(':scope > div > p')?.textContent })),
    md: window.__lqTest.api.getMarkdown(),
  }));
  check(nestedChecked.outerChecked === 'true' && nestedChecked.nested[0]?.checked === 'true' && nestedChecked.nested[0]?.text === '子项', 'typing [x] in a nested task item checks only the nested item', JSON.stringify(nestedChecked));
  await type('[ ] ');
  await sleep(160);
  const nestedUnchecked = await page.evaluate(() => ({
    outerChecked: document.querySelector('.tiptap ul[data-type="taskList"] > li')?.getAttribute('data-checked'),
    nested: Array.from(document.querySelectorAll('.tiptap ul[data-type="taskList"] > li > div ul[data-type="taskList"] > li')).map(li => ({ checked: li.getAttribute('data-checked'), text: li.querySelector(':scope > div > p')?.textContent })),
    md: window.__lqTest.api.getMarkdown(),
  }));
  check(nestedUnchecked.outerChecked === 'true' && nestedUnchecked.nested[0]?.checked === 'false' && nestedUnchecked.nested[0]?.text === '子项', 'typing [ ] in a nested task item unchecks only that nested item', JSON.stringify(nestedUnchecked));

  // Existing checked item from an opened Markdown document can also be unchecked in place.
  await resetClean();
  await press('ControlOrMeta+/');
  await sleep(100);
  await page.locator('#source-editor').fill('- [x] 已勾选任务\n- [ ] 未勾选任务\n');
  await sleep(100);
  await press('ControlOrMeta+/');
  await sleep(220);
  check(await selectParagraphStart('已勾选任务'), 'setup: placed caret at start of existing checked task');
  await type('[ ] ');
  await sleep(170);
  const existing = await taskSnapshot();
  check(existing.items.length === 2 && existing.items[0].checked === 'false' && existing.items[1].checked === 'false', 'typing [ ] at the start of an existing checked item unchecks only it', JSON.stringify(existing));
  check(existing.items[0].text === '已勾选任务' && existing.items[1].text === '未勾选任务', 'unchecking an existing checked item preserves text of all items', JSON.stringify(existing.items));
  check(existing.md === '- [ ] 已勾选任务\n- [ ] 未勾选任务\n', 'existing checked item serialises as unchecked after typing [ ]', JSON.stringify(existing.md));
  await page.screenshot({ path: path.join(shots, '47-task-marker-existing-uncheck.png') });
});

await section('task-checkbox', async () => {
  await resetFreshWelcome();
  await sleep(150);
  const third = page.locator('.tiptap [data-type="taskList"] li').nth(2);
  eq(await third.getAttribute('data-checked'), 'false', 'third welcome task initially unchecked');
  await third.locator('input[type="checkbox"]').click();
  await sleep(150);
  eq(await third.getAttribute('data-checked'), 'true', 'clicking checkbox checks task');
  eq((await state()).isDirty, true, 'checking task marks doc dirty');
  check((await markdown()).includes('- [x] 完成今天最想写的那一段'), 'checked task serialises with [x]');
  await third.locator('input[type="checkbox"]').click();
  await sleep(150);
  eq(await third.getAttribute('data-checked'), 'false', 'clicking again unchecks task');
  eq((await state()).isDirty, false, 'returning exactly to baseline clears dirty');
});
