export interface NormalizeLinkResult {
  ok: boolean;
  value: string;
  error?: string;
}

export interface NormalizeImageResult {
  ok: boolean;
  value: string;
  error?: string;
}

const SCHEME_RE = /^([a-zA-Z][a-zA-Z0-9+.-]*):/;
const CONTROL_RE = /[\x00-\x1f\x7f]/;
const DOCUMENT_RE = /\.(?:md|markdown|mdown|mkd|txt)$/i;

/** Split before decoding so %23 in a file name never becomes a heading delimiter. */
export function parseDocumentLink(href: string): { path: string; fragment: string } | null {
  const value = href.trim();
  const hash = value.indexOf('#');
  const file = hash === -1 ? value : value.slice(0, hash);
  if (file && (!DOCUMENT_RE.test(file) || /[?:\\]/.test(file) || file.startsWith('/'))) return null;
  try {
    const path = decodeURIComponent(file);
    const fragment = hash === -1 ? '' : decodeURIComponent(value.slice(hash + 1)).trim();
    if (!path && !fragment) return null;
    // Check the decoded path too. Drive letters, UNC paths, URL schemes and
    // NTFS streams must never be interpreted as relative document names.
    if (path.startsWith('/') || /[:\\?]/.test(path) || CONTROL_RE.test(path) || CONTROL_RE.test(fragment)) {
      return null;
    }
    return { path, fragment };
  } catch {
    return null;
  }
}

export function isDocumentLink(href: string): boolean {
  return parseDocumentLink(href) !== null;
}

function encodeUrlWhitespace(value: string): string {
  return value.replace(/\s/g, char => {
    if (char === ' ') {
      return '%20';
    }
    if (char === '\t') {
      return '%09';
    }
    return '';
  });
}

/**
 * Normalise a link typed into the link dialog.
 * Bare addresses get `https://`; anchors and relative paths are kept verbatim.
 */
export function normalizeLinkHref(raw: string): NormalizeLinkResult {
  const input = raw.trim();
  if (!input) {
    return { ok: false, value: '', error: '请输入链接地址' };
  }
  if (CONTROL_RE.test(input) || input.startsWith('//') || input.includes('\\')) {
    return { ok: false, value: '', error: '请输入有效的链接地址' };
  }

  const scheme = input.match(SCHEME_RE);
  if (scheme) {
    const name = scheme[1].toLowerCase();
    if (name === 'http' || name === 'https' || name === 'mailto') {
      // A scheme without a target ("https://") is almost always a typo.
      if ((name === 'http' || name === 'https') && !/^https?:\/\/[^\s/?#]+/i.test(input)) {
        return { ok: false, value: '', error: '请输入完整的链接地址，例如 https://example.com' };
      }
      // Raw spaces are not valid in a Markdown destination or in the editor's
      // URL validator; encode them once here so the stored href is canonical.
      return { ok: true, value: encodeUrlWhitespace(input) };
    }
    return { ok: false, value: '', error: '不支持此链接协议，请使用 http、https 或 mailto' };
  }

  if (isDocumentLink(input)) {
    return { ok: true, value: encodeUrlWhitespace(input) };
  }
  // A damaged escape in a document link must not turn a local path into
  // a web address when applying the bare-host shortcut below.
  if (input.includes('%') && DOCUMENT_RE.test(input.split('#', 1)[0])) {
    return { ok: false, value: '', error: '请检查文档链接中的路径和编码' };
  }
  if (/^(#|\/|\.\/|\.\.\/|\?)/.test(input)) {
    return { ok: true, value: input };
  }

  return { ok: true, value: `https://${encodeUrlWhitespace(input)}` };
}

/**
 * Validate and lightly normalise an image address.
 * Remote http(s), inline `data:image/` and relative project paths are accepted.
 */
export function normalizeImageSrc(raw: string): NormalizeImageResult {
  const input = raw.trim();
  if (!input) {
    return { ok: false, value: '', error: '请输入图片地址' };
  }

  if (/^data:image\//i.test(input)) {
    return { ok: true, value: input };
  }

  const scheme = input.match(SCHEME_RE);
  if (scheme) {
    const name = scheme[1].toLowerCase();
    if (name === 'http' || name === 'https') {
      if (!/^https?:\/\/[^\s/?#]+/i.test(input)) {
        return { ok: false, value: '', error: '请输入完整的图片地址，例如 https://example.com/a.png' };
      }
      return { ok: true, value: input };
    }
    return { ok: false, value: '', error: '不支持此图片协议，请使用 http、https、data:image/ 或本地相对路径' };
  }

  return { ok: true, value: input };
}

function hasBalancedParentheses(value: string): boolean {
  let depth = 0;
  for (const char of value) {
    if (char === '(') {
      depth += 1;
    } else if (char === ')') {
      depth -= 1;
      if (depth < 0) {
        return false;
      }
    }
  }
  return depth === 0;
}

/**
 * Format a link/image destination so it survives a Markdown round trip.
 * Balanced parentheses are kept verbatim (CommonMark allows them); whitespace
 * is percent-encoded, and unbalanced parentheses / angle brackets are escaped.
 */
export function formatMarkdownDestination(raw: string): string {
  let destination = raw.trim();
  if (!destination) {
    return '';
  }
  destination = destination.replace(/\s/g, char => {
    if (char === ' ') {
      return '%20';
    }
    if (char === '\t') {
      return '%09';
    }
    return '';
  });
  if (!hasBalancedParentheses(destination)) {
    destination = destination.replace(/\(/g, '%28').replace(/\)/g, '%29');
  }
  return destination.replace(/</g, '%3C').replace(/>/g, '%3E');
}

/** Only these schemes may be handed to the operating system's URL opener. */
export function isExternalOpenableUrl(href: string): boolean {
  const value = href.trim();
  if (CONTROL_RE.test(value) || value.includes('\\')) return false;
  if (/^https?:\/\/[^\s]+$/i.test(value)) {
    return true;
  }
  return /^mailto:[^\s]+$/i.test(value);
}

/**
 * Links accepted by the editor schema. Relative targets are kept editable;
 * executable or unknown schemes are rejected.
 */
export function isSafeEditorHref(href: string): boolean {
  const value = href.trim();
  if (!value || CONTROL_RE.test(value) || value.includes('\\')) {
    return false;
  }
  if (isExternalOpenableUrl(value) || isDocumentLink(value)) {
    return true;
  }
  if (/^(#|\/(?!\/)|\.\/|\.\.\/|\?)/.test(value)) {
    return true;
  }
  return false;
}

/** True when an image src points at a project-relative file rather than a URL/data URI. */
export function isRelativeImageSrc(src: string): boolean {
  const value = src.trim();
  if (!value) {
    return false;
  }
  return !SCHEME_RE.test(value) && !value.startsWith('//') && !value.startsWith('#');
}

/** Extract the display name from a Windows or POSIX path. */
export function fileNameFromPath(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '');
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || trimmed || '未命名';
}

/** Default name proposed by the Save dialog. */
export function defaultSaveFileName(title: string): string {
  const base = title.trim() || '未命名';
  if (/\.md$/i.test(base)) {
    return base;
  }
  if (/\.(markdown|mdown|mkd|txt)$/i.test(base)) {
    return base.replace(/\.[^.]+$/, '.md');
  }
  return `${base}.md`;
}

/** Directory part of a path, without a trailing separator. */
export function dirNameFromPath(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '');
  const index = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'));
  if (index < 0) {
    return '';
  }
  return trimmed.slice(0, index);
}
