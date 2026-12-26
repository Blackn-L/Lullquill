import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { isCodeWrapped, selectedCodeBlock, setCodeLanguage, toggleCodeWrap } from '../editor/code-block-actions';
import { BlockMenu, type BlockToolsOptions } from './block-menu';
import { preloadModalRuntime, type ModalHost } from './modal';
import { notify } from './toaster';

type CodeAction = 'copyCode' | 'setLanguage' | 'toggleWrap';

async function copyCode(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Some desktop webviews only support the synchronous copy event.
    let copied = false;
    const copy = (event: ClipboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.clipboardData) return;
      event.clipboardData.setData('text/plain', text);
      copied = true;
    };
    document.addEventListener('copy', copy, true);
    try {
      if (!document.execCommand?.('copy') || !copied) throw new Error();
    } catch {
      notify('复制代码失败，请检查剪贴板权限', 'error');
      return;
    } finally {
      document.removeEventListener('copy', copy, true);
    }
  }
  notify('已复制代码');
}

export class CodeBlockMenu extends BlockMenu<CodeAction> {
  private readonly host: ModalHost;

  constructor(options: BlockToolsOptions & { modalHost: ModalHost }) {
    super(options, 'code', [
      { id: 'copyCode', icon: 'copy', label: '复制代码' },
      { id: 'setLanguage', icon: 'codeBlock', label: '切换语言…' },
      { id: 'toggleWrap', icon: 'check', label: '长行折行', separator: true },
    ]);
    this.host = options.modalHost;
  }

  protected anchor(editor: Editor): number | null {
    return selectedCodeBlock(editor.state)?.pos ?? null;
  }

  protected target(editor: Editor, element: Element): boolean {
    const pre = element.closest('pre');
    if (!pre) return false;
    const { state, view } = editor;
    const inside = state.doc.resolve(view.posAtDOM(pre, 0));
    if (inside.parent.type.name !== 'codeBlock') return false;
    const { selection } = state;
    if (selection.from <= inside.end() && selection.to >= inside.start()) return selection.empty;
    view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, inside.start())));
    return true;
  }

  protected prepare(editor: Editor): void {
    const { node, pos } = selectedCodeBlock(editor.state)!;
    this.items.get('copyCode')!.disabled = !node.content.size;
    const wrap = this.items.get('toggleWrap')!;
    wrap.setAttribute('role', 'menuitemcheckbox');
    wrap.setAttribute('aria-checked', String(isCodeWrapped(editor.state, pos)));
    const language = this.items.get('setLanguage')!;
    let hint = language.querySelector('.menu-item__shortcut');
    if (!hint) {
      hint = document.createElement('span');
      hint.className = 'menu-item__shortcut';
      language.append(hint);
    }
    hint.textContent = node.attrs.language || '未指定';
  }

  protected execute(editor: Editor, action: CodeAction): void {
    if (action === 'copyCode') void copyCode(selectedCodeBlock(editor.state)!.node.textContent);
    if (action === 'toggleWrap') toggleCodeWrap(editor);
    if (action === 'setLanguage') void this.changeLanguage(editor);
  }

  private async changeLanguage(editor: Editor): Promise<void> {
    const { selection, doc } = editor.state;
    const current = () => this.editor === editor && editor.state.doc === doc && editor.state.selection.eq(selection);
    try {
      const [dialog] = await Promise.all([import('./code-language-dialog'), preloadModalRuntime()]);
      if (!current()) return;
      const block = selectedCodeBlock(editor.state)!;
      dialog.openCodeLanguage(this.host, block.node.attrs.language ?? '', language => {
        if (current()) setCodeLanguage(editor, language);
      });
    } catch {
      notify('无法打开代码块语言设置', 'error');
    }
  }
}
