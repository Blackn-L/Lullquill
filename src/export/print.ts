import { desktop, type PrintLayout } from '../bridge';
import { PLATFORM } from '../lib/platform';
import { printLayout, type PdfOptions } from './layout';
import { prepareOutput } from './render';
import '../styles/print.css';

function pageRules(layout: PrintLayout, exporting: boolean): HTMLStyleElement {
  const { widthMm, heightMm, marginMm, pageNumbers } = layout;
  const style = document.createElement('style');
  // Leave printer and paper selection to the user in the normal Print dialog.
  const size = exporting ? `size: ${widthMm}mm ${heightMm}mm;` : '';
  // An explicit margin box suppresses WebView2's default date and window title.
  const header = desktop.isTauri && PLATFORM === 'windows' && !exporting ? '@top-center { content: ""; }' : '';
  const footer = pageNumbers && !(desktop.isTauri && PLATFORM === 'macos')
    ? '@bottom-center { content: counter(page); font: 9pt sans-serif; color: #59636e; }'
    : '';
  style.textContent = `@page { ${size} margin: ${marginMm}mm; ${header} ${footer} }`;
  return style;
}

// WebKit ignores break-after on some headings and prints <thead> only once.
// PDF exports have a known sheet size, so we can group rows using the final fonts.
function paginateWebKit(root: HTMLElement, layout: PrintLayout): void {
  const pageHeight = (layout.heightMm - 2 * layout.marginMm) * 96 / 25.4;
  const styles = getComputedStyle(root);
  const padding = parseFloat(styles.paddingTop) + parseFloat(styles.paddingBottom);
  // Allow for row rounding, block margins and the print engine's page inset.
  const available = pageHeight - padding - 52;
  const headings = 'h1, h2, h3, h4, h5, h6';
  for (const heading of root.querySelectorAll(headings)) {
    const figure = heading.nextElementSibling;
    if (!figure || !(figure.matches('img') || (figure.matches('p') && figure.querySelector('img')))) continue;
    if (figure.getBoundingClientRect().bottom - heading.getBoundingClientRect().top > available) continue;
    const group = document.createElement('div');
    group.className = 'figure-group';
    heading.before(group);
    group.append(heading, figure);
  }
  for (const table of root.querySelectorAll('table')) {
    const head = table.tHead;
    if (!head || !head.rows.length || table.tBodies.length !== 1 ||
        table.querySelector('[rowspan]:not([rowspan="1"]), [colspan]:not([colspan="1"]), table')) continue;
    const capacity = available - head.getBoundingClientRect().height;
    if (capacity <= 0 || table.getBoundingClientRect().height <= available) continue;

    const rows = Array.from(table.tBodies[0].rows);
    const heights = rows.map(row => row.getBoundingClientRect().height);
    if (!rows.length || heights.some(height => height > capacity)) continue;
    const columns = document.createElement('colgroup');
    const width = table.getBoundingClientRect().width;
    for (const cell of head.rows[0].cells) {
      const col = document.createElement('col');
      col.style.width = (100 * cell.getBoundingClientRect().width / width) + '%';
      columns.append(col);
    }
    // Move rows off the live tree once. Avoid forced reflows inside the loop.
    const pages = document.createDocumentFragment();
    const previous = table.previousElementSibling;
    const heading = previous?.matches(headings) ? previous : null;
    const titleSpace = heading ? heading.getBoundingClientRect().height + 16 : 0;
    let body: HTMLTableSectionElement | undefined;
    let remaining = 0;
    rows.forEach((row, index) => {
      if (!body || heights[index] > remaining) {
        const group = document.createElement('div');
        group.className = 'table-page';
        remaining = capacity;
        if (heading && index === 0) {
          group.append(heading);
          remaining -= titleSpace;
        }
        const part = document.createElement('table');
        part.style.tableLayout = 'fixed';
        part.append(columns.cloneNode(true), head.cloneNode(true));
        body = part.createTBody();
        group.append(part);
        pages.append(group);
      }
      body.append(row);
      remaining -= heights[index];
    });
    table.replaceWith(pages);
  }
}

