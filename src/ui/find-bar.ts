import type { Editor } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';
import { expandAllReplacements, expandReplacement, startRegexSearch } from '../editor/find-regex';
import {
  clearSearchHighlights,
  findRichMatches,
  findSourceMatches,
  isUsableEditor,
  richSearchRuns,
  setSearchHighlights,
  type FindMatch,
  type FindOptions,
} from '../editor/search';
import {
  replaceTextareaRangeUndoable,
  replaceWholeTextareaUndoable,
  type TextareaEditFallbackInfo,
  type TextareaEditResult,
} from '../editor/source-edit';
import { formatShortcut } from '../lib/platform';
import { copySourceStyles } from './source-layout';
import '../styles/find.css';

type FindMode = 'wysiwyg' | 'source';
type OpenMode = 'find' | 'replace';
type FindAction =
  | 'previous'
  | 'next'
  | 'toggle-case'
  | 'toggle-whole-word'
  | 'toggle-regex'
  | 'toggle-replace'
  | 'close'
  | 'replace-one'
  | 'replace-all';

export interface FindReplaceOptions {
  /** Host element for the search row. `null` / omitted mounts on document.body. */
  mount?: HTMLElement | null;
  /** Always returns the *current* editor (it may be remounted between documents). */
  getEditor: () => Editor | null;
  getMode: () => FindMode;
  getSourceTextarea: () => HTMLTextAreaElement | null;
  onToast?: (message: string) => void;
}

// ---------------------------------------------------------------------------
// Keyboard shield
// ---------------------------------------------------------------------------
// Lullquill's application shortcuts are registered on `window` in the capture
// phase. A capture listener added later cannot stop them, so this module
// installs one tiny dispatcher when it is first imported (before the app
// constructs itself). It only acts while a FindReplaceController is open and
// the event target lives inside that controller's bar. Formatting chords such
// as Ctrl/Cmd+B, I, E, K, T, Z, Y, 1…6 or Alt+Shift+5 are stopped before they
// can toggle marks or steal focus back to the editor; the native default stays
// intact so clipboard, undo/redo, select-all and typing keep working inside
// the fields. App-level file/view shortcuts (save/open/new/quit, close/cycle
// tab, Ctrl+/, …) are deliberately allowed through so the shell keeps working
// while the bar owns keyboard focus.

interface FindBarWindowParticipant {
  containsEventTarget(target: EventTarget | null): boolean;
  handleWindowKeyDownCapture(event: KeyboardEvent): void;
}

const activeBarControllers = new Set<FindBarWindowParticipant>();

function dispatchWindowKeyDown(event: KeyboardEvent): void {
  if (activeBarControllers.size === 0) return;
  for (const participant of Array.from(activeBarControllers)) {
    if (participant.containsEventTarget(event.target)) {
      participant.handleWindowKeyDownCapture(event);
    }
  }
}

let windowGuardInstalled = false;
function installWindowGuard(): void {
  if (windowGuardInstalled || typeof window === 'undefined') return;
  windowGuardInstalled = true;
  window.addEventListener('keydown', dispatchWindowKeyDown, true);
}
installWindowGuard();

/**
 * Chords that really belong to the application shell while a find field owns
 * focus. Keep this in lock-step with `onGlobalKeyDown` in app.ts: modifiers
 * matter. Ctrl+Shift+Q is NOT close (app uses it for blockquote), Ctrl+Shift+W
 * is not close-tab, Ctrl+L without Shift is not outline, etc.
 */
function isAppLevelShortcut(event: KeyboardEvent): boolean {
  const code = event.code || '';
  const key = event.key.toLowerCase();
  const shift = event.shiftKey;

  // Save / Save As: both Ctrl+S and Ctrl+Shift+S.
  if (code === 'KeyS' || key === 's') return true;
  // Ctrl+Tab and Ctrl+Shift+Tab both cycle tabs.
  if (code === 'Tab' || key === 'tab') return true;

  if (!shift) {
    if (
      code === 'KeyO' ||
      code === 'KeyN' ||
      code === 'KeyQ' ||
      code === 'KeyW' ||
      code === 'Slash' ||
      code === 'KeyP'
    ) {
      return true;
    }
    if (key === 'o' || key === 'n' || key === 'q' || key === 'w' || key === '/' || key === 'p') {
      return true;
    }
  }

  // Outline, focus mode, quick open and reopen closed tab.
  return shift && (['KeyL', 'KeyF', 'KeyO', 'KeyT'].includes(code) || ['l', 'f', 'o', 't'].includes(key));
}

/**
 * Native text-field editing chords that must keep their browser default
 * inside the find/replace fields. They are stopped from reaching the editor's
 * formatting shortcuts above but are not `preventDefault`ed.
 */
function isNativeFieldEditingShortcut(event: KeyboardEvent): boolean {
  const code = event.code || '';
  const key = event.key;
  const editingCodes = [
    'Backspace',
    'Delete',
    'ArrowLeft',
    'ArrowRight',
    'ArrowUp',
    'ArrowDown',
    'Home',
    'End',
    'PageUp',
    'PageDown',
  ];
  if (editingCodes.includes(code) || editingCodes.includes(key)) return true;

  // Undo / redo (Ctrl+Shift+Z is native redo too).
  if (code === 'KeyZ' || code === 'KeyY' || key.toLowerCase() === 'z' || key.toLowerCase() === 'y') {
    return true;
  }
  // Select-all / copy / cut / paste stay native; shift variants are not
  // editor-bound and are blocked like other non-app chords.
  if (!event.shiftKey) {
    if (code === 'KeyA' || code === 'KeyC' || code === 'KeyX' || code === 'KeyV') return true;
    if (['a', 'c', 'x', 'v'].includes(key.toLowerCase())) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Small DOM helpers (no innerHTML anywhere: every node is built explicitly)
// ---------------------------------------------------------------------------

const SVG_NS = 'http://www.w3.org/2000/svg';

const ICON_CHEVRON_RIGHT = ['m9 5.5 6.5 6.5L9 18.5'] as const;
const ICON_CHEVRON_UP = ['m5.5 14.5 6.5-6.5 6.5 6.5'] as const;
const ICON_CHEVRON_DOWN = ['m5.5 9.5 6.5 6.5 6.5-6.5'] as const;
const ICON_CLOSE = ['m6 6 12 12M18 6 6 18'] as const;
const REPLACEMENT_TOO_LONG = '替换结果过长，请缩短替换内容或减少匹配数量';

function createButton(action: FindAction, className: string): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `find-bar__btn ${className}`.trim();
  button.dataset.findAction = action;
  return button;
}

function appendIcon(button: HTMLButtonElement, paths: readonly string[], size: number): void {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  for (const definition of paths) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', definition);
    svg.appendChild(path);
  }
  button.appendChild(svg);
}

function createTextInput(id: string, placeholder: string, ariaLabel: string): HTMLInputElement {
  const input = document.createElement('input');
  input.type = 'text';
  input.id = id;
  input.className = 'find-bar__input';
  input.placeholder = placeholder;
  input.setAttribute('aria-label', ariaLabel);
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('autocapitalize', 'off');
  input.setAttribute('autocorrect', 'off');
  input.setAttribute('spellcheck', 'false');
  input.setAttribute('enterkeyhint', 'search');
  return input;
}

function chooseActiveIndex(matches: readonly FindMatch[], anchor: number): number {
  if (matches.length === 0) return -1;
  const safeAnchor = Number.isFinite(anchor) ? anchor : 0;
  const index = matches.findIndex(match => match.from >= safeAnchor);
  return index >= 0 ? index : 0;
}

function previewValue(text: string): HTMLSpanElement {
  const span = document.createElement('span');
  span.className = 'find-bar__sample';
  span.dir = 'auto';
  const excerpt = text.length > 160 ? text.slice(0, 160) + '…' : text;
  span.textContent = excerpt.replace(/\n/g, '↵').replace(/\t/g, '⇥');
  return span;
}

