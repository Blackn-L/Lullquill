/**
 * Pick the tab that should be active again once a window-close flow settles.
 * The tab the user was viewing wins when it still exists; otherwise fall back
 * to the first remaining tab, or null for an empty workspace.
 */
export function pickActiveTabAfterClose<T extends { id: string }>(
  tabs: readonly T[],
  originalTabId: string | null,
): T | null {
  if (originalTabId !== null) {
    const original = tabs.find(tab => tab.id === originalTabId);
    if (original) {
      return original;
    }
  }
  return tabs[0] ?? null;
}

export type SourceSelectionDirection = 'forward' | 'backward' | 'none';

/** Live source-editor view captured before a close flow can switch tabs. */
export interface SourceViewSnapshot {
  tabId: string;
  /**
   * `normalizeMarkdown(sourceText)` at capture time: the raw Markdown draft
   * (Setext headings, HTML, entities, comments, front matter, ...) without a
   * TipTap parse/serialize round-trip. This is the exact text saved/drafted by
   * source mode and what an aborted close must restore when the draft survives.
   */
  rawText: string;
  selectionStart: number;
  selectionEnd: number;
  selectionDirection: SourceSelectionDirection;
  scrollTop: number;
}

export interface SourceViewRange {
  selectionStart: number;
  selectionEnd: number;
  selectionDirection: SourceSelectionDirection;
  scrollTop: number;
}

/**
 * Clamp a captured source selection/scroll to the text actually remounted after
 * the close flow. Normalization can shorten raw source (for example a trailing
 * newline), and discarding can restore a shorter baseline, so offsets from the
 * old draft must never be written back out of range.
 */
export function normalizeSourceViewRange(
  snapshot: Pick<SourceViewSnapshot, 'selectionStart' | 'selectionEnd' | 'selectionDirection' | 'scrollTop'>,
  textLength: number,
): SourceViewRange {
  const length = Number.isFinite(textLength) ? Math.max(0, Math.trunc(textLength)) : 0;
  const clampOffset = (value: number): number =>
    Number.isFinite(value) ? Math.min(length, Math.max(0, Math.trunc(value))) : 0;
  const first = clampOffset(snapshot.selectionStart);
  const second = clampOffset(snapshot.selectionEnd);
  const direction = snapshot.selectionDirection;
  return {
    selectionStart: Math.min(first, second),
    selectionEnd: Math.max(first, second),
    selectionDirection:
      direction === 'forward' || direction === 'backward' || direction === 'none' ? direction : 'none',
    scrollTop: Number.isFinite(snapshot.scrollTop) ? Math.max(0, snapshot.scrollTop) : 0,
  };
}

/**
 * Clamp a captured source scroll offset to the actually laid-out textarea.
 * A non-positive max means layout was unavailable (hidden textarea or a DOM
 * stub), so keep the requested offset instead of incorrectly clearing it.
 */
export function clampSourceScrollTop(scrollTop: number, maxScrollTop: number): number {
  const requested = Number.isFinite(scrollTop) ? Math.max(0, scrollTop) : 0;
  if (!Number.isFinite(maxScrollTop) || maxScrollTop <= 0) {
    return requested;
  }
  return Math.min(requested, maxScrollTop);
}
