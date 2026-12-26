import { useRef, useState, type CSSProperties, type FormEvent, type MouseEvent } from 'react';
import { ArrowUpRight, Star } from 'lucide-react';
import { desktop } from '@/bridge';
import { BrandMark } from '@/components/brand-mark';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PLATFORM, formatShortcut } from '@/lib/platform';
import { formatRecoveryPreview } from '@/lib/recovery-preview';
import { isExternalOpenableUrl, normalizeImageSrc, normalizeLinkHref } from '@/lib/url';
import type { ModalApi, ModalHost } from './modal';
import { SHORTCUT_GROUPS } from './menus';

export type UnsavedChoice = 'save' | 'discard' | 'cancel';

function modalStyle(width: number): CSSProperties {
  return { '--lq-modal-width': `${width}px` } as CSSProperties;
}

function focusAddress(input: HTMLInputElement | null) {
  if (!input) return;
  input.focus({ preventScroll: true });
  // Wait for validation text to take up space before scrolling the modal body.
  requestAnimationFrame(() => {
    if (document.activeElement === input) {
      input.scrollIntoView({ block: 'center', inline: 'nearest' });
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Confirm unsaved changes                                                    */
/* -------------------------------------------------------------------------- */

function ConfirmDialog({
  title,
  api,
  finish,
}: {
  title: string;
  api: ModalApi;
  finish: (choice: UnsavedChoice) => void;
}) {
  const saveRef = useRef<HTMLButtonElement>(null);

  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open) {
          api.dismiss();
        }
      }}
    >
      <DialogContent
        className="modal-card modal--confirm"
        style={modalStyle(430)}
        closeLabel="关闭对话框"
        onCloseAutoFocus={api.handleCloseAutoFocus}
        onOpenAutoFocus={event => {
          event.preventDefault();
          saveRef.current?.focus({ preventScroll: true });
        }}
      >
        <DialogHeader>
          <DialogTitle>要保存对“{title}”的更改吗？</DialogTitle>
        </DialogHeader>
        <div className="modal-body">
          <DialogDescription id="unsaved-description">如果不保存，你的更改将会丢失。</DialogDescription>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" className="btn" data-action="cancel" onClick={() => finish('cancel')}>
            取消
          </Button>
          <Button type="button" variant="outline" className="btn" data-action="discard" onClick={() => finish('discard')}>
            不保存
          </Button>
          <Button
            ref={saveRef}
            type="button"
            variant="default"
            className="btn btn--primary"
            data-action="save"
            onClick={() => finish('save')}
          >
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function confirmUnsaved(host: ModalHost, title: string): Promise<UnsavedChoice> {
  return new Promise(resolve => {
    let settled = false;
    const finish = (choice: UnsavedChoice) => {
      if (settled) {
        return;
      }
      settled = true;
      host.close();
      resolve(choice);
    };

    host.present(api => <ConfirmDialog title={title} api={api} finish={finish} />, {
      onDismiss: () => finish('cancel'),
    });
  });
}

/* -------------------------------------------------------------------------- */
/* Link dialog                                                                */
/* -------------------------------------------------------------------------- */

export interface LinkDialogValues {
  text: string;
  href: string;
}

export interface LinkDialogOptions {
  editing: boolean;
  initialText: string;
  initialHref: string;
  /** Where to place focus first: the href when editing or text is preselected. */
  focus: 'text' | 'href';
}

export type LinkDialogResult =
  | { action: 'submit'; values: LinkDialogValues }
  | { action: 'open' }
  | { action: 'remove' };

function LinkDialog({
  options,
  api,
  onFinish,
}: {
  options: LinkDialogOptions;
  api: ModalApi;
  onFinish: (result: LinkDialogResult | null) => void;
}) {
  const [text, setText] = useState(options.initialText);
  const [href, setHref] = useState(options.initialHref);
  const linkChanged = href !== options.initialHref || text !== options.initialText;
  const [error, setError] = useState<string | null>(null);
  const textRef = useRef<HTMLInputElement>(null);
  const hrefRef = useRef<HTMLInputElement>(null);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const normalized = normalizeLinkHref(href);
    if (!normalized.ok) {
      setError(normalized.error ?? '请输入有效的链接地址');
      focusAddress(hrefRef.current);
      return;
    }
    const displayText = text.trim();
    onFinish({
      action: 'submit',
      values: {
        text: displayText || normalized.value,
        href: normalized.value,
      },
    });
  };

  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open) {
          api.dismiss();
        }
      }}
    >
      <DialogContent
        className="modal-card modal--form"
        style={modalStyle(460)}
        closeLabel="关闭对话框"
        onCloseAutoFocus={api.handleCloseAutoFocus}
        onOpenAutoFocus={event => {
          event.preventDefault();
          if (options.focus === 'href') {
            const textInput = textRef.current;
            if (textInput) {
              textInput.setSelectionRange(textInput.value.length, textInput.value.length);
            }
            focusAddress(hrefRef.current);
          } else {
            textRef.current?.focus({ preventScroll: true });
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{options.editing ? '编辑链接' : '超链接'}</DialogTitle>
        </DialogHeader>
        <div className="modal-body">
          <form id="link-form" className="form-stack" noValidate onSubmit={handleSubmit}>
            <div className="field">
              <Label htmlFor="link-text">显示文字</Label>
              <Input
                ref={textRef}
                id="link-text"
                name="text"
                type="text"
                autoComplete="off"
                spellCheck={false}
                placeholder="输入链接显示的文字"
                value={text}
                onChange={event => {
                  setText(event.target.value);
                  if (options.editing) {
                    setError(null);
                  }
                }}
              />
            </div>
            <div className="field">
              <Label htmlFor="link-href">链接地址</Label>
              <Input
                ref={hrefRef}
                id="link-href"
                name="href"
                type="text"
                required
                autoComplete="off"
                spellCheck={false}
                inputMode="url"
                placeholder="https://example.com"
                aria-describedby="link-error"
                aria-invalid={error ? true : undefined}
                value={href}
                onChange={event => {
                  setHref(event.target.value);
                  setError(null);
                }}
              />
              <p id="link-error" className="field-error" role="alert" hidden={error === null}>
                {error ?? ''}
              </p>
            </div>
          </form>
        </div>
        <DialogFooter>
          {options.editing && isExternalOpenableUrl(options.initialHref) && (
            <Button
              type="button"
              variant="outline"
              className="btn"
              data-action="open"
              disabled={linkChanged}
              title={linkChanged ? '请先确认链接修改' : options.initialHref}
              onClick={() => onFinish({ action: 'open' })}
            >
              打开链接
            </Button>
          )}
          {options.editing && (
            <Button
              type="button"
              variant="destructive"
              className="btn btn--quiet-danger min-w-0 px-[9px]"
              data-action="remove"
              onClick={() => onFinish({ action: 'remove' })}
            >
              移除链接
            </Button>
          )}
          <span className="modal-footer__spacer" aria-hidden="true" />
          <div className="flex gap-2">
            <Button type="button" variant="outline" className="btn" data-action="cancel" onClick={() => onFinish(null)}>
              取消
            </Button>
            <Button type="submit" form="link-form" variant="default" className="btn btn--primary">
              确定
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function openLinkDialog(
  host: ModalHost,
  options: LinkDialogOptions,
): Promise<LinkDialogResult | null> {
  return new Promise(resolve => {
    let settled = false;
    const finish = (result: LinkDialogResult | null) => {
      if (settled) {
        return;
      }
      settled = true;
      host.close();
      resolve(result);
    };

    host.present(api => <LinkDialog options={options} api={api} onFinish={finish} />, {
      onDismiss: () => finish(null),
    });
  });
}

/* -------------------------------------------------------------------------- */
/* Image dialog                                                               */
/* -------------------------------------------------------------------------- */

export interface ImageDialogValues {
  alt: string;
  src: string;
}

function ImageDialog({
  api,
  onFinish,
}: {
  api: ModalApi;
  onFinish: (result: ImageDialogValues | null) => void;
}) {
  const [alt, setAlt] = useState('');
  const [src, setSrc] = useState('');
  const [error, setError] = useState<string | null>(null);
  const srcRef = useRef<HTMLInputElement>(null);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const normalized = normalizeImageSrc(src);
    if (!normalized.ok) {
      setError(normalized.error ?? '请输入有效的图片地址');
      focusAddress(srcRef.current);
      return;
    }
    onFinish({ alt: alt.trim(), src: normalized.value });
  };

  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open) {
          api.dismiss();
        }
      }}
    >
      <DialogContent
        className="modal-card modal--form"
        style={modalStyle(480)}
        closeLabel="关闭对话框"
        onCloseAutoFocus={api.handleCloseAutoFocus}
        onOpenAutoFocus={event => {
          event.preventDefault();
          focusAddress(srcRef.current);
        }}
      >
        <DialogHeader>
          <DialogTitle>插入图片</DialogTitle>
        </DialogHeader>
        <div className="modal-body">
          <form id="image-form" className="form-stack" noValidate onSubmit={handleSubmit}>
            <div className="field">
              <Label htmlFor="image-alt">图片描述（可选）</Label>
              <Input
                id="image-alt"
                name="alt"
                type="text"
                autoComplete="off"
                placeholder="描述图片内容，便于无障碍阅读"
                value={alt}
                onChange={event => setAlt(event.target.value)}
              />
            </div>
            <div className="field">
              <Label htmlFor="image-src">图片地址</Label>
              <Input
                ref={srcRef}
                id="image-src"
                name="src"
                type="text"
                required
                autoComplete="off"
                spellCheck={false}
                placeholder="https://… 或 ./images/a.png"
                aria-describedby="image-error image-hint"
                aria-invalid={error ? true : undefined}
                value={src}
                onChange={event => {
                  setSrc(event.target.value);
                  setError(null);
                }}
              />
              <p id="image-error" className="field-error" role="alert" hidden={error === null}>
                {error ?? ''}
              </p>
              <p id="image-hint" className="field-hint">
                支持 https://、http://、data:image/ 以及 ./images/a.png、assets/a.png 这样的本地相对路径。
              </p>
            </div>
          </form>
        </div>
        <DialogFooter>
          <span className="modal-footer__spacer" aria-hidden="true" />
          <Button type="button" variant="outline" className="btn" data-action="cancel" onClick={() => onFinish(null)}>
            取消
          </Button>
          <Button type="submit" form="image-form" variant="default" className="btn btn--primary">
            插入
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function openImageDialog(host: ModalHost): Promise<ImageDialogValues | null> {
  return new Promise(resolve => {
    let settled = false;
    const finish = (result: ImageDialogValues | null) => {
      if (settled) {
        return;
      }
      settled = true;
      host.close();
      resolve(result);
    };

    host.present(api => <ImageDialog api={api} onFinish={finish} />, {
      onDismiss: () => finish(null),
    });
  });
}

