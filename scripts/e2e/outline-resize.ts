import type { Browser, Page } from 'playwright-core';
import { contextOptions, installPageHelpers, launchBrowser } from './browser.ts';
import { browser, captureErrors, check, eq, section, url } from './harness.ts';

interface OutlineProbeState {
  ready: boolean;
  resizerReady: boolean;
  outerW: number;
  outerRight: number;
  outerTop: number;
  outerHeight: number;
  innerW: number;
  innerShift: number;
  paneX: number;
  paneW: number;
  columnX: number;
  columnW: number;
  workspaceW: number;
  viewportW: number;
  inline: string;
  now: string | null;
  min: string | null;
  max: string | null;
  display: string;
  cursor: string;
  touchAction: string;
  resizerLeft: number;
  resizerRight: number;
  resizerTop: number;
  resizerBottom: number;
  resizerWidth: number;
  resizerHeight: number;
  shellClass: string;
  outlineClass: string;
  ariaHidden: string | null;
  inert: boolean;
  isOpen: boolean;
  isClosing: boolean;
  overlay: boolean;
  focusMode: boolean;
  resizing: boolean;
  activeIsResizer: boolean;
  navLeft: number;
  navRight: number;
  navTop: number;
  navBottom: number;
  navWidth: number;
  navHeight: number;
  navScrollTop: number;
  navClientHeight: number;
  navScrollHeight: number;
  navMarginRight: string;
}

// Serialized into every dedicated page (and across reloads) by addInitScript.
function installOutlineProbe() {
  (window as unknown as { __lqOutlineProbe: () => Record<string, unknown> }).__lqOutlineProbe = () => {
    const outer = document.getElementById('outline');
    const inner = outer?.querySelector('.outline__inner');
    const resizer = outer?.querySelector('.outline__resizer');
    if (!outer || !(inner instanceof HTMLElement) || !(resizer instanceof HTMLElement)) {
      return { ready: false, resizerReady: false };
    }
    const pane = document.getElementById('editor-pane');
    const column = document.querySelector('.editor-column');
    const workspace = document.querySelector('.workspace');
    const shell = document.getElementById('app-shell');
    const nav = document.getElementById('outline-nav');
    const ob = outer.getBoundingClientRect();
    const ib = inner.getBoundingClientRect();
    const pb = pane?.getBoundingClientRect();
    const cb = column?.getBoundingClientRect();
    const rb = resizer.getBoundingClientRect();
    const nb = nav?.getBoundingClientRect();
    const rs = getComputedStyle(resizer);
    const ns = nav ? getComputedStyle(nav) : null;
    let innerShift = 0;
    const transform = getComputedStyle(inner).transform;
    if (transform && transform !== 'none') innerShift = new DOMMatrixReadOnly(transform).m41;
    return {
      ready: window.__lullquill?.getWorkspaceState().ready === true,
      resizerReady: true,
      outerW: ob.width,
      outerRight: ob.right,
      outerTop: ob.top,
      outerHeight: ob.height,
      innerW: ib.width,
      innerShift,
      paneX: pb?.left ?? -1,
      paneW: pb?.width ?? -1,
      columnX: cb?.left ?? -1,
      columnW: cb?.width ?? -1,
      workspaceW: workspace ? (workspace as HTMLElement).clientWidth : -1,
      viewportW: window.innerWidth,
      inline: outer.style.getPropertyValue('--lq-outline-w'),
      now: resizer.getAttribute('aria-valuenow'),
      min: resizer.getAttribute('aria-valuemin'),
      max: resizer.getAttribute('aria-valuemax'),
      display: rs.display,
      cursor: rs.cursor,
      touchAction: rs.touchAction,
      resizerLeft: rb.left,
      resizerRight: rb.right,
      resizerTop: rb.top,
      resizerBottom: rb.bottom,
      resizerWidth: rb.width,
      resizerHeight: rb.height,
      shellClass: shell?.className ?? '',
      outlineClass: outer.className,
      ariaHidden: outer.getAttribute('aria-hidden'),
      inert: outer.hasAttribute('inert'),
      isOpen: outer.classList.contains('is-open'),
      isClosing: outer.classList.contains('is-closing'),
      overlay: window.matchMedia('(max-width: 700px)').matches,
      focusMode: shell?.classList.contains('is-focus-mode') ?? false,
      resizing: shell?.classList.contains('is-outline-resizing') ?? false,
      activeIsResizer: document.activeElement === resizer,
      navLeft: nb?.left ?? -1,
      navRight: nb?.right ?? -1,
      navTop: nb?.top ?? -1,
      navBottom: nb?.bottom ?? -1,
      navWidth: nb?.width ?? -1,
      navHeight: nb?.height ?? -1,
      navScrollTop: nav instanceof HTMLElement ? nav.scrollTop : -1,
      navClientHeight: nav instanceof HTMLElement ? nav.clientHeight : -1,
      navScrollHeight: nav instanceof HTMLElement ? nav.scrollHeight : -1,
      navMarginRight: ns?.marginRight ?? '',
    };
  };
}

async function withDedicatedPage(fn: (page: Page) => Promise<void>, targetBrowser: Browser = browser): Promise<void> {
  const context = await targetBrowser.newContext(contextOptions);
  try {
    await context.addInitScript(installPageHelpers);
    await context.addInitScript(installOutlineProbe);
    const dedicatedPage = await context.newPage();
    captureErrors(dedicatedPage, 'outline-resize ');
    await dedicatedPage.goto(url, { waitUntil: 'networkidle' });
    await dedicatedPage.waitForSelector('.tiptap');
    await waitState(dedicatedPage, { ready: true, resizerReady: true, resizing: false, viewportW: 1180 });
    await fn(dedicatedPage);
  } finally {
    await context.close();
  }
}

function readState(resizePage: Page): Promise<OutlineProbeState> {
  return resizePage.evaluate(() => {
    const probe = (window as unknown as { __lqOutlineProbe: () => OutlineProbeState }).__lqOutlineProbe;
    return probe();
  });
}

async function waitState(resizePage: Page, expected: Record<string, string | number | boolean>, timeout = 6000): Promise<void> {
  await resizePage.waitForFunction((exp: Record<string, string | number | boolean>) => {
    const probe = (window as unknown as { __lqOutlineProbe?: () => Record<string, unknown> }).__lqOutlineProbe;
    if (!probe) return false;
    const actual = probe();
    return Object.entries(exp).every(([key, value]) => actual[key] === value);
  }, expected, { timeout });
}

async function handleCenter(resizePage: Page): Promise<{ x: number; y: number }> {
  const box = await resizePage.locator('.outline__resizer').boundingBox();
  if (!box) throw new Error('outline resizer has no bounding box');
  return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
}

const styleProbe = (resizePage: Page) => resizePage.evaluate(() => {
  const paragraph = document.querySelector('.tiptap p');
  const shell = document.getElementById('app-shell');
  const outline = document.getElementById('outline');
  if (!(paragraph instanceof HTMLElement) || !shell || !outline) throw new Error('missing style probe elements');
  const userSelect = (el: Element) => getComputedStyle(el).userSelect || getComputedStyle(el).getPropertyValue('user-select');
  return {
    paragraphCursor: getComputedStyle(paragraph).cursor,
    paragraphUserSelect: userSelect(paragraph),
    outlineCursor: getComputedStyle(outline).cursor,
    outlineUserSelect: userSelect(outline),
    shellUserSelect: userSelect(shell),
    selectedText: window.getSelection()?.toString() ?? '',
  };
});

const canFocusResizer = (resizePage: Page) => resizePage.evaluate(() => {
  const outer = document.getElementById('outline');
  const resizer = outer?.querySelector('.outline__resizer');
  if (!(resizer instanceof HTMLElement)) return false;
  resizer.focus();
  return document.activeElement === resizer;
});

const snapshotStorage = (resizePage: Page) => resizePage.evaluate(() => {
  const dump = (storage: Storage) => Array.from({ length: storage.length }, (_, index) => {
    const key = storage.key(index) ?? '';
    return [key, storage.getItem(key)] as const;
  }).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return JSON.stringify({ local: dump(localStorage), session: dump(sessionStorage) });
});

async function expectStorageUnchanged(resizePage: Page, baseline: string, label: string): Promise<void> {
  const current = await snapshotStorage(resizePage);
  check(current === baseline, label, current === baseline ? '' : `storage changed: before=${baseline} after=${current}`);
}

async function waitForRecoveryText(resizePage: Page, needle: string): Promise<void> {
  await resizePage.waitForFunction((text: string) => {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key && (localStorage.getItem(key) ?? '').includes(text)) return true;
    }
    return false;
  }, needle, { timeout: 8000 });
}

