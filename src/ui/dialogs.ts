import { logoSvg } from '../lib/icons';
import { normalizeImageSrc, normalizeLinkHref } from '../lib/url';
import type { ModalHandle, ModalHost } from './modal';
import { SHORTCUT_GROUPS } from './menus';

export type UnsavedChoice = 'save' | 'discard' | 'cancel';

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

    host.open({
      title: `要保存对“${title}”的更改吗？`,
      bodyHtml:
        '<p class="modal-text" id="unsaved-description">如果不保存，你的更改将会丢失。</p>',
      footerHtml: [
        '<button type="button" class="btn" data-action="cancel">取消</button>',
        '<button type="button" class="btn" data-action="discard">不保存</button>',
        '<button type="button" class="btn btn--primary" data-action="save" data-autofocus>保存</button>',
      ].join(''),
      width: 430,
      className: 'modal--confirm',
      ariaDescribedBy: 'unsaved-description',
      onDismiss: () => finish('cancel'),
      onMount: modal => {
        modal.footer?.querySelector('[data-action="cancel"]')?.addEventListener('click', () => finish('cancel'));
        modal.footer?.querySelector('[data-action="discard"]')?.addEventListener('click', () => finish('discard'));
        modal.footer?.querySelector('[data-action="save"]')?.addEventListener('click', () => finish('save'));
      },
    });
  });
}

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

    const footer = [
      options.editing
        ? '<button type="button" class="btn btn--quiet-danger" data-action="remove">移除链接</button>'
        : '',
      '<span class="modal-footer__spacer"></span>',
      '<button type="button" class="btn" data-action="cancel">取消</button>',
      '<button type="submit" class="btn btn--primary" form="link-form">确定</button>',
    ].join('');

    const body = [
      '<form id="link-form" class="form-stack" novalidate>',
      '  <div class="field">',
      '    <label for="link-text">显示文字</label>',
      '    <input id="link-text" name="text" type="text" autocomplete="off" spellcheck="false" placeholder="输入链接显示的文字">',
      '  </div>',
      '  <div class="field">',
      '    <label for="link-href">链接地址</label>',
      '    <input id="link-href" name="href" type="text" autocomplete="off" spellcheck="false" inputmode="url" placeholder="https://example.com" aria-describedby="link-error">',
      '    <p id="link-error" class="field-error" role="alert" hidden></p>',
      '  </div>',
      '</form>',
    ].join('\n');

    host.open({
      title: options.editing ? '编辑链接' : '超链接',
      bodyHtml: body,
      footerHtml: footer,
      width: 460,
      className: 'modal--form',
      initialFocus: options.focus === 'href' ? '#link-href' : '#link-text',
      onDismiss: () => finish(null),
      onMount: modal => {
        const form = modal.body.querySelector<HTMLFormElement>('#link-form');
        const textInput = modal.body.querySelector<HTMLInputElement>('#link-text');
        const hrefInput = modal.body.querySelector<HTMLInputElement>('#link-href');
        const error = modal.body.querySelector<HTMLElement>('#link-error');
        if (!form || !textInput || !hrefInput || !error) {
          return;
        }
        textInput.value = options.initialText;
        hrefInput.value = options.initialHref;
        if (options.focus === 'href') {
          textInput.setSelectionRange(textInput.value.length, textInput.value.length);
        }

        const clearError = () => {
          error.hidden = true;
          error.textContent = '';
          hrefInput.removeAttribute('aria-invalid');
        };
        hrefInput.addEventListener('input', clearError);
        textInput.addEventListener('input', () => {
          if (options.editing) {
            clearError();
          }
        });

        form.addEventListener('submit', event => {
          event.preventDefault();
          const normalized = normalizeLinkHref(hrefInput.value);
          if (!normalized.ok) {
            error.textContent = normalized.error ?? '请输入有效的链接地址';
            error.hidden = false;
            hrefInput.setAttribute('aria-invalid', 'true');
            hrefInput.focus();
            return;
          }
          const displayText = textInput.value.trim();
          finish({
            action: 'submit',
            values: {
              text: displayText || normalized.value,
              href: normalized.value,
            },
          });
        });

        modal.footer?.querySelector('[data-action="cancel"]')?.addEventListener('click', () => finish(null));
        modal.footer?.querySelector('[data-action="remove"]')?.addEventListener('click', () => {
          finish({ action: 'remove' });
        });
      },
    });
  });
}

export interface ImageDialogValues {
  alt: string;
  src: string;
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

