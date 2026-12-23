import { Editor, type JSONContent } from '@tiptap/core';
import { desktop, toErrorMessage } from './bridge';
import { createEditorExtensions } from './editor/extensions';
import { insertMarkdownFromClipboard } from './editor/paste';
import { icon, logoSvg, type IconName } from './lib/icons';
import {
  extractSourceHeadings,
  looksLikeMarkdown,
  normalizeMarkdown,
  type OutlineHeading,
  type SourceHeading,
} from './lib/markdown';
import { countTextStats, formatStats, type TextStats } from './lib/text';
import {
  defaultSaveFileName,
  dirNameFromPath,
  fileNameFromPath,
  isExternalOpenableUrl,
  isSafeEditorHref,
} from './lib/url';
import { WELCOME_MARKDOWN } from './lib/welcome';
import {
  confirmUnsaved,
  openAboutDialog,
  openImageDialog,
  openLinkDialog,
  openShortcutsDialog,
} from './ui/dialogs';
import { MenuBar } from './ui/menubar';
import { ModalHost } from './ui/modal';

type EditorMode = 'wysiwyg' | 'source';
type ToastKind = 'success' | 'info' | 'error';

interface DocumentState {
  path: string | null;
  title: string;
  baselineMarkdown: string;
  isDirty: boolean;
  mode: EditorMode;
  outlineOpen: boolean;
  isMaximized: boolean;
  stats: TextStats;
}

interface ActiveLinkInfo {
  from: number;
  to: number;
  href: string;
  text: string;
}

interface DevApi {
  readonly editor: Editor | null;
  getMarkdown(): string;
  getState(): DocumentState & { sourceText: string; headings: Array<{ level: number; text: string; pos: number }> };
}

declare global {
  interface Window {
    __lullquill?: DevApi;
  }
}