// ---------------------------------------------------------------------------
// Core docked behaviour: defaults, drag, limits, reset, keyboard, session,
// reload, storage snapshots and overlay bounds.
// ---------------------------------------------------------------------------
await section('outline-resize-core', async () => {
  await withDedicatedPage(async resizePage => {
    await resizePage.setViewportSize({ width: 1180, height: 800 });
    await waitState(resizePage, { viewportW: 1180, workspaceW: 1180 });

    // Closed by default: the separator is hidden and cannot take focus.
    const closedFresh = await readState(resizePage);
    eq(closedFresh.workspaceW, 1180, 'workspace measures 1180px at the 1180 viewport');
    eq(closedFresh.display, 'none', 'closed outline hides the resizer (display: none)');
    check(!(await resizePage.locator('.outline__resizer').isVisible()), 'closed outline resizer is not visible');
    check(!(await canFocusResizer(resizePage)), 'closed outline resizer cannot receive focus');

    // 1. Default width 268 at the 1180 viewport, docked+open chrome.
    await resizePage.locator('#outline-toggle').click();
    await waitState(resizePage, {
      isOpen: true, isClosing: false, innerShift: 0, outerW: 268, innerW: 268, inline: '', now: '268',
      ariaHidden: 'false', inert: false, display: 'block', viewportW: 1180, workspaceW: 1180, resizing: false,
    });
    const initial = await readState(resizePage);
    eq(initial.outerW, 268, 'default outline width is 268px at 1180');
    eq(initial.innerW, 268, 'default .outline__inner width is 268px at 1180');
    eq(initial.paneX, 268, 'editor pane starts right after the 268px outline');
    eq(initial.paneW, 912, 'editor pane takes the remaining 912px');
    eq(initial.inline, '', 'default width comes from CSS, not an inline custom property');
    check(initial.outlineClass.split(/\s+/).includes('is-open'), 'outline is open', initial.outlineClass);
    eq(initial.display, 'block', 'open docked outline shows the resizer');
    eq(initial.navMarginRight, '10px', '1180px docked outline reserves the 10px scrollbar gutter');
    eq(initial.cursor, 'col-resize', 'resizer uses the col-resize cursor');
    eq(initial.touchAction, 'none', 'resizer disables touch gestures with touch-action: none');
    eq(initial.resizerWidth, 8, 'resizer hit area is 8px wide');
    check(Math.abs(initial.resizerHeight - initial.outerHeight) < 0.5 && Math.abs(initial.resizerTop - initial.outerTop) < 0.5, 'resizer spans the full outline height', JSON.stringify({ top: initial.resizerTop, bottom: initial.resizerBottom, outerTop: initial.outerTop, outerHeight: initial.outerHeight, resizerHeight: initial.resizerHeight }));
    check(Math.abs(initial.resizerRight - (initial.outerRight - 1)) < 0.5 && Math.abs(initial.resizerLeft - (initial.outerW - 9)) < 0.5, 'resizer is pinned inside the outline right edge', JSON.stringify({ left: initial.resizerLeft, right: initial.resizerRight, outerRight: initial.outerRight }));
    const attrs = await resizePage.evaluate(() => {
      const resizer = document.querySelector('#outline .outline__resizer');
      if (!(resizer instanceof HTMLElement)) throw new Error('missing resizer');
      return {
        role: resizer.getAttribute('role'),
        orientation: resizer.getAttribute('aria-orientation'),
        label: resizer.getAttribute('aria-label'),
        tabindex: resizer.getAttribute('tabindex'),
        min: resizer.getAttribute('aria-valuemin'),
        max: resizer.getAttribute('aria-valuemax'),
        now: resizer.getAttribute('aria-valuenow'),
      };
    });
    eq(attrs.role, 'separator', 'resizer has role=separator');
    eq(attrs.orientation, 'vertical', 'resizer is a vertical separator');
    eq(attrs.label, '调整大纲宽度', 'resizer exposes the Chinese accessible label');
    eq(attrs.tabindex, '0', 'resizer is keyboard focusable');
    eq([attrs.min, attrs.max, attrs.now].join(','), '180,560,268', 'resizer ARIA range mirrors the default width');

    const storageBaseline = await snapshotStorage(resizePage);
    check(storageBaseline.includes('"local":['), 'storage snapshot includes localStorage', storageBaseline.slice(0, 80));
    check(storageBaseline.includes('"session":['), 'storage snapshot includes sessionStorage', storageBaseline.slice(-80));

    // 2. Drag right 100px: 268 -> 368; outer, inner, editor and ARIA follow.
    const down = await handleCenter(resizePage);
    await resizePage.mouse.move(down.x, down.y);
    await resizePage.mouse.down();
    await resizePage.mouse.move(down.x + 50, down.y, { steps: 5 });
    const mid = await readState(resizePage);
    eq(mid.outerW, 318, 'mid-drag +50px gives 318px');
    eq(mid.innerW, 318, 'mid-drag inner panel follows to 318px');
    eq(mid.inline, '318px', 'mid-drag writes --lq-outline-w: 318px inline');
    eq(mid.now, '318', 'mid-drag keeps aria-valuenow in sync');
    check(mid.resizing && mid.shellClass.split(/\s+/).includes('is-outline-resizing'), 'dragging adds the shell class is-outline-resizing', mid.shellClass);
    const midStyles = await styleProbe(resizePage);
    eq(midStyles.paragraphCursor, 'col-resize', 'dragging keeps col-resize cursor over the editor');
    eq(midStyles.outlineUserSelect, 'none', 'dragging disables user-select on the outline and its text');
    eq(midStyles.shellUserSelect, 'none', 'dragging disables user-select on the shell');
    eq(midStyles.paragraphUserSelect, 'none', 'dragging disables user-select over the editor paragraph');
    eq(midStyles.selectedText, '', 'dragging selects no text');
    await resizePage.mouse.move(down.x + 100, down.y, { steps: 5 });
    await resizePage.mouse.up();
    await waitState(resizePage, { outerW: 368, innerW: 368, inline: '368px', now: '368', resizing: false });
    const dragged = await readState(resizePage);
    eq(dragged.outerW, 368, 'dragging right 100px widens the outer outline to 368px');
    eq(dragged.innerW, 368, 'inner .outline__inner widens to 368px too');
    eq(dragged.inline, '368px', 'inline --lq-outline-w is 368px after the drag');
    eq(dragged.paneX, 368, 'editor pane moves right to x=368');
    eq(dragged.paneW, 812, 'editor pane shrinks to 812px');
    check(Math.abs(dragged.columnX - dragged.paneX) < 1 && dragged.columnX > initial.columnX + 50 && dragged.columnW < initial.columnW && dragged.columnW >= dragged.paneW - 16, 'editor column follows the widened outline into the narrower pane', JSON.stringify({ before: { x: initial.columnX, w: initial.columnW }, after: { x: dragged.columnX, w: dragged.columnW, paneX: dragged.paneX, paneW: dragged.paneW } }));
    eq(dragged.now, '368', 'aria-valuenow reports 368 after the drag');
    check(!dragged.shellClass.split(/\s+/).includes('is-outline-resizing'), 'drag end removes the is-outline-resizing shell class', dragged.shellClass);
    const afterStyles = await styleProbe(resizePage);
    check(afterStyles.paragraphCursor !== 'col-resize' && afterStyles.outlineUserSelect !== 'none' && afterStyles.paragraphUserSelect !== 'none', 'drag end restores the cursor and text selection', JSON.stringify(afterStyles));
    await expectStorageUnchanged(resizePage, storageBaseline, 'dragging leaves localStorage and sessionStorage key/value snapshots unchanged');

    // 3. Limits: far left clamps to 180, far right to the current maximum.
    const leftStart = await handleCenter(resizePage);
    await resizePage.mouse.move(leftStart.x, leftStart.y);
    await resizePage.mouse.down();
    await resizePage.mouse.move(0, leftStart.y, { steps: 8 });
    await resizePage.mouse.up();
    await waitState(resizePage, { outerW: 180, innerW: 180, inline: '180px', now: '180', resizing: false });
    const minned = await readState(resizePage);
    eq(minned.paneX, 180, 'editor pane moves left to x=180');
    eq(minned.paneW, 1000, 'editor pane widens to 1000px');
    await expectStorageUnchanged(resizePage, storageBaseline, 'minimum drag leaves both storages byte-for-byte unchanged');

    const rightStart = await handleCenter(resizePage);
    await resizePage.mouse.move(rightStart.x, rightStart.y);
    await resizePage.mouse.down();
    await resizePage.mouse.move(1170, rightStart.y, { steps: 8 });
    await resizePage.mouse.up();
    await waitState(resizePage, { outerW: 560, innerW: 560, inline: '560px', now: '560', max: '560', resizing: false });
    const maxed = await readState(resizePage);
    eq(maxed.paneX, 560, 'editor pane moves right to x=560');
    eq(maxed.paneW, 620, 'editor pane keeps 620px, at least 360px');
    await expectStorageUnchanged(resizePage, storageBaseline, 'maximum drag leaves both storages byte-for-byte unchanged');

    // Narrower workspace: the upper bound becomes workspace - 360. The resize
    // only temporarily clamps the visible width; the 560px preference returns.
    await resizePage.setViewportSize({ width: 820, height: 800 });
    await waitState(resizePage, {
      viewportW: 820, overlay: false, workspaceW: 820, inline: '460px', outerW: 460, innerW: 460,
      now: '460', max: '460', min: '180', paneW: 360, resizing: false,
    });
    const narrowed = await readState(resizePage);
    eq(narrowed.paneX, 460, 'editor pane follows the temporarily clamped width');
    await expectStorageUnchanged(resizePage, storageBaseline, 'narrowing the window writes no storage');

    await resizePage.setViewportSize({ width: 1180, height: 800 });
    await waitState(resizePage, {
      viewportW: 1180, overlay: false, workspaceW: 1180, inline: '560px', outerW: 560, innerW: 560,
      now: '560', max: '560', min: '180', paneX: 560, paneW: 620, resizing: false,
    });
    const restoredPreference = await readState(resizePage);
    eq(restoredPreference.outerW, 560, 'widening back restores the outer outline to the preferred 560px');
    eq(restoredPreference.innerW, 560, 'widening back restores the inner panel to the preferred 560px');
    eq(restoredPreference.paneX, 560, 'editor pane returns to x=560 with the restored preference');
    eq(restoredPreference.paneW, 620, 'editor pane returns to 620px with the restored preference');
    await expectStorageUnchanged(resizePage, storageBaseline, 'widening the window writes no storage');

    // Dragging while temporarily clamped to the 460px ceiling produces no
    // visible width change, so under the simplified model it must not rewrite
    // the remembered 560px preference.
    await resizePage.setViewportSize({ width: 820, height: 800 });
    await waitState(resizePage, { viewportW: 820, outerW: 460, innerW: 460, inline: '460px', now: '460', max: '460' });
    const narrowStart = await handleCenter(resizePage);
    await resizePage.mouse.move(narrowStart.x, narrowStart.y);
    await resizePage.mouse.down();
    await resizePage.mouse.move(810, narrowStart.y, { steps: 8 });
    await resizePage.mouse.up();
    await waitState(resizePage, { outerW: 460, inline: '460px', paneW: 360, now: '460', max: '460', resizing: false });
    await resizePage.setViewportSize({ width: 1180, height: 800 });
    await waitState(resizePage, {
      viewportW: 1180, overlay: false, inline: '560px', outerW: 560, innerW: 560, paneX: 560, now: '560', max: '560', resizing: false,
    });
    const widened = await readState(resizePage);
    eq(widened.outerW, 560, 'dragging while temporarily clamped at 460px does not rewrite the 560px preference');
    eq(widened.inline, '560px', 'the remembered 560px preference returns inline when the window grows back');
    eq(widened.now, '560', 'aria-valuenow returns to the preferred 560px after the clamped drag');
    await expectStorageUnchanged(resizePage, storageBaseline, 'clamped drag leaves both storages byte-for-byte unchanged');

    // 4. Double-click clears the inline width and restores the 268px default.
    await resizePage.locator('.outline__resizer').dblclick();
    await waitState(resizePage, { inline: '', outerW: 268, innerW: 268, paneX: 268, paneW: 912, now: '268', min: '180', max: '560', resizing: false });
    const reset = await readState(resizePage);
    eq(reset.inline, '', 'double-click clears the inline --lq-outline-w');
    eq(reset.outerW, 268, 'double-click restores the 268px CSS default on the outer box');
    eq(reset.innerW, 268, 'double-click restores the 268px CSS default on the inner panel');
    eq(reset.now, '268', 'aria-valuenow returns to 268 after reset');
    check(!reset.shellClass.split(/\s+/).includes('is-outline-resizing'), 'double-click leaves no dragging class behind', reset.shellClass);
    await expectStorageUnchanged(resizePage, storageBaseline, 'double-click reset leaves both storages byte-for-byte unchanged');

    // 5. Keyboard: ArrowLeft/ArrowRight step 16px, Home/End jump to bounds,
    //    preventDefault is honoured and aria-valuenow stays in sync.
    await resizePage.evaluate(() => {
      const log: Array<{ key: string; prevented: boolean }> = [];
      (window as unknown as { __lqResizeKeys?: typeof log }).__lqResizeKeys = log;
      window.addEventListener('keydown', event => {
        log.push({ key: event.key, prevented: event.defaultPrevented });
      });
    });
    await resizePage.locator('.outline__resizer').focus();
    const pressAndRead = async (key: string) => {
      await resizePage.keyboard.press(key);
      await resizePage.waitForTimeout(25);
      return readState(resizePage);
    };
    const steps: Array<[string, number]> = [
      ['ArrowRight', 284],
      ['ArrowLeft', 268],
      ['ArrowLeft', 252],
      ['Home', 180],
      ['ArrowLeft', 180],
      ['End', 560],
      ['ArrowRight', 560],
      ['ArrowLeft', 544],
    ];
    for (const [key, expected] of steps) {
      const g = await pressAndRead(key);
      eq(g.outerW, expected, `${key} puts the outline at ${expected}px`);
      eq(g.innerW, expected, `${key} puts .outline__inner at ${expected}px`);
      eq(g.paneX, expected, `${key} lays the editor pane out at x=${expected}`);
      eq(g.inline, `${expected}px`, `${key} writes --lq-outline-w: ${expected}px inline`);
      eq(g.now, String(expected), `${key} keeps aria-valuenow at ${expected}`);
    }
    const afterKeys = await readState(resizePage);
    eq(afterKeys.now, '544', 'keyboard sequence ends at 544px');
    eq([afterKeys.min, afterKeys.max].join(','), '180,560', 'keyboard keeps the 180..560 ARIA bounds');
    const unhandled = await pressAndRead('a');
    eq(unhandled.outerW, 544, 'an unrelated key leaves the keyboard-set width unchanged');
    eq(unhandled.now, '544', 'an unrelated key leaves aria-valuenow unchanged');
    check(await resizePage.evaluate(() => document.activeElement?.classList.contains('outline__resizer') ?? false), 'the resizer keeps keyboard focus through arrow/home/end presses');
    const keyLog = await resizePage.evaluate(() => (window as unknown as { __lqResizeKeys?: Array<{ key: string; prevented: boolean }> }).__lqResizeKeys ?? []);
    const handledKeys = keyLog.filter(entry => entry.key === 'ArrowLeft' || entry.key === 'ArrowRight' || entry.key === 'Home' || entry.key === 'End');
    eq(handledKeys.length, steps.length, 'every handled key press reached the window keydown log');
    check(handledKeys.every(entry => entry.prevented), 'ArrowLeft/ArrowRight/Home/End are all preventDefault-ed', JSON.stringify(handledKeys));
    check(keyLog.some(entry => entry.key === 'a' && !entry.prevented), 'the resizer leaves unrelated keys un-prevented', JSON.stringify(keyLog));
    await expectStorageUnchanged(resizePage, storageBaseline, 'keyboard resizing leaves both storages byte-for-byte unchanged');

    // Same session: closing and reopening the outline keeps the width.
    await resizePage.locator('.outline__resizer').dblclick();
    await waitState(resizePage, { inline: '', outerW: 268, now: '268', resizing: false });
    await resizePage.locator('.outline__resizer').focus();
    await resizePage.keyboard.press('ArrowRight');
    await resizePage.waitForTimeout(25);
    await waitState(resizePage, { outerW: 284, innerW: 284, inline: '284px', now: '284' });
    await expectStorageUnchanged(resizePage, storageBaseline, 'keyboard session width leaves both storages byte-for-byte unchanged');

    await resizePage.locator('#outline-close').click();
    const closing = await readState(resizePage);
    check(closing.isClosing && closing.display === 'none', 'resizer hides as soon as the outline starts closing', JSON.stringify({ cls: closing.outlineClass, display: closing.display }));
    await waitState(resizePage, { isOpen: false, isClosing: false, outerW: 0, display: 'none', ariaHidden: 'true', inert: true });
    const closed = await readState(resizePage);
    eq(closed.outerW, 0, 'closed outline collapses to 0px');
    eq(closed.inline, '284px', 'closing the outline keeps the inline width for this session');
    check(!(await resizePage.locator('.outline__resizer').isVisible()), 'closed outline resizer is not visible');
    check(!(await canFocusResizer(resizePage)), 'closed outline resizer cannot be focused');
    await resizePage.locator('#outline-toggle').click();
    await waitState(resizePage, {
      isOpen: true, isClosing: false, innerShift: 0, outerW: 284, innerW: 284, paneX: 284, inline: '284px',
      now: '284', display: 'block', ariaHidden: 'false', inert: false,
    });
    await expectStorageUnchanged(resizePage, storageBaseline, 'reopening restores the outline open preference so both storages match the original snapshot');

    // 7. Reloading in the same context drops the width back to 268px.
    await resizePage.reload({ waitUntil: 'networkidle' });
    await resizePage.waitForSelector('.tiptap');
    await waitState(resizePage, {
      ready: true, resizerReady: true, isOpen: true, isClosing: false, innerShift: 0, outerW: 268, innerW: 268,
      inline: '', now: '268', min: '180', max: '560', viewportW: 1180, display: 'block', resizing: false,
    });
    const reloaded = await readState(resizePage);
    eq(reloaded.inline, '', 'reload has no inline --lq-outline-w: width was never persisted');
    eq(reloaded.outerW, 268, 'reload restores the default 268px outline width');
    eq(reloaded.innerW, 268, 'reload restores the default 268px inner width');
    eq(reloaded.paneX, 268, 'reload lays the editor pane out at x=268');
    const baselineAfterReload = await snapshotStorage(resizePage);
    check(baselineAfterReload.includes('"session":['), 'post-reload snapshot includes sessionStorage', baselineAfterReload.slice(-80));

    // 8. <=700px overlay hides the separator; the 701px docked tier shows it.
    await resizePage.setViewportSize({ width: 700, height: 800 });
    await waitState(resizePage, { viewportW: 700, overlay: true, isOpen: false, isClosing: false, outerW: 0, display: 'none', ariaHidden: 'true', inline: '', now: '268', max: '560' });
    const collapsedAt700 = await readState(resizePage);
    check(!collapsedAt700.outlineClass.split(/\s+/).includes('is-open'), 'crossing to 700px closes the docked outline (overlay layout)', collapsedAt700.outlineClass);
    eq(collapsedAt700.display, 'none', '700px: resizer hidden while the overlay outline is closed');
    eq(collapsedAt700.navMarginRight, '0px', '700px overlay clears the docked scrollbar gutter (computed margin-right 0px)');
    await expectStorageUnchanged(resizePage, baselineAfterReload, '700px layout switch leaves both storages unchanged');
    await resizePage.locator('#outline-toggle').click();
    await waitState(resizePage, {
      viewportW: 700, overlay: true, isOpen: true, isClosing: false, innerShift: 0, outerW: 268, innerW: 268,
      inline: '', now: '268', display: 'none', resizerWidth: 0, resizerHeight: 0,
    });
    const overlay700 = await readState(resizePage);
    eq(overlay700.outerW, 268, '700px: overlay keeps the 268px panel width');
    check(!(await resizePage.locator('.outline__resizer').isVisible()), '700px overlay resizer is not visible');
    check(!(await canFocusResizer(resizePage)), '700px overlay resizer cannot be focused');
    await expectStorageUnchanged(resizePage, baselineAfterReload, 'opening the overlay outline writes no storage');

    await resizePage.setViewportSize({ width: 1180, height: 800 });
    await waitState(resizePage, {
      viewportW: 1180, overlay: false, isOpen: true, isClosing: false, innerShift: 0, outerW: 268, innerW: 268,
      display: 'block', now: '268', inline: '', ariaHidden: 'false', inert: false,
    });
    const restored = await readState(resizePage);
    check(restored.outlineClass.split(/\s+/).includes('is-open'), 'returning to 1180px restores the docked open outline', restored.outlineClass);
    await expectStorageUnchanged(resizePage, baselineAfterReload, 'returning from the overlay leaves both storages unchanged');

    // The 701px docked tier is still resizable and reports the clamp() default.
    await resizePage.setViewportSize({ width: 701, height: 800 });
    await waitState(resizePage, { viewportW: 701, overlay: false, isOpen: true, outerW: 208, innerW: 208, display: 'block', min: '180', max: '341', now: '208', inline: '' });
    const docked701 = await readState(resizePage);
    eq(docked701.outerW, 208, '701px docked tier uses the CSS clamp default 208px');
    eq(docked701.max, '341', '701px docked tier reports aria-valuemax 341 (701 - 360)');
    eq(docked701.navMarginRight, '10px', '701px docked outline keeps the 10px scrollbar gutter (computed margin-right 10px)');
    await resizePage.setViewportSize({ width: 1180, height: 800 });
    await waitState(resizePage, { viewportW: 1180, outerW: 268, innerW: 268, now: '268', max: '560', min: '180', inline: '' });

    // Overlay mode (<=700px) uses its own bounds: max = min(560px, innerWidth)
    // with no 360px editor reservation. Clamping is temporary; returning to
    // the docked layout restores the preferred width.
    const preferStart = await handleCenter(resizePage);
    await resizePage.mouse.move(preferStart.x, preferStart.y);
    await resizePage.mouse.down();
    await resizePage.mouse.move(1170, preferStart.y, { steps: 8 });
    await resizePage.mouse.up();
    await waitState(resizePage, { outerW: 560, innerW: 560, inline: '560px', now: '560', resizing: false, viewportW: 1180, overlay: false });
    await expectStorageUnchanged(resizePage, baselineAfterReload, 'preference drag leaves both storages unchanged');

    await resizePage.setViewportSize({ width: 600, height: 800 });
    await waitState(resizePage, {
      viewportW: 600, overlay: true, isOpen: false, isClosing: false, outerW: 0, display: 'none',
      inline: '560px', innerW: 560, now: '560', max: '560', min: '180',
    });
    const resizedTo600 = await readState(resizePage);
    eq(resizedTo600.inline, '560px', '600px overlay refit keeps 560px inline (not the docked 240px cap)');
    eq(resizedTo600.innerW, 560, '600px: inner panel is 560px wide, not squeezed by editor room');
    await expectStorageUnchanged(resizePage, baselineAfterReload, '600px overlay refit leaves both storages unchanged');
    await resizePage.locator('#outline-toggle').click();
    await waitState(resizePage, {
      viewportW: 600, overlay: true, isOpen: true, isClosing: false, innerShift: 0, outerW: 560, innerW: 560,
      inline: '560px', now: '560', min: '180', max: '560', display: 'none', resizerWidth: 0,
    });
    const overlay600 = await readState(resizePage);
    check(overlay600.outlineClass.split(/\s+/).includes('is-open'), '600px: toggle opens the overlay outline', overlay600.outlineClass);
    eq(overlay600.outerW, 560, '600px overlay width is the preferred 560px');
    check(overlay600.outerW <= overlay600.viewportW, '600px overlay width does not exceed innerWidth', JSON.stringify({ width: overlay600.outerW, innerWidth: overlay600.viewportW }));
    eq(overlay600.now, '560', '600px overlay aria-valuenow is 560');

    await resizePage.setViewportSize({ width: 500, height: 800 });
    await waitState(resizePage, {
      viewportW: 500, overlay: true, isOpen: true, isClosing: false, innerShift: 0, outerW: 500, innerW: 500,
      inline: '500px', now: '500', min: '180', max: '500', display: 'none',
    });
    const overlay500 = await readState(resizePage);
    eq(overlay500.outerW, 500, '500px overlay clamps the 560px preference down to innerWidth 500px');
    check(overlay500.outerW <= overlay500.viewportW, '500px overlay width does not exceed innerWidth', JSON.stringify({ width: overlay500.outerW, innerWidth: overlay500.viewportW }));
    await expectStorageUnchanged(resizePage, baselineAfterReload, '500px overlay clamp leaves both storages unchanged');

    await resizePage.setViewportSize({ width: 390, height: 800 });
    await waitState(resizePage, {
      viewportW: 390, overlay: true, isOpen: true, isClosing: false, innerShift: 0, outerW: 390, innerW: 390,
      inline: '390px', now: '390', min: '180', max: '390', display: 'none',
    });
    const overlay390 = await readState(resizePage);
    eq(overlay390.outerW, 390, '390px overlay clamps the 560px preference down to innerWidth 390px');
    check(overlay390.outerW <= overlay390.viewportW, '390px overlay width does not exceed innerWidth', JSON.stringify({ width: overlay390.outerW, innerWidth: overlay390.viewportW }));
    eq(overlay390.inline, '390px', '390px overlay writes the temporary 390px width inline');
    await expectStorageUnchanged(resizePage, baselineAfterReload, '390px overlay clamp leaves both storages unchanged');

    await resizePage.setViewportSize({ width: 1180, height: 800 });
    await waitState(resizePage, {
      viewportW: 1180, overlay: false, isOpen: true, isClosing: false, innerShift: 0, display: 'block',
      inline: '560px', outerW: 560, innerW: 560, paneX: 560, paneW: 620, now: '560', min: '180', max: '560',
    });
    const overlayBack = await readState(resizePage);
    eq(overlayBack.outerW, 560, 'returning from overlay restores the preferred 560px outer width');
    eq(overlayBack.now, '560', 'returning from overlay reports aria-valuenow 560');
    await expectStorageUnchanged(resizePage, baselineAfterReload, 'returning from overlay leaves both storages unchanged');
  });
});

