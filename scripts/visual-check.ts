// Real-browser visual + interaction smoke check against the Vite dev server.
// Run: node scripts/visual-check.ts   (expects Vite on 127.0.0.1:1420)
// Uses the locally installed Microsoft Edge; no browser binary is bundled.
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { contextOptions, launchBrowser, shots as outDir, url } from './e2e/browser.ts';

await mkdir(outDir, { recursive: true });

const mode = process.argv[2] || 'initial';

const browser = await launchBrowser(['--hide-scrollbars=false']);
const context = await browser.newContext(contextOptions);
const page = await context.newPage();
const errors: string[] = [];
page.on('console', msg => {
  if (msg.type() === 'error' || msg.type() === 'warning') errors.push(`[console.${msg.type()}] ${msg.text()}`);
});
page.on('pageerror', err => errors.push(`[pageerror] ${err.message}`));

await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForSelector('.tiptap');
await page.waitForTimeout(350);

if (mode === 'initial') {
  await page.screenshot({ path: path.join(outDir, '01-welcome-1180x800.png') });
  const info = await page.evaluate(() => {
    const mount = document.querySelector('#editor-mount');
    const editable = document.querySelector('.tiptap');
    return {
      mountTag: mount?.tagName,
      mountClass: mount?.className,
      editableTag: editable?.tagName,
      editableClass: editable?.className,
      editableParent: editable?.parentElement?.id,
      html: editable?.innerHTML.slice(0, 2500),
      state: window.__lullquill?.getState(),
      mdHead: window.__lullquill?.getMarkdown().slice(0, 900),
      tableWrapper: !!document.querySelector('.tableWrapper'),
      taskItems: document.querySelectorAll('[data-type="taskItem"]').length,
      hljsSpans: document.querySelectorAll('.hljs-keyword, .hljs-title, .hljs-string, .hljs-comment').length,
      scroll: {
        doc: document.documentElement.scrollWidth,
        win: window.innerWidth,
        paneScrollWidth: document.querySelector('#editor-pane')?.scrollWidth,
        paneClientWidth: document.querySelector('#editor-pane')?.clientWidth,
      },
      rects: {
        titlebar: document.querySelector('#titlebar')?.getBoundingClientRect().toJSON(),
        column: document.querySelector('.editor-column')?.getBoundingClientRect().toJSON(),
        editable: document.querySelector('.tiptap')?.getBoundingClientRect().toJSON(),
        statusbar: document.querySelector('.statusbar')?.getBoundingClientRect().toJSON(),
        h1: document.querySelector('.tiptap h1')?.getBoundingClientRect().toJSON(),
      },
    };
  });
  console.log(JSON.stringify(info, null, 2));

  await page.setViewportSize({ width: 760, height: 640 });
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(outDir, '02-welcome-760x640.png') });
  const narrow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    titlebar: document.querySelector('#titlebar')?.getBoundingClientRect().toJSON(),
    docTitle: document.querySelector('#doc-title')?.getBoundingClientRect().toJSON(),
    winClose: document.querySelector('#win-close')?.getBoundingClientRect().toJSON(),
    menubar: document.querySelector('#menubar')?.getBoundingClientRect().toJSON(),
    pane: document.querySelector('#editor-pane')?.getBoundingClientRect().toJSON(),
  }));
  console.log('NARROW', JSON.stringify(narrow, null, 2));
}

console.log(errors.length ? `ERRORS:\n${errors.join('\n')}` : 'NO_CONSOLE_ERRORS');
await browser.close();
