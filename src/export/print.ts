import { desktop, type PrintLayout } from '../bridge';
import { PLATFORM } from '../lib/platform';
import { printLayout, type PdfOptions } from './layout';
import { safeArticle } from './render';
import '../styles/print.css';

function pageRules(layout: PrintLayout, exporting: boolean): HTMLStyleElement {
  const { widthMm, heightMm, marginMm, pageNumbers } = layout;
  const style = document.createElement('style');
  // Leave printer and paper selection to the user in the normal Print dialog.
  const size = exporting ? `size: ${widthMm}mm ${heightMm}mm;` : '';
  const footer = pageNumbers && !(desktop.isTauri && PLATFORM === 'macos')
    ? '@bottom-center { content: counter(page); font: 9pt sans-serif; color: #59636e; }'
    : '';
  style.textContent = `@page { ${size} margin: ${marginMm}mm; ${footer} }`;
  return style;
}

/** Only the sanitized snapshot is visible to the printing engine. */
export async function printArticle(
  article: HTMLElement,
  name: string | null,
  path: string | null,
  options: PdfOptions,
): Promise<boolean> {
  const root = safeArticle(article);
  const layout = printLayout(options);
  root.id = 'print-document';
  root.setAttribute('aria-hidden', 'true');
  root.dataset.theme = options.theme;
  root.style.setProperty('--print-image-height', `${layout.heightMm - 2 * layout.marginMm - 8}mm`);
  if (!options.highlight) {
    for (const code of root.querySelectorAll('pre code')) code.replaceChildren(code.textContent ?? '');
  }
  const rules = pageRules(layout, name !== null);
  document.head.append(rules);
  document.body.append(root);
  document.documentElement.classList.add('is-printing');
  try {
    await Promise.all(Array.from(root.querySelectorAll('img'), async image => {
      try {
        await image.decode();
      } catch {
        image.replaceWith(image.alt || '［图片］');
      }
    }));
    await document.fonts.ready;
    if (!desktop.isTauri || (PLATFORM === 'windows' && name === null)) {
      window.print();
      return true;
    }
    return await desktop.printDocument(name, path, layout);
  } finally {
    document.documentElement.classList.remove('is-printing');
    root.remove();
    rules.remove();
  }
}
