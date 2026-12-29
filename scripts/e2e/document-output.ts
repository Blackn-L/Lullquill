import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { contextOptions, installPageHelpers } from './browser.ts';
import { browser, check, createNativeDesktop, eq, mockRoot, nativeDeferred, section, shots, url } from './harness.ts';

await section('browser-document-output', async () => {
  // A shared context can contain recovery drafts from previous editing checks.
  const p = await browser.newPage(contextOptions);
  try {
    await p.addInitScript(installPageHelpers);
    await p.goto(url, { waitUntil: 'networkidle' });
    await p.evaluate(() => {
      window.print = () => {
        document.body.dataset.printed = document.querySelector('#print-document h1')?.textContent ?? '';
        window.dispatchEvent(new Event('afterprint'));
      };
      const text = '# 未保存的标题\n\n' + '正文段落\n\n'.repeat(120);
      window.__lqTest.editor.commands.setContent(text, { contentType: 'markdown' });
    });
    await p.locator('#menubar-button-file').click();
    await p.locator('[data-menu-item="file.exportPdf"]').click();
    const article = p.locator('.pdf-sheet article');
    eq(await article.locator('h1').textContent(), '未保存的标题', 'browser preview includes live edits');
    await p.getByRole('button', { name: '下一页' }).click();
    await p.getByRole('radio', { name: '暖纸' }).check();
    await p.locator('.pdf-sheet article[data-theme="paper"]').waitFor();
    check((await p.locator('.pdf-tools [aria-live]').textContent())?.startsWith('2 /'), 'live preview keeps the selected page');
    check(!await p.evaluate(() => document.body.dataset.printed), 'preview does not print');
    await p.locator('.modal--pdf [data-action="submit"]').click();
    await p.waitForFunction(() => document.body.dataset.printed === '未保存的标题');
    eq(await p.locator('.pdf-sheet, #print-document').count(), 0, 'preview and print surfaces are cleaned up');
  } finally {
    await p.close();
  }
});

async function checkWindowsPrint(page: Page, format: 'A4' | 'A5'): Promise<number> {
  const bytes = await page.pdf({
    format, landscape: format === 'A5', displayHeaderFooter: true, printBackground: true,
    path: path.join(shots, `windows-print-${format}.pdf`),
  });
  const { getDocument, OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: new Uint8Array(bytes) });
  try {
    const pdf = await task.promise;
    const pages: string[] = [];
    let hasImage = false;
    for (let i = 1; i <= pdf.numPages; i++) {
      const sheet = await pdf.getPage(i);
      const content = await sheet.getTextContent();
      pages.push(content.items.map(item => 'str' in item ? item.str : '').join('').replace(/\s/g, ''));
      if (!hasImage) {
        const ops = await sheet.getOperatorList();
        hasImage = ops.fnArray.includes(OPS.paintImageXObject);
      }
    }
    const text = pages.join('').normalize('NFKC');
    check(pages.length > 1, format + ' regular printing spans multiple pages');
    check(pages[0].includes('LULLQUILL-WIN-PRINT-20261229') && text.includes('LULLQUILL-CODE-BLOCK-END-MARKER'),
      format + ' heading and code');
    check(hasImage, format + ' includes the embedded image');
    check(pages.filter(page => page.includes('TABLE-HEADER')).length > 1, format + ' repeats the table header');
    check(text.includes('表格末行-MARKER-END') && pages.at(-1)?.includes('LULLQUILL-WIN-PRINT-DOCUMENT-END'),
      format + ' reaches the end');
    check(!/打印验收\.md|localhost|127\.0\.0\.1|文件编辑|源码模式/i.test(text),
      format + ' excludes app chrome and WebView headers');
    return pages.length;
  } finally {
    await task.destroy();
  }
}

