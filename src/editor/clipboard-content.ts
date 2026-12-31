import { parseClipboardHtml, pruneClipboardHtml } from './clipboard-html';
import { parseClipboardTsv } from './tsv';
import { collectClipboardImageFiles, fileNameOfPath } from '../images/image-assets';

/**
 * How a paste gesture should be handled.
 *
 * - `default`: no image files share the gesture; the editor's existing paste
 *   pipeline owns it (Markdown smart paste, rich HTML paste, native textarea).
 * - `plain-text`: image files (typically an Office picture preview) accompany
 *   editable text; insert the text literally instead of importing the preview.
 * - `tabular-text`: rectangular TSV (for example Excel) accompanies an image
 *   preview; reuse the table paste pipeline.
 * - `rich-html`: genuine web rich text accompanies image files; keep the rich
 *   HTML structure and do not import the preview a second time.
 * - `image`: the gesture is an image (screenshot, bitmap or copied image file).
 */
export type ClipboardContentKind =
  | 'default'
  | 'plain-text'
  | 'tabular-text'
  | 'rich-html'
  | 'image';

/** Kinds whose text is inserted by the host instead of the image importer. */
export type ClipboardTextKind = 'plain-text' | 'tabular-text';

export interface ClassifiedClipboardContent {
  kind: ClipboardContentKind;
  /**
   * Plain text with standalone image metadata lines removed on text insertion.
   * Quoted table data and the original line separators are preserved.
   */
  text: string;
  /** Image file candidates collected from this same paste gesture. */
  images: File[];
}

/* -------------------------------------------------------------------------- */
/* Clipboard reading                                                          */
/* -------------------------------------------------------------------------- */

function readClipboardString(clipboard: DataTransfer, type: string): string {
  try {
    const getData = (clipboard as unknown as { getData?: unknown }).getData;
    if (typeof getData !== 'function') {
      return '';
    }
    const value = (getData as (this: DataTransfer, format: string) => unknown).call(clipboard, type);
    return typeof value === 'string' ? value : '';
  } catch {
    return '';
  }
}

/**
 * Classify one paste gesture from the clipboard data the browser already
 * handed to the event. Classification is synchronous and never asks for
 * asynchronous clipboard permissions and never looks at whether the document
 * is saved. Saving state only matters after the kind is `image`.
 */
export function classifyClipboardContent(
  clipboard: DataTransfer | null | undefined,
  mode: 'wysiwyg' | 'source' = 'wysiwyg',
): ClassifiedClipboardContent {
  if (!clipboard) {
    return { kind: 'default', text: '', images: [] };
  }
  const rawText = readClipboardString(clipboard, 'text/plain');
  const rawHtml = readClipboardString(clipboard, 'text/html');
  const rawUriList = readClipboardString(clipboard, 'text/uri-list');
  const images = collectClipboardImageFiles(clipboard);
  if (images.length === 0) {
    // Without image candidates nothing is intercepted: pure text keeps the
    // existing Markdown smart paste, HTML keeps the existing rich paste.
    return { kind: 'default', text: rawText, images };
  }

  const html = analyzeHtml(rawHtml);
  const references = createReferenceContext(images, rawUriList, html.metadata);
  // Never filter physical lines inside a quoted cell or remove a whole column.
  const tabular = looksLikeRectangularTsv(rawText);
  const text = tabular ? rawText : withoutImageMetadata(rawText, references, html.visibleText);
  if (!hasVisibleContent(text)) {
    // Only text/plain can supply body text. Whitespace, placeholders or
    // metadata-only flavours never recover text from HTML: with image files
    // sharing the gesture this stays an image paste, as before.
    return { kind: 'image', text: rawText, images };
  }
  // Valid text shared with a non-Office HTML flavour that actually has visible
  // body text keeps its rich structure; Office HTML or HTML without pasteable
  // text uses the plain/table text pipeline. Source mode always uses text.
  if (html.visibleText && !html.office && mode === 'wysiwyg') {
    return { kind: 'rich-html', text, images };
  }
  if (tabular) {
    return { kind: 'tabular-text', text: rawText, images };
  }
  return { kind: 'plain-text', text, images };
}