const OUTLINE_STORAGE_KEY = 'lullquill.outline.open';
const TOAST_DURATION: Record<ToastKind, number> = { success: 2400, info: 2400, error: 4000 };

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export class LullquillApp {
  private readonly modalHost: ModalHost;
  private readonly menuBar: MenuBar;

  private readonly shell: HTMLElement;
  private readonly titlebar: HTMLElement;
  private readonly titlebarDoc: HTMLElement;
  private readonly docTitle: HTMLElement;
  private readonly dirtyDot: HTMLElement;
  private readonly outlineToggle: HTMLButtonElement;
  private readonly winMin: HTMLButtonElement;
  private readonly winMax: HTMLButtonElement;
  private readonly winClose: HTMLButtonElement;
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
  private readonly toastRegion: HTMLElement;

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
  };
  private sourceText = '';
  private headings: OutlineHeading[] = [];
  private sourceHeadings: SourceHeading[] = [];
  private outlineSignature = '';
  private activeOutlineIndex = -1;
  private cursorHeadingPos: number | null = null;
  private outlineLockUntil = 0;
  private savePromise: Promise<boolean> | null = null;
  private closeRequestActive = false;
  private toastTimer: number | null = null;
  private toolbarRaf = 0;
  private unlisteners: Array<() => void> = [];
  private disposers: Array<() => void> = [];

  constructor(private readonly root: HTMLElement) {
    this.root.innerHTML = this.shellTemplate();

    this.shell = this.must('#app-shell');
    this.titlebar = this.must('#titlebar');
    this.titlebarDoc = this.must('#titlebar-doc');
    this.docTitle = this.must('#doc-title');
    this.dirtyDot = this.must('#dirty-dot');
    this.outlineToggle = this.must<HTMLButtonElement>('#outline-toggle');
    this.winMin = this.must<HTMLButtonElement>('#win-min');
    this.winMax = this.must<HTMLButtonElement>('#win-max');
    this.winClose = this.must<HTMLButtonElement>('#win-close');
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
    this.toastRegion = this.must('#toast-region');

    this.modalHost = new ModalHost(this.must('#modal-root'));
    this.menuBar = new MenuBar({
      container: this.must('#menubar'),
      getItemState: item => this.getMenuItemState(item.id ?? '', Boolean(item.richOnly), Boolean(item.checkable)),
      onAction: id => {
        void this.handleMenuAction(id);
      },
    });

    this.bindEvents();
    this.restoreOutlinePreference();
    this.applyModeUi();
    this.loadDocument({ path: null, title: '未命名', markdown: WELCOME_MARKDOWN });
    this.exposeDevApi();
    void this.initializeDesktop();
  }

  // ---------------------------------------------------------------------------
  // DOM scaffolding
  // ---------------------------------------------------------------------------

  private shellTemplate(): string {
    return `
<div class="app-shell" id="app-shell" data-mode="wysiwyg">
  <header class="titlebar" id="titlebar">
    <div class="titlebar__brand">
      <span class="brand-mark" aria-hidden="true">${logoSvg(22, 'lq-title')}</span>
      <nav class="menubar" id="menubar" role="menubar" aria-label="应用菜单"></nav>
    </div>
    <div class="titlebar__doc" id="titlebar-doc">
      <span class="doc-dirty-dot" id="dirty-dot" aria-hidden="true" hidden></span>
      <span class="doc-title" id="doc-title">未命名</span>
    </div>
    <div class="titlebar__actions">
      <button type="button" class="icon-button titlebar__outline-toggle" id="outline-toggle" aria-label="切换大纲" title="大纲 (Ctrl+Shift+L)" aria-pressed="false">${icon('outline', 18)}</button>
      <div class="window-controls" role="group" aria-label="窗口控制">
        <button type="button" class="win-btn" id="win-min" aria-label="最小化窗口" title="最小化">${icon('minimize', 15)}</button>
        <button type="button" class="win-btn" id="win-max" aria-label="最大化窗口" title="最大化">${icon('maximize', 14)}</button>
        <button type="button" class="win-btn win-btn--close" id="win-close" aria-label="关闭窗口" title="关闭">${icon('close', 15)}</button>
      </div>
    </div>
  </header>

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

    <main class="editor-pane" id="editor-pane">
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
      <span class="theme-tag" id="theme-tag"><span class="theme-tag__dot" aria-hidden="true"></span>GitHub 主题</span>
      <span class="statusbar__sep statusbar__sep--theme" aria-hidden="true"></span>
      <button type="button" class="source-toggle" id="source-toggle" aria-pressed="false" title="源码模式 (Ctrl+/)">
        <span class="source-toggle__icon" id="source-toggle-icon">${icon('source', 14)}</span>
        <span id="source-toggle-label">源码模式</span>
        <kbd>Ctrl+/</kbd>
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

  <div class="toast-region" id="toast-region" aria-live="polite" aria-atomic="true"></div>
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
    try {
      const offMax = await desktop.onWindowMaximized(maximized => this.setMaximized(maximized));
      this.unlisteners.push(offMax);
    } catch (error) {
      console.warn('[Lullquill] Unable to listen for maximize changes', error);
    }
    try {
      const startupFile = await desktop.getStartupFile();
      if (startupFile) {
        await this.openStartupFile(startupFile);
      }
    } catch (error) {
      this.toast(`读取启动文件失败：${toErrorMessage(error)}`, 'error');
    }
  }

  private async openStartupFile(path: string): Promise<void> {
    try {
      const file = await desktop.readMarkdownFile(path);
      this.loadDocument({
        path: file.path || path,
        title: file.name || fileNameFromPath(file.path || path),
        markdown: file.content,
      });
    } catch (error) {
      this.toast(`打开失败：${toErrorMessage(error)}`, 'error');
    }
  }

  private setMaximized(maximized: boolean): void {
    this.state.isMaximized = maximized;
    this.winMax.innerHTML = icon(maximized ? 'restore' : 'maximize', 14);
    const label = maximized ? '还原窗口' : '最大化窗口';
    this.winMax.setAttribute('aria-label', label);
    this.winMax.title = maximized ? '还原' : '最大化';
    this.winMax.dataset.state = maximized ? 'restored' : 'maximized';
  }

  // ---------------------------------------------------------------------------
  // Event wiring
  // ---------------------------------------------------------------------------

  private bindEvents(): void {
    this.on(window, 'keydown', this.onGlobalKeyDown, true);
    this.on(window, 'resize', () => {
      this.scheduleToolbarUpdate();
    });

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

    this.on(this.outlineToggle, 'click', () => this.setOutlineOpen(!this.state.outlineOpen, true));
    this.on(this.outlineClose, 'click', () => this.setOutlineOpen(false, true));
    this.on(this.winMin, 'click', () => void this.minimizeWindow());
    this.on(this.winMax, 'click', () => void this.toggleMaximize());
    this.on(this.winClose, 'click', () => void this.requestClose());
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
    this.on(this.sourceEditor, 'keyup', () => this.updateOutlineActiveByCaret());
    this.on(this.sourceEditor, 'click', () => this.updateOutlineActiveByCaret());
    this.on(this.sourceEditor, 'scroll', () => this.updateOutlineActiveBySourceScroll(), { passive: true });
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
          this.syncFromEditor();
        }
      },
      onSelectionUpdate: ({ editor: updated }) => {
        if (this.editor === updated && this.mode === 'wysiwyg') {
          this.updateOutlineActiveByCursor();
          this.scheduleToolbarUpdate();
        }
      },
    });
    this.editor = editor;
  }

  private loadDocument(options: { path: string | null; title: string; markdown: string }): void {
    this.menuBar.close(false);
    this.mode = 'wysiwyg';
    this.sourceText = '';
    this.applyModeUi();

    const normalized = normalizeMarkdown(options.markdown);
    const baseDir = options.path ? dirNameFromPath(options.path) || null : null;
    this.mountEditor(normalized, baseDir);

    this.state.path = options.path;
    this.state.title = options.title || '未命名';
    this.state.baselineMarkdown = this.getRichMarkdown();
    this.sourceEditor.value = '';
    this.editorPane.scrollTop = 0;
    this.syncFromEditor();
    this.focusEditor();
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

  private editorPlainText(): string {
    if (!this.editor) {
      return '';
    }
    const doc = this.editor.state.doc;
    return doc.textBetween(0, doc.content.size, '\n', ' ');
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
      return doc.textBetween(0, doc.content.size, '\n', ' ');
    } catch {
      return source;
    }
  }

  private recomputeDirty(): void {
    this.state.isDirty = this.getCurrentMarkdown() !== this.state.baselineMarkdown;
  }

  /** Refresh title/status/outline after any change in rich mode. */
  private syncFromEditor(): void {
    if (!this.editor) {
      return;
    }
    this.recomputeDirty();
    this.state.stats = countTextStats(this.editorPlainText());
    this.headings = this.extractHeadings();
    this.refreshOutline();
    this.updateOutlineActiveByCursor();
    this.renderTitle();
    this.renderStatus();
    this.scheduleToolbarUpdate();
  }

  private extractHeadings(): OutlineHeading[] {
    const headings: OutlineHeading[] = [];
    if (!this.editor) {
      return headings;
    }
    this.editor.state.doc.descendants((node, pos) => {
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

  private async confirmUnsavedIfNeeded(): Promise<boolean> {
    if (!this.state.isDirty) {
      return true;
    }
    const choice = await confirmUnsaved(this.modalHost, this.state.title);
    if (choice === 'cancel') {
      return false;
    }
    if (choice === 'save') {
      return await this.saveDocument();
    }
    return true;
  }

  private async saveDocument(forceDialog = false): Promise<boolean> {
    if (this.savePromise) {
      return this.savePromise;
    }

    const run = async (): Promise<boolean> => {
      if (!desktop.isTauri) {
        this.toast('浏览器预览模式暂不支持保存文件，请在 Lullquill 桌面应用中使用。', 'info');
        return false;
      }
      if (!this.editor) {
        return false;
      }

      const savingInSource = this.mode === 'source';
      const markdown = savingInSource ? normalizeMarkdown(this.sourceText) : this.getRichMarkdown();

      let targetPath = this.state.path;
      if (forceDialog || !targetPath) {
        const defaultName = defaultSaveFileName(this.state.title);
        let chosen: string | null;
        try {
          chosen = await desktop.pickSaveFile(defaultName);
        } catch (error) {
          this.toast(`保存失败：${toErrorMessage(error)}`, 'error');
          return false;
        }
        if (!chosen) {
          return false;
        }
        targetPath = chosen;
      }

      try {
        const finalPath = await desktop.writeMarkdownFile(targetPath, markdown);
        this.state.path = finalPath;
        this.state.title = fileNameFromPath(finalPath) || this.state.title;
        this.state.baselineMarkdown = markdown;
        // The document may have changed while the native write was in flight.
        this.recomputeDirty();
        this.renderTitle();
        this.renderStatus();
        this.toast('已保存', 'success');
        return true;
      } catch (error) {
        this.toast(`保存失败：${toErrorMessage(error)}`, 'error');
        return false;
      }
    };

    this.savePromise = run().finally(() => {
      this.savePromise = null;
    });
    return this.savePromise;
  }

  private async newDocument(): Promise<void> {
    if (this.closeRequestActive) {
      return;
    }
    if (!(await this.confirmUnsavedIfNeeded())) {
      return;
    }
    this.loadDocument({ path: null, title: '未命名', markdown: '' });
  }

  private async openDocument(): Promise<void> {
    if (this.closeRequestActive) {
      return;
    }
    if (!desktop.isTauri) {
      this.toast('浏览器预览模式不支持打开本地文件，请在 Lullquill 桌面应用中使用。', 'info');
      return;
    }
    if (!(await this.confirmUnsavedIfNeeded())) {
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

    try {
      const file = await desktop.readMarkdownFile(path);
      this.loadDocument({
        path: file.path || path,
        title: file.name || fileNameFromPath(file.path || path),
        markdown: file.content,
      });
    } catch (error) {
      // Keep the current document exactly as it was when reading fails.
      this.toast(`打开失败：${toErrorMessage(error)}`, 'error');
    }
  }

  private async requestClose(): Promise<void> {
    if (this.closeRequestActive) {
      return;
    }
    this.closeRequestActive = true;
    try {
      // A system close request wins over an open link/image/help dialog.
      if (this.modalHost.isOpen) {
        this.modalHost.close(false);
      }
      this.menuBar.close(false);
      if (this.state.isDirty) {
        const choice = await confirmUnsaved(this.modalHost, this.state.title);
        if (choice === 'cancel') {
          return;
        }
        if (choice === 'save') {
          const saved = await this.saveDocument();
          if (!saved) {
            return;
          }
        }
      }
      await this.forceCloseApp();
    } finally {
      this.closeRequestActive = false;
    }
  }

  private async forceCloseApp(): Promise<void> {
    this.menuBar.close(false);
    if (!desktop.isTauri) {
      this.toast('浏览器预览模式无法关闭窗口，请在 Lullquill 桌面应用中使用。', 'info');
      return;
    }
    try {
      await desktop.forceClose();
    } catch (error) {
      this.toast(`无法关闭窗口：${toErrorMessage(error)}`, 'error');
    }
  }

  // ---------------------------------------------------------------------------
  // Window commands
  // ---------------------------------------------------------------------------

  private async minimizeWindow(): Promise<void> {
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
    this.mode = 'source';
    this.sourceText = normalizeMarkdown(this.editor.getMarkdown());
    this.sourceEditor.value = this.sourceText;
    this.applyModeUi();
    this.sourceEditor.scrollTop = 0;
    this.sourceEditor.setSelectionRange(0, 0);
    this.recomputeDirty();
    this.state.stats = countTextStats(this.sourcePlainText(this.sourceText));
    this.sourceHeadings = extractSourceHeadings(this.sourceText);
    this.refreshOutline();
    this.renderTitle();
    this.renderStatus();
    this.sourceEditor.focus({ preventScroll: true });
    this.updateTableToolbar();
  }

  private exitSourceMode(): void {
    if (this.mode !== 'source' || !this.editor) {
      return;
    }
    const markdown = normalizeMarkdown(this.sourceText);
    this.mode = 'wysiwyg';
    this.applyModeUi();
    this.mountEditor(markdown, this.state.path ? dirNameFromPath(this.state.path) || null : null);
    this.sourceText = '';
    this.sourceEditor.value = '';
    this.editorPane.scrollTop = 0;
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
    this.sourceToggle.title = isSource ? '返回所见即所得 (Ctrl+/)' : '源码模式 (Ctrl+/)';
    this.sourceToggleLabel.textContent = isSource ? '返回所见即所得' : '源码模式';
    this.sourceToggleIcon.innerHTML = icon(isSource ? 'paragraph' : 'source', 14);
    if (!isSource) {
      this.updateTableToolbar();
    } else {
      this.hideTableToolbar();
    }
  }

  private handleSourceInput(): void {
    if (this.mode !== 'source') {
      return;
    }
    this.sourceText = this.sourceEditor.value;
    this.recomputeDirty();
    this.state.stats = countTextStats(this.sourcePlainText(this.sourceText));
    this.sourceHeadings = extractSourceHeadings(this.sourceText);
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
    this.state.outlineOpen = open;
    this.outlineEl.classList.toggle('is-open', open);
    this.outlineEl.setAttribute('aria-hidden', open ? 'false' : 'true');
    if (open) {
      this.outlineEl.removeAttribute('inert');
    } else {
      this.outlineEl.setAttribute('inert', '');
    }
    this.outlineToggle.setAttribute('aria-pressed', open ? 'true' : 'false');
    this.outlineToggle.classList.toggle('is-active', open);
  }

  private setOutlineOpen(open: boolean, userInitiated = false): void {
    if (this.state.outlineOpen === open) {
      if (userInitiated) {
        this.focusEditor();
      }
      return;
    }
    this.state.outlineOpen = open;
    this.outlineEl.classList.toggle('is-open', open);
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

  private onPaneScroll(): void {
    const scrolled = this.editorPane.scrollTop > 2;
    this.titlebar.classList.toggle('is-scrolled', scrolled);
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
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    this.toastRegion.innerHTML = '';
    const toast = document.createElement('div');
    toast.className = `toast toast--${kind}`;
    toast.setAttribute('role', 'status');
    const iconName: IconName = kind === 'success' ? 'check' : kind === 'error' ? 'error' : 'info';
    const iconSpan = document.createElement('span');
    iconSpan.className = 'toast__icon';
    iconSpan.innerHTML = icon(iconName, 16);
    const textSpan = document.createElement('span');
    textSpan.className = 'toast__text';
    textSpan.textContent = message;
    toast.append(iconSpan, textSpan);
    this.toastRegion.appendChild(toast);

    const duration = TOAST_DURATION[kind];
    this.toastTimer = window.setTimeout(() => {
      toast.classList.add('is-leaving');
      window.setTimeout(() => toast.remove(), 160);
      this.toastTimer = null;
    }, duration);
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
      if (id === 'help.shortcuts') {
        openShortcutsDialog(this.modalHost);
      } else if (id === 'help.about') {
        openAboutDialog(this.modalHost);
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
      this.toast('无法读取剪贴板，请按 Ctrl+V 粘贴', 'info');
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
    const existing = this.findActiveLink();
    const { from, to, empty } = editor.state.selection;
    const selectedText = empty ? '' : editor.state.doc.textBetween(from, to, ' ', ' ');

    const result = await openLinkDialog(this.modalHost, {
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
    if (!this.editor || this.mode !== 'wysiwyg') {
      return;
    }
    const result = await openImageDialog(this.modalHost);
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

    // Ctrl+P is never allowed to open a print dialog in the editor shell.
    if (code === 'KeyP' && !shift) {
      event.preventDefault();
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
