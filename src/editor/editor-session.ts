import { Editor } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { clampSourceScrollTop, normalizeSourceViewRange, type SourceViewRange, type SourceViewSnapshot } from '../lib/close-active';
import { extractSourceHeadings, normalizeMarkdown } from '../lib/markdown';
import { headingFingerprint, RevisionTracker } from '../lib/revision';
import type { TextStats } from '../lib/text';
import { dirNameFromPath } from '../lib/url';
import { UNTITLED_TITLE, type TabEditorMode, type WorkspaceTab } from '../lib/workspace';
import { richReadingPosition, sourceReadingPosition } from '../ui/mode-view';
import { measureSource } from '../ui/source-layout';
import { createEditorExtensions, setAssetBaseDir, settleTrailingNode, withTrailingParagraph } from './extensions';
import { cleanPastedHtml } from './clipboard-html';
import { sourceOutlineHeadings } from './outline-move';
import { insertMarkdownFromClipboard } from './paste';
import { preservedMarkdownFallback } from './preserved-markdown';
import { TabHistory } from './tab-history';

export interface DocumentState {
  path: string | null;
  title: string;
  baselineMarkdown: string;
  isDirty: boolean;
  mode: TabEditorMode;
  outlineOpen: boolean;
  isMaximized: boolean;
  stats: TextStats;
  /** Monotonic content revision; also invalidates stale debounced analysis. */
  revision: number;
  savedRevision: number;
  tabId: string | null;
  diskFingerprint: string | null;
  diskModifiedMs: number | null;
}

interface EditorEvents {
  onUpdate(): void;
  onSelection(): void;
}

/** Owns the single live editor, its source surface, and the saved content baseline. */
export class EditorSession {
  editor: Editor | null = null;
  readonly state: DocumentState = {
    path: null,
    title: UNTITLED_TITLE,
    baselineMarkdown: '',
    isDirty: false,
    mode: 'wysiwyg',
    outlineOpen: false,
    isMaximized: false,
    stats: { words: 0, chars: 0 },
    revision: 0,
    savedRevision: 0,
    tabId: null,
    diskFingerprint: null,
    diskModifiedMs: null,
  };
  sourceText = '';
  sourceReason: string | null = null;
  /** Raw source snapshot accepted as the saved baseline (used for instant undo checks). */
  private sourceBaselineRaw: string | null = null;
  private revisions = new RevisionTracker();
  private readonly history = new TabHistory();
  private mounted: WorkspaceTab | null = null;
  private generation = 0;
  private changedUnits = 0;

  constructor(
    private readonly editorMount: HTMLElement,
    private readonly sourceEditor: HTMLTextAreaElement,
    private readonly events: EditorEvents,
  ) {}

  get mode(): TabEditorMode {
    return this.state.mode;
  }

  forgetTab(tab: WorkspaceTab): void {
    this.history.forget(tab);
  }

  private detach(next: WorkspaceTab): void {
    const editor = this.editor;
    const tab = this.mounted;
    if (!editor) return;
    this.editor = null;
    if (!tab || tab === next || tab.generation !== this.generation || tab.ephemeral) {
      editor.destroy();
      return;
    }
    this.history.park(tab, {
      editor,
      revisions: this.revisions,
      source: this.mode === 'source',
      sourceReason: this.sourceReason,
      changedUnits: this.changedUnits,
    });
  }

