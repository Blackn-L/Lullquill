import type { Editor } from '@tiptap/core';
import { DOMSerializer, Fragment, type DOMOutputSpec, type Node as PMNode, type ResolvedPos } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { lowlight } from '../editor/extensions';
import { preparePreservedMarkdownExport } from '../editor/preserved-markdown';
import { fileNameFromPath, isExternalOpenableUrl } from '../lib/url';
import { documentCss, type ExportTheme } from './document-styles';
import { prepareNavigation, type TocMode } from './navigation';

// Match the editor's heading text before inline atoms (math, notes and
// missing image fallbacks) gain a textual representation in the DOM.
const headingLabels = new WeakMap<HTMLElement, string[]>();

type DocumentSnapshot = Pick<Editor, 'schema' | 'markdown' | 'state'>;

// A text slice retains its ancestors but drops earlier siblings along its left edge.
function numberSelectedLists(fragment: Fragment, $from: ResolvedPos, depth = 1): Fragment {
  const node = fragment.firstChild;
  if (!node || depth > $from.depth) return fragment;
  const content = numberSelectedLists(node.content, $from, depth + 1);
  const skipped = node.type.name === 'orderedList' ? $from.index(depth) : 0;
  const first = skipped
    ? node.type.create({ ...node.attrs, start: Number(node.attrs.start ?? 1) + skipped }, content, node.marks)
    : node.copy(content);
  return fragment.replaceChild(0, first);
}

function documentContent(editor: DocumentSnapshot, source: string | null, selectionOnly: boolean, cards: boolean): Fragment {
  if (source !== null) {
    if (!editor.markdown) throw new Error('无法解析 Markdown 源码');
    return editor.schema.nodeFromJSON(editor.markdown.parse(source)).content;
  }
  const { doc, selection } = editor.state;
  if (!selectionOnly || selection.empty) return doc.content;

  const { content } = selection.content();
  if (cards && selection instanceof TextSelection) return numberSelectedLists(content, selection.$from);
  // A rectangular cell selection can return just the selected rows.
  if (content.firstChild?.type.name === 'tableRow') {
    return Fragment.from(editor.schema.nodes.table.create(null, content));
  }
  return content;
}

