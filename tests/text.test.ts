import { describe, expect, it } from 'vitest';
import { countTextStats, formatStats } from '../src/lib/text';

describe('countTextStats', () => {
  it('counts CJK characters individually and Latin/digit runs as one word each', () => {
    expect(countTextStats('你好，世界')).toEqual({ words: 4, chars: 5 });
    expect(countTextStats('Hello world')).toEqual({ words: 2, chars: 10 });
    expect(countTextStats('你好Lullquill世界')).toEqual({ words: 5, chars: 13 });
    expect(countTextStats('Rust 2024 版本')).toEqual({ words: 4, chars: 10 });
  });

  it('ignores whitespace and punctuation for words; characters are non-whitespace code points', () => {
    expect(countTextStats('  Hello,   world!  ')).toEqual({ words: 2, chars: 12 });
    expect(countTextStats('！？。，；：')).toEqual({ words: 0, chars: 6 });
    expect(countTextStats('')).toEqual({ words: 0, chars: 0 });
    expect(countTextStats(' \n\t\u3000 ')).toEqual({ words: 0, chars: 0 });
  });

  it('handles mixed scripts, digits and supplementary-plane characters', () => {
    expect(countTextStats('こんにちは世界')).toEqual({ words: 7, chars: 7 });
    expect(countTextStats('한국어 테스트')).toEqual({ words: 6, chars: 6 });
    expect(countTextStats('v0.1.0')).toEqual({ words: 3, chars: 6 });
    expect(countTextStats('Café déjà vu')).toEqual({ words: 3, chars: 10 });
    expect(countTextStats('𠀀a')).toEqual({ words: 2, chars: 2 });
  });

  it('formats stats for the status bar', () => {
    expect(formatStats({ words: 338, chars: 497 })).toBe('字数 338 · 字符 497');
  });
});