export async function preparePrintArticle(article: HTMLElement, options: PdfOptions): Promise<HTMLElement> {
  const root = await prepareOutput(article, options.toc);
  const layout = printLayout(options);
  root.classList.add('print-article');
  root.setAttribute('aria-hidden', 'true');
  root.dataset.theme = options.theme;
  root.style.setProperty('--print-content-width', `${layout.widthMm - 2 * layout.marginMm}mm`);
  for (const details of root.querySelectorAll('details')) details.open = true;
  root.style.setProperty('--print-image-height', `${layout.heightMm - 2 * layout.marginMm - 8}mm`);
  if (!options.highlight) {
    for (const code of root.querySelectorAll('pre code')) code.replaceChildren(code.textContent ?? '');
  }
  return root;
}

// Both WebView2 dialogs are modal, but afterprint can fire before either one
// reads the page. Keep one off-screen sheet until input returns to the app.
// Focus and print media can both change during a handoff to the system dialog.
let releaseWindowsPrint: (() => void) | undefined;

function retainWindowsPrint(remove: () => void): void {
  const events = new AbortController();
  const release = () => {
    events.abort();
    releaseWindowsPrint = undefined;
    remove();
  };
  const onInput = (event: Event) => {
    if (!event.isTrusted || (event instanceof KeyboardEvent && event.repeat)) return;
    release();
  };
  const options = { capture: true, signal: events.signal };
  window.addEventListener('pointerdown', onInput, options);
  window.addEventListener('keydown', onInput, options);
  window.addEventListener('pagehide', release, options);
  releaseWindowsPrint = release;
}

/** Only the sanitized snapshot is visible to the printing engine. */
export async function withPrintDocument<T>(
  root: HTMLElement,
  options: PdfOptions,
  exporting: boolean,
  output: (layout: PrintLayout) => Promise<T>,
  onMissing?: (image: HTMLImageElement) => void,
): Promise<T> {
  // An output command can also arrive without a preceding key or pointer event.
  releaseWindowsPrint?.();
  const layout = printLayout(options);
  root.id = 'print-document';
  const rules = pageRules(layout, exporting);
  document.head.append(rules);
  document.body.append(root);
  document.documentElement.classList.add('is-printing');
  const remove = () => {
    document.documentElement.classList.remove('is-printing');
    root.remove();
    rules.remove();
  };
  let retained = false;
  try {
    await Promise.all(Array.from(root.querySelectorAll('img'), async image => {
      try {
        await image.decode();
      } catch {
        onMissing?.(image);
        image.replaceWith(image.alt || '［图片］');
      }
    }));
    await document.fonts.ready;
    if (desktop.isTauri && PLATFORM !== 'windows' && exporting) paginateWebKit(root, layout);
    const result = await output(layout);
    if (desktop.isTauri && PLATFORM === 'windows' && !exporting && result) {
      retainWindowsPrint(remove);
      retained = true;
    }
    return result;
  } finally {
    if (!retained) remove();
  }
}

function printInBrowser(): Promise<boolean> {
  return new Promise(resolve => {
    const finish = () => resolve(true);
    window.addEventListener('afterprint', finish, { once: true });
    try {
      window.print();
    } catch (error) {
      window.removeEventListener('afterprint', finish);
      throw error;
    }
  });
}

export async function printArticle(
  article: HTMLElement,
  name: string | null,
  path: string | null,
  options: PdfOptions,
  onMissing?: (image: HTMLImageElement) => void,
): Promise<boolean> {
  const root = await preparePrintArticle(article, options);
  return withPrintDocument(root, options, name !== null, async layout => {
    if (!desktop.isTauri) return printInBrowser();
    if (PLATFORM === 'windows' && name === null) {
      window.print();
      return true;
    }
    return desktop.printDocument(name, path, layout);
  }, onMissing);
}
