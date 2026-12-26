import { describe, expect, it } from 'vitest';
import { UNTITLED_TITLE, createTab } from '../src/lib/workspace';
import { isPristineWelcomeTab } from '../src/lib/welcome-tab';

const WELCOME = '# 欢迎使用 Lullquill\n\n把注意力还给文字。';

function welcomeTab(content = WELCOME) {
  return createTab({
    baselineMarkdown: content,
    draftMarkdown: content,
    ephemeral: true,
  });
}

describe('isPristineWelcomeTab', () => {
  it('accepts a filled welcome placeholder whose live draft still equals its baseline', () => {
    const tab = welcomeTab();
    expect(isPristineWelcomeTab(tab)).toBe(true);
    expect(isPristineWelcomeTab(tab, WELCOME)).toBe(true);
  });

  it('accepts the blank desktop placeholder while the startup-file check is pending', () => {
    const tab = welcomeTab('');
    expect(isPristineWelcomeTab(tab)).toBe(true);
    expect(isPristineWelcomeTab(tab, '')).toBe(true);
  });

  it('rejects the first edit even before the draft snapshot is flushed', () => {
    const tab = welcomeTab();
    tab.isDirty = true;
    expect(isPristineWelcomeTab(tab, `${WELCOME}!`)).toBe(false);
    expect(isPristineWelcomeTab(tab, WELCOME)).toBe(false);
  });

  it('rejects a live draft that differs from the recorded draft', () => {
    const tab = welcomeTab();
    expect(isPristineWelcomeTab(tab, `${WELCOME}抢先输入`)).toBe(false);
  });

  it('rejects a placeholder that is no longer ephemeral (for example after edit then undo)', () => {
    const tab = welcomeTab();
    tab.ephemeral = false;
    tab.isDirty = false;
    tab.draftMarkdown = tab.baselineMarkdown;
    expect(isPristineWelcomeTab(tab, WELCOME)).toBe(false);
  });

  it('rejects dirty or force-dirty tabs', () => {
    const dirty = welcomeTab();
    dirty.isDirty = true;
    expect(isPristineWelcomeTab(dirty)).toBe(false);

    const forced = welcomeTab();
    forced.forceDirty = true;
    expect(isPristineWelcomeTab(forced)).toBe(false);
  });

  it('rejects a baseline/draft mismatch', () => {
    const tab = welcomeTab();
    tab.draftMarkdown = `${WELCOME} changed`;
    expect(isPristineWelcomeTab(tab, tab.draftMarkdown)).toBe(false);
  });

  it('rejects ordinary non-welcome untitled empty tabs and renamed or file-backed tabs', () => {
    expect(isPristineWelcomeTab(createTab())).toBe(false);

    const ordinaryEmpty = createTab({ ephemeral: false });
    expect(isPristineWelcomeTab(ordinaryEmpty, '')).toBe(false);

    const renamed = welcomeTab();
    renamed.title = '笔记';
    expect(isPristineWelcomeTab(renamed)).toBe(false);

    const fileBacked = welcomeTab();
    fileBacked.path = 'C:\\notes\\a.md';
    expect(isPristineWelcomeTab(fileBacked)).toBe(false);

    const customTitle = welcomeTab();
    customTitle.title = UNTITLED_TITLE;
    expect(isPristineWelcomeTab(customTitle)).toBe(true);
  });
});
