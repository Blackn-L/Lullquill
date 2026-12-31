import type { Editor, JSONContent } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Selection, TextSelection } from '@tiptap/pm/state';
import {
  desktop,
  toErrorMessage,
  type FolderMarkdownFile,
  type RecoverySnapshot,
} from './bridge';
import { EditorSession, type DocumentState } from './editor/editor-session';
import { codeBlockConversionBlockedByImage } from './editor/extensions';
import { insertMath, insertMermaid, installMathEditing } from './editor/math';
import { moveOutlineSection, outlineMoveTarget, sourceHeadingCaret } from './editor/outline-move';
import { insertMarkdownFromClipboard, insertPlainText, insertTabularTextFromClipboard, readPlainPaste } from './editor/paste';
import { insertTextareaTextUndoable, replaceWholeTextareaUndoable, type TextareaEditFallbackInfo } from './editor/source-edit';
import { outputDocument, type OutputCommand } from './export/output';
import { ImageAssetController } from './images/image-asset-controller';
import {
  renameRichImageReferences,
  replaceImageReferencesInMarkdown,
  type ImageReferenceMatchOptions,
} from './images/image-assets';
import { CloseController } from './lib/close-controller';
import { icon, logoSvg } from './lib/icons';
import { replaceFileNameInPath, validateMarkdownFileName } from './lib/file-name';
import { FileSessionController } from './lib/file-session-controller';
import { LinkNavigation } from './lib/link-navigation';
import { SaveController } from './lib/save-controller';
import {
  normalizeMarkdown,
  type OutlineHeading,
  type SourceHeading,
} from './lib/markdown';
import {
  AutosaveScheduler,
  DEFAULT_AUTOSAVE_MAX_INTERVAL_MS,
  DEFAULT_AUTOSAVE_TRAILING_MS,
  createBrowserRecoveryStore,
  createSerializedRecoveryStore,
  listBrowserRecoveriesSync,
  type SerializedRecoveryStore,
} from './lib/recovery';
import { countTextStats, type TextStats } from './lib/text';
import { formatWritingStats } from './lib/writing-stats';
import {
  fileNameFromPath,
  isDocumentLink,
  isExternalOpenableUrl,
  isSafeEditorHref,
} from './lib/url';
import { PLATFORM, formatShortcut } from './lib/platform';
import { installTabWheelScroll } from './lib/tab-wheel';
import { WELCOME_MARKDOWN } from './lib/welcome';
import { UpdateReminder } from './lib/updates';
import { WorkspaceController } from './lib/workspace-controller';
import { isPristineWelcomeTab } from './lib/welcome-tab';
import {
  UNTITLED_TITLE,
  createTab,
  createTabId,
  draftForSave,
  isUntitledEmptyClean,
  tabFolderLabels,
  type RecentFile,
  type TabEditorMode,
  type TabSelection,
  type WorkspaceTab,
} from './lib/workspace';
import { FindReplaceController } from './ui/find-bar';
import { FocusMode } from './ui/focus-mode';
import type { FolderOpenResult } from './ui/folder-menu';
import { installImagePreview } from './ui/image-preview';
import { loadDialogs } from './ui/lazy-dialogs';
import { MenuBar, type MenuItemState } from './ui/menubar';
import { ModalHost, preloadModalRuntime } from './ui/modal';
import { restoreRichView, richReadingPosition, sourceRangeForRichView, sourceReadingPosition, trackReadingPosition } from './ui/mode-view';
import { OutlineActions } from './ui/outline-actions';
import { installOutlineResizer } from './ui/outline-resizer';
import { installOutlineSort, type OutlineSortSession } from './ui/outline-sort';
import { measureSourceHeadings } from './ui/source-layout';
import { TableTools } from './ui/table-tools';
import { mountToaster, notify, type NoticeKind, type NotifyOptions } from './ui/toaster';
import { TypewriterMode } from './ui/typewriter';

type EditorMode = TabEditorMode;
type ToastKind = NoticeKind;
type DialogModule = typeof import('./ui/dialogs');
type FolderMenuModule = typeof import('./ui/folder-menu');

interface ActiveLinkInfo {
  from: number;
  to: number;
  href: string;
  text: string;
}

interface SelectedInlineContent {
  imagePositions: number[];
  hasOtherContent: boolean;
}

interface SelectedTextContent {
  hasNonWhitespaceText: boolean;
  hasNonTextInline: boolean;
  crossesBlockBoundary: boolean;
}

/**
 * Inspect the inline content covered by a non-empty selection. Block wrappers
 * are ignored; images are recorded by position and any other inline node
 * (text, hard break, inline math, ...) marks the selection as mixed.
 */
function inspectSelectedInlineContent(
  doc: ProseMirrorNode,
  from: number,
  to: number,
): SelectedInlineContent {
  const imagePositions: number[] = [];
  let hasOtherContent = false;
  if (from >= to) return { imagePositions, hasOtherContent };
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name === 'image') {
      imagePositions.push(pos);
      return false;
    }
    if (node.isInline) {
      if (node.isText) {
        // Spaces, tabs, newlines and NBSP between images are layout only.
        // Visible text is what makes a selection mixed text+image.
        if (!/^\s*$/u.test(node.text ?? '')) hasOtherContent = true;
      } else if (node.type.name !== 'hardBreak') {
        // Hard breaks between images are layout too; inline formulas and
        // other inline atoms are real content alongside the images.
        hasOtherContent = true;
      }
    }
    return true;
  });
  return { imagePositions, hasOtherContent };
}

/**
 * Inspect an edit range for the plain-text link path. Placeholder spaces
 * returned by `textBetween` for inline leaves are not real whitespace: only
 * covered text runs decide that, and any non-text inline node is content.
 */
function inspectSelectedTextContent(
  doc: ProseMirrorNode,
  from: number,
  to: number,
): SelectedTextContent {
  let hasNonWhitespaceText = false;
  let hasNonTextInline = false;
  let crossesBlockBoundary = false;
  let firstTextblock: ProseMirrorNode | null = null;
  if (from >= to) {
    return { hasNonWhitespaceText, hasNonTextInline, crossesBlockBoundary };
  }
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.isTextblock) {
      if (firstTextblock === null) firstTextblock = node;
      else if (firstTextblock !== node) crossesBlockBoundary = true;
      return true;
    }
    if (!node.isInline) return true;
    if (!node.isText) {
      hasNonTextInline = true;
      return true;
    }
    const start = Math.max(from, pos);
    const end = Math.min(to, pos + node.nodeSize);
    if (end > start && !/^\s*$/u.test((node.text ?? '').slice(start - pos, end - pos))) {
      hasNonWhitespaceText = true;
    }
    return true;
  });
  return { hasNonWhitespaceText, hasNonTextInline, crossesBlockBoundary };
}

interface WorkspaceStateSnapshot {
  ready: boolean;
  activeTabId: string | null;
  tabs: Array<{
    id: string;
    path: string | null;
    title: string;
    baselineMarkdown: string;
    draftMarkdown: string;
    isDirty: boolean;
    forceDirty: boolean;
    diskFingerprint: string | null;
    diskModifiedMs: number | null;
    selection: TabSelection | null;
    scrollTop: number;
    generation: number;
  }>;
  recentFiles: RecentFile[];
  savingTabIds: string[];
}

interface DevApi {
  readonly editor: Editor | null;
  getMarkdown(): string;
  getState(): DocumentState & { sourceText: string; headings: Array<{ level: number; text: string; pos: number }> };
  getWorkspaceState(): WorkspaceStateSnapshot;
  getReadingPosition(): { offset: number; top: number };
}

declare global {
  interface Window {
    __lullquill?: DevApi;
  }
}

const OUTLINE_STORAGE_KEY = 'lullquill.outline.open';
const CARD_EXPORT_STORAGE_KEY = 'lullquill.export.cards';
const SAVE_LABELS = { untitled: '', unsaved: '未保存', saved: '已保存' };
/** Derived statistics may lag a pause in typing; the dirty dot never waits for them. */
const RICH_ANALYSIS_DEBOUNCE_MS = 120;
const SOURCE_ANALYSIS_DEBOUNCE_MS = 140;
const SOURCE_READING_POSITION = 0.3;
/** Autosave cadence: trailing idle delay plus a hard max wait for continuous typing. */
const AUTOSAVE_DEBOUNCE_MS = DEFAULT_AUTOSAVE_TRAILING_MS;
const AUTOSAVE_MAX_INTERVAL_MS = DEFAULT_AUTOSAVE_MAX_INTERVAL_MS;
/** Lightweight poll for changes made by other programs to the active saved file. */
const EXTERNAL_CHECK_INTERVAL_MS = 3000;

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

