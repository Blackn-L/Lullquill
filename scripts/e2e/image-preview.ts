import { applyThemeViaMenu } from './colors.ts';
import { check, eq, markdown, page, press, resetClean, section, state } from './harness.ts';

await section('image-preview', async () => {
  const viewport = { width: 1180, height: 800 };
  await page.setViewportSize(viewport);
  await resetClean();
  const resource = '**/preview-photo.svg';
  let requests = 0;
  await page.route(resource, async route => {
    requests++;
    await route.fulfill({
      contentType: 'image/svg+xml',
      headers: { 'cache-control': 'no-store' },
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="1800" height="3200">
        <rect width="1800" height="3200" fill="orange"/>
        <rect x="1790" y="3190" width="10" height="10" fill="blue"/>
      </svg>`,
    });
  });
  try {
    await page.evaluate(() => {
      function image(width: number, height: number) {
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"/>`;
        return `![图](data:image/svg+xml;base64,${btoa(svg)})`;
      }
      const text = [
        '![竖图](preview-photo.svg)', '图注', image(40, 20), image(3200, 900),
        `正文${image(900, 2400)}继续`, `${image(900, 2400)}\n紧接图注`, `## ${image(900, 2400)}`,
        `[${image(900, 2400)}](https://example.org)`,
      ].join('\n\n');
      window.__lqTest.editor.commands.setContent(text, { contentType: 'markdown' });
    });
    const images = page.locator('.tiptap img[src]');
    const photo = images.first();
    await images.evaluateAll(nodes => Promise.all(nodes.map(node => (node as HTMLImageElement).decode())));
    const before = await markdown();
    const revision = (await state()).revision;
    const dialog = page.getByRole('dialog', { name: /原图/ });
    const scroller = dialog.getByRole('region');
    const layout = () => page.evaluate(() => {
      const { rect, element } = window.__lqTest;
      const pane = element('#editor-pane');
      pane.scrollTop = 0;
      const [portrait, small, wide, inline, line, heading, linked] = [...pane.querySelectorAll('.tiptap img[src]')].map(el => rect(el));
      return {
        portrait, small, wide, inline, line, heading, linked, column: rect('.tiptap'),
        captionFits: rect('.tiptap p').b <= rect(pane).b + 1,
      };
    });
    const initial = await layout();
    check(initial.small.w === 40 && initial.small.h === 20, 'small image keeps intrinsic dimensions');
    check(initial.wide.w <= initial.column.w && Math.abs(initial.wide.w / initial.wide.h - 32 / 9) < 0.01,
      'landscape image fits the writing column proportionally');
    check(initial.inline.h > initial.portrait.h && initial.line.h === initial.portrait.h,
      'text siblings keep inline sizing while a soft break separates a caption');
    const headingImage = await page.evaluate(() => {
      const image = document.querySelector<HTMLImageElement>('.tiptap h2 img[src]');
      return image ? { line: image.dataset.imageLine, align: getComputedStyle(image.closest('h2')!).textAlign } : null;
    });
    // The heading's larger line-height makes its 1lh reserve slightly bigger
    // than a paragraph's, so compare the fitted height with a small tolerance.
    check(headingImage?.line === 'only' && headingImage.align === 'center' &&
      Math.abs(initial.heading.w / initial.heading.h - 900 / 2400) < 0.01 &&
      initial.heading.h <= initial.line.h + 1 && initial.heading.h >= initial.line.h - 16 &&
      Math.abs((initial.heading.l + initial.heading.r) / 2 - (initial.column.l + initial.column.r) / 2) <= 1,
      'a standalone image in a heading is fitted to the pane and centred',
      JSON.stringify({ heading: initial.heading, line: initial.line, column: initial.column, headingImage }));
    const linkedImage = await page.evaluate(() => {
      const image = document.querySelector<HTMLImageElement>('.tiptap p > a > img[src]');
      const paragraph = image?.closest('p');
      return image && paragraph ? { line: image.dataset.imageLine, align: getComputedStyle(paragraph).textAlign } : null;
    });
    check(linkedImage?.line === 'only' && linkedImage.align === 'center' &&
      Math.abs(initial.linked.w / initial.linked.h - 900 / 2400) < 0.01 &&
      initial.linked.h <= initial.line.h + 1 && initial.linked.h >= initial.line.h - 16 &&
      Math.abs((initial.linked.l + initial.linked.r) / 2 - (initial.column.l + initial.column.r) / 2) <= 1,
      'a standalone linked image is fitted to the pane and centred',
      JSON.stringify({ linked: initial.linked, line: initial.line, column: initial.column, linkedImage }));
    await press('ControlOrMeta+f');
    await page.waitForSelector('#find-query');
    const withFind = await layout();
    check(withFind.captionFits && withFind.portrait.h < initial.portrait.h, 'docked find row reduces the height available to the photo');
    await press('Escape');
    await page.setViewportSize({ width: 620, height: 480 });
    for (const theme of ['github-dark', 'paper', 'github-light']) {
      await applyThemeViaMenu(theme);
      const { portrait, column, captionFits } = await layout();
      check(captionFits && portrait.l >= column.l && portrait.r <= column.r &&
        Math.abs(portrait.w / portrait.h - 9 / 16) < 0.01, `${theme} portrait and caption fit the visible pane`);
    }

    await photo.click();
    check(await photo.evaluate(el => el.matches('.ProseMirror-selectednode') &&
      getComputedStyle(el).outlineStyle !== 'none') && await dialog.isHidden(), 'one click selects the image with a visible ring');
    await press('Alt+Enter');
    await scroller.waitFor();
    check(await scroller.evaluate(el => el === document.activeElement &&
      el.scrollWidth === 1800 && el.scrollHeight === 3200), 'keyboard opens a focused original-size viewport');
    await press('ArrowRight');
    // Let the native arrow scroll settle before setting up the wheel anchor.
    await page.waitForFunction(async () => {
      const left = document.activeElement?.scrollLeft;
      await new Promise(requestAnimationFrame);
      return left && left === document.activeElement?.scrollLeft;
    });
    await scroller.evaluate(el => el.scrollTo(el.scrollWidth, el.scrollHeight));
    const lastPixel = await dialog.locator('canvas').evaluate(async (canvas: HTMLCanvasElement) => {
      await new Promise(requestAnimationFrame);
      const pixel = canvas.getContext('2d')!.getImageData(canvas.width - 1, canvas.height - 1, 1, 1).data;
      return Array.from(pixel).join(',');
    });
    eq(lastPixel, '0,0,255,255', 'scrolling reaches the blue detail at the bottom right of the original');
    await dialog.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
    const metrics = () => scroller.evaluate(el => {
      const canvas = el.querySelector('canvas')!;
      const rect = el.getBoundingClientRect();
      return {
        x: rect.left, y: rect.top, left: el.scrollLeft, top: el.scrollTop,
        width: el.scrollWidth, height: el.scrollHeight,
        viewWidth: el.clientWidth, viewHeight: el.clientHeight,
        canvasWidth: canvas.width, canvasHeight: canvas.height,
      };
    });
    await scroller.evaluate(el => el.scrollTo(300, 500));
    const origin = await metrics();
    const x = origin.x + 120;
    const y = origin.y + 90;
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, -120);
    await page.waitForFunction(() => document.querySelector('.image-preview__viewport')!.scrollWidth > 1800);
    const zoomed = await metrics();
    check(Math.abs((zoomed.left + 120) * 1800 / zoomed.width - 420) < 1 &&
      Math.abs((zoomed.top + 90) * 3200 / zoomed.height - 590) < 1,
      'wheel zoom preserves the source pixel under the pointer', JSON.stringify({ origin, zoomed }));
    check(zoomed.canvasWidth === zoomed.viewWidth && zoomed.canvasHeight === zoomed.viewHeight,
      'zoom allocates only the visible canvas');
    await page.mouse.down();
    await page.mouse.move(x - 60, y - 40);
    await page.mouse.up();
    await page.mouse.move(x, y);
    const panned = await metrics();
    check(panned.left === zoomed.left + 60 && panned.top === zoomed.top + 40,
      'drag pans both axes and release stops panning', JSON.stringify({ zoomed, panned }));
    check(await scroller.evaluate(el => {
      const width = el.scrollWidth;
      return [{ isComposing: true }, { keyCode: 229 }].every(ime =>
        el.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', bubbles: true, cancelable: true, ...ime })) &&
        el.scrollWidth === width);
    }), 'IME key events leave preview zoom and keyboard handling alone');
    await press('0');
    eq((await metrics()).width, 1800, '0 restores original size');
    await press('=');
    check((await metrics()).width > 1800, 'keyboard zooms in');
    await press('-');
    eq((await metrics()).width, 1800, 'keyboard zooms out');
    await press('f');
    const fitted = await metrics();
    check(fitted.width === fitted.viewWidth && fitted.height === fitted.viewHeight &&
      fitted.canvasHeight === fitted.viewHeight && Math.abs(fitted.canvasWidth / fitted.canvasHeight - 9 / 16) < 0.01,
      'fit shows the entire image at its original aspect ratio');
    await page.setViewportSize({ width: 320, height: 400 });
    await page.waitForFunction(() => {
      const el = document.querySelector('.image-preview__viewport')!;
      return el.querySelector('canvas')!.height === el.clientHeight;
    });
    check(await dialog.evaluate(el => el.scrollWidth === el.clientWidth &&
      el.querySelector('.image-preview__header')!.scrollWidth <= el.clientWidth),
      'narrow preview keeps the controls within the dialog');
    await press('Shift+Tab');
    const fitButton = dialog.getByRole('button', { name: '适应窗口' });
    check(await fitButton.evaluate(el => el === document.activeElement && el.matches(':focus-visible')),
      'keyboard reaches the fit control with visible focus');
    await dialog.getByRole('button', { name: /恢复 100%/ }).click();
    eq((await metrics()).height, 3200, 'percentage button returns to 100%');
    await fitButton.click();
    const narrow = await metrics();
    check(narrow.canvasHeight === narrow.viewHeight && narrow.canvasHeight < fitted.canvasHeight,
      'fit control uses the resized viewport');
    await press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.setViewportSize({ width: 620, height: 480 });
    check(await photo.evaluate(el => el.matches('.ProseMirror-selectednode') && document.activeElement === el.closest('.tiptap')),
      'Escape restores the editor focus and image selection');
    await images.nth(1).dblclick();
    await scroller.waitFor();
    const small = await metrics();
    check(small.canvasWidth === 40 && small.canvasHeight === 20, 'a new preview starts at 100% even for a small image');
    await dialog.getByRole('button', { name: '放大' }).click();
    eq((await metrics()).canvasWidth, 50, 'zoom controls work on an image smaller than the viewport');
    await dialog.getByRole('button', { name: '缩小' }).click();
    eq((await metrics()).canvasWidth, 40, 'zooming out restores the small image');
    await press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    const normal = await layout();
    await press('ControlOrMeta+Shift+f');
    const focus = await layout();
    check(focus.captionFits && focus.portrait.h > normal.portrait.h, 'focus mode gives the photo more room and preserves the caption');
    await photo.dblclick();
    await dialog.waitFor();
    await press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    check(await page.getByRole('button', { name: '退出专注写作' }).isVisible(), 'preview consumes Escape before focus mode');
    await press('Escape');
    eq(requests, 1, 'preview reuses the decoded image even with no-store');
    eq(await markdown(), before, 'preview preserves Markdown');
    eq((await state()).revision, revision, 'preview creates no edit');

    // Exiting source recreates the editor. Its lazy image may still be loading
    // when the new editable surface becomes visible.
    await photo.click();
    await press('ControlOrMeta+/');
    await page.locator('#source-editor').waitFor();
    eq(await page.evaluate(() => {
      const textarea = window.__lqTest.source;
      return textarea.value.slice(textarea.selectionStart, textarea.selectionEnd);
    }), '![竖图](preview-photo.svg)', 'the selected image maps to its full Markdown syntax');
    await press('ControlOrMeta+/');
    await page.locator('.tiptap').waitFor();
    check(await photo.evaluate(el => el.matches('.ProseMirror-selectednode')), 'the same image is selected on return');
    await photo.scrollIntoViewIfNeeded();
    await photo.evaluate((image: HTMLImageElement) => image.decode());
    const afterMount = await layout();
    check(afterMount.captionFits && afterMount.portrait.h === normal.portrait.h,
      'source round trip refits the newly loaded image');
    const editorLoads = requests;
    await photo.dblclick();
    await dialog.getByRole('button', { name: '关闭原图' }).click();
    await dialog.waitFor({ state: 'hidden' });
    eq(requests, editorLoads, 'double-click after remount uses the new editor image without reloading');
    await photo.click();
    const imageCount = await images.count();
    await press('Enter');
    const afterEnter = await page.evaluate(() => {
      const editor = window.__lqTest.editor;
      const { doc, selection } = editor.state;
      const first = doc.child(0);
      const second = doc.child(1);
      return {
        firstType: first.type.name,
        firstChildren: Array.from({ length: first.childCount }, (_, i) => first.child(i).type.name),
        secondType: second.type.name,
        secondEmpty: second.content.size === 0,
        selectionParent: selection.$from.parent.type.name,
        selectionText: selection.$from.parent.textContent,
        selectionOffset: selection.$from.parentOffset,
        selectionEmpty: selection.empty,
        markdown: window.__lqTest.api.getMarkdown(),
      };
    });
    check(await dialog.isHidden() && afterEnter.firstType === 'paragraph' &&
      JSON.stringify(afterEnter.firstChildren) === JSON.stringify(['image']) &&
      afterEnter.secondType === 'paragraph' && afterEnter.secondEmpty &&
      afterEnter.selectionEmpty && afterEnter.selectionParent === 'paragraph' &&
      afterEnter.selectionText === '' && afterEnter.selectionOffset === 0,
      'plain Enter keeps the image and opens a new paragraph below for the caret', JSON.stringify(afterEnter));
    eq(await images.count(), imageCount, 'plain Enter keeps every image on the page');
    eq(afterEnter.markdown, before, 'plain Enter preserves the normalized Markdown and the image syntax');

    const breakState = () => page.evaluate(() => {
      const editor = window.__lqTest.editor;
      const { doc, selection } = editor.state;
      const first = doc.child(0);
      return {
        firstType: first.type.name,
        firstChildren: Array.from({ length: first.childCount }, (_, i) => first.child(i).type.name),
        selectionEmpty: selection.empty,
        selectionParent: selection.$from.parent.type.name,
        markdown: window.__lqTest.api.getMarkdown(),
      };
    });
    const expectedBreakMarkdown = before.replace('![竖图](preview-photo.svg)\n', '![竖图](preview-photo.svg)<br>\n');
    for (const [label, shortcut] of [['Shift+Enter', 'Shift+Enter'], ['Mod-Enter', 'ControlOrMeta+Enter']]) {
      await press('ControlOrMeta+z');
      await photo.click();
      await press(shortcut);
      const state = await breakState();
      check(JSON.stringify(state.firstChildren) === JSON.stringify(['image', 'hardBreak']) &&
        state.selectionEmpty && state.selectionParent === 'paragraph',
        `${label} on a selected image inserts a hard break after it and keeps the image`, JSON.stringify(state));
      eq(await images.count(), imageCount, `${label} keeps every image on the page`);
      eq(state.markdown, expectedBreakMarkdown, `${label} keeps the image syntax followed by a Markdown hard break`);
    }

    // A standalone linked image is centred while it is a lone-image wrapper.
    // Typing inside the link after the image turns <a><img></a> into
    // <a><img>文字</a>, which is ordinary inline content: the stale line marker
    // must be removed while editing and stay absent after reopening.
    await page.setViewportSize(viewport);
    await page.evaluate(() => {
      function image(width: number, height: number) {
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"/>`;
        return `![图](data:image/svg+xml;base64,${btoa(svg)})`;
      }
      window.__lqTest.editor.commands.setContent(`[${image(900, 2400)}](https://example.org)`, { contentType: 'markdown' });
    });
    await page.waitForFunction(() => {
      const linked = document.querySelector<HTMLImageElement>('.tiptap p img[src]');
      return linked?.complete && linked.naturalWidth > 0 && linked.dataset.imageLine === 'only';
    }, undefined, { timeout: 5000 });
    const linkedLineState = () => page.evaluate(() => {
      const linked = document.querySelector<HTMLImageElement>('.tiptap p img[src]');
      const anchor = linked?.closest('a');
      const paragraph = linked?.closest('p');
      return linked && anchor && paragraph ? {
        line: linked.getAttribute('data-image-line'),
        align: getComputedStyle(paragraph).textAlign,
        anchorText: anchor.textContent,
        anchorHasImage: Boolean(anchor.querySelector('img[src]')),
        imageCount: document.querySelectorAll('.tiptap img[src]').length,
      } : null;
    });
    const linkedBefore = await linkedLineState();
    check(linkedBefore?.line === 'only' && linkedBefore.align === 'center' && linkedBefore.anchorText === '',
      'a standalone linked image starts as a centred lone-image line', JSON.stringify(linkedBefore));
    const typedAfterImage = await page.evaluate(() => {
      const editor = window.__lqTest.editor;
      let position = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'image') position = pos;
      });
      if (position < 0) throw new Error('linked image is missing');
      editor.chain().focus().setTextSelection(position + 1).run();
      return editor.state.selection.$from.marks().map((mark: { type: { name: string } }) => mark.type.name);
    });
    check(typedAfterImage.includes('link'), 'the caret after the linked image keeps the link mark before typing', JSON.stringify(typedAfterImage));
    await page.keyboard.type('文字');
    await page.waitForFunction(() => {
      const linked = document.querySelector('.tiptap p img[src]');
      return linked?.closest('a')?.textContent === '文字' && !linked.hasAttribute('data-image-line');
    }, undefined, { timeout: 5000 });
    await page.evaluate(() => new Promise(requestAnimationFrame));
    const linkedAfterTyping = await linkedLineState();
    check(linkedAfterTyping?.line === null && linkedAfterTyping.align !== 'center' &&
      linkedAfterTyping.anchorText === '文字' && linkedAfterTyping.anchorHasImage && linkedAfterTyping.imageCount === 1,
      'typing text inside a linked image wrapper removes the stale line marker and centring', JSON.stringify(linkedAfterTyping));
    const linkedTypedMarkdown = await markdown();
    check(/\]\(https:\/\/example\.org\)(?:文字|\[文字\]\(https:\/\/example\.org\))$/.test(linkedTypedMarkdown.trimEnd()),
      'typing after the linked image keeps the image link and puts the text in the link', linkedTypedMarkdown);

    await press('ControlOrMeta+/');
    await page.locator('#source-editor').waitFor();
    await press('ControlOrMeta+/');
    await page.locator('.tiptap').waitFor();
    await page.waitForFunction(() => {
      const linked = document.querySelector<HTMLImageElement>('.tiptap p img[src]');
      return linked?.complete && linked.naturalWidth > 0;
    }, undefined, { timeout: 5000 });
    await page.evaluate(() => new Promise(requestAnimationFrame));
    const linkedReopened = await linkedLineState();
    check(linkedReopened?.line === null && linkedReopened.anchorText === '文字' &&
      linkedReopened.anchorHasImage && linkedReopened.imageCount === 1 &&
      JSON.stringify(linkedReopened) === JSON.stringify(linkedAfterTyping),
      'reopening a linked image with text keeps the same inline layout without a line marker',
      JSON.stringify({ typed: linkedAfterTyping, reopened: linkedReopened }));
    eq(await markdown(), linkedTypedMarkdown, 'reopening keeps the linked image text and Markdown unchanged');
  } finally {
    await page.unroute(resource);
    await page.setViewportSize(viewport);
  }
});
