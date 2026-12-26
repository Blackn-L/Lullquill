/**
 * Pure view-model helpers for the same-folder Markdown quick picker.
 *
 * The native listing supplies read-only facts (folder label + sibling files);
 * this module decorates them with workspace state and filters the rows by
 * file name. No DOM, React or Tauri runtime is imported here.
 */

import type { FolderListing } from '../bridge';
import { PLATFORM, type DesktopPlatform } from './platform';
import { pathsEqual } from './workspace';

/** Minimum tab shape needed to match a listed file against open tabs. */
export interface FolderTabLike {
  id: string;
  path: string | null;
  title: string;
  isDirty: boolean;
  forceDirty?: boolean;
}

/** One picker row: the native entry plus live tab state. */
export interface FolderEntryView {
  path: string;
  name: string;
  /** The open tab's title when the file is open; otherwise the file name. */
  title: string;
  isOpen: boolean;
  /** True only when the active tab is this open file. */
  isActive: boolean;
  isDirty: boolean;
}

/** Ready-to-render folder view model. */
export interface FolderView {
  directory: string;
  directoryName: string;
  /** Same order as `listing.files`; never re-sorted here. */
  entries: FolderEntryView[];
  /** Number of listed files that currently have an open tab. */
  openCount: number;
}

export const FOLDER_FALLBACK_LABEL = '所在文件夹';

/** Match literal file names, including extensions, in the native listing order. */
export function filterFolderEntries(
  entries: readonly FolderEntryView[],
  query: string,
): readonly FolderEntryView[] {
  const needle = query.trim().normalize('NFC').toLowerCase();
  if (!needle) {
    return entries;
  }
  return entries.filter(entry => entry.name.normalize('NFC').toLowerCase().includes(needle));
}

/**
 * Display label for the folder header. Native listings already carry a
 * `directoryName` (Rust falls back to the root text for `C:\` or `/`); this
 * only guards empty or malformed values.
 */
export function folderLabel(directoryName: string | null | undefined): string {
  return typeof directoryName === 'string' && directoryName.trim().length > 0
    ? directoryName
    : FOLDER_FALLBACK_LABEL;
}

/**
 * Folder display name derived from the document path, used for the tab-strip
 * trigger before (or without) a native listing. Separators follow the target
 * platform, matching pathsEqual(): Windows accepts `\` and `/`; Linux and
 * macOS split on `/` only and keep a backslash as a literal filename character.
 *
 * - A document path returns its containing folder: `C:\notes\a.md` → `notes`.
 * - A path ending in a separator is treated as a folder path: `C:\notes\` → `notes`.
 * - Roots stay readable instead of collapsing to an empty label: a drive root
 *   becomes `C:\` (matching the native `directoryName` fallback), the POSIX root
 *   becomes `/`, and a UNC share root falls back to its share name.
 * - A bare relative file name, `.` or `..` has no folder name and returns `''`,
 *   letting callers fall back to `folderLabel`.
 */
