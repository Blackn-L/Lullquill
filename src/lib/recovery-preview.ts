/**
 * Readable, bounded preview text for the recovery-draft dialog. This module
 * only formats what the dialog displays: recovery snapshots, restored drafts
 * and their storage keep the original Markdown untouched.
 */

/** Maximum number of visible characters shown before the ellipsis. */
export const RECOVERY_PREVIEW_MAX_LENGTH = 160;

/** Short replacement for an inline image whose pixels live inside the draft. */
export const EMBEDDED_IMAGE_PLACEHOLDER = '内嵌图片';

const IMAGE_LABEL_FALLBACK = '图片';
const DATA_IMAGE_PREFIX = 'data:image/';

function isWhitespace(char: string): boolean {
  return /\s/.test(char);
}

function isAsciiLetter(char: string): boolean {
  const code = char.charCodeAt(0);
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function htmlAttribute(tag: string, name: 'src' | 'alt'): string | null {
  const pattern = new RegExp(
    `(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\`]+))`,
    'i',
  );
  const match = pattern.exec(tag);
  if (!match) {
    return null;
  }
  return match[1] ?? match[2] ?? match[3] ?? '';
}

/** Decode the character references an HTML parser applies to an attribute value. */
function decodeHtmlCharacterReferences(value: string): string {
  if (!value.includes('&')) {
    return value;
  }
  const named: Record<string, string> = {
    amp: '&',
    colon: ':',
    sol: '/',
    semi: ';',
    comma: ',',
    period: '.',
    equals: '=',
    quest: '?',
    num: '#',
    percnt: '%',
    plus: '+',
    Tab: '\t',
    NewLine: '\n',
    nbsp: '\u00a0',
  };
  return value.replace(/&(?:#([0-9]+);?|#[xX]([0-9a-fA-F]+);?|([A-Za-z][A-Za-z0-9]+);)/g, (whole, decimal, hex, name) => {
    if (decimal || hex) {
      const codePoint = Number.parseInt(decimal ?? hex, decimal ? 10 : 16);
      if (!Number.isFinite(codePoint) || codePoint <= 0 || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) {
        return whole;
      }
      return String.fromCodePoint(codePoint);
    }
    return named[String(name)] ?? whole;
  });
}

function embeddedImageLabel(alt: string | null | undefined): string {
  const label = (alt ?? '').trim();
  return label || IMAGE_LABEL_FALLBACK;
}

function markdownImagePlaceholder(alt: string | null | undefined): string {
  return `![${embeddedImageLabel(alt)}](${EMBEDDED_IMAGE_PLACEHOLDER})`;
}

/**
 * Linear scan for HTML `<img>` tags. Quoted attribute values are consumed as a
 * unit, so a `>` inside alt text cannot close the tag early. A lone opening
 * `<img` with no closing `>` is copied once with the remaining input instead of
 * rescanning the tail for every candidate.
 */
function sanitizeHtmlImages(source: string): string {
  const parts: string[] = [];
  const lower = source.toLowerCase();
  const length = source.length;
  let cursor = 0;

  while (cursor < length) {
    const start = lower.indexOf('<img', cursor);
    if (start < 0) {
      parts.push(source.slice(cursor));
      break;
    }
    const afterName = start + 4;
    if (afterName < length) {
      const boundary = source[afterName];
      if (isAsciiLetter(boundary)) {
        // `<image` or `<imgs`: not an img element boundary. Keep scanning.
        parts.push(source.slice(cursor, afterName));
        cursor = afterName;
        continue;
      }
      if (boundary >= '0' && boundary <= '9') {
        parts.push(source.slice(cursor, afterName));
        cursor = afterName;
        continue;
      }
      if (boundary === '_') {
        parts.push(source.slice(cursor, afterName));
        cursor = afterName;
        continue;
      }
    } else {
      parts.push(source.slice(cursor));
      break;
    }

    let index = afterName;
    let quote: '"' | "'" | null = null;
    let closed = -1;
    while (index < length) {
      const character = source[index];
      if (quote) {
        if (character === quote) {
          quote = null;
        }
      } else if (character === '"' || character === "'") {
        quote = character;
      } else if (character === '>') {
        closed = index;
        break;
      }
      index += 1;
    }
    if (closed < 0) {
      // No later tag can close either: this scan already passed every `>`.
      parts.push(source.slice(cursor));
      break;
    }

    const tag = source.slice(start, closed + 1);
    const rawSrc = htmlAttribute(tag, 'src');
    const decodedSrc = rawSrc === null ? null : decodeHtmlCharacterReferences(rawSrc).trim();
    parts.push(source.slice(cursor, start));
    if (decodedSrc !== null && decodedSrc.toLowerCase().startsWith(DATA_IMAGE_PREFIX)) {
      parts.push(markdownImagePlaceholder(htmlAttribute(tag, 'alt')));
    } else if (rawSrc !== null && /data:image\/|;base64,/i.test(rawSrc)) {
      // Conservatively never forward a raw data-image-like attribute if its
      // character references could not be decoded confidently.
      parts.push(markdownImagePlaceholder(htmlAttribute(tag, 'alt')));
    } else {
      parts.push(tag);
    }
    cursor = closed + 1;
  }

  return parts.join('');
}

/**
 * Parse `![alt](destination "title")` starting at `start` in linear time.
 * Returns the exclusive end offset and alt text only for an inline data-image
 * destination. On a syntax failure `skipTo` is the earliest position from
 * which another candidate could still succeed; every `![` before the first
 * unmatched `]` would share the same alt boundary and the same failure.
 */
function parseMarkdownDataImage(
  source: string,
  start: number,
): { ok: true; end: number; alt: string } | { ok: false; skipTo: number } {
  const length = source.length;
  const altClose = source.indexOf(']', start + 2);
  if (altClose < 0) {
    return { ok: false, skipTo: length };
  }
  if (source[altClose + 1] !== '(') {
    return { ok: false, skipTo: altClose + 1 };
  }
  const alt = source.slice(start + 2, altClose);
  let index = altClose + 2;
  while (index < length && isWhitespace(source[index])) {
    index += 1;
  }
  if (index >= length) {
    return { ok: false, skipTo: length };
  }

  const lowerTail = source.slice(index, index + DATA_IMAGE_PREFIX.length).toLowerCase();
  if (source[index] === '<') {
    const destinationClose = source.indexOf('>', index + 1);
    if (destinationClose < 0) {
      // No later Markdown candidate can close this angle destination either.
      return { ok: false, skipTo: length };
    }
    const inner = source.slice(index + 1, destinationClose).trimStart();
    if (!inner.toLowerCase().startsWith(DATA_IMAGE_PREFIX)) {
      return { ok: false, skipTo: altClose + 1 };
    }
    index = destinationClose + 1;
  } else if (lowerTail === DATA_IMAGE_PREFIX) {
    index += DATA_IMAGE_PREFIX.length;
    while (index < length && !isWhitespace(source[index]) && source[index] !== ')') {
      index += 1;
    }
  } else {
    return { ok: false, skipTo: altClose + 1 };
  }

  // Optional title must be separated from the destination by whitespace.
  const beforeWhitespace = index;
  while (index < length && isWhitespace(source[index])) {
    index += 1;
  }
  if (index < length && source[index] === ')') {
    return { ok: true, end: index + 1, alt };
  }
  if (index === beforeWhitespace || index >= length) {
    return { ok: false, skipTo: altClose + 1 };
  }
  const opener = source[index];
  const closer = opener === '"' ? '"' : opener === "'" ? "'" : opener === '(' ? ')' : null;
  if (closer === null) {
    return { ok: false, skipTo: altClose + 1 };
  }
  const titleClose = source.indexOf(closer, index + 1);
  if (titleClose < 0) {
    return { ok: false, skipTo: length };
  }
  index = titleClose + 1;
  while (index < length && isWhitespace(source[index])) {
    index += 1;
  }
  if (source[index] !== ')') {
    return { ok: false, skipTo: altClose + 1 };
  }
  return { ok: true, end: index + 1, alt };
}

function sanitizeMarkdownDataImages(source: string): string {
  const parts: string[] = [];
  const length = source.length;
  let cursor = 0;
  while (cursor < length) {
    const start = source.indexOf('![', cursor);
    if (start < 0) {
      parts.push(source.slice(cursor));
      break;
    }
    const parsed = parseMarkdownDataImage(source, start);
    parts.push(source.slice(cursor, start));
    if (!parsed.ok) {
      if (parsed.skipTo >= length) {
        parts.push(source.slice(start));
        break;
      }
      // Keep the failed prefix and continue at the earliest possible later candidate.
      parts.push(source.slice(start, parsed.skipTo));
      cursor = parsed.skipTo;
      continue;
    }
    parts.push(markdownImagePlaceholder(parsed.alt));
    cursor = parsed.end;
  }
  return parts.join('');
}

/**
 * Replace any remaining literal base64 image URI (reference definitions,
 * malformed brackets, ...) with the short placeholder. This is also a single
 * forward scan so a long malformed URI cannot make the excerpt formatting
 * super-linear.
 */
function sanitizeLeftoverDataImages(source: string): string {
  const lower = source.toLowerCase();
  const parts: string[] = [];
  const length = source.length;
  let cursor = 0;
  let searchFrom = 0;
  while (searchFrom < length) {
    const start = lower.indexOf(DATA_IMAGE_PREFIX, searchFrom);
    if (start < 0) {
      break;
    }
    let index = start + DATA_IMAGE_PREFIX.length;
    let endOfHeader = index;
    while (endOfHeader < length && !isWhitespace(source[endOfHeader]) && !`"')`.includes(source[endOfHeader])) {
      endOfHeader += 1;
    }
    const header = lower.slice(index, endOfHeader);
    const marker = header.indexOf(';base64,');
    if (marker >= 0) {
      let payloadEnd = endOfHeader;
      // Base64 may include any of these characters; punctuation ending the URI
      // is the only boundary needed for a bounded, readable preview.
      while (payloadEnd < length && /[A-Za-z0-9+/=_-]/.test(source[payloadEnd])) {
        payloadEnd += 1;
      }
      parts.push(source.slice(cursor, start), EMBEDDED_IMAGE_PLACEHOLDER);
      cursor = payloadEnd;
      searchFrom = payloadEnd;
      continue;
    }
    // The whole non-delimited token was already examined. Later literal
    // `data:image/` fragments inside it cannot introduce a `;base64,` marker
    // that this header scan missed, so skip the token instead of rescanning
    // its suffixes.
    searchFrom = endOfHeader;
  }
  if (cursor < length) {
    parts.push(source.slice(cursor));
  }
  return parts.length === 0 ? source : parts.join('');
}

/**
 * Format a recovery draft excerpt for display:
 * 1. collapse inline data images (Markdown or raw HTML) to a readable placeholder;
 * 2. fold all whitespace runs into single spaces and trim;
 * 3. truncate to `maxLength` Unicode code points (never splitting a surrogate
 *    pair) and append an ellipsis only when something was actually cut.
 *
 * Empty, whitespace-only and non-string input yields an empty string.
 */
export function formatRecoveryPreview(
  content: string | null | undefined,
  maxLength: number = RECOVERY_PREVIEW_MAX_LENGTH,
): string {
  if (typeof content !== 'string' || content.length === 0) {
    return '';
  }
  const sanitized = sanitizeLeftoverDataImages(sanitizeMarkdownDataImages(sanitizeHtmlImages(content)));
  const normalized = sanitized.replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return '';
  }
  const limit = Number.isFinite(maxLength)
    ? Math.max(0, Math.trunc(maxLength))
    : RECOVERY_PREVIEW_MAX_LENGTH;
  const characters = Array.from(normalized);
  if (characters.length <= limit) {
    return normalized;
  }
  if (limit === 0) {
    return '…';
  }
  // Drop whitespace exposed at the cut so the ellipsis hugs the last visible word.
  const head = characters.slice(0, limit).join('').replace(/\s+$/u, '');
  return `${head}…`;
}
