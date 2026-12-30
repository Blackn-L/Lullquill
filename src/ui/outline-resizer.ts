/**
 * Drag / keyboard resizing for the docked outline sidebar.
 *
 * Width is session-only UI state: the user's preferred width lives in the
 * installer closure, the currently visible (clamped) width lives in the
 * `--lq-outline-w` custom property on `#outline`, and neither is ever written
 * to storage. Double-clicking the separator clears both so the width falls
 * back to the stylesheet default until the page is reloaded.
 */

export const OUTLINE_MIN_WIDTH = 180;
export const OUTLINE_MAX_WIDTH = 560;
/** Room the editor keeps when the outline grows, in CSS pixels. */
export const OUTLINE_EDITOR_MIN_WIDTH = 360;
export const OUTLINE_WIDTH_STEP = 16;
export const OUTLINE_WIDTH_PROPERTY = '--lq-outline-w';
/** The docked stylesheet default at ordinary desktop widths (268px). */
const OUTLINE_FALLBACK_WIDTH = 268;
const RESIZING_CLASS = 'is-outline-resizing';

export interface OutlineWidthLimits {
  min: number;
  max: number;
}

/**
 * Width bounds for the outline inside a workspace `workspaceWidth` CSS px
 * wide. The upper bound is min(560px, workspace - 360px) so the editor keeps
 * its room; it never drops below the minimum, so the range is always valid.
 * An unusable workspace width (non-finite, zero, negative) yields the
 * narrowest valid range, [180, 180].
 */
export function outlineWidthLimits(workspaceWidth: number): OutlineWidthLimits {
  const available = Number.isFinite(workspaceWidth) ? workspaceWidth : 0;
  const room = Math.floor(available - OUTLINE_EDITOR_MIN_WIDTH);
  const max = Math.max(OUTLINE_MIN_WIDTH, Math.min(OUTLINE_MAX_WIDTH, room));
  return { min: OUTLINE_MIN_WIDTH, max };
}

/**
 * Width bounds for the floating overlay (viewport <= 700px). The overlay sits
 * above the editor instead of squeezing it, so it reserves no editor room: the
 * upper bound is min(560px, viewport width). The lower bound stays 180px and
 * wins when the viewport itself is narrower than that, so the range is valid.
 */
export function overlayWidthLimits(viewportWidth: number): OutlineWidthLimits {
  const available = Number.isFinite(viewportWidth) ? viewportWidth : 0;
  const max = Math.max(OUTLINE_MIN_WIDTH, Math.min(OUTLINE_MAX_WIDTH, Math.floor(available)));
  return { min: OUTLINE_MIN_WIDTH, max };
}

function clampWithin(width: number, { min, max }: OutlineWidthLimits): number {
  if (!Number.isFinite(width)) {
    return width === Number.POSITIVE_INFINITY ? max : min;
  }
  return Math.max(min, Math.min(max, Math.round(width)));
}

/**
 * Clamp a requested width into the allowed range and round it to whole CSS
 * pixels. `+Infinity` saturates at the maximum; `-Infinity`, NaN and other
 * non-numeric input fall back to the minimum so an invalid value can never
 * reach `--lq-outline-w`.
 */
export function clampOutlineWidth(width: number, workspaceWidth: number): number {
  return clampWithin(width, outlineWidthLimits(workspaceWidth));
}

/** The overlay counterpart of clampOutlineWidth, bounded by the viewport. */
export function clampOverlayWidth(width: number, viewportWidth: number): number {
  return clampWithin(width, overlayWidthLimits(viewportWidth));
}

/**
 * Wire the `.outline__resizer` separator inside `outline`.
 *
 * - dragging writes an integer px width to `#outline`'s inline `--lq-outline-w`
 *   and remembers it as the preferred width;
 * - ArrowLeft / ArrowRight step 16px, Home / End jump to the bounds; each write
 *   also becomes the preferred width;
 * - double-click clears the inline width and the preference back to the CSS default;
 * - a window resize never spans a drag: it ends any active drag against the
 *   state already reached, then refits the preferred width (or the CSS default
 *   when there is no preference) to the current mode's bounds (docked:
 *   workspace - editor room; overlay: viewport width). Only the temporary
 *   result is written inline, so widening the window restores the preference;
 * - pointer moves that do not change the visible width never rewrite the
 *   preference, and keyboard / double-click are ignored during a drag;
 * - `refreshLayout(immediate)` relayouts tables, tab closers and the active
 *   tab. The resizer's drag rAF and final drag refresh pass `immediate = true`
 *   so table tools update in that same frame; other callers keep the
 *   app's default scheduled path.
 *
 * Returns a disposer that removes every listener and pending drag state.
 */
