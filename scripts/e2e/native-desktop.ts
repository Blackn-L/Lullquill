import { createHash } from 'node:crypto';
import type { BrowserContext, Page } from 'playwright-core';
import type { EventCallback, EventTarget } from '@tauri-apps/api/event';
import type { OpenDialogOptions, SaveDialogOptions } from '@tauri-apps/plugin-dialog';
import type {
  CheckedWriteArgs, CheckedWriteResult, FileStamp, FolderListing, MarkdownFile,
  NativeSourceAnalysis, NativeTextStats, PrintLayout, RecoverySnapshot,
} from '../../src/bridge.ts';

type EmptyArgs = Record<string, never>;
interface VersionEntry {
  id: string;
  savedMs: number;
  size: number;
}

export interface CommandArgs {
  take_open_files: EmptyArgs;
  check_for_updates: EmptyArgs;
  download_update: { version: string; requestId: number; progress: { id: number } };
  cancel_update: { requestId: number };
  install_update: { version: string };
  read_markdown_file: { path: string };
  read_export_image: { documentPath: string; relativePath: string };
  export_html: { name: string; documentPath: string | null; html: string };
  export_card_images: { name: string; documentPath: string | null; format: 'png' | 'jpeg'; images: string[] };
  preview_pdf: { previewId: number; options: PrintLayout };
  discard_pdf_preview: { previewId: number };
  print_document: { name: string | null; documentPath: string | null; options: PrintLayout; previewId?: number };
  write_markdown_file: { path: string; content: string };
  file_stamp: { path: string };
  save_recovery_snapshot: { snapshot: RecoverySnapshot };
  list_recovery_snapshots: EmptyArgs;
  delete_recovery_snapshot: { id: string };
  list_versions: { path: string };
  read_version: { path: string; id: string };
  clear_versions: { path: string | null };
  write_markdown_file_checked: CheckedWriteArgs;
  count_text_stats: { text: string };
  list_folder_markdown_files: { documentPath: string };
  open_document_location: { documentPath: string };
  rename_markdown_file: { path: string; newFileName: string };
  analyze_source: { source: string };
  'plugin:dialog|open': { options: OpenDialogOptions };
  'plugin:dialog|save': { options: SaveDialogOptions };
  'plugin:event|listen': { event: string; handler: number; target: EventTarget };
  'plugin:event|unlisten': { event: string; eventId: number };
  force_close: EmptyArgs;
  minimize_window: EmptyArgs;
  toggle_maximize_window: EmptyArgs;
  start_drag: EmptyArgs;
  open_external: { url: string };
}

// Keep command and arguments paired so narrowing cmd also narrows args in hooks.
type Command = keyof CommandArgs;
export type NativeRequest = { [K in Command]: [cmd: K, args: CommandArgs[K]] }[Command];
type NativeCall = { [K in Command]: { cmd: K; args: CommandArgs[K] } }[Command];
export type NativeResponse = string | number | boolean | null | ArrayBuffer | MarkdownFile | FileStamp | CheckedWriteResult
  | string[] | RecoverySnapshot[] | VersionEntry[] | FolderListing | { path: string; name: string }
  | NativeSourceAnalysis | NativeTextStats;

export function nativeDeferred<T = void>() {
  return { ...Promise.withResolvers<T>(), claimed: false };
}

// Runs in the webview, before the app bootstraps. Native window events must
// reach the app even when a modal backdrop blocks DOM clicks.
export function installNativeBridge() {
  let nextId = 1;
  const callbacks = new Map<number, { callback: EventCallback<unknown>; once: boolean }>();
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  window.__TAURI_INTERNALS__ = {
    async invoke(cmd, args) {
      const value = await window.__lqNativeInvoke(cmd, args);
      // Playwright bindings serialize results as JSON. Tauri returns binary PDF data.
      if (cmd === 'preview_pdf' && typeof value === 'string') {
        return Uint8Array.from(atob(value), char => char.charCodeAt(0)).buffer;
      }
      return value;
    },
    transformCallback(callback, once = false) {
      const id = nextId++;
      callbacks.set(id, { callback, once });
      return id;
    },
    unregisterCallback: id => callbacks.delete(id),
    convertFileSrc: value => value,
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
  };
  window.__lqFireTauriEvent = (handlerId, event, payload) => {
    const entry = callbacks.get(handlerId);
    if (!entry) return false;
    entry.callback({ event, id: handlerId, payload });
    if (entry.once) callbacks.delete(handlerId);
    return true;
  };
}