// ---------------------------------------------------------------------------
// Drags never span a window resize: a viewport change first finishes the drag
// against the state already reached, then refits the remembered preference
// (or the CSS default) for the new bounds. Pointer movement without a visible
// width change never rewrites the preference, and keyboard is ignored while
// dragging.
// ---------------------------------------------------------------------------
await section('outline-resize-drag-window', async () => {
  await withDedicatedPage(async resizePage => {
    const settle = () => resizePage.waitForTimeout(30);
    const recordPointerId = () => resizePage.evaluate(() => {
      const resizer = document.querySelector('#outline .outline__resizer');
      if (!(resizer instanceof HTMLElement)) throw new Error('missing resizer');
      resizer.addEventListener('pointerdown', event => {
        (window as unknown as { __lqDragWindowPointerId?: number }).__lqDragWindowPointerId = event.pointerId;
      }, { capture: true });
    });
    const captureInfo = () => resizePage.evaluate(() => {
      const resizer = document.querySelector('#outline .outline__resizer');
      if (!(resizer instanceof HTMLElement)) throw new Error('missing resizer');
      const id = (window as unknown as { __lqDragWindowPointerId?: number }).__lqDragWindowPointerId ?? -1;
      return { id, hasCapture: id >= 0 && resizer.hasPointerCapture(id) };
    });

    await resizePage.setViewportSize({ width: 1180, height: 800 });
    await waitState(resizePage, { viewportW: 1180, workspaceW: 1180 });
    await resizePage.locator('#outline-toggle').click();
    await waitState(resizePage, { isOpen: true, isClosing: false, innerShift: 0, outerW: 268, innerW: 268, now: '268', inline: '', display: 'block' });
    const storageBaseline = await snapshotStorage(resizePage);
    await recordPointerId();

    // (i) 1180 drag to 560 -> hold -> shrink to 820: the drag ends at once
    // (class removed, pointer capture released), the visible width is
    // refitted to 460 while the preference stays 560 -> release in place does
    // nothing -> back to 1180 restores 560.
    const first = await handleCenter(resizePage);
    await resizePage.mouse.move(first.x, first.y);
    await resizePage.mouse.down();
    await resizePage.mouse.move(first.x + 292, first.y, { steps: 10 });
    await waitState(resizePage, { viewportW: 1180, resizing: true, outerW: 560, innerW: 560, inline: '560px', now: '560' });
    await resizePage.setViewportSize({ width: 820, height: 800 });
    await waitState(resizePage, { viewportW: 820, overlay: false, resizing: false, outerW: 460, innerW: 460, inline: '460px', now: '460', max: '460', min: '180' });
    const firstNarrow = await readState(resizePage);
    check(!firstNarrow.shellClass.split(/\s+/).includes('is-outline-resizing'), '(i) shrinking ends the drag: is-outline-resizing is removed', firstNarrow.shellClass);
    const firstCapture = await captureInfo();
    check(firstCapture.id >= 0 && !firstCapture.hasCapture, '(i) shrinking ends the drag: pointer capture is released', JSON.stringify(firstCapture));
    eq(firstNarrow.outerW, 460, '(i) after shrinking to 820 the visible width is 460');
    eq(firstNarrow.inline, '460px', '(i) the temporary 460px width is inline');
    await resizePage.mouse.up();
    await settle();
    const firstReleased = await readState(resizePage);
    eq(firstReleased.outerW, 460, '(i) releasing in place after the drag already ended keeps 460px');
    eq(firstReleased.inline, '460px', '(i) releasing in place keeps the inline 460px');
    eq(firstReleased.resizing, false, '(i) releasing in place does not restart resizing');
    await resizePage.setViewportSize({ width: 1180, height: 800 });
    await waitState(resizePage, { viewportW: 1180, overlay: false, resizing: false, outerW: 560, innerW: 560, inline: '560px', now: '560', max: '560', min: '180' });
    const firstRestored = await readState(resizePage);
    eq(firstRestored.outerW, 560, '(i) returning to 1180 restores the remembered 560px preference after the drag was ended by resize');
    eq(firstRestored.inline, '560px', '(i) restored inline width is 560px');
    await expectStorageUnchanged(resizePage, storageBaseline, '(i) resize ending a drag leaves both storages unchanged');

    // (ii) 820 default 208 -> drag to pointer x=500 (clamped to 460) -> hold
    // and widen to 1180: drag ends, width stays 460 (never follows to 505),
    // moving the mouse afterwards changes nothing, release + resize 1200 stays 460.
    await resizePage.locator('.outline__resizer').dblclick();
    await waitState(resizePage, { inline: '', outerW: 268, innerW: 268, now: '268', resizing: false, viewportW: 1180 });
    await resizePage.setViewportSize({ width: 820, height: 800 });
    await waitState(resizePage, { viewportW: 820, overlay: false, outerW: 208, innerW: 208, inline: '', now: '208', max: '460', min: '180' });
    const at208 = await handleCenter(resizePage);
    eq(at208.x, 203, '(ii) 820px default handle center sits at x=203');
    await resizePage.mouse.move(at208.x, at208.y);
    await resizePage.mouse.down();
    await resizePage.mouse.move(500, at208.y, { steps: 10 });
    await waitState(resizePage, { viewportW: 820, resizing: true, outerW: 460, innerW: 460, inline: '460px', now: '460', max: '460' });
    await resizePage.setViewportSize({ width: 1180, height: 800 });
    await waitState(resizePage, { viewportW: 1180, overlay: false, resizing: false, outerW: 460, innerW: 460, inline: '460px', now: '460', max: '560', min: '180' });
    const held = await readState(resizePage);
    eq(held.outerW, 460, '(ii) widening while held ends the drag at 460px and does not follow the pointer to 505px');
    check(!held.shellClass.split(/\s+/).includes('is-outline-resizing'), '(ii) widening ends the drag and removes is-outline-resizing', held.shellClass);
    const secondCapture = await captureInfo();
    check(secondCapture.id >= 0 && !secondCapture.hasCapture, '(ii) widening releases pointer capture', JSON.stringify(secondCapture));
    await resizePage.mouse.move(620, at208.y, { steps: 5 });
    await settle();
    const afterMove = await readState(resizePage);
    eq(afterMove.outerW, 460, '(ii) moving the mouse after the resize-ended drag does not change width');
    eq(afterMove.inline, '460px', '(ii) moving the mouse after the resize-ended drag does not change inline width');
    eq(afterMove.now, '460', '(ii) moving the mouse after the resize-ended drag keeps aria-valuenow at 460');
    eq(afterMove.resizing, false, '(ii) mouse movement does not re-enter resizing');
    await resizePage.mouse.up();
    await settle();
    const afterRelease = await readState(resizePage);
    eq(afterRelease.outerW, 460, '(ii) releasing keeps 460px');
    eq(afterRelease.inline, '460px', '(ii) releasing keeps inline 460px');
    await resizePage.setViewportSize({ width: 1200, height: 800 });
    await waitState(resizePage, { viewportW: 1200, overlay: false, resizing: false, outerW: 460, innerW: 460, inline: '460px', now: '460', max: '560' });
    const later = await readState(resizePage);
    eq(later.outerW, 460, '(ii) resizing to 1200 later still shows 460px');
    eq(later.inline, '460px', '(ii) resizing to 1200 later keeps inline 460px');
    await expectStorageUnchanged(resizePage, storageBaseline, '(ii) resize-ended clamped drag leaves both storages unchanged');

    // (iii) 820 with a 560px preference shown as 460px: press without moving
    // -> widen to 1180 -> 560; the drag has ended, so moving 1px afterwards
    // does not change width.
    await resizePage.locator('.outline__resizer').dblclick();
    await waitState(resizePage, { inline: '', outerW: 268, innerW: 268, now: '268', resizing: false, viewportW: 1200 });
    await resizePage.setViewportSize({ width: 1180, height: 800 });
    await waitState(resizePage, { viewportW: 1180, overlay: false, outerW: 268, innerW: 268, inline: '', now: '268', max: '560' });
    const setPreference = await handleCenter(resizePage);
    await resizePage.mouse.move(setPreference.x, setPreference.y);
    await resizePage.mouse.down();
    await resizePage.mouse.move(setPreference.x + 292, setPreference.y, { steps: 10 });
    await resizePage.mouse.up();
    await waitState(resizePage, { viewportW: 1180, resizing: false, outerW: 560, innerW: 560, inline: '560px', now: '560', max: '560' });
    await resizePage.setViewportSize({ width: 820, height: 800 });
    await waitState(resizePage, { viewportW: 820, overlay: false, resizing: false, outerW: 460, innerW: 460, inline: '460px', now: '460', max: '460' });
    const pressOnly = await handleCenter(resizePage);
    await resizePage.mouse.move(pressOnly.x, pressOnly.y);
    await resizePage.mouse.down();
    await waitState(resizePage, { viewportW: 820, resizing: true, outerW: 460, innerW: 460, inline: '460px', now: '460' });
    await resizePage.setViewportSize({ width: 1180, height: 800 });
    await waitState(resizePage, { viewportW: 1180, overlay: false, resizing: false, outerW: 560, innerW: 560, inline: '560px', now: '560', max: '560' });
    const widenedPref = await readState(resizePage);
    eq(widenedPref.outerW, 560, '(iii) an unmoved press ends its drag on widening and refits to the preferred 560px');
    const thirdCapture = await captureInfo();
    check(thirdCapture.id >= 0 && !thirdCapture.hasCapture, '(iii) widening releases pointer capture for the unmoved press', JSON.stringify(thirdCapture));
    await resizePage.mouse.move(pressOnly.x + 1, pressOnly.y);
    await settle();
    const afterOnePixel = await readState(resizePage);
    eq(afterOnePixel.outerW, 560, '(iii) moving 1px after the resize ended the drag does not change width');
    eq(afterOnePixel.inline, '560px', '(iii) moving 1px after the resize ended the drag keeps inline 560px');
    eq(afterOnePixel.now, '560', '(iii) moving 1px after the resize ended the drag keeps aria-valuenow 560');
    eq(afterOnePixel.resizing, false, '(iii) the drag stays ended after the resize');
    await resizePage.mouse.up();
    await settle();
    const afterThirdRelease = await readState(resizePage);
    eq(afterThirdRelease.outerW, 560, '(iii) releasing keeps the restored preferred 560px');
    await expectStorageUnchanged(resizePage, storageBaseline, '(iii) unmoved press across resize leaves both storages unchanged');

    // (iv) 820 default 208 -> drag to the right edge (desired 824, clamped to
    // 460) -> hold and widen to 1180: the drag ends at 460, not 560 -> release
    // -> resize to 1200 still 460. There is no "shows 560, remembers 460" tear.
    await resizePage.locator('.outline__resizer').dblclick();
    await waitState(resizePage, { inline: '', outerW: 268, innerW: 268, now: '268', resizing: false, viewportW: 1180 });
    await resizePage.setViewportSize({ width: 820, height: 800 });
    await waitState(resizePage, { viewportW: 820, overlay: false, outerW: 208, innerW: 208, inline: '', now: '208', max: '460', min: '180' });
    const edgeStart = await handleCenter(resizePage);
    eq(edgeStart.x, 203, '(iv) edge drag starts from the 820px default handle center x=203');
    await resizePage.mouse.move(edgeStart.x, edgeStart.y);
    await resizePage.mouse.down();
    await resizePage.mouse.move(819, edgeStart.y, { steps: 10 });
    await waitState(resizePage, { viewportW: 820, overlay: false, resizing: true, outerW: 460, innerW: 460, inline: '460px', now: '460', max: '460', min: '180' });
    eq(208 + (819 - edgeStart.x), 824, '(iv) pointer at the 820px right edge asks for 824px, well past the 560px ceiling');
    await resizePage.setViewportSize({ width: 1180, height: 800 });
    await waitState(resizePage, { viewportW: 1180, overlay: false, resizing: false, outerW: 460, innerW: 460, inline: '460px', now: '460', max: '560', min: '180' });
    const edgeWide = await readState(resizePage);
    eq(edgeWide.outerW, 460, '(iv) widening while held ends the dragged-at-edge state at 460px (not 560px)');
    eq(edgeWide.inline, '460px', '(iv) widening keeps inline 460px');
    const fourthCapture = await captureInfo();
    check(fourthCapture.id >= 0 && !fourthCapture.hasCapture, '(iv) widening releases pointer capture', JSON.stringify(fourthCapture));
    await resizePage.mouse.up();
    await settle();
    const edgeReleased = await readState(resizePage);
    eq(edgeReleased.outerW, 460, '(iv) releasing after the ended drag keeps 460px');
    await resizePage.setViewportSize({ width: 1200, height: 800 });
    await waitState(resizePage, { viewportW: 1200, overlay: false, resizing: false, outerW: 460, innerW: 460, inline: '460px', now: '460', max: '560' });
    const edgeAfter1200 = await readState(resizePage);
    eq(edgeAfter1200.outerW, 460, '(iv) a later resize to 1200px still shows 460px');
    eq(edgeAfter1200.inline, '460px', '(iv) a later resize to 1200px still has inline 460px');
    eq(edgeAfter1200.now, '460', '(iv) a later resize to 1200px still reports aria-valuenow 460');
    await expectStorageUnchanged(resizePage, storageBaseline, '(iv) past-ceiling edge drag leaves both storages unchanged');

    // (v) No preference, press without moving, widen to 1180: stays on the
    // CSS default 268px with no inline value.
    await resizePage.locator('.outline__resizer').dblclick();
    await waitState(resizePage, { inline: '', outerW: 268, innerW: 268, now: '268', resizing: false, viewportW: 1200 });
    await resizePage.setViewportSize({ width: 820, height: 800 });
    await waitState(resizePage, { viewportW: 820, overlay: false, outerW: 208, innerW: 208, inline: '', now: '208', max: '460', min: '180' });
    const defaultPress = await handleCenter(resizePage);
    await resizePage.mouse.move(defaultPress.x, defaultPress.y);
    await resizePage.mouse.down();
    await waitState(resizePage, { viewportW: 820, resizing: true, outerW: 208, innerW: 208, inline: '', now: '208' });
    await resizePage.setViewportSize({ width: 1180, height: 800 });
    await waitState(resizePage, { viewportW: 1180, overlay: false, resizing: false, outerW: 268, innerW: 268, inline: '', now: '268', max: '560', min: '180' });
    const defaultWide = await readState(resizePage);
    eq(defaultWide.outerW, 268, '(v) unmoved press without a preference follows the CSS default to 268px on widening');
    eq(defaultWide.inline, '', '(v) unmoved press without a preference creates no inline width');
    const fifthCapture = await captureInfo();
    check(fifthCapture.id >= 0 && !fifthCapture.hasCapture, '(v) widening releases pointer capture', JSON.stringify(fifthCapture));
    await resizePage.mouse.up();
    await settle();
    const defaultReleased = await readState(resizePage);
    eq(defaultReleased.outerW, 268, '(v) releasing keeps the CSS-default 268px');
    eq(defaultReleased.inline, '', '(v) releasing keeps the inline width absent');
    await resizePage.setViewportSize({ width: 1200, height: 800 });
    await waitState(resizePage, { viewportW: 1200, overlay: false, resizing: false, outerW: 268, innerW: 268, inline: '', now: '268' });
    await expectStorageUnchanged(resizePage, storageBaseline, '(v) unmoved press without preference leaves both storages unchanged');

    // (vi) 1180 drag to 560 -> shrink to 820 (shown 460) -> press and move
    // right by 1px (clamped to the same 460px, no visible change) -> release
    // -> back to 1180 restores 560px: an invisible move must not rewrite preference.
    await resizePage.setViewportSize({ width: 1180, height: 800 });
    await waitState(resizePage, { viewportW: 1180, overlay: false, resizing: false, outerW: 268, innerW: 268, inline: '', now: '268', max: '560' });
    const sixthDrag = await handleCenter(resizePage);
    await resizePage.mouse.move(sixthDrag.x, sixthDrag.y);
    await resizePage.mouse.down();
    await resizePage.mouse.move(sixthDrag.x + 292, sixthDrag.y, { steps: 10 });
    await resizePage.mouse.up();
    await waitState(resizePage, { viewportW: 1180, resizing: false, outerW: 560, innerW: 560, inline: '560px', now: '560', max: '560' });
    await resizePage.setViewportSize({ width: 820, height: 800 });
    await waitState(resizePage, { viewportW: 820, overlay: false, resizing: false, outerW: 460, innerW: 460, inline: '460px', now: '460', max: '460' });
    const onePixelPress = await handleCenter(resizePage);
    await resizePage.mouse.move(onePixelPress.x, onePixelPress.y);
    await resizePage.mouse.down();
    await resizePage.mouse.move(onePixelPress.x + 1, onePixelPress.y);
    await settle();
    const duringOnePixel = await readState(resizePage);
    eq(duringOnePixel.outerW, 460, '(vi) 1px move while already clamped to 460px leaves the displayed width at 460px');
    eq(duringOnePixel.inline, '460px', '(vi) 1px move with no visible change leaves inline 460px');
    eq(duringOnePixel.resizing, true, '(vi) the pointer is still in an active drag during the 1px move');
    await resizePage.mouse.up();
    await settle();
    const afterOnePixelDrag = await readState(resizePage);
    eq(afterOnePixelDrag.outerW, 460, '(vi) releasing after the invisible 1px move keeps displayed 460px at 820px');
    eq(afterOnePixelDrag.resizing, false, '(vi) releasing ends the drag');
    await resizePage.setViewportSize({ width: 1180, height: 800 });
    await waitState(resizePage, { viewportW: 1180, overlay: false, resizing: false, outerW: 560, innerW: 560, inline: '560px', now: '560', max: '560' });
    const restoredSixth = await readState(resizePage);
    eq(restoredSixth.outerW, 560, '(vi) returning to 1180 restores 560px: the invisible 1px move did not rewrite the preference');
    eq(restoredSixth.inline, '560px', '(vi) restored inline width is 560px');
    await expectStorageUnchanged(resizePage, storageBaseline, '(vi) invisible 1px drag move leaves both storages unchanged');

    // (vii) Press without moving -> press End -> width unchanged (keyboard is
    // ignored while a pointer drag is active) -> release.
    await resizePage.locator('.outline__resizer').dblclick();
    await waitState(resizePage, { inline: '', outerW: 268, innerW: 268, now: '268', resizing: false, viewportW: 1180 });
    const endPress = await handleCenter(resizePage);
    await resizePage.mouse.move(endPress.x, endPress.y);
    await resizePage.mouse.down();
    await waitState(resizePage, { viewportW: 1180, resizing: true, outerW: 268, innerW: 268, inline: '', now: '268' });
    await resizePage.keyboard.press('End');
    await settle();
    const ignoredEnd = await readState(resizePage);
    eq(ignoredEnd.outerW, 268, '(vii) End during a pointer drag is ignored: width stays 268px');
    eq(ignoredEnd.inline, '', '(vii) End during a pointer drag writes no inline width');
    eq(ignoredEnd.now, '268', '(vii) End during a pointer drag leaves aria-valuenow at 268');
    eq(ignoredEnd.resizing, true, '(vii) the pointer drag is still active after the ignored End key');
    await resizePage.mouse.up();
    await settle();
    const afterEndRelease = await readState(resizePage);
    eq(afterEndRelease.outerW, 268, '(vii) releasing after the ignored End keeps width 268px');
    eq(afterEndRelease.inline, '', '(vii) releasing after the ignored End keeps inline width absent');
    eq(afterEndRelease.resizing, false, '(vii) releasing ends the drag');
    await expectStorageUnchanged(resizePage, storageBaseline, '(vii) ignored End key during drag leaves both storages unchanged');
  });
});

