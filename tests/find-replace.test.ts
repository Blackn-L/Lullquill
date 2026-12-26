import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import { createEditorExtensions } from '../src/editor/extensions';
import { expandAllReplacements, expandReplacement, type RegexResult } from '../src/editor/find-regex';
import {
  clearSearchHighlights,
  findLiteralMatches,
  findProseMirrorMatches,
  findRichMatches,
  findSourceMatches,
  getSearchHighlights,
  setSearchHighlights,
} from '../src/editor/search';
import {
  insertTextareaTextUndoable,
  replaceTextareaRangeUndoable,
  replaceWholeTextareaUndoable,
} from '../src/editor/source-edit';
import { computeRevealScrollTop, FindReplaceController } from '../src/ui/find-bar';

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

const editors: Editor[] = [];
const controllers: FindReplaceController[] = [];
const cleanupNodes: HTMLElement[] = [];

function mountEditor(markdown: string, onUpdate?: (editor: Editor) => void): Editor {
  const element = document.createElement('div');
  document.body.appendChild(element);
  const editor = new Editor({
    element,
    extensions: createEditorExtensions(),
    content: markdown,
    contentType: 'markdown',
    ...(onUpdate ? { onUpdate: ({ editor: updated }: { editor: Editor }) => onUpdate(updated) } : {}),
  });
  editors.push(editor);
  cleanupNodes.push(element);
  return editor;
}

function makeTextarea(value: string): HTMLTextAreaElement {
  const textarea = document.createElement('textarea');
  textarea.value = value;
  document.body.appendChild(textarea);
  cleanupNodes.push(textarea);
  return textarea;
}

function makeMount(): HTMLElement {
  const mount = document.createElement('div');
  document.body.appendChild(mount);
  cleanupNodes.push(mount);
  return mount;
}

function track(controller: FindReplaceController): FindReplaceController {
  controllers.push(controller);
  return controller;
}

