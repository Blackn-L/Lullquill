import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Search, X } from 'lucide-react';
import type { FolderListing } from '@/bridge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { quickOpenItems, searchQuickOpen, type QuickItem, type QuickOpenSources } from '@/lib/quick-open';
import { dirNameFromPath } from '@/lib/url';
import { removeRecentFile } from '@/lib/workspace';
import type { ModalApi, ModalHost } from './modal';
import '../styles/quick-open.css';

export interface QuickOpenOptions extends QuickOpenSources {
  listFolder?: (documentPath: string) => Promise<FolderListing>;
  onOpenTab: (id: string) => void;
  onOpenFile: (path: string) => void;
  onOpenHeading?: (index: number) => void;
  onRemove: (path: string) => void;
  onClear: () => void;
}

const PAGE_SIZE = 80;
const timeFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
});

function VisitTime({ timestamp }: { timestamp: number }) {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return null;
  return <time className="recent-item__time" dateTime={date.toISOString()}>{timeFormat.format(date)}</time>;
}

function locationLabel(item: QuickItem): string {
  if (!item.path) return item.label;
  const parent = dirNameFromPath(item.path);
  if (!parent) return item.path.startsWith('/') ? '/' : item.path;
  return /^[a-z]:$/i.test(parent) ? parent + '\\' : parent;
}

