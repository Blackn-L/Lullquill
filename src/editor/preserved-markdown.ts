import { decodeHtmlEntities, Extension, Node, type JSONContent, type MarkdownToken } from '@tiptap/core';
import { MarkdownManager } from '@tiptap/markdown';
import type { DOMOutputSpec, Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, Plugin } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { HTML_BREAK_RE, normalizeMarkdown, preservedBlockAt } from '../lib/markdown';
import { formatMarkdownDestination, isSafeEditorHref, normalizeImageSrc } from '../lib/url';
import { AngleText, prepareInlineMarkdown, htmlBlockAt, inlineHtmlToken, matchingOpener } from './markdown-html';
import { hasSurplusCells, MarkdownTable } from './markdown-table';
import { createMathExtensions } from './math';
import '../styles/preserved-markdown.css';

export function renderLinkedImage(node: JSONContent, image: string): string {
  const link = node.marks?.find(mark => mark.type === 'link');
  if (!link) return image;
  const href = formatMarkdownDestination(String(link.attrs?.href ?? ''));
  const rawTitle = String(link.attrs?.title ?? '');
  const title = rawTitle ? ` "${rawTitle.replace(/["\\]/g, '\\$&')}"` : '';
  return `[${image}](${href}${title})`;
}

function containsImage(token: MarkdownToken): boolean {
  return token.type === 'image' || token.attrs?.kind === 'reference-image' || !!token.tokens?.some(containsImage);
}

function protectedSyntax(token: MarkdownToken): boolean {
  switch (token.type) {
    case 'preservedBlock':
    case 'preservedInline':
    case 'unresolvedReference':
    case 'mathInline':
    case 'mathBlock':
    case 'html':
    case 'def':
      return true;
    case 'link':
      return !token.text?.trim() || containsImage(token);
    case 'table':
      return hasSurplusCells(token);
    default:
      return false;
  }
}

// Escaping a literal underscore splits one text run into three tokens.
// Decode only text leaves, keeping code, formulas and raw markup opaque.
function textRuns(tokens: MarkdownToken[]): MarkdownToken[] {
  const result: MarkdownToken[] = [];
  for (const token of tokens) {
    const last = result.at(-1);
    if (token.type === 'br' || (token.type === 'html' && HTML_BREAK_RE.test(token.raw ?? ''))) {
      // Marked includes the spaces before a hard break in the break itself.
      if (last?.type === 'plain') {
        last.raw = last.raw?.replace(/[ \t]+$/, '');
        if (!last.raw) result.pop();
      }
      result.push({ type: 'br', raw: '  \n' });
      continue;
    }
    if (token.tokens?.length || (token.type !== 'text' && token.type !== 'escape' && token.type !== AngleText.name)) {
      result.push(token);
      continue;
    }
    const value = token.text ?? token.raw ?? '';
    const text = token.type === 'text' ? decodeHtmlEntities(value) : value;
    if (last?.type === 'plain') last.raw = (last.raw ?? '') + text;
    else result.push({ type: 'plain', raw: text });
  }
  return result;
}

// Marked sometimes appends a separator to the preceding block's raw
// spelling and sometimes emits a separate space token.
function contentBlocks<T extends MarkdownToken>(tokens: T[]): T[] {
  const blocks = tokens.filter(token => token.type !== 'space');
  for (const block of blocks) block.raw = block.raw?.replace(/\n{1,2}$/, '');
  return blocks;
}

// A blank before a nested fence or quote makes Marked wrap every item's
// inline tokens in a paragraph instead of a text block. Keep the actual
// paragraph boundaries and compare blank lines between siblings separately.
function itemBlocks(item: MarkdownToken): MarkdownToken[] {
  return contentBlocks(item.tokens ?? []).map(block =>
    block.type === 'text' && block.tokens ? { ...block, type: 'paragraph' } : block);
}

