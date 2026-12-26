import { createRoot, type Root } from 'react-dom/client';
import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, FileText, Folder, LoaderCircle } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { toErrorMessage, type FolderListing } from '@/bridge';
import {
  buildFolderView,
  folderLabel,
  folderNameFromPath,
  type FolderTabLike,
} from '@/lib/folder';

/** Outcome of activating a row: already mounted synchronously, or still loading. */
export type FolderOpenResult =
  | { status: 'opened' }
  | { status: 'pending'; completion: Promise<boolean> };

/**
 * Same-folder Markdown quick picker rendered by the lazy React island in the
 * tab strip. Radix DropdownMenu supplies the controlled open state, roving
 * focus, typeahead, Escape/outside dismissal and focus return. The native
 * listing stays read-only; opening a row is delegated to the app controller,
 * which opens or focuses the document's existing tab.
 */
export interface FolderMenuProps {
  documentPath: string | null;
  activeTabId: string | null;
  tabs: FolderTabLike[];
  listFolder(documentPath: string): Promise<FolderListing>;
  onOpenFile(path: string): FolderOpenResult;
  /** Move keyboard focus into the active editor after a row was selected. */
  onFocusEditor(): void;
}

type FolderListLoader = (documentPath: string) => Promise<FolderListing>;

type FolderLoadState =
  | { status: 'idle' }
  | { status: 'loading'; path: string }
  | { status: 'ready'; path: string; listing: FolderListing }
  | { status: 'error'; path: string; message: string };

/** One React root per host element so prop pushes preserve open state and focus. */
const roots = new WeakMap<HTMLElement, Root>();