function parentDir(value: string) {
  const cut = Math.max(value.lastIndexOf('\\'), value.lastIndexOf('/'));
  if (cut < 0) return '';
  if (cut === 0) return value[0];
  const dir = value.slice(0, cut);
  return /^[A-Za-z]:$/.test(dir) ? `${dir}${value[cut]}` : dir;
}

export class NativeDesktop {
  readonly page: Page;
  readonly context: BrowserContext;
  readonly files = new Map<string, string>();
  readonly recovery = new Map<string, RecoverySnapshot>();
  readonly versions = new Map<string, Map<string, string>>();
  readonly mtimes = new Map<string, number>();
  readonly eventHandlers = new Map<string, { handler: number; id: number }>();
  clock = 1000;
  eventSeq = 1;
  calls: NativeCall[] = [];
  nextOpen: string | null = null;
  nextSave: string | null = null;
  cardExportResult = true;
  // Native window state mirrored by toggle_maximize_window. The Rust command
  // flips the real window and returns the new value; the mock does the same so
  // the webview's maximize/restore feedback can be asserted end to end.
  maximized = false;
  private sentinelSeq = 0;
  readonly pendingOpenFiles: string[] = [];
  availableUpdate: string | null = null;
  forceCloseCount = 0;
  forceCloseError: string | Error | null = null;
  beforeInvoke: ((...args: [...NativeRequest, mock: NativeDesktop]) => void | Promise<void>) | null = null;
  listOverride: RecoverySnapshot[] | null = null;
  folderOverride: FolderListing | null = null;
  openLocationError: string | Error | null = null;
  renameFileError: string | Error | null = null;

  constructor(page: Page) {
    this.page = page;
    this.context = page.context();
  }