export function folderNameFromPath(path: string, platform: DesktopPlatform = PLATFORM): string {
  if (typeof path !== 'string' || path.length === 0) {
    return '';
  }
  // Windows accepts both separators; POSIX treats a backslash as an ordinary
  // filename character, matching pathsEqual() and the native listing.
  const windows = platform === 'windows';
  const trailing = windows ? /[\\/]$/ : /\/$/;
  const trailingRun = windows ? /[\\/]+$/ : /\/+$/;
  const splitter = windows ? /[\\/]+/ : /\/+/;
  if ((windows ? /^[\\/]+$/ : /^\/+$/).test(path)) {
    return '/';
  }
  const hasTrailingSeparator = trailing.test(path);
  const trimmed = path.replace(trailingRun, '');
  const segments = trimmed.split(splitter);
  const candidate = hasTrailingSeparator
    ? segments[segments.length - 1] ?? ''
    : segments.length >= 2
      ? segments[segments.length - 2] ?? ''
      : '';
  if (candidate.length === 0) {
    // Document directly under a POSIX root, e.g. `/notes.md`.
    return (windows ? /^[\\/]/ : /^\//).test(trimmed) ? '/' : '';
  }
  if (candidate === '.' || candidate === '..') {
    return '';
  }
  if (windows && /^[A-Za-z]:$/.test(candidate)) {
    return `${candidate}\\`;
  }
  return candidate;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Last path segment; only used as a fallback when a native entry omits `name`. */
function fileNameFromPath(path: string, platform: DesktopPlatform): string {
  const parts = path.split(platform === 'windows' ? /[\\/]+/ : /\/+/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : path;
}

/**
 * Decorate a native folder listing with open-tab state.
 *
 * - Paths are compared with `pathsEqual`, so Windows matching is
 *   case-insensitive and accepts either separator or `.` / `..` segments;
 *   Linux/macOS keep their POSIX semantics. Callers in tests pass `platform`
 *   explicitly instead of relying on the detected runtime platform.
 * - Untitled tabs (`path: null`) and empty paths never match a listed file.
 * - `isActive` is true only when the matching open tab's `id` equals
 *   `activeTabId`; it is never inferred from title or position.
 * - The title comes from the active matching tab, else the first matching tab,
 *   and finally falls back to the file name when the tab has no usable title.
 * - If several tabs somehow point at the same file, the file counts as open
 *   once and is dirty when any of those tabs is dirty (including `forceDirty`).
 * - Listing order is preserved; malformed entries are skipped defensively.
 */
export function buildFolderView(
  listing: FolderListing,
  tabs: readonly FolderTabLike[],
  activeTabId: string | null,
  platform: DesktopPlatform = PLATFORM,
): FolderView {
  const rawListing: unknown = listing;
  const record = isRecord(rawListing) ? rawListing : {};
  const directory = typeof record.directory === 'string' ? record.directory : '';
  const directoryName = folderLabel(
    typeof record.directoryName === 'string' ? record.directoryName : null,
  );
  const rawFiles: unknown[] = Array.isArray(record.files) ? record.files : [];

  const rawTabs: unknown[] = Array.isArray(tabs) ? tabs : [];
  const openTabs: FolderTabLike[] = [];
  for (const rawTab of rawTabs) {
    if (!isRecord(rawTab)) {
      continue;
    }
    const path = rawTab.path;
    if (typeof path !== 'string' || path.length === 0) {
      // Untitled tabs (path: null) cannot own a file in the listing.
      continue;
    }
    openTabs.push({
      id: typeof rawTab.id === 'string' ? rawTab.id : '',
      path,
      title: typeof rawTab.title === 'string' ? rawTab.title : '',
      isDirty: rawTab.isDirty === true,
      forceDirty: rawTab.forceDirty === true,
    });
  }
  const activeId = typeof activeTabId === 'string' && activeTabId.length > 0 ? activeTabId : null;

  const entries: FolderEntryView[] = [];
  let openCount = 0;
  for (const rawFile of rawFiles) {
    if (!isRecord(rawFile)) {
      continue;
    }
    const path = rawFile.path;
    if (typeof path !== 'string' || path.length === 0) {
      continue;
    }
    const name =
      typeof rawFile.name === 'string' && rawFile.name.length > 0
        ? rawFile.name
        : fileNameFromPath(path, platform);

    const matching = openTabs.filter(tab => pathsEqual(tab.path, path, platform));
    const activeTab = activeId !== null ? matching.find(tab => tab.id === activeId) ?? null : null;
    const titleTab = activeTab ?? matching[0] ?? null;
    const title = titleTab && titleTab.title.trim().length > 0 ? titleTab.title : name;
    const isOpen = matching.length > 0;
    const isDirty = isOpen && matching.some(tab => tab.isDirty || tab.forceDirty === true);
    if (isOpen) {
      openCount += 1;
    }
    entries.push({
      path,
      name,
      title,
      isOpen,
      isActive: activeTab !== null,
      isDirty,
    });
  }

  return { directory, directoryName, entries, openCount };
}
