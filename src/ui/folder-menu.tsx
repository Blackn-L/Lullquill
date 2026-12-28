import { createRoot, type Root } from 'react-dom/client';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  Ellipsis as MoreHorizontal,
  FileText,
  Folder,
  FolderOpen,
  LoaderCircle,
  Pencil,
  Search,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { toErrorMessage, type FolderListing } from '@/bridge';
import { PLATFORM } from '@/lib/platform';
import {
  buildFolderView,
  filterFolderEntries,
  folderLabel,
  folderNameFromPath,
  type FolderEntryView,
  type FolderTabLike,
} from '@/lib/folder';

/** Outcome of activating a row: already mounted synchronously, or still loading. */
export type FolderOpenResult =
  | { status: 'opened' }
  | { status: 'pending'; completion: Promise<boolean> };

/**
 * Same-folder Markdown quick picker rendered by the lazy React island in the
 * tab strip. Radix DropdownMenu supplies the controlled open state, roving
 * focus, nested submenu, typeahead, Escape/outside dismissal and focus return.
 * The native listing stays read-only; opening a row is delegated to the app
 * controller, which opens or focuses the document's existing tab. The header
 * and each row's action submenu delegate file-manager operations to the app
 * controller, which owns their toasts and workspace state updates.
 */
export interface FolderMenuProps {
  documentPath: string | null;
  activeTabId: string | null;
  tabs: FolderTabLike[];
  listFolder(documentPath: string): Promise<FolderListing>;
  onOpenFile(path: string): FolderOpenResult;
  /** Move keyboard focus into the active editor after a row was selected. */
  onFocusEditor(): void;
  /** Reveal the directory (or a sibling file) in the OS file manager. */
  onOpenFileLocation(path: string): Promise<boolean>;
  /** Copy a sibling's absolute path; the controller shows the toast. */
  onCopyFilePath(path: string): Promise<boolean>;
  /** Ask for a new name and rename the file; the controller shows the toast. */
  onRenameFile(path: string, currentName: string): Promise<boolean>;
}

type FolderListLoader = (documentPath: string) => Promise<FolderListing>;

type FolderLoadState =
  | { status: 'idle' }
  | { status: 'loading'; path: string }
  | { status: 'ready'; path: string; listing: FolderListing }
  | { status: 'error'; path: string; message: string };

const FOLDER_ITEM_CLASS =
  'folder-menu__item min-h-8 pointer-coarse:min-h-10 gap-2 rounded-[7px] px-2.5 py-1.5 text-[13px] leading-5 text-lq-text';
const FOLDER_ITEM_ACTIVE_CLASS = `${FOLDER_ITEM_CLASS} bg-lq-surface-hover font-medium focus:bg-lq-surface-hover`;
const FOLDER_ITEM_IDLE_CLASS = `${FOLDER_ITEM_CLASS} hover:bg-lq-surface-hover-subtle focus:bg-lq-surface-hover-subtle`;
const FOLDER_MORE_CLASS =
  'folder-menu__more p-0 rounded-[7px] focus:bg-lq-surface-hover data-open:bg-lq-surface-hover';
const FOLDER_ACTION_CLASS =
  'folder-menu__action min-h-8 pointer-coarse:min-h-10 gap-2 rounded-[7px] px-2.5 py-1.5 text-[13px] leading-5 text-lq-text';

const HINT_EXTENSIONS = '仅列出本层 Markdown 文件（md / markdown / mdown / mkd / txt）';
const HINT_ONLY_ACTIVE = '当前目录没有其他 Markdown 文档';
const LOCATION_LABEL =
  PLATFORM === 'windows'
    ? '在文件资源管理器中打开当前目录'
    : PLATFORM === 'macos'
      ? '在访达中打开当前目录'
      : '打开当前目录';

/** One React root per host element so prop pushes preserve open state and focus. */
const roots = new WeakMap<HTMLElement, Root>();

