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
        `正文${image(900, 2400)}继续`, `${image(900, 2400)}\n紧接图注`,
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
      const [portrait, small, wide, inline, line] = [...pane.querySelectorAll('.tiptap img[src]')].map(el => rect(el));
      return {
        portrait, small, wide, inline, line, column: rect('.tiptap'),
        captionFits: rect('.tiptap p').b <= rect(pane).b + 1,
      };
    });
    const initial = await layout();
    check(initial.small.w === 40 && initial.small.h === 20, 'small image keeps intrinsic dimensions');
    check(initial.wide.w <= initial.column.w && Math.abs(initial.wide.w / initial.wide.h - 32 / 9) < 0.01,
      'landscape image fits the writing column proportionally');
    check(initial.inline.h > initial.portrait.h && initial.line.h === initial.portrait.h,
      'text siblings keep inline sizing while a soft break separates a caption');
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
    await page.waitForFunction(() => (document.activeElement?.scrollLeft ?? 0) > 0);
    await scroller.evaluate(el => el.scrollTo(el.scrollWidth, el.scrollHeight));
    const lastPixel = await dialog.locator('canvas').evaluate(async (canvas: HTMLCanvasElement) => {
      await new Promise(requestAnimationFrame);
      const pixel = canvas.getContext('2d')!.getImageData(canvas.width - 1, canvas.height - 1, 1, 1).data;
      return Array.from(pixel).join(',');
    });
    eq(lastPixel, '0,0,255,255', 'scrolling reaches the blue detail at the bottom right of the original');
    await press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    check(await photo.evaluate(el => el.matches('.ProseMirror-selectednode') && document.activeElement === el.closest('.tiptap')),
      'Escape restores the editor focus and image selection');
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
    await press('Enter');
    check(await dialog.isHidden() && (await state()).revision > revision, 'plain Enter still edits the selected image block');
  } finally {
    await page.unroute(resource);
    await page.setViewportSize(viewport);
  }
});