function FolderMenu(props: FolderMenuProps) {
  const { documentPath, activeTabId, tabs } = props;
  const savedPath = typeof documentPath === 'string' && documentPath.length > 0 ? documentPath : null;

  const [open, setOpen] = useState(false);
  const [load, setLoad] = useState<FolderLoadState>({ status: 'idle' });
  const requestSeq = useRef(0);
  const listFolderRef = useRef<FolderListLoader>(props.listFolder);
  listFolderRef.current = props.listFolder;
  const contentRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const openedByKeyboardRef = useRef(false);
  const focusEditorRef = useRef(props.onFocusEditor);
  focusEditorRef.current = props.onFocusEditor;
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
    if (!open || !savedPath) {
      return;
    }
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
    if (nextOpen) {
      // Reopening always refetches and starts from a clean loading state.
      selectionRef.current = null;
      setLoad(savedPath ? { status: 'loading', path: savedPath } : { status: 'idle' });
    }
    setOpen(nextOpen);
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
  // an error) derive the label with this platform's path separators.
  const folderName = readyListing
    ? folderLabel(readyListing.directoryName)
    : savedPath
      ? folderNameFromPath(savedPath)
      : '';
  const hasFolderName = folderName.length > 0;
  const triggerLabel = hasFolderName ? folderName : '同目录';
  const triggerAriaLabel = hasFolderName ? `同目录文档：${folderName}` : '同目录文档';
  const triggerTitle = hasFolderName
    ? `同目录文档：${folderName}（点击查看同一文件夹里的 Markdown 文件）`
    : '同目录文档：保存当前文档后，可在这里快速切换到同一文件夹中的 Markdown 文件';

  const view = readyListing ? buildFolderView(readyListing, tabs, activeTabId) : null;
  const entryCount = view?.entries.length ?? 0;
  const popupRole = entryCount > 0 ? 'menu' : 'dialog';

  // Radix moves focus into the menu as it opens; while the async listing is
  // still loading there are no rows yet, so keyboard openings land on the menu
  // container. Once rows arrive, hand focus to the first row so the shared
  // Radix focus ring is visible immediately. Pointer openings keep the native
  // pointer behaviour (nothing highlighted until hover/arrow navigation).
  useEffect(() => {
    if (!open || entryCount === 0 || !openedByKeyboardRef.current) {
      return;
    }
    const content = contentRef.current;
    if (!content) {
      return;
    }
    const active = document.activeElement;
    if (active === content || active === document.body || active === null) {
      const firstRow = content.querySelector<HTMLElement>('[role="menuitem"]');
      if (firstRow) {
        openedByKeyboardRef.current = false;
        firstRow.focus({ preventScroll: true });
      }
    }
  }, [open, entryCount]);

  const directoryPath = readyListing && typeof readyListing.directory === 'string' ? readyListing.directory : '';
  const displayName = readyListing
    ? folderLabel(readyListing.directoryName)
    : hasFolderName
      ? folderName
      : '同目录';

  return (
    <DropdownMenu open={open} onOpenChange={handleOpenChange}>
      <DropdownMenuTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          id="folder-menu-trigger"
          className="folder-trigger"
          aria-haspopup={popupRole}
          aria-label={triggerAriaLabel}
          title={triggerTitle}
          onPointerDown={() => {
            openedByKeyboardRef.current = false;
          }}
          onKeyDown={event => {
            if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              openedByKeyboardRef.current = true;
            }
          }}
        >
          <Folder className="folder-trigger__icon" size={15} strokeWidth={1.8} aria-hidden="true" />
          <span className="folder-trigger__label">{triggerLabel}</span>
          <ChevronDown className="folder-trigger__chevron" size={12} strokeWidth={1.8} aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        ref={contentRef}
        role={popupRole}
        aria-orientation={popupRole === 'menu' ? 'vertical' : undefined}
        aria-describedby={popupRole === 'dialog' ? 'folder-message' : undefined}
        className="folder-menu w-[312px] max-w-[calc(100vw-16px)]"
        style={{ maxHeight: 'min(380px, var(--radix-dropdown-menu-content-available-height))' }}
        side="bottom"
        align="end"
        sideOffset={6}
        collisionPadding={8}
        aria-label="同目录文档"
        onCloseAutoFocus={event => {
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
            <p className="folder-menu__empty-title">保存后可查看同目录文档</p>
            <p className="folder-menu__empty-text">
              当前文档还没有保存到文件夹。保存之后，这里会列出同一文件夹中可直接打开的 Markdown 文件。
            </p>
          </div>
        ) : (
          <>
            <div className="folder-menu__header">
              <span className="folder-menu__header-icon" aria-hidden="true">
                <Folder size={15} strokeWidth={1.8} />
              </span>
              <div className="folder-menu__header-text">
                <div className="folder-menu__title-row">
                  <span className="folder-menu__title" title={displayName}>
                    {displayName}
                  </span>
                  {view && <span className="folder-menu__count">{entryCount} 篇</span>}
                </div>
                {directoryPath && (
                  <div className="folder-menu__path" title={directoryPath}>
                    {directoryPath}
                  </div>
                )}
              </div>
            </div>
            <DropdownMenuSeparator className="folder-menu__separator" />
            {errorMessage !== null ? (
              <p id="folder-message" className="folder-menu__error" role="alert">
                {errorMessage}
              </p>
            ) : readyListing && view ? (
              view.entries.length === 0 ? (
                <div id="folder-message" className="folder-menu__empty folder-menu__empty--folder" role="status">
                  <FileText className="folder-menu__empty-icon" size={18} strokeWidth={1.6} aria-hidden="true" />
                  <p className="folder-menu__empty-text">这个文件夹里暂时没有 Markdown 文件。</p>
                </div>
              ) : (
                view.entries.map((entry, index) => (
                  <DropdownMenuItem
                    key={`${entry.path}#${index}`}
                    className={
                      entry.isActive
                        ? 'folder-menu__item min-h-8 pointer-coarse:min-h-10 gap-2 rounded-[7px] px-2.5 py-1.5 text-[13px] leading-5 text-lq-text bg-lq-surface-hover font-medium focus:bg-lq-surface-hover'
                        : 'folder-menu__item min-h-8 pointer-coarse:min-h-10 gap-2 rounded-[7px] px-2.5 py-1.5 text-[13px] leading-5 text-lq-text'
                    }
                    data-folder-path={entry.path}
                    data-active={entry.isActive ? 'true' : 'false'}
                    data-dirty={entry.isDirty ? 'true' : 'false'}
                    aria-current={entry.isActive ? 'true' : undefined}
                    title={entry.title !== entry.name ? entry.title : undefined}
                    onSelect={() => {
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
                            // A very fast read can finish before Radix's close
                            // focus runs; put focus back on the new editor it
                            // briefly pulled to the trigger, unless the user
                            // has already moved to another control.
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
                ))
              )
            ) : (
              <div id="folder-message" className="folder-menu__status" role="status" aria-live="polite">
                <LoaderCircle
                  className="folder-menu__spinner size-[15px] motion-safe:animate-spin"
                  size={15}
                  strokeWidth={1.9}
                  aria-hidden="true"
                />
                <span>正在读取文件夹…</span>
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