// Compare source tokens before conversion to editor nodes. Two lossy parses
// can yield identical editor trees, e.g. when a linked image loses its link.
function sameTokens(before?: MarkdownToken[], after?: MarkdownToken[]): boolean {
  if (!before?.length || !after?.length) return false;
  const left = textRuns(before);
  const right = textRuns(after);
  if (left.length !== right.length) return false;
  return left.every((token, index) => {
    const other = right[index];
    if (token.type !== other.type || !token.raw || !other.raw) return false;
    if (token.raw === other.raw) return true;
    switch (token.type) {
      case 'list':
        return token.ordered === other.ordered && token.start === other.start &&
          sameTokens(token.items, other.items);
      case 'list_item':
        return token.task === other.task && token.checked === other.checked &&
          /\n[ \t]*\n$/.test(token.raw) === /\n[ \t]*\n$/.test(other.raw) &&
          sameTokens(itemBlocks(token), itemBlocks(other));
      case 'heading':
        return token.depth === other.depth && sameTokens(token.tokens, other.tokens);
      case 'link':
      case 'image':
        return formatMarkdownDestination(token.href) === formatMarkdownDestination(other.href) &&
          (token.title ?? null) === (other.title ?? null) &&
          (token.type === 'image' ? token.text === other.text : sameTokens(token.tokens, other.tokens));
      case 'code':
      case 'codespan':
        return token.text === other.text && (token.lang ?? '') === (other.lang ?? '');
      case 'hr':
        return true;
      case 'blockquote':
        return sameTokens(contentBlocks(token.tokens ?? []), contentBlocks(other.tokens ?? []));
      case 'paragraph':
      case 'text':
      case 'strong':
      case 'em':
      case 'del':
        return sameTokens(token.tokens, other.tokens);
      case 'table':
        return sameTable(token, other);
      default:
        return false;
    }
  });
}

function sameTable(left: MarkdownToken, right: MarkdownToken): boolean {
  if (left.header.length !== right.header.length || left.rows.length !== right.rows.length) return false;
  if (hasSurplusCells(left) || hasSurplusCells(right)) return false;
  function sameRow(row: MarkdownToken[], other: MarkdownToken[]) {
    return row.every((cell, index) => cell.align === other[index].align &&
      (cell.text === other[index].text || sameTokens(cell.tokens, other[index].tokens)));
  }
  return sameRow(left.header, right.header) &&
    left.rows.every((row: MarkdownToken[], index: number) => sameRow(row, right.rows[index]));
}

function comparisonBlocks(markdown: MarkdownManager, text: string) {
  const tokens = markdown.instance.lexer(text);
  let offset = 0;
  for (const token of tokens) {
    if (!text.startsWith(token.raw, offset)) return;
    offset += token.raw.length;
  }
  if (offset !== text.length) return;
  const blocks = contentBlocks(tokens);
  const code: MarkdownToken[] = [];
  const identifiers: string[] = [];
  let protectedContent = false;
  markdown.instance.walkTokens(blocks, token => {
    protectedContent ||= protectedSyntax(token);
    if (token.type === 'code' || token.type === 'codespan') code.push(token);
    if (token.type === AngleText.name) identifiers.push(token.raw);
  });
  return { blocks, code, identifiers: identifiers.join(''), protectedContent };
}

function safeRoundTrip(source: string, output: string): boolean {
  // Use GFM with the literal syntax extensions, so a list-looking line inside
  // front matter, math, a comment or a footnote is compared byte for byte.
  try {
    const { marked, extensions } = createPreservedMarkdown({ compare: true });
    const markdown = new MarkdownManager({
      marked, extensions: [MarkdownTable, ...extensions, ...createMathExtensions()],
    });
    const before = comparisonBlocks(markdown, source);
    const after = comparisonBlocks(markdown, output);
    if (!before || !after) return false;
    // Check both sides: escaping text can introduce a formula. If a bare
    // identifier disappeared, accept only an equivalent spelling of the text.
    if (before.protectedContent || after.protectedContent || before.identifiers !== after.identifiers) {
      return sameTokens(before.blocks, after.blocks);
    }
    // List indentation and loose spacing can change around a fence. Compare
    // the code itself even when nothing else needs lossless preservation.
    return (!before.code.length && !after.code.length) || sameTokens(before.code, after.code);
  } catch {
    return false;
  }
}