function safeHref(value: string): string | null {
  const href = value.trim();
  if (/[\x00-\x1f\x7f\\]/.test(href)) return null;
  if (href.startsWith('#')) return href;
  if (!isExternalOpenableUrl(href) || /^mailto:\//i.test(href)) return null;
  try {
    const url = new URL(href);
    if (url.username || url.password || /(^|\.)localhost\.?$/i.test(url.hostname)) return null;
    return href;
  } catch {
    return null;
  }
}

type HighlightNode = ReturnType<typeof lowlight.highlight>['children'][number];

function highlightSpans(nodes: HighlightNode[]): (DOMOutputSpec | string)[] {
  const spans: (DOMOutputSpec | string)[] = [];
  for (const node of nodes) {
    if (node.type === 'text') {
      spans.push(node.value);
    } else if (node.type === 'element') {
      const classes = node.properties.className;
      spans.push(['span', { class: Array.isArray(classes) ? classes.join(' ') : '' }, ...highlightSpans(node.children)]);
    }
  }
  return spans;
}

function codeBlock(node: PMNode, highlight: boolean): DOMOutputSpec {
  const language = String(node.attrs.language ?? '').split(/\s/, 1)[0];
  const className = /^[\w.+-]+$/.test(language) ? `language-${language}` : null;
  const text = node.textContent;
  // Auto detection runs every grammar. Keep large pastes and diagrams as
  // plain source instead of expanding them into thousands of token spans.
  const known = language && lowlight.registered(language);
  const plain: DOMOutputSpec = ['pre', ['code', { class: className }, text]];
  if (!highlight || language === 'mermaid' || text.length > (known ? 64_000 : 8_000)) return plain;
  try {
    const tree = known ? lowlight.highlight(language, text) : lowlight.highlightAuto(text);
    return ['pre', ['code', { class: className }, ...highlightSpans(tree.children)]];
  } catch {
    return plain;
  }
}

function newArticle(): HTMLElement {
  const article = document.implementation.createHTMLDocument().createElement('article');
  article.className = 'tiptap';
  return article;
}

/** Keep this snapshot detached until image resolution and safeArticle have finished. */
export function captureDocument(
  editor: DocumentSnapshot, source: string | null, selectionOnly: boolean, target?: 'cards',
): HTMLElement {
  const content = documentContent(editor, source, selectionOnly, target === 'cards');
  const article = newArticle();
  const nodes = DOMSerializer.nodesFromSchema(editor.schema);
  const labels: string[] = [];
  const serializer = new DOMSerializer({
    ...nodes,
    heading: node => {
      labels.push(node.textContent.trim() || '无标题');
      return nodes.heading(node);
    },
    // Bypass the editor's asset protocol and keep the Markdown destination verbatim.
    image: ({ attrs }) => ['img', { src: attrs.src, alt: attrs.alt ?? '', title: attrs.title }],
    table: () => ['table', ['tbody', 0]],
    codeBlock: node => codeBlock(node, target !== 'cards'),
    preservedBlock: node => {
      // Only a standalone comment is a page break. Keep inline notes, code
      // fences and the other export formats on their normal paths.
      if (target === 'cards' && node.attrs.kind === 'comment' && /^<!--[ \t]*page[ \t]*-->$/i.test(node.attrs.raw.trim())) {
        return ['div', { 'data-card-break': '' }];
      }
      return nodes.preservedBlock(node);
    },
  }, {
    ...DOMSerializer.marksFromSchema(editor.schema),
    link: ({ attrs }) => {
      const href = safeHref(String(attrs.href ?? ''));
      return href ? ['a', { href, title: attrs.title, rel: 'noopener noreferrer' }, 0] : ['span', 0];
    },
  });
  serializer.serializeFragment(content, { document: article.ownerDocument }, article);
  headingLabels.set(article, labels);
  preparePreservedMarkdownExport(article);
  for (const input of article.querySelectorAll('input[type="checkbox"]')) {
    disableCheckbox(input);
  }
  return article;
}

function disableCheckbox(input: Element): void {
  input.setAttribute('disabled', '');
  input.setAttribute('aria-label', input.hasAttribute('checked') ? '已完成' : '未完成');
}

/** Keep the original image references available when the PDF checkbox changes. */
export function withoutImages(article: HTMLElement): HTMLElement {
  const copy = article.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('img').forEach(image => image.remove());
  const labels = headingLabels.get(article);
  if (labels) headingLabels.set(copy, labels);
  return copy;
}

/** Check the signature as well as the declared type without decoding the entire image. */
export function isRasterDataUrl(src: string): boolean {
  const header = /^data:image\/(png|jpeg|gif|webp|bmp);base64,/i.exec(src);
  if (!header) return false;
  const data = src.slice(header[0].length);
  if (data.length % 4 !== 0 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(data)) return false;
  const bytes = atob(data.slice(0, 24));
  switch (header[1].toLowerCase()) {
    case 'png': return bytes.startsWith('\x89PNG\r\n\x1a\n');
    case 'jpeg': return bytes.startsWith('\xff\xd8\xff');
    case 'gif': return bytes.startsWith('GIF87a') || bytes.startsWith('GIF89a');
    case 'webp': return bytes.startsWith('RIFF') && bytes.slice(8, 12) === 'WEBP';
    case 'bmp':
      // Match the supported DIB header sizes in assets.rs.
      return bytes.startsWith('BM') && bytes.slice(15, 18) === '\0\0\0'
        && [12, 40, 52, 56, 64, 108, 124].includes(bytes.charCodeAt(14));
    default: return false;
  }
}

const CONTENT_TAGS = new Set([
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'hr', 'br', 'strong', 'em', 's',
  'a', 'img', 'pre', 'code', 'span', 'ul', 'ol', 'li', 'div', 'label', 'input',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'sup', 'details', 'summary',
]);

function copyElement(source: HTMLElement, doc: Document): Node | null {
  const tag = source.localName;
  if (!CONTENT_TAGS.has(tag)) return null;
  const target = doc.createElement(tag);
  if (tag === 'div' && source.hasAttribute('data-card-break')) target.dataset.cardBreak = '';
  if (/^lq-fn(?:ref)?-\d+$/.test(source.id)) target.id = source.id;
  if (tag === 'details' && source.hasAttribute('open')) target.setAttribute('open', '');
  if ((tag === 'span' || tag === 'div') && (source.dataset.math === 'inline' || source.dataset.math === 'block')) {
    target.dataset.math = source.dataset.math;
    if (source.dataset.latex !== undefined) target.dataset.latex = source.dataset.latex;
  }
  if (tag === 'img') {
    const src = source.getAttribute('src') ?? '';
    const alt = source.getAttribute('alt') ?? '';
    if (!isRasterDataUrl(src)) return doc.createTextNode(alt || '［图片］');
    target.setAttribute('src', src);
    target.setAttribute('alt', alt);
  } else if (tag === 'a') {
    const href = safeHref(source.getAttribute('href') ?? '');
    if (!href) return doc.createElement('span');
    target.setAttribute('href', href);
    target.setAttribute('rel', 'noopener noreferrer');
  } else if (tag === 'ol') {
    const start = source.getAttribute('start') ?? '';
    if (/^-?\d+$/.test(start)) target.setAttribute('start', start);
  } else if (tag === 'ul' && source.dataset.type === 'taskList') {
    target.dataset.type = 'taskList';
  } else if (tag === 'li' && source.dataset.type === 'taskItem') {
    target.dataset.type = 'taskItem';
    target.dataset.checked = String(source.dataset.checked === 'true');
  } else if (tag === 'input') {
    if (source.getAttribute('type') !== 'checkbox') return null;
    target.setAttribute('type', 'checkbox');
    if (source.hasAttribute('checked')) target.setAttribute('checked', '');
    disableCheckbox(target);
  } else if (tag === 'td' || tag === 'th') {
    for (const name of ['rowspan', 'colspan']) {
      const value = source.getAttribute(name) ?? '';
      if (/^[1-9]\d{0,2}$/.test(value)) target.setAttribute(name, value);
    }
    const align = source.style.textAlign;
    if (/^(left|center|right)$/.test(align)) target.style.textAlign = align;
  } else if (tag === 'code' || tag === 'span') {
    for (const name of source.classList) {
      if (/^(hljs-[\w-]+|language-[\w.+-]+|class_|function_)$/.test(name)) target.classList.add(name);
    }
  }
  if ((tag === 'img' || tag === 'a') && source.title) target.title = source.title;
  return target;
}

function copyContent(source: HTMLElement, target: HTMLElement): void {
  for (const child of source.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      target.append(child.nodeValue ?? '');
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      const element = child as HTMLElement;
      if (element.hasAttribute('data-toc')) {
        const marker = target.ownerDocument.createElement('div');
        marker.dataset.toc = '';
        marker.textContent = '[TOC]';
        target.append(marker);
        continue;
      }
      const copy = copyElement(element, target.ownerDocument);
      if (!copy) continue;
      if (copy.nodeType === Node.ELEMENT_NODE) copyContent(element, copy as HTMLElement);
      target.append(copy);
    }
  }
}