await section('windows-document-output', async () => {
  const mock = await createNativeDesktop();
  try {
    const p = mock.page;
    await p.addInitScript(() => Object.defineProperty(navigator, 'platform', { value: 'Win32' }));
    const image = await readFile(new URL('../../src-tauri/icons/128x128.png', import.meta.url), 'base64');
    const rows = Array.from({ length: 19 }, (_, i) => `| ${i + 1} | ${'跨页表格正文'.repeat(20)} |`);
    rows.push('| 末行 | 表格末行-MARKER-END |');
    const file = path.join(mockRoot, '打印验收.md');
    mock.pendingOpenFiles.push(file);
    mock.setFile(file, [
      '# LULLQUILL-WIN-PRINT-20261229',
      ...Array.from({ length: 36 }, (_, i) => `第 ${i + 1} 段，打印时应当保留中文与标点。请核对行尾。`),
      `![插图](data:image/png;base64,${image})`,
      '```js\nconst value = "LULLQUILL-CODE-BLOCK-END-MARKER";\n```',
      ['| ID | TABLE-HEADER |', '| --- | --- |', ...rows].join('\n'),
      'LULLQUILL-WIN-PRINT-DOCUMENT-END',
    ].join('\n\n'));
    await p.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    const snapshot = p.locator('#print-document');
    const pageRuleCount = () => p.locator('head style').evaluateAll(styles =>
      styles.filter(style => style.textContent?.includes('@page')).length);
    await p.evaluate(() => {
      window.print = () => { throw new Error('无法启动打印预览'); };
    });
    await p.keyboard.press('Control+p');
    await p.locator('.toast').filter({ hasText: '无法启动打印预览' }).waitFor();
    eq(await snapshot.count(), 0, 'failed print removes the snapshot and allows retry');
    eq(await pageRuleCount(), 0, 'failed print releases page rules');

    await p.evaluate(() => {
      // Model WebView2 signalling afterprint inside print(), before preview or spooling.
      let calls = 0;
      window.print = () => {
        document.body.dataset.printCalls = String(++calls);
        window.dispatchEvent(new Event('beforeprint'));
        window.dispatchEvent(new Event('afterprint'));
      };
    });
    await p.keyboard.down('Control');
    await p.keyboard.down('p');
    await p.waitForFunction(() => document.body.dataset.printCalls === '1');
    await p.keyboard.down('p');
    await p.keyboard.up('p');
    await p.keyboard.up('Control');
    await p.emulateMedia({ media: 'print' });
    check(await snapshot.isVisible() && await p.locator('#app').isHidden(), 'delayed preview shows only the article');
    eq(await snapshot.locator('img').count(), 1, 'the image survives the return from window.print');
    eq(await pageRuleCount(), 1, 'page rules stay active in the preview');
    await p.emulateMedia({ media: null });
    const portrait = await checkWindowsPrint(p, 'A4');
    eq(await p.evaluate(() => document.body.dataset.printCalls), '1', 'holding Ctrl+P cannot replace a pending job');
    await p.locator('#menubar-button-file').click();
    await snapshot.waitFor({ state: 'detached' });
    eq(await pageRuleCount(), 0, 'the first click back in the app releases page rules');

    await p.locator('[data-menu-item="file.print"]').click();
    await p.waitForFunction(() => document.body.dataset.printCalls === '2');
    // Switching to the system dialog may change focus and print media before the final render.
    await p.emulateMedia({ media: 'print' });
    await p.emulateMedia({ media: null });
    await p.evaluate(() => {
      window.dispatchEvent(new Event('blur'));
      window.dispatchEvent(new Event('focus'));
      window.dispatchEvent(new Event('afterprint'));
    });
    const landscape = await checkWindowsPrint(p, 'A5');
    check(landscape > portrait, 'system dialog handoff can repaginate the full document');
    await p.keyboard.press('ArrowDown');
    await snapshot.waitFor({ state: 'detached' });
    eq(await p.locator('html.is-printing').count(), 0, 'returning to the editor releases print mode');
    eq(await pageRuleCount(), 0, 'printing releases page rules');

    // A cancellation with no print events must not block the next export.
    await p.evaluate(() => { window.print = () => { document.body.dataset.cancelled = '1'; }; });
    await p.keyboard.press('Control+p');
    await p.waitForFunction(() => document.body.dataset.cancelled);
    await p.locator('#menubar-button-file').click();
    await p.locator('[data-menu-item="file.exportPdf"]').click();
    await p.locator('.pdf-sheet canvas').waitFor();
    eq(await snapshot.count(), 0, 'PDF export after cancellation releases both print surfaces');
    eq(await pageRuleCount(), 0, 'no stale rules remain after export');
    await p.keyboard.press('Escape');
  } finally {
    await mock.close();
  }
});

