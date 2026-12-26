/**
 * Pure workspace helpers shared by the app controller, browser preview and the
 * unit tests: path identity, tab records, recent files and the tiny session
 * manifest. Document bodies never enter the session manifest; dirty bodies
 * live in the recovery store instead.
 */

import { normalizeMarkdown } from './markdown';
import { PLATFORM, type DesktopPlatform } from './platform';

export const WORKSPACE_STORAGE_KEY = 'lullquill.workspace.v1';
export const RECENT_STORAGE_KEY = 'lullquill.recent.v1';
export const WORKSPACE_VERSION = 1 as const;
export const MAX_RECENT_FILES = 10;
export const UNTITLED_TITLE = '未命名';

export type TabEditorMode = 'wysiwyg' | 'source';

export interface TabSelection {
  from: number;
  to: number;
  mode: TabEditorMode;
  backward?: boolean;
}

export interface WorkspaceTab {
  id: string;
  path: string | null;
  title: string;
  /** Saved/on-disk canonical Markdown. Dirty state is always measured against this. */
  baselineMarkdown: string;
  /** Canonical rich Markdown or the exact text captured from the source editor. */
  draftMarkdown: string;
  /** Protected source is already in textarea line endings and must bypass blank-line normalization. */
  preserveSource: boolean;
  /** Nearest heading at detach, and a one-shot target after an external change. */
  readingHeading?: number;
  restoreHeading?: number;
  isDirty: boolean;
  /**
   * True when a saved doc must stay dirty even though its text still equals
   * the old baseline (for example the disk copy was deleted externally).
   */
  forceDirty: boolean;
  diskFingerprint: string | null;
  diskModifiedMs: number | null;
  selection: TabSelection | null;
  scrollTop: number;
  /** Invalidates async work captured for an older incarnation of this tab. */
  generation: number;
  /** Counts live edits across editor remounts. Never written to the manifest. */
  editRevision: number;
  /** Auto-created welcome placeholder that may be reused by a startup file/recovery. */
  ephemeral: boolean;
  /** Last disk state for which an automatic dirty-conflict dialog was shown. */
  lastConflictKey: string | null;
}

export interface TabInit {
  id?: string;
  path?: string | null;
  title?: string;
  baselineMarkdown?: string;
  draftMarkdown?: string;
  isDirty?: boolean;
  forceDirty?: boolean;
  diskFingerprint?: string | null;
  diskModifiedMs?: number | null;
  selection?: TabSelection | null;
  scrollTop?: number;
  generation?: number;
  ephemeral?: boolean;
  lastConflictKey?: string | null;
}

export interface PersistedTab {
  id: string;
  path: string | null;
  title: string;
  selection?: TabSelection;
  scrollTop?: number;
}

export interface PersistedWorkspace {
  version: 1;
  tabs: PersistedTab[];
  activeTabId: string | null;
  savedAt: number;
}

export interface RecentFile {
  path: string;
  title: string;
  openedAt: number;
  view?: FileView;
}

export interface FileView {
  fingerprint: string;
  selection: TabSelection;
  scrollTop: number;
  heading?: number;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function createTabId(): string {
  const cryptoApi = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    try {
      return cryptoApi.randomUUID();
    } catch {
      // Some embedded webviews expose randomUUID but reject in insecure contexts.
    }
  }
  const random = () => Math.floor(Math.random() * 0x100000000).toString(16).padStart(8, '0');
  return `tab-${Date.now().toString(36)}-${random()}-${random()}`;
}

export function createTab(init: TabInit = {}): WorkspaceTab {
  const baselineMarkdown = init.baselineMarkdown ?? '';
  const draftMarkdown = init.draftMarkdown ?? baselineMarkdown;
  return {
    id: init.id ?? createTabId(),
    path: init.path ?? null,
    title: init.title ?? UNTITLED_TITLE,
    baselineMarkdown,
    draftMarkdown,
    preserveSource: false,
    isDirty: init.isDirty ?? false,
    forceDirty: init.forceDirty ?? false,
    diskFingerprint: init.diskFingerprint ?? null,
    diskModifiedMs: init.diskModifiedMs ?? null,
    selection: init.selection ?? null,
    scrollTop: Number.isFinite(init.scrollTop) ? Math.max(0, init.scrollTop as number) : 0,
    generation: init.generation ?? 1,
    editRevision: 0,
    ephemeral: init.ephemeral ?? false,
    lastConflictKey: init.lastConflictKey ?? null,
  };
}