  mount(tab: WorkspaceTab, sourceView: SourceViewSnapshot | null): SourceViewRange | null {
    // Take the incoming tab first, so parking the outgoing one cannot evict it.
    const cached = this.history.take(tab);
    this.detach(tab);
    this.mounted = tab;
    this.generation = tab.generation;
    this.revisions = cached?.revisions ?? new RevisionTracker();
    this.changedUnits = cached?.changedUnits ?? 0;
    const raw = sourceView?.rawText ?? tab.draftMarkdown;
    this.state.tabId = tab.id;
    this.state.path = tab.path;
    this.state.title = tab.title || UNTITLED_TITLE;
    this.state.revision = tab.editRevision;
    this.state.savedRevision = tab.isDirty || tab.forceDirty ? 0 : tab.editRevision;
    this.state.diskFingerprint = tab.diskFingerprint;
    this.state.diskModifiedMs = tab.diskModifiedMs;

    const dirty = tab.isDirty || tab.forceDirty;
    const selection = tab.selection?.mode === 'source' ? tab.selection : null;
    let useSource: boolean;
    if (cached) {
      setAssetBaseDir(tab.path ? dirNameFromPath(tab.path) || null : null);
      cached.editor.mount(this.editorMount);
      this.editor = cached.editor;
      this.sourceReason = cached.sourceReason;
      useSource = cached.source || Boolean(sourceView);
      // A save may have completed in the background. Keep undo/redo but
      // compare against the newly written revision, even after further edits.
      if (cached.baseline !== tab.baselineMarkdown || cached.fingerprint !== tab.diskFingerprint) {
        this.markSaved(tab.baselineMarkdown, dirty || useSource ? null : cached.doc, null);
      }
    } else {
      const draft = normalizeMarkdown(raw);
      const editor = this.mountEditor(draft);
      const rich = this.getRichMarkdown();
      const baseline = dirty ? this.docFromMarkdown(tab.baselineMarkdown) : editor.state.doc;
      if (baseline) this.revisions.markSaved(baseline);

      // Recovery snapshots carry only text. A missing definition must not
      // silently turn a real edit into a clean document.
      this.sourceReason = preservedMarkdownFallback(raw, rich);
      const losesDraft = dirty && (
        rich !== raw || (draft !== tab.baselineMarkdown && baseline?.eq(editor.state.doc))
      );
      useSource = Boolean(sourceView || this.sourceReason || losesDraft || selection);
      tab.preserveSource = this.sourceReason !== null;
      tab.draftMarkdown = useSource ? raw : rich;
      if (!dirty) {
        tab.baselineMarkdown = useSource ? (tab.preserveSource ? raw : draft) : rich;
      }
    }
    this.state.mode = useSource ? 'source' : 'wysiwyg';
    tab.isDirty = dirty;
    this.state.isDirty = dirty;
    this.state.baselineMarkdown = tab.baselineMarkdown;
    this.setSource(useSource ? raw : null);
    if (!useSource) return null;
    return sourceView ?? {
      selectionStart: selection?.from ?? 0,
      selectionEnd: selection?.to ?? 0,
      selectionDirection: selection?.backward ? 'backward' : 'none',
      scrollTop: tab.scrollTop,
    };
  }

  private setSource(raw: string | null): void {
    this.sourceText = raw ?? '';
    // An equal-value assignment is a no-op in WebView2. Force a fresh text
    // node so native undo from another tab cannot edit an identical document.
    if (raw !== null && this.sourceEditor.value === raw) {
      this.sourceEditor.value = raw ? '' : ' ';
    }
    this.sourceEditor.value = this.sourceText;
    this.sourceBaselineRaw = this.state.isDirty && raw !== null ? this.state.baselineMarkdown : raw;
    if (raw !== null) {
      this.sourceEditor.scrollTop = 0;
      this.sourceEditor.setSelectionRange(0, 0);
    }
  }

  enterSource(): void {
    this.state.mode = 'source';
    this.setSource(this.getRichMarkdown());
  }

