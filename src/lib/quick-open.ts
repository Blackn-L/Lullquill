import type { FolderListing } from '../bridge';
import { buildFolderView, type FolderTabLike } from './folder';
import type { OutlineHeading } from './markdown';
import { PLATFORM, type DesktopPlatform } from './platform';
import { normalizePathKey, type RecentFile } from './workspace';

type HistoryEntry = Pick<RecentFile, 'path' | 'title' | 'openedAt'>;

export interface QuickOpenSources {
  tabs: readonly FolderTabLike[];
  activeTabId: string | null;
  recentTabIds: readonly string[];
  entries: readonly HistoryEntry[];
  headings?: readonly OutlineHeading[];
}

export interface QuickItem {
  key: string;
  title: string;
  path: string | null;
  label: string;
  recent?: HistoryEntry;
  tabId?: string;
  headingIndex?: number;
}

/** Identity follows the workspace, independent of the more forgiving search.
 * A merged result keeps its tab target even when its history entry is removed. */
export function quickOpenItems(
  { tabs, activeTabId, recentTabIds, entries, headings }: QuickOpenSources,
  folder: FolderListing | null,
  platform: DesktopPlatform = PLATFORM,
): QuickItem[] {
  const byKey = new Map<string, QuickItem>();
  const rank = new Map(recentTabIds.map((id, index) => [id, index]));
  const pathKey = (path: string) => `file:${normalizePathKey(path, platform)}`;
  const orderedTabs = tabs.map((tab, index) => ({ tab, index }));
  orderedTabs.sort((a, b) => (rank.get(a.tab.id) ?? rank.size) - (rank.get(b.tab.id) ?? rank.size));

  let active: QuickItem | undefined;
  for (const { tab, index } of orderedTabs) {
    const current = tab.id === activeTabId;
    if (current && !tab.path) continue;
    const key = tab.path ? pathKey(tab.path) : `draft:${tab.id}`;
    if (byKey.has(key) && !current) continue;
    const state = current ? '当前' : '已打开';
    const item: QuickItem = {
      key,
      title: tab.title,
      path: tab.path,
      tabId: tab.id,
      label: tab.path ? state : `标签页 ${index + 1}`,
    };
    if (tab.isDirty || tab.forceDirty) item.label += ' · 未保存';
    byKey.set(key, item);
    if (current) active = item;
  }

  for (const { title, path, openedAt } of entries) {
    const key = pathKey(path);
    const item: QuickItem = byKey.get(key) ?? { key, title, path, label: '最近' };
    item.recent = { title, path, openedAt };
    byKey.set(key, item);
  }

  if (folder) {
    // Reuse native entry validation and name fallback. Tab matching above is indexed.
    for (const { path, name } of buildFolderView(folder, [], null, platform).entries) {
      const key = pathKey(path);
      if (!byKey.has(key)) byKey.set(key, { key, title: name, path, label: '同目录' });
    }
  }

  // Enter should take the user to another document whenever one is available.
  if (active) {
    byKey.delete(active.key);
    byKey.set(active.key, active);
  }
  const results = Array.from(byKey.values());
  headings?.forEach(({ text, level }, index) => {
    results.push({
      key: `heading:${index}`, title: text, path: null, headingIndex: index,
      label: `本文 · H${level} · 第 ${index + 1} 个标题`,
    });
  });
  return results;
}

function fold(text: string): string {
  return text.normalize('NFC').toLowerCase().replaceAll('\\', '/');
}

/** Prefer literal matches, then ordered, non-contiguous characters. */
function matchScore(text: string, term: string): number {
  if (text === term) return 5;
  if (text.startsWith(term)) return 4;
  if (text.includes(term)) return 3;
  let offset = 0;
  for (const char of term) {
    const index = text.indexOf(char, offset);
    if (index < 0) return 0;
    offset = index + char.length;
  }
  return 1;
}

export function searchQuickOpen(items: readonly QuickItem[], query: string): QuickItem[] {
  if (!query.trim()) return items.filter(item => item.headingIndex === undefined);
  const terms = fold(query.trim()).split(/\s+/u);
  const matches: Array<{ item: QuickItem; score: number }> = [];
  for (const item of items) {
    const title = fold(item.title);
    const path = fold(item.path ?? '');
    let score = 0;
    for (const term of terms) {
      const points = Math.max(matchScore(title, term) * 2, matchScore(path, term));
      if (!points) {
        score = 0;
        break;
      }
      score += points;
    }
    if (score) matches.push({ item, score });
  }
  // Stable sort preserves visit order on ties.
  return matches.sort((a, b) => b.score - a.score).map(match => match.item);
}
