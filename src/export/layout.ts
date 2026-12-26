import type { PrintLayout } from '../bridge';

export interface PdfOptions {
  paper: 'A4' | 'A5' | 'Letter';
  landscape: boolean;
  margin: 'narrow' | 'normal' | 'wide';
  theme: 'github-light' | 'paper';
  pageNumbers: boolean;
  highlight: boolean;
  images: boolean;
  /** Omitted for regular printing, which follows the document's [TOC] marker. */
  toc?: boolean;
}

export const DEFAULT_PDF_OPTIONS: PdfOptions = {
  paper: 'A4',
  landscape: false,
  margin: 'normal',
  theme: 'github-light',
  pageNumbers: true,
  highlight: true,
  images: true,
};

const PAPER_MM = { A4: [210, 297], A5: [148, 210], Letter: [215.9, 279.4] };
const MARGIN_MM = { narrow: 10, normal: 18, wide: 25 };

export function printLayout(options: PdfOptions): PrintLayout {
  const [width, height] = PAPER_MM[options.paper];
  return {
    widthMm: options.landscape ? height : width,
    heightMm: options.landscape ? width : height,
    marginMm: MARGIN_MM[options.margin],
    pageNumbers: options.pageNumbers,
  };
}
