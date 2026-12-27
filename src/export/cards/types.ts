export type CardScope = 'document' | 'selection';
export type CardFormat = 'png' | 'jpeg';

// Same batch limit as card_export.rs.
export const MAX_CARDS = 500;

export interface CardOptions {
  template?: 'classic' | 'magazine' | 'notes' | 'minimal';
  /** Overrides before original content.blocks indices, including after cover extraction. */
  breaks?: ReadonlyMap<number, boolean>;
  ratio: '3:4' | '1:1' | '9:16' | 'long';
  theme: 'paper' | 'white' | 'night';
  font: 'sans' | 'serif';
  fontSize: number;
  lineHeight: number;
  margin: number;
  byHeading: boolean;
  pageNumbers: boolean;
  signature: string;
  cover: boolean;
  coverTemplate?: 'auto' | CardOptions['template'];
  coverTitle: string;
  coverSubtitle?: string;
  coverAuthor?: string;
  coverImage: boolean;
  /** The caller supplies only the selection in this mode. */
  quote?: boolean;
  quoteSource?: string;
}

export const DEFAULT_CARD_OPTIONS: CardOptions = {
  template: 'classic',
  ratio: '3:4', theme: 'paper', font: 'sans', fontSize: 49, lineHeight: 1.65, margin: 90,
  byHeading: true, pageNumbers: true, signature: '', cover: false, coverTitle: '', coverImage: true,
  coverTemplate: 'auto', coverSubtitle: '', coverAuthor: '', quote: false, quoteSource: '',
};

export interface CardRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
}

export type CardBlock =
  | { kind: 'heading'; level: number; runs: CardRun[] }
  | { kind: 'paragraph' | 'list' | 'quote' | 'code'; runs: CardRun[] }
  | { kind: 'image'; image: HTMLImageElement; alt: string }
  | { kind: 'break' | 'rule' };

export interface CardContent {
  blocks: CardBlock[];
  title: string;
  warnings: string[];
}

export interface CardAnchor {
  blockIndex: number;
  /** Top of the first line box or image, in unscaled pixels. */
  y: number;
  breakBefore: boolean;
  /** True only when no visible content, including continuation lines, precedes this block on the page. */
  pageStart?: boolean;
}

export interface CardBook {
  pages: ReadonlyArray<{
    width: number;
    height: number;
    text: string;
    contentBottom?: number;
    anchors?: ReadonlyArray<CardAnchor>;
  }>;
  draw(canvas: HTMLCanvasElement, index: number, scale?: number): void;
}

export interface CardsInput {
  name: string;
  path: string | null;
  hasSelection: boolean;
  quote?: boolean;
  load(scope: CardScope): Promise<CardContent>;
}
