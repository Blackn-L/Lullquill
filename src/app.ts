import { Editor, type JSONContent } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import {
  desktop,
  toErrorMessage,
  type CheckedWriteResult,
  type FileStamp,
  type RecoverySnapshot,
  type WrittenFileResult,
} from './bridge';
import { createEditorExtensions, settleTrailingNode, withTrailingParagraph } from './editor/extensions';
import { insertMarkdownFromClipboard } from './editor/paste';
import { replaceWholeTextareaUndoable, type TextareaEditFallbackInfo } from './editor/source-edit';
import { ImageAssetController } from './images/image-asset-controller';
import {
  renameRichImageReferences,
  replaceImageReferencesInMarkdown,
  type ImageReferenceMatchOptions,
} from './images/image-assets';
import {
  clampSourceScrollTop,
  normalizeSourceViewRange,
  pickActiveTabAfterClose,
  type SourceViewSnapshot,
} from './lib/close-active';
import { icon, logoSvg } from './lib/icons';
import {
  classifyDiskStamp,
  conflictKey,
  expectedFingerprintForChosenTarget,
  shouldPromptDirtyConflict,
} from './lib/file-conflict';
import {
  extractSourceHeadings,
  looksLikeMarkdown,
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
  mergeRecoverySnapshots,
  type SerializedRecoveryStore,
} from './lib/recovery';
import { countTextStats, formatStats, type TextStats } from './lib/text';
import { RevisionTracker } from './lib/revision';
import {
  defaultSaveFileName,
  dirNameFromPath,
  fileNameFromPath,
  isExternalOpenableUrl,
  isSafeEditorHref,
} from './lib/url';
import { PLATFORM, formatShortcut } from './lib/platform';
import { installTabWheelScroll } from './lib/tab-wheel';
import { WELCOME_MARKDOWN } from './lib/welcome';
import { isPristineWelcomeTab } from './lib/welcome-tab';
import {
  UNTITLED_TITLE,
  addRecentFile,
  buildPersistedWorkspace,
  createTab,
  createTabId,
  isUntitledEmptyClean,
  mergeStartupTabs,
  pathsEqual,
  readRecentFiles,
  readWorkspace,
  removeRecentFile,
  removeWorkspace,
  writeRecentFiles,
  writeWorkspace,
  type PersistedWorkspace,
  type RecentFile,
  type TabEditorMode,
  type TabSelection,
  type WorkspaceTab,
} from './lib/workspace';
import { FindReplaceController } from './ui/find-bar';
import type { FolderOpenResult } from './ui/folder-menu';
import { loadDialogs } from './ui/lazy-dialogs';
import { MenuBar } from './ui/menubar';
import { ModalHost } from './ui/modal';
import { mountToaster, notify, type NoticeKind } from './ui/toaster';

type EditorMode = TabEditorMode;
type ToastKind = NoticeKind;
type DialogModule = typeof import('./ui/dialogs');
type ConflictChoice = import('./ui/dialogs').ConflictChoice;
type FolderMenuModule = typeof import('./ui/folder-menu');

