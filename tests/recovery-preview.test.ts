import { describe, expect, it } from 'vitest';
import {
  EMBEDDED_IMAGE_PLACEHOLDER,
  RECOVERY_PREVIEW_MAX_LENGTH,
  formatRecoveryPreview,
} from '../src/lib/recovery-preview';

/** Long enough that any leak would dominate the 160-character excerpt. */
const LONG_PAYLOAD = 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo0NTY3ODkw'.repeat(4000);

describe('recovery preview: inline Markdown images', () => {
  it('replaces a short PNG data image with a readable placeholder that keeps the alt text', () => {
    const draft = '像素点：![像素点](data:image/png;base64,AAAA)';
    expect(formatRecoveryPreview(draft)).toBe(`像素点：![像素点](${EMBEDDED_IMAGE_PLACEHOLDER})`);
  });

  it('collapses SVG, JPEG and parameterised data images of any letter case', () => {
    const svg = 'PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPjwvc3ZnPg==';
    const jpeg = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/';
    expect(formatRecoveryPreview(`![矢量图](data:image/svg+xml;base64,${svg})`)).toBe(
      '![矢量图](内嵌图片)',
    );
    expect(formatRecoveryPreview(`![照片](data:image/jpeg;base64,${jpeg})`)).toBe(
      '![照片](内嵌图片)',
    );
    expect(
      formatRecoveryPreview('![动图](DATA:IMAGE/GIF;charset=utf-8;BASE64,R0lGODlhAQABAAAAACw=)'),
    ).toBe('![动图](内嵌图片)');
  });

  it('accepts angle-bracket destinations and drops an optional Markdown title', () => {
    expect(formatRecoveryPreview('![图标](<data:image/png;base64,AAAA>)')).toBe(
      '![图标](内嵌图片)',
    );
    expect(formatRecoveryPreview('![图标](data:image/png;base64,AAAA "截屏标题")')).toBe(
      '![图标](内嵌图片)',
    );
    expect(formatRecoveryPreview("![图标](data:image/png;base64,AAAA '截屏标题')")).toBe(
      '![图标](内嵌图片)',
    );
  });

  it('uses a readable fallback label when the Markdown alt text is empty', () => {
    expect(formatRecoveryPreview('![](data:image/png;base64,AAAA)')).toBe('![图片](内嵌图片)');
  });

  it('never leaks a huge base64 payload into the preview and keeps the text around it', () => {
    const draft = `开头 ![像素点](data:image/png;base64,${LONG_PAYLOAD}) 结尾`;
    const preview = formatRecoveryPreview(draft);
    expect(preview).toBe('开头 ![像素点](内嵌图片) 结尾');
    expect(preview).not.toContain('base64');
    expect(preview).not.toContain('data:image');
    expect(preview).not.toContain('QUJD');
    expect(preview.length).toBeLessThanOrEqual(RECOVERY_PREVIEW_MAX_LENGTH);
  });

  it('sanitises before truncating, so following prose stays visible instead of base64 filling the excerpt', () => {
    const draft = `${'前'.repeat(100)}![图](data:image/svg+xml;base64,${LONG_PAYLOAD})后记仍然可读`;
    const preview = formatRecoveryPreview(draft);
    expect(preview).toBe(`${'前'.repeat(100)}![图](内嵌图片)后记仍然可读`);
    expect(preview).not.toContain('base64');
    expect(preview).not.toContain('PHN2');
    expect(preview.endsWith('…')).toBe(false);
  });

  it('sanitises several embedded images in one draft independently', () => {
    const draft = `![一](data:image/png;base64,${LONG_PAYLOAD}) 和 ![二](<DATA:IMAGE/JPEG;BASE64,${LONG_PAYLOAD}>) 完`;
    expect(formatRecoveryPreview(draft)).toBe('![一](内嵌图片) 和 ![二](内嵌图片) 完');
  });
});

