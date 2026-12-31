import { check, createNativeDesktop, eq, nativeDeferred, section, url } from './harness.ts';

// Decode the embedded PNG independently of the document's CSS. A transparent
// bitmap can look white in the editor but turn black in a different viewer.
async function diagramPixels(src: string) {
  const image = new Image();
  image.src = src;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(image, 0, 0);
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  let white = 0;
  let ink = 0;
  let opaque = true;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] !== 255) opaque = false;
    if (data[i] < 180) ink++;
    if (data[i] === 255 && data[i + 1] === 255 && data[i + 2] === 255) white++;
  }
  return {
    opaqueDiagram: opaque && white > 100 && ink > 100 && data[0] === 255,
    whiteOnDark: opaque && data[0] < 60 && white > 10000,
  };
}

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

    const diagram = /src="(data:image\/png;base64,[^"]+)"/.exec(html)?.[1];
    check(diagram && (await page.evaluate(diagramPixels, diagram)).opaqueDiagram, 'exported HTML contains a white, opaque diagram with ink');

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
    const printSrc = await sheet.locator('img[alt="Mermaid 图表"]').first().getAttribute('src');
    check(printSrc && (await page.evaluate(diagramPixels, printSrc)).opaqueDiagram, 'PDF and print receive a white, opaque diagram with ink');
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

await section('technical-nodes-card', async () => {
  const mock = await createNativeDesktop();
  const page = mock.page;
  try {
    await page.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    await page.evaluate(() => {
      window.__lqTest.editor.commands.setContent('~~~mermaid\nflowchart LR\n  A[开始] --> B[结束]\n~~~', {
        contentType: 'markdown',
      });
    });
    await page.locator('#menubar-button-file').click();
    await page.locator('[data-menu-item="file.exportCards"]').click();
    await page.locator('.modal--cards canvas').waitFor();
    await page.locator('#cards-settings').click();
    await page.locator('#cards-theme').selectOption('night');
    const saves = () => mock.calls.filter(call => call.cmd === 'export_card_images');
    for (const ratio of ['3:4', 'long']) {
      await page.locator('#cards-ratio').selectOption(ratio);
      const index = saves().length;
      await page.locator('#cards-save').click();
      await mock.waitUntil(() => saves().length > index);
      const png = 'data:image/png;base64,' + saves()[index].args.images[0];
      const { whiteOnDark } = await page.evaluate(diagramPixels, png);
      check(whiteOnDark, `the ${ratio} night export keeps white paper behind the flowchart`);
    }
  } finally {
    await mock.close();
  }
});
