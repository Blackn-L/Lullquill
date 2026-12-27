import { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditorExtensions, settleTrailingNode } from '../src/editor/extensions';
import { moveOutlineSection, sourceOutlineHeadings } from '../src/editor/outline-move';
import { OutlineActions } from '../src/ui/outline-actions';

const dispose: Array<() => void> = [];

function mount(text = '# 甲\n\n### 子\n\n##### 孙\n\n# 乙') {
  const header = document.createElement('div');
  const nav = document.createElement('nav');
  const list = document.createElement('ul');
  nav.append(list);
  const element = document.createElement('div');
  document.body.append(header, nav, element);
  const editor = new Editor({ element, extensions: createEditorExtensions(), content: text, contentType: 'markdown' });
  settleTrailingNode(editor);
  const headings = sourceOutlineHeadings(editor, text)!;
  const links = headings.map((heading, index) => {
    const item = document.createElement('li');
    item.className = 'outline__item';
    const link = document.createElement('button');
    link.className = 'outline__link';
    link.dataset.outlineIndex = String(index);
    link.dataset.level = String(heading.level);
    link.textContent = heading.text;
    item.append(link);
    list.append(item);
    return link;
  });
  const state = { tab: 'one', available: true, source: null as HTMLTextAreaElement | null };
  const move = vi.fn((from: number, to: number, side: 'before' | 'after') =>
    moveOutlineSection(editor, state.source, from, to, side));
  const notify = vi.fn();
  const actions = new OutlineActions({
    list, nav, header, notify,
    begin: () => state.available ? { headings, move } : null,
    getEditor: () => editor,
    getTabId: () => state.tab,
    getSource: () => state.source,
  });
  actions.refresh();
  dispose.push(() => { actions.dispose(); editor.destroy(); });
  return { links, list, header, editor, state, actions, notify, move };
}

function key(target: Element, key: string) {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

function command(label: string) {
  return Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
    .find(button => button.textContent?.startsWith(label))!;
}

afterEach(() => {
  dispose.pop()?.();
  document.body.replaceChildren();
});

describe('outline actions', () => {
  it('moves nested folds even when every title matches and the app reuses the same rows', () => {
    const chapter = (body: string) => '## 同名\n\n' + body + '\n\n### 子\n\n#### 孙';
    const { links, editor, actions } = mount(chapter('甲') + '\n\n' + chapter('乙'));
    const hidden = () => links.flatMap((link, i) => link.parentElement?.hidden ? [i] : []);
    key(links[1], 'ArrowLeft');
    key(links[0], 'ArrowLeft');
    expect(actions.beginSort()!.move(0, 3, 'after')).toBe(3);
    expect(hidden()).toEqual([4, 5]);
    editor.commands.undo();
    expect(hidden()).toEqual([1, 2]);
    editor.commands.redo();
    expect(hidden()).toEqual([4, 5]);
    key(links[3], 'ArrowRight');
    expect(hidden()).toEqual([5]);
    expect(actions.highlight(5)).toBe(4);
    expect(actions.beginSort()!.move(3, 0, 'after')).toBeNull();
    expect(hidden()).toEqual([5]);
    editor.commands.undo();
    expect(hidden()).toEqual([2]);
    editor.commands.redo();
    expect(hidden()).toEqual([5]);
  });

  it('preserves flat indices, nested folds and the real active item through keyboard navigation', () => {
    const { links, list, header, state, actions } = mount();
    expect(list.querySelectorAll('.outline__fold')).toHaveLength(2);
    expect(Array.from(list.children, child => child.firstElementChild)).toEqual(links);
    key(links[1], 'ArrowLeft');
    expect(actions.highlight(2)).toBe(1);
    key(links[0], 'ArrowLeft');
    expect(links[0].getAttribute('aria-current')).toBe('location');
    key(links[0], 'ArrowRight');
    expect(links[1].classList.contains('is-active')).toBe(true);
    expect(list.querySelectorAll('[aria-current]')).toHaveLength(1);
    key(links[1], 'ArrowRight');
    expect(links[2].classList.contains('is-active')).toBe(true);
    header.querySelector('button')!.click();
    command('展开到 3 级').click();
    expect(list.querySelectorAll('[hidden]')).toHaveLength(1);
    state.tab = 'two';
    actions.refresh();
    expect(list.querySelectorAll('[hidden]')).toHaveLength(0);
    actions.dispose();
    expect(header.children).toHaveLength(0);
    expect(list.querySelector('.outline__fold')).toBeNull();
    key(links[0], 'ContextMenu');
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it.each(['tab', 'mode', 'blocked', 'content'])('rejects a pending deletion after a %s change', reason => {
    const { links, editor, state, notify } = mount();
    key(links[0], 'ContextMenu');
    command('删除章节').click();
    const confirm = command('确认删除');
    expect(document.activeElement).toBe(command('取消'));
    if (reason === 'tab') state.tab = 'two';
    if (reason === 'mode') state.source = document.createElement('textarea');
    if (reason === 'blocked') state.available = false;
    if (reason === 'content') editor.commands.insertContentAt(1, '更新');
    const before = editor.state.doc;
    confirm.click();
    expect(editor.state.doc).toBe(before);
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('重新选择'), 'info');
  });

  it('folds indented list headings into the enclosing source section and only offers a link for them', () => {
    const raw = '# 开头\n\n- 项目\n  # 列表内\n\n# 结尾';
    const { links, state, actions } = mount(raw);
    state.source = document.createElement('textarea');
    state.source.value = raw;
    actions.refresh();
    key(links[0], 'ArrowLeft');
    expect(links[1].parentElement?.hidden).toBe(true);
    expect(links[2].parentElement?.hidden).toBe(false);
    key(links[0], 'ArrowRight');
    key(links[1], 'ContextMenu');
    expect(command('复制标题链接').disabled).toBe(false);
    expect(command('复制章节').disabled).toBe(true);
    expect(command('下移').disabled).toBe(true);
    expect(command('删除章节').disabled).toBe(true);
  });

  it('ignores a detached menu action after refresh and closes on outside focus', () => {
    const { links, actions, move } = mount();
    key(links[0], 'ContextMenu');
    const down = command('下移');
    actions.refresh();
    down.click();
    expect(move).not.toHaveBeenCalled();
    key(links[0], 'ContextMenu');
    links[3].focus();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(links[3]);
  });
});
