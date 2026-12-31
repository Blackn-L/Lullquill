import type { Editor } from '@tiptap/core';
import { MARKDOWN_EXTENSIONS, toErrorMessage } from '../bridge';
import { formatShortcut } from '../lib/platform';
import { normalizePathKey } from '../lib/workspace';
import {
  insertTextareaTextUndoable,
  type TextareaEditFallbackInfo,
  type TextareaEditResult,
} from '../editor/source-edit';
import {
  classifyClipboardContent,
  type ClipboardTextKind,
} from '../editor/clipboard-content';
import {
  createNativeImageGateway,
  imageErrorMessage,
  isTauriRuntime,
  type ImageAsset,
  type ImageGateway,
  type ImageToastKind,
} from './image-bridge';
import {
  DEFAULT_IMAGE_ALT,
  MAX_IMAGE_BYTES,
  areBytesEqual,
  collectDroppedImageFiles,
  encodeBase64,
  escapeMarkdownAlt,
  fileExtension,
  fileNameOfPath,
  formatAssetDestination,
  hasFileTransferPayload,
  imageAltFromFileName,
  isImageFilePath,
  sanitizeAltText,
} from './image-assets';

/**
 * Everything the image controller needs from the application shell. The
 * controller owns no document state; it reads the live document path, mode,
 * editor and textarea on demand so it survives editor remounts.
 */
export interface ImageAssetHost {
  getDocumentPath(): string | null;
  /**
   * Optional identity of the editing origin (for example the id of the active
   * tab). It is captured with every paste/drop; a pending import is discarded
   * if it changes while the save is in flight, even when the path, mode and
   * editor/textarea happen to look the same again by the time it finishes.
   */
  getDocumentId?(): string | null;
  /**
   * Optional interaction guard consulted before accepting any image paste,
   * drop or queued save/insert/open (including Tauri native drag-drop payloads).
   * Return true when the shell is owned by a modal dialog or other blocking
   * interaction: the gesture is ignored silently and nothing is saved or
   * inserted into the editor behind it. Omit the field for the legacy
   * always-open behaviour. Throwing is treated as blocked (fail closed).
   */
  isInteractionBlocked?(): boolean;
  /** Open a native drop's unique document paths in the order they were dropped. */
  openDroppedDocuments?: (paths: string[]) => Promise<void>;
  /**
   * Optional handler for editable text that shares a paste gesture with image
   * files, for example a Word/PowerPoint/Excel selection whose clipboard also
   * carries a preview bitmap. The controller has already claimed the event, so
   * the host inserts `text` (verbatim, with its line breaks) through the live
   * surface: plain paragraphs or the table pipeline in WYSIWYG, the undoable
   * native textarea edit in source mode. The content is classified before any
   * save-state or gateway check, so text pastes never ask to save first.
   * Hosts that omit the callback leave these gestures to the original editor
   * pipeline instead of importing the preview over the user's text.
   */
  insertClipboardText?(text: string, kind: ClipboardTextKind): void;
  getMode(): 'wysiwyg' | 'source';
  getEditor(): Editor | null;
  getSourceTextarea(): HTMLTextAreaElement | null;
  onToast(message: string, kind: ImageToastKind): void;
  /**
   * Optional override for the editor pane that accepts DOM drops. Defaults to
   * the element matching `#editor-pane` (resolved on every event).
   */
  dropTarget?: HTMLElement | null;
}

export interface ImageAssetControllerOptions {
  /** Injectable gateway; defaults to the Tauri desktop commands. */
  gateway?: ImageGateway;
  /**
   * Optional editor-pane element for DOM drops. `host.dropTarget` takes the
   * same shape; when neither is set, `#editor-pane` is resolved per event.
   */
  dropTarget?: HTMLElement | null;
  /**
   * Set to false to skip `getCurrentWebview().onDragDropEvent` registration.
   * DOM drag/drop stays active either way; this is mainly for tests/embeds.
   */
  enableNativeDrop?: boolean;
}

interface PreparedDestination {
  docPath: string;
  /** Origin token when the host exposes `getDocumentId`; undefined = unguarded. */
  documentId: string | null | undefined;
  mode: 'wysiwyg' | 'source';
  editor: Editor | null;
  textarea: HTMLTextAreaElement | null;
  /** Source-mode drops append at the end unless the textarea already has focus. */
  appendAtEnd: boolean;
}