/* -------------------------------------------------------------------------- */
/* Shortcuts cheatsheet                                                       */
/* -------------------------------------------------------------------------- */

function ShortcutsDialog({ api }: { api: ModalApi }) {
  const closeRef = useRef<HTMLButtonElement>(null);

  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open) {
          api.dismiss();
        }
      }}
    >
      <DialogContent
        className="modal-card modal--shortcuts"
        style={modalStyle(680)}
        closeLabel="关闭对话框"
        onCloseAutoFocus={api.handleCloseAutoFocus}
        onOpenAutoFocus={event => {
          event.preventDefault();
          closeRef.current?.focus({ preventScroll: true });
        }}
      >
        <DialogHeader>
          <DialogTitle>快捷键速查</DialogTitle>
        </DialogHeader>
        <div className="modal-body" role="region" aria-label="快捷键列表" tabIndex={0}>
          <div className="shortcut-groups">
            {SHORTCUT_GROUPS.map(group => (
              <section className="shortcut-group" key={group.title}>
                <h3>{group.title}</h3>
                <dl>
                  {group.items.map(item => (
                    <div className="shortcut-row" key={`${group.title}-${item.label}`}>
                      <dt>{item.label}</dt>
                      <dd>
                        <kbd>{formatShortcut(item.keys, PLATFORM)}</kbd>
                      </dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
        </div>
        <DialogFooter>
          <Button
            ref={closeRef}
            type="button"
            variant="default"
            className="btn btn--primary"
            data-action="close"
            onClick={() => api.close()}
          >
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function openShortcutsDialog(host: ModalHost): void {
  host.present(api => <ShortcutsDialog api={api} />);
}

/* -------------------------------------------------------------------------- */
/* About                                                                      */
/* -------------------------------------------------------------------------- */

const ABOUT_REPOSITORY_URL = 'https://github.com/Blackn-L/Lullquill';

/**
 * Open the repository from the About dialog. Only the desktop shell can hand
 * the URL to the system browser through `open_external`, which validates
 * http/https on the Rust side. Browser preview is not a web host: it never
 * opens a new tab/window, and the click stays inside the app as a no-op.
 * A rejected native open is contained so it never becomes an unhandled rejection.
 */
function openAboutRepository(event: MouseEvent<HTMLAnchorElement>): void {
  event.preventDefault();
  if (!desktop.isTauri) {
    return;
  }
  void desktop.openExternal(ABOUT_REPOSITORY_URL).catch(() => {
    // The dialog simply stays open; there is no inline error surface here.
  });
}

function AboutDialog({ api }: { api: ModalApi }) {
  const closeRef = useRef<HTMLButtonElement>(null);

  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open) {
          api.dismiss();
        }
      }}
    >
      <DialogContent
        className="modal-card modal--about"
        style={modalStyle(440)}
        closeLabel="关闭对话框"
        onCloseAutoFocus={api.handleCloseAutoFocus}
        onOpenAutoFocus={event => {
          event.preventDefault();
          closeRef.current?.focus({ preventScroll: true });
        }}
      >
        <DialogHeader>
          <DialogTitle>关于 Lullquill</DialogTitle>
        </DialogHeader>
        <div className="modal-body">
          <div className="about-hero">
            <div className="about-logo">
              <BrandMark size={64} idPrefix="lq-about" />
            </div>
            <div className="about-name">
              Lullquill <span className="about-version">v0.1.4</span>
            </div>
            <p className="about-tagline">一款用 Rust 打造的轻量、所见即所得 Markdown 编辑器。</p>
            <p className="about-sub">
              一张安静的白纸，克制的工具，只留下文字本身。
              <br />
              内置 GitHub 浅色、GitHub 深色与暖纸主题，专注写好、打开与保存每一份 Markdown。
            </p>
          </div>
          <div className="about-tags">
            <span>Rust</span>
            <span>所见即所得</span>
            <span>多主题</span>
          </div>
          <a
            className="about-github"
            href={ABOUT_REPOSITORY_URL}
            target="_blank"
            rel="noopener noreferrer"
            onClick={openAboutRepository}
            aria-label="在 GitHub 上为 Lullquill 点个 Star（打开 GitHub 仓库）"
          >
            <span className="about-github__badge" aria-hidden="true">
              <Star size={15} strokeWidth={1.8} fill="currentColor" aria-hidden="true" />
            </span>
            <span className="about-github__text">
              <span className="about-github__title">在 GitHub 上为 Lullquill 点个 Star</span>
              <span className="about-github__repo">
                <span className="about-github__repo-host">github.com/</span>Blackn-L/Lullquill
              </span>
            </span>
            <ArrowUpRight className="about-github__arrow" size={15} strokeWidth={1.9} aria-hidden="true" />
          </a>
          <p className="about-credits">基于 Tauri、Rust 与 ProseMirror 构建</p>
        </div>
        <DialogFooter>
          <Button
            ref={closeRef}
            type="button"
            variant="default"
            className="btn btn--primary"
            data-action="close"
            onClick={() => api.close()}
          >
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function openAboutDialog(host: ModalHost): void {
  host.present(api => <AboutDialog api={api} />);
}

/* -------------------------------------------------------------------------- */
/* Workspace dialogs: recovery draft / external conflict / recent files       */
/* -------------------------------------------------------------------------- */

function formatLocalTime(timestamp: number): string {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) {
    return '未知时间';
  }
  try {
    return date.toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return date.toISOString().slice(0, 16).replace('T', ' ');
  }
}

function safeIsoTime(timestamp: number): string | undefined {
  const date = new Date(timestamp);
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

export type RecoveryChoice = 'restore' | 'discard' | 'dismiss';

export interface RecoveryDialogOptions {
  title: string;
  path: string | null;
  updatedAt: number;
  /** True when the original file no longer exists; restoring makes an untitled draft. */
  missing?: boolean;
  /** Short plain-text excerpt shown for orientation only. */
  preview?: string;
}

function RecoveryDialog({
  options,
  api,
  finish,
}: {
  options: RecoveryDialogOptions;
  api: ModalApi;
  finish: (choice: RecoveryChoice) => void;
}) {
  const restoreRef = useRef<HTMLButtonElement>(null);
  // Display-only: inline data images collapse to a short placeholder before the
  // 160-character cut so raw base64 can never fill the preview. The snapshot
  // passed to confirmRecovery and the restored draft are left untouched.
  const excerpt = formatRecoveryPreview(options.preview);

  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open) {
          api.dismiss();
        }
      }}
    >
      <DialogContent
        className="modal-card modal--recovery"
        style={modalStyle(470)}
        closeLabel="稍后处理"
        onCloseAutoFocus={api.handleCloseAutoFocus}
        onOpenAutoFocus={event => {
          event.preventDefault();
          restoreRef.current?.focus({ preventScroll: true });
        }}
      >
        <DialogHeader>
          <DialogTitle>发现未保存的草稿</DialogTitle>
        </DialogHeader>
        <div className="modal-body">
          <DialogDescription id="recovery-description" className="modal-text">
            Lullquill 找到了一份尚未写入原文件的恢复草稿。你可以恢复它继续编辑，或丢弃这份草稿。
          </DialogDescription>
          <div className="recovery-summary">
            <div className="recovery-summary__title">{options.title}</div>
            <div className="recovery-summary__path">
              {options.path ?? '未保存的新文档'}
            </div>
            <div className="recovery-summary__time">草稿保存于 {formatLocalTime(options.updatedAt)}</div>
            {options.missing && (
              <p className="recovery-summary__missing">原文件已被移动或删除，恢复后的草稿将作为未命名文档保留。</p>
            )}
            {excerpt && <pre className="recovery-summary__preview">{excerpt}</pre>}
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" className="btn" data-action="discard" onClick={() => finish('discard')}>
            丢弃
          </Button>
          <Button
            ref={restoreRef}
            type="button"
            variant="default"
            className="btn btn--primary"
            data-action="restore"
            onClick={() => finish('restore')}
          >
            恢复草稿
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Ask what to do with one recovery draft. Escape/backdrop resolves to
 * `dismiss`, which keeps the snapshot untouched for a later launch.
 */
export function confirmRecovery(host: ModalHost, options: RecoveryDialogOptions): Promise<RecoveryChoice> {
  return new Promise(resolve => {
    let settled = false;
    const finish = (choice: RecoveryChoice) => {
      if (settled) {
        return;
      }
      settled = true;
      host.close();
      resolve(choice);
    };

    host.present(api => <RecoveryDialog options={options} api={api} finish={finish} />, {
      onDismiss: () => finish('dismiss'),
    });
  });
}

export type ConflictChoice = 'reload' | 'overwrite' | 'saveAs' | 'recreate' | 'cancel';

export interface FileConflictDialogOptions {
  title: string;
  path: string;
  /** Whether the conflicting disk file still exists. */
  exists: boolean;
}

function FileConflictDialog({
  options,
  api,
  finish,
}: {
  options: FileConflictDialogOptions;
  api: ModalApi;
  finish: (choice: ConflictChoice) => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);

  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open) {
          api.dismiss();
        }
      }}
    >
      <DialogContent
        className="modal-card modal--conflict"
        style={modalStyle(490)}
        closeLabel="关闭对话框"
        onCloseAutoFocus={api.handleCloseAutoFocus}
        onOpenAutoFocus={event => {
          event.preventDefault();
          cancelRef.current?.focus({ preventScroll: true });
        }}
      >
        <DialogHeader>
          <DialogTitle>{options.exists ? '文件已在外部修改' : '文件已在外部删除或移动'}</DialogTitle>
        </DialogHeader>
        <div className="modal-body">
          <DialogDescription id="conflict-description" className="modal-text">
            {options.exists
              ? `“${options.title}”在磁盘上的内容已被其他程序修改，而当前标签页还有未保存的本地修改。请选择如何处理，Lullquill 不会在未经确认的情况下覆盖任一版本。`
              : `“${options.title}”对应的磁盘文件已被删除或移动。你的本地修改仍然保留，可以重新创建原文件，或另存到其他位置。`}
          </DialogDescription>
          <div className="conflict-path">{options.path}</div>
        </div>
        <DialogFooter>
          <Button
            ref={cancelRef}
            type="button"
            variant="outline"
            className="btn"
            data-action="cancel"
            onClick={() => finish('cancel')}
          >
            取消
          </Button>
          <Button
            type="button"
            variant="outline"
            className="btn"
            data-action="saveAs"
            onClick={() => finish('saveAs')}
          >
            另存为…
          </Button>
          {options.exists ? (
            <>
              <Button
                type="button"
                variant="outline"
                className="btn conflict-overwrite"
                data-action="overwrite"
                onClick={() => finish('overwrite')}
              >
                覆盖磁盘文件
              </Button>
              <Button
                type="button"
                variant="default"
                className="btn btn--primary"
                data-action="reload"
                onClick={() => finish('reload')}
              >
                重新载入磁盘版本
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="default"
              className="btn btn--primary"
              data-action="recreate"
              onClick={() => finish('recreate')}
            >
              重新创建文件
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Resolve how to handle a dirty local tab whose disk file changed or vanished. */
export function confirmFileConflict(
  host: ModalHost,
  options: FileConflictDialogOptions,
): Promise<ConflictChoice> {
  return new Promise(resolve => {
    let settled = false;
    const finish = (choice: ConflictChoice) => {
      if (settled) {
        return;
      }
      settled = true;
      host.close();
      resolve(choice);
    };

    host.present(api => <FileConflictDialog options={options} api={api} finish={finish} />, {
      onDismiss: () => finish('cancel'),
    });
  });
}

export interface RecentDialogEntry {
  path: string;
  title: string;
  openedAt: number;
}

export interface RecentDialogOptions {
  entries: RecentDialogEntry[];
  onOpen: (entry: RecentDialogEntry) => void;
  onClear: () => void;
}

function RecentFilesDialog({
  options,
  api,
}: {
  options: RecentDialogOptions;
  api: ModalApi;
}) {
  const [entries, setEntries] = useState<RecentDialogEntry[]>(options.entries);
  const closeRef = useRef<HTMLButtonElement>(null);

  const handleOpen = (entry: RecentDialogEntry) => {
    api.close();
    options.onOpen(entry);
  };

  const handleClear = () => {
    setEntries([]);
    options.onClear();
  };

  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open) {
          api.dismiss();
        }
      }}
    >
      <DialogContent
        className="modal-card modal--recent"
        style={modalStyle(560)}
        closeLabel="关闭对话框"
        onCloseAutoFocus={api.handleCloseAutoFocus}
        onOpenAutoFocus={event => {
          event.preventDefault();
          const first = document.querySelector<HTMLButtonElement>('.recent-item');
          (first ?? closeRef.current)?.focus({ preventScroll: true });
        }}
      >
        <DialogHeader>
          <DialogTitle>最近文件</DialogTitle>
        </DialogHeader>
        <div className="modal-body">
          <DialogDescription className="sr-only">
            最近在 Lullquill 中打开或保存过的本地 Markdown 文件，仅保存在这台设备上。
          </DialogDescription>
          {entries.length === 0 ? (
            <div className="recent-empty" role="status">
              <p className="recent-empty__title">暂无最近文件</p>
              <p className="recent-empty__hint">打开或保存 Markdown 文件后，会出现在这里。</p>
            </div>
          ) : (
            <ul className="recent-list" aria-label="最近打开的文件">
              {entries.map(entry => (
                <li key={entry.path}>
                  <button
                    type="button"
                    className="recent-item"
                    data-recent-path={entry.path}
                    title={entry.path}
                    onClick={() => handleOpen(entry)}
                  >
                    <span className="recent-item__text">
                      <span className="recent-item__title">{entry.title}</span>
                      <span className="recent-item__path">{entry.path}</span>
                    </span>
                    <time className="recent-item__time" dateTime={safeIsoTime(entry.openedAt)}>
                      {formatLocalTime(entry.openedAt)}
                    </time>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            className="btn recent-clear"
            data-action="clear-recent"
            disabled={entries.length === 0}
            onClick={handleClear}
          >
            清空列表
          </Button>
          <span className="modal-footer__spacer" aria-hidden="true" />
          <Button
            ref={closeRef}
            type="button"
            variant="default"
            className="btn btn--primary"
            data-action="close"
            onClick={() => api.close()}
          >
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Open the local recent-files picker. Clearing keeps the dialog open on its empty state. */
export function openRecentDialog(host: ModalHost, options: RecentDialogOptions): void {
  host.present(api => <RecentFilesDialog options={options} api={api} />);
}