/**
 * Replace one rich-text match while preserving marks, following the same
 * inheritance rules as ProseMirror's own `insertText`/typing:
 * - partial or whole replacement inside bold/italic/link/code keeps that mark;
 * - marks are taken from the first character of the replaced range (so a range
 *   that starts inside a mark extends it; a range starting in plain text stays
 *   plain even when it runs into a marked span);
 * - marks that are not allowed across the range are dropped by ProseMirror's
 *   `marksAcross`, so no illegal/duplicate mark combination is invented.
 * The editor's `storedMarks` are intentionally ignored: a pending formatting
 * toggle at the caret must not leak into an arbitrary match elsewhere.
 * An empty replacement deletes the range, which naturally removes its marks.
 */
function replaceRichMatch(
  tr: Transaction,
  editor: Editor,
  match: FindMatch,
  replacement: string,
): Transaction {
  // A regex identity replacement such as $& must preserve mixed inline marks.
  if (match.captures?.[0] === replacement) return tr;
  if (replacement.length === 0) return tr.delete(match.from, match.to);
  const $from = tr.doc.resolve(match.from);
  const $to = tr.doc.resolve(match.to);
  const marks =
    match.from === match.to
      ? $from.marks()
      : $from.marksAcross($to) ?? $from.marks();
  return tr.replaceRangeWith(match.from, match.to, editor.schema.text(replacement, marks));
}

export interface RevealScrollMetrics {
  readonly viewportHeight: number;
  readonly currentScrollTop: number;
  readonly maxScrollTop: number;
  /** Match box relative to the editor's visible content viewport. */
  readonly top: number;
  readonly bottom: number;
}

/**
 * Compute the scrollTop that reveals a match rect without jumping when it is
 * already fully visible. Off-screen matches are placed in a comfortable band
 * (30% from the top) and clamped to the scrollable range. Pure so the soft-wrap
 * scroll policy can be unit-tested without layout.
 */
export function computeRevealScrollTop(
  metrics: RevealScrollMetrics,
  targetRatio = 0.3,
): number {
  const viewport = metrics.viewportHeight;
  const maxScroll = Math.max(0, Number.isFinite(metrics.maxScrollTop) ? metrics.maxScrollTop : 0);
  const current = Math.min(maxScroll, Math.max(0, Number.isFinite(metrics.currentScrollTop) ? metrics.currentScrollTop : 0));
  if (!(viewport > 0)) return current;
  const { top, bottom } = metrics;
  if (!Number.isFinite(top) || !Number.isFinite(bottom)) return current;
  // Already fully visible anywhere in the viewport: never move the viewport.
  if (top >= 0 && bottom <= viewport) return current;
  const ratio = Math.min(0.9, Math.max(0.05, Number.isFinite(targetRatio) ? targetRatio : 0.3));
  const targetTop = viewport * ratio;
  const next = current + top - targetTop;
  return Math.min(maxScroll, Math.max(0, next));
}

// ---------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------

export class FindReplaceController implements FindBarWindowParticipant {
  private readonly options: FindReplaceOptions;

  private readonly root: HTMLDivElement;
  private readonly queryInput: HTMLInputElement;
  private readonly replaceInput: HTMLInputElement;
  private readonly replaceRow: HTMLDivElement;
  private readonly countEl: HTMLSpanElement;
  private readonly replaceToggleBtn: HTMLButtonElement;
  private readonly previousBtn: HTMLButtonElement;
  private readonly nextBtn: HTMLButtonElement;
  private readonly caseBtn: HTMLButtonElement;
  private readonly wholeWordBtn: HTMLButtonElement;
  private readonly regexBtn: HTMLButtonElement;
  private readonly feedback: HTMLDivElement;
  private readonly closeBtn: HTMLButtonElement;
  private readonly replaceOneBtn: HTMLButtonElement;
  private readonly replaceAllBtn: HTMLButtonElement;

  private openState = false;
  private disposed = false;
  private replaceVisible = false;
  private caseSensitive = false;
  private wholeWord = false;
  private regex = false;
  private cancelSearch: (() => void) | null = null;
  private searchError = '';

  private matches: FindMatch[] = [];
  private activeIndex = -1;
  private activeMode: FindMode | null = null;
  /** Identity of the ProseMirror doc the current matches were computed for. */
  private richDoc: ProseMirrorNode | null = null;
  /** Raw textarea value the current source matches were computed for. */
  private sourceSnapshot: string | null = null;
  /** True while the textarea selection is the active-match highlight we set. */
  private sourceSelectionSynced = false;

  private internalEditorUpdate = false;
  private internalSourceUpdate = false;
  private previousFocus: HTMLElement | null = null;
  /** Pointer-transparent highlight mirror painted over the source textarea. */
  private sourceOverlay: HTMLDivElement | null = null;
  private sourceOverlayMirror: HTMLDivElement | null = null;
  private overlayTextarea: HTMLTextAreaElement | null = null;
  private overlayResizeObserver: ResizeObserver | null = null;
  private overlayThemeObserver: MutationObserver | null = null;

