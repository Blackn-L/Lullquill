import { describe, expect, it } from 'vitest';
import {
  OUTLINE_EDITOR_MIN_WIDTH,
  OUTLINE_MAX_WIDTH,
  OUTLINE_MIN_WIDTH,
  OUTLINE_WIDTH_STEP,
  clampOutlineWidth,
  clampOverlayWidth,
  outlineWidthLimits,
  overlayWidthLimits,
} from '../src/ui/outline-resizer';

describe('outline width limits', () => {
  it('uses the fixed design bounds on a wide workspace', () => {
    expect(OUTLINE_MIN_WIDTH).toBe(180);
    expect(OUTLINE_MAX_WIDTH).toBe(560);
    expect(OUTLINE_EDITOR_MIN_WIDTH).toBe(360);
    expect(OUTLINE_WIDTH_STEP).toBe(16);
    expect(outlineWidthLimits(1180)).toEqual({ min: 180, max: 560 });
    expect(outlineWidthLimits(1920)).toEqual({ min: 180, max: 560 });
    expect(outlineWidthLimits(2560)).toEqual({ min: 180, max: 560 });
  });

  it('caps the maximum at workspace width minus the editor room', () => {
    expect(outlineWidthLimits(820)).toEqual({ min: 180, max: 460 });
    expect(outlineWidthLimits(800)).toEqual({ min: 180, max: 440 });
    expect(outlineWidthLimits(701)).toEqual({ min: 180, max: 341 });
    // 920px is exactly where the workspace bound overtakes the 560px cap.
    expect(outlineWidthLimits(920)).toEqual({ min: 180, max: 560 });
    expect(outlineWidthLimits(919)).toEqual({ min: 180, max: 559 });
    expect(outlineWidthLimits(540)).toEqual({ min: 180, max: 180 });
  });

  it('never lets the maximum fall below the minimum for tiny or unusable workspaces', () => {
    for (const width of [539.9, 500, 400, 0, -50, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(outlineWidthLimits(width), `workspace ${width}`).toEqual({ min: 180, max: 180 });
    }
  });
});

describe('clampOutlineWidth', () => {
  it('keeps widths that already sit inside the range', () => {
    expect(clampOutlineWidth(180, 1180)).toBe(180);
    expect(clampOutlineWidth(268, 1180)).toBe(268);
    expect(clampOutlineWidth(368, 1180)).toBe(368);
    expect(clampOutlineWidth(560, 1180)).toBe(560);
    expect(clampOutlineWidth(440, 820)).toBe(440);
  });

  it('clamps to the 180px minimum', () => {
    expect(clampOutlineWidth(179, 1180)).toBe(180);
    expect(clampOutlineWidth(179.4, 1180)).toBe(180);
    expect(clampOutlineWidth(0, 1180)).toBe(180);
    expect(clampOutlineWidth(-264, 1180)).toBe(180);
    expect(clampOutlineWidth(-1000, 820)).toBe(180);
  });

  it('clamps to the 560px ceiling on a wide workspace', () => {
    expect(clampOutlineWidth(561, 1180)).toBe(560);
    expect(clampOutlineWidth(1360, 1180)).toBe(560);
    expect(clampOutlineWidth(559.5, 1180)).toBe(560);
  });

  it('clamps to the workspace-derived maximum on a narrower workspace', () => {
    expect(clampOutlineWidth(461, 820)).toBe(460);
    expect(clampOutlineWidth(460, 820)).toBe(460);
    expect(clampOutlineWidth(500, 820)).toBe(460);
    expect(clampOutlineWidth(441, 800)).toBe(440);
    expect(clampOutlineWidth(342, 701)).toBe(341);
    expect(clampOutlineWidth(341, 701)).toBe(341);
    for (const workspace of [701, 760, 800, 820, 860, 919, 920, 1180, 1920]) {
      const { max } = outlineWidthLimits(workspace);
      expect(clampOutlineWidth(9999, workspace)).toBe(max);
      expect(clampOutlineWidth(workspace, workspace)).toBe(max);
      expect(workspace - max).toBeGreaterThanOrEqual(360);
    }
  });

  it('rounds fractional widths to whole CSS pixels', () => {
    expect(clampOutlineWidth(300.4, 1180)).toBe(300);
    expect(clampOutlineWidth(300.49, 1180)).toBe(300);
    expect(clampOutlineWidth(300.5, 1180)).toBe(301);
    expect(clampOutlineWidth(267.5, 1180)).toBe(268);
    expect(clampOutlineWidth(180.4, 1180)).toBe(180);
    expect(clampOutlineWidth(180.5, 1180)).toBe(181);
    expect(clampOutlineWidth(439.6, 820)).toBe(440);
    expect(clampOutlineWidth(440.4, 820)).toBe(440);
    expect(clampOutlineWidth(333.333, 1180)).toBe(333);
    expect(clampOutlineWidth(367.5, 1180)).toBe(368);
  });

  it('handles invalid and extreme inputs without ever returning NaN', () => {
    expect(clampOutlineWidth(Number.NaN, 1180)).toBe(180);
    expect(clampOutlineWidth(Number.NEGATIVE_INFINITY, 1180)).toBe(180);
    expect(clampOutlineWidth(Number.POSITIVE_INFINITY, 1180)).toBe(560);
    expect(clampOutlineWidth(Number.POSITIVE_INFINITY, 820)).toBe(460);
    expect(clampOutlineWidth(Number.NaN, Number.NaN)).toBe(180);
    expect(clampOutlineWidth(300, Number.NaN)).toBe(180);
    expect(clampOutlineWidth(300, 0)).toBe(180);
    expect(clampOutlineWidth(300, -200)).toBe(180);
    expect(clampOutlineWidth(undefined as unknown as number, 1180)).toBe(180);
    expect(clampOutlineWidth('300' as unknown as number, 1180)).toBe(180);
    for (const width of [Number.NaN, -Infinity, Infinity, 1e9, -1e9, 268.5, undefined as unknown as number]) {
      for (const workspace of [1180, 820, 701, 300, 0, Number.NaN, undefined as unknown as number]) {
        const result = clampOutlineWidth(width, workspace);
        const { min, max } = outlineWidthLimits(workspace);
        expect(Number.isFinite(result), `${String(width)} in ${String(workspace)} → ${String(result)}`).toBe(true);
        expect(Number.isInteger(result), `${String(width)} in ${String(workspace)} → ${result}`).toBe(true);
        expect(result).toBeGreaterThanOrEqual(min);
        expect(result).toBeLessThanOrEqual(max);
      }
    }
  });
});

describe('overlay width limits (viewport <= 700px)', () => {
  it('caps the maximum at min(560px, viewport width) without reserving editor room', () => {
    // 600px used to be squeezed to 240px by the docked rule; the overlay
    // floats above the editor and only the 560px ceiling applies.
    expect(overlayWidthLimits(700)).toEqual({ min: 180, max: 560 });
    expect(overlayWidthLimits(650)).toEqual({ min: 180, max: 560 });
    expect(overlayWidthLimits(600)).toEqual({ min: 180, max: 560 });
    expect(overlayWidthLimits(560)).toEqual({ min: 180, max: 560 });
    expect(overlayWidthLimits(500)).toEqual({ min: 180, max: 500 });
    expect(overlayWidthLimits(390)).toEqual({ min: 180, max: 390 });
    expect(overlayWidthLimits(320)).toEqual({ min: 180, max: 320 });
    expect(overlayWidthLimits(268)).toEqual({ min: 180, max: 268 });
    expect(overlayWidthLimits(200)).toEqual({ min: 180, max: 200 });
  });

  it('keeps the 180px floor as the maximum for viewports narrower than the minimum or unusable widths', () => {
    for (const width of [180, 179.9, 100, 0, -50, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(overlayWidthLimits(width), `viewport ${width}`).toEqual({ min: 180, max: 180 });
    }
  });

  it('floors fractional viewport widths and clamps preferred widths into the overlay range', () => {
    expect(overlayWidthLimits(390.9)).toEqual({ min: 180, max: 390 });
    expect(clampOverlayWidth(560, 700)).toBe(560);
    expect(clampOverlayWidth(560, 600)).toBe(560);
    expect(clampOverlayWidth(700, 600)).toBe(560);
    expect(clampOverlayWidth(560, 500)).toBe(500);
    expect(clampOverlayWidth(560, 390)).toBe(390);
    expect(clampOverlayWidth(300, 390)).toBe(300);
    expect(clampOverlayWidth(179, 600)).toBe(180);
    expect(clampOverlayWidth(-20, 600)).toBe(180);
    expect(clampOverlayWidth(300.6, 500)).toBe(301);
    expect(clampOverlayWidth(Number.NaN, 500)).toBe(180);
    expect(clampOverlayWidth(Number.NEGATIVE_INFINITY, 500)).toBe(180);
    expect(clampOverlayWidth(Number.POSITIVE_INFINITY, 390)).toBe(390);
    // Max never drops below the 180px minimum, even on a 100px viewport.
    expect(clampOverlayWidth(300, 100)).toBe(180);
    expect(clampOverlayWidth(300, Number.NaN)).toBe(180);
  });
});
