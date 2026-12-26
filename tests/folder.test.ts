import { describe, expect, it } from 'vitest';
import type { FolderListing, FolderMarkdownFile } from '../src/bridge';
import {
  FOLDER_FALLBACK_LABEL,
  buildFolderView,
  filterFolderEntries,
  folderLabel,
  folderNameFromPath,
  type FolderEntryView,
  type FolderTabLike,
} from '../src/lib/folder';
import { PLATFORM } from '../src/lib/platform';

function file(path: string, name = path.split(/[\\/]/).pop() ?? path): FolderMarkdownFile {
  return { path, name };
}

function tab(overrides: Partial<FolderTabLike> & { id: string }): FolderTabLike {
  return { path: null, title: '未命名', isDirty: false, ...overrides };
}

function names(view: { entries: FolderEntryView[] }): string[] {
  return view.entries.map(entry => entry.name);
}

const windowsListing: FolderListing = {
  directory: 'C:\\Notes\\Sub',
  directoryName: 'Sub',
  files: [
    { path: 'C:\\Notes\\Sub\\Guide.md', name: 'Guide.md' },
    { path: 'C:\\Notes\\Sub\\周报 2026.MD', name: '周报 2026.MD' },
    { path: 'C:\\Notes\\Sub\\todo.txt', name: 'todo.txt' },
  ],
};

describe('filterFolderEntries', () => {
  const { entries } = buildFolderView(windowsListing, [
    tab({ id: 'guide', path: 'C:/Notes/Sub/Guide.md', title: '上手指南', isDirty: true }),
  ], 'guide', 'windows');

  it('matches only file names, preserving native order and live tab state', () => {
    expect(filterFolderEntries(entries, '  ')).toBe(entries);
    const markdown = filterFolderEntries(entries, ' .Md ');
    expect(markdown.map(entry => entry.name)).toEqual(['Guide.md', '周报 2026.MD']);
    expect(markdown[0]).toBe(entries[0]);
    expect(markdown[0]).toMatchObject({ isActive: true, isDirty: true });
    expect(filterFolderEntries(entries, '报 20')).toEqual([entries[1]]);
    expect(filterFolderEntries(entries, 'TODO')).toEqual([entries[2]]);
    expect(filterFolderEntries(entries, '上手指南')).toEqual([]);
    expect(filterFolderEntries(entries, 'Notes')).toEqual([]);
    expect(filterFolderEntries(entries, '.*')).toEqual([]);
    expect(entries).toHaveLength(3);
  });

  it('matches literal punctuation and canonically equivalent Unicode without rewriting the file name', () => {
    const entry = { ...entries[0], name: '[Cafe\u0301].md' };
    expect(filterFolderEntries([entry], '[CAFÉ]')).toEqual([entry]);
    expect(entry.name).toBe('[Cafe\u0301].md');
  });
});

