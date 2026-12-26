import { headingIds } from '../lib/heading-links';

const HEADING = 'h1,h2,h3,h4,h5,h6';
export type TocMode = 'html' | boolean | undefined;

/** Hide the PDF option for a document without headings. */
export function initialToc(article: HTMLElement): boolean | undefined {
  if (article.querySelector(HEADING)) return !!article.querySelector('[data-toc]');
}

function contents(headings: HTMLElement[], titles: string[]): HTMLElement {
  const doc = headings[0].ownerDocument;
  const nav = doc.createElement('nav');
  nav.setAttribute('aria-label', '目录');
  const label = doc.createElement('strong');
  label.textContent = '目录';
  const list = doc.createElement('ul');
  nav.append(label, list);

  // Attach each entry to the nearest preceding higher-level heading, even
  // when a document starts at h2 or skips directly from h1 to h4.
  const parents = [{ level: 0, list }];
  headings.forEach((heading, index) => {
    const level = Number(heading.localName[1]);
    while (parents.at(-1)!.level >= level) parents.pop();
    const parent = parents.at(-1)!;
    const item = doc.createElement('li');
    const link = doc.createElement('a');
    link.setAttribute('href', '#' + heading.id);
    link.textContent = titles[index];
    item.append(link);
    parent.list.append(item);
    const next = headings[index + 1];
    if (next && Number(next.localName[1]) > level) {
      const sublist = doc.createElement('ul');
      item.append(sublist);
      parents.push({ level, list: sublist });
    }
  });
  return nav;
}

/** Run only on the clean, detached output. The snapshot can be exported again. */
export function prepareNavigation(article: HTMLElement, toc: TocMode, labels?: string[]): void {
  const [marker, ...duplicates] = article.querySelectorAll('[data-toc]');
  duplicates.forEach(element => element.remove());
  const headings = Array.from(article.querySelectorAll<HTMLElement>(HEADING));
  const titles = labels?.length === headings.length
    ? labels
    : headings.map(heading => heading.textContent.trim() || '无标题');
  const reserved = Array.from(article.querySelectorAll('[id]'), element => element.id);
  const ids = headingIds([...reserved, ...titles]).slice(reserved.length);
  const targets = new Map(reserved.map(id => [id, id]));
  headings.forEach((heading, index) => {
    const id = ids[index];
    // The print snapshot temporarily shares a document with the application.
    heading.id = toc === 'html' ? id : 'lq-print-' + id;
    targets.set(id, heading.id);
    const label = titles[index].normalize('NFC').toLowerCase();
    if (!targets.has(label)) targets.set(label, heading.id);
  });
  for (const link of article.querySelectorAll('a[href^="#"]')) {
    try {
      const fragment = decodeURIComponent(link.getAttribute('href')!.slice(1)).normalize('NFC').trim().toLowerCase();
      const target = targets.get(fragment);
      if (target) link.setAttribute('href', '#' + target);
    } catch {
      // Leave malformed percent escapes alone.
    }
  }

  const automatic = toc === 'html' && headings.some(heading => heading.localName !== headings[0].localName);
  const include = typeof toc === 'boolean' ? toc : !!marker || automatic;
  if (!headings.length || !include) {
    marker?.remove();
    return;
  }
  const nav = contents(headings, titles);
  if (marker) marker.replaceWith(nav);
  else if (article.firstElementChild?.localName === 'h1') article.firstElementChild.after(nav);
  else article.prepend(nav);
}
