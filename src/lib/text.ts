/**
 * Text statistics shared by the rich editor and source mode.
 *
 * - Every CJK ideograph / kana / hangul syllable counts as one word.
 * - A contiguous run of Latin letters and digits counts as one word.
 * - Whitespace and punctuation are not words.
 * - `chars` counts every non-whitespace code point.
 */
export interface TextStats {
  words: number;
  chars: number;
}

const WORD_PATTERN =
  /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}|[\p{Script=Latin}\p{N}]+/gu;

export function countTextStats(text: string): TextStats {
  if (!text) {
    return { words: 0, chars: 0 };
  }

  let words = 0;
  for (const _match of text.matchAll(WORD_PATTERN)) {
    words += 1;
  }

  let chars = 0;
  for (const char of text) {
    if (!/\s/u.test(char)) {
      chars += 1;
    }
  }

  return { words, chars };
}

export function formatStats(stats: TextStats): string {
  return `字数 ${stats.words} · 字符 ${stats.chars}`;
}