  constructor(options: FindReplaceOptions) {
    this.options = options;

    this.root = document.createElement('div');
    this.root.id = 'find-bar';
    this.root.className = 'find-bar';
    this.root.hidden = true;
    this.root.dataset.replaceOpen = 'false';
    this.root.setAttribute('role', 'search');
    this.root.setAttribute('aria-label', '查找和替换');

    const queryRow = document.createElement('div');
    queryRow.className = 'find-bar__row find-bar__row--query';

    this.replaceToggleBtn = createButton('toggle-replace', 'find-bar__replace-toggle');
    this.replaceToggleBtn.setAttribute('aria-label', '显示替换');
    this.replaceToggleBtn.setAttribute('aria-expanded', 'false');
    this.replaceToggleBtn.setAttribute('aria-controls', 'find-replace-row');
    appendIcon(this.replaceToggleBtn, ICON_CHEVRON_RIGHT, 14);

    this.queryInput = createTextInput('find-query', '查找', '查找内容');

    this.countEl = document.createElement('span');
    this.countEl.id = 'find-count';
    this.countEl.className = 'find-bar__count';
    this.countEl.textContent = '0/0';
    this.countEl.dataset.state = 'idle';
    this.countEl.setAttribute('role', 'status');
    this.countEl.setAttribute('aria-live', 'polite');
    this.countEl.setAttribute('aria-atomic', 'true');
    this.countEl.setAttribute('aria-label', '没有匹配');

    this.previousBtn = createButton('previous', 'find-bar__icon-btn');
    this.previousBtn.setAttribute('aria-label', '上一个匹配');
    this.previousBtn.setAttribute('title', '上一个匹配 (Shift+Enter)');
    appendIcon(this.previousBtn, ICON_CHEVRON_UP, 15);

    this.nextBtn = createButton('next', 'find-bar__icon-btn');
    this.nextBtn.setAttribute('aria-label', '下一个匹配');
    this.nextBtn.setAttribute('title', '下一个匹配 (Enter)');
    appendIcon(this.nextBtn, ICON_CHEVRON_DOWN, 15);

    this.caseBtn = createButton('toggle-case', 'find-bar__toggle find-bar__toggle--case');
    this.caseBtn.textContent = 'Aa';
    this.caseBtn.setAttribute('aria-label', '区分大小写');
    this.caseBtn.setAttribute('title', '区分大小写');
    this.caseBtn.setAttribute('aria-pressed', 'false');

    this.wholeWordBtn = createButton('toggle-whole-word', 'find-bar__toggle find-bar__toggle--word');
    this.wholeWordBtn.textContent = '全词';
    this.wholeWordBtn.setAttribute('aria-label', '全词匹配');
    this.wholeWordBtn.setAttribute('title', '全词匹配');
    this.wholeWordBtn.setAttribute('aria-pressed', 'false');

    this.regexBtn = createButton('toggle-regex', 'find-bar__toggle find-bar__toggle--regex');
    this.regexBtn.textContent = '.*';
    this.regexBtn.setAttribute('aria-label', '正则表达式');
    this.regexBtn.setAttribute('aria-keyshortcuts', 'Alt+R');
    this.regexBtn.title = `正则表达式 (${formatShortcut('Alt+R')})`;

    this.closeBtn = createButton('close', 'find-bar__icon-btn');
    this.closeBtn.setAttribute('aria-label', '关闭查找');
    this.closeBtn.setAttribute('title', '关闭 (Esc)');
    appendIcon(this.closeBtn, ICON_CLOSE, 15);

    queryRow.append(
      this.replaceToggleBtn,
      this.queryInput,
      this.countEl,
      this.previousBtn,
      this.nextBtn,
      this.caseBtn,
      this.wholeWordBtn,
      this.regexBtn,
      this.closeBtn,
    );

    this.replaceRow = document.createElement('div');
    this.replaceRow.id = 'find-replace-row';
    this.replaceRow.className = 'find-bar__row find-bar__row--replace';
    this.replaceRow.hidden = true;

    this.replaceInput = createTextInput('replace-query', '替换为', '替换为');

    this.replaceOneBtn = createButton('replace-one', 'find-bar__btn--text');
    this.replaceOneBtn.textContent = '替换';
    this.replaceOneBtn.setAttribute('aria-label', '替换当前匹配');
    this.replaceOneBtn.setAttribute('title', '替换当前匹配 (Enter)');

    this.replaceAllBtn = createButton('replace-all', 'find-bar__btn--text');
    this.replaceAllBtn.textContent = '全部替换';
    this.replaceAllBtn.setAttribute('aria-label', '全部替换');
    this.replaceAllBtn.setAttribute('title', '全部替换');

    this.replaceRow.append(this.replaceInput, this.replaceOneBtn, this.replaceAllBtn);

    this.feedback = document.createElement('div');
    this.feedback.id = 'find-feedback';
    this.feedback.className = 'find-bar__feedback';
    this.feedback.setAttribute('role', 'status');
    this.queryInput.setAttribute('aria-describedby', this.feedback.id);
    this.replaceInput.setAttribute('aria-describedby', this.feedback.id);
    this.root.append(queryRow, this.replaceRow, this.feedback);

    const host = options.mount ?? (typeof document !== 'undefined' ? document.body : null);
    if (host) host.appendChild(this.root);

    this.root.addEventListener('keydown', this.handleRootKeyDown);
    this.root.addEventListener('click', this.handleRootClick);
    this.root.addEventListener('mousedown', this.handleRootMouseDown);
    this.queryInput.addEventListener('input', this.handleQueryInput);
    this.replaceInput.addEventListener('input', this.updatePreview);
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', this.handleViewportResize);
    }
    // Theme switches only change attributes on <html>; the textarea's font
    // metrics (line-height, padding) can change with them, so refresh the
    // mirror's copied metrics when that happens.
    if (
      typeof MutationObserver !== 'undefined' &&
      typeof document !== 'undefined' &&
      document.documentElement
    ) {
      this.overlayThemeObserver = new MutationObserver(() => this.refreshSourceOverlayMetrics());
      this.overlayThemeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme', 'class', 'style'],
      });
    }
    activeBarControllers.add(this);

    this.syncReplaceUi();
    this.updateUi();
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  get isOpen(): boolean {
    return this.openState;
  }

  /** Number of matches in the current mode (0 when closed / no query). */
  get matchCount(): number {
    return this.matches.length;
  }

  /** Zero-based active match index, or -1 when there is no match. */
  get activeMatchIndex(): number {
    return this.activeIndex;
  }

  open(mode: OpenMode = 'find'): void {
    if (this.disposed) return;

    if (this.openState) {
      // Already open: Ctrl/Cmd+H reveals the replace row, Ctrl/Cmd+F just
      // returns to the query field. The original focus target is kept.
      if (mode === 'replace') this.setReplaceVisible(true, false);
      this.focusQuery(true);
      return;
    }

    this.openState = true;
    this.replaceVisible = mode === 'replace';
    this.syncReplaceUi();

    const active = typeof document !== 'undefined' ? document.activeElement : null;
    this.previousFocus =
      active instanceof HTMLElement && active !== document.body && !this.root.contains(active)
        ? active
        : null;

    const selected = this.captureSelectionText();
    if (selected !== null) {
      // A selection is verbatim text, even if the previous search used regex.
      this.regex = false;
      this.queryInput.value = selected;
    }

    this.root.hidden = false;

    const resolvedMode = this.resolveMode();
    const anchor = this.currentAnchor(resolvedMode);
    this.recompute(anchor, { scroll: true, selectSource: true });
    this.focusQuery(true);
  }

  close(restoreFocus = true): void {
    if (!this.openState) return;

    this.openState = false;
    this.resetSearch();
    this.matches = [];
    this.activeIndex = -1;
    this.activeMode = null;
    this.richDoc = null;
    this.sourceSnapshot = null;
    this.sourceSelectionSynced = false;
    this.hideSourceOverlay();

    const editor = this.resolveEditor();
    if (editor) clearSearchHighlights(editor);

    this.updateUi();
    this.root.hidden = true;

    const previous = this.previousFocus;
    this.previousFocus = null;
    if (restoreFocus) {
      this.restoreFocusTo(previous, editor);
    }
  }

  /** Reset and recompute after the app switches between WYSIWYG and source. */
  handleModeChange(): void {
    if (this.disposed) return;

    const editor = this.resolveEditor();
    if (editor) clearSearchHighlights(editor);

    this.matches = [];
    this.activeIndex = -1;
    this.activeMode = null;
    this.richDoc = null;
    this.sourceSnapshot = null;
    this.sourceSelectionSynced = false;
    this.hideSourceOverlay();

    if (!this.openState) {
      this.updateUi();
      return;
    }

    const mode = this.resolveMode();
    this.recompute(this.currentAnchor(mode), { scroll: true, selectSource: true });
  }

  /** The editor changed externally (typing, commands, undo…). */
  handleEditorUpdate(): void {
    if (this.disposed || this.internalEditorUpdate || !this.openState) return;
    if (this.resolveMode() !== 'wysiwyg') return;

    const editor = this.resolveEditor();
    // Our own replaces recompute immediately before returning; a deferred or
    // duplicated onUpdate for that same document must not reset the active
    // match chosen by the replacement.
    if (editor && this.activeMode === 'wysiwyg' && this.richDoc === editor.state.doc) return;

    const anchor = editor ? editor.state.selection.from : 0;
    this.recompute(anchor, { scroll: false, selectSource: true });
  }

  /** Raw source textarea received an input event (external or programmatic). */
  handleSourceInput(): void {
    if (this.disposed || this.internalSourceUpdate || !this.openState) return;
    if (this.resolveMode() !== 'source') return;

    const textarea = this.resolveTextarea();
    if (!textarea) {
      this.resetSearch();
      this.matches = [];
      this.activeIndex = -1;
      this.sourceSnapshot = null;
      this.sourceSelectionSynced = false;
      this.hideSourceOverlay();
      this.updateUi();
      return;
    }

    // If the raw value and our active-match selection are already in sync
    // there is nothing new to recompute (this also absorbs a deferred input
    // notification from our own replaceCurrent/replaceAll dispatch).
    const active = this.matches[this.activeIndex];
    const stillSynced =
      this.sourceSelectionSynced &&
      active !== undefined &&
      textarea.selectionStart === active.from &&
      textarea.selectionEnd === active.to;
    if (this.activeMode === 'source' && this.sourceSnapshot === textarea.value && stillSynced) {
      return;
    }

    // Never move the user's caret while they are editing raw source: recompute
    // the match list around it, but leave the native selection untouched.
    this.recompute(textarea.selectionStart, { scroll: false, selectSource: false });
  }

  findNext(): void {
    if (this.disposed || !this.openState) return;

    if (this.activeMode === 'source') {
      const textarea = this.resolveTextarea();
      if (!textarea) return;
      this.ensureSourceFresh(textarea);
      const total = this.matches.length;
      if (total === 0) return;

      if (this.sourceSelectionSynced) {
        this.activeIndex = (this.activeIndex + 1) % total;
      } else if (this.activeIndex < 0 || this.activeIndex >= total) {
        this.activeIndex = 0;
      }
      // When the native selection was the user's own caret (after editing in
      // the textarea), the first Enter selects the nearest match instead of
      // skipping it; later Enters advance normally.
      this.applySourceSelection(textarea, this.activeIndex);
      this.renderSourceOverlay(textarea);
      this.scrollSourceMatchIntoView(textarea, this.activeIndex);
      this.updateUi();
      return;
    }

    if (this.activeMode === 'wysiwyg') {
      const editor = this.resolveEditor();
      if (!editor) return;
      this.ensureRichFresh(editor);
      const total = this.matches.length;
      if (total === 0) return;

      this.activeIndex = this.activeIndex < 0 ? 0 : (this.activeIndex + 1) % total;
      this.pushRichHighlights(editor, true);
      this.updateUi();
    }
  }

  findPrevious(): void {
    if (this.disposed || !this.openState) return;

    if (this.activeMode === 'source') {
      const textarea = this.resolveTextarea();
      if (!textarea) return;
      this.ensureSourceFresh(textarea);
      const total = this.matches.length;
      if (total === 0) return;

      this.activeIndex = this.activeIndex <= 0 ? total - 1 : this.activeIndex - 1;
      this.applySourceSelection(textarea, this.activeIndex);
      this.renderSourceOverlay(textarea);
      this.scrollSourceMatchIntoView(textarea, this.activeIndex);
      this.updateUi();
      return;
    }

    if (this.activeMode === 'wysiwyg') {
      const editor = this.resolveEditor();
      if (!editor) return;
      this.ensureRichFresh(editor);
      const total = this.matches.length;
      if (total === 0) return;

      this.activeIndex = this.activeIndex <= 0 ? total - 1 : this.activeIndex - 1;
      this.pushRichHighlights(editor, true);
      this.updateUi();
    }
  }

  /**
   * Replace the active match using the previewed replacement. Returns true
   * when an edit was made. After replacement the active match follows the next
   * remaining occurrence at/after the edit end (wrapping when necessary).
   */
  replaceCurrent(): boolean {
    if (this.disposed || !this.openState) return false;
    if (this.queryInput.value.length === 0) return false;

    const mode = this.activeMode ?? this.resolveMode();
    if (!mode) return false;
    if (mode === 'wysiwyg') {
      const editor = this.resolveEditor();
      if (!editor) return false;
      this.ensureRichFresh(editor);
      const match = this.matches[this.activeIndex];
      if (!match) return false;
      const replacement = expandReplacement(match, this.replaceInput.value);
      if (replacement === null) return false;

      try {
        let tr = editor.state.tr;
        tr = replaceRichMatch(tr, editor, match, replacement);
        tr = closeHistory(tr);
        this.internalEditorUpdate = true;
        try {
          editor.view.dispatch(tr);
        } finally {
          this.internalEditorUpdate = false;
        }
      } catch {
        return false;
      }

      this.recompute(match.from + replacement.length, { scroll: true, selectSource: true });
      return true;
    }

    const textarea = this.resolveTextarea();
    if (!textarea) return false;
    this.ensureSourceFresh(textarea);
    const match = this.matches[this.activeIndex];
    if (!match) return false;
    const replacement = expandReplacement(match, this.replaceInput.value);
    if (replacement === null) return false;

    // Native editing pipeline (execCommand insertText on a focused textarea)
    // keeps this replacement as its own undo step and preserves earlier typing
    // history. The explicit setRangeText fallback is only used when the engine
    // lacks that path, and then `onFallback` tells the user undo is unavailable.
    let outcome: TextareaEditResult | null = null;
    this.internalSourceUpdate = true;
    try {
      outcome = replaceTextareaRangeUndoable(textarea, match.from, match.to, replacement, {
        fallback: 'setRangeText',
        onFallback: info => this.notifySourceEditFallback(info),
      });
    } catch {
      outcome = null;
    } finally {
      this.internalSourceUpdate = false;
    }
    if (!outcome?.applied) return false;
    if (outcome.method === 'execCommand') this.clearFindFieldUndoHistory();

    const editEnd = match.from + replacement.length;
    this.recompute(editEnd, { scroll: true, selectSource: true });
    if (this.matches.length === 0) {
      this.collapseSourceCaret(textarea, editEnd);
    }
    return true;
  }

  /**
   * Replace every non-overlapping match in one edit (one ProseMirror
   * transaction / one textarea.setRangeText + bubbling input event). Returns
   * the number of replacements. Reports via onToast: `已替换 N 处`, or
   * `未找到匹配项` when the query has no match.
   */
  replaceAll(): number {
    if (this.disposed || !this.openState) return 0;
    const query = this.queryInput.value;
    if (query.length === 0) return 0;

    const mode = this.activeMode ?? this.resolveMode();
    if (!mode) return 0;
    if (this.cancelSearch || this.searchError) return 0;

    if (mode === 'wysiwyg') {
      const editor = this.resolveEditor();
      if (!editor) return 0;
      this.ensureRichFresh(editor);
      if (this.cancelSearch) return 0;
      const targets = this.matches.slice();
      const count = targets.length;
      if (count === 0) {
        this.emitToast('未找到匹配项');
        return 0;
      }

      const replacements = expandAllReplacements(targets, this.replaceInput.value);
      if (!replacements) {
        this.emitToast(REPLACEMENT_TOO_LONG);
        return 0;
      }
      try {
        let tr = editor.state.tr;
        // Right-to-left: each replacement changes length only after earlier
        // positions, so the remaining (left) ranges stay valid.
        for (let index = count - 1; index >= 0; index -= 1) {
          tr = replaceRichMatch(tr, editor, targets[index], replacements[index]);
        }
        tr = closeHistory(tr);
        this.internalEditorUpdate = true;
        try {
          editor.view.dispatch(tr);
        } finally {
          this.internalEditorUpdate = false;
        }
      } catch {
        return 0;
      }

      this.recompute(0, { scroll: false, selectSource: true });
      this.emitToast(`已替换 ${count} 处`);
      return count;
    }

    const textarea = this.resolveTextarea();
    if (!textarea) return 0;
    this.ensureSourceFresh(textarea);
    if (this.cancelSearch) return 0;
    const targets = this.matches.slice();
    const count = targets.length;
    if (count === 0) {
      this.emitToast('未找到匹配项');
      return 0;
    }

    const replacements = expandAllReplacements(targets, this.replaceInput.value);
    if (!replacements) {
      this.emitToast(REPLACEMENT_TOO_LONG);
      return 0;
    }
    const oldValue = textarea.value;
    let nextValue = '';
    let cursor = 0;
    for (const [index, match] of targets.entries()) {
      nextValue += oldValue.slice(cursor, match.from) + replacements[index];
      cursor = match.to;
    }
    nextValue += oldValue.slice(cursor);

    // Replace the whole raw value as one native undoable edit so Ctrl+Z
    // restores the entire previous document and prior typing history remains.
    let outcome: TextareaEditResult | null = null;
    this.internalSourceUpdate = true;
    try {
      outcome = replaceWholeTextareaUndoable(textarea, nextValue, {
        fallback: 'setRangeText',
        onFallback: info => this.notifySourceEditFallback(info),
      });
    } catch {
      outcome = null;
    } finally {
      this.internalSourceUpdate = false;
    }
    if (!outcome?.applied) return 0;
    if (outcome.method === 'execCommand') this.clearFindFieldUndoHistory();

    this.recompute(0, { scroll: false, selectSource: true });
    if (this.matches.length === 0) {
      this.collapseSourceCaret(textarea, textarea.selectionStart);
    }
    this.emitToast(`已替换 ${count} 处`);
    return count;
  }

  dispose(): void {
    if (this.disposed) return;
    this.close(false);
    this.disposed = true;

    this.root.removeEventListener('keydown', this.handleRootKeyDown);
    this.root.removeEventListener('click', this.handleRootClick);
    this.root.removeEventListener('mousedown', this.handleRootMouseDown);
    this.queryInput.removeEventListener('input', this.handleQueryInput);
    this.replaceInput.removeEventListener('input', this.updatePreview);
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', this.handleViewportResize);
    }
    this.overlayThemeObserver?.disconnect();
    this.overlayThemeObserver = null;
    this.hideSourceOverlay();
    this.sourceOverlay?.remove();
    this.sourceOverlay = null;
    this.sourceOverlayMirror = null;
    activeBarControllers.delete(this);

    this.root.remove();
    this.previousFocus = null;
  }

  // -------------------------------------------------------------------------
  // Window-capture guard (see note above)
  // -------------------------------------------------------------------------

  containsEventTarget(target: EventTarget | null): boolean {
    return typeof Node !== 'undefined' && target instanceof Node && this.root.contains(target);
  }

  handleWindowKeyDownCapture(event: KeyboardEvent): void {
    if (!this.openState || this.disposed) return;
    if (event.isComposing || event.keyCode === 229) return;

    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();

    if (mod && !event.altKey) {
      // Ctrl/Cmd+F / H without Shift are handled by the bar itself.
      if (!event.shiftKey && (key === 'f' || key === 'h')) {
        event.preventDefault();
        event.stopImmediatePropagation();
        this.open(key === 'f' ? 'find' : 'replace');
        return;
      }

      // Real file/view/tab commands stay available to the application.
      if (isAppLevelShortcut(event)) return;

      // Everything else belongs to the editor's formatting shortcuts or the
      // browser. Never let it reach the app's window-capture handler.
      event.stopImmediatePropagation();

      // Native text editing (select-all, clipboard, undo/redo, word/line
      // navigation) keeps its default inside the focused field.
      if (isNativeFieldEditingShortcut(event)) return;

      // Editor formatting chords (Ctrl+B/I/E/K/T/1…6, Alt+Shift+5, shifted
      // variants such as Ctrl+Shift+Q/K/X/I, Ctrl+Shift+W, Ctrl+Shift+H…)
      // have no useful default in a text field and could trigger browser/WebView
      // actions (close window, new tab, print, …), so cancel them explicitly.
      event.preventDefault();
      return;
    }

    if (event.altKey && event.shiftKey && (event.code === 'Digit5' || event.key === '5')) {
      event.stopImmediatePropagation();
      event.preventDefault();
    }
  }

  // -------------------------------------------------------------------------
  // DOM event handlers
  // -------------------------------------------------------------------------

  private handleRootKeyDown = (event: KeyboardEvent): void => {
    if (event.isComposing || event.keyCode === 229) return;

    // Never let a keystroke typed in the bar bubble into editor-level
    // handlers. The window-level guard above stops capture listeners.
    event.stopPropagation();

    if (
      event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
      (event.code === 'KeyR' || event.key.toLowerCase() === 'r')
    ) {
      event.preventDefault();
      if (!event.repeat) this.toggleRegex();
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      this.close(true);
      return;
    }

    if (event.key === 'Enter') {
      if (event.target === this.queryInput) {
        event.preventDefault();
        if (event.shiftKey) this.findPrevious();
        else this.findNext();
        return;
      }
      if (event.target === this.replaceInput) {
        event.preventDefault();
        // Replace the current match; the controller already advances the
        // active highlight to the next remaining match.
        this.replaceCurrent();
        return;
      }
      return;
    }

    if (event.key === 'F3') {
      event.preventDefault();
      if (event.shiftKey) this.findPrevious();
      else this.findNext();
      return;
    }

    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
      const key = event.key.toLowerCase();
      if (key === 'f' || key === 'h') {
        event.preventDefault();
        this.open(key === 'f' ? 'find' : 'replace');
      }
    }
  };

  private handleRootMouseDown = (event: MouseEvent): void => {
    const target = event.target;
    if (target instanceof Element && target.closest('[data-find-action]')) {
      // Keep keyboard focus in whichever field is being typed in while a
      // toolbar button is clicked; keyboard focus (Tab) is unaffected.
      event.preventDefault();
    }
  };

  private handleRootClick = (event: MouseEvent): void => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const button = target.closest<HTMLButtonElement>('[data-find-action]');
    if (!button || !this.root.contains(button) || button.disabled) return;

    switch (button.dataset.findAction) {
      case 'previous':
        this.findPrevious();
        break;
      case 'next':
        this.findNext();
        break;
      case 'toggle-case':
        this.toggleCase();
        break;
      case 'toggle-whole-word':
        this.toggleWholeWord();
        break;
      case 'toggle-regex':
        this.toggleRegex();
        break;
      case 'toggle-replace':
        this.setReplaceVisible(!this.replaceVisible, !this.replaceVisible);
        break;
      case 'close':
        this.close(true);
        break;
      case 'replace-one':
        this.replaceCurrent();
        break;
      case 'replace-all':
        this.replaceAll();
        break;
      default:
        break;
    }
  };

  private handleQueryInput = (): void => {
    if (this.disposed || !this.openState) return;
    const mode = this.resolveMode();
    this.recompute(this.currentAnchor(mode), { scroll: true, selectSource: true });
  };

  // -------------------------------------------------------------------------
  // Field / focus helpers
  // -------------------------------------------------------------------------

  private focusQuery(select: boolean): void {
    try {
      this.queryInput.focus({ preventScroll: true });
    } catch {
      this.queryInput.focus();
    }
    if (select) {
      try {
        this.queryInput.select();
      } catch {
        // Selection is a convenience; focus already succeeded.
      }
    }
  }

  private focusReplace(): void {
    try {
      this.replaceInput.focus({ preventScroll: true });
    } catch {
      this.replaceInput.focus();
    }
  }

  private syncReplaceUi(): void {
    this.replaceRow.hidden = !this.replaceVisible;
    this.root.dataset.replaceOpen = String(this.replaceVisible);
    this.replaceToggleBtn.setAttribute('aria-expanded', String(this.replaceVisible));
    this.replaceToggleBtn.setAttribute('aria-label', this.replaceVisible ? '隐藏替换' : '显示替换');
    this.replaceToggleBtn.setAttribute('title', this.replaceVisible ? '隐藏替换栏' : `替换 (${formatShortcut('Ctrl+H')})`);
  }

  private setReplaceVisible(visible: boolean, focusField: boolean): void {
    const changed = this.replaceVisible !== visible;
    this.replaceVisible = visible;
    this.syncReplaceUi();
    this.updatePreview();
    if (!changed) {
      if (visible && focusField) this.focusReplace();
      return;
    }

    if (visible) {
      this.handleViewportResize();
      if (focusField) this.focusReplace();
      return;
    }

    const active = typeof document !== 'undefined' ? document.activeElement : null;
    if (active instanceof Node && this.replaceRow.contains(active)) {
      try {
        this.queryInput.focus({ preventScroll: true });
      } catch {
        this.queryInput.focus();
      }
    }
  }

  private restoreFocusTo(previous: HTMLElement | null, editor: Editor | null): void {
    if (previous?.isConnected && previous !== editor?.view.dom) {
      try {
        previous.focus({ preventScroll: true });
        if (document.activeElement === previous) return;
      } catch {
        // Fall through to the editor / textarea.
      }
    }

    const mode = this.resolveMode();
    if (mode === 'source') {
      const textarea = this.resolveTextarea();
      if (textarea) {
        try {
          textarea.focus({ preventScroll: true });
        } catch {
          try {
            textarea.focus();
          } catch {
            // No focusable target; closing still succeeds.
          }
        }
      }
      return;
    }

    if (mode === 'wysiwyg' && editor) {
      try {
        // Let ProseMirror restore its selection without revealing a distant caret.
        editor.view.focus();
      } catch {
        // No focusable target; closing still succeeds.
      }
    }
  }

  /** Text to prefill from a single-line, non-empty editor/textarea selection. */
  private captureSelectionText(): string | null {
    const mode = this.resolveMode();
    if (mode === 'source') {
      const textarea = this.resolveTextarea();
      if (!textarea) return null;
      const { selectionStart, selectionEnd } = textarea;
      if (selectionEnd <= selectionStart) return null;
      const text = textarea.value.slice(selectionStart, selectionEnd);
      if (!text || /[\r\n]/.test(text)) return null;
      return text;
    }

    if (mode === 'wysiwyg') {
      const editor = this.resolveEditor();
      if (!editor) return null;
      const { from, to, empty, $from, $to } = editor.state.selection;
      if (empty || to <= from) return null;
      if (!$from.parent.isTextblock || !$from.sameParent($to)) return null;

      let hasNonTextInline = false;
      editor.state.doc.nodesBetween(from, to, node => {
        if (node.isInline && !node.isText) hasNonTextInline = true;
      });
      if (hasNonTextInline) return null;

      let text = '';
      try {
        text = editor.state.doc.textBetween(from, to);
      } catch {
        return null;
      }
      if (!text || /[\r\n]/.test(text)) return null;
      return text;
    }

    return null;
  }

  // -------------------------------------------------------------------------
  // Capability resolution (every getter is treated as optional / fallible)
  // -------------------------------------------------------------------------

  private resolveMode(): FindMode | null {
    try {
      const mode = this.options.getMode();
      return mode === 'wysiwyg' || mode === 'source' ? mode : null;
    } catch {
      return null;
    }
  }

  private resolveEditor(): Editor | null {
    try {
      const editor = this.options.getEditor();
      return isUsableEditor(editor) ? editor : null;
    } catch {
      return null;
    }
  }

  private resolveTextarea(): HTMLTextAreaElement | null {
    try {
      const textarea = this.options.getSourceTextarea();
      if (!textarea) return null;
      if (
        typeof textarea.value !== 'string' ||
        typeof textarea.setSelectionRange !== 'function' ||
        typeof textarea.setRangeText !== 'function'
      ) {
        return null;
      }
      return textarea;
    } catch {
      return null;
    }
  }

  private findOptions(): FindOptions {
    return { caseSensitive: this.caseSensitive, wholeWord: this.wholeWord };
  }

  private currentAnchor(mode: FindMode | null): number {
    if (mode === 'source') {
      const textarea = this.resolveTextarea();
      return textarea ? textarea.selectionStart : 0;
    }
    if (mode === 'wysiwyg') {
      const editor = this.resolveEditor();
      return editor ? editor.state.selection.from : 0;
    }
    return 0;
  }

  private optionAnchor(): number {
    const mode = this.resolveMode();
    const active = this.matches[this.activeIndex];
    if (active) return active.from;
    return this.currentAnchor(mode);
  }

  // -------------------------------------------------------------------------
  // Search + rendering
  // -------------------------------------------------------------------------

  private resetSearch(): void {
    this.cancelSearch?.();
    this.cancelSearch = null;
    this.searchError = '';
  }

  private recompute(
    anchor: number,
    options: { scroll?: boolean; selectSource?: boolean } = {},
  ): void {
    this.resetSearch();
    const previous = this.sourceSelectionSynced ? this.matches[this.activeIndex] : null;
    const mode = this.resolveMode();
    const query = this.queryInput.value;
    const editor = mode === 'wysiwyg' ? this.resolveEditor() : null;
    const doc = editor?.state.doc;
    const textarea = mode === 'source' ? this.resolveTextarea() : null;
    const source = textarea?.value;

    this.activeMode = mode;
    this.richDoc = doc ?? null;
    this.sourceSnapshot = source ?? null;
    this.sourceSelectionSynced = false;

    const render = (found: FindMatch[], selectSource = options.selectSource !== false): void => {
      this.matches = found;
      this.activeIndex = chooseActiveIndex(found, anchor);
      this.updateUi();
      if (editor) {
        this.hideSourceOverlay();
        setSearchHighlights(editor, found, this.activeIndex);
        if (options.scroll && found.length) this.scrollRichMatchIntoView(editor);
      } else if (textarea) {
        if (selectSource) {
          if (found.length) this.applySourceSelection(textarea, this.activeIndex);
          else if (previous) this.collapseOwnedSourceSelection(textarea, previous);
        }
        // Paint first so scrolling measures the wrapped line in the mirror.
        this.renderSourceOverlay(textarea);
        if (selectSource && options.scroll && found.length) this.scrollSourceMatchIntoView(textarea, this.activeIndex);
      } else {
        this.hideSourceOverlay();
      }
    };

    if (!mode || !query || (!doc && source === undefined)) {
      render([]);
      return;
    }
    if (!this.regex) {
      render(doc
        ? findRichMatches(doc, query, this.findOptions())
        : findSourceMatches(source ?? '', query, this.findOptions()));
      return;
    }

    const runs = doc ? richSearchRuns(doc) : [{ from: 0, text: source ?? '' }];
    this.cancelSearch = startRegexSearch({ runs, query, ...this.findOptions() }, result => {
      this.cancelSearch = null;
      // A remount or a programmatic edit can precede its input notification.
      if (
        mode !== this.resolveMode() || query !== this.queryInput.value ||
        (editor && (editor !== this.resolveEditor() || doc !== editor.state.doc)) ||
        (textarea && (textarea !== this.resolveTextarea() || source !== textarea.value))
      ) {
        this.recompute(this.currentAnchor(this.resolveMode()), { selectSource: false });
        return;
      }
      if ('error' in result) {
        this.searchError = result.error;
        this.updateUi();
        return;
      }
      // Respect a caret the user moved while waiting for the worker.
      const caretMoved = textarea && (textarea.selectionStart !== start || textarea.selectionEnd !== end);
      render(result.matches, options.selectSource !== false && !caretMoved);
    });
    // Disable replacement and remove stale decorations for the entire job.
    render([]);
    const start = textarea?.selectionStart;
    const end = textarea?.selectionEnd;
  }

  private ensureRichFresh(editor: Editor): void {
    if (this.activeMode !== 'wysiwyg' || this.richDoc !== editor.state.doc) {
      this.recompute(editor.state.selection.from, { scroll: false, selectSource: true });
    }
  }

  private ensureSourceFresh(textarea: HTMLTextAreaElement): void {
    if (this.activeMode !== 'source' || this.sourceSnapshot !== textarea.value) {
      this.recompute(textarea.selectionStart, { scroll: false, selectSource: false });
    }
  }

  private pushRichHighlights(editor: Editor, scroll: boolean): void {
    setSearchHighlights(editor, this.matches, this.activeIndex);
    this.richDoc = editor.state.doc;
    if (scroll && this.activeIndex >= 0) this.scrollRichMatchIntoView(editor);
  }

  private updateUi(): void {
    const total = this.matches.length;
    const hasActive = total > 0 && this.activeIndex >= 0 && this.activeIndex < total;
    this.caseBtn.setAttribute('aria-pressed', String(this.caseSensitive));
    this.wholeWordBtn.setAttribute('aria-pressed', String(this.wholeWord));
    this.regexBtn.setAttribute('aria-pressed', String(this.regex));
    this.queryInput.placeholder = this.regex ? '正则表达式' : '查找';
    this.replaceInput.placeholder = this.regex ? '替换为（$1、$2…）' : '替换为';
    this.queryInput.setAttribute('aria-invalid', String(Boolean(this.searchError)));

    if (this.cancelSearch || this.searchError) {
      const label = this.searchError || '正在查找';
      this.countEl.textContent = this.searchError ? '—' : '…';
      this.countEl.dataset.state = this.searchError ? 'error' : 'pending';
      this.countEl.title = label;
      this.countEl.setAttribute('aria-label', label);
    } else if (hasActive) {
      this.countEl.textContent = `${this.activeIndex + 1}/${total}`;
      this.countEl.dataset.state = 'results';
      this.countEl.removeAttribute('title');
      this.countEl.setAttribute('aria-label', `第 ${this.activeIndex + 1} 个匹配，共 ${total} 个`);
    } else {
      this.countEl.textContent = '0/0';
      const hasQuery = this.queryInput.value.length > 0;
      this.countEl.dataset.state = hasQuery ? 'empty' : 'idle';
      if (hasQuery) {
        this.countEl.setAttribute('title', '无结果');
        this.countEl.setAttribute('aria-label', '无结果');
      } else {
        this.countEl.removeAttribute('title');
        this.countEl.setAttribute('aria-label', '没有匹配');
      }
    }

    const noMatches = !hasActive;
    this.previousBtn.disabled = noMatches;
    this.nextBtn.disabled = noMatches;
    this.updatePreview();
  }

  private updatePreview = (): void => {
    const match = this.matches[this.activeIndex];
    const preview = Boolean(match && this.replaceVisible);
    const replacement = preview ? expandReplacement(match, this.replaceInput.value) : '';
    const error = this.searchError || (replacement === null ? REPLACEMENT_TOO_LONG : '');
    this.replaceOneBtn.disabled = this.replaceAllBtn.disabled = !match || Boolean(error);
    this.feedback.hidden = !error && !preview;
    this.feedback.dataset.state = error ? 'error' : 'preview';
    if (error || !preview || replacement === null) {
      this.feedback.textContent = error;
      return;
    }
    const original = match.captures?.[0] ??
      this.sourceSnapshot?.slice(match.from, match.to) ??
      this.richDoc?.textBetween(match.from, match.to) ?? '';
    this.feedback.replaceChildren(
      '替换预览', previewValue(original), '→', replacement ? previewValue(replacement) : '删除',
    );
  };

  private toggleRegex(): void {
    this.regex = !this.regex;
    this.recompute(this.optionAnchor(), { scroll: true, selectSource: true });
  }

  private toggleCase(): void {
    this.caseSensitive = !this.caseSensitive;
    this.caseBtn.setAttribute('aria-pressed', String(this.caseSensitive));
    this.recompute(this.optionAnchor(), { scroll: true, selectSource: true });
  }

  private toggleWholeWord(): void {
    this.wholeWord = !this.wholeWord;
    this.wholeWordBtn.setAttribute('aria-pressed', String(this.wholeWord));
    this.recompute(this.optionAnchor(), { scroll: true, selectSource: true });
  }

  // -------------------------------------------------------------------------
  // Source-mode selection + scrolling
  // -------------------------------------------------------------------------

  private applySourceSelection(textarea: HTMLTextAreaElement, index: number): void {
    const match = this.matches[index];
    if (!match) return;
    const max = textarea.value.length;
    const from = Math.max(0, Math.min(match.from, max));
    const to = Math.max(from, Math.min(match.to, max));
    try {
      textarea.setSelectionRange(from, to, 'forward');
      this.sourceSelectionSynced = true;
    } catch {
      this.sourceSelectionSynced = false;
      return;
    }
    this.syncSourceOverlayGeometry(textarea);
  }

  private collapseOwnedSourceSelection(textarea: HTMLTextAreaElement, previous: FindMatch): void {
    if (textarea.selectionStart !== previous.from || textarea.selectionEnd !== previous.to) {
      return;
    }
    this.collapseSourceCaret(textarea, this.cancelSearch ? previous.from : previous.to);
  }

  private collapseSourceCaret(textarea: HTMLTextAreaElement, offset: number): void {
    const caret = Math.max(0, Math.min(Number.isFinite(offset) ? offset : 0, textarea.value.length));
    try {
      textarea.setSelectionRange(caret, caret, 'none');
    } catch {
      // Detached / read-only textareas simply keep their previous selection.
    }
    this.sourceSelectionSynced = false;
  }

  /**
   * Native textarea selection marks the active match (and keeps keyboard copy
   * semantics intact) while the mirrored overlay is what visibly tints every
   * match. Reveal the active match using its REAL visual rectangle in the
   * mirror: soft-wrapped long logical lines therefore scroll correctly, not
   * just lines counted by `\n`. Rects are relative to the textarea's visible
   * content viewport at the current scrollTop.
   */
  private measureSourceMatchRect(): { top: number; bottom: number } | null {
    const overlay = this.sourceOverlay;
    if (!overlay || overlay.hidden) return null;
    const active = overlay.querySelector<HTMLElement>('.find-source-match--active');
    if (!active) return null;
    try {
      const overlayRect = overlay.getBoundingClientRect();
      let top: number | undefined;
      let bottom: number | undefined;
      let rects: DOMRect[] = [];
      try {
        rects = Array.from(active.getClientRects());
      } catch {
        rects = [];
      }
      const meaningful = rects.filter(rect => rect.width > 0 || rect.height > 0);
      if (meaningful.length > 0) {
        top = Math.min(...meaningful.map(rect => rect.top));
        bottom = Math.max(...meaningful.map(rect => rect.bottom));
      } else {
        const box = active.getBoundingClientRect();
        if (box.width > 0 || box.height > 0) {
          top = box.top;
          bottom = box.bottom;
        }
      }
      if (top === undefined || bottom === undefined) return null;
      if (!Number.isFinite(top) || !Number.isFinite(bottom) || !Number.isFinite(overlayRect.top)) {
        return null;
      }
      return { top: top - overlayRect.top, bottom: bottom - overlayRect.top };
    } catch {
      return null;
    }
  }

  private fallbackSourceMatchRect(textarea: HTMLTextAreaElement, offset: number): { top: number; bottom: number } | null {
    try {
      const value = textarea.value;
      const target = Math.max(0, Math.min(offset, value.length));
      let line = 0;
      for (let index = 0; index < target; index += 1) {
        if (value.charCodeAt(index) === 10) line += 1;
      }
      const styles =
        typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
          ? window.getComputedStyle(textarea)
          : null;
      const fontSize = Number.parseFloat(styles?.fontSize ?? '') || 14;
      let lineHeight = Number.parseFloat(styles?.lineHeight ?? '');
      if (!Number.isFinite(lineHeight) || lineHeight <= 0) lineHeight = fontSize * 1.7;
      const paddingTop = Number.parseFloat(styles?.paddingTop ?? '') || 0;
      const top = paddingTop + line * lineHeight - textarea.scrollTop;
      return { top, bottom: top + lineHeight };
    } catch {
      return null;
    }
  }

  private scrollSourceMatchIntoView(textarea: HTMLTextAreaElement, index: number): void {
    try {
      const viewport = textarea.clientHeight || 0;
      if (viewport <= 0) return;
      const match = this.matches[index];
      if (!match) return;
      const rect = this.measureSourceMatchRect() ?? this.fallbackSourceMatchRect(textarea, match.from);
      if (!rect) return;
      const maxScrollTop = Math.max(0, textarea.scrollHeight - viewport);
      const next = computeRevealScrollTop(
        {
          viewportHeight: viewport,
          currentScrollTop: textarea.scrollTop,
          maxScrollTop,
          top: rect.top,
          bottom: rect.bottom,
        },
        0.3,
      );
      if (next !== textarea.scrollTop) {
        textarea.scrollTop = next;
      }
      this.syncSourceOverlayGeometry(textarea);
    } catch {
      // Scrolling is best-effort; selection is already in place.
    }
  }

  // -------------------------------------------------------------------------
  // Source-mode mirrored highlight overlay
  // -------------------------------------------------------------------------

  private handleViewportResize = (): void => {
    if (!this.openState) return;
    this.refreshSourceOverlayMetrics();
    if (this.activeIndex < 0 || !this.root.contains(document.activeElement)) return;
    if (this.activeMode === 'source' && this.overlayTextarea) {
      this.scrollSourceMatchIntoView(this.overlayTextarea, this.activeIndex);
    } else if (this.activeMode === 'wysiwyg') {
      const editor = this.resolveEditor();
      if (editor) this.scrollRichMatchIntoView(editor);
    }
  };

  private handleSourceOverlayScroll = (): void => {
    if (this.overlayTextarea) this.syncSourceOverlayGeometry(this.overlayTextarea);
  };

  private refreshSourceOverlayMetrics(): void {
    const textarea = this.overlayTextarea;
    const mirror = this.sourceOverlayMirror;
    if (!textarea || !mirror) return;
    copySourceStyles(textarea, mirror);
    this.syncSourceOverlayGeometry(textarea);
  }

  private ensureSourceOverlay(): HTMLDivElement | null {
    if (this.sourceOverlay) return this.sourceOverlay;
    if (typeof document === 'undefined' || !document.body) return null;
    const overlay = document.createElement('div');
    overlay.className = 'find-source-overlay';
    overlay.setAttribute('aria-hidden', 'true');
    overlay.hidden = true;
    const mirror = document.createElement('div');
    mirror.className = 'find-source-overlay__mirror';
    overlay.appendChild(mirror);
    document.body.appendChild(overlay);
    this.sourceOverlay = overlay;
    this.sourceOverlayMirror = mirror;
    return overlay;
  }

  private detachSourceOverlayTextarea(): void {
    if (this.overlayTextarea) {
      this.overlayTextarea.removeEventListener('scroll', this.handleSourceOverlayScroll);
      this.overlayTextarea = null;
    }
    if (this.overlayResizeObserver) {
      try {
        this.overlayResizeObserver.disconnect();
      } catch {
        // Observer already gone.
      }
      this.overlayResizeObserver = null;
    }
  }

  private hideSourceOverlay(): void {
    if (this.sourceOverlay) {
      this.sourceOverlay.hidden = true;
      this.sourceOverlayMirror?.replaceChildren();
    }
    this.detachSourceOverlayTextarea();
  }

  private bindSourceOverlayTextarea(textarea: HTMLTextAreaElement): void {
    if (this.overlayTextarea === textarea) return;
    this.detachSourceOverlayTextarea();
    this.overlayTextarea = textarea;
    textarea.addEventListener('scroll', this.handleSourceOverlayScroll, { passive: true });
    try {
      if (typeof ResizeObserver !== 'undefined') {
        this.overlayResizeObserver = new ResizeObserver(this.handleViewportResize);
        this.overlayResizeObserver.observe(textarea);
        // Toggling the outline can shift a centred, max-width column without
        // resizing the textarea. Its containing pane still changes width.
        const pane = textarea.closest('.editor-pane');
        if (pane) this.overlayResizeObserver.observe(pane);
      }
    } catch {
      this.overlayResizeObserver = null;
    }
    try {
      const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
      if (fonts && typeof fonts.ready?.then === 'function') {
        void fonts.ready
          .then(() => {
            if (this.overlayTextarea === textarea) this.refreshSourceOverlayMetrics();
          })
          .catch(() => {
            // Font loading metadata is best-effort.
          });
      }
    } catch {
      // `document.fonts` is unavailable in some embedded WebViews.
    }
  }

  private syncSourceOverlayGeometry(textarea: HTMLTextAreaElement): void {
    const overlay = this.sourceOverlay;
    const mirror = this.sourceOverlayMirror;
    if (!overlay || !mirror) return;
    try {
      const rect = textarea.getBoundingClientRect();
      const width = textarea.clientWidth;
      const height = textarea.clientHeight;
      overlay.style.left = `${rect.left + textarea.clientLeft}px`;
      overlay.style.top = `${rect.top + textarea.clientTop}px`;
      overlay.style.width = `${Math.max(0, width)}px`;
      overlay.style.height = `${Math.max(0, height)}px`;
      mirror.style.transform = `translateY(${-textarea.scrollTop}px)`;
      // Headless DOMs and hidden textareas have no paint box; keep the mirror
      // content in sync but do not show anything over a zero-sized target.
      overlay.hidden = !textarea.isConnected || width <= 0 || height <= 0 || rect.width <= 0 || rect.height <= 0;
    } catch {
      overlay.hidden = true;
    }
  }

  /**
   * Paint all source matches (and the stronger active one) in a mirror laid
   * over the real textarea. The mirror shares the textarea's typography,
   * padding, width and scroll offset, so inline highlight backgrounds sit
   * exactly behind each glyph while the real text, caret and native selection
   * remain untouched underneath.
   */
  private renderSourceOverlay(textarea: HTMLTextAreaElement): void {
    if (!this.openState || this.activeMode !== 'source' || this.matches.length === 0) {
      this.hideSourceOverlay();
      return;
    }
    const overlay = this.ensureSourceOverlay();
    const mirror = this.sourceOverlayMirror;
    if (!overlay || !mirror) return;

    this.bindSourceOverlayTextarea(textarea);
    copySourceStyles(textarea, mirror);

    const value = textarea.value;
    const fragment = document.createDocumentFragment();
    let cursor = 0;
    for (let index = 0; index < this.matches.length; index += 1) {
      const match = this.matches[index];
      const from = Math.max(cursor, Math.min(match.from, value.length));
      const to = Math.max(from, Math.min(match.to, value.length));
      if (from > cursor) fragment.appendChild(document.createTextNode(value.slice(cursor, from)));
      if (to > from) {
        const span = document.createElement('span');
        span.className =
          index === this.activeIndex
            ? 'find-source-match find-source-match--active'
            : 'find-source-match';
        span.textContent = value.slice(from, to);
        fragment.appendChild(span);
      }
      cursor = to;
    }
    if (cursor < value.length) fragment.appendChild(document.createTextNode(value.slice(cursor)));
    mirror.replaceChildren(fragment);
    this.syncSourceOverlayGeometry(textarea);
  }

  // -------------------------------------------------------------------------
  // Rich-mode scrolling + toast
  // -------------------------------------------------------------------------

  private scrollRichMatchIntoView(editor: Editor): void {
    try {
      const active = editor.view.dom.querySelector<HTMLElement>('.find-match--active');
      if (!active) return;
      const pane = active.closest<HTMLElement>('.editor-pane');
      if (pane) {
        const rect = active.getBoundingClientRect();
        const origin = pane.getBoundingClientRect().top;
        const next = computeRevealScrollTop({
          viewportHeight: pane.clientHeight,
          currentScrollTop: pane.scrollTop,
          maxScrollTop: pane.scrollHeight - pane.clientHeight,
          top: rect.top - origin,
          bottom: rect.bottom - origin,
        });
        if (next !== pane.scrollTop) pane.scrollTop = next;
      }
      // Tables and code blocks can also scroll horizontally inside the pane.
      active.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    } catch {
      // Layout measurements are unavailable in some headless environments.
    }
  }

  /**
   * Chromium keeps one document-wide native undo timeline across every text
   * field. After a native source replacement, Ctrl+Z on the textarea correctly
   * reverts that replacement first, but subsequent Ctrl+Z presses would walk
   * through invisible, stale undo entries created while typing the query and
   * replacement in the bar before reaching earlier source typing. Re-creating
   * the two single-line inputs' internal editors (type round-trip, value and
   * selection preserved) detaches only their undo entries from that timeline;
   * the textarea's replacement + typing history stays intact.
   */
  private clearFindFieldUndoHistory(): void {
    if (typeof document === 'undefined') return;
    const active = document.activeElement;
    for (const input of [this.queryInput, this.replaceInput]) {
      const value = input.value;
      const start = input.selectionStart;
      const end = input.selectionEnd;
      const direction = input.selectionDirection;
      const wasFocused = active === input;
      try {
        const originalType = input.type;
        input.type = originalType === 'search' ? 'text' : 'search';
        input.type = originalType;
        if (input.value !== value) input.value = value;
        if (wasFocused) {
          try {
            input.focus({ preventScroll: true });
          } catch {
            input.focus();
          }
        }
        if (start !== null && end !== null) {
          try {
            input.setSelectionRange(start, end, direction ?? undefined);
          } catch {
            // Selection restoration is best-effort; value/focus are intact.
          }
        }
      } catch {
        // Undo-history hygiene is best-effort; native history is still preserved.
      }
    }
  }

  /**
   * The source-edit helper only falls back to non-undoable DOM mutation when
   * the engine lacks the native editing pipeline (or rejects it). Never let
   * that happen silently: either the edit was applied without undo history or
   * it was refused to protect history; both are reported to the user.
   */
  private notifySourceEditFallback(info: TextareaEditFallbackInfo): void {
    if (info.action === 'applied-non-undoable') {
      this.emitToast(`源码已替换，但当前环境不支持原生撤销，无法用 ${formatShortcut('Ctrl+Z')} 撤回`);
      return;
    }
    if (info.reason === 'read-only' || info.reason === 'disabled') {
      this.emitToast('源码编辑区当前不可编辑');
      return;
    }
    this.emitToast('当前环境不支持原生撤销，源码替换已取消');
  }

  private emitToast(message: string): void {
    try {
      this.options.onToast?.(message);
    } catch {
      // A failing toast surface must never break editing.
    }
  }
}

export default FindReplaceController;
