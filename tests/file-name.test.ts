import { describe, expect, it } from 'vitest';
import {
  MARKDOWN_EXTENSIONS,
  MARKDOWN_FILE_NAME_MAX_LENGTH,
  replaceFileNameInPath,
  suggestedMarkdownFileName,
  validateMarkdownFileName,
} from '../src/lib/file-name';

const CJK = /[\u3400-\u9fff]/;

function expectValid(raw: string) {
  const result = validateMarkdownFileName(raw);
  expect(result, `expected valid: ${JSON.stringify(raw)}`).toEqual({ ok: true, value: raw });
}

function expectInvalid(raw: string, pattern?: RegExp) {
  const result = validateMarkdownFileName(raw);
  const label = `expected invalid: ${JSON.stringify(raw)}`;
  expect(result.ok, label).toBe(false);
  if (result.ok) throw new Error('unreachable');
  expect(result.error, label).toMatch(CJK);
  if (pattern) expect(result.error, label).toMatch(pattern);
  expect(Object.keys(result).sort()).toEqual(['error', 'ok']);
}

describe('MARKDOWN_EXTENSIONS', () => {
  it('lists exactly the supported Markdown extensions in canonical order', () => {
    expect(MARKDOWN_EXTENSIONS).toEqual(['md', 'markdown', 'mdown', 'mkd', 'txt']);
  });
});

describe('validateMarkdownFileName: accepted names', () => {
  it('accepts every supported extension in any ASCII case and returns the raw name', () => {
    for (const extension of MARKDOWN_EXTENSIONS) {
      expectValid(`notes.${extension}`);
      expectValid(`notes.${extension.toUpperCase()}`);
      expectValid(`周报 2026.${extension[0].toUpperCase()}${extension.slice(1)}`);
    }
    expectValid('README.MdOwN');
    expectValid('plain.TXT');
  });

  it('allows internal dots, leading-dot stems, hidden names and uppercase extensions', () => {
    expectValid('.draft.md');
    expectValid('.notes.markdown');
    expectValid('.draft.MD');
    expectValid('my.draft.md');
    expectValid('report.v1.2.txt');
    expectValid('a..md');
    expectValid('..md');
    expectValid('a.b.c.mkd');
  });

  it('allows internal spaces, Unicode and emoji without rewriting the value', () => {
    expectValid('我的 笔记 2026.md');
    expectValid('年度  总结.md');
    expectValid('周报\u30002026.md');
    expectValid('📝 草稿.txt');
    expectValid('Résumé final.markdown');
    expectValid('notes (final) [v2].md');
    expectValid('文档？全角符号＊.md');
  });

  it('allows names that merely resemble Windows reserved device names', () => {
    for (const name of [
      'CONSOLE.md',
      'CONIN.md',
      'CONOUT.md',
      'COM.md',
      'COM10.md',
      'LPT10.md',
      'COM123.md',
      'LPT0x.md',
      'AUXILIARY.txt',
      'PRINTER.md',
      'notes.CON.md',
      '备份_NUL.md',
      'null.md',
      'auxiliary.txt',
    ]) {
      expectValid(name);
    }
  });

  it('counts UTF-16 code units on Windows, including the extension', () => {
    expect(MARKDOWN_FILE_NAME_MAX_LENGTH).toBe(255);
    expect('a'.repeat(252) + '.md').toHaveLength(255);
    expectValid('a'.repeat(252) + '.md');
    for (const stem of ['中'.repeat(252), '😀'.repeat(126)]) {
      expect(validateMarkdownFileName(stem + '.md', 'windows').ok).toBe(true);
      expect(validateMarkdownFileName(stem + 'a.md', 'windows').ok).toBe(false);
      expect(suggestedMarkdownFileName('# ' + stem + '😀', '未命名', 'windows')).toBe(stem + '.md');
    }
  });

  it.each(['macos', 'linux'] as const)('counts UTF-8 bytes on %s and fits H1 suggestions', platform => {
    for (const stem of ['中'.repeat(84), '😀'.repeat(63)]) {
      expect(validateMarkdownFileName(stem + '.md', platform).ok).toBe(true);
      expect(validateMarkdownFileName(stem + '中.md', platform)).toMatchObject({
        ok: false, error: expect.stringMatching(/255.*字节.*258/),
      });
      expect(suggestedMarkdownFileName('# ' + stem + '😀', '未命名', platform)).toBe(stem + '.md');
    }
    const mixed = 'a' + '😀'.repeat(62);
    expect(suggestedMarkdownFileName('# ' + mixed + '😀', '未命名', platform)).toBe(mixed + '.md');
  });
});

