import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FolderListing } from '../src/bridge';
import { quickOpenItems, searchQuickOpen } from '../src/lib/quick-open';
import { createTab } from '../src/lib/workspace';
import { ModalHost, preloadModalRuntime } from '../src/ui/modal';
import { openQuickOpenDialog, type QuickOpenOptions } from '../src/ui/quick-open';

const previous = createTab({ id: 'a', title: '计划.md', path: '/A/计划.md', isDirty: true });
const current = createTab({ id: 'b', title: '计划.md', path: '/B/计划.md' });
const draft = createTab({ id: 'd', isDirty: true, draftMarkdown: '不可外泄的正文' });
const folder: FolderListing = {
  directory: '/B', directoryName: 'B',
  files: [
    { path: '/B/./计划.md', name: '计划.md' },
    { path: '/B/会议记录.md', name: '会议记录.md' },
  ],
};

function options(): QuickOpenOptions {
  return {
    tabs: [current, draft, previous],
    activeTabId: 'b',
    recentTabIds: ['b', 'a', 'd'],
    entries: [
      { path: '/B/会议记录.md', title: '会议记录.md', openedAt: 20 },
      { path: '/A/计划.md', title: '计划.md', openedAt: 10 },
    ],
    onOpenTab: vi.fn(), onOpenFile: vi.fn(), onRemove: vi.fn(), onClear: vi.fn(),
  };
}

describe('quick-open search', () => {
  it('merges paths in visit order, keeps same-name files distinct, and only exposes tab metadata', () => {
    const items = quickOpenItems(options(), folder);
    expect(items.map(item => item.path)).toEqual(['/A/计划.md', null, '/B/会议记录.md', '/B/计划.md']);
    expect(items[0]).toMatchObject({ tabId: 'a', recent: { openedAt: 10 } });
    expect(JSON.stringify(items)).not.toContain('不可外泄');
    expect(searchQuickOpen(items, '未命名')[0].tabId).toBe('d');
    expect(searchQuickOpen(items, 'b/计').map(item => item.tabId)).toEqual(['b']);
    expect(searchQuickOpen(items, '会录')[0].path).toBe('/B/会议记录.md');
    expect(searchQuickOpen(items, '录会')).toEqual([]);
  });

  it('uses Windows identity for deduplication and NFC for search only', () => {
    const sources = {
      ...options(), tabs: [createTab({ path: 'C:/A/Café.md', title: 'Café.md' })],
      entries: [{ path: 'c:\\a\\CAFÉ.md', title: 'CAFÉ.md', openedAt: 30 }],
    };
    const items = quickOpenItems(sources, null, 'windows');
    expect(items).toHaveLength(1);
    expect(searchQuickOpen(items, ' CAFE\u0301 ')).toEqual(items);
    expect(quickOpenItems(sources, null, 'linux')).toHaveLength(2);
  });
});

const container = document.createElement('div');
const trigger = document.createElement('button');
let host: ModalHost;

beforeAll(async () => {
  await preloadModalRuntime();
  document.body.append(trigger, container);
  host = new ModalHost(container);
});
afterEach(() => host.cancel(false));
afterAll(() => {
  container.remove();
  trigger.remove();
});

function control(selector: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`.modal--recent ${selector}`);
  if (!element) throw new Error(`Missing quick-open element: ${selector}`);
  return element;
}

function key(key: string, isComposing = false) {
  control('input').dispatchEvent(new KeyboardEvent('keydown', { key, isComposing, bubbles: true, cancelable: true }));
}

