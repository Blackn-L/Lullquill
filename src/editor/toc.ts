import { canInsertNode, Node, type Extensions } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, Plugin, Selection } from '@tiptap/pm/state';
import { headingIds } from '../lib/heading-links';
import '../styles/toc.css';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    toc: {
      insertToc: () => ReturnType;
    };
  }
}

const MARKER = /^ {0,3}\[toc\][ \t]*(?=\n|$)/i;

interface Entry {
  text: string;
  level: number;
}

function headings(doc: PMNode): Entry[] {
  const entries: Entry[] = [];
  doc.descendants(node => {
    if (node.type.name === 'heading') {
      entries.push({ text: node.textContent.trim() || '无标题', level: node.attrs.level });
    }
    return !node.isTextblock;
  });
  return entries;
}

function renderContents(blocks: Set<HTMLElement>, entries: Entry[]): void {
  const content = document.createDocumentFragment();
  const label = document.createElement('strong');
  label.textContent = '目录';
  content.append(label);
  if (!entries.length) content.append('暂无标题');

  const ids = headingIds(entries.map(entry => entry.text));
  const parents: number[] = [];
  entries.forEach(({ level, text }, index) => {
    while (parents.length && parents[parents.length - 1] >= level) parents.pop();
    const link = document.createElement('a');
    link.setAttribute('href', '#' + ids[index]);
    link.style.setProperty('--toc-depth', String(parents.length));
    link.textContent = text;
    content.append(link);
    parents.push(level);
  });
  for (const block of blocks) block.replaceChildren(content.cloneNode(true));
}

const Toc = Node.create<{}, { blocks: Set<HTMLElement> }>({
  name: 'toc',
  group: 'block',
  atom: true,

  addStorage() {
    return { blocks: new Set() };
  },

  addAttributes() {
    return { marker: { default: '[TOC]', rendered: false } };
  },

  parseHTML: () => [{ tag: 'nav[data-toc]' }],
  renderHTML: ({ node }) => ['nav', { 'data-toc': '' }, node.attrs.marker],
  renderText: ({ node }) => node.attrs.marker,

  markdownTokenizer: {
    name: 'toc',
    level: 'block',
    start(src) {
      // Marked probes from the second character of a prospective paragraph.
      // Only interrupt at a fresh line, stopping the probe at a blank line.
      const boundary = /\n( {0,3}\[toc\])?[ \t]*(?=\n|$)/i.exec(src);
      return boundary?.[1] ? boundary.index + 1 : -1;
    },
    tokenize(src) {
      const raw = MARKER.exec(src)?.[0];
      if (raw) return { type: 'toc', raw, text: raw.trim() };
    },
  },
  parseMarkdown: (token, helpers) => helpers.createNode('toc', { marker: token.text }),
  renderMarkdown: node => node.attrs?.marker ?? '[TOC]',

  addCommands() {
    return {
      insertToc: () => ({ commands, state, tr, dispatch }) => {
        if (!canInsertNode(state, this.type)) return false;
        if (!commands.insertContent({ type: this.name })) return false;
        // A trailing atom would otherwise stay selected and the next keystroke
        // would replace it before the user has a chance to type below it.
        if (dispatch && tr.selection instanceof NodeSelection && tr.selection.node.type === this.type) {
          const { $to, to } = tr.selection;
          if (!$to.nodeAfter) tr.insert(to, state.schema.nodes.paragraph.create());
          tr.setSelection(Selection.near(tr.doc.resolve(to)));
        }
        return true;
      },
    };
  },

  addKeyboardShortcuts() {
    return {
      // Wait for Enter so typing a link such as [TOC](notes.md) still works.
      Enter: () => {
        const { $from, empty } = this.editor.state.selection;
        const paragraph = $from.parent;
        if (!empty || paragraph.type.name !== 'paragraph' || $from.parentOffset !== paragraph.content.size ||
            paragraph.childCount !== 1 || paragraph.firstChild?.marks.length || !MARKER.test(paragraph.textContent)) {
          return false;
        }
        const index = $from.index(-1);
        if (!$from.node(-1).canReplaceWith(index, index + 1, this.type)) return false;
        return this.editor.commands.insertContentAt({ from: $from.before(), to: $from.after() }, [
          { type: this.name, attrs: { marker: paragraph.textContent.trim() } },
          { type: 'paragraph' },
        ]);
      },
    };
  },

  addNodeView() {
    const { blocks } = this.storage;
    return () => {
      const dom = document.createElement('nav');
      dom.dataset.toc = '';
      dom.setAttribute('aria-label', '目录');
      dom.contentEditable = 'false';
      blocks.add(dom);
      return {
        dom,
        ignoreMutation: () => true,
        // Leave anchor activation to the app's delegated link handler.
        stopEvent: event => event.target instanceof HTMLAnchorElement,
        destroy: () => blocks.delete(dom),
      };
    };
  },

  addProseMirrorPlugins() {
    const { blocks } = this.storage;
    return [new Plugin({
      view(view) {
        let previous: Entry[] = [];
        function refresh(doc: PMNode) {
          if (!blocks.size) {
            previous.length = 0;
            return;
          }
          const entries = headings(doc);
          // Body edits move headings but leave the links and keyboard focus intact.
          const same = entries.length === previous.length && entries.every((entry, i) =>
            entry.text === previous[i].text && entry.level === previous[i].level);
          if (same && Array.from(blocks).every(block => block.hasChildNodes())) return;
          renderContents(blocks, entries);
          previous = entries;
        }
        refresh(view.state.doc);
        return {
          update(next, old) {
            if (next.state.doc !== old.doc) refresh(next.state.doc);
          },
        };
      },
    })];
  },
});

export function createTocExtensions(): Extensions {
  return [Toc];
}
