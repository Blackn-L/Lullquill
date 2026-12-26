import { Extension, type Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

// ---------------------------------------------------------------------------
// Pure search primitives
// ---------------------------------------------------------------------------

export interface FindOptions {
  /** Match upper/lower case exactly. Defaults to false (case-insensitive). */
  readonly caseSensitive?: boolean;
  /**
   * Match boundaries must not be adjacent to a Unicode letter, digit or `_`
   * (`[\p{L}\p{N}_]`).
   */
  readonly wholeWord?: boolean;
}

export interface FindMatch {
  /** Inclusive start offset (UTF-16 code unit / ProseMirror document position). */
  readonly from: number;
  /** Exclusive end offset. */
  readonly to: number;
  /** Regex-only snapshot. Index 0 holds the full match. */
  readonly captures?: readonly (string | undefined)[];
  readonly groups?: Readonly<Record<string, string | undefined>>;
}

export interface SearchRun {
  readonly from: number;
  readonly text: string;
}

const UNICODE_WORD_CHAR = /^[\p{L}\p{N}_]$/u;

function isWordCodePoint(codePoint: number | undefined): boolean {
  if (codePoint === undefined || Number.isNaN(codePoint)) return false;
  return UNICODE_WORD_CHAR.test(String.fromCodePoint(codePoint));
}

function escapeRegExpLiteral(literal: string): string {
  // Escape every regular-expression metacharacter. The query is always treated
  // as plain text, including `$`, backslashes and lone brackets.
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Find all non-overlapping literal matches in a string, left to right.
 *
 * Uses a Unicode-aware RegExp only as a scanner over the original string, so
 * indexes stay in UTF-16 code units that map 1:1 to textarea offsets and
 * ProseMirror positions. No `toLowerCase()` copy is made (that could change
 * string length for characters such as `İ`). The empty query matches nothing;
 * every other query — including whitespace — is searched verbatim.
 */
export function findLiteralMatches(
  text: string,
  query: string,
  options: FindOptions = {},
): FindMatch[] {
  if (!text || !query) return [];

  const flags = options.caseSensitive ? 'gu' : 'giu';
  const pattern = new RegExp(escapeRegExpLiteral(query), flags);
  const wholeWord = options.wholeWord === true;
  const matches: FindMatch[] = [];
  let guard = 0;

  const result = pattern.exec(text);
  let match: RegExpExecArray | null = result;
  while (match !== null) {
    const from = match.index;
    const to = from + match[0].length;
    if (to === from) {
      // Defensive: a non-empty literal can never match zero characters, but
      // never let a hostile engine state spin forever.
      pattern.lastIndex += 1;
    } else {
      let accepted = true;
      if (wholeWord) {
        // `codePointAt(from - 1)` on the trailing half of a surrogate pair
        // yields the low surrogate, so decode the full astral code point from
        // the preceding two code units instead.
        let previous: number | undefined;
        if (from > 0) {
          const lastUnit = text.charCodeAt(from - 1);
          if (lastUnit >= 0xdc00 && lastUnit <= 0xdfff && from >= 2) {
            const high = text.charCodeAt(from - 2);
            if (high >= 0xd800 && high <= 0xdbff) {
              previous = ((high - 0xd800) << 10) + (lastUnit - 0xdc00) + 0x10000;
            }
          }
          if (previous === undefined) previous = lastUnit;
        }
        const next = to < text.length ? text.codePointAt(to) : undefined;
        accepted = !isWordCodePoint(previous) && !isWordCodePoint(next);
      }
      if (accepted) {
        matches.push({ from, to });
        // Resume after an accepted match: matches never overlap each other.
        pattern.lastIndex = to;
      } else {
        // A candidate rejected by the whole-word boundary is not a match, so it
        // must not consume text. Resume at the next code point; this keeps a
        // self-overlapping valid occurrence that starts inside the rejected
        // candidate (e.g. query "a-a" in "xa-a-a ").
        const first = text.codePointAt(from);
        pattern.lastIndex = from + (first !== undefined && first > 0xffff ? 2 : 1);
      }
    }
    guard += 1;
    if (guard > text.length + query.length + 8) break;
    match = pattern.exec(text);
  }

  return matches;
}

/**
 * Find literal matches in raw Markdown source. Offsets are UTF-16 indexes into
 * exactly the string that was passed in — nothing is trimmed or normalised.
 */
export function findSourceMatches(
  source: string,
  query: string,
  options: FindOptions = {},
): FindMatch[] {
  return findLiteralMatches(source, query, options);
}

/**
 * Collect the searchable text of a ProseMirror document for either scanner.
 *
 * Each textblock (paragraph, heading, list item paragraph, code block, table
 * cell paragraph, …) is scanned independently. Adjacent inline text nodes are
 * concatenated into a run, so a match may span marks (bold/italic/code/link).
 * Non-text inline nodes and block boundaries end a run, so matches never cross
 * a hard break, an image, a paragraph or a list item boundary.
 *
 * Returned positions are ProseMirror document positions suitable for
 * `Decoration.inline(from, to, …)` and `Transaction.replaceWith(from, to, …)`.
 */
export function richSearchRuns(doc: ProseMirrorNode): SearchRun[] {
  const runs: SearchRun[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;

    let runStart = -1;
    let runText = '';

    const flush = (): void => {
      if (runStart >= 0 && runText.length > 0) {
        runs.push({ from: runStart, text: runText });
      }
      runStart = -1;
      runText = '';
    };

    node.forEach((child, offset) => {
      if (child.isText && typeof child.text === 'string' && child.text.length > 0) {
        if (runStart < 0) {
          // Content of a non-leaf node starts one position after the node.
          runStart = pos + 1 + offset;
        }
        runText += child.text;
      } else {
        // hardBreak / image / inline atoms have a size but no searchable text.
        flush();
      }
    });
    flush();

    // A textblock only holds inline content; do not walk into it again.
    return false;
  });

  return runs;
}

export function findRichMatches(
  doc: ProseMirrorNode,
  query: string,
  options: FindOptions = {},
): FindMatch[] {
  if (!doc || !query) return [];
  const matches: FindMatch[] = [];
  for (const run of richSearchRuns(doc)) {
    for (const match of findLiteralMatches(run.text, query, options)) {
      matches.push({ from: run.from + match.from, to: run.from + match.to });
    }
  }
  return matches;
}

/** Alias with a more explicit name for integrators. */
export const findProseMirrorMatches = findRichMatches;

// ---------------------------------------------------------------------------
// TipTap extension + ProseMirror plugin
// ---------------------------------------------------------------------------

export interface SearchHighlightState {
  readonly matches: readonly FindMatch[];
  readonly activeIndex: number;
}

const EMPTY_STATE: SearchHighlightState = Object.freeze({
  matches: Object.freeze([]) as readonly FindMatch[],
  activeIndex: -1,
});

export const searchPluginKey = new PluginKey<SearchHighlightState>('lullquillSearchHighlight');

function normalizeHighlightState(input: SearchHighlightState | null | undefined): SearchHighlightState {
  if (!input || !Array.isArray(input.matches) || input.matches.length === 0) {
    return EMPTY_STATE;
  }
  const matches: FindMatch[] = [];
  for (const match of input.matches) {
    if (
      match &&
      Number.isInteger(match.from) &&
      Number.isInteger(match.to) &&
      match.from >= 0 &&
      match.to > match.from
    ) {
      matches.push({ from: match.from, to: match.to });
    }
  }
  if (matches.length === 0) return EMPTY_STATE;
  const rawIndex = Number.isFinite(input.activeIndex) ? Math.trunc(input.activeIndex) : 0;
  const activeIndex = rawIndex >= 0 && rawIndex < matches.length ? rawIndex : 0;
  return { matches, activeIndex };
}

function mapHighlightsThroughTransaction(
  value: SearchHighlightState,
  tr: import('@tiptap/pm/state').Transaction,
): SearchHighlightState {
  if (!tr.docChanged || value.matches.length === 0) return value;

  const mapped: FindMatch[] = [];
  const originalIndexes: number[] = [];
  for (let index = 0; index < value.matches.length; index += 1) {
    const match = value.matches[index];
    const from = tr.mapping.map(match.from, 1);
    const to = tr.mapping.map(match.to, -1);
    if (to > from) {
      mapped.push({ from, to });
      originalIndexes.push(index);
    }
  }
  if (mapped.length === 0) return EMPTY_STATE;

  const activePosition = originalIndexes.indexOf(value.activeIndex);
  let activeIndex = activePosition;
  if (activeIndex < 0) {
    // The active match was deleted by an edit that has not been followed by a
    // controller recompute yet: prefer the next surviving match, then wrap.
    const next = originalIndexes.findIndex(original => original > value.activeIndex);
    if (next >= 0) {
      activeIndex = next;
    } else {
      let previous = -1;
      for (let index = 0; index < originalIndexes.length; index += 1) {
        if (originalIndexes[index] < value.activeIndex) previous = index;
      }
      activeIndex = previous >= 0 ? previous : 0;
    }
  }

  return { matches: mapped, activeIndex };
}

function buildDecorations(doc: ProseMirrorNode, value: SearchHighlightState): DecorationSet {
  if (!value || value.matches.length === 0) return DecorationSet.empty;
  const docSize = doc.content.size;
  const decorations: Decoration[] = [];
  for (let index = 0; index < value.matches.length; index += 1) {
    const match = value.matches[index];
    const from = Math.max(0, Math.min(match.from, docSize));
    const to = Math.max(0, Math.min(match.to, docSize));
    if (to <= from) continue;
    const className =
      index === value.activeIndex ? 'find-match find-match--active' : 'find-match';
    decorations.push(Decoration.inline(from, to, { class: className }));
  }
  return decorations.length > 0 ? DecorationSet.create(doc, decorations) : DecorationSet.empty;
}

/** Build the ProseMirror plugin that paints all matches and the active one. */
export function createSearchHighlightPlugin(): Plugin<SearchHighlightState> {
  return new Plugin<SearchHighlightState>({
    key: searchPluginKey,
    state: {
      init: () => EMPTY_STATE,
      apply(tr, value) {
        const meta = tr.getMeta(searchPluginKey) as SearchHighlightState | null | undefined;
        if (meta !== undefined) {
          return meta === null ? EMPTY_STATE : normalizeHighlightState(meta);
        }
        return mapHighlightsThroughTransaction(value, tr);
      },
    },
    props: {
      decorations(state) {
        const value = searchPluginKey.getState(state);
        if (!value || value.matches.length === 0) return DecorationSet.empty;
        return buildDecorations(state.doc, value);
      },
    },
  });
}

/**
 * TipTap extension registering the search highlight plugin. It is purely
 * decorative: it never changes the document, its schema or its Markdown.
 */
export const SearchHighlight = Extension.create({
  name: 'lullquillSearchHighlight',
  addProseMirrorPlugins() {
    return [createSearchHighlightPlugin()];
  },
});

/** Alternative descriptive export for integrators. */
export const SearchHighlightExtension = SearchHighlight;

export function isUsableEditor(editor: Editor | null | undefined): editor is Editor {
  if (!editor) return false;
  try {
    return editor.isDestroyed !== true && Boolean(editor.view) && Boolean(editor.state);
  } catch {
    return false;
  }
}

/** Read the current highlight state of an editor (undefined when not installed). */
export function getSearchHighlights(editor: Editor | null | undefined): SearchHighlightState | undefined {
  if (!isUsableEditor(editor)) return undefined;
  try {
    return searchPluginKey.getState(editor.state);
  } catch {
    return undefined;
  }
}

/**
 * Push matches + active index into the editor's highlight plugin without
 * touching the undo history. Returns false when the editor is gone or the
 * extension is not registered on it.
 */
export function setSearchHighlights(
  editor: Editor | null | undefined,
  matches: readonly FindMatch[],
  activeIndex: number,
): boolean {
  if (!isUsableEditor(editor)) return false;
  try {
    if (searchPluginKey.getState(editor.state) === undefined) return false;
    const tr = editor.state.tr
      .setMeta(searchPluginKey, { matches, activeIndex })
      .setMeta('addToHistory', false);
    editor.view.dispatch(tr);
    return true;
  } catch {
    return false;
  }
}

export function clearSearchHighlights(editor: Editor | null | undefined): boolean {
  return setSearchHighlights(editor, EMPTY_STATE.matches, -1);
}