    const body = [
      '<form id="image-form" class="form-stack" novalidate>',
      '  <div class="field">',
      '    <label for="image-alt">图片描述（可选）</label>',
      '    <input id="image-alt" name="alt" type="text" autocomplete="off" placeholder="描述图片内容，便于无障碍阅读">',
      '  </div>',
      '  <div class="field">',
      '    <label for="image-src">图片地址</label>',
      '    <input id="image-src" name="src" type="text" autocomplete="off" spellcheck="false" placeholder="https://… 或 ./images/a.png" aria-describedby="image-error image-hint">',
      '    <p id="image-hint" class="field-hint">支持 https://、http://、data:image/ 以及 ./images/a.png、assets/a.png 这样的本地相对路径。</p>',
      '    <p id="image-error" class="field-error" role="alert" hidden></p>',
      '  </div>',
      '</form>',
    ].join('\n');

    const footer = [
      '<span class="modal-footer__spacer"></span>',
      '<button type="button" class="btn" data-action="cancel">取消</button>',
      '<button type="submit" class="btn btn--primary" form="image-form">插入</button>',
    ].join('');

    host.open({
      title: '插入图片',
      bodyHtml: body,
      footerHtml: footer,
      width: 480,
      className: 'modal--form',
      initialFocus: '#image-src',
      onDismiss: () => finish(null),
      onMount: modal => {
        const form = modal.body.querySelector<HTMLFormElement>('#image-form');
        const altInput = modal.body.querySelector<HTMLInputElement>('#image-alt');
        const srcInput = modal.body.querySelector<HTMLInputElement>('#image-src');
        const error = modal.body.querySelector<HTMLElement>('#image-error');
        if (!form || !altInput || !srcInput || !error) {
          return;
        }

        const clearError = () => {
          error.hidden = true;
          error.textContent = '';
          srcInput.removeAttribute('aria-invalid');
        };
        srcInput.addEventListener('input', clearError);

        form.addEventListener('submit', event => {
          event.preventDefault();
          const normalized = normalizeImageSrc(srcInput.value);
          if (!normalized.ok) {
            error.textContent = normalized.error ?? '请输入有效的图片地址';
            error.hidden = false;
            srcInput.setAttribute('aria-invalid', 'true');
            srcInput.focus();
            return;
          }
          finish({ alt: altInput.value.trim(), src: normalized.value });
        });

        modal.footer?.querySelector('[data-action="cancel"]')?.addEventListener('click', () => finish(null));
      },
    });
  });
}

function shortcutGroupsHtml(): string {
  return SHORTCUT_GROUPS.map(
    group => [
      '<section class="shortcut-group">',
      `  <h3>${group.title}</h3>`,
      '  <dl>',
      ...group.items.map(
        item => `    <div class="shortcut-row"><dt>${item.label}</dt><dd><kbd>${item.keys}</kbd></dd></div>`,
      ),
      '  </dl>',
      '</section>',
    ].join('\n'),
  ).join('\n');
}

export function openShortcutsDialog(host: ModalHost): void {
  const close = (modal: ModalHandle) => modal.close();

  host.open({
    title: '快捷键速查',
    bodyHtml: `<div class="shortcut-groups">${shortcutGroupsHtml()}</div>`,
    footerHtml: '<button type="button" class="btn btn--primary" data-action="close" data-autofocus>关闭</button>',
    width: 680,
    className: 'modal--shortcuts',
    onMount: modal => {
      modal.footer?.querySelector('[data-action="close"]')?.addEventListener('click', () => close(modal));
    },
  });
}

export function openAboutDialog(host: ModalHost): void {
  const body = [
    '<div class="about-hero">',
    `  <div class="about-logo">${logoSvg(64, 'lq-about')}</div>`,
    '  <div class="about-name">Lullquill <span class="about-version">v0.1.0</span></div>',
    '  <p class="about-tagline">一款用 Rust 打造的轻量、所见即所得 Markdown 编辑器。</p>',
    '  <p class="about-sub">一张安静的白纸，克制的工具，只留下文字本身。<br>仅提供 GitHub 浅色主题，专注写好、打开与保存每一份 Markdown。</p>',
    '</div>',
    '<div class="about-tags"><span>Rust</span><span>所见即所得</span><span>GitHub 主题</span></div>',
    '<p class="about-credits">基于 Tauri、Rust 与 ProseMirror 构建</p>',
  ].join('\n');

  host.open({
    title: '关于 Lullquill',
    bodyHtml: body,
    footerHtml: '<button type="button" class="btn btn--primary" data-action="close" data-autofocus>关闭</button>',
    width: 440,
    className: 'modal--about',
    onMount: modal => {
      modal.footer?.querySelector('[data-action="close"]')?.addEventListener('click', () => modal.close());
    },
  });
}
