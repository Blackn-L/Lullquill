import { Channel, invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { open, save } from '@tauri-apps/plugin-dialog';
import { MARKDOWN_EXTENSIONS } from './lib/file-name';

// Re-exported for existing `@/bridge` consumers; the list lives with the
// file-name validation helpers so the picker and rename dialog cannot drift.
export { MARKDOWN_EXTENSIONS };

export interface MarkdownFile {
  path: string;
  name: string;
  content: string;
  /** Fingerprint of the exact bytes decoded into content, before newline conversion. */
  fingerprint: string;
  modifiedMs: number | null;
}

export interface PrintLayout {
  widthMm: number;
  heightMm: number;
  marginMm: number;
  pageNumbers: boolean;
}

/** One Markdown document directly inside a folder (native listing entry). */
export interface FolderMarkdownFile {
  path: string;
  name: string;
}

/** Read-only listing of the active document's folder from `list_folder_markdown_files`. */
export interface FolderListing {
  /** Absolute parent directory (lexically normalized, symlinks not resolved). */
  directory: string;
  /** Folder display name; roots such as `C:\` fall back to their full root text. */
  directoryName: string;
  files: FolderMarkdownFile[];
}

export interface NativeTextStats {
  words: number;
  chars: number;
}

export interface NativeSourceHeading {
  level: number;
  text: string;
  line: number;
  /** UTF-16 code-unit offset, directly usable with textarea.setSelectionRange. */
  pos: number;
}

export interface NativeSourceAnalysis {
  stats: NativeTextStats;
  headings: NativeSourceHeading[];
  normalized: string;
}

/** A local autosave recovery draft. `id` is the owning workspace tab id. */
export interface RecoverySnapshot {
  id: string;
  path: string | null;
  title: string;
  content: string;
  updatedAt: number;
}

/** Cheap on-disk identity used for external-change detection and checked saves. */
export interface FileStamp {
  path: string;
  exists: boolean;
  fingerprint: string | null;
  size: number | null;
  modifiedMs: number | null;
}

export interface WrittenFileResult {
  status: 'written';
  path: string;
  fingerprint: string;
}

export interface ConflictingFileResult {
  status: 'conflict';
  current: FileStamp;
}

export type CheckedWriteResult = WrittenFileResult | ConflictingFileResult;

export interface CheckedWriteArgs {
  path: string;
  content: string;
  expectedFingerprint?: string | null;
  overwrite: boolean;
}

/** Turn an unknown rejection from invoke/dialog into readable Chinese-friendly text. */
export function toErrorMessage(error: unknown): string {
  if (typeof error === 'string') {
    return error.trim() || '未知错误';
  }
  if (error instanceof Error) {
    return error.message || '未知错误';
  }
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message.trim()) {
      return message;
    }
  }
  try {
    const serialized = JSON.stringify(error);
    if (serialized) {
      return serialized;
    }
  } catch {
    // fall through
  }
  return '未知错误';
}