  exitSource(tab: WorkspaceTab): boolean {
    const editor = this.editor;
    if (!editor || this.mounted !== tab || this.mode !== 'source') return false;
    const draft = normalizeMarkdown(this.sourceText);
    const doc = this.docFromMarkdown(draft);
    const rich = doc && editor.markdown ? normalizeMarkdown(editor.markdown.serialize(doc.toJSON())) : '';
    this.sourceReason = doc ? preservedMarkdownFallback(this.sourceText, rich) : '无法转换当前 Markdown';
    if (this.sourceReason || !doc) {
      tab.preserveSource = true;
      return false;
    }
    if (tab.preserveSource) {
      // The hidden rich tree was only a lossy preview of protected syntax.
      // It must never become an undo target.
      this.mountEditor(draft);
      this.changedUnits = 0;
      // Removing only a protected definition can leave exactly the same rich
      // tree. A lossy parse of the saved source cannot prove a clean state.
      if (this.sourceText !== this.state.baselineMarkdown && preservedMarkdownFallback(this.state.baselineMarkdown, rich)) {
        this.revisions = new RevisionTracker();
      }
    } else if (draft !== this.getRichMarkdown() && !doc.eq(editor.state.doc)) {
      // Preserve earlier rich edits and group a source rewrite as one edit.
      const tr = closeHistory(editor.state.tr).replaceWith(0, editor.state.doc.content.size, doc.content);
      editor.view.dispatch(tr.setMeta('preventUpdate', true));
      editor.view.dispatch(closeHistory(editor.state.tr));
    }
    tab.preserveSource = false;
    this.state.mode = 'wysiwyg';
    tab.draftMarkdown = this.getRichMarkdown();
    this.setSource(null);
    return true;
  }

  recordEdit(tab: WorkspaceTab): void {
    if (this.mode === 'source') this.sourceText = this.sourceEditor.value;
    tab.editRevision += 1;
    this.state.revision = tab.editRevision;
  }

  // The debounced source analysis confirms normalized equality after a fast raw check.
  isDirty(): boolean {
    if (this.mode === 'source') return this.sourceText !== this.sourceBaselineRaw;
    return this.editor !== null && this.revisions.isDirty(this.editor.state.doc);
  }

  markSaved(markdown: string, richDoc: ProseMirrorNode | null, sourceRaw: string | null): void {
    this.state.baselineMarkdown = markdown;
    const baseline = richDoc ?? this.docFromMarkdown(markdown);
    if (baseline) this.revisions.markSaved(baseline);
    else this.revisions = new RevisionTracker();
    this.sourceBaselineRaw = sourceRaw ?? markdown;
  }

  private mountEditor(markdown: string): Editor {
    const baseDir = this.state.path ? dirNameFromPath(this.state.path) || null : null;
    if (this.editor) {
      this.editor.destroy();
      this.editor = null;
    }
    this.editorMount.innerHTML = '';

    const extensions = createEditorExtensions({ baseDir });
    const editor: Editor = new Editor({
      element: this.editorMount,
      extensions,
      content: markdown,
      contentType: 'markdown',
      autofocus: false,
      editorProps: {
        attributes: {
          spellcheck: 'false',
          autocapitalize: 'off',
          autocomplete: 'off',
          role: 'textbox',
          'aria-multiline': 'true',
          'aria-label': '文档正文',
        },
        transformPastedHTML: cleanPastedHtml,
        handlePaste: (_view, event): boolean => {
          if (this.mode !== 'wysiwyg' || this.editor !== editor) {
            return false;
          }
          const clipboard = event.clipboardData;
          if (!clipboard) {
            return false;
          }
          // Rich HTML from web pages keeps its structure and goes through the
          // default ProseMirror paste pipeline after visibility filtering.
          const html = clipboard.getData('text/html');
          if (html && html.trim()) {
            return false;
          }
          const text = clipboard.getData('text/plain');
          if (!text) {
            return false;
          }
          return insertMarkdownFromClipboard(editor, text);
        },
      },
      onTransaction: ({ editor: updated, transaction }) => {
        if (this.editor !== updated || !transaction.docChanged) return;
        for (const map of transaction.mapping.maps) {
          map.forEach((from, to, newFrom, newTo) => {
            this.changedUnits += to - from + newTo - newFrom;
          });
        }
      },
      onUpdate: ({ editor: updated }) => {
        if (this.editor === updated && this.mode === 'wysiwyg') {
          this.events.onUpdate();
        }
      },
      onSelectionUpdate: ({ editor: updated }) => {
        if (this.editor === updated && this.mode === 'wysiwyg') {
          this.events.onSelection();
        }
      },
    });
    // StarterKit's trailing paragraph is appended lazily by the next
    // transaction. Insert it now, before the caller records the clean baseline
    // and before this.editor points at the new instance, so an untouched load
    // followed by focus/click/selection stays clean.
    settleTrailingNode(editor);
    this.editor = editor;
    return editor;
  }