describe('validateMarkdownFileName: blank and whitespace', () => {
  it('rejects empty and whitespace-only names', () => {
    for (const raw of ['', ' ', '     ', '\t', '\n', '\r\n', '\u00a0', '\u3000', '\u2003\u2003', '\u2028']) {
      expectInvalid(raw, /空白/);
    }
  });

  it('never trims leading or trailing Unicode whitespace', () => {
    for (const raw of [
      ' notes.md',
      'notes.md ',
      '  notes.md',
      'notes.md  ',
      '\tnotes.md',
      'notes.md\t',
      '\nnotes.md',
      'notes.md\n',
      '\u00a0notes.md',
      'notes.md\u00a0',
      '\u3000notes.md',
      'notes.md\u3000',
      '\u2003notes.md',
      'notes.md\u2003',
      '\u2009notes.md',
      'notes.md\u2009',
      '  notes.md  ',
    ]) {
      expectInvalid(raw, /开头或结尾/);
    }
  });
});

describe('validateMarkdownFileName: dots', () => {
  it('rejects the single-dot and double-dot directory names', () => {
    expectInvalid('.', /不能是/);
    expectInvalid('..', /不能是/);
  });

  it('rejects any name ending with a dot', () => {
    for (const raw of ['a.', 'notes.md.', 'notes..', '...', 'a.b.', '周报.']) {
      expectInvalid(raw, /结尾/);
    }
  });

  it('requires the last dot to exist and be after index 0 with a supported extension', () => {
    for (const raw of ['README', 'notes', '便签', 'notes md']) {
      expectInvalid(raw, /扩展名/);
    }
    for (const raw of ['.md', '.MD', '.markdown', '.mdown', '.mkd', '.txt', '.MdOwN', '.gitignore']) {
      expectInvalid(raw, /前必须有非空的文件名/);
    }
    for (const raw of [
      'notes.md5',
      'notes.mdx',
      'notes.md.tmp',
      'notes.htm',
      'notes.html',
      'notes.pdf',
      'archive.tar.gz',
      'notes.MD5',
      'notes. md',
      'notes.markdownx',
      'notes.txt1',
      'notes.文档',
      'notes.md\u200b',
      // U+212A KELVIN SIGN lowercases to "k" in Unicode, but extension folding is ASCII-only.
      'notes.m\u212ad',
      'notes.md.',
    ]) {
      if (raw === 'notes.md.') {
        expectInvalid(raw, /结尾/);
      } else {
        expectInvalid(raw, /扩展名/);
      }
    }
  });
});