// ---------------------------------------------------------------------------
// Keyboard no-ops at the temporarily clamped ceiling must not overwrite the
// remembered preference.
// ---------------------------------------------------------------------------
await section('outline-resize-keyboard-clamp', async () => {
  await withDedicatedPage(async resizePage => {
    await resizePage.setViewportSize({ width: 1180, height: 800 });
    await waitState(resizePage, { viewportW: 1180, workspaceW: 1180 });
    await resizePage.locator('#outline-toggle').click();
    await waitState(resizePage, { isOpen: true, isClosing: false, innerShift: 0, outerW: 268, innerW: 268, now: '268', inline: '', display: 'block' });
    const storageBaseline = await snapshotStorage(resizePage);
    const start = await handleCenter(resizePage);
    await resizePage.mouse.move(start.x, start.y);
    await resizePage.mouse.down();
    await resizePage.mouse.move(start.x + 292, start.y, { steps: 10 });
    await resizePage.mouse.up();
    await waitState(resizePage, { resizing: false, outerW: 560, innerW: 560, inline: '560px', now: '560', max: '560', viewportW: 1180 });

    await resizePage.setViewportSize({ width: 820, height: 800 });
    await waitState(resizePage, { viewportW: 820, overlay: false, outerW: 460, innerW: 460, inline: '460px', now: '460', max: '460', min: '180' });
    await resizePage.locator('.outline__resizer').focus();
    await resizePage.keyboard.press('ArrowRight');
    await resizePage.waitForTimeout(25);
    const afterRight = await readState(resizePage);
    eq(afterRight.outerW, 460, 'ArrowRight at the temporarily clamped 460px ceiling keeps the displayed width at 460px');
    eq(afterRight.inline, '460px', 'ArrowRight no-op leaves the inline 460px width unchanged');
    eq(afterRight.now, '460', 'ArrowRight no-op keeps aria-valuenow at 460');
    await resizePage.keyboard.press('End');
    await resizePage.waitForTimeout(25);
    const afterEnd = await readState(resizePage);
    eq(afterEnd.outerW, 460, 'End at the temporarily clamped ceiling keeps the displayed width at 460px');
    eq(afterEnd.inline, '460px', 'End no-op leaves the inline 460px width unchanged');
    eq(afterEnd.now, '460', 'End no-op keeps aria-valuenow at 460');
    await expectStorageUnchanged(resizePage, storageBaseline, 'keyboard no-ops at the clamped ceiling leave both storages unchanged');

    await resizePage.setViewportSize({ width: 1180, height: 800 });
    await waitState(resizePage, { viewportW: 1180, overlay: false, resizing: false, outerW: 560, innerW: 560, inline: '560px', now: '560', max: '560', min: '180', paneX: 560 });
    const restored = await readState(resizePage);
    eq(restored.outerW, 560, 'widening back restores the remembered 560px after no-op ArrowRight/End');
    eq(restored.inline, '560px', 'restored inline width is 560px, not the clamped 460px');
    await expectStorageUnchanged(resizePage, storageBaseline, 'restoring the preference after keyboard no-ops leaves both storages unchanged');
  });
});