/* -------------------------------------------------------------------------- */
/* Effective text: invisible characters and image metadata                    */
/* -------------------------------------------------------------------------- */

/**
 * Characters that never make copy "body text": control/format characters,
 * zero-width joiners/spaces, bidirectional controls, BOM, variation selectors
 * and the object replacement character Office uses as a picture placeholder.
 * Ordinary whitespace is handled separately by trimming/splitting.
 */
const INVISIBLE_CHARS =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u034f\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufe00-\ufe0f\ufeff\ufffc]/g;

/** Common image extensions that can appear in metadata paths or URLs. */
const IMAGE_REFERENCE_EXTENSIONS = new Set([
  'png', 'apng', 'jpg', 'jpeg', 'jpe', 'jfif', 'pjpeg', 'pjp', 'gif', 'webp',
  'bmp', 'dib', 'tif', 'tiff', 'svg', 'svgz', 'ico', 'cur', 'heic', 'heif',
  'avif', 'jxl', 'emf', 'wmf', 'emz', 'wmz', 'tga', 'psd', 'psb', 'xcf', 'raw', 'dng',
  'cr2', 'cr3', 'crw', 'nef', 'nrw', 'arw', 'srf', 'sr2', 'orf', 'raf', 'rw2',
  'pef', 'rwl', 'exr', 'hdr', 'jxr', 'jp2', 'jpf', 'jpx', 'icns', 'eps',
]);

function hasVisibleContent(value: string): boolean {
  return value.replace(INVISIBLE_CHARS, '').trim().length > 0;
}

function safeDecodeUriComponent(value: string): string {
  if (!value.includes('%')) {
    return value;
  }
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function addVariants(target: Set<string>, value: string): void {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed) {
    return;
  }
  const add = (candidate: string): void => {
    const normalized = candidate.trim().normalize('NFC').toLowerCase();
    if (normalized) {
      target.add(normalized);
    }
  };
  add(trimmed);
  const decoded = safeDecodeUriComponent(trimmed);
  if (decoded !== trimmed) {
    add(decoded);
  }
}

interface ReferenceContext {
  /** Names of the image files carried by the clipboard. */
  files: Set<string>;
  /** HTML image sources and image-only alt/title text. */
  sources: Set<string>;
  /** References from text/uri-list. */
  metadata: Set<string>;
}

function createReferenceContext(
  images: readonly File[],
  uriList: string,
  htmlMetadata: readonly string[],
): ReferenceContext {
  const files = new Set<string>();
  for (const image of images) {
    const name = typeof image.name === 'string' ? image.name : '';
    addVariants(files, name);
    addVariants(files, fileNameOfPath(name));
  }
  const sources = new Set<string>();
  for (const value of htmlMetadata) {
    addVariants(sources, value);
  }
  const metadata = new Set<string>();
  for (const rawLine of uriList.split(/\r\n|\r|\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    addVariants(metadata, line);
  }
  return { files, sources, metadata };
}

function matchesReference(candidate: string, references: ReadonlySet<string>): boolean {
  if (references.size === 0) {
    return false;
  }
  const addLower = (value: string): string => value.trim().normalize('NFC').toLowerCase();
  if (references.has(addLower(candidate))) {
    return true;
  }
  const decoded = safeDecodeUriComponent(candidate);
  return decoded !== candidate && references.has(addLower(decoded));
}

const WRAPPING_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['"', '"'], ["'", "'"], ['`', '`'], ['“', '”'], ['‘', '’'],
  ['<', '>'], ['(', ')'], ['[', ']'], ['「', '」'], ['《', '》'],
];

function stripWrapping(value: string): string {
  let current = value.trim();
  let changed = true;
  while (changed && current.length >= 2) {
    changed = false;
    for (const [open, close] of WRAPPING_PAIRS) {
      if (current.startsWith(open) && current.endsWith(close)) {
        current = current.slice(open.length, current.length - close.length).trim();
        changed = true;
        break;
      }
    }
  }
  return current;
}