function QuickOpenDialog({ options, api }: { options: QuickOpenOptions; api: ModalApi }) {
  const { listFolder, activeTabId, tabs } = options;
  const path = tabs.find(tab => tab.id === activeTabId)?.path;
  const search = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const [query, setQuery] = useState('');
  const [entries, setEntries] = useState(options.entries);
  const [folder, setFolder] = useState<FolderListing | null>(null);
  const [failed, setFailed] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const loading = Boolean(path && listFolder && !folder && !failed);
  const headings = options.onOpenHeading ? options.headings : undefined;

  useEffect(() => {
    if (!path || !listFolder) return;
    let cancelled = false;
    void listFolder(path).then(
      result => { if (!cancelled) setFolder(result); },
      () => { if (!cancelled) setFailed(true); },
    );
    return () => { cancelled = true; };
  }, [path, listFolder]);

  const items = useMemo(() => quickOpenItems({ ...options, headings, entries }, folder),
    [options, headings, entries, folder]);
  const results = useMemo(() => searchQuickOpen(items, query), [items, query]);
  // Preserve an explicit keyboard choice if the directory finishes loading mid-search.
  const index = selectedKey ? Math.max(0, results.findIndex(item => item.key === selectedKey)) : 0;
  const selected = results[index];
  const visible = results.slice(0, Math.max(limit, index + 1));

  useLayoutEffect(() => {
    if (selected) document.getElementById(`quick-row-${index}`)?.scrollIntoView({ block: 'nearest' });
  }, [index, selected, query]);

  function open(item: QuickItem) {
    api.close();
    if (item.tabId) options.onOpenTab(item.tabId);
    else if (item.path) options.onOpenFile(item.path);
    else if (item.headingIndex !== undefined) options.onOpenHeading?.(item.headingIndex);
  }

  function filter(value: string) {
    setQuery(value);
    setSelectedKey(null);
    setLimit(PAGE_SIZE);
  }

  function removeEntry(item: QuickItem) {
    if (!item.recent) return;
    options.onRemove(item.recent.path);
    setEntries(removeRecentFile(entries, item.recent.path));
    search.current?.focus({ preventScroll: true });
  }

  function handleKeys(event: KeyboardEvent<HTMLInputElement>) {
    if (!selected || composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      open(selected);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setSelectedKey(results[(index + step + results.length) % results.length].key);
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) api.dismiss(); }}>
      <DialogContent
        className="modal--recent modal--quick-open"
        onCloseAutoFocus={api.handleCloseAutoFocus}
        onEscapeKeyDown={event => {
          if (composing.current || event.isComposing) event.preventDefault();
        }}
        onOpenAutoFocus={event => {
          event.preventDefault();
          search.current?.focus({ preventScroll: true });
        }}
      >
        <DialogTitle className="sr-only">快速打开</DialogTitle>
        <DialogDescription className="sr-only">
          用上下方向键选择，回车打开，Esc 返回。按 Tab 可移除选中项的最近记录。
        </DialogDescription>
        <div className="quick-search">
          <Search size={16} aria-hidden="true" />
          <Input
            ref={search}
            className="pl-9"
            role="combobox"
            aria-label="快速打开"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-haspopup="grid"
            aria-controls="quick-results"
            aria-activedescendant={selected ? `quick-row-${index}` : undefined}
            placeholder={headings?.length ? '搜文件名、路径或标题' : '搜文件名或路径'}
            autoComplete="off"
            spellCheck={false}
            onCompositionStart={() => { composing.current = true; }}
            onCompositionEnd={() => { composing.current = false; }}
            onKeyDown={handleKeys}
            value={query}
            onChange={event => filter(event.currentTarget.value)}
          />
        </div>
        <div
          className="modal-body"
          onScroll={({ currentTarget }) => {
            if (visible.length < results.length &&
                currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight < 160) {
              setLimit(visible.length + PAGE_SIZE);
            }
          }}
        >
          {failed && <p className="quick-note" role="status">无法读取同目录文件</p>}
          <div className="recent-list" role="grid" id="quick-results" aria-label="搜索结果" aria-rowcount={results.length}>
            {visible.map((item, row) => (
              <div
                role="row"
                className="quick-row"
                key={item.key}
                id={`quick-row-${row}`}
                aria-rowindex={row + 1}
                aria-selected={item === selected}
              >
                <div role="gridcell">
                  <button
                    type="button"
                    className="recent-item"
                    tabIndex={-1}
                    data-recent-path={item.path}
                    data-tab-id={item.tabId}
                    data-heading-index={item.headingIndex}
                    title={item.path ?? item.title}
                    onClick={() => open(item)}
                  >
                    <span className="recent-item__text">
                      <span className="recent-item__title">{item.title}</span>
                      <span className="recent-item__path"><bdi>{locationLabel(item)}</bdi></span>
                    </span>
                    {item.path && (
                      <span className="quick-meta">
                        {item.label}
                        {item.recent && !item.tabId && <VisitTime timestamp={item.recent.openedAt} />}
                      </span>
                    )}
                  </button>
                </div>
                {item.recent && (
                  <div role="gridcell">
                    <button
                      type="button"
                      className="icon-button recent-remove"
                      tabIndex={item === selected ? 0 : -1}
                      title="从最近文件中移除"
                      aria-label={`从最近文件中移除 ${item.recent.path}`}
                      onClick={() => removeEntry(item)}
                    >
                      <X size={15} aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
          {loading && <p className="quick-note" role="status">正在读取同目录文件…</p>}
          {!loading && !results.length && (
            <div className="recent-empty" role="status">
              <p className="recent-empty__title">{query.trim() ? '没有匹配的结果' : '暂无最近文件'}</p>
              {query.trim() ? (
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  onClick={() => {
                    filter('');
                    search.current?.focus({ preventScroll: true });
                  }}
                >
                  清除搜索
                </Button>
              ) : (
                <p className="recent-empty__hint">打开或保存文档后，会出现在这里。</p>
              )}
            </div>
          )}
        </div>
        <DialogFooter>
          {selected && <span className="quick-keys" aria-hidden="true">↑↓ 选择　回车打开</span>}
          {!query.trim() && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="recent-clear"
              data-action="clear-recent"
              title="同时清除对应的阅读位置和重开记录"
              disabled={!entries.length}
              onClick={() => {
                options.onClear();
                setEntries([]);
                search.current?.focus({ preventScroll: true });
              }}
            >
              清空最近文件
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function openQuickOpenDialog(host: ModalHost, options: QuickOpenOptions): void {
  host.present(api => <QuickOpenDialog options={options} api={api} />);
}
