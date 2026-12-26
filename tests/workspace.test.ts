import { describe, expect, it } from 'vitest';
import {
  MAX_RECENT_FILES,
  RECENT_STORAGE_KEY,
  addRecentFile,
  buildPersistedWorkspace,
  createTab,
  createTabId,
  isUntitledEmptyClean,
  mergeStartupTabs,
  normalizePathKey,
  normalizeRecentFiles,
  parsePersistedWorkspace,
  pathsEqual,
  readRecentFiles,
  readWorkspace,
  removeRecentFile,
  removeWorkspace,
  tabFolderLabels,
  toPersistedTab,
  writeRecentFiles,
  writeWorkspace,
  type PersistedWorkspace,
  type RecentFile,
  type StorageLike,
} from '../src/lib/workspace';

class MemoryStorage implements StorageLike {
  readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

describe('tabFolderLabels', () => {
  it('uses the shortest distinguishing folder suffix only on same-name files', () => {
    const tabs = [
      createTab({ id: 'a', path: '/work/甲/笔记/计划.md', title: '计划.md' }),
      createTab({ id: 'b', path: '/work/乙/笔记/计划.md', title: '计划.md' }),
      createTab({ id: 'c', path: '/work/资料/计划.md', title: '计划.md' }),
      createTab({ id: 'd', path: '/work/资料/草图.md', title: '草图.md' }),
      createTab({ id: 'draft', title: '草图.md' }),
    ];
    expect(Object.fromEntries(tabFolderLabels(tabs, 'macos'))).toEqual({ a: '甲/笔记', b: '乙/笔记', c: '资料' });
    expect(tabFolderLabels(tabs.slice(2), 'macos').size).toBe(0);
  });

  it('recognizes Windows filename and folder case variants across drives', () => {
    const tabs = [
      createTab({ id: 'c', path: 'C:\\Notes\\one.md', title: 'one.md' }),
      createTab({ id: 'd', path: 'D:/notes/ONE.md', title: 'ONE.md' }),
      createTab({ id: 'e', path: 'E:\\ONE.md', title: 'ONE.md' }),
    ];
    expect(Object.fromEntries(tabFolderLabels(tabs, 'windows'))).toEqual({ c: 'C:\\Notes', d: 'D:\\notes', e: 'E:' });
  });
});

describe('normalizePathKey / pathsEqual', () => {
  it('dedupes Windows paths regardless of case, separator and dot segments', () => {
    expect(normalizePathKey('C:\\Docs\\Notes\\A.md', 'windows')).toBe('c:/docs/notes/a.md');
    expect(pathsEqual('C:\\Docs\\Notes\\A.md', 'c:/docs/./notes//x/../a.md', 'windows')).toBe(true);
    expect(pathsEqual('C:\\Docs\\A.md', 'C:\\Docs\\B.md', 'windows')).toBe(false);
    expect(pathsEqual('C:\\Docs\\Notes\\A.md', 'C:\\Docs\\Notes\\a.md', 'windows')).toBe(true);
  });

  it('uses POSIX semantics on Linux: backslash and spaces are literal, case is significant', () => {
    expect(normalizePathKey('/Users/me/Notes/A.md', 'linux')).toBe('/Users/me/Notes/A.md');
    expect(pathsEqual('/Users/me/Notes/A.md', '/Users/me/Notes/./tmp/../A.md', 'linux')).toBe(true);
    expect(pathsEqual('/Users/me/notes/a.md', '/Users/me/Notes/A.md', 'linux')).toBe(false);
    // A backslash is a valid filename character, not a Windows separator.
    expect(normalizePathKey('/tmp/a\\b.md', 'linux')).toBe('/tmp/a\\b.md');
    expect(pathsEqual('/tmp/a\\b.md', '/tmp/a/b.md', 'linux')).toBe(false);
    expect(pathsEqual('/tmp/a\\b.md', '/tmp/A\\B.md', 'linux')).toBe(false);
    // Leading/trailing spaces are real path bytes.
    expect(normalizePathKey('/tmp/note.md ', 'linux')).toBe('/tmp/note.md ');
    expect(pathsEqual('/tmp/note.md ', '/tmp/note.md', 'linux')).toBe(false);
    expect(pathsEqual('/tmp/note.md ', '/tmp/note.md ', 'linux')).toBe(true);
    // A Windows-looking string is only an ordinary POSIX filename on Linux.
    expect(normalizePathKey('C:\\Docs\\A.md', 'linux')).toBe('C:\\Docs\\A.md');
    expect(pathsEqual('C:\\Docs\\A.md', 'c:/docs/a.md', 'linux')).toBe(false);
  });

  it('uses POSIX separators and literal backslash on macOS, conservatively preserving case', () => {
    expect(normalizePathKey('/Users/me/Notes/A.md', 'macos')).toBe('/Users/me/Notes/A.md');
    expect(pathsEqual('/Users/me/Notes/A.md', '/Users/me/Notes/./tmp/../A.md', 'macos')).toBe(true);
    // Case-sensitive macOS volumes can contain both files; never fold them together.
    expect(pathsEqual('/Users/me/notes/a.md', '/Users/me/Notes/A.md', 'macos')).toBe(false);
    expect(normalizePathKey('/Users/me/a\\b.md', 'macos')).toBe('/Users/me/a\\b.md');
    expect(pathsEqual('/Users/me/a\\b.md', '/Users/me/a/b.md', 'macos')).toBe(false);
    expect(pathsEqual('/Users/me/a\\b.md', '/Users/me/A\\B.md', 'macos')).toBe(false);
    expect(pathsEqual('/Users/me/trail.md ', '/Users/me/trail.md', 'macos')).toBe(false);
  });

  it('handles empty values and drive/UNC roots safely without trimming real characters', () => {
    expect(normalizePathKey('', 'linux')).toBe('');
    expect(normalizePathKey('', 'macos')).toBe('');
    expect(normalizePathKey('', 'windows')).toBe('');
    expect(pathsEqual('', '', 'windows')).toBe(false);
    expect(pathsEqual('', '', 'linux')).toBe(false);
    expect(normalizePathKey('   ', 'linux')).toBe('   ');
    expect(normalizePathKey('   ', 'linux')).not.toBe('');
    expect(normalizePathKey('C:\\', 'windows')).toBe('c:/');
    expect(normalizePathKey('\\\\Server\\Share\\Doc.md', 'windows')).toBe('//server/share/doc.md');
    expect(normalizePathKey('/tmp/trailing-space ', 'windows')).toBe('/tmp/trailing-space ');
  });
});

describe('recent files', () => {
  const entry = (index: number, path = `C:\\Notes\\n${index}.md`): RecentFile => ({
    path,
    title: `n${index}.md`,
    openedAt: index,
  });

  it('puts the newest entry first, dedupes by normalized path and caps at ten', () => {
    let files: RecentFile[] = [];
    for (let i = 1; i <= 12; i += 1) {
      files = addRecentFile(files, { path: entry(i).path, title: `n${i}.md` }, 1000 + i, 'windows');
    }
    expect(files).toHaveLength(MAX_RECENT_FILES);
    expect(files.map(file => file.title)).toEqual(['n12.md', 'n11.md', 'n10.md', 'n9.md', 'n8.md', 'n7.md', 'n6.md', 'n5.md', 'n4.md', 'n3.md']);

    const promoted = addRecentFile(files, { path: 'c:/notes/N5.MD', title: 'Renamed' }, 5000, 'windows');
    expect(promoted).toHaveLength(10);
    expect(promoted[0]).toEqual({ path: 'c:/notes/N5.MD', title: 'Renamed', openedAt: 5000 });
    expect(promoted.filter(file => normalizePathKey(file.path, 'windows') === 'c:/notes/n5.md')).toHaveLength(1);
  });

  it('does not merge distinct POSIX names on Linux/macOS (backslash, case, trailing space)', () => {
    let linux: RecentFile[] = [];
    linux = addRecentFile(linux, { path: '/tmp/a\\b.md', title: 'backslash' }, 1, 'linux');
    linux = addRecentFile(linux, { path: '/tmp/a/b.md', title: 'slash' }, 2, 'linux');
    linux = addRecentFile(linux, { path: '/tmp/A\\B.md', title: 'upper' }, 3, 'linux');
    linux = addRecentFile(linux, { path: '/tmp/a\\b.md ', title: 'trailing-space' }, 4, 'linux');
    expect(linux).toHaveLength(4);
    expect(linux.map(file => file.title)).toEqual(['trailing-space', 'upper', 'slash', 'backslash']);
    expect(removeRecentFile(linux, '/tmp/a/b.md', 'linux').map(file => file.title)).toEqual(['trailing-space', 'upper', 'backslash']);

    let mac: RecentFile[] = [];
    mac = addRecentFile(mac, { path: '/Users/me/a\\b.md', title: 'backslash' }, 1, 'macos');
    mac = addRecentFile(mac, { path: '/Users/me/a/b.md', title: 'slash' }, 2, 'macos');
    mac = addRecentFile(mac, { path: '/Users/me/A\\B.md', title: 'upper' }, 3, 'macos');
    expect(mac).toHaveLength(3);
    expect(mac.map(file => file.title)).toEqual(['upper', 'slash', 'backslash']);

    // On Windows the same spellings are separators/case variants of one file.
    let windows: RecentFile[] = [];
    windows = addRecentFile(windows, { path: 'C:\\Docs\\Note.md', title: 'first' }, 1, 'windows');
    windows = addRecentFile(windows, { path: 'c:/docs/note.md', title: 'second' }, 2, 'windows');
    expect(windows).toEqual([{ path: 'c:/docs/note.md', title: 'second', openedAt: 2 }]);
  });

  it('removes missing entries without disturbing the rest', () => {
    const files = [entry(3), entry(2), entry(1)];
    expect(removeRecentFile(files, 'c:/NOTES/N2.md', 'windows').map(file => file.title)).toEqual(['n3.md', 'n1.md']);
  });

  it('sanitizes persisted data and never duplicates entries', () => {
    const sanitized = normalizeRecentFiles([
      { path: 'C:\\A.md', title: 'A', openedAt: 3 },
      { path: 'c:/a.md', title: 'dup', openedAt: 4 },
      { path: '', title: 'bad' },
      { path: 'C:\\B.md' },
      null,
    ], 'windows');
    expect(sanitized).toEqual([
      { path: 'C:\\A.md', title: 'A', openedAt: 3 },
      { path: 'C:\\B.md', title: 'B.md', openedAt: 0 },
    ]);
    expect(normalizeRecentFiles('not json', 'windows')).toEqual([]);
    expect(normalizeRecentFiles({ nope: true }, 'windows')).toEqual([]);
  });

  it('round-trips through the dedicated localStorage key', () => {
    const storage = new MemoryStorage();
    writeRecentFiles([entry(2), entry(1)], storage, 'windows');
    expect(JSON.parse(storage.getItem(RECENT_STORAGE_KEY) ?? '[]')).toHaveLength(2);
    expect(readRecentFiles(storage, 'windows')).toEqual([entry(2), entry(1)]);
    expect(readRecentFiles(new MemoryStorage(), 'windows')).toEqual([]);
  });
});

describe('workspace session manifest', () => {
  it('persists only tab metadata and restores selection/scroll', () => {
    const storage = new MemoryStorage();
    const first = createTab({ id: 'a', title: 'A.md', path: 'C:\\A.md', baselineMarkdown: 'hello', isDirty: false, selection: { from: 2, to: 4, mode: 'wysiwyg' }, scrollTop: 320 });
    const second = createTab({ id: 'b', baselineMarkdown: '', draftMarkdown: 'secret draft body', isDirty: true });
    const manifest = buildPersistedWorkspace([first, second], 'b', 1234);
    expect(writeWorkspace(storage, manifest)).toBe(true);
    const raw = storage.getItem('lullquill.workspace.v1') ?? '';
    expect(raw).not.toContain('secret draft body');
    expect(raw).not.toContain('hello');
    expect(JSON.parse(raw)).toEqual({ version: 1, tabs: [{ id: 'a', path: 'C:\\A.md', title: 'A.md', selection: { from: 2, to: 4, mode: 'wysiwyg' }, scrollTop: 320 }, { id: 'b', path: null, title: '未命名' }], activeTabId: 'b', savedAt: 1234 });
    expect(readWorkspace(storage)).toEqual(manifest);
    removeWorkspace(storage);
    expect(readWorkspace(storage)).toBeNull();
  });

  it('ignores corrupt, future or empty manifests', () => {
    expect(parsePersistedWorkspace('{oops')).toBeNull();
    expect(parsePersistedWorkspace({ version: 2, tabs: [{ id: 'a', path: null, title: 'x' }] })).toBeNull();
    expect(parsePersistedWorkspace({ version: 1, tabs: [] })).toBeNull();
    expect(parsePersistedWorkspace({ version: 1, tabs: 'nope' })).toBeNull();
  });

  it('drops invalid/duplicate tab entries and bad selection values', () => {
    const parsed: PersistedWorkspace | null = parsePersistedWorkspace({
      version: 1,
      tabs: [
        { id: 'a', path: null, title: 'A', selection: { from: 9, to: 2 }, scrollTop: 42 },
        { id: 'a', path: null, title: 'duplicate' },
        { id: 'b', path: 42, title: 'bad path' },
        { id: 'c', path: 'C:\\C.md', title: '', selection: { from: Number.NaN, to: 2 } },
        null,
      ],
      activeTabId: 'missing',
      savedAt: 99,
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.tabs).toEqual([
      { id: 'a', path: null, title: 'A', selection: { from: 2, to: 9, mode: 'wysiwyg' }, scrollTop: 42 },
      { id: 'c', path: 'C:\\C.md', title: '未命名' },
    ]);
    expect(parsed?.activeTabId).toBeNull();
    expect(parsed?.savedAt).toBe(99);
  });

  it('creates stable unique ids and identifies only pristine empty untitled tabs', () => {
    const a = createTabId();
    const b = createTabId();
    expect(a).toBeTruthy();
    expect(a).not.toBe(b);
    const pristine = createTab();
    expect(isUntitledEmptyClean(pristine)).toBe(true);
    expect(isUntitledEmptyClean(pristine, 'typed')).toBe(false);
    expect(isUntitledEmptyClean(createTab({ baselineMarkdown: 'saved' }))).toBe(false);
    expect(isUntitledEmptyClean(createTab({ isDirty: true, draftMarkdown: 'x' }))).toBe(false);
    expect(isUntitledEmptyClean(createTab({ path: 'C:\\a.md' }))).toBe(false);
    expect(Object.keys(toPersistedTab(pristine)).sort()).toEqual(['id', 'path', 'title']);
  });
});

describe('mergeStartupTabs (async restore vs live user state)', () => {
  const restoredTab = (id: string, path: string | null = null) =>
    createTab({ id, path, title: path ? path.split(/[\\/]/).pop() || 'doc' : '未命名', baselineMarkdown: 'disk' });
  const welcome = () => createTab({ id: 'welcome', baselineMarkdown: 'welcome body', draftMarkdown: 'welcome body', ephemeral: true });

  it('drops an untouched welcome placeholder when restored tabs exist and no user state was created', () => {
    const restored = [restoredTab('saved-a', 'C:\\Docs\\A.md'), restoredTab('saved-b', 'C:\\Docs\\B.md')];
    const placeholder = welcome();
    const merged = mergeStartupTabs(restored, [placeholder], placeholder.id, 'saved-b', 'windows');
    expect(merged.tabs.map(tab => tab.id)).toEqual(['saved-a', 'saved-b']);
    expect(merged.activeTabId).toBe('saved-b');
    expect(merged.liveTabs).toEqual([]);
    expect(merged.reusablePlaceholder).toBe(placeholder);
    expect(merged.droppedRestored).toEqual([]);
  });

  it('keeps a welcome tab the user typed in, dirty and active, ahead of restored metadata', () => {
    const restored = [restoredTab('saved-a', 'C:\\Docs\\A.md'), restoredTab('saved-b', 'C:\\Docs\\B.md')];
    const typed = { ...welcome(), ephemeral: false, isDirty: true, draftMarkdown: 'typed during restore' };
    const merged = mergeStartupTabs(restored, [typed], typed.id, 'saved-b', 'windows');
    expect(merged.tabs.map(tab => tab.id)).toEqual(['saved-a', 'saved-b', 'welcome']);
    expect(merged.activeTabId).toBe('welcome');
    expect(merged.liveTabs).toEqual([typed]);
    expect(merged.tabs.find(tab => tab.id === 'welcome')).toBe(typed);
    expect(merged.reusablePlaceholder).toBeNull();
    expect(merged.droppedRestored).toEqual([]);
  });

  it('preserves live new/open tabs and drops only the untouched inactive welcome placeholder', () => {
    const restored = [restoredTab('saved-a', 'C:\\Docs\\A.md')];
    const placeholder = welcome();
    const opened = createTab({ id: 'opened-during-restore', path: 'C:\\Docs\\Live.md', baselineMarkdown: 'live disk', isDirty: false });
    const merged = mergeStartupTabs(restored, [placeholder, opened], opened.id, 'saved-a', 'windows');
    expect(merged.tabs.map(tab => tab.id)).toEqual(['saved-a', 'opened-during-restore']);
    expect(merged.activeTabId).toBe('opened-during-restore');
    expect(merged.liveTabs).toEqual([opened]);
    expect(merged.reusablePlaceholder).toBe(placeholder);
  });

  it('prefers a live dirty tab over a restored tab with the same id or normalized path', () => {
    const restoredId = restoredTab('same-id', 'C:\\Old\\Same.md');
    const restoredPath = restoredTab('old-path-id', 'C:\\Docs\\A.md');
    const keptRestored = restoredTab('other', 'C:\\Docs\\Other.md');
    const liveDirty = createTab({ id: 'same-id', path: 'C:\\Docs\\Live.md', baselineMarkdown: '', draftMarkdown: 'live unsaved', isDirty: true });
    const liveOpened = createTab({ id: 'live-open', path: 'c:/docs/./a.md', baselineMarkdown: 'reopened', isDirty: false });
    const merged = mergeStartupTabs([restoredId, restoredPath, keptRestored], [liveDirty, liveOpened], liveDirty.id, 'other', 'windows');
    expect(merged.tabs.map(tab => tab.id)).toEqual(['other', 'same-id', 'live-open']);
    expect(merged.activeTabId).toBe('same-id');
    expect(merged.liveTabs).toEqual([liveDirty, liveOpened]);
    expect(merged.droppedRestored).toEqual([restoredId, restoredPath]);
    expect(merged.tabs.find(tab => tab.id === 'same-id')).toBe(liveDirty);
    expect(merged.tabs.find(tab => tab.id === 'same-id')?.draftMarkdown).toBe('live unsaved');
  });

  it('applies collision rules using the running platform (POSIX backslash/case are distinct)', () => {
    const restoredBackslash = restoredTab('posix-backslash', '/tmp/a\\b.md');
    const restoredUpper = restoredTab('posix-upper', '/Users/me/A.md');
    const liveLower = createTab({ id: 'mac-live', path: '/Users/me/a.md', baselineMarkdown: '', isDirty: true });
    const liveSlash = createTab({ id: 'linux-live', path: '/tmp/a/b.md', baselineMarkdown: '', isDirty: true });
    const linux = mergeStartupTabs([restoredBackslash, restoredUpper], [liveSlash], 'linux-live', 'posix-backslash', 'linux');
    expect(linux.tabs.map(tab => tab.id)).toEqual(['posix-backslash', 'posix-upper', 'linux-live']);
    expect(linux.droppedRestored).toEqual([]);
    const mac = mergeStartupTabs([restoredBackslash, restoredUpper], [liveLower], 'mac-live', 'posix-backslash', 'macos');
    expect(mac.tabs.map(tab => tab.id)).toEqual(['posix-backslash', 'posix-upper', 'mac-live']);
    expect(mac.droppedRestored).toEqual([]);
  });

  it('promotes an untouched welcome tab only when it is the active choice beside other live tabs', () => {
    const restored = [restoredTab('saved-a', 'C:\\Docs\\A.md')];
    const placeholder = welcome();
    const newTab = createTab({ id: 'new-empty', baselineMarkdown: '', ephemeral: false });
    const merged = mergeStartupTabs(restored, [placeholder, newTab], placeholder.id, 'saved-a', 'windows');
    expect(merged.tabs.map(tab => tab.id)).toEqual(['saved-a', 'new-empty', 'welcome']);
    expect(merged.activeTabId).toBe('welcome');
    expect(merged.liveTabs).toEqual([newTab, placeholder]);
    expect(merged.promotedPlaceholder).toBe(placeholder);
    expect(merged.reusablePlaceholder).toBeNull();
  });

  it('falls back to the placeholder only when neither restored nor live user tabs exist', () => {
    const placeholder = welcome();
    const fallback = mergeStartupTabs([], [placeholder], placeholder.id, null, 'windows');
    expect(fallback.tabs).toEqual([placeholder]);
    expect(fallback.activeTabId).toBe('welcome');
    expect(fallback.liveTabs).toEqual([placeholder]);
    expect(fallback.reusablePlaceholder).toBeNull();
  });
});
