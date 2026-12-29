import path from 'node:path';
import { check, createNativeDesktop, eq, mockRoot, nativeDeferred, section, shots, url } from './harness.ts';

await section('long-document-output', async () => {
  const mock = await createNativeDesktop();
  const printing = nativeDeferred();
  const marked = nativeDeferred();
  try {
    const p = mock.page;
    const file = path.join(mockRoot, '长文.md');
    mock.pendingOpenFiles.push(file);
    mock.setFile(file, '# 基线');
    mock.setFile('broken.png', 'data:image/png;base64,iVBORw0KGgo=');
    await p.goto(url, { waitUntil: 'networkidle' });
    await p.waitForFunction(path => window.__lqTest.api.getState().path === path, file);
    await p.keyboard.press('ControlOrMeta+/');
    const code = Array.from({ length: 125 }, (_, i) => `const n${i} = '中文代码${i}';`).join('\n');
    const rows = Array.from({ length: 90 }, (_, i) => `| ${i} | 资料行${i} |`).join('\n');
    const draft = [
      '# 中文长文', '![示例插图](missing.png) ![残缺图片](broken.png)', '## 小节',
      '```js\n' + code + '\n' + 'x'.repeat(200) + '\n```',
      '## 小节', '| 编号 | 跨页表头 |\n| --- | --- |\n' + rows, '### 结语', '文末。',
    ].join('\n\n');
    await p.locator('#source-editor').fill(draft);
    const menu = async (id: string) => {
      await p.locator('#menubar-button-file').click();
      await p.locator(`[data-menu-item="file.${id}"]`).click();
    };
    await menu('exportHtml');
    await p.locator('.toast').filter({ hasText: /已导出 HTML.*2 张图片.*示例插图/ }).waitFor();
    const html = mock.calls.find(c => c.cmd === 'export_html')?.args.html;
    if (!html) throw new Error('Missing HTML output');
    const reader = await p.context().newPage();
    await reader.setViewportSize({ width: 340, height: 580 });
    await reader.setContent(html);
    eq(await reader.locator('img').count(), 0, 'missing and corrupt images both use fallback text');
    eq(await reader.locator('nav a').count(), 4, 'one entry per heading');
    for (const [index, id] of ['中文长文', '小节', '小节-1', '结语'].entries()) {
      await reader.locator('nav a').nth(index).click();
      eq(await reader.locator(':target').getAttribute('id'), id, 'HTML contents jump to ' + id);
    }
    check(await reader.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow');
    await reader.close();

    await menu('exportPdf');
    const preview = p.locator('.pdf-sheet canvas');
    await preview.waitFor();
    mock.beforeInvoke = async (cmd, _args, _desktop) => {
      if (cmd === 'preview_pdf') await printing.promise;
    };
    const toc = p.getByRole('checkbox', { name: '包含目录' });
    check(!await toc.isChecked(), 'PDF contents are optional without a marker');
    await toc.focus();
    await p.keyboard.press('Space');
    await mock.waitUntil(() => mock.calls.filter(c => c.cmd === 'preview_pdf').length === 2);
    await p.emulateMedia({ media: 'print' });
    const root = p.locator('#print-document');
    eq(await root.locator('nav a').count(), 4, 'keyboard toggles PDF contents');
    const headers = root.locator('thead');
    eq(await headers.first().evaluate(el => getComputedStyle(el).display), 'table-header-group', 'repeating table header');
    if (process.platform !== 'win32') check(await headers.count() > 1, 'WebKit export repeats headers on pre-measured groups');
    eq(await root.locator('tbody tr').count(), 90, 'full table body');
    eq(await root.locator('pre').evaluate(el => getComputedStyle(el).breakInside), 'auto', 'code can flow across pages');
    check((await root.locator('pre code').textContent())?.startsWith(code), 'all code lines are preserved');
    const pdf = await p.pdf({ preferCSSPageSize: true, printBackground: true, path: path.join(shots, 'long-document.pdf') });
    check((pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length ?? 0) >= 4, 'multi-page PDF');
    await p.emulateMedia({ media: null });
    printing.resolve();
    await root.waitFor({ state: 'detached' });
    await preview.waitFor();
    const pages = pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length;
    eq(await p.locator('.pdf-tools [aria-live]').textContent(), '1 / ' + pages, 'preview counts actual PDF pages');
    await p.getByRole('button', { name: '下一页' }).click();
    await preview.waitFor();
    eq(await p.locator('.pdf-tools [aria-live]').textContent(), '2 / ' + pages, 'turning the page draws page two');
    await p.getByRole('button', { name: '实际大小' }).click();
    eq(await p.locator('.pdf-tools [aria-label="实际大小"]').textContent(), '100%', 'inspect at full size');
    await p.locator('.modal--pdf [data-action="submit"]').click();
    await p.locator('.toast').filter({ hasText: /已导出 PDF.*2 张图片.*示例插图/ }).waitFor();
    eq(await p.locator('#source-editor').inputValue(), draft, 'export leaves the source intact');

    await p.locator('#source-editor').fill([
      '# 附录', '[TOC]', '[TOC]', '## 公式', '$x^2$[^1] ![缺图](missing.png)', '[^1]: 注释',
    ].join('\n\n'));
    await menu('exportPdf');
    await p.setViewportSize({ width: 340, height: 560 });
    check(await toc.isChecked(), 'marker enables the PDF contents by default');
    check(await p.locator('.modal--pdf').evaluate(el => el.scrollWidth <= el.clientWidth), 'PDF controls fit a narrow window');
    await preview.waitFor();
    await toc.uncheck();
    await preview.waitFor();
    const reads = mock.calls.filter(c => c.cmd === 'read_export_image').length;
    mock.beforeInvoke = async (cmd, _args, _desktop) => {
      if (cmd === 'preview_pdf') await marked.promise;
    };
    await p.getByRole('checkbox', { name: '包含图片' }).uncheck();
    await root.waitFor({ state: 'attached' });
    check(!(await root.textContent())?.includes('缺图'), 'opting out removes the fallback text and image');
    eq(await root.locator('nav, [data-toc]').count(), 0, 'opting out removes both markers');
    eq(await root.locator('math msup').count(), 1, 'print receives the rendered formula');
    eq(await root.locator('sup a[href="#lq-fn-1"]').count(), 1, 'print preserves the footnote link');
    eq(mock.calls.filter(c => c.cmd === 'read_export_image').length, reads, 'disabled images skip file reads');
    marked.resolve();
    await root.waitFor({ state: 'detached' });
    await preview.waitFor();
    await p.locator('.modal--pdf [data-action="submit"]').click();
  } finally {
    printing.resolve();
    marked.resolve();
    await mock.close();
  }
});
