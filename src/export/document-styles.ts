// Standalone documents and clipboard fragments have no access to the app's theme variables.
const palettes = {
  'github-light': {
    canvas: '#ffffff', ink: '#1f2328', muted: '#59636e', border: '#d1d9e0', surface: '#f6f8fa',
    accent: '#0969da', keyword: '#cf222e', string: '#0a3069', number: '#0550ae',
    fn: '#8250df', type: '#953800', tag: '#116329',
  },
  paper: {
    canvas: '#faf6ec', ink: '#2b2620', muted: '#655746', border: '#d9cbb1', surface: '#f3ecdc',
    accent: '#96421c', keyword: '#a3372a', string: '#4c6b2c', number: '#8a4a12',
    fn: '#6b4a8f', type: '#8c5a00', tag: '#356b4a',
  },
};

type ExportTheme = keyof typeof palettes;

function contentStyles(theme: ExportTheme): Record<string, string> {
  const color = palettes[theme];
  return {
    'h1, h2': `border-bottom: 1px solid ${color.border}; padding-bottom: .3em`,
    'h6, s': `color: ${color.muted}`,
    a: `color: ${color.accent}; text-decoration: underline; text-underline-offset: .18em`,
    img: 'max-width: 100%; height: auto',
    hr: `margin: 1.5rem 0; border: 0; border-top: 2px solid ${color.border}`,
    blockquote: `border-left: .25em solid ${color.border}; color: ${color.muted}; margin-left: 0; padding-left: 1em`,
    table: 'border-collapse: collapse; max-width: 100%',
    'th, td': `border: 1px solid ${color.border}; padding: .35em .8em`,
    'th, pre': `background-color: ${color.surface}`,
    'th p, td p, li p, li ul, li ol': 'margin-bottom: 0',
    'ul[data-type="taskList"]': 'list-style: none; padding-left: 0',
    'li[data-type="taskItem"]': 'display: flex; gap: .5em',
    'li[data-type="taskItem"] > div': 'min-width: 0',
    'li[data-checked="true"] > div': `color: ${color.muted}`,
    pre: 'padding: 1rem; border-radius: .4rem; white-space: pre-wrap',
    code: `font: .9em/1.6 ui-monospace, Consolas, monospace; background-color: ${color.surface}`,
    '.hljs-comment, .hljs-quote': `color: ${color.muted}`,
    '.hljs-keyword, .hljs-selector-tag, .hljs-doctag, .hljs-deletion': `color: ${color.keyword}`,
    '.hljs-string, .hljs-regexp, .hljs-template-variable': `color: ${color.string}`,
    '.hljs-number, .hljs-literal, .hljs-meta, .hljs-attr, .hljs-variable, .hljs-property, .hljs-params, .hljs-symbol':
      `color: ${color.number}`,
    '.hljs-title, .hljs-section': `color: ${color.fn}`,
    '.hljs-title.class_, .hljs-type, .hljs-built_in': `color: ${color.type}`,
    '.hljs-tag, .hljs-name, .hljs-addition': `color: ${color.tag}`,
    '.hljs-emphasis': 'font-style: italic',
    '.hljs-strong': 'font-weight: bold',
  };
}

function typography(theme: ExportTheme): string {
  return `color: ${palettes[theme].ink}; font: 16px/1.75 system-ui, "PingFang SC", "Microsoft YaHei", sans-serif; overflow-wrap: anywhere`;
}

// Paste targets often discard stylesheets. Apply only the trusted declarations above.
export function inlineClipboardStyles(article: HTMLElement): void {
  article.style.cssText = typography('github-light');
  for (const [selector, style] of Object.entries(contentStyles('github-light'))) {
    for (const element of article.querySelectorAll<HTMLElement>(selector)) {
      element.style.cssText += ';' + style;
    }
  }
}

export function documentCss(theme: ExportTheme): string {
  const rules = Object.entries(contentStyles(theme)).map(([selector, style]) => `${selector} { ${style} }`);
  return `
body { margin: 0; background: ${palettes[theme].canvas}; ${typography(theme)} }
.tiptap { max-width: 50rem; margin: auto; padding: clamp(1rem, 5vw, 4rem); }
.tiptap > :first-child { margin-top: 0; }
h1, h2, h3, h4, h5, h6 { margin: 1.5rem 0 .75rem; line-height: 1.3; }
h3 { font-size: 1.25em; }
p, pre, blockquote, ul, ol, table { margin: 0 0 1rem; }
ol, ul { padding-left: 2em; }
li + li { margin-top: .25em; }
input { margin: 0; accent-color: ${palettes[theme].accent}; }
th, td { text-align: left; }
:not(pre) > code { padding: .2em .4em; border-radius: .3em; white-space: break-spaces; }
${rules.join('\n')}
@media print {
  body { background: white; font-size: 11pt; }
  .tiptap { padding: 0; max-width: none; }
  h1, h2, h3, h4, h5, h6 { break-after: avoid; }
  img, tr { break-inside: avoid; }
}
`;
}