await section('document-output', async () => {
  const mock = await createNativeDesktop();
  const printGate = nativeDeferred();
  try {
    const p = mock.page;
    const file = path.join(mockRoot, '草稿.md');
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aZkAAAAASUVORK5CYII=';
    mock.pendingOpenFiles.push(file);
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
        window.dispatchEvent(new Event('afterprint'));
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
    const dialog = p.locator('.modal--pdf');
    const preview = dialog.locator('.pdf-sheet canvas');
    await preview.waitFor({ timeout: 10000 });
    check(await preview.evaluate(node => (node as HTMLCanvasElement).width < (node as HTMLCanvasElement).height),
      'desktop preview draws the generated portrait PDF before saving');
    check((await dialog.locator('.pdf-warning').textContent())?.includes('外图'), 'missing images are disclosed before export');
    await p.keyboard.press('Escape');
    await p.locator('#pdf-form').waitFor({ state: 'hidden' });
    check(!mock.calls.some(c => c.cmd === 'print_document'), 'cancelled PDF dialog sends no print command');
    check(await mock.waitUntil(() => mock.calls.some(c => c.cmd === 'discard_pdf_preview')), 'cancel releases the staged PDF');
    mock.beforeInvoke = async (cmd, _args, _desktop) => {
      if (cmd === 'preview_pdf' && _args.options.marginMm === 25) await printGate.promise;
    };
    await menu('file.exportPdf');
    for (const label of ['A5', '横向', '暖纸']) {
      await dialog.getByRole('radio', { name: label, exact: true }).check();
    }
    await dialog.getByRole('checkbox', { name: '代码高亮' }).uncheck();
    await dialog.getByRole('radio', { name: '宽', exact: true }).check();
    await mock.waitUntil(() => mock.calls.some(c => c.cmd === 'preview_pdf' && c.args.options.marginMm === 25));
    check(await dialog.locator('[data-action="submit"]').isDisabled(), 'stale preview cannot be submitted');
    check(!mock.calls.some(c => c.cmd === 'print_document'), 'a new layout does not open a save dialog');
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
    await p.emulateMedia({ media: null });
    printGate.resolve();
    await print.waitFor({ state: 'detached' });
    await preview.waitFor();
    check(await preview.evaluate(node => (node as HTMLCanvasElement).width > (node as HTMLCanvasElement).height),
      'the new landscape PDF is visible before confirming');
    await dialog.locator('[data-action="submit"]').click();
    await mock.waitUntil(() => mock.calls.some(c => c.cmd === 'print_document'));
    const pdf = mock.calls.find(c => c.cmd === 'print_document')?.args;
    eq(pdf?.name, '草稿', 'PDF uses a named export, not a regular print job');
    eq(pdf?.options.widthMm, 210, 'landscape A5 width');
    eq(pdf?.options.heightMm, 148, 'landscape A5 height');
    eq(pdf?.options.marginMm, 25, 'wide margins');
    eq(pdf?.previewId, mock.calls.findLast(c => c.cmd === 'preview_pdf')?.args.previewId, 'save uses the displayed PDF');
    mock.beforeInvoke = null;
    await p.keyboard.press('ControlOrMeta+p');
    check(await mock.waitUntil(() => mock.calls.some(c => c.cmd === 'print_document' && c.args.name === null)
      || p.evaluate(() => Boolean(document.body.dataset.printText))), 'the print shortcut opens regular printing');
    await p.keyboard.press('Escape');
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