function endsWithImageExtension(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) {
    return false;
  }
  const segment = trimmed.split(/[\\/]/).pop() ?? '';
  if (!segment || segment === '.' || segment === '..') {
    return false;
  }
  const dot = segment.lastIndexOf('.');
  if (dot <= 0 || dot === segment.length - 1) {
    return false;
  }
  return IMAGE_REFERENCE_EXTENSIONS.has(segment.slice(dot + 1).toLowerCase());
}

function looksLikeUrl(value: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(value)
    || /^(?:data|blob):/i.test(value);
}

function looksLikeFilesystemPath(value: string): boolean {
  if (/^[a-z]:[\\/]/i.test(value)) {
    return true;
  }
  if (value.startsWith('\\\\') || value.startsWith('//')) {
    return true;
  }
  if (value.startsWith('/') || value.startsWith('~/') || value.startsWith('~\\')) {
    return true;
  }
  if (/^\.\.?[\\/]/.test(value)) {
    return true;
  }
  if (value.includes('\\')) {
    return true;
  }
  // A standalone relative path can contain spaces on either side of a slash.
  // Do not classify prose containing a URL or an inline illustration as a path.
  return value.includes('/') && !/[:<>|?*"\t]|\s\/|\/\s/u.test(value);
}

/**
 * True when a standalone token is image metadata rather than body text: the
 * clipboard's own image file name, a filesystem path to an image, an image URL
 * (including the same URL advertised by the HTML flavour), a data:image URI or
 * alt/title of an image-only HTML fragment.
 */
function isImageReference(raw: string, references: ReferenceContext): boolean {
  const candidate = stripWrapping(raw);
  if (!candidate) {
    return false;
  }
  if (
    matchesReference(candidate, references.files)
    || matchesReference(candidate, references.sources)
    || matchesReference(candidate, references.metadata)
  ) {
    return true;
  }
  if (/^data:image\//i.test(candidate)) {
    return true;
  }
  if (looksLikeUrl(candidate)) {
    if (/\s/u.test(candidate)) return false;
    // Extensionless image endpoints need evidence beyond a bare hyperlink.
    if (/^https?:\/\/(?:images?|img|photos?|thumbnails?)\.[^/]+\//i.test(candidate)
        || /^https?:\/\/[^/]+\/(?:[^/?#]+\/)*(?:images?|img|photos?|thumbnails?|pictures?|media|thumbs?)(?:[/?#]|$)/i.test(candidate)
        || /^https?:\/\/cdn\.[^/]+\/(?:render|assets|preview)\//i.test(candidate)
        || /[?&](?:format|fm)=(?:png|webp|jpe?g|gif|avif)(?:&|$)/i.test(candidate)) return true;
    const withoutQuery = candidate.split(/[?#]/, 1)[0] ?? candidate;
    return endsWithImageExtension(safeDecodeUriComponent(withoutQuery));
  }
  const decoded = safeDecodeUriComponent(candidate);
  if (looksLikeFilesystemPath(candidate)) {
    return endsWithImageExtension(decoded);
  }
  // A bare file name such as `image.png` (or `photo (1).PNG` when it is the
  // actual clipboard file) is metadata too. A real screenshot may also be
  // called `image.png`; that only matters because there is no body text.
  if (!/\s/u.test(decoded) && endsWithImageExtension(decoded)) {
    return true;
  }
  return false;
}

function withoutImageMetadata(raw: string, references: ReferenceContext, visibleText: string): string {
  const lines = raw.split(/(\r\n|[\r\n\u2028\u2029])/);
  const kept: string[] = [];
  let separator = '';
  for (let i = 0; i < lines.length; i += 2) {
    const line = lines[i];
    const trimmed = line.replace(INVISIBLE_CHARS, '').trim();
    if (!trimmed && line.includes('\ufffc')) continue;
    // A slide can itself describe a file or display an image URL. Visible
    // body text is stronger evidence than the shape of a metadata line.
    if (trimmed && (isImageReference(trimmed, references)
        || trimmed.split(/\s+/u).every(token => isImageReference(token, references)))
        && !visibleText.includes(trimmed)) continue;
    kept.push(separator, line);
    separator = lines[i + 1] ?? '';
  }
  return kept.join('');
}

export function looksLikeRectangularTsv(text: string): boolean {
  return typeof text === 'string' && parseClipboardTsv(text) !== null;
}

/* -------------------------------------------------------------------------- */
/* HTML flavour                                                               */
/* -------------------------------------------------------------------------- */

function decodeBasicHtmlEntities(value: string): string {
  const named: Record<string, string> = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0',
  };
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X'
        ? Number.parseInt(body.slice(2), 16)
        : Number.parseInt(body.slice(1), 10);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return match;
        }
      }
      return match;
    }
    return named[body.toLowerCase()] ?? match;
  });
}

