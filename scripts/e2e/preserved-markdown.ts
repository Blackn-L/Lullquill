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
  } finally {
    await mock.close();
  }
});