type ImportOrigin = 'paste' | 'drop';

const MESSAGE_BROWSER_PREVIEW = '浏览器预览模式不支持保存本地图片';
const MESSAGE_EDITOR_UNAVAILABLE = '编辑器尚未就绪，无法插入图片';
const MESSAGE_DOCUMENT_CHANGED = '文档已变更，图片未插入';
const MESSAGE_INSERT_FAILED = '图片已保存，但插入编辑器失败';
const MESSAGE_SOURCE_UNDO_UNAVAILABLE = `图片已插入，但当前环境不支持原生撤销，无法用 ${formatShortcut('Ctrl+Z')} 撤回`;
const MESSAGE_TOO_LARGE = '图片超过 20 MB 大小限制，无法保存';

/** Only native filesystem paths may reach the host's document reader. */
function isDroppedDocumentPath(path: string): boolean {
  const absolute = /^(?:\/|[a-zA-Z]:[\\/]|\\\\)/.test(path);
  return absolute && !/[\\/\s]$/.test(path) && MARKDOWN_EXTENSIONS.includes(fileExtension(path));
}

/**
 * Self-contained paste/drop pipeline for local image assets.
 *
 * - Capture-phase `paste` on the document only claims a gesture that carries
 *   image files for the editable surface. Clipboard content is classified
 *   first: only real images are imported. When an Office-style preview
 *   accompanies editable text, the host inserts that text instead (plain or
 *   tabular); genuine web rich HTML and image-free pastes are left untouched
 *   for the original editor pipeline.
 * - DOM `dragover`/`drop` on the editor pane saves dropped files via
 *   `save_image_asset`; Tauri's native drag-drop listener imports real paths
 *   via `import_image_asset_file`. When the native listener is active DOM file
 *   drops are ignored so one gesture can never insert twice.
 * - Document drops use that same native listener and queue. A mixed drop
 *   opens documents without inserting images into either the old or new tab.
 */
export class ImageAssetController {
  private readonly gateway: ImageGateway;
  private readonly usingDefaultGateway: boolean;
  private queueTail: Promise<void> = Promise.resolve();
  private pendingCount = 0;
  private attached = false;
  private disposed = false;
  private nativeDragDropActive = false;
  private nativeGeneration = 0;
  private unlistenNative: (() => void) | null = null;

  constructor(
    private readonly host: ImageAssetHost,
    private readonly options: ImageAssetControllerOptions = {},
  ) {
    this.usingDefaultGateway = !options.gateway;
    this.gateway = options.gateway ?? createNativeImageGateway();
    this.attach();
  }

  /** Whether saves/imports can reach a gateway right now. */
  get canUseGateway(): boolean {
    return !this.usingDefaultGateway || isTauriRuntime();
  }

  /** True while an image import or native document drop is pending. */
  get isImporting(): boolean {
    return this.pendingCount > 0;
  }

  /** True once Tauri's native drag-drop listener is registered. */
  get isNativeDragDropActive(): boolean {
    return this.nativeDragDropActive;
  }

  /**
   * Resolves when all queued imports have settled. Mostly useful for tests and
   * for hosts that want to wait before switching documents.
   */
  whenIdle(): Promise<void> {
    return this.queueTail;
  }

  /** Register DOM listeners and (in Tauri) the native drag-drop listener. */
  attach(): void {
    if (this.attached || this.disposed) {
      return;
    }
    const doc = this.currentDocument();
    if (!doc) {
      return;
    }
    this.attached = true;
    doc.addEventListener('paste', this.handlePaste, true);
    doc.addEventListener('dragover', this.handleDragOver, true);
    doc.addEventListener('drop', this.handleDrop, true);
    void this.attachNativeDragDrop();
  }

