import { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { clampSourceScrollTop, normalizeSourceViewRange, type SourceViewRange, type SourceViewSnapshot } from '../lib/close-active';
import { normalizeMarkdown } from '../lib/markdown';
import { RevisionTracker } from '../lib/revision';
import type { TextStats } from '../lib/text';
import { dirNameFromPath } from '../lib/url';
import { UNTITLED_TITLE, type TabEditorMode, type WorkspaceTab } from '../lib/workspace';
import { createEditorExtensions, settleTrailingNode, withTrailingParagraph } from './extensions';
import { insertMarkdownFromClipboard } from './paste';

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
  /** Raw source snapshot accepted as the saved baseline (used for instant undo checks). */
  private sourceBaselineRaw: string | null = null;
  private readonly revisions = new RevisionTracker();

  constructor(
    private readonly editorMount: HTMLElement,
    private readonly sourceEditor: HTMLTextAreaElement,
    private readonly events: EditorEvents,
  ) {}

  get mode(): TabEditorMode {
    return this.state.mode;
  }

  mount(tab: WorkspaceTab, sourceView: SourceViewSnapshot | null): SourceViewRange | null {
    const raw = sourceView?.rawText ?? tab.draftMarkdown;
    const draft = normalizeMarkdown(raw);
    this.state.tabId = tab.id;
    this.state.path = tab.path;
    this.state.title = tab.title || UNTITLED_TITLE;
    this.state.revision = tab.editRevision;
    this.state.savedRevision = tab.isDirty || tab.forceDirty ? 0 : tab.editRevision;
    this.state.diskFingerprint = tab.diskFingerprint;
    this.state.diskModifiedMs = tab.diskModifiedMs;

    const editor = this.mountEditor(draft);
    const dirty = tab.isDirty || tab.forceDirty;
    const rich = sourceView ? draft : this.getRichMarkdown();
    const baseline = dirty ? this.docFromMarkdown(tab.baselineMarkdown) : editor.state.doc;
    if (baseline) this.revisions.markSaved(baseline);

    // Legacy recovery snapshots carry only text. A reference definition, for
    // example, can disappear in the rich tree and make a real edit look clean.
    const selection = tab.selection?.mode === 'source' ? tab.selection : null;
    const losesDraft = dirty && (
      rich !== raw || (draft !== tab.baselineMarkdown && baseline?.eq(editor.state.doc))
    );
    const useSource = Boolean(sourceView || losesDraft || (selection && rich !== draft));
    this.state.mode = useSource ? 'source' : 'wysiwyg';
    tab.draftMarkdown = useSource ? raw : rich;
    tab.baselineMarkdown = dirty || useSource ? normalizeMarkdown(tab.baselineMarkdown) : tab.draftMarkdown;
    tab.isDirty = dirty;
    this.state.isDirty = dirty;
    this.state.baselineMarkdown = tab.baselineMarkdown;
    this.setSource(useSource ? raw : null);
    if (!useSource) return null;
    return sourceView ?? {
      selectionStart: selection?.from ?? 0,
      selectionEnd: selection?.to ?? 0,
      selectionDirection: 'none',
      scrollTop: tab.scrollTop,
    };
  }

  private setSource(raw: string | null): void {
    this.sourceText = raw ?? '';
    this.sourceEditor.value = this.sourceText;
    this.sourceBaselineRaw = raw === null ? null : this.state.baselineMarkdown;
    if (raw !== null) {
      this.sourceEditor.scrollTop = 0;
      this.sourceEditor.setSelectionRange(0, 0);
    }
  }

  enterSource(): void {
    this.state.mode = 'source';
    this.setSource(this.getRichMarkdown());
  }

  exitSource(tab: WorkspaceTab): void {
    const draft = this.getCurrentMarkdown();
    this.state.mode = 'wysiwyg';
    this.mountEditor(draft);
    tab.draftMarkdown = this.getRichMarkdown();
    this.setSource(null);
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
        handlePaste: (_view, event): boolean => {
          if (this.mode !== 'wysiwyg' || this.editor !== editor) {
            return false;
          }
          const clipboard = event.clipboardData;
          if (!clipboard) {
            return false;
          }
          // Rich HTML from web pages keeps its structure and goes through the
          // default ProseMirror paste pipeline untouched.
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

  restoreRichSelection(tab: WorkspaceTab): void {
    const editor = this.editor;
    const saved = tab.selection;
    if (!editor || !saved || saved.mode !== 'wysiwyg') {
      return;
    }
    const size = editor.state.doc.content.size;
    const max = Math.max(1, size - 1);
    const clamp = (value: number) => Math.min(max, Math.max(1, Math.trunc(value)));
    const from = clamp(Math.min(saved.from, saved.to));
    const to = clamp(Math.max(saved.from, saved.to));
    try {
      editor.commands.setTextSelection({ from, to });
    } catch {
      try {
        editor.commands.setTextSelection(from);
      } catch {
        // Positions changed beyond recognition; leave the caret at the start.
      }
    }
  }

  recordSelection(tab: WorkspaceTab): void {
    if (this.mode === 'source') {
      tab.selection = {
        from: this.sourceEditor.selectionStart,
        to: this.sourceEditor.selectionEnd,
        mode: 'source',
      };
    } else if (this.editor) {
      const { from, to } = this.editor.state.selection;
      tab.selection = { from, to, mode: 'wysiwyg' };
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
    const range = normalizeSourceViewRange(snapshot, this.sourceText.length);
    const editor = this.sourceEditor;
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
      return normalizeMarkdown(this.sourceText);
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
