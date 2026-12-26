import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FocusMode } from '../src/ui/focus-mode';

describe('FocusMode', () => {
  let shell: HTMLElement;
  let source: HTMLTextAreaElement;
  let exit: HTMLButtonElement;
  let focus: FocusMode;
  let tabId: string;
  const onChange = vi.fn();

  beforeEach(() => {
    tabId = 'first';
    onChange.mockClear();
    shell = document.createElement('div');
    const titlebar = document.createElement('header');
    const editorPane = document.createElement('main');
    source = document.createElement('textarea');
    source.value = '正文中的一段选区';
    editorPane.append(source);
    shell.append(titlebar, editorPane);
    document.body.append(shell);
    focus = new FocusMode({
      shell, titlebar, editorPane, sourceEditor: source,
      getEditor: () => null,
      getTabId: () => tabId,
      onChange,
    });
    exit = titlebar.querySelector('button')!;
  });

  afterEach(() => {
    focus.dispose();
    shell.remove();
  });

  it('restores focus and preserves the live source selection and scroll through button exit', () => {
    expect(exit.hidden).toBe(true);
    source.setSelectionRange(1, 4, 'backward');
    source.scrollTop = 430;
    focus.toggle();
    expect(shell.classList.contains('is-focus-mode')).toBe(true);
    expect(exit.hidden).toBe(false);
    expect(exit.getAttribute('aria-keyshortcuts')).toBe('Escape');
    expect(document.activeElement).toBe(source);
    expect(source.selectionDirection).toBe('backward');
    expect(source.scrollTop).toBe(430);

    source.setSelectionRange(3, 6, 'forward');
    source.scrollTop = 700;
    exit.focus();
    exit.click();
    expect(document.activeElement).toBe(source);
    expect([source.selectionStart, source.selectionEnd, source.selectionDirection]).toEqual([3, 6, 'forward']);
    expect(source.scrollTop).toBe(700);
    expect(focus.active).toBe(false);
    expect(exit.hidden).toBe(true);
    focus.exit();
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('restores a clamped last page only on the same tab', () => {
    let top = 900;
    Object.defineProperty(source, 'scrollTop', {
      get: () => top,
      set: (value: number) => { top = Math.min(value, focus.active ? 830 : 900); },
    });
    focus.toggle();
    expect(source.scrollTop).toBe(830);
    focus.exit();
    expect(source.scrollTop).toBe(900);

    focus.toggle();
    tabId = 'second';
    focus.exit();
    expect(source.scrollTop).toBe(830);
  });

  it('removes the control and restores the shell on disposal', () => {
    focus.toggle();
    focus.dispose();
    expect(focus.active).toBe(false);
    expect(exit.isConnected).toBe(false);
    expect(shell.classList.contains('is-focus-mode')).toBe(false);
  });
});
