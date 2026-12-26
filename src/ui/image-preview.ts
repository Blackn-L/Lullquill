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
function markImageLines(paragraph: Element): void {
  if (!paragraph.querySelector('img[src]')) return;
  const nodes = Array.from(paragraph.childNodes).filter(node => {
    if (node instanceof Element) return !node.matches('.ProseMirror-separator, .ProseMirror-trailingBreak');
    return node instanceof Text && /[^ \t]/.test(node.data);
  });
  for (const [index, image] of nodes.entries()) {
    if (!(image instanceof HTMLImageElement)) continue;
    const before = nodes[index - 1];
    const after = nodes[index + 1];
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
    root.querySelectorAll('.tiptap p:has(img[src])').forEach(markImageLines);
  }
  scan(pane);
  // Editors are replaced on tab/source changes. On ordinary keystrokes only
  // inspect the edited paragraph, never walk the whole document.
  const observer = new MutationObserver(records => {
    const changed = new Set<Element>();
    for (const { target, addedNodes } of records) {
      const parent = target instanceof Element ? target : target.parentElement;
      const paragraph = parent?.closest('.tiptap p');
      if (paragraph) {
        changed.add(paragraph);
        continue;
      }
      for (const node of addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node.matches('.tiptap p')) changed.add(node);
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

// Draw only the visible pixels. A full-size canvas can exceed WebKit's bitmap
// limit for large photos. Drawing from the editor image needs no URL or readback.
function paintPreview(viewport: HTMLElement, image: HTMLImageElement, api: ModalApi): () => void {
  const canvas = viewport.querySelector('canvas')!;
  const context = canvas.getContext('2d');
  if (!context) {
    // ModalHost unmounts synchronously. Leave React's ref callback first.
    queueMicrotask(() => {
      api.dismiss();
      notify('无法绘制原图', 'error');
    });
    return () => {};
  }
  const paint = () => {
    const width = Math.min(image.naturalWidth, viewport.clientWidth);
    const height = Math.min(image.naturalHeight, viewport.clientHeight);
    if (!width || !height) return;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    context.clearRect(0, 0, width, height);
    const left = Math.round(viewport.scrollLeft);
    const top = Math.round(viewport.scrollTop);
    context.drawImage(image, left, top, width, height, 0, 0, width, height);
  };
  const observer = new ResizeObserver(paint);
  observer.observe(viewport);
  viewport.addEventListener('scroll', paint);
  paint();
  return () => {
    observer.disconnect();
    viewport.removeEventListener('scroll', paint);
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
      const viewport = createElement('div', {
        className: 'image-preview__viewport',
        tabIndex: 0,
        role: 'region',
        'aria-label': '原图，可用方向键滚动',
        ref: (element: HTMLDivElement | null) => {
          if (!element) return;
          active = api;
          const stopPainting = paintPreview(element, image, api);
          return () => {
            stopPainting();
            active = null;
          };
        },
      }, original);
      const title = createElement(DialogTitle, null, `原图　${width} × ${height}`);
      const content = createElement(DialogContent, {
        className: 'image-preview',
        closeLabel: '关闭原图',
        'aria-describedby': undefined,
        onCloseAutoFocus: api.handleCloseAutoFocus,
      }, title, viewport);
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