describe('buildFolderView: open and active state', () => {
  it('marks a clean open tab that is active and leaves closed files plain', () => {
    const listing: FolderListing = windowsListing;
    const tabs: FolderTabLike[] = [
      tab({ id: 'tab-a', path: 'C:\\Notes\\Sub\\Guide.md', title: '上手指南', isDirty: false }),
    ];

    const view = buildFolderView(listing, tabs, 'tab-a', 'windows');

    expect(view.directory).toBe('C:\\Notes\\Sub');
    expect(view.directoryName).toBe('Sub');
    expect(view.openCount).toBe(1);
    expect(view.entries).toEqual([
      {
        path: 'C:\\Notes\\Sub\\Guide.md',
        name: 'Guide.md',
        title: '上手指南',
        isOpen: true,
        isActive: true,
        isDirty: false,
      },
      {
        path: 'C:\\Notes\\Sub\\周报 2026.MD',
        name: '周报 2026.MD',
        title: '周报 2026.MD',
        isOpen: false,
        isActive: false,
        isDirty: false,
      },
      {
        path: 'C:\\Notes\\Sub\\todo.txt',
        name: 'todo.txt',
        title: 'todo.txt',
        isOpen: false,
        isActive: false,
        isDirty: false,
      },
    ]);
  });

  it('reports dirty and forceDirty flags from the matching open tab and prefers its title', () => {
    const listing: FolderListing = {
      directory: '/notes',
      directoryName: 'notes',
      files: [file('/notes/a.md'), file('/notes/b.md'), file('/notes/c.md'), file('/notes/d.md')],
    };
    const tabs: FolderTabLike[] = [
      tab({ id: 't-a', path: '/notes/a.md', title: '草稿 A', isDirty: true }),
      tab({ id: 't-b', path: '/notes/b.md', title: '强制未保存 B', isDirty: false, forceDirty: true }),
      tab({ id: 't-c', path: '/notes/c.md', title: '已保存 C', isDirty: false, forceDirty: false }),
      tab({ id: 't-d', path: '/notes/d.md', title: '后台脏 D', isDirty: true, forceDirty: false }),
    ];

    const view = buildFolderView(listing, tabs, 't-a', 'linux');

    expect(view.openCount).toBe(4);
    expect(view.entries.map(entry => entry.isOpen)).toEqual([true, true, true, true]);
    expect(view.entries.map(entry => entry.isDirty)).toEqual([true, true, false, true]);
    expect(view.entries.map(entry => entry.isActive)).toEqual([true, false, false, false]);
    expect(view.entries.map(entry => entry.title)).toEqual(['草稿 A', '强制未保存 B', '已保存 C', '后台脏 D']);
  });

  it('marks as active only the entry whose open tab id equals activeTabId', () => {
    const listing: FolderListing = {
      directory: '/notes',
      directoryName: 'notes',
      files: [file('/notes/a.md'), file('/notes/b.md')],
    };
    const tabs: FolderTabLike[] = [
      tab({ id: 'tab-a', path: '/notes/a.md', title: 'A', isDirty: false }),
      tab({ id: 'tab-b', path: '/notes/b.md', title: 'B', isDirty: true }),
    ];

    const view = buildFolderView(listing, tabs, 'tab-b', 'linux');

    expect(view.entries[0]).toMatchObject({ isOpen: true, isActive: false, isDirty: false, title: 'A' });
    expect(view.entries[1]).toMatchObject({ isOpen: true, isActive: true, isDirty: true, title: 'B' });
    expect(view.openCount).toBe(2);
  });

  it('never infers active state from an open path when activeTabId is null, missing or untitled', () => {
    const listing: FolderListing = {
      directory: '/notes',
      directoryName: 'notes',
      files: [file('/notes/a.md'), file('/notes/closed.md')],
    };
    const tabs: FolderTabLike[] = [
      tab({ id: 'tab-a', path: '/notes/a.md', title: 'A', isDirty: false }),
      tab({ id: 'tab-new', path: null, title: '未命名', isDirty: true }),
    ];

    for (const activeTabId of [null, 'tab-new', 'tab-does-not-exist', '']) {
      const view = buildFolderView(listing, tabs, activeTabId, 'linux');
      expect(view.entries[0]).toMatchObject({ isOpen: true, isActive: false });
      expect(view.entries[1]).toMatchObject({ isOpen: false, isActive: false });
      expect(view.openCount).toBe(1);
    }
  });

  it('ignores untitled tabs with null or empty paths even when they are dirty and active', () => {
    const listing: FolderListing = {
      directory: '/notes',
      directoryName: 'notes',
      files: [file('/notes/a.md'), file('/notes/未命名.md')],
    };
    const tabs: FolderTabLike[] = [
      tab({ id: 'tab-null', path: null, title: '未命名', isDirty: true, forceDirty: true }),
      tab({ id: 'tab-empty', path: '', title: '未命名 2', isDirty: true }),
      tab({ id: 'tab-null-text', path: null, title: 'a.md', isDirty: false }),
    ];

    for (const activeTabId of ['tab-null', 'tab-empty', 'tab-null-text', null]) {
      const view = buildFolderView(listing, tabs, activeTabId, 'linux');
      expect(view.openCount).toBe(0);
      expect(view.entries.every(entry => !entry.isOpen && !entry.isActive && !entry.isDirty)).toBe(true);
      expect(view.entries.map(entry => entry.title)).toEqual(['a.md', '未命名.md']);
    }
  });

  it('uses the active tab as representative and treats any dirty duplicate tab as dirty', () => {
    const listing: FolderListing = {
      directory: '/notes',
      directoryName: 'notes',
      files: [file('/notes/a.md')],
    };
    const firstClean: FolderTabLike = tab({ id: 'tab-old', path: '/notes/a.md', title: '旧标题', isDirty: false });
    const secondDirty: FolderTabLike = tab({ id: 'tab-new', path: '/notes/a.md', title: '新标题', isDirty: true });

    const activeSecond = buildFolderView(listing, [firstClean, secondDirty], 'tab-new', 'linux');
    expect(activeSecond.openCount).toBe(1);
    expect(activeSecond.entries[0]).toEqual({
      path: '/notes/a.md',
      name: 'a.md',
      title: '新标题',
      isOpen: true,
      isActive: true,
      isDirty: true,
    });

    const activeFirst = buildFolderView(listing, [firstClean, secondDirty], 'tab-old', 'linux');
    expect(activeFirst.openCount).toBe(1);
    expect(activeFirst.entries[0]).toMatchObject({ title: '旧标题', isOpen: true, isActive: true, isDirty: true });

    const neitherActive = buildFolderView(listing, [firstClean, secondDirty], 'tab-other', 'linux');
    expect(neitherActive.entries[0]).toMatchObject({ title: '旧标题', isOpen: true, isActive: false, isDirty: true });
  });
});

