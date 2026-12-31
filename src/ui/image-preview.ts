import type { Editor } from '@tiptap/core';
import { NodeSelection } from '@tiptap/pm/state';
import { preloadModalRuntime, type ModalApi, type ModalHost } from './modal';
import { notify } from './toaster';

interface ImagePreviewOptions {
  editorPane: HTMLElement;
  getEditor(): Editor | null;
  modalHost: ModalHost;
  canInteract(): boolean;
}

// Markdown soft breaks are text nodes. :only-child misses them and also
// matches an image surrounded by prose. Ignore ProseMirror's caret helpers.
const TEXT_BLOCK_SELECTOR = '.tiptap :is(p, h1, h2, h3, h4, h5, h6)';

// A link (or another inline mark wrapper) around an image renders as
// <a><img></a>; treat a wrapper that holds only that image as the image node.
function imageOf(node: Node): HTMLImageElement | null {
  if (node instanceof HTMLImageElement) return node.hasAttribute('src') ? node : null;
  if (!(node instanceof Element) || node.matches('.ProseMirror-separator, .ProseMirror-trailingBreak')) return null;
  const images = node.querySelectorAll<HTMLImageElement>('img[src]');
  if (images.length !== 1) return null;
  const content = Array.from(node.childNodes).filter(child => {
    if (child instanceof Element) return !child.matches('.ProseMirror-separator, .ProseMirror-trailingBreak');
    return !(child instanceof Text && !/[^ \t]/.test(child.data));
  });
  return content.length === 1 && imageOf(content[0]!) === images[0] ? images[0]! : null;
}

function markImageLines(block: Element): void {
  if (!block.querySelector('img[src]')) return;
  const nodes = Array.from(block.childNodes).filter(node => {
    if (node instanceof Element) return !node.matches('.ProseMirror-separator, .ProseMirror-trailingBreak');
    return node instanceof Text && /[^ \t]/.test(node.data);
  }).map(node => ({ node, image: imageOf(node) }));
  for (const [index, { node, image }] of nodes.entries()) {
    if (!image) {
      if (node instanceof Element) {
        // The wrapper is no longer a lone-image wrapper (for example
        // <a><img>文字</a>). Its image is inline content now: drop the stale
        // line marker so centring only follows real clicks/raw markup.
        if (node instanceof HTMLImageElement) node.removeAttribute('data-image-line');
        node.querySelectorAll('img[data-image-line]').forEach(img => img.removeAttribute('data-image-line'));
      }
      continue;
    }
    const before = nodes[index - 1]?.node;
    const after = nodes[index + 1]?.node;
    const startsLine = !before || before instanceof HTMLBRElement ||
      (before instanceof Text && /\n[ \t]*$/.test(before.data));
    const endsLine = !after || after instanceof HTMLBRElement ||
      (after instanceof Text && /^[ \t]*\n/.test(after.data));
    if (startsLine && endsLine) {
      image.dataset.imageLine = nodes.length === 1 ? 'only' : 'separate';
    } else {
      delete image.dataset.imageLine;
    }
  }
}

function observeImageLines(pane: HTMLElement): () => void {
  function scan(root: Element) {
    root.querySelectorAll(`${TEXT_BLOCK_SELECTOR}:has(img[src])`).forEach(markImageLines);
  }
  scan(pane);
  // Editors are replaced on tab/source changes. On ordinary keystrokes only
  // inspect the edited text block, never walk the whole document.
  const observer = new MutationObserver(records => {
    const changed = new Set<Element>();
    for (const { target, addedNodes } of records) {
      const parent = target instanceof Element ? target : target.parentElement;
      const block = parent?.closest(TEXT_BLOCK_SELECTOR);
      if (block) {
        changed.add(block);
        continue;
      }
      for (const node of addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node.matches(TEXT_BLOCK_SELECTOR)) changed.add(node);
        else scan(node);
      }
    }
    changed.forEach(markImageLines);
  });
  observer.observe(pane, { subtree: true, childList: true, characterData: true });
  return () => {
    observer.disconnect();
    pane.querySelectorAll('[data-image-line]').forEach(image => image.removeAttribute('data-image-line'));
  };
}

const zoomKeys: Record<string, string> = { '+': 'in', '=': 'in', '-': 'out', '0': 'reset', f: 'fit' };
const maxScale = 8;

