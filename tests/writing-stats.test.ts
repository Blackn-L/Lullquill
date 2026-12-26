import { Editor } from '@tiptap/core';
import { Markdown } from '@tiptap/markdown';
import StarterKit from '@tiptap/starter-kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { countTextStats } from '../src/lib/text';
import { formatWritingStats, selectionStats } from '../src/lib/writing-stats';
import { ModalHost, preloadModalRuntime } from '../src/ui/modal';
import { openWritingStatsDialog, writingReport } from '../src/ui/writing-stats';

let editor: Editor;

function mount(content: string) {
  editor = new Editor({ extensions: [StarterKit, Markdown], content, contentType: 'markdown' });
}

afterEach(() => {
  vi.restoreAllMocks();
  editor.destroy();
});

describe('writing statistics', () => {
  it('uses cached totals for a caret and counts only a rich selection across blocks', () => {
    mount('你好\n\nHello 世界');
    const read = vi.spyOn(editor.state.doc, 'textBetween');
    const cached = { words: 55, chars: 88 };
    expect(formatWritingStats(cached, editor, null)).toBe('字数 55 · 字符 88');
    expect(read).not.toHaveBeenCalled();
    editor.commands.setTextSelection({ from: 2, to: 10 });
    expect(formatWritingStats(cached, editor, null)).toBe('选区 字数 2 · 字符 6');
    expect(read).toHaveBeenCalledWith(2, 10, '\n', ' ');
    editor.commands.setTextSelection(1);
    expect(selectionStats(editor, null)).toBeNull();
  });

  it('uses UTF-16 source boundaries and skips both Markdown parsing and reading the value while typing', () => {
    mount('旧文');
    const source = document.createElement('textarea');
    source.value = '字𠀀 **Hi**\n后';
    source.setSelectionRange(0, 0);
    const read = vi.spyOn(source, 'value', 'get');
    const parse = vi.spyOn(editor.markdown!, 'parse');
    expect(selectionStats(editor, source)).toBeNull();
    expect(read).not.toHaveBeenCalled();
    source.setSelectionRange(1, 10, 'backward');
    expect(selectionStats(editor, source)).toEqual(countTextStats('𠀀 **Hi**'));
    expect(parse).not.toHaveBeenCalled();
  });

  it('counts headings once, ignores fenced headings and preserves duplicate section names in both modes', () => {
    const markdown = '前言\n\n# 段\n\nHello **world**\n\n## 段\n\n~~~\n# 示例\n~~~\n';
    mount(markdown);
    const rich = writingReport(editor, null);
    const source = writingReport(editor, markdown);
    expect(source).toEqual(rich);
    expect(rich.total).toEqual(countTextStats(editor.state.doc.textBetween(0, editor.state.doc.content.size, '\n', ' ')));
    expect(rich.chapters).toEqual([
      { title: '开篇', level: 0, words: 2, chars: 2 },
      { title: '段', level: 1, words: 3, chars: 11 },
      { title: '段', level: 2, words: 3, chars: 4 },
    ]);
    expect(writingReport(editor, '')).toEqual({ total: { words: 0, chars: 0 }, chapters: [] });
  });

  it('opens on a fresh source snapshot and restores keyboard focus on dismissal', async () => {
    mount('旧文');
    await preloadModalRuntime();
    const source = document.createElement('textarea');
    source.value = '# 标题\n\n' + '文'.repeat(300);
    source.setSelectionRange(2, 4);
    const container = document.createElement('div');
    const trigger = document.createElement('button');
    document.body.append(trigger, container);
    const host = new ModalHost(container);
    try {
      trigger.focus();
      openWritingStatsDialog(host, editor, source);
      expect(document.activeElement).toBe(document.querySelector('.modal--writing-stats [role="region"]'));
      const rows = [...document.querySelectorAll('.writing-stats tbody tr')];
      expect(rows.map(row => [...row.children].map(cell => cell.textContent))).toEqual([
        ['选区', '2', '2', '不足 1 分钟'],
        ['全文', '302', '302', '约 2 分钟'],
        ['按章节'],
        ['标题', '302', '302', '约 2 分钟'],
      ]);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      expect(host.isOpen).toBe(false);
      expect(document.activeElement).toBe(trigger);
      expect(source.selectionStart).toBe(2);
      expect(source.selectionEnd).toBe(4);
    } finally {
      host.cancel(false);
      trigger.remove();
      container.remove();
    }
  });
});