  /** Remove every DOM listener and the Tauri listener; pending work stops. */
  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    const doc = this.currentDocument();
    if (this.attached && doc) {
      doc.removeEventListener('paste', this.handlePaste, true);
      doc.removeEventListener('dragover', this.handleDragOver, true);
      doc.removeEventListener('drop', this.handleDrop, true);
    }
    this.attached = false;
    this.nativeGeneration += 1;
    this.nativeDragDropActive = false;
    const unlisten = this.unlistenNative;
    this.unlistenNative = null;
    if (unlisten) {
      try {
        unlisten();
      } catch (error) {
        console.warn('[Lullquill] Failed to detach native drag-drop listener', error);
      }
    }
  }

  /**
   * Import already-resolved native paths (Tauri drag-drop payload). Public so
   * the native listener and tests share one entry point.
   */
  importNativePaths(paths: readonly string[]): Promise<void> {
    if (this.disposed || this.isInteractionBlocked() || !Array.isArray(paths)) {
      return Promise.resolve();
    }
    const images = new Set<string>();
    const documents: string[] = [];
    const seenDocuments = new Set<string>();
    for (const path of paths) {
      if (typeof path !== 'string' || path.includes('\0')) {
        continue;
      }
      if (isImageFilePath(path)) {
        images.add(path);
      } else if (this.host.openDroppedDocuments && isDroppedDocumentPath(path)) {
        const key = normalizePathKey(path);
        if (!seenDocuments.has(key)) {
          seenDocuments.add(key);
          documents.push(path);
        }
      }
    }
    if (documents.length > 0) {
      // Opening a document needs neither a saved destination nor an editor.
      return this.enqueue(async () => {
        if (this.isInteractionBlocked()) {
          return;
        }
        if (images.size > 0) {
          this.toast('本次仅打开文档。如需插入图片，请单独拖入。', 'info');
        }
        try {
          await this.host.openDroppedDocuments?.(documents);
        } catch (error) {
          if (!this.disposed && !this.isInteractionBlocked()) {
            this.toast(`打开失败：${toErrorMessage(error)}`, 'error');
          }
        }
      });
    }
    if (images.size === 0) {
      return Promise.resolve();
    }
    const snapshot = this.prepareDestination('drop');
    if (!snapshot) {
      return Promise.resolve();
    }
    return this.enqueue(() => this.processNativePaths(snapshot, [...images]));
  }

  /* ------------------------------------------------------------------------ */
  /* Event listeners                                                          */
  /* ------------------------------------------------------------------------ */

  private readonly handlePaste = (event: Event): void => {
    if (this.disposed || !this.attached) {
      return;
    }
    const paste = event as ClipboardEvent;
    const clipboard = paste.clipboardData as DataTransfer | null | undefined;
    if (!clipboard) {
      return;
    }
    if (!this.isInsideEditableSurface(paste.target)) return;
    const content = classifyClipboardContent(clipboard, this.host.getMode());
    if (content.kind === 'default' || content.kind === 'rich-html') {
      // No image files, or genuine web rich HTML (possibly alongside preview
      // files): the original ProseMirror / textarea paste pipeline owns it.
      return;
    }
    const textHandler = content.kind === 'image' ? null : this.host.insertClipboardText;
    if (content.kind !== 'image' && typeof textHandler !== 'function') {
      return;
    }
    // Own the gesture completely so ProseMirror / the textarea never receives
    // the preview image as text, HTML, or a second paste.
    paste.preventDefault();
    paste.stopPropagation();
    paste.stopImmediatePropagation();
    if (content.kind === 'image') {
      this.startFileImport(content.images, 'paste');
      return;
    }
    // Text that happens to share the clipboard with a picture preview is not
    // an image gesture: no gateway, no size check and no save-state gate.
    if (this.disposed || this.isInteractionBlocked()) {
      return;
    }
    try {
      textHandler?.call(this.host, content.text, content.kind);
    } catch (error) {
      console.warn('[Lullquill] Clipboard text paste handler failed', error);
    }
  };

  private readonly handleDragOver = (event: Event): void => {
    if (this.disposed || !this.attached || this.nativeDragDropActive) {
      return;
    }
    const drag = event as DragEvent;
    const transfer = drag.dataTransfer;
    if (!transfer || !hasFileTransferPayload(transfer)) {
      return;
    }
    if (!this.isDropTargetAllowed(drag.target)) {
      return;
    }
    // Without this the webview refuses the drop and navigates to the file.
    drag.preventDefault();
    try {
      transfer.dropEffect = 'copy';
    } catch {
      // Some webviews expose a read-only dropEffect; prevention is what matters.
    }
  };

  private readonly handleDrop = (event: Event): void => {
    if (this.disposed || !this.attached || this.nativeDragDropActive) {
      return;
    }
    const drop = event as DragEvent;
    // A DOM File has no trusted local path. Avoid navigating away from the
    // draft or importing the images from a mixed drop in browser preview.
    const hasDocument = this.host.openDroppedDocuments && Array.from(drop.dataTransfer?.files ?? [])
      .some(file => MARKDOWN_EXTENSIONS.includes(fileExtension(file.name)));
    const files = collectDroppedImageFiles(drop.dataTransfer);
    if (!hasDocument && files.length === 0) {
      return;
    }
    if (!this.isDropTargetAllowed(drop.target)) {
      return;
    }
    drop.preventDefault();
    drop.stopPropagation();
    drop.stopImmediatePropagation();
    if (hasDocument) {
      if (!this.isInteractionBlocked()) {
        this.toast('当前环境无法拖入文档，请使用桌面版的“打开”命令。', 'info');
      }
      return;
    }
    this.startFileImport(files, 'drop');
  };

  /* ------------------------------------------------------------------------ */
  /* Native Tauri drag-drop                                                   */
  /* ------------------------------------------------------------------------ */

  private async attachNativeDragDrop(): Promise<void> {
    if (this.options.enableNativeDrop === false || !isTauriRuntime()) {
      return;
    }
    const generation = (this.nativeGeneration += 1);
    try {
      const { getCurrentWebview } = await import('@tauri-apps/api/webview');
      const unlisten = await getCurrentWebview().onDragDropEvent(event => {
        if (this.disposed) {
          return;
        }
        if (event.payload.type === 'drop') {
          // Native drops are webview-wide, so they can arrive while a modal
          // dialog covers the editor. Ignore them completely until the host
          // reports that direct interaction with the editor is allowed again.
          if (this.isInteractionBlocked()) {
            return;
          }
          void this.importNativePaths(event.payload.paths);
        }
      });
      if (this.disposed || generation !== this.nativeGeneration) {
        try {
          unlisten();
        } catch (error) {
          console.warn('[Lullquill] Failed to detach stale native drag-drop listener', error);
        }
        return;
      }
      this.unlistenNative = unlisten;
      this.nativeDragDropActive = true;
    } catch (error) {
      if (generation === this.nativeGeneration) {
        this.nativeDragDropActive = false;
      }
      console.warn('[Lullquill] Native drag-drop unavailable; falling back to DOM drop.', error);
    }
  }

  /* ------------------------------------------------------------------------ */
  /* Destination / target resolution                                          */
  /* ------------------------------------------------------------------------ */

  private currentDocument(): Document | null {
    return typeof document !== 'undefined' ? document : null;
  }

  private toast(message: string, kind: ImageToastKind): void {
    try {
      this.host.onToast(message, kind);
    } catch (error) {
      console.warn('[Lullquill] Toast handler threw', error);
    }
  }

  /**
   * Read the host's optional modal/interaction guard. A throwing guard fails
   * closed so an unexpected host error cannot leak an image into a document
   * hidden behind an open dialog.
   */
  private isInteractionBlocked(): boolean {
    if (typeof this.host.isInteractionBlocked !== 'function') {
      return false;
    }
    try {
      return this.host.isInteractionBlocked() === true;
    } catch (error) {
      console.warn('[Lullquill] Image interaction guard threw; ignoring image gesture', error);
      return true;
    }
  }

  private prepareDestination(origin: ImportOrigin): PreparedDestination | null {
    // A modal dialog (manager, link dialog, unsaved confirmation, ...) owns
    // the interaction: ignore paste/drop silently instead of touching the
    // editor behind it. Hosts without the optional guard are unaffected.
    if (this.isInteractionBlocked()) {
      return null;
    }
    // Browser preview has no desktop gateway at all; saying "save first" there
    // would be misleading because browser preview cannot save documents either.
    if (!this.canUseGateway) {
      this.toast(MESSAGE_BROWSER_PREVIEW, 'info');
      return null;
    }
    const rawPath = this.host.getDocumentPath();
    const docPath = typeof rawPath === 'string' && rawPath.trim() ? rawPath : null;
    if (!docPath) {
      this.toast(
        origin === 'paste' ? '请先保存文档后再粘贴图片' : '请先保存文档后再拖入图片',
        'info',
      );
      return null;
    }

    // Snapshot the optional origin identity once, before any async work.
    const documentId =
      typeof this.host.getDocumentId === 'function' ? this.readDocumentId() : undefined;

    const mode = this.host.getMode();
    if (mode === 'source') {
      const textarea = this.host.getSourceTextarea();
      if (!textarea) {
        this.toast(MESSAGE_EDITOR_UNAVAILABLE, 'error');
        return null;
      }
      const active = typeof document !== 'undefined' ? document.activeElement : null;
      return {
        docPath,
        documentId,
        mode: 'source',
        editor: null,
        textarea,
        appendAtEnd: origin === 'drop' && active !== textarea,
      };
    }

    const editor = this.host.getEditor();
    if (!editor || editor.isDestroyed) {
      this.toast(MESSAGE_EDITOR_UNAVAILABLE, 'error');
      return null;
    }
    return {
      docPath,
      documentId,
      mode: 'wysiwyg',
      editor,
      textarea: null,
      appendAtEnd: false,
    };
  }

  /** Read the host's optional origin identity; an unavailable origin counts as null. */
  private readDocumentId(): string | null {
    try {
      const value = this.host.getDocumentId?.();
      return typeof value === 'string' ? value : null;
    } catch {
      return null;
    }
  }

  private isSnapshotCurrent(snapshot: PreparedDestination): boolean {
    if (this.disposed) {
      return false;
    }
    const rawPath = this.host.getDocumentPath();
    const docPath = typeof rawPath === 'string' && rawPath.trim() ? rawPath : null;
    if (docPath !== snapshot.docPath || this.host.getMode() !== snapshot.mode) {
      return false;
    }
    if (snapshot.documentId !== undefined && this.readDocumentId() !== snapshot.documentId) {
      // Closed/reopened tabs, recovered drafts or save-as can keep or restore
      // the same path while the origin is gone: never insert into that tab.
      return false;
    }
    if (snapshot.mode === 'source') {
      return this.host.getSourceTextarea() === snapshot.textarea;
    }
    const editor = this.host.getEditor();
    return editor === snapshot.editor && Boolean(editor) && !editor?.isDestroyed;
  }

  private ensureSnapshotCurrent(snapshot: PreparedDestination): boolean {
    if (this.isSnapshotCurrent(snapshot)) {
      return true;
    }
    if (!this.disposed) {
      this.toast(MESSAGE_DOCUMENT_CHANGED, 'info');
    }
    return false;
  }

  private getEditorDom(): HTMLElement | null {
    try {
      const editor = this.host.getEditor();
      if (!editor || editor.isDestroyed) {
        return null;
      }
      const view = (editor as unknown as { view?: { dom?: unknown } }).view;
      const dom = view?.dom;
      return typeof HTMLElement !== 'undefined' && dom instanceof HTMLElement ? dom : null;
    } catch {
      return null;
    }
  }

  private explicitDropTarget(): HTMLElement | null {
    return this.options.dropTarget ?? this.host.dropTarget ?? null;
  }

  private isInsideEditableSurface(target: EventTarget | null): boolean {
    if (!(target instanceof Node)) {
      return false;
    }
    const roots: Node[] = [];
    const explicitDropTarget = this.explicitDropTarget();
    if (explicitDropTarget) {
      roots.push(explicitDropTarget);
    }
    const doc = this.currentDocument();
    const pane = doc?.getElementById('editor-pane');
    if (pane) {
      roots.push(pane);
    }
    const editorDom = this.getEditorDom();
    if (editorDom) {
      roots.push(editorDom);
    }
    const textarea = this.host.getSourceTextarea();
    if (textarea) {
      roots.push(textarea);
    }
    return roots.some(root => root === target || root.contains(target));
  }

  private isDropTargetAllowed(target: EventTarget | null): boolean {
    if (!(target instanceof Node)) {
      return false;
    }
    const explicit = this.explicitDropTarget();
    if (explicit) {
      return explicit === target || explicit.contains(target);
    }
    // Without an explicit pane require the event to originate from the editor
    // pane (when present) or another editable surface.
    return this.isInsideEditableSurface(target);
  }

  /* ------------------------------------------------------------------------ */
  /* Queue and insertion                                                      */
  /* ------------------------------------------------------------------------ */

  private enqueue(task: () => Promise<void>): Promise<void> {
    this.pendingCount += 1;
    const run = this.queueTail
      .then(async () => {
        if (this.disposed) {
          return;
        }
        try {
          await task();
        } catch (error) {
          console.error('[Lullquill] Image import task failed', error);
        }
      })
      .finally(() => {
        this.pendingCount = Math.max(0, this.pendingCount - 1);
      });
    this.queueTail = run;
    return run;
  }

  private startFileImport(files: File[], origin: ImportOrigin): void {
    if (this.disposed || files.length === 0) {
      return;
    }
    const snapshot = this.prepareDestination(origin);
    if (!snapshot) {
      return;
    }
    void this.enqueue(() => this.processFiles(snapshot, files, origin));
  }

  private async processFiles(
    snapshot: PreparedDestination,
    files: File[],
    origin: ImportOrigin,
  ): Promise<void> {
    type PreparedFile = { file: File; bytes?: Uint8Array; readError?: unknown };
    const entries: PreparedFile[] = [];

    // A single logical clipboard image can still reach this point as several
    // File candidates (mirror snapshots with unstable lastModified or multiple
    // encoded representations). For multi-candidate pastes read each payload
    // once and drop only candidates whose actual bytes are identical. Distinct
    // files stay in order; drops and single-file pastes use the original path.
    if (origin === 'paste' && files.length > 1) {
      const uniquePayloads: Uint8Array[] = [];
      for (const file of files) {
        if (this.disposed || this.isInteractionBlocked()) {
          return;
        }
        if (typeof file.size === 'number' && file.size > MAX_IMAGE_BYTES) {
          entries.push({ file });
          continue;
        }
        try {
          const buffer = await file.arrayBuffer();
          if (this.disposed || this.isInteractionBlocked()) {
            return;
          }
          const bytes = new Uint8Array(buffer);
          if (uniquePayloads.some(existing => areBytesEqual(existing, bytes))) {
            continue;
          }
          uniquePayloads.push(bytes);
          entries.push({ file, bytes });
        } catch (error) {
          entries.push({ file, readError: error ?? new Error('读取剪贴板图片失败') });
        }
      }
    } else {
      for (const file of files) {
        entries.push({ file });
      }
    }

    for (const entry of entries) {
      const { file } = entry;
      if (this.disposed || this.isInteractionBlocked() || !this.ensureSnapshotCurrent(snapshot)) {
        return;
      }
      if (typeof file.size === 'number' && file.size > MAX_IMAGE_BYTES) {
        this.toast(MESSAGE_TOO_LARGE, 'error');
        continue;
      }
      try {
        let bytes: Uint8Array;
        if (entry.bytes) {
          bytes = entry.bytes;
          if (!this.ensureSnapshotCurrent(snapshot)) {
            return;
          }
        } else if (entry.readError !== undefined) {
          throw entry.readError;
        } else {
          const buffer = await file.arrayBuffer();
          if (this.disposed || this.isInteractionBlocked()) {
            return;
          }
          if (!this.ensureSnapshotCurrent(snapshot)) {
            return;
          }
          bytes = new Uint8Array(buffer);
        }
        const dataBase64 = encodeBase64(bytes);
        const asset = await this.gateway.saveImageAsset(
          snapshot.docPath,
          dataBase64,
          file.name || undefined,
        );
        if (this.disposed || this.isInteractionBlocked()) {
          return;
        }
        if (!this.ensureSnapshotCurrent(snapshot)) {
          return;
        }
        const alt = imageAltFromFileName(file.name || asset?.fileName || '');
        this.insertAsset(snapshot, asset, alt);
      } catch (error) {
        if (this.disposed) {
          return;
        }
        this.toast(`图片保存失败：${imageErrorMessage(error)}`, 'error');
      }
    }
  }

  private async processNativePaths(snapshot: PreparedDestination, paths: string[]): Promise<void> {
    for (const sourcePath of paths) {
      if (this.disposed || this.isInteractionBlocked() || !this.ensureSnapshotCurrent(snapshot)) {
        return;
      }
      try {
        const asset = await this.gateway.importImageAssetFile(snapshot.docPath, sourcePath);
        if (this.disposed || this.isInteractionBlocked()) {
          return;
        }
        if (!this.ensureSnapshotCurrent(snapshot)) {
          return;
        }
        const alt = imageAltFromFileName(
          (asset && typeof asset.fileName === 'string' && asset.fileName) || fileNameOfPath(sourcePath),
        );
        this.insertAsset(snapshot, asset, alt);
      } catch (error) {
        if (this.disposed) {
          return;
        }
        this.toast(`图片导入失败：${imageErrorMessage(error)}`, 'error');
      }
    }
  }

  private insertAsset(snapshot: PreparedDestination, asset: ImageAsset, altInput: string): void {
    const relativePath = asset && typeof asset.relativePath === 'string'
      ? asset.relativePath.trim()
      : '';
    if (!relativePath) {
      this.toast('图片已保存，但资源路径无效', 'error');
      return;
    }
    const alt = sanitizeAltText(altInput) || DEFAULT_IMAGE_ALT;

    if (snapshot.mode === 'source') {
      const textarea = snapshot.textarea;
      if (!textarea) {
        this.toast(MESSAGE_EDITOR_UNAVAILABLE, 'error');
        return;
      }
      if (snapshot.appendAtEnd) {
        // Drops append at the end when the textarea is not focused. The
        // undoable helper focuses it for the native edit and restores the
        // previously focused element afterwards.
        const end = textarea.value.length;
        textarea.setSelectionRange(end, end);
        snapshot.appendAtEnd = false;
      }
      const syntax = `![${escapeMarkdownAlt(alt)}](${formatAssetDestination(relativePath)})`;
      // Native execCommand('insertText') keeps prior typing history and emits
      // the single bubbling input event the app's source pipeline listens to.
      // setRangeText is only an explicit opt-in fallback for engines without
      // that pipeline; onFallback reports the loss of undo support below.
      let outcome: TextareaEditResult | null = null;
      let fallbackInfo: TextareaEditFallbackInfo | null = null;
      try {
        outcome = insertTextareaTextUndoable(textarea, syntax, {
          fallback: 'setRangeText',
          onFallback: info => {
            fallbackInfo = info;
          },
        });
      } catch (error) {
        console.warn('[Lullquill] Source image insertion failed', error);
        outcome = null;
      }
      if (!outcome || !outcome.applied) {
        this.notifySourceInsertFailure(syntax, fallbackInfo);
        return;
      }
      if (!outcome.undoable) {
        // The image and its Markdown are in place (and the input event already
        // ran); only Ctrl+Z support is missing, so warn instead of failing.
        this.toast(MESSAGE_SOURCE_UNDO_UNAVAILABLE, 'info');
      }
      return;
    }

    const editor = snapshot.editor;
    if (!editor || editor.isDestroyed) {
      this.toast(MESSAGE_EDITOR_UNAVAILABLE, 'error');
      return;
    }
    let inserted = false;
    try {
      inserted = editor.chain().focus().setImage({ src: relativePath, alt }).run();
    } catch (error) {
      console.warn('[Lullquill] Failed to insert pasted image', error);
      inserted = false;
    }
    if (!inserted) {
      this.toast(MESSAGE_INSERT_FAILED, 'error');
    }
  }

  /**
   * The image file is already on disk when insertion into the source textarea
   * is refused. Explain that it was saved and give the exact Markdown (with
   * its document-relative asset path) the user can insert manually.
   */
  private notifySourceInsertFailure(
    syntax: string,
    info: TextareaEditFallbackInfo | null,
  ): void {
    const detail =
      info?.reason === 'read-only' || info?.reason === 'disabled'
        ? '源码编辑区当前不可编辑'
        : '当前环境无法写入源码编辑区';
    this.toast(`图片已保存，但无法插入源码编辑器（${detail}）。请手动插入：${syntax}`, 'error');
  }
}
