import { desktop, type PrintLayout } from '../bridge';
import { printLayout, type PdfOptions } from './layout';
import { preparePrintArticle, withPrintDocument } from './print';

export interface PdfPreview {
  width: number;
  height: number;
  pageCount: number;
  warning?: string;
  render(page: number, signal: AbortSignal): Promise<HTMLElement>;
  dispose(): void;
}

export type PreviewLoader = (options: PdfOptions, signal: AbortSignal) => Promise<PdfPreview>;

/** Render only the visible page. The native side owns the original bytes until save or cancel. */
async function nativePreview(bytes: ArrayBuffer, signal: AbortSignal): Promise<PdfPreview> {
  const [pdf, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  signal.throwIfAborted();
  pdf.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdf.getDocument({ data: bytes, useWasm: false, useWorkerFetch: false });
  try {
    const doc = await task.promise;
    const first = await doc.getPage(1);
    const { width, height } = first.getViewport({ scale: 96 / 72 });
    return {
      width, height, pageCount: doc.numPages,
      async render(number, pageSignal) {
        const page = await doc.getPage(number);
        pageSignal.throwIfAborted();
        const viewport = page.getViewport({ scale: 2 * 96 / 72 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        // Print intent includes printable annotations and also works while a
        // background WebView has suspended requestAnimationFrame callbacks.
        const drawing = page.render({ canvas, viewport, intent: 'print' });
        const cancel = () => drawing.cancel();
        pageSignal.addEventListener('abort', cancel, { once: true });
        try {
          await drawing.promise;
          return canvas;
        } finally {
          pageSignal.removeEventListener('abort', cancel);
          page.cleanup();
        }
      },
      dispose: () => { void task.destroy(); },
    };
  } catch (error) {
    await task.destroy();
    throw error;
  }
}

/** Browsers expose the print dialog, but not its PDF. Flow the same print article
 * through fixed-size columns to approximate page breaks before opening it. */
async function browserPreview(root: HTMLElement, layout: PrintLayout): Promise<PdfPreview> {
  const { widthMm, heightMm, marginMm, pageNumbers } = layout;
  const sheet = document.createElement('div');
  sheet.className = 'pdf-browser-sheet';
  sheet.inert = true;
  sheet.style.cssText = `width:${widthMm}mm;height:${heightMm}mm;padding:${marginMm}mm`;
  const clip = document.createElement('div');
  const columns = document.createElement('div');
  columns.append(root);
  clip.append(columns);
  sheet.append(clip);
  const footer = document.createElement('span');
  if (pageNumbers) {
    footer.style.height = marginMm + 'mm';
    sheet.append(footer);
  }
  sheet.style.position = 'fixed';
  sheet.style.visibility = 'hidden';
  document.body.append(sheet);
  try {
    await Promise.all(Array.from(root.querySelectorAll('img'), image => image.decode()));
    await document.fonts.ready;
    const { width, height } = sheet.getBoundingClientRect();
    const pageCount = Math.max(1, Math.round(columns.scrollWidth / columns.getBoundingClientRect().width));
    return {
      width, height, pageCount,
      async render(page) {
        columns.style.transform = `translateX(${(1 - page) * 100}%)`;
        footer.textContent = String(page);
        return sheet;
      },
      dispose: () => sheet.remove(),
    };
  } finally {
    sheet.remove();
    sheet.style.position = '';
    sheet.style.visibility = '';
  }
}

export async function previewPdf(
  article: HTMLElement, options: PdfOptions, previewId: number, signal: AbortSignal,
): Promise<PdfPreview> {
  const root = await preparePrintArticle(article, options);
  signal.throwIfAborted();
  if (!desktop.isTauri) return browserPreview(root, printLayout(options));
  const bytes = await withPrintDocument(root, options, true, layout => {
    signal.throwIfAborted();
    return desktop.previewPdf(previewId, layout);
  });
  signal.throwIfAborted();
  return nativePreview(bytes, signal);
}