export function draftForSave(tab: WorkspaceTab): string {
  return tab.preserveSource ? tab.draftMarkdown : normalizeMarkdown(tab.draftMarkdown);
}

/** Build metadata for the saved session; never includes document bodies. */
export function toPersistedTab(tab: WorkspaceTab): PersistedTab {
  const persisted: PersistedTab = {
    id: tab.id,
    path: tab.path,
    title: tab.title,
  };
  if (tab.selection) {
    persisted.selection = {
      from: tab.selection.from,
      to: tab.selection.to,
      mode: tab.selection.mode,
      ...(tab.selection.backward && { backward: true }),
    };
  }
  if (Number.isFinite(tab.scrollTop) && tab.scrollTop > 0) {
    persisted.scrollTop = Math.round(tab.scrollTop);
  }
  return persisted;
}

export function buildPersistedWorkspace(
  tabs: WorkspaceTab[],
  activeTabId: string | null,
  savedAt = Date.now(),
): PersistedWorkspace {
  return {
    version: WORKSPACE_VERSION,
    tabs: tabs.map(toPersistedTab),
    activeTabId,
    savedAt,
  };
}

/**
 * Lexically normalized path key used only for identity comparisons. The
 * original display/native path string is never rewritten.
 *
 * - Windows: both separators are separators, drive/UNC roots are preserved,
 *   `.`/`..` are folded, and the key is case-insensitive.
 * - Linux/macOS: only `/` separates components. Backslash is an ordinary
 *   filename character, leading/trailing spaces are significant, and case is
 *   preserved. macOS is treated conservatively as case-sensitive so distinct
 *   files on a case-sensitive volume are never merged; default case-insensitive
 *   APFS volumes simply may not dedupe paths that differ only by case.
 *
 * Runtime callers use `PLATFORM`; tests pass the platform explicitly.
 */
export function normalizePathKey(input: string, platform: DesktopPlatform = PLATFORM): string {
  if (input.length === 0) {
    return '';
  }
  return platform === 'windows' ? normalizeWindowsPathKey(input) : normalizePosixPathKey(input);
}

function normalizeWindowsPathKey(input: string): string {
  // Windows accepts both separators; it does not treat surrounding whitespace
  // as part of the name, but we keep the supplied characters for display and
  // only use this folded key for equality/deduplication.
  const path = input.replace(/\\/g, '/');
  const isUnc = path.startsWith('//');
  const drive = /^([a-zA-Z]:)(?:\/|$)/.exec(path);
  let prefix = '';
  let rest = path;
  if (drive) {
    prefix = `${drive[1]}/`;
    rest = path.slice(drive[1].length);
    if (rest.startsWith('/')) {
      rest = rest.slice(1);
    }
  } else if (isUnc) {
    prefix = '//';
    rest = path.replace(/^\/+/, '');
  } else if (path.startsWith('/')) {
    prefix = '/';
    rest = path.replace(/^\/+/, '');
  }

  const output: string[] = [];
  for (const segment of rest.split('/')) {
    if (!segment || segment === '.') {
      continue;
    }
    if (segment === '..') {
      if (output.length > 0 && output[output.length - 1] !== '..') {
        output.pop();
      } else if (!prefix) {
        output.push('..');
      }
      continue;
    }
    output.push(segment);
  }

  const normalized = `${prefix}${output.join('/')}` || prefix || '.';
  return normalized.toLowerCase();
}

function normalizePosixPathKey(input: string): string {
  const rooted = input.startsWith('/');
  const rest = rooted ? input.replace(/^\/+/, '') : input;
  const output: string[] = [];
  for (const segment of rest.split('/')) {
    if (!segment || segment === '.') {
      continue;
    }
    if (segment === '..') {
      if (output.length > 0 && output[output.length - 1] !== '..') {
        output.pop();
      } else if (!rooted) {
        output.push('..');
      }
      continue;
    }
    output.push(segment);
  }
  const normalized = `${rooted ? '/' : ''}${output.join('/')}`;
  return normalized || (rooted ? '/' : '.');
}

export function pathsEqual(
  left: string | null | undefined,
  right: string | null | undefined,
  platform: DesktopPlatform = PLATFORM,
): boolean {
  if (!left || !right) {
    return false;
  }
  return normalizePathKey(left, platform) === normalizePathKey(right, platform);
}

