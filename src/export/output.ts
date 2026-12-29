import type { Editor } from '@tiptap/core';
import { desktop } from '../bridge';
import { MAX_IMAGE_BYTES } from '../images/image-assets';
import { getThemeId } from '../lib/theme-store';
import { fileNameFromPath, isRelativeImageSrc } from '../lib/url';
import { preloadModalRuntime, type ModalHost } from '../ui/modal';
import { notify } from '../ui/toaster';
import type { CardContent, CardScope } from './cards/types';
import { copyRichText } from './clipboard';
import { DEFAULT_PDF_OPTIONS, printLayout, type PdfOptions } from './layout';
import { initialToc } from './navigation';
import { captureDocument, exportHtmlAsync, isRasterDataUrl, prepareOutput, withoutImages } from './render';
import type { PreviewLoader } from './pdf-preview';

export type OutputCommand = 'file.exportPdf' | 'file.exportHtml' | 'file.exportCards' | 'file.exportQuote'
  | 'file.print' | 'edit.copyRich';

interface OutputContext {
  editor: Editor;
  source: HTMLTextAreaElement | null;
  path: string | null;
  title: string;
  host: ModalHost;
  canShowDialog(): boolean;
}

async function loadImage(src: string, path: string | null, decode: boolean): Promise<string | null> {
  try {
    let data = src;
    if (!/^data:/i.test(src)) {
      if (!desktop.isTauri || !path || !isRelativeImageSrc(src)) return null;
      const relative = decodeURIComponent(src.split(/[?#]/, 1)[0]);
      data = await desktop.readExportImage(path, relative);
    }
    if (!data || data.length > 4 * Math.ceil(MAX_IMAGE_BYTES / 3) + 32 || !isRasterDataUrl(data)) return null;
    // Printing decodes in the final layout. For files and clipboard, also
    // catch truncated data with a valid signature before serializing it.
    if (decode) {
      const probe = new Image();
      probe.src = data;
      await probe.decode();
    }
    return data;
  } catch {
    return null;
  }
}

/** Resolve from the captured document only. No network requests or absolute file URLs. */
async function embedImages(
  article: HTMLElement,
  path: string | null,
  decode: boolean,
  onMissing: (image: HTMLImageElement) => void,
): Promise<void> {
  const cache = new Map<string, string | null>();
  for (const image of article.querySelectorAll('img')) {
    const src = image.getAttribute('src')?.trim() ?? '';
    if (!cache.has(src)) cache.set(src, await loadImage(src, path, decode));
    const data = cache.get(src);
    if (data) {
      image.setAttribute('src', data);
    } else {
      onMissing(image);
      image.replaceWith(image.alt || '［图片］');
    }
  }
}

function downloadHtml(name: string, html: string): void {
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
  link.href = url;
  link.download = name + '.html';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

async function exportCards(context: OutputContext, name: string, quote: boolean): Promise<void> {
  const { editor, source, path } = context;
  // Hold the immutable ProseMirror state or raw textarea value, but only
  // parse and resolve images for the scope the user actually previews.
  const { state, schema, markdown } = editor;
  const raw = source?.value ?? null;
  const selected = source?.value.slice(source.selectionStart, source.selectionEnd) ?? null;
  const hasSelection = source ? !!selected : !state.selection.empty;
  if (quote && !hasSelection) {
    notify('请选择要摘录的文字', 'info');
    return;
  }
  const [{ openCardsDialog }, { cardContent }] = await Promise.all([
    import('../ui/cards-dialog'), import('./cards/content'), preloadModalRuntime(),
  ]);
  if (!context.canShowDialog()) return;

  async function prepare(scope: CardScope): Promise<CardContent> {
    const selectionOnly = quote || scope === 'selection';
    const article = captureDocument({ state, schema, markdown }, selectionOnly ? selected : raw, selectionOnly, 'cards');
    let missing = 0;
    await embedImages(article, path, false, () => { missing++; });
    const content = await cardContent(await prepareOutput(article, undefined), name);
    if (missing) content.warnings.unshift(`${missing} 张图片无法离线嵌入，已用文字代替。`);
    return content;
  }

  const cache = new Map<CardScope, Promise<CardContent>>();
  await openCardsDialog(context.host, {
    name: quote ? name + '-摘录' : name,
    path, hasSelection, quote,
    load(scope) {
      const cached = cache.get(scope);
      if (cached) return cached;
      const pending = prepare(scope).catch(error => {
        cache.delete(scope);
        throw error;
      });
      cache.set(scope, pending);
      return pending;
    },
  });
}

let nextPreviewId = 0;

async function exportPdf(
  context: OutputContext, name: string, article: HTMLElement,
  onMissing: (image: HTMLImageElement) => void, imageWarning: () => string,
): Promise<PdfOptions | null> {
  const [{ openPdfDialog }, { previewPdf }] = await Promise.all([
    import('../ui/pdf-dialog'), import('./pdf-preview'), preloadModalRuntime(),
  ]);
  if (!context.canShowDialog()) return null;
  const { path, host } = context;
  const textOnly = withoutImages(article);
  let embedded: Promise<void> | undefined;
  async function content(options: PdfOptions) {
    if (!options.images) return textOnly;
    embedded ??= embedImages(article, path, true, onMissing);
    await embedded;
    return article;
  }

  // A WebView has one print surface. Let an outstanding native print finish
  // before replacing it and skip any superseded intermediate settings.
  let pending = Promise.resolve();
  const previewId = ++nextPreviewId;
  let ready: PdfOptions | undefined;
  const load: PreviewLoader = (options, signal) => {
    const job = pending.then(async () => {
      signal.throwIfAborted();
      const snapshot = await content(options);
      signal.throwIfAborted();
      ready = undefined;
      const preview = await previewPdf(snapshot, options, previewId, signal);
      if (options.images) preview.warning = imageWarning();
      ready = options;
      return preview;
    });
    pending = job.then(() => {}, () => {});
    return job;
  };
  try {
    const chosen = await openPdfDialog(host, !desktop.isTauri, initialToc(article), load);
    if (!chosen) return null;
    if (desktop.isTauri && ready === chosen) {
      return await desktop.printDocument(name, path, printLayout(chosen), previewId) ? chosen : null;
    }
    // Browser printing and explicitly exporting after a preview failure.
    const { printArticle } = await import('./print');
    return await printArticle(await content(chosen), name, path, chosen, onMissing) ? chosen : null;
  } finally {
    await pending;
    if (desktop.isTauri) await desktop.discardPdfPreview(previewId);
  }
}

export async function outputDocument(command: OutputCommand, context: OutputContext): Promise<void> {
  // Snapshot both content and path before the first await. The live editor can
  // be destroyed on a tab switch, and the draft can differ from the saved file.
  const { editor, source, path, title } = context;
  const name = fileNameFromPath(title).replace(/\.(md|markdown|mdown|mkd|txt)$/i, '') || '未命名';
  if (command === 'file.exportCards' || command === 'file.exportQuote') {
    return exportCards(context, name, command === 'file.exportQuote');
  }
  const theme = getThemeId();
  const copying = command === 'edit.copyRich';
  const selected = copying && source && source.selectionStart !== source.selectionEnd;
  const raw = selected ? source.value.slice(source.selectionStart, source.selectionEnd) : source?.value ?? null;
  const article = captureDocument(editor, raw, copying);
  let missing = 0;
  let example = '';
  function onMissing(image: HTMLImageElement): void {
    missing++;
    if (!example) {
      const src = image.getAttribute('src') ?? '';
      const label = image.alt.trim() || (isRelativeImageSrc(src) ? fileNameFromPath(src.split(/[?#]/, 1)[0]) : '');
      example = Array.from(label).slice(0, 20).join('');
    }
  }
  function imageWarning(): string {
    if (!missing) return '';
    const detail = example ? `（${missing > 1 ? '如' : ''}“${example}”）` : '';
    return `${missing} 张图片${detail}无法离线嵌入，已用文字代替。`;
  }
  let message = '';
  if (command === 'file.exportPdf') {
    const chosen = await exportPdf(context, name, article, onMissing, imageWarning);
    if (!chosen) return;
    if (!chosen.images) missing = 0;
    if (desktop.isTauri) message = '已导出 PDF';
  } else if (copying) {
    // WebKit requires the clipboard call in the original click/keyboard task.
    await copyRichText(embedImages(article, path, true, onMissing).then(() => article));
    message = '已复制为富文本';
  } else if (command === 'file.exportHtml') {
    await embedImages(article, path, true, onMissing);
    const html = await exportHtmlAsync(article, name, theme);
    if (desktop.isTauri) {
      if (!await desktop.exportHtml(name, path, html)) return;
      message = '已导出 HTML';
    } else {
      downloadHtml(name, html);
      message = '已开始下载 HTML';
    }
  } else {
    const [{ printArticle }] = await Promise.all([import('./print'), embedImages(article, path, false, onMissing)]);
    if (!await printArticle(article, null, path, DEFAULT_PDF_OPTIONS, onMissing)) return;
  }
  if (missing) {
    const warning = imageWarning();
    notify(message ? `${message}。${warning}` : warning, 'info');
  } else if (message) {
    notify(message);
  }
}