export function installOutlineResizer(outline: HTMLElement, refreshLayout: (immediate?: boolean) => void): () => void {
  const required = <T>(value: T | null, selector: string): T => {
    if (!value) throw new Error(`[Lullquill] Missing required element: ${selector}`);
    return value;
  };
  const resizer = required(outline.querySelector<HTMLElement>('.outline__resizer'), '.outline__resizer');
  const inner = required(outline.querySelector<HTMLElement>('.outline__inner'), '.outline__inner');
  const workspace = required(outline.closest<HTMLElement>('.workspace'), '.workspace');
  const shell = required(outline.closest<HTMLElement>('.app-shell'), '.app-shell');

  const overlay = window.matchMedia('(max-width: 700px)');
  interface DragState {
    pointerId: number;
    startX: number;
    startWidth: number;
    lastX: number;
    dirty: boolean;
  }
  let drag: DragState | null = null;
  let frame = 0;
  /** The width the user chose (drag / keys), or null for the CSS default. */
  let preferred: number | null = null;

  function limits(): OutlineWidthLimits {
    return overlay.matches
      ? overlayWidthLimits(window.innerWidth)
      : outlineWidthLimits(workspace.clientWidth);
  }

  /** The width currently in effect: inline override, else the CSS default. */
  function currentWidth(): number {
    const inline = Number.parseFloat(outline.style.getPropertyValue(OUTLINE_WIDTH_PROPERTY));
    if (Number.isFinite(inline)) return Math.round(inline);
    // The inner panel always keeps its `--lq-outline-w` width, even while the
    // outer box is collapsed to 0 or sliding, so it reports the CSS default.
    const measured = inner.getBoundingClientRect().width;
    if (measured > 0) return Math.round(measured);
    return Math.min(OUTLINE_FALLBACK_WIDTH, limits().max);
  }

  /**
   * Measure the stylesheet default with any inline override cleared. While
   * the outline is display:none (focus mode) nothing can be measured, so the
   * ordinary desktop default is used as the baseline; the next ResizeObserver
   * callback once it is visible again reports the real width.
   */
  function measureCssDefault(): number {
    outline.style.removeProperty(OUTLINE_WIDTH_PROPERTY);
    const measured = inner.getBoundingClientRect().width;
    return measured > 0 ? Math.round(measured) : OUTLINE_FALLBACK_WIDTH;
  }

  /** Only the docked, open outline has a draggable edge. */
  function canResize(): boolean {
    return outline.classList.contains('is-open') && !overlay.matches && !shell.classList.contains('is-focus-mode');
  }

  function syncAria(): void {
    const { min, max } = limits();
    const width = Math.min(max, Math.max(min, currentWidth()));
    resizer.setAttribute('aria-valuemin', String(min));
    resizer.setAttribute('aria-valuemax', String(max));
    resizer.setAttribute('aria-valuenow', String(width));
  }

  /** Write an already-clamped width inline; true when the visible width moved. */
  function writeInlineWidth(width: number): boolean {
    const changed = width !== currentWidth();
    outline.style.setProperty(OUTLINE_WIDTH_PROPERTY, `${width}px`);
    return changed;
  }

  /** Apply a width the user chose. Returns whether the visible width changed. */
  function applyWidth(width: number): boolean {
    preferred = width;
    const changed = writeInlineWidth(width);
    syncAria();
    return changed;
  }

  function resetWidth(): void {
    const before = currentWidth();
    preferred = null;
    outline.style.removeProperty(OUTLINE_WIDTH_PROPERTY);
    refitWidth();
    if (currentWidth() !== before) refreshLayout();
  }

  /**
   * Bring the visible width in line with the current bounds without input:
   * a remembered preference is clamped and written inline, while no
   * preference means the stylesheet default itself is checked (a tiny
   * overlay can be narrower than the 268px default) and only temporarily
   * clamped inline when it does not fit. `preferred` is never set here.
   */
  function refitWidth(): boolean {
    const before = currentWidth();
    if (preferred === null) {
      const cssDefault = measureCssDefault();
      const width = clampWithin(cssDefault, limits());
      if (width !== cssDefault) outline.style.setProperty(OUTLINE_WIDTH_PROPERTY, `${width}px`);
      syncAria();
      return currentWidth() !== before;
    }
    const width = clampWithin(preferred, limits());
    outline.style.setProperty(OUTLINE_WIDTH_PROPERTY, `${width}px`);
    syncAria();
    return currentWidth() !== before;
  }

  /** Coalesce layout refreshes during a drag to at most one per frame. */
  function scheduleRefresh(): void {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      refreshLayout(true);
    });
  }

  function cancelScheduledRefresh(): void {
    if (!frame) return;
    cancelAnimationFrame(frame);
    frame = 0;
  }

  function track(clientX: number): void {
    if (!drag || clientX === drag.lastX) return;
    drag.lastX = clientX;
    const width = clampWithin(drag.startWidth + (drag.lastX - drag.startX), limits());
    // A pointer move inside the same clamped width is not a change: it must
    // neither rewrite the preference nor schedule layout work.
    if (width === currentWidth()) return;
    applyWidth(width);
    drag.dirty = true;
    scheduleRefresh();
  }

  function endDrag(refreshFinal = true): void {
    if (!drag) return;
    const current = drag;
    cancelScheduledRefresh();
    drag = null;
    shell.classList.remove(RESIZING_CLASS);
    if (resizer.hasPointerCapture(current.pointerId)) resizer.releasePointerCapture(current.pointerId);
    syncAria();
    if (refreshFinal && current.dirty) refreshLayout(true);
  }

  /** A drag cannot continue once the outline is hidden or no longer docked. */
  function abortUnavailableDrag(): void {
    if (drag && !canResize()) endDrag();
  }

  function onPointerDown(event: PointerEvent): void {
    if (drag || !event.isPrimary || event.button !== 0 || !canResize()) return;
    const startWidth = currentWidth();
    resizer.setPointerCapture(event.pointerId);
    drag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startWidth,
      lastX: event.clientX,
      dirty: false,
    };
    shell.classList.add(RESIZING_CLASS);
    resizer.focus({ preventScroll: true });
  }

  function onPointerMove(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (!canResize()) {
      endDrag();
      return;
    }
    track(event.clientX);
  }

  function onPointerUp(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (!canResize()) {
      endDrag();
      return;
    }
    track(event.clientX);
    endDrag();
  }

  function onPointerCancel(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.pointerId) return;
    endDrag();
  }

  function onLostPointerCapture(event: PointerEvent): void {
    if (!drag || event.pointerId !== drag.pointerId) return;
    endDrag();
  }

  function onDoubleClick(event: MouseEvent): void {
    // Double-click is a resizer gesture; ignore it while a drag is active.
    if (drag) return;
    if (!canResize()) return;
    event.preventDefault();
    resetWidth();
  }

  function onKeyDown(event: KeyboardEvent): void {
    // Keyboard adjustments are ignored for the duration of a pointer drag.
    if (drag) return;
    if (!canResize() || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    const { min, max } = limits();
    let next: number;
    switch (event.key) {
      case 'ArrowLeft':
        next = clampOutlineWidth(currentWidth() - OUTLINE_WIDTH_STEP, workspace.clientWidth);
        break;
      case 'ArrowRight':
        next = clampOutlineWidth(currentWidth() + OUTLINE_WIDTH_STEP, workspace.clientWidth);
        break;
      case 'Home':
        next = min;
        break;
      case 'End':
        next = max;
        break;
      default:
        return;
    }
    // Keep arrow keys from scrolling the outline list or the editor pane.
    event.preventDefault();
    if (next === currentWidth()) {
      syncAria();
      return;
    }
    if (applyWidth(next)) refreshLayout();
  }

  function onWindowResize(): void {
    // A drag never spans a window resize: finish it against the state it
    // already reached without a final refresh, refit the remembered
    // preference / CSS default for the new bounds, then refresh once here so
    // the final layout does not depend on listener registration order.
    const wasDirty = drag?.dirty ?? false;
    endDrag(false);
    const changed = refitWidth();
    if (wasDirty || changed) refreshLayout(true);
  }

  const events = new AbortController();
  const { signal } = events;
  resizer.addEventListener('pointerdown', onPointerDown, { signal });
  resizer.addEventListener('pointermove', onPointerMove, { signal });
  resizer.addEventListener('pointerup', onPointerUp, { signal });
  resizer.addEventListener('pointercancel', onPointerCancel, { signal });
  resizer.addEventListener('lostpointercapture', onLostPointerCapture, { signal });
  resizer.addEventListener('dblclick', onDoubleClick, { signal });
  resizer.addEventListener('keydown', onKeyDown, { signal });
  window.addEventListener('resize', onWindowResize, { signal });
  window.addEventListener('blur', () => endDrag(), { signal });
  overlay.addEventListener('change', abortUnavailableDrag, { signal });

  // Focus mode, closing the outline or entering the overlay hides/disables the
  // strip through class changes. Chromium keeps pointer capture on a hidden
  // element, so end the drag as soon as the outline stops being resizable.
  let classObserver: MutationObserver | null = null;
  if (typeof MutationObserver !== 'undefined') {
    classObserver = new MutationObserver(() => abortUnavailableDrag());
    classObserver.observe(outline, { attributes: true, attributeFilter: ['class'] });
    classObserver.observe(shell, { attributes: true, attributeFilter: ['class'] });
  }

  // Focus mode hides the outline with display:none, which fires no window
  // resize; observing the inner panel reports its real width again on exit.
  let observer: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(() => syncAria());
    observer.observe(inner);
  }

  refitWidth();

  return () => {
    cancelScheduledRefresh();
    if (drag && resizer.hasPointerCapture(drag.pointerId)) {
      resizer.releasePointerCapture(drag.pointerId);
    }
    drag = null;
    shell.classList.remove(RESIZING_CLASS);
    classObserver?.disconnect();
    observer?.disconnect();
    events.abort();
  };
}
