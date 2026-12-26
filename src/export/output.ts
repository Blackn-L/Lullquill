import type { Editor } from '@tiptap/core';
import { desktop } from '../bridge';
import { MAX_IMAGE_BYTES } from '../images/image-assets';
import { getThemeId } from '../lib/theme-store';
import { fileNameFromPath, isRelativeImageSrc } from '../lib/url';
import { preloadModalRuntime, type ModalHost } from '../ui/modal';
import { notify } from '../ui/toaster';
import { copyRichText } from './clipboard';
import { DEFAULT_PDF_OPTIONS } from './layout';
import { captureDocument, exportHtml, isRasterDataUrl } from './render';

export type OutputCommand = 'file.exportPdf' | 'file.exportHtml' | 'file.print' | 'edit.copyRich';

interface OutputContext {
  editor: Editor;
  source: HTMLTextAreaElement | null;
  path: string | null;
  title: string;
  host: ModalHost;
  canShowDialog(): boolean;
}

async function loadImage(src: string, path: string | null): Promise<string | null> {
  if (/^data:/i.test(src)) {
    return src.length <= 4 * Math.ceil(MAX_IMAGE_BYTES / 3) + 32 && isRasterDataUrl(src) ? src : null;
  }
  if (!desktop.isTauri || !path || !isRelativeImageSrc(src)) return null;
  try {
    const relative = decodeURIComponent(src.split(/[?#]/, 1)[0]);
    const data = await desktop.readExportImage(path, relative);
    return isRasterDataUrl(data) ? data : null;
  } catch {
    return null;
  }
}

/** Resolve from the captured document only. No network requests or absolute file URLs. */
async function embedImages(article: HTMLElement, path: string | null): Promise<number> {
  const cache = new Map<string, string | null>();
  let missing = 0;
  for (const image of article.querySelectorAll('img')) {
    const src = image.getAttribute('src')?.trim() ?? '';
    if (!cache.has(src)) cache.set(src, await loadImage(src, path));
    const data = cache.get(src);
    if (data) {
      image.setAttribute('src', data);
    } else {
      image.replaceWith(image.alt || '［图片］');
      missing++;
    }
  }
  return missing;
}

function downloadHtml(name: string, html: string): void {
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
  link.href = url;
  link.download = name + '.html';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export async function outputDocument(command: OutputCommand, context: OutputContext): Promise<void> {
  // Snapshot both content and path before the first await. The live editor can
  // be destroyed on a tab switch, and the draft can differ from the saved file.
  const { editor, source, path, title, host } = context;
  const theme = getThemeId() === 'paper' ? 'paper' : 'github-light';
  const copying = command === 'edit.copyRich';
  const selected = copying && source && source.selectionStart !== source.selectionEnd;
  const raw = selected ? source.value.slice(source.selectionStart, source.selectionEnd) : source?.value ?? null;
  const article = captureDocument(editor, raw, copying);
  const name = fileNameFromPath(title).replace(/\.(md|markdown|mdown|mkd|txt)$/i, '') || '未命名';
  let options = DEFAULT_PDF_OPTIONS;
  if (command === 'file.exportPdf') {
    const [{ openPdfDialog }] = await Promise.all([import('../ui/pdf-dialog'), preloadModalRuntime()]);
    if (!context.canShowDialog()) return;
    const chosen = await openPdfDialog(host, !desktop.isTauri);
    if (!chosen) return;
    options = chosen;
  }

  const pending = options.images ? embedImages(article, path) : Promise.resolve(0);
  if (!options.images) article.querySelectorAll('img').forEach(image => image.remove());
  if (copying) {
    // WebKit requires the clipboard call in the original click/keyboard task.
    await copyRichText(pending.then(() => article));
    notify('已复制为富文本');
  } else if (command === 'file.exportHtml') {
    await pending;
    const html = exportHtml(article, name, theme);
    if (desktop.isTauri) {
      if (!await desktop.exportHtml(name, path, html)) return;
      notify('已导出 HTML');
    } else {
      downloadHtml(name, html);
    }
  } else {
    const [{ printArticle }] = await Promise.all([import('./print'), pending]);
    const exporting = command === 'file.exportPdf';
    if (!await printArticle(article, exporting ? name : null, path, options)) return;
    if (desktop.isTauri && exporting) notify('已导出 PDF');
  }
  const missing = await pending;
  if (missing) notify(`${missing} 张图片无法离线嵌入，已用替代文字表示。`, 'info');
}
