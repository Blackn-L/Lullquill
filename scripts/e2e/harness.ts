import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from 'playwright-core';
import type { RecoverySnapshot } from '../../src/bridge.ts';
import type { PersistedWorkspace, RecentFile } from '../../src/lib/workspace.ts';
import { contextOptions, installPageHelpers, launchBrowser, shots, url } from './browser.ts';
import { NativeDesktop, installNativeBridge, type NativeRequest } from './native-desktop.ts';

export { shots, url };
export { nativeDeferred, type NativeDesktop } from './native-desktop.ts';
export type WorkspaceState = ReturnType<Window['__lqTest']['api']['getWorkspaceState']>;

export const WORKSPACE_STORAGE_KEYS = ['lullquill.workspace.v1', 'lullquill.recent.v1', 'lullquill.recovery.v1'] as const;
export const isMac = process.platform === 'darwin';
export const isWindows = process.platform === 'win32';
export const mockRoot = isWindows ? 'C:\\mock' : '/mock';
export const editKeys = {
  documentStart: isMac ? 'Meta+ArrowUp' : 'Control+Home',
  documentEnd: isMac ? 'Meta+ArrowDown' : 'Control+End',
  lineStart: isMac ? 'Meta+ArrowLeft' : 'Home',
  lineEnd: isMac ? 'Meta+ArrowRight' : 'End',
  selectAll: 'ControlOrMeta+a',
  undo: 'ControlOrMeta+z',
  redo: isMac ? 'Meta+Shift+z' : 'Control+y',
};

const only = process.argv[2]?.toLowerCase();
const consoleErrors: string[] = [];
const failures: string[] = [];
let passed = 0;

export function captureErrors(target: Page, prefix = '') {
  target.on('console', msg => {
    if (msg.type() === 'error' || msg.type() === 'warning') consoleErrors.push(`[${prefix}${msg.type()}] ${msg.text()}`);
  });
  target.on('pageerror', err => consoleErrors.push(`[${prefix}pageerror] ${err.stack || err.message}`));
}

await mkdir(shots, { recursive: true });
export const browser = await launchBrowser();
export const context = await browser.newContext(contextOptions);
await context.addInitScript(installPageHelpers);
export const page = await context.newPage();
captureErrors(page);

export async function createNativeDesktop(): Promise<NativeDesktop> {
  const nativeContext = await browser.newContext(contextOptions);
  try {
    await nativeContext.addInitScript(installPageHelpers);
    await nativeContext.addInitScript(installNativeBridge);
    const nativePage = await nativeContext.newPage();
    const mock = new NativeDesktop(nativePage);
    await nativePage.exposeFunction('__lqNativeInvoke', (...request: NativeRequest) => mock.nativeInvoke(...request));
    captureErrors(nativePage, 'native ');
    return mock;
  } catch (error) {
    await nativeContext.close();
    throw error;
  }
}

