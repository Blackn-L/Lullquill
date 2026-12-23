import { describe, expect, it } from 'vitest';
import {
  defaultSaveFileName,
  dirNameFromPath,
  fileNameFromPath,
  formatMarkdownDestination,
  isExternalOpenableUrl,
  isRelativeImageSrc,
  isSafeEditorHref,
  normalizeImageSrc,
  normalizeLinkHref,
} from '../src/lib/url';

describe('normalizeLinkHref', () => {
  it('adds https:// to bare addresses', () => {
    expect(normalizeLinkHref('example.com/docs')).toEqual({ ok: true, value: 'https://example.com/docs' });
    expect(normalizeLinkHref('  www.example.com/a?b=1  ')).toEqual({ ok: true, value: 'https://www.example.com/a?b=1' });
    expect(normalizeLinkHref('example.com/a_(b)')).toEqual({ ok: true, value: 'https://example.com/a_(b)' });
  });

  it('keeps http(s), mailto and relative targets verbatim', () => {
    for (const value of [
      'https://example.com',
      'http://localhost:8080/a?b=1#c',
      'mailto:hello@example.com',
      '#section-1',
      '/docs/start',
      './notes/a.md',
      '../readme.md',
      '?q=markdown',
    ]) {
      expect(normalizeLinkHref(value)).toEqual({ ok: true, value });
    }
  });

  it('percent-encodes whitespace in absolute links so stored hrefs stay canonical', () => {
    expect(normalizeLinkHref('https://example.com/my page')).toEqual({ ok: true, value: 'https://example.com/my%20page' });
    expect(normalizeLinkHref('example.org/new page')).toEqual({ ok: true, value: 'https://example.org/new%20page' });
    expect(normalizeLinkHref('mailto:hello@example.com')).toEqual({ ok: true, value: 'mailto:hello@example.com' });
  });

  it('rejects empty addresses, incomplete http(s) targets and unsafe schemes', () => {
    expect(normalizeLinkHref('   ').ok).toBe(false);
    expect(normalizeLinkHref('https://').ok).toBe(false);
    expect(normalizeLinkHref('http:///path').ok).toBe(false);
    expect(normalizeLinkHref('javascript:alert(1)').ok).toBe(false);
    expect(normalizeLinkHref('data:text/html,<script>').ok).toBe(false);
    expect(normalizeLinkHref('file:///C:/secret.txt').ok).toBe(false);
    expect(normalizeLinkHref('vbscript:msgbox(1)').ok).toBe(false);
  });
});

describe('normalizeImageSrc', () => {
  it('accepts remote URLs, data:image and relative paths', () => {
    for (const value of [
      'https://example.com/a.png',
      'http://example.com/a.png?size=large',
      'data:image/png;base64,iVBORw0KGgo=',
      'data:image/svg+xml;charset=utf-8,<svg/>',
      './images/a.png',
      '../assets/logo.svg',
      'assets/a.png',
      'images/a.png',
      '/static/cover.webp',
    ]) {
      expect(normalizeImageSrc(value)).toEqual({ ok: true, value });
    }
  });

  it('trims surrounding whitespace', () => {
    expect(normalizeImageSrc('  assets/a.png  ')).toEqual({ ok: true, value: 'assets/a.png' });
  });

  it('rejects empty input, non-image data URIs and unsafe schemes', () => {
    expect(normalizeImageSrc('').ok).toBe(false);
    expect(normalizeImageSrc('data:text/html;base64,PHNjcmlwdD4=').ok).toBe(false);
    expect(normalizeImageSrc('javascript:alert(1)').ok).toBe(false);
    expect(normalizeImageSrc('file:///C:/a.png').ok).toBe(false);
    expect(normalizeImageSrc('https://').ok).toBe(false);
  });
});

