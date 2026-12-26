import { Extension, type Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { renderMermaid } from './mermaid-render';

export function insertMermaid(editor: Editor): boolean {
  const { doc, selection } = editor.state;
  const selected = doc.textBetween(selection.from, selection.to, '\n');
  return editor.chain().focus().insertContent({
    type: 'codeBlock',
    attrs: { language: 'mermaid' },
    content: [{ type: 'text', text: selected || 'flowchart LR\n  A[开始] --> B[完成]' }],
  }).run();
}

function preview(source: string, pos: number): Decoration {
  let timer: ReturnType<typeof setTimeout>;
  let observer: IntersectionObserver | undefined;
  return Decoration.widget(pos, () => {
    const panel = document.createElement('div');
    panel.className = 'mermaid-preview';
    const draw = async () => {
      if (!panel.isConnected) return;
      try {
        const canvas = await renderMermaid(source);
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', 'Mermaid 图表');
        panel.replaceChildren(canvas);
      } catch {
        panel.textContent = '无法预览图表，请检查 Mermaid 语法或外部资源引用';
      }
    };
    // Skip off-screen diagrams and let a series of edits settle first.
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          observer?.disconnect();
          timer = setTimeout(draw, 180);
        }
      }, { rootMargin: '240px' });
      observer.observe(panel);
    } else {
      timer = setTimeout(draw, 180);
    }
    return panel;
  }, {
    key: 'mermaid:' + source,
    side: -1,
    destroy() {
      clearTimeout(timer);
      observer?.disconnect();
    },
  });
}

function diagrams(doc: PMNode): DecorationSet {
  const widgets: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'codeBlock' && node.attrs.language === 'mermaid' && node.content.size) {
      widgets.push(preview(node.textContent, pos + node.nodeSize));
    }
    return !node.isTextblock;
  });
  return DecorationSet.create(doc, widgets);
}

// A sibling widget keeps the code block's contentDOM, highlighting and tools intact.
export const MermaidPreview = Extension.create({
  name: 'mermaidPreview',
  addProseMirrorPlugins() {
    return [new Plugin<DecorationSet>({
      state: {
        init: (_, state) => diagrams(state.doc),
        apply: (tr, current) => tr.docChanged ? diagrams(tr.doc) : current,
      },
      props: {
        decorations(state) { return this.getState(state); },
      },
    })];
  },
});