  recordReadingHeading(tab: WorkspaceTab): void {
    tab.readingHeading = undefined;
    const editor = this.editor;
    if (!editor || !tab.path || this.mounted !== tab) return;
    if (this.mode === 'source') {
      const headings = this.sourceHeadings(this.sourceText);
      if (!headings.length) return;
      const offset = this.sourceEditor.clientHeight ? sourceReadingPosition(this.sourceEditor).offset
        : this.sourceEditor.selectionStart;
      const heading = headings.reverse().find(item => item.pos <= offset);
      if (heading) tab.readingHeading = headingFingerprint(heading.text);
      return;
    }
    const pane = this.editorMount.closest<HTMLElement>('.editor-pane');
    const offset = pane?.clientHeight ? richReadingPosition(editor, pane).offset : editor.state.selection.head;
    editor.state.doc.nodesBetween(0, offset, node => {
      if (node.type.name === 'heading') tab.readingHeading = headingFingerprint(node.textContent);
      return !node.isTextblock;
    });
  }

  private restoreRichHeading(tab: WorkspaceTab, editor: Editor, heading: number): void {
    const matches: number[] = [];
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'heading' && headingFingerprint(node.textContent) === heading) matches.push(pos);
      return !node.isTextblock;
    });
    if (matches.length !== 1) return;
    const from = matches[0] + 1;
    tab.selection = { mode: 'wysiwyg', from, to: from };
    const pane = this.editorMount.closest<HTMLElement>('.editor-pane');
    if (pane?.clientHeight) {
      tab.scrollTop = Math.max(0, pane.scrollTop + editor.view.coordsAtPos(from).top - pane.getBoundingClientRect().top - 24);
    }
  }

  restoreRichSelection(tab: WorkspaceTab): void {
    const editor = this.editor;
    if (!editor || this.mounted !== tab) return;
    if (tab.restoreHeading !== undefined) {
      this.restoreRichHeading(tab, editor, tab.restoreHeading);
      tab.restoreHeading = undefined;
    }
    const saved = tab.selection;
    if (!saved || saved.mode !== 'wysiwyg') {
      return;
    }
    const { doc, selection, tr } = editor.state;
    if (selection.from === saved.from && selection.to === saved.to &&
        (selection.anchor > selection.head) === Boolean(saved.backward)) return;
    const clamp = (value: number) => Math.min(doc.content.size, Math.max(0, Math.trunc(value)));
    const from = doc.resolve(clamp(saved.from));
    const to = doc.resolve(clamp(saved.to));
    const restored = from.nodeAfter?.type.name === 'image' && to.pos === from.pos + 1
      ? new NodeSelection(from)
      : saved.backward ? TextSelection.between(to, from) : TextSelection.between(from, to);
    editor.view.dispatch(tr.setSelection(restored).setMeta('addToHistory', false));
  }

  recordSelection(tab: WorkspaceTab): void {
    if (this.mounted !== tab) return;
    if (this.mode === 'source') {
      tab.selection = {
        from: this.sourceEditor.selectionStart,
        to: this.sourceEditor.selectionEnd,
        mode: 'source',
        backward: this.sourceEditor.selectionDirection === 'backward',
      };
    } else if (this.editor) {
      const { from, to, anchor, head } = this.editor.state.selection;
      tab.selection = { from, to, mode: 'wysiwyg', backward: anchor > head };
    }
  }

  captureSourceView(tab: WorkspaceTab): SourceViewSnapshot | null {
    if (this.mode !== 'source' || tab.id !== this.state.tabId) return null;
    const editor = this.sourceEditor;
    return {
      tabId: tab.id,
      generation: tab.generation,
      editRevision: tab.editRevision,
      rawText: editor.value,
      selectionStart: editor.selectionStart,
      selectionEnd: editor.selectionEnd,
      selectionDirection: editor.selectionDirection ?? 'none',
      scrollTop: editor.scrollTop,
    };
  }

  restoreSourceView(tab: WorkspaceTab, snapshot: SourceViewRange, focus = true): void {
    if (this.mounted !== tab) return;
    const range = normalizeSourceViewRange(snapshot, this.sourceText.length);
    const editor = this.sourceEditor;
    if (tab.restoreHeading !== undefined) {
      const headings = this.sourceHeadings(this.sourceText).filter(item => headingFingerprint(item.text) === tab.restoreHeading);
      tab.restoreHeading = undefined;
      if (headings.length === 1) {
        range.selectionStart = range.selectionEnd = headings[0].pos;
        range.scrollTop = measureSource(editor, top => top(headings[0].pos) - 24);
      }
    }
    editor.setSelectionRange(range.selectionStart, range.selectionEnd, range.selectionDirection);
    const maxScroll = Math.max(0, editor.scrollHeight - editor.clientHeight);
    const targetScroll = clampSourceScrollTop(range.scrollTop, maxScroll);
    editor.scrollTop = targetScroll;
    const appliedScroll =
      maxScroll > 0 && Number.isFinite(editor.scrollTop)
        ? clampSourceScrollTop(editor.scrollTop, maxScroll)
        : targetScroll;
    tab.selection = {
      from: range.selectionStart,
      to: range.selectionEnd,
      mode: 'source',
      backward: range.selectionDirection === 'backward',
    };
    tab.scrollTop = appliedScroll;
    if (focus) editor.focus({ preventScroll: true });
  }

  getRichMarkdown(): string {
    if (!this.editor) {
      return '';
    }
    return normalizeMarkdown(this.editor.getMarkdown());
  }

  getCurrentMarkdown(): string {
    if (this.mode === 'source') {
      return this.mounted?.preserveSource ? this.sourceText : normalizeMarkdown(this.sourceText);
    }
    return this.getRichMarkdown();
  }

  /** Recovery and tab switches keep the text the user can still edit. */
  getDraftMarkdown(): string {
    return this.mode === 'source' ? this.sourceText : this.getRichMarkdown();
  }

  plainTextOf(doc: ProseMirrorNode): string {
    return doc.textBetween(0, doc.content.size, '\n', ' ');
  }

  sourceHeadings(source: string, scanned = extractSourceHeadings(source)) {
    if (!this.editor) return scanned;
    return sourceOutlineHeadings(this.editor, source, scanned) ?? scanned;
  }

  sourcePlainText(source: string): string {
    if (!source.trim() || !this.editor) {
      return '';
    }
    try {
      const json = this.editor.markdown?.parse(source);
      if (!json) {
        return source;
      }
      const doc = this.editor.schema.nodeFromJSON(json);
      return this.plainTextOf(doc);
    } catch {
      return source;
    }
  }

  /** Rebuild a ProseMirror node from Markdown without replacing the current editor. */
  private docFromMarkdown(markdown: string): ProseMirrorNode | null {
    if (!this.editor?.markdown) {
      return null;
    }
    try {
      const json = this.editor.markdown.parse(markdown);
      if (!json) {
        return null;
      }
      // marked parses an empty string to a doc with no block children, which
      // is not a valid ProseMirror doc. TipTap's real empty doc is one empty
      // paragraph; build that explicitly so baseline '' can be compared.
      const content = (json as { content?: unknown[] }).content;
      if ((!Array.isArray(content) || content.length === 0) && normalizeMarkdown(markdown) === '') {
        return this.editor.schema.nodeFromJSON({ type: 'doc', content: [{ type: 'paragraph' }] });
      }
      // Baselines must match the mounted editor's shape: TrailingNode keeps an
      // empty paragraph after a final heading/list/code block/table/hr, so a
      // parsed baseline for such Markdown needs the same trailing paragraph.
      return withTrailingParagraph(this.editor.schema.nodeFromJSON(json));
    } catch {
      return null;
    }
  }
}
