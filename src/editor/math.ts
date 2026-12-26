import { InputRule, Node, type Editor, type Extensions, type MarkdownTokenizer } from '@tiptap/core';
import { NodeSelection, TextSelection, type Transaction } from '@tiptap/pm/state';
import { preloadModalRuntime, type ModalHost } from '../ui/modal';
import { notify } from '../ui/toaster';
import { renderMath } from './math-render';
import { MermaidPreview } from './mermaid';
import '../styles/technical.css';

export { insertMermaid } from './mermaid';

type MathKind = 'inline' | 'block';

const inline: MarkdownTokenizer = {
  name: 'mathInline',
  level: 'inline',
  start: src => src.search(/\$|\\\(/),
  tokenize(src) {
    // Prices and literal replacement tokens such as "$&" are ordinary prose.
    const match = /^\$(?![\s$&])((?:\\[^\n]|[^\\$\n\x60])+?)\$(?!\d)/.exec(src)
      ?? /^\\\(((?:\\[^)\n]|[^\\\n])+)\\\)/.exec(src);
    if (!match || (src[0] === '$' && /\s$/.test(match[1]))) return;
    return { type: 'mathInline', raw: match[0], text: match[1] };
  },
};

const block: MarkdownTokenizer = {
  name: 'mathBlock',
  level: 'block',
  start(src) {
    // Marked probes after the first character. Stop at the paragraph boundary.
    const boundary = /\n(?: {0,3}(\$\$|\\\[)|[ \t]*\n)/.exec(src);
    return boundary?.[1] ? boundary.index + 1 : -1;
  },
  tokenize(src) {
    const match = /^ {0,3}\$\$([\s\S]*?)\$\$[ \t]*(?=\n|$)/.exec(src)
      ?? /^ {0,3}\\\[([\s\S]*?)\\\][ \t]*(?=\n|$)/.exec(src);
    if (match && match[1].trim() && !/^ {0,3}(?:\x60{3}|~{3})/m.test(match[1])) {
      // Marked may append a following newline to token.raw during lexing.
      return { type: 'mathBlock', raw: match[0], source: match[0], text: match[1].trim() };
    }
  },
};

function sourceFor(kind: MathKind, latex: string, raw?: string): string {
  if (raw) {
    // Preserve the author's choice of delimiter, indentation and line breaks.
    const size = kind === 'inline' && raw.startsWith('$') ? 1 : 2;
    const inner = raw.trim().slice(size, -size);
    const previous = kind === 'block' ? inner.trim() : inner;
    if (previous === latex) return raw;
    const start = raw.indexOf(previous, size);
    if (previous && start >= 0) return raw.slice(0, start) + latex + raw.slice(start + previous.length);
  }
  return kind === 'inline' ? '$' + latex + '$' : '$$\n' + latex + '\n$$';
}

// A newly inserted atomic block must not be replaced by the next keystroke.
function continueAfterBlock(tr: Transaction, after: number) {
  if (!tr.doc.resolve(after).nodeAfter?.isTextblock) {
    tr.insert(after, tr.doc.type.schema.nodes.paragraph.create());
  }
  tr.setSelection(TextSelection.create(tr.doc, after + 1));
}

function mathNode(kind: MathKind) {
  const display = kind === 'block';
  const tag = display ? 'div' : 'span';
  const tokenizer = display ? block : inline;
  return Node.create({
    name: tokenizer.name,
    group: kind,
    inline: !display,
    atom: true,
    addAttributes() {
      return {
        latex: { default: '', parseHTML: element => element.dataset.latex },
        raw: { default: null, parseHTML: () => null },
      };
    },
    parseHTML: () => [{ tag: tag + '[data-math="' + kind + '"][data-latex]' }],
    renderHTML({ node: { attrs } }) {
      return [tag, { 'data-math': kind, 'data-latex': attrs.latex }, sourceFor(kind, attrs.latex, attrs.raw)];
    },
    renderText: ({ node }) => sourceFor(kind, node.attrs.latex, node.attrs.raw),
    markdownTokenizer: tokenizer,
    parseMarkdown(token, helpers) {
      return helpers.createNode(tokenizer.name, { latex: token.text, raw: token.source ?? token.raw });
    },
    renderMarkdown({ attrs }) {
      return sourceFor(kind, attrs?.latex ?? '', attrs?.raw);
    },
    addInputRules() {
      return [new InputRule({
        find: display ? /^\$\$([^$\n]+)\$\$$/ : /\$(?![\s$&])([^$\n]+?)\$$/,
        handler: ({ state, range, match }) => {
          const { $from } = state.selection;
          if (!display) {
            const before = match.input?.[(match.index ?? 0) - 1];
            if (before === '\\' || before === '$' || /[\\\s]$/.test(match[1])) return null;
          }
          const latex = match[1].trim();
          if (!latex || $from.parent.type.spec.code || $from.marks().some(mark => mark.type.spec.code)) return null;
          const node = this.type.create({ latex, raw: match[0] });
          if (display) {
            if ($from.parent.type.name !== 'paragraph' || range.from !== $from.start() || range.to !== $from.end()) return null;
            const index = $from.index(-1);
            if (!$from.node(-1).canReplaceWith(index, index + 1, this.type)) return null;
            const tr = state.tr.replaceWith($from.before(), $from.after(), node);
            continueAfterBlock(tr, $from.before() + node.nodeSize);
          } else {
            state.tr.replaceWith(range.from, range.to, node);
          }
        },
      })];
    },
    addNodeView() {
      return ({ node: { attrs } }) => {
        const dom = document.createElement(tag);
        dom.dataset.math = kind;
        dom.dataset.latex = attrs.latex;
        dom.contentEditable = 'false';
        dom.tabIndex = 0;
        dom.setAttribute('role', 'button');
        dom.setAttribute('aria-label', '编辑公式 ' + attrs.latex);
        dom.title = '编辑公式';
        dom.textContent = sourceFor(kind, attrs.latex, attrs.raw);
        void renderMath(attrs.latex, display).then(
          formula => dom.replaceChildren(formula),
          () => { dom.title = '公式无法显示，点击编辑'; },
        );
        return { dom, ignoreMutation: () => true };
      };
    },
  });
}

export function createMathExtensions(): Extensions {
  return [mathNode('inline'), mathNode('block'), MermaidPreview];
}

interface EditingOptions {
  editorPane: HTMLElement;
  getEditor(): Editor | null;
  modalHost: ModalHost;
  canInteract(): boolean;
}

async function editMath(editor: Editor, host: ModalHost, kind: MathKind, pos?: number, available = () => true) {
  const { doc, selection } = editor.state;
  const existing = pos === undefined ? null : doc.nodeAt(pos);
  const initial = existing?.attrs.latex ?? doc.textBetween(selection.from, selection.to, ' ');
  try {
    const [{ showMathDialog }] = await Promise.all([import('../ui/math-dialog'), preloadModalRuntime()]);
    if (editor.isDestroyed || editor.state.doc !== doc || host.isOpen || !available()) return;
    const latex = await showMathDialog(host, kind, initial, !!existing);
    if (editor.isDestroyed || editor.state.doc !== doc || !available()) return;
    if (latex && latex !== existing?.attrs.latex) {
      const raw = sourceFor(kind, latex, existing?.attrs.raw);
      if (pos !== undefined) {
        editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { latex, raw }));
      } else {
        editor.chain().insertContentAt({ from: selection.from, to: selection.to }, {
          type: kind === 'inline' ? 'mathInline' : 'mathBlock',
          attrs: { latex, raw },
        }).command(({ tr }) => {
          if (tr.selection instanceof NodeSelection && tr.selection.node.type.name === 'mathBlock') {
            continueAfterBlock(tr, tr.selection.to);
          }
          return true;
        }).run();
      }
    }
    editor.commands.focus();
  } catch {
    notify('无法编辑公式，请重试', 'error');
  }
}

