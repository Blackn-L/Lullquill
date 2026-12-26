import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  installTabWheelScroll,
  normalizeTabWheelDelta,
  WHEEL_LINE_HEIGHT_PX,
} from '../src/lib/tab-wheel';

/**
 * The tab strip is a horizontally overflowing, scrollbar-less viewport. These
 * tests drive a real element with real cancelable WheelEvents so listener
 * registration, default consumption and disposal are exercised end to end.
 */

interface ViewportState {
  scrollWidth: number;
  clientWidth: number;
  scrollLeft: number;
}

interface ViewportHarness {
  viewport: HTMLElement;
  state: ViewportState;
}

const cleanups: Array<() => void> = [];

/** Real DOM element with layout metrics happy-dom does not compute. */
function createViewport(initial: Partial<ViewportState> = {}): ViewportHarness {
  const state: ViewportState = { scrollWidth: 2826, clientWidth: 1028, scrollLeft: 0, ...initial };
  const viewport = document.createElement('div');
  viewport.className = 'workspace-tabs__viewport';
  document.body.appendChild(viewport);
  Object.defineProperties(viewport, {
    scrollWidth: { configurable: true, get: () => state.scrollWidth },
    clientWidth: { configurable: true, get: () => state.clientWidth },
    scrollLeft: {
      configurable: true,
      get: () => state.scrollLeft,
      set: (value: number) => {
        state.scrollLeft = value;
      },
    },
  });
  cleanups.push(() => viewport.remove());
  return { viewport, state };
}

/** Install and register the disposer for afterEach cleanup. */
function install(viewport: HTMLElement): () => void {
  const dispose = installTabWheelScroll(viewport);
  cleanups.push(dispose);
  return dispose;
}

function wheel(target: EventTarget, init: WheelEventInit = {}): WheelEvent {
  const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init });
  // happy-dom 21's WheelEvent drops the MouseEventInit modifier flags; mirror
  // them onto the instance so modifier chords reach the listener like they do
  // in a real browser.
  for (const modifier of ['shiftKey', 'ctrlKey', 'metaKey', 'altKey'] as const) {
    if (init[modifier] !== undefined) {
      Object.defineProperty(event, modifier, { configurable: true, value: Boolean(init[modifier]) });
    }
  }
  target.dispatchEvent(event);
  return event;
}

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()!();
  }
});

