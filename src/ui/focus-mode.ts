import type { Editor } from '@tiptap/core';

interface FocusModeOptions {
  shell: HTMLElement;
  titlebar: HTMLElement;
  editorPane: HTMLElement;
  sourceEditor: HTMLTextAreaElement;
  getEditor(): Editor | null;
  getTabId(): string | null;
  onChange(): void;
}

interface ScrollPosition {
  tabId: string | null;
  scroller: HTMLElement;
  normalTop: number;
  focusedTop: number;
  focusedHeight: number;
}

/** Temporarily hide the surrounding chrome without changing the saved outline preference. */
export class FocusMode {
  private readonly exitButton = document.createElement('button');
  private position: ScrollPosition | null = null;

  constructor(private readonly options: FocusModeOptions) {
    const button = this.exitButton;
    button.type = 'button';
    button.className = 'titlebar__focus-exit';
    button.hidden = true;
    button.setAttribute('aria-keyshortcuts', 'Escape');
    const key = document.createElement('kbd');
    key.setAttribute('aria-hidden', 'true');
    key.textContent = 'Esc';
    button.append('退出专注写作', key);
    button.addEventListener('mousedown', event => event.preventDefault());
    button.addEventListener('click', () => this.exit());
    options.titlebar.prepend(button);
  }

  get active(): boolean {
    return !this.exitButton.hidden;
  }

  toggle(): void {
    const { shell, editorPane, sourceEditor, getTabId, getEditor, onChange } = this.options;
    const entering = !this.active;
    const tabId = getTabId();
    const scroller = sourceEditor.hidden ? editorPane : sourceEditor;
    const top = scroller.scrollTop;
    const height = scroller.scrollHeight;

    shell.classList.toggle('is-focus-mode', entering);
    this.exitButton.hidden = !entering;
    // Both surfaces retain the live selection, including its direction. A
    // synchronous view focus also avoids TipTap scrolling to an offscreen caret.
    if (scroller === sourceEditor) {
      sourceEditor.focus({ preventScroll: true });
    } else {
      getEditor()?.view.focus();
    }

    // Hiding a docked outline can rewrap text. The taller viewport can also
    // clamp the last page's scrollTop. Restore it exactly on a round trip, but
    // follow the current reading position after scrolling or switching tabs.
    const saved = this.position;
    const newHeight = scroller.scrollHeight;
    if (saved && saved.tabId === tabId && saved.scroller === scroller &&
        saved.focusedTop === top && saved.focusedHeight === height) {
      scroller.scrollTop = saved.normalTop;
    } else {
      scroller.scrollTop = height ? top * newHeight / height : top;
    }
    this.position = entering
      ? { tabId, scroller, normalTop: top, focusedTop: scroller.scrollTop, focusedHeight: newHeight }
      : null;
    onChange();
  }

  exit(): void {
    if (this.active) this.toggle();
  }

  dispose(): void {
    this.options.shell.classList.remove('is-focus-mode');
    this.exitButton.remove();
    this.exitButton.hidden = true;
    this.position = null;
  }
}