export function check(condition: unknown, label: string, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  ok  ${label}`);
  } else {
    const failure = label + (detail ? ` :: ${detail}` : '');
    failures.push(failure);
    console.log(`FAIL  ${failure}`);
  }
}

export function eq(actual: unknown, expected: unknown, label: string) {
  const equal = Object.is(actual, expected);
  check(equal, label, equal ? '' : `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

export function required<T>(value: T | null | undefined, description: string): T {
  if (value == null) throw new Error(`Missing ${description}`);
  return value;
}

export function tabIdsFor(workspace: WorkspaceState, paths: Record<string, string>) {
  const ids: Record<string, string> = {};
  for (const [key, filePath] of Object.entries(paths)) {
    const tab = workspace.tabs.find(candidate => candidate.path === filePath);
    ids[key] = required(tab, `tab for ${filePath}`).id;
  }
  return ids;
}

export async function section(name: string, fn: () => Promise<void>) {
  if (only && !name.toLowerCase().includes(only)) return;
  console.log(`\n== ${name} ==`);
  try {
    await fn();
  } catch (error) {
    failures.push(`${name} threw: ${error instanceof Error ? error.stack || error.message : String(error)}`);
    console.log(`THREW in ${name}: ${error instanceof Error ? error.message : String(error)}`);
    await page.screenshot({ path: path.join(shots, `failure-${name.replace(/\W+/g, '-')}.png`) }).catch(() => {});
  }
}

export async function writeReport() {
  const filteredErrors = consoleErrors.filter(e => !e.includes('favicon'));
  console.log(`\nSUMMARY passed=${passed} failed=${failures.length}`);
  if (failures.length) console.log('FAILURES:\n' + failures.join('\n'));
  console.log(filteredErrors.length ? `CONSOLE_ERRORS:\n${filteredErrors.join('\n')}` : 'NO_CONSOLE_ERRORS');
  await writeFile(path.join(shots, 'e2e-report.json'), JSON.stringify({ passed, failures, consoleErrors: filteredErrors }, null, 2));
  process.exitCode = failures.length || filteredErrors.length ? 1 : 0;
}

export const sleep = (ms: number) => page.waitForTimeout(ms);
export const state = () => page.evaluate(() => window.__lqTest.api.getState());
export const markdown = () => page.evaluate(() => window.__lqTest.api.getMarkdown());
export const workspaceState = () => page.evaluate(() => window.__lqTest.api.getWorkspaceState());
export const editableHTML = () => page.locator('.tiptap').innerHTML();
export const press = (key: string) => page.keyboard.press(key);
export const type = (text: string) => page.keyboard.type(text);
export const insert = (text: string) => page.keyboard.insertText(text);

export async function resetFreshWelcome() {
  await page.goto(url, { waitUntil: 'networkidle' });
  // The preceding test may have left a source-mode session to restore.
  await page.waitForSelector('.tiptap', { state: 'attached' });
  await page.evaluate(keys => {
    localStorage.removeItem('lullquill.outline.open');
    for (const key of keys) localStorage.removeItem(key);
  }, WORKSPACE_STORAGE_KEYS);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.tiptap');
  await page.waitForFunction(() => window.__lullquill?.getWorkspaceState().ready === true);
  await sleep(80);
}

export async function resetClean() {
  // A single clean empty tab, with no leftover welcome tab.
  await resetFreshWelcome();
  await press('ControlOrMeta+n');
  await sleep(120);
  if (await page.locator('.tab-item').count() > 1) {
    await page.locator('.tab-close').first().click();
    await sleep(120);
  }
}

export function readManifestFor(target: Page): Promise<PersistedWorkspace | null> {
  return target.evaluate(key => {
    try {
      return JSON.parse(localStorage.getItem(key) || 'null');
    } catch {
      return null;
    }
  }, WORKSPACE_STORAGE_KEYS[0]);
}

export function storedRecentFiles(target: Page): Promise<RecentFile[] | null> {
  return target.evaluate(key => JSON.parse(localStorage.getItem(key) || 'null'), WORKSPACE_STORAGE_KEYS[1]);
}

export function recoveryMap(): Promise<Record<string, RecoverySnapshot>> {
  return page.evaluate(key => {
    try {
      return JSON.parse(localStorage.getItem(key) || '{}');
    } catch {
      return {};
    }
  }, WORKSPACE_STORAGE_KEYS[2]);
}

export async function clearDoc() {
  await page.locator('.tiptap').click();
  await press(editKeys.selectAll);
  await press('Backspace');
  await sleep(60);
}

export async function focusEditorEnd() {
  await page.locator('.tiptap').click();
  await press(editKeys.documentEnd);
}

export async function pasteText(text: string, html = '') {
  await page.evaluate(({ text, html }) => {
    const dt = new DataTransfer();
    if (html) dt.setData('text/html', html);
    dt.setData('text/plain', text);
    const event = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
    const target = document.activeElement?.closest('.tiptap') ? document.activeElement : window.__lqTest.element('.tiptap');
    target.dispatchEvent(event);
  }, { text, html });
  await sleep(120);
}

export async function openMenu(label: string) {
  await page.locator('.menubar__button', { hasText: label }).click();
  await sleep(80);
}

export function menuItem(id: string) {
  return page.locator(`.menu-panel [data-menu-item="${id}"]`);
}

export function waitPromptFor(target: Page, title: string) {
  return target.waitForFunction(
    expected => document.querySelector('.modal-title')?.textContent?.trim() === `要保存对“${expected}”的更改吗？`,
    title,
    { timeout: 6000 },
  );
}
