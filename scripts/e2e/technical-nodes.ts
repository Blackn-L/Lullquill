import { check, createNativeDesktop, eq, nativeDeferred, section, url } from './harness.ts';

await section('technical-nodes', async () => {
  const mock = await createNativeDesktop();
  const page = mock.page;
  const printGate = nativeDeferred();
  try {
    const requests: string[] = [];
    await page.route('https://technical.invalid/**', route => {
      requests.push(route.request().url());
      return route.abort();
    });
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.__lqTest.api.getWorkspaceState().ready);
    await page.setViewportSize({ width: 760, height: 720 });
    const source = [
      '行内 $x_2$',
      '$$\n\\frac{1}{2}\n$$',
      '~~~mermaid\nflowchart LR\n  A[开始] --> B[结束]\n~~~',
      '~~~mermaid\nnot a valid diagram\n~~~',
      '~~~mermaid\nflowchart LR\n  A@{ img: "https://technical.invalid/pixel" }\n~~~',
      '$\\includegraphics{https://technical.invalid/a}$',
    ].join('\n\n');
    await page.evaluate(text => {
      window.__lqTest.editor.commands.setContent(text, { contentType: 'markdown' });
    }, source);
    const inline = page.locator('.tiptap [data-math="inline"]').first();
    const block = page.locator('.tiptap [data-math="block"]');
    await inline.locator('.katex').waitFor();
    await block.locator('.katex-display .katex').waitFor();
    await page.locator('.mermaid-preview canvas').first().waitFor();
    eq(await page.locator('.tiptap pre code.language-mermaid').count(), 3, 'diagram source stays editable');
    const fits = await page.locator('.mermaid-preview canvas').first().evaluate(canvas =>
      canvas.clientWidth > 100 && canvas.clientWidth <= canvas.parentElement!.clientWidth);
    check(fits, 'the preview fits its narrow column');

    const field = page.locator('.math-dialog textarea');
    await inline.click();
    await field.fill('x_3');
    await field.press('Enter');
    await page.locator('[data-latex="x_3"] .katex').waitFor();
    await block.focus();
    await page.keyboard.press('Enter');
    eq(await field.inputValue(), '\\frac{1}{2}', 'keyboard editor receives the original TeX');
    await field.fill('cancelled');
    await field.press('Escape');
    await field.waitFor({ state: 'detached' });
    check(await page.evaluate(() => {
      const text = window.__lqTest.api.getMarkdown();
      return text.includes('$x_3$') && text.includes('$$\n\\frac{1}{2}\n$$');
    }), 'an accepted change persists and Escape keeps the previous formula');

    await page.locator('#menubar-button-file').click();
    await page.locator('[data-menu-item="file.exportHtml"]').click();
    await mock.waitUntil(() => mock.calls.some(call => call.cmd === 'export_html'));
    const html = mock.calls.find(call => call.cmd === 'export_html')?.args.html ?? '';
    check(html.includes('<mfrac>') && html.includes('<msub>') && html.includes('data:image/png;base64,'),
      'offline export contains MathML and a raster diagram');
    check(html.includes('language-mermaid') && !/<(?:svg|script|iframe|object)\b|src="https?:/i.test(html),
      'bad diagrams remain readable and no active SVG or network resource enters the snapshot');

    mock.beforeInvoke = async (cmd, _args, _desktop) => {
      if (cmd === 'preview_pdf') await printGate.promise;
    };
    await page.locator('#menubar-button-file').click();
    await page.locator('[data-menu-item="file.exportPdf"]').click();
    await mock.waitUntil(() => mock.calls.some(call => call.cmd === 'preview_pdf'));
    const sheet = page.locator('#print-document');
    eq(await sheet.locator('math mfrac').count(), 1, 'the printed fraction is typeset');
    check(await sheet.locator('img[alt="Mermaid 图表"]').first().evaluate(node =>
      node instanceof HTMLImageElement && node.complete && node.naturalWidth > 0),
      'the print engine receives a decoded diagram');
    printGate.resolve();
    await sheet.waitFor({ state: 'detached' });
    await page.locator('.pdf-sheet canvas').waitFor();
    await page.locator('.modal--pdf [data-action="submit"]').click();
    await mock.waitUntil(() => mock.calls.some(call => call.cmd === 'print_document'));
    eq(requests.length, 0, 'rendering and exporting untrusted input never fetches an image');
  } finally {
    printGate.resolve();
    await mock.close();
  }
});