describe('normalizeTabWheelDelta', () => {
  it('passes pixel deltas through unchanged', () => {
    expect(normalizeTabWheelDelta(120, 0, 1028)).toBe(120);
    expect(normalizeTabWheelDelta(-120, 0, 1028)).toBe(-120);
  });

  it('converts line deltas with a sensible line height', () => {
    expect(WHEEL_LINE_HEIGHT_PX).toBeGreaterThanOrEqual(12);
    expect(WHEEL_LINE_HEIGHT_PX).toBeLessThanOrEqual(24);
    expect(normalizeTabWheelDelta(3, 1, 1028)).toBe(3 * WHEEL_LINE_HEIGHT_PX);
    expect(normalizeTabWheelDelta(-2, 1, 1028)).toBe(-2 * WHEEL_LINE_HEIGHT_PX);
  });

  it('converts page deltas with the visible viewport width', () => {
    expect(normalizeTabWheelDelta(1, 2, 1028)).toBe(1028);
    expect(normalizeTabWheelDelta(-2, 2, 640)).toBe(-1280);
    expect(normalizeTabWheelDelta(1, 2, 0)).toBe(0);
    expect(normalizeTabWheelDelta(1, 2, -10)).toBe(0);
    expect(normalizeTabWheelDelta(1, 2, Number.NaN)).toBe(0);
    expect(normalizeTabWheelDelta(1, 2, Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('returns positive zero for zero, non-finite, unsupported or overflowing inputs', () => {
    expect(Object.is(normalizeTabWheelDelta(0, 0, 1028), 0)).toBe(true);
    expect(Object.is(normalizeTabWheelDelta(-0, 0, 1028), 0)).toBe(true);
    expect(Object.is(normalizeTabWheelDelta(-0, 1, 1028), 0)).toBe(true);
    for (const delta of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(normalizeTabWheelDelta(delta, 0, 1028)).toBe(0);
      expect(normalizeTabWheelDelta(delta, 1, 1028)).toBe(0);
      expect(normalizeTabWheelDelta(delta, 2, 1028)).toBe(0);
    }
    expect(normalizeTabWheelDelta(100, 3, 1028)).toBe(0);
    expect(normalizeTabWheelDelta(100, -1, 1028)).toBe(0);
    expect(normalizeTabWheelDelta(Number.MAX_VALUE, 1, 1028)).toBe(0);
    expect(normalizeTabWheelDelta(Number.MAX_VALUE, 2, 1028)).toBe(0);
  });
});

describe('installTabWheelScroll', () => {
  it('registers a non-passive wheel listener and removes that exact listener on dispose', () => {
    const { viewport } = createViewport();
    const add = vi.spyOn(viewport, 'addEventListener');
    const remove = vi.spyOn(viewport, 'removeEventListener');

    try {
      const dispose = installTabWheelScroll(viewport);
      expect(add).toHaveBeenCalledTimes(1);
      expect(add).toHaveBeenCalledWith('wheel', expect.any(Function), { passive: false });
      const listener = add.mock.calls[0][1];

      dispose();
      expect(remove).toHaveBeenCalledTimes(1);
      expect(remove).toHaveBeenCalledWith('wheel', listener);
    } finally {
      add.mockRestore();
      remove.mockRestore();
    }
  });

  it('maps vertical wheel deltas bubbling from a tab title to scrollLeft', () => {
    const { viewport, state } = createViewport({ scrollLeft: 0 });
    const tabTitle = document.createElement('span');
    tabTitle.textContent = '笔记';
    viewport.appendChild(tabTitle);
    install(viewport);

    const down = wheel(tabTitle, { deltaY: 400 });
    expect(down.defaultPrevented).toBe(true);
    expect(state.scrollLeft).toBe(400);
    expect(viewport.scrollLeft).toBe(400);

    const up = wheel(viewport, { deltaY: -150 });
    expect(up.defaultPrevented).toBe(true);
    expect(state.scrollLeft).toBe(250);
  });

  it('respects a non-zero position and clamps to [0, scrollWidth - clientWidth]', () => {
    const { viewport, state } = createViewport({ scrollLeft: 500 });
    install(viewport);

    const left = wheel(viewport, { deltaY: -120 });
    expect(left.defaultPrevented).toBe(true);
    expect(state.scrollLeft).toBe(380);

    const right = wheel(viewport, { deltaY: 100 });
    expect(right.defaultPrevented).toBe(true);
    expect(state.scrollLeft).toBe(480);

    const nearStart = wheel(viewport, { deltaY: -400 });
    expect(nearStart.defaultPrevented).toBe(true);
    expect(state.scrollLeft).toBe(80);

    const toStart = wheel(viewport, { deltaY: -200 });
    expect(toStart.defaultPrevented).toBe(true);
    expect(state.scrollLeft).toBe(0);

    const pastStart = wheel(viewport, { deltaY: -100 });
    expect(pastStart.defaultPrevented).toBe(true);
    expect(state.scrollLeft).toBe(0);

    const toEnd = wheel(viewport, { deltaY: 5000 });
    expect(toEnd.defaultPrevented).toBe(true);
    expect(state.scrollLeft).toBe(1798);

    const pastEnd = wheel(viewport, { deltaY: 400 });
    expect(pastEnd.defaultPrevented).toBe(true);
    expect(state.scrollLeft).toBe(1798);
    expect(Number.isFinite(state.scrollLeft)).toBe(true);
  });

  it('converts pixel, line and page delta modes to horizontal pixels', () => {
    const { viewport, state } = createViewport({ scrollLeft: 0 });
    install(viewport);

    const pixels = wheel(viewport, { deltaY: 120, deltaMode: 0 });
    expect(pixels.defaultPrevented).toBe(true);
    expect(state.scrollLeft).toBe(120);

    const lines = wheel(viewport, { deltaY: 3, deltaMode: 1 });
    expect(lines.defaultPrevented).toBe(true);
    expect(state.scrollLeft).toBe(120 + 3 * WHEEL_LINE_HEIGHT_PX);

    const linesBack = wheel(viewport, { deltaY: -2, deltaMode: 1 });
    expect(linesBack.defaultPrevented).toBe(true);
    expect(state.scrollLeft).toBe(120 + WHEEL_LINE_HEIGHT_PX);

    state.scrollLeft = 0;
    const page = wheel(viewport, { deltaY: 1, deltaMode: 2 });
    expect(page.defaultPrevented).toBe(true);
    expect(state.scrollLeft).toBe(1028);

    const pageBack = wheel(viewport, { deltaY: -1, deltaMode: 2 });
    expect(pageBack.defaultPrevented).toBe(true);
    expect(state.scrollLeft).toBe(0);

    const pageClamp = wheel(viewport, { deltaY: 2, deltaMode: 2 });
    expect(pageClamp.defaultPrevented).toBe(true);
    expect(state.scrollLeft).toBe(1798);
  });

  it('does nothing when the tabs do not actually overflow', () => {
    for (const metrics of [
      { scrollWidth: 1028, clientWidth: 1028, scrollLeft: 0 },
      { scrollWidth: 600, clientWidth: 1028, scrollLeft: 0 },
    ]) {
      const { viewport, state } = createViewport(metrics);
      const dispose = install(viewport);

      const down = wheel(viewport, { deltaY: 400 });
      expect(down.defaultPrevented).toBe(false);
      expect(state.scrollLeft).toBe(0);

      const up = wheel(viewport, { deltaY: -400 });
      expect(up.defaultPrevented).toBe(false);
      expect(state.scrollLeft).toBe(0);

      dispose();
    }
  });

  it('leaves horizontal-dominant and ambiguous diagonal gestures to the browser', () => {
    const { viewport, state } = createViewport({ scrollLeft: 300 });
    install(viewport);

    const swipe = wheel(viewport, { deltaX: -120, deltaY: 0 });
    expect(swipe.defaultPrevented).toBe(false);
    expect(state.scrollLeft).toBe(300);

    const mostlyHorizontal = wheel(viewport, { deltaX: 80, deltaY: 12 });
    expect(mostlyHorizontal.defaultPrevented).toBe(false);
    expect(state.scrollLeft).toBe(300);

    const diagonal = wheel(viewport, { deltaX: 100, deltaY: -100 });
    expect(diagonal.defaultPrevented).toBe(false);
    expect(state.scrollLeft).toBe(300);
  });

  it('still maps vertical-dominant trackpad scrolls with a little deltaX jitter', () => {
    const { viewport, state } = createViewport({ scrollLeft: 0 });
    install(viewport);

    const event = wheel(viewport, { deltaX: 8, deltaY: 120 });
    expect(event.defaultPrevented).toBe(true);
    expect(state.scrollLeft).toBe(120);
  });

  it('does not hijack Shift+wheel or Ctrl/Meta/Alt chords', () => {
    const { viewport, state } = createViewport({ scrollLeft: 0 });
    install(viewport);

    const blocked: WheelEventInit[] = [
      { deltaY: 400, shiftKey: true },
      { deltaX: 400, deltaY: 0, shiftKey: true },
      { deltaY: 400, ctrlKey: true },
      { deltaY: -400, metaKey: true },
      { deltaY: 400, altKey: true },
    ];
    for (const init of blocked) {
      const event = wheel(viewport, init);
      expect(event.defaultPrevented).toBe(false);
      expect(state.scrollLeft).toBe(0);
    }

    // Sanity check: the same vertical delta without a modifier is consumed.
    const plain = wheel(viewport, { deltaY: 100 });
    expect(plain.defaultPrevented).toBe(true);
    expect(state.scrollLeft).toBe(100);
  });

  it('ignores wheel events another handler already prevented', () => {
    const { viewport, state } = createViewport({ scrollLeft: 0 });
    const child = document.createElement('button');
    child.addEventListener('wheel', event => event.preventDefault());
    viewport.appendChild(child);
    install(viewport);

    const bubbled = wheel(child, { deltaY: 400 });
    expect(bubbled.defaultPrevented).toBe(true);
    expect(state.scrollLeft).toBe(0);

    const prePrevented = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 400 });
    prePrevented.preventDefault();
    viewport.dispatchEvent(prePrevented);
    expect(state.scrollLeft).toBe(0);
  });

  it('never consumes or writes NaN for zero, non-finite or overflowing deltas', () => {
    const { viewport, state } = createViewport({ scrollLeft: 250 });
    install(viewport);

    for (const deltaY of [0, -0]) {
      const event = wheel(viewport, { deltaY });
      expect(event.defaultPrevented).toBe(false);
      expect(state.scrollLeft).toBe(250);
    }

    for (const deltaY of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const event = new WheelEvent('wheel', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'deltaY', { configurable: true, value: deltaY });
      viewport.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      expect(state.scrollLeft).toBe(250);
    }

    const badDeltaX = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 100 });
    Object.defineProperty(badDeltaX, 'deltaX', { configurable: true, value: Number.NaN });
    viewport.dispatchEvent(badDeltaX);
    expect(badDeltaX.defaultPrevented).toBe(false);
    expect(state.scrollLeft).toBe(250);

    const unknownMode = wheel(viewport, { deltaY: 100, deltaMode: 3 });
    expect(unknownMode.defaultPrevented).toBe(false);
    expect(state.scrollLeft).toBe(250);

    // Finite input whose line/page conversion overflows to Infinity is refused.
    const hugeLine = wheel(viewport, { deltaY: Number.MAX_VALUE, deltaMode: 1 });
    expect(hugeLine.defaultPrevented).toBe(false);
    expect(state.scrollLeft).toBe(250);

    expect(Number.isFinite(state.scrollLeft)).toBe(true);
    expect(Number.isNaN(state.scrollLeft)).toBe(false);
  });

  it('ignores page-mode steps when the viewport reports no visible width', () => {
    const { viewport, state } = createViewport({ scrollWidth: 300, clientWidth: 0, scrollLeft: 0 });
    install(viewport);

    const event = wheel(viewport, { deltaY: 1, deltaMode: 2 });
    expect(event.defaultPrevented).toBe(false);
    expect(state.scrollLeft).toBe(0);
    expect(Number.isNaN(state.scrollLeft)).toBe(false);
  });

  it('stops mapping after dispose, is idempotent and can be installed again', () => {
    const { viewport, state } = createViewport({ scrollLeft: 0 });
    const dispose = install(viewport);

    const first = wheel(viewport, { deltaY: 200 });
    expect(first.defaultPrevented).toBe(true);
    expect(state.scrollLeft).toBe(200);

    dispose();
    dispose();

    const afterDispose = wheel(viewport, { deltaY: 200 });
    expect(afterDispose.defaultPrevented).toBe(false);
    expect(state.scrollLeft).toBe(200);

    const disposeAgain = install(viewport);
    const remounted = wheel(viewport, { deltaY: -50 });
    expect(remounted.defaultPrevented).toBe(true);
    expect(state.scrollLeft).toBe(150);

    disposeAgain();
    const afterSecondDispose = wheel(viewport, { deltaY: 100 });
    expect(afterSecondDispose.defaultPrevented).toBe(false);
    expect(state.scrollLeft).toBe(150);
  });

  it('keeps concurrent installations independent without double scrolling', () => {
    const { viewport, state } = createViewport({ scrollLeft: 0 });
    const disposeFirst = install(viewport);
    const disposeSecond = install(viewport);

    const once = wheel(viewport, { deltaY: 100 });
    expect(once.defaultPrevented).toBe(true);
    expect(state.scrollLeft).toBe(100);

    disposeFirst();
    const secondOnly = wheel(viewport, { deltaY: 100 });
    expect(secondOnly.defaultPrevented).toBe(true);
    expect(state.scrollLeft).toBe(200);

    disposeSecond();
    const none = wheel(viewport, { deltaY: 100 });
    expect(none.defaultPrevented).toBe(false);
    expect(state.scrollLeft).toBe(200);
  });
});