describe('buildFolderView: titles, order and counts', () => {
  it('keeps the native listing order verbatim instead of re-sorting', () => {
    const listing: FolderListing = {
      directory: '/notes',
      directoryName: 'notes',
      files: [
        file('/notes/zeta.md'),
        file('/notes/01-first.md'),
        file('/notes/Alpha.md'),
        file('/notes/周报.md'),
      ],
    };
    const tabs: FolderTabLike[] = [tab({ id: 'tab-alpha', path: '/notes/Alpha.md', title: 'Alpha 草稿', isDirty: true })];

    const view = buildFolderView(listing, tabs, 'tab-alpha', 'linux');

    expect(names(view)).toEqual(['zeta.md', '01-first.md', 'Alpha.md', '周报.md']);
    expect(view.entries[2]).toMatchObject({ isOpen: true, isActive: true, isDirty: true, title: 'Alpha 草稿' });
  });

  it('falls back to the file name when an open tab has a blank or missing title', () => {
    const listing: FolderListing = {
      directory: '/notes',
      directoryName: 'notes',
      files: [file('/notes/a.md', 'a.md'), file('/notes/b.md', 'b.md'), file('/notes/c.md', 'c.md')],
    };
    const tabs = [
      tab({ id: 't-a', path: '/notes/a.md', title: '   ', isDirty: true }),
      tab({ id: 't-b', path: '/notes/b.md', title: '', isDirty: false }),
      { id: 't-c', path: '/notes/c.md', isDirty: false } as unknown as FolderTabLike,
      tab({ id: 't-x', title: '无路径', isDirty: true }),
    ] as FolderTabLike[];

    const view = buildFolderView(listing, tabs, 't-a', 'linux');

    expect(view.entries.map(entry => entry.title)).toEqual(['a.md', 'b.md', 'c.md']);
    expect(view.entries.map(entry => entry.isDirty)).toEqual([true, false, false]);
  });

  it('counts open entries among listed files only, once per file', () => {
    const listing: FolderListing = {
      directory: '/notes',
      directoryName: 'notes',
      files: [file('/notes/a.md'), file('/notes/b.md'), file('/notes/c.md')],
    };
    const tabs: FolderTabLike[] = [
      tab({ id: 't-a1', path: '/notes/a.md', title: 'A', isDirty: false }),
      tab({ id: 't-a2', path: '/notes/./a.md', title: 'A again', isDirty: false }),
      tab({ id: 't-b', path: '/notes/b.md', title: 'B', isDirty: true }),
      tab({ id: 't-outside', path: '/elsewhere/other.md', title: 'Other', isDirty: true }),
      tab({ id: 't-untitled', path: null, title: '未命名', isDirty: true }),
    ];

    const view = buildFolderView(listing, tabs, 't-outside', 'linux');

    expect(view.entries.map(entry => entry.isOpen)).toEqual([true, true, false]);
    expect(view.entries.map(entry => entry.isActive)).toEqual([false, false, false]);
    expect(view.entries.map(entry => entry.isDirty)).toEqual([false, true, false]);
    expect(view.openCount).toBe(2);
    expect(names(view)).toEqual(['a.md', 'b.md', 'c.md']);
  });

  it('returns an empty openCount for an empty listing or when no tabs are open', () => {
    const emptyListing: FolderListing = { directory: '/notes', directoryName: 'notes', files: [] };
    expect(buildFolderView(emptyListing, [tab({ id: 't-a', path: '/notes/a.md', title: 'A', isDirty: true })], 't-a', 'linux')).toEqual({
      directory: '/notes',
      directoryName: 'notes',
      entries: [],
      openCount: 0,
    });

    const allClosed = buildFolderView(windowsListing, [], null, 'windows');
    expect(allClosed.openCount).toBe(0);
    expect(allClosed.entries.every(entry => !entry.isOpen && !entry.isActive && !entry.isDirty)).toBe(true);
    expect(allClosed.entries.map(entry => entry.title)).toEqual(['Guide.md', '周报 2026.MD', 'todo.txt']);
  });
});