// ---------------------------------------------------------------------------
// Hidden mid-drag (focus mode, closing the outline) ends the drag at once.
// ---------------------------------------------------------------------------
await section('outline-resize-drag-abort', async () => {
  const recordPointerId = (resizePage: Page) => resizePage.evaluate(() => {
    const resizer = document.querySelector('#outline .outline__resizer');
    if (!(resizer instanceof HTMLElement)) throw new Error('missing resizer');
    resizer.addEventListener('pointerdown', event => {
      (window as unknown as { __lqAbortPointerId?: number }).__lqAbortPointerId = event.pointerId;
    }, { capture: true });
  });
  const captureInfo = (resizePage: Page) => resizePage.evaluate(() => {
    const resizer = document.querySelector('#outline .outline__resizer');
    if (!(resizer instanceof HTMLElement)) throw new Error('missing resizer');
    const id = (window as unknown as { __lqAbortPointerId?: number }).__lqAbortPointerId ?? -1;
    return { id, hasCapture: id >= 0 && resizer.hasPointerCapture(id) };
  });

  // Focus mode entered mid-drag via Ctrl+Shift+F.
  await withDedicatedPage(async resizePage => {
    await resizePage.setViewportSize({ width: 1180, height: 800 });
    await waitState(resizePage, { viewportW: 1180, workspaceW: 1180 });
    await resizePage.locator('#outline-toggle').click();
    await waitState(resizePage, { isOpen: true, isClosing: false, innerShift: 0, outerW: 268, innerW: 268, inline: '', now: '268', display: 'block' });
    const storageBaseline = await snapshotStorage(resizePage);
    await recordPointerId(resizePage);
    const start = await handleCenter(resizePage);
    await resizePage.mouse.move(start.x, start.y);
    await resizePage.mouse.down();
    await resizePage.mouse.move(start.x + 100, start.y, { steps: 5 });
    await waitState(resizePage, { resizing: true, outerW: 368, innerW: 368, inline: '368px', now: '368', viewportW: 1180 });
    await resizePage.keyboard.press('ControlOrMeta+Shift+f');
    await waitState(resizePage, { focusMode: true, resizing: false, inline: '368px', now: '368', outerW: 0, resizerWidth: 0 });
    const aborted = await readState(resizePage);
    check(!aborted.shellClass.split(/\s+/).includes('is-outline-resizing'), 'focus mode mid-drag immediately removes the is-outline-resizing shell class', aborted.shellClass);
    const capture = await captureInfo(resizePage);
    check(capture.id >= 0 && !capture.hasCapture, 'focus mode mid-drag releases pointer capture on the hidden resizer', JSON.stringify(capture));
    await resizePage.mouse.move(start.x + 160, start.y, { steps: 5 });
    await resizePage.waitForTimeout(30);
    const afterMove = await readState(resizePage);
    eq(afterMove.inline, '368px', 'mouse movement after focus-mode abort does not change the inline width');
    eq(afterMove.now, '368', 'mouse movement after focus-mode abort does not change aria-valuenow');
    eq(afterMove.resizing, false, 'mouse movement after focus-mode abort keeps the resizing class off');
    await resizePage.mouse.up();
    await resizePage.waitForTimeout(30);
    const afterUp = await readState(resizePage);
    eq(afterUp.inline, '368px', 'late release after focus-mode abort keeps the inline width at 368px');
    eq(afterUp.outerW, 0, 'outline stays hidden in focus mode after release');
    const restoredStyles = await styleProbe(resizePage);
    check(restoredStyles.paragraphCursor !== 'col-resize' && restoredStyles.outlineUserSelect !== 'none' && restoredStyles.paragraphUserSelect !== 'none' && restoredStyles.shellUserSelect !== 'none', 'after focus-mode abort and release the cursor and user-select are restored', JSON.stringify(restoredStyles));
    await resizePage.keyboard.press('Escape');
    await waitState(resizePage, {
      focusMode: false, display: 'block', isOpen: true, isClosing: false, innerShift: 0,
      outerW: 368, innerW: 368, inline: '368px', now: '368', resizing: false, viewportW: 1180,
    });
    const afterExit = await readState(resizePage);
    eq(afterExit.outerW, 368, 'leaving focus mode after the aborted drag shows the 368px outline again');
    eq(afterExit.inline, '368px', 'leaving focus mode keeps the 368px inline width');
    await expectStorageUnchanged(resizePage, storageBaseline, 'focus-mode drag abort leaves both storages unchanged');
  });

  // Closing the outline mid-drag via Ctrl+Shift+L.
  await withDedicatedPage(async resizePage => {
    await resizePage.setViewportSize({ width: 1180, height: 800 });
    await waitState(resizePage, { viewportW: 1180, workspaceW: 1180 });
    await resizePage.locator('#outline-toggle').click();
    await waitState(resizePage, { isOpen: true, isClosing: false, innerShift: 0, outerW: 268, innerW: 268, inline: '', now: '268', display: 'block' });
    const storageBaseline = await snapshotStorage(resizePage);
    await recordPointerId(resizePage);
    const start = await handleCenter(resizePage);
    await resizePage.mouse.move(start.x, start.y);
    await resizePage.mouse.down();
    await resizePage.mouse.move(start.x + 100, start.y, { steps: 5 });
    await waitState(resizePage, { resizing: true, outerW: 368, innerW: 368, inline: '368px', now: '368', viewportW: 1180 });
    await resizePage.keyboard.press('ControlOrMeta+Shift+L');
    await waitState(resizePage, { resizing: false, isOpen: false, inline: '368px', now: '368' });
    const aborted = await readState(resizePage);
    check(!aborted.shellClass.split(/\s+/).includes('is-outline-resizing'), 'closing the outline mid-drag immediately removes the is-outline-resizing shell class', aborted.shellClass);
    eq(aborted.display, 'none', 'closing the outline hides the resizer immediately');
    const capture = await captureInfo(resizePage);
    check(capture.id >= 0 && !capture.hasCapture, 'closing the outline mid-drag releases pointer capture', JSON.stringify(capture));
    await resizePage.mouse.move(start.x + 160, start.y, { steps: 5 });
    await resizePage.waitForTimeout(30);
    const afterMove = await readState(resizePage);
    eq(afterMove.inline, '368px', 'mouse movement after close abort does not change the inline width');
    eq(afterMove.now, '368', 'mouse movement after close abort does not change aria-valuenow');
    eq(afterMove.resizing, false, 'mouse movement after close abort keeps the resizing class off');
    await resizePage.mouse.up();
    await resizePage.waitForTimeout(30);
    const afterUp = await readState(resizePage);
    eq(afterUp.inline, '368px', 'late release after close abort keeps the inline width at 368px');
    const restoredStyles = await styleProbe(resizePage);
    check(restoredStyles.paragraphCursor !== 'col-resize' && restoredStyles.outlineUserSelect !== 'none' && restoredStyles.paragraphUserSelect !== 'none' && restoredStyles.shellUserSelect !== 'none', 'after close abort and release the cursor and user-select are restored', JSON.stringify(restoredStyles));
    await waitState(resizePage, { isOpen: false, isClosing: false, outerW: 0, ariaHidden: 'true', inert: true });
    await resizePage.locator('#outline-toggle').click();
    await waitState(resizePage, {
      isOpen: true, isClosing: false, innerShift: 0, outerW: 368, innerW: 368, inline: '368px', now: '368', display: 'block', resizing: false,
    });
    const reopened = await readState(resizePage);
    eq(reopened.outerW, 368, 'reopening the outline after the aborted close shows the 368px width');
    await expectStorageUnchanged(resizePage, storageBaseline, 'reopening after close abort restores the baseline open preference so both storages match');
  });
});

// ---------------------------------------------------------------------------
// Live layout during a drag: fixed-positioned table tools follow the table
// while the pointer is still down (rAF-coalesced refresh).
// ---------------------------------------------------------------------------
await section('outline-resize-live-layout', async () => {
  await withDedicatedPage(async resizePage => {
    await resizePage.setViewportSize({ width: 1920, height: 800 });
    await waitState(resizePage, { viewportW: 1920, workspaceW: 1920 });
    await resizePage.locator('#outline-toggle').click();
    await waitState(resizePage, { isOpen: true, isClosing: false, innerShift: 0, outerW: 268, innerW: 268, display: 'block', viewportW: 1920 });
    await resizePage.evaluate(() => {
      const editor = window.__lqTest.editor;
      editor.commands.setContent('# 宽屏表格\n\n| 列甲 | 列乙 | 列丙 |\n| --- | --- | --- |\n| 数据一 | 数据二 | 数据三 |\n| 数据四 | 数据五 | 数据六 |\n', { contentType: 'markdown' });
    });
    await resizePage.locator('.tiptap td').first().click();
    await resizePage.locator('#table-tools-trigger').waitFor({ state: 'visible' });
    await waitForRecoveryText(resizePage, '宽屏表格');

    const tableGeometry = () => resizePage.evaluate(() => {
      const trigger = document.getElementById('table-tools-trigger');
      const table = document.querySelector('.tiptap .tableWrapper');
      const pane = document.getElementById('editor-pane');
      if (!(trigger instanceof HTMLElement) || !(table instanceof HTMLElement) || !pane) throw new Error('missing table geometry elements');
      const tb = trigger.getBoundingClientRect();
      const rb = table.getBoundingClientRect();
      const pb = pane.getBoundingClientRect();
      return {
        visible: !trigger.hidden && tb.width > 0 && tb.height > 0,
        triggerLeft: tb.left,
        triggerRight: tb.right,
        triggerTop: tb.top,
        triggerBottom: tb.bottom,
        triggerWidth: tb.width,
        tableLeft: rb.left,
        tableRight: rb.right,
        tableTop: rb.top,
        tableBottom: rb.bottom,
        paneLeft: pb.left,
        gap: rb.left - tb.right,
      };
    });
    const storageBaseline = await snapshotStorage(resizePage);
    const initialGeometry = await tableGeometry();
    check(initialGeometry.visible, 'table tools trigger is visible while the caret is in the table', JSON.stringify(initialGeometry));
    check(Math.abs(initialGeometry.gap - 6) < 2 && initialGeometry.triggerRight <= initialGeometry.tableLeft, 'table button sits in the left gutter beside the table', JSON.stringify(initialGeometry));
    check(initialGeometry.triggerTop >= initialGeometry.tableTop && initialGeometry.triggerBottom <= initialGeometry.tableBottom, 'table button is vertically aligned with the table', JSON.stringify(initialGeometry));

    await resizePage.evaluate(() => {
      const resizer = document.querySelector('#outline .outline__resizer');
      if (!(resizer instanceof HTMLElement)) throw new Error('missing resizer');
      const holder = window as unknown as { __lqResizeFrame?: Promise<void> | null };
      holder.__lqResizeFrame = null;
      // Registered after the app's resizer listener, so on the same frame the
      // resizer rAF is queued first and this observer rAF runs right after it.
      resizer.addEventListener('pointermove', () => {
        holder.__lqResizeFrame = new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      }, { once: true });
    });
    const dragStart = await handleCenter(resizePage);
    await resizePage.mouse.move(dragStart.x, dragStart.y);
    await resizePage.mouse.down();
    // One single pointer move; wait only for the very next animation frame.
    // refreshLayout(true) inside the resizer rAF must update table tools
    // synchronously in that frame, otherwise this frame observer sees the
    // button still lagging behind the moved table.
    await resizePage.mouse.move(dragStart.x + 50, dragStart.y);
    await resizePage.evaluate(() => (window as unknown as { __lqResizeFrame: Promise<void> }).__lqResizeFrame);
    const midState = await readState(resizePage);
    const midGeometry = await tableGeometry();
    eq(midState.outerW, 318, 'mid-drag outline is 318px after one move of +50px');
    check(midState.resizing, 'mid-drag shell still carries the resizing class');
    check(midGeometry.visible && Math.abs(midGeometry.gap - initialGeometry.gap) < 1, 'table button is already attached to the table left edge on the very next frame after a single move', JSON.stringify({ initial: initialGeometry, mid: midGeometry }));
    check(Math.abs((midGeometry.tableLeft - initialGeometry.tableLeft) - (midGeometry.triggerRight - initialGeometry.triggerRight)) < 1.5 && midGeometry.tableLeft > initialGeometry.tableLeft + 10, 'fixed-position table button follows the table on that next frame while the pointer is still down', JSON.stringify({ initial: initialGeometry, mid: midGeometry }));

    // Second single move followed immediately by release before any frame:
    // endDrag cancels the pending resizer rAF and performs the final immediate refresh.
    await resizePage.mouse.move(dragStart.x + 100, dragStart.y);
    await resizePage.mouse.up();
    await waitState(resizePage, { resizing: false, outerW: 368, innerW: 368, inline: '368px', now: '368', viewportW: 1920 });
    const finalGeometry = await tableGeometry();
    check(finalGeometry.visible && Math.abs(finalGeometry.gap - initialGeometry.gap) < 1, 'table button is still attached to the table left edge right after release', JSON.stringify({ initial: initialGeometry, final: finalGeometry }));
    check(Math.abs((finalGeometry.tableLeft - initialGeometry.tableLeft) - (finalGeometry.triggerRight - initialGeometry.triggerRight)) < 1.5 && finalGeometry.tableLeft - initialGeometry.tableLeft > 40, 'after release the button has tracked the full width change of the table', JSON.stringify({ initial: initialGeometry, mid: midGeometry, final: finalGeometry }));
    await expectStorageUnchanged(resizePage, storageBaseline, 'live table drag leaves both storages unchanged');
  });
});

