import { check, createNativeDesktop, editKeys, eq, mockRoot, required, section, url } from './harness.ts';

await section('desktop-preserved-markdown', async () => {
  const mock = await createNativeDesktop();
  const page = mock.page;
  const path = mockRoot + '/preserved.md';
  const original = [
    '---\ntitle: "写作"\ntags: [甲, 乙]\n---\n# 文稿',
    '正文[^甲]，再引[^甲]。见[资料][doc]<!-- 行内注 -->。',
    '[doc]: https://example.org/ "资料"\n[未使用]: ./备用.md',
    '<!-- 待核对\n\n\n保留空行 -->',
    '<details onclick="run()">\n<summary>附录</summary>\n\n折叠内容\n</details>',
    '行内 $x_1$ 和公式',
    '$$\n\\sum_{i=0}^n x_i\n$$',
    '[^甲]: 第一个注释\n    续行',
    '末段',
  ].join('\n\n') + '\n';
  try {
    await page.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    await mock.openFileByDialog(path, original);
    eq((await mock.state()).mode, 'wysiwyg', 'the mixed article opens in rich mode');
    eq(await mock.markdown(), original, 'opening keeps original syntax and whitespace');
    eq(await page.locator('.tiptap [onclick]').count(), 0, 'raw HTML attributes never become executable');
    await page.locator('.tiptap details[data-preserved="details"] summary').focus();
    await page.keyboard.press('Enter');
    check(await page.locator('.tiptap details[data-preserved="details"] > div').isVisible(), 'the disclosure expands');

    const refs = page.locator('.tiptap [data-footnote-ref] a');
    await refs.last().click();
    check(await page.locator('.tiptap [data-footnote] a').evaluate(a => document.activeElement === a), 'footnote opens from its second reference');
    await page.keyboard.press('Enter');
    check(await refs.last().evaluate(a => document.activeElement === a), 'Enter returns to that same reference');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ControlOrMeta+/');
    eq(await page.evaluate(() => {
      const text = window.__lqTest.source;
      return text.value.slice(text.selectionStart, text.selectionEnd);
    }), '[^甲]: 第一个注释\n    续行', 'source selects the whole multiline definition');
    await page.keyboard.press('ControlOrMeta+/');
    eq((await mock.state()).isDirty, false, 'navigation and toggling disclosures never edit the file');

    await page.locator('.tiptap p').last().click();
    await page.keyboard.press(editKeys.lineEnd);
    await page.keyboard.insertText('修订');
    const edited = original.replace('末段', '末段修订');
    const tabId = required((await mock.workspace()).activeTabId, 'edited article');
    check(await mock.waitUntil(() => mock.recovery.get(tabId)?.content === edited), 'recovery retains the protected draft');
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('.modal-footer [data-action="restore"]').click({ timeout: 8000 });
    await mock.waitReady();
    eq(await mock.markdown(), edited, 'draft survives restart');
    eq((await mock.state()).mode, 'wysiwyg', 'the restored article remains editable');
    await page.keyboard.press('ControlOrMeta+s');
    check(await mock.waitUntil(async () => mock.files.get(path) === edited && !(await mock.state()).isDirty),
      'saving the draft writes only the last-paragraph edit');

    await page.reload({ waitUntil: 'networkidle' });
    await mock.waitReady();
    eq(await mock.markdown(), edited, 'reopened article is unchanged');
    await page.locator('.tiptap p').last().click();
    await page.keyboard.press(editKeys.lineEnd);
    await page.keyboard.insertText('。');
    await page.keyboard.press('ControlOrMeta+s');
    check(await mock.waitUntil(() => mock.files.get(path) === edited.replace('修订', '修订。')),
      'the next save preserves the same syntax');

    const samplePath = mockRoot + '/identifiers.md';
    const sample = [
      '<Static>\n| 需求|人|\n|---|---|\n|**<Status>**|data_type|\n|`a  |  b`|END|\n# 表后标题',
      '<Data>\n| 字段 | 值 |\n| --- | --- |\n| <Input> | <字段名> |',
      '  ```ts\n  const msg = "<Static>";\n  ```',
      '正文\n[1] 参考资料\n\n## 中间标题\n\n另见 [2]',
      '示例 `</Static>`，价格 $10 到 $20。', '---\nhttps://example.org', '~~~md\n[样例][ref]\n~~~',
    ].join('\n\n');
    await mock.openFileByDialog(samplePath, sample);
    eq((await mock.state()).mode, 'wysiwyg', 'identifiers, code samples, prices and a rule before a URL open in rich mode');
    eq(await page.locator('.tiptap table strong').textContent(), '<Status>', 'the following table and emphasis are editable');
    eq(await page.locator('.tiptap table').count(), 2, 'a name shared with HTML also leaves the next table editable');
    await page.locator('.tiptap p').first().click();
    await page.keyboard.press(editKeys.lineEnd);
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.insertText('2');
    await page.keyboard.press('ControlOrMeta+/');
    const source = await page.evaluate(() => window.__lqTest.source.value);
    check(source.startsWith('<Static2>') && source.includes('**<Status>**') && source.includes('`</Static>`'),
      'editing inside an identifier preserves its brackets and the other examples');
    await page.keyboard.press('ControlOrMeta+/');
    eq((await mock.state()).mode, 'wysiwyg', 'the edited source returns to rich mode');
    await page.keyboard.press('ControlOrMeta+s');
    check(await mock.waitUntil(() => mock.files.get(samplePath) === source), 'saving writes the edited literal text');
    await page.reload({ waitUntil: 'networkidle' });
    await mock.waitReady();
    eq((await mock.state()).mode, 'wysiwyg', 'the saved sample reopens in rich mode');
    eq(await mock.markdown(), source, 'reopening preserves the complete Markdown');
    check(['<Data>', '<Input>', '<字段名>'].every(value => source.includes(value)),
      'HTML-like and non-ASCII names keep their literal brackets on disk');
    const cells = await page.locator('.tiptap table').last().locator('td').allTextContents();
    eq(cells.join(' '), '<Input> <字段名>', 'the second table reopens with both cell values');
    eq(await page.locator('.tiptap td code').textContent(), 'a  |  b', 'table code retains its pipe and repeated spaces');
    eq(await page.locator('.tiptap h1').textContent(), '表后标题', 'the table stops before the adjacent heading');
    eq(await page.locator('.tiptap pre code.language-ts').textContent(), 'const msg = "<Static>";',
      'an unrelated edit preserves the indented code block on disk');
    eq(await page.locator('.tiptap h2').textContent(), '中间标题', 'literal brackets do not start a display formula');
  } finally {
    await mock.close();
  }
});
