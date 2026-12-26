import { describe, expect, it, vi } from 'vitest';
import { headingIds, headingIndex } from '../src/lib/heading-links';
import { LinkNavigation } from '../src/lib/link-navigation';
import { isDocumentLink, isSafeEditorHref, normalizeLinkHref, parseDocumentLink } from '../src/lib/url';
import { createTab } from '../src/lib/workspace';

describe('document links', () => {
  it('allocates stable Unicode anchors including literal suffixes and empty slugs', () => {
    const titles = ['示例 A！', '示例 a-1', '示例 A', '示例 a', '😀', '？', 'Café', 'Cafe\u0301'];
    expect(headingIds(titles)).toEqual([
      '示例-a', '示例-a-1', '示例-a-2', '示例-a-3', 'section', 'section-1', 'café', 'café-1',
    ]);
    expect(headingIndex(titles, '示例-A-2')).toBe(2);
    expect(headingIndex(titles, '示例 A！')).toBe(0);
    expect(headingIndex(titles, '？')).toBe(5);
    expect(headingIndex(titles, '！')).toBe(-1);
  });

  it('keeps local Markdown destinations and decodes each component exactly once', () => {
    for (const href of ['notes.md', '子目录/笔记.MD#一', '../intro.markdown', './doc.mkd', 'doc.mdown', '#重复-1']) {
      expect(normalizeLinkHref(href)).toEqual({ ok: true, value: href });
      expect(isSafeEditorHref(href)).toBe(true);
      expect(isDocumentLink(href)).toBe(true);
    }
    expect(normalizeLinkHref('my notes.md#第 1 节').value).toBe('my%20notes.md#第%201%20节');
    expect(parseDocumentLink('a%23%2520.md#%E7%AB%A0%201')).toEqual({ path: 'a#%20.md', fragment: '章 1' });
  });

  it('keeps external, executable, absolute and malformed destinations out of file opening', () => {
    for (const href of [
      'javascript:test.md', 'file:///test.md', 'https://example.org/test.md', 'tel:a.md', 'mailto:test.md',
      '//example.org/test.md', '/local.md', 'C:/notes.md', 'a%3Ab.md', 'a%00b.md', '%2Fetc/test.md',
      '%5C%5Cserver%5Cdoc.md', 'a.md?file=other.md', 'a.exe#intro', 'bad%xx.md', '#%00', '#', '',
    ]) {
      expect(isDocumentLink(href), href).toBe(false);
    }
    for (const href of ['java\nscript:notes.md', '//host/notes.md', '\\\\host\\notes.md', 'bad%xx.md', '%2Fbad.md']) {
      expect(normalizeLinkHref(href).ok).toBe(false);
      expect(isSafeEditorHref(href)).toBe(false);
    }
  });
});

function session(path: string | null = '/book/draft/start.md') {
  const origin = createTab({ path, scrollTop: 320, selection: { mode: 'source', from: 12, to: 14 } });
  const target = createTab();
  const tabs = [origin, target];
  let active = origin;
  const actions = {
    active: () => active,
    find: (id: string) => tabs.find(tab => tab.id === id),
    capture: vi.fn(),
    activate: vi.fn(async (id: string) => {
      active = tabs.find(tab => tab.id === id)!;
      return !!active;
    }),
    open: vi.fn(async (file: string, shouldCommit: () => boolean) => {
      if (!shouldCommit()) return false;
      target.path = file;
      active = target;
      return true;
    }),
    titles: () => active === origin ? ['开头', '开头'] : ['Intro', '章节 1'],
    jump: vi.fn(),
    restore: vi.fn(),
    error: vi.fn(),
  };
  return { actions, origin, target, navigation: new LinkNavigation(actions) };
}

describe('document navigation', () => {
  it('restores independent positions in order, including a source selection', async () => {
    const { actions, navigation, origin } = session();
    await navigation.follow('#开头-1');
    expect(actions.jump).toHaveBeenLastCalledWith(1);
    origin.scrollTop = 900;
    origin.selection!.from = 13;
    await navigation.follow('../notes%20B.md#章节%201');
    expect(actions.open).toHaveBeenCalledWith('/book/notes B.md', expect.any(Function));
    expect(actions.jump).toHaveBeenLastCalledWith(1);
    expect(navigation.canGoBack).toBe(true);
    await navigation.back();
    expect(actions.restore).toHaveBeenCalledWith(origin);
    expect(origin.scrollTop).toBe(900);
    await navigation.back();
    expect(origin.scrollTop).toBe(320);
    expect(origin.selection).toEqual({ mode: 'source', from: 12, to: 14 });
    expect(navigation.canGoBack).toBe(false);
  });

  it.each([
    ['C:\\Book\\草稿\\A.md', 'C:\\Book\\B.md'],
    ['\\\\nas\\Docs\\草稿\\A.md', '\\\\nas\\Docs\\B.md'],
    ['/A.md', '/B.md'],
  ])('resolves paths relative to %s', async (base, expected) => {
    const { actions, navigation } = session(base);
    await navigation.follow('../B.md');
    expect(actions.active().path).toBe(expected);
    expect(actions.jump).not.toHaveBeenCalled();
  });

  it('allows local anchors in unsaved drafts but requires a base for file links', async () => {
    const { actions, navigation } = session(null);
    await navigation.follow('notes.md');
    expect(actions.error).toHaveBeenCalledWith(expect.stringContaining('保存'));
    expect(actions.open).not.toHaveBeenCalled();
    await navigation.follow('#开头');
    expect(actions.jump).toHaveBeenCalledWith(0);
  });

  it('only records successful moves and skips invalidated history entries', async () => {
    const { actions, navigation, origin } = session();
    await navigation.follow('./start.md#缺失');
    expect(actions.open).not.toHaveBeenCalled();
    expect(actions.error).toHaveBeenCalledOnce();
    actions.open.mockResolvedValueOnce(false);
    await navigation.follow('missing.md');
    expect(navigation.canGoBack).toBe(false);
    await navigation.follow('exists.md#缺失');
    expect(navigation.canGoBack).toBe(true);
    origin.generation++;
    await navigation.back();
    expect(actions.restore).not.toHaveBeenCalled();
    expect(navigation.canGoBack).toBe(false);
  });

  it('rejects a stale read when a later jump supersedes it', async () => {
    const { actions, navigation } = session();
    actions.open.mockImplementationOnce(async (_, shouldCommit) => {
      await navigation.follow('#开头');
      expect(shouldCommit()).toBe(false);
      return false;
    });
    await navigation.follow('notes.md#intro');
    expect(actions.jump).toHaveBeenCalledOnce();
    await navigation.back();
    expect(navigation.canGoBack).toBe(false);
  });

  it('does not jump or restore in a different tab after asynchronous switching', async () => {
    const { actions, navigation, target } = session();
    actions.open.mockResolvedValueOnce(true);
    await navigation.follow('notes.md#开头');
    expect(actions.jump).not.toHaveBeenCalled();
    await navigation.follow('notes.md');
    actions.activate.mockResolvedValueOnce(true);
    await navigation.back();
    expect(actions.active()).toBe(target);
    expect(actions.restore).not.toHaveBeenCalled();
    expect(navigation.canGoBack).toBe(true);
  });
});
