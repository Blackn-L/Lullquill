/**
 * Keep the clipboard DOM detached. The browser resolves the cascade on a
 * separate, inert copy in a shadow root. Only structural elements, selector
 * attributes and visibility declarations are copied. Never mount pasted HTML,
 * fetch stylesheets, create custom elements or activate image/media URLs.
 */
const NON_CONTENT = new Set([
  'head', 'script', 'style', 'template', 'noscript', 'title', 'meta', 'link',
  'base', 'iframe', 'object', 'embed', 'xml',
]);
const STRUCTURAL = /^(?:html|body|article|section|main|header|footer|div|p|span|ul|ol|li|table|thead|tbody|tfoot|tr|td|th|colgroup|col|caption|a|b|em|i|u|strong|s|small|big|del|ins|sup|sub|h[1-6]|code|pre|font|blockquote|img|br|hr|figure|figcaption|label|mark)$/;
const VISIBILITY_PROPERTIES = new Set(['display', 'visibility', 'content-visibility']);

function visibilityStyle(input: CSSStyleDeclaration): string {
  const output = document.createElement('span').style;
  for (let i = 0; i < input.length; i++) {
    const key = input.item(i);
    if (VISIBILITY_PROPERTIES.has(key) || key.startsWith('--')) {
      output.setProperty(key, input.getPropertyValue(key), input.getPropertyPriority(key));
    }
  }
  return output.cssText;
}

// Preserve the Office-only visibility signal in a CSS custom property so the
// browser also resolves selector priority, !important and declaration order.
function officeCss(css: string): string {
  return css.replace(/\bmso-hide\s*:/gi, '--lq-mso-hide:');
}

function visibilityRules(rules: CSSRuleList): string {
  let result = '';
  for (const rule of Array.from(rules)) {
    if ('selectorText' in rule && 'style' in rule) {
      const style = rule as CSSStyleRule;
      const declarations = visibilityStyle(style.style);
      if (declarations) result += style.selectorText + '{' + declarations + '}';
    } else if ('cssRules' in rule && 'conditionText' in rule && (rule.type === 4 || rule.type === 12)) {
      const group = rule as CSSConditionRule;
      result += (rule.type === 4 ? '@media ' : '@supports ') + group.conditionText +
        '{' + visibilityRules(group.cssRules) + '}';
    }
  }
  return result;
}

function styleMirror(doc: Document) {
  const host = document.createElement('div');
  host.hidden = true;
  host.inert = true;
  host.style.cssText = 'display:none!important';
  const shadow = host.attachShadow({ mode: 'closed' });
  const defaults = document.createElement('style');
  defaults.textContent = ':where([hidden]) { display: none }';
  shadow.append(defaults);
  const elements = new Map<Element, HTMLElement>();
  for (const style of Array.from(doc.querySelectorAll('style'))) {
    // Read the CSSOM in the detached document. This also works in older
    // WebKit without constructable stylesheets. Never attach the source sheet.
    const css = style.textContent ?? '';
    const normalized = officeCss(css);
    if (normalized !== css) style.textContent = normalized;
    const sheet = style.sheet;
    if (!sheet) continue;
    const safe = document.createElement('style');
    safe.media = style.getAttribute('media') ?? '';
    safe.textContent = visibilityRules(sheet.cssRules);
    shadow.append(safe);
  }

  const copy = (original: Element, parent: ParentNode) => {
    const tag = original.tagName.toLowerCase();
    if (NON_CONTENT.has(tag)) return;
    const element = document.createElement(STRUCTURAL.test(tag) ? tag : 'span');
    for (const attr of Array.from(original.attributes)) {
      if (/^(?:id|class|hidden|lang|dir|data-.*|aria-.*)$/.test(attr.name)) {
        element.setAttribute(attr.name, attr.value);
      } else if (attr.name === 'style') {
        const parsed = document.createElement('span').style;
        parsed.cssText = officeCss(attr.value);
        element.style.cssText = visibilityStyle(parsed);
      }
    }
    elements.set(original, element);
    parent.append(element);
    for (const child of Array.from(original.children)) copy(child, element);
  };
  copy(doc.documentElement, shadow);
  document.body.append(host);
  return { host, elements };
}

/** Prune hidden content before ProseMirror sees it, including inline text.
 * visibility can be reset by a descendant, unlike display:none. */
export function pruneClipboardHtml(doc: Document): boolean {
  const hasStyles = doc.querySelector('style, [style], [hidden]') !== null;
  const mirror = hasStyles ? styleMirror(doc) : null;
  let changed = false;
  const visit = (element: Element, inheritedHidden: boolean): boolean => {
    if (NON_CONTENT.has(element.tagName.toLowerCase())) return false;
    const probe = mirror?.elements.get(element);
    const css = probe && window.getComputedStyle(probe);
    if (css?.display === 'none' || css?.getPropertyValue('content-visibility') === 'hidden'
        || css?.getPropertyValue('--lq-mso-hide').trim().toLowerCase() === 'all'
        || (!css?.display && element.hasAttribute('hidden'))) return false;
    const hidden = css?.visibility ? /^(hidden|collapse)$/.test(css.visibility) : inheritedHidden;
    for (const child of Array.from(element.childNodes)) {
      if (child.nodeType === 1 ? !visit(child as Element, hidden) : hidden && child.nodeType === 3) {
        child.remove();
        changed = true;
      }
    }
    return !hidden || element.children.length > 0;
  };
  try {
    const root = mirror?.elements.get(doc.documentElement);
    const style = root && window.getComputedStyle(root);
    if (style?.display === 'none' || !visit(doc.body, style?.visibility === 'hidden')) {
      doc.body.replaceChildren();
      changed = true;
    }
    return changed;
  } finally {
    mirror?.host.remove();
  }
}

export function parseClipboardHtml(html: string): Document | null {
  try {
    if (typeof DOMParser === 'function') return new DOMParser().parseFromString(html, 'text/html');
  } catch { /* Try a detached HTML document below. */ }
  if (typeof document === 'undefined') return null;
  const doc = document.implementation.createHTMLDocument('');
  doc.documentElement.innerHTML = html;
  return doc;
}

export function cleanPastedHtml(html: string): string {
  if (!/<style\b|\s(?:hidden|style)\b|<(?:script|template|noscript|xml)\b/i.test(html)) return html;
  // Parsing a standalone row/cell as a document drops its structure. Preserve
  // the same context ProseMirror uses for these clipboard fragments.
  const first = /<(?!meta\b|style\b)([a-z][\w-]*)\b/i.exec(html)?.[1].toLowerCase();
  const wrap = first && /^(?:td|th|tr|tbody|thead|tfoot|colgroup|col|caption)$/.test(first);
  const doc = parseClipboardHtml(wrap ? '<table>' + html + '</table>' : html);
  if (!doc || !pruneClipboardHtml(doc)) return html;
  if (!wrap) return doc.body.innerHTML;
  const item = doc.querySelector(first);
  return item?.parentElement?.innerHTML ?? '';
}