/** Only ambiguous filenames need a folder in the tab strip. For two
 * "notes/index.md" files, include enough of the parent path to tell them apart. */
export function tabFolderLabels(tabs: readonly WorkspaceTab[], platform: DesktopPlatform = PLATFORM): Map<string, string> {
  const windows = platform === 'windows';
  const groups = new Map<string, Array<{ id: string; folders: string[] }>>();
  for (const { id, path, title } of tabs) {
    if (!path) continue;
    const key = windows ? title.toLowerCase() : title;
    const group = groups.get(key) ?? [];
    const folders = path.split(windows ? /[\\/]+/ : /\/+/).slice(0, -1);
    group.push({ id, folders });
    groups.set(key, group);
  }

  const labels = new Map<string, string>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    for (const { id, folders } of group) {
      for (let depth = 1; depth <= folders.length; depth++) {
        const label = folders.slice(-depth).join(windows ? '\\' : '/') || '/';
        const shared = group.some(other => other.id !== id &&
          pathsEqual(label, other.folders.slice(-depth).join('/') || '/', platform));
        if (!shared || depth === folders.length) {
          labels.set(id, label);
          break;
        }
      }
    }
  }
  return labels;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function parsePersistedSelection(value: unknown): TabSelection | undefined {
  if (!value || typeof value !== 'object') {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  if (!isFiniteNumber(record.from) || !isFiniteNumber(record.to)) {
    return undefined;
  }
  const from = Math.max(0, Math.trunc(record.from));
  const to = Math.max(0, Math.trunc(record.to));
  const mode: TabEditorMode = record.mode === 'source' ? 'source' : 'wysiwyg';
  const selection = { from: Math.min(from, to), to: Math.max(from, to), mode };
  return record.backward === true ? { ...selection, backward: true } : selection;
}

/** Tolerant parser: corrupt/future manifests are ignored, never partially trusted. */
export function parsePersistedWorkspace(raw: unknown): PersistedWorkspace | null {
  let value = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== 'object') {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (record.version !== WORKSPACE_VERSION || !Array.isArray(record.tabs)) {
    return null;
  }
  const seen = new Set<string>();
  const tabs: PersistedTab[] = [];
  for (const entry of record.tabs) {
    if (!entry || typeof entry !== 'object') {
      continue;
    }
    const meta = entry as Record<string, unknown>;
    if (typeof meta.id !== 'string' || !meta.id || seen.has(meta.id)) {
      continue;
    }
    if (meta.path !== null && typeof meta.path !== 'string') {
      continue;
    }
    const path = typeof meta.path === 'string' && meta.path ? meta.path : null;
    const title = typeof meta.title === 'string' && meta.title.trim() ? meta.title : UNTITLED_TITLE;
    const tab: PersistedTab = { id: meta.id, path, title };
    const selection = parsePersistedSelection(meta.selection);
    if (selection) {
      tab.selection = selection;
    }
    if (isFiniteNumber(meta.scrollTop) && meta.scrollTop > 0) {
      tab.scrollTop = meta.scrollTop;
    }
    seen.add(meta.id);
    tabs.push(tab);
  }
  if (tabs.length === 0) {
    return null;
  }
  const activeTabId =
    typeof record.activeTabId === 'string' && seen.has(record.activeTabId) ? record.activeTabId : null;
  const savedAt = isFiniteNumber(record.savedAt) ? record.savedAt : 0;
  return { version: WORKSPACE_VERSION, tabs, activeTabId, savedAt };
}

export function readWorkspace(storage: StorageLike | null = defaultStorage()): PersistedWorkspace | null {
  if (!storage) {
    return null;
  }
  try {
    const raw = storage.getItem(WORKSPACE_STORAGE_KEY);
    return raw ? parsePersistedWorkspace(raw) : null;
  } catch {
    return null;
  }
}

export function writeWorkspace(
  storage: StorageLike | null = defaultStorage(),
  workspace?: PersistedWorkspace,
): boolean {
  if (!storage || !workspace) {
    return false;
  }
  try {
    storage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(workspace));
    return true;
  } catch {
    return false;
  }
}

export function removeWorkspace(storage: StorageLike | null = defaultStorage()): void {
  if (!storage) {
    return;
  }
  try {
    if (typeof storage.removeItem === 'function') {
      storage.removeItem(WORKSPACE_STORAGE_KEY);
    } else {
      storage.setItem(WORKSPACE_STORAGE_KEY, '');
    }
  } catch {
    // Storage disabled/unavailable: nothing to clear.
  }
}