  fp(text: string) {
    return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 24);
  }

  basename(value: string) {
    return value.split(/[\\/]/).filter(Boolean).pop() || 'file.md';
  }

  setFile(filePath: string, content: string) {
    this.files.set(filePath, content);
    this.clock += 10;
    this.mtimes.set(filePath, this.clock);
  }

  deleteFile(filePath: string) {
    this.files.delete(filePath);
    this.mtimes.delete(filePath);
  }

  stamp(filePath: string): FileStamp {
    const content = this.files.get(filePath);
    if (content === undefined) {
      return { path: filePath, exists: false, fingerprint: null, size: null, modifiedMs: null };
    }
    return {
      path: filePath,
      exists: true,
      fingerprint: this.fp(content),
      size: Buffer.byteLength(content),
      modifiedMs: this.mtimes.get(filePath) ?? this.clock,
    };
  }

  writeCalls() {
    return this.calls.filter(call => call.cmd === 'write_markdown_file_checked');
  }

  private checkedWrite(args: CheckedWriteArgs): CheckedWriteResult {
    const current = this.stamp(args.path);
    const expected = args.expectedFingerprint ?? null;
    const mayWrite = current.exists
      ? args.overwrite || (expected !== null && expected === current.fingerprint)
      : expected === null;
    if (!mayWrite) return { status: 'conflict', current };
    const previous = this.files.get(args.path);
    if (previous !== undefined && previous !== args.content) {
      const versions = this.versions.get(args.path) ?? new Map<string, string>();
      versions.set(String(this.clock), previous);
      this.versions.set(args.path, versions);
    }
    this.setFile(args.path, args.content);
    return { status: 'written', path: args.path, fingerprint: this.fp(args.content) };
  }

  private listFolder(doc: string): FolderListing {
    if (this.folderOverride) {
      const override = this.folderOverride;
      this.folderOverride = null;
      return override;
    }
    const dir = parentDir(doc);
    if (!dir) throw `无法定位文档所在文件夹：“${doc}”没有上级文件夹。`;
    const dirName = /^[A-Za-z]:[\\/]$/.test(dir) ? dir : dir.split(/[\\/]/).filter(Boolean).pop() || dir;
    const extensions = ['md', 'markdown', 'mdown', 'mkd', 'txt'];
    const rows: FolderListing['files'] = [];
    for (const filePath of this.files.keys()) {
      if (parentDir(filePath).toLowerCase() !== dir.toLowerCase()) continue;
      const name = this.basename(filePath);
      const dot = name.lastIndexOf('.');
      if (dot <= 0 || !extensions.includes(name.slice(dot + 1).toLowerCase())) continue;
      rows.push({ path: filePath, name });
    }
    rows.sort((a, b) => {
      const left = a.name.toLowerCase();
      const right = b.name.toLowerCase();
      return left < right ? -1 : left > right ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    });
    return { directory: dir, directoryName: dirName, files: rows };
  }

  /** In-memory rename: keep the bytes and modification stamp, reject an occupied target. */
  private renameMarkdownFile(sourcePath: string, newFileName: string): { path: string; name: string } {
    const content = this.files.get(sourcePath);
    if (content === undefined) {
      throw `无法重命名文件：找不到“${sourcePath}”。`;
    }
    if (typeof newFileName !== 'string' || newFileName.trim().length === 0 || /[\\/]/.test(newFileName)) {
      throw '无法重命名文件：文件名无效。';
    }
    const dir = parentDir(sourcePath);
    const separator = sourcePath.includes('\\') ? '\\' : '/';
    const needsSeparator = dir.length > 0 && !/[\\/]$/.test(dir);
    const targetPath = `${dir}${needsSeparator ? separator : ''}${newFileName}`;
    const windows = process.platform === 'win32';
    const normalize = (value: string) => {
      const slashed = windows ? value.replace(/\\/g, '/') : value;
      return windows ? slashed.toLowerCase() : slashed;
    };
    const sourceKey = normalize(sourcePath);
    const targetKey = normalize(targetPath);
    for (const existing of this.files.keys()) {
      const key = normalize(existing);
      if (key === targetKey && key !== sourceKey) {
        throw `无法重命名文件：目标位置已存在名为“${newFileName}”的文件。`;
      }
    }
    const modifiedMs = this.mtimes.get(sourcePath) ?? this.clock;
    this.files.delete(sourcePath);
    this.mtimes.delete(sourcePath);
    this.files.set(targetPath, content);
    // The stamp belongs to the document's on-disk identity, not to the path.
    this.mtimes.set(targetPath, modifiedMs);
    return { path: targetPath, name: newFileName };
  }

  async nativeInvoke(...request: NativeRequest): Promise<NativeResponse> {
    const [cmd, args] = request;
    // Project the paired tuple to the object shape used by the call log.
    this.calls.push({ cmd, args: structuredClone(args) } as NativeCall);
    if (this.beforeInvoke) await this.beforeInvoke(...request, this);
    switch (cmd) {
      case 'take_open_files':
        return this.pendingOpenFiles.splice(0);
      case 'check_for_updates':
        return this.availableUpdate;
      case 'download_update':
      case 'cancel_update':
      case 'install_update':
        return null;
      case 'read_markdown_file': {
        const content = this.files.get(args.path);
        if (content === undefined) throw `无法读取文件“${args.path}”：文件不存在。`;
        return {
          path: args.path, name: this.basename(args.path), content,
          fingerprint: this.fp(content), modifiedMs: this.mtimes.get(args.path) ?? null,
        };
      }
      case 'write_markdown_file':
        throw new Error('legacy unchecked write must not be used for saves');
      case 'read_export_image':
        return this.files.get(args.relativePath) ?? null;
      case 'export_card_images':
        return this.cardExportResult;
      case 'preview_pdf':
        return (await this.page.pdf({ preferCSSPageSize: true, printBackground: true })).toString('base64');
      case 'discard_pdf_preview':
        return null;
      case 'export_html':
      case 'print_document':
        return true;
      case 'file_stamp':
        return this.stamp(args.path);
      case 'save_recovery_snapshot':
        this.recovery.set(args.snapshot.id, structuredClone(args.snapshot));
        return null;
      case 'list_recovery_snapshots': {
        if (this.listOverride) {
          const override = this.listOverride;
          this.listOverride = null;
          return override;
        }
        return Array.from(this.recovery.values(), snapshot => ({ ...snapshot }))
          .sort((a, b) => b.updatedAt - a.updatedAt);
      }
      case 'delete_recovery_snapshot':
        this.recovery.delete(args.id);
        return null;
      case 'list_versions':
        return Array.from(this.versions.get(args.path) ?? [], ([id, text]) => ({
          id, savedMs: Number(id), size: Buffer.byteLength(text),
        })).reverse();
      case 'read_version': {
        const text = this.versions.get(args.path)?.get(args.id);
        if (text === undefined) throw new Error('版本不存在');
        return text;
      }
      case 'clear_versions':
        if (args.path === null) this.versions.clear();
        else this.versions.delete(args.path);
        return null;
      case 'write_markdown_file_checked':
        return this.checkedWrite(args);
      case 'count_text_stats': {
        const text = args.text;
        return { words: text.trim() ? text.trim().split(/\s+/).length : 0, chars: [...text.replace(/\s/g, '')].length };
      }
      case 'list_folder_markdown_files':
        return this.listFolder(args.documentPath);
      case 'open_document_location':
        if (this.openLocationError) throw this.openLocationError;
        return null;
      case 'rename_markdown_file':
        if (this.renameFileError) throw this.renameFileError;
        return this.renameMarkdownFile(args.path, args.newFileName);
      case 'analyze_source':
        return { stats: { words: 0, chars: 0 }, headings: [], normalized: args.source };
      case 'plugin:dialog|open':
        return this.nextOpen;
      case 'plugin:dialog|save':
        return this.nextSave;
      case 'plugin:event|listen': {
        const id = this.eventSeq++;
        this.eventHandlers.set(args.event, { handler: args.handler, id });
        return id;
      }
      case 'plugin:event|unlisten':
        return null;
      case 'force_close':
        this.forceCloseCount += 1;
        if (this.forceCloseError) throw this.forceCloseError;
        return null;
      case 'minimize_window':
      case 'start_drag':
      case 'open_external':
        return null;
      case 'toggle_maximize_window':
        this.maximized = !this.maximized;
        return this.maximized;
      default:
        throw new Error(`Unhandled native command in desktop simulation: ${cmd}`);
    }
  }

  sleep(ms: number) {
    return this.page.waitForTimeout(ms);
  }

  state() {
    return this.page.evaluate(() => window.__lqTest.api.getState());
  }

  markdown() {
    return this.page.evaluate(() => window.__lqTest.api.getMarkdown());
  }

  workspace() {
    return this.page.evaluate(() => window.__lqTest.api.getWorkspaceState());
  }

  toastTexts() {
    return this.page.locator('.toast').allInnerTexts();
  }

  async emitNativeEvent(event: string, payload: unknown = null) {
    const entry = this.eventHandlers.get(event);
    if (!entry) return false;
    return this.page.evaluate(({ handlerId, eventName, body }) => window.__lqFireTauriEvent(handlerId, eventName, body), {
      handlerId: entry.handler,
      eventName: event,
      body: payload,
    });
  }

  async requestSystemClose() {
    const delivered = await this.emitNativeEvent('app-close-requested');
    if (!delivered) throw new Error('app-close-requested listener was not registered');
  }

  /**
   * Flush the page-to-Node binding with a sentinel invoke. Binding calls are
   * delivered in issue order, so once this invoke is in `calls`, every native
   * command the webview issued before it (start_drag, toggle_maximize_window,
   * a stray dblclick handler, …) has already landed in `calls` as well.
   */
  async flushInvokes() {
    const token = `__lq_sentinel_${++this.sentinelSeq}_${Date.now()}`;
    await this.page.evaluate(async text => {
      await window.__TAURI_INTERNALS__.invoke('count_text_stats', { text });
    }, token);
    if (!this.calls.some(call => call.cmd === 'count_text_stats' && call.args.text === token)) {
      throw new Error(`native invoke sentinel ${token} did not reach the mock`);
    }
  }

  async waitUntil(predicate: () => boolean | Promise<boolean>, timeoutMs = 5000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await predicate()) return true;
      await this.sleep(30);
    }
    return false;
  }

  async waitReady() {
    await this.page.waitForSelector('.tiptap', { state: 'attached' });
    await this.page.waitForFunction(() => window.__lullquill?.getWorkspaceState().ready === true, null, { timeout: 8000 });
    await this.sleep(160);
  }

  async openFileByDialog(target: string, content?: string) {
    if (content !== undefined) this.setFile(target, content);
    this.nextOpen = target;
    await this.page.keyboard.press('ControlOrMeta+o');
    await this.page.waitForFunction(path => window.__lqTest.api.getWorkspaceState().tabs.some(tab => tab.path === path), target, { timeout: 5000 });
    await this.sleep(220);
  }

  async close() {
    await this.page.close().catch(() => {});
    await this.context.close().catch(() => {});
  }
}