function mountPreview(viewport: HTMLElement, image: HTMLImageElement, api: ModalApi): () => void {
  const dialog = viewport.parentElement!;
  const canvas = viewport.querySelector('canvas')!;
  const original = canvas.parentElement!;
  const percent = dialog.querySelector<HTMLButtonElement>('[data-zoom="reset"]')!;
  const context = canvas.getContext('2d');
  if (!context) {
    // ModalHost unmounts synchronously. Leave React's ref callback first.
    queueMicrotask(() => {
      api.dismiss();
      notify('无法绘制原图', 'error');
    });
    return () => {};
  }
  let scale = 1;
  let fitting = false;

  // The wrapper provides native scrolling. Only allocate the visible bitmap,
  // even when the scaled photo exceeds WebKit's canvas size limit.
  const paint = () => {
    const width = Math.min(original.offsetWidth, viewport.clientWidth);
    const height = Math.min(original.offsetHeight, viewport.clientHeight);
    if (!width || !height) return;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const xRatio = image.naturalWidth / original.offsetWidth;
    const yRatio = image.naturalHeight / original.offsetHeight;
    context.clearRect(0, 0, width, height);
    context.drawImage(image, viewport.scrollLeft * xRatio, viewport.scrollTop * yRatio,
      width * xRatio, height * yRatio, 0, 0, width, height);
    viewport.classList.toggle('can-pan', original.offsetWidth > width || original.offsetHeight > height);
  };

  function fitScale() {
    // Measure without the scrollbars that will disappear when the image fits.
    return Math.min(viewport.offsetWidth / image.naturalWidth, viewport.offsetHeight / image.naturalHeight);
  }

  function zoom(target: number, pointer?: WheelEvent) {
    const minScale = Math.min(0.1, fitScale());
    const next = Math.min(maxScale, Math.max(minScale, target));
    if (!next || next === scale) return;
    const view = viewport.getBoundingClientRect();
    const rect = original.getBoundingClientRect();
    const x = pointer ? pointer.clientX - view.left : viewport.clientWidth / 2;
    const y = pointer ? pointer.clientY - view.top : viewport.clientHeight / 2;
    const width = Math.max(1, Math.round(image.naturalWidth * next));
    const height = Math.max(1, Math.round(image.naturalHeight * next));
    // Include any centering margins when crossing from fitted to scrollable.
    original.style.width = `${width}px`;
    original.style.height = `${height}px`;
    viewport.scrollTo((view.left + x - rect.left) * width / rect.width - x,
      (view.top + y - rect.top) * height / rect.height - y);
    scale = next;
    percent.textContent = `${Number((scale * 100).toFixed(1))}%`;
    percent.setAttribute('aria-label', `恢复 100%，当前 ${percent.textContent}`);
    paint();
  }

  function changeZoom(action: string) {
    fitting = action === 'fit';
    if (fitting) zoom(fitScale());
    else if (action === 'reset') zoom(1);
    else zoom(action === 'in' ? scale * 1.25 : scale / 1.25);
  }

  const controller = new AbortController();
  const { signal } = controller;
  dialog.addEventListener('click', event => {
    const action = (event.target as HTMLElement).closest('button')?.dataset.zoom;
    if (action) changeZoom(action);
  }, { signal });
  dialog.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey) return;
    const action = zoomKeys[event.key.toLowerCase()];
    if (!action) return;
    event.preventDefault();
    changeZoom(action);
  }, { signal });
  viewport.addEventListener('wheel', event => {
    event.preventDefault();
    if (!event.deltaY) return;
    fitting = false;
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 :
      event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? viewport.clientHeight : 1;
    const delta = Math.max(-240, Math.min(240, event.deltaY * unit));
    zoom(scale * Math.exp(-delta / 500), event);
  }, { passive: false, signal });

  let drag: { id: number; x: number; y: number } | null = null;
  canvas.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || drag) return;
    viewport.focus({ preventScroll: true });
    if (!viewport.classList.contains('can-pan')) return;
    canvas.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, x: event.clientX + viewport.scrollLeft, y: event.clientY + viewport.scrollTop };
    viewport.classList.add('is-panning');
  }, { signal });
  canvas.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    viewport.scrollTo(drag.x - event.clientX, drag.y - event.clientY);
  }, { signal });
  canvas.addEventListener('lostpointercapture', () => {
    drag = null;
    viewport.classList.remove('is-panning');
  }, { signal });
  const observer = new ResizeObserver(() => {
    if (fitting) zoom(fitScale());
    paint();
  });
  observer.observe(viewport);
  viewport.addEventListener('scroll', paint, { signal });
  paint();
  return () => {
    observer.disconnect();
    controller.abort();
  };
}

