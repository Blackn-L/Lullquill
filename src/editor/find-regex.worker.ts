import type { FindMatch } from './search';
import type { RegexRequest, RegexResult } from './find-regex';

// Bound the amount of data cloned back to the UI and the number of highlights
// and ProseMirror steps. Never return a partial set for Replace All.
const MAX_MATCHES = 2000;
const MAX_CAPTURE_UNITS = 2_000_000;

function scan({ runs, query, caseSensitive, wholeWord }: RegexRequest): RegexResult {
  const flags = caseSensitive ? 'gmu' : 'gimu';
  let pattern: RegExp;
  try {
    pattern = new RegExp(query, flags);
    if (wholeWord) {
      // Apply boundaries to the entire alternation, without shifting $1 etc.
      const word = String.raw`[\p{L}\p{N}_]`;
      pattern = new RegExp(`(?<!${word})(?:${query})(?!${word})`, flags);
    }
  } catch {
    return { error: '正则表达式无效，请检查括号、转义和量词' };
  }

  const matches: FindMatch[] = [];
  let captureUnits = 0;
  let sawEmpty = false;
  for (const run of runs) {
    // matchAll advances by a full Unicode code point on empty matches.
    for (const match of run.text.matchAll(pattern)) {
      if (!match[0].length) {
        sawEmpty = true;
        continue;
      }
      if (matches.length >= MAX_MATCHES) {
        return { error: `匹配超过 ${MAX_MATCHES} 处，请缩小查找范围` };
      }
      for (const capture of match) captureUnits += 16 + (capture?.length ?? 0);
      if (captureUnits > MAX_CAPTURE_UNITS) {
        return { error: '捕获内容过多，请缩小查找范围' };
      }
      const from = run.from + match.index;
      matches.push({ from, to: from + match[0].length, captures: [...match], groups: match.groups });
    }
  }
  if (sawEmpty && !matches.length) return { error: '仅匹配空位置，请指定要查找的文字' };
  return { matches };
}

self.onmessage = (event: MessageEvent<RegexRequest>) => {
  self.postMessage(scan(event.data));
};