// ---------------------------------------------------------------------------
// Outline scrollbar: the 10px thumb sits left of the 8px resize strip.
// ---------------------------------------------------------------------------
await section('outline-resize-scrollbar', async () => {
  // Playwright's default headless args include --hide-scrollbars, which makes
  // the outline thumb invisible and un-hittable. Launch one browser without
  // that default arg so the real native scrollbar can be dragged by the mouse.
  const scrollBrowser = await launchBrowser([], { ignoreDefaultArgs: ['--hide-scrollbars'] });
  try {
    await withDedicatedPage(async resizePage => {
    await resizePage.setViewportSize({ width: 1180, height: 800 });
    await waitState(resizePage, { viewportW: 1180, workspaceW: 1180 });
    await resizePage.locator('#outline-toggle').click();
    await waitState(resizePage, { isOpen: true, isClosing: false, innerShift: 0, outerW: 268, innerW: 268, display: 'block' });
    const headingsMarkdown = Array.from({ length: 40 }, (_, index) => `## 长大纲章节 ${index + 1}\n\n第 ${index + 1} 节的正文内容。`).join('\n\n');
    await resizePage.evaluate(md => {
      window.__lqTest.editor.commands.setContent(md, { contentType: 'markdown' });
    }, headingsMarkdown);
    await resizePage.waitForFunction(() => {
      const nav = document.getElementById('outline-nav');
      return document.querySelectorAll('.outline__link').length === 40 && nav instanceof HTMLElement && nav.scrollHeight > nav.clientHeight + 100;
    }, undefined, { timeout: 8000 });
    await waitForRecoveryText(resizePage, '长大纲章节');

    const navInfo = await resizePage.evaluate(() => {
      const nav = document.getElementById('outline-nav');
      const resizer = document.querySelector('#outline .outline__resizer');
      if (!(nav instanceof HTMLElement) || !(resizer instanceof HTMLElement)) throw new Error('missing outline nav');
      const rect = nav.getBoundingClientRect();
      const thumbHeight = Math.max(24, Math.min(nav.clientHeight, Math.round(nav.clientHeight * nav.clientHeight / nav.scrollHeight)));
      const x = rect.right - 5;
      const y = rect.top + thumbHeight / 2;
      const hit = document.elementFromPoint(x, y);
      return {
        x, y, thumbHeight,
        left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height,
        scrollTop: nav.scrollTop, scrollHeight: nav.scrollHeight, clientHeight: nav.clientHeight,
        // Layout width taken by the vertical scrollbar. Classic scrollbars are
        // thicker than 0; macOS overlay scrollbars do not reserve any space.
        scrollbarWidth: nav.offsetWidth - nav.clientWidth,
        marginRight: getComputedStyle(nav).marginRight,
        hitIsResizer: hit === resizer,
        hitInsideNav: hit === nav || (hit !== null && nav.contains(hit)),
        hitTag: hit?.tagName ?? null,
        hitClass: hit instanceof HTMLElement ? hit.className : null,
      };
    });
    const before = await readState(resizePage);
    eq(navInfo.marginRight, '10px', 'docked outline nav reserves 10px on the right for its scrollbar');
    check(Math.abs((before.innerW - navInfo.right) - 10) < 0.6, 'nav scrollbar gutter is the 10px strip wholly left of the resize hit area', JSON.stringify({ innerW: before.innerW, navRight: navInfo.right, navLeft: navInfo.left }));
    check(before.navRight <= before.resizerLeft, 'fine pointer: nav right edge sits at or left of the resize strip left edge', JSON.stringify({ navRight: before.navRight, resizerLeft: before.resizerLeft, gap: before.resizerLeft - before.navRight }));
    check(navInfo.hitInsideNav && !navInfo.hitIsResizer, 'point at the scrollbar thumb center hits the outline nav, not the resizer', JSON.stringify(navInfo));
    eq(navInfo.scrollTop, 0, 'outline nav starts scrolled to the top');
    const storageBaseline = await snapshotStorage(resizePage);

    if (navInfo.scrollbarWidth === 0) {
      // Overlay scrollbars (the macOS default) paint over the content and are
      // not hit-tested at a fixed thumb position, so the real mouse drag below
      // cannot target them. Everything that does not depend on a laid-out
      // scrollbar gutter was still asserted above and the wheel check below.
      console.log('  SKIP  覆盖式滚动条不占布局宽度（offsetWidth - clientWidth = 0），已跳过真实滚动条拖拽断言');
    } else {
      // Real mouse drag on the scrollbar thumb center.
      await resizePage.mouse.move(navInfo.x, navInfo.y);
      await resizePage.mouse.down();
      const pressed = await readState(resizePage);
      eq(pressed.resizing, false, 'pressing the scrollbar thumb does not start an outline resize');
      eq(pressed.inline, '', 'pressing the scrollbar thumb writes no inline width');
      await resizePage.mouse.move(navInfo.x, navInfo.y + 120, { steps: 12 });
      const draggingThumb = await readState(resizePage);
      eq(draggingThumb.resizing, false, 'dragging the scrollbar thumb never adds the resizing class');
      eq(draggingThumb.inline, '', 'dragging the scrollbar thumb never writes an inline width');
      await resizePage.mouse.up();
      await resizePage.waitForFunction(() => {
        const nav = document.getElementById('outline-nav');
        return nav instanceof HTMLElement && nav.scrollTop > 0;
      }, undefined, { timeout: 5000 });
      const afterThumbDrag = await readState(resizePage);
      const thumbScrollTop = afterThumbDrag.navScrollTop;
      check(thumbScrollTop > 0, 'dragging the scrollbar thumb down scrolls the outline nav', JSON.stringify({ before: navInfo.scrollTop, after: thumbScrollTop }));
      eq(afterThumbDrag.inline, '', 'scrollbar thumb drag leaves the inline width empty');
      eq(afterThumbDrag.outerW, before.outerW, 'scrollbar thumb drag leaves the outline width unchanged');
      eq(afterThumbDrag.innerW, before.innerW, 'scrollbar thumb drag leaves the inner panel width unchanged');
      eq(afterThumbDrag.now, '268', 'scrollbar thumb drag leaves aria-valuenow at the default');
      eq(afterThumbDrag.resizing, false, 'scrollbar thumb drag ends without the resizing class');
      await expectStorageUnchanged(resizePage, storageBaseline, 'scrollbar thumb drag leaves both storages unchanged');
    }

    // Wheel scrolling over the outline still works after the thumb drag.
    await resizePage.evaluate(() => {
      const nav = document.getElementById('outline-nav');
      if (nav instanceof HTMLElement) nav.scrollTop = 0;
    });
    await resizePage.waitForFunction(() => {
      const nav = document.getElementById('outline-nav');
      return nav instanceof HTMLElement && nav.scrollTop === 0;
    });
    await resizePage.mouse.move(navInfo.left + navInfo.width / 2, navInfo.top + navInfo.height / 2);
    await resizePage.mouse.wheel(0, 240);
    await resizePage.waitForFunction(() => {
      const nav = document.getElementById('outline-nav');
      return nav instanceof HTMLElement && nav.scrollTop > 0;
    }, undefined, { timeout: 5000 });
    const afterWheel = await readState(resizePage);
    check(afterWheel.navScrollTop > 0, 'mouse wheel still scrolls the outline nav', JSON.stringify({ scrollTop: afterWheel.navScrollTop }));
    eq(afterWheel.inline, '', 'wheel scrolling leaves the inline width empty');
    eq(afterWheel.outerW, before.outerW, 'wheel scrolling leaves the outline width unchanged');
    eq(afterWheel.now, '268', 'wheel scrolling leaves aria-valuenow unchanged');
    eq(afterWheel.resizing, false, 'wheel scrolling leaves no resizing class');
    await expectStorageUnchanged(resizePage, storageBaseline, 'wheel scrolling leaves both storages unchanged');
  }, scrollBrowser);
  } finally {
    await scrollBrowser.close();
  }
});