export function installImagePreview({
  editorPane, getEditor, modalHost, canInteract,
}: ImagePreviewOptions): () => void {
  const stopObserving = observeImageLines(editorPane);
  let disposed = false;
  let active: ModalApi | null = null;

  function available(editor: Editor, image: HTMLImageElement) {
    return !disposed && !modalHost.isOpen && canInteract() && getEditor() === editor &&
      !editor.isDestroyed && editor.view.dom.contains(image) && image.hasAttribute('src');
  }

  async function show(editor: Editor, image: HTMLImageElement) {
    if (!image.complete || !image.naturalWidth || !image.naturalHeight) {
      notify(image.complete ? '图片加载失败，无法查看原图' : '图片仍在加载中', 'info');
      return;
    }
    // Keep the editor's initial bundle free of React and Radix.
    const [{ createElement }, { Dialog, DialogContent, DialogTitle }] = await Promise.all([
      import('react'), import('../components/ui/dialog'), preloadModalRuntime(),
    ]);
    if (!available(editor, image)) return;
    const { naturalWidth: width, naturalHeight: height } = image;
    const original = createElement('div', {
      className: 'image-preview__original',
      style: { width, height },
    }, createElement('canvas', { role: 'img', 'aria-label': image.alt || '原图' }));

    modalHost.present(api => {
      let region: HTMLElement | null = null;
      const viewport = createElement('div', {
        className: 'image-preview__viewport',
        tabIndex: 0,
        role: 'region',
        'aria-label': '原图，方向键平移，加减键缩放，0 恢复原始大小，F 适应窗口',
        ref: (element: HTMLDivElement | null) => {
          if (!element) return;
          active = api;
          region = element;
          const stopPainting = mountPreview(element, image, api);
          return () => {
            stopPainting();
            active = null;
          };
        },
      }, original);
      function control(action: string, text: string, label: string, key: string) {
        return createElement('button', {
          type: 'button',
          className: 'icon-button',
          'data-zoom': action,
          'aria-label': label,
          title: `${label} (${key})`,
        }, text);
      }
      const header = createElement('div', { className: 'image-preview__header' },
        createElement(DialogTitle, null, '原图',
          createElement('span', { className: 'max-[420px]:sr-only' }, `　${width} × ${height}`)),
        control('out', '−', '缩小', '−'),
        control('reset', '100%', '恢复 100%', '0'),
        control('in', '+', '放大', '+'),
        control('fit', '适应窗口', '适应窗口', 'F'),
      );
      const content = createElement(DialogContent, {
        className: 'image-preview',
        closeLabel: '关闭原图',
        'aria-describedby': undefined,
        onOpenAutoFocus: event => {
          event.preventDefault();
          region?.focus({ preventScroll: true });
        },
        onCloseAutoFocus: api.handleCloseAutoFocus,
      }, header, viewport);
      return createElement(Dialog, {
        open: true,
        onOpenChange: open => { if (!open) api.dismiss(); },
      }, content);
    });
  }

  function preview(event: MouseEvent | KeyboardEvent, editor: Editor, image: Node | null) {
    if (!(image instanceof HTMLImageElement) || !available(editor, image)) return;
    event.preventDefault();
    event.stopPropagation();
    void show(editor, image).catch(() => {
      if (!disposed) notify('无法查看原图，请重试', 'error');
    });
  }

  function onDoubleClick(event: MouseEvent) {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey ||
        event.metaKey || event.shiftKey || !(event.target instanceof HTMLImageElement)) return;
    const editor = getEditor();
    if (editor) preview(event, editor, event.target);
  }

  function onKeyDown(event: KeyboardEvent) {
    // Leave plain Enter to Tiptap's paragraph editing commands.
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.key !== 'Enter' ||
        !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const editor = getEditor();
    if (!editor || editor.isDestroyed || event.target !== editor.view.dom) return;
    const selection = editor.state.selection;
    if (selection instanceof NodeSelection && selection.node.type.name === 'image') {
      preview(event, editor, editor.view.nodeDOM(selection.from));
    }
  }

  editorPane.addEventListener('dblclick', onDoubleClick);
  editorPane.addEventListener('keydown', onKeyDown, true);
  return () => {
    disposed = true;
    stopObserving();
    editorPane.removeEventListener('dblclick', onDoubleClick);
    editorPane.removeEventListener('keydown', onKeyDown, true);
    active?.close(false);
    active = null;
  };
}
