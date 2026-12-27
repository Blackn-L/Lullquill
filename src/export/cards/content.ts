import { isRasterDataUrl } from '../render';
import type { CardBlock, CardContent, CardRun } from './types';

type Marks = Omit<CardRun, 'text'>;
const marks: Record<string, Marks> = {
  strong: { bold: true }, b: { bold: true },
  em: { italic: true }, i: { italic: true },
  s: { strike: true }, del: { strike: true },
  code: { code: true },
};

async function decodeImage(element: HTMLElement): Promise<HTMLImageElement | null> {
  const src = element.getAttribute('src') ?? '';
  if (!isRasterDataUrl(src)) return null;
  try {
    const image = new Image();
    image.src = src;
    await image.decode();
    return image;
  } catch {
    return null;
  }
}

function listMarker(item: HTMLElement, number: number | null): string {
  const checkbox = item.querySelector(':scope > label > input, :scope > input');
  if (item.dataset.type === 'taskItem' || checkbox) {
    return item.dataset.checked === 'true' || checkbox?.hasAttribute('checked') ? '☑ ' : '☐ ';
  }
  return number === null ? '• ' : number + '. ';
}

export async function cardContent(article: HTMLElement, name: string): Promise<CardContent> {
  const warnings = new Set<string>();
  let title = '';

  async function readList(list: HTMLElement, depth: number) {
    const blocks: CardBlock[] = [];
    const start = Number(list.getAttribute('start') ?? 1);
    const items = list.querySelectorAll<HTMLElement>(':scope > li');
    for (const [index, item] of items.entries()) {
      const marker = listMarker(item, list.localName === 'ol' ? start + index : null);
      const prefix = { text: '  '.repeat(depth) + marker };
      const parts = await read(item, 'paragraph', depth + 1);
      // A selection can leave only the nested list inside an otherwise empty parent.
      const first = parts[0];
      if (first?.kind === 'paragraph') {
        first.kind = 'list';
        first.runs.unshift(prefix);
      } else if (first && first.kind !== 'list') {
        blocks.push({ kind: 'list', runs: [prefix] });
      }
      blocks.push(...parts);
    }
    return blocks;
  }

  async function read(parent: HTMLElement, kind: 'paragraph' | 'quote', depth: number): Promise<CardBlock[]> {
    const blocks: CardBlock[] = [];
    const level = /^h[1-6]$/.test(parent.localName) ? Number(parent.localName[1]) : 0;
    let runs: CardRun[] = [];

    function flush() {
      if (runs.some(run => run.text.trim())) {
        blocks.push(level ? { kind: 'heading', level, runs } : { kind, runs });
      }
      runs = [];
    }

    async function readRow(row: HTMLElement) {
      warnings.add('表格已按行转为文字。');
      for (const cell of row.children) {
        if (cell !== row.firstElementChild) runs.push({ text: ' | ' });
        const parts = await read(cell as HTMLElement, 'paragraph', depth);
        for (const part of parts) {
          if ('runs' in part) {
            if (runs.length && part !== parts[0]) runs.push({ text: '\n' });
            runs.push(...part.runs);
          } else {
            flush();
            blocks.push(part);
          }
        }
      }
      flush();
    }

    async function visit(node: Node, style: Marks) {
      if (node.nodeType === Node.TEXT_NODE) {
        runs.push({ ...style, text: node.nodeValue ?? '' });
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const element = node as HTMLElement;
      const tag = element.localName;
      if (tag === 'br') {
        runs.push({ text: '\n' });
        return;
      }
      if (tag === 'img') {
        const alt = element.getAttribute('alt') ?? '';
        const image = await decodeImage(element);
        if (image) {
          flush();
          blocks.push({ kind: 'image', image, alt });
        } else {
          warnings.add('部分图片无法读取，已用文字代替。');
          runs.push({ ...style, text: alt || '［图片］' });
        }
        return;
      }
      if (element.dataset.latex !== undefined) {
        // MathML contains both the rendered expression and a source annotation.
        warnings.add('公式已转为 LaTeX 文本。');
        const block = element.dataset.math === 'block';
        if (block) flush();
        runs.push({ ...style, text: element.dataset.latex });
        if (block) flush();
        return;
      }
      if (tag === 'sup') {
        // Footnote references lose their superscript positioning on a card.
        runs.push({ ...style, text: '[' + element.textContent + ']' });
        return;
      }
      if (tag === 'input') return; // The list marker includes the checkbox state.
      if (marks[tag] || /^(a|span|label)$/.test(tag)) {
        const next = { ...style, ...marks[tag] };
        for (const child of element.childNodes) await visit(child, next);
        return;
      }

      flush();
      if (element.hasAttribute('data-card-break')) {
        blocks.push({ kind: 'break' });
      } else if (tag === 'hr') {
        blocks.push({ kind: 'rule' });
      } else if (tag === 'pre') {
        const text = element.textContent ?? '';
        if (text) blocks.push({ kind: 'code', runs: [{ text, code: true }] });
      } else if (tag === 'ol' || tag === 'ul') {
        blocks.push(...await readList(element, depth));
      } else if (tag === 'tr') {
        await readRow(element);
      } else {
        blocks.push(...await read(element, tag === 'blockquote' ? 'quote' : kind, depth));
      }
    }

    for (const child of parent.childNodes) await visit(child, {});
    flush();
    if (level && !title) {
      title = blocks.flatMap(block => block.kind === 'heading' ? block.runs : [])
        .map(run => run.text).join('').replace(/\s+/g, ' ').trim();
    }
    return blocks;
  }

  let blocks: CardBlock[];
  try {
    blocks = await read(article, 'paragraph', 0);
  } catch (cause) {
    throw new Error('无法解析图文内容', { cause });
  }
  // A blank selection can still be switched to the full draft in the preview.
  if (!blocks.some(block => block.kind === 'image' || ('runs' in block && block.runs.some(run => run.text.trim())))) {
    blocks = [];
  }
  return { blocks, title: title || name || '未命名', warnings: [...warnings] };
}