function hasTauriInternals(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/**
 * Thin facade over the Rust command contract. In a normal browser every method
 * rejects with a clear message; the app checks `isTauri` first and shows a
 * friendly preview-mode notice instead of calling into a missing runtime.
 */
export const desktop = {
  get isTauri(): boolean {
    return hasTauriInternals();
  },

  async takeOpenFiles(): Promise<string[]> {
    return invoke<string[]>('take_open_files');
  },

  /** A newer stable version without the "v" prefix, or null when up to date. */
  async checkForUpdates(): Promise<string | null> {
    return invoke<string | null>('check_for_updates');
  },

  downloadUpdate(version: string, requestId: number, onProgress: (percent: number) => void): Promise<void> {
    return invoke('download_update', { version, requestId, progress: new Channel<number>(onProgress) });
  },

  cancelUpdate(requestId: number): Promise<void> {
    return invoke('cancel_update', { requestId });
  },

  installUpdate(version: string): Promise<void> {
    return invoke('install_update', { version });
  },

  async readMarkdownFile(path: string): Promise<MarkdownFile> {
    return invoke<MarkdownFile>('read_markdown_file', { path });
  },

  async readExportImage(documentPath: string, relativePath: string): Promise<string> {
    return invoke<string>('read_export_image', { documentPath, relativePath });
  },

  // The native side owns both save panels. Cancellation resolves to false.
  async exportHtml(name: string, documentPath: string | null, html: string): Promise<boolean> {
    return invoke<boolean>('export_html', { name, documentPath, html });
  },

  async previewPdf(previewId: number, options: PrintLayout): Promise<ArrayBuffer> {
    return invoke<ArrayBuffer>('preview_pdf', { previewId, options });
  },

  async discardPdfPreview(previewId: number): Promise<void> {
    return invoke<void>('discard_pdf_preview', { previewId });
  },

  async printDocument(name: string | null, documentPath: string | null, options: PrintLayout, previewId?: number): Promise<boolean> {
    return invoke<boolean>('print_document', { name, documentPath, options, previewId });
  },

  async writeMarkdownFile(path: string, content: string): Promise<string> {
    const result = await invoke<string>('write_markdown_file', { path, content });
    return typeof result === 'string' && result ? result : path;
  },

  /**
   * List Markdown documents directly inside the active document's folder.
   * Read-only and non-recursive; rejects with a Chinese message when the folder cannot be read.
   */
  async listFolderMarkdownFiles(documentPath: string): Promise<FolderListing> {
    return invoke<FolderListing>('list_folder_markdown_files', { documentPath });
  },

  /**
   * Reveal the document's containing folder in the system file manager.
   * Rejects with a Chinese message when the location cannot be opened.
   */
  async openDocumentLocation(documentPath: string): Promise<void> {
    await invoke<void>('open_document_location', { documentPath });
  },

  /**
   * Rename a Markdown file within its own folder. The native side validates
   * the new name, refuses to overwrite an existing entry, and returns the
   * normalized final `{ path, name }`.
   */
  async renameMarkdownFile(path: string, newFileName: string): Promise<FolderMarkdownFile> {
    const result = await invoke<FolderMarkdownFile>('rename_markdown_file', { path, newFileName });
    if (
      !result ||
      typeof result !== 'object' ||
      typeof result.path !== 'string' ||
      typeof result.name !== 'string'
    ) {
      throw new Error('重命名失败：后台返回的文件信息无效');
    }
    return result;
  },

  // ---------------------------------------------------------------------------
  // Workspace / reliability commands (recovery drafts + checked atomic saves)
  // ---------------------------------------------------------------------------

  /** Persist a local recovery draft atomically under the app data directory. */
  async saveRecoverySnapshot(snapshot: RecoverySnapshot): Promise<void> {
    await invoke<void>('save_recovery_snapshot', { snapshot });
  },

  /** Snapshots ordered by `updatedAt` descending (newest first). */
  async listRecoverySnapshots(): Promise<RecoverySnapshot[]> {
    const snapshots = await invoke<RecoverySnapshot[]>('list_recovery_snapshots');
    return Array.isArray(snapshots) ? snapshots : [];
  },

  async deleteRecoverySnapshot(id: string): Promise<void> {
    await invoke<void>('delete_recovery_snapshot', { id });
  },

  async fileStamp(path: string): Promise<FileStamp> {
    return invoke<FileStamp>('file_stamp', { path });
  },

  /**
   * Check the expected disk fingerprint and atomically write as one backend
   * task. `overwrite: true` is reserved for a conflict the user explicitly
   * chose to resolve by replacing/recreating the disk file.
   */
  async writeMarkdownFileChecked(
    pathOrArgs: string | CheckedWriteArgs,
    content = '',
    expectedFingerprint: string | null = null,
    overwrite = false,
  ): Promise<CheckedWriteResult> {
    const args: CheckedWriteArgs =
      typeof pathOrArgs === 'string'
        ? { path: pathOrArgs, content, expectedFingerprint, overwrite }
        : pathOrArgs;
    return invoke<CheckedWriteResult>('write_markdown_file_checked', {
      path: args.path,
      content: args.content,
      expectedFingerprint: args.expectedFingerprint ?? null,
      overwrite: Boolean(args.overwrite),
    });
  },

  /** CPU work runs on a Rust blocking-pool worker; the WebView never parses on keystrokes. */
  async countTextStats(text: string): Promise<NativeTextStats> {
    return invoke<NativeTextStats>('count_text_stats', { text });
  },

  /** One debounced Rust pass returns visible-text stats, outline and canonical Markdown. */
  async analyzeSource(source: string): Promise<NativeSourceAnalysis> {
    return invoke<NativeSourceAnalysis>('analyze_source', { source });
  },

  async openExternal(url: string): Promise<void> {
    await invoke<void>('open_external', { url });
  },

  async startDrag(): Promise<void> {
    await invoke<void>('start_drag');
  },

  async minimizeWindow(): Promise<void> {
    await invoke<void>('minimize_window');
  },

  async toggleMaximizeWindow(): Promise<boolean> {
    return Boolean(await invoke<boolean>('toggle_maximize_window'));
  },

  async forceClose(): Promise<void> {
    await invoke<void>('force_close');
  },

  async pickOpenFile(): Promise<string | null> {
    const selected = await open({
      title: '打开 Markdown 文件',
      multiple: false,
      directory: false,
      filters: [{ name: 'Markdown 文件', extensions: MARKDOWN_EXTENSIONS }],
    });
    return typeof selected === 'string' && selected ? selected : null;
  },

  async pickSaveFile(defaultName: string): Promise<string | null> {
    const selected = await save({
      title: '另存为',
      defaultPath: defaultName,
      filters: [
        { name: 'Markdown 文件', extensions: ['md', 'markdown'] },
        { name: '所有文件', extensions: ['*'] },
      ],
    });
    return typeof selected === 'string' && selected ? selected : null;
  },

  async onOpenFiles(handler: () => void): Promise<UnlistenFn> {
    return listen('open-files-available', () => handler());
  },

  async onCloseRequested(handler: () => void): Promise<UnlistenFn> {
    return listen('app-close-requested', () => handler());
  },

  async onWindowMaximized(handler: (maximized: boolean) => void): Promise<UnlistenFn> {
    return listen<boolean>('window-maximized', event => handler(Boolean(event.payload)));
  },
};