function FolderMenu(props: FolderMenuProps) {
  const { documentPath, activeTabId, tabs } = props;
  const savedPath = typeof documentPath === 'string' && documentPath.length > 0 ? documentPath : null;

  const [open, setOpen] = useState(false);
  const [rowMenuPath, setRowMenuPath] = useState<string | null>(null);
  const [load, setLoad] = useState<FolderLoadState>({ status: 'idle' });
  const [query, setQuery] = useState('');
  const requestSeq = useRef(0);
  const openRef = useRef(open);
  openRef.current = open;
  const listFolderRef = useRef<FolderListLoader>(props.listFolder);
  listFolderRef.current = props.listFolder;
  const contentRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const locationRef = useRef<HTMLButtonElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const resultsRef = useRef<HTMLDivElement | null>(null);
  const composingRef = useRef(false);
  const focusFirstRowRef = useRef(false);
  const focusEditorRef = useRef(props.onFocusEditor);
  focusEditorRef.current = props.onFocusEditor;
  // File-manager actions that open another window ask Radix not to restore
  // focus to the tab-strip trigger when the menu closes. A failed action
  // repairs focus itself after the menu is gone.
  const suppressCloseFocusRef = useRef(false);
  const locationRequestRef = useRef(0);
  // Row chosen for rename; the controller is invoked only after Radix has
  // closed the picker and returned focus to its trigger, so the dialog has a
  // stable, connected restore target when it is cancelled.
  const pendingRenameRef = useRef<FolderEntryView | null>(null);

  const focusTrigger = () => {
    triggerRef.current?.focus({ preventScroll: true });
  };

  // Only pick file main items; the trailing "more" submenu triggers are also
  // role=menuitem so keyboard users can reach them with Radix roving focus.
  const getMainItems = (): HTMLElement[] => {
    const results = resultsRef.current;
    if (!results) return [];
    return Array.from(results.querySelectorAll<HTMLElement>('.folder-menu__item[data-folder-path]'));
  };

  // A pending open normally lets mountTab focus the new editor. Only repair
  // focus if the close itself left it on the trigger/body; never pull it away
  // from a control the user deliberately moved to while the read was pending.
  const focusEditorIfUnclaimed = () => {
    const active = document.activeElement;
    if (!active || active === document.body || active === triggerRef.current) {
      focusEditorRef.current();
    }
  };
  // The row chosen for the current close, and whether its editor is ready.
  // Only an already-mounted target may take focus when Radix closes; a row
  // still reading its file leaves focus on the trigger until mountTab focuses
  // the new editor (or the failure path leaves the trigger focused).
  const selectionRef = useRef<{
    pending: boolean;
    settled: boolean;
    succeeded: boolean;
    menuClosed: boolean;
  } | null>(null);

  // Fetch whenever the menu opens or the active document's path changes while
  // it is open. The request counter makes stale or cancelled responses inert;
  // switching documents never flashes the previous folder's rows.
  useEffect(() => {
    const requestId = (requestSeq.current += 1);
    composingRef.current = false;
    setRowMenuPath(null);
    if (!open || !savedPath) {
      return;
    }
    setQuery('');
    setLoad({ status: 'loading', path: savedPath });
    let request: Promise<FolderListing>;
    try {
      request = Promise.resolve(listFolderRef.current(savedPath));
    } catch (error) {
      setLoad({ status: 'error', path: savedPath, message: toErrorMessage(error) });
      return;
    }
    request.then(
      listing => {
        if (requestSeq.current !== requestId) {
          return;
        }
        setLoad({ status: 'ready', path: savedPath, listing });
      },
      error => {
        if (requestSeq.current !== requestId) {
          return;
        }
        setLoad({ status: 'error', path: savedPath, message: toErrorMessage(error) });
      },
    );
    return () => {
      if (requestSeq.current === requestId) {
        requestSeq.current += 1;
      }
    };
  }, [open, savedPath]);

  const handleOpenChange = (nextOpen: boolean) => {
    openRef.current = nextOpen;
    if (nextOpen) {
      // Reopening always refetches and starts from a clean loading state.
      selectionRef.current = null;
      suppressCloseFocusRef.current = false;
      pendingRenameRef.current = null;
      // Invalidate an open-location request from the previous menu session.
      locationRequestRef.current += 1;
      setRowMenuPath(null);
      setLoad(savedPath ? { status: 'loading', path: savedPath } : { status: 'idle' });
    } else {
      setRowMenuPath(null);
    }
    setOpen(nextOpen);
  };

  const closeMenu = () => {
    openRef.current = false;
    setRowMenuPath(null);
    setOpen(false);
  };

  const rawListing: unknown = load.status === 'ready' ? load.listing : null;
  const readyListing =
    savedPath !== null &&
    load.status === 'ready' &&
    load.path === savedPath &&
    rawListing !== null &&
    typeof rawListing === 'object'
      ? load.listing
      : null;
  const errorMessage =
    savedPath !== null && load.status === 'error' && load.path === savedPath ? load.message : null;

  // The native listing is authoritative once it arrives; until then (or after
  // an error) derive the label with this platform's path separators. A listing
  // without a usable folder name falls back to the generic current-directory
  // label instead of inventing a name.
  const listedFolderName =
    readyListing &&
    typeof readyListing.directoryName === 'string' &&
    readyListing.directoryName.trim().length > 0
      ? folderLabel(readyListing.directoryName)
      : '';
  const folderName = readyListing
    ? listedFolderName
    : savedPath
      ? folderNameFromPath(savedPath)
      : '';
  const hasFolderName = folderName.length > 0;
  const triggerLabel = hasFolderName ? folderName : '当前目录';
  const unsavedTriggerLabel = '当前目录：保存当前文档后，可在这里查看本目录的 Markdown 文档';
  const triggerAriaLabel =
    savedPath === null
      ? unsavedTriggerLabel
      : hasFolderName
        ? `当前目录：${folderName}`
        : '当前目录';
  const triggerTitle =
    savedPath === null
      ? unsavedTriggerLabel
      : hasFolderName
        ? `当前目录：${folderName}（点击查看本目录的 Markdown 文档）`
        : '当前目录（点击查看本目录的 Markdown 文档）';

  const view = useMemo(
    () => readyListing ? buildFolderView(readyListing, tabs, activeTabId) : null,
    [readyListing, tabs, activeTabId],
  );
  const entryCount = view?.entries.length ?? 0;
  const entries = filterFolderEntries(view?.entries ?? [], query);
  const hasQuery = query.trim().length > 0;
  const onlyActiveDocument =
    view !== null &&
    view.entries.length === 1 &&
    view.entries[0]?.isActive === true &&
    !hasQuery;

  // ArrowDown on the trigger keeps its direct route to the first file.
  // Other openings let users type even while the directory is loading.
  useEffect(() => {
    if (!open || entryCount === 0) {
      return;
    }
    const content = contentRef.current;
    if (!content) {
      return;
    }
    const active = document.activeElement;
    if (active === content || active === document.body || active === null) {
      const target = focusFirstRowRef.current
        ? getMainItems()[0]
        : searchRef.current;
      if (target instanceof HTMLElement) target.focus({ preventScroll: true });
    }
  }, [open, entryCount]);

  const updateSearch = (value: string) => {
    setQuery(value);
    setRowMenuPath(null);
    if (resultsRef.current) resultsRef.current.scrollTop = 0;
  };

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Keep typing (including spaces) and IME candidate selection out of
    // Radix's typeahead and roving focus handlers.
    event.stopPropagation();
    const { key, nativeEvent } = event;
    if (composingRef.current || nativeEvent.isComposing || nativeEvent.keyCode === 229) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (key !== 'Enter' && key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Tab') return;

    if (key === 'Tab' && event.shiftKey) {
      const location = locationRef.current;
      if (location) {
        event.preventDefault();
        location.focus({ preventScroll: true });
      }
      return;
    }

    event.preventDefault();
    const items = getMainItems();
    if (items.length === 0) return;
    const target = key === 'ArrowUp' ? items[items.length - 1] : items[0];
    if (!target) return;
    if (key === 'Enter') target.click();
    // Deliberately scroll: ArrowUp must bring the last (possibly off-screen)
    // main row into view while search and the footer hint stay put.
    else target.focus();
  };

  const handleLocationKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    // Native Enter/Space click semantics stay intact; stopping propagation
    // keeps Radix's menu typeahead and roving handlers out of the header.
    event.stopPropagation();
    if (event.nativeEvent.isComposing) return;
    const { key } = event;
    if (key === 'Tab') {
      event.preventDefault();
      if (event.shiftKey) {
        focusTrigger();
        return;
      }
      const search = searchRef.current;
      const first = getMainItems()[0];
      const target = search ?? first;
      target?.focus({ preventScroll: true });
      return;
    }
    if (key === 'ArrowDown') {
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      event.preventDefault();
      const first = getMainItems()[0];
      const target = first ?? searchRef.current;
      target?.focus({ preventScroll: true });
    }
  };

  // Radix normally focuses each item on hover and the menu on pointer leave.
  // Neither should interrupt typing or a composition in the search field.
  // Only pointer movement is prevented, so clicking the ellipsis still works.
  const keepSearchFocus = (event: PointerEvent<HTMLElement>) => {
    if (document.activeElement === searchRef.current) event.preventDefault();
  };

  const runOpenLocation = (path: string, closeOnSuccess: boolean) => {
    const requestId = (locationRequestRef.current += 1);
    suppressCloseFocusRef.current = true;
    let pending: Promise<boolean>;
    try {
      pending = Promise.resolve(props.onOpenFileLocation(path));
    } catch {
      pending = Promise.resolve(false);
    }
    const settle = (opened: boolean) => {
      if (requestId !== locationRequestRef.current) return;
      if (opened) {
        if (closeOnSuccess) closeMenu();
        return;
      }
      // Failure: the controller already showed the error toast. Only return
      // focus to the trigger once the menu is really closed; if it is still
      // open (header click failed), the user keeps their place inside it.
      suppressCloseFocusRef.current = false;
      setRowMenuPath(null);
      if (!openRef.current) focusTrigger();
    };
    void pending.then(settle, () => settle(false));
  };

  const copyFilePath = (entry: FolderEntryView) => {
    try {
      void Promise.resolve(props.onCopyFilePath(entry.path)).catch(() => false);
    } catch {
      // The controller owns the toast and error state for file actions.
    }
  };

  const invokeRename = (entry: FolderEntryView) => {
    // Give the modal host the same tab-strip trigger that Radix restores on
    // ordinary dismissal, so cancelling the dialog lands back on that control.
    // The dialog itself owns its initial field focus and final editor focus.
    focusTrigger();
    try {
      void Promise.resolve(props.onRenameFile(entry.path, entry.name)).catch(() => false);
    } catch {
      // The controller owns the toast and error state for file actions.
    }
  };

  const renameFile = (entry: FolderEntryView) => {
    // F2 is not a Radix selection, so close the picker ourselves; a submenu
    // selection closes it natively. Both paths launch from onCloseAutoFocus
    // after Radix's close-focus pass has finished.
    pendingRenameRef.current = entry;
    closeMenu();
  };

  const renameFromKeyboard = (entry: FolderEntryView) => {
    renameFile(entry);
  };

  const selectEntry = (entry: FolderEntryView) => {
    let result: FolderOpenResult;
    try {
      result = props.onOpenFile(entry.path);
    } catch {
      result = { status: 'pending', completion: Promise.resolve(false) };
    }
    if (result.status === 'opened') {
      selectionRef.current = {
        pending: false,
        settled: true,
        succeeded: true,
        menuClosed: false,
      };
      return;
    }
    const selection = {
      pending: true,
      settled: false,
      succeeded: false,
      menuClosed: false,
    };
    selectionRef.current = selection;
    void result.completion.then(
      opened => {
        selection.settled = true;
        selection.succeeded = opened;
        if (selectionRef.current !== selection || !selection.menuClosed) {
          return;
        }
        selectionRef.current = null;
        if (opened) {
          // A very fast read can finish before Radix's close focus runs; put
          // focus back on the new editor it briefly pulled to the trigger,
          // unless the user has already moved to another control.
          focusEditorIfUnclaimed();
        }
      },
      () => {
        selection.settled = true;
        selection.succeeded = false;
        if (selectionRef.current === selection && selection.menuClosed) {
          selectionRef.current = null;
        }
      },
    );
  };

  const directoryPath = readyListing && typeof readyListing.directory === 'string' ? readyListing.directory : '';

  return (
    <DropdownMenu open={open} onOpenChange={handleOpenChange}>
      <DropdownMenuTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          id="folder-menu-trigger"
          className="folder-trigger"
          aria-haspopup="dialog"
          aria-label={triggerAriaLabel}
          title={triggerTitle}
          onPointerDown={() => {
            focusFirstRowRef.current = false;
          }}
          onKeyDown={event => {
            focusFirstRowRef.current = event.key === 'ArrowDown';
          }}
        >
          <Folder className="folder-trigger__icon" size={15} strokeWidth={1.8} aria-hidden="true" />
          <span className="folder-trigger__label">{triggerLabel}</span>
          <ChevronDown className="folder-trigger__chevron" size={12} strokeWidth={1.8} aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        ref={contentRef}
        role="dialog"
        aria-modal="true"
        aria-orientation={undefined}
        aria-labelledby={undefined}
        aria-describedby={entryCount === 0 ? 'folder-message' : undefined}
        className="folder-menu w-[312px] max-w-[calc(100vw-16px)]"
        style={{ maxHeight: 'min(380px, var(--radix-dropdown-menu-content-available-height))' }}
        side="bottom"
        align="end"
        sideOffset={6}
        collisionPadding={8}
        aria-label="当前目录文档"
        onEscapeKeyDown={event => {
          if (composingRef.current) event.preventDefault();
        }}
        onKeyDown={event => {
          const target = event.target;
          if (!(target instanceof HTMLElement)) return;
          // Events from the nested action menu belong to Radix's own submenu
          // keyboard model, even though they bubble through this DOM subtree.
          if (target.closest('[data-slot="dropdown-menu-sub-content"]')) return;
          const mainItems = getMainItems();
          if (mainItems.length === 0) return;
          if (event.key === 'Tab') {
            event.preventDefault();
            searchRef.current?.focus({ preventScroll: true });
            return;
          }
          if (
            event.key === 'ArrowUp' &&
            target === mainItems[0] &&
            !event.shiftKey &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey
          ) {
            event.preventDefault();
            searchRef.current?.focus({ preventScroll: true });
          }
        }}
        onCloseAutoFocus={event => {
          const pendingRename = pendingRenameRef.current;
          pendingRenameRef.current = null;
          if (pendingRename) {
            // Do not preventDefault: Radix's close-focus pass must return
            // focus to the trigger first. Launch the dialog right after it so
            // its restore target is that trigger rather than <body>.
            queueMicrotask(() => invokeRename(pendingRename));
          }
          if (suppressCloseFocusRef.current) {
            // The file manager was opened (or is opening). Keep the browser's
            // close-focus from pulling foreground focus back to the trigger.
            suppressCloseFocusRef.current = false;
            selectionRef.current = null;
            event.preventDefault();
            return;
          }
          const selection = selectionRef.current;
          if (!selection) {
            // Escape or an outside click: Radix returns focus to the trigger.
            return;
          }
          selection.menuClosed = true;
          if (!selection.pending || (selection.settled && selection.succeeded)) {
            // The target is already mounted and focused (or the pending open
            // finished first). Keep Radix's close-focus from pulling it back
            // to the folder trigger.
            selectionRef.current = null;
            event.preventDefault();
            focusEditorIfUnclaimed();
            return;
          }
          if (selection.settled) {
            selectionRef.current = null;
          }
          // Still loading (or it failed): leave focus alone so Radix's default
          // returns it to the trigger. mountTab focuses the new editor only
          // after the file actually opened; failures never touch the old one.
        }}
      >
        {savedPath === null ? (
          <div id="folder-message" className="folder-menu__empty folder-menu__empty--unsaved" role="status">
            <Folder className="folder-menu__empty-icon" size={21} strokeWidth={1.6} aria-hidden="true" />
            <p className="folder-menu__empty-title">保存后可查看当前目录</p>
            <p className="folder-menu__empty-text">
              当前文档还没有保存到文件夹。保存之后，这里会列出当前目录中可直接打开的 Markdown 文件。
            </p>
          </div>
        ) : (
          <>
            <div className="folder-menu__header">
              <button
                ref={locationRef}
                type="button"
                className="folder-menu__location"
                aria-label={LOCATION_LABEL}
                title={LOCATION_LABEL}
                onClick={() => runOpenLocation(savedPath, true)}
                onKeyDown={handleLocationKeyDown}
              >
                <FolderOpen className="folder-menu__open-icon" size={15} strokeWidth={1.8} aria-hidden="true" />
                <span className="folder-menu__header-text">
                  <span className="folder-menu__title" title={triggerLabel}>
                    {triggerLabel}
                  </span>
                  {directoryPath && (
                    <span className="folder-menu__path" title={directoryPath}>
                      {directoryPath}
                    </span>
                  )}
                </span>
              </button>
              {view && (
                <span className="folder-menu__count" aria-live="polite" aria-atomic="true">
                  {hasQuery ? `${entries.length} / ${entryCount} 篇` : `共 ${entryCount} 篇`}
                </span>
              )}
            </div>
            {(entryCount > 0 || (!view && errorMessage === null)) && (
              <div className="folder-menu__search">
                <Search size={15} strokeWidth={1.8} aria-hidden="true" />
                <input
                  key={savedPath}
                  ref={searchRef}
                  type="search"
                  className="folder-menu__input"
                  aria-label="搜索文件名"
                  placeholder="搜索文件名"
                  aria-controls={view ? 'folder-results' : undefined}
                  aria-describedby="folder-search-help"
                  autoFocus={open && !focusFirstRowRef.current}
                  autoComplete="off"
                  spellCheck={false}
                  onCompositionStart={() => {
                    composingRef.current = true;
                  }}
                  onCompositionEnd={event => {
                    composingRef.current = false;
                    updateSearch(event.currentTarget.value);
                  }}
                  onChange={event => {
                    if (!composingRef.current) updateSearch(event.currentTarget.value);
                  }}
                  onKeyDown={handleSearchKeyDown}
                />
                <span id="folder-search-help" className="sr-only">
                  按 Enter 打开首个结果，用上下方向键选择文件，按 F2 重命名文件，按 Esc 关闭。
                </span>
              </div>
            )}
            <DropdownMenuSeparator className="folder-menu__separator shrink-0" />
            {errorMessage !== null ? (
              <p id="folder-message" className="folder-menu__error" role="alert">
                {errorMessage}
              </p>
            ) : !view ? (
              <div id="folder-message" className="folder-menu__status" role="status" aria-live="polite">
                <LoaderCircle
                  className="folder-menu__spinner size-[15px] motion-safe:animate-spin"
                  size={15}
                  strokeWidth={1.9}
                  aria-hidden="true"
                />
                <span>正在读取文件夹…</span>
              </div>
            ) : entries.length === 0 ? (
              <div
                id={entryCount ? 'folder-results' : 'folder-message'}
                className="folder-menu__empty folder-menu__empty--folder"
                role="status"
              >
                <FileText className="folder-menu__empty-icon" size={18} strokeWidth={1.6} aria-hidden="true" />
                <p className="folder-menu__empty-text">
                  {entryCount ? '没有匹配的文件。' : '这个文件夹里暂时没有 Markdown 文件。'}
                </p>
              </div>
            ) : (
              <div
                ref={resultsRef}
                id="folder-results"
                className="folder-menu__results"
                role="menu"
                aria-label="当前目录文件"
              >
                {entries.map((entry, index) => (
                  <div
                    key={`${entry.path}#${index}`}
                    role="none"
                    className={entry.isActive ? 'folder-menu__row is-active' : 'folder-menu__row'}
                    onContextMenu={event => {
                      event.preventDefault();
                      setRowMenuPath(entry.path);
                    }}
                  >
                    <DropdownMenuItem
                      className={entry.isActive ? FOLDER_ITEM_ACTIVE_CLASS : FOLDER_ITEM_IDLE_CLASS}
                      data-folder-path={entry.path}
                      data-active={entry.isActive ? 'true' : 'false'}
                      data-dirty={entry.isDirty ? 'true' : 'false'}
                      aria-current={entry.isActive ? 'true' : undefined}
                      onPointerMove={keepSearchFocus}
                      onPointerLeave={keepSearchFocus}
                      title={entry.title !== entry.name ? entry.title : undefined}
                      onSelect={() => selectEntry(entry)}
                      onKeyDown={event => {
                        if (event.key !== 'F2') return;
                        event.preventDefault();
                        event.stopPropagation();
                        renameFromKeyboard(entry);
                      }}
                    >
                      <FileText
                        className="folder-menu__file-icon size-[15px]"
                        size={15}
                        strokeWidth={1.8}
                        aria-hidden="true"
                      />
                      <span className="folder-menu__file-name">{entry.name}</span>
                      {entry.isDirty && (
                        <span className="folder-menu__dirty" title="未保存">
                          <span className="folder-menu__dirty-dot" aria-hidden="true" />
                          <span className="sr-only">未保存</span>
                        </span>
                      )}
                      {entry.isActive && (
                        <Check
                          className="folder-menu__check size-[14px]"
                          size={14}
                          strokeWidth={2}
                          aria-hidden="true"
                        />
                      )}
                    </DropdownMenuItem>
                    <DropdownMenuSub
                      open={rowMenuPath === entry.path}
                      onOpenChange={nextOpen => {
                        setRowMenuPath(current =>
                          nextOpen ? entry.path : current === entry.path ? null : current,
                        );
                      }}
                    >
                      <DropdownMenuSubTrigger
                        className={FOLDER_MORE_CLASS}
                        hideChevron
                        aria-label={`更多操作：${entry.name}`}
                        title="更多操作"
                        onPointerMove={keepSearchFocus}
                        onPointerLeave={keepSearchFocus}
                        onKeyDown={event => {
                          if (event.key !== 'F2') return;
                          event.preventDefault();
                          event.stopPropagation();
                          renameFromKeyboard(entry);
                        }}
                      >
                        <MoreHorizontal
                          className="folder-menu__more-icon size-4"
                          size={16}
                          strokeWidth={1.9}
                          aria-hidden="true"
                        />
                      </DropdownMenuSubTrigger>
                      <DropdownMenuSubContent
                        className="folder-menu__submenu min-w-[196px]"
                        sideOffset={6}
                        collisionPadding={8}
                      >
                        <DropdownMenuItem className={FOLDER_ACTION_CLASS} onSelect={() => renameFile(entry)}>
                          <Pencil
                            className="folder-menu__action-icon size-[15px]"
                            size={15}
                            strokeWidth={1.8}
                            aria-hidden="true"
                          />
                          <span className="folder-menu__action-label">重命名…</span>
                          <DropdownMenuShortcut className="folder-menu__shortcut">F2</DropdownMenuShortcut>
                        </DropdownMenuItem>
                        <DropdownMenuItem className={FOLDER_ACTION_CLASS} onSelect={() => copyFilePath(entry)}>
                          <Copy
                            className="folder-menu__action-icon size-[15px]"
                            size={15}
                            strokeWidth={1.8}
                            aria-hidden="true"
                          />
                          <span className="folder-menu__action-label">复制文件路径</span>
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          className={FOLDER_ACTION_CLASS}
                          onSelect={() => runOpenLocation(entry.path, false)}
                        >
                          <FolderOpen
                            className="folder-menu__action-icon size-[15px]"
                            size={15}
                            strokeWidth={1.8}
                            aria-hidden="true"
                          />
                          <span className="folder-menu__action-label">打开文件位置</span>
                        </DropdownMenuItem>
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                  </div>
                ))}
              </div>
            )}
            {view && (
              <div className="folder-menu__hint">
                {onlyActiveDocument && (
                  <span className="folder-menu__hint-line">{HINT_ONLY_ACTIVE}</span>
                )}
                <span className="folder-menu__hint-line">{HINT_EXTENSIONS}</span>
              </div>
            )}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Mount or update the folder quick picker in its tab-strip host element. */
export function mountFolderMenu(container: HTMLElement, props: FolderMenuProps): void {
  let root = roots.get(container);
  if (!root) {
    root = createRoot(container);
    roots.set(container, root);
  }
  root.render(<FolderMenu {...props} />);
}