describe('buildFolderView: platform path equality', () => {
  it('matches Windows paths case-insensitively across separators and dot segments', () => {
    const listing: FolderListing = {
      directory: 'C:\\Notes\\Sub',
      directoryName: 'Sub',
      files: [
        { path: 'C:\\Notes\\Sub\\Guide.md', name: 'Guide.md' },
        { path: 'D:\\Notes\\Sub\\Guide.md', name: 'Guide.md' },
      ],
    };

    for (const variant of [
      'c:/notes/sub/guide.md',
      'C:/NOTES/SUB/GUIDE.MD',
      'c:\\notes\\.\\sub\\x\\..\\Guide.md',
      'C:\\Notes\\\\Sub\\Guide.md',
    ]) {
      const tabs: FolderTabLike[] = [tab({ id: 'tab-1', path: variant, title: '指南', isDirty: false })];
      const view = buildFolderView(listing, tabs, 'tab-1', 'windows');
      // 同名的另一个盘符路径不是同一个文件。
      expect(view.entries[0]).toMatchObject({ isOpen: true, isActive: true, isDirty: false, title: '指南' });
      expect(view.entries[1]).toMatchObject({ isOpen: false, isActive: false, isDirty: false, title: 'Guide.md' });
      expect(view.openCount).toBe(1);
    }
  });

  it('keeps POSIX semantics on Linux and macOS instead of Windows folding', () => {
    const linuxListing: FolderListing = {
      directory: '/home/me/notes',
      directoryName: 'notes',
      files: [
        { path: '/home/me/notes/guide.md', name: 'guide.md' },
        { path: '/tmp/a\\b.md', name: 'a\\b.md' },
      ],
    };
    const linuxTabs: FolderTabLike[] = [
      tab({ id: 'case-differs', path: '/home/me/notes/Guide.md', title: '大写路径', isDirty: false }),
      tab({ id: 'backslash-as-separator', path: '/tmp/a/b.md', title: '当作分隔符', isDirty: false }),
      tab({ id: 'tilde-segments', path: '/home/me/notes/./tmp/../guide.md', title: '小写路径', isDirty: true }),
    ];

    const linuxView = buildFolderView(linuxListing, linuxTabs, 'tilde-segments', 'linux');

    // guide.md 只匹配第三条（大小写不同不算同一个文件）；a\b.md 是带反斜杠的单个文件名。
    expect(linuxView.entries[0]).toMatchObject({ isOpen: true, isActive: true, isDirty: true, title: '小写路径' });
    expect(linuxView.entries[1]).toMatchObject({ isOpen: false, isActive: false, isDirty: false, title: 'a\\b.md' });
    expect(linuxView.openCount).toBe(1);

    const macListing: FolderListing = {
      directory: '/Users/me/Notes',
      directoryName: 'Notes',
      files: [{ path: '/Users/me/Notes/A.md', name: 'A.md' }],
    };
    const macTabs: FolderTabLike[] = [
      tab({ id: 'mac-case', path: '/Users/me/notes/a.md', title: '小写', isDirty: true }),
    ];
    const macView = buildFolderView(macListing, macTabs, 'mac-case', 'macos');
    expect(macView.entries[0]).toMatchObject({ isOpen: false, isActive: false, isDirty: false, title: 'A.md' });
    expect(macView.openCount).toBe(0);
  });

  it('defaults to the runtime PLATFORM when no platform argument is passed', () => {
    const listing: FolderListing = {
      directory: 'C:\\Notes',
      directoryName: 'Notes',
      files: [{ path: 'C:\\Notes\\A.md', name: 'A.md' }],
    };
    const tabs: FolderTabLike[] = [tab({ id: 't-a', path: 'c:/notes/a.md', title: 'A', isDirty: false })];

    const view = buildFolderView(listing, tabs, 't-a');

    expect(view.entries[0].isOpen).toBe(PLATFORM === 'windows');
    expect(view.entries[0].isActive).toBe(PLATFORM === 'windows');
  });
});

