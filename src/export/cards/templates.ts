import type { CardOptions } from './types';

export const sans = '"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif';
export const serif = '"Songti SC","STSong","Noto Serif CJK SC","SimSun",serif';

export function coverOptions(options: CardOptions): CardOptions {
  const { coverTemplate } = options;
  return coverTemplate && coverTemplate !== 'auto' ? { ...options, template: coverTemplate } : options;
}

export function cardStyle(options: CardOptions) {
  const style = templateStyle(options);
  if (!options.quote) return style;
  const margin = style.margin + style.quote.inset;
  const padding = Math.max(style.top, options.margin + 56);
  return { ...style, margin, imageMargin: margin, top: padding, bottom: padding };
}

function templateStyle({ template = 'classic', margin, ratio, theme, fontSize }: CardOptions) {
  const square = ratio === '1:1';
  const display = theme === 'white' ? sans : serif;
  const classic = {
    margin,
    imageMargin: margin,
    top: margin + (square ? -14 : 20),
    bottom: margin,
    gap: square ? 30 : 48,
    headingGap: square ? 36 : 54,
    heading: { sizes: square ? [72, 66, 56] : [104, 78, 58], family: display, leading: 1.32, bold: true },
    quote: { inset: 0, size: fontSize + 5, family: display, bold: true },
    coverSize: square ? 88 : 112,
    coverPosition: 0.5,
    imageFirst: false,
  };

  switch (template) {
    case 'magazine':
      return {
        ...classic,
        imageMargin: Math.round(margin * 0.44),
        top: margin + 36,
        gap: square ? 32 : 44,
        headingGap: square ? 32 : 42,
        heading: { sizes: square ? [94, 76, 60] : [124, 90, 66], family: serif, leading: 1.22, bold: true },
        quote: { inset: 56, size: fontSize + 10, family: serif, bold: true },
        coverSize: square ? 112 : 148,
        coverPosition: 0.24,
      };
    case 'notes':
      return {
        ...classic,
        imageMargin: margin + 54,
        top: margin + 16,
        gap: square ? 24 : 34,
        headingGap: square ? 42 : 62,
        heading: { sizes: square ? [70, 60, 52] : [88, 70, 54], family: serif, leading: 1.46, bold: true },
        quote: { inset: 38, size: fontSize, family: serif, bold: false },
        coverSize: square ? 82 : 104,
        imageFirst: true,
      };
    case 'minimal':
      return {
        ...classic,
        margin: margin + 44,
        imageMargin: margin + 44,
        top: margin + (square ? 34 : 72),
        bottom: margin + 28,
        gap: square ? 42 : 66,
        headingGap: square ? 54 : 84,
        heading: { sizes: square ? [68, 58, 50] : [82, 66, 54], family: sans, leading: 1.38, bold: false },
        quote: { inset: 72, size: fontSize - 2, family: sans, bold: false },
        coverSize: square ? 76 : 96,
        coverPosition: 0.78,
        imageFirst: true,
      };
    default:
      return classic;
  }
}