export function insertMath(editor: Editor, host: ModalHost, kind: MathKind): Promise<void> {
  return editMath(editor, host, kind);
}

export function installMathEditing({ editorPane, getEditor, modalHost, canInteract }: EditingOptions): () => void {
  const controller = new AbortController();
  const { signal } = controller;
  function activate(event: MouseEvent | KeyboardEvent) {
    if (event.defaultPrevented || event.altKey || event.shiftKey || event.metaKey || event.ctrlKey) return;
    const editor = getEditor();
    if (!editor || editor.isDestroyed || !canInteract()) return;
    const { view } = editor;
    const target = event.target instanceof Element ? event.target.closest('[data-math]') : null;
    const selection = editor.state.selection;
    let pos: number;
    if (target && view.dom.contains(target)) {
      pos = view.posAtDOM(target, 0, -1);
    } else if (event.type === 'keydown' && event.target === view.dom && selection instanceof NodeSelection) {
      pos = selection.from;
    } else {
      return;
    }
    const name = editor.state.doc.nodeAt(pos)?.type.name;
    if (name !== 'mathInline' && name !== 'mathBlock') return;
    event.preventDefault();
    event.stopPropagation();
    void editMath(editor, modalHost, name === 'mathInline' ? 'inline' : 'block', pos,
      () => !signal.aborted && getEditor() === editor && canInteract());
  }
  editorPane.addEventListener('click', activate, { signal, capture: true });
  editorPane.addEventListener('keydown', event => {
    if (!event.isComposing && event.keyCode !== 229 && (event.key === 'Enter' || event.key === ' ')) {
      activate(event);
    }
  }, { signal, capture: true });
  return () => controller.abort();
}