describe('folderLabel and defensive input handling', () => {
  it('keeps native folder labels including root text and only falls back for empty values', () => {
    expect(folderLabel('笔记 与 资料')).toBe('笔记 与 资料');
    expect(folderLabel('C:\\')).toBe('C:\\');
    expect(folderLabel('/')).toBe('/');
    expect(folderLabel('')).toBe(FOLDER_FALLBACK_LABEL);
    expect(folderLabel('   ')).toBe(FOLDER_FALLBACK_LABEL);
    expect(folderLabel(null)).toBe(FOLDER_FALLBACK_LABEL);
    expect(folderLabel(undefined)).toBe(FOLDER_FALLBACK_LABEL);
  });

  it('passes root directoryName through and falls back when the listing omits it', () => {
    const rootListing: FolderListing = {
      directory: 'C:\\',
      directoryName: 'C:\\',
      files: [{ path: 'C:\\note.md', name: 'note.md' }],
    };
    expect(buildFolderView(rootListing, [], 't', 'windows').directoryName).toBe('C:\\');

    const missingLabel = { directory: 'C:\\', files: [] } as unknown as FolderListing;
    expect(buildFolderView(missingLabel, [], null, 'windows').directoryName).toBe(FOLDER_FALLBACK_LABEL);
  });

  it('tolerates malformed listings and tabs without throwing', () => {
    const malformedListing = {
      directory: 42,
      directoryName: null,
      files: [
        null,
        'not-an-entry',
        { path: 7, name: 'bad.md' },
        { path: '', name: 'empty.md' },
        { path: '/notes/ok.md' },
        { path: '/notes/named.md', name: 'Named.md', extra: true },
        { path: '/notes/blank-title.md', name: 'blank-title.md' },
      ],
    } as unknown as FolderListing;
    const malformedTabs = [
      null,
      'tab',
      { id: 'no-path', title: '没有路径', isDirty: true },
      { id: 'bad-path', path: 123, title: '坏路径', isDirty: true },
      { id: 't-ok', path: '/notes/ok.md', title: 'OK', isDirty: true },
      { path: '/notes/blank-title.md', title: '   ', isDirty: false },
    ] as unknown as FolderTabLike[];

    const view = buildFolderView(malformedListing, malformedTabs, 't-ok', 'linux');

    expect(view.directory).toBe('');
    expect(view.directoryName).toBe(FOLDER_FALLBACK_LABEL);
    expect(view.openCount).toBe(2);
    expect(view.entries).toEqual([
      { path: '/notes/ok.md', name: 'ok.md', title: 'OK', isOpen: true, isActive: true, isDirty: true },
      { path: '/notes/named.md', name: 'Named.md', title: 'Named.md', isOpen: false, isActive: false, isDirty: false },
      {
        path: '/notes/blank-title.md',
        name: 'blank-title.md',
        title: 'blank-title.md',
        isOpen: true,
        isActive: false,
        isDirty: false,
      },
    ]);
  });

  it('returns an empty view for null listings and non-array tabs', () => {
    expect(buildFolderView(null as unknown as FolderListing, undefined as unknown as FolderTabLike[], null, 'linux')).toEqual({
      directory: '',
      directoryName: FOLDER_FALLBACK_LABEL,
      entries: [],
      openCount: 0,
    });
    expect(buildFolderView(windowsListing, null as unknown as FolderTabLike[], null, 'windows').entries).toHaveLength(3);
  });
});

