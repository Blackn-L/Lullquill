import { useRef, useState, type CSSProperties, type FormEvent } from 'react';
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
import { normalizeImageSrc, normalizeLinkHref } from '@/lib/url';
import type { ModalApi, ModalHost } from './modal';
import { SHORTCUT_GROUPS } from './menus';

export type UnsavedChoice = 'save' | 'discard' | 'cancel';

function modalStyle(width: number): CSSProperties {
  return { '--lq-modal-width': `${width}px` } as CSSProperties;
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

export type LinkDialogResult = { action: 'submit'; values: LinkDialogValues } | { action: 'remove' };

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
  const [error, setError] = useState<string | null>(null);
  const textRef = useRef<HTMLInputElement>(null);
  const hrefRef = useRef<HTMLInputElement>(null);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const normalized = normalizeLinkHref(href);
    if (!normalized.ok) {
      setError(normalized.error ?? '请输入有效的链接地址');
      hrefRef.current?.focus();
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
            hrefRef.current?.focus({ preventScroll: true });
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
          <Button type="button" variant="outline" className="btn" data-action="cancel" onClick={() => onFinish(null)}>
            取消
          </Button>
          <Button type="submit" form="link-form" variant="default" className="btn btn--primary">
            确定
          </Button>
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
      srcRef.current?.focus();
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
          srcRef.current?.focus({ preventScroll: true });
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
              <p id="image-hint" className="field-hint">
                支持 https://、http://、data:image/ 以及 ./images/a.png、assets/a.png 这样的本地相对路径。
              </p>
              <p id="image-error" className="field-error" role="alert" hidden={error === null}>
                {error ?? ''}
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
        <div className="modal-body">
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
              Lullquill <span className="about-version">v0.1.0</span>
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