describe('validateMarkdownFileName: forbidden characters', () => {
  it('rejects both path separators and therefore any directory component', () => {
    for (const raw of ['a/b.md', '/a.md', 'notes/子目录/a.md', 'a\\b.md', 'C:\\notes\\a.md', 'C:/notes/a.md', '..\\a.md']) {
      expectInvalid(raw, /路径分隔符/);
    }
  });

  it('rejects every Windows-reserved punctuation character anywhere in the name', () => {
    for (const char of [':', '*', '?', '"', '<', '>', '|']) {
      expectInvalid(`a${char}b.md`, /保留字符/);
      expectInvalid(`a.md${char}`, /保留字符/);
      expectInvalid(`${char}a.txt`, /保留字符/);
    }
    expectInvalid('C:notes.md', /保留字符/);
    expectInvalid('a:b.md', /保留字符/);
  });

  it('rejects C0 controls, DEL and C1 controls anywhere in the name', () => {
    for (const code of [0x00, 0x01, 0x07, 0x08, 0x09, 0x0a, 0x0d, 0x0b, 0x0c, 0x1b, 0x1f, 0x7f, 0x80, 0x85, 0x9f]) {
      expectInvalid(`a${String.fromCharCode(code)}b.md`, /控制字符/);
    }
    // Non-whitespace control characters are also rejected at the edges of the name.
    for (const code of [0x00, 0x01, 0x07, 0x1b, 0x1f, 0x7f, 0x80, 0x9f]) {
      expectInvalid(`${String.fromCharCode(code)}a.md`, /控制字符/);
      expectInvalid(`a.md${String.fromCharCode(code)}`, /控制字符/);
    }
    // Leading/trailing Unicode whitespace (including NEL) is reported as whitespace first.
    expectInvalid('\u0085a.md', /开头或结尾/);
    expectInvalid('a.md\u0085', /开头或结尾/);
  });
});

describe('validateMarkdownFileName: Windows reserved device names', () => {
  const reserved = [
    'CON', 'PRN', 'AUX', 'NUL', 'CONIN$', 'CONOUT$',
    ...Array.from({ length: 10 }, (_, digit) => `COM${digit}`),
    ...Array.from({ length: 10 }, (_, digit) => `LPT${digit}`),
  ];

  it('rejects every reserved base ignoring ASCII case, with any extension or extra dots', () => {
    for (const name of reserved) {
      expectInvalid(`${name}.md`, /保留设备名/);
      expectInvalid(`${name.toLowerCase()}.txt`, /保留设备名/);
      expectInvalid(`${name}.draft.md`, /保留设备名/);
      expectInvalid(`${name}.MD`, /保留设备名/);
    }
    for (const mixed of ['cOn.md', 'pRn.txt', 'aUx.markdown', 'nUl.mdown', 'conin$.md', 'ConOut$.TXT', 'cOm0.md', 'lPt9.md']) {
      expectInvalid(mixed, /保留设备名/);
    }
  });

  it('judges the base before the first dot and ignores trailing spaces in that base', () => {
    for (const raw of ['CON .md', 'NUL   .markdown', 'aux\u00a0.txt', 'COM1\u3000.md', 'conin$ .mkd', 'LPT9  .md']) {
      expectInvalid(raw, /保留设备名/);
    }
  });

  it('also rejects the superscript COM/LPT device variants reserved by Windows', () => {
    for (const raw of ['COM¹.md', 'COM².txt', 'COM³.markdown', 'LPT¹.md', 'lpt².MD', 'lpt³.md']) {
      expectInvalid(raw, /保留设备名/);
    }
  });

  it('does not treat names with additional characters as reserved devices', () => {
    for (const raw of ['COM¹⁰.md', 'COM10.md', 'LPT10.md', 'COM0x.md', 'CON1.md', 'NUL2.md', 'notes.CON.md']) {
      expectValid(raw);
    }
  });
});

describe('validateMarkdownFileName: length limit', () => {
  it('rejects names longer than 255 UTF-16 code units and reports the limit', () => {
    expectInvalid('a'.repeat(253) + '.md', /过长.*255/);
    expectInvalid('a'.repeat(254) + '.md', /过长.*255/);
    expectInvalid('中'.repeat(253) + '.md', /过长.*255/);
    // 127 astral emoji are only 130 code points, but 254 code units + ".md" = 257.
    expect('😀'.repeat(127) + '.md').toHaveLength(257);
    expectInvalid('😀'.repeat(127) + '.md', /过长.*255/);
  });

  it('checks the limit before later character rules without rewriting the input', () => {
    const raw = 'a'.repeat(253) + '?.md';
    expectInvalid(raw, /过长/);
  });
});