/** Rebuild after asynchronous image substitution, before printing, saving or copying. */
export function safeArticle(article: HTMLElement): HTMLElement {
  const clean = newArticle();
  copyContent(article, clean);
  // TipTap serializes the whole table as one tbody. Print engines repeat
  // only a real header group. Never split a cell that spans into the body.
  for (const table of clean.querySelectorAll('table')) {
    const row = table.querySelector(':scope > tbody > tr:first-child');
    if (!row || !row.children.length || table.querySelector(':scope > thead')) continue;
    if (Array.from(row.children).every(cell => cell.localName === 'th' && (cell.getAttribute('rowspan') ?? '1') === '1')) {
      const head = clean.ownerDocument.createElement('thead');
      table.prepend(head);
      head.append(row);
    }
  }
  return clean;
}

function serializeHtml(clean: HTMLElement, title: string, theme: ExportTheme): string {
  const doc = clean.ownerDocument;
  doc.documentElement.lang = 'zh-CN';
  doc.documentElement.dataset.theme = theme;
  doc.head.innerHTML = `<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<meta http-equiv="x-dns-prefetch-control" content="off">
<meta name="viewport" content="width=device-width, initial-scale=1">`;
  const heading = doc.createElement('title');
  heading.textContent = /^(?:[a-z]:[\\/]|[\\/])/i.test(title) ? fileNameFromPath(title) : title;
  const style = doc.createElement('style');
  style.textContent = documentCss(theme);
  doc.head.append(heading, style);
  doc.body.append(clean);
  return '<!doctype html>\n' + doc.documentElement.outerHTML;
}

function prepareStructure(article: HTMLElement, toc: TocMode): HTMLElement {
  const clean = safeArticle(article);
  prepareNavigation(clean, toc, headingLabels.get(article));
  return clean;
}

export async function prepareOutput(article: HTMLElement, toc: TocMode): Promise<HTMLElement> {
  const clean = prepareStructure(article, toc);
  if (clean.querySelector('[data-math][data-latex], pre code.language-mermaid')) {
    const { prepareTechnicalOutput } = await import('./technical');
    await prepareTechnicalOutput(clean);
  }
  return clean;
}

export function exportHtml(article: HTMLElement, title: string, theme: ExportTheme): string {
  return serializeHtml(prepareStructure(article, 'html'), title, theme);
}

export async function exportHtmlAsync(article: HTMLElement, title: string, theme: ExportTheme): Promise<string> {
  return serializeHtml(await prepareOutput(article, 'html'), title, theme);
}
