/**
 * Undo-friendly programmatic edits for a native `<textarea>`.
 *
 * `setRangeText()` / `textarea.value = …` mutate the DOM but bypass the
 * browser's native undo stack in Chromium/WebView2: Ctrl+Z cannot revert the
 * edit, and in some cases earlier typing history is lost. The native editing
 * pipeline (`document.execCommand('insertText')` after focusing the textarea
 * and selecting the target range) is still the only synchronous API that
 * records a normal undo step. It fires a real bubbling `input` event, leaves
 * the caret after the inserted text, and keeps prior typing/undo history.
 *
 * Guarantees on the native path (verified in Microsoft Edge / Chromium):
 * - one call = one native undo step (consecutive calls stay separate steps);
 * - replacement text is inserted literally (no `$&` / `$1` expansion);
 * - an empty replacement deletes the selected range as an undoable edit;
 * - focus returns to the element that owned it before the call;
 * - read-only/disabled/invalid requests are refused without changes.
 *
 * The native API is deprecated but supported by Chromium/Edge/WebView2 and
 * current WebKit/Safari. When it is unavailable or fails (`execCommand`
 * missing, returns false, throws, or leaves an unexpected value):
 * - default `fallback: 'fail'` REFUSES the edit so native history is never
 *   silently discarded;
 * - `fallback: 'setRangeText'` applies the edit through `setRangeText` and
 *   dispatches a synthetic bubbling `input` event, but that path is NOT
 *   undoable and may reset native history. Callers must opt in and should
 *   surface `onFallback` / `result.undoable === false` to the user.
 */
export type TextareaEditMethod = 'execCommand' | 'setRangeText' | 'noop' | 'none';

export type TextareaEditFallbackReason =
  | 'invalid-range'
  | 'read-only'
  | 'disabled'
  | 'exec-command-unavailable'
  | 'exec-command-failed'
  | 'value-mismatch';

export interface TextareaEditFallbackInfo {
  readonly reason: TextareaEditFallbackReason;
  /** What the helper did after the native path was unavailable. */
  readonly action: 'refused' | 'applied-non-undoable';
  readonly textarea: HTMLTextAreaElement;
  readonly from: number;
  readonly to: number;
  readonly text: string;
}

export interface TextareaEditResult {
  /** True when the textarea value is the requested result afterwards. */
  readonly applied: boolean;
  readonly method: TextareaEditMethod;
  /**
   * True when the edit went through the native editing pipeline (or was a
   * no-op). False for the `setRangeText` fallback / refused edits.
   */
  readonly undoable: boolean;
  readonly changed: boolean;
  /** True when an `input` event was dispatched natively or synthetically. */
  readonly inputDispatched: boolean;
  readonly fallbackReason?: TextareaEditFallbackReason;
  readonly from: number;
  readonly to: number;
  readonly text: string;
  readonly value: string;
}

export interface TextareaUndoableEditOptions {
  /**
   * Policy when the native undoable path is unavailable. Defaults to `'fail'`
   * (refuse to edit, keep native history intact). `'setRangeText'` is an
   * explicit non-undoable fallback; pair it with `onFallback` to tell the user.
   */
  readonly fallback?: 'fail' | 'setRangeText';
  /** Notified whenever the native path failed and the policy above ran. */
  readonly onFallback?: (info: TextareaEditFallbackInfo) => void;
}