// The native CommonMark scanner does not know which lines our Markdown
// extensions hide or preserve verbatim. Use the editor's parser for those
// documents so saving, word counts and outline positions agree in both modes.
function needsEditorAnalysis(source: string): boolean {
  if (/^\uFEFF?---[ \t]*\n|<|\[\^|^ {0,3}\[toc\][ \t]*$|\$[^\n$]*\$|\\[([]/im.test(source)) return true;
  return /(?:^|\r?\n)[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[[ xX]\][ \t]*(?=\r?(?:\r?\n|$))/.test(source);
}

export class LullquillApp {
  private readonly modalHost: ModalHost;
  private readonly menuBar: MenuBar;
  private readonly updates?: UpdateReminder;
  private readonly focusMode: FocusMode;
  private readonly typewriter: TypewriterMode;
  private readonly outlineActions: OutlineActions;
  private outputBusy = false;
  private showCardExport = true;

  private readonly shell: HTMLElement;
  private readonly titlebar: HTMLElement;
  private readonly tabBar: HTMLElement;
  /** Horizontal scroller that contains the tablist and the sibling closer layer. */
  private readonly tabViewport: HTMLElement;
  /** Overlay layer for the close buttons; deliberately outside role=tablist. */
  private readonly tabClosers: HTMLElement;
  /** The "+" button is static template chrome outside the tablist; bound once in bindEvents. */
  private readonly tabNew: HTMLButtonElement;
  /** Layout-transparent host for the lazily mounted same-folder quick picker. */
  private readonly folderMenuRoot: HTMLElement;
  private folderMenuModule: FolderMenuModule | null = null;
  private folderMenuSignature: string | null = null;
  private tabLayoutObserver: ResizeObserver | null = null;
  private readonly overlayOutline = window.matchMedia('(max-width: 700px)');
  private dockedOutlineOpen = false;
  private outlineCloseCleanup: (() => void) | null = null;
  private readonly titlebarDoc: HTMLElement;
  private readonly docTitle: HTMLElement;
  private readonly dirtyDot: HTMLElement;
  private readonly outlineToggle: HTMLButtonElement;
  /** Custom caption buttons exist only in the Windows borderless shell. */
  private readonly winMin?: HTMLButtonElement;
  private readonly winMax?: HTMLButtonElement;
  private readonly winClose?: HTMLButtonElement;
  /**
   * Whether the previous primary-button press was accepted on draggable
   * Windows caption surface. Chromium counts consecutive presses by position,
   * time and button only, never by DOM target, so `detail === 2` alone cannot
   * tell a caption double-click from a press on caption area newly uncovered
   * by a control that received the previous press.
   */
  private captionPressAccepted = false;
  private readonly outlineEl: HTMLElement;
  private readonly outlineClose: HTMLButtonElement;
  private readonly outlineNav: HTMLElement;
  private readonly outlineList: HTMLUListElement;
  private readonly outlineEmpty: HTMLElement;
  private readonly editorPane: HTMLElement;
  private readonly editorMount: HTMLElement;
  private readonly sourceEditor: HTMLTextAreaElement;
  private readonly saveState: HTMLElement;
  private readonly saveStateText: HTMLElement;
  private readonly wordStats: HTMLElement;
  private readonly sourceToggle: HTMLButtonElement;
  private readonly sourceToggleIcon: HTMLElement;
  private readonly sourceToggleLabel: HTMLElement;
  private readonly tableTools: TableTools;
  /** Find/replace row; its keyboard shield is installed at import time. */
  private readonly findReplace: FindReplaceController;
  /** Local image asset paste/drop pipeline bound to the live document. */
  private readonly imageAssets: ImageAssetController;

  private readonly session: EditorSession;
  private readonly close: CloseController;

  private get editor(): Editor | null {
    return this.session.editor;
  }

  private get state(): DocumentState {
    return this.session.state;
  }

  private get mode(): EditorMode {
    return this.session.mode;
  }

  private get sourceText(): string {
    return this.session.sourceText;
  }

  private analysisTimer: number | null = null;
  private analysisGeneration = 0;
  private headings: OutlineHeading[] = [];
  private sourceHeadings: SourceHeading[] = [];
  private sourceLayout?: { headings: SourceHeading[]; width: number; height: number; theme?: string; tops: number[] };
  private sourceTabExit = false;
  private renderedHeadings: readonly OutlineHeading[] | null = null;
  private renderedOutlineTab: string | null = null;
  private activeOutlineIndex = -1;
  private cursorHeadingIndex = -1;
  private outlineLockUntil = 0;
  private tableRaf = 0;
  private unlisteners: Array<() => void> = [];
  private disposers: Array<() => void> = [];

  private readonly workspace = new WorkspaceController(() => this.recordActiveUi());
  private readonly recoveryStore: SerializedRecoveryStore;

  private get tabs(): readonly WorkspaceTab[] {
    return this.workspace.tabs;
  }

  private get activeTabId(): string | null {
    return this.workspace.activeTabId;
  }

  /**
   * The auto-created placeholder of a genuinely fresh launch while it is still
   * pristine. Browser preview fills it with the welcome document immediately;
   * desktop starts with a blank placeholder and only fills it after startup has
   * ruled out a saved workspace and a startup file. Only this tab may be turned
   * into an ordinary blank tab by Ctrl+N / "+" (see newDocument).
   */
  private freshWelcomePlaceholder: WorkspaceTab | null = null;
  /**
   * True for a desktop launch with no saved workspace until the first batch of
   * open requests arrives. Any earlier user edit or Ctrl+N abandons the welcome copy.
   */
  private welcomeDecisionPending = false;
  private readonly autosaveScheduler = new AutosaveScheduler({
    trailingMs: AUTOSAVE_DEBOUNCE_MS,
    maxIntervalMs: AUTOSAVE_MAX_INTERVAL_MS,
  });
  private readonly files: FileSessionController;
  private readonly saves: SaveController;
  private readonly navigation: LinkNavigation;
  private recentTabIds: string[] = [];
  private readonly notifiedSourceTabs = new WeakSet<WorkspaceTab>();
  private externalMonitorTimer: number | null = null;
  private recoveryPromptActive = false;
  private folderOpenSeq = 0;

  constructor(private readonly root: HTMLElement) {
    this.recoveryStore = createSerializedRecoveryStore(
      desktop.isTauri
        ? {
            save: snapshot => desktop.saveRecoverySnapshot(snapshot),
            list: () => desktop.listRecoverySnapshots(),
            delete: id => desktop.deleteRecoverySnapshot(id),
          }
        : createBrowserRecoveryStore(),
    );

    this.root.innerHTML = this.shellTemplate();

    this.shell = this.must('#app-shell');
    this.titlebar = this.must('#titlebar');
    this.tabBar = this.must('#tab-bar');
    this.tabViewport = this.must('#tab-viewport');
    this.tabClosers = this.must('#tab-closers');
    this.tabNew = this.must<HTMLButtonElement>('.tab-new');
    this.folderMenuRoot = this.must('#folder-menu-root');
    this.titlebarDoc = this.must('#titlebar-doc');
    this.docTitle = this.must('#doc-title');
    this.dirtyDot = this.must('#dirty-dot');
    this.outlineToggle = this.must<HTMLButtonElement>('#outline-toggle');
    if (PLATFORM === 'windows') {
      this.winMin = this.must<HTMLButtonElement>('#win-min');
      this.winMax = this.must<HTMLButtonElement>('#win-max');
      this.winClose = this.must<HTMLButtonElement>('#win-close');
    }
    this.outlineEl = this.must('#outline');
    this.outlineClose = this.must<HTMLButtonElement>('#outline-close');
    this.outlineNav = this.must('#outline-nav');
    this.outlineList = this.must<HTMLUListElement>('#outline-list');
    this.outlineEmpty = this.must('#outline-empty');
    this.editorPane = this.must('#editor-pane');
    this.editorMount = this.must('#editor-mount');
    this.sourceEditor = this.must<HTMLTextAreaElement>('#source-editor');
    this.saveState = this.must('#save-state');
    this.saveStateText = this.must('#save-state-text');
    this.wordStats = this.must('#word-stats');
    this.sourceToggle = this.must<HTMLButtonElement>('#source-toggle');
    this.sourceToggleIcon = this.must('#source-toggle-icon');
    this.sourceToggleLabel = this.must('#source-toggle-label');

    this.session = new EditorSession(this.editorMount, this.sourceEditor, {
      onUpdate: () => this.handleEditorUpdate(),
      onSelection: () => {
        this.updateOutlineActiveByCursor();
        this.scheduleTableUpdate();
        this.recordSelection();
      },
    });
    this.focusMode = new FocusMode({
      shell: this.shell,
      titlebar: this.titlebar,
      editorPane: this.editorPane,
      sourceEditor: this.sourceEditor,
      getEditor: () => this.editor,
      getTabId: () => this.activeTabId,
      onChange: () => this.scheduleTableUpdate(),
    });
    this.disposers.push(() => this.focusMode.dispose());
    this.files = new FileSessionController(this.workspace, {
      closing: () => this.close.active,
      monitorBlocked: tab => this.close.active || this.modalHost.isOpen ||
        this.recoveryPromptActive || this.saves.blocksMonitor(tab),
      activate: (id, focus) => this.switchTab(id, focus),
      flush: () => this.flushActiveTabBeforeDetach(),
      releasePlaceholder: tab => {
        this.forgetAutosave(tab.id);
        this.abandonFreshWelcome(tab);
      },
      mount: (tab, restoreUi, focus) => {
        if (restoreUi && this.state.tabId === tab.id) this.recordActiveUi();
        this.mountTab(tab, { restoreUi, focus });
      },
      renderTabs: () => this.renderTabs(),
      forgetAutosave: id => this.forgetAutosave(id),
      deleteRecovery: id => this.deleteRecoverySnapshot(id),
      deleted: tab => this.markTabDeletedOnDisk(tab),
      conflict: (tab, stamp) => this.saves.externalConflict(tab, stamp),
      toast: (message, kind) => this.toast(message, kind),
    });
    this.navigation = new LinkNavigation({
      active: () => this.workspace.active,
      find: id => this.workspace.find(id),
      capture: () => this.recordActiveUi(),
      open: (path, shouldCommit) => {
        const epoch = this.workspace.activeEpoch;
        return this.files.open(path, {
          shouldCommit: () => this.workspace.activeEpoch === epoch && !this.modalHost.isOpen && shouldCommit(),
        });
      },
      activate: id => this.switchTab(id),
      titles: () => this.currentHeadings().map(heading => heading.text),
      jump: index => this.onOutlineItemClick(index),
      restore: tab => this.restoreLinkPosition(tab),
      error: message => this.toast(message, 'error'),
    });
    this.saves = new SaveController(this.workspace, this.session, this.files, {
      getModalHost: () => this.modalHost,
      getSourceEditor: () => this.sourceEditor,
      confirm: async options => {
        const dialogs = await this.dialogsOrNotify();
        return dialogs ? dialogs.confirmFileConflict(this.modalHost, options) : 'cancel';
      },
      refresh: tab => {
        if (tab === this.workspace.active) {
          if (tab.isDirty && this.mode === 'source') this.scheduleSourceAnalysis(0);
          this.renderTitle();
          this.renderStatus();
        }
        this.renderTabs();
      },
      scheduleAutosave: id => this.scheduleAutosave(id),
      clearRecovery: id => {
        this.cancelPendingAutosave(id);
        return this.deleteRecoverySnapshot(id);
      },
      toast: (message, kind) => this.toast(message, kind),
    });
    this.close = new CloseController(this.workspace, this.session, this.saves.pending, {
      dismissDialogs: () => {
        if (this.modalHost.isOpen) this.modalHost.cancel(false);
        this.menuBar.close(false);
      },
      flush: () => this.flushActiveTabBeforeDetach(),
      activate: id => this.switchTab(id),
      confirm: async tab => {
        const dialogs = await this.dialogsOrNotify();
        if (!dialogs || this.workspace.active !== tab) return 'cancel';
        return dialogs.confirmUnsaved(this.modalHost, tab.title);
      },
      save: id => this.saves.save(id),
      discard: tab => this.discardTabLocalChanges(tab),
      remove: id => this.removeTab(id),
      restoreView: (tab, view) => {
        this.session.restoreSourceView(tab, view);
        this.updateOutlineActiveByCaret();
      },
      forceClose: version => this.forceCloseApp(version),
    });

    // Find/replace reads the live editor, mode and source textarea through
    // getters so it survives editor remounts, tab switches and mode switches.
    this.findReplace = new FindReplaceController({
      mount: this.must('#find-host'),
      getEditor: () => this.editor,
      getMode: () => this.mode,
      getSourceTextarea: () => this.sourceEditor,
      onToast: message => this.toast(message, 'info'),
    });
    // Image paste/drop saves next to the active document's path and inserts
    // through the real editor (WYSIWYG) or textarea input pipeline (source).
    this.imageAssets = new ImageAssetController({
      openDroppedDocuments: paths => this.openDroppedDocuments(paths),
      getDocumentPath: () => this.workspace.active?.path ?? null,
      getDocumentId: () => this.activeTabId,
      // modalHost is assigned later in the constructor; these callbacks are
      // only consulted from paste/drop/import work that cannot run before then.
      isInteractionBlocked: () => this.modalHost.isOpen || this.close.active,
      getMode: () => this.mode,
      getEditor: () => this.editor,
      getSourceTextarea: () => this.sourceEditor,
      onToast: (message, kind) => this.toast(message, kind),
      dropTarget: this.editorPane,
      // Editable text that arrives with an image preview (Word / PowerPoint /
      // Excel): insert the text the paste event already delivered. Nothing
      // here reads the clipboard again or checks whether the document is saved.
      insertClipboardText: (text, kind) => {
        if (this.mode === 'source') {
          const textarea = this.sourceEditor;
          const outcome = insertTextareaTextUndoable(textarea, text.replace(/\r\n?/g, '\n'));
          if (!outcome.applied) this.toast('无法粘贴到源码编辑区', 'error');
          return;
        }
        const editor = this.editor;
        if (!editor || editor.isDestroyed) return;
        if (kind === 'tabular-text' && insertTabularTextFromClipboard(editor, text)) return;
        insertPlainText(editor, text);
      },
    });
    this.disposers.push(() => {
      this.findReplace.dispose();
      this.imageAssets.dispose();
      this.tabLayoutObserver?.disconnect();
      this.tabLayoutObserver = null;
      this.cancelOutlineClose();
    });

    this.modalHost = new ModalHost(this.must('#modal-root'), target => {
      if (target === this.editor?.view.dom) this.focusEditor();
      else target.focus({ preventScroll: true });
    });
    this.menuBar = new MenuBar({
      container: this.must('#menubar'),
      getItemState: item => this.getMenuItemState(item.id ?? '', Boolean(item.richOnly), Boolean(item.checkable)),
      onAction: id => {
        void this.handleMenuAction(id);
      },
    });
    if (desktop.isTauri) {
      const help = this.must('#menubar-button-help');
      this.updates = new UpdateReminder((version, announce) => {
        help.toggleAttribute('data-update-available', !!version);
        help.title = version ? `Lullquill v${version} 可用` : '';
        help.setAttribute('aria-label', version ? `帮助，有新版本 v${version}` : '帮助');
        if (announce && version && document.hasFocus() && !this.focusMode.active &&
            !this.modalHost.isOpen && !this.close.active && !document.querySelector('.toast')) {
          this.toast(`Lullquill v${version} 已发布，可在“帮助”中查看`, 'info');
        }
      });
      this.disposers.push(() => this.updates?.stop());
    }

    const richView = {
      editorPane: this.editorPane,
      getEditor: () => this.editor,
      canInteract: () => this.mode === 'wysiwyg' && !this.modalHost.isOpen && !this.close.active && !document.body.inert,
    };
    this.tableTools = new TableTools({ ...richView, shell: this.shell, modalHost: this.modalHost });
    this.disposers.push(() => this.tableTools.dispose());
    this.disposers.push(installImagePreview({ ...richView, modalHost: this.modalHost }));
    this.disposers.push(installMathEditing({ ...richView, modalHost: this.modalHost }));
    this.typewriter = new TypewriterMode({
      shell: this.shell,
      editorPane: this.editorPane,
      sourceEditor: this.sourceEditor,
      getEditor: () => this.editor,
      canInteract: () => !this.modalHost.isOpen && !this.close.active && !document.body.inert,
    });
    this.outlineActions = new OutlineActions({
      list: this.outlineList,
      nav: this.outlineNav,
      header: this.must('.outline__header'),
      begin: () => this.beginOutlineSort(),
      getEditor: () => this.editor,
      getSource: () => this.mode === 'source' ? this.sourceEditor : null,
      getTabId: () => this.activeTabId ?? '',
      notify: (message, kind) => this.toast(message, kind),
    });
    this.disposers.push(() => this.typewriter.dispose(), () => this.outlineActions.dispose());

    // The toaster facade is synchronous; its Sonner/React view hydrates lazily
    // after first paint. The Radix theme menu is fetched right after mount.
    mountToaster(this.must('#toaster-root'));

    this.bindEvents();
    this.restoreViewPreferences();
    this.applyModeUi();
    if (desktop.isTauri) {
      // Desktop restores saved tabs and resolves the startup file
      // asynchronously. Always begin with an empty editable placeholder, never
      // onboarding copy: a launch that is about to open a startup file must not
      // flash the welcome document first. For a genuinely fresh launch (no
      // saved workspace metadata) the placeholder is remembered so the welcome
      // copy can be filled in later only if startup finds no file to open and
      // the user has not already started writing.
      const placeholder = this.createWelcomePlaceholder(false);
      if (this.workspace.startup === null) {
        this.freshWelcomePlaceholder = placeholder;
        this.welcomeDecisionPending = true;
      }
    } else {
      this.hydratePreviewWorkspace();
    }
    this.exposeDevApi();
    void this.initializeDesktop();
    this.hydrateThemeMenu();
    this.hydrateFolderMenu();
  }

  /**
   * Fetch the Radix-powered same-folder quick picker outside the entry bundle.
   * Once resolved it receives the latest tab snapshot; later workspace changes
   * are pushed through pushFolderMenu().
   */
  private hydrateFolderMenu(): void {
    const hydrate = (): void => {
      import('./ui/folder-menu')
        .then(module => {
          if (!this.folderMenuRoot.isConnected) {
            return;
          }
          this.folderMenuModule = module;
          this.folderMenuSignature = null;
          this.pushFolderMenu();
        })
        .catch(error => {
          console.error('[Lullquill] Unable to load folder menu', error);
          this.toast('当前目录文档菜单加载失败，请重新打开应用。', 'error');
        });
    };
    if (typeof window.queueMicrotask === 'function') {
      window.queueMicrotask(hydrate);
    } else {
      void Promise.resolve().then(hydrate);
    }
  }

  /** Stable props handed to the lazy island; its fetch effect keys on the document path only. */
  private readonly requestFolderListing = (documentPath: string) => desktop.listFolderMarkdownFiles(documentPath);

  /** Reveal a same-folder document's location in the OS file manager. */
  private readonly openFolderFileLocation = async (path: string): Promise<boolean> => {
    if (!desktop.isTauri) {
      this.toast('浏览器预览模式不支持打开文件位置，请在 Lullquill 桌面应用中使用。', 'info');
      return false;
    }
    try {
      await desktop.openDocumentLocation(path);
      return true;
    } catch (error) {
      this.toast(`无法打开文件位置：${toErrorMessage(error)}`, 'error');
      return false;
    }
  };

  /** Copy a same-folder document's absolute path, with a synchronous copy-event fallback. */
  private readonly copyFolderFilePath = async (path: string): Promise<boolean> => {
    let copied = false;
    try {
      await navigator.clipboard.writeText(path);
      copied = true;
    } catch {
      // Some desktop webviews only support the synchronous copy event.
      let written = false;
      const copy = (event: ClipboardEvent) => {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!event.clipboardData) return;
        event.clipboardData.setData('text/plain', path);
        written = true;
      };
      document.addEventListener('copy', copy, true);
      try {
        if (!document.execCommand?.('copy') || !written) throw new Error();
        copied = true;
      } catch {
        copied = false;
      } finally {
        document.removeEventListener('copy', copy, true);
      }
    }
    if (copied) {
      this.toast('已复制文件路径', 'success');
      return true;
    }
    this.toast('复制文件路径失败，请检查剪贴板权限。', 'error');
    return false;
  };

  private async applyFolderRename(path: string, result: FolderMarkdownFile): Promise<WorkspaceTab | null> {
    const updated = this.workspace.renameFile(path, result.path, result.name);
    const active = this.workspace.active;
    const renamedActive = active && updated.includes(active) ? active : null;
    if (renamedActive) {
      this.state.path = result.path;
      this.state.title = result.name;
    }
    this.renderTabs();
    this.renderTitle();
    this.renderStatus();
    this.pushFolderMenu();
    this.workspace.persist();
    await Promise.all(updated.map(tab => {
      const dirty = tab.isDirty || tab.forceDirty || (tab === active && this.state.isDirty);
      if (!dirty) return this.deleteRecoverySnapshot(tab.id);
      // The live editor may have newer edits than the draft on the tab.
      if (tab === active) tab.draftMarkdown = this.session.getDraftMarkdown();
      this.cancelPendingAutosave(tab.id);
      return this.enqueueRecoverySnapshot(tab);
    }));
    this.toast(`已重命名为“${result.name}”`, 'success');
    return renamedActive;
  }

  /**
   * Rename a document in its own folder through the rename dialog. The native
   * command owns the filesystem move; this controller owns waiting for any
   * in-flight save, applying the returned path to workspace metadata, and
   * rebinding the recovery snapshot so a dirty draft follows the new path.
   */
  private readonly renameFolderFile = async (path: string, currentName: string): Promise<boolean> => {
    const dialogs = await this.dialogsOrNotify();
    if (!dialogs || this.modalHost.isOpen || this.close.active) {
      return false;
    }
    let cancelled = false;
    const outcome: { activeTab: WorkspaceTab | null } = { activeTab: null };
    const completion = dialogs.openRenameDialog(this.modalHost, {
      currentName,
      onSubmit: async newName => {
        const checked = validateMarkdownFileName(newName);
        if (!checked.ok) {
          return checked.error;
        }
        let tab = this.workspace.findByPath(path);
        const pending = tab && this.saves.pending.get(tab);
        if (pending) {
          const saved = await pending.done.catch(() => false);
          if (cancelled || this.close.active) return '已取消重命名。';
          if (!saved) return '当前文档尚未保存成功，无法重命名。请先处理保存问题后再试。';
          // A queued Save As may have rebound the tab to a different file.
          tab = this.workspace.findByPath(path);
        }
        outcome.activeTab = tab;
        const newPath = replaceFileNameInPath(path, checked.value);
        if (newPath === path) return null;
        if (this.workspace.pathTaken(path, tab) || (tab && this.saves.pending.has(tab))) {
          return '文件正在保存，请稍后再重命名。';
        }
        if (this.workspace.pathTaken(newPath, tab)) {
          return '另一个标签已打开同名文件，无法重命名。';
        }
        try {
          await this.workspace.runRename(path, newPath, async () => {
            const result = await desktop.renameMarkdownFile(path, checked.value);
            outcome.activeTab = await this.applyFolderRename(path, result);
          });
          return null;
        } catch (error) {
          return toErrorMessage(error);
        }
      },
    });
    void completion.then(renamed => {
      if (!renamed) cancelled = true;
    });
    const renamed = await completion;
    if (renamed && outcome.activeTab && this.workspace.active === outcome.activeTab) {
      this.focusEditor();
    }
    return renamed;
  };

  /** A slower drop must yield to a newer selection, edit, or folder pick. */
  private async openDroppedDocuments(paths: string[]): Promise<void> {
    const request = ++this.folderOpenSeq;
    for (const path of paths) {
      const blocked = () => this.close.active || this.modalHost.isOpen || request !== this.folderOpenSeq;
      if (blocked()) return;
      const epoch = this.workspace.activeEpoch;
      const revision = this.state.revision;
      const current = () => !blocked() && this.workspace.activeEpoch === epoch && this.state.revision === revision;
      const opened = await this.files.open(path, { shouldCommit: current });
      if (opened) {
        if (this.workspace.findByPath(path) !== this.workspace.active) return;
      } else if (!current()) {
        return;
      }
    }
  }

  private readonly openFolderEntry = (path: string): FolderOpenResult => {
    const requestId = (this.folderOpenSeq += 1);
    const originActiveTabId = this.activeTabId;
    const originEpoch = this.workspace.activeEpoch;
    const alreadyOpen = this.workspace.findByPath(path) !== null;
    // A newer folder pick, or the user moving to another tab/document while a
    // slow read is pending, supersedes this pick; its late read must not steal
    // focus back or replace what the user chose afterwards. The epoch makes a
    // departure permanent for this pick even if the user later returns to the
    // original tab id (alpha -> epsilon -> alpha must not revive eta).
    const isStillCurrent = (): boolean =>
      requestId === this.folderOpenSeq &&
      this.workspace.activeEpoch === originEpoch &&
      this.activeTabId === originActiveTabId;
    const completion = this.files.open(path, {
      shouldCommit: isStillCurrent,
      focus: () => {
        // A slow folder read must not pull focus back from the search field.
        const active = document.activeElement;
        if (!active || active === document.body || active.id === 'folder-menu-trigger' ||
            active.closest('.folder-menu') || this.editorPane.contains(active)) return 'editor';
        return 'preserve';
      },
    });
    // An already-open row switches and mounts synchronously before the first
    // await inside open; a closed row stays pending on the disk read.
    return alreadyOpen ? { status: 'opened' } : { status: 'pending', completion };
  };

  /**
   * Push the current workspace snapshot into the mounted folder menu island.
   * Safe before the chunk resolves (no-op); identical snapshots are skipped so
   * keystrokes do not re-render the trigger needlessly.
   */
  private pushFolderMenu(): void {
    const module = this.folderMenuModule;
    if (!module || !this.folderMenuRoot.isConnected) {
      return;
    }
    const activeTabId = this.activeTabId;
    const tabs = this.tabs.map(tab => {
      const isActive = tab.id === activeTabId;
      return {
        id: tab.id,
        path: tab.path,
        // The active tab's live title and dirty flag can be ahead of its stored record.
        title: isActive ? this.state.title || tab.title : tab.title,
        isDirty: isActive ? this.state.isDirty || tab.isDirty : tab.isDirty,
        forceDirty: tab.forceDirty,
      };
    });
    const documentPath = this.workspace.active?.path ?? null;
    const signature = JSON.stringify([documentPath, activeTabId, tabs]);
    if (signature === this.folderMenuSignature) {
      return;
    }
    this.folderMenuSignature = signature;
    module.mountFolderMenu(this.folderMenuRoot, {
      documentPath,
      activeTabId,
      tabs,
      listFolder: this.requestFolderListing,
      onOpenFile: this.openFolderEntry,
      onFocusEditor: () => this.focusEditor(),
      onOpenFileLocation: this.openFolderFileLocation,
      onCopyFilePath: this.copyFolderFilePath,
      onRenameFile: this.renameFolderFile,
    });
  }

  /** Fetch the Radix-powered status-bar theme menu outside the entry bundle. */
  private hydrateThemeMenu(): void {
    const container = this.must('#theme-menu-root');
    const hydrate = (): void => {
      import('./ui/theme-menu')
        .then(module => {
          if (container.isConnected) {
            module.mountThemeSwitcher(container);
          }
        })
        .catch(error => {
          console.error('[Lullquill] Unable to load theme menu', error);
          this.toast('主题菜单加载失败，请重新打开应用。', 'error');
        });
    };
    if (typeof window.queueMicrotask === 'function') {
      window.queueMicrotask(hydrate);
    } else {
      void Promise.resolve().then(hydrate);
    }
  }

  /**
   * Fetch the dialog bundle on demand. A failed chunk load never leaves an
   * unhandled rejection or a half-open modal; the caller aborts the action and
   * the user gets an ordinary error notice instead.
   */
  private async dialogsOrNotify(): Promise<DialogModule | null> {
    try {
      return await loadDialogs();
    } catch (error) {
      this.toast(`无法打开对话框：${toErrorMessage(error)}`, 'error');
      return null;
    }
  }

  // ---------------------------------------------------------------------------
  // DOM scaffolding
  // ---------------------------------------------------------------------------

  private shellTemplate(): string {
    return `
<div class="app-shell" id="app-shell" data-mode="wysiwyg" data-platform="${PLATFORM}">
  <header class="titlebar" id="titlebar"${PLATFORM === 'macos' ? ' data-tauri-drag-region' : ''}>
    <div class="titlebar__brand">
      <span class="brand-mark" aria-hidden="true">${logoSvg(22, 'lq-title')}</span>
      <nav class="menubar" id="menubar" role="menubar" aria-label="应用菜单"></nav>
    </div>
    <div class="titlebar__doc" id="titlebar-doc">
      <span class="doc-dirty-dot" id="dirty-dot" aria-hidden="true" hidden></span>
      <span class="doc-title" id="doc-title">未命名</span>
    </div>
    <div class="titlebar__actions">
      <button type="button" class="icon-button titlebar__outline-toggle" id="outline-toggle" aria-label="切换大纲" title="大纲 (${formatShortcut('Ctrl+Shift+L')})" aria-pressed="false">${icon('outline', 18)}</button>
      ${PLATFORM === 'windows' ? `<div class="window-controls" role="group" aria-label="窗口控制">
        <button type="button" class="win-btn" id="win-min" aria-label="最小化窗口" title="最小化">${icon('minimize', 15)}</button>
        <button type="button" class="win-btn" id="win-max" aria-label="最大化窗口" title="最大化">${icon('maximize', 14)}</button>
        <button type="button" class="win-btn win-btn--close" id="win-close" aria-label="关闭窗口" title="关闭">${icon('close', 15)}</button>
      </div>` : ''}
    </div>
  </header>

  <!-- role=tablist owns only role=tab buttons. The "+" sits outside it in
       the same strip, and close buttons live in a sibling closer layer so
       neither is ever a child of the tablist or of a tab. -->
  <div class="workspace-tabs" id="workspace-tabs">
    <div class="workspace-tabs__viewport" id="tab-viewport">
      <div class="workspace-tabs__list" id="tab-bar" role="tablist" aria-label="文档标签页"></div>
      <div class="tab-closers" id="tab-closers" role="group" aria-label="关闭标签页"></div>
    </div>
    <button type="button" class="tab-new" data-tab-action="new" aria-label="新建标签页" title="新建标签页 (${formatShortcut('Ctrl+N')})"><span aria-hidden="true">+</span></button>
    <div class="folder-menu-root" id="folder-menu-root"></div>
  </div>

  <div id="find-host"></div>
  <main class="workspace">
    <aside class="outline" id="outline" aria-label="大纲" aria-hidden="true" inert>
      <!-- Before the inner panel in DOM order so the row of outline links
           stays the last tab stop before the editor; z-index keeps the strip
           on top of the sliding panel. -->
      <div class="outline__resizer" role="separator" aria-orientation="vertical" aria-label="调整大纲宽度" aria-valuemin="180" aria-valuemax="560" aria-valuenow="268" tabindex="0"></div>
      <div class="outline__inner">
        <div class="outline__header">
          <h2 class="outline__title">大纲</h2>
          <button type="button" class="icon-button outline__close" id="outline-close" aria-label="关闭大纲" title="关闭大纲">${icon('close', 16)}</button>
        </div>
        <nav class="outline__nav" id="outline-nav" aria-label="文档标题">
          <ul class="outline__list" id="outline-list"></ul>
          <p class="outline__empty" id="outline-empty" hidden>暂无标题</p>
        </nav>
      </div>
    </aside>

    <div class="editor-pane" id="editor-pane" role="tabpanel">
      <div class="editor-column">
        <div class="editor-surface" id="editor-mount"></div>
        <textarea class="source-editor" id="source-editor" aria-label="Markdown 源码" aria-describedby="source-keyboard-help" spellcheck="false" autocomplete="off" autocapitalize="off" wrap="soft" placeholder="开始写作，或直接粘贴 Markdown…" hidden></textarea>
        <span id="source-keyboard-help" hidden>Tab 缩进，Shift+Tab 取消缩进。按 Esc 后再按 Tab 或 Shift+Tab 可移出编辑区。</span>
      </div>
    </div>
  </main>

  <span class="sr-only" id="save-state" role="status" aria-label="保存状态">
    <span id="save-state-text"></span>
  </span>
  <footer class="statusbar" role="contentinfo">
    <div class="statusbar__left">
      <button type="button" class="word-stats" id="word-stats" aria-haspopup="dialog" title="查看字数与阅读时间">字数 0 · 字符 0</button>
    </div>
    <div class="statusbar__right">
      <div class="theme-menu-root" id="theme-menu-root"></div>
      <span class="statusbar__sep statusbar__sep--theme" aria-hidden="true"></span>
      <button type="button" class="source-toggle" id="source-toggle" aria-pressed="false" title="源码模式 (${formatShortcut('Ctrl+/')})">
        <span class="source-toggle__icon" id="source-toggle-icon">${icon('source', 14)}</span>
        <span id="source-toggle-label">源码模式</span>
        <kbd>${formatShortcut('Ctrl+/')}</kbd>
      </button>
    </div>
  </footer>

  <div class="toaster-root" id="toaster-root"></div>
  <div id="modal-root"></div>
</div>`.trim();
  }

  private must<T extends HTMLElement = HTMLElement>(selector: string): T {
    const element = this.root.querySelector<T>(selector);
    if (!element) {
      throw new Error(`[Lullquill] Missing required element: ${selector}`);
    }
    return element;
  }

  private on<K extends keyof WindowEventMap>(
    target: Window,
    type: K,
    listener: (event: WindowEventMap[K]) => void,
    options?: boolean | AddEventListenerOptions,
  ): void;
  private on<K extends keyof DocumentEventMap>(
    target: Document,
    type: K,
    listener: (event: DocumentEventMap[K]) => void,
    options?: boolean | AddEventListenerOptions,
  ): void;
  private on<K extends keyof HTMLElementEventMap>(
    target: HTMLElement,
    type: K,
    listener: (event: HTMLElementEventMap[K]) => void,
    options?: boolean | AddEventListenerOptions,
  ): void;
  private on(
    target: EventTarget,
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void {
    target.addEventListener(type, listener, options);
    this.disposers.push(() => target.removeEventListener(type, listener, options));
  }

  // ---------------------------------------------------------------------------
  // Lifecycle / bridge
  // ---------------------------------------------------------------------------

  private async initializeDesktop(): Promise<void> {
    if (!desktop.isTauri) {
      return;
    }
    try {
      const offClose = await desktop.onCloseRequested(() => {
        void this.close.request();
      });
      this.unlisteners.push(offClose);
    } catch (error) {
      console.warn('[Lullquill] Unable to listen for close requests', error);
    }
    // Only the custom Windows caption renders maximize/restore state. macOS
    // and Linux use native window decorations managed by the OS/Tauri.
    if (PLATFORM === 'windows') {
      try {
        const offMax = await desktop.onWindowMaximized(maximized => this.setMaximized(maximized));
        this.unlisteners.push(offMax);
      } catch (error) {
        console.warn('[Lullquill] Unable to listen for maximize changes', error);
      }
    }
    // Subscribe before draining the native queue. The initial drain covers
    // earlier launches. Later batches wait for recovery and each other.
    let opening: Promise<void> | undefined;
    try {
      const offOpen = await desktop.onOpenFiles(() => {
        if (opening) opening = opening.then(() => this.openRequestedFiles());
      });
      this.unlisteners.push(offOpen);
    } catch (error) {
      console.warn('[Lullquill] Unable to listen for open requests', error);
    }
    opening = this.restoreDesktopWorkspace();
    await opening;
    this.updates?.start();
  }

  private async restoreDesktopWorkspace(): Promise<void> {
    const { snapshots, mount } = await this.workspace.restoreDesktop(
      this.recoveryStore,
      async (meta, path) => createTab({ ...meta, ...await this.files.read(path) }),
      () => { void this.flushActiveTabBeforeDetach(); },
    );
    if (mount) {
      this.mountTab(mount, { restoreUi: true });
    } else {
      this.renderTitle();
      this.renderStatus();
    }
    this.renderTabs();
    this.workspace.ready = true;
    this.workspace.persist();

    await this.openRequestedFiles();
    this.welcomeDecisionPending = false;

    await this.processPendingRecoveries(snapshots);
    this.startExternalMonitor();
  }

  private async openRequestedFiles(): Promise<void> {
    try {
      const paths = await desktop.takeOpenFiles();
      if (!paths.length && this.welcomeDecisionPending) this.showDeferredWelcome();

      // A launch can arrive during a dialog or while a previous read is still
      // running. Resume after dismissal, including a cancelled window close.
      let index = 0;
      while (index < paths.length && !this.close.committed) {
        if (this.close.active) {
          await this.close.whenSettled();
        } else if (this.modalHost.isOpen) {
          await this.modalHost.whenClosed();
        } else if (this.workspace.pendingRename) {
          await this.workspace.pendingRename.catch(() => {});
        } else {
          const opened = await this.files.open(paths[index], {
            reusePlaceholder: true,
            shouldCommit: () => !this.modalHost.isOpen,
          });
          // Retry a read interrupted by a dialog. A bad path only skips that file.
          if (opened || (!this.modalHost.isOpen && !this.close.active)) index += 1;
        }
      }
    } catch (error) {
      this.toast(`读取启动文件失败：${toErrorMessage(error)}`, 'error');
    }
  }

  private hydratePreviewWorkspace(): void {
    const snapshots = listBrowserRecoveriesSync();
    this.workspace.restorePreview(snapshots);
    const active = this.workspace.active;
    if (active) {
      this.mountTab(active, { restoreUi: true });
      this.renderTabs();
    } else {
      this.freshWelcomePlaceholder = this.createWelcomePlaceholder();
    }
    this.workspace.ready = true;
    this.workspace.persist();
    void this.processPendingRecoveries(snapshots);
  }

  private createWelcomePlaceholder(welcome = true): WorkspaceTab {
    const content = welcome ? WELCOME_MARKDOWN : '';
    const tab = createTab({
      title: UNTITLED_TITLE,
      baselineMarkdown: content,
      draftMarkdown: content,
      ephemeral: true,
    });
    this.workspace.add(tab);
    this.mountTab(tab, { restoreUi: false });
    this.renderTabs();
    return tab;
  }

  /**
   * True only while `tab` is still the untouched placeholder of a genuinely
   * fresh launch: the sole active tab, clean, ephemeral and with its live
   * draft exactly equal to the baseline recorded at mount time.
   */
  private isPristineFreshWelcome(tab: WorkspaceTab, currentDraft: string): boolean {
    return (
      tab === this.freshWelcomePlaceholder &&
      this.tabs.length === 1 &&
      this.tabs[0] === tab &&
      this.activeTabId === tab.id &&
      !this.state.isDirty &&
      isPristineWelcomeTab(tab, currentDraft)
    );
  }

  /** The placeholder stopped being the fresh first-run placeholder; never fill or reuse it as one. */
  private abandonFreshWelcome(tab: WorkspaceTab): void {
    if (this.freshWelcomePlaceholder === tab) {
      this.freshWelcomePlaceholder = null;
      this.welcomeDecisionPending = false;
    }
  }

  /**
   * Desktop only: startup has confirmed there is no saved workspace and no
   * startup file. Fill the still-pristine blank placeholder with the welcome
   * document in place (same tab id, clean baseline). If the user already typed,
   * switched to source mode or opened another tab during the check, nothing is
   * overwritten: a still-untouched blank placeholder is settled as an ordinary
   * blank untitled tab instead.
   */
  private showDeferredWelcome(): void {
    const tab = this.freshWelcomePlaceholder;
    if (!tab || !this.tabs.includes(tab)) {
      return;
    }
    const currentDraft = this.session.getCurrentMarkdown();
    if (!isPristineWelcomeTab(tab, currentDraft) || this.state.isDirty) {
      this.freshWelcomePlaceholder = null;
      return;
    }
    if (this.mode !== 'wysiwyg' || this.tabs.length !== 1 || this.activeTabId !== tab.id) {
      tab.ephemeral = false;
      this.freshWelcomePlaceholder = null;
      this.workspace.persist();
      return;
    }
    this.cancelPendingAutosave(tab.id);
    tab.baselineMarkdown = WELCOME_MARKDOWN;
    tab.draftMarkdown = WELCOME_MARKDOWN;
    tab.isDirty = false;
    tab.forceDirty = false;
    tab.selection = null;
    tab.scrollTop = 0;
    tab.generation += 1;
    tab.ephemeral = true;
    this.mountTab(tab, { restoreUi: false });
    this.renderTabs();
    this.workspace.persist();
  }

  /**
   * Ctrl+N / "+" on the untouched first-run welcome placeholder converts that
   * same tab into an ordinary clean blank untitled document instead of adding
   * a second tab that would also be named 未命名. It is no longer ephemeral, so
   * the workspace manifest persists it as an explicit clean tab and typing
   * afterwards behaves exactly like any other new document.
   */
  private convertFreshWelcomeToBlank(tab: WorkspaceTab): void {
    this.freshWelcomePlaceholder = null;
    this.welcomeDecisionPending = false;
    this.cancelPendingAutosave(tab.id);
    tab.baselineMarkdown = '';
    tab.draftMarkdown = '';
    tab.isDirty = false;
    tab.forceDirty = false;
    tab.diskFingerprint = null;
    tab.diskModifiedMs = null;
    tab.selection = null;
    tab.scrollTop = 0;
    tab.generation += 1;
    tab.ephemeral = false;
    tab.lastConflictKey = null;
    this.mountTab(tab, { restoreUi: false });
    this.renderTabs();
    this.workspace.persist();
  }

  private recoveredCopyTitle(title: string): string {
    return title.endsWith('（恢复）') ? title : `${title}（恢复）`;
  }

  private async restoreRecoveredDraft(
    snapshot: RecoverySnapshot,
    options: {
      path: string | null;
      title: string;
      baseline: string;
      diskFingerprint: string | null;
      diskModifiedMs: number | null;
    },
  ): Promise<void> {
    const draft = snapshot.content;
    let tab = this.workspace.find(snapshot.id);
    // Deferred recovery can outlive its original tab. Never let an older
    // snapshot acquire the newer document's writable path.
    if (options.path && this.workspace.pathTaken(options.path, tab)) {
      options = {
        path: null,
        title: this.recoveredCopyTitle(options.title),
        baseline: '',
        diskFingerprint: null,
        diskModifiedMs: null,
      };
    }
    const forceDirty = normalizeMarkdown(draft) === options.baseline;

    if (!tab && this.tabs.length === 1 && this.tabs[0].ephemeral && this.activeTabId === this.tabs[0].id) {
      const placeholder = this.tabs[0];
      const placeholderId = placeholder.id;
      this.forgetAutosave(placeholderId);
      this.abandonFreshWelcome(placeholder);
      placeholder.id = snapshot.id;
      placeholder.ephemeral = false;
      if (this.activeTabId === placeholderId) {
        this.workspace.activate(placeholder);
      }
      tab = placeholder;
    }

    const recoveryWork =
      this.activeTabId !== null && this.activeTabId !== snapshot.id
        ? this.flushActiveTabBeforeDetach()
        : null;

    if (tab) {
      tab.path = options.path;
      tab.title = options.title;
      tab.baselineMarkdown = options.baseline;
      tab.draftMarkdown = draft;
      tab.isDirty = true;
      tab.forceDirty = forceDirty;
      tab.diskFingerprint = options.diskFingerprint;
      tab.diskModifiedMs = options.diskModifiedMs;
      tab.selection = null;
      tab.scrollTop = 0;
      tab.generation += 1;
      tab.ephemeral = false;
      tab.lastConflictKey = null;
      this.workspace.activate(tab);
    } else {
      tab = createTab({
        id: snapshot.id,
        path: options.path,
        title: options.title,
        baselineMarkdown: options.baseline,
        draftMarkdown: draft,
        isDirty: true,
        forceDirty,
        diskFingerprint: options.diskFingerprint,
        diskModifiedMs: options.diskModifiedMs,
      });
      this.workspace.add(tab);
    }

    this.mountTab(tab, { restoreUi: false });
    this.renderTabs();
    this.workspace.persist();
    if (recoveryWork) {
      await recoveryWork.catch(() => undefined);
    }
    this.scheduleAutosave(tab.id);
  }

  private async processPendingRecoveries(provided?: RecoverySnapshot[]): Promise<void> {
    if (this.recoveryPromptActive) {
      return;
    }
    this.recoveryPromptActive = true;
    try {
      let snapshots = provided;
      if (!snapshots) {
        try {
          snapshots = await this.recoveryStore.list();
        } catch (error) {
          this.toast(`读取恢复草稿失败：${toErrorMessage(error)}`, 'error');
          return;
        }
      }
      const ordered = [...snapshots].sort((a, b) => b.updatedAt - a.updatedAt);
      for (const snapshot of ordered) {
        if (typeof snapshot.id !== 'string' || !snapshot.id || typeof snapshot.content !== 'string') {
          continue;
        }
        let targetPath: string | null = snapshot.path;
        let baseline = '';
        let title = snapshot.title || UNTITLED_TITLE;
        let missing = false;
        let diskFingerprint: string | null = null;
        let diskModifiedMs: number | null = null;

        if (targetPath) {
          if (desktop.isTauri) {
            try {
              const file = await this.files.read(targetPath);
              targetPath = file.path;
              const onDisk = file.baselineMarkdown;
              // Normalization can collapse meaningful blank lines in a source-only draft.
              // A final line ending alone is common when reopening a saved rich document.
              const draft = snapshot.content.replace(/\r\n?/g, '\n');
              if (file.draftMarkdown.replace(/\n$/, '') === draft.replace(/\n$/, '')) {
                // The draft already reached disk; this snapshot is stale.
                this.workspace.resolveRecovery(snapshot.id);
                await this.deleteRecoverySnapshot(snapshot.id);
                continue;
              }
              baseline = onDisk;
              title = snapshot.title || fileNameFromPath(targetPath) || UNTITLED_TITLE;
              diskFingerprint = file.diskFingerprint;
              diskModifiedMs = file.diskModifiedMs;
            } catch {
              missing = true;
            }
          } else {
            missing = true;
          }
        }

        const isMissing = Boolean(snapshot.path) && missing;
        if (isMissing) {
          targetPath = null;
          baseline = '';
          title = this.recoveredCopyTitle(
            snapshot.title || (snapshot.path ? fileNameFromPath(snapshot.path) : '') || UNTITLED_TITLE,
          );
          diskFingerprint = null;
          diskModifiedMs = null;
        }

        const dialogs = await this.dialogsOrNotify();
        if (!dialogs) {
          return;
        }
        const choice = await dialogs.confirmRecovery(this.modalHost, {
          title,
          path: snapshot.path,
          updatedAt: snapshot.updatedAt,
          missing: isMissing,
          preview: snapshot.content,
        });
        if (choice === 'dismiss') {
          // A system close can dismiss the modal. Resume prompting only if it aborts.
          if (this.close.active) await this.close.whenSettled();
          if (this.close.committed || this.close.active) {
            return;
          }
          // The close attempt was aborted (or nothing was closed): this
          // snapshot stays for a later launch and the remaining drafts continue.
          continue;
        }
        this.workspace.resolveRecovery(snapshot.id);
        if (choice === 'discard') {
          await this.deleteRecoverySnapshot(snapshot.id);
          continue;
        }
        await this.restoreRecoveredDraft(snapshot, {
          path: targetPath,
          title,
          baseline,
          diskFingerprint,
          diskModifiedMs,
        });
      }
    } finally {
      this.recoveryPromptActive = false;
    }
  }

  private startExternalMonitor(): void {
    if (!desktop.isTauri || this.externalMonitorTimer !== null) {
      return;
    }
    this.on(window, 'focus', () => {
      void this.files.checkActive();
    });
    this.externalMonitorTimer = window.setInterval(() => {
      void this.files.checkActive();
    }, EXTERNAL_CHECK_INTERVAL_MS);
  }

  private setMaximized(maximized: boolean): void {
    const winMax = this.winMax;
    if (PLATFORM !== 'windows' || !winMax) {
      return;
    }
    this.state.isMaximized = maximized;
    winMax.innerHTML = icon(maximized ? 'restore' : 'maximize', 14);
    const label = maximized ? '还原窗口' : '最大化窗口';
    winMax.setAttribute('aria-label', label);
    winMax.title = maximized ? '还原' : '最大化';
    winMax.dataset.state = maximized ? 'restored' : 'maximized';
  }

  // ---------------------------------------------------------------------------
  // Event wiring
  // ---------------------------------------------------------------------------

  private bindEvents(): void {
    this.disposers.push(installOutlineSort(this.outlineList, this.outlineNav, () => this.outlineActions.beginSort()));
    // Relayout after any geometry change: window resize and outline resizing.
    // Dragging the outline asks for an immediate table update so tools follow
    // the same frame; everything else keeps the scheduled path.
    const refreshLayout = (immediate = false): void => {
      if (immediate) {
        if (this.tableRaf) {
          window.cancelAnimationFrame(this.tableRaf);
          this.tableRaf = 0;
        }
        this.tableTools.update();
      } else {
        this.scheduleTableUpdate();
      }
      this.layoutTabClosers();
      this.revealActiveTab();
    };
    this.disposers.push(installOutlineResizer(this.outlineEl, refreshLayout));
    this.on(window, 'keydown', this.onGlobalKeyDown, true);
    this.on(window, 'resize', () => refreshLayout());
    // The "+" control lives in the static shell template outside role=tablist,
    // so renderTabs no longer owns it. A native button click covers real mouse
    // and keyboard Enter/Space activation; newDocument() keeps the same clean-
    // reuse / dirty-or-file-create / busy-guard semantics as Ctrl+N.
    this.on(this.tabNew, 'click', () => {
      void this.newDocument();
    });
    this.disposers.push(installTabWheelScroll(this.tabViewport));

    // Custom caption dragging/maximizing belongs to the borderless Windows
    // shell only. macOS overlays its native titlebar controls (dragging is
    // delegated to Tauri's drag-region attribute); Linux keeps its native frame.
    // Double-clicking the caption is detected on `mousedown` via `event.detail`
    // rather than on `dblclick`: start_drag enters Windows' modal caption-drag
    // loop, so the webview never receives the matching mouseup and the DOM
    // never dispatches `dblclick`. The press still carries its click count, so
    // the second press toggles maximize/restore instead of dragging again.
    //
    // `detail` counts consecutive presses by position, time and button; it does
    // not look at the DOM target. A press on a control inside the caption can
    // therefore be followed by a `detail === 2` press on caption surface newly
    // revealed underneath it (for example the brand mark after the focus-mode
    // exit button disappears). `captionPressAccepted` remembers whether the
    // previous primary press was accepted as draggable caption surface, so only
    // a real caption double-click toggles; an unpaired `detail === 2` press
    // after a control or an outside press starts a fresh drag instead.
    if (PLATFORM === 'windows') {
      this.on(document, 'mousedown', event => {
        if (event.button !== 0) {
          return;
        }
        if (event.target instanceof Node && this.titlebar.contains(event.target)) {
          return;
        }
        this.captionPressAccepted = false;
      }, true);
      this.on(this.titlebar, 'mousedown', event => {
        if (event.button !== 0) {
          return;
        }
        const target = event.target as Element | null;
        if (event.defaultPrevented || target?.closest('button, a, input, textarea, nav, [role="menu"]')) {
          this.captionPressAccepted = false;
          return;
        }
        if (event.detail === 2 && this.captionPressAccepted) {
          void this.toggleMaximize();
          return;
        }
        if (event.detail !== 1 && event.detail !== 2) {
          return;
        }
        this.captionPressAccepted = true;
        if (desktop.isTauri) {
          desktop.startDrag().catch(() => {
            // Dragging is best-effort; never surface an unhandled rejection.
          });
        }
      });
    }

    this.on(this.outlineToggle, 'click', () => this.setOutlineOpen(!this.state.outlineOpen));
    this.on(this.outlineClose, 'click', () => this.setOutlineOpen(false));
    const onOutlineLayout = () => this.setOutlineOpen(!this.overlayOutline.matches && this.dockedOutlineOpen, 'layout');
    this.overlayOutline.addEventListener('change', onOutlineLayout);
    this.disposers.push(() => this.overlayOutline.removeEventListener('change', onOutlineLayout));
    this.on(this.editorPane, 'pointerdown', () => this.dismissOverlayOutline());
    const findHost = this.must('#find-host');
    this.on(findHost, 'focusin', () => this.dismissOverlayOutline());
    // The table can move when the find bar wraps or a preceding photo loads.
    if (typeof ResizeObserver !== 'undefined') {
      this.disposers.push(trackReadingPosition(this.editorPane, this.editorMount, this.sourceEditor, () => this.editor));
      const tableLayout = new ResizeObserver(() => this.tableTools.update());
      tableLayout.observe(findHost);
      tableLayout.observe(this.editorMount);
      this.disposers.push(() => tableLayout.disconnect());
    }
    if (this.winMin) {
      this.on(this.winMin, 'click', () => void this.minimizeWindow());
    }
    if (this.winMax) {
      this.on(this.winMax, 'click', () => void this.toggleMaximize());
    }
    if (this.winClose) {
      this.on(this.winClose, 'click', () => void this.close.request());
    }
    this.on(this.sourceToggle, 'click', () => this.toggleSourceMode());
    this.on(this.wordStats, 'click', () => void this.showWritingStats());

    this.on(this.editorPane, 'scroll', () => this.onPaneScroll(), { passive: true });
    this.on(this.editorMount, 'mousedown', event => {
      if (event.button !== 0 || !(event.ctrlKey || event.metaKey)) return;
      const link = event.target instanceof Element ? event.target.closest('a') : null;
      if (!link || !isDocumentLink(link.getAttribute('href') ?? '')) return;
      // ProseMirror otherwise selects the paragraph before the click saves the return position.
      event.preventDefault();
      event.stopPropagation();
    }, true);
    this.on(this.editorMount, 'click', event => this.onEditorClick(event));
    this.on(this.sourceEditor, 'input', event => {
      this.handleSourceInput();
      if (this.state.outlineOpen && event instanceof InputEvent &&
        (event.inputType === 'historyUndo' || event.inputType === 'historyRedo')) {
        this.currentHeadings();
        this.updateOutlineActiveByCaret();
      }
    });
    this.on(this.sourceEditor, 'keydown', event => this.onSourceKeyDown(event));
    this.on(this.sourceEditor, 'blur', () => { this.sourceTabExit = false; });
    this.on(this.sourceEditor, 'keyup', () => {
      this.updateOutlineActiveByCaret();
      this.recordSelection();
    });
    this.on(this.sourceEditor, 'click', () => {
      this.sourceTabExit = false;
      this.updateOutlineActiveByCaret();
      this.recordSelection();
    });
    this.on(this.sourceEditor, 'select', () => this.recordSelection());
    this.on(this.sourceEditor, 'selectionchange', () => {
      if (this.mode === 'source') this.renderWordStats();
    });
    this.on(this.sourceEditor, 'scroll', () => {
      this.onSourceScroll();
      this.updateOutlineActiveBySourceScroll();
    }, { passive: true });
  }

  private exposeDevApi(): void {
    if (!import.meta.env.DEV) {
      return;
    }
    const app = this;
    window.__lullquill = {
      get editor() {
        return app.editor;
      },
      getMarkdown: () => app.session.getCurrentMarkdown(),
      getState: () => ({
        ...app.state,
        stats: { ...app.state.stats },
        sourceText: app.sourceText,
        headings: app.headingList().map(heading => ({
          level: heading.level,
          text: heading.text,
          pos: heading.pos,
        })),
      }),
      getWorkspaceState: () => app.workspaceStateSnapshot(),
      getReadingPosition: () => app.mode === 'source'
        ? sourceReadingPosition(app.sourceEditor)
        : app.editor
          ? richReadingPosition(app.editor, app.editorPane)
          : { offset: 0, top: 0 },
    };
  }

  private workspaceStateSnapshot(): WorkspaceStateSnapshot {
    return {
      ready: this.workspace.ready,
      activeTabId: this.activeTabId,
      tabs: this.tabs.map(tab => {
        const isActive = tab.id === this.activeTabId;
        // The live editor keeps canonical Markdown lazy (no serialization on
        // keystrokes); the dev inspection snapshot materializes the active
        // draft on demand so it always reflects the current content.
        const draftMarkdown = isActive ? this.session.getDraftMarkdown() : tab.draftMarkdown;
        return {
          id: tab.id,
          path: tab.path,
          title: tab.title,
          baselineMarkdown: tab.baselineMarkdown,
          draftMarkdown,
          isDirty: isActive ? this.state.isDirty || tab.forceDirty : tab.isDirty || tab.forceDirty,
          forceDirty: tab.forceDirty,
          diskFingerprint: tab.diskFingerprint,
          diskModifiedMs: tab.diskModifiedMs,
          selection: tab.selection ? { ...tab.selection } : null,
          scrollTop: tab.scrollTop,
          generation: tab.generation,
        };
      }),
      recentFiles: this.workspace.recentFiles.map(file => ({ ...file })),
      savingTabIds: Array.from(this.saves.pending.keys(), tab => tab.id),
    };
  }

  // ---------------------------------------------------------------------------
  // Document lifecycle
  // ---------------------------------------------------------------------------

  private mountTab(tab: WorkspaceTab, options: { restoreUi: boolean; focus?: 'editor' | 'tab' | 'preserve' }): void {
    this.cancelPendingAnalysis();
    this.menuBar.close(false);
    this.tableTools.hide();
    this.recentTabIds = [tab.id, ...this.recentTabIds.filter(id => id !== tab.id && this.workspace.find(id))];
    const sourceView = this.session.mount(tab, this.close.sourceViewFor(tab));
    if (this.session.sourceReason && !this.notifiedSourceTabs.has(tab)) {
      this.notifiedSourceTabs.add(tab);
      this.toast(this.session.sourceReason, 'info');
    }
    this.applyModeUi();
    this.editorPane.scrollTop = 0;
    if (sourceView) {
      this.syncFromSource();
      this.session.restoreSourceView(tab, sourceView, (options.focus ?? 'editor') === 'editor');
      this.updateOutlineActiveByCaret();
    } else {
      this.syncFromEditor();
      if ((options.focus ?? 'editor') === 'editor') {
        this.editor?.commands.focus(null, { scrollIntoView: false });
      }
      if (options.restoreUi) {
        this.session.restoreRichSelection(tab);
        this.editorPane.scrollTop = Math.max(0, tab.scrollTop);
      }
    }
  }

  private recordSelection(): void {
    const tab = this.workspace.active;
    if (!tab) return;
    this.session.recordSelection(tab);
    this.renderWordStats();
    this.workspace.schedulePersist();
  }

  private recordActiveUi(): void {
    const tab = this.workspace.active;
    if (!tab) return;
    this.session.recordSelection(tab);
    tab.scrollTop = this.mode === 'source' ? this.sourceEditor.scrollTop : this.editorPane.scrollTop;
  }

  private cancelPendingAnalysis(): void {
    if (this.analysisTimer !== null) {
      window.clearTimeout(this.analysisTimer);
      this.analysisTimer = null;
    }
    this.analysisGeneration += 1;
  }

  private scheduleRichAnalysis(): void {
    this.cancelPendingAnalysis();
    const generation = this.analysisGeneration;
    this.analysisTimer = window.setTimeout(() => {
      this.analysisTimer = null;
      void this.runRichAnalysis(generation);
    }, RICH_ANALYSIS_DEBOUNCE_MS);
  }

  private scheduleSourceAnalysis(delay = SOURCE_ANALYSIS_DEBOUNCE_MS): void {
    this.cancelPendingAnalysis();
    const generation = this.analysisGeneration;
    this.analysisTimer = window.setTimeout(() => {
      this.analysisTimer = null;
      void this.runSourceAnalysis(generation);
    }, delay);
  }

  /**
   * Hot path for WYSIWYG edits. No Markdown serialization, normalization or
   * ProseMirror tree walk happens here; only the immutable-node fingerprint
   * and the title/save indicator are updated synchronously.
   */
  private handleEditorUpdate(): void {
    const tab = this.workspace.active;
    if (!tab) return;
    this.session.recordEdit(tab);
    const dirty = this.session.isDirty() || tab.forceDirty;
    this.applyActiveDirty(dirty);
    if (dirty) {
      this.scheduleAutosave(tab.id);
    }
    this.renderTitle();
    this.renderStatus();
    this.scheduleRichAnalysis();
    this.findReplace.handleEditorUpdate();
  }

  private async runRichAnalysis(generation: number): Promise<void> {
    const editor = this.editor;
    if (!editor || this.mode !== 'wysiwyg' || generation !== this.analysisGeneration) {
      return;
    }
    const revision = this.state.revision;
    const doc = editor.state.doc;
    const plain = this.session.plainTextOf(doc);
    const headings = this.extractHeadings(doc);

    let stats: TextStats;
    if (desktop.isTauri) {
      try {
        stats = await desktop.countTextStats(plain);
      } catch (error) {
        console.warn('[Lullquill] Native text analysis failed; using local fallback', error);
        stats = countTextStats(plain);
      }
    } else {
      stats = countTextStats(plain);
    }

    if (
      generation !== this.analysisGeneration ||
      this.mode !== 'wysiwyg' ||
      this.editor !== editor ||
      this.state.revision !== revision
    ) {
      return;
    }
    this.headings = headings;
    this.state.stats = stats;
    this.refreshOutline();
    this.updateOutlineActiveByCursor();
    this.renderStatus();
  }

  /** Full, immediate refresh used only for document loads and mode switches. */
  private syncFromEditor(): void {
    const editor = this.editor;
    if (!editor) {
      return;
    }
    const tab = this.workspace.active;
    const dirty = this.session.isDirty() || Boolean(tab?.forceDirty);
    this.applyActiveDirty(dirty);
    if (dirty && tab) {
      this.scheduleAutosave(tab.id);
    }
    this.state.stats = countTextStats(this.session.plainTextOf(editor.state.doc));
    this.headings = this.extractHeadings(editor.state.doc);
    this.refreshOutline();
    this.updateOutlineActiveByCursor();
    this.renderTitle();
    this.renderStatus();
    this.scheduleTableUpdate();
    // Document loads, reloads and mode switches remount or re-show the active
    // surface; refresh an open find bar against whatever is live now.
    this.findReplace.handleModeChange();
  }

  private extractHeadings(doc: ProseMirrorNode | null = this.editor?.state.doc ?? null): OutlineHeading[] {
    const headings: OutlineHeading[] = [];
    if (!doc) {
      return headings;
    }
    doc.descendants((node, pos, parent) => {
      if (node.type.name === 'heading') {
        headings.push({
          level: Number(node.attrs.level) || 1,
          text: node.textContent.trim() || '无标题',
          pos,
          nested: parent !== doc,
        });
        return false;
      }
      return true;
    });
    return headings;
  }

  // ---------------------------------------------------------------------------
  // Workspace session / tabs / recent files
  // ---------------------------------------------------------------------------

  private async loadDocumentDialog<T>(load: () => Promise<T>): Promise<T | null> {
    if (this.close.active || this.modalHost.isOpen) return null;
    const epoch = this.workspace.activeEpoch;
    try {
      const [module] = await Promise.all([load(), preloadModalRuntime()]);
      if (this.close.active || this.modalHost.isOpen || epoch !== this.workspace.activeEpoch) return null;
      return module;
    } catch (error) {
      this.toast('无法打开对话框：' + toErrorMessage(error), 'error');
      return null;
    }
  }

  private async quickOpen(): Promise<void> {
    const dialog = await this.loadDocumentDialog(() => import('./ui/quick-open'));
    if (!dialog) return;
    dialog.openQuickOpenDialog(this.modalHost, {
      tabs: this.tabs,
      activeTabId: this.activeTabId,
      recentTabIds: this.recentTabIds,
      entries: this.workspace.recentFiles,
      listFolder: desktop.isTauri ? this.requestFolderListing : undefined,
      onOpenTab: id => void this.switchTab(id),
      onOpenFile: path => void this.openFolderEntry(path),
      onRemove: path => this.workspace.forgetRecentFile(path),
      onClear: () => this.workspace.clearRecentFiles(),
      headings: this.currentHeadings(),
      onOpenHeading: index => this.onOutlineItemClick(index),
    });
  }

  private async showWritingStats(): Promise<void> {
    const dialog = await this.loadDocumentDialog(() => import('./ui/writing-stats'));
    dialog?.openWritingStatsDialog(this.modalHost, this.editor, this.mode === 'source' ? this.sourceEditor : null);
  }

  private async showChineseFormat(): Promise<void> {
    const editor = this.editor;
    if (!editor) return;
    const epoch = this.workspace.activeEpoch;
    const mode = this.mode;
    const source = mode === 'source' ? this.sourceEditor : null;
    const original = source ? source.value : editor.state.doc;
    const isCurrent = () => !this.close.active && this.workspace.activeEpoch === epoch &&
      this.editor === editor && this.mode === mode && !editor.isDestroyed &&
      original === (source ? source.value : editor.state.doc);
    const dialog = await this.loadDocumentDialog(() => import('./ui/chinese-format-dialog'));
    if (!dialog || !isCurrent()) return;
    this.focusEditor();
    dialog.openChineseFormatDialog(this.modalHost, {
      editor, source, isCurrent, onFailure: message => this.toast(message, 'error'),
    });
  }

  private async showVersions(): Promise<void> {
    const dialog = await this.loadDocumentDialog(() => import('./ui/versions'));
    const tab = this.workspace.active;
    if (!dialog || !desktop.isTauri || !tab?.path) return;
    const title = this.recoveredCopyTitle(tab.title);
    dialog.openVersionsDialog(this.modalHost, {
      path: tab.path,
      current: this.session.getCurrentMarkdown(),
      restore: content => {
        if (this.close.active || this.workspace.active !== tab) return;
        void this.restoreRecoveredDraft(
          { id: createTabId(), content, title, path: null, updatedAt: Date.now() },
          { path: null, title, baseline: '', diskFingerprint: null, diskModifiedMs: null },
        );
      },
    });
  }

  private labelTab(item: HTMLElement, tab: WorkspaceTab, title: string, dirty: boolean, folder?: string): string {
    const name = folder ? `${title}，${folder}` : title;
    item.title = `${tab.path ?? title}${dirty ? ' · 未保存' : ''}`;
    item.setAttribute('aria-label', `${name}${dirty ? '，未保存' : ''}`);
    return name;
  }

  private renderTabs(): void {
    const bar = this.tabBar;
    const scroller = this.tabViewport;
    const previousScroll = scroller.scrollLeft;
    bar.innerHTML = '';
    this.tabClosers.innerHTML = '';

    const folders = tabFolderLabels(this.tabs);
    for (const tab of this.tabs) {
      const active = tab.id === this.activeTabId;
      const titleText = active ? this.state.title : tab.title;
      const dirty = active ? this.state.isDirty || tab.forceDirty : tab.isDirty || tab.forceDirty;
      // The tab is the only interactive element owned by role=tablist: a
      // native button with role=tab and presentational spans as its only
      // descendants. Enter/Space activation comes from the native button.
      const item = document.createElement('button');
      item.type = 'button';
      item.id = this.tabElementId(tab.id);
      item.className = `tab-item${active ? ' is-active' : ''}${dirty ? ' is-dirty' : ''}`;
      item.dataset.tabId = tab.id;
      item.setAttribute('role', 'tab');
      item.setAttribute('aria-selected', active ? 'true' : 'false');
      item.setAttribute('aria-controls', 'editor-pane');
      item.tabIndex = active ? 0 : -1;
      const folder = folders.get(tab.id);
      const name = this.labelTab(item, tab, titleText, dirty, folder);

      const dirtyDot = document.createElement('span');
      dirtyDot.className = 'tab-dirty';
      dirtyDot.setAttribute('aria-hidden', 'true');
      item.appendChild(dirtyDot);

      const title = document.createElement('span');
      title.className = 'tab-title';
      title.textContent = titleText;
      item.appendChild(title);
      if (folder) {
        const location = document.createElement('span');
        location.className = 'tab-folder';
        location.textContent = folder;
        item.appendChild(location);
      }

      // The close button is an independent native button in the sibling
      // closer layer, never nested inside role=tab or role=tablist.
      const close = document.createElement('button');
      close.type = 'button';
      close.id = this.tabCloseElementId(tab.id);
      close.className = `tab-close${active ? ' is-active' : ''}`;
      close.dataset.tabId = tab.id;
      close.dataset.active = active ? 'true' : 'false';
      close.setAttribute('aria-label', `关闭 ${name}`);
      close.title = `关闭标签页 (${formatShortcut('Ctrl+W')})`;
      close.innerHTML = icon('close', 12);
      // Middle click closes a tab like its close button. Suppressing the
      // middle button's mousedown default prevents Windows autoscroll and
      // focus theft; suppressing auxclick prevents paste/navigation defaults.
      // Clean inactive tabs therefore close without switching; dirty tabs go
      // through closeTab's existing save/discard/cancel confirmation.
      const suppressMiddleButton = (event: MouseEvent): void => {
        if (event.button === 1) {
          event.preventDefault();
        }
      };
      const closeOnMiddleClick = (event: MouseEvent): void => {
        if (event.button !== 1) {
          return;
        }
        event.preventDefault();
        void this.close.closeTab(tab.id);
      };
      close.addEventListener('mousedown', suppressMiddleButton);
      close.addEventListener('auxclick', closeOnMiddleClick);
      close.addEventListener('click', event => {
        if (event.button !== 0) {
          return;
        }
        void this.close.closeTab(tab.id);
      });
      this.tabClosers.appendChild(close);

      item.addEventListener('mousedown', suppressMiddleButton);
      item.addEventListener('auxclick', closeOnMiddleClick);
      item.addEventListener('click', event => {
        if (event.button !== 0) {
          return;
        }
        void this.switchTab(tab.id);
      });
      item.addEventListener('keydown', event => {
        if (event.target !== item || event.altKey || event.ctrlKey || event.metaKey) {
          return;
        }
        if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
          event.preventDefault();
          if (this.tabs.length < 2) {
            return;
          }
          const index = this.tabs.findIndex(candidate => candidate.id === tab.id);
          const next = this.tabs[(index + (event.key === 'ArrowRight' ? 1 : -1) + this.tabs.length) % this.tabs.length];
          if (next) {
            const nextId = next.id;
            // Keep focus on the tab strip: mountTab must not pull focus into
            // the editor while the user is navigating tabs with arrow keys.
            void this.switchTab(nextId, 'tab').then(switched => {
              if (switched && this.activeTabId === nextId) {
                this.focusTabItem(nextId);
              }
            });
          }
        }
      });
      bar.appendChild(item);
    }

    this.syncTabPanelLabel();
    this.observeTabLayout();
    scroller.scrollLeft = previousScroll;
    this.layoutTabClosers();
    this.revealActiveTab();
    this.pushFolderMenu();
  }

  /**
   * Keep the active tab fully inside the horizontal scroller. The tab's width
   * grows when its dirty dot appears or its title changes, which used to push
   * a right-edge active tab (and its overlay close button) out of view because
   * only renderTabs ever adjusted scrollLeft. Called after every sync, on
   * window resize and from the tab ResizeObserver. The 8px margin leaves room
   * for the 2px active border/focus ring and the tab's own trailing close hit
   * area, which never extends past the tab box.
   */
  private revealActiveTab(): void {
    const scroller = this.tabViewport;
    const activeEl = this.tabBar.querySelector<HTMLElement>('.tab-item.is-active');
    if (!activeEl) {
      return;
    }
    const margin = 8;
    // Measure painted rects rather than rounded offsetLeft/offsetWidth so a
    // fractional-width rightmost tab sits flush inside the scroller instead
    // of overflowing by a sub-pixel rounding error.
    const scrollerRect = scroller.getBoundingClientRect();
    const activeRect = activeEl.getBoundingClientRect();
    const rightOffset = activeRect.right - scrollerRect.left;
    const leftOffset = activeRect.left - scrollerRect.left;
    if (leftOffset < margin) {
      scroller.scrollLeft = Math.max(0, scroller.scrollLeft + leftOffset - margin);
    } else if (rightOffset > scroller.clientWidth - margin) {
      scroller.scrollLeft = Math.max(0, scroller.scrollLeft + rightOffset - scroller.clientWidth + margin);
    }
  }

  private tabElementId(tabId: string): string {
    return `tab-${tabId}`;
  }

  private tabCloseElementId(tabId: string): string {
    return `tab-close-${tabId}`;
  }

  /** Keep the single editor tabpanel labelled by whichever tab is selected. */
  private syncTabPanelLabel(): void {
    if (this.activeTabId) {
      this.editorPane.setAttribute('aria-labelledby', this.tabElementId(this.activeTabId));
    } else {
      this.editorPane.removeAttribute('aria-labelledby');
    }
  }

  /**
   * Pin each sibling close button to the trailing edge of its tab. The tab
   * reserves that zone with padding-right, so the icon floats over its own
   * tab's corner while the tab body stays a single clean role=tab target.
   */
  private layoutTabClosers(): void {
    const closes = this.tabClosers.querySelectorAll<HTMLButtonElement>('.tab-close');
    // Content-space x of each tab's right edge; rects preserve fractional
    // widths so the 3px close inset does not jitter between tabs. Measure the
    // closer layer itself: the scroll viewport has a 3px padding/clip bleed for
    // the active pill's shadow, while absolute children originate at its edge.
    const layerLeft = this.tabClosers.getBoundingClientRect().left;
    // renderTabs creates the two lists in lockstep. Read all geometry before
    // moving any buttons so a write cannot force layout for the next read.
    const edges = Array.from(
      this.tabBar.querySelectorAll('.tab-item'),
      tab => tab.getBoundingClientRect().right - layerLeft,
    );
    closes.forEach((close, index) => {
      const left = `${edges[index]}px`;
      if (close.style.left !== left) close.style.left = left;
    });
  }

  /** Track title/width changes (rename, fonts, breakpoints) and re-pin the closers. */
  private observeTabLayout(): void {
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    if (!this.tabLayoutObserver) {
      this.tabLayoutObserver = new ResizeObserver(() => {
        this.layoutTabClosers();
        this.revealActiveTab();
      });
    } else {
      this.tabLayoutObserver.disconnect();
    }
    this.tabLayoutObserver.observe(this.tabBar);
    for (const tab of this.tabBar.querySelectorAll<HTMLElement>('.tab-item')) {
      this.tabLayoutObserver.observe(tab);
    }
  }

  /** Selection and membership changes go through renderTabs. Edits only affect the active pair. */
  private syncActiveTabItem(): void {
    const tab = this.workspace.active;
    const item = this.tabBar.querySelector<HTMLElement>('.tab-item.is-active');
    if (!tab || !item || item.dataset.tabId !== tab.id) return;

    const { title } = this.state;
    const dirty = this.state.isDirty || tab.forceDirty;
    item.classList.toggle('is-dirty', dirty);
    const name = this.labelTab(item, tab, title, dirty, item.querySelector('.tab-folder')?.textContent);
    const label = item.querySelector('.tab-title');
    if (label && label.textContent !== title) {
      label.textContent = title;
      this.tabClosers.querySelector('.tab-close.is-active')?.setAttribute('aria-label', `关闭 ${name}`);
    }
    // The observer repositions the close buttons before paint if the tab
    // actually grew. Avoid an extra full-strip measurement on the first edit.
    if (!this.tabLayoutObserver) this.layoutTabClosers();
    this.revealActiveTab();
    this.pushFolderMenu();
  }

  private focusTabItem(tabId: string): void {
    const items = Array.from(this.tabBar.querySelectorAll<HTMLElement>('.tab-item'));
    items.find(item => item.dataset.tabId === tabId)?.focus({ preventScroll: true });
  }

  /**
   * Capture the active tab's current draft, selection, scroll and dirty
   * flag before any operation mounts another document over the single editor.
   * Dirty tabs enqueue a recovery snapshot immediately (FIFO with later deletes).
   */
  private flushActiveTabBeforeDetach(): Promise<void> | null {
    const outgoing = this.workspace.active;
    if (!outgoing) {
      return null;
    }
    this.recordActiveUi();
    this.close.beforeDetach(outgoing);
    const draft = this.session.getDraftMarkdown();
    outgoing.draftMarkdown = draft;
    if (this.mode === 'source') {
      outgoing.isDirty = outgoing.forceDirty || draftForSave(outgoing) !== outgoing.baselineMarkdown;
      this.state.isDirty = outgoing.isDirty;
    } else {
      outgoing.isDirty = outgoing.isDirty || outgoing.forceDirty || this.state.isDirty;
    }
    this.cancelPendingAutosave(outgoing.id);
    return outgoing.isDirty
      ? this.enqueueRecoverySnapshot(outgoing)
      : this.deleteRecoverySnapshot(outgoing.id);
  }

  private async switchTab(
    tabId: string,
    focusTarget: 'editor' | 'tab' | 'preserve' = 'editor',
  ): Promise<boolean> {
    const target = this.workspace.find(tabId);
    if (!target) {
      return false;
    }
    if (this.activeTabId === tabId) {
      if (focusTarget === 'editor') {
        this.focusEditor();
      }
      return true;
    }

    const recoveryWork = this.flushActiveTabBeforeDetach();
    this.workspace.activate(target);
    this.mountTab(target, { restoreUi: true, focus: focusTarget });
    this.renderTabs();
    if (focusTarget === 'tab') {
      this.focusTabItem(target.id);
    }
    this.workspace.persist();
    if (recoveryWork) {
      await recoveryWork.catch(() => undefined);
    }
    if (desktop.isTauri && this.tabs.includes(target)) {
      void this.files.checkActive();
    }
    return true;
  }

  private cycleTab(direction: 1 | -1): void {
    if (this.tabs.length < 2) {
      return;
    }
    const index = this.tabs.findIndex(tab => tab.id === this.activeTabId);
    if (index < 0) {
      return;
    }
    const next = this.tabs[(index + direction + this.tabs.length) % this.tabs.length];
    if (next) {
      void this.switchTab(next.id);
    }
  }

  // ---------------------------------------------------------------------------
  // Local recovery drafts (autosave + crash recovery)
  // ---------------------------------------------------------------------------

  private handleRecoveryError(error: unknown): void {
    this.toast(`恢复草稿操作失败：${toErrorMessage(error)}`, 'error');
  }

  private enqueueRecoverySnapshot(tab: WorkspaceTab): Promise<void> {
    const snapshot: RecoverySnapshot = {
      id: tab.id,
      path: tab.path,
      title: tab.title,
      content: tab.draftMarkdown,
      updatedAt: Date.now(),
    };
    return this.recoveryStore.save(snapshot).catch(error => {
      this.handleRecoveryError(error);
    });
  }

  private async deleteRecoverySnapshot(id: string): Promise<void> {
    if (this.workspace.hasPendingRecovery(id)) return;
    try {
      await this.recoveryStore.delete(id);
    } catch (error) {
      this.handleRecoveryError(error);
    }
  }

  private cancelPendingAutosave(tabId: string): void {
    this.autosaveScheduler.cancel(tabId);
  }

  private forgetAutosave(tabId: string): void {
    this.autosaveScheduler.forget(tabId);
  }

  private scheduleAutosave(tabId: string, delay = AUTOSAVE_DEBOUNCE_MS): void {
    // Trailing debounce with a fixed max-interval clock per dirty cycle, so
    // continuous typing still produces periodic recovery snapshots. A timer
    // that fires ends the cycle; the next edit (or a still-dirty save
    // completion) starts a new one.
    this.autosaveScheduler.schedule(
      tabId,
      () => {
        void this.runAutosave(tabId);
      },
      delay,
    );
  }

  private async runAutosave(tabId: string): Promise<void> {
    const tab = this.workspace.find(tabId);
    if (!tab) {
      return;
    }
    if (this.activeTabId === tabId) {
      tab.draftMarkdown = this.session.getDraftMarkdown();
      tab.isDirty = this.state.isDirty || tab.forceDirty;
    }
    if (tab.isDirty || tab.forceDirty) await this.enqueueRecoverySnapshot(tab);
  }

  private applyActiveDirty(next: boolean): void {
    const tab = this.workspace.active;
    const prev = tab ? tab.isDirty : this.state.isDirty;
    this.state.isDirty = next;
    if (!tab) {
      return;
    }
    tab.isDirty = next;
    if (next) {
      if (this.workspace.hasPendingRecovery(tab.id)) {
        this.forgetAutosave(tab.id);
        this.workspace.claimDraft(tab);
        this.state.tabId = tab.id;
        this.renderTabs();
        this.workspace.persist();
      }
      tab.ephemeral = false;
      // Any real edit claims the fresh placeholder for the user: the deferred
      // welcome copy must never replace what they typed.
      this.abandonFreshWelcome(tab);
    } else if (prev) {
      this.cancelPendingAutosave(tab.id);
      void this.deleteRecoverySnapshot(tab.id);
    }
  }

  // ---------------------------------------------------------------------------
  // New / open / close tabs
  // ---------------------------------------------------------------------------

  private async newDocument(): Promise<void> {
    if (this.close.active) {
      return;
    }
    const current = this.workspace.active;
    if (current) {
      const draft = this.session.getCurrentMarkdown();
      // The untouched first-run welcome placeholder (browser preview, or a
      // desktop launch whose startup checks already finished) is converted in
      // place into one ordinary blank untitled document. A desktop placeholder
      // still waiting for the startup-file answer is included: Ctrl+N claims
      // it, so the deferred welcome copy is cancelled rather than filled later.
      // This check must precede the generic empty-untitled check below because
      // the waiting desktop placeholder is also blank.
      const pendingSession = !this.workspace.ready && isPristineWelcomeTab(current, draft);
      if (pendingSession || this.isPristineFreshWelcome(current, draft)) {
        this.convertFreshWelcomeToBlank(current);
        return;
      }
      if (isUntitledEmptyClean({ ...current, isDirty: this.state.isDirty || current.isDirty }, draft)) {
        // Ctrl+N / + on an already untouched empty scratch tab just focuses it.
        this.focusEditor();
        return;
      }
    }
    const recoveryWork = this.flushActiveTabBeforeDetach();
    const tab = createTab();
    this.workspace.add(tab);
    this.mountTab(tab, { restoreUi: false });
    this.renderTabs();
    this.workspace.persist();
    if (recoveryWork) {
      await recoveryWork.catch(() => undefined);
    }
  }

  private async openDocument(): Promise<void> {
    if (this.close.active) {
      return;
    }
    if (!desktop.isTauri) {
      this.toast('浏览器预览模式不支持打开本地文件，请在 Lullquill 桌面应用中使用。', 'info');
      return;
    }
    let path: string | null;
    try {
      path = await desktop.pickOpenFile();
    } catch (error) {
      this.toast(`打开失败：${toErrorMessage(error)}`, 'error');
      return;
    }
    if (!path) {
      return;
    }
    await this.files.open(path);
  }

  private async removeTab(tabId: string): Promise<boolean> {
    const tab = this.workspace.find(tabId);
    if (!tab) {
      return false;
    }
    const wasActive = this.activeTabId === tabId;
    this.forgetAutosave(tabId);
    tab.generation += 1;
    // Enqueue deletion immediately after cancelling timers. FIFO ordering keeps
    // it behind any snapshot that was already in flight.
    const recoveryDeletion = this.deleteRecoverySnapshot(tabId);
    this.workspace.remove(tab);

    const activeNow = this.workspace.active;
    if (wasActive && activeNow) {
      this.mountTab(activeNow, { restoreUi: true });
      this.renderTabs();
      this.workspace.persist();
      if (desktop.isTauri) {
        void this.files.checkActive();
      }
    } else {
      this.renderTabs();
      this.workspace.persist();
      // The clicked close button no longer exists; keep keyboard input in the
      // still-active document instead of dropping focus to <body>.
      this.focusEditor();
    }
    await recoveryDeletion;
    return true;
  }

  /** Explicit discard (exit flow): drop local edits and recovery, keeping the tab clean. */
  private async discardTabLocalChanges(tab: WorkspaceTab): Promise<void> {
    this.forgetAutosave(tab.id);
    const deletion = this.deleteRecoverySnapshot(tab.id);
    tab.generation += 1;
    tab.isDirty = false;
    tab.forceDirty = false;
    tab.lastConflictKey = null;
    tab.selection = null;
    tab.scrollTop = 0;
    tab.draftMarkdown = tab.baselineMarkdown;
    if (this.activeTabId === tab.id) {
      this.mountTab(tab, { restoreUi: false });
      this.renderTabs();
      this.workspace.persist();
    }
    await deletion;
  }

  /**
   * A clean saved tab whose disk file vanished keeps its text but becomes
   * dirty against the missing file, so it is recoverable and saving offers to
   * recreate the file instead of silently writing over the new state.
   */
  private markTabDeletedOnDisk(tab: WorkspaceTab): void {
    const active = this.activeTabId === tab.id;
    if (active) {
      this.recordActiveUi();
      tab.draftMarkdown = this.session.getDraftMarkdown();
    }
    tab.forceDirty = true;
    tab.lastConflictKey = 'missing';
    tab.isDirty = true;
    if (active) {
      this.applyActiveDirty(true);
      this.scheduleAutosave(tab.id);
      this.renderTitle();
      this.renderStatus();
    }
    this.renderTabs();
    this.workspace.persist();
    this.toast('文件已在外部删除或移动，内容仍保留在编辑器中', 'info');
  }

  // ---------------------------------------------------------------------------
  // Native window close
  // ---------------------------------------------------------------------------

  private async forceCloseApp(updateVersion?: string): Promise<boolean> {
    this.menuBar.close(false);
    if (!desktop.isTauri) {
      this.toast('浏览器预览模式无法关闭窗口，请在 Lullquill 桌面应用中使用。', 'info');
      return false;
    }
    // The last dirty check and native close must be atomic with respect to user input.
    const focused = document.activeElement;
    document.body.inert = true;
    try {
      if (updateVersion && this.updates) {
        this.toast('正在安装更新，完成后将自动重启…', 'info');
        await this.updates.install(updateVersion);
      } else {
        await desktop.forceClose();
      }
      return true;
    } catch (error) {
      document.body.inert = false;
      if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
      const message = updateVersion ? '更新失败' : '无法关闭窗口';
      this.toast(`${message}：${toErrorMessage(error)}`, 'error');
      return false;
    }
  }

  // ---------------------------------------------------------------------------
  // Window commands
  // ---------------------------------------------------------------------------

  private async minimizeWindow(): Promise<void> {
    if (PLATFORM !== 'windows' || !this.winMin) {
      return;
    }
    if (!desktop.isTauri) {
      this.toast('浏览器预览模式不支持窗口控制，请在 Lullquill 桌面应用中使用。', 'info');
      return;
    }
    try {
      await desktop.minimizeWindow();
    } catch (error) {
      this.toast(`最小化失败：${toErrorMessage(error)}`, 'error');
    }
  }

  private async toggleMaximize(): Promise<void> {
    if (PLATFORM !== 'windows' || !this.winMax) {
      return;
    }
    if (!desktop.isTauri) {
      this.toast('浏览器预览模式不支持窗口控制，请在 Lullquill 桌面应用中使用。', 'info');
      return;
    }
    try {
      const maximized = await desktop.toggleMaximizeWindow();
      this.setMaximized(maximized);
    } catch (error) {
      this.toast(`窗口操作失败：${toErrorMessage(error)}`, 'error');
    }
  }

  // ---------------------------------------------------------------------------
  // Source mode
  // ---------------------------------------------------------------------------

  private toggleSourceMode(): void {
    this.menuBar.close(false);
    if (this.mode === 'source') {
      this.exitSourceMode();
    } else {
      this.enterSourceMode();
    }
  }

  private enterSourceMode(): void {
    const tab = this.workspace.active;
    const editor = this.editor;
    if (this.mode === 'source' || !editor || !tab) return;
    this.cancelPendingAnalysis();
    const reading = richReadingPosition(editor, this.editorPane);
    this.session.enterSource();
    this.applyModeUi();
    this.applyActiveDirty(this.session.isDirty() || tab.forceDirty);
    tab.draftMarkdown = this.sourceText;
    this.session.restoreSourceView(tab, sourceRangeForRichView(editor, this.sourceEditor, reading));
    this.syncFromSource();
    this.updateOutlineActiveByCaret();
    this.workspace.persist();
  }

  private syncFromSource(): void {
    const tab = this.workspace.active;
    if (tab?.isDirty) this.scheduleAutosave(tab.id);
    this.state.stats = countTextStats(this.session.sourcePlainText(this.sourceText));
    this.sourceHeadings = this.session.sourceHeadings(this.sourceText);
    this.refreshOutline();
    this.renderTitle();
    this.renderStatus();
    this.tableTools.update();
    this.findReplace.handleModeChange();
  }

  private exitSourceMode(): void {
    const tab = this.workspace.active;
    if (this.mode !== 'source' || !this.editor || !tab) return;
    this.cancelPendingAnalysis();
    const source = this.session.captureSourceView(tab);
    const reading = sourceReadingPosition(this.sourceEditor);
    if (!this.session.exitSource(tab)) {
      this.toast(this.session.sourceReason ?? '当前文档需要在源码模式中编辑', 'info');
      this.scheduleSourceAnalysis(0);
      return;
    }
    this.close.leaveSource();
    this.applyModeUi();
    if (source) restoreRichView(this.editor, this.editorPane, source, reading);
    this.syncFromEditor();
    this.recordActiveUi();
    this.workspace.persist();
  }

  private applyModeUi(): void {
    const isSource = this.mode === 'source';
    this.shell.dataset.mode = this.mode;
    this.editorPane.classList.toggle('is-source', isSource);
    this.sourceEditor.hidden = !isSource;
    this.editorMount.hidden = isSource;
    this.editorMount.setAttribute('aria-hidden', isSource ? 'true' : 'false');
    this.sourceToggle.setAttribute('aria-pressed', isSource ? 'true' : 'false');
    const sourceShortcut = formatShortcut('Ctrl+/');
    this.sourceToggle.title = isSource ? `返回所见即所得 (${sourceShortcut})` : `源码模式 (${sourceShortcut})`;
    this.sourceToggleLabel.textContent = isSource ? '返回所见即所得' : '源码模式';
    this.sourceToggleIcon.innerHTML = icon(isSource ? 'paragraph' : 'source', 14);
    if (!isSource) {
      this.tableTools.update();
    } else {
      this.tableTools.hide();
    }
  }

  /**
   * Source input is a raw-text fast path: update the value, revision and dirty
   * marker only. Markdown parsing, normalization, stats and outline extraction
   * are coalesced into one debounced analysis pass.
   */
  private handleSourceInput(): void {
    if (this.mode !== 'source') {
      return;
    }
    const tab = this.workspace.active;
    if (!tab) return;
    this.session.recordEdit(tab);
    const dirty = this.session.isDirty() || tab.forceDirty;
    this.applyActiveDirty(dirty);
    this.session.recordSelection(tab);
    if (dirty) this.scheduleAutosave(tab.id);
    this.renderTitle();
    this.renderStatus();
    this.scheduleSourceAnalysis();
    this.workspace.schedulePersist();
    this.findReplace.handleSourceInput();
  }

  private async analyzeSourceText(
    raw: string,
  ): Promise<{ stats: TextStats; headings: SourceHeading[]; normalized: string }> {
    if (desktop.isTauri && !needsEditorAnalysis(raw)) {
      try {
        const result = await desktop.analyzeSource(raw);
        return {
          stats: { words: result.stats.words, chars: result.stats.chars },
          headings: this.session.sourceHeadings(raw, result.headings),
          normalized: result.normalized,
        };
      } catch (error) {
        console.warn('[Lullquill] Native source analysis failed; using local fallback', error);
      }
    }
    return {
      stats: countTextStats(this.session.sourcePlainText(raw)),
      headings: this.session.sourceHeadings(raw),
      normalized: normalizeMarkdown(raw),
    };
  }

  private async runSourceAnalysis(generation: number): Promise<void> {
    if (this.mode !== 'source' || generation !== this.analysisGeneration) {
      return;
    }
    const raw = this.sourceText;
    const revision = this.state.revision;
    const analysis = await this.analyzeSourceText(raw);
    if (
      generation !== this.analysisGeneration ||
      this.mode !== 'source' ||
      this.state.revision !== revision ||
      this.sourceText !== raw
    ) {
      return;
    }
    this.state.stats = analysis.stats;
    this.sourceHeadings = analysis.headings;
    const tab = this.workspace.active;
    const dirty = (tab?.preserveSource ? raw : analysis.normalized) !== this.state.baselineMarkdown || Boolean(tab?.forceDirty);
    this.applyActiveDirty(dirty);
    if (tab) {
      tab.draftMarkdown = raw;
      if (dirty) {
        this.scheduleAutosave(tab.id);
      }
    }
    this.refreshOutline();
    this.updateOutlineActiveByCaret();
    this.renderTitle();
    this.renderStatus();
  }

  private onSourceKeyDown(event: KeyboardEvent): void {
    if (event.isComposing || event.keyCode === 229) {
      this.sourceTabExit = false;
      return;
    }
    if (event.key === 'Shift') return;
    const exit = this.sourceTabExit;
    this.sourceTabExit = event.key === 'Escape' && !event.defaultPrevented;
    if (exit && event.key === 'Tab') return;
    if (event.key !== 'Tab' || event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    event.preventDefault();
    const textarea = this.sourceEditor;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    if (!event.shiftKey) {
      textarea.setRangeText('  ', start, end, 'end');
      this.handleSourceInput();
      return;
    }
    // Shift+Tab removes up to two leading spaces from the current line.
    const lineStart = textarea.value.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
    const lineText = textarea.value.slice(lineStart, end);
    const removable = lineText.match(/^ {1,2}/)?.[0].length ?? 0;
    if (removable > 0) {
      const from = lineStart;
      textarea.setRangeText('', from, from + removable, 'preserve');
      const delta = -removable;
      const newStart = Math.max(from, start + delta);
      const newEnd = Math.max(from, end + delta);
      textarea.setSelectionRange(newStart, newEnd);
      this.handleSourceInput();
    }
  }

  // ---------------------------------------------------------------------------
  // UI rendering: titlebar / status / outline / toast
  // ---------------------------------------------------------------------------

  private renderTitle(): void {
    const { title, isDirty } = this.state;
    const tooltip = isDirty ? `${title} · 未保存` : title;
    if (this.titlebarDoc.title === tooltip && this.dirtyDot.hidden === !isDirty) return;
    this.docTitle.textContent = title;
    this.dirtyDot.hidden = !isDirty;
    this.titlebarDoc.classList.toggle('is-dirty', isDirty);
    this.titlebarDoc.title = tooltip;
    document.title = `${isDirty ? '● ' : ''}${title} — Lullquill`;
    this.syncActiveTabItem();
  }

  private renderStatus(): void {
    // The visible marker belongs to the tab (or the focus-mode caption).
    // Keep the live announcement available even when the footer is hidden.
    const { isDirty, path } = this.state;
    const status = isDirty ? 'unsaved' : path ? 'saved' : 'untitled';
    if (this.saveState.dataset.state !== status) {
      this.saveState.dataset.state = status;
      this.saveStateText.textContent = SAVE_LABELS[status];
    }
    this.renderWordStats();
  }

  private renderWordStats(): void {
    const stats = formatWritingStats(this.state.stats, this.editor, this.mode === 'source' ? this.sourceEditor : null);
    if (this.wordStats.textContent !== stats) this.wordStats.textContent = stats;
  }

  private restoreViewPreferences(): void {
    try {
      this.dockedOutlineOpen = window.localStorage.getItem(OUTLINE_STORAGE_KEY) === '1';
      this.showCardExport = window.localStorage.getItem(CARD_EXPORT_STORAGE_KEY) !== '0';
    } catch {
      // Storage is optional.
    }
    this.setOutlineOpen(!this.overlayOutline.matches && this.dockedOutlineOpen, 'layout');
  }

  /**
   * Drop the pending close cleanup (transitionend listener + fallback timer)
   * and finish it early. The inner panel stays wherever it currently is, so
   * a rapid reopen reverses the transform from its live position.
   */
  private cancelOutlineClose(): void {
    this.outlineCloseCleanup?.();
    this.outlineCloseCleanup = null;
  }

  /**
   * Slide the inner outline out with a composited transform. The outer box
   * keeps its open width for the duration via `.is-closing` and collapses
   * only when the slide finishes (instant under prefers-reduced-motion), so
   * width and border-right-width are never animated frame by frame.
   */
  private beginOutlineClose(): void {
    this.cancelOutlineClose();
    const el = this.outlineEl;
    el.classList.remove('is-open');
    el.classList.add('is-closing');
    if (prefersReducedMotion()) {
      el.classList.remove('is-closing');
      this.scheduleTableUpdate();
      return;
    }
    const inner = el.querySelector<HTMLElement>('.outline__inner');
    let settled = false;
    const finish = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      el.removeEventListener('transitionend', onEnd);
      window.clearTimeout(timer);
      if (this.outlineCloseCleanup === finish) {
        this.outlineCloseCleanup = null;
      }
      el.classList.remove('is-closing');
      this.scheduleTableUpdate();
    };
    const onEnd = (event: TransitionEvent): void => {
      if (event.target === inner && event.propertyName === 'transform') {
        finish();
      }
    };
    const timer = window.setTimeout(finish, 260);
    el.addEventListener('transitionend', onEnd);
    this.outlineCloseCleanup = finish;
  }

  private dismissOverlayOutline(): void {
    if (!this.focusMode.active && this.overlayOutline.matches && this.state.outlineOpen) {
      this.setOutlineOpen(false, 'dismiss');
    }
  }

  private setOutlineOpen(open: boolean, reason: 'user' | 'layout' | 'dismiss' = 'user'): void {
    const instant = reason === 'layout';
    if (instant) this.cancelOutlineClose();
    if (this.state.outlineOpen === open) return;

    const overlay = this.overlayOutline.matches;
    const returnFocus = this.outlineEl.contains(document.activeElement) || reason === 'user';
    this.state.outlineOpen = open;
    if (instant) {
      // Restore the docked sidebar without sliding an overlay across the page.
      const inner = this.must('.outline__inner');
      inner.style.transition = 'none';
      this.outlineEl.classList.toggle('is-open', open);
      void inner.offsetWidth;
      inner.style.removeProperty('transition');
    } else if (open) {
      this.cancelOutlineClose();
      this.outlineEl.classList.add('is-open');
    } else {
      this.beginOutlineClose();
    }
    this.outlineEl.setAttribute('aria-hidden', String(!open));
    this.outlineEl.toggleAttribute('inert', !open);
    this.outlineToggle.setAttribute('aria-pressed', String(open));
    this.outlineToggle.classList.toggle('is-active', open);

    if (!overlay && reason === 'user') {
      this.dockedOutlineOpen = open;
      try {
        window.localStorage.setItem(OUTLINE_STORAGE_KEY, open ? '1' : '0');
      } catch {
        // Retain the preference for this window.
      }
    }

    if (open) {
      this.refreshOutline();
      if (this.mode === 'source') {
        this.updateOutlineActiveBySourceScroll();
      } else {
        this.updateOutlineActiveByCursor();
        this.updateOutlineActiveByScroll();
      }
      this.scrollActiveOutlineIntoView(false);
    }
    if (returnFocus) {
      if (open && overlay) {
        const current = this.outlineList.querySelector<HTMLElement>('.is-active');
        (current ?? this.outlineClose).focus({ preventScroll: true });
      } else {
        this.focusEditor();
      }
    }
    this.scheduleTableUpdate();
  }

  // Queries and link jumps must include edits still waiting for debounced analysis.
  private currentHeadings(): OutlineHeading[] {
    if (this.mode === 'source') this.sourceHeadings = this.session.sourceHeadings(this.sourceText);
    else this.headings = this.extractHeadings();
    this.refreshOutline();
    return this.headingList();
  }

  private beginOutlineSort(): OutlineSortSession | null {
    const editor = this.editor;
    const mode = this.mode;
    const epoch = this.workspace.activeEpoch;
    const source = mode === 'source' ? this.sourceEditor : null;
    const available = () => this.state.outlineOpen && !this.close.active && !this.modalHost.isOpen &&
      !this.focusMode.active && this.workspace.activeEpoch === epoch && this.editor === editor && this.mode === mode;
    if (!editor || !available() || (!source && editor.view.composing)) return null;
    const content = source ? source.value : editor.state.doc;
    const rendered = this.renderedHeadings;
    if (!rendered) return null;
    return {
      headings: rendered,
      move: (from, to, side) => {
        if (!available() || content !== (source ? source.value : editor.state.doc)) return null;
        // A debounced analysis may have been pending at pointer-down. Only
        // act on the exact set of headings that the user saw.
        this.currentHeadings();
        if (this.renderedHeadings !== rendered) return null;
        const moved = moveOutlineSection(editor, source, from, to, side);
        if (moved === null) {
          this.toast('无法移动该章节，请检查标题和正文结构。', 'info');
          return null;
        }
        this.currentHeadings();
        this.outlineLockUntil = performance.now() + 550;
        this.setActiveOutline(moved, true);
        if (source) {
          const top = this.sourceHeadingTops()[moved] - source.clientHeight * SOURCE_READING_POSITION;
          this.scrollToHeading(source, top);
        }
        return moved;
      },
    };
  }

  private headingList(): OutlineHeading[] {
    return this.mode === 'source' ? this.sourceHeadings : this.headings;
  }

  private refreshOutline(): void {
    if (!this.state.outlineOpen) return;
    const headings = this.headingList();
    const rendered = this.renderedHeadings;
    // A body edit can move every heading. Buttons resolve the current
    // position by index on click, so their labels and focus stay valid.
    if (
      rendered && this.activeTabId === this.renderedOutlineTab && headings.length === rendered.length &&
      headings.every((h, i) => h.level === rendered[i].level && h.text === rendered[i].text &&
        !!h.nested === !!rendered[i].nested)
    ) {
      return;
    }
    this.renderedHeadings = headings;
    this.renderedOutlineTab = this.activeTabId;
    this.renderOutlineList();
    this.outlineActions.refresh();
  }

  private renderOutlineList(): void {
    const headings = this.headingList();
    this.outlineList.innerHTML = '';
    this.activeOutlineIndex = -1;

    if (headings.length === 0) {
      this.outlineEmpty.hidden = false;
      this.outlineNav.scrollTop = 0;
      return;
    }
    this.outlineEmpty.hidden = true;

    const rows = document.createDocumentFragment();
    headings.forEach((heading, index) => {
      const item = document.createElement('li');
      item.className = 'outline__item';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'outline__link';
      button.dataset.outlineIndex = String(index);
      button.dataset.level = String(heading.level);
      button.style.setProperty('--outline-level', String(Math.min(6, Math.max(1, heading.level))));
      button.textContent = heading.text;
      button.title = heading.text;
      if (outlineMoveTarget(headings, index, -1) !== null || outlineMoveTarget(headings, index, 1) !== null) {
        button.title += ' · 拖动或按 ' + formatShortcut('Alt+↑/↓') + ' 移动同级章节';
        button.setAttribute('aria-keyshortcuts', 'Alt+ArrowUp Alt+ArrowDown');
      }
      button.addEventListener('click', () => this.onOutlineItemClick(index));
      item.appendChild(button);
      rows.appendChild(item);
    });
    this.outlineList.appendChild(rows);
  }

  private setActiveOutline(index: number, scrollIntoView = false): void {
    if (index === this.activeOutlineIndex) {
      return;
    }
    this.activeOutlineIndex = index;
    this.outlineActions.highlight(index);
    if (index >= 0 && scrollIntoView && this.state.outlineOpen) {
      this.scrollActiveOutlineIntoView(true);
    }
  }

  private scrollActiveOutlineIntoView(smooth: boolean): void {
    const button = this.outlineActions.currentLink;
    if (!button) {
      return;
    }
    const nav = this.outlineNav;
    const top = button.offsetTop;
    const bottom = top + button.offsetHeight;
    const margin = 10;
    let target: number | null = null;
    if (top < nav.scrollTop + margin) {
      target = top - margin;
    } else if (bottom > nav.scrollTop + nav.clientHeight - margin) {
      target = bottom - nav.clientHeight + margin;
    }
    if (target !== null) {
      nav.scrollTo({
        top: Math.max(0, target),
        behavior: smooth && !prefersReducedMotion() ? 'smooth' : 'auto',
      });
    }
  }

  /** Heading positions and rendered tops are ordered in document flow. */
  private headingAtOrBefore(count: number, position: number, positionAt: (index: number) => number): number {
    let start = 0;
    let end = count;
    while (start < end) {
      const mid = Math.floor((start + end) / 2);
      if (positionAt(mid) <= position) {
        start = mid + 1;
      } else {
        end = mid;
      }
    }
    return start - 1;
  }

  private updateOutlineActiveByCursor(): void {
    if (!this.state.outlineOpen || this.mode !== 'wysiwyg' || !this.editor) return;
    const selectionFrom = this.editor.state.selection.from;
    this.cursorHeadingIndex = this.headingAtOrBefore(this.headings.length, selectionFrom, i => this.headings[i].pos);
    this.setActiveOutline(this.cursorHeadingIndex, true);
  }

  private updateOutlineActiveByCaret(): void {
    if (!this.state.outlineOpen || this.mode !== 'source') return;
    const caret = this.sourceEditor.selectionStart;
    const index = this.headingAtOrBefore(this.sourceHeadings.length, caret, i => this.sourceHeadings[i].pos);
    this.setActiveOutline(index, true);
  }

  private sourceHeadingTops(): number[] {
    const width = this.sourceEditor.clientWidth;
    const height = this.sourceEditor.clientHeight;
    const theme = document.documentElement.dataset.theme;
    const layout = this.sourceLayout;
    if (layout && layout.headings === this.sourceHeadings && layout.width === width &&
        layout.height === height && layout.theme === theme) {
      return layout.tops;
    }
    const tops = measureSourceHeadings(this.sourceEditor, this.sourceHeadings);
    this.sourceLayout = { headings: this.sourceHeadings, width, height, theme, tops };
    return tops;
  }

  private updateOutlineActiveBySourceScroll(): void {
    if (this.mode !== 'source' || !this.state.outlineOpen || performance.now() < this.outlineLockUntil) {
      return;
    }
    const textarea = this.sourceEditor;
    const tops = this.sourceHeadingTops();
    const readingLine = textarea.scrollTop + textarea.clientHeight * SOURCE_READING_POSITION;
    const index = this.headingAtOrBefore(tops.length, readingLine, i => tops[i]);
    this.setActiveOutline(tops.length ? Math.max(0, index) : -1, true);
  }

  private scrollToHeading(pane: HTMLElement, target: number): void {
    const top = Math.max(0, Math.min(target, pane.scrollHeight - pane.clientHeight));
    // A long smooth jump can outlast the selection lock and activate every
    // intermediate heading. Animate only nearby destinations.
    const nearby = Math.abs(top - pane.scrollTop) <= 2 * pane.clientHeight;
    pane.scrollTo({ top, behavior: nearby && !prefersReducedMotion() ? 'smooth' : 'auto' });
  }

  private onOutlineItemClick(index: number): void {
    if (this.mode === 'source') {
      const heading = this.sourceHeadings[index];
      if (!heading) {
        return;
      }
      const textarea = this.sourceEditor;
      const caret = sourceHeadingCaret(this.sourceText, heading.pos);
      textarea.focus({ preventScroll: true });
      textarea.setSelectionRange(caret, caret);
      // Land on the same reading line used by the scroll handler. Round up
      // so a fractional pixel cannot select the preceding heading.
      const target = Math.ceil(this.sourceHeadingTops()[index] - textarea.clientHeight * SOURCE_READING_POSITION);
      this.outlineLockUntil = performance.now() + 550;
      this.scrollToHeading(textarea, target);
      this.setActiveOutline(index, false);
      this.dismissOverlayOutline();
      return;
    }

    const heading = this.headings[index];
    const editor = this.editor;
    if (!heading || !editor) {
      return;
    }
    this.outlineLockUntil = performance.now() + 700;
    this.cursorHeadingIndex = index;
    this.setActiveOutline(index, true);
    editor.commands.focus(heading.pos + 1, { scrollIntoView: false });

    const dom = editor.view.nodeDOM(heading.pos);
    const pane = this.editorPane;
    if (dom instanceof HTMLElement) {
      const paneRect = pane.getBoundingClientRect();
      const domRect = dom.getBoundingClientRect();
      const absoluteTop = pane.scrollTop + (domRect.top - paneRect.top);
      const centered = absoluteTop - (pane.clientHeight - domRect.height) / 2;
      this.scrollToHeading(pane, centered);
    }
    this.dismissOverlayOutline();
  }

  private onSourceScroll(): void {
    const tab = this.workspace.active;
    if (!tab || this.mode !== 'source') {
      return;
    }
    tab.scrollTop = this.sourceEditor.scrollTop;
    this.workspace.schedulePersist();
  }

  private onPaneScroll(): void {
    const scrolled = this.editorPane.scrollTop > 2;
    this.titlebar.classList.toggle('is-scrolled', scrolled);
    const tab = this.workspace.active;
    if (tab && this.mode === 'wysiwyg') {
      tab.scrollTop = this.editorPane.scrollTop;
      this.workspace.schedulePersist();
    }
    this.scheduleTableUpdate();
    this.updateOutlineActiveByScroll();
  }

  private updateOutlineActiveByScroll(): void {
    const editor = this.editor;
    if (!this.state.outlineOpen || this.mode !== 'wysiwyg' || !editor) return;
    if (performance.now() < this.outlineLockUntil) {
      return;
    }
    if (this.headings.length === 0) {
      this.setActiveOutline(-1);
      return;
    }

    const paneRect = this.editorPane.getBoundingClientRect();
    const cursorHeading = this.headings[this.cursorHeadingIndex];
    if (cursorHeading) {
      const dom = editor.view.nodeDOM(cursorHeading.pos);
      if (dom instanceof HTMLElement) {
        const rect = dom.getBoundingClientRect();
        const visible = rect.bottom > paneRect.top + 8 && rect.top < paneRect.bottom - 8;
        if (visible) {
          this.setActiveOutline(this.cursorHeadingIndex, true);
          return;
        }
      }
    }

    const readingLine = paneRect.top + Math.min(170, Math.max(90, this.editorPane.clientHeight * 0.28));
    const index = this.headingAtOrBefore(this.headings.length, readingLine, i => {
      const node = editor.view.nodeDOM(this.headings[i].pos);
      return node instanceof HTMLElement ? node.getBoundingClientRect().top : Infinity;
    });
    this.setActiveOutline(Math.max(0, index), true);
  }

  private toast(message: string, kind: ToastKind = 'success', options?: NotifyOptions): void {
    notify(message, kind, options);
  }

  private focusEditor(): void {
    if (this.mode === 'source') {
      this.sourceEditor.focus({ preventScroll: true });
    } else {
      // A bare DOM focus can reveal an offscreen caret on selectionchange,
      // even with preventScroll. Restore the ProseMirror selection synchronously.
      this.editor?.view.focus();
    }
  }

  // ---------------------------------------------------------------------------
  // Editor clicks / external links / table tools
  // ---------------------------------------------------------------------------

  private restoreLinkPosition(tab: WorkspaceTab): void {
    this.outlineLockUntil = 0;
    if (this.mode === 'source') {
      const selection = tab.selection?.mode === 'source' ? tab.selection : null;
      this.session.restoreSourceView(tab, {
        selectionStart: selection?.from ?? 0,
        selectionEnd: selection?.to ?? 0,
        selectionDirection: selection?.backward ? 'backward' : 'none',
        scrollTop: tab.scrollTop,
      });
      this.updateOutlineActiveBySourceScroll();
    } else {
      this.session.restoreRichSelection(tab);
      this.editor?.view.focus();
      this.editorPane.scrollTop = tab.scrollTop;
      this.updateOutlineActiveByScroll();
    }
    this.workspace.schedulePersist();
  }

  private onEditorClick(event: MouseEvent): void {
    if (event.defaultPrevented) return;
    const target = event.target as Element | null;
    const anchor = target?.closest?.('a');
    if (!anchor || !this.editorMount.contains(anchor)) {
      return;
    }
    // TOC entries are navigation controls. Ordinary links stay editable on a plain click.
    event.preventDefault();
    if (event.ctrlKey || event.metaKey || anchor.closest('[data-toc]')) {
      const href = anchor.getAttribute('href') ?? '';
      void this.openLink(href);
    }
  }

  private async openLink(href: string): Promise<void> {
    const value = href.trim();
    if (isDocumentLink(value)) {
      await this.navigation.follow(value);
      return;
    }
    if (!isExternalOpenableUrl(value)) {
      this.toast('无法打开此链接：支持本文标题、相对 Markdown 路径、http、https 或 mailto 链接', 'error');
      return;
    }
    if (!desktop.isTauri) {
      this.toast('浏览器预览模式不支持打开外部链接，请在 Lullquill 桌面应用中使用。', 'info');
      return;
    }
    try {
      await desktop.openExternal(value);
    } catch (error) {
      this.toast(`无法打开链接：${toErrorMessage(error)}`, 'error');
    }
  }

  private scheduleTableUpdate(): void {
    if (this.tableRaf) {
      return;
    }
    this.tableRaf = window.requestAnimationFrame(() => {
      this.tableRaf = 0;
      this.tableTools.update();
    });
  }

  // ---------------------------------------------------------------------------
  // Menus and commands
  // ---------------------------------------------------------------------------

  private getMenuItemState(
    id: string,
    richOnly: boolean,
    checkable: boolean,
  ): MenuItemState {
    if (richOnly && this.mode === 'source') {
      return { disabled: true, ...(checkable ? { checked: false } : {}) };
    }
    if (id === 'file.reopenClosed') return { disabled: !this.workspace.lastClosed };
    if (id === 'help.updates') {
      const version = this.updates?.reminder;
      return { disabled: false, hidden: !this.updates, detail: version ? `v${version}` : undefined };
    }
    if (id === 'file.versions') return { disabled: !desktop.isTauri || !this.workspace.active?.path };
    if (id === 'file.exportCards') return { disabled: this.outputBusy, hidden: !this.showCardExport };
    if (id === 'file.exportQuote') {
      const selected = this.mode === 'source'
        ? this.sourceEditor.selectionStart !== this.sourceEditor.selectionEnd
        : this.editor?.state.selection.empty === false;
      return { disabled: this.outputBusy || !selected, hidden: !this.showCardExport };
    }
    if (id === 'view.typewriter') return { disabled: false, checked: this.typewriter.active };
    if (id === 'view.showCardExport') return { disabled: false, checked: this.showCardExport };
    if (id === 'view.back') return { disabled: !this.navigation.canGoBack };
    if (id === 'view.outline') {
      return { disabled: false, checked: this.state.outlineOpen };
    }
    if (id === 'view.source') {
      return { disabled: false, checked: this.mode === 'source' };
    }
    if (id === 'view.focus') {
      return { disabled: false, checked: this.focusMode.active };
    }
    return { disabled: false };
  }

  private async handleMenuAction(id: string): Promise<void> {
    if (id === 'file.exportPdf' || id === 'file.exportHtml' || id === 'file.exportCards'
      || id === 'file.exportQuote' || id === 'file.print' || id === 'edit.copyRich') {
      await this.runOutput(id);
      return;
    }
    if (id.startsWith('edit.')) {
      await this.handleEditAction(id.slice(5));
      return;
    }
    if (id.startsWith('help.')) {
      const dialogs = await this.dialogsOrNotify();
      if (!dialogs || this.modalHost.isOpen || this.close.active) return;
      if (id === 'help.shortcuts') {
        dialogs.openShortcutsDialog(this.modalHost);
      } else if (id === 'help.updates' && this.updates) {
        dialogs.openUpdateDialog(this.modalHost, this.updates, version => void this.close.request(version));
      } else if (id === 'help.about') {
        dialogs.openAboutDialog(this.modalHost);
      }
      return;
    }
    if (id.startsWith('view.')) {
      if (id === 'view.back') {
        await this.navigation.back();
      } else if (id === 'view.outline') {
        this.setOutlineOpen(!this.state.outlineOpen);
      } else if (id === 'view.source') {
        this.toggleSourceMode();
      } else if (id === 'view.focus') {
        this.focusMode.toggle();
      } else if (id === 'view.typewriter') {
        this.focusEditor();
        this.sourceLayout = undefined;
        this.typewriter.toggle();
      } else if (id === 'view.showCardExport') {
        this.showCardExport = !this.showCardExport;
        try {
          if (this.showCardExport) window.localStorage.removeItem(CARD_EXPORT_STORAGE_KEY);
          else window.localStorage.setItem(CARD_EXPORT_STORAGE_KEY, '0');
        } catch {
          // The current window still honours the setting without storage.
        }
      }
      return;
    }
    if (id.startsWith('file.')) {
      switch (id) {
        case 'file.new':
          await this.newDocument();
          break;
        case 'file.open':
          await this.openDocument();
          break;
        case 'file.recent':
          await this.quickOpen();
          break;
        case 'file.reopenClosed':
          await this.files.reopenClosed();
          break;
        case 'file.versions':
          await this.showVersions();
          break;
        case 'file.save':
          await this.saves.saveActive();
          break;
        case 'file.saveAs':
          await this.saves.saveActive(true);
          break;
        case 'file.quit':
          await this.close.request();
          break;
        default:
          break;
      }
      return;
    }

    if (id === 'format.chinese') {
      await this.showChineseFormat();
      return;
    }
    if (id === 'format.assets') {
      await this.openImageManagerDialog();
      return;
    }

    // Paragraph and format commands are rich-mode only.
    if (this.mode === 'source' || !this.editor) {
      return;
    }
    await this.handleRichAction(id);
  }

  private async runOutput(command: OutputCommand): Promise<void> {
    const editor = this.editor;
    if (!editor || this.close.active || this.modalHost.isOpen || this.outputBusy) return;
    const epoch = this.workspace.activeEpoch;
    const mode = this.mode;
    if (command === 'file.exportCards' || command === 'file.exportQuote') {
      if (!this.showCardExport) return;
      // Give ModalHost the original editing selection as its return target.
      this.focusEditor();
    }
    this.outputBusy = true;
    try {
      await outputDocument(command, {
        editor,
        source: this.mode === 'source' ? this.sourceEditor : null,
        path: this.state.path,
        title: this.state.title,
        host: this.modalHost,
        canShowDialog: () => !this.close.active && !this.modalHost.isOpen && this.editor === editor
          && this.workspace.activeEpoch === epoch && this.mode === mode,
      });
    } catch (error) {
      this.toast(toErrorMessage(error), 'error');
    } finally {
      this.outputBusy = false;
    }
  }

  private async handleRichAction(id: string): Promise<void> {
    const editor = this.editor;
    if (!editor) {
      return;
    }
    const chain = () => editor.chain().focus();
    switch (id) {
      case 'paragraph.paragraph':
        chain().setParagraph().run();
        break;
      case 'paragraph.h1':
        chain().toggleHeading({ level: 1 }).run();
        break;
      case 'paragraph.h2':
        chain().toggleHeading({ level: 2 }).run();
        break;
      case 'paragraph.h3':
        chain().toggleHeading({ level: 3 }).run();
        break;
      case 'paragraph.h4':
        chain().toggleHeading({ level: 4 }).run();
        break;
      case 'paragraph.h5':
        chain().toggleHeading({ level: 5 }).run();
        break;
      case 'paragraph.h6':
        chain().toggleHeading({ level: 6 }).run();
        break;
      case 'paragraph.quote':
        chain().toggleBlockquote().run();
        break;
      case 'paragraph.codeBlock': {
        const blockedByImage = codeBlockConversionBlockedByImage(editor);
        if (!chain().toggleCodeBlock().run() && blockedByImage) {
          this.toast('包含图片的段落不能转换为代码块', 'info');
        }
        break;
      }
      case 'paragraph.orderedList':
        chain().toggleOrderedList().run();
        break;
      case 'paragraph.bulletList':
        chain().toggleBulletList().run();
        break;
      case 'paragraph.taskList':
        chain().toggleTaskList().run();
        break;
      case 'paragraph.table':
        chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
        break;
      case 'paragraph.toc':
        chain().insertToc().run();
        break;
      case 'paragraph.mermaid':
        insertMermaid(editor);
        break;
      case 'paragraph.math':
      case 'format.math':
        await insertMath(editor, this.modalHost, id === 'format.math' ? 'inline' : 'block');
        break;
      case 'paragraph.hr':
        chain().setHorizontalRule().run();
        break;
      case 'format.bold':
        chain().toggleBold().run();
        break;
      case 'format.italic':
        chain().toggleItalic().run();
        break;
      case 'format.strike':
        chain().toggleStrike().run();
        break;
      case 'format.code':
        chain().toggleCode().run();
        break;
      case 'format.clear':
        chain().unsetAllMarks().clearNodes().run();
        break;
      case 'format.link':
        await this.openLinkModal();
        break;
      case 'format.image':
        await this.openImageModal();
        break;
      default:
        break;
    }
    this.scheduleTableUpdate();
  }

  private async handleEditAction(action: string): Promise<void> {
    const editor = this.editor;
    if (action === 'pastePlain') {
      this.focusEditor();
      await this.pasteFromClipboardApi(true);
      return;
    }
    if (action === 'find' || action === 'replace') {
      // Available in both WYSIWYG and source mode.
      this.findReplace.open(action);
      return;
    }
    if (action === 'selectAll') {
      if (this.mode === 'source') {
        this.sourceEditor.focus({ preventScroll: true });
        this.sourceEditor.select();
      } else if (editor) {
        editor.commands.focus();
        document.execCommand('selectAll');
      }
      return;
    }

    if (action === 'undo' || action === 'redo') {
      if (this.mode === 'source') {
        this.sourceEditor.focus({ preventScroll: true });
        try {
          document.execCommand(action);
        } catch {
          // Native textarea undo may be unavailable in some WebViews.
        }
        return;
      }
      if (!editor) {
        return;
      }
      if (action === 'undo') {
        editor.chain().focus().undo().run();
      } else {
        editor.chain().focus().redo().run();
      }
      if (this.state.outlineOpen) {
        this.currentHeadings();
        this.updateOutlineActiveByCursor();
      }
      return;
    }

    if (this.mode === 'source') {
      const textarea = this.sourceEditor;
      textarea.focus({ preventScroll: true });
      if (action === 'cut' || action === 'copy') {
        try {
          document.execCommand(action);
        } catch {
          // Ignore clipboard failures; focus stays in the textarea.
        }
      } else if (action === 'paste') {
        let pasted = false;
        try {
          pasted = document.execCommand('paste');
        } catch {
          pasted = false;
        }
        if (!pasted) {
          void this.pasteFromClipboardApi();
        }
      }
      return;
    }

    if (!editor) {
      return;
    }
    editor.commands.focus();
    if (action === 'cut' || action === 'copy') {
      try {
        document.execCommand(action);
      } catch {
        // Silent, focus remains with the editor.
      }
    } else if (action === 'paste') {
      let pasted = false;
      try {
        pasted = document.execCommand('paste');
      } catch {
        pasted = false;
      }
      if (!pasted) {
        void this.pasteFromClipboardApi();
      }
    }
  }

  private async pasteFromClipboardApi(plain = false, shortcutTarget?: HTMLElement): Promise<void> {
    const epoch = this.workspace.activeEpoch;
    const editor = this.editor;
    const mode = this.mode;
    const source = mode === 'source' ? this.sourceEditor : null;
    const state = editor?.state;
    // The browser updates its live selection before ProseMirror receives
    // selectionchange. A clipboard read can settle between those two events.
    const selection = plain && !source ? document.getSelection() : null;
    const { anchorNode, anchorOffset = 0, focusNode, focusOffset = 0 } = selection ?? {};
    const start = source?.selectionStart;
    const end = source?.selectionEnd;
    const value = source?.value;
    try {
      // Window capture runs before ProseMirror handles this keydown. It may
      // still need to adopt the DOM range that was already here at keydown.
      const shortcutRange = shortcutTarget && editor && anchorNode && focusNode &&
        shortcutTarget.contains(anchorNode) && shortcutTarget.contains(focusNode) ? {
          anchor: editor.view.posAtDOM(anchorNode, anchorOffset, 1),
          head: editor.view.posAtDOM(focusNode, focusOffset, 1),
        } : null;
      const text = await (shortcutTarget ? readPlainPaste(shortcutTarget) : navigator.clipboard.readText());
      if (!text || this.workspace.activeEpoch !== epoch || this.editor !== editor || this.mode !== mode ||
          this.close.active || this.modalHost.isOpen || document.body.inert) return;
      if (plain && document.activeElement !== (source ?? editor?.view.dom)) return;
      if (selection && (selection.anchorNode !== anchorNode || selection.anchorOffset !== anchorOffset ||
          selection.focusNode !== focusNode || selection.focusOffset !== focusOffset)) return;
      if (source) {
        if (source.value !== value || source.selectionStart !== start || source.selectionEnd !== end) return;
        source.focus({ preventScroll: true });
        if (!insertTextareaTextUndoable(source, text.replace(/\r\n?/g, '\n')).applied) {
          this.toast('无法粘贴到源码编辑区', 'error');
        }
      } else if (editor && state && !editor.isDestroyed && editor.state.doc === state.doc) {
        const current = editor.state.selection;
        const synced = shortcutRange && current.anchor === shortcutRange.anchor && current.head === shortcutRange.head;
        if (!current.eq(state.selection) && !synced) return;
        editor.view.focus();
        if (plain) {
          insertPlainText(editor, text);
          if (editor.state.doc !== state.doc) this.typewriter.scheduleCenter();
        } else if (!insertMarkdownFromClipboard(editor, text)) {
          editor.commands.insertContent(text);
        }
      }
    } catch {
      const keys = formatShortcut(plain ? 'Ctrl+Shift+V' : 'Ctrl+V');
      this.toast(shortcutTarget ? '无法读取剪贴板，请检查粘贴权限' : `无法读取剪贴板，请按 ${keys} 粘贴`, 'info');
    }
  }

  // ---------------------------------------------------------------------------
  // Link / image dialogs
  // ---------------------------------------------------------------------------

  private findActiveLink(): ActiveLinkInfo | null {
    const editor = this.editor;
    if (!editor) {
      return null;
    }
    const { state } = editor;
    const linkType = state.schema.marks.link;
    if (!linkType) {
      return null;
    }
    const { selection } = state;
    let parent: ProseMirrorNode | null = null;
    let targetIndex = -1;
    let targetPos = -1;

    // Inspect inline children of the textblock. `doc.nodeAt` returns a whole
    // text node even when the position sits inside it, so adding nodeSize to
    // such a position overshoots the document; parent offsets are exact.
    let children: Array<{
      offset: number;
      end: number;
      link: import('@tiptap/pm/model').Mark | null;
    }> = [];

    if (selection.empty) {
      parent = selection.$from.parent;
      if (!parent.isTextblock) {
        return null;
      }
      const cursorOffset = selection.$from.parentOffset;
      parent.forEach((child, offset) => {
        const link = child.marks.find(mark => mark.type === linkType) ?? null;
        children.push({ offset, end: offset + child.nodeSize, link });
      });

      // Prefer the linked inline node containing the character just before the caret.
      for (let i = children.length - 1; i >= 0; i -= 1) {
        const child = children[i];
        if (child.link && child.offset < cursorOffset && cursorOffset <= child.end) {
          targetIndex = i;
          break;
        }
      }
      // Also treat a caret immediately before the first linked character as inside the link.
      if (targetIndex < 0) {
        for (let i = 0; i < children.length; i += 1) {
          const child = children[i];
          if (child.link && cursorOffset === child.offset) {
            targetIndex = i;
            break;
          }
        }
      }
    } else {
      // For a non-empty range, follow the first inline child it actually
      // covers rather than the node before the range's end, which can belong
      // to the link immediately to the left of an adjacent selection.
      const covered: Array<{ parent: ProseMirrorNode; pos: number; index: number }> = [];
      state.doc.nodesBetween(selection.from, selection.to, (node, pos, nodeParent, index) => {
        if (covered.length) return false;
        if (node.isInline && nodeParent?.isTextblock) {
          covered.push({ parent: nodeParent, pos, index });
          return false;
        }
        return true;
      });
      if (!covered.length) {
        return null;
      }
      const target = covered[0];
      targetPos = target.pos;
      targetIndex = target.index;
      target.parent.forEach((child, offset) => {
        const link = child.marks.find(mark => mark.type === linkType) ?? null;
        children.push({ offset, end: offset + child.nodeSize, link });
      });
      parent = target.parent;
    }
    if (targetIndex < 0) {
      return null;
    }

    const targetLink = children[targetIndex].link;
    if (!targetLink) {
      return null;
    }
    let startIndex = targetIndex;
    let endIndex = targetIndex;
    while (
      startIndex > 0 &&
      children[startIndex - 1].link &&
      children[startIndex - 1].link?.eq(targetLink)
    ) {
      startIndex -= 1;
    }
    while (
      endIndex < children.length - 1 &&
      children[endIndex + 1].link &&
      children[endIndex + 1].link?.eq(targetLink)
    ) {
      endIndex += 1;
    }

    const startOffset = children[startIndex].offset;
    const endOffset = children[endIndex].end;
    const href = String(targetLink.attrs.href ?? '');
    if (!href) {
      return null;
    }
    const parentStart = selection.empty
      ? selection.$from.start()
      : state.doc.resolve(targetPos).start();
    return {
      from: parentStart + startOffset,
      to: parentStart + endOffset,
      href,
      text: parent.textBetween(startOffset, endOffset, ' ', ' '),
    };
  }

  private async openLinkModal(): Promise<void> {
    const editor = this.editor;
    if (!editor || this.mode !== 'wysiwyg') {
      return;
    }
    // Capture the target before awaiting the lazy chunk: opening the dialog may
    // otherwise let a caret/selection change retarget the link afterwards.
    const selection = editor.state.selection;
    const { from: selectionFrom, to: selectionTo, empty } = selection;
    const docAtOpen = editor.state.doc;
    const activeLink = this.findActiveLink();
    // The range that will actually be edited for an empty caret is the whole
    // active link, which may include an image the caret only sits beside. A
    // non-empty selection is always kept as the user drew it: a link mark can
    // extend past either edge of that selection, and truncating to its first
    // link would leave part of the selected content untouched (or misclassify
    // an image as plain text).
    const effectiveRange = empty && activeLink
      ? { from: activeLink.from, to: activeLink.to }
      : { from: selectionFrom, to: selectionTo };
    // Inline images are leaves: a selection may cover them as a NodeSelection,
    // an AllSelection (Ctrl/Cmd+A) or a plain TextSelection. Classify the final
    // edit range by the content it actually covers, never by the raw caret.
    const selectedInline = inspectSelectedInlineContent(docAtOpen, effectiveRange.from, effectiveRange.to);
    const coversImages = selectedInline.imagePositions.length > 0;
    const imageOnlySelection = coversImages && !selectedInline.hasOtherContent;
    const mixedImageSelection = coversImages && selectedInline.hasOtherContent;
    const firstImage = imageOnlySelection
      ? docAtOpen.nodeAt(selectedInline.imagePositions[0])
      : null;
    const imageLink = firstImage?.type.name === 'image'
      ? firstImage.marks.find(mark => mark.type.name === 'link') ?? null
      : null;
    const imageHref = imageLink ? String(imageLink.attrs.href ?? '') : '';
    const existing: ActiveLinkInfo | null = imageOnlySelection
      ? imageHref ? { from: effectiveRange.from, to: effectiveRange.to, href: imageHref, text: '' } : null
      : activeLink;
    const selectedTextContent = inspectSelectedTextContent(docAtOpen, effectiveRange.from, effectiveRange.to);
    const originalIsPureWhitespace = !selectedTextContent.hasNonTextInline &&
      !selectedTextContent.hasNonWhitespaceText;
    const selectedText = effectiveRange.from >= effectiveRange.to || imageOnlySelection
      ? ''
      : docAtOpen.textBetween(effectiveRange.from, effectiveRange.to, ' ', ' ');
    const originalText = imageOnlySelection
      ? ''
      : empty && activeLink ? activeLink.text : selectedText;
    const dialogs = await this.dialogsOrNotify();
    if (!dialogs) {
      if (this.editor === editor) {
        editor.commands.focus();
      }
      return;
    }
    // The user could have edited while the chunk was in flight; stale
    // positions must never be applied to the changed document.
    if (this.editor !== editor || this.mode !== 'wysiwyg' || editor.state.doc !== docAtOpen) {
      this.editor?.commands.focus();
      return;
    }

    const result = await dialogs.openLinkDialog(this.modalHost, {
      editing: existing !== null,
      initialText: originalText,
      initialHref: existing ? existing.href : '',
      focus: existing || !empty ? 'href' : 'text',
    });

    // The dialog resolves after an arbitrary wait. A concurrent save (for
    // example "save with images") can replace the document and move image
    // attributes, invalidating the captured selection. Abort the whole action
    // on any identity change instead of remapping positions or swallowing the
    // resulting RangeError. Cancellation is not an edit and needs no warning.
    if (!result) {
      if (this.editor && !this.editor.isDestroyed) {
        this.editor.commands.focus();
      }
      return;
    }
    if (
      this.editor !== editor ||
      editor.isDestroyed ||
      this.mode !== 'wysiwyg' ||
      editor.state.doc !== docAtOpen
    ) {
      this.toast('文档已更新，请重新选择内容后编辑链接', 'info', { hold: true });
      if (this.editor && !this.editor.isDestroyed) {
        this.editor.commands.focus();
      }
      return;
    }

    const currentEditor = editor;
    // Mark-only edits temporarily select the link's effective range, but the
    // user's caret or selection must survive. Selections are bound to the old
    // document, so rebuild the captured one on the post-mark document.
    const restoreCapturedSelection = (): void => {
      const { state } = currentEditor;
      const restored = Selection.fromJSON(state.doc, selection.toJSON());
      if (!state.selection.eq(restored)) {
        currentEditor.view.dispatch(
          state.tr.setSelection(restored).setMeta('addToHistory', false),
        );
      }
    };
    const applyLinkMark = (change: 'set' | 'unset', href?: string): void => {
      if (change === 'set') {
        const linkType = currentEditor.state.schema.marks.link;
        const nextHref = href ?? '';
        let hasActionableTarget = false;
        let hasUnlinkableContent = false;
        if (linkType) {
          currentEditor.state.doc.nodesBetween(effectiveRange.from, effectiveRange.to, (node, pos, parent) => {
            if (!node.isInline) return true;
            if (node.isText) {
              const start = Math.max(effectiveRange.from, pos);
              const end = Math.min(effectiveRange.to, pos + node.nodeSize);
              const fragment = end > start ? (node.text ?? '').slice(start - pos, end - pos) : '';
              if (/^\s*$/u.test(fragment)) return false;
              const existingLink = node.marks.find(mark => mark.type === linkType);
              if (existingLink && String(existingLink.attrs.href ?? '') === nextHref) return false;
              const blockAllowsLink = parent?.isTextblock === true && parent.type.allowsMarkType(linkType);
              const marksAllowLink = !node.marks.some(
                mark => mark.type !== linkType && mark.type.excludes(linkType),
              );
              if (blockAllowsLink && marksAllowLink) {
                hasActionableTarget = true;
              } else {
                hasUnlinkableContent = true;
              }
              return false;
            }
            if (node.type.name === 'image') {
              const existingLink = node.marks.find(mark => mark.type === linkType);
              if (!existingLink || String(existingLink.attrs.href ?? '') !== nextHref) {
                hasActionableTarget = true;
              }
              return false;
            }
            hasUnlinkableContent = true;
            return false;
          });
        }
        // Only a node that actually needs a different (or new) link justifies
        // a transaction. Already-satisfied targets and whitespace need nothing;
        // unlinkable content gets a notice.
        if (!hasActionableTarget) {
          if (hasUnlinkableContent) {
            this.toast('选区中的内容无法添加链接', 'info');
          }
          currentEditor.commands.focus();
          return;
        }
      }
      const chain = currentEditor
        .chain()
        .focus()
        .command(({ tr }) => {
          tr.setSelection(selection.empty
            ? TextSelection.create(tr.doc, effectiveRange.from, effectiveRange.to)
            : selection);
          return true;
        });
      if (change === 'set') {
        chain.setLink({ href: href ?? '' }).command(({ tr }) => {
          const linkType = tr.doc.type.schema.marks.link;
          if (!linkType) return true;
          const leafPositions: number[] = [];
          tr.doc.nodesBetween(effectiveRange.from, effectiveRange.to, (node, pos) => {
            if (
              node.isInline &&
              !node.isText &&
              node.type.name !== 'image' &&
              node.marks.some(mark => mark.type === linkType)
            ) {
              leafPositions.push(pos);
            }
            return true;
          });
          // Stock setLink marks every inline node in the range. Only text and
          // images can represent a link in both the editor DOM and Markdown;
          // strip the transient marks from formulas, notes, reference images,
          // hard breaks and other inline leaves in the same transaction.
          for (const pos of leafPositions) tr.removeNodeMark(pos, linkType);
          return true;
        });
      } else {
        chain.unsetLink();
      }
      chain.run();
      restoreCapturedSelection();
    };
    if (result.action === 'open') {
      currentEditor.commands.focus();
      if (existing) await this.openLink(existing.href);
      return;
    }
    if (result.action === 'remove') {
      if (!existing) {
        currentEditor.commands.focus();
        return;
      }
      // Restore the exact NodeSelection / AllSelection / TextSelection after
      // removing marks; an empty caret beside a linked image returns to its
      // caret after the effective range has been unlinked.
      applyLinkMark('unset');
      return;
    }

    const { text, href } = result.values;
    if (!isSafeEditorHref(href)) {
      this.toast('无法添加此链接：仅支持 http、https、mailto 或相对地址', 'error');
      currentEditor.commands.focus();
      return;
    }

    // The dialog trims its text field and substitutes the URL when it is
    // empty, so comparing `text` with the raw initial text misjudges untouched
    // selections with leading/trailing whitespace or image leaves. Prefer the
    // explicit flag; older injected dialog results fall back to the comparison.
    const textEdited = typeof result.values.textEdited === 'boolean'
      ? result.values.textEdited
      : text !== originalText;

    if (imageOnlySelection) {
      // The final range holds only images. Ignore the dialog's text field and
      // only touch link marks, never node content. For an empty caret beside
      // the active image link the effective range, not the caret, is selected.
      applyLinkMark('set', href);
      this.scheduleTableUpdate();
      return;
    }

    if (mixedImageSelection) {
      if (textEdited) {
        // Replacing a mixed text+image range would delete the images, so refuse
        // the text edit and leave the document exactly as it was.
        this.toast('选区包含图片，无法替换为链接文字', 'info');
        currentEditor.commands.focus();
        return;
      }
      // Untouched text next to images keeps the original markup and only
      // receives the link mark across the complete effective range.
      applyLinkMark('set', href);
      this.scheduleTableUpdate();
      return;
    }

    // No image is covered by the range from here on. Edits use the effective
    // range captured above, never an active link that extends beyond it.
    // Only an actual display-text change may rebuild the range. Keeping the
    // original structure when `textEdited` is false also avoids turning leaf
    // placeholders (formulas, notes, breaks) into replacement text. The one
    // legacy exception is URL backfill over a whitespace-only text selection.
    const keepMarkup = text === originalText || (!textEdited && !originalIsPureWhitespace);

    if (keepMarkup) {
      applyLinkMark('set', href);
    } else {
      if (selectedTextContent.hasNonTextInline || selectedTextContent.crossesBlockBoundary) {
        // Replacing this range would delete formulas, notes, reference images,
        // hard breaks or paragraph separators. Leave the document untouched.
        this.toast('选区包含公式、脚注、换行或跨段落内容，无法替换为链接文字', 'info');
        currentEditor.commands.focus();
        return;
      }
      const replacement: JSONContent = {
        type: 'text',
        text,
        marks: [{ type: 'link', attrs: { href } }],
      };
      currentEditor
        .chain()
        .focus()
        .insertContentAt(
          empty && !existing ? effectiveRange.from : { from: effectiveRange.from, to: effectiveRange.to },
          replacement,
        )
        .run();
    }
    this.scheduleTableUpdate();
  }

  private async openImageModal(): Promise<void> {
    const openingEditor = this.editor;
    if (!openingEditor || this.mode !== 'wysiwyg') {
      return;
    }
    const dialogs = await this.dialogsOrNotify();
    if (!dialogs) {
      if (this.editor === openingEditor) {
        openingEditor.commands.focus();
      }
      return;
    }
    if (this.editor !== openingEditor || this.mode !== 'wysiwyg') {
      this.editor?.commands.focus();
      return;
    }
    const result = await dialogs.openImageDialog(this.modalHost);
    const editor = this.editor;
    if (!editor) {
      return;
    }
    if (!result) {
      editor.commands.focus();
      return;
    }
    editor.chain().focus().setImage({ src: result.src, alt: result.alt }).run();
    this.scheduleTableUpdate();
  }

  // ---------------------------------------------------------------------------
  // Image resource manager
  // ---------------------------------------------------------------------------

  /**
   * Open the local image resource manager for the active document. The module
   * is fetched on demand (like the dialog bundle) so its React view and styles
   * never weigh down the editor entry chunk.
   */
  private async openImageManagerDialog(): Promise<void> {
    const manager = await this.loadDocumentDialog(() => import('./ui/image-manager'));
    if (!manager) return;
    const tab = this.workspace.active;
    const documentPath = tab?.path ?? null;
    try {
      await manager.openImageManager(this.modalHost, {
        documentPath,
        isCurrentDocument: () => this.workspace.active === tab && tab?.path === documentPath,
        // Always read the live document, never a snapshot taken at open time.
        getMarkdown: () => this.session.getCurrentMarkdown(),
        mode: this.mode,
        editor: this.editor,
        onToast: (message, kind) => this.toast(message, kind),
        // Handled here for both modes; the module's rich-only fallback is not
        // enough for raw Markdown editing.
        onRenameReference: (oldRelativePath, newRelativePath, options) =>
          this.renameImageReferences(oldRelativePath, newRelativePath, options),
      });
    } catch (error) {
      console.error('[Lullquill] Unable to open image resource manager', error);
      this.toast(`无法打开图片资源：${toErrorMessage(error)}`, 'error');
    }
  }

  /**
   * Rewrite references to a renamed asset in the live document. Rich mode
   * updates every matching image node in one ProseMirror transaction (the
   * normal onUpdate path handles dirty state, autosave and analysis); source
   * mode rewrites the raw Markdown through the native undoable editing
   * pipeline so the app's existing bubbling input handler does the rest.
   * `options` is forwarded on both paths so case-variant matching follows the
   * manager's preflight plan and existing-asset snapshot.
   */
  private renameImageReferences(
    oldRelativePath: string,
    newRelativePath: string,
    options?: ImageReferenceMatchOptions,
  ): number | void {
    if (this.mode === 'source') {
      const textarea = this.sourceEditor;
      const previous = textarea.value;
      const next = replaceImageReferencesInMarkdown(
        previous,
        oldRelativePath,
        newRelativePath,
        options,
      );
      if (next === previous) {
        return;
      }
      // execCommand('insertText') keeps the rewrite as one undoable step and
      // fires the single native input event. setRangeText is only an explicit
      // opt-in fallback for engines without the native path; onFallback makes
      // that loss of undo history (or a refusal) visible to the user.
      const outcome = replaceWholeTextareaUndoable(textarea, next, {
        fallback: 'setRangeText',
        onFallback: info => this.notifyImageReferenceEditFallback(info),
      });
      if (!outcome.applied) {
        // The live document was not updated. Returning without claiming
        // success lets the manager verify getMarkdown(), see the remaining old
        // references and roll the disk rename back (or give manual guidance).
        return;
      }
      return;
    }
    const editor = this.editor;
    if (!editor || editor.isDestroyed) {
      return 0;
    }
    return renameRichImageReferences(editor, oldRelativePath, newRelativePath, options);
  }

  /**
   * Surface a source-mode reference rewrite that could not use the native
   * undoable pipeline. Native success stays silent; an opted-in fallback edit
   * warns that it cannot be undone, while a refusal says the document was not
   * updated (the manager then reports the rename rollback / repair guidance).
   */
  private notifyImageReferenceEditFallback(info: TextareaEditFallbackInfo): void {
    if (info.action === 'applied-non-undoable') {
      this.toast(`引用已更新，但当前环境不支持原生撤销，无法用 ${formatShortcut('Ctrl+Z')} 撤回`, 'info');
      return;
    }
    if (info.reason === 'read-only' || info.reason === 'disabled') {
      this.toast('图片引用未更新：源码编辑区当前不可编辑', 'error');
      return;
    }
    this.toast('图片引用未更新：当前环境无法写入源码编辑区', 'error');
  }

  // ---------------------------------------------------------------------------
  // Keyboard shortcuts (capture phase)
  // ---------------------------------------------------------------------------

  private onGlobalKeyDown = (event: KeyboardEvent): void => {
    if (document.body.inert) return;
    if (event.isComposing || event.keyCode === 229) {
      return;
    }
    if (this.modalHost.isOpen || this.menuBar.isOpen) {
      return;
    }
    if (event.target instanceof Element && event.target.closest('.folder-menu')) return;
    if (this.tableTools.handleKeyDown(event)) return;
    if (event.key === 'Escape' && this.overlayOutline.matches && this.state.outlineOpen && !this.focusMode.active) {
      event.preventDefault();
      this.dismissOverlayOutline();
      return;
    }
    if (event.key === 'Escape' && this.focusMode.active && !this.findReplace.containsEventTarget(event.target)) {
      event.preventDefault();
      if (this.findReplace.isOpen) this.findReplace.close(false);
      else this.focusMode.exit();
      return;
    }

    const ctrl = event.ctrlKey || event.metaKey;
    const shift = event.shiftKey;
    const alt = event.altKey;
    const code = event.code;
    const inSource = this.mode === 'source';
    const target = event.target as HTMLElement | null;
    const inSourceTextarea = inSource && target === this.sourceEditor;

    // Alt+Shift+5: strikethrough (use physical key code; layout independent).
    if (alt && shift && !ctrl && code === 'Digit5') {
      if (inSource) {
        return;
      }
      event.preventDefault();
      this.editor?.chain().focus().toggleStrike().run();
      return;
    }

    if (!ctrl || alt) {
      return;
    }
    if (shift && code === 'KeyV' && (inSourceTextarea || (!inSource && target === this.editor?.view.dom))) {
      if (!event.repeat) void this.pasteFromClipboardApi(true, target);
      else event.preventDefault();
      return;
    }
    if (!shift && code === 'BracketLeft') {
      event.preventDefault();
      void this.navigation.back();
      return;
    }

    // Find / replace work in both rich and source modes. When focus is already
    // inside the find bar its own window-capture shield handles these chords
    // and stops propagation before this listener runs.
    if (code === 'KeyF' && !shift) {
      event.preventDefault();
      this.findReplace.open('find');
      return;
    }
    if (code === 'KeyH' && !shift) {
      event.preventDefault();
      this.findReplace.open('replace');
      return;
    }

    if (code === 'KeyF' && shift) {
      event.preventDefault();
      this.focusMode.toggle();
      return;
    }

    if (code === 'KeyP' && !shift) {
      event.preventDefault();
      if (!event.repeat) void this.runOutput('file.print');
      return;
    }

    // Tab cycling and closing work in both rich and source modes. Ctrl+T is
    // intentionally untouched: it still inserts a table in rich mode.
    if (code === 'Tab' && !alt) {
      event.preventDefault();
      this.cycleTab(shift ? -1 : 1);
      return;
    }
    if (code === 'KeyW' && !shift) {
      event.preventDefault();
      if (this.activeTabId) {
        void this.close.closeTab(this.activeTabId);
      }
      return;
    }

    // File and view shortcuts work in both modes.
    if (code === 'Slash' && !shift) {
      event.preventDefault();
      this.toggleSourceMode();
      return;
    }
    if (code === 'KeyL' && shift) {
      event.preventDefault();
      if (!this.focusMode.active) this.setOutlineOpen(!this.state.outlineOpen);
      return;
    }
    if (code === 'KeyS') {
      event.preventDefault();
      void this.saves.saveActive(shift);
      return;
    }
    if (code === 'KeyO') {
      event.preventDefault();
      if (shift) void this.quickOpen();
      else void this.openDocument();
      return;
    }
    if (code === 'KeyT' && shift) {
      event.preventDefault();
      if (!event.repeat) void this.files.reopenClosed();
      return;
    }
    if (code === 'KeyN' && !shift) {
      event.preventDefault();
      void this.newDocument();
      return;
    }
    if (code === 'KeyQ' && !shift) {
      event.preventDefault();
      void this.close.request();
      return;
    }

    // Clipboard/undo shortcuts stay native inside the source textarea.
    if (inSourceTextarea && ['KeyZ', 'KeyY', 'KeyX', 'KeyC', 'KeyV', 'KeyA'].includes(code)) {
      return;
    }
    if (inSource) {
      if (this.outlineList.contains(target) && (code === 'KeyZ' || code === 'KeyY')) {
        event.preventDefault();
        void this.handleEditAction(shift || code === 'KeyY' ? 'redo' : 'undo');
      }
      // Paragraph/format shortcuts are intentionally inert in source mode.
      return;
    }

    const editor = this.editor;
    if (!editor) {
      return;
    }

    if (shift) {
      switch (code) {
        case 'KeyQ':
          event.preventDefault();
          editor.chain().focus().toggleBlockquote().run();
          return;
        case 'KeyK': {
          event.preventDefault();
          const blockedByImage = codeBlockConversionBlockedByImage(editor);
          if (!editor.chain().focus().toggleCodeBlock().run() && blockedByImage) {
            this.toast('包含图片的段落不能转换为代码块', 'info');
          }
          return;
        }
        case 'KeyX':
          event.preventDefault();
          editor.chain().focus().toggleTaskList().run();
          return;
        case 'BracketLeft':
          event.preventDefault();
          editor.chain().focus().toggleOrderedList().run();
          return;
        case 'BracketRight':
          event.preventDefault();
          editor.chain().focus().toggleBulletList().run();
          return;
        case 'KeyI':
          event.preventDefault();
          void this.openImageModal();
          return;
        case 'KeyZ':
          event.preventDefault();
          void this.handleEditAction('redo');
          return;
        default:
          break;
      }
    }

    if (!shift) {
      switch (code) {
        case 'KeyB':
          event.preventDefault();
          editor.chain().focus().toggleBold().run();
          return;
        case 'KeyI':
          event.preventDefault();
          editor.chain().focus().toggleItalic().run();
          return;
        case 'KeyE':
          event.preventDefault();
          editor.chain().focus().toggleCode().run();
          return;
        case 'KeyK':
          event.preventDefault();
          void this.openLinkModal();
          return;
        case 'KeyT':
          event.preventDefault();
          editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
          return;
        case 'KeyZ':
          event.preventDefault();
          void this.handleEditAction('undo');
          return;
        case 'KeyY':
          event.preventDefault();
          void this.handleEditAction('redo');
          return;
        case 'Digit0':
          event.preventDefault();
          editor.chain().focus().setParagraph().run();
          return;
        case 'Digit1':
        case 'Digit2':
        case 'Digit3':
        case 'Digit4':
        case 'Digit5':
        case 'Digit6': {
          event.preventDefault();
          const level = Number(code.slice(5)) as 1 | 2 | 3 | 4 | 5 | 6;
          editor.chain().focus().toggleHeading({ level }).run();
          return;
        }
        default:
          break;
      }
    }
  };
}
