import { inlineClipboardStyles } from './document-styles';
import { safeArticle } from './render';

// Detached documents have no layout, so innerText cannot supply block boundaries.
function plainText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.nodeValue ?? '';
  const element = node as HTMLElement;
  const tag = element.localName;
  if (tag === 'br') return '\n';
  if (tag === 'hr') return '---';
  if (tag === 'img') return element.getAttribute('alt') || '［图片］';
  if (tag === 'input') return element.hasAttribute('checked') ? '[x] ' : '[ ] ';
  if (tag === 'pre') return element.textContent ?? '';

  const parts = Array.from(element.childNodes, plainText);
  if (tag === 'tr') return parts.join('\t');
  if (element.dataset.type === 'taskItem') return parts.join('');
  if (tag === 'ol' || tag === 'ul') {
    const start = Number(element.getAttribute('start') ?? 1);
    const bullet = element.dataset.type === 'taskList' ? '' : '• ';
    return parts.map((item, index) => {
      const marker = tag === 'ol' ? `${start + index}. ` : bullet;
      return marker + item.replace(/\n/g, '\n  ');
    }).join('\n');
  }
  return /^(article|div|blockquote|li|table|thead|tbody|tfoot|td|th)$/.test(tag)
    ? parts.join('\n')
    : parts.join('');
}

function clipboardContent(article: HTMLElement) {
  const clean = safeArticle(article);
  const text = plainText(clean).replace(/\n+$/, '');
  for (const link of clean.querySelectorAll('a[href^="#"]')) {
    // Clipboard consumers may otherwise resolve fragments against the application URL.
    link.removeAttribute('href');
  }
  for (const input of clean.querySelectorAll('input')) {
    input.replaceWith(input.hasAttribute('checked') ? '☑ ' : '☐ ');
  }
  inlineClipboardStyles(clean);
  return { text, html: clean.outerHTML };
}

function copyWithEvent({ html, text }: ReturnType<typeof clipboardContent>): void {
  let copied = false;
  const copy = (event: ClipboardEvent) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.clipboardData) return;
    event.clipboardData.setData('text/html', html);
    event.clipboardData.setData('text/plain', text);
    copied = true;
  };
  document.addEventListener('copy', copy, true);
  try {
    if (!document.execCommand?.('copy') || !copied) throw new Error('当前环境不支持复制富文本');
  } finally {
    document.removeEventListener('copy', copy, true);
  }
}

async function writeClipboard(html: Promise<Blob>, text: Promise<Blob>): Promise<void> {
  try {
    const item = new ClipboardItem({ 'text/html': html, 'text/plain': text });
    await navigator.clipboard.write([item]);
  } catch (error) {
    throw new Error('复制富文本失败，请检查剪贴板权限后重试', { cause: error });
  }
}

export async function copyRichText(article: Promise<HTMLElement>): Promise<void> {
  const content = article.then(clipboardContent);
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
    return copyWithEvent(await content);
  }

  // WebKit requires write() during the gesture. Observe both promises even if write fails early.
  const html = content.then(data => new Blob([data.html], { type: 'text/html' }));
  const text = content.then(data => new Blob([data.text], { type: 'text/plain' }));
  await Promise.all([html, text, writeClipboard(html, text)]);
}