describe('replaceFileNameInPath', () => {
  it('replaces the last segment of Windows paths with backslashes', () => {
    expect(replaceFileNameInPath('C:\\Notes\\Sub\\A.md', 'B.md')).toBe('C:\\Notes\\Sub\\B.md');
    expect(replaceFileNameInPath('C:\\Notes\\Sub\\report.v1.final.md', '总结.txt')).toBe('C:\\Notes\\Sub\\总结.txt');
    expect(replaceFileNameInPath('\\\\server\\share\\notes\\A.md', 'B.md')).toBe('\\\\server\\share\\notes\\B.md');
  });

  it('preserves forward-slash and mixed separator styles exactly', () => {
    expect(replaceFileNameInPath('C:/Notes/Sub/A.md', 'B.md')).toBe('C:/Notes/Sub/B.md');
    expect(replaceFileNameInPath('C:\\Notes/Sub/A.md', 'B.md')).toBe('C:\\Notes/Sub/B.md');
    expect(replaceFileNameInPath('C:\\Notes\\\\Sub\\A.md', 'B.md')).toBe('C:\\Notes\\\\Sub\\B.md');
    expect(replaceFileNameInPath('//server/share/A.md', 'B.md')).toBe('//server/share/B.md');
  });

  it('handles drive roots, POSIX roots and trailing separators', () => {
    expect(replaceFileNameInPath('C:\\A.md', 'B.md')).toBe('C:\\B.md');
    expect(replaceFileNameInPath('C:/A.md', 'B.md')).toBe('C:/B.md');
    expect(replaceFileNameInPath('C:\\', 'B.md')).toBe('C:\\B.md');
    expect(replaceFileNameInPath('C:/', 'B.md')).toBe('C:/B.md');
    expect(replaceFileNameInPath('/A.md', 'B.md')).toBe('/B.md');
    expect(replaceFileNameInPath('/', 'B.md')).toBe('/B.md');
    expect(replaceFileNameInPath('/home/me/notes/', 'B.md')).toBe('/home/me/notes/B.md');
    expect(replaceFileNameInPath('C:\\Notes\\', 'B.md')).toBe('C:\\Notes\\B.md');
  });

  it('replaces POSIX paths, relative paths and bare file names', () => {
    expect(replaceFileNameInPath('/home/me/notes/guide.md', 'readme.markdown')).toBe('/home/me/notes/readme.markdown');
    expect(replaceFileNameInPath('A.md', 'B.md')).toBe('B.md');
    expect(replaceFileNameInPath('./A.md', 'B.md')).toBe('./B.md');
    expect(replaceFileNameInPath('../drafts/A.md', 'B.md')).toBe('../drafts/B.md');
    expect(replaceFileNameInPath('notes/周报.md', '新周报.md')).toBe('notes/新周报.md');
  });

  it('keeps Chinese names, spaces and emoji in the directory untouched', () => {
    expect(replaceFileNameInPath('C:\\Users\\me\\笔记 与 资料\\周报 2026.md', '年度 总结.markdown')).toBe(
      'C:\\Users\\me\\笔记 与 资料\\年度 总结.markdown',
    );
    expect(replaceFileNameInPath('/Users/me/项目 笔记/📝 草稿.txt', '定稿 第二版.txt')).toBe(
      '/Users/me/项目 笔记/定稿 第二版.txt',
    );
  });
});