/** A failed round trip matters even if the parsed document happens to be empty. */
export function preservedMarkdownFallback(raw: string, rich: string): string | null {
  if (raw === rich) return null;
  // Deeply nested fences may look like ordinary indented prose to the line
  // normalizer. Let the lexer see all their original blank lines.
  const hasFence = /`{3}|~{3}/.test(raw);
  const source = hasFence ? raw.replace(/\r\n?/g, '\n') : normalizeMarkdown(raw);
  const output = normalizeMarkdown(rich);
  if (source === output) return null;
  if (!rich.trim() && raw.trim()) return '排版视图无法还原正文，已保留源码';
  // Fast path only. The lexer decides whether a candidate is real syntax,
  // ordinary prose, an escape, a link destination or an example inside code.
  if (!hasFence && !/^\uFEFF?---[ \t]*\n|[<$|`]|\[\^|\]\[|\]:|\[\s*\]\(|!\[|\\[([]/.test(source) &&
      !/\\[([]|\$/.test(output)) return null;
  return safeRoundTrip(source, output) ? null : '排版视图会改写部分 Markdown，已保留源码';
}

const SOURCE_HINT = '切换到源码模式编辑';

function renderBlock({ attrs }: PMNode): DOMOutputSpec {
  const raw = String(attrs.raw);
  const label = String(attrs.label);
  const base = { 'data-preserved': attrs.kind, contenteditable: 'false' };
  if (attrs.kind === 'footnote') {
    const body = raw.slice(raw.indexOf(']:') + 2).trimStart().replace(/\n(?: {2,4}|\t)/g, '\n');
    return ['div', { ...base, 'data-footnote': label },
      ['a', { tabindex: '0', role: 'link', title: '返回脚注引用', 'aria-label': '返回脚注引用 ' + label }, '[' + label + '] ↩'],
      ['span', { title: SOURCE_HINT }, ' ' + body],
    ];
  }
  if (attrs.kind === 'details') {
    const tag = /^\s*<details(?:[^>"']|"[^"]*"|'[^']*')*>/i.exec(raw)?.[0] ?? '';
    const contents = raw.slice(tag.length).replace(/<\/details\s*>\s*$/i, '').trim();
    const summary = /^<summary\b[^>]*>([\s\S]*?)<\/summary\s*>/i.exec(contents);
    return ['details', { ...base, open: /\sopen(?:[\s=>])/i.test(tag) ? '' : null },
      ['summary', { title: SOURCE_HINT }, summary?.[1].trim() || '展开内容'],
      ['div', contents.slice(summary?.[0].length ?? 0).trim()],
    ];
  }
  const names: Record<string, string> = {
    yaml: '文首元数据',
    comment: '注释',
    definition: '链接定义 [' + label + ']',
    html: 'HTML 原文',
  };
  const text = attrs.kind === 'comment' ? raw.trim().slice(4, -3).trim() : raw;
  return ['details', base, ['summary', { title: SOURCE_HINT }, names[attrs.kind]], ['div', text]];
}

function renderInline({ attrs, type }: PMNode): DOMOutputSpec {
  const label = String(attrs.label);
  const raw = String(attrs.raw);
  const base = { 'data-preserved': attrs.kind, contenteditable: 'false' };
  if (attrs.kind === 'footnote-ref') {
    return ['sup', { ...base, 'data-footnote-ref': label },
      ['a', { tabindex: '0', role: 'link', title: '查看脚注 ' + label, 'aria-label': '查看脚注 ' + label }, label],
    ];
  }
  if (attrs.kind === 'comment') {
    const title = raw.slice(4, -3).trim();
    return ['span', { ...base, title, tabindex: '0', role: 'note', 'aria-label': '注释 ' + title }, '〔注〕'];
  }
  if (attrs.kind === 'reference-image') {
    // Reuse the same document-relative resolution and loading hints as ![]().
    const src = String(attrs.href ?? '');
    const image = type.schema.nodes.image;
    if (image?.spec.toDOM && normalizeImageSrc(src).ok && !src.startsWith('//')) {
      const dom = image.spec.toDOM(image.create({ src, alt: label, title: attrs.title }));
      return ['span', { ...base, 'data-reference-src': src }, dom];
    }
    return ['span', base, label];
  }
  if (attrs.kind === 'reference') {
    const href = String(attrs.href ?? '');
    const title = attrs.title || href;
    if (isSafeEditorHref(href)) {
      return ['a', { ...base, href, title, rel: 'noopener noreferrer' }, label];
    }
    return ['span', { ...base, title: SOURCE_HINT }, label];
  }
  return ['span', { ...base, title: SOURCE_HINT }, raw];
}

const FOOTNOTE_LINK = '[data-footnote-ref] > a, [data-footnote] > a';
const READ_ONLY_CONTROLS = FOOTNOTE_LINK + ', details[data-preserved] > summary, span[data-preserved="comment"]';

function preservedControls() {
  let lastReference: HTMLElement | null = null;
  function jump(view: EditorView, event: MouseEvent | KeyboardEvent) {
    if (!(event.target instanceof Element)) return false;
    const link = event.target.closest(FOOTNOTE_LINK);
    const owner = link?.parentElement;
    if (!owner) return false;
    event.preventDefault();
    event.stopPropagation();
    const returning = owner.hasAttribute('data-footnote');
    const label = owner.dataset.footnote ?? owner.dataset.footnoteRef;
    const key = returning ? 'data-footnote-ref' : 'data-footnote';
    let target: HTMLElement | undefined;
    if (returning && lastReference && lastReference.dataset.footnoteRef === label && view.dom.contains(lastReference)) {
      target = lastReference;
    } else {
      target = Array.from(view.dom.querySelectorAll<HTMLElement>('[' + key + ']'))
        .find(element => element.getAttribute(key) === label);
    }
    if (!target) return true;
    if (!returning) lastReference = owner;
    const pos = view.posAtDOM(target, 0, -1);
    const { doc, tr } = view.state;
    view.dispatch(tr.setSelection(NodeSelection.create(doc, pos)).setMeta('addToHistory', false));
    target.scrollIntoView?.({ block: 'center' });
    target.querySelector('a')?.focus({ preventScroll: true });
    return true;
  }
  return new Plugin({
    props: {
      handleDOMEvents: {
        // Leave disclosure and focus behavior to the browser. In particular,
        // Enter on a summary must never split the underlying editor paragraph.
        mousedown(_view, event) {
          return event.target instanceof Element && !!event.target.closest(READ_ONLY_CONTROLS);
        },
        click: jump,
        keydown(view, event) {
          if (!(event.target instanceof Element) || !event.target.closest(READ_ONLY_CONTROLS)) return false;
          if (event.key === 'Enter' || event.key === ' ') jump(view, event);
          return true;
        },
      },
    },
  });
}

/** Transform only a detached export. IDs are local counters, never author-provided HTML. */
export function preparePreservedMarkdownExport(article: HTMLElement): void {
  article.querySelectorAll('[data-preserved="yaml"], [data-preserved="definition"], [data-preserved="comment"]')
    .forEach(node => node.remove());
  // The export image resolver expects the original destination, never an
  // editor-only asset protocol URL.
  for (const wrapper of article.querySelectorAll<HTMLElement>('[data-reference-src]')) {
    const image = wrapper.querySelector('img');
    if (image) {
      image.setAttribute('src', wrapper.dataset.referenceSrc!);
      wrapper.replaceWith(image);
    }
  }
  const notes = new Map<string, HTMLElement>();
  let count = 0;
  for (const note of article.querySelectorAll<HTMLElement>('[data-footnote]')) {
    const label = note.dataset.footnote!;
    if (!notes.has(label)) notes.set(label, note);
    note.id = 'lq-fn-' + ++count;
    article.append(note);
  }
  count = 0;
  for (const ref of article.querySelectorAll<HTMLElement>('[data-footnote-ref]')) {
    const note = notes.get(ref.dataset.footnoteRef!);
    if (!note) continue;
    ref.id = 'lq-fnref-' + ++count;
    ref.querySelector('a')?.setAttribute('href', '#' + note.id);
    note.querySelector('a:not([href])')?.setAttribute('href', '#' + ref.id);
  }
}

function joinsPrevious(previous?: MarkdownToken) {
  return Boolean(previous && previous.type !== 'space' && !/\n[ \t]*\n$/.test(previous.raw ?? ''));
}

// Marked adds a single line break to the preceding token.raw. Keep a separate
// copy in attrs, so that a later lexer step cannot change what gets saved.
function blockToken(source: string, tokens: MarkdownToken[], attrs: { kind: string; raw: string; label?: string }) {
  const end = attrs.raw.length;
  const joinBefore = joinsPrevious(tokens.at(-1));
  const joinAfter = source[end] === '\n' && end + 1 < source.length && source[end + 1] !== '\n';
  return { type: 'preservedBlock', raw: attrs.raw, attrs: { ...attrs, joinBefore, joinAfter } };
}

// The stock doc renderer adds a blank line between every pair of blocks.
// Adjacent reference definitions and a heading directly after YAML need one LF.
const PreservedSpacing = Extension.create({
  name: 'preservedMarkdownSpacing',
  markdownTokenName: 'doc',
  parseMarkdown: (token, helpers) => helpers.createNode('doc', {}, helpers.parseChildren(token.tokens ?? [])),
  renderMarkdown(node, helpers) {
    const children = node.content?.map(prepareInlineMarkdown) ?? [];
    const render = helpers.renderChild;
    if (!render || !children.some(child => child.type === 'preservedBlock')) {
      return helpers.renderChildren(children, '\n\n');
    }
    return children.map((child, index) => {
      const text = render(child, index);
      if (!index) return text;
      const joined = child.attrs?.joinBefore || children[index - 1].attrs?.joinAfter;
      // The table renderer already supplies a leading line break.
      if (joined && text.startsWith('\n')) return text;
      return (joined ? '\n' : '\n\n') + text;
    }).join('');
  },
});

const atom = {
  atom: true,
  // Marked prepends each registered tokenizer. Low TipTap priority puts ours
  // ahead of table, list and built-in HTML tokenization, after schema creation.
  priority: 1,
  addAttributes: () => ({
    kind: { default: null },
    raw: { default: '' },
    label: { default: null },
  }),
  parseMarkdown: (token: MarkdownToken) => ({ type: token.type, attrs: token.attrs }),
  renderMarkdown: (node: { attrs?: Record<string, unknown> }) => String(node.attrs?.raw ?? ''),
  renderText: ({ node }: { node: PMNode }) => String(node.attrs.raw),
};

export function createPreservedMarkdown({ compare = false } = {}) {
  // Reuse the GFM grammar bundled with TipTap. This private lexer has no
  // extensions and never parses HTML into live DOM.
  const marked = new MarkdownManager().instance;
  const gfm = new marked.Lexer({ gfm: true }).options.tokenizer!;
  // Give bare identifiers back to the paragraph/table parser. A second
  // pass by the built-in HTML tokenizer would consume the entire block.
  marked.use({
    tokenizer: {
      html: () => undefined,
      // Marked trims NBSP at both ends of heading text. Use its block
      // boundaries and inline queue, removing only Markdown padding.
      heading(source) {
        const match = this.rules.block.heading.exec(source);
        if (!match) return;
        if (!match[2].includes('\u00a0')) return false;
        const text = match[2].replace(/[ \t]+#+[ \t]*$/, '').replace(/^[ \t]+|[ \t]+$/g, '');
        return { type: 'heading', raw: match[0], depth: match[1].length, text, tokens: this.lexer.inline(text) };
      },
      lheading(source) {
        const match = this.rules.block.lheading.exec(source);
        if (!match) return;
        if (!match[1].includes('\u00a0')) return false;
        const text = match[1].replace(/^[ \t]+|[ \t]+$/g, '');
        const depth = match[2][0] === '=' ? 1 : 2;
        return { type: 'heading', raw: match[0], depth, text, tokens: this.lexer.inline(text) };
      },
    },
    extensions: [{
      // Marked's link-label regexp pairs backtick runs of different
      // lengths. Let the codespan parser skip complete spans, including
      // brackets inside them, then parse the original label with emphasis.
      name: 'codeLabelLink',
      level: 'inline',
      tokenizer(source) {
        if (source[0] !== '[' || this.lexer.state.inLink) return;
        let hasCode = false;
        let end = 1;
        while (end < source.length && source[end] !== ']') {
          if (source[end] === '[' || source[end] === '\n') return;
          if (source[end] === '`') {
            const code = gfm.codespan(source.slice(end));
            if (!code) return;
            hasCode = true;
            end += code.raw.length;
          } else {
            end += source[end] === '\\' ? 2 : 1;
          }
        }
        if (!hasCode || source[end + 1] !== '(') return;
        // Reuse the stock destination and optional-title grammar.
        const link = gfm.link('[x]' + source.slice(end + 1));
        if (link?.type !== 'link') return;
        const raw = source.slice(0, end + link.raw.length - 2);
        const text = source.slice(1, end);
        this.lexer.state.inLink = true;
        try {
          return { ...link, raw, text, tokens: this.lexer.inlineTokens(text) };
        } finally {
          this.lexer.state.inLink = false;
        }
      },
    }, {
      name: 'preservedHtml',
      level: 'block',
      tokenizer(source, tokens) {
        const html = htmlBlockAt(source);
        if (!html) return;
        const raw = html.raw.replace(/\n+$/, '');
        if (/^ {0,3}<!--/.test(raw) && raw.includes('-->')) {
          // A comment followed by prose belongs to a paragraph. Keep a
          // multiline comment together, but queue inline parsing like Marked
          // so continuations and later reference definitions are available.
          if (!raw.includes('\n')) return;
          return { type: 'paragraph', raw, text: raw, tokens: this.lexer.inline(raw) };
        }
        const index = matchingOpener(tokens, raw.trim(), 'block');
        if (index !== undefined) {
          const open = tokens[index].raw;
          const joinBefore = joinsPrevious(tokens[index - 1]);
          const joinAfter = tokens[index + 1]?.type !== 'space';
          tokens[index] = {
            type: 'preservedBlock', raw: open,
            attrs: { kind: 'html', raw: open.replace(/\n+$/, ''), joinBefore, joinAfter },
          };
        }
        return blockToken(source, tokens, { kind: 'html', raw });
      },
    }],
  });
  let links: Parameters<typeof gfm.reflink>[1] = Object.create(null);
  const block = Node.create({
    ...atom,
    name: 'preservedBlock',
    group: 'block',
    // Opening a document must put the first keystroke in the body, even when
    // metadata precedes it. Footnote jumps set a NodeSelection explicitly.
    selectable: false,
    addAttributes: () => ({
      ...atom.addAttributes(),
      joinBefore: { default: false },
      joinAfter: { default: false },
    }),
    renderHTML: ({ node }) => renderBlock(node),
    addProseMirrorPlugins: () => [preservedControls()],
    markdownTokenizer: {
      name: 'preservedBlock',
      level: 'block',
      start(source) {
        // Interrupt a paragraph for adjacent definitions. Stop at its first
        // blank line instead of probing the remaining document at every block.
        const boundary = /\n(?: {0,3}\[[^\n\]]+\]:|[ \t]*(?=\n|$))/.exec(source);
        return boundary?.[0].includes('[') ? boundary.index + 1 : -1;
      },
      tokenize(source, tokens) {
        // Only the outer TokensList has links. Quoted/list fragments must not
        // register front matter or reset references in the enclosing parse.
        const documentStart = !tokens.length && 'links' in tokens;
        if (documentStart) links = Object.create(null);
        const block = preservedBlockAt(source, documentStart);
        if (block) return blockToken(source, tokens, block);
        if (/^ {0,3}\[/.test(source)) {
          const def = gfm.def(source);
          if (!def) return;
          links[def.tag] ??= { href: def.href, title: def.title };
          return blockToken(source, tokens, { kind: 'definition', raw: def.raw.replace(/\n+$/, ''), label: def.tag });
        }
      },
    },
  });
  const inline = Node.create({
    ...atom,
    name: 'preservedInline',
    inline: true,
    group: 'inline',
    addAttributes: () => ({ ...atom.addAttributes(), href: { default: null }, title: { default: null } }),
    renderHTML: ({ node }) => renderInline(node),
    renderMarkdown(node) {
      const raw = atom.renderMarkdown(node);
      return node.attrs?.kind === 'reference-image' ? renderLinkedImage(node, raw) : raw;
    },
    markdownTokenizer: {
      name: 'preservedInline',
      level: 'inline',
      start: () => -1,
      tokenize(source, tokens) {
        const type = 'preservedInline';
        // A handwritten entity before a hard break denotes a real space.
        // Generated break-only paragraphs no longer need a placeholder.
        if (/^&nbsp;<br\s*\/?>/i.test(source)) {
          return { type: 'text', raw: source.slice(0, 6), text: '\u00a0' };
        }
        if (source[0] === '<') return inlineHtmlToken(source, tokens);
        if (!/^!?\[/.test(source)) return;
        const ref = /^\[\^([^\s[\]]+)\](?!\()/.exec(source);
        if (ref) return { type, raw: ref[0], attrs: { kind: 'footnote-ref', raw: ref[0], label: ref[1] } };
        const link = gfm.reflink(source, links);
        // Marked falls back to text for missing definitions. During comparison
        // retain the full reference so escaping its brackets counts as a loss.
        if (compare && link?.type === 'text') {
          const rule = gfm.rules.inline;
          const raw = rule.reflink.exec(source)?.[0] ?? rule.nolink.exec(source)?.[0];
          if (raw?.includes('][') && source[raw.length] !== '(') return { type: 'unresolvedReference', raw };
        }
        if (!link || link.type === 'text' || source[link.raw.length] === '(') return;
        const { raw, href, title, text } = link;
        const kind = link.type === 'image' ? 'reference-image' : 'reference';
        return { type, raw, attrs: { kind, raw, label: text, href, title } };
      },
    },
  });
  return { marked, extensions: [block, inline, AngleText, PreservedSpacing] };
}