function fallbackFileTitle(path: string, platform: DesktopPlatform): string {
  const parts = path.split(platform === 'windows' ? /[\\/]/ : '/');
  return parts.filter(Boolean).pop() || UNTITLED_TITLE;
}

function parseFileView(value: unknown): FileView | undefined {
  if (!value || typeof value !== 'object') return;
  const { fingerprint, selection, scrollTop, heading } = value as Record<string, unknown>;
  const range = parsePersistedSelection(selection);
  if (!range || typeof fingerprint !== 'string' || !fingerprint || fingerprint.length > 128) return;
  const view: FileView = {
    fingerprint,
    selection: range,
    scrollTop: isFiniteNumber(scrollTop) ? Math.max(0, Math.round(scrollTop)) : 0,
  };
  if (isFiniteNumber(heading) && Number.isInteger(heading)) view.heading = heading;
  return view;
}

/** Parse and sanitize the locally stored recent list. */
export function normalizeRecentFiles(value: unknown, platform: DesktopPlatform = PLATFORM): RecentFile[] {
  let input = value;
  if (typeof value === 'string') {
    try {
      input = JSON.parse(value);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(input)) {
    return [];
  }
  const seen = new Set<string>();
  const result: RecentFile[] = [];
  for (const entry of input) {
    if (!entry || typeof entry !== 'object') {
      continue;
    }
    const record = entry as Record<string, unknown>;
    if (typeof record.path !== 'string' || record.path.length === 0) {
      continue;
    }
    const key = normalizePathKey(record.path, platform);
    if (!key || seen.has(key)) {
      continue;
    }
    seen.add(key);
    const title =
      typeof record.title === 'string' && record.title.trim()
        ? record.title
        : fallbackFileTitle(record.path, platform);
    const openedAt =
      isFiniteNumber(record.openedAt) && Number.isFinite(new Date(record.openedAt).getTime())
        ? record.openedAt
        : 0;
    const view = parseFileView(record.view);
    result.push({ path: record.path, title, openedAt, ...(view && { view }) });
    if (result.length >= MAX_RECENT_FILES) {
      break;
    }
  }
  // A persisted list should already be newest-first, but enforce it so a
  // hand-edited/corrupt list can never surface older entries ahead of newer.
  result.sort((a, b) => b.openedAt - a.openedAt);
  return result;
}

/** Add or promote an entry: normalized-path dedupe, newest first, capped at 10. */
export function addRecentFile(
  existing: readonly RecentFile[],
  entry: Omit<RecentFile, 'openedAt'> & { openedAt?: number },
  now = Date.now(),
  platform: DesktopPlatform = PLATFORM,
): RecentFile[] {
  if (entry.path.length === 0) {
    return normalizeRecentFiles(existing, platform);
  }
  const key = normalizePathKey(entry.path, platform);
  const openedAt = isFiniteNumber(entry.openedAt) ? entry.openedAt : now;
  const files = normalizeRecentFiles(existing, platform);
  const view = parseFileView(entry.view) ?? files.find(file => normalizePathKey(file.path, platform) === key)?.view;
  const next: RecentFile[] = [
    {
      path: entry.path,
      title: entry.title.trim() || fallbackFileTitle(entry.path, platform),
      openedAt,
      ...(view && { view }),
    },
  ];
  for (const item of files) {
    if (normalizePathKey(item.path, platform) === key) {
      continue;
    }
    next.push(item);
    if (next.length >= MAX_RECENT_FILES) {
      break;
    }
  }
  return next.slice(0, MAX_RECENT_FILES);
}

export function removeRecentFile(
  existing: readonly RecentFile[],
  path: string,
  platform: DesktopPlatform = PLATFORM,
): RecentFile[] {
  const key = normalizePathKey(path, platform);
  return normalizeRecentFiles(existing, platform).filter(item => normalizePathKey(item.path, platform) !== key);
}

export function readRecentFiles(
  storage: StorageLike | null = defaultStorage(),
  platform: DesktopPlatform = PLATFORM,
): RecentFile[] {
  if (!storage) {
    return [];
  }
  try {
    const raw = storage.getItem(RECENT_STORAGE_KEY);
    return raw ? normalizeRecentFiles(raw, platform) : [];
  } catch {
    return [];
  }
}

export function writeRecentFiles(
  files: readonly RecentFile[],
  storage: StorageLike | null = defaultStorage(),
  platform: DesktopPlatform = PLATFORM,
): boolean {
  if (!storage) {
    return false;
  }
  try {
    storage.setItem(RECENT_STORAGE_KEY, JSON.stringify(normalizeRecentFiles(files, platform)));
    return true;
  } catch {
    return false;
  }
}

export function isUntitledEmptyClean(tab: WorkspaceTab, currentDraft?: string): boolean {
  const draft = currentDraft ?? tab.draftMarkdown;
  return (
    tab.path === null &&
    tab.title === UNTITLED_TITLE &&
    !tab.isDirty &&
    !tab.forceDirty &&
    tab.baselineMarkdown === '' &&
    draft === ''
  );
}

export interface StartupTabsMerge {
  /** Final initial tab order: restored session tabs, then live user tabs. */
  tabs: WorkspaceTab[];
  activeTabId: string | null;
  /** Live tab objects kept in the final workspace (not yet including restored tabs). */
  liveTabs: WorkspaceTab[];
  /** Auto-created welcome placeholder promoted to a real tab because it is the user's active tab. */
  promotedPlaceholder: WorkspaceTab | null;
  /** Untouched welcome placeholder left out of the final tabs (kept mounted only when no tabs would remain). */
  reusablePlaceholder: WorkspaceTab | null;
  /** Restored tabs dropped because a live user tab owns the same id or normalized path. */
  droppedRestored: WorkspaceTab[];
}

/**
 * Merge a restored session with tabs the user typed in, opened or created
 * while asynchronous desktop restore was still running. Live user state always
 * wins over restored metadata for the same id/path; the untouched welcome
 * placeholder is discarded (or promoted when it is the user's chosen active
 * tab alongside other live tabs).
 */
export function mergeStartupTabs(
  restored: readonly WorkspaceTab[],
  live: readonly WorkspaceTab[],
  liveActiveId: string | null,
  preferredRestoredId: string | null,
  platform: DesktopPlatform = PLATFORM,
): StartupTabsMerge {
  const liveKeep: WorkspaceTab[] = [];
  let pristine: WorkspaceTab | null = null;
  for (const tab of live) {
    const untouchedPlaceholder = tab.ephemeral && !tab.isDirty && !tab.forceDirty;
    if (untouchedPlaceholder) {
      if (!pristine) {
        pristine = tab;
      }
      continue;
    }
    liveKeep.push(tab);
  }

  let promotedPlaceholder: WorkspaceTab | null = null;
  let reusablePlaceholder: WorkspaceTab | null = pristine;
  if (pristine && liveActiveId === pristine.id && liveKeep.length > 0) {
    promotedPlaceholder = pristine;
    reusablePlaceholder = null;
    liveKeep.push(pristine);
  }

  if (liveKeep.length === 0) {
    if (restored.length > 0) {
      const activeTabId =
        preferredRestoredId && restored.some(tab => tab.id === preferredRestoredId)
          ? preferredRestoredId
          : restored[0].id;
      return {
        tabs: [...restored],
        activeTabId,
        liveTabs: [],
        promotedPlaceholder: null,
        reusablePlaceholder: pristine,
        droppedRestored: [],
      };
    }
    const fallback = pristine ? [pristine] : [];
    return {
      tabs: fallback,
      activeTabId: pristine?.id ?? null,
      liveTabs: fallback,
      promotedPlaceholder: null,
      reusablePlaceholder: null,
      droppedRestored: [],
    };
  }

  const liveIds = new Set(liveKeep.map(tab => tab.id));
  const livePaths = liveKeep
    .map(tab => tab.path)
    .filter((path): path is string => typeof path === 'string' && path.length > 0);
  const keptRestored: WorkspaceTab[] = [];
  const droppedRestored: WorkspaceTab[] = [];
  for (const tab of restored) {
    const collides =
      liveIds.has(tab.id) ||
      (tab.path !== null && livePaths.some(path => pathsEqual(tab.path, path, platform)));
    if (collides) {
      droppedRestored.push(tab);
    } else {
      keptRestored.push(tab);
    }
  }

  const activeTabId =
    liveActiveId && liveKeep.some(tab => tab.id === liveActiveId)
      ? liveActiveId
      : liveKeep[0].id;
  return {
    tabs: [...keptRestored, ...liveKeep],
    activeTabId,
    liveTabs: liveKeep,
    promotedPlaceholder,
    reusablePlaceholder,
    droppedRestored,
  };
}