describe('folderNameFromPath', () => {
  it('derives the containing folder from Windows paths with either separator', () => {
    expect(folderNameFromPath('C:\\notes\\guide.md', 'windows')).toBe('notes');
    expect(folderNameFromPath('C:/notes/guide.md', 'windows')).toBe('notes');
    expect(folderNameFromPath('C:\\Users\\me\\My Notes\\周报 2026.MD', 'windows')).toBe('My Notes');
    expect(folderNameFromPath('C:\\Users\\me\\笔记\\草稿.markdown', 'windows')).toBe('笔记');
    // A folder path with a trailing separator names itself.
    expect(folderNameFromPath('C:\\notes\\', 'windows')).toBe('notes');
    expect(folderNameFromPath('C:/notes//', 'windows')).toBe('notes');
  });

  it('derives the containing folder from POSIX paths using only the slash separator', () => {
    expect(folderNameFromPath('/home/me/notes/guide.md', 'linux')).toBe('notes');
    expect(folderNameFromPath('/Users/me/Documents/项目 笔记/readme.txt', 'macos')).toBe('项目 笔记');
    expect(folderNameFromPath('/notes/', 'linux')).toBe('notes');
    expect(folderNameFromPath('/tmp/a.md/', 'linux')).toBe('a.md');
  });

  it('keeps backslashes as literal filename characters on Linux and macOS', () => {
    // POSIX allows `\` inside a single path component; it must not split the
    // trigger label into a fake directory. This mirrors pathsEqual semantics.
    expect(folderNameFromPath('/home/me/notes/a\\b.md', 'linux')).toBe('notes');
    expect(folderNameFromPath('/home/me/notes/a\\b.md', 'macos')).toBe('notes');
    expect(folderNameFromPath('/home/me/notes\\x/a\\b.md', 'linux')).toBe('notes\\x');
    expect(folderNameFromPath('/home/me/notes\\x/', 'linux')).toBe('notes\\x');
    expect(folderNameFromPath('C:\\notes\\a.md', 'linux')).toBe('');
    expect(folderNameFromPath('\\\\', 'linux')).toBe('');
    // A drive-shaped directory name is ordinary on POSIX; no backslash is appended.
    expect(folderNameFromPath('/home/me/C:/a.md', 'linux')).toBe('C:');
  });

  it('keeps roots readable instead of returning an empty or dangling label', () => {
    expect(folderNameFromPath('/guide.md', 'linux')).toBe('/');
    expect(folderNameFromPath('/', 'linux')).toBe('/');
    expect(folderNameFromPath('///', 'linux')).toBe('/');
    expect(folderNameFromPath('C:\\guide.md', 'windows')).toBe('C:\\');
    expect(folderNameFromPath('C:/guide.md', 'windows')).toBe('C:\\');
    // Drive letters keep their input case; the root is shown with a backslash.
    expect(folderNameFromPath('d:\\', 'windows')).toBe('d:\\');
    expect(folderNameFromPath('D:/guide.md', 'windows')).toBe('D:\\');
    // UNC share root falls back to the share name; subfolders keep their own name.
    expect(folderNameFromPath('\\\\server\\share\\guide.md', 'windows')).toBe('share');
    expect(folderNameFromPath('\\\\server\\share\\docs\\guide.md', 'windows')).toBe('docs');
    expect(folderNameFromPath('//server/share/guide.md', 'windows')).toBe('share');
  });

  it('returns an empty label for values without a meaningful folder name', () => {
    expect(folderNameFromPath('')).toBe('');
    expect(folderNameFromPath('guide.md', 'windows')).toBe('');
    expect(folderNameFromPath('guide.md', 'linux')).toBe('');
    expect(folderNameFromPath('./guide.md', 'windows')).toBe('');
    expect(folderNameFromPath('./guide.md', 'linux')).toBe('');
    expect(folderNameFromPath('../guide.md', 'windows')).toBe('');
    expect(folderNameFromPath('../guide.md', 'linux')).toBe('');
    expect(folderNameFromPath('./', 'windows')).toBe('');
    expect(folderNameFromPath('./', 'linux')).toBe('');
    expect(folderNameFromPath('../', 'windows')).toBe('');
    expect(folderNameFromPath('../', 'linux')).toBe('');
    expect(folderNameFromPath('..', 'windows')).toBe('');
    expect(folderNameFromPath('.', 'linux')).toBe('');
  });

  it('uses the runtime platform separators when no platform argument is passed', () => {
    expect(folderNameFromPath('/home/me/notes/a\\b.md')).toBe(PLATFORM === 'windows' ? 'a' : 'notes');
  });
});

describe('fileNameFromPath fallback follows the same platform semantics', () => {
  it('keeps a backslash inside a POSIX filename when a native entry omits name', () => {
    const listing = {
      directory: '/home/me/notes',
      directoryName: 'notes',
      files: [{ path: '/home/me/notes/a\\b.md' }],
    } as unknown as FolderListing;
    expect(buildFolderView(listing, [], null, 'linux').entries[0].name).toBe('a\\b.md');
    expect(buildFolderView(listing, [], null, 'macos').entries[0].name).toBe('a\\b.md');
    // On Windows the same backslash is a separator and the tail is the name.
    const windowsEntry = buildFolderView(
      { directory: 'C:\\notes', directoryName: 'notes', files: [{ path: 'C:\\notes\\a\\b.md' }] } as unknown as FolderListing,
      [],
      null,
      'windows',
    );
    expect(windowsEntry.entries[0].name).toBe('b.md');
  });
});