function clampInteger(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function safeInvokeFallback(
  options: TextareaUndoableEditOptions,
  info: TextareaEditFallbackInfo,
): void {
  try {
    options.onFallback?.(info);
  } catch {
    // A notification surface must never break or roll back the edit policy.
  }
}

function dispatchInput(textarea: HTMLTextAreaElement): boolean {
  try {
    const view = textarea.ownerDocument.defaultView;
    const EventCtor = view?.Event ?? Event;
    const event = new EventCtor('input', { bubbles: true });
    textarea.dispatchEvent(event);
    return true;
  } catch {
    return false;
  }
}

function buildResult(
  textarea: HTMLTextAreaElement,
  values: Omit<TextareaEditResult, 'value'>,
): TextareaEditResult {
  return { ...values, value: textarea.value };
}

/**
 * Replace `[from, to)` in a textarea with literal `text` through the native
 * editing pipeline so it becomes one undoable step and preserves prior undo
 * history. `from`/`to` are UTF-16 offsets, exactly like
 * `selectionStart`/`selectionEnd`; invalid ranges are refused.
 */
export function replaceTextareaRangeUndoable(
  textarea: HTMLTextAreaElement,
  from: number,
  to: number,
  text: string,
  options: TextareaUndoableEditOptions = {},
): TextareaEditResult {
  const fallbackPolicy = options.fallback ?? 'fail';
  const oldValue = textarea.value;
  const max = oldValue.length;
  const base = {
    changed: false,
    inputDispatched: false,
    text,
  };

  const refused = (reason: TextareaEditFallbackReason): TextareaEditResult => {
    const result = buildResult(textarea, {
      ...base,
      applied: false,
      method: 'none',
      undoable: false,
      fallbackReason: reason,
      from: clampInteger(from, 0, max),
      to: clampInteger(to, 0, max),
    });
    safeInvokeFallback(options, {
      reason,
      action: 'refused',
      textarea,
      from: result.from,
      to: result.to,
      text,
    });
    return result;
  };

  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from < 0 ||
    to < from ||
    to > max ||
    typeof text !== 'string'
  ) {
    return refused('invalid-range');
  }
  if (textarea.disabled) {
    return refused('disabled');
  }
  if (textarea.readOnly) {
    return refused('read-only');
  }

  const start = from;
  const end = to;
  const expectedValue = oldValue.slice(0, start) + text + oldValue.slice(end);
  if (expectedValue === oldValue) {
    // Nothing changes, so there is no history to damage and no event to send.
    return {
      applied: true,
      method: 'noop',
      undoable: true,
      changed: false,
      inputDispatched: false,
      from: start,
      to: end,
      text,
      value: textarea.value,
    };
  }

  const doc = textarea.ownerDocument;
  const activeBefore = doc.activeElement as HTMLElement | null;
  const oldSelection = {
    start: textarea.selectionStart,
    end: textarea.selectionEnd,
    direction: textarea.selectionDirection,
  };
  const shouldRestoreFocus =
    activeBefore !== null &&
    activeBefore !== textarea &&
    activeBefore !== doc.body &&
    activeBefore.isConnected;

  const restoreFocus = (): void => {
    if (!shouldRestoreFocus || !activeBefore) return;
    try {
      activeBefore.focus({ preventScroll: true });
    } catch {
      try {
        activeBefore.focus();
      } catch {
        // Focus restoration is best-effort; the edit already completed.
      }
    }
  };

  const restoreOriginalSelection = (): void => {
    try {
      textarea.setSelectionRange(oldSelection.start, oldSelection.end, oldSelection.direction ?? undefined);
    } catch {
      // Selection restoration is best-effort on detached/read-only targets.
    }
  };

  const applyFallback = (reason: TextareaEditFallbackReason): TextareaEditResult => {
    if (fallbackPolicy !== 'setRangeText') {
      if (textarea.value !== oldValue) {
        try {
          textarea.value = oldValue;
        } catch {
          // Nothing more can be done for a hostile textarea implementation.
        }
      }
      if (textarea.value === oldValue) restoreOriginalSelection();
      restoreFocus();
      const result = buildResult(textarea, {
        ...base,
        applied: false,
        method: 'none',
        undoable: false,
        fallbackReason: reason,
        from: start,
        to: end,
        changed: false,
        inputDispatched: false,
      });
      safeInvokeFallback(options, {
        reason,
        action: 'refused',
        textarea,
        from: start,
        to: end,
        text,
      });
      return result;
    }

    // Explicitly opted-in, non-undoable compatibility fallback.
    let applied = false;
    try {
      if (textarea.value !== oldValue) textarea.value = oldValue;
      if (textarea.value === oldValue) {
        textarea.setRangeText(text, start, end, 'end');
      }
      if (textarea.value !== expectedValue) {
        textarea.value = expectedValue;
      }
      applied = textarea.value === expectedValue;
      if (applied) {
        const caret = start + text.length;
        try {
          textarea.setSelectionRange(caret, caret, 'none');
        } catch {
          // Caret placement is best-effort.
        }
      }
    } catch {
      applied = false;
    }
    restoreFocus();
    const inputDispatched = applied ? dispatchInput(textarea) : false;
    const result = buildResult(textarea, {
      ...base,
      applied,
      method: applied ? 'setRangeText' : 'none',
      undoable: false,
      fallbackReason: reason,
      from: start,
      to: end,
      changed: applied && expectedValue !== oldValue,
      inputDispatched,
    });
    safeInvokeFallback(options, {
      reason,
      action: applied ? 'applied-non-undoable' : 'refused',
      textarea,
      from: start,
      to: end,
      text,
    });
    return result;
  };

  const exec = typeof doc.execCommand === 'function' ? doc.execCommand : null;
  if (!exec) {
    return applyFallback('exec-command-unavailable');
  }

  try {
    textarea.focus({ preventScroll: true });
  } catch {
    try {
      textarea.focus();
    } catch {
      // The activeElement check below will turn this into a safe failure.
    }
  }
  if (doc.activeElement !== textarea) {
    return applyFallback('exec-command-failed');
  }

  let nativeInputEvents = 0;
  const onNativeInput = (): void => {
    nativeInputEvents += 1;
  };
  textarea.addEventListener('input', onNativeInput);
  let execResult: boolean | undefined;
  let threw = false;
  try {
    textarea.setSelectionRange(start, end, 'forward');
    execResult = doc.execCommand('insertText', false, text);
  } catch {
    threw = true;
  } finally {
    textarea.removeEventListener('input', onNativeInput);
  }

  if (!threw && execResult === true && textarea.value === expectedValue) {
    // Some engines return true without emitting `input`; keep the app pipeline
    // in sync with a synthetic event, but never duplicate a native one.
    const inputDispatched = nativeInputEvents > 0 ? true : dispatchInput(textarea);
    restoreFocus();
    return buildResult(textarea, {
      ...base,
      applied: true,
      method: 'execCommand',
      undoable: true,
      fallbackReason: undefined,
      from: start,
      to: end,
      changed: expectedValue !== oldValue,
      inputDispatched,
    });
  }

  const reason: TextareaEditFallbackReason =
    !threw && execResult === true ? 'value-mismatch' : 'exec-command-failed';
  return applyFallback(reason);
}

/**
 * Replace the whole textarea value in ONE undoable native edit. The entire
 * old value is selected and the new text is inserted via the native pipeline,
 * so Ctrl+Z restores the previous value and earlier typing history survives.
 */
export function replaceWholeTextareaUndoable(
  textarea: HTMLTextAreaElement,
  text: string,
  options: TextareaUndoableEditOptions = {},
): TextareaEditResult {
  return replaceTextareaRangeUndoable(textarea, 0, textarea.value.length, text, options);
}

/**
 * Convenience for image insertion / paste-like callers: replace the current
 * textarea selection with literal `text` through the undoable native path.
 */
export function insertTextareaTextUndoable(
  textarea: HTMLTextAreaElement,
  text: string,
  options: TextareaUndoableEditOptions = {},
): TextareaEditResult {
  return replaceTextareaRangeUndoable(
    textarea,
    textarea.selectionStart,
    textarea.selectionEnd,
    text,
    options,
  );
}