function readHtmlAttribute(tag: string, name: string): string {
  const pattern = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>]+))`, 'i');
  const match = pattern.exec(tag);
  return match ? (match[1] ?? match[2] ?? match[3] ?? '') : '';
}

const IMAGE_METADATA_TAGS = ['img', 'v:imagedata', 'image'] as const;
const IMAGE_SOURCE_ATTRIBUTES = ['src', 'data-src', 'data-original'] as const;
const IMAGE_DESCRIPTIVE_ATTRIBUTES = ['alt', 'title', 'o:title'] as const;

/** True when the anchor subtree contains non-whitespace text besides images. */
function anchorHasText(anchor: Element): boolean {
  const visit = (node: Node): boolean => {
    if (node.nodeType === 3) {
      return hasVisibleContent(node.nodeValue ?? '');
    }
    if (node.nodeType !== 1) {
      return false;
    }
    const tag = ((node as Element).tagName || '').toLowerCase();
    if (tag === 'img' || tag === 'v:imagedata' || tag === 'image'
      || tag === 'script' || tag === 'style' || tag === 'template' || tag === 'noscript') {
      return false;
    }
    const children = node.childNodes;
    for (let index = 0; index < children.length; index += 1) {
      const child = children[index];
      if (child && visit(child)) {
        return true;
      }
    }
    return false;
  };
  const children = anchor.childNodes;
  for (let index = 0; index < children.length; index += 1) {
    const child = children[index];
    if (child && visit(child)) {
      return true;
    }
  }
  return false;
}

function collectImageMetadata(
  doc: Document | null,
  source: string,
  includeDescriptiveMetadata: boolean,
): string[] {
  const values = new Set<string>();
  const push = (value: string | null | undefined): void => {
    const trimmed = typeof value === 'string' ? value.trim() : '';
    if (trimmed) {
      values.add(trimmed);
    }
  };
  if (doc) {
    for (const tagName of IMAGE_METADATA_TAGS) {
      let elements: HTMLCollectionOf<Element> | null = null;
      try {
        elements = doc.getElementsByTagName(tagName);
      } catch {
        elements = null;
      }
      if (!elements) {
        continue;
      }
      for (let index = 0; index < elements.length; index += 1) {
        const element = elements[index];
        if (!element) {
          continue;
        }
        push(element.getAttribute('src'));
        push(element.getAttribute('data-src'));
        push(element.getAttribute('data-original'));
        if (includeDescriptiveMetadata) {
          push(element.getAttribute('alt'));
          push(element.getAttribute('title'));
          push(element.getAttribute('o:title'));
        }
      }
    }
    // Only a picture-only anchor (no non-whitespace text of its own) that
    // actually wraps an image contributes its href as source metadata.
    for (const anchor of Array.from(doc.getElementsByTagName('a'))) {
      let wrapsImage = false;
      for (const tagName of IMAGE_METADATA_TAGS) {
        try {
          if (anchor.getElementsByTagName(tagName).length > 0) {
            wrapsImage = true;
            break;
          }
        } catch {
          // Keep checking the remaining image tag names.
        }
      }
      if (wrapsImage && !anchorHasText(anchor)) {
        push(anchor.getAttribute('href'));
      }
    }
  }
  // Raw scan covers environments without DOMParser and Office/VML tags that
  // an HTML parser may relocate outside the body. Descriptive text metadata is
  // only collected when the fragment has no visible body text.
  const tagPattern = /<(?:img|v:imagedata|image)\b[^>]*>/gi;
  for (const match of source.matchAll(tagPattern)) {
    const tag = match[0];
    for (const attribute of IMAGE_SOURCE_ATTRIBUTES) {
      const raw = readHtmlAttribute(tag, attribute);
      if (raw) {
        push(decodeBasicHtmlEntities(raw));
      }
    }
    if (includeDescriptiveMetadata) {
      for (const attribute of IMAGE_DESCRIPTIVE_ATTRIBUTES) {
        const raw = readHtmlAttribute(tag, attribute);
        if (raw) {
          push(decodeBasicHtmlEntities(raw));
        }
      }
    }
  }
  return [...values];
}

const OFFICE_NAMESPACE_RE = /urn:schemas-microsoft-com:office:/i;
/** Office CSS property inside a real `style` attribute or `<style>` sheet. */
const OFFICE_MSO_PROPERTY_RE = /\bmso-[a-z0-9][a-z0-9-]*\s*:/i;
/** VML / WordprocessingML / SpreadsheetML / PowerPoint / Office Math elements. */
const OFFICE_PREFIXED_ELEMENT_RE =
  /^(?:o:p|[wxmp]:[a-z][\w-]*|v:(?:shape|shapetype|imagedata|rect|roundrect|group|line|oval|path|textbox))$/i;
/** Namespaced attributes such as `o:title` on Office/VML markup. */
const OFFICE_PREFIXED_ATTRIBUTE_RE = /^(?:o|w|x|v|p|m):[a-z][\w-]*$/i;
const OFFICE_PROG_ID_RE = /\b(?:word\.document|excel\.sheet|powerpoint\.(?:slide|show|presentation))\b/i;

function isOfficeClassValue(value: string): boolean {
  return /(?:^|\s)Mso[A-Z][A-Za-z0-9]*(?=\s|$)/.test(value)
    || /(?:^|\s)msonormal(?=\s|$)/i.test(value)
    || /\bWordSection\d+\b/i.test(value);
}

function isOfficeMeta(name: string, content: string): boolean {
  const normalizedName = name.trim().toLowerCase();
  const normalizedContent = content.trim().toLowerCase();
  if (!normalizedContent) {
    return false;
  }
  if (normalizedName !== 'progid' && normalizedName !== 'generator'
    && normalizedName !== 'originator' && normalizedName !== 'application') {
    return false;
  }
  return /^(?:microsoft|wps(?: office)?\b|kingsoft\b)/.test(normalizedContent)
    || /(?:^|\s)(?:ms\s+)?office\b/.test(normalizedContent)
    || OFFICE_PROG_ID_RE.test(normalizedContent);
}

/**
 * Comments are real markup (not visible copy), so Office markers inside them
 * count: downlevel conditional directives (`[if gte mso 9]>...`), namespace
 * declarations or Office identifiers embedded in a generator comment.
 */
function isOfficeComment(comment: string): boolean {
  return /\[\s*if[^\]]*\bmso\b/i.test(comment)
    || OFFICE_NAMESPACE_RE.test(comment)
    || OFFICE_MSO_PROPERTY_RE.test(comment)
    || OFFICE_PROG_ID_RE.test(comment);
}

function isOfficeElement(element: Element): boolean {
  const tag = (element.tagName || '').toLowerCase();
  if (OFFICE_PREFIXED_ELEMENT_RE.test(tag)) {
    return true;
  }
  const attributes = element.attributes;
  if (attributes && typeof attributes.length === 'number') {
    for (let index = 0; index < attributes.length; index += 1) {
      const attribute = attributes[index];
      if (!attribute) {
        continue;
      }
      const name = (attribute.name || '').toLowerCase();
      const value = attribute.value ?? '';
      if ((name === 'xmlns' || name.startsWith('xmlns:')) && OFFICE_NAMESPACE_RE.test(value)) {
        return true;
      }
      if (name === 'class' && isOfficeClassValue(value)) {
        return true;
      }
      if (name === 'style' && OFFICE_MSO_PROPERTY_RE.test(value)) {
        return true;
      }
      if (OFFICE_PREFIXED_ATTRIBUTE_RE.test(name)) {
        return true;
      }
    }
  }
  if (tag === 'meta') {
    const name = typeof element.getAttribute === 'function' ? element.getAttribute('name') ?? '' : '';
    const content = typeof element.getAttribute === 'function' ? element.getAttribute('content') ?? '' : '';
    return isOfficeMeta(name, content);
  }
  if (tag === 'style') {
    const cssText = element.textContent ?? '';
    return OFFICE_MSO_PROPERTY_RE.test(cssText);
  }
  return false;
}

/**
 * Office evidence is collected from the parsed tree only: element and
 * attribute names/namespaces, `class`/`style` attributes, `<meta>` tags,
 * `<style>` stylesheet text, VML/WordprocessingML elements and comments.
 * Visible text nodes and ordinary `<script>` text are never inspected, so a
 * web page that merely writes `mso-*`, a namespace URN or `Word.Document` in
 * its prose stays ordinary rich HTML.
 */
function detectOfficeInDocument(doc: Document): boolean {
  const visit = (node: Node): boolean => {
    if (node.nodeType === 8) {
      return isOfficeComment(node.nodeValue ?? '');
    }
    if (node.nodeType === 9 || node.nodeType === 11) {
      const children = node.childNodes;
      for (let index = 0; index < children.length; index += 1) {
        const child = children[index];
        if (child && visit(child)) {
          return true;
        }
      }
      return false;
    }
    if (node.nodeType !== 1) {
      return false;
    }
    const element = node as Element;
    if (isOfficeElement(element)) {
      return true;
    }
    // Only element and comment children are visited; text children of body
    // elements, <script>, <style>, etc. never reach the marker checks above.
    const children = element.childNodes;
    for (let index = 0; index < children.length; index += 1) {
      const child = children[index];
      if (child && visit(child)) {
        return true;
      }
    }
    return false;
  };
  return visit(doc);
}

const HTML_RAW_TEXT_TAGS = new Set(['style', 'script', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes']);

/**
 * In a non-browser host with neither DOMParser nor document, use the tag
 * scanner to distinguish visible copy, Office markup and picture-only links.
 */
function analyzeHtmlWithoutDocument(source: string): HtmlFacts {
  let office = false;
  const body: string[] = [];
  const links: string[] = [];
  const stack: { tag: string; hidden: boolean; href?: string; hasImage?: boolean; hasText?: boolean }[] = [];
  let index = 0;
  while (index < source.length) {
    const open = source.indexOf('<', index);
    const text = decodeBasicHtmlEntities(source.slice(index, open < 0 ? source.length : open));
    if (!stack.at(-1)?.hidden && hasVisibleContent(text)) {
      body.push(text);
      for (const ancestor of stack) ancestor.hasText = true;
    }
    if (open < 0) {
      break;
    }
    if (source.startsWith('<!--', open)) {
      const close = source.indexOf('-->', open + 4);
      const comment = source.slice(open + 4, close < 0 ? source.length : close);
      if (isOfficeComment(comment)) {
        office = true;
      }
      index = close < 0 ? source.length : close + 3;
      continue;
    }
    if (source.startsWith('<![CDATA[', open)) {
      const close = source.indexOf(']]>', open + 9);
      index = close < 0 ? source.length : close + 3;
      continue;
    }
    if (source.startsWith('<!', open) || source.startsWith('<?', open)) {
      const close = source.indexOf('>', open + 2);
      index = close < 0 ? source.length : close + 1;
      continue;
    }
    let cursor = open + 1;
    let quote = '';
    while (cursor < source.length) {
      const char = source.charAt(cursor);
      if (quote) {
        if (char === quote) {
          quote = '';
        }
      } else if (char === '"' || char === "'") {
        quote = char;
      } else if (char === '>') {
        break;
      }
      cursor += 1;
    }
    const tagText = source.slice(open + 1, cursor);
    index = cursor + 1;
    const trimmedTag = tagText.replace(/^\s+/, '');
    const closing = trimmedTag.startsWith('/');
    const nameSource = closing ? trimmedTag.slice(1).replace(/^\s+/, '') : trimmedTag;
    const nameMatch = /^([a-zA-Z][\w:.-]*)/.exec(nameSource);
    if (!nameMatch) {
      continue;
    }
    const tagName = nameMatch[1].toLowerCase();
    if (!closing && HTML_RAW_TEXT_TAGS.has(tagName)) {
      const closeMatch = new RegExp(`</\\s*${tagName}\\b`, 'i').exec(source.slice(index));
      const contentEnd = closeMatch ? index + closeMatch.index : source.length;
      if (tagName === 'style' && OFFICE_MSO_PROPERTY_RE.test(source.slice(index, contentEnd))) {
        office = true;
      }
      if (!closeMatch) {
        index = source.length;
        continue;
      }
      const closeEnd = source.indexOf('>', contentEnd);
      index = closeEnd < 0 ? source.length : closeEnd + 1;
      continue;
    }
    if (closing) {
      const current = stack.at(-1);
      if (current?.tag === tagName) {
        stack.pop();
        if (current.href && current.hasImage && !current.hasText) links.push(current.href);
      }
      continue;
    }
    if (OFFICE_PREFIXED_ELEMENT_RE.test(tagName)) {
      office = true;
    }
    const attributesText = nameSource.slice(nameMatch[0].length);
    const attributes = new Map<string, string>();
    const attributePattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+)))?/g;
    let attributeMatch: RegExpExecArray | null;
    while ((attributeMatch = attributePattern.exec(attributesText)) !== null) {
      const name = (attributeMatch[1] ?? '').toLowerCase();
      const rawValue = attributeMatch[2] ?? attributeMatch[3] ?? attributeMatch[4] ?? '';
      // Unlike a DOM parser, raw tag scanning sees character references
      // verbatim; decode attribute values before comparing Office markers.
      attributes.set(name, decodeBasicHtmlEntities(rawValue));
    }
    if (/^(?:img|v:imagedata|image)$/.test(tagName)) {
      for (const ancestor of stack) ancestor.hasImage = true;
    } else if (!/^(?:area|base|br|col|embed|hr|input|link|meta|param|source|track|wbr)$/.test(tagName)
        && !trimmedTag.endsWith('/')) {
      const hidden = !!stack.at(-1)?.hidden || attributes.has('hidden')
        || /(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse)|mso-hide\s*:\s*all)/i.test(attributes.get('style') ?? '')
        || /^(?:template|noscript|xml|head|object)$/.test(tagName);
      stack.push({ tag: tagName, hidden, href: tagName === 'a' ? attributes.get('href') : undefined });
    }
    for (const [name, value] of attributes) {
      if ((name === 'xmlns' || name.startsWith('xmlns:')) && OFFICE_NAMESPACE_RE.test(value)) {
        office = true;
      }
      if (name === 'class' && isOfficeClassValue(value)) {
        office = true;
      }
      if (name === 'style' && OFFICE_MSO_PROPERTY_RE.test(value)) {
        office = true;
      }
      if (OFFICE_PREFIXED_ATTRIBUTE_RE.test(name)) {
        office = true;
      }
    }
    if (tagName === 'meta' && isOfficeMeta(attributes.get('name') ?? '', attributes.get('content') ?? '')) {
      office = true;
    }
  }
  return {
    visibleText: body.join(''), office,
    metadata: links.concat(collectImageMetadata(null, source, !body.length)),
  };
}

interface HtmlFacts {
  /** Visible body text, or an empty string for whitespace and placeholders. */
  visibleText: string;
  /** Microsoft Word / PowerPoint / Excel HTML markers. */
  office: boolean;
  /** Image URLs and, when there is no visible body text, descriptive metadata. */
  metadata: string[];
}

function analyzeHtml(html: string): HtmlFacts {
  const source = typeof html === 'string' ? html : '';
  if (!source.trim()) {
    return { visibleText: '', office: false, metadata: [] };
  }
  const doc = parseClipboardHtml(source);
  if (!doc) return analyzeHtmlWithoutDocument(source);
  const office = detectOfficeInDocument(doc)
    || (typeof DOMParser !== 'function' && /<html\b[^>]*xmlns[^>]*urn:schemas-microsoft-com:office:/i.test(source));
  pruneClipboardHtml(doc);
  const body = doc.body.textContent ?? '';
  const visibleText = hasVisibleContent(body) ? body : '';
  return {
    visibleText, office,
    metadata: collectImageMetadata(doc, source, !visibleText),
  };
}
