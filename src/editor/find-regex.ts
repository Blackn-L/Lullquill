import type { FindMatch, FindOptions, SearchRun } from './search';

export interface RegexRequest extends FindOptions {
  readonly runs: readonly SearchRun[];
  readonly query: string;
}

export type RegexResult = { matches: FindMatch[] } | { error: string };

const UNAVAILABLE = '无法启动正则查找，请切换到普通查找';

/** One disposable worker per settled query. Cancelling also discards queued messages. */
export function startRegexSearch(request: RegexRequest, receive: (result: RegexResult) => void): () => void {
  let worker: Worker | undefined;
  let cancelled = false;
  let timer = window.setTimeout(() => {
    if (request.query.length > 2048) {
      finish({ error: '正则表达式过长，请缩短至 2048 个字符以内' });
      return;
    }
    try {
      worker = new Worker(new URL('./find-regex.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<RegexResult>) => finish(event.data);
      worker.onerror = () => finish({ error: UNAVAILABLE });
      worker.onmessageerror = () => finish({ error: UNAVAILABLE });
      timer = window.setTimeout(() => finish({ error: '正则查找超时，请简化表达式' }), 1000);
      worker.postMessage(request);
    } catch {
      finish({ error: UNAVAILABLE });
    }
  }, 70);

  function cancel(): void {
    cancelled = true;
    window.clearTimeout(timer);
    worker?.terminate();
  }

  function finish(result: RegexResult): void {
    if (cancelled) return;
    cancel();
    receive(result);
  }

  return cancel;
}

const MAX_EXPANDED_UNITS = 2_000_000;

/** Preview and commit use the same expansion, including optional unmatched groups.
 * Reject excessive amplification before joining any large strings or editing.
 */
export function expandReplacement(match: FindMatch, template: string): string | null {
  const { captures, groups } = match;
  if (!captures) return template;
  if (template.length > 4096) return null;

  let length = 0;
  const parts: string[] = [];
  let cursor = 0;
  for (const token of template.matchAll(/\$(\$|&|\d{1,2}|<[^<>]*>)/g)) {
    const prefix = template.slice(cursor, token.index);
    const key = token[1];
    let value = token[0];
    if (key === '$') value = '$';
    else if (key === '&') value = captures[0]!;
    else if (key.startsWith('<')) {
      const name = key.slice(1, -1);
      if (groups && Object.hasOwn(groups, name)) value = groups[name] ?? '';
    } else if (Number(key) < captures.length) {
      value = captures[Number(key)] ?? '';
    } else if (key.length === 2 && Number(key[0]) < captures.length) {
      value = (captures[Number(key[0])] ?? '') + key[1];
    }
    length += prefix.length + value.length;
    if (length > MAX_EXPANDED_UNITS) return null;
    parts.push(prefix, value);
    cursor = token.index + token[0].length;
  }
  if (length + template.length - cursor > MAX_EXPANDED_UNITS) return null;
  parts.push(template.slice(cursor));
  return parts.join('');
}

export function expandAllReplacements(matches: readonly FindMatch[], template: string): string[] | null {
  const result: string[] = [];
  let total = 0;
  for (const match of matches) {
    const text = expandReplacement(match, template);
    if (text === null) return null;
    total += text.length;
    if (match.captures && total > MAX_EXPANDED_UNITS) return null;
    result.push(text);
  }
  return result;
}
