import path from 'node:path';
import { check, createNativeDesktop, eq, mockRoot, nativeDeferred, section, url } from './harness.ts';

await section('document-output', async () => {
  const mock = await createNativeDesktop();
  const printGate = nativeDeferred();
  try {
    const p = mock.page;
    const file = path.join(mockRoot, '草稿.md');
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aZkAAAAASUVORK5CYII=';
    mock.startupFile = file;
    mock.setFile(file, '# 磁盘基线\n');
    mock.setFile('图片/图 1.png', png);
    await p.goto(url, { waitUntil: 'networkidle' });
    await p.waitForFunction(path => window.__lqTest.api.getState().path === path, file);
    const menu = async (id: string) => {
      await p.locator('#menubar-button-' + id.split('.')[0]).click();
      await p.locator('[data-menu-item="' + id + '"]').click();
    };
    await p.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          async write([item]: ClipboardItem[]) {
            const output = document.body.dataset;
            output.clipText = await (await item.getType('text/plain')).text();
            output.clipHtml = await (await item.getType('text/html')).text();
          },
        },
      });
      window.print = () => {
        document.body.dataset.printText = document.querySelector('#print-document')?.textContent ?? '';
      };
      window.__lqTest.editor.commands.setContent('前**富文本**后', { contentType: 'markdown' });
      window.__lqTest.editor.commands.setTextSelection({ from: 2, to: 5 });
    });
    await menu('edit.copyRich');
    await p.waitForFunction(() => document.body.dataset.clipHtml);
    const clip = await p.evaluate(() => ({ ...document.body.dataset }));
    eq(clip.clipText, '富文本', 'rich copy supplies just the current text selection');
    check(clip.clipHtml?.includes('<strong>富文本</strong>'), 'the clipboard HTML keeps marks');

    await p.keyboard.press('ControlOrMeta+/');
    const source = p.locator('#source-editor');
    const draft = [
      '# 新草稿', '**重要**', '![图](图片/图%201.png)', '![外图](https://example.invalid/image.png)',
      '- [x] 已完成', '```js\nconst i = 1;\n```', '| 甲 | 乙 |\n| --- | --- |\n| 左 | 右 |',
    ].join('\n\n');
    await source.fill(draft);
    const before = await mock.state();
    await source.evaluate(el => {
      const field = el as HTMLTextAreaElement;
      const from = field.value.indexOf('**');
      field.setSelectionRange(from, from + 6);
    });
    await menu('edit.copyRich');
    await p.waitForFunction(() => document.body.dataset.clipText === '重要');
    check(await p.evaluate(() => document.body.dataset.clipHtml?.includes('<strong>重要</strong>')),
      'selected Markdown is rendered before copying');

    await menu('file.exportHtml');
    await mock.waitUntil(() => mock.calls.some(c => c.cmd === 'export_html'));
    const html = mock.calls.find(c => c.cmd === 'export_html')?.args;
    eq(html?.name, '草稿', 'HTML save name uses the source stem');
    eq(html?.documentPath, file, 'export tracks the original tab path');
    check(html?.html.includes('<h1 id="新草稿">新草稿</h1>') && html.html.includes(png) && html.html.includes('外图'),
      'single file contains the entire draft, local image and external alt text');
    check(!html?.html.includes('example.invalid') && !html?.html.includes('图片/图') && html?.html.includes('default-src'),
      'HTML is self-contained and carries its own CSP');

    await menu('file.exportPdf');
    await p.locator('#pdf-form').waitFor();
    await p.keyboard.press('Escape');
    await p.locator('#pdf-form').waitFor({ state: 'hidden' });
    check(!mock.calls.some(c => c.cmd === 'print_document'), 'cancelled PDF dialog sends no print command');
    mock.beforeInvoke = async (cmd, _args, _desktop) => {
      if (cmd === 'print_document') await printGate.promise;
    };
    await menu('file.exportPdf');
    const dialog = p.locator('.modal--pdf');
    for (const label of ['A5', '横向', '宽', '暖纸']) {
      await dialog.getByRole('radio', { name: label, exact: true }).check();
    }
    await dialog.getByRole('checkbox', { name: '代码高亮' }).uncheck();
    await dialog.locator('[data-action="submit"]').click();
    await mock.waitUntil(() => mock.calls.some(c => c.cmd === 'print_document'));
    const pdf = mock.calls.find(c => c.cmd === 'print_document')?.args;
    eq(pdf?.name, '草稿', 'PDF uses a named export, not a regular print job');
    eq(pdf?.options.widthMm, 210, 'landscape A5 width');
    eq(pdf?.options.heightMm, 148, 'landscape A5 height');
    eq(pdf?.options.marginMm, 25, 'wide margins');
    const print = p.locator('#print-document');
    check(await print.isHidden() && await print.evaluate(node => node.getBoundingClientRect().height > 0),
      'the first print snapshot has layout without obscuring the editor');
    await p.emulateMedia({ media: 'print' });
    check(await print.isVisible() && await p.locator('#app').isHidden(), 'only the snapshot prints');
    eq(await print.getAttribute('data-theme'), 'paper', 'paper theme applies only to the sheet');
    eq(await print.locator('pre code span').count(), 0, 'code highlighting can be disabled');
    eq(await print.locator('table td').count(), 2, 'the source table is rendered');
    eq(await print.locator('img').getAttribute('src'), png, 'the printed image is embedded');
    const bytes = await p.pdf({ preferCSSPageSize: true, printBackground: true });
    check(bytes.toString('ascii', 0, 5) === '%PDF-', 'the browser prints a PDF');
    await p.emulateMedia({ media: 'screen' });
    printGate.resolve();
    await print.waitFor({ state: 'detached' });
    mock.beforeInvoke = null;
    await p.keyboard.press('ControlOrMeta+p');
    check(await mock.waitUntil(() => mock.calls.some(c => c.cmd === 'print_document' && c.args.name === null)
      || p.evaluate(() => Boolean(document.body.dataset.printText))), 'the print shortcut opens regular printing');
    await print.waitFor({ state: 'detached' });
    const after = await mock.state();
    eq(after.revision, before.revision, 'no document edit during export');
    eq(after.isDirty, true, 'draft stays dirty');
    eq(after.mode, 'source', 'source mode stays active');
    eq(await source.inputValue(), draft, 'raw Markdown stays intact');
    eq(mock.files.get(file), '# 磁盘基线\n', 'export did not save the original');
  } finally {
    printGate.resolve();
    await mock.close();
  }
});
