export interface ChineseFormatOptions {
  spacing: boolean;
  punctuation: boolean;
  units: boolean;
}

/** Half-open UTF-16 offsets in the original text. Spaces have from === to. */
export interface FormatEdit {
  from: number;
  to: number;
  text: string;
}

const PUNCTUATION: Record<string, string> = {
  ',': '，', '.': '。', ':': '：', ';': '；', '?': '？', '!': '！',
};

const NUMBER = /\d+(?:,\d{3})*(?:\.\d+)?/g;
const UNIT = /(?:[kcmμµnu]?m[²³]?|[kmμµu]?g|m?l|[nmμµu]?s|min|h|[kmg]?hz|[kmgtp]?i?b(?:ps)?|px|pt|dpi|[km]?w(?:h)?|m?[va]|m?ah|°[cf]|℃|℉)(?!\w)/iy;
const MIXED = /(?:\p{Script=Han}\p{M}*(?=[\p{Script=Latin}\d])|[\p{Script=Latin}\d]\p{M}*(?=\p{Script=Han}))/gu;

// Consume the boundary before emails and domains so a failed match on a long
// ASCII word cannot restart at every letter. Exclude that prefix from the range.
const ADDRESS = /(?:(?:https?|ftp|file):\/\/|www\.|mailto:|data:image\/)[^\s<>"'，。！？；：、（）【】]+|(^|[^\w.+%-])[\w.+%-]+@[\w-]+(?:\.[\w-]+)+|(^|[^\w.-])(?:[\w-]+\.)+[a-z]{2,}(?:[/?#][^\s<>"'，。！？；：、（）【】]*)?/gi;
const FILE_TOKEN = /(?:[a-z]:[\\/])?[^\s<>"'“”‘’,;:?!，。！？；：、（）【】《》|\uFFFC]+/gi;
const RATE = /\d(?:[kcm]?m|[kmgt]?i?b)\/(?:s|h)(?![a-z])/i;

function protectedRanges(text: string) {
  const ranges = Array.from(text.matchAll(ADDRESS), match => ({
    from: match.index + (match[1] || match[2] ? 1 : 0),
    to: match.index + match[0].length,
  }));
  if (/[\\/.]/.test(text)) {
    for (const match of text.matchAll(FILE_TOKEN)) {
      const token = match[0];
      // Include unquoted local filenames, POSIX, drive and UNC paths. Keep
      // compound units such as 10MB/s and 60km/h available for spacing.
      const path = token.includes('\\') || (token.includes('/') && !RATE.test(token));
      if (path || (!token.includes('@') && /\.[a-z][\w-]{0,7}$/i.test(token))) {
        ranges.push({ from: match.index, to: match.index + token.length });
      }
    }
  }
  return ranges.sort((a, b) => a.from - b.from);
}

function chinesePunctuation(text: string, at: number): boolean {
  const left = text.slice(Math.max(0, at - 64), at);
  const right = text.slice(at + 1, at + 65);
  const char = text[at];
  if (char === '.' && (left.endsWith('.') || /^[.\d]/.test(right))) return false;
  if (char === '!' && right.startsWith('[')) return false;
  if (/[\p{Script=Han}”’」』）】》][ \t]*$/u.test(left) || /^[\p{Script=Han}“‘「『（【《]/u.test(right)) {
    return true;
  }
  // Sentence endings after e.g. “使用 API” or “重 1.5 kg”. English prose
  // elsewhere on the same line keeps its own punctuation.
  return /^(?:[ \t]*$|\n)/.test(right) &&
    /\p{Script=Han} *(?:[a-z]+[\d.]*|[\d.,:]+ *[a-z℃℉]*)$/iu.test(left);
}

export function textEdits(text: string, options: ChineseFormatOptions): FormatEdit[] {
  const edits: FormatEdit[] = [];
  if (options.spacing) {
    for (const match of text.matchAll(MIXED)) {
      const at = match.index + match[0].length;
      edits.push({ from: at, to: at, text: ' ' });
    }
  }
  if (options.units) {
    // Consume every number once, even when the unit check fails. Skip the
    // numeric tail of identifiers, clocks and versions.
    for (const match of text.matchAll(NUMBER)) {
      const previous = text[match.index - 1] ?? '';
      if (/[\w.]/.test(previous) || (previous === ':' && /\d/.test(text[match.index - 2]))) continue;
      const at = match.index + match[0].length;
      UNIT.lastIndex = at;
      if (UNIT.test(text)) edits.push({ from: at, to: at, text: ' ' });
    }
  }
  if (options.punctuation) {
    for (const match of text.matchAll(/[,.:;?!]/g)) {
      const at = match.index;
      if (chinesePunctuation(text, at)) {
        edits.push({ from: at, to: at + 1, text: PUNCTUATION[match[0]] });
      }
    }
  }
  if (!edits.length) return edits;

  edits.sort((a, b) => a.from - b.from);
  const protectedText = protectedRanges(text);
  let index = 0;
  return edits.filter(edit => {
    while (index < protectedText.length && protectedText[index].to <= edit.from) index++;
    return index === protectedText.length || edit.to <= protectedText[index].from;
  });
}
