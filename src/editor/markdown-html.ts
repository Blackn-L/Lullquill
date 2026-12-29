import { Mark, type JSONContent, type MarkdownToken } from '@tiptap/core';
import { MarkdownManager } from '@tiptap/markdown';

const grammar = new MarkdownManager().instance;
const gfm = new grammar.Lexer({ gfm: true }).options.tokenizer!;

// Marked accepts an arbitrary name as an HTML tag. Keep real elements (including
// common SVG and legacy names) independent of the host WebView's DOM support.
const elementNames = new Set((
  'a abbr acronym address applet area article aside audio b base basefont bdi bdo big blockquote body br button ' +
  'canvas caption center cite code col colgroup data datalist dd del details dfn dialog dir div dl dt em embed ' +
  'fieldset figcaption figure font footer form frame frameset h1 h2 h3 h4 h5 h6 head header hgroup hr html i ' +
  'iframe img input ins kbd label legend li link main map mark marquee math menu meta meter nav nobr noframes ' +
  'noscript object ol optgroup option output p param picture plaintext pre progress q rb rp rt rtc ruby s samp ' +
  'script search section select slot small source span strike strong style sub summary sup table tbody td template ' +
  'textarea tfoot th thead time title tr track tt u ul var video wbr xmp svg circle clippath defs ellipse ' +
  'foreignobject g image line lineargradient mask path polygon polyline radialgradient rect stop symbol text tspan use'
).split(' '));

function identifierName(raw: string): string | undefined {
  const name = /^<([a-zA-Z]\w*)>$/.exec(raw)?.[1].toLowerCase();
  return name && !elementNames.has(name) ? name : undefined;
}

function tagDepth(raw: string, name: string): number {
  const tag = /^<(\/?)(\w+)(?=[\s>])/.exec(raw);
  if (!tag || tag[2].toLowerCase() !== name || raw.endsWith('/>')) return 0;
  return tag[1] ? -1 : 1;
}

// Look for an actual closing tag in this block. Markup examples inside
// code and comments must not turn a preceding identifier into an HTML block.
export function htmlBlockAt(source: string) {
  const html = gfm.html(source);
  if (!html) return;
  const first = /^ {0,3}(<\w+>)[ \t]*(?:\n|$)/.exec(html.raw);
  const name = first && identifierName(first[1]);
  if (!name) return html;
  if (!html.raw.includes('</')) return;
  const body = grammar.Lexer.lex(html.raw.slice(first[0].length), { gfm: true });
  let depth = 1;
  grammar.walkTokens(body, token => {
    if (depth === 0 || token.type !== 'html') return;
    // An HTML block can contain several tags, including another pair of
    // the same name. Only a close belonging to the first line counts.
    const tags = token.block ? grammar.Lexer.lexInline(token.raw, { gfm: true }) : [token];
    for (const tag of tags) {
      if (tag.type === 'html') depth += tagDepth(tag.raw, name);
      if (depth === 0) break;
    }
  });
  return depth === 0 ? html : undefined;
}

export function inlineHtmlToken(source: string, tokens: MarkdownToken[]): MarkdownToken | undefined {
  const raw = gfm.rules.inline.tag.exec(source)?.[0];
  if (!raw || /^<br\s*\/?>$/i.test(raw)) return;
  if (identifierName(raw)) return { type: AngleText.name, raw };

  // A later closing tag in this same inline context makes the matching
  // opener markup. At this point the lexer has already skipped code spans.
  const closing = /^<\/([a-zA-Z]\w*)\s*>$/.exec(raw)?.[1].toLowerCase();
  if (closing && !elementNames.has(closing)) {
    let depth = 1;
    for (let index = tokens.length - 1; index >= 0; index--) {
      const open = tokens[index];
      if (open.type !== AngleText.name && open.attrs?.kind !== 'html') continue;
      depth -= tagDepth(open.raw!, closing);
      if (depth !== 0) continue;
      if (open.type === AngleText.name) {
        open.type = 'preservedInline';
        open.attrs = { kind: 'html', raw: open.raw };
      }
      break;
    }
  }
  return { type: 'preservedInline', raw, attrs: { kind: raw.startsWith('<!--') ? 'comment' : 'html', raw } };
}

function isIdentifierRun(text: string): boolean {
  // ProseMirror coalesces adjacent text with the same mark.
  const identifiers = text.match(/<\w+>/g);
  return identifiers?.join('') === text && identifiers.every(identifierName);
}

// A mark keeps the spelling of a literal <Name> distinct from &lt;Name&gt;,
// while the brackets and the name are all ordinary editable text.
export const AngleText = Mark.create({
  name: 'angleText',
  inclusive: false,
  keepOnSplit: false,
  code: true, // Ask the Markdown serializer to leave the brackets verbatim.
  renderHTML: () => ['span', 0],
  parseMarkdown: (token, helpers) => helpers.createTextNode(token.raw!, [{ type: 'angleText' }]),
});

// Edits may turn a placeholder into arbitrary text, even a real HTML tag.
// Only pass complete, bare identifiers to the verbatim renderer.
export function checkedIdentifiers(node: JSONContent): JSONContent {
  if (node.marks?.some(mark => mark.type === AngleText.name) && !isIdentifierRun(node.text ?? '')) {
    return { ...node, marks: node.marks.filter(mark => mark.type !== AngleText.name) };
  }
  const children = node.content;
  if (!children) return node;
  let content: JSONContent[] | undefined;
  children.forEach((child, index) => {
    const checked = checkedIdentifiers(child);
    if (checked === child) return;
    content ??= children.slice();
    content[index] = checked;
  });
  return content ? { ...node, content } : node;
}