interface DocumentState {
  path: string | null;
  title: string;
  baselineMarkdown: string;
  isDirty: boolean;
  mode: EditorMode;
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

interface ActiveLinkInfo {
  from: number;
  to: number;
  href: string;
  text: string;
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
}

declare global {
  interface Window {
    __lullquill?: DevApi;
  }
}

const OUTLINE_STORAGE_KEY = 'lullquill.outline.open';
/** Derived statistics may lag a pause in typing; the dirty dot never waits for them. */
const RICH_ANALYSIS_DEBOUNCE_MS = 120;
const SOURCE_ANALYSIS_DEBOUNCE_MS = 140;
/** Autosave cadence: trailing idle delay plus a hard max wait for continuous typing. */
const AUTOSAVE_DEBOUNCE_MS = DEFAULT_AUTOSAVE_TRAILING_MS;
const AUTOSAVE_MAX_INTERVAL_MS = DEFAULT_AUTOSAVE_MAX_INTERVAL_MS;
/** Cursor/scroll metadata is cheap but still coalesced. */
const WORKSPACE_PERSIST_DEBOUNCE_MS = 180;
/** Lightweight poll for changes made by other programs to the active saved file. */
const EXTERNAL_CHECK_INTERVAL_MS = 3000;

interface PendingForcedWrite {
  /** Exact file the user chose to overwrite/recreate (may differ from tab.path during Save As). */
  path: string;
  /** Disk state shown in the confirmation the user explicitly answered. */
  stamp: FileStamp;
  mode: 'overwrite' | 'recreate';
}

interface SaveCapture {
  tab: WorkspaceTab;
  tabId: string;
  generation: number;
  wasActive: boolean;
  mode: EditorMode;
  markdown: string;
  /** Immutable rich doc snapshot when captured from a live WYSIWYG editor. */
  richDoc: ProseMirrorNode | null;
  /** Raw source text when captured from the source textarea. */
  sourceRaw: string | null;
  capturedRevision: number;
  savedTitle: string;
}

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/**
 * The native extractor is a fast CommonMark/GFM event scan. TipTap's Markdown
 * parser exposes a few rich-only edge cases with different visible text:
 * raw HTML/comments, `<br>` hard breaks, autolinks and list items that contain
 * only a task marker. For those rare sources, ask the real rich parser for the
 * visible plain text so both modes always report the same counts.
 */
function needsRichSourceStats(source: string): boolean {
  if (source.includes('<')) {
    return true;
  }
  return /(?:^|\r?\n)[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[[ xX]\][ \t]*(?=\r?(?:\r?\n|$))/.test(source);
}

export class LullquillApp {
  private readonly modalHost: ModalHost;
  private readonly menuBar: MenuBar;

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
  private outlineCloseCleanup: (() => void) | null = null;
  private readonly titlebarDoc: HTMLElement;
  private readonly docTitle: HTMLElement;
  private readonly dirtyDot: HTMLElement;
  private readonly outlineToggle: HTMLButtonElement;
  /** Custom caption buttons exist only in the Windows borderless shell. */
  private readonly winMin?: HTMLButtonElement;
  private readonly winMax?: HTMLButtonElement;
  private readonly winClose?: HTMLButtonElement;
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
  private readonly tableToolbar: HTMLElement;
  /** Floating find/replace bar; its keyboard shield is installed at import time. */
  private readonly findReplace: FindReplaceController;
  /** Local image asset paste/drop pipeline bound to the live document. */
  private readonly imageAssets: ImageAssetController;

  private editor: Editor | null = null;
  private state: DocumentState = {
    path: null,
    title: '未命名',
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
  private sourceText = '';
  /** Raw source snapshot accepted as the saved baseline (used for instant undo checks). */
  private sourceBaselineRaw: string | null = null;
  private readonly revisions = new RevisionTracker();
  private analysisTimer: number | null = null;
  private analysisGeneration = 0;
  private headings: OutlineHeading[] = [];
  private sourceHeadings: SourceHeading[] = [];
  private outlineSignature = '';
  private activeOutlineIndex = -1;
  private cursorHeadingPos: number | null = null;
  private outlineLockUntil = 0;
  private closeRequestActive = false;
  private toolbarRaf = 0;
  private unlisteners: Array<() => void> = [];
  private disposers: Array<() => void> = [];

  // Workspace state: one mounted TipTap editor, many lightweight tab snapshots.
  private tabs: WorkspaceTab[] = [];
  private activeTabIdBacking: string | null = null;
  /** Monotonic count of actual active-tab changes; catches A -> B -> A ABA races. */
  private activeTabEpoch = 0;
  private get activeTabId(): string | null {
    return this.activeTabIdBacking;
  }
  private set activeTabId(next: string | null) {
    if (this.activeTabIdBacking === next) {
      return;
    }
    this.activeTabIdBacking = next;
    this.activeTabEpoch += 1;
  }
  private recentFiles: RecentFile[] = readRecentFiles();
  private readonly recoveryStore: SerializedRecoveryStore;
  private savedWorkspaceAtStart: PersistedWorkspace | null = null;
  private workspaceReady = false;
  /**
   * The auto-created placeholder of a genuinely fresh launch while it is still
   * pristine. Browser preview fills it with the welcome document immediately;
   * desktop starts with a blank placeholder and only fills it after startup has
   * ruled out a saved workspace and a startup file. Only this tab may be turned
   * into an ordinary blank tab by Ctrl+N / "+" (see newDocument).
   */
  private freshWelcomePlaceholder: WorkspaceTab | null = null;
  /**
   * True for a desktop launch with no saved workspace until get_startup_file has
   * answered. Any earlier user edit or Ctrl+N abandons the welcome copy.
   */
  private welcomeDecisionPending = false;
  private workspacePersistTimer: number | null = null;
  private readonly autosaveScheduler = new AutosaveScheduler({
    trailingMs: AUTOSAVE_DEBOUNCE_MS,
    maxIntervalMs: AUTOSAVE_MAX_INTERVAL_MS,
  });
  private readonly saveOps = new Map<string, Promise<boolean>>();
  private readonly closingTabIds = new Set<string>();
  private externalMonitorTimer: number | null = null;
  private readonly externalCheckInFlight = new Set<string>();
  private conflictPromptActive = false;
  private recoveryPromptActive = false;
  private closeCommitted = false;
  private readonly closeSettleWaiters: Array<() => void> = [];
  private folderOpenSeq = 0;
  /** Original source view for the active close; refreshed from live input if it changes. */
  private closingSourceView: SourceViewSnapshot | null = null;

  constructor(private readonly root: HTMLElement) {
    this.savedWorkspaceAtStart = readWorkspace();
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
    this.tableToolbar = this.must('#table-toolbar');

    // Find/replace reads the live editor, mode and source textarea through
    // getters so it survives editor remounts, tab switches and mode switches.
    this.findReplace = new FindReplaceController({
      mount: document.body,
      getEditor: () => this.editor,
      getMode: () => this.mode,
      getSourceTextarea: () => this.sourceEditor,
      onToast: message => this.toast(message, 'info'),
    });
    // Image paste/drop saves next to the active document's path and inserts
    // through the real editor (WYSIWYG) or textarea input pipeline (source).
    this.imageAssets = new ImageAssetController({
      getDocumentPath: () => this.activeTab()?.path ?? null,
      getDocumentId: () => this.activeTabId,
      // modalHost is assigned later in the constructor; these callbacks are
      // only consulted from paste/drop/import work that cannot run before then.
      isInteractionBlocked: () => this.modalHost.isOpen || this.closeRequestActive,
      getMode: () => this.mode,
      getEditor: () => this.editor,
      getSourceTextarea: () => this.sourceEditor,
      onToast: (message, kind) => this.toast(message, kind),
      dropTarget: this.editorPane,
    });
    this.disposers.push(() => {
      this.findReplace.dispose();
      this.imageAssets.dispose();
      this.tabLayoutObserver?.disconnect();
      this.tabLayoutObserver = null;
      this.cancelOutlineClose();
    });

    this.modalHost = new ModalHost(this.must('#modal-root'));
    this.menuBar = new MenuBar({
      container: this.must('#menubar'),
      getItemState: item => this.getMenuItemState(item.id ?? '', Boolean(item.richOnly), Boolean(item.checkable)),
      onAction: id => {
        void this.handleMenuAction(id);
      },
    });

    // The toaster facade is synchronous; its Sonner/React view hydrates lazily
    // after first paint. The Radix theme menu is fetched right after mount.
    mountToaster(this.must('#toaster-root'));

    this.bindEvents();
    this.restoreOutlinePreference();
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
      if (this.savedWorkspaceAtStart === null) {
        this.freshWelcomePlaceholder = placeholder;
        this.welcomeDecisionPending = true;
      }
    } else {
      this.hydratePreviewWorkspace(this.savedWorkspaceAtStart);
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
          this.toast('同目录文档菜单加载失败，请重新打开应用。', 'error');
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

  private readonly openFolderEntry = (path: string): FolderOpenResult => {
    const requestId = (this.folderOpenSeq += 1);
    const originActiveTabId = this.activeTabId;
    const originEpoch = this.activeTabEpoch;
    const alreadyOpen = this.findTabByPath(path) !== null;
    // A newer folder pick, or the user moving to another tab/document while a
    // slow read is pending, supersedes this pick; its late read must not steal
    // focus back or replace what the user chose afterwards. The epoch makes a
    // departure permanent for this pick even if the user later returns to the
    // original tab id (alpha -> epsilon -> alpha must not revive eta).
    const isStillCurrent = (): boolean =>
      requestId === this.folderOpenSeq &&
      this.activeTabEpoch === originEpoch &&
      this.activeTabId === originActiveTabId;
    const completion = this.openPathInTab(path, { shouldCommit: isStillCurrent });
    // An already-open row switches and mounts synchronously before the first
    // await inside openPathInTab; a closed row stays pending on the disk read.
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
    const documentPath = this.activeTab()?.path ?? null;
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

  <div class="workspace">
    <aside class="outline" id="outline" aria-label="大纲" aria-hidden="true" inert>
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

    <main class="editor-pane" id="editor-pane" role="tabpanel">
      <div class="editor-column">
        <div class="editor-surface" id="editor-mount"></div>
        <textarea class="source-editor" id="source-editor" aria-label="Markdown 源码" spellcheck="false" autocomplete="off" autocapitalize="off" wrap="soft" placeholder="开始写作，或直接粘贴 Markdown…" hidden></textarea>
      </div>
    </main>
  </div>

  <footer class="statusbar" role="contentinfo">
    <div class="statusbar__left">
      <span class="save-state" id="save-state" data-state="saved" role="status" aria-live="polite">
        <span class="save-state__dot" aria-hidden="true"></span><span id="save-state-text">已保存</span>
      </span>
      <span class="statusbar__sep" aria-hidden="true"></span>
      <span class="word-stats" id="word-stats">字数 0 · 字符 0</span>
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

  <div class="table-toolbar" id="table-toolbar" role="toolbar" aria-label="表格工具" hidden>
    <button type="button" class="table-tool" data-table-action="addRowAfter" title="在下方插入一行">${icon('rowAdd', 15)}<span>加行</span></button>
    <button type="button" class="table-tool" data-table-action="addColumnAfter" title="在右侧插入一列">${icon('columnAdd', 15)}<span>加列</span></button>
    <span class="table-toolbar__sep" aria-hidden="true"></span>
    <button type="button" class="table-tool" data-table-action="deleteRow" title="删除当前行">${icon('rowDelete', 15)}<span>删行</span></button>
    <button type="button" class="table-tool" data-table-action="deleteColumn" title="删除当前列">${icon('columnDelete', 15)}<span>删列</span></button>
    <span class="table-toolbar__sep" aria-hidden="true"></span>
    <button type="button" class="table-tool table-tool--danger" data-table-action="deleteTable" title="删除整个表格">${icon('trash', 15)}<span>删除表格</span></button>
  </div>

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
        void this.requestClose();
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
    await this.restoreDesktopWorkspace();
  }

  private async safeFileStamp(path: string): Promise<FileStamp | null> {
    if (!desktop.isTauri) {
      return null;
    }
    try {
      return await desktop.fileStamp(path);
    } catch (error) {
      console.warn('[Lullquill] Unable to stamp file', error);
      return null;
    }
  }

  /**
   * Desktop startup: re-read clean tabs from disk, keep only meaningful empty
   * untitled tabs, focus the startup file, then offer recovery drafts one by
   * one. The placeholder welcome tab is reused for the first recovered draft.
   */
  private async restoreDesktopWorkspace(): Promise<void> {
    const saved = this.savedWorkspaceAtStart;
    this.savedWorkspaceAtStart = null;
    let snapshots: RecoverySnapshot[] = [];
    try {
      snapshots = await this.recoveryStore.list();
    } catch (error) {
      console.warn('[Lullquill] Unable to list recovery snapshots', error);
    }
    const recoveryIds = new Set(snapshots.map(snapshot => snapshot.id));
    const restored: WorkspaceTab[] = [];

    if (saved) {
      for (const meta of saved.tabs) {
        if (meta.path) {
          try {
            const file = await desktop.readMarkdownFile(meta.path);
            const path = file.path || meta.path;
            const title = file.name || fileNameFromPath(path) || meta.title || UNTITLED_TITLE;
            const normalized = normalizeMarkdown(file.content);
            const stamp = await this.safeFileStamp(path);
            restored.push(
              createTab({
                id: meta.id,
                path,
                title,
                baselineMarkdown: normalized,
                draftMarkdown: normalized,
                isDirty: false,
                diskFingerprint: stamp && stamp.exists ? stamp.fingerprint : null,
                diskModifiedMs: stamp && stamp.exists ? stamp.modifiedMs : null,
                selection: meta.selection ?? null,
                scrollTop: meta.scrollTop ?? 0,
              }),
            );
          } catch {
            // Clean missing files are skipped; a matching recovery snapshot is
            // still offered below as an untitled recovered draft.
          }
          continue;
        }
        if (recoveryIds.has(meta.id)) {
          // Its content lives in the recovery store; do not mount an empty
          // placeholder that would compete with the restored draft.
          continue;
        }
        // Untitled clean tabs carry no content. Keep only the active one (or
        // the sole tab); inactive empty scratch tabs are not worth restoring.
        if (meta.id === saved.activeTabId || saved.tabs.length === 1) {
          restored.push(
            createTab({
              id: meta.id,
              path: null,
              title: meta.title || UNTITLED_TITLE,
              baselineMarkdown: '',
              draftMarkdown: '',
              isDirty: false,
              selection: meta.selection ?? null,
              scrollTop: meta.scrollTop ?? 0,
            }),
          );
        }
      }
    }

    const snapshotsForProcessing = await this.reconcileStartupRestore(restored, saved, snapshots);

    // Only a confirmed "no startup file" on a genuinely fresh launch may turn
    // the still-pristine blank placeholder into the welcome document. A failed
    // check, an opened startup file, a saved workspace, or any user edit keeps
    // the placeholder as it is: the welcome copy is never flashed and then
    // cleared, and it never overwrites live input.
    let startupCheck: 'none' | 'file' | 'failed' = 'failed';
    try {
      const startupFile = await desktop.getStartupFile();
      if (startupFile) {
        startupCheck = 'file';
        await this.openStartupFile(startupFile);
      } else {
        startupCheck = 'none';
      }
    } catch (error) {
      this.toast(`读取启动文件失败：${toErrorMessage(error)}`, 'error');
    }
    if (startupCheck === 'none' && this.welcomeDecisionPending) {
      this.showDeferredWelcome();
    }
    this.welcomeDecisionPending = false;

    await this.processPendingRecoveries(snapshotsForProcessing);
    this.startExternalMonitor();
  }

  /**
   * Data-safe merge of the asynchronously restored session with whatever the
   * user did while list/read/stamp were in flight: typed in the welcome tab,
   * created tabs, opened files or closed tabs. Live dirty tabs are captured
   * and enqueued to the recovery store before any restored tab replaces the
   * mounted editor; the recovery list is then refreshed so those snapshots are
   * never orphaned from this launch's prompts. Returns the snapshot list to
   * process (live tabs are already mounted and must not prompt over themselves).
   */
  private async reconcileStartupRestore(
    restored: WorkspaceTab[],
    saved: PersistedWorkspace | null,
    initialSnapshots: RecoverySnapshot[],
  ): Promise<RecoverySnapshot[]> {
    const preferredRestoredId =
      saved?.activeTabId && restored.some(tab => tab.id === saved.activeTabId)
        ? saved.activeTabId
        : restored[0]?.id ?? null;
    const liveBefore = this.tabs.slice();
    const mountedActiveId = this.activeTabId;
    const merge = mergeStartupTabs(restored, liveBefore, mountedActiveId, preferredRestoredId);
    if (merge.promotedPlaceholder) {
      merge.promotedPlaceholder.ephemeral = false;
      this.abandonFreshWelcome(merge.promotedPlaceholder);
    }
    const liveKeep = merge.liveTabs;
    const liveKeepIds = new Set(liveKeep.map(tab => tab.id));
    const recoveryWork: Promise<void>[] = [];

    const mountedActive = this.activeTab();
    if (mountedActive && liveKeepIds.has(mountedActive.id)) {
      const capture = this.flushActiveTabBeforeDetach();
      if (capture) {
        recoveryWork.push(capture);
      }
    }
    for (const tab of liveKeep) {
      if (tab.id === mountedActiveId) {
        continue;
      }
      this.cancelPendingAutosave(tab.id);
      if (tab.isDirty || tab.forceDirty) {
        recoveryWork.push(this.enqueueRecoverySnapshot(tab));
      } else {
        recoveryWork.push(this.deleteRecoverySnapshot(tab.id));
      }
    }
    if (recoveryWork.length > 0) {
      await Promise.all(recoveryWork.map(work => work.catch(() => undefined)));
    }

    // Build the fallback list before re-listing, then prefer the store's
    // authoritative (FIFO-awaited) view so snapshots created/deleted during
    // startup are reflected. Live tabs are already mounted; never prompt to
    // restore/discard them over themselves.
    const liveSnapshots: RecoverySnapshot[] = liveKeep
      .filter(tab => tab.isDirty || tab.forceDirty)
      .map(tab => ({
        id: tab.id,
        path: tab.path,
        title: tab.title,
        content: tab.draftMarkdown,
        updatedAt: Date.now(),
      }));
    let snapshotsForProcessing: RecoverySnapshot[];
    try {
      const refreshed = await this.recoveryStore.list();
      snapshotsForProcessing = refreshed.filter(snapshot => !liveKeepIds.has(snapshot.id));
    } catch (error) {
      console.warn('[Lullquill] Unable to refresh recovery snapshots after startup merge', error);
      snapshotsForProcessing = mergeRecoverySnapshots(initialSnapshots, liveSnapshots).filter(
        snapshot => !liveKeepIds.has(snapshot.id),
      );
    }

    const nextActive = merge.activeTabId
      ? merge.tabs.find(tab => tab.id === merge.activeTabId) ?? null
      : null;
    const keepMounted =
      nextActive !== null && nextActive.id === mountedActiveId && liveKeepIds.has(nextActive.id);
    this.tabs = merge.tabs;
    this.activeTabId = nextActive?.id ?? null;
    if (nextActive) {
      if (keepMounted) {
        // The user's live document is already in the single editor; just add
        // restored tabs around it without remounting or losing undo/draft state.
        this.renderTitle();
        this.renderStatus();
      } else {
        this.mountTab(nextActive, { restoreUi: true });
      }
    }
    this.renderTabs();
    this.workspaceReady = true;
    this.persistWorkspaceNow();
    return snapshotsForProcessing;
  }

  private async openStartupFile(path: string): Promise<void> {
    await this.openPathInTab(path, { reusePlaceholder: true });
  }

  /** Browser preview: metadata restores synchronously; dirty bodies come from the fallback store. */
  private hydratePreviewWorkspace(saved: PersistedWorkspace | null): void {
    const snapshots = listBrowserRecoveriesSync();
    const recoveryIds = new Set(snapshots.map(snapshot => snapshot.id));
    const restored: WorkspaceTab[] = [];

    if (saved) {
      for (const meta of saved.tabs) {
        if (meta.path === null) {
          if (recoveryIds.has(meta.id)) {
            continue;
          }
          if (meta.id === saved.activeTabId || saved.tabs.length === 1) {
            restored.push(
              createTab({
                id: meta.id,
                path: null,
                title: meta.title || UNTITLED_TITLE,
                baselineMarkdown: '',
                draftMarkdown: '',
                isDirty: false,
                selection: meta.selection ?? null,
                scrollTop: meta.scrollTop ?? 0,
              }),
            );
          }
        }
        // Clean native paths cannot be re-read in browser preview. Dirty saved
        // paths are offered through the fallback recovery store as untitled drafts.
      }
    }

    if (restored.length > 0) {
      this.tabs = restored;
      const preferred =
        saved?.activeTabId && restored.some(tab => tab.id === saved.activeTabId)
          ? saved.activeTabId
          : restored[0].id;
      this.activeTabId = preferred;
      const active = restored.find(tab => tab.id === preferred);
      if (active) {
        this.mountTab(active, { restoreUi: true });
      }
      this.renderTabs();
      this.workspaceReady = true;
      this.persistWorkspaceNow();
    } else {
      const placeholder = this.createWelcomePlaceholder();
      this.freshWelcomePlaceholder = placeholder;
      this.workspaceReady = true;
      this.persistWorkspaceNow();
    }
    this.savedWorkspaceAtStart = null;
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
    this.tabs = [tab];
    this.activeTabId = tab.id;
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
    const currentDraft = this.getCurrentMarkdown();
    if (!isPristineWelcomeTab(tab, currentDraft) || this.state.isDirty) {
      this.freshWelcomePlaceholder = null;
      return;
    }
    if (this.mode !== 'wysiwyg' || this.tabs.length !== 1 || this.activeTabId !== tab.id) {
      tab.ephemeral = false;
      this.freshWelcomePlaceholder = null;
      this.persistWorkspaceNow();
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
    this.persistWorkspaceNow();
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
    this.activeTabId = tab.id;
    this.mountTab(tab, { restoreUi: false });
    this.renderTabs();
    this.persistWorkspaceNow();
  }

  private recoveredMissingTitle(title: string): string {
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
    const draft = normalizeMarkdown(snapshot.content);
    const forceDirty = draft === options.baseline;
    let tab = this.tabs.find(candidate => candidate.id === snapshot.id) ?? null;

    if (!tab && this.tabs.length === 1 && this.tabs[0].ephemeral && this.activeTabId === this.tabs[0].id) {
      const placeholder = this.tabs[0];
      const placeholderId = placeholder.id;
      this.forgetAutosave(placeholderId);
      this.abandonFreshWelcome(placeholder);
      placeholder.id = snapshot.id;
      placeholder.ephemeral = false;
      if (this.activeTabId === placeholderId) {
        this.activeTabId = snapshot.id;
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
      this.tabs.push(tab);
    }

    this.activeTabId = tab.id;
    this.mountTab(tab, { restoreUi: false });
    this.renderTabs();
    this.persistWorkspaceNow();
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
              const file = await desktop.readMarkdownFile(targetPath);
              targetPath = file.path || targetPath;
              const onDisk = normalizeMarkdown(file.content);
              if (onDisk === normalizeMarkdown(snapshot.content)) {
                // The draft already reached disk; this snapshot is stale.
                await this.deleteRecoverySnapshot(snapshot.id);
                continue;
              }
              baseline = onDisk;
              title = snapshot.title || fileNameFromPath(targetPath) || UNTITLED_TITLE;
              const stamp = await this.safeFileStamp(targetPath);
              if (stamp && stamp.exists) {
                diskFingerprint = stamp.fingerprint;
                diskModifiedMs = stamp.modifiedMs;
              }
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
          title = this.recoveredMissingTitle(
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
          if (this.closeRequestActive) {
            // System close force-cancels the pending dialog. Let that close
            // attempt either commit or be cancelled by the user before showing
            // another recovery prompt.
            await new Promise<void>(resolve => this.closeSettleWaiters.push(resolve));
          }
          if (this.closeCommitted || this.closeRequestActive) {
            return;
          }
          // The close attempt was aborted (or nothing was closed): this
          // snapshot stays for a later launch and the remaining drafts continue.
          continue;
        }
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
      void this.checkActiveExternalChange();
    });
    this.externalMonitorTimer = window.setInterval(() => {
      void this.checkActiveExternalChange();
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
    this.on(window, 'keydown', this.onGlobalKeyDown, true);
    this.on(window, 'resize', () => {
      this.scheduleToolbarUpdate();
      this.layoutTabClosers();
      this.revealActiveTab();
    });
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
    if (PLATFORM === 'windows') {
      this.on(this.titlebar, 'mousedown', event => {
        if (event.button !== 0 || event.defaultPrevented) {
          return;
        }
        const target = event.target as Element | null;
        if (target?.closest('button, a, input, textarea, nav, [role="menu"]')) {
          return;
        }
        if (desktop.isTauri) {
          desktop.startDrag().catch(() => {
            // Dragging is best-effort; never surface an unhandled rejection.
          });
        }
      });
      this.on(this.titlebar, 'dblclick', event => {
        const target = event.target as Element | null;
        if (target?.closest('button, a, input, textarea, nav, [role="menu"]')) {
          return;
        }
        void this.toggleMaximize();
      });
    }

    this.on(this.outlineToggle, 'click', () => this.setOutlineOpen(!this.state.outlineOpen, true));
    this.on(this.outlineClose, 'click', () => this.setOutlineOpen(false, true));
    if (this.winMin) {
      this.on(this.winMin, 'click', () => void this.minimizeWindow());
    }
    if (this.winMax) {
      this.on(this.winMax, 'click', () => void this.toggleMaximize());
    }
    if (this.winClose) {
      this.on(this.winClose, 'click', () => void this.requestClose());
    }
    this.on(this.sourceToggle, 'click', () => this.toggleSourceMode());

    this.on(this.editorPane, 'scroll', () => this.onPaneScroll(), { passive: true });
    this.on(this.editorMount, 'click', event => this.onEditorClick(event));
    this.on(this.tableToolbar, 'mousedown', event => {
      // Keep the ProseMirror selection alive while pressing a table command.
      event.preventDefault();
    });
    this.on(this.tableToolbar, 'click', event => this.onTableToolbarClick(event));

    this.on(this.sourceEditor, 'input', () => this.handleSourceInput());
    this.on(this.sourceEditor, 'keydown', event => this.onSourceKeyDown(event));
    this.on(this.sourceEditor, 'keyup', () => {
      this.updateOutlineActiveByCaret();
      this.recordSourceSelection();
    });
    this.on(this.sourceEditor, 'click', () => {
      this.updateOutlineActiveByCaret();
      this.recordSourceSelection();
    });
    this.on(this.sourceEditor, 'select', () => this.recordSourceSelection());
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
      getMarkdown: () => app.getCurrentMarkdown(),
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
    };
  }

  private workspaceStateSnapshot(): WorkspaceStateSnapshot {
    return {
      ready: this.workspaceReady,
      activeTabId: this.activeTabId,
      tabs: this.tabs.map(tab => {
        const isActive = tab.id === this.activeTabId;
        // The live editor keeps canonical Markdown lazy (no serialization on
        // keystrokes); the dev inspection snapshot materializes the active
        // draft on demand so it always reflects the current content.
        const draftMarkdown = isActive ? this.getCurrentMarkdown() : tab.draftMarkdown;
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
      recentFiles: this.recentFiles.map(file => ({ ...file })),
      savingTabIds: Array.from(this.saveOps.keys()),
    };
  }

  // ---------------------------------------------------------------------------
  // Document lifecycle
  // ---------------------------------------------------------------------------

  private mountEditor(markdown: string, baseDir: string | null): void {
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
          this.handleEditorUpdate(updated);
        }
      },
      onSelectionUpdate: ({ editor: updated }) => {
        if (this.editor === updated && this.mode === 'wysiwyg') {
          this.updateOutlineActiveByCursor();
          this.scheduleToolbarUpdate();
          this.recordRichSelection();
          this.scheduleWorkspacePersist();
        }
      },
    });
    // StarterKit's trailing paragraph is appended lazily by the next
    // transaction. Insert it now, before the caller records the clean baseline
    // and before this.editor points at the new instance, so an untouched load
    // followed by focus/click/selection stays clean.
    settleTrailingNode(editor);
    this.editor = editor;
  }

  private activeTab(): WorkspaceTab | null {
    return this.activeTabId ? this.tabs.find(tab => tab.id === this.activeTabId) ?? null : null;
  }

  private findTab(tabId: string | null | undefined): WorkspaceTab | null {
    return tabId ? this.tabs.find(tab => tab.id === tabId) ?? null : null;
  }

  private findTabByPath(path: string): WorkspaceTab | null {
    return this.tabs.find(tab => tab.path !== null && pathsEqual(tab.path, path)) ?? null;
  }

  /**
   * Mount one tab's canonical draft into the single TipTap editor. A dirty
   * tab's revision tracker is keyed to its saved baseline (disk/empty), never
   * to the draft, so restored recovery drafts stay dirty until saved.
   */
  private mountTab(tab: WorkspaceTab, options: { restoreUi: boolean; focus?: 'editor' | 'tab' }): void {
    this.cancelPendingAnalysis();
    this.menuBar.close(false);
    this.mode = 'wysiwyg';
    this.sourceText = '';
    this.sourceBaselineRaw = null;
    this.applyModeUi();

    const normalizedDraft = normalizeMarkdown(tab.draftMarkdown);
    const baseDir = tab.path ? dirNameFromPath(tab.path) || null : null;
    this.mountEditor(normalizedDraft, baseDir);

    this.state.tabId = tab.id;
    this.state.path = tab.path;
    this.state.title = tab.title || UNTITLED_TITLE;
    this.state.revision = 0;
    this.state.savedRevision = 0;
    this.state.diskFingerprint = tab.diskFingerprint;
    this.state.diskModifiedMs = tab.diskModifiedMs;

    if (tab.isDirty || tab.forceDirty) {
      const normalizedBaseline = normalizeMarkdown(tab.baselineMarkdown);
      tab.baselineMarkdown = normalizedBaseline;
      this.state.baselineMarkdown = normalizedBaseline;
      const baselineDoc = this.docFromMarkdown(normalizedBaseline);
      if (baselineDoc) {
        this.revisions.markSaved(baselineDoc);
      }
      tab.isDirty = true;
      tab.draftMarkdown = this.getRichMarkdown();
    } else {
      // Existing clean loads canonicalize the baseline from what the rich
      // parser produced; preserve that exactly for round-trip stability.
      const canonical = this.getRichMarkdown();
      tab.baselineMarkdown = canonical;
      tab.draftMarkdown = canonical;
      this.state.baselineMarkdown = canonical;
      if (this.editor) {
        this.revisions.markSaved(this.editor.state.doc);
      }
      tab.isDirty = false;
    }

    this.sourceEditor.value = '';
    this.editorPane.scrollTop = 0;
    this.syncFromEditor();
    // Arrow-key tab navigation keeps focus in the tab strip; mouse clicks,
    // Ctrl+Tab and new/open flows still land focus in the editor.
    if ((options.focus ?? 'editor') === 'editor') {
      this.focusEditor();
    }
    if (options.restoreUi) {
      this.restoreTabSelection(tab);
      this.editorPane.scrollTop = Number.isFinite(tab.scrollTop) ? Math.max(0, tab.scrollTop) : 0;
    }
    this.syncActiveTabItem();
  }

  private restoreTabSelection(tab: WorkspaceTab): void {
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

  private recordRichSelection(): void {
    const tab = this.activeTab();
    const editor = this.editor;
    if (!tab || !editor || this.mode !== 'wysiwyg' || !this.tabs.includes(tab)) {
      return;
    }
    tab.selection = {
      from: editor.state.selection.from,
      to: editor.state.selection.to,
      mode: 'wysiwyg',
    };
  }

  private recordSourceSelection(): void {
    const tab = this.activeTab();
    if (!tab || this.mode !== 'source') {
      return;
    }
    tab.selection = {
      from: this.sourceEditor.selectionStart,
      to: this.sourceEditor.selectionEnd,
      mode: 'source',
    };
    this.scheduleWorkspacePersist();
  }

  private recordActiveUi(): void {
    const tab = this.activeTab();
    if (!tab) {
      return;
    }
    if (this.mode === 'source') {
      tab.selection = {
        from: this.sourceEditor.selectionStart,
        to: this.sourceEditor.selectionEnd,
        mode: 'source',
      };
      tab.scrollTop = this.sourceEditor.scrollTop;
    } else if (this.editor) {
      tab.selection = {
        from: this.editor.state.selection.from,
        to: this.editor.state.selection.to,
        mode: 'wysiwyg',
      };
      tab.scrollTop = this.editorPane.scrollTop;
    }
  }

  private get mode(): EditorMode {
    return this.state.mode;
  }

  private set mode(next: EditorMode) {
    this.state.mode = next;
  }

  private getRichMarkdown(): string {
    if (!this.editor) {
      return '';
    }
    return normalizeMarkdown(this.editor.getMarkdown());
  }

  private getCurrentMarkdown(): string {
    if (this.mode === 'source') {
      return normalizeMarkdown(this.sourceText);
    }
    return this.getRichMarkdown();
  }

  private plainTextOf(doc: ProseMirrorNode): string {
    return doc.textBetween(0, doc.content.size, '\n', ' ');
  }

  private editorPlainText(): string {
    if (!this.editor) {
      return '';
    }
    return this.plainTextOf(this.editor.state.doc);
  }

  private sourcePlainText(source: string): string {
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
  private handleEditorUpdate(editor: Editor): void {
    this.state.revision += 1;
    const tab = this.activeTab();
    const dirty = this.revisions.isDirty(editor.state.doc) || Boolean(tab?.forceDirty);
    this.applyActiveDirty(dirty);
    if (dirty && tab) {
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
    const plain = this.plainTextOf(doc);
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
    const tab = this.activeTab();
    const dirty = this.revisions.isDirty(editor.state.doc) || Boolean(tab?.forceDirty);
    this.applyActiveDirty(dirty);
    if (tab) {
      tab.isDirty = dirty;
      tab.draftMarkdown = this.getRichMarkdown();
    }
    if (dirty && tab) {
      this.scheduleAutosave(tab.id);
    }
    this.state.stats = countTextStats(this.editorPlainText());
    this.headings = this.extractHeadings(editor.state.doc);
    this.refreshOutline();
    this.updateOutlineActiveByCursor();
    this.renderTitle();
    this.renderStatus();
    this.scheduleToolbarUpdate();
    // Document loads, reloads and mode switches remount or re-show the active
    // surface; refresh an open find bar against whatever is live now.
    this.findReplace.handleModeChange();
  }

  private extractHeadings(doc: ProseMirrorNode | null = this.editor?.state.doc ?? null): OutlineHeading[] {
    const headings: OutlineHeading[] = [];
    if (!doc) {
      return headings;
    }
    doc.descendants((node, pos) => {
      if (node.type.name === 'heading') {
        headings.push({
          level: Number(node.attrs.level) || 1,
          text: node.textContent.trim() || '无标题',
          pos,
        });
        return false;
      }
      return true;
    });
    return headings;
  }

  // ---------------------------------------------------------------------------
  // Save / open / new / close
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // Workspace session / tabs / recent files
  // ---------------------------------------------------------------------------

  /**
   * Persist the tiny session manifest. Bodies are never written to
   * localStorage here; dirty content belongs to the recovery store.
   */
  private persistWorkspaceNow(): void {
    if (!this.workspaceReady) {
      return;
    }
    if (this.workspacePersistTimer !== null) {
      window.clearTimeout(this.workspacePersistTimer);
      this.workspacePersistTimer = null;
    }
    const active = this.activeTab();
    if (active) {
      this.recordActiveUi();
    }
    if (
      this.tabs.length === 1 &&
      this.tabs[0].ephemeral &&
      !this.tabs[0].isDirty &&
      !this.tabs[0].forceDirty
    ) {
      // An untouched welcome placeholder is recreated afresh on next launch.
      removeWorkspace();
      return;
    }
    const manifest = buildPersistedWorkspace(this.tabs, this.activeTabId, Date.now());
    writeWorkspace(undefined, manifest);
  }

  private scheduleWorkspacePersist(delay = WORKSPACE_PERSIST_DEBOUNCE_MS): void {
    if (!this.workspaceReady) {
      return;
    }
    if (this.workspacePersistTimer !== null) {
      window.clearTimeout(this.workspacePersistTimer);
    }
    this.workspacePersistTimer = window.setTimeout(() => {
      this.workspacePersistTimer = null;
      this.persistWorkspaceNow();
    }, delay);
  }

  private recordRecentFile(path: string, title: string): void {
    this.recentFiles = addRecentFile(this.recentFiles, { path, title });
    writeRecentFiles(this.recentFiles);
  }

  private forgetRecentFile(path: string): void {
    this.recentFiles = removeRecentFile(this.recentFiles, path);
    writeRecentFiles(this.recentFiles);
  }

  private clearRecentFiles(): void {
    this.recentFiles = [];
    writeRecentFiles(this.recentFiles);
  }

  private async openRecentFilesDialog(): Promise<void> {
    if (this.closeRequestActive) {
      return;
    }
    const dialogs = await this.dialogsOrNotify();
    if (!dialogs) {
      return;
    }
    dialogs.openRecentDialog(this.modalHost, {
      entries: this.recentFiles.map(file => ({ ...file })),
      onOpen: entry => {
        void this.openPathInTab(entry.path);
      },
      onClear: () => this.clearRecentFiles(),
    });
  }

  private renderTabs(): void {
    const bar = this.tabBar;
    const scroller = this.tabViewport;
    const previousScroll = scroller.scrollLeft;
    bar.innerHTML = '';
    this.tabClosers.innerHTML = '';

    for (const tab of this.tabs) {
      const active = tab.id === this.activeTabId;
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
      item.title = `${tab.title}${dirty ? ' · 未保存' : ''}`;
      item.setAttribute('aria-label', `${tab.title}${dirty ? '，未保存' : ''}`);

      const dirtyDot = document.createElement('span');
      dirtyDot.className = 'tab-dirty';
      dirtyDot.setAttribute('aria-hidden', 'true');
      item.appendChild(dirtyDot);

      const title = document.createElement('span');
      title.className = 'tab-title';
      title.textContent = tab.title;
      item.appendChild(title);

      // The close button is an independent native button in the sibling
      // closer layer, never nested inside role=tab or role=tablist.
      const close = document.createElement('button');
      close.type = 'button';
      close.id = this.tabCloseElementId(tab.id);
      close.className = `tab-close${active ? ' is-active' : ''}`;
      close.dataset.tabId = tab.id;
      close.dataset.active = active ? 'true' : 'false';
      close.setAttribute('aria-label', `关闭 ${tab.title}`);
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
        void this.closeTab(tab.id);
      };
      close.addEventListener('mousedown', suppressMiddleButton);
      close.addEventListener('auxclick', closeOnMiddleClick);
      close.addEventListener('click', event => {
        if (event.button !== 0) {
          return;
        }
        void this.closeTab(tab.id);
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
    for (const tab of this.tabBar.querySelectorAll<HTMLElement>('.tab-item')) {
      const tabId = tab.dataset.tabId;
      if (!tabId) {
        continue;
      }
      const close = Array.from(closes).find(candidate => candidate.dataset.tabId === tabId);
      if (close) {
        close.style.left = `${tab.getBoundingClientRect().right - layerLeft}px`;
      }
    }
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

  /** Patch live dirty/title/selection state into the existing tab strip without rebuilding it. */
  private syncActiveTabItem(): void {
    const items = Array.from(this.tabBar.querySelectorAll<HTMLElement>('.tab-item'));
    const closes = Array.from(this.tabClosers.querySelectorAll<HTMLButtonElement>('.tab-close'));
    for (const tab of this.tabs) {
      const item = items.find(candidate => candidate.dataset.tabId === tab.id);
      if (!item) {
        continue;
      }
      const active = tab.id === this.activeTabId;
      const titleText = active ? this.state.title : tab.title;
      const dirty = active ? this.state.isDirty || tab.forceDirty : tab.isDirty || tab.forceDirty;
      item.id = this.tabElementId(tab.id);
      item.classList.toggle('is-active', active);
      item.classList.toggle('is-dirty', dirty);
      item.setAttribute('aria-selected', active ? 'true' : 'false');
      item.setAttribute('aria-controls', 'editor-pane');
      item.tabIndex = active ? 0 : -1;
      item.title = `${titleText}${dirty ? ' · 未保存' : ''}`;
      item.setAttribute('aria-label', `${titleText}${dirty ? '，未保存' : ''}`);
      const titleEl = item.querySelector<HTMLElement>('.tab-title');
      if (titleEl) {
        titleEl.textContent = titleText;
      }
      const close = closes.find(candidate => candidate.dataset.tabId === tab.id);
      if (close) {
        close.id = this.tabCloseElementId(tab.id);
        close.classList.toggle('is-active', active);
        close.dataset.active = active ? 'true' : 'false';
        close.setAttribute('aria-label', `关闭 ${titleText}`);
      }
    }
    this.syncTabPanelLabel();
    this.layoutTabClosers();
    // Dirty-dot visibility and title changes happen here without a renderTabs
    // rebuild; reveal after the width has changed so the active tab and its
    // sibling close button stay inside the scroller.
    this.revealActiveTab();
    this.pushFolderMenu();
  }

  private focusTabItem(tabId: string): void {
    const items = Array.from(this.tabBar.querySelectorAll<HTMLElement>('.tab-item'));
    items.find(item => item.dataset.tabId === tabId)?.focus({ preventScroll: true });
  }

  /**
   * Capture the active tab's canonical Markdown, selection, scroll and dirty
   * flag before any operation mounts another document over the single editor.
   * Dirty tabs enqueue a recovery snapshot immediately (FIFO with later deletes).
   */
  private flushActiveTabBeforeDetach(): Promise<void> | null {
    const outgoing = this.activeTab();
    if (!outgoing) {
      return null;
    }
    this.recordActiveUi();
    // A source editor stays editable while a close wait/save is in flight.
    // If it is about to be detached, keep the original-close snapshot in sync
    // with the live raw draft so an aborted close never restores stale text.
    if (this.closingSourceView && outgoing.id === this.closingSourceView.tabId && this.mode === 'source') {
      const liveView = this.captureActiveSourceView();
      if (liveView) {
        if (liveView.rawText !== this.closingSourceView.rawText) {
          // New raw input owns its live caret/direction/scroll.
          Object.assign(this.closingSourceView, liveView);
        } else {
          // Saving/analysis may move focus or reset the textarea selection
          // without changing the draft; keep the user's captured view for it.
          this.closingSourceView.rawText = liveView.rawText;
        }
      }
    }
    const draft = this.getCurrentMarkdown();
    outgoing.draftMarkdown = draft;
    if (this.mode === 'source') {
      outgoing.isDirty = outgoing.forceDirty || draft !== outgoing.baselineMarkdown;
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
    focusTarget: 'editor' | 'tab' = 'editor',
    sourceDraft: SourceViewSnapshot | null = null,
  ): Promise<boolean> {
    const target = this.findTab(tabId);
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
    this.activeTabId = target.id;
    if (sourceDraft && this.shouldRestoreRawSourceDraft(target, sourceDraft)) {
      this.mountSourceDraftTab(target, sourceDraft);
    } else {
      this.mountTab(target, { restoreUi: true, focus: focusTarget });
    }
    this.renderTabs();
    if (focusTarget === 'tab') {
      this.focusTabItem(target.id);
    }
    this.persistWorkspaceNow();
    if (recoveryWork) {
      await recoveryWork.catch(() => undefined);
    }
    if (desktop.isTauri && this.tabs.includes(target)) {
      void this.checkTabExternalChange(target);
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
    const tab = this.findTab(tabId);
    if (!tab) {
      return;
    }
    let content: string;
    let dirty: boolean;
    if (this.activeTabId === tabId) {
      content = this.getCurrentMarkdown();
      dirty = this.state.isDirty || tab.forceDirty;
      tab.draftMarkdown = content;
      tab.isDirty = dirty;
    } else {
      content = tab.draftMarkdown;
      dirty = tab.isDirty || tab.forceDirty;
    }
    if (!dirty) {
      return;
    }
    // Queue immediately (no awaits before enqueue) so any later delete for
    // this tab is ordered behind this snapshot and wins.
    const snapshot: RecoverySnapshot = {
      id: tab.id,
      path: tab.path,
      title: tab.title,
      content,
      updatedAt: Date.now(),
    };
    try {
      await this.recoveryStore.save(snapshot);
    } catch (error) {
      this.handleRecoveryError(error);
    }
  }

  private applyActiveDirty(next: boolean): void {
    const tab = this.activeTab();
    const prev = tab ? tab.isDirty : this.state.isDirty;
    this.state.isDirty = next;
    if (!tab) {
      return;
    }
    tab.isDirty = next;
    if (next) {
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
    if (this.closeRequestActive) {
      return;
    }
    const current = this.activeTab();
    if (current) {
      const draft = this.getCurrentMarkdown();
      // The untouched first-run welcome placeholder (browser preview, or a
      // desktop launch whose startup checks already finished) is converted in
      // place into one ordinary blank untitled document. A desktop placeholder
      // still waiting for the startup-file answer is included: Ctrl+N claims
      // it, so the deferred welcome copy is cancelled rather than filled later.
      // This check must precede the generic empty-untitled check below because
      // the waiting desktop placeholder is also blank.
      if (this.isPristineFreshWelcome(current, draft)) {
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
    const tab = createTab({
      title: UNTITLED_TITLE,
      baselineMarkdown: '',
      draftMarkdown: '',
      isDirty: false,
      ephemeral: false,
    });
    this.tabs.push(tab);
    this.activeTabId = tab.id;
    this.mountTab(tab, { restoreUi: false });
    this.renderTabs();
    this.persistWorkspaceNow();
    if (recoveryWork) {
      await recoveryWork.catch(() => undefined);
    }
  }

  private async openDocument(): Promise<void> {
    if (this.closeRequestActive) {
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
    await this.openPathInTab(path);
  }

  private async openPathInTab(
    path: string,
    options: { reusePlaceholder?: boolean; shouldCommit?: () => boolean } = {},
  ): Promise<boolean> {
    if (!desktop.isTauri) {
      this.toast('浏览器预览模式不支持打开本地文件，请在 Lullquill 桌面应用中使用。', 'info');
      return false;
    }
    const alreadyOpen = this.findTabByPath(path);
    if (alreadyOpen) {
      this.recordRecentFile(alreadyOpen.path || path, alreadyOpen.title);
      await this.switchTab(alreadyOpen.id);
      return true;
    }

    let file: { path: string; name: string; content: string };
    try {
      file = await desktop.readMarkdownFile(path);
    } catch (error) {
      // Missing/unreadable entries must not linger in the recent list.
      if (!options.shouldCommit || options.shouldCommit()) {
        this.forgetRecentFile(path);
        this.toast(`打开失败：${toErrorMessage(error)}`, 'error');
      }
      return false;
    }
    if (options.shouldCommit && !options.shouldCommit()) {
      return false;
    }

    const finalPath = file.path || path;
    const racedExisting = this.findTabByPath(finalPath);
    if (racedExisting) {
      this.recordRecentFile(finalPath, racedExisting.title);
      await this.switchTab(racedExisting.id);
      return true;
    }

    const title = file.name || fileNameFromPath(finalPath) || UNTITLED_TITLE;
    const normalized = normalizeMarkdown(file.content);
    const stamp = await this.safeFileStamp(finalPath);
    if (options.shouldCommit && !options.shouldCommit()) {
      return false;
    }
    const diskFingerprint = stamp && stamp.exists ? stamp.fingerprint : null;
    const diskModifiedMs = stamp && stamp.exists ? stamp.modifiedMs : null;

    let tab: WorkspaceTab;
    let recoveryWork: Promise<void> | null = null;
    const placeholder =
      options.reusePlaceholder &&
      this.tabs.length === 1 &&
      this.tabs[0].ephemeral &&
      this.activeTabId === this.tabs[0].id
        ? this.tabs[0]
        : null;
    if (placeholder) {
      const oldId = placeholder.id;
      this.forgetAutosave(oldId);
      this.abandonFreshWelcome(placeholder);
      placeholder.id = createTabId();
      placeholder.path = finalPath;
      placeholder.title = title;
      placeholder.baselineMarkdown = normalized;
      placeholder.draftMarkdown = normalized;
      placeholder.isDirty = false;
      placeholder.forceDirty = false;
      placeholder.diskFingerprint = diskFingerprint;
      placeholder.diskModifiedMs = diskModifiedMs;
      placeholder.selection = null;
      placeholder.scrollTop = 0;
      placeholder.generation += 1;
      placeholder.ephemeral = false;
      placeholder.lastConflictKey = null;
      tab = placeholder;
    } else {
      recoveryWork = this.flushActiveTabBeforeDetach();
      tab = createTab({
        path: finalPath,
        title,
        baselineMarkdown: normalized,
        draftMarkdown: normalized,
        isDirty: false,
        diskFingerprint,
        diskModifiedMs,
      });
      this.tabs.push(tab);
    }

    this.activeTabId = tab.id;
    this.mountTab(tab, { restoreUi: false });
    this.renderTabs();
    this.recordRecentFile(finalPath, title);
    this.persistWorkspaceNow();
    if (recoveryWork) {
      await recoveryWork.catch(() => undefined);
    }
    return true;
  }

  private async closeTab(tabId: string): Promise<boolean> {
    if (this.closeRequestActive || this.closingTabIds.has(tabId)) {
      return false;
    }
    const tab = this.findTab(tabId);
    if (!tab) {
      return false;
    }
    this.closingTabIds.add(tabId);
    try {
      const activeDirty = this.activeTabId === tabId && (this.state.isDirty || tab.forceDirty);
      if (tab.isDirty || tab.forceDirty || activeDirty) {
        if (this.activeTabId !== tabId) {
          const activated = await this.switchTab(tabId);
          if (!activated) {
            return false;
          }
        }
        const current = this.findTab(tabId);
        if (!current) {
          return false;
        }
        const dialogs = await this.dialogsOrNotify();
        if (!dialogs) {
          return false;
        }
        const choice = await dialogs.confirmUnsaved(this.modalHost, current.title);
        if (choice === 'cancel') {
          return false;
        }
        if (choice === 'save') {
          const saved = await this.saveDocument();
          if (!saved) {
            return false;
          }
          // Newer edits made while the write was in flight keep the tab open.
          if (
            current.isDirty ||
            current.forceDirty ||
            (this.activeTabId === tabId && this.state.isDirty)
          ) {
            return false;
          }
        }
      }
      return await this.removeTab(tabId);
    } finally {
      this.closingTabIds.delete(tabId);
    }
  }

  private async removeTab(tabId: string): Promise<boolean> {
    const tab = this.findTab(tabId);
    if (!tab) {
      return false;
    }
    const index = this.tabs.indexOf(tab);
    const wasActive = this.activeTabId === tabId;
    this.forgetAutosave(tabId);
    tab.generation += 1;
    // Enqueue deletion immediately after cancelling timers. FIFO ordering keeps
    // it behind any snapshot that was already in flight.
    const recoveryDeletion = this.deleteRecoverySnapshot(tabId);
    this.tabs.splice(index, 1);

    if (wasActive) {
      if (this.tabs.length === 0) {
        const fresh = createTab({
          title: UNTITLED_TITLE,
          baselineMarkdown: '',
          draftMarkdown: '',
          isDirty: false,
          ephemeral: false,
        });
        this.tabs.push(fresh);
        this.activeTabId = fresh.id;
        this.mountTab(fresh, { restoreUi: false });
      } else {
        const next = this.tabs[Math.min(index, this.tabs.length - 1)];
        this.activeTabId = next.id;
        this.mountTab(next, { restoreUi: true });
      }
      this.renderTabs();
      this.persistWorkspaceNow();
      const activeNow = this.activeTab();
      if (desktop.isTauri && activeNow) {
        void this.checkTabExternalChange(activeNow);
      }
    } else {
      this.renderTabs();
      this.persistWorkspaceNow();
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
      this.persistWorkspaceNow();
    }
    await deletion;
  }

  // ---------------------------------------------------------------------------
  // Conflict-safe saves
  // ---------------------------------------------------------------------------

  private captureSaveState(tab: WorkspaceTab): SaveCapture | null {
    if (this.activeTabId === tab.id) {
      if (!this.editor) {
        return null;
      }
      const savingInSource = this.mode === 'source';
      return {
        tab,
        tabId: tab.id,
        generation: tab.generation,
        wasActive: true,
        mode: this.mode,
        markdown: savingInSource ? normalizeMarkdown(this.sourceText) : this.getRichMarkdown(),
        richDoc: savingInSource ? null : this.editor.state.doc,
        sourceRaw: savingInSource ? this.sourceText : null,
        capturedRevision: this.state.revision,
        savedTitle: this.state.title,
      };
    }
    return {
      tab,
      tabId: tab.id,
      generation: tab.generation,
      wasActive: false,
      mode: 'wysiwyg',
      markdown: normalizeMarkdown(tab.draftMarkdown),
      richDoc: null,
      sourceRaw: null,
      capturedRevision: 0,
      savedTitle: tab.title,
    };
  }

  private async saveDocument(forceDialog = false): Promise<boolean> {
    if (!this.activeTabId) {
      return false;
    }
    return this.saveTab(this.activeTabId, forceDialog);
  }

  /**
   * Serialize saves per tab while allowing different tabs to save
   * independently. `overwriteStamp` is only passed after an explicit user
   * "overwrite"/"recreate" choice for a conflict; normal saves always send
   * overwrite=false to the checked backend command.
   */
  private saveTab(tabId: string, forceDialog = false, overwriteStamp: FileStamp | null = null): Promise<boolean> {
    const existing = this.saveOps.get(tabId);
    if (existing) {
      return existing;
    }
    const tab = this.findTab(tabId);
    if (!tab) {
      return Promise.resolve(false);
    }
    let op: Promise<boolean>;
    const run = this.saveTabInternal(tab, { forceDialog, overwriteStamp });
    op = run.finally(() => {
      if (this.saveOps.get(tabId) === op) {
        this.saveOps.delete(tabId);
      }
    });
    this.saveOps.set(tabId, op);
    return op;
  }

  private async promptConflictChoice(
    tab: WorkspaceTab,
    stamp: FileStamp,
    path: string,
  ): Promise<ConflictChoice> {
    if (this.conflictPromptActive) {
      return 'cancel';
    }
    this.conflictPromptActive = true;
    try {
      const dialogs = await this.dialogsOrNotify();
      if (!dialogs) {
        return 'cancel';
      }
      // During Save As the attempted target can differ from the tab's current
      // file; show the target's name so the choice is clearly about that file.
      const displayTitle =
        tab.path !== null && pathsEqual(path, tab.path)
          ? tab.title
          : fileNameFromPath(path) || tab.title;
      return await dialogs.confirmFileConflict(this.modalHost, {
        title: displayTitle,
        path: path || stamp.path,
        exists: stamp.exists,
      });
    } finally {
      this.conflictPromptActive = false;
    }
  }

  private sameFileStamp(left: FileStamp, right: FileStamp): boolean {
    if (left.exists !== right.exists) {
      return false;
    }
    if (!left.exists) {
      return true;
    }
    if (left.fingerprint !== null || right.fingerprint !== null) {
      return left.fingerprint === right.fingerprint;
    }
    return left.size === right.size && left.modifiedMs === right.modifiedMs;
  }

  private async saveTabInternal(
    tab: WorkspaceTab,
    options: { forceDialog: boolean; overwriteStamp: FileStamp | null },
  ): Promise<boolean> {
    if (!desktop.isTauri) {
      this.toast('浏览器预览模式暂不支持保存文件，请在 Lullquill 桌面应用中使用。', 'info');
      return false;
    }
    let forceDialog = options.forceDialog;
    let pendingForced: PendingForcedWrite | null = options.overwriteStamp
      ? {
          path: tab.path ?? options.overwriteStamp.path,
          stamp: options.overwriteStamp,
          mode: options.overwriteStamp.exists ? 'overwrite' : 'recreate',
        }
      : null;

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const capture = this.captureSaveState(tab);
      if (!capture) {
        return false;
      }

      let targetPath: string;
      let expectedFingerprint: string | null = null;
      let overwrite = false;
      let forcedMode: PendingForcedWrite['mode'] | null = null;
      let result: CheckedWriteResult | null = null;

      if (pendingForced) {
        // Retry an explicitly confirmed overwrite/recreate against the exact
        // target the user saw (which may be a Save As destination, not tab.path).
        const pending = pendingForced;
        targetPath = pending.path;
        forcedMode = pending.mode;
        let latest: FileStamp;
        try {
          latest = await desktop.fileStamp(targetPath);
        } catch (error) {
          this.toast(`保存失败：${toErrorMessage(error)}`, 'error');
          return false;
        }
        if (!this.tabs.includes(tab) || tab.generation !== capture.generation) {
          return false;
        }
        pendingForced = null;
        if (this.sameFileStamp(latest, pending.stamp)) {
          // Backend nuance: missing target + expected Some(...) stays a conflict
          // even with overwrite=true; a missing target must expect null.
          expectedFingerprint = latest.exists ? latest.fingerprint : null;
          overwrite = true;
        } else {
          // The disk changed while the dialog was open. Never force-write an
          // unseen state; re-enter conflict handling with the latest stamp.
          result = { status: 'conflict', current: latest };
        }
      } else {
        targetPath = tab.path ?? '';
        const wasForceDialog = forceDialog;
        if (forceDialog || !targetPath) {
          let chosen: string | null;
          try {
            chosen = await desktop.pickSaveFile(defaultSaveFileName(tab.title));
          } catch (error) {
            this.toast(`保存失败：${toErrorMessage(error)}`, 'error');
            return false;
          }
          if (!chosen) {
            return false;
          }
          targetPath = chosen;
        }
        // The Save As dialog was consumed for this target. Later retries must
        // reuse this exact target unless the user explicitly picks Save As again.
        forceDialog = false;
        const samePath = tab.path !== null && pathsEqual(targetPath, tab.path);
        if (samePath && !wasForceDialog) {
          expectedFingerprint = tab.diskFingerprint;
        } else {
          // First save / Save As: stamp the chosen target immediately before
          // the atomic check+write. A brand-new path expects null.
          let targetStamp: FileStamp;
          try {
            targetStamp = await desktop.fileStamp(targetPath);
          } catch (error) {
            this.toast(`保存失败：${toErrorMessage(error)}`, 'error');
            return false;
          }
          if (!this.tabs.includes(tab) || tab.generation !== capture.generation) {
            return false;
          }
          expectedFingerprint = expectedFingerprintForChosenTarget(targetStamp);
        }
      }

      if (!result) {
        try {
          result = await desktop.writeMarkdownFileChecked(
            targetPath,
            capture.markdown,
            expectedFingerprint,
            overwrite,
          );
        } catch (error) {
          if (this.tabs.includes(tab)) {
            this.toast(`保存失败：${toErrorMessage(error)}`, 'error');
          } else {
            this.toast(`之前的文档保存失败：${toErrorMessage(error)}`, 'error');
          }
          return false;
        }
        if (result && result.status === 'written') {
          const finalPath = result.path || targetPath;
          const applied = await this.applyWriteSuccess(tab, capture, result, finalPath);
          if (applied) {
            if (forcedMode === 'recreate') {
              this.toast('已重新创建文件', 'success');
            } else if (forcedMode === 'overwrite') {
              this.toast('已覆盖磁盘文件', 'success');
            } else if (this.activeTabId === tab.id) {
              this.toast('已保存', 'success');
            } else {
              this.toast(`“${capture.savedTitle}”已在后台保存`, 'success');
            }
          }
          return true;
        }
      }

      if (result && result.status === 'conflict') {
        const current = result.current;
        if (!this.tabs.includes(tab) || tab.generation !== capture.generation) {
          return false;
        }
        // Automatic dirty-conflict throttling only applies to the tab's own
        // saved file; a failed Save As target leaves the original binding alone.
        if (tab.path !== null && pathsEqual(targetPath, tab.path)) {
          tab.lastConflictKey = conflictKey(current);
        }
        const choice = await this.promptConflictChoice(tab, current, targetPath);
        if (choice === 'cancel') {
          return false;
        }
        if (choice === 'reload') {
          return await this.reloadTabFromDisk(tab, current, {
            allowDirty: true,
            expectedGeneration: tab.generation,
            expectedFingerprint: tab.diskFingerprint ?? null,
            path: targetPath,
            toast: 'reloaded',
          });
        }
        if (choice === 'saveAs') {
          forceDialog = true;
          pendingForced = null;
          continue;
        }
        if (choice === 'overwrite') {
          // Only a real existing-file choice forces an overwrite of this target.
          if (!current.exists) {
            return false;
          }
          pendingForced = { path: targetPath, stamp: current, mode: 'overwrite' };
          continue;
        }
        if (choice === 'recreate') {
          // Only this explicit missing-file choice may create with expected=null.
          if (current.exists) {
            return false;
          }
          pendingForced = { path: targetPath, stamp: current, mode: 'recreate' };
          continue;
        }
        return false;
      }

      this.toast('保存失败：写入结果无效', 'error');
      return false;
    }

    this.toast('保存失败：冲突未能解决', 'error');
    return false;
  }

  private async applyWriteSuccess(
    tab: WorkspaceTab,
    capture: SaveCapture,
    result: WrittenFileResult,
    finalPath: string,
  ): Promise<boolean> {
    if (!this.tabs.includes(tab) || tab.generation !== capture.generation) {
      // Closed, discarded or reloaded while the write was in flight: never
      // apply stale metadata to its replacement.
      return false;
    }
    const fingerprint = typeof result.fingerprint === 'string' && result.fingerprint ? result.fingerprint : null;
    const newTitle = fileNameFromPath(finalPath) || tab.title;
    tab.path = finalPath;
    tab.title = newTitle;
    tab.baselineMarkdown = capture.markdown;
    tab.diskFingerprint = fingerprint;
    tab.diskModifiedMs = null;
    tab.forceDirty = false;
    tab.lastConflictKey = null;
    tab.ephemeral = false;

    const active = this.activeTabId === tab.id;
    let nextDirty: boolean;
    if (active) {
      this.state.path = finalPath;
      this.state.title = newTitle;
      this.state.baselineMarkdown = capture.markdown;
      this.state.diskFingerprint = fingerprint;
      this.state.diskModifiedMs = null;
      this.state.savedRevision = capture.capturedRevision;
      const baselineDoc = capture.richDoc ?? this.docFromMarkdown(capture.markdown);
      if (baselineDoc) {
        this.revisions.markSaved(baselineDoc);
      }
      this.sourceBaselineRaw = capture.mode === 'source' ? capture.sourceRaw : capture.markdown;
      if (this.mode === 'wysiwyg' && this.editor) {
        nextDirty = this.revisions.isDirty(this.editor.state.doc);
        tab.draftMarkdown = this.getRichMarkdown();
      } else if (this.mode === 'source') {
        const canonical = normalizeMarkdown(this.sourceText);
        tab.draftMarkdown = canonical;
        nextDirty = canonical !== capture.markdown;
        if (nextDirty) {
          this.scheduleSourceAnalysis(0);
        }
      } else {
        nextDirty = true;
      }
      this.state.isDirty = nextDirty;
      tab.isDirty = nextDirty;
      this.renderTitle();
      this.renderStatus();
    } else {
      const canonical = normalizeMarkdown(tab.draftMarkdown);
      tab.draftMarkdown = canonical;
      nextDirty = canonical !== capture.markdown;
      tab.isDirty = nextDirty;
    }

    this.renderTabs();
    this.recordRecentFile(finalPath, newTitle);
    this.persistWorkspaceNow();

    if (nextDirty) {
      this.scheduleAutosave(tab.id);
    } else {
      this.cancelPendingAutosave(tab.id);
      await this.deleteRecoverySnapshot(tab.id);
    }

    // The write result carries the authoritative new fingerprint. Fetch the
    // matching mtime for metadata, but never replace the fingerprint with a
    // stamp that already describes a newer external change.
    if (desktop.isTauri && fingerprint) {
      const stamp = await this.safeFileStamp(finalPath);
      if (
        stamp &&
        stamp.exists &&
        stamp.fingerprint === fingerprint &&
        this.tabs.includes(tab) &&
        tab.diskFingerprint === fingerprint
      ) {
        tab.diskModifiedMs = stamp.modifiedMs;
        if (this.activeTabId === tab.id) {
          this.state.diskModifiedMs = stamp.modifiedMs;
        }
      }
    }
    return true;
  }

  /**
   * Read a disk file together with a stamp that describes that same stable
   * version. If the file changes during the read, retry until the before/after
   * stamps agree; a missing file or a continuously changing one is an error.
   */
  private async readDiskFileStable(
    path: string,
  ): Promise<{ file: { path: string; name: string; content: string }; stamp: FileStamp }> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const before = await desktop.fileStamp(path);
      if (!before.exists) {
        throw new Error('文件不存在或已被移除。');
      }
      const file = await desktop.readMarkdownFile(path);
      const after = await desktop.fileStamp(path);
      if (!after.exists) {
        throw new Error('文件不存在或已被移除。');
      }
      if (this.sameFileStamp(before, after)) {
        return { file, stamp: after };
      }
    }
    throw new Error('文件在读取期间持续变化，请重试。');
  }

  /**
   * Replace a tab with the current on-disk content. Used for clean tabs after
   * an external edit, and only after an explicit reload/reload-from-conflict
   * choice for dirty tabs. Never prompts again.
   *
   * `options.path` is the attempted save target. For ordinary saves it equals
   * the tab's current path; for a Save As conflict it can be a different file,
   * in which case the tab is explicitly rebound (path/title/content/baseline/
   * fingerprint) to that target after reading it.
   */
  private async reloadTabFromDisk(
    tab: WorkspaceTab,
    _stamp: FileStamp,
    options: {
      allowDirty: boolean;
      expectedGeneration?: number;
      expectedFingerprint?: string | null;
      /** Target file to read; defaults to the tab's current path. */
      path?: string;
      toast?: 'updated' | 'reloaded' | null;
    },
  ): Promise<boolean> {
    if (!desktop.isTauri || !this.tabs.includes(tab)) {
      return false;
    }
    const originalPath = tab.path;
    const sourcePath = options.path ?? originalPath;
    if (!sourcePath) {
      return false;
    }
    const generation = options.expectedGeneration ?? tab.generation;
    if (tab.generation !== generation) {
      return false;
    }
    const originalFingerprint = tab.diskFingerprint;
    if (options.expectedFingerprint !== undefined && originalFingerprint !== options.expectedFingerprint) {
      return false;
    }
    if (!options.allowDirty && (tab.isDirty || tab.forceDirty)) {
      return false;
    }
    if (this.activeTabId === tab.id) {
      this.recordActiveUi();
    }

    let read: { file: { path: string; name: string; content: string }; stamp: FileStamp };
    try {
      read = await this.readDiskFileStable(sourcePath);
    } catch (error) {
      if (options.allowDirty) {
        this.toast(`重新载入失败：${toErrorMessage(error)}`, 'error');
      }
      return false;
    }
    if (
      !this.tabs.includes(tab) ||
      tab.generation !== generation ||
      tab.path !== originalPath ||
      tab.diskFingerprint !== originalFingerprint
    ) {
      return false;
    }
    if (options.expectedFingerprint !== undefined && tab.diskFingerprint !== options.expectedFingerprint) {
      return false;
    }
    if (!options.allowDirty && (tab.isDirty || tab.forceDirty)) {
      return false;
    }

    const normalized = normalizeMarkdown(read.file.content);
    const finalPath = read.file.path || sourcePath;
    const title = fileNameFromPath(finalPath) || tab.title;
    const rebound = originalPath === null || !pathsEqual(finalPath, originalPath);
    const effective = read.stamp;
    this.forgetAutosave(tab.id);
    tab.generation += 1;
    tab.path = finalPath;
    tab.title = title;
    tab.baselineMarkdown = normalized;
    tab.draftMarkdown = normalized;
    tab.isDirty = false;
    tab.forceDirty = false;
    tab.diskFingerprint = effective.exists ? effective.fingerprint : null;
    tab.diskModifiedMs = effective.exists ? effective.modifiedMs : null;
    tab.lastConflictKey = null;
    tab.ephemeral = false;

    if (this.activeTabId === tab.id) {
      this.mountTab(tab, { restoreUi: true });
    }
    if (rebound) {
      this.recordRecentFile(finalPath, title);
    }
    this.renderTabs();
    this.persistWorkspaceNow();
    const deletion = this.deleteRecoverySnapshot(tab.id);
    if (options.toast === 'updated') {
      this.toast('文件已在外部更新，已重新载入', 'info');
    } else if (options.toast === 'reloaded') {
      this.toast('已重新载入磁盘版本', 'info');
    }
    await deletion;
    return true;
  }

  // ---------------------------------------------------------------------------
  // External modification detection (desktop saved tabs)
  // ---------------------------------------------------------------------------

  private async checkActiveExternalChange(): Promise<void> {
    if (!desktop.isTauri || !this.workspaceReady || this.closeRequestActive) {
      return;
    }
    if (this.modalHost.isOpen || this.conflictPromptActive || this.recoveryPromptActive) {
      return;
    }
    const tab = this.activeTab();
    if (!tab || !tab.path) {
      return;
    }
    await this.checkTabExternalChange(tab);
  }

  private async checkTabExternalChange(tab: WorkspaceTab): Promise<void> {
    if (!desktop.isTauri || !this.workspaceReady || !this.currentTabHasPath(tab)) {
      return;
    }
    if (this.externalCheckInFlight.has(tab.id) || this.saveOps.has(tab.id)) {
      return;
    }
    if (this.activeTabId !== tab.id) {
      return;
    }
    if (
      this.modalHost.isOpen ||
      this.conflictPromptActive ||
      this.recoveryPromptActive ||
      this.closeRequestActive
    ) {
      return;
    }
    const path = tab.path as string;
    const expected = tab.diskFingerprint;
    const generation = tab.generation;
    this.externalCheckInFlight.add(tab.id);
    try {
      let stamp: FileStamp;
      try {
        stamp = await desktop.fileStamp(path);
      } catch {
        return;
      }
      if (!this.tabs.includes(tab) || tab.path !== path || tab.diskFingerprint !== expected || tab.generation !== generation) {
        return;
      }
      if (
        this.activeTabId !== tab.id ||
        this.saveOps.has(tab.id) ||
        this.closeRequestActive ||
        this.modalHost.isOpen ||
        this.conflictPromptActive ||
        this.recoveryPromptActive
      ) {
        return;
      }
      const kind = classifyDiskStamp(expected, stamp);
      if (kind === 'none' || kind === 'unknown') {
        return;
      }
      const dirty =
        tab.isDirty ||
        tab.forceDirty ||
        (this.activeTabId === tab.id && this.state.isDirty);

      if (kind === 'modified') {
        if (!dirty) {
          const reloaded = await this.reloadTabFromDisk(tab, stamp, {
            allowDirty: false,
            expectedGeneration: generation,
            expectedFingerprint: expected,
            toast: 'updated',
          });
          if (
            !reloaded &&
            this.tabs.includes(tab) &&
            this.activeTabId === tab.id &&
            (tab.isDirty || tab.forceDirty)
          ) {
            // The user started typing while disk was being read: never replace
            // those edits; surface the dirty conflict instead.
            await this.handleDirtyExternalConflict(tab, stamp, generation, expected);
          }
        } else {
          await this.handleDirtyExternalConflict(tab, stamp, generation, expected);
        }
        return;
      }

      if (kind === 'deleted') {
        if (!dirty) {
          this.markTabDeletedOnDisk(tab);
        } else {
          const missing: FileStamp = {
            path,
            exists: false,
            fingerprint: null,
            size: null,
            modifiedMs: null,
          };
          await this.handleDirtyExternalConflict(tab, missing, generation, expected);
        }
      }
    } finally {
      this.externalCheckInFlight.delete(tab.id);
    }
  }

  private currentTabHasPath(tab: WorkspaceTab): boolean {
    return this.tabs.includes(tab) && typeof tab.path === 'string' && tab.path.length > 0;
  }

  private async handleDirtyExternalConflict(
    tab: WorkspaceTab,
    stamp: FileStamp,
    generation: number,
    expected: string | null,
  ): Promise<void> {
    if (!this.tabs.includes(tab) || tab.generation !== generation || tab.diskFingerprint !== expected) {
      return;
    }
    if (this.activeTabId !== tab.id) {
      return;
    }
    if (
      this.conflictPromptActive ||
      this.modalHost.isOpen ||
      this.recoveryPromptActive ||
      this.closeRequestActive
    ) {
      return;
    }
    if (!shouldPromptDirtyConflict(tab.lastConflictKey, stamp)) {
      return;
    }
    tab.lastConflictKey = conflictKey(stamp);
    const choice = await this.promptConflictChoice(tab, stamp, tab.path ?? stamp.path);
    if (!this.tabs.includes(tab) || tab.generation !== generation) {
      return;
    }
    if (choice === 'cancel') {
      return;
    }
    if (choice === 'reload') {
      const reloaded = await this.reloadTabFromDisk(tab, stamp, {
        allowDirty: true,
        expectedGeneration: generation,
        expectedFingerprint: expected,
        toast: 'reloaded',
      });
      if (!reloaded && (tab.isDirty || tab.forceDirty)) {
        tab.lastConflictKey = null;
      }
      return;
    }
    if (choice === 'overwrite' || choice === 'recreate') {
      await this.saveTab(tab.id, false, stamp);
      return;
    }
    if (choice === 'saveAs') {
      await this.saveTab(tab.id, true);
    }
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
    }
    tab.draftMarkdown = active ? this.getCurrentMarkdown() : tab.draftMarkdown;
    tab.forceDirty = true;
    tab.lastConflictKey = 'missing';
    tab.isDirty = true;
    if (active) {
      this.applyActiveDirty(true);
      this.state.isDirty = true;
      tab.isDirty = true;
      this.state.tabId = tab.id;
      this.scheduleAutosave(tab.id);
      this.renderTitle();
      this.renderStatus();
    }
    this.renderTabs();
    this.persistWorkspaceNow();
    this.toast('文件已在外部删除或移动，内容仍保留在编辑器中', 'info');
  }

  // ---------------------------------------------------------------------------
  // Window close: resolve every dirty tab, newest state persisted
  // ---------------------------------------------------------------------------

  private async requestClose(): Promise<void> {
    if (this.closeRequestActive) {
      return;
    }
    this.closeRequestActive = true;
    this.closeCommitted = false;
    // Remember the document the user was actually viewing. Resolving
    // background dirty tabs switches the single editor to each of them, so
    // every exit from this flow (success, cancel, failed save) must return to
    // this tab; otherwise the manifest's activeTabId becomes whichever tab
    // happened to be asked last.
    const originalActiveTabId = this.activeTabId;
    // Capture the live source caret/scroll before cancelling a modal or
    // flushing can touch focus or the editor; only the original tab is restored.
    const originalSourceView = this.captureActiveSourceView();
    this.closingSourceView = originalSourceView;
    let sourceViewRestored = false;
    try {
      // A system close request wins over any open dialog. cancel() settles
      // its onDismiss path (confirm/discard prompts resolve cancel/dismiss)
      // instead of unmounting React while a Promise stays pending forever.
      if (this.modalHost.isOpen) {
        this.modalHost.cancel(false);
      }
      this.menuBar.close(false);
      // Let a save that was waiting on a cancelled conflict prompt run its
      // finally cleanup so a later Ctrl+S never reuses a stale promise.
      const pendingSaves = Array.from(this.saveOps.values());
      if (pendingSaves.length > 0) {
        await Promise.all(pendingSaves.map(save => save.catch(() => false)));
      }
      await Promise.resolve();

      // Capture the live editor's real draft and dirty state before deciding
      // which tabs to ask about; the stored tab snapshot can lag the mounted
      // document. FIFO recovery work also settles before any prompt resolves.
      const flushed = this.flushActiveTabBeforeDetach();
      if (flushed) {
        await flushed.catch(() => undefined);
      }

      const dirtyIds = this.tabs
        .filter(tab => tab.isDirty || tab.forceDirty || (tab.id === this.activeTabId && this.state.isDirty))
        .map(tab => tab.id);

      for (const tabId of dirtyIds) {
        const tab = this.findTab(tabId);
        if (!tab) {
          continue;
        }
        const stillDirty =
          tab.isDirty || tab.forceDirty || (tab.id === this.activeTabId && this.state.isDirty);
        if (!stillDirty) {
          continue;
        }
        if (this.activeTabId !== tabId) {
          // If the original tab was a dirty raw source draft, remount it as
          // source (not through TipTap) before prompting, so Save writes R and
          // Cancel/failure keeps R rather than a rich-canonicalized rewrite.
          const rawSourceDraft = tabId === originalActiveTabId ? originalSourceView : null;
          const activated = await this.switchTab(tabId, 'editor', rawSourceDraft);
          if (!activated) {
            return;
          }
        }
        const current = this.findTab(tabId);
        if (!current) {
          continue;
        }
        if (!(current.isDirty || current.forceDirty || this.state.isDirty)) {
          continue;
        }
        const dialogs = await this.dialogsOrNotify();
        if (!dialogs) {
          return;
        }
        const choice = await dialogs.confirmUnsaved(this.modalHost, current.title);
        if (choice === 'cancel') {
          return;
        }
        if (choice === 'save') {
          const saved = await this.saveDocument();
          if (!saved) {
            return;
          }
          if (
            current.isDirty ||
            current.forceDirty ||
            (this.activeTabId === tabId && this.state.isDirty)
          ) {
            // A failed or stale save, or newer edits during the write, must
            // abort closing rather than silently losing them.
            return;
          }
        } else if (choice === 'discard') {
          await this.discardTabLocalChanges(current);
        }
      }
      // Commit from the user's original tab, never from the last prompted one.
      await this.restoreActiveTabAfterClose(originalActiveTabId, originalSourceView, !sourceViewRestored);
      sourceViewRestored = true;
      this.persistWorkspaceNow();
      this.closeCommitted = await this.forceCloseApp();
    } finally {
      if (!this.closeCommitted) {
        // Cancelled, aborted by a failed/stale save, or the close was refused:
        // return to the original tab and persist that choice as well. If the
        // pre-commit restore already ran before a refused force_close, do not
        // overwrite caret/scroll the user may have changed while it awaited.
        await this.restoreActiveTabAfterClose(originalActiveTabId, originalSourceView, !sourceViewRestored);
      }
      this.closingSourceView = null;
      this.closeRequestActive = false;
      const waiters = this.closeSettleWaiters.splice(0);
      for (const resolve of waiters) {
        resolve();
      }
    }
  }

  /** Live source-editor view of the originally active tab, captured before close work starts. */
  private captureActiveSourceView(): SourceViewSnapshot | null {
    if (this.mode !== 'source' || !this.activeTabId) {
      return null;
    }
    const editor = this.sourceEditor;
    return {
      tabId: this.activeTabId,
      rawText: normalizeMarkdown(this.sourceText),
      selectionStart: editor.selectionStart,
      selectionEnd: editor.selectionEnd,
      selectionDirection: editor.selectionDirection ?? 'none',
      scrollTop: Number.isFinite(editor.scrollTop) ? editor.scrollTop : 0,
    };
  }

  /**
   * Whether the original source tab still owns its captured raw draft. A dirty
   * tab (including forceDirty from an externally deleted file) must come back
   * from R; a clean tab whose baseline is R was saved/clean with that same raw
   * text. A discarded/reloaded clean tab has a different baseline, so it uses
   * the canonical baseline path and never revives the dropped draft.
   */
  private shouldRestoreRawSourceDraft(tab: WorkspaceTab, snapshot: SourceViewSnapshot): boolean {
    return (
      tab.id === snapshot.tabId &&
      (tab.isDirty || tab.forceDirty || normalizeMarkdown(tab.baselineMarkdown) === snapshot.rawText)
    );
  }

  /**
   * Mount a tab directly in source mode from the captured raw Markdown draft.
   * The hidden TipTap editor is prepared for a later explicit WYSIWYG toggle,
   * but its rich serialization never overwrites the raw source draft/baseline.
   */
  private mountSourceDraftTab(tab: WorkspaceTab, snapshot: SourceViewSnapshot): void {
    this.cancelPendingAnalysis();
    this.menuBar.close(false);
    this.mode = 'source';
    this.sourceText = snapshot.rawText;
    this.sourceBaselineRaw = null;
    this.applyModeUi();

    const baseDir = tab.path ? dirNameFromPath(tab.path) || null : null;
    this.mountEditor(snapshot.rawText, baseDir);

    this.state.tabId = tab.id;
    this.state.path = tab.path;
    this.state.title = tab.title || UNTITLED_TITLE;
    this.state.revision = 0;
    this.state.savedRevision = 0;
    this.state.diskFingerprint = tab.diskFingerprint;
    this.state.diskModifiedMs = tab.diskModifiedMs;

    const normalizedBaseline = normalizeMarkdown(tab.baselineMarkdown);
    tab.baselineMarkdown = normalizedBaseline;
    this.state.baselineMarkdown = normalizedBaseline;
    const dirty = tab.isDirty || tab.forceDirty;
    if (dirty) {
      const baselineDoc = this.docFromMarkdown(normalizedBaseline);
      if (baselineDoc) {
        this.revisions.markSaved(baselineDoc);
      }
    } else if (this.editor) {
      this.revisions.markSaved(this.editor.state.doc);
    }
    tab.isDirty = dirty;
    tab.draftMarkdown = snapshot.rawText;
    this.state.isDirty = dirty;

    this.sourceEditor.value = snapshot.rawText;
    this.sourceEditor.scrollTop = 0;
    this.sourceEditor.setSelectionRange(0, 0);
    this.sourceBaselineRaw = normalizedBaseline;
    this.editorPane.scrollTop = 0;
    this.state.stats = countTextStats(this.sourcePlainText(this.sourceText));
    this.sourceHeadings = extractSourceHeadings(this.sourceText);
    this.refreshOutline();
    this.renderTitle();
    this.renderStatus();
    this.updateTableToolbar();
    this.findReplace.handleModeChange();
    if (dirty) {
      this.scheduleAutosave(tab.id);
    }
    this.focusEditor();
    this.syncActiveTabItem();
  }

  /**
   * Return the workspace to the tab that was active when requestClose began.
   * If that tab no longer exists, fall back to the first remaining tab; an
   * empty workspace is left untouched instead of throwing.
   */
  private async restoreActiveTabAfterClose(
    originalTabId: string | null,
    sourceView: SourceViewSnapshot | null = null,
    restoreView = true,
  ): Promise<void> {
    const target = pickActiveTabAfterClose(this.tabs, originalTabId);
    // The original source surface may still be mounted and editable while a
    // save or native force-close settles. Its live textarea is authoritative:
    // typing during that wait must survive an aborted close, so never remount
    // an older raw snapshot over it or reset its current caret/scroll.
    if (target && this.activeTabId === target.id && this.mode === 'source') {
      // Restore the captured view only on the first pass and only while the
      // textarea still holds that exact raw draft. A newer live edit (typed
      // during a slow save, a pending save wait or native force-close), or a
      // second pass after pre-restoring before force-close, is already the
      // authoritative surface and must not be overwritten or re-positioned.
      if (restoreView && sourceView && sourceView.tabId === target.id && this.sourceText === sourceView.rawText) {
        try {
          this.applyRestoredSourceView(target, sourceView);
        } catch (error) {
          console.warn('[Lullquill] Unable to restore the source view after close', error);
        }
      }
      this.persistWorkspaceNow();
      return;
    }
    const rawSnapshot =
      target &&
      sourceView &&
      target.id === originalTabId &&
      target.id === sourceView.tabId &&
      this.shouldRestoreRawSourceDraft(target, sourceView)
        ? sourceView
        : null;
    let mountedRaw = false;
    if (target && this.activeTabId !== target.id) {
      try {
        await this.switchTab(target.id, 'editor', rawSnapshot);
        mountedRaw = Boolean(rawSnapshot && this.activeTabId === target.id && this.mode === 'source');
      } catch (error) {
        console.warn('[Lullquill] Unable to restore the previously active tab after close', error);
      }
    } else if (
      target &&
      rawSnapshot &&
      (this.mode !== 'source' || normalizeMarkdown(this.sourceText) !== rawSnapshot.rawText)
    ) {
      try {
        this.mountSourceDraftTab(target, rawSnapshot);
        this.renderTabs();
        mountedRaw = true;
      } catch (error) {
        console.warn('[Lullquill] Unable to restore the raw source draft after close', error);
      }
    }
    if (
      target &&
      sourceView &&
      target.id === originalTabId &&
      target.id === sourceView.tabId &&
      this.activeTabId === target.id
    ) {
      try {
        if (rawSnapshot && (mountedRaw || restoreView)) {
          this.applyRestoredSourceView(target, rawSnapshot);
        } else if (!rawSnapshot) {
          this.restoreSourceViewAfterClose(target, sourceView);
        }
      } catch (error) {
        console.warn('[Lullquill] Unable to restore the source view after close', error);
      }
    }
    this.persistWorkspaceNow();
  }

  /**
   * switchTab/mountTab always remounts a WYSIWYG surface. When an aborted close
   * returns to a tab whose raw draft was discarded/reloaded (or was already
   * canonical), re-enter source mode from the canonical baseline and put back
   * the captured caret/direction/scroll, clamped to the shorter text.
   */
  private restoreSourceViewAfterClose(tab: WorkspaceTab, snapshot: SourceViewSnapshot): void {
    if (this.activeTabId !== tab.id || !this.tabs.includes(tab) || this.mode === 'source' || !this.editor) {
      return;
    }
    this.enterSourceMode();
    if (this.state.mode !== 'source' || this.activeTabId !== tab.id) {
      return;
    }
    this.applyRestoredSourceView(tab, snapshot);
  }

  /** Put the captured caret/direction/scroll back onto an already-restored source surface. */
  private applyRestoredSourceView(tab: WorkspaceTab, snapshot: SourceViewSnapshot): void {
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
    editor.focus({ preventScroll: true });
    this.updateOutlineActiveByCaret();
  }

  private async forceCloseApp(): Promise<boolean> {
    this.menuBar.close(false);
    if (!desktop.isTauri) {
      this.toast('浏览器预览模式无法关闭窗口，请在 Lullquill 桌面应用中使用。', 'info');
      return false;
    }
    try {
      await desktop.forceClose();
      return true;
    } catch (error) {
      this.toast(`无法关闭窗口：${toErrorMessage(error)}`, 'error');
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
    if (this.mode === 'source' || !this.editor) {
      return;
    }
    this.cancelPendingAnalysis();
    this.mode = 'source';
    this.sourceText = normalizeMarkdown(this.editor.getMarkdown());
    this.sourceEditor.value = this.sourceText;
    this.sourceBaselineRaw = this.state.baselineMarkdown;
    this.applyModeUi();
    this.sourceEditor.scrollTop = 0;
    this.sourceEditor.setSelectionRange(0, 0);
    // Both sides are canonical here (sourceText was just normalized), so the
    // exact baseline comparison does not need to serialize on every keystroke.
    const tab = this.activeTab();
    const dirty = this.sourceText !== this.state.baselineMarkdown || Boolean(tab?.forceDirty);
    this.applyActiveDirty(dirty);
    if (tab) {
      tab.draftMarkdown = this.sourceText;
      tab.selection = { from: 0, to: 0, mode: 'source' };
      tab.scrollTop = 0;
      if (dirty) {
        this.scheduleAutosave(tab.id);
      }
    }
    this.state.stats = countTextStats(this.sourcePlainText(this.sourceText));
    this.sourceHeadings = extractSourceHeadings(this.sourceText);
    this.refreshOutline();
    this.renderTitle();
    this.renderStatus();
    this.persistWorkspaceNow();
    this.sourceEditor.focus({ preventScroll: true });
    this.updateTableToolbar();
    // Source mode has its own surface: move an open find bar onto the raw
    // Markdown (mirrored highlights + counts) after the caret was reset.
    this.findReplace.handleModeChange();
  }

  private exitSourceMode(): void {
    if (this.mode !== 'source' || !this.editor) {
      return;
    }
    this.cancelPendingAnalysis();
    const markdown = normalizeMarkdown(this.sourceText);
    this.mode = 'wysiwyg';
    this.applyModeUi();
    this.mountEditor(markdown, this.state.path ? dirNameFromPath(this.state.path) || null : null);
    this.sourceText = '';
    this.sourceBaselineRaw = null;
    this.sourceEditor.value = '';
    this.editorPane.scrollTop = 0;
    const tab = this.activeTab();
    if (tab) {
      tab.draftMarkdown = markdown;
    }
    this.syncFromEditor();
    this.focusEditor();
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
      this.updateTableToolbar();
    } else {
      this.hideTableToolbar();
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
    this.sourceText = this.sourceEditor.value;
    this.state.revision += 1;
    // Exact baseline text is definitely clean. Other inputs may still normalize
    // to the baseline (for example a trailing newline); the debounced pass
    // confirms that without optimistically claiming the document is saved.
    const tab = this.activeTab();
    const dirty =
      this.sourceBaselineRaw === null || this.sourceText !== this.sourceBaselineRaw || Boolean(tab?.forceDirty);
    this.applyActiveDirty(dirty);
    if (tab) {
      tab.selection = {
        from: this.sourceEditor.selectionStart,
        to: this.sourceEditor.selectionEnd,
        mode: 'source',
      };
      if (dirty) {
        this.scheduleAutosave(tab.id);
      }
    }
    this.renderTitle();
    this.renderStatus();
    this.scheduleSourceAnalysis();
    this.scheduleWorkspacePersist();
    this.findReplace.handleSourceInput();
  }

  private async analyzeSourceText(
    raw: string,
  ): Promise<{ stats: TextStats; headings: SourceHeading[]; normalized: string }> {
    if (desktop.isTauri) {
      try {
        const result = await desktop.analyzeSource(raw);
        // Fast native pass for normal Markdown; rich-only constructs keep the
        // exact rich-parser plain-text count so switching modes never changes
        // the numbers. Outline/normalization still come from the native pass.
        const stats = needsRichSourceStats(raw)
          ? countTextStats(this.sourcePlainText(raw))
          : { words: result.stats.words, chars: result.stats.chars };
        return {
          stats,
          headings: result.headings,
          normalized: result.normalized,
        };
      } catch (error) {
        console.warn('[Lullquill] Native source analysis failed; using local fallback', error);
      }
    }
    // Browser preview / non-Tauri shells keep the pure TypeScript path.
    return {
      stats: countTextStats(this.sourcePlainText(raw)),
      headings: extractSourceHeadings(raw),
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
    const tab = this.activeTab();
    const dirty = analysis.normalized !== this.state.baselineMarkdown || Boolean(tab?.forceDirty);
    this.applyActiveDirty(dirty);
    if (tab) {
      tab.isDirty = dirty;
      tab.draftMarkdown = analysis.normalized;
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
    this.docTitle.textContent = this.state.title;
    this.dirtyDot.hidden = !this.state.isDirty;
    this.titlebarDoc.classList.toggle('is-dirty', this.state.isDirty);
    this.titlebarDoc.title = this.state.isDirty ? `${this.state.title} · 未保存` : this.state.title;
    document.title = `${this.state.isDirty ? '● ' : ''}${this.state.title} — Lullquill`;
    this.syncActiveTabItem();
  }

  private renderStatus(): void {
    const dirty = this.state.isDirty;
    this.saveState.dataset.state = dirty ? 'unsaved' : 'saved';
    this.saveStateText.textContent = dirty ? '未保存' : '已保存';
    this.saveState.setAttribute('aria-label', dirty ? '保存状态：未保存' : '保存状态：已保存');
    this.wordStats.textContent = formatStats(this.state.stats);
  }

  private restoreOutlinePreference(): void {
    let open = false;
    try {
      open = window.localStorage.getItem(OUTLINE_STORAGE_KEY) === '1';
    } catch {
      open = false;
    }
    this.cancelOutlineClose();
    this.outlineEl.classList.remove('is-closing');
    this.state.outlineOpen = open;
    // Restoring a saved open outline must land at its final position without
    // replaying the slide-in on first paint.
    const inner = this.outlineEl.querySelector<HTMLElement>('.outline__inner');
    if (inner) {
      inner.style.transition = 'none';
      this.outlineEl.classList.toggle('is-open', open);
      void inner.offsetWidth;
      inner.style.removeProperty('transition');
    } else {
      this.outlineEl.classList.toggle('is-open', open);
    }
    this.outlineEl.setAttribute('aria-hidden', open ? 'false' : 'true');
    if (open) {
      this.outlineEl.removeAttribute('inert');
    } else {
      this.outlineEl.setAttribute('inert', '');
    }
    this.outlineToggle.setAttribute('aria-pressed', open ? 'true' : 'false');
    this.outlineToggle.classList.toggle('is-active', open);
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
      this.scheduleToolbarUpdate();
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
      this.scheduleToolbarUpdate();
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

  private setOutlineOpen(open: boolean, userInitiated = false): void {
    if (this.state.outlineOpen === open) {
      if (userInitiated) {
        this.focusEditor();
      }
      return;
    }
    this.state.outlineOpen = open;
    if (open) {
      this.cancelOutlineClose();
      this.outlineEl.classList.remove('is-closing');
      this.outlineEl.classList.add('is-open');
    } else {
      this.beginOutlineClose();
    }
    this.outlineEl.setAttribute('aria-hidden', open ? 'false' : 'true');
    if (open) {
      this.outlineEl.removeAttribute('inert');
    } else {
      this.outlineEl.setAttribute('inert', '');
    }
    this.outlineToggle.setAttribute('aria-pressed', open ? 'true' : 'false');
    this.outlineToggle.classList.toggle('is-active', open);
    try {
      window.localStorage.setItem(OUTLINE_STORAGE_KEY, open ? '1' : '0');
    } catch {
      // Private mode / disabled storage: preference simply isn't persisted.
    }

    if (!open && this.outlineEl.contains(document.activeElement)) {
      this.focusEditor();
    } else if (userInitiated) {
      this.focusEditor();
    }

    if (open) {
      this.updateOutlineActiveByCursor();
      this.scrollActiveOutlineIntoView(false);
    }
    this.scheduleToolbarUpdate();
    window.setTimeout(() => this.scheduleToolbarUpdate(), 200);
  }

  private headingList(): Array<OutlineHeading | SourceHeading> {
    return this.mode === 'source' ? this.sourceHeadings : this.headings;
  }

  private refreshOutline(): void {
    const headings = this.headingList();
    const signature = `${this.mode}:${headings.map(h => `${h.level}:${h.pos}:${h.text}`).join('\u001f')}`;
    if (signature !== this.outlineSignature) {
      this.outlineSignature = signature;
      this.renderOutlineList();
    }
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
      button.addEventListener('click', () => this.onOutlineItemClick(index));
      item.appendChild(button);
      this.outlineList.appendChild(item);
    });
  }

  private setActiveOutline(index: number, scrollIntoView = false): void {
    if (index === this.activeOutlineIndex) {
      return;
    }
    const buttons = this.outlineList.querySelectorAll<HTMLButtonElement>('.outline__link');
    this.activeOutlineIndex = index;
    buttons.forEach((button, i) => {
      const active = i === index;
      button.classList.toggle('is-active', active);
      if (active) {
        button.setAttribute('aria-current', 'location');
      } else {
        button.removeAttribute('aria-current');
      }
    });
    if (index >= 0 && scrollIntoView && this.state.outlineOpen) {
      this.scrollActiveOutlineIntoView(true);
    }
  }

  private scrollActiveOutlineIntoView(smooth: boolean): void {
    const button = this.outlineList.querySelector<HTMLButtonElement>('.outline__link.is-active');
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

  private updateOutlineActiveByCursor(): void {
    if (this.mode !== 'wysiwyg' || !this.editor) {
      return;
    }
    const selectionFrom = this.editor.state.selection.from;
    let index = -1;
    for (let i = 0; i < this.headings.length; i += 1) {
      if (this.headings[i].pos <= selectionFrom) {
        index = i;
      } else {
        break;
      }
    }
    this.cursorHeadingPos = index >= 0 ? this.headings[index].pos : null;
    this.setActiveOutline(index, true);
  }

  private updateOutlineActiveByCaret(): void {
    if (this.mode !== 'source') {
      return;
    }
    const caret = this.sourceEditor.selectionStart;
    const line = this.sourceText.slice(0, caret).split('\n').length - 1;
    let index = -1;
    for (let i = 0; i < this.sourceHeadings.length; i += 1) {
      if (this.sourceHeadings[i].line <= line) {
        index = i;
      } else {
        break;
      }
    }
    this.setActiveOutline(index, true);
  }

  private updateOutlineActiveBySourceScroll(): void {
    if (this.mode !== 'source' || performance.now() < this.outlineLockUntil) {
      return;
    }
    const textarea = this.sourceEditor;
    const style = window.getComputedStyle(textarea);
    const lineHeight = Number.parseFloat(style.lineHeight) || 14 * 1.7;
    const paddingTop = Number.parseFloat(style.paddingTop) || 48;
    const readingLine = (textarea.scrollTop + textarea.clientHeight * 0.3 - paddingTop) / lineHeight;
    let index = -1;
    for (let i = 0; i < this.sourceHeadings.length; i += 1) {
      if (this.sourceHeadings[i].line <= readingLine) {
        index = i;
      } else {
        break;
      }
    }
    if (index < 0 && this.sourceHeadings.length > 0) {
      index = 0;
    }
    this.setActiveOutline(index, true);
  }

  private onOutlineItemClick(index: number): void {
    if (this.mode === 'source') {
      const heading = this.sourceHeadings[index];
      if (!heading) {
        return;
      }
      const textarea = this.sourceEditor;
      const newlineIndex = this.sourceText.indexOf('\n', heading.pos);
      const lineText = this.sourceText.slice(heading.pos, newlineIndex < 0 ? undefined : newlineIndex);
      const textOffset = lineText.indexOf(heading.text);
      const caret = heading.pos + Math.max(0, textOffset);
      textarea.focus({ preventScroll: true });
      textarea.setSelectionRange(caret, caret);
      const style = window.getComputedStyle(textarea);
      const lineHeight = Number.parseFloat(style.lineHeight) || 14 * 1.7;
      const paddingTop = Number.parseFloat(style.paddingTop) || 48;
      const target = paddingTop + heading.line * lineHeight - textarea.clientHeight * 0.32;
      const max = Math.max(0, textarea.scrollHeight - textarea.clientHeight);
      this.outlineLockUntil = performance.now() + 550;
      textarea.scrollTo({
        top: Math.min(max, Math.max(0, target)),
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      });
      this.setActiveOutline(index, false);
      return;
    }

    const heading = this.headings[index];
    const editor = this.editor;
    if (!heading || !editor) {
      return;
    }
    this.outlineLockUntil = performance.now() + 700;
    this.cursorHeadingPos = heading.pos;
    this.setActiveOutline(index, true);
    editor.commands.focus(heading.pos + 1, { scrollIntoView: false });

    const dom = editor.view.nodeDOM(heading.pos);
    const pane = this.editorPane;
    if (dom instanceof HTMLElement) {
      const paneRect = pane.getBoundingClientRect();
      const domRect = dom.getBoundingClientRect();
      const absoluteTop = pane.scrollTop + (domRect.top - paneRect.top);
      const centered = absoluteTop - (pane.clientHeight - domRect.height) / 2;
      const max = Math.max(0, pane.scrollHeight - pane.clientHeight);
      pane.scrollTo({
        top: Math.min(max, Math.max(0, centered)),
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      });
    }
  }

  private onSourceScroll(): void {
    const tab = this.activeTab();
    if (!tab || this.mode !== 'source') {
      return;
    }
    tab.scrollTop = this.sourceEditor.scrollTop;
    this.scheduleWorkspacePersist();
  }

  private onPaneScroll(): void {
    const scrolled = this.editorPane.scrollTop > 2;
    this.titlebar.classList.toggle('is-scrolled', scrolled);
    const tab = this.activeTab();
    if (tab && this.mode === 'wysiwyg') {
      tab.scrollTop = this.editorPane.scrollTop;
      this.scheduleWorkspacePersist();
    }
    this.scheduleToolbarUpdate();
    if (this.mode !== 'wysiwyg' || !this.editor) {
      return;
    }
    if (performance.now() < this.outlineLockUntil) {
      return;
    }
    if (this.headings.length === 0) {
      this.setActiveOutline(-1);
      return;
    }

    const paneRect = this.editorPane.getBoundingClientRect();
    const cursorPos = this.cursorHeadingPos;
    if (cursorPos !== null) {
      const cursorIndex = this.headings.findIndex(h => h.pos === cursorPos);
      const dom = cursorIndex >= 0 ? this.editor.view.nodeDOM(cursorPos) : null;
      if (cursorIndex >= 0 && dom instanceof HTMLElement) {
        const rect = dom.getBoundingClientRect();
        const visible = rect.bottom > paneRect.top + 8 && rect.top < paneRect.bottom - 8;
        if (visible) {
          this.setActiveOutline(cursorIndex, true);
          return;
        }
      }
    }

    const readingLine = paneRect.top + Math.min(170, Math.max(90, this.editorPane.clientHeight * 0.28));
    let index = -1;
    for (let i = 0; i < this.headings.length; i += 1) {
      const dom = this.editor.view.nodeDOM(this.headings[i].pos);
      if (!(dom instanceof HTMLElement)) {
        continue;
      }
      if (dom.getBoundingClientRect().top <= readingLine) {
        index = i;
      } else {
        break;
      }
    }
    if (index < 0) {
      index = 0;
    }
    this.setActiveOutline(index, true);
  }

  private toast(message: string, kind: ToastKind = 'success'): void {
    notify(message, kind);
  }

  private focusEditor(): void {
    if (this.mode === 'source') {
      this.sourceEditor.focus({ preventScroll: true });
    } else {
      this.editor?.commands.focus();
    }
  }

  // ---------------------------------------------------------------------------
  // Editor clicks / external links / table toolbar
  // ---------------------------------------------------------------------------

  private onEditorClick(event: MouseEvent): void {
    const target = event.target as Element | null;
    const anchor = target?.closest?.('a');
    if (!anchor || !this.editorMount.contains(anchor)) {
      return;
    }
    // Never let the WebView navigate away from the document. Plain clicks only
    // move the caret; Ctrl/Cmd+Click is the single path that opens the link.
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) {
      const href = anchor.getAttribute('href') ?? '';
      void this.openExternalLink(href);
    }
  }

  private async openExternalLink(href: string): Promise<void> {
    const value = href.trim();
    if (!isExternalOpenableUrl(value)) {
      this.toast('无法打开此链接：仅支持 http、https 或 mailto 链接', 'error');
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

  private hideTableToolbar(): void {
    if (!this.tableToolbar.hidden) {
      this.tableToolbar.hidden = true;
    }
  }

  private scheduleToolbarUpdate(): void {
    if (this.toolbarRaf) {
      return;
    }
    this.toolbarRaf = window.requestAnimationFrame(() => {
      this.toolbarRaf = 0;
      this.updateTableToolbar();
    });
  }

  private updateTableToolbar(): void {
    if (this.mode !== 'wysiwyg' || !this.editor) {
      this.hideTableToolbar();
      return;
    }
    const editor = this.editor;
    const selection = editor.state.selection;
    let tableNode: import('@tiptap/pm/model').Node | null = null;
    let tablePos = -1;
    for (let depth = selection.$from.depth; depth > 0; depth -= 1) {
      const node = selection.$from.node(depth);
      if (node.type.name === 'table') {
        tableNode = node;
        tablePos = selection.$from.before(depth);
        break;
      }
    }
    if (!tableNode || tablePos < 0) {
      this.hideTableToolbar();
      return;
    }

    let tableElement: HTMLElement | null = null;
    try {
      const dom = editor.view.nodeDOM(tablePos);
      const element = dom instanceof HTMLElement ? dom : dom instanceof Element ? dom.parentElement : null;
      tableElement = element?.closest('table') ?? (element?.tagName === 'TABLE' ? (element as HTMLElement) : null);
    } catch {
      tableElement = null;
    }
    if (!tableElement) {
      const domAt = editor.view.domAtPos(selection.from).node;
      if (domAt instanceof Element) {
        tableElement = domAt.closest('table');
      } else if (domAt.parentElement) {
        tableElement = domAt.parentElement.closest('table');
      }
    }
    if (!tableElement) {
      this.hideTableToolbar();
      return;
    }

    const paneRect = this.editorPane.getBoundingClientRect();
    const anchor = (tableElement.closest('.tableWrapper') as HTMLElement | null) ?? tableElement;
    const rect = anchor.getBoundingClientRect();
    if (rect.bottom < paneRect.top || rect.top > paneRect.bottom || rect.right < paneRect.left || rect.left > paneRect.right) {
      this.hideTableToolbar();
      return;
    }

    const rows = tableNode.childCount;
    const cols = tableNode.firstChild?.childCount ?? 0;
    const deleteRowButton = this.tableToolbar.querySelector<HTMLButtonElement>('[data-table-action="deleteRow"]');
    const deleteColButton = this.tableToolbar.querySelector<HTMLButtonElement>('[data-table-action="deleteColumn"]');
    if (deleteRowButton) {
      deleteRowButton.disabled = rows <= 1;
    }
    if (deleteColButton) {
      deleteColButton.disabled = cols <= 1;
    }

    this.tableToolbar.hidden = false;
    this.tableToolbar.style.visibility = 'hidden';
    const width = this.tableToolbar.offsetWidth;
    const height = this.tableToolbar.offsetHeight;

    let top = rect.bottom + 8;
    if (top + height > paneRect.bottom - 6) {
      top = rect.top - height - 8;
    }
    if (top < paneRect.top + 4) {
      top = Math.min(rect.bottom + 8, paneRect.bottom - height - 6);
      top = Math.max(paneRect.top + 4, top);
    }
    let left = rect.right - width;
    left = Math.min(left, paneRect.right - width - 8);
    left = Math.max(paneRect.left + 8, left);
    left = Math.max(8, Math.min(left, window.innerWidth - width - 8));

    this.tableToolbar.style.top = `${Math.round(top)}px`;
    this.tableToolbar.style.left = `${Math.round(left)}px`;
    this.tableToolbar.style.visibility = 'visible';
  }

  private onTableToolbarClick(event: MouseEvent): void {
    const target = event.target as Element | null;
    const button = target?.closest<HTMLButtonElement>('[data-table-action]');
    if (!button || button.disabled) {
      return;
    }
    const editor = this.editor;
    if (!editor || this.mode !== 'wysiwyg') {
      return;
    }
    const action = button.dataset.tableAction;
    const chain = editor.chain().focus();
    switch (action) {
      case 'addRowAfter':
        chain.addRowAfter().run();
        break;
      case 'addColumnAfter':
        chain.addColumnAfter().run();
        break;
      case 'deleteRow':
        chain.deleteRow().run();
        break;
      case 'deleteColumn':
        chain.deleteColumn().run();
        break;
      case 'deleteTable':
        chain.deleteTable().run();
        break;
      default:
        return;
    }
    this.scheduleToolbarUpdate();
  }

  // ---------------------------------------------------------------------------
  // Menus and commands
  // ---------------------------------------------------------------------------

  private getMenuItemState(
    id: string,
    richOnly: boolean,
    checkable: boolean,
  ): { disabled: boolean; checked?: boolean } {
    if (richOnly && this.mode === 'source') {
      return { disabled: true, ...(checkable ? { checked: false } : {}) };
    }
    if (id === 'view.outline') {
      return { disabled: false, checked: this.state.outlineOpen };
    }
    if (id === 'view.source') {
      return { disabled: false, checked: this.mode === 'source' };
    }
    return { disabled: false };
  }

  private async handleMenuAction(id: string): Promise<void> {
    if (id.startsWith('edit.')) {
      await this.handleEditAction(id.slice(5));
      return;
    }
    if (id.startsWith('help.')) {
      if (id === 'help.shortcuts' || id === 'help.about') {
        const dialogs = await this.dialogsOrNotify();
        if (!dialogs) {
          return;
        }
        if (id === 'help.shortcuts') {
          dialogs.openShortcutsDialog(this.modalHost);
        } else {
          dialogs.openAboutDialog(this.modalHost);
        }
      }
      return;
    }
    if (id.startsWith('view.')) {
      if (id === 'view.outline') {
        this.setOutlineOpen(!this.state.outlineOpen, true);
      } else if (id === 'view.source') {
        this.toggleSourceMode();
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
          await this.openRecentFilesDialog();
          break;
        case 'file.save':
          await this.saveDocument();
          break;
        case 'file.saveAs':
          await this.saveDocument(true);
          break;
        case 'file.quit':
          await this.requestClose();
          break;
        default:
          break;
      }
      return;
    }

    // The local image resource manager works in both rich and source mode.
    // It is loaded on demand so the dialog bundle stays out of the entry chunk.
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
      case 'paragraph.codeBlock':
        chain().toggleCodeBlock().run();
        break;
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
    this.scheduleToolbarUpdate();
  }

  private async handleEditAction(action: string): Promise<void> {
    const editor = this.editor;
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

  private async pasteFromClipboardApi(): Promise<void> {
    try {
      const text = await navigator.clipboard.readText();
      if (!text) {
        return;
      }
      if (this.mode === 'source') {
        const textarea = this.sourceEditor;
        textarea.focus({ preventScroll: true });
        textarea.setRangeText(text, textarea.selectionStart, textarea.selectionEnd, 'end');
        this.handleSourceInput();
      } else if (this.editor) {
        if (looksLikeMarkdown(text)) {
          if (!insertMarkdownFromClipboard(this.editor, text)) {
            this.editor.chain().focus().insertContent(text).run();
          }
        } else {
          this.editor.chain().focus().insertContent(text).run();
        }
      }
    } catch {
      this.toast(`无法读取剪贴板，请按 ${formatShortcut('Ctrl+V')} 粘贴`, 'info');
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
    const $from = state.selection.$from;
    const parent = $from.parent;
    if (!parent.isTextblock) {
      return null;
    }
    const cursorOffset = $from.parentOffset;

    // Inspect inline children of the textblock. `doc.nodeAt` returns a whole
    // text node even when the position sits inside it, so adding nodeSize to
    // such a position overshoots the document; parent offsets are exact.
    const children: Array<{
      offset: number;
      end: number;
      link: import('@tiptap/pm/model').Mark | null;
    }> = [];
    parent.forEach((child, offset) => {
      const link = child.marks.find(mark => mark.type === linkType) ?? null;
      children.push({ offset, end: offset + child.nodeSize, link });
    });

    let targetIndex = -1;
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
    const parentStart = $from.start();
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
    const existing = this.findActiveLink();
    const { from, to, empty } = editor.state.selection;
    const selectedText = empty ? '' : editor.state.doc.textBetween(from, to, ' ', ' ');
    const docAtOpen = editor.state.doc;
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
      initialText: existing ? existing.text : selectedText,
      initialHref: existing ? existing.href : '',
      focus: existing || !empty ? 'href' : 'text',
    });

    const currentEditor = this.editor;
    if (!currentEditor) {
      return;
    }
    if (!result) {
      currentEditor.commands.focus();
      return;
    }
    if (result.action === 'remove') {
      if (existing) {
        currentEditor
          .chain()
          .focus()
          .setTextSelection({ from: existing.from, to: existing.to })
          .unsetLink()
          .run();
      } else {
        currentEditor.commands.focus();
      }
      return;
    }

    const { text, href } = result.values;
    if (!isSafeEditorHref(href)) {
      this.toast('无法添加此链接：仅支持 http、https、mailto 或相对地址', 'error');
      currentEditor.commands.focus();
      return;
    }

    const range = existing ? { from: existing.from, to: existing.to } : { from, to };
    const originalText = existing ? existing.text : selectedText;
    const keepMarkup = (existing !== null || !empty) && text === originalText;

    if (keepMarkup) {
      currentEditor
        .chain()
        .focus()
        .setTextSelection({ from: range.from, to: range.to })
        .setLink({ href })
        .run();
    } else {
      const replacement: JSONContent = {
        type: 'text',
        text,
        marks: [{ type: 'link', attrs: { href } }],
      };
      currentEditor
        .chain()
        .focus()
        .insertContentAt(
          empty && !existing ? range.from : { from: range.from, to: range.to },
          replacement,
        )
        .run();
    }
    this.scheduleToolbarUpdate();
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
    this.scheduleToolbarUpdate();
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
    let manager: typeof import('./ui/image-manager');
    try {
      manager = await import('./ui/image-manager');
    } catch (error) {
      this.toast(`无法打开图片资源：${toErrorMessage(error)}`, 'error');
      return;
    }
    // A slow chunk load must never replace a dialog opened in the meantime.
    if (this.modalHost.isOpen) {
      return;
    }
    const documentPath = this.activeTab()?.path ?? null;
    try {
      await manager.openImageManager(this.modalHost, {
        documentPath,
        // Always read the live document, never a snapshot taken at open time.
        getMarkdown: () => this.getCurrentMarkdown(),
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
      this.toast('引用已更新，但当前环境不支持原生撤销，无法用 Ctrl+Z 撤回', 'info');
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
    if (event.isComposing || event.keyCode === 229) {
      return;
    }
    if (this.modalHost.isOpen || this.menuBar.isOpen) {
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

    // Ctrl+P is never allowed to open a print dialog in the editor shell.
    if (code === 'KeyP' && !shift) {
      event.preventDefault();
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
        void this.closeTab(this.activeTabId);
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
      this.setOutlineOpen(!this.state.outlineOpen, true);
      return;
    }
    if (code === 'KeyS') {
      event.preventDefault();
      void this.saveDocument(shift);
      return;
    }
    if (code === 'KeyO' && !shift) {
      event.preventDefault();
      void this.openDocument();
      return;
    }
    if (code === 'KeyN' && !shift) {
      event.preventDefault();
      void this.newDocument();
      return;
    }
    if (code === 'KeyQ' && !shift) {
      event.preventDefault();
      void this.requestClose();
      return;
    }

    // Clipboard/undo shortcuts stay native inside the source textarea.
    if (inSourceTextarea && ['KeyZ', 'KeyY', 'KeyX', 'KeyC', 'KeyV', 'KeyA'].includes(code)) {
      return;
    }
    if (inSource) {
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
        case 'KeyK':
          event.preventDefault();
          editor.chain().focus().toggleCodeBlock().run();
          return;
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
          editor.chain().focus().redo().run();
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
          editor.chain().focus().undo().run();
          return;
        case 'KeyY':
          event.preventDefault();
          editor.chain().focus().redo().run();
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
