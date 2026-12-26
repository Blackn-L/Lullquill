import type { Editor } from '@tiptap/core';
import { DOMSerializer, Fragment, type DOMOutputSpec, type Node as PMNode } from '@tiptap/pm/model';
import { lowlight } from '../editor/extensions';
import { fileNameFromPath, isExternalOpenableUrl } from '../lib/url';
import { documentCss } from './document-styles';

function documentContent(editor: Editor, source: string | null, selectionOnly: boolean): Fragment {
  if (source !== null) {
    if (!editor.markdown) throw new Error('无法解析 Markdown 源码');
    return editor.schema.nodeFromJSON(editor.markdown.parse(source)).content;
  }
  const { doc, selection } = editor.state;
  if (!selectionOnly || selection.empty) return doc.content;

  const { content } = selection.content();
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

function codeBlock(node: PMNode): DOMOutputSpec {
  const language = String(node.attrs.language ?? '').split(/\s/, 1)[0];
  const className = /^[\w.+-]+$/.test(language) ? `language-${language}` : null;
  const text = node.textContent;
  try {
    const tree = language && lowlight.registered(language)
      ? lowlight.highlight(language, text)
      : lowlight.highlightAuto(text);
    return ['pre', ['code', { class: className }, ...highlightSpans(tree.children)]];
  } catch {
    return ['pre', ['code', text]];
  }
}

function newArticle(): HTMLElement {
  const article = document.implementation.createHTMLDocument().createElement('article');
  article.className = 'tiptap';
  return article;
}

/** Keep this snapshot detached until image resolution and safeArticle have finished. */
export function captureDocument(editor: Editor, source: string | null, selectionOnly: boolean): HTMLElement {
  const content = documentContent(editor, source, selectionOnly);
  const article = newArticle();
  const serializer = new DOMSerializer({
    ...DOMSerializer.nodesFromSchema(editor.schema),
    // Bypass the editor's asset protocol and keep the Markdown destination verbatim.
    image: ({ attrs }) => ['img', { src: attrs.src, alt: attrs.alt ?? '', title: attrs.title }],
    table: () => ['table', ['tbody', 0]],
    codeBlock,
  }, {
    ...DOMSerializer.marksFromSchema(editor.schema),
    link: ({ attrs }) => {
      const href = safeHref(String(attrs.href ?? ''));
      return href ? ['a', { href, title: attrs.title, rel: 'noopener noreferrer' }, 0] : ['span', 0];
    },
  });
  serializer.serializeFragment(content, { document: article.ownerDocument }, article);
  for (const input of article.querySelectorAll('input[type="checkbox"]')) {
    disableCheckbox(input);
  }
  return article;
}

function disableCheckbox(input: Element): void {
  input.setAttribute('disabled', '');
  input.setAttribute('aria-label', input.hasAttribute('checked') ? '已完成' : '未完成');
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
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
]);

function copyElement(source: HTMLElement, doc: Document): Node | null {
  const tag = source.localName;
  if (!CONTENT_TAGS.has(tag)) return null;
  const target = doc.createElement(tag);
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
  return clean;
}

export function exportHtml(article: HTMLElement, title: string, theme: 'github-light' | 'paper'): string {
  const clean = safeArticle(article);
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