// ---------------------------------------------------------------------------
// Coarse pointer (touch emulation): the transparent hit strip grows to 24px
// with a 26px scrollbar gutter (1px gap), the visible accent line stays 2px
// and the floating overlay keeps its original layout.
// ---------------------------------------------------------------------------
await section('outline-resize-coarse-pointer', async () => {
  const touchBrowser = await launchBrowser([], { ignoreDefaultArgs: ['--hide-scrollbars'] });
  try {
    await withDedicatedPage(async resizePage => {
      const cdp = await resizePage.context().newCDPSession(resizePage);
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
      await resizePage.waitForFunction(() => window.matchMedia('(pointer: coarse)').matches);
      await waitState(resizePage, { viewportW: 1180, workspaceW: 1180 });
      await resizePage.locator('#outline-toggle').click();
      await waitState(resizePage, { isOpen: true, isClosing: false, innerShift: 0, outerW: 268, innerW: 268, display: 'block', viewportW: 1180 });
      const coarseState = await readState(resizePage);
      eq(coarseState.resizerWidth, 24, 'CDP touch emulation makes (pointer: coarse) match and the transparent resizer hit width becomes 24px');
      eq(coarseState.navMarginRight, '26px', 'coarse pointer grows the outline nav gutter to 26px');
      eq(coarseState.display, 'block', 'coarse docked outline still shows the resizer');
      check(coarseState.navRight <= coarseState.resizerLeft, 'coarse pointer: nav right edge sits at or left of the 24px resize strip left edge', JSON.stringify({ navRight: coarseState.navRight, resizerLeft: coarseState.resizerLeft, gap: coarseState.resizerLeft - coarseState.navRight }));

      // The 24px hit strip starts at W-25px, so the coarse header widens its
      // right padding to 28px: the close button's right edge must stay clear
      // of the strip and a real click 8px inside that edge must close the outline.
      const closeProbe = await resizePage.evaluate(() => {
        const button = document.getElementById('outline-close');
        const header = document.querySelector('#outline .outline__header');
        const resizer = document.querySelector('#outline .outline__resizer');
        if (!(button instanceof HTMLElement) || !(header instanceof HTMLElement) || !(resizer instanceof HTMLElement)) throw new Error('missing outline header controls');
        const b = button.getBoundingClientRect();
        const r = resizer.getBoundingClientRect();
        const x = b.right - 8;
        const y = b.top + b.height / 2;
        const hit = document.elementFromPoint(x, y);
        return {
          x, y,
          buttonLeft: b.left, buttonRight: b.right, buttonTop: b.top, buttonBottom: b.bottom,
          resizerLeft: r.left, resizerRight: r.right,
          paddingRight: getComputedStyle(header).paddingRight,
          hitsButton: hit === button || (hit !== null && button.contains(hit)),
          hitIsResizer: hit === resizer,
          hitTag: hit?.tagName ?? null,
        };
      });
      eq(closeProbe.paddingRight, '28px', 'coarse pointer widens .outline__header padding-right to 28px');
      check(closeProbe.buttonRight < closeProbe.resizerLeft, 'coarse close button right edge sits left of the 24px resize strip', JSON.stringify(closeProbe));
      check(closeProbe.hitsButton && !closeProbe.hitIsResizer, 'point 8px inside the close button right edge hits the button, not the resizer', JSON.stringify(closeProbe));
      await resizePage.mouse.click(closeProbe.x, closeProbe.y);
      await waitState(resizePage, { isOpen: false, isClosing: false, outerW: 0, display: 'none', ariaHidden: 'true', inert: true });
      const closedByButton = await readState(resizePage);
      eq(closedByButton.outerW, 0, 'real click 8px inside the close button right edge closes the outline in coarse mode');
      await resizePage.locator('#outline-toggle').click();
      await waitState(resizePage, { isOpen: true, isClosing: false, innerShift: 0, outerW: 268, innerW: 268, display: 'block', viewportW: 1180 });

      const headingMarkdown = Array.from({ length: 40 }, (_, index) => `## 触摸大纲章节 ${index + 1}\n\n第 ${index + 1} 节的正文内容。`).join('\n\n');
      await resizePage.evaluate(md => {
        window.__lqTest.editor.commands.setContent(md, { contentType: 'markdown' });
      }, headingMarkdown);
      await resizePage.waitForFunction(() => {
        const nav = document.getElementById('outline-nav');
        return document.querySelectorAll('.outline__link').length === 40 && nav instanceof HTMLElement && nav.scrollHeight > nav.clientHeight + 100;
      }, undefined, { timeout: 8000 });
      await waitForRecoveryText(resizePage, '触摸大纲章节');
      const navInfo = await resizePage.evaluate(() => {
        const nav = document.getElementById('outline-nav');
        const resizer = document.querySelector('#outline .outline__resizer');
        if (!(nav instanceof HTMLElement) || !(resizer instanceof HTMLElement)) throw new Error('missing outline nav');
        const rect = nav.getBoundingClientRect();
        const rb = resizer.getBoundingClientRect();
        const thumbHeight = Math.max(24, Math.min(nav.clientHeight, Math.round(nav.clientHeight * nav.clientHeight / nav.scrollHeight)));
        const x = rect.right - 5;
        const y = rect.top + thumbHeight / 2;
        const hit = document.elementFromPoint(x, y);
        return {
          x, y, thumbHeight,
          left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width,
          offsetWidth: nav.offsetWidth, clientWidth: nav.clientWidth,
          resizerLeft: rb.left, resizerRight: rb.right, resizerWidth: rb.width,
          visualLineWidth: getComputedStyle(resizer, '::after').width,
          scrollTop: nav.scrollTop, scrollHeight: nav.scrollHeight, clientHeight: nav.clientHeight,
          marginRight: getComputedStyle(nav).marginRight,
          hitIsResizer: hit === resizer,
          hitInsideNav: hit === nav || (hit !== null && nav.contains(hit)),
          hitTag: hit?.tagName ?? null,
        };
      });
      const storageBaseline = await snapshotStorage(resizePage);
      eq(navInfo.marginRight, '26px', 'coarse outline nav computed margin-right is 26px');
      check(Math.abs((coarseState.innerW - navInfo.right) - 26) < 0.6, 'coarse gutter is a full 26px between the inner panel edge and the nav scrollbar area', JSON.stringify({ innerW: coarseState.innerW, navRight: navInfo.right, navLeft: navInfo.left }));
      eq(navInfo.resizerWidth, 24, 'coarse resizer bounding box is 24px wide');
      eq(navInfo.visualLineWidth, '2px', 'coarse resizer visual accent line stays 2px wide');
      check(navInfo.hitInsideNav && !navInfo.hitIsResizer && navInfo.x < navInfo.resizerLeft, 'coarse scrollbar edge sits left of the 24px hit strip and hits the nav', JSON.stringify(navInfo));
      eq(navInfo.scrollTop, 0, 'coarse outline nav starts at scrollTop 0');

      // Overlay scrollbars (the macOS default) take no layout width and are
      // not hit-tested at a fixed thumb position. Keep every geometry, hit
      // target, gutter, stale-free layout and floating-overlay assertion, and
      // only skip the checks that require a native laid-out scrollbar thumb.
      const scrollbarWidth = navInfo.offsetWidth - navInfo.clientWidth;
      if (scrollbarWidth === 0) {
        console.log('  SKIP  覆盖式滚动条不占布局宽度');
      } else {
        check(scrollbarWidth >= 9, 'native scrollbar still occupies its own vertical strip inside the coarse gutter', JSON.stringify({ offsetWidth: navInfo.offsetWidth, clientWidth: navInfo.clientWidth }));

        await resizePage.mouse.move(navInfo.x, navInfo.y);
        await resizePage.mouse.down();
        const pressed = await readState(resizePage);
        eq(pressed.resizing, false, 'coarse: pressing the scrollbar thumb does not start an outline resize');
        eq(pressed.inline, '', 'coarse: pressing the scrollbar thumb writes no inline width');
        await resizePage.mouse.move(navInfo.x, navInfo.y + 100, { steps: 10 });
        await resizePage.mouse.up();
        await resizePage.waitForFunction(() => {
          const nav = document.getElementById('outline-nav');
          return nav instanceof HTMLElement && nav.scrollTop > 0;
        }, undefined, { timeout: 5000 });
        const afterThumb = await readState(resizePage);
        check(afterThumb.navScrollTop > 0, 'coarse: real mouse drag on the scrollbar thumb still scrolls the outline nav', JSON.stringify({ scrollTop: afterThumb.navScrollTop }));
        eq(afterThumb.inline, '', 'coarse scrollbar drag leaves the inline width empty');
        eq(afterThumb.outerW, coarseState.outerW, 'coarse scrollbar drag leaves the outline width unchanged');
        eq(afterThumb.resizing, false, 'coarse scrollbar drag never enters outline resizing');
        await expectStorageUnchanged(resizePage, storageBaseline, 'coarse scrollbar drag leaves both storages unchanged');
      }

      // Floating overlay (<=700px) keeps its original gutter and hidden strip.
      await resizePage.setViewportSize({ width: 700, height: 800 });
      await waitState(resizePage, { viewportW: 700, overlay: true, isOpen: false, isClosing: false, outerW: 0, display: 'none' });
      await resizePage.locator('#outline-toggle').click();
      await waitState(resizePage, { viewportW: 700, overlay: true, isOpen: true, isClosing: false, innerShift: 0, outerW: 268, innerW: 268, display: 'none', resizerWidth: 0 });
      const coarseOverlay = await readState(resizePage);
      eq(coarseOverlay.navMarginRight, '0px', 'coarse floating overlay keeps margin-right 0px (no docked gutter)');
      eq(coarseOverlay.resizerWidth, 0, 'coarse floating overlay resizer has no hit box');
      check(!(await resizePage.locator('.outline__resizer').isVisible()), 'coarse floating overlay resizer is not visible');
      const overlayHeaderPadding = await resizePage.evaluate(() => {
        const header = document.querySelector('#outline .outline__header');
        if (!(header instanceof HTMLElement)) throw new Error('missing outline header');
        return getComputedStyle(header).paddingRight;
      });
      eq(overlayHeaderPadding, '12px', 'coarse floating overlay resets .outline__header padding-right to 12px');
    }, touchBrowser);
  } finally {
    await touchBrowser.close();
  }
});

// ---------------------------------------------------------------------------
// Overlay default width when the viewport is narrower than the CSS default:
// the box is temporarily clamped inline without setting a preference.
// ---------------------------------------------------------------------------
await section('outline-resize-overlay-default', async () => {
  await withDedicatedPage(async resizePage => {
    await resizePage.setViewportSize({ width: 1180, height: 800 });
    await waitState(resizePage, { viewportW: 1180, workspaceW: 1180 });
    await resizePage.locator('#outline-toggle').click();
    await waitState(resizePage, { isOpen: true, isClosing: false, innerShift: 0, outerW: 268, innerW: 268, inline: '', now: '268', display: 'block' });
    const storageBaseline = await snapshotStorage(resizePage);

    await resizePage.setViewportSize({ width: 240, height: 800 });
    await waitState(resizePage, {
      viewportW: 240, overlay: true, isOpen: false, isClosing: false, ariaHidden: 'true', outerW: 0,
      inline: '240px', innerW: 240, now: '240', max: '240', min: '180', display: 'none',
    });
    const closedTiny = await readState(resizePage);
    eq(closedTiny.inline, '240px', 'default CSS width 268 is temporarily clamped inline to 240 at a 240px viewport');
    eq(closedTiny.innerW, 240, 'inner panel box is 240px wide');
    eq(closedTiny.now, '240', 'aria-valuenow reports the temporary 240px clamp');

    await resizePage.locator('#outline-toggle').click();
    await waitState(resizePage, {
      viewportW: 240, overlay: true, isOpen: true, isClosing: false, innerShift: 0, outerW: 240, innerW: 240,
      inline: '240px', now: '240', max: '240', min: '180', display: 'none',
    });
    const openTiny = await readState(resizePage);
    eq(openTiny.outerW, 240, 'opened overlay box is 240px wide at a 240px viewport');
    eq(openTiny.now, '240', 'opened overlay aria-valuenow matches the box width');
    check(openTiny.outerW <= openTiny.viewportW && Number(openTiny.now) === openTiny.outerW, 'overlay box width equals aria-valuenow and does not exceed the 240px viewport', JSON.stringify({ outerW: openTiny.outerW, now: openTiny.now, viewportW: openTiny.viewportW }));
    eq(openTiny.display, 'none', 'tiny overlay still hides the resizer');
    check(!(await resizePage.locator('.outline__resizer').isVisible()), 'tiny overlay resizer is not visible');
    check(!(await canFocusResizer(resizePage)), 'tiny overlay resizer cannot be focused');
    await expectStorageUnchanged(resizePage, storageBaseline, 'temporary default clamp at 240px writes no storage');

    await resizePage.setViewportSize({ width: 1180, height: 800 });
    await waitState(resizePage, {
      viewportW: 1180, overlay: false, isOpen: true, isClosing: false, innerShift: 0, display: 'block',
      inline: '', outerW: 268, innerW: 268, now: '268', min: '180', max: '560',
    });
    const backWide = await readState(resizePage);
    eq(backWide.inline, '', 'returning to 1180 removes the temporary inline width');
    eq(backWide.outerW, 268, 'returning to 1180 restores the 268px CSS default box width');
    eq(backWide.now, '268', 'returning to 1180 reports aria-valuenow 268');
    await expectStorageUnchanged(resizePage, storageBaseline, 'returning from the tiny overlay writes no storage');
  });
});

// ---------------------------------------------------------------------------
// Focus mode: ResizeObserver resyncs ARIA after hidden resizes, and a resized
// outline survives a focus-mode round trip untouched.
// ---------------------------------------------------------------------------
await section('outline-resize-focus', async () => {
  await withDedicatedPage(async resizePage => {
    const enterFocus = async () => {
      await resizePage.keyboard.press('ControlOrMeta+Shift+f');
      // Focus mode hides the outline through its ancestor (display:none on
      // .outline), so the strip has no box even though its own computed
      // display stays block.
      await waitState(resizePage, { focusMode: true, resizerWidth: 0, outerW: 0 });
    };
    const exitFocus = async () => {
      await resizePage.keyboard.press('Escape');
      await waitState(resizePage, { focusMode: false, display: 'block' });
    };

    await resizePage.setViewportSize({ width: 1180, height: 800 });
    await waitState(resizePage, { viewportW: 1180, workspaceW: 1180 });
    await resizePage.locator('#outline-toggle').click();
    await waitState(resizePage, { isOpen: true, isClosing: false, innerShift: 0, outerW: 268, innerW: 268, inline: '', now: '268', display: 'block' });
    const storageBaseline = await snapshotStorage(resizePage);

    // Default width: enter focus, shrink to 800, exit -> ARIA follows the
    // actual 208px CSS clamp width thanks to the inner ResizeObserver.
    await enterFocus();
    await resizePage.setViewportSize({ width: 800, height: 800 });
    await waitState(resizePage, { viewportW: 800, workspaceW: 800, focusMode: true, resizerWidth: 0, outerW: 0, max: '440', min: '180', inline: '' });
    await exitFocus();
    await waitState(resizePage, { viewportW: 800, workspaceW: 800, focusMode: false, display: 'block', isOpen: true, isClosing: false, innerShift: 0, outerW: 208, innerW: 208, now: '208', min: '180', max: '440', inline: '' });
    const focusDefault = await readState(resizePage);
    eq(focusDefault.outerW, 208, 'after focus-mode resize to 800px the outline is visibly 208px');
    eq(focusDefault.now, '208', 'ResizeObserver resyncs aria-valuenow to the actual 208px width after focus mode');
    await expectStorageUnchanged(resizePage, storageBaseline, 'default focus-mode round trip leaves both storages unchanged');

    // Drag to 368 -> focus mode -> hidden/unfocusable and synthetic arrows are
    // ignored -> exit with width, inline value and ARIA still 368.
    await resizePage.setViewportSize({ width: 1180, height: 800 });
    await waitState(resizePage, { viewportW: 1180, outerW: 268, innerW: 268, now: '268', max: '560', inline: '', focusMode: false });
    const dragStart = await handleCenter(resizePage);
    await resizePage.mouse.move(dragStart.x, dragStart.y);
    await resizePage.mouse.down();
    await resizePage.mouse.move(dragStart.x + 100, dragStart.y, { steps: 5 });
    await resizePage.mouse.up();
    await waitState(resizePage, { resizing: false, outerW: 368, innerW: 368, inline: '368px', now: '368', viewportW: 1180 });

    await enterFocus();
    await waitState(resizePage, { focusMode: true, resizerWidth: 0, outerW: 0, inline: '368px', now: '368', isOpen: true });
    check(!(await resizePage.locator('#outline').isVisible()), 'focus mode hides the outline');
    check(!(await resizePage.locator('.outline__resizer').isVisible()), 'focus mode hides the outline resizer');
    check(!(await canFocusResizer(resizePage)), 'focus mode resizer cannot be focused');
    const synthetic = await resizePage.evaluate(() => {
      const outer = document.getElementById('outline');
      const resizer = outer?.querySelector('.outline__resizer');
      if (!outer || !(resizer instanceof HTMLElement)) throw new Error('missing resizer');
      const events = ['ArrowLeft', 'ArrowRight', 'Home', 'End'].map(key => {
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
        resizer.dispatchEvent(event);
        return { key, prevented: event.defaultPrevented };
      });
      return {
        events,
        inline: outer.style.getPropertyValue('--lq-outline-w'),
        now: resizer.getAttribute('aria-valuenow'),
        outerW: outer.getBoundingClientRect().width,
      };
    });
    check(synthetic.events.every(entry => !entry.prevented), 'synthetic outline keys are ignored while focus mode hides the resizer', JSON.stringify(synthetic.events));
    eq(synthetic.inline, '368px', 'synthetic outline keys do not change the inline width in focus mode');
    eq(synthetic.now, '368', 'synthetic outline keys do not change aria-valuenow in focus mode');
    eq(synthetic.outerW, 0, 'outline has no visible box in focus mode');

    await exitFocus();
    await waitState(resizePage, {
      focusMode: false, display: 'block', isOpen: true, isClosing: false, innerShift: 0,
      outerW: 368, innerW: 368, paneX: 368, inline: '368px', now: '368', min: '180', max: '560',
    });
    const afterFocusRoundTrip = await readState(resizePage);
    eq(afterFocusRoundTrip.outerW, 368, 'focus-mode round trip keeps the outlined width at 368px');
    eq(afterFocusRoundTrip.inline, '368px', 'focus-mode round trip keeps --lq-outline-w: 368px inline');
    eq(afterFocusRoundTrip.now, '368', 'focus-mode round trip keeps aria-valuenow at 368');
    await expectStorageUnchanged(resizePage, storageBaseline, 'focus-mode round trip leaves both storages unchanged');
  });
});

