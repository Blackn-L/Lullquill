import type { Editor } from '@tiptap/core';
import type {} from '@tiptap/markdown';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { extractSourceHeadings } from '@/lib/markdown';
import { countTextStats, type TextStats } from '@/lib/text';
import { selectionStats } from '@/lib/writing-stats';
import type { ModalHost } from './modal';
import '../styles/writing-stats.css';

const WORDS_PER_MINUTE = 300;

function readingTime(words: number): string {
  if (words === 0) return '0 分钟';
  if (words < WORDS_PER_MINUTE) return '不足 1 分钟';
  return `约 ${Math.ceil(words / WORDS_PER_MINUTE)} 分钟`;
}

interface Chapter extends TextStats {
  title: string;
  level: number;
}

function parseSource(editor: Editor | null, source: string): ProseMirrorNode | null {
  if (!editor?.markdown) return null;
  try {
    return editor.schema.nodeFromJSON(editor.markdown.parse(source));
  } catch {
    // A source-only draft may not fit the rich editor schema.
    return null;
  }
}

/** A heading starts a new section at every level. Count each text block once,
 * including heading text, even when headings repeat or appear inside quotes. */
export function writingReport(editor: Editor | null, source: string | null) {
  const doc = source === null ? editor?.state.doc : parseSource(editor, source);
  const total = { words: 0, chars: 0 };
  const chapters: Chapter[] = [];
  let current: Chapter = { title: '开篇', level: 0, words: 0, chars: 0 };

  function startChapter(title: string, level: number) {
    if (current.level || current.chars) chapters.push(current);
    current = { title, level, words: 0, chars: 0 };
  }

  function addBlock(text: string) {
    const { words, chars } = countTextStats(text);
    current.words += words;
    current.chars += chars;
    total.words += words;
    total.chars += chars;
  }

  if (doc) {
    doc.descendants(node => {
      if (!node.isTextblock) return true;
      if (node.type.name === 'heading') {
        startChapter(node.textContent.trim() || '无标题', Number(node.attrs.level) || 1);
      }
      addBlock(node.textBetween(0, node.content.size, '\n', ' '));
      return false;
    });
  } else if (source) {
    let offset = 0;
    for (const heading of extractSourceHeadings(source)) {
      addBlock(source.slice(offset, heading.pos));
      startChapter(heading.text, heading.level);
      offset = heading.pos;
    }
    addBlock(source.slice(offset));
  }
  if (current.level) chapters.push(current);
  return { total, chapters };
}

function StatsRow({ title, stats, level = 0 }: { title: string; stats: TextStats; level?: number }) {
  return (
    <tr>
      <th scope="row" style={{ paddingInlineStart: Math.max(0, level - 1) * 8 }} title={title}>
        {title}
      </th>
      <td>{stats.words}</td>
      <td>{stats.chars}</td>
      <td>{readingTime(stats.words)}</td>
    </tr>
  );
}

export function openWritingStatsDialog(
  host: ModalHost,
  editor: Editor | null,
  source: HTMLTextAreaElement | null,
): void {
  // Derive a fresh snapshot on demand, including edits before the next debounced update.
  const { total, chapters } = writingReport(editor, source?.value ?? null);
  const selected = selectionStats(editor, source);
  host.present(api => (
    <Dialog open onOpenChange={open => { if (!open) api.dismiss(); }}>
      <DialogContent className="modal--writing-stats" onCloseAutoFocus={api.handleCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>字数统计</DialogTitle>
        </DialogHeader>
        <div className="modal-body" tabIndex={0} role="region" aria-label="文稿统计">
          <table className="writing-stats">
            <thead>
              <tr>
                <th scope="col">范围</th>
                <th scope="col">字数</th>
                <th scope="col">字符</th>
                <th scope="col">阅读时间</th>
              </tr>
            </thead>
            <tbody>
              {selected && <StatsRow title="选区" stats={selected} />}
              <StatsRow title="全文" stats={total} />
            </tbody>
            {chapters.length > 0 && (
              <tbody>
                <tr><th scope="rowgroup" colSpan={4}>按章节</th></tr>
                {chapters.map((chapter, index) => (
                  <StatsRow key={index} title={chapter.title} level={chapter.level} stats={chapter} />
                ))}
              </tbody>
            )}
          </table>
          <DialogDescription>
            按每分钟 {WORDS_PER_MINUTE} 字估算。字符数不含空白。
            {source && selected && '选区按所选源码统计。'}
          </DialogDescription>
        </div>
      </DialogContent>
    </Dialog>
  ));
}
