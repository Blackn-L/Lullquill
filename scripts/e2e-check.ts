// End-to-end browser smoke checks for Lullquill using the local Microsoft Edge.
// Run: node scripts/e2e-check.ts   (expects `npm run dev` on 127.0.0.1:1420)
import { browser, page, sleep, url, writeReport } from './e2e/harness.ts';

try {
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForSelector('.tiptap');
  await sleep(250);

  // Each module runs its sections in order against the shared browser session.
  await import('./e2e/layout.ts');
  await import('./e2e/menus-dialogs.ts');
  await import('./e2e/focus-mode.ts');
  await import('./e2e/typewriter.ts');
  await import('./e2e/mode-switch.ts');
  await import('./e2e/input-rules.ts');
  await import('./e2e/formatting.ts');
  await import('./e2e/shortcuts.ts');
  await import('./e2e/responsive-themes.ts');
  await import('./e2e/workspace.ts');
  await import('./e2e/find-replace.ts');
  await import('./e2e/find-replace-undo.ts');
  await import('./e2e/find-replace-navigation.ts');
  await import('./e2e/find-regex.ts');
  await import('./e2e/image-manager.ts');
  await import('./e2e/image-preview.ts');
  await import('./e2e/desktop-startup.ts');
  await import('./e2e/desktop-save.ts');
  await import('./e2e/find-link-contrast.ts');
  await import('./e2e/desktop-tabs.ts');
  await import('./e2e/tab-history.ts');
  await import('./e2e/preserved-markdown.ts');
  await import('./e2e/writing-workflows.ts');
  await import('./e2e/folder-menu.ts');
  await import('./e2e/document-drop.ts');
  await import('./e2e/document-output.ts');
  await import('./e2e/card-output.ts');
  await import('./e2e/writing-layout.ts');
  await import('./e2e/long-document-output.ts');
  await import('./e2e/technical-nodes.ts');
  await import('./e2e/accessibility.ts');
  await import('./e2e/reflow.ts');
  await import('./e2e/outline-scroll.ts');
  await import('./e2e/outline-actions.ts');
  await import('./e2e/outline-resize.ts');
  await import('./e2e/desktop-editor.ts');
  await import('./e2e/folder-focus.ts');
  await import('./e2e/desktop-close.ts');
  await import('./e2e/desktop-close-source.ts');
  await import('./e2e/desktop-close-drafts.ts');
  await import('./e2e/session-races.ts');
  await import('./e2e/tab-mouse.ts');
  await import('./e2e/welcome-recovery.ts');

  await writeReport();
} finally {
  await browser.close();
}
