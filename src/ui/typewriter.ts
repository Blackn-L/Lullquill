import type { Editor } from '@tiptap/core';
import { SourceCaret } from './source-layout';
import '../styles/typewriter.css';

interface TypewriterModeOptions {
  shell: HTMLElement;
  editorPane: HTMLElement;
  sourceEditor: HTMLTextAreaElement;
  getEditor(): Editor | null;
  canInteract(): boolean;
}

const caretKeys = new Set([
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown',
  'Enter', 'Backspace', 'Delete', 'Tab',
]);

/** Follow editing gestures only. Scrolling, selecting and navigating to a
 * search result or heading must be free to leave the caret off centre. */
export class TypewriterMode {
  private events: AbortController | null = null;
  private sourceCaret?: SourceCaret;
  private frame = 0;
  private composing = false;

  constructor(private readonly options: TypewriterModeOptions) {}

  get active(): boolean {
    return this.events !== null;
  }

  /** Shared by native editing gestures and rich edits that emit no input event. */
  scheduleCenter(): void {
    if (!this.active || this.composing || this.frame) return;
    const editor = this.options.getEditor();
    // Native keyboard navigation may reach ProseMirror via selectionchange
    // after the first frame. A concurrent reflow also restores the reading
    // position in ResizeObserver before the next paint.
    this.frame = requestAnimationFrame(() => {
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        if (editor === this.options.getEditor()) this.center();
      });
    });
  }

  toggle(): void {
    if (!this.options.canInteract()) return;
    if (this.active) {
      this.dispose();
      return;
    }

    this.setGutters(true);
    this.events = new AbortController();
    const { signal } = this.events;
    const { editorPane } = this.options;

    editorPane.addEventListener('compositionstart', () => {
      this.cancel();
      this.composing = true;
    }, { signal });
    editorPane.addEventListener('compositionend', () => {
      this.composing = false;
      this.scheduleCenter();
    }, { signal });
    editorPane.addEventListener('input', event => {
      if (!event.isComposing) this.scheduleCenter();
    }, { signal });
    // ProseMirror handles structural edits (e.g. splitting a paragraph)
    // directly on keydown, sometimes without a corresponding input event.
    editorPane.addEventListener('keydown', event => {
      if (!event.isComposing && event.keyCode !== 229 && caretKeys.has(event.key)) this.scheduleCenter();
    }, { signal });
    editorPane.addEventListener('focusout', () => {
      this.composing = false;
      this.cancel();
    }, { signal });
    editorPane.addEventListener('pointerdown', this.cancel, { signal });
    editorPane.addEventListener('wheel', this.cancel, { passive: true, signal });
    this.center();
  }

  private cancel = (): void => {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
  };

  private center(): void {
    const { editorPane, sourceEditor, canInteract, getEditor } = this.options;
    if (!canInteract()) return;
    if (!sourceEditor.hidden) {
      if (document.activeElement !== sourceEditor || sourceEditor.selectionStart !== sourceEditor.selectionEnd) return;
      this.sourceCaret ??= new SourceCaret();
      sourceEditor.scrollTop = this.sourceCaret.centeredScrollTop(sourceEditor);
      return;
    }

    const editor = getEditor();
    if (!editor || editor.isDestroyed || !editor.view.hasFocus() || editor.view.composing) return;
    const { head, empty } = editor.state.selection;
    if (!empty) return;
    const caret = editor.view.coordsAtPos(head);
    const pane = editorPane.getBoundingClientRect();
    editorPane.scrollTop += (caret.top + caret.bottom - pane.top - pane.bottom) / 2;
  }

  private setGutters(enabled: boolean): void {
    const { shell, editorPane, sourceEditor } = this.options;
    const scroller = sourceEditor.hidden ? editorPane : sourceEditor;
    const padded = sourceEditor.hidden ? sourceEditor.parentElement : sourceEditor;
    const padding = () => padded ? parseFloat(getComputedStyle(padded).paddingTop) || 0 : 0;
    const top = scroller.scrollTop - padding();
    shell.classList.toggle('is-typewriter-mode', enabled);
    // Keep the same passage visible on exit or when toggling with a selection.
    scroller.scrollTop = top + padding();
  }

  dispose(): void {
    if (!this.events) return;
    this.events.abort();
    this.events = null;
    this.sourceCaret = undefined;
    this.cancel();
    this.composing = false;
    this.setGutters(false);
  }
}