describe('recovery preview: raw HTML and safety net', () => {
  it('rewrites a raw HTML <img> with a data:image src into a readable placeholder', () => {
    const draft = `<p>图示：<img src="data:image/png;base64,${LONG_PAYLOAD}" alt="像素点" width="640"> 结束</p>`;
    const preview = formatRecoveryPreview(draft);
    expect(preview).toBe('<p>图示：![像素点](内嵌图片) 结束</p>');
    expect(preview).toContain('图示：');
    expect(preview).not.toContain('base64');
    expect(preview).not.toContain('data:image');
    expect(preview).not.toContain('QUJD');
    expect(preview).not.toContain('width=');
  });

  it('handles single-quoted, reordered, unquoted, self-closing and uppercase raw HTML attributes', () => {
    const svg = `<img alt='照片' src='data:image/svg+xml;base64,${LONG_PAYLOAD}' />`;
    expect(formatRecoveryPreview(svg)).toBe('![照片](内嵌图片)');

    const unquoted = `<img src=data:image/png;base64,${LONG_PAYLOAD} alt=示意图>`;
    expect(formatRecoveryPreview(unquoted)).toBe('![示意图](内嵌图片)');

    expect(formatRecoveryPreview('<IMG SRC="DATA:IMAGE/PNG;BASE64,AAAA">')).toBe(
      '![图片](内嵌图片)',
    );
    expect(formatRecoveryPreview('<img src="data:image/png;base64,AAAA" />')).toBe(
      '![图片](内嵌图片)',
    );
  });

  it('does not stop an HTML tag early at a quoted > inside alt text', () => {
    const draft = `<img alt="A > B" src="data:image/png;base64,${LONG_PAYLOAD}">尾注`;
    expect(formatRecoveryPreview(draft)).toBe('![A > B](内嵌图片)尾注');
  });

  it('leaves ordinary remote HTML images untouched', () => {
    const draft = '前言 <img src="https://example.com/pixel.png" alt="远程图"> 后记';
    expect(formatRecoveryPreview(draft)).toBe(draft);
  });

  it('falls back to the placeholder for data-image URIs outside inline Markdown image syntax', () => {
    const draft = `![像素点][shot]\n\n[shot]: data:image/png;base64,${LONG_PAYLOAD}`;
    const preview = formatRecoveryPreview(draft);
    expect(preview).toBe('![像素点][shot] [shot]: 内嵌图片');
    expect(preview).not.toContain('base64');
    expect(preview).not.toContain('QUJD');
  });
});

describe('recovery preview: ordinary drafts, whitespace and truncation', () => {
  it('preserves ordinary prose and Markdown formatting while folding whitespace', () => {
    const draft = [
      '# 周报标题',
      '',
      '第一段，保留 **重点**、*语气*、`code`、[链接](https://example.com) 与 ![远程图](https://example.com/a.png)。',
      '',
      '- 列表项一',
      '- 列表项二',
      '',
      '> 引用',
    ].join('\n');
    expect(formatRecoveryPreview(draft)).toBe(
      '# 周报标题 第一段，保留 **重点**、*语气*、`code`、[链接](https://example.com) 与 ![远程图](https://example.com/a.png)。 - 列表项一 - 列表项二 > 引用',
    );
  });

  it('collapses runs of spaces, tabs and newlines and trims the edges', () => {
    expect(formatRecoveryPreview('  第一行\n\n  第二行\t\t第三行  \r\n第四行  ')).toBe(
      '第一行 第二行 第三行 第四行',
    );
  });

  it('returns an empty string for empty, whitespace-only, null and undefined input', () => {
    expect(formatRecoveryPreview('')).toBe('');
    expect(formatRecoveryPreview('   \n\t\r\n  ')).toBe('');
    expect(formatRecoveryPreview(null)).toBe('');
    expect(formatRecoveryPreview(undefined)).toBe('');
  });

  it('does not mutate or store the original draft', () => {
    const draft = `前 ![像素点](data:image/png;base64,${LONG_PAYLOAD}) 后`;
    const before = String(draft);
    void formatRecoveryPreview(draft);
    expect(draft).toBe(before);
    expect(draft).toContain(`data:image/png;base64,${LONG_PAYLOAD}`);
  });

  it('keeps an excerpt of exactly 160 characters unchanged and adds the ellipsis only on overflow', () => {
    expect(RECOVERY_PREVIEW_MAX_LENGTH).toBe(160);
    const exact = 'a'.repeat(160);
    expect(formatRecoveryPreview(exact)).toBe(exact);
    expect(formatRecoveryPreview(exact)).not.toContain('…');

    const below = 'a'.repeat(159);
    expect(formatRecoveryPreview(below)).toBe(below);

    const over = 'a'.repeat(161);
    expect(formatRecoveryPreview(over)).toBe(`${'a'.repeat(160)}…`);
  });

  it('counts Chinese characters as single visible characters at the boundary', () => {
    const exact = '字'.repeat(160);
    expect(formatRecoveryPreview(exact)).toBe(exact);
    const preview = formatRecoveryPreview('字'.repeat(161));
    expect(preview).toBe(`${'字'.repeat(160)}…`);
    expect(Array.from(preview)).toHaveLength(161);
  });

  it('truncates by Unicode code point so an emoji at the boundary is never split into a lone surrogate', () => {
    const draft = `${'a'.repeat(159)}😀b`;
    const preview = formatRecoveryPreview(draft);
    expect(preview).toBe(`${'a'.repeat(159)}😀…`);
    expect(Array.from(preview)).toHaveLength(161);
    // No unpaired high/low surrogate may remain (Array.from turns a valid pair
    // into one code point above U+FFFF, while a lone surrogate stays in D800-DFFF).
    const loneSurrogate = Array.from(preview).some(character => {
      const codePoint = character.codePointAt(0) as number;
      return codePoint >= 0xd800 && codePoint <= 0xdfff;
    });
    expect(loneSurrogate).toBe(false);
    expect(preview).toContain('😀');
  });

  it('drops whitespace exposed at the cut so the ellipsis hugs the last visible character', () => {
    const draft = `${'a'.repeat(159)} b`;
    expect(formatRecoveryPreview(draft)).toBe(`${'a'.repeat(159)}…`);
  });

  it('truncates long plain drafts to 160 characters plus an ellipsis', () => {
    const preview = formatRecoveryPreview(`${'文'.repeat(200)}尾`);
    expect(preview).toBe(`${'文'.repeat(160)}…`);
    expect(Array.from(preview)).toHaveLength(161);
  });
});