describe('quick-open dialog', () => {
  it('opens the last visited tab on Enter and leaves IME confirmation alone', () => {
    const props = options();
    trigger.focus();
    openQuickOpenDialog(host, props);
    expect(control('.modal-title').textContent).toBe('快速打开');
    expect(document.activeElement).toBe(control('input'));
    expect(control('.recent-item__path').textContent).toBe('/A');
    expect(control('.recent-item').title).toBe('/A/计划.md');
    key('Enter', true);
    expect(host.isOpen).toBe(true);
    key('Enter');
    expect(host.isOpen).toBe(false);
    expect(document.activeElement).toBe(trigger);
    expect(props.onOpenTab).toHaveBeenCalledWith('a');
    expect(props.onOpenFile).not.toHaveBeenCalled();
  });

  it('keeps the keyboard target when a slow listing arrives', async () => {
    const props = options();
    let finish!: (listing: FolderListing) => void;
    props.listFolder = vi.fn(() => new Promise<FolderListing>(resolve => { finish = resolve; }));
    props.entries = [];
    openQuickOpenDialog(host, props);
    key('ArrowUp');
    await vi.waitFor(() => expect(control('[aria-selected="true"] .recent-item').dataset.tabId).toBe('b'));
    finish(folder);
    await vi.waitFor(() => expect(document.querySelectorAll('.recent-item')).toHaveLength(4));
    expect(props.listFolder).toHaveBeenCalledExactlyOnceWith('/B/计划.md');
    key('ArrowDown');
    await vi.waitFor(() => expect(control('[aria-selected="true"] .recent-item').dataset.tabId).toBe('a'));
    key('Enter');
    expect(props.onOpenTab).toHaveBeenCalledWith('a');
  });

  it('removes history independently of open tabs and directory results', async () => {
    const props = options();
    props.listFolder = async () => folder;
    openQuickOpenDialog(host, props);
    await vi.waitFor(() => expect(document.querySelector('.quick-note')).toBeNull());
    control('.recent-remove').click();
    expect(props.onRemove).toHaveBeenCalledExactlyOnceWith('/A/计划.md');
    await vi.waitFor(() => expect(document.querySelectorAll('.recent-remove')).toHaveLength(1));
    expect(control('.recent-item').dataset.tabId).toBe('a');
    control('.recent-clear').click();
    await vi.waitFor(() => expect(control('.recent-clear').matches(':disabled')).toBe(true));
    expect(props.onClear).toHaveBeenCalledOnce();
    expect(document.querySelectorAll('.recent-item')).toHaveLength(4);
    expect(document.querySelector('.recent-empty, .recent-remove, .recent-item__time')).toBeNull();
    expect(document.activeElement).toBe(control('input'));
    control('[data-recent-path="/B/会议记录.md"]').click();
    expect(props.onOpenFile).toHaveBeenCalledWith('/B/会议记录.md');
  });

  it('shows the empty state after clearing the last result and skips unsaved directory lookups', async () => {
    const props = { ...options(), tabs: [draft], activeTabId: draft.id, listFolder: vi.fn() };
    openQuickOpenDialog(host, props);
    control('.recent-clear').click();
    await vi.waitFor(() => expect(control('.recent-empty').textContent).toContain('暂无最近文件'));
    expect(props.listFolder).not.toHaveBeenCalled();
    key('Escape');
    expect(host.isOpen).toBe(false);
  });

  it('keeps title search available after a folder error and opens the selected duplicate heading', async () => {
    const props = options();
    props.listFolder = async () => { throw new Error('unavailable'); };
    props.headings = [
      { level: 1, text: '章节目录', pos: 0 },
      { level: 2, text: '章节目录', pos: 20 },
    ];
    props.onOpenHeading = vi.fn();
    openQuickOpenDialog(host, props);
    await vi.waitFor(() => expect(control('.quick-note').textContent).toContain('无法读取'));
    expect(document.querySelector('[data-heading-index]')).toBeNull();
    const input = control('input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, '章录');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await vi.waitFor(() => expect(document.querySelectorAll('[data-heading-index]')).toHaveLength(2));
    key('ArrowDown');
    await vi.waitFor(() => expect(control('[aria-selected="true"] .recent-item').dataset.headingIndex).toBe('1'));
    key('Enter');
    expect(props.onOpenHeading).toHaveBeenCalledWith(1);
  });
});
