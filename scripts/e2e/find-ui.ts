import { page } from './harness.ts';

export async function findUi() {
  return page.evaluate(() => {
    const bar = document.getElementById('find-bar');
    const active = document.activeElement;
    return {
      present: Boolean(bar),
      hidden: bar ? bar.hidden : true,
      replaceOpen: bar?.dataset.replaceOpen ?? null,
      count: document.getElementById('find-count')?.textContent ?? null,
      countState: document.getElementById('find-count')?.dataset.state ?? null,
      query: document.querySelector<HTMLInputElement>('#find-query')?.value ?? null,
      replacement: document.querySelector<HTMLInputElement>('#replace-query')?.value ?? null,
      caseOn: bar?.querySelector('[data-find-action="toggle-case"]')?.getAttribute('aria-pressed') ?? null,
      wordOn: bar?.querySelector('[data-find-action="toggle-whole-word"]')?.getAttribute('aria-pressed') ?? null,
      activeId: active?.id || null,
      activeInBar: Boolean(bar && active && bar.contains(active)),
      activeInEditor: Boolean(active && (active.closest?.('.tiptap') || active.id === 'source-editor')),
      richMatches: document.querySelectorAll('.tiptap .find-match').length,
      richActive: document.querySelectorAll('.tiptap .find-match--active').length,
      sourceOverlayHidden: document.querySelector<HTMLElement>('.find-source-overlay')?.hidden ?? null,
      sourceMatches: document.querySelectorAll('.find-source-overlay .find-source-match').length,
      sourceActive: document.querySelectorAll('.find-source-overlay .find-source-match--active').length,
    };
  });
}
export const activeRichText = () => page.evaluate(() => document.querySelector('.tiptap .find-match--active')?.textContent ?? null);
export const sourceSelectionText = () => page.evaluate(() => {
  const ta = window.__lqTest.source;
  return ta.value.slice(ta.selectionStart, ta.selectionEnd);
});
