import { describe, expect, it } from 'vitest';
import {
  extractSourceHeadings,
  isInlineOnlyMarkdown,
  looksLikeMarkdown,
  normalizeMarkdown,
} from '../src/lib/markdown';

describe('normalizeMarkdown', () => {
  it('normalises CRLF / CR and gives non-empty documents one trailing LF', () => {
    expect(normalizeMarkdown('# 标题\r\n\r\n正文\r\n')).toBe('# 标题\n\n正文\n');
    expect(normalizeMarkdown('第一行\r第二行')).toBe('第一行\n第二行\n');
    expect(normalizeMarkdown('正文')).toBe('正文\n');
  });

  it('returns an empty string for empty or whitespace-only input', () => {
    expect(normalizeMarkdown('')).toBe('');
    expect(normalizeMarkdown('   \n\n\t\n')).toBe('');
  });

  it('collapses runs of blank lines outside fences and trims leading/trailing blanks', () => {
    const input = '\n\n\n第一段\n\n\n\n第二段\n   \n\t\n\n第三段\n\n\n\n';
    expect(normalizeMarkdown(input)).toBe('第一段\n\n第二段\n\n第三段\n');
  });

  it('is idempotent', () => {
    const input = '\n\n# 标题\n\n\n\n第一段\n\n\n```ts\nconst a = 1;\n\n\nconst b = 2;\n```\n\n\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n\n\n结尾';
    const once = normalizeMarkdown(input);
    expect(normalizeMarkdown(once)).toBe(once);
  });

  it('preserves blank lines, indentation, trailing spaces and long blank runs inside fenced code', () => {
    const code = '```rust\nfn main() {   \n    let a = 1;\n\n\n\n    let b = 2;\t\n}\n```';
    const input = `前言\n\n\n${code}\n\n\n\n后记\n\n\n`;
    const output = normalizeMarkdown(input);
    expect(output).toBe(`前言\n\n${code}\n\n后记\n`);
    expect(output).toContain('fn main() {   \n    let a = 1;\n\n\n\n    let b = 2;\t');
  });

  it('handles tilde fences and longer backtick fences, and preserves backtick-like content inside them', () => {
    const input = '~~~~md\n# not a heading\n\n\n\n```\ncode inside\n```\n~~~~\n\n\n\n段落\n\n\n';
    expect(normalizeMarkdown(input)).toBe('~~~~md\n# not a heading\n\n\n\n```\ncode inside\n```\n~~~~\n\n段落\n');
  });

  it('does not treat a backtick info string containing a backtick as a fence', () => {
    const input = '```foo`bar\n\n\n\n正文\n\n\n';
    expect(normalizeMarkdown(input)).toBe('```foo`bar\n\n正文\n');
  });

  it('cleans redundant blank lines emitted around serialized tables and still round-trips table rows', () => {
    const input = '前文\n\n\n\n| 名称 | 值 |\n| :--- | ---: |\n| A | 1 |\n\n\n\n后文\n\n\n';
    expect(normalizeMarkdown(input)).toBe('前文\n\n| 名称 | 值 |\n| :--- | ---: |\n| A | 1 |\n\n后文\n');
  });

  it('treats TipTap &nbsp; placeholder paragraphs as blank lines outside fences', () => {
    expect(normalizeMarkdown('结尾\n\n&nbsp;\n')).toBe('结尾\n');
    expect(normalizeMarkdown('第一段\n\n&nbsp;\n\n&nbsp;\n\n第二段\n')).toBe('第一段\n\n第二段\n');
    expect(normalizeMarkdown('```txt\n&nbsp;\n\n&nbsp;\n```\n')).toBe('```txt\n&nbsp;\n\n&nbsp;\n```\n');
    expect(normalizeMarkdown('&nbsp;')).toBe('');
  });

  it('leaves exactly one blank line between blocks produced by the Markdown manager', () => {
    const serializedByManager = '\n| a | b |\n| - | - |\n| 1 | 2 |\n\n\n\n后文\n\n\n';
    expect(normalizeMarkdown(serializedByManager)).toBe('| a | b |\n| - | - |\n| 1 | 2 |\n\n后文\n');
  });
});

describe('Markdown paste detection', () => {
  it('recognises strong block and inline signals', () => {
    expect(looksLikeMarkdown('# 标题')).toBe(true);
    expect(looksLikeMarkdown('- 第一项\n- 第二项')).toBe(true);
    expect(looksLikeMarkdown('1. first\n2. second')).toBe(true);
    expect(looksLikeMarkdown('- [ ] todo\n- [x] done')).toBe(true);
    expect(looksLikeMarkdown('> quote')).toBe(true);
    expect(looksLikeMarkdown('```rust\nfn main() {}\n```')).toBe(true);
    expect(looksLikeMarkdown('| a | b |\n| --- | :---: |\n| 1 | 2 |')).toBe(true);
    expect(looksLikeMarkdown('段落一\n\n---\n\n段落二')).toBe(true);
    expect(looksLikeMarkdown('这一句包含**加粗**文字')).toBe(true);
    expect(looksLikeMarkdown('这一句包含 ~~删除线~~ 文字')).toBe(true);
    expect(looksLikeMarkdown('这一句包含 `inline code`')).toBe(true);
    expect(looksLikeMarkdown('阅读 [GitHub](https://github.com) 文档')).toBe(true);
    expect(looksLikeMarkdown('![图](https://example.com/a.png)')).toBe(true);
    expect(looksLikeMarkdown('这是一个*斜体*词')).toBe(true);
  });

  it('does not misclassify ordinary prose', () => {
    expect(looksLikeMarkdown('')).toBe(false);
    expect(looksLikeMarkdown('今天天气很好，适合安静地写一点东西。')).toBe(false);
    expect(looksLikeMarkdown('一位工程师走进了咖啡馆，点了一杯美式。')).toBe(false);
    expect(looksLikeMarkdown('snake_case 和 camelCase 都是普通文本')).toBe(false);
    expect(looksLikeMarkdown('2 * 3 = 6')).toBe(false);
    expect(looksLikeMarkdown('邮箱是 name@example.com')).toBe(false);
    expect(looksLikeMarkdown('版本 v1.2.3 已发布')).toBe(false);
  });

  it('distinguishes inline-only Markdown from block syntax', () => {
    expect(isInlineOnlyMarkdown('**粗体**')).toBe(true);
    expect(isInlineOnlyMarkdown('阅读 [链接](https://example.com)')).toBe(true);
    expect(isInlineOnlyMarkdown('*斜体*')).toBe(true);
    expect(isInlineOnlyMarkdown('# 标题')).toBe(false);
    expect(isInlineOnlyMarkdown('- 列表项')).toBe(false);
    expect(isInlineOnlyMarkdown('**粗体**\n第二行')).toBe(false);
    expect(isInlineOnlyMarkdown('普通文字')).toBe(false);
  });
});

describe('extractSourceHeadings', () => {
  it('extracts ATX headings with levels, lines and offsets while ignoring fenced code', () => {
    const source = '# 标题\n\n正文\n\n```md\n# 代码里的井号不是标题\n```\n\n## 二级 ##\n### 三级\n';
    const headings = extractSourceHeadings(source);
    expect(headings).toEqual([
      { level: 1, text: '标题', line: 0, pos: 0 },
      { level: 2, text: '二级', line: 8, pos: source.indexOf('## 二级') },
      { level: 3, text: '三级', line: 9, pos: source.indexOf('### 三级') },
    ]);
  });

  it('returns no headings for plain text', () => {
    expect(extractSourceHeadings('没有标题\n#标签不是标题\n####### 七级不是标题')).toEqual([]);
  });
});
