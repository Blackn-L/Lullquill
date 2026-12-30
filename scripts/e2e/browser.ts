import { chromium, type BrowserContextOptions } from 'playwright-core';
import { fileURLToPath } from 'node:url';

export const shots = process.env.LULLQUILL_SCREENSHOTS || fileURLToPath(new URL('../screenshots/', import.meta.url));
export const url = process.env.LULLQUILL_URL || 'http://127.0.0.1:1420/';
export const contextOptions: BrowserContextOptions = {
  viewport: { width: 1180, height: 800 },
  deviceScaleFactor: 1,
  locale: 'zh-CN',
};

export function launchBrowser(extraArgs: string[] = [], options: { ignoreDefaultArgs?: string[] } = {}) {
  const defaultEdge = process.platform === 'darwin'
    ? '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
    : 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
  return chromium.launch({
    executablePath: process.env.EDGE_PATH || defaultEdge,
    headless: true,
    // Headless Chromium hides native scrollbars by default; the outline
    // scrollbar-resize test opts out so its thumb is painted and hit-testable.
    ignoreDefaultArgs: options.ignoreDefaultArgs,
    args: ['--disable-features=msEdgeSidebarV2', '--force-device-scale-factor=1', ...extraArgs],
  });
}

// Playwright serializes this function into every test page, including reloads.
// Required elements fail at the selector. Optional probes use normal DOM queries.
export function installPageHelpers() {
  window.__lqTest = {
    get api() {
      const api = window.__lullquill;
      if (!api) throw new Error('Lullquill dev bridge is unavailable');
      return api;
    },
    get editor() {
      const editor = this.api.editor;
      if (!editor) throw new Error('Rich editor is unavailable');
      return editor;
    },
    get active() {
      const active = document.activeElement;
      if (!(active instanceof HTMLElement)) throw new Error('No active HTML element');
      return active;
    },
    get source() {
      const source = document.getElementById('source-editor');
      if (!(source instanceof HTMLTextAreaElement)) throw new Error('Missing #source-editor textarea');
      return source;
    },
    element(selector, root = document) {
      const element = root.querySelector(selector);
      if (!(element instanceof HTMLElement)) throw new Error(`Missing HTML element: ${selector}`);
      return element;
    },
    rect(target, precision = 1) {
      const element = typeof target === 'string' ? window.__lqTest.element(target) : target;
      const { left, right, top, bottom, width, height } = element.getBoundingClientRect();
      const round = (value: number) => Number(value.toFixed(precision));
      return {
        l: round(left), r: round(right), t: round(top), b: round(bottom),
        w: round(width), h: round(height),
      };
    },
  };
}