// ---------------------------------------------------------------------------
// Cancellation paths: pointercancel, lostpointercapture and window blur end
// the drag cleanly, ignore a late pointerup and allow the next drag.
// ---------------------------------------------------------------------------
await section('outline-resize-cancel', async () => {
  await withDedicatedPage(async resizePage => {
    await resizePage.setViewportSize({ width: 1180, height: 800 });
    await waitState(resizePage, { viewportW: 1180, workspaceW: 1180 });
    await resizePage.locator('#outline-toggle').click();
    await waitState(resizePage, { isOpen: true, isClosing: false, innerShift: 0, outerW: 268, innerW: 268, inline: '', now: '268', display: 'block' });
    const storageBaseline = await snapshotStorage(resizePage);
    await resizePage.evaluate(() => {
      const resizer = document.querySelector('#outline .outline__resizer');
      if (!(resizer instanceof HTMLElement)) throw new Error('missing resizer');
      resizer.addEventListener('pointerdown', event => {
        (window as unknown as { __lqCancelPointerId?: number }).__lqCancelPointerId = event.pointerId;
      }, { capture: true });
    });
    const pointerId = () => resizePage.evaluate(() => (window as unknown as { __lqCancelPointerId?: number }).__lqCancelPointerId ?? -1);

    const startRealDrag = async (delta: number, expectedWidth: number) => {
      const start = await handleCenter(resizePage);
      await resizePage.mouse.move(start.x, start.y);
      await resizePage.mouse.down();
      await resizePage.mouse.move(start.x + delta, start.y, { steps: 5 });
      await waitState(resizePage, { resizing: true, outerW: expectedWidth, innerW: expectedWidth, inline: `${expectedWidth}px`, now: String(expectedWidth) });
      return { start, id: await pointerId() };
    };

    const cases: Array<{
      name: string;
      cancel: (id: number) => Promise<void>;
      fromWidth: number;
      delta: number;
    }> = [
      {
        name: 'pointercancel',
        fromWidth: 268,
        delta: 50,
        cancel: id => resizePage.evaluate(pointer => {
          const resizer = document.querySelector('#outline .outline__resizer');
          if (!(resizer instanceof HTMLElement)) throw new Error('missing resizer');
          resizer.dispatchEvent(new PointerEvent('pointercancel', { pointerId: pointer, pointerType: 'mouse', isPrimary: true, bubbles: true, cancelable: true }));
        }, id),
      },
      {
        name: 'lostpointercapture',
        fromWidth: 368,
        delta: 50,
        cancel: id => resizePage.evaluate(pointer => {
          const resizer = document.querySelector('#outline .outline__resizer');
          if (!(resizer instanceof HTMLElement)) throw new Error('missing resizer');
          resizer.dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: pointer, pointerType: 'mouse', isPrimary: true, bubbles: true }));
        }, id),
      },
      {
        name: 'window blur',
        fromWidth: 468,
        delta: 50,
        cancel: () => resizePage.evaluate(() => {
          window.dispatchEvent(new FocusEvent('blur'));
        }),
      },
    ];

    for (const entry of cases) {
      const before = await readState(resizePage);
      eq(before.outerW, entry.fromWidth, `${entry.name}: setup starts from ${entry.fromWidth}px`);
      const expectedWidth = Math.min(560, entry.fromWidth + entry.delta);
      const { id } = await startRealDrag(entry.delta, expectedWidth);
      check(id >= 0, `${entry.name}: pointerdown delivered a pointerId`, String(id));
      const during = await styleProbe(resizePage);
      eq(during.paragraphCursor, 'col-resize', `${entry.name}: drag in progress shows col-resize over the editor`);

      await entry.cancel(id);
      await waitState(resizePage, { resizing: false, outerW: expectedWidth, innerW: expectedWidth, inline: `${expectedWidth}px`, now: String(expectedWidth) });
      const cancelled = await readState(resizePage);
      check(!cancelled.shellClass.split(/\s+/).includes('is-outline-resizing'), `${entry.name}: removes the is-outline-resizing shell class`, cancelled.shellClass);
      eq(cancelled.outerW, expectedWidth, `${entry.name}: keeps the width reached before cancellation`);
      eq(cancelled.inline, `${expectedWidth}px`, `${entry.name}: keeps the inline width reached before cancellation`);
      const restored = await styleProbe(resizePage);
      check(restored.paragraphCursor !== 'col-resize' && restored.paragraphUserSelect !== 'none' && restored.outlineUserSelect !== 'none' && restored.shellUserSelect !== 'none', `${entry.name}: restores cursor and user-select`, JSON.stringify(restored));

      // Late pointerup from the still-physically-held mouse must be ignored.
      await resizePage.mouse.up();
      await resizePage.waitForTimeout(30);
      const afterLateUp = await readState(resizePage);
      eq(afterLateUp.outerW, expectedWidth, `${entry.name}: a late pointerup does not change the width`);
      eq(afterLateUp.inline, `${expectedWidth}px`, `${entry.name}: a late pointerup does not change the inline width`);
      eq(afterLateUp.resizing, false, `${entry.name}: a late pointerup does not re-enter resizing`);
      await expectStorageUnchanged(resizePage, storageBaseline, `${entry.name}: cancellation leaves both storages unchanged`);

      // A fresh drag afterwards still works.
      const redragStart = await handleCenter(resizePage);
      const redragDelta = 50;
      const redragWidth = Math.min(560, expectedWidth + redragDelta);
      await resizePage.mouse.move(redragStart.x, redragStart.y);
      await resizePage.mouse.down();
      await resizePage.mouse.move(redragStart.x + redragDelta, redragStart.y, { steps: 5 });
      await resizePage.mouse.up();
      await waitState(resizePage, { resizing: false, outerW: redragWidth, innerW: redragWidth, inline: `${redragWidth}px`, now: String(redragWidth) });
      const redragged = await readState(resizePage);
      eq(redragged.outerW, redragWidth, `${entry.name}: a new drag afterwards succeeds and reaches ${redragWidth}px`);
      await expectStorageUnchanged(resizePage, storageBaseline, `${entry.name}: redrag leaves both storages unchanged`);
    }
  });
});

// ---------------------------------------------------------------------------
// Real Tab order around the separator in docked, closed, overlay and focus
// modes.
// ---------------------------------------------------------------------------
await section('outline-resize-tab-order', async () => {
  await withDedicatedPage(async resizePage => {
    await resizePage.setViewportSize({ width: 1180, height: 800 });
    await waitState(resizePage, { viewportW: 1180, workspaceW: 1180 });
    await resizePage.locator('#outline-toggle').click();
    await waitState(resizePage, { isOpen: true, isClosing: false, innerShift: 0, outerW: 268, innerW: 268, display: 'block' });

    const tabbablesBeforeResizer = () => resizePage.evaluate(() => {
      const resizer = document.querySelector('#outline .outline__resizer');
      if (!(resizer instanceof HTMLElement)) throw new Error('missing resizer');
      const candidates = Array.from(document.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex], [contenteditable="true"]')).filter(el => {
        if (el.tabIndex < 0) return false;
        if (el instanceof HTMLButtonElement && el.disabled) return false;
        if (el.closest('[inert]')) return false;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return false;
        const style = getComputedStyle(el);
        return style.display !== 'none' && style.visibility !== 'hidden';
      });
      const before = candidates.filter(el => (resizer.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING) !== 0);
      const describe = (el: HTMLElement | null) => el ? {
        tag: el.tagName,
        id: el.id,
        cls: typeof el.className === 'string' ? el.className : '',
        label: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 24),
      } : null;
      const prev = before.length ? before[before.length - 1] : null;
      return { prev: describe(prev), prevIsResizer: prev === resizer, prevInsideOutline: prev ? Boolean(prev.closest('#outline')) : false };
    });
    const activeInfo = () => resizePage.evaluate(() => {
      const active = document.activeElement;
      const outer = document.getElementById('outline');
      const resizer = outer?.querySelector('.outline__resizer');
      if (!(active instanceof HTMLElement)) return { tag: '', id: '', cls: '', isResizer: false, insideOutline: false };
      return {
        tag: active.tagName,
        id: active.id,
        cls: typeof active.className === 'string' ? active.className : '',
        isResizer: active === resizer,
        insideOutline: outer ? outer.contains(active) : false,
      };
    });
    const focusPrevious = async () => {
      const info = await tabbablesBeforeResizer();
      if (!info.prev) throw new Error('no focusable control before the outline resizer');
      await resizePage.evaluate(() => {
        const resizer = document.querySelector('#outline .outline__resizer');
        if (!(resizer instanceof HTMLElement)) throw new Error('missing resizer');
        const candidates = Array.from(document.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex], [contenteditable="true"]')).filter(el => {
          if (el.tabIndex < 0) return false;
          if (el instanceof HTMLButtonElement && el.disabled) return false;
          if (el.closest('[inert]')) return false;
          const rect = el.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) return false;
          const style = getComputedStyle(el);
          return style.display !== 'none' && style.visibility !== 'hidden';
        });
        const before = candidates.filter(el => (resizer.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING) !== 0);
        before[before.length - 1]?.focus();
      });
      return info;
    };

    // Docked open: Tab from the previous control lands on the resizer, the
    // next Tab enters the outline, Shift+Tab returns to the resizer.
    const prevOpen = await focusPrevious();
    check(!prevOpen.prevIsResizer && !prevOpen.prevInsideOutline, 'open docked: last tabbable before the resizer is outside the outline', JSON.stringify(prevOpen));
    await resizePage.keyboard.press('Tab');
    const tabToResizer = await activeInfo();
    check(tabToResizer.isResizer, 'open docked: real Tab from the previous control reaches .outline__resizer', JSON.stringify({ prev: prevOpen.prev, active: tabToResizer }));
    await resizePage.keyboard.press('Tab');
    const tabIntoOutline = await activeInfo();
    check(tabIntoOutline.insideOutline && !tabIntoOutline.isResizer, 'open docked: the next real Tab enters a control inside the outline', JSON.stringify(tabIntoOutline));
    await resizePage.keyboard.press('Shift+Tab');
    const shiftTabBack = await activeInfo();
    check(shiftTabBack.isResizer, 'open docked: Shift+Tab returns to the resizer', JSON.stringify(shiftTabBack));

    const traversePast = async (label: string, count: number) => {
      const prev = await focusPrevious();
      const visited: Array<{ tag: string; id: string; cls: string; isResizer: boolean; insideOutline: boolean }> = [];
      for (let index = 0; index < count; index += 1) {
        await resizePage.keyboard.press('Tab');
        visited.push(await activeInfo());
      }
      check(visited.every(entry => !entry.isResizer), `${label}: real Tab traversal never reaches the resizer`, JSON.stringify({ prev: prev.prev, visited }));
      return { prev, visited };
    };

    // Closed: the separator is hidden/inert and skipped by Tab traversal.
    await resizePage.locator('#outline-close').click();
    await waitState(resizePage, { isOpen: false, isClosing: false, outerW: 0, display: 'none', ariaHidden: 'true', inert: true });
    const closed = await readState(resizePage);
    check(!closed.isOpen && closed.inert, 'closed: resizer lives in a hidden inert outline', JSON.stringify({ display: closed.display, inert: closed.inert }));
    const closedWalk = await traversePast('closed', 6);
    check(closedWalk.visited.length === 6 && closedWalk.visited.every(entry => !entry.insideOutline), 'closed: Tab traversal walks outside the outline', JSON.stringify(closedWalk.visited));

    // Overlay (<=700px): hidden again, skipped by real Tab traversal.
    await resizePage.locator('#outline-toggle').click();
    await waitState(resizePage, { isOpen: true, isClosing: false, innerShift: 0, outerW: 268, display: 'block' });
    await resizePage.setViewportSize({ width: 700, height: 800 });
    await waitState(resizePage, { viewportW: 700, overlay: true, isOpen: false, isClosing: false, outerW: 0, display: 'none' });
    await resizePage.locator('#outline-toggle').click();
    await waitState(resizePage, { viewportW: 700, overlay: true, isOpen: true, isClosing: false, innerShift: 0, outerW: 268, display: 'none', ariaHidden: 'false' });
    const overlayWalk = await traversePast('overlay', 6);
    check(overlayWalk.prev.prev !== null, 'overlay: a focusable control exists before the outline in DOM order', JSON.stringify(overlayWalk.prev));
    check(overlayWalk.visited.every(entry => !entry.isResizer), 'overlay: Tab traversal skips the hidden resizer', JSON.stringify(overlayWalk.visited));

    // Back to docked then focus mode: hidden together with the outline.
    await resizePage.locator('#outline-toggle').click();
    await waitState(resizePage, { viewportW: 700, overlay: true, isOpen: false, isClosing: false, outerW: 0, display: 'none' });
    await resizePage.setViewportSize({ width: 1180, height: 800 });
    await waitState(resizePage, { viewportW: 1180, overlay: false, display: 'block' });
    if (!(await readState(resizePage)).isOpen) {
      await resizePage.locator('#outline-toggle').click();
      await waitState(resizePage, { isOpen: true, isClosing: false, innerShift: 0, outerW: 268, display: 'block' });
    }
    await resizePage.keyboard.press('ControlOrMeta+Shift+f');
    await waitState(resizePage, { focusMode: true, resizerWidth: 0, outerW: 0 });
    const focusWalk = await traversePast('focus mode', 6);
    check(focusWalk.prev.prev !== null, 'focus mode: an exit control exists before the outline in DOM order', JSON.stringify(focusWalk.prev));
    check(focusWalk.visited.every(entry => !entry.isResizer), 'focus mode: Tab traversal skips the hidden resizer', JSON.stringify(focusWalk.visited));
  });
});
