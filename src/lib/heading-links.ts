function headingSlug(title: string): string {
  return title.normalize('NFC').toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}_\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-') || 'section';
}

/** Allocate IDs in document order, including collisions with literal suffixed titles. */
export function headingIds(titles: string[]): string[] {
  const next = new Map<string, number>();
  return titles.map(title => {
    const base = headingSlug(title);
    let id = base;
    let suffix = next.get(base) ?? 1;
    while (next.has(id)) {
      id = `${base}-${suffix++}`;
    }
    next.set(base, suffix);
    next.set(id, 1);
    return id;
  });
}

/** Accept either a generated ID or the literal heading pasted into a link. */
export function headingIndex(titles: string[], fragment: string): number {
  const ids = headingIds(titles);
  const label = fragment.normalize('NFC').trim().toLowerCase();
  const exact = ids.indexOf(label);
  if (exact >= 0) return exact;
  const literal = titles.findIndex(title => title.normalize('NFC').trim().toLowerCase() === label);
  if (literal >= 0) return literal;
  return /[\p{L}\p{M}\p{N}_-]/u.test(label) ? ids.indexOf(headingSlug(label)) : -1;
}
