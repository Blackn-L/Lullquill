/**
 * Vertical-wheel → horizontal-scroll bridge for the tab strip.
 *
 * The tab viewport hides its scrollbar and only overflows horizontally, so a
 * plain mouse wheel (deltaY only) does nothing natively. While the tabs
 * actually overflow, translate that vertical intent into scrollLeft. Native
 * horizontal gestures and every modifier chord stay with the browser.
 */

/**
 * Pixel height of one wheel "line" (DOM_DELTA_LINE). 16px matches one CSS line
 * at the default root font size, so a typical 3-line mouse notch scrolls 48px.
 */
export const WHEEL_LINE_HEIGHT_PX = 16;

const DELTA_MODE_PIXEL = 0;
const DELTA_MODE_LINE = 1;
const DELTA_MODE_PAGE = 2;

/**
 * Normalise a wheel delta to horizontal pixels for the tab strip.
 *
 * - DOM_DELTA_PIXEL (0): used as-is.
 * - DOM_DELTA_LINE (1): multiplied by WHEEL_LINE_HEIGHT_PX.
 * - DOM_DELTA_PAGE (2): multiplied by the visible viewport width.
 *
 * Returns 0 for zero or non-finite deltas, unknown modes, and page steps with
 * no usable width; callers treat 0 as "nothing to consume".
 */
export function normalizeTabWheelDelta(deltaY: number, deltaMode: number, pageWidth: number): number {
  if (!Number.isFinite(deltaY) || deltaY === 0) {
    return 0;
  }

  let pixels: number;
  switch (deltaMode) {
    case DELTA_MODE_PIXEL:
      pixels = deltaY;
      break;
    case DELTA_MODE_LINE:
      pixels = deltaY * WHEEL_LINE_HEIGHT_PX;
      break;
    case DELTA_MODE_PAGE:
      if (!Number.isFinite(pageWidth) || pageWidth <= 0) {
        return 0;
      }
      pixels = deltaY * pageWidth;
      break;
    default:
      return 0;
  }

  return Number.isFinite(pixels) && pixels !== 0 ? pixels : 0;
}

/**
 * Make ordinary vertical wheel input scroll an overflowing tab strip sideways.
 * Returns an idempotent disposer that removes exactly this listener.
 */
export function installTabWheelScroll(viewport: HTMLElement): () => void {
  const onWheel: EventListener = event => {
    const wheel = event as WheelEvent;
    if (wheel.defaultPrevented) {
      return;
    }
    // Shift+wheel is the browser's native horizontal wheel mapping; Ctrl/Meta
    // drive zoom and Alt has platform-specific horizontal/other meanings.
    if (wheel.shiftKey || wheel.ctrlKey || wheel.metaKey || wheel.altKey) {
      return;
    }

    const { deltaX, deltaY } = wheel;
    if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY)) {
      return;
    }
    // Only plain vertical intent: horizontal-dominant trackpad swipes, tilt
    // wheels and ambiguous 45° diagonals stay with the browser. Vertical
    // trackpad scrolls with a little deltaX jitter still pass.
    if (deltaY === 0 || Math.abs(deltaY) <= Math.abs(deltaX)) {
      return;
    }

    const maxScrollLeft = viewport.scrollWidth - viewport.clientWidth;
    if (!Number.isFinite(maxScrollLeft) || maxScrollLeft <= 0) {
      return;
    }

    const delta = normalizeTabWheelDelta(deltaY, wheel.deltaMode, viewport.clientWidth);
    if (delta === 0) {
      return;
    }

    const current = Number.isFinite(viewport.scrollLeft) ? viewport.scrollLeft : 0;
    const next = Math.min(maxScrollLeft, Math.max(0, current + delta));
    // Consume only the events we translate; horizontal gestures, chords,
    // already-handled events and non-overflowing strips are never prevented.
    wheel.preventDefault();
    viewport.scrollLeft = next;
  };

  viewport.addEventListener('wheel', onWheel, { passive: false });

  let disposed = false;
  return () => {
    if (disposed) {
      return;
    }
    disposed = true;
    // Removal only matches on capture (default false), so passive is omitted.
    viewport.removeEventListener('wheel', onWheel);
  };
}
