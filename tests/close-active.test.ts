import { describe, expect, it } from 'vitest';
import { clampSourceScrollTop, normalizeSourceViewRange, pickActiveTabAfterClose } from '../src/lib/close-active';

const tabs = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

describe('pickActiveTabAfterClose', () => {
  it('returns the originally active tab when it still exists', () => {
    expect(pickActiveTabAfterClose(tabs, 'b')?.id).toBe('b');
    expect(pickActiveTabAfterClose(tabs, 'a')?.id).toBe('a');
  });

  it('falls back to the first remaining tab when the original tab disappeared', () => {
    expect(pickActiveTabAfterClose(tabs, 'gone')?.id).toBe('a');
    expect(pickActiveTabAfterClose(tabs, null)?.id).toBe('a');
    expect(pickActiveTabAfterClose([{ id: 'only' }], 'gone')?.id).toBe('only');
  });

  it('returns null instead of throwing for an empty workspace', () => {
    expect(pickActiveTabAfterClose([], 'b')).toBeNull();
    expect(pickActiveTabAfterClose([], null)).toBeNull();
  });
});

describe('normalizeSourceViewRange', () => {
  const base = { selectionStart: 12, selectionEnd: 30, selectionDirection: 'backward' as const, scrollTop: 240 };

  it('keeps a valid caret, direction and scroll unchanged', () => {
    expect(normalizeSourceViewRange(base, 100)).toEqual({
      selectionStart: 12,
      selectionEnd: 30,
      selectionDirection: 'backward',
      scrollTop: 240,
    });
  });

  it('clamps both selection ends when normalization or discard shortened the text', () => {
    expect(normalizeSourceViewRange(base, 20)).toEqual({
      selectionStart: 12,
      selectionEnd: 20,
      selectionDirection: 'backward',
      scrollTop: 240,
    });
    expect(normalizeSourceViewRange(base, 5)).toEqual({
      selectionStart: 5,
      selectionEnd: 5,
      selectionDirection: 'backward',
      scrollTop: 240,
    });
  });

  it('normalizes reversed, negative, fractional and non-finite offsets safely', () => {
    expect(
      normalizeSourceViewRange(
        { selectionStart: 40, selectionEnd: 10, selectionDirection: 'forward', scrollTop: -12 },
        100,
      ),
    ).toEqual({ selectionStart: 10, selectionEnd: 40, selectionDirection: 'forward', scrollTop: 0 });
    expect(
      normalizeSourceViewRange(
        { selectionStart: 3.9, selectionEnd: Number.NaN, selectionDirection: 'none', scrollTop: Number.POSITIVE_INFINITY },
        10,
      ),
    ).toEqual({ selectionStart: 0, selectionEnd: 3, selectionDirection: 'none', scrollTop: 0 });
    expect(normalizeSourceViewRange({ ...base, selectionDirection: 'sideways' as never }, -4)).toEqual({
      selectionStart: 0,
      selectionEnd: 0,
      selectionDirection: 'none',
      scrollTop: 240,
    });
  });
});

describe('clampSourceScrollTop', () => {
  it('clamps to a real laid-out maximum', () => {
    expect(clampSourceScrollTop(240, 100)).toBe(100);
    expect(clampSourceScrollTop(80, 100)).toBe(80);
    expect(clampSourceScrollTop(240, 0)).toBe(240);
  });

  it('does not clear a real offset when layout is unavailable or invalid', () => {
    expect(clampSourceScrollTop(240, 0)).toBe(240);
    expect(clampSourceScrollTop(240, -10)).toBe(240);
    expect(clampSourceScrollTop(240, Number.NaN)).toBe(240);
    expect(clampSourceScrollTop(-8, 100)).toBe(0);
    expect(clampSourceScrollTop(Number.NaN, 100)).toBe(0);
  });
});