describe('suggestedMarkdownFileName', () => {
  it('uses the first H1 and falls back when no usable H1 exists', () => {
    expect(suggestedMarkdownFileName('# 项目计划\n\n正文')).toBe('项目计划.md');
    expect(suggestedMarkdownFileName('\n\n# 标题 #\n\n正文')).toBe('标题.md');
    expect(suggestedMarkdownFileName('## 二级标题\n\n正文', '未命名')).toBe('未命名.md');
    expect(suggestedMarkdownFileName('#\n\n正文', '未命名')).toBe('未命名.md');
    expect(suggestedMarkdownFileName('', '未命名')).toBe('未命名.md');
  });

  it('does not mistake leading thematic breaks for YAML front matter', () => {
    expect(suggestedMarkdownFileName('---\n# 目录\n- [说明](a)\n---\n\n正文')).toBe('目录.md');
    expect(suggestedMarkdownFileName('---\n# 真正的标题\n---\n\n正文')).toBe('真正的标题.md');
    expect(suggestedMarkdownFileName('---\n\n# 标题\n\n正文')).toBe('标题.md');
  });

  it('ignores H1 markers in front matter, comments and fenced code', () => {
    const markdown = [
      '---',
      'title: Front matter',
      '# 不是正文标题',
      '---',
      '',
      '<!--',
      '# 不是可见标题',
      '-->',
      '',
      '```md',
      '# 不是代码标题',
      '```',
      '',
      '## 先出现二级标题',
      '',
      '# 真正的标题',
    ].join('\n');
    expect(suggestedMarkdownFileName(markdown)).toBe('真正的标题.md');
  });

  it('keeps the words of literal identifiers and strips actual HTML in a heading', () => {
    expect(suggestedMarkdownFileName('# <Static>')).toBe('Static.md');
    expect(suggestedMarkdownFileName('# List<T> <b>示例</b> <Panel>标题</Panel>')).toBe('List T 示例 标题.md');
    expect(suggestedMarkdownFileName('# <Data> 和 <Data>示例</Data>')).toBe('Data 和 示例.md');
    expect(suggestedMarkdownFileName('# <Title> <!-- </Title> -->')).toBe('Title.md');
    expect(suggestedMarkdownFileName('# <pre> 说明')).toBe('说明.md');
    expect(suggestedMarkdownFileName('# <script> 说明')).toBe('说明.md');
  });

  it('supports setext H1 headings', () => {
    expect(suggestedMarkdownFileName('主标题\n===\n\n正文')).toBe('主标题.md');
    expect(suggestedMarkdownFileName('主标题\n   =====   \n\n正文')).toBe('主标题.md');
  });

  it('cleans inline Markdown, entities and extension handling', () => {
    expect(suggestedMarkdownFileName('# **项目** `v1` [文档](https://example.com)')).toBe('项目 v1 文档.md');
    expect(suggestedMarkdownFileName('# ![封面](cover.png) &amp; 计划')).toBe('封面 & 计划.md');
    expect(suggestedMarkdownFileName('# Notes.md')).toBe('Notes.md');
    expect(suggestedMarkdownFileName('# Notes.markdown')).toBe('Notes.md');
    expect(suggestedMarkdownFileName('# C# 入门')).toBe('C# 入门.md');
    expect(suggestedMarkdownFileName('# v1.2')).toBe('v1.2.md');
  });

  it('removes Windows-invalid characters and trailing dots/spaces', () => {
    expect(suggestedMarkdownFileName('# Q1/Q2: 计划?')).toBe('Q1 Q2 计划.md');
    expect(suggestedMarkdownFileName('# A\\B <草稿> *重要*')).toBe('A B 草稿 重要.md');
    expect(suggestedMarkdownFileName('# 标题...   ')).toBe('标题.md');
    expect(suggestedMarkdownFileName('# ...')).toBe('未命名.md');
    expect(suggestedMarkdownFileName('# CON')).toBe('未命名.md');
    expect(suggestedMarkdownFileName('# NUL.md')).toBe('未命名.md');
  });

  it('keeps the final filename within 255 UTF-16 units without lone surrogates', () => {
    const long = suggestedMarkdownFileName(`# a${'😀'.repeat(140)}`);
    expect(long.length).toBeLessThanOrEqual(255);
    expect(long.endsWith('.md')).toBe(true);
    expect(long).not.toContain('\uFFFD');
    expect(long.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '').search(/[\uD800-\uDFFF]/)).toBe(-1);
  });
});