describe('formatMarkdownDestination', () => {
  it('keeps ordinary URLs and balanced parentheses verbatim', () => {
    expect(formatMarkdownDestination('https://github.com')).toBe('https://github.com');
    expect(formatMarkdownDestination('https://en.wikipedia.org/wiki/Markdown_(disambiguation)')).toBe(
      'https://en.wikipedia.org/wiki/Markdown_(disambiguation)',
    );
    expect(formatMarkdownDestination('./images/a_(b).png')).toBe('./images/a_(b).png');
  });

  it('percent-encodes whitespace and unbalanced parentheses', () => {
    expect(formatMarkdownDestination('https://example.com/my page.png')).toBe('https://example.com/my%20page.png');
    expect(formatMarkdownDestination('https://example.com/a\tb')).toBe('https://example.com/a%09b');
    expect(formatMarkdownDestination('https://example.com/a(b')).toBe('https://example.com/a%28b');
    expect(formatMarkdownDestination('https://example.com/a)b')).toBe('https://example.com/a%29b');
    expect(formatMarkdownDestination('https://example.com/a)b(c')).toBe('https://example.com/a%29b%28c');
  });

  it('escapes angle brackets and trims', () => {
    expect(formatMarkdownDestination('  https://example.com/a<b>c  ')).toBe('https://example.com/a%3Cb%3Ec');
    expect(formatMarkdownDestination('   ')).toBe('');
  });
});

describe('URL safety helpers', () => {
  it('only lets http(s) and mailto reach the OS opener', () => {
    expect(isExternalOpenableUrl('https://github.com')).toBe(true);
    expect(isExternalOpenableUrl('http://localhost:3000/a')).toBe(true);
    expect(isExternalOpenableUrl('mailto:hi@example.com')).toBe(true);
    expect(isExternalOpenableUrl('file:///C:/Windows/System32/calc.exe')).toBe(false);
    expect(isExternalOpenableUrl('javascript:alert(1)')).toBe(false);
    expect(isExternalOpenableUrl('#anchor')).toBe(false);
    expect(isExternalOpenableUrl('./local.md')).toBe(false);
    expect(isExternalOpenableUrl('https://example.com/a b')).toBe(false);
  });

  it('allows safe editor links including relative targets', () => {
    expect(isSafeEditorHref('https://example.com/a_(b)')).toBe(true);
    expect(isSafeEditorHref('mailto:hi@example.com')).toBe(true);
    expect(isSafeEditorHref('#heading')).toBe(true);
    expect(isSafeEditorHref('./other.md')).toBe(true);
    expect(isSafeEditorHref('javascript:alert(1)')).toBe(false);
    expect(isSafeEditorHref('//evil.example')).toBe(false);
    expect(isSafeEditorHref('')).toBe(false);
  });

  it('identifies relative image sources', () => {
    expect(isRelativeImageSrc('./images/a.png')).toBe(true);
    expect(isRelativeImageSrc('assets/a.png')).toBe(true);
    expect(isRelativeImageSrc('https://example.com/a.png')).toBe(false);
    expect(isRelativeImageSrc('data:image/png;base64,AAAA')).toBe(false);
    expect(isRelativeImageSrc('//example.com/a.png')).toBe(false);
    expect(isRelativeImageSrc('')).toBe(false);
  });
});

describe('defaultSaveFileName', () => {
  it('ensures a .md suffix for untitled and extension-less names', () => {
    expect(defaultSaveFileName('未命名')).toBe('未命名.md');
    expect(defaultSaveFileName('   ')).toBe('未命名.md');
    expect(defaultSaveFileName('notes')).toBe('notes.md');
    expect(defaultSaveFileName('notes.md')).toBe('notes.md');
    expect(defaultSaveFileName('NOTES.MD')).toBe('NOTES.MD');
  });

  it('normalises other Markdown/text extensions to .md', () => {
    expect(defaultSaveFileName('README.markdown')).toBe('README.md');
    expect(defaultSaveFileName('draft.txt')).toBe('draft.md');
    expect(defaultSaveFileName('v1.2 notes')).toBe('v1.2 notes.md');
  });
});

describe('path helpers', () => {
  it('extracts display names from Windows and POSIX paths', () => {
    expect(fileNameFromPath('C:\\Users\\writer\\Documents\\笔记.md')).toBe('笔记.md');
    expect(fileNameFromPath('C:/Users/writer/Documents/notes.md')).toBe('notes.md');
    expect(fileNameFromPath('/home/writer/notes.md')).toBe('notes.md');
    expect(fileNameFromPath('README.md')).toBe('README.md');
  });

  it('extracts directories without trailing separators', () => {
    expect(dirNameFromPath('C:\\Users\\writer\\Documents\\笔记.md')).toBe('C:\\Users\\writer\\Documents');
    expect(dirNameFromPath('/home/writer/notes.md')).toBe('/home/writer');
    expect(dirNameFromPath('notes.md')).toBe('');
  });
});