function typeInto(input: HTMLInputElement, value: string): void {
  input.focus();
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function press(target: EventTarget, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing #${id}`);
  return element as T;
}

function q<T extends HTMLElement = HTMLElement>(root: ParentNode, selector: string): T {
  const element = root.querySelector(selector);
  if (!element) throw new Error(`Missing ${selector}`);
  return element as T;
}

function matchTexts(editor: Editor): string[] {
  const state = getSearchHighlights(editor);
  if (!state) return [];
  return state.matches.map(match => editor.state.doc.textBetween(match.from, match.to));
}

// ---------------------------------------------------------------------------
// happy-dom has no native editing command. Install a faithful fake
// `document.execCommand('insertText')`: it only works on the focused textarea,
// replaces the current selection, dispatches a bubbling input event and reports
// success synchronously — matching Edge/Chromium's observable contract.
// ---------------------------------------------------------------------------

interface FakeExecCall {
  readonly command: string;
  readonly text: string;
  readonly from: number;
  readonly to: number;
}

let savedExecDescriptor: PropertyDescriptor | undefined;
let fakeExecCalls: FakeExecCall[] = [];
let fakeExecMode: 'native' | 'native-no-event' | 'false' | 'silent-true' = 'native';

function installFakeExecCommand(): void {
  Object.defineProperty(document, 'execCommand', {
    configurable: true,
    writable: true,
    value(command: string, _showUI?: boolean, value?: string): boolean {
      const active = document.activeElement;
      if (!(active instanceof HTMLTextAreaElement)) return false;
      fakeExecCalls.push({
        command,
        text: typeof value === 'string' ? value : '',
        from: active.selectionStart,
        to: active.selectionEnd,
      });
      if (fakeExecMode === 'false') return false;
      if (fakeExecMode === 'silent-true') return true;
      if (command !== 'insertText') return false;
      active.setRangeText(typeof value === 'string' ? value : '', active.selectionStart, active.selectionEnd, 'end');
      if (fakeExecMode !== 'native-no-event') {
        active.dispatchEvent(new Event('input', { bubbles: true }));
      }
      return true;
    },
  });
}

function removeExecCommand(): void {
  delete (document as unknown as { execCommand?: unknown }).execCommand;
}

beforeEach(() => {
  savedExecDescriptor = Object.getOwnPropertyDescriptor(document, 'execCommand');
  fakeExecCalls = [];
  fakeExecMode = 'native';
  installFakeExecCommand();
});

afterEach(() => {
  while (controllers.length) {
    controllers.pop()?.dispose();
  }
  while (editors.length) {
    editors.pop()?.destroy();
  }
  while (cleanupNodes.length) {
    cleanupNodes.pop()?.remove();
  }
  document.body.innerHTML = '';
  if (savedExecDescriptor) {
    Object.defineProperty(document, 'execCommand', savedExecDescriptor);
  } else {
    removeExecCommand();
  }
  fakeExecCalls = [];
  fakeExecMode = 'native';
});

// ---------------------------------------------------------------------------
// Pure source matcher
// ---------------------------------------------------------------------------

describe('findSourceMatches / findLiteralMatches (pure)', () => {
  it('returns nothing for an empty query or empty text and never trims', () => {
    expect(findSourceMatches('', '')).toEqual([]);
    expect(findSourceMatches('abc', '')).toEqual([]);
    expect(findSourceMatches('', 'a')).toEqual([]);
    expect(findLiteralMatches('a b  c', ' ')).toEqual([
      { from: 1, to: 2 },
      { from: 3, to: 4 },
      { from: 4, to: 5 },
    ]);
    expect(findSourceMatches('a b  c', '  ')).toEqual([{ from: 3, to: 5 }]);
    expect(findSourceMatches(' a ', ' a ')).toEqual([{ from: 0, to: 3 }]);
    expect(findSourceMatches('a  b', ' ')).toEqual([
      { from: 1, to: 2 },
      { from: 2, to: 3 },
    ]);
  });

  it('finds non-overlapping matches left to right', () => {
    expect(findSourceMatches('aaaa', 'aa')).toEqual([
      { from: 0, to: 2 },
      { from: 2, to: 4 },
    ]);
    expect(findSourceMatches('aaaaa', 'aa')).toEqual([
      { from: 0, to: 2 },
      { from: 2, to: 4 },
    ]);
    expect(findSourceMatches('abababa', 'aba')).toEqual([
      { from: 0, to: 3 },
      { from: 4, to: 7 },
    ]);
    // "mississippi" contains overlapping "issi" at 1 and 4; only the first is
    // reported, and scanning resumes at its end.
    expect(findSourceMatches('mississippi', 'issi')).toEqual([{ from: 1, to: 5 }]);
    expect(findSourceMatches('issi-issi', 'issi')).toEqual([
      { from: 0, to: 4 },
      { from: 5, to: 9 },
    ]);
  });

  it('treats regex metacharacters, backslashes and dollar signs literally', () => {
    expect(findSourceMatches('a.b aXb a.b', 'a.b')).toEqual([
      { from: 0, to: 3 },
      { from: 8, to: 11 },
    ]);
    expect(findSourceMatches('(x) [y] {z} $1 ^$', '(x)')).toEqual([{ from: 0, to: 3 }]);
    expect(findSourceMatches('price $5 or $5', '$5')).toEqual([
      { from: 6, to: 8 },
      { from: 12, to: 14 },
    ]);
    expect(findSourceMatches('.* + ? | \\', '.* + ? | \\')).toEqual([{ from: 0, to: 10 }]);
    // V8 replacement patterns have no meaning here either.
    expect(findSourceMatches('abc', 'b')).toEqual([{ from: 1, to: 2 }]);
  });

  it('is case-insensitive by default and honours caseSensitive', () => {
    const text = 'Hello HELLO hello';
    expect(findSourceMatches(text, 'hello')).toEqual([
      { from: 0, to: 5 },
      { from: 6, to: 11 },
      { from: 12, to: 17 },
    ]);
    expect(findSourceMatches(text, 'hello', { caseSensitive: true })).toEqual([{ from: 12, to: 17 }]);
    expect(findSourceMatches(text, 'Hello', { caseSensitive: true })).toEqual([{ from: 0, to: 5 }]);
    expect(findSourceMatches(text, 'HeLLo', { caseSensitive: true })).toEqual([]);
    // Unicode letters participate in case-insensitive matching.
    expect(findSourceMatches('Ärger ärger ÄRGER', 'ärger')).toHaveLength(3);
    expect(findSourceMatches('Ärger ärger ÄRGER', 'ärger', { caseSensitive: true })).toEqual([
      { from: 6, to: 11 },
    ]);
  });

  it('whole-word boundaries use Unicode letters, digits and underscore', () => {
    const text = 'cat scatter cat_cat cat-cat cat. 猫咪 猫 猫a a猫 _猫 猫_ cat2 2cat';
    const found = findSourceMatches(text, 'cat', { wholeWord: true }).map(m => text.slice(m.from, m.to));
    // Standalone / punctuation / hyphen adjacent words and CJK punctuation only.
    expect(found).toHaveLength(4);
    for (const match of findSourceMatches(text, 'cat', { wholeWord: true })) {
      const before = match.from > 0 ? text[match.from - 1] : '';
      const after = match.to < text.length ? text[match.to] : '';
      expect(before).not.toMatch(/[\p{L}\p{N}_]/u);
      expect(after).not.toMatch(/[\p{L}\p{N}_]/u);
    }

    const cjk = '猫咪 猫 猫a a猫 _猫 猫_ 猫1 1猫 猫-猫';
    const cjkMatched = findSourceMatches(cjk, '猫', { wholeWord: true }).map(m => m.from);
    const expected: number[] = [];
    for (let index = 0; index < cjk.length; index += 1) {
      if (cjk[index] !== '猫') continue;
      const before = index > 0 ? cjk[index - 1] : '';
      const after = index + 1 < cjk.length ? cjk[index + 1] : '';
      if (!/[\p{L}\p{N}_]/u.test(before) && !/[\p{L}\p{N}_]/u.test(after)) expected.push(index);
    }
    expect(cjkMatched).toEqual(expected);
    // "猫咪" excluded (next is a letter); standalone "猫"; both "猫" in the final
    // hyphenated "猫-猫" (hyphen is punctuation, not a word character).
    expect(cjkMatched).toHaveLength(3);
    // Whole-word never changes literal semantics: "." is still a literal query.
    expect(findSourceMatches('a.b a.b', 'a.b', { wholeWord: true })).toEqual([
      { from: 0, to: 3 },
      { from: 4, to: 7 },
    ]);
    // A candidate rejected by the left boundary must not hide a valid,
    // self-overlapping occurrence starting one character later.
    expect(findSourceMatches('xa-a-a ', 'a-a', { wholeWord: true })).toEqual([{ from: 3, to: 6 }]);
    expect(findSourceMatches('xa-a-a ', 'a-a')).toEqual([{ from: 1, to: 4 }]);
  });

  it('checks astral letters as full code points at whole-word boundaries', () => {
    // U+10400 DESERET CAPITAL LETTER LONG I is a Unicode letter stored as a surrogate pair.
    const astralLetter = '\u{10400}';
    const text = `cat cat${astralLetter} ${astralLetter}cat cat`;
    // First "cat" is standalone; the next is followed by an astral letter, the
    // third is preceded by one, and the last is standalone again.
    expect(findSourceMatches(text, 'cat', { wholeWord: true })).toEqual([
      { from: 0, to: 3 },
      { from: text.length - 3, to: text.length },
    ]);
    // Emoji are not letters/digits/underscore, so they are valid boundaries.
    expect(findSourceMatches('😺cat cat😺', 'cat', { wholeWord: true })).toEqual([
      { from: 2, to: 5 },
      { from: 6, to: 9 },
    ]);
  });

  it('reports UTF-16 offsets for emoji and astral characters', () => {
    const text = '😺a😺a 𐐷a';
    const matches = findSourceMatches(text, 'a');
    expect(matches).toEqual([
      { from: 2, to: 3 },
      { from: 5, to: 6 },
      { from: 9, to: 10 },
    ]);
    for (const match of matches) expect(text.slice(match.from, match.to)).toBe('a');
    expect(findSourceMatches('a😺a😺', '😺')).toEqual([
      { from: 1, to: 3 },
      { from: 4, to: 6 },
    ]);
    expect(findSourceMatches('😺a😺a', '😺a')).toEqual([
      { from: 0, to: 3 },
      { from: 3, to: 6 },
    ]);
  });

  it('operates on the raw string without normalising line endings or spaces', () => {
    const raw = '  foo\r\nfoo   foo\t';
    expect(findSourceMatches(raw, 'foo')).toEqual([
      { from: 2, to: 5 },
      { from: 7, to: 10 },
      { from: 13, to: 16 },
    ]);
    expect(findSourceMatches(raw, 'foo\r\nfoo')).toEqual([{ from: 2, to: 10 }]);
  });
});

// ---------------------------------------------------------------------------
// Rich (ProseMirror) range finder
// ---------------------------------------------------------------------------

describe('findRichMatches on a real TipTap editor', () => {
  it('matches across bold and italic marks within one paragraph', () => {
    const editor = mountEditor('hello **world** and *hello* world');
    const doc = editor.state.doc;
    expect(doc.textContent).toBe('hello world and hello world');

    const full = findRichMatches(doc, 'hello world');
    expect(full).toEqual([
      { from: 1, to: 12 },
      { from: 17, to: 28 },
    ]);
    for (const match of full) expect(doc.textBetween(match.from, match.to)).toBe('hello world');

    const spanning = findRichMatches(doc, 'lo wo');
    expect(spanning).toHaveLength(2);
    for (const match of spanning) expect(doc.textBetween(match.from, match.to)).toBe('lo wo');
    // The first crosses plain "hello " into bold "world"; the second starts in plain text.
    expect(spanning[0]).toEqual({ from: 4, to: 9 });

    expect(findRichMatches(doc, 'hello')).toEqual([
      { from: 1, to: 6 },
      { from: 17, to: 22 },
    ]);
    expect(findRichMatches(doc, 'hello', { caseSensitive: true })).toHaveLength(2);
    expect(findRichMatches(doc, 'HELLO')).toHaveLength(2);
  });

  it('returns exact document positions across several blocks', () => {
    const editor = mountEditor('alpha beta\n\nalpha gamma\n\nalpha');
    expect(editor.state.doc.childCount).toBe(3);
    expect(findRichMatches(editor.state.doc, 'alpha')).toEqual([
      { from: 1, to: 6 },
      { from: 13, to: 18 },
      { from: 26, to: 31 },
    ]);
  });

  it('never crosses paragraph, heading, list item, blockquote or table cell boundaries', () => {
    const blocks = [
      '# hello',
      '',
      'world',
      '',
      'hello',
      '',
      'world',
      '',
      '- hello',
      '- world',
      '',
      '- [ ] hello',
      '- [ ] world',
      '',
      '> hello',
      '>',
      '> world',
      '',
      '| hello | world |',
      '| --- | --- |',
      '| alpha | beta |',
    ].join('\n');
    const editor = mountEditor(blocks);
    const doc = editor.state.doc;
    expect(findRichMatches(doc, 'hello world')).toEqual([]);
    expect(findRichMatches(doc, 'worldhello')).toEqual([]);
    expect(findRichMatches(doc, 'helloworld')).toEqual([]);
    // Adjacent table cells must not join either.
    expect(findRichMatches(doc, 'helloworld')).toEqual([]);
    expect(findRichMatches(doc, 'helloworld', { wholeWord: true })).toEqual([]);
    // Sanity: individual words are still found in every kind of block.
    expect(matchCount(doc, 'hello')).toBeGreaterThanOrEqual(4);
    expect(matchCount(doc, 'world')).toBeGreaterThanOrEqual(4);
  });

  it('searches inside headings and fenced code blocks with exact positions', () => {
    const editor = mountEditor('# hello\n\n```js\nconst hello = 1;\n```\n\nHello');
    const doc = editor.state.doc;
    const matches = findRichMatches(doc, 'hello');
    expect(matches).toHaveLength(3);
    expect(matches.map(m => doc.textBetween(m.from, m.to))).toEqual(['hello', 'hello', 'Hello']);
    for (const match of matches) {
      const $from = doc.resolve(match.from);
      expect($from.parent.isTextblock).toBe(true);
    }
    // Heading content starts at 1; code block follows the heading node.
    expect(doc.textBetween(matches[0].from, matches[0].to)).toBe('hello');
    expect(doc.resolve(matches[1].from).parent.type.name).toBe('codeBlock');
    expect(doc.resolve(matches[2].from).parent.type.name).toBe('paragraph');
    expect(findRichMatches(doc, 'hello', { caseSensitive: true })).toEqual(matches.slice(0, 2));
  });

  it('handles emoji positions and whole-word checks across mark boundaries', () => {
    const emoji = mountEditor('😺a😺a');
    expect(findRichMatches(emoji.state.doc, 'a')).toEqual([
      { from: 3, to: 4 },
      { from: 6, to: 7 },
    ]);

    const marked = mountEditor('**cat**s cat');
    const doc = marked.state.doc;
    expect(doc.textContent).toBe('cats cat');
    expect(findRichMatches(doc, 'cat')).toEqual([
      { from: 1, to: 4 },
      { from: 6, to: 9 },
    ]);
    const whole = findRichMatches(doc, 'cat', { wholeWord: true });
    expect(whole).toEqual([{ from: 6, to: 9 }]);
    expect(doc.textBetween(whole[0].from, whole[0].to)).toBe('cat');
  });

  it('does not match across a hard break inside one paragraph', () => {
    const editor = mountEditor('hello  \nworld');
    const doc = editor.state.doc;
    // Two text nodes separated by a hardBreak atom.
    let hasHardBreak = false;
    doc.descendants(node => {
      if (node.type.name === 'hardBreak') hasHardBreak = true;
    });
    if (hasHardBreak) {
      expect(findRichMatches(doc, 'hello world')).toEqual([]);
      expect(findRichMatches(doc, 'helloworld')).toEqual([]);
      expect(matchCount(doc, 'hello')).toBe(1);
      expect(matchCount(doc, 'world')).toBe(1);
    }
    const matcher = findProseMirrorMatches;
    expect(matcher).toBe(findRichMatches);
  });

  it('returns nothing for empty queries and supports whitespace and literal regex text', () => {
    const editor = mountEditor('foo a.b aXb  bar');
    const doc = editor.state.doc;
    expect(findRichMatches(doc, '')).toEqual([]);
    expect(findRichMatches(doc, 'a.b')).toHaveLength(1);
    expect(findRichMatches(doc, 'f.o')).toEqual([]);
    const spaces = findRichMatches(doc, '  ');
    expect(spaces).toHaveLength(1);
    expect(doc.textBetween(spaces[0].from, spaces[0].to)).toBe('  ');
  });
});

function matchCount(doc: import('@tiptap/pm/model').Node, query: string): number {
  return findRichMatches(doc, query).length;
}

// ---------------------------------------------------------------------------
// Highlight plugin
// ---------------------------------------------------------------------------

describe('SearchHighlight plugin', () => {
  it('is registered by createEditorExtensions and paints all + active matches without touching content', () => {
    const editor = mountEditor('foo bar **foo** foo');
    const beforeMarkdown = editor.getMarkdown();
    const beforeHtml = editor.getHTML();

    expect(setSearchHighlights(editor, [{ from: 1, to: 4 }, { from: 9, to: 12 }, { from: 13, to: 16 }], 1)).toBe(true);
    expect(getSearchHighlights(editor)).toEqual({
      matches: [
        { from: 1, to: 4 },
        { from: 9, to: 12 },
        { from: 13, to: 16 },
      ],
      activeIndex: 1,
    });

    const dom = editor.view.dom;
    expect(dom.querySelectorAll('.find-match')).toHaveLength(3);
    expect(dom.querySelectorAll('.find-match--active')).toHaveLength(1);
    expect(dom.querySelector('.find-match--active')?.textContent).toBe('foo');
    // The plugin is presentation only.
    expect(editor.getMarkdown()).toBe(beforeMarkdown);
    expect(editor.getHTML()).toBe(beforeHtml);
    expect(editor.state.doc.textContent).toBe('foo bar foo foo');

    expect(clearSearchHighlights(editor)).toBe(true);
    expect(getSearchHighlights(editor)?.matches).toEqual([]);
    expect(dom.querySelectorAll('.find-match')).toHaveLength(0);
    expect(editor.getMarkdown()).toBe(beforeMarkdown);
  });

  it('maps highlights safely through doc changes until the controller recomputes', () => {
    const editor = mountEditor('foo foo');
    setSearchHighlights(editor, [{ from: 1, to: 4 }, { from: 5, to: 8 }], 0);

    // Insert one character at the very start of the paragraph.
    editor.view.dispatch(editor.state.tr.insertText('X', 1));
    let state = getSearchHighlights(editor);
    expect(state).toEqual({
      matches: [
        { from: 2, to: 5 },
        { from: 6, to: 9 },
      ],
      activeIndex: 0,
    });
    expect(editor.view.dom.querySelector('.find-match--active')?.textContent).toBe('foo');
    expect(editor.state.doc.textBetween(2, 5)).toBe('foo');

    // Delete the active first match: it disappears and the next surviving match becomes active.
    editor.view.dispatch(editor.state.tr.delete(2, 5));
    state = getSearchHighlights(editor);
    expect(state).toEqual({ matches: [{ from: 3, to: 6 }], activeIndex: 0 });
    expect(editor.state.doc.textBetween(3, 6)).toBe('foo');
    expect(editor.view.dom.querySelectorAll('.find-match')).toHaveLength(1);
    expect(editor.view.dom.querySelectorAll('.find-match--active')).toHaveLength(1);

    // Delete the last remaining match too -> empty decoration set.
    editor.view.dispatch(editor.state.tr.delete(3, 6));
    expect(getSearchHighlights(editor)).toEqual({ matches: [], activeIndex: -1 });
    expect(editor.view.dom.querySelectorAll('.find-match')).toHaveLength(0);
  });

  it('rejects invalid ranges defensively and clears on null meta', () => {
    const editor = mountEditor('abc');
    setSearchHighlights(editor, [{ from: -1, to: 1 }, { from: 2, to: 2 }, { from: 1, to: 2 }], 9);
    expect(getSearchHighlights(editor)).toEqual({ matches: [{ from: 1, to: 2 }], activeIndex: 0 });
    expect(editor.view.dom.querySelectorAll('.find-match')).toHaveLength(1);
    clearSearchHighlights(editor);
    expect(getSearchHighlights(editor)?.matches).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Controller: rich mode
// ---------------------------------------------------------------------------

describe('FindReplaceController in WYSIWYG mode', () => {
  it('constructs hidden on the given mount and exposes the documented DOM contract', () => {
    const editor = mountEditor('hello');
    const mount = makeMount();
    const controller = track(
      new FindReplaceController({
        mount,
        getEditor: () => editor,
        getMode: () => 'wysiwyg',
        getSourceTextarea: () => null as unknown as HTMLTextAreaElement,
      }),
    );

    const root = byId<HTMLDivElement>('find-bar');
    expect(root.parentElement).toBe(mount);
    expect(root.classList.contains('find-bar')).toBe(true);
    expect(root.hidden).toBe(true);
    expect(root.dataset.replaceOpen).toBe('false');
    expect(controller.isOpen).toBe(false);

    const query = byId<HTMLInputElement>('find-query');
    expect(query.placeholder).toBe('查找');
    expect(query.getAttribute('aria-label')).toBe('查找内容');
    const replace = byId<HTMLInputElement>('replace-query');
    expect(replace.placeholder).toBe('替换为');
    expect(replace.closest('#find-replace-row')?.hasAttribute('hidden')).toBe(true);
    expect(byId('find-count').textContent).toBe('0/0');

    for (const action of ['previous', 'next', 'toggle-case', 'toggle-whole-word', 'close']) {
      const button = q<HTMLButtonElement>(root, `[data-find-action="${action}"]`);
      expect(button.getAttribute('type')).toBe('button');
      expect(button.getAttribute('aria-label')).toBeTruthy();
    }
    expect(q(root, '[data-find-action="toggle-case"]').textContent).toBe('Aa');
    expect(q(root, '[data-find-action="toggle-whole-word"]').textContent).toBe('全词');
    expect(q(root, '[data-find-action="toggle-case"]').getAttribute('aria-pressed')).toBe('false');
    expect(q(root, '[data-find-action="toggle-whole-word"]').getAttribute('aria-pressed')).toBe('false');
    expect(q(root, '[data-find-action="replace-one"]').textContent).toBe('替换');
    expect(q(root, '[data-find-action="replace-all"]').textContent).toBe('全部替换');

    // Never built with innerHTML: the bar contains only our created elements.
    expect(root.querySelectorAll('script,img,iframe')).toHaveLength(0);
  });

  it('open() captures focus, focuses and prefills the query from a single-line rich selection', () => {
    const editor = mountEditor('Say **hello** world');
    // "Say hello world": the selection starts at plain "hello" and runs through bold marks.
    editor.commands.setTextSelection({ from: 5, to: 16 });
    editor.view.dom.focus({ preventScroll: true });
    expect(document.activeElement).toBe(editor.view.dom);

    const controller = track(
      new FindReplaceController({
        mount: makeMount(),
        getEditor: () => editor,
        getMode: () => 'wysiwyg',
        getSourceTextarea: () => null as unknown as HTMLTextAreaElement,
      }),
    );
    controller.open('find');

    const root = byId('find-bar');
    const query = byId<HTMLInputElement>('find-query');
    expect(root.hidden).toBe(false);
    expect(controller.isOpen).toBe(true);
    expect(root.dataset.replaceOpen).toBe('false');
    expect(document.activeElement).toBe(query);
    expect(query.value).toBe('hello world');
    expect(byId('find-count').textContent).toBe('1/1');
    expect(getSearchHighlights(editor)?.matches).toEqual([{ from: 5, to: 16 }]);
    expect(getSearchHighlights(editor)?.activeIndex).toBe(0);
    expect(
      Array.from(editor.view.dom.querySelectorAll('.find-match--active'))
        .map(node => node.textContent)
        .join(''),
    ).toBe('hello world');

    // Arrow buttons navigate (single result wraps onto itself).
    q<HTMLButtonElement>(root, '[data-find-action="next"]').click();
    expect(byId('find-count').textContent).toBe('1/1');
    q<HTMLButtonElement>(root, '[data-find-action="previous"]').click();
    expect(byId('find-count').textContent).toBe('1/1');
    expect(document.activeElement).toBe(query);

    controller.close();
    expect(root.hidden).toBe(true);
    expect(controller.isOpen).toBe(false);
    expect(byId('find-count').textContent).toBe('0/0');
    expect(getSearchHighlights(editor)?.matches).toEqual([]);
    expect(editor.view.dom.querySelectorAll('.find-match')).toHaveLength(0);
    expect(document.activeElement).toBe(editor.view.dom);
  });

  it('does not prefill from a multi-line rich selection and keeps the previous query', () => {
    const editor = mountEditor('first\n\nsecond');
    editor.commands.setTextSelection({ from: 2, to: 10 });
    editor.view.dom.focus({ preventScroll: true });
    const controller = track(
      new FindReplaceController({
        mount: makeMount(),
        getEditor: () => editor,
        getMode: () => 'wysiwyg',
        getSourceTextarea: () => null as unknown as HTMLTextAreaElement,
      }),
    );

    controller.open();
    const query = byId<HTMLInputElement>('find-query');
    // The selection spans two paragraphs, so it is not a usable query.
    expect(query.value).toBe('');
    expect(byId('find-count').textContent).toBe('0/0');
    typeInto(query, 'first');
    expect(byId('find-count').textContent).toBe('1/1');
    controller.close(false);

    // Reopening with no single-line selection keeps the previous query.
    controller.open();
    expect(query.value).toBe('first');
    expect(byId('find-count').textContent).toBe('1/1');
    expect(document.activeElement).toBe(query);
  });

  it('searches live, highlights all matches, cycles with Enter / Shift+Enter / buttons and closes on Esc', () => {
    const editor = mountEditor('alpha beta alpha gamma alpha');
    editor.commands.setTextSelection(1);
    editor.view.dom.focus({ preventScroll: true });
    const controller = track(
      new FindReplaceController({
        mount: makeMount(),
        getEditor: () => editor,
        getMode: () => 'wysiwyg',
        getSourceTextarea: () => null as unknown as HTMLTextAreaElement,
      }),
    );
    controller.open('find');

    const root = byId('find-bar');
    const query = byId<HTMLInputElement>('find-query');
    const count = byId('find-count');
    expect(count.textContent).toBe('0/0');
    expect(editor.view.dom.querySelectorAll('.find-match')).toHaveLength(0);

    typeInto(query, 'alpha');
    expect(count.textContent).toBe('1/3');
    expect(getSearchHighlights(editor)).toEqual({
      matches: [
        { from: 1, to: 6 },
        { from: 12, to: 17 },
        { from: 24, to: 29 },
      ],
      activeIndex: 0,
    });
    expect(editor.view.dom.querySelectorAll('.find-match')).toHaveLength(3);
    expect(editor.view.dom.querySelectorAll('.find-match--active')).toHaveLength(1);
    expect(activeDomIndex(editor)).toBe(0);

    press(query, 'Enter');
    expect(count.textContent).toBe('2/3');
    expect(getSearchHighlights(editor)?.activeIndex).toBe(1);
    expect(activeDomIndex(editor)).toBe(1);

    press(query, 'Enter');
    expect(count.textContent).toBe('3/3');
    press(query, 'Enter');
    expect(count.textContent).toBe('1/3');

    press(query, 'Enter', { shiftKey: true });
    expect(count.textContent).toBe('3/3');
    expect(getSearchHighlights(editor)?.activeIndex).toBe(2);
    press(query, 'Enter', { shiftKey: true });
    expect(count.textContent).toBe('2/3');

    q<HTMLButtonElement>(root, '[data-find-action="previous"]').click();
    expect(count.textContent).toBe('1/3');
    q<HTMLButtonElement>(root, '[data-find-action="next"]').click();
    expect(count.textContent).toBe('2/3');
    expect(activeDomIndex(editor)).toBe(1);

    const escape = press(query, 'Escape');
    expect(escape.defaultPrevented).toBe(true);
    expect(root.hidden).toBe(true);
    expect(controller.isOpen).toBe(false);
    expect(count.textContent).toBe('0/0');
    expect(getSearchHighlights(editor)?.matches).toEqual([]);
    expect(editor.view.dom.querySelectorAll('.find-match')).toHaveLength(0);
    expect(document.activeElement).toBe(editor.view.dom);
    // Query text is preserved for the next open.
    expect(query.value).toBe('alpha');
  });

  it('starts at the first match at/after the caret on open or query change and wraps when none follow', () => {
    const editor = mountEditor('alpha beta alpha gamma alpha');
    editor.commands.setTextSelection(8);
    editor.view.dom.focus({ preventScroll: true });
    const controller = track(
      new FindReplaceController({
        mount: makeMount(),
        getEditor: () => editor,
        getMode: () => 'wysiwyg',
        getSourceTextarea: () => null as unknown as HTMLTextAreaElement,
      }),
    );
    controller.open();
    const query = byId<HTMLInputElement>('find-query');
    typeInto(query, 'alpha');
    expect(byId('find-count').textContent).toBe('2/3');
    expect(getSearchHighlights(editor)?.activeIndex).toBe(1);
    controller.close(false);

    editor.commands.setTextSelection(29);
    controller.open();
    typeInto(query, 'alpha');
    expect(byId('find-count').textContent).toBe('1/3');
    expect(getSearchHighlights(editor)?.activeIndex).toBe(0);
  });

  it('toggles case and whole-word with aria-pressed and live recompute', () => {
    const editor = mountEditor('Cat cat catalog CAT');
    editor.commands.setTextSelection(1);
    editor.view.dom.focus({ preventScroll: true });
    const controller = track(
      new FindReplaceController({
        mount: makeMount(),
        getEditor: () => editor,
        getMode: () => 'wysiwyg',
        getSourceTextarea: () => null as unknown as HTMLTextAreaElement,
      }),
    );
    controller.open();
    const root = byId('find-bar');
    const query = byId<HTMLInputElement>('find-query');
    const count = byId('find-count');
    const caseBtn = q<HTMLButtonElement>(root, '[data-find-action="toggle-case"]');
    const wordBtn = q<HTMLButtonElement>(root, '[data-find-action="toggle-whole-word"]');

    typeInto(query, 'cat');
    expect(count.textContent).toBe('1/4');
    expect(matchTexts(editor)).toEqual(['Cat', 'cat', 'cat', 'CAT']);

    caseBtn.click();
    expect(caseBtn.getAttribute('aria-pressed')).toBe('true');
    expect(count.textContent).toBe('1/2');
    expect(matchTexts(editor)).toEqual(['cat', 'cat']);

    wordBtn.click();
    expect(wordBtn.getAttribute('aria-pressed')).toBe('true');
    expect(count.textContent).toBe('1/1');
    expect(matchTexts(editor)).toEqual(['cat']);

    caseBtn.click();
    expect(caseBtn.getAttribute('aria-pressed')).toBe('false');
    expect(count.textContent).toBe('2/3');
    expect(matchTexts(editor)).toEqual(['Cat', 'cat', 'CAT']);

    wordBtn.click();
    expect(wordBtn.getAttribute('aria-pressed')).toBe('false');
    // The active match keeps its document position (the standalone "cat" at
    // local offset 4 becomes the second match again).
    expect(count.textContent).toBe('2/4');
    expect(matchTexts(editor)).toEqual(['Cat', 'cat', 'cat', 'CAT']);
    // Toggles keep focus in the typed field.
    expect(document.activeElement).toBe(query);
  });

  it('shows 0/0, disables navigation/replace buttons and clears decorations for empty or unmatched queries', () => {
    const editor = mountEditor('a b  c');
    editor.view.dom.focus({ preventScroll: true });
    const toasts: string[] = [];
    const controller = track(
      new FindReplaceController({
        mount: makeMount(),
        getEditor: () => editor,
        getMode: () => 'wysiwyg',
        getSourceTextarea: () => null as unknown as HTMLTextAreaElement,
        onToast: message => toasts.push(message),
      }),
    );
    controller.open('replace');
    const root = byId('find-bar');
    const query = byId<HTMLInputElement>('find-query');
    const count = byId('find-count');
    const buttons = ['previous', 'next', 'replace-one', 'replace-all'].map(action =>
      q<HTMLButtonElement>(root, `[data-find-action="${action}"]`),
    );

    expect(count.textContent).toBe('0/0');
    expect(buttons.every(button => button.disabled)).toBe(true);

    typeInto(query, 'zzz');
    expect(count.textContent).toBe('0/0');
    expect(count.dataset.state).toBe('empty');
    expect(count.getAttribute('title')).toBe('无结果');
    expect(count.getAttribute('aria-label')).toBe('无结果');
    expect(editor.view.dom.querySelectorAll('.find-match')).toHaveLength(0);
    expect(buttons.every(button => button.disabled)).toBe(true);
    expect(controller.replaceCurrent()).toBe(false);
    expect(controller.replaceAll()).toBe(0);
    expect(toasts).toEqual(['未找到匹配项']);
    expect(editor.state.doc.textContent).toBe('a b  c');

    // Whitespace is a legitimate, untrimmed query.
    typeInto(query, ' ');
    expect(count.textContent).toBe('1/3');
    expect(matchTexts(editor)).toEqual([' ', ' ', ' ']);
    expect(buttons.every(button => !button.disabled)).toBe(true);

    typeInto(query, '');
    expect(count.textContent).toBe('0/0');
    expect(count.dataset.state).toBe('idle');
    expect(count.hasAttribute('title')).toBe(false);
    expect(buttons.every(button => button.disabled)).toBe(true);
    expect(editor.view.dom.querySelectorAll('.find-match')).toHaveLength(0);
  });

  it('shows replace row for open("replace") and toggles it with the chevron button', () => {
    const editor = mountEditor('hello world');
    editor.view.dom.focus({ preventScroll: true });
    const controller = track(
      new FindReplaceController({
        mount: makeMount(),
        getEditor: () => editor,
        getMode: () => 'wysiwyg',
        getSourceTextarea: () => null as unknown as HTMLTextAreaElement,
      }),
    );
    const root = byId('find-bar');
    const replaceRow = byId('find-replace-row');
    const toggle = q<HTMLButtonElement>(root, '[data-find-action="toggle-replace"]');
    const query = byId<HTMLInputElement>('find-query');
    const replace = byId<HTMLInputElement>('replace-query');

    controller.open('find');
    expect(root.dataset.replaceOpen).toBe('false');
    expect(replaceRow.hidden).toBe(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    toggle.click();
    expect(root.dataset.replaceOpen).toBe('true');
    expect(replaceRow.hidden).toBe(false);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(replace);

    toggle.click();
    expect(root.dataset.replaceOpen).toBe('false');
    expect(replaceRow.hidden).toBe(true);
    expect(document.activeElement).toBe(query);
    controller.close(false);

    controller.open('replace');
    expect(root.dataset.replaceOpen).toBe('true');
    expect(replaceRow.hidden).toBe(false);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(query);
  });

  it('replaces the current match literally across marks, advances, keeps dirty updates and undoes in one step', () => {
    let controller: FindReplaceController | null = null;
    let updates = 0;
    const editor = mountEditor('**hello** world', () => {
      updates += 1;
      controller?.handleEditorUpdate();
    });
    controller = track(
      new FindReplaceController({
        mount: makeMount(),
        getEditor: () => editor,
        getMode: () => 'wysiwyg',
        getSourceTextarea: () => null as unknown as HTMLTextAreaElement,
      }),
    );
    const originalMarkdown = editor.getMarkdown();
    controller.open('replace');
    typeInto(byId<HTMLInputElement>('find-query'), 'hello world');
    expect(byId('find-count').textContent).toBe('1/1');
    const replace = byId<HTMLInputElement>('replace-query');
    replace.value = '$& <b>$1</b>';

    expect(controller.replaceCurrent()).toBe(true);
    expect(updates).toBe(1);
    expect(editor.state.doc.childCount).toBe(1);
    expect(editor.state.doc.textContent).toBe('$& <b>$1</b>');
    expect(byId('find-count').textContent).toBe('0/0');
    expect(getSearchHighlights(editor)?.matches).toEqual([]);
    expect(editor.view.dom.querySelectorAll('.find-match')).toHaveLength(0);

    editor.commands.undo();
    expect(editor.state.doc.textContent).toBe('hello world');
    expect(editor.getMarkdown()).toBe(originalMarkdown);
    // The undo update was routed through handleEditorUpdate -> highlights return.
    expect(byId('find-count').textContent).toBe('1/1');
    expect(getSearchHighlights(editor)?.matches).toEqual([{ from: 1, to: 12 }]);
    // One logical match spanning bold + plain renders as one decoration span
    // per text node, each carrying .find-match and .find-match--active.
    const segments = Array.from(editor.view.dom.querySelectorAll('.find-match'));
    expect(segments.length).toBeGreaterThanOrEqual(1);
    expect(segments.every(node => node.classList.contains('find-match--active'))).toBe(true);
    expect(segments.map(node => node.textContent).join('')).toBe('hello world');
  });

  it('steps through consecutive replacements and each replaceCurrent is its own undo step', () => {
    let controller: FindReplaceController | null = null;
    let updates = 0;
    const editor = mountEditor('foo foo foo', () => {
      updates += 1;
      controller?.handleEditorUpdate();
    });
    controller = track(
      new FindReplaceController({
        mount: makeMount(),
        getEditor: () => editor,
        getMode: () => 'wysiwyg',
        getSourceTextarea: () => null as unknown as HTMLTextAreaElement,
      }),
    );
    controller.open('replace');
    const query = byId<HTMLInputElement>('find-query');
    const replace = byId<HTMLInputElement>('replace-query');
    const count = byId('find-count');
    typeInto(query, 'foo');
    replace.value = 'bar';
    expect(count.textContent).toBe('1/3');

    expect(controller.replaceCurrent()).toBe(true);
    expect(editor.state.doc.textContent).toBe('bar foo foo');
    expect(updates).toBe(1);
    expect(count.textContent).toBe('1/2');
    expect(getSearchHighlights(editor)).toEqual({
      matches: [
        { from: 5, to: 8 },
        { from: 9, to: 12 },
      ],
      activeIndex: 0,
    });
    expect(activeDomIndex(editor)).toBe(0);

    // Enter in the replace field replaces the current match and moves on.
    replace.focus();
    press(replace, 'Enter');
    expect(editor.state.doc.textContent).toBe('bar bar foo');
    expect(updates).toBe(2);
    expect(count.textContent).toBe('1/1');
    expect(getSearchHighlights(editor)).toEqual({ matches: [{ from: 9, to: 12 }], activeIndex: 0 });

    press(replace, 'Enter');
    expect(editor.state.doc.textContent).toBe('bar bar bar');
    expect(updates).toBe(3);
    expect(count.textContent).toBe('0/0');
    expect(getSearchHighlights(editor)).toEqual({ matches: [], activeIndex: -1 });
    expect(editor.view.dom.querySelectorAll('.find-match')).toHaveLength(0);
    // No matches left -> Enter is a harmless no-op.
    press(replace, 'Enter');
    expect(editor.state.doc.textContent).toBe('bar bar bar');

    editor.commands.undo();
    expect(editor.state.doc.textContent).toBe('bar bar foo');
    expect(count.textContent).toBe('1/1');
    editor.commands.undo();
    expect(editor.state.doc.textContent).toBe('bar foo foo');
    expect(count.textContent).toBe('1/2');
  });

  it('continues with the next remaining match at/after the edit end, skipping query text inside the replacement', () => {
    const editor = mountEditor('foo foo');
    editor.view.dom.focus({ preventScroll: true });
    const controller = track(
      new FindReplaceController({
        mount: makeMount(),
        getEditor: () => editor,
        getMode: () => 'wysiwyg',
        getSourceTextarea: () => null as unknown as HTMLTextAreaElement,
      }),
    );
    controller.open('replace');
    typeInto(byId<HTMLInputElement>('find-query'), 'foo');
    const replace = byId<HTMLInputElement>('replace-query');
    replace.value = 'foobar';
    expect(controller.replaceCurrent()).toBe(true);
    expect(editor.state.doc.textContent).toBe('foobar foo');
    expect(getSearchHighlights(editor)?.matches).toEqual([
      { from: 1, to: 4 },
      { from: 8, to: 11 },
    ]);
    expect(getSearchHighlights(editor)?.activeIndex).toBe(1);
    expect(byId('find-count').textContent).toBe('2/2');

    expect(controller.replaceCurrent()).toBe(true);
    expect(editor.state.doc.textContent).toBe('foobar foobar');
    expect(getSearchHighlights(editor)?.activeIndex).toBe(0);
    expect(byId('find-count').textContent).toBe('1/2');
  });

  it('supports deleting the active match with an empty replacement', () => {
    const editor = mountEditor('foo bar foo');
    editor.view.dom.focus({ preventScroll: true });
    const controller = track(
      new FindReplaceController({
        mount: makeMount(),
        getEditor: () => editor,
        getMode: () => 'wysiwyg',
        getSourceTextarea: () => null as unknown as HTMLTextAreaElement,
      }),
    );
    controller.open('replace');
    typeInto(byId<HTMLInputElement>('find-query'), 'foo');
    byId<HTMLInputElement>('replace-query').value = '';
    expect(controller.replaceCurrent()).toBe(true);
    expect(editor.state.doc.textContent).toBe(' bar foo');
    expect(getSearchHighlights(editor)).toEqual({ matches: [{ from: 6, to: 9 }], activeIndex: 0 });
    expect(byId('find-count').textContent).toBe('1/1');
  });

  it('replaceAll replaces every match in one transaction, reports a toast, keeps blocks intact and undoes once', () => {
    let controller: FindReplaceController | null = null;
    let updates = 0;
    const editor = mountEditor('foo **foo**\n\nfoo $1', () => {
      updates += 1;
      controller?.handleEditorUpdate();
    });
    const toasts: string[] = [];
    controller = track(
      new FindReplaceController({
        mount: makeMount(),
        getEditor: () => editor,
        getMode: () => 'wysiwyg',
        getSourceTextarea: () => null as unknown as HTMLTextAreaElement,
        onToast: message => toasts.push(message),
      }),
    );
    controller.open('replace');
    const query = byId<HTMLInputElement>('find-query');
    const replace = byId<HTMLInputElement>('replace-query');
    const count = byId('find-count');
    typeInto(query, 'foo');
    expect(count.textContent).toBe('1/3');
    replace.value = '$& $1 $$';

    q<HTMLButtonElement>(byId('find-bar'), '[data-find-action="replace-all"]').click();
    expect(updates).toBe(1);
    expect(toasts).toEqual(['已替换 3 处']);
    expect(editor.state.doc.childCount).toBe(2);
    expect(editor.state.doc.child(0).textContent).toBe('$& $1 $$ $& $1 $$');
    expect(editor.state.doc.child(1).textContent).toBe('$& $1 $$ $1');
    expect(editor.state.doc.child(0).type.name).toBe('paragraph');
    expect(editor.state.doc.child(1).type.name).toBe('paragraph');
    // The replacement is literal: `$&`, `$1` and `$$` were not expanded.
    expect(editor.state.doc.textContent).not.toContain('foo');
    expect(count.textContent).toBe('0/0');
    expect(getSearchHighlights(editor)?.matches).toEqual([]);
    expect(editor.view.dom.querySelectorAll('.find-match')).toHaveLength(0);

    editor.commands.undo();
    expect(updates).toBe(2);
    expect(editor.state.doc.childCount).toBe(2);
    expect(editor.state.doc.child(0).textContent).toBe('foo foo');
    expect(editor.state.doc.child(1).textContent).toBe('foo $1');
    expect(editor.getMarkdown()).toContain('**foo**');
    // Undo is an external update: highlights recompute for the restored text.
    expect(count.textContent).toBe('1/3');
    expect(editor.view.dom.querySelectorAll('.find-match')).toHaveLength(3);
  });

  it('replaceAll handles deletions, single match, and no-match toast without corrupting the document', () => {
    const editor = mountEditor('a x a x a');
    editor.view.dom.focus({ preventScroll: true });
    const toasts: string[] = [];
    const controller = track(
      new FindReplaceController({
        mount: makeMount(),
        getEditor: () => editor,
        getMode: () => 'wysiwyg',
        getSourceTextarea: () => null as unknown as HTMLTextAreaElement,
        onToast: message => toasts.push(message),
      }),
    );
    controller.open('replace');
    const query = byId<HTMLInputElement>('find-query');
    const replace = byId<HTMLInputElement>('replace-query');

    typeInto(query, 'missing');
    expect(controller.replaceAll()).toBe(0);
    expect(toasts).toEqual(['未找到匹配项']);
    expect(editor.state.doc.textContent).toBe('a x a x a');

    typeInto(query, ' x');
    replace.value = '';
    expect(controller.replaceAll()).toBe(2);
    expect(toasts).toEqual(['未找到匹配项', '已替换 2 处']);
    expect(editor.state.doc.textContent).toBe('a a a');
    expect(byId('find-count').textContent).toBe('0/0');
    editor.commands.undo();
    expect(editor.state.doc.textContent).toBe('a x a x a');
  });

  it('recomputes when the editor changes externally while open', () => {
    let controller: FindReplaceController | null = null;
    const editor = mountEditor('foo one foo', () => controller?.handleEditorUpdate());
    controller = track(
      new FindReplaceController({
        mount: makeMount(),
        getEditor: () => editor,
        getMode: () => 'wysiwyg',
        getSourceTextarea: () => null as unknown as HTMLTextAreaElement,
      }),
    );
    controller.open();
    const count = byId('find-count');
    typeInto(byId<HTMLInputElement>('find-query'), 'foo');
    expect(count.textContent).toBe('1/2');
    expect(editor.view.dom.querySelectorAll('.find-match')).toHaveLength(2);

    editor.view.dispatch(editor.state.tr.insertText('foo ', 1));
    expect(editor.state.doc.textContent).toBe('foo foo one foo');
    // The caret maps after the inserted text, so the active match is the first
    // occurrence at/after it (the second "foo").
    expect(count.textContent).toBe('2/3');
    expect(getSearchHighlights(editor)?.activeIndex).toBe(1);
    expect(editor.view.dom.querySelectorAll('.find-match')).toHaveLength(3);
    expect(matchTexts(editor)).toEqual(['foo', 'foo', 'foo']);

    editor.view.dispatch(editor.state.tr.delete(1, 5));
    expect(editor.state.doc.textContent).toBe('foo one foo');
    expect(count.textContent).toBe('1/2');
    expect(editor.view.dom.querySelectorAll('.find-match')).toHaveLength(2);
  });

  it('always uses the current editor after a remount', () => {
    let current: Editor = mountEditor('foo one foo');
    const controller = track(
      new FindReplaceController({
        mount: makeMount(),
        getEditor: () => current,
        getMode: () => 'wysiwyg',
        getSourceTextarea: () => null as unknown as HTMLTextAreaElement,
      }),
    );
    controller.open('replace');
    typeInto(byId<HTMLInputElement>('find-query'), 'foo');
    expect(byId('find-count').textContent).toBe('1/2');
    expect(current.view.dom.querySelectorAll('.find-match')).toHaveLength(2);

    const first = current;
    current = mountEditor('foo foo foo foo');
    first.destroy();
    controller.handleEditorUpdate();
    expect(byId('find-count').textContent).toBe('1/4');
    expect(current.view.dom.querySelectorAll('.find-match')).toHaveLength(4);
    expect(current.view.dom.querySelectorAll('.find-match--active')).toHaveLength(1);

    byId<HTMLInputElement>('replace-query').value = 'bar';
    expect(controller.replaceCurrent()).toBe(true);
    expect(current.state.doc.textContent).toBe('bar foo foo foo');
    expect(first.state.doc.textContent).toBe('foo one foo');
    expect(byId('find-count').textContent).toBe('1/3');
    controller.close();
    expect(document.activeElement).toBe(current.view.dom);
  });

  it('keeps query and options across mode changes, clears the old mode highlights and resets positions', () => {
    const editor = mountEditor('foo bar foo');
    editor.commands.setTextSelection(1);
    editor.view.dom.focus({ preventScroll: true });
    const textarea = makeTextarea('foo baz foo foo');
    let mode: 'wysiwyg' | 'source' = 'wysiwyg';
    const controller = track(
      new FindReplaceController({
        mount: makeMount(),
        getEditor: () => editor,
        getMode: () => mode,
        getSourceTextarea: () => textarea,
      }),
    );
    controller.open();
    const root = byId('find-bar');
    const query = byId<HTMLInputElement>('find-query');
    typeInto(query, 'foo');
    q<HTMLButtonElement>(root, '[data-find-action="toggle-case"]').click();
    expect(byId('find-count').textContent).toBe('1/2');
    expect(editor.view.dom.querySelectorAll('.find-match')).toHaveLength(2);

    mode = 'source';
    controller.handleModeChange();
    expect(query.value).toBe('foo');
    expect(q(root, '[data-find-action="toggle-case"]').getAttribute('aria-pressed')).toBe('true');
    expect(byId('find-count').textContent).toBe('1/3');
    expect(editor.view.dom.querySelectorAll('.find-match')).toHaveLength(0);
    expect(textarea.selectionStart).toBe(0);
    expect(textarea.selectionEnd).toBe(3);
    // getSearchHighlights is undefined once the old editor has been destroyed, but
    // while alive its plugin state is empty after the mode change.
    expect(getSearchHighlights(editor)?.matches).toEqual([]);

    mode = 'wysiwyg';
    controller.handleModeChange();
    expect(query.value).toBe('foo');
    expect(byId('find-count').textContent).toBe('1/2');
    expect(editor.view.dom.querySelectorAll('.find-match')).toHaveLength(2);
    expect(getSearchHighlights(editor)?.activeIndex).toBe(0);
    controller.close(false);
  });

  it('never throws when the editor, mode or textarea is unavailable', () => {
    let editorAvailable = false;
    const editor = mountEditor('foo foo');
    const toasts: string[] = [];
    const controller = track(
      new FindReplaceController({
        mount: null,
        getEditor: () => {
          if (!editorAvailable) return null;
          return editor;
        },
        getMode: () => 'wysiwyg',
        getSourceTextarea: () => null,
        onToast: message => toasts.push(message),
      }),
    );
    // mount: null defaults to document.body.
    expect(byId('find-bar').parentElement).toBe(document.body);
    expect(() => controller.open('replace')).not.toThrow();
    expect(byId('find-bar').hidden).toBe(false);
    const query = byId<HTMLInputElement>('find-query');
    expect(() => typeInto(query, 'foo')).not.toThrow();
    expect(byId('find-count').textContent).toBe('0/0');
    expect(() => press(query, 'Enter')).not.toThrow();
    expect(() => press(query, 'Escape')).not.toThrow();
    expect(controller.replaceCurrent()).toBe(false);
    expect(controller.replaceAll()).toBe(0);
    expect(toasts).toEqual([]);
    expect(() => controller.handleEditorUpdate()).not.toThrow();
    expect(() => controller.handleSourceInput()).not.toThrow();
    expect(() => controller.handleModeChange()).not.toThrow();

    editorAvailable = true;
    expect(() => controller.open('find')).not.toThrow();
    typeInto(query, 'foo');
    expect(byId('find-count').textContent).toBe('1/2');
    expect(getSearchHighlights(editor)?.matches).toHaveLength(2);

    controller.dispose();
    controllers.splice(controllers.indexOf(controller), 1);
    expect(document.getElementById('find-bar')).toBeNull();
    expect(controller.isOpen).toBe(false);
    expect(() => controller.open()).not.toThrow();
    expect(document.getElementById('find-bar')).toBeNull();
    editorAvailable = false;
    expect(() => controller.replaceCurrent()).not.toThrow();
  });
});

function activeDomIndex(editor: Editor): number {
  const nodes = Array.from(editor.view.dom.querySelectorAll('.find-match'));
  return nodes.findIndex(node => node.classList.contains('find-match--active'));
}

// ---------------------------------------------------------------------------
// Controller: source mode
// ---------------------------------------------------------------------------

describe('FindReplaceController in source mode', () => {
  it('prefills from a single-line textarea selection, focuses the query and restores textarea focus on Esc', () => {
    const textarea = makeTextarea('foo bar baz');
    textarea.setSelectionRange(4, 7);
    textarea.focus();
    expect(document.activeElement).toBe(textarea);
    const controller = track(
      new FindReplaceController({
        mount: makeMount(),
        getEditor: () => null,
        getMode: () => 'source',
        getSourceTextarea: () => textarea,
      }),
    );
    controller.open('find');
    const query = byId<HTMLInputElement>('find-query');
    expect(document.activeElement).toBe(query);
    expect(query.value).toBe('bar');
    expect(byId('find-count').textContent).toBe('1/1');
    expect(textarea.selectionStart).toBe(4);
    expect(textarea.selectionEnd).toBe(7);

    press(query, 'Escape');
    expect(document.activeElement).toBe(textarea);
    expect(textarea.selectionStart).toBe(4);
    expect(textarea.selectionEnd).toBe(7);
    expect(byId('find-bar').hidden).toBe(true);
  });

  it('does not prefill from whitespace-free trimming or a multi-line textarea selection', () => {
    const textarea = makeTextarea('one two\nthree');
    textarea.setSelectionRange(0, 8);
    textarea.focus();
    const controller = track(
      new FindReplaceController({
        mount: makeMount(),
        getEditor: () => null,
        getMode: () => 'source',
        getSourceTextarea: () => textarea,
      }),
    );
    controller.open();
    const query = byId<HTMLInputElement>('find-query');
    expect(query.value).toBe('');
    expect(byId('find-count').textContent).toBe('0/0');
    controller.close(false);

    // Leading/trailing spaces in a single-line selection are preserved verbatim.
    textarea.setSelectionRange(3, 6); // " tw"
    textarea.focus();
    controller.open();
    expect(query.value).toBe(' tw');
    expect(byId('find-count').textContent).toBe('1/1');
    expect(textarea.selectionStart).toBe(3);
    expect(textarea.selectionEnd).toBe(6);
  });

  it('searches the raw textarea live, selects the active match and cycles with wrap', () => {
    const textarea = makeTextarea('foo bar Foo foo');
    textarea.focus();
    const controller = track(
      new FindReplaceController({
        mount: makeMount(),
        getEditor: () => null,
        getMode: () => 'source',
        getSourceTextarea: () => textarea,
      }),
    );
    controller.open();
    const root = byId('find-bar');
    const query = byId<HTMLInputElement>('find-query');
    const count = byId('find-count');
    expect(document.activeElement).toBe(query);

    typeInto(query, 'foo');
    expect(count.textContent).toBe('1/3');
    expect(selectedText(textarea)).toBe('foo');
    expect(textarea.selectionStart).toBe(0);
    expect(textarea.selectionEnd).toBe(3);

    press(query, 'Enter');
    expect(count.textContent).toBe('2/3');
    expect(selectedText(textarea)).toBe('Foo');
    expect(textarea.selectionStart).toBe(8);
    expect(textarea.selectionEnd).toBe(11);

    press(query, 'Enter');
    expect(count.textContent).toBe('3/3');
    expect(selectedText(textarea)).toBe('foo');
    expect(textarea.selectionStart).toBe(12);

    press(query, 'Enter');
    expect(count.textContent).toBe('1/3');
    expect(textarea.selectionStart).toBe(0);

    press(query, 'Enter', { shiftKey: true });
    expect(count.textContent).toBe('3/3');
    expect(textarea.selectionStart).toBe(12);
    press(query, 'Enter', { shiftKey: true });
    expect(count.textContent).toBe('2/3');
    expect(textarea.selectionStart).toBe(8);

    q<HTMLButtonElement>(root, '[data-find-action="next"]').click();
    expect(count.textContent).toBe('3/3');
    q<HTMLButtonElement>(root, '[data-find-action="previous"]').click();
    expect(count.textContent).toBe('2/3');
    q<HTMLButtonElement>(root, '[data-find-action="previous"]').click();
    expect(count.textContent).toBe('1/3');

    q<HTMLButtonElement>(root, '[data-find-action="toggle-case"]').click();
    expect(byId<HTMLButtonElement>('find-bar').querySelector('[data-find-action="toggle-case"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(count.textContent).toBe('1/2');
    const caseSelection = selectedText(textarea);
    expect(caseSelection).toBe('foo');
    expect(textarea.value.slice(textarea.selectionStart, textarea.selectionEnd)).toBe(caseSelection);

    press(query, 'Escape');
    expect(document.activeElement).toBe(textarea);
    expect(textarea.selectionStart).toBe(0);
    expect(textarea.selectionEnd).toBe(3);
    expect(byId('find-bar').hidden).toBe(true);
  });

  it('Enter in the replace field replaces the current match, dispatches a bubbling input event and advances', () => {
    const textarea = makeTextarea('foo bar Foo foo');
    textarea.focus();
    const events: Event[] = [];
    const onInput = (event: Event): void => {
      events.push(event);
    };
    textarea.addEventListener('input', onInput);
    try {
      const controller = track(
        new FindReplaceController({
          mount: makeMount(),
          getEditor: () => null,
          getMode: () => 'source',
          getSourceTextarea: () => textarea,
        }),
      );
      controller.open('replace');
      const root = byId('find-bar');
      expect(root.dataset.replaceOpen).toBe('true');
      const query = byId<HTMLInputElement>('find-query');
      const replace = byId<HTMLInputElement>('replace-query');
      const count = byId('find-count');
      typeInto(query, 'foo');
      expect(count.textContent).toBe('1/3');
      replace.value = '$&';
      replace.focus();
      expect(document.activeElement).toBe(replace);

      press(replace, 'Enter');
      expect(textarea.value).toBe('$& bar Foo foo');
      expect(events).toHaveLength(1);
      expect(events[0].type).toBe('input');
      expect(events[0].bubbles).toBe(true);
      expect(events[0].target).toBe(textarea);
      expect(count.textContent).toBe('1/2');
      expect(selectedText(textarea)).toBe('Foo');
      expect(textarea.selectionStart).toBe(7);
      expect(textarea.selectionEnd).toBe(10);
      // Focus stays in the replace field for repeated Enter presses.
      expect(document.activeElement).toBe(replace);

      press(replace, 'Enter');
      expect(textarea.value).toBe('$& bar $& foo');
      expect(events).toHaveLength(2);
      expect(count.textContent).toBe('1/1');
      expect(selectedText(textarea)).toBe('foo');
      expect(textarea.selectionStart).toBe(10);
      expect(textarea.selectionEnd).toBe(13);

      press(replace, 'Enter');
      expect(textarea.value).toBe('$& bar $& $&');
      expect(events).toHaveLength(3);
      expect(events.every(event => event.bubbles)).toBe(true);
      expect(count.textContent).toBe('0/0');
      expect(textarea.selectionStart).toBe(12);
      expect(textarea.selectionEnd).toBe(12);

      // No matches left: clicking/enter is a no-op and dispatches no input event.
      expect(controller.replaceCurrent()).toBe(false);
      press(replace, 'Enter');
      expect(events).toHaveLength(3);
      expect(textarea.value).toBe('$& bar $& $&');
    } finally {
      textarea.removeEventListener('input', onInput);
    }
  });

  it('replaceAll rewrites the raw string once, keeps whitespace, treats the query literally and reports a toast', () => {
    const original = '  a.b   aXb a.b  ';
    const textarea = makeTextarea(original);
    textarea.focus();
    const events: Event[] = [];
    const onInput = (event: Event): void => {
      events.push(event);
    };
    textarea.addEventListener('input', onInput);
    try {
      const toasts: string[] = [];
      const controller = track(
        new FindReplaceController({
          mount: makeMount(),
          getEditor: () => null,
          getMode: () => 'source',
          getSourceTextarea: () => textarea,
          onToast: message => toasts.push(message),
        }),
      );
      controller.open('replace');
      typeInto(byId<HTMLInputElement>('find-query'), 'a.b');
      expect(byId('find-count').textContent).toBe('1/2');
      expect(selectedText(textarea)).toBe('a.b');
      expect(textarea.selectionStart).toBe(2);
      byId<HTMLInputElement>('replace-query').value = '$1 $&';

      const replaceAll = q<HTMLButtonElement>(byId('find-bar'), '[data-find-action="replace-all"]');
      expect(replaceAll.disabled).toBe(false);
      replaceAll.click();

      expect(textarea.value).toBe('  $1 $&   aXb $1 $&  ');
      expect(events).toHaveLength(1);
      expect(events[0].type).toBe('input');
      expect(events[0].bubbles).toBe(true);
      expect(toasts).toEqual(['已替换 2 处']);
      expect(byId('find-count').textContent).toBe('0/0');
      expect(textarea.selectionStart).toBe(textarea.selectionEnd);
      expect(textarea.value.replace(/\$1 \$&/g, 'a.b')).toBe(original);
    } finally {
      textarea.removeEventListener('input', onInput);
    }
  });

  it('reports zero replacements without touching the textarea or dispatching input', () => {
    const textarea = makeTextarea('alpha beta');
    textarea.focus();
    let inputs = 0;
    const onInput = (): void => {
      inputs += 1;
    };
    textarea.addEventListener('input', onInput);
    try {
      const toasts: string[] = [];
      const controller = track(
        new FindReplaceController({
          mount: makeMount(),
          getEditor: () => null,
          getMode: () => 'source',
          getSourceTextarea: () => textarea,
          onToast: message => toasts.push(message),
        }),
      );
      controller.open('replace');
      const query = byId<HTMLInputElement>('find-query');
      typeInto(query, 'zzz');
      const root = byId('find-bar');
      for (const action of ['previous', 'next', 'replace-one', 'replace-all']) {
        expect(q<HTMLButtonElement>(root, `[data-find-action="${action}"]`).disabled).toBe(true);
      }
      expect(byId('find-count').textContent).toBe('0/0');
      expect(byId('find-count').dataset.state).toBe('empty');
      expect(controller.replaceCurrent()).toBe(false);
      expect(controller.replaceAll()).toBe(0);
      expect(toasts).toEqual(['未找到匹配项']);
      expect(inputs).toBe(0);
      expect(textarea.value).toBe('alpha beta');

      typeInto(query, '');
      expect(controller.replaceAll()).toBe(0);
      expect(toasts).toEqual(['未找到匹配项']);
    } finally {
      textarea.removeEventListener('input', onInput);
    }
  });

  it('handleSourceInput recomputes matches without stealing the user caret; the next Enter selects the nearest match', () => {
    const textarea = makeTextarea('foo foo foo');
    textarea.focus();
    const controller = track(
      new FindReplaceController({
        mount: makeMount(),
        getEditor: () => null,
        getMode: () => 'source',
        getSourceTextarea: () => textarea,
      }),
    );
    controller.open();
    const query = byId<HTMLInputElement>('find-query');
    const count = byId('find-count');
    typeInto(query, 'foo');
    expect(count.textContent).toBe('1/3');
    expect(textarea.selectionStart).toBe(0);
    expect(textarea.selectionEnd).toBe(3);

    // The user goes back to the textarea and types more text at the end.
    textarea.focus();
    textarea.setSelectionRange(11, 11);
    textarea.setRangeText(' foo', 11, 11, 'end');
    expect(textarea.value).toBe('foo foo foo foo');
    expect(textarea.selectionStart).toBe(15);
    expect(textarea.selectionEnd).toBe(15);
    controller.handleSourceInput();
    expect(count.textContent).toBe('1/4');
    // The caret the user is typing at must survive the recompute.
    expect(textarea.selectionStart).toBe(15);
    expect(textarea.selectionEnd).toBe(15);

    // First Enter selects the nearest active match (the wrapped first one)...
    press(query, 'Enter');
    expect(count.textContent).toBe('1/4');
    expect(textarea.selectionStart).toBe(0);
    expect(textarea.selectionEnd).toBe(3);
    // ...and subsequent Enters advance normally.
    press(query, 'Enter');
    expect(count.textContent).toBe('2/4');
    expect(textarea.selectionStart).toBe(4);
    expect(textarea.selectionEnd).toBe(7);
    press(query, 'Enter');
    expect(count.textContent).toBe('3/4');
    expect(textarea.selectionStart).toBe(8);
    expect(textarea.selectionEnd).toBe(11);
  });

  it('clears a stale owned selection when the query is emptied and supports case/whole-word options', () => {
    const textarea = makeTextarea('Cat cat catalog CAT');
    textarea.focus();
    const controller = track(
      new FindReplaceController({
        mount: makeMount(),
        getEditor: () => null,
        getMode: () => 'source',
        getSourceTextarea: () => textarea,
      }),
    );
    controller.open();
    const root = byId('find-bar');
    const query = byId<HTMLInputElement>('find-query');
    const count = byId('find-count');
    typeInto(query, 'cat');
    expect(count.textContent).toBe('1/4');
    expect(textarea.selectionStart).toBe(0);
    expect(textarea.selectionEnd).toBe(3);

    q<HTMLButtonElement>(root, '[data-find-action="toggle-case"]').click();
    expect(count.textContent).toBe('1/2');
    expect(selectedText(textarea)).toBe('cat');
    expect(textarea.selectionStart).toBe(4);
    expect(textarea.selectionEnd).toBe(7);

    q<HTMLButtonElement>(root, '[data-find-action="toggle-whole-word"]').click();
    expect(count.textContent).toBe('1/1');
    expect(selectedText(textarea)).toBe('cat');
    expect(textarea.selectionStart).toBe(4);
    expect(textarea.selectionEnd).toBe(7);

    typeInto(query, '');
    expect(count.textContent).toBe('0/0');
    // There is no query any more, so our old native selection highlight is collapsed.
    expect(textarea.selectionStart).toBe(7);
    expect(textarea.selectionEnd).toBe(7);
    expect(root.dataset.replaceOpen).toBe('false');
  });

  it('paints a mirrored highlight overlay for all source matches without altering the raw textarea', () => {
    const textarea = makeTextarea('foo bar foo $& foo');
    textarea.focus();
    const controller = track(
      new FindReplaceController({
        mount: makeMount(),
        getEditor: () => null,
        getMode: () => 'source',
        getSourceTextarea: () => textarea,
      }),
    );
    controller.open('find');
    const query = byId<HTMLInputElement>('find-query');
    typeInto(query, 'foo');

    const overlay = document.querySelector<HTMLDivElement>('.find-source-overlay');
    expect(overlay).not.toBeNull();
    expect(overlay?.getAttribute('aria-hidden')).toBe('true');
    const mirror = overlay?.querySelector<HTMLDivElement>('.find-source-overlay__mirror');
    expect(mirror?.textContent).toBe(textarea.value);
    const spans = (): HTMLSpanElement[] =>
      Array.from(document.querySelectorAll<HTMLSpanElement>('.find-source-match'));
    expect(spans().map(span => span.textContent)).toEqual(['foo', 'foo', 'foo']);
    expect(spans().map(span => span.classList.contains('find-source-match--active'))).toEqual([
      true,
      false,
      false,
    ]);
    // The overlay is purely decorative: the real textarea still owns the raw text.
    expect(textarea.value).toBe('foo bar foo $& foo');

    press(query, 'Enter');
    expect(spans().map(span => span.classList.contains('find-source-match--active'))).toEqual([
      false,
      true,
      false,
    ]);

    // External edits refresh the mirror content along with the match list.
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    textarea.setRangeText(' foo', textarea.value.length, textarea.value.length, 'end');
    controller.handleSourceInput();
    expect(mirror?.textContent).toBe(textarea.value);
    expect(spans().map(span => span.textContent)).toEqual(['foo', 'foo', 'foo', 'foo']);

    // Empty or unmatched queries hide and clear the overlay.
    typeInto(query, 'missing');
    expect(spans()).toHaveLength(0);
    expect(mirror?.textContent).toBe('');

    typeInto(query, '');
    expect(spans()).toHaveLength(0);

    typeInto(query, 'foo');
    expect(spans()).toHaveLength(4);
    controller.close(false);
    expect(spans()).toHaveLength(0);
    expect(mirror?.textContent).toBe('');
  });

  it('removes the mirrored overlay on dispose and never shows source highlights in rich mode', () => {
    const editor = mountEditor('foo foo');
    const textarea = makeTextarea('foo foo foo');
    let mode: 'wysiwyg' | 'source' = 'source';
    const controller = track(
      new FindReplaceController({
        mount: makeMount(),
        getEditor: () => editor,
        getMode: () => mode,
        getSourceTextarea: () => textarea,
      }),
    );
    controller.open();
    typeInto(byId<HTMLInputElement>('find-query'), 'foo');
    expect(document.querySelectorAll('.find-source-match')).toHaveLength(3);
    expect(editor.view.dom.querySelectorAll('.find-match')).toHaveLength(0);

    mode = 'wysiwyg';
    controller.handleModeChange();
    expect(document.querySelectorAll('.find-source-match')).toHaveLength(0);
    expect(editor.view.dom.querySelectorAll('.find-match')).toHaveLength(2);

    mode = 'source';
    controller.handleModeChange();
    expect(document.querySelectorAll('.find-source-match')).toHaveLength(3);
    expect(editor.view.dom.querySelectorAll('.find-match')).toHaveLength(0);

    controller.dispose();
    controllers.splice(controllers.indexOf(controller), 1);
    expect(document.querySelector('.find-source-overlay')).toBeNull();
    expect(document.querySelectorAll('.find-source-match')).toHaveLength(0);
  });

  it('always uses the current textarea reference', () => {
    let current = makeTextarea('foo one foo');
    const controller = track(
      new FindReplaceController({
        mount: makeMount(),
        getEditor: () => null,
        getMode: () => 'source',
        getSourceTextarea: () => current,
      }),
    );
    controller.open();
    typeInto(byId<HTMLInputElement>('find-query'), 'foo');
    expect(byId('find-count').textContent).toBe('1/2');
    expect(current.selectionStart).toBe(0);

    const first = current;
    current = makeTextarea('foo foo foo');
    first.blur();
    current.setSelectionRange(0, 0);
    controller.handleSourceInput();
    expect(byId('find-count').textContent).toBe('1/3');
    // External input recompute never claims the new textarea's caret.
    expect(current.selectionStart).toBe(0);
    expect(current.selectionEnd).toBe(0);
    byId<HTMLInputElement>('replace-query').value = 'bar';
    expect(controller.replaceCurrent()).toBe(true);
    expect(current.value).toBe('bar foo foo');
    expect(first.value).toBe('foo one foo');
    expect(byId('find-count').textContent).toBe('1/2');
    expect(selectedText(current)).toBe('foo');
    expect(current.selectionStart).toBe(4);
    expect(current.selectionEnd).toBe(7);
    controller.close();
    expect(document.activeElement).toBe(current);
  });
});

function selectedText(textarea: HTMLTextAreaElement): string {
  return textarea.value.slice(textarea.selectionStart, textarea.selectionEnd);
}

// ---------------------------------------------------------------------------
// Keyboard isolation from editor shortcuts
// ---------------------------------------------------------------------------

describe('regex replacement safety and preview', () => {
  it('expands numbered, named, optional and full captures only in regex mode', () => {
    const literal = { from: 0, to: 3 };
    const hit = { ...literal, captures: ['A12', 'A', '12', undefined], groups: { id: '12' } };
    const template = '$2:$1:$3:$<id>:$$:$&:$0:$9:$<constructor>';
    expect(expandReplacement(literal, template)).toBe(template);
    expect(expandReplacement(hit, template)).toBe('12:A::12:$:A12:A12:$9:$<constructor>');
    expect(expandReplacement(hit, '$12')).toBe('A2');
    expect(expandReplacement(hit, '')).toBe('');
  });

  it('rejects excessive expansion before applying any part of a batch', () => {
    const hit = { from: 0, to: 1, captures: ['a', 'x'.repeat(1001)] };
    expect(expandReplacement(hit, '$1'.repeat(2000))).toBeNull();
    expect(expandAllReplacements([hit, hit], '$1'.repeat(1000))).toBeNull();
  });

  it('discards superseded worker results and uses the current preview for one undoable source edit', async () => {
    const workers: TestWorker[] = [];
    class TestWorker {
      onmessage!: (event: { data: RegexResult }) => void;
      terminate = vi.fn();
      postMessage(): void { workers.push(this); }
    }
    vi.stubGlobal('Worker', TestWorker);
    try {
      const textarea = makeTextarea('A1 A2');
      const controller = track(new FindReplaceController({
        getMode: () => 'source',
        getEditor: () => null,
        getSourceTextarea: () => textarea,
      }));
      controller.open('replace');
      const query = byId<HTMLInputElement>('find-query');
      const replacement = byId<HTMLInputElement>('replace-query');
      const feedback = byId('find-feedback');
      typeInto(query, 'A');
      typeInto(replacement, '$1');
      expect(feedback.textContent).toContain('A→$1');
      press(query, 'r', { altKey: true });
      await vi.waitFor(() => expect(workers).toHaveLength(1));
      typeInto(query, 'A(\\d)');
      expect(workers[0].terminate).toHaveBeenCalledOnce();
      workers[0].onmessage({ data: { error: '过期结果' } });
      expect(byId('find-count').dataset.state).toBe('pending');
      expect(controller.replaceAll()).toBe(0);
      expect(fakeExecCalls).toHaveLength(0);
      await vi.waitFor(() => expect(workers).toHaveLength(2));
      workers[1].onmessage({ data: { matches: [
        { from: 0, to: 2, captures: ['A1', '1'] },
        { from: 3, to: 5, captures: ['A2', '2'] },
      ] } });
      expect(feedback.textContent).toContain('A1→1');
      press(query, 'Enter');
      typeInto(replacement, '<img>$1');
      expect(feedback.textContent).toContain('A2→<img>2');
      expect(feedback.querySelector('img')).toBeNull();
      expect(controller.replaceAll()).toBe(2);
      expect(textarea.value).toBe('<img>1 <img>2');
      expect(fakeExecCalls).toHaveLength(1);
      controller.close();
      expect(feedback.hidden).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('FindReplaceController keyboard isolation', () => {
  it('stops editor formatting chords while typing in the bar, keeps native defaults and lets app-level shortcuts through', () => {
    const editor = mountEditor('hello world');
    editor.view.dom.focus({ preventScroll: true });
    const controller = track(
      new FindReplaceController({
        mount: makeMount(),
        getEditor: () => editor,
        getMode: () => 'wysiwyg',
        getSourceTextarea: () => null as unknown as HTMLTextAreaElement,
      }),
    );
    controller.open('find');
    const query = byId<HTMLInputElement>('find-query');
    query.focus();

    // Mimic the application's window-capture shortcut handler. It is added
    // after the controller/module, just like a handler registered later would be.
    const captured: string[] = [];
    const bubbled: string[] = [];
    const appCapture = (event: KeyboardEvent): void => {
      captured.push(event.key.toLowerCase());
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
      }
    };
    const bubbleListener = (event: KeyboardEvent): void => {
      bubbled.push(event.key);
    };
    window.addEventListener('keydown', appCapture, true);
    window.addEventListener('keydown', bubbleListener);
    try {
      // Editor formatting chords are blocked and cancelled inside the bar.
      for (const key of ['b', 'i', 'e', 'k', 't', '1', '0']) {
        const event = press(query, key, { ctrlKey: true });
        expect(event.defaultPrevented).toBe(true);
        expect(captured).toEqual([]);
      }
      // Native text-field editing chords keep their default (copy/paste/undo/…).
      for (const key of ['a', 'c', 'x', 'v', 'z', 'y']) {
        const event = press(query, key, { ctrlKey: true });
        expect(event.defaultPrevented).toBe(false);
        expect(captured).toEqual([]);
      }
      const redo = press(query, 'z', { ctrlKey: true, shiftKey: true, code: 'KeyZ' });
      expect(redo.defaultPrevented).toBe(false);
      expect(captured).toEqual([]);
      for (const code of ['ArrowLeft', 'ArrowRight', 'Backspace', 'Delete', 'Home', 'End']) {
        const nav = press(query, code, { ctrlKey: true, code });
        expect(nav.defaultPrevented).toBe(false);
        expect(captured).toEqual([]);
      }
      // Shift variants of editor formatting chords are also blocked/cancelled.
      for (const [key, code] of [
        ['q', 'KeyQ'],
        ['k', 'KeyK'],
        ['x', 'KeyX'],
        ['i', 'KeyI'],
        ['b', 'KeyB'],
        ['[', 'BracketLeft'],
        [']', 'BracketRight'],
        ['1', 'Digit1'],
      ] as const) {
        const event = press(query, key, { ctrlKey: true, shiftKey: true, code });
        expect(event.defaultPrevented).toBe(true);
        expect(captured).toEqual([]);
      }
      const metaBold = press(query, 'b', { metaKey: true, code: 'KeyB' });
      expect(metaBold.defaultPrevented).toBe(true);
      expect(captured).toEqual([]);
      expect(editor.isActive('bold')).toBe(false);
      expect(editor.isActive('italic')).toBe(false);
      expect(editor.isActive('heading', { level: 1 })).toBe(false);
      expect(editor.isActive('blockquote')).toBe(false);

      // Alt+Shift+5 is Lullquill's strikethrough chord; blocked and cancelled.
      const strike = press(query, '5', { altKey: true, shiftKey: true, code: 'Digit5' });
      expect(strike.defaultPrevented).toBe(true);
      expect(captured).toEqual([]);
      expect(editor.isActive('strike')).toBe(false);

      // ---- Real app-level bindings stay available -------------------------
      const save = press(query, 's', { ctrlKey: true, code: 'KeyS' });
      expect(save.defaultPrevented).toBe(true); // appCapture models app save
      const saveAs = press(query, 's', { ctrlKey: true, shiftKey: true, code: 'KeyS' });
      expect(saveAs.defaultPrevented).toBe(true);
      expect(captured).toEqual(['s', 's']);
      captured.length = 0;

      for (const [key, code] of [
        ['o', 'KeyO'],
        ['n', 'KeyN'],
        ['q', 'KeyQ'],
        ['w', 'KeyW'],
        ['/', 'Slash'],
        ['p', 'KeyP'],
      ] as const) {
        const event = press(query, key, { ctrlKey: true, code });
        expect(event.defaultPrevented).toBe(false);
        expect(captured).toEqual([key]);
        captured.length = 0;
      }
      // Ctrl+Shift+L is outline; plain Ctrl+L is not an app binding.
      const outline = press(query, 'l', { ctrlKey: true, shiftKey: true, code: 'KeyL' });
      expect(outline.defaultPrevented).toBe(false);
      expect(captured).toEqual(['l']);
      captured.length = 0;
      const focusMode = press(query, 'f', { ctrlKey: true, shiftKey: true, code: 'KeyF' });
      expect(focusMode.defaultPrevented).toBe(false);
      expect(captured).toEqual(['f']);
      captured.length = 0;
      const plainL = press(query, 'l', { ctrlKey: true, code: 'KeyL' });
      expect(plainL.defaultPrevented).toBe(true);
      expect(captured).toEqual([]);

      // Tab cycling (forward and backward) belongs to the app.
      press(query, 'Tab', { ctrlKey: true, code: 'Tab' });
      press(query, 'Tab', { ctrlKey: true, shiftKey: true, code: 'Tab' });
      expect(captured).toEqual(['tab', 'tab']);
      captured.length = 0;

      for (const key of ['o', 't']) {
        press(query, key, { ctrlKey: true, shiftKey: true });
        press(query, key, { metaKey: true, shiftKey: true, code: 'Key' + key.toUpperCase() });
        expect(captured).toEqual([key, key]);
        captured.length = 0;
      }

      // Shifted variants that are NOT app-level are blocked, cancelled and
      // never reach the app handler (Ctrl+Shift+Q would otherwise toggle a
      // blockquote in the rich editor and steal focus).
      for (const [key, code] of [
        ['q', 'KeyQ'],
        ['w', 'KeyW'],
        ['n', 'KeyN'],
        ['p', 'KeyP'],
        ['h', 'KeyH'],
      ] as const) {
        const shifted = press(query, key, { ctrlKey: true, shiftKey: true, code });
        expect(shifted.defaultPrevented).toBe(true);
        expect(captured).toEqual([]);
      }
      const slashShift = press(query, '?', { ctrlKey: true, shiftKey: true, code: 'Slash' });
      expect(slashShift.defaultPrevented).toBe(true);
      expect(captured).toEqual([]);
      // The bar state was not toggled by Ctrl+Shift+F/H or Ctrl+Shift+/.
      expect(byId('find-bar').dataset.replaceOpen).toBe('false');
      expect(editor.state.doc.textContent).toBe('hello world');
      expect(document.activeElement).toBe(query);

      // Typing ordinary characters does not bubble into global bubble listeners
      // (so editor-level keymaps never see it) and is not preventDefault'ed.
      // Capture listeners still observe it, exactly as the app's handler would.
      captured.length = 0;
      bubbled.length = 0;
      const typed = press(query, 'a');
      expect(typed.defaultPrevented).toBe(false);
      expect(captured).toEqual(['a']);
      expect(bubbled).toEqual([]);

      // Ctrl/Cmd+F and Ctrl/Cmd+H inside the bar never open browser/app find.
      captured.length = 0;
      const findAgain = press(query, 'f', { ctrlKey: true, code: 'KeyF' });
      expect(findAgain.defaultPrevented).toBe(true);
      expect(captured).toEqual([]);
      const replace = press(query, 'h', { ctrlKey: true, code: 'KeyH' });
      expect(replace.defaultPrevented).toBe(true);
      expect(captured).toEqual([]);
      expect(byId('find-bar').dataset.replaceOpen).toBe('true');
      expect(document.activeElement).toBe(query);
      expect(editor.state.doc.textContent).toBe('hello world');
      expect(editor.view.dom.querySelectorAll('.find-match')).toHaveLength(0);
    } finally {
      window.removeEventListener('keydown', appCapture, true);
      window.removeEventListener('keydown', bubbleListener);
    }
  });
});

// ---------------------------------------------------------------------------
// Undoable textarea edit helpers (native execCommand pipeline + fallbacks)
// ---------------------------------------------------------------------------

function makeOtherFocus(): HTMLInputElement {
  const input = document.createElement('input');
  input.type = 'text';
  document.body.appendChild(input);
  cleanupNodes.push(input);
  return input;
}

describe('undoable textarea edit helpers', () => {
  it('replaceTextareaRangeUndoable uses the focused native editing command, emits one bubbling input and restores focus', () => {
    const textarea = makeTextarea('hello world');
    textarea.setSelectionRange(1, 2);
    const other = makeOtherFocus();
    other.focus();
    const events: Event[] = [];
    const onInput = (event: Event): void => {
      events.push(event);
    };
    textarea.addEventListener('input', onInput);
    try {
      const result = replaceTextareaRangeUndoable(textarea, 6, 11, 'there');
      expect(result).toMatchObject({
        applied: true,
        method: 'execCommand',
        undoable: true,
        changed: true,
        inputDispatched: true,
        from: 6,
        to: 11,
        text: 'there',
        value: 'hello there',
      });
      expect(result.fallbackReason).toBeUndefined();
      expect(fakeExecCalls).toEqual([{ command: 'insertText', text: 'there', from: 6, to: 11 }]);
      expect(events).toHaveLength(1);
      expect(events[0].type).toBe('input');
      expect(events[0].bubbles).toBe(true);
      expect(events[0].target).toBe(textarea);
      expect(textarea.value).toBe('hello there');
      expect(textarea.selectionStart).toBe(11);
      expect(textarea.selectionEnd).toBe(11);
      // The caller's focus target (e.g. the replace field) gets focus back.
      expect(document.activeElement).toBe(other);
    } finally {
      textarea.removeEventListener('input', onInput);
    }
  });

  it('replaceWholeTextareaUndoable selects the entire old value in one native edit and keeps literal text', () => {
    const textarea = makeTextarea('one alpha two alpha');
    const other = makeOtherFocus();
    other.focus();
    const events: Event[] = [];
    textarea.addEventListener('input', event => events.push(event));
    const result = replaceWholeTextareaUndoable(textarea, 'one $& $1 $$ three');
    expect(result).toMatchObject({
      applied: true,
      method: 'execCommand',
      undoable: true,
      changed: true,
      inputDispatched: true,
      from: 0,
      to: 19,
      text: 'one $& $1 $$ three',
      value: 'one $& $1 $$ three',
    });
    expect(fakeExecCalls).toEqual([
      { command: 'insertText', text: 'one $& $1 $$ three', from: 0, to: 19 },
    ]);
    expect(events).toHaveLength(1);
    expect(events[0].bubbles).toBe(true);
    expect(textarea.selectionStart).toBe(textarea.value.length);
    expect(document.activeElement).toBe(other);
  });

  it('supports an empty replacement as a native undoable deletion', () => {
    const textarea = makeTextarea('hello world');
    const events: Event[] = [];
    textarea.addEventListener('input', event => events.push(event));
    const result = replaceTextareaRangeUndoable(textarea, 5, 11, '');
    expect(result).toMatchObject({
      applied: true,
      method: 'execCommand',
      undoable: true,
      changed: true,
      inputDispatched: true,
      value: 'hello',
    });
    expect(fakeExecCalls).toEqual([{ command: 'insertText', text: '', from: 5, to: 11 }]);
    expect(events).toHaveLength(1);
    expect(events[0].bubbles).toBe(true);
    expect(textarea.selectionStart).toBe(5);
    expect(textarea.selectionEnd).toBe(5);
  });

  it('treats an identical replacement as a no-op without touching selection, focus or history', () => {
    const textarea = makeTextarea('hello world');
    textarea.setSelectionRange(1, 4);
    const other = makeOtherFocus();
    other.focus();
    const events: Event[] = [];
    textarea.addEventListener('input', event => events.push(event));
    const result = replaceTextareaRangeUndoable(textarea, 0, 5, 'hello');
    expect(result).toMatchObject({
      applied: true,
      method: 'noop',
      undoable: true,
      changed: false,
      inputDispatched: false,
      value: 'hello world',
    });
    expect(fakeExecCalls).toEqual([]);
    expect(events).toHaveLength(0);
    expect(document.activeElement).toBe(other);
    expect(textarea.selectionStart).toBe(1);
    expect(textarea.selectionEnd).toBe(4);
  });

  it('insertTextareaTextUndoable replaces the current selection through the native path', () => {
    const textarea = makeTextarea('a😺b');
    // Select the surrogate-pair emoji plus its following "b": UTF-16 offsets.
    textarea.setSelectionRange(1, 4);
    const result = insertTextareaTextUndoable(textarea, 'XY');
    expect(result).toMatchObject({ applied: true, method: 'execCommand', undoable: true, value: 'aXY' });
    expect(fakeExecCalls).toEqual([{ command: 'insertText', text: 'XY', from: 1, to: 4 }]);
  });

  it('dispatches a synthetic bubbling input when a native command mutates without emitting one', () => {
    fakeExecMode = 'native-no-event';
    const textarea = makeTextarea('hello world');
    const events: Event[] = [];
    textarea.addEventListener('input', event => events.push(event));
    const result = replaceTextareaRangeUndoable(textarea, 0, 5, 'howdy');
    expect(result).toMatchObject({ applied: true, method: 'execCommand', undoable: true, inputDispatched: true });
    expect(fakeExecCalls).toHaveLength(1);
    expect(events).toHaveLength(1);
    expect(events[0].bubbles).toBe(true);
  });

  it('refuses invalid ranges, read-only and disabled textareas without changing anything', () => {
    const textarea = makeTextarea('hello');
    const reasons: string[] = [];
    for (const [from, to] of [
      [-1, 2],
      [3, 2],
      [0, 6],
      [0.5, 2],
      [Number.NaN, 2],
    ] as const) {
      const result = replaceTextareaRangeUndoable(textarea, from, to, 'x', {
        onFallback: info => reasons.push(`${info.reason}:${info.action}`),
      });
      expect(result).toMatchObject({ applied: false, method: 'none', undoable: false, fallbackReason: 'invalid-range' });
    }
    expect(reasons).toEqual(Array(5).fill('invalid-range:refused'));
    expect(textarea.value).toBe('hello');

    textarea.readOnly = true;
    expect(replaceTextareaRangeUndoable(textarea, 0, 5, 'x')).toMatchObject({
      applied: false,
      fallbackReason: 'read-only',
      undoable: false,
    });
    textarea.readOnly = false;
    textarea.disabled = true;
    expect(replaceWholeTextareaUndoable(textarea, 'x')).toMatchObject({
      applied: false,
      fallbackReason: 'disabled',
      undoable: false,
    });
    expect(textarea.value).toBe('hello');
    expect(fakeExecCalls).toEqual([]);
  });

  it('default fallback policy refuses to edit when execCommand is unavailable instead of silently losing history', () => {
    removeExecCommand();
    const textarea = makeTextarea('hello world');
    textarea.setSelectionRange(2, 4);
    const other = makeOtherFocus();
    other.focus();
    const events: Event[] = [];
    textarea.addEventListener('input', event => events.push(event));
    const fallbacks: Array<{ reason: string; action: string }> = [];
    const result = replaceWholeTextareaUndoable(textarea, 'new value', {
      onFallback: info => fallbacks.push({ reason: info.reason, action: info.action }),
    });
    expect(result).toMatchObject({
      applied: false,
      method: 'none',
      undoable: false,
      changed: false,
      inputDispatched: false,
      fallbackReason: 'exec-command-unavailable',
      value: 'hello world',
    });
    expect(fallbacks).toEqual([{ reason: 'exec-command-unavailable', action: 'refused' }]);
    expect(textarea.value).toBe('hello world');
    expect(textarea.selectionStart).toBe(2);
    expect(textarea.selectionEnd).toBe(4);
    expect(events).toHaveLength(0);
    expect(document.activeElement).toBe(other);
  });

  it('opt-in setRangeText fallback applies the edit, dispatches input and explicitly reports non-undoable', () => {
    removeExecCommand();
    const textarea = makeTextarea('hello world');
    const other = makeOtherFocus();
    other.focus();
    const events: Event[] = [];
    textarea.addEventListener('input', event => events.push(event));
    const fallbacks: Array<{ reason: string; action: string }> = [];
    const result = replaceTextareaRangeUndoable(textarea, 6, 11, 'there', {
      fallback: 'setRangeText',
      onFallback: info => fallbacks.push({ reason: info.reason, action: info.action }),
    });
    expect(result).toMatchObject({
      applied: true,
      method: 'setRangeText',
      undoable: false,
      changed: true,
      inputDispatched: true,
      fallbackReason: 'exec-command-unavailable',
      value: 'hello there',
    });
    expect(fallbacks).toEqual([{ reason: 'exec-command-unavailable', action: 'applied-non-undoable' }]);
    expect(events).toHaveLength(1);
    expect(events[0].type).toBe('input');
    expect(events[0].bubbles).toBe(true);
    expect(textarea.value).toBe('hello there');
    expect(textarea.selectionStart).toBe(11);
    expect(textarea.selectionEnd).toBe(11);
    expect(document.activeElement).toBe(other);
  });

  it('reports exec-command-failed and value-mismatch distinctly and restores state on refusal', () => {
    const textarea = makeTextarea('hello world');
    textarea.setSelectionRange(2, 4);
    const other = makeOtherFocus();
    other.focus();
    const events: Event[] = [];
    textarea.addEventListener('input', event => events.push(event));

    fakeExecMode = 'false';
    const failedRefusal = replaceTextareaRangeUndoable(textarea, 0, 5, 'howdy');
    expect(failedRefusal).toMatchObject({
      applied: false,
      method: 'none',
      undoable: false,
      fallbackReason: 'exec-command-failed',
      value: 'hello world',
    });
    expect(textarea.selectionStart).toBe(2);
    expect(textarea.selectionEnd).toBe(4);
    expect(document.activeElement).toBe(other);
    expect(fakeExecCalls).toHaveLength(1);

    // A command that lies about success (no value change) falls back explicitly.
    fakeExecMode = 'silent-true';
    const mismatchedFallback = replaceTextareaRangeUndoable(textarea, 0, 5, 'howdy', {
      fallback: 'setRangeText',
    });
    expect(mismatchedFallback).toMatchObject({
      applied: true,
      method: 'setRangeText',
      undoable: false,
      fallbackReason: 'value-mismatch',
      value: 'howdy world',
    });
    expect(events).toHaveLength(1);
    expect(events[0].bubbles).toBe(true);
    expect(document.activeElement).toBe(other);
  });
});

// ---------------------------------------------------------------------------
// Rich replacement preserves marks
// ---------------------------------------------------------------------------

function richController(editor: Editor, onToast?: (message: string) => void): FindReplaceController {
  return track(
    new FindReplaceController({
      mount: makeMount(),
      getEditor: () => editor,
      getMode: () => 'wysiwyg',
      getSourceTextarea: () => null as unknown as HTMLTextAreaElement,
      onToast,
    }),
  );
}

function textRuns(editor: Editor): Array<{ text: string; marks: string[] }> {
  const runs: Array<{ text: string; marks: string[] }> = [];
  editor.state.doc.descendants(node => {
    if (node.isText && node.text) {
      runs.push({ text: node.text, marks: node.marks.map(mark => mark.type.name) });
    }
  });
  return runs;
}

describe('rich replacement mark inheritance', () => {
  it('keeps bold on partial, whole-segment and deletion replacements, with undo', () => {
    const editor = mountEditor('**hello** world');
    const controller = richController(editor);
    controller.open('replace');
    const query = byId<HTMLInputElement>('find-query');
    const replace = byId<HTMLInputElement>('replace-query');

    typeInto(query, 'ell');
    replace.value = 'ipp';
    expect(controller.replaceCurrent()).toBe(true);
    expect(editor.getHTML()).toContain('<strong>hippo</strong> world');
    expect(textRuns(editor)).toEqual([
      { text: 'hippo', marks: ['bold'] },
      { text: ' world', marks: [] },
    ]);
    editor.commands.undo();
    controller.handleEditorUpdate();
    expect(editor.getHTML()).toBe('<p><strong>hello</strong> world</p>');

    typeInto(query, 'hello');
    replace.value = 'hi';
    expect(controller.replaceCurrent()).toBe(true);
    expect(editor.getHTML()).toBe('<p><strong>hi</strong> world</p>');
    expect(textRuns(editor)[0]).toEqual({ text: 'hi', marks: ['bold'] });
    editor.commands.undo();
    controller.handleEditorUpdate();

    // Empty replacement inside the marked span keeps the mark on the remainder.
    typeInto(query, 'ell');
    replace.value = '';
    expect(controller.replaceCurrent()).toBe(true);
    expect(editor.getHTML()).toBe('<p><strong>ho</strong> world</p>');
    expect(textRuns(editor)[0]).toEqual({ text: 'ho', marks: ['bold'] });
    editor.commands.undo();
    controller.handleEditorUpdate();

    typeInto(query, 'hello');
    expect(controller.replaceCurrent()).toBe(true);
    expect(editor.getHTML()).toBe('<p> world</p>');
    expect(textRuns(editor)).toEqual([{ text: ' world', marks: [] }]);
    editor.commands.undo();
    expect(editor.getHTML()).toBe('<p><strong>hello</strong> world</p>');
  });

  it('keeps italic on partial and whole replacements, including to empty text', () => {
    const editor = mountEditor('*hello* world');
    const controller = richController(editor);
    controller.open('replace');
    const query = byId<HTMLInputElement>('find-query');
    const replace = byId<HTMLInputElement>('replace-query');

    typeInto(query, 'ell');
    replace.value = 'ipp';
    expect(controller.replaceCurrent()).toBe(true);
    expect(editor.getHTML()).toBe('<p><em>hippo</em> world</p>');
    editor.commands.undo();
    controller.handleEditorUpdate();

    typeInto(query, 'hello');
    replace.value = 'hi';
    expect(controller.replaceCurrent()).toBe(true);
    expect(editor.getHTML()).toBe('<p><em>hi</em> world</p>');
    editor.commands.undo();
    controller.handleEditorUpdate();

    typeInto(query, 'hello');
    replace.value = '';
    expect(controller.replaceCurrent()).toBe(true);
    expect(editor.getHTML()).toBe('<p> world</p>');
    editor.commands.undo();
    expect(editor.getHTML()).toBe('<p><em>hello</em> world</p>');
  });

  it('keeps link href/attrs and inline code marks intact for partial, whole and empty replacements', () => {
    const linkEditor = mountEditor('[hello world](https://example.com) tail');
    const linkController = richController(linkEditor);
    linkController.open('replace');
    let query = byId<HTMLInputElement>('find-query');
    let replace = byId<HTMLInputElement>('replace-query');
    typeInto(query, 'ell');
    replace.value = 'ipp';
    expect(linkController.replaceCurrent()).toBe(true);
    let anchor = linkEditor.view.dom.querySelector('a');
    expect(anchor?.textContent).toBe('hippo world');
    expect(anchor?.getAttribute('href')).toBe('https://example.com');
    expect(linkEditor.getHTML()).toContain('<a ');
    expect(textRuns(linkEditor)[0].marks).toEqual(['link']);

    linkEditor.commands.undo();
    linkController.handleEditorUpdate();
    typeInto(query, 'hello world');
    replace.value = 'hi';
    expect(linkController.replaceCurrent()).toBe(true);
    anchor = linkEditor.view.dom.querySelector('a');
    expect(anchor?.textContent).toBe('hi');
    expect(anchor?.getAttribute('href')).toBe('https://example.com');
    expect(linkEditor.getMarkdown()).toContain('[hi](https://example.com) tail');

    linkEditor.commands.undo();
    linkController.handleEditorUpdate();
    typeInto(query, 'hello world');
    replace.value = '';
    expect(linkController.replaceCurrent()).toBe(true);
    expect(linkEditor.view.dom.querySelector('a')).toBeNull();
    expect(linkEditor.state.doc.textContent).toBe(' tail');
    linkEditor.commands.undo();
    expect(linkEditor.getHTML()).toContain('href="https://example.com"');
    linkController.dispose();
    controllers.splice(controllers.indexOf(linkController), 1);
    linkEditor.destroy();
    editors.splice(editors.indexOf(linkEditor), 1);

    const codeEditor = mountEditor('`let alpha = 1` tail');
    const codeController = richController(codeEditor);
    codeController.open('replace');
    query = byId<HTMLInputElement>('find-query');
    replace = byId<HTMLInputElement>('replace-query');
    typeInto(query, 'lph');
    replace.value = 'LPH';
    expect(codeController.replaceCurrent()).toBe(true);
    expect(codeEditor.getHTML()).toBe('<p><code>let aLPHa = 1</code> tail</p>');
    codeEditor.commands.undo();
    codeController.handleEditorUpdate();
    typeInto(query, 'let alpha = 1');
    replace.value = 'const beta = 2';
    expect(codeController.replaceCurrent()).toBe(true);
    expect(codeEditor.getHTML()).toBe('<p><code>const beta = 2</code> tail</p>');
    codeEditor.commands.undo();
    codeController.handleEditorUpdate();
    typeInto(query, 'alpha');
    replace.value = '';
    expect(codeController.replaceCurrent()).toBe(true);
    expect(codeEditor.getHTML()).toBe('<p><code>let  = 1</code> tail</p>');
    codeEditor.commands.undo();
    expect(codeEditor.getHTML()).toBe('<p><code>let alpha = 1</code> tail</p>');
  });

  it('uses a clear, legal strategy across marks: inherit from the first replaced character only', () => {
    // Starts inside bold and runs into plain -> the whole replacement inherits bold.
    const boldStart = mountEditor('**hello** world');
    const c1 = richController(boldStart);
    c1.open('replace');
    let query = byId<HTMLInputElement>('find-query');
    let replace = byId<HTMLInputElement>('replace-query');
    typeInto(query, 'hello world');
    replace.value = 'bye';
    expect(c1.replaceCurrent()).toBe(true);
    expect(boldStart.getHTML()).toBe('<p><strong>bye</strong></p>');
    expect(textRuns(boldStart)).toEqual([{ text: 'bye', marks: ['bold'] }]);
    boldStart.commands.undo();
    c1.handleEditorUpdate();
    c1.dispose();
    controllers.splice(controllers.indexOf(c1), 1);
    boldStart.destroy();
    editors.splice(editors.indexOf(boldStart), 1);

    // Starts in plain text and runs into bold -> replacement stays plain; the
    // untouched remainder of the bold span keeps its mark.
    const plainStart = mountEditor('plain **bold**');
    const c2 = richController(plainStart);
    c2.open('replace');
    query = byId<HTMLInputElement>('find-query');
    replace = byId<HTMLInputElement>('replace-query');
    typeInto(query, 'in bo');
    replace.value = 'X';
    expect(c2.replaceCurrent()).toBe(true);
    expect(textRuns(plainStart)).toEqual([
      { text: 'plaX', marks: [] },
      { text: 'ld', marks: ['bold'] },
    ]);
    plainStart.commands.undo();
    expect(plainStart.getHTML()).toBe('<p>plain <strong>bold</strong></p>');
    c2.dispose();
    controllers.splice(controllers.indexOf(c2), 1);
    plainStart.destroy();
    editors.splice(editors.indexOf(plainStart), 1);

    // Starting in bold+italic and ending in plain yields bold+italic only on
    // the replacement; no mark leaks to the following plain text.
    const nested = mountEditor('**bold _hello_** tail');
    const c3 = richController(nested);
    c3.open('replace');
    typeInto(byId<HTMLInputElement>('find-query'), 'bold hello');
    byId<HTMLInputElement>('replace-query').value = 'X';
    expect(c3.replaceCurrent()).toBe(true);
    expect(textRuns(nested)).toEqual([
      { text: 'X', marks: ['bold'] },
      { text: ' tail', marks: [] },
    ]);
  });

  it('replaceAll keeps each match\'s own mark (bold/italic/link/code) and undoes in one step', () => {
    const markdown = '**alpha** one *alpha* [alpha](https://example.com) `alpha`';
    const editor = mountEditor(markdown);
    const originalHtml = editor.getHTML();
    const toasts: string[] = [];
    const controller = richController(editor, message => toasts.push(message));
    controller.open('replace');
    const query = byId<HTMLInputElement>('find-query');
    const replace = byId<HTMLInputElement>('replace-query');
    typeInto(query, 'alpha');
    replace.value = 'beta';
    expect(controller.replaceAll()).toBe(4);
    expect(toasts).toEqual(['已替换 4 处']);
    expect(editor.getHTML()).toContain('<strong>beta</strong>');
    expect(editor.getHTML()).toContain('<em>beta</em>');
    expect(editor.getHTML()).toContain('href="https://example.com">beta</a>');
    expect(editor.getHTML()).toContain('<code>beta</code>');
    expect(textRuns(editor)).toEqual([
      { text: 'beta', marks: ['bold'] },
      { text: ' one ', marks: [] },
      { text: 'beta', marks: ['italic'] },
      { text: ' ', marks: [] },
      { text: 'beta', marks: ['link'] },
      { text: ' ', marks: [] },
      { text: 'beta', marks: ['code'] },
    ]);
    editor.commands.undo();
    expect(editor.getHTML()).toBe(originalHtml);
    expect(textRuns(editor).filter(run => run.text === 'alpha')).toHaveLength(4);
    controller.handleEditorUpdate();
    expect(byId('find-count').textContent).toBe('1/4');

    // Empty replaceAll deletes all matched text (and its marks) in one undo step.
    replace.value = '';
    expect(controller.replaceAll()).toBe(4);
    expect(editor.state.doc.textContent).toBe(' one   ');
    expect(editor.state.doc.textContent).not.toContain('alpha');
    editor.commands.undo();
    expect(editor.getHTML()).toBe(originalHtml);
  });

  it('ignores stale stored marks when replacing elsewhere', () => {
    const editor = mountEditor('alpha plain');
    // Put the caret in plain text and ask for bold formatting without typing:
    // this leaves pending stored marks on the editor state.
    editor.commands.setTextSelection(1);
    editor.chain().toggleBold().run();
    expect(editor.state.storedMarks?.map(mark => mark.type.name)).toContain('bold');
    const controller = richController(editor);
    controller.open('replace');
    typeInto(byId<HTMLInputElement>('find-query'), 'plain');
    byId<HTMLInputElement>('replace-query').value = 'still plain';
    expect(controller.replaceCurrent()).toBe(true);
    expect(textRuns(editor)).toEqual([{ text: 'alpha still plain', marks: [] }]);
    editor.commands.undo();
    expect(editor.getHTML()).toBe('<p>alpha plain</p>');
  });
});

// ---------------------------------------------------------------------------
// Source-mode visual reveal scroll policy (pure math) + fallback warning
// ---------------------------------------------------------------------------

describe('computeRevealScrollTop', () => {
  const base = { viewportHeight: 700, maxScrollTop: 5000 };

  it('never jumps when the match is already fully visible anywhere in the viewport', () => {
    for (const [top, bottom] of [
      [0, 17],
      [100, 117],
      [560, 580], // inside the old 75% band edge but still visible
      [620, 660],
      [683, 700],
    ] as const) {
      expect(computeRevealScrollTop({ ...base, currentScrollTop: 240, top, bottom })).toBe(240);
    }
  });

  it('scrolls down/up to a comfortable band when the match is off-screen or clipped', () => {
    // Far below the viewport on a soft-wrapped logical line: top is the real
    // visual y, so scrollTop moves by the full visual distance.
    expect(computeRevealScrollTop({ ...base, currentScrollTop: 0, top: 3000, bottom: 3017 })).toBe(2790);
    // Above the viewport (backwards navigation).
    expect(computeRevealScrollTop({ ...base, currentScrollTop: 3000, top: -400, bottom: -383 })).toBe(2390);
    // Partially clipped at the bottom.
    expect(computeRevealScrollTop({ ...base, currentScrollTop: 0, top: 690, bottom: 707 })).toBe(480);
    // Partially clipped at the top.
    expect(computeRevealScrollTop({ ...base, currentScrollTop: 500, top: -10, bottom: 7 })).toBe(280);
  });

  it('clamps to top and bottom and handles tall or degenerate metrics', () => {
    expect(computeRevealScrollTop({ ...base, currentScrollTop: 50, top: -300, bottom: -283 })).toBe(0);
    expect(computeRevealScrollTop({ ...base, currentScrollTop: 4800, top: 4000, bottom: 4017 })).toBe(5000);
    expect(computeRevealScrollTop({ ...base, currentScrollTop: 4800, top: 680, bottom: 740 })).toBe(5000);
    // A match taller than the viewport aligns its top to the comfort band.
    expect(computeRevealScrollTop({ ...base, currentScrollTop: 500, top: 10, bottom: 900 })).toBe(300);
    // Degenerate inputs are safe no-ops.
    expect(computeRevealScrollTop({ ...base, currentScrollTop: 120, top: 10, bottom: 20, viewportHeight: 0 })).toBe(120);
    expect(computeRevealScrollTop({ ...base, currentScrollTop: 120, top: Number.NaN, bottom: 20 })).toBe(120);
    expect(computeRevealScrollTop({ viewportHeight: 700, maxScrollTop: Number.NaN, currentScrollTop: 120, top: 3000, bottom: 3017 })).toBe(0);
  });
});

describe('source replace fallback notification', () => {
  it('tells the user explicitly when the engine lacks native undo and still applies the compatibility edit', () => {
    removeExecCommand();
    const textarea = makeTextarea('foo bar foo');
    textarea.focus();
    const events: Event[] = [];
    textarea.addEventListener('input', event => events.push(event));
    const toasts: string[] = [];
    const controller = track(
      new FindReplaceController({
        mount: makeMount(),
        getEditor: () => null,
        getMode: () => 'source',
        getSourceTextarea: () => textarea,
        onToast: message => toasts.push(message),
      }),
    );
    controller.open('replace');
    typeInto(byId<HTMLInputElement>('find-query'), 'foo');
    const replace = byId<HTMLInputElement>('replace-query');
    replace.value = 'bar';
    replace.focus();
    press(replace, 'Enter');
    expect(textarea.value).toBe('bar bar foo');
    expect(events).toHaveLength(1);
    expect(events[0].bubbles).toBe(true);
    expect(toasts).toEqual(['源码已替换，但当前环境不支持原生撤销，无法用 Ctrl+Z 撤回']);
    expect(byId('find-count').textContent).toBe('1/1');
    expect(document.activeElement).toBe(replace);

    toasts.length = 0;
    byId<HTMLButtonElement>('find-bar').querySelector<HTMLButtonElement>('[data-find-action="replace-all"]')?.click();
    expect(textarea.value).toBe('bar bar bar');
    expect(events).toHaveLength(2);
    expect(toasts).toEqual(['源码已替换，但当前环境不支持原生撤销，无法用 Ctrl+Z 撤回', '已替换 1 处']);
  });
});