describe('recovery preview: character-reference and malformed-input hardening', () => {
  it('decodes HTML character references before deciding whether an img src is an embedded data image', () => {
    const payload = LONG_PAYLOAD;
    expect(formatRecoveryPreview(`前 <img src="&#100;ata:image/png;base64,${payload}" alt="图"> 后`)).toBe(
      '前 ![图](内嵌图片) 后',
    );
    expect(formatRecoveryPreview(`前 <img src="&#x64;ata:image/svg+xml;base64,${payload}" alt="矢量"> 后`)).toBe(
      '前 ![矢量](内嵌图片) 后',
    );
    expect(formatRecoveryPreview(`前 <IMG SRC="data&colon;image/jpeg;base64,${payload}" ALT='照片'> 后`)).toBe(
      '前 ![照片](内嵌图片) 后',
    );
    for (const preview of [
      formatRecoveryPreview(`前 <img src="&#100;ata:image/png;base64,${payload}" alt="图"> 后`),
      formatRecoveryPreview(`前 <img src="&#x64;ata:image/svg+xml;base64,${payload}" alt="矢量"> 后`),
    ]) {
      expect(preview).not.toContain('base64');
      expect(preview).not.toContain('<img');
      expect(preview).not.toContain('&#');
    }
  });

  it('keeps ordinary remote images and non-image text untouched even when entities are present', () => {
    const remote = '<img src="https://example.com/a.png?x=1&amp;y=2" alt="远程 &amp; 图片">';
    expect(formatRecoveryPreview(remote)).toBe(remote);
    expect(formatRecoveryPreview('Tom &amp; Jerry')).toBe('Tom &amp; Jerry');
  });

  it('formats adversarial unclosed image fragments in linear time without leaking or throwing', () => {
    const malformed = [
      '!['.repeat(20000),
      '<img '.repeat(20000),
      '<img src="data:image/png;base64,AAAA" '.repeat(20000),
    ];
    for (const draft of malformed) {
      const started = performance.now();
      const preview = formatRecoveryPreview(draft);
      const elapsed = performance.now() - started;
      const length = Array.from(preview).length;
      expect(length === RECOVERY_PREVIEW_MAX_LENGTH || length === RECOVERY_PREVIEW_MAX_LENGTH + 1).toBe(true);
      expect(preview.endsWith('…')).toBe(true);
      // The previous backtracking patterns took seconds on the largest case;
      // the single-pass scanner stays in the low milliseconds even on slow CI.
      expect(elapsed, `${draft.slice(0, 12)} took ${elapsed.toFixed(1)}ms`).toBeLessThan(1500);
    }
  });

  it('handles many complete embedded images without quadratic rescanning', () => {
    const draft = '<img src="data:image/png;base64,AAAA">'.repeat(5000) + '尾注';
    const started = performance.now();
    // Raise only the display cap so every rewritten placeholder and the final
    // prose can be inspected; the default 160-character cap still applies in UI.
    const preview = formatRecoveryPreview(draft, draft.length);
    const elapsed = performance.now() - started;
    expect(preview.endsWith('尾注')).toBe(true);
    expect(preview).toBe('![图片](内嵌图片)'.repeat(5000) + '尾注');
    expect(preview).not.toContain('base64');
    expect(elapsed).toBeLessThan(1500);
  });
});
