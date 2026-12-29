import { afterEach, describe, expect, it, vi } from 'vitest';
import { closeHistory, redoDepth, undoDepth } from '@tiptap/pm/history';
import { TextSelection } from '@tiptap/pm/state';
import { EditorSession } from '../src/editor/editor-session';
import { setSearchHighlights, getSearchHighlights } from '../src/editor/search';
import { CloseController } from '../src/lib/close-controller';
import { headingFingerprint } from '../src/lib/revision';
import { createTab, draftForSave, type WorkspaceTab } from '../src/lib/workspace';
import { WorkspaceController } from '../src/lib/workspace-controller';

const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose();
});

function setup() {
  const mount = document.createElement('div');
  const source = document.createElement('textarea');
  document.body.append(mount, source);
  let active: WorkspaceTab;
  const tabs = new Set<WorkspaceTab>();
  const session = new EditorSession(mount, source, {
    onUpdate: () => {
      session.recordEdit(active);
      session.state.isDirty = active.isDirty = session.isDirty() || active.forceDirty;
    },
    onSelection: () => session.recordSelection(active),
  });
  function show(tab: WorkspaceTab) {
    if (active && active !== tab) {
      session.recordSelection(active);
      active.draftMarkdown = session.getDraftMarkdown();
    }
    active = tab;
    tabs.add(tab);
    const view = session.mount(tab, null);
    if (view) session.restoreSourceView(tab, view, false);
    else session.restoreRichSelection(tab);
    expect(mount.querySelectorAll('.ProseMirror')).toHaveLength(1);
    return session.editor!;
  }
  cleanup.push(() => {
    session.editor?.destroy();
    for (const tab of tabs) session.forgetTab(tab);
    mount.remove();
    source.remove();
  });
  return { session, source, show };
}

describe('per-tab editor history', () => {
  it('isolates rich history, selection, search decorations and clean baselines across switches', () => {
    const { show, session } = setup();
    const a = createTab({ baselineMarkdown: '# 甲\n' });
    const b = createTab({ baselineMarkdown: '- 乙\n' });
    const first = show(a);
    first.commands.insertContentAt(first.state.doc.content.size - 1, '继续写');
    first.view.dispatch(first.state.tr.setSelection(TextSelection.create(first.state.doc, 7, 4)));
    setSearchHighlights(first, [{ from: 4, to: 7 }], 0);
    const second = show(b);
    expect(first.isDestroyed).toBe(true);
    second.commands.insertContentAt(second.state.doc.content.size - 1, '单独修改');
    const resumed = show(a);
    expect(resumed.state.selection.anchor).toBe(7);
    expect(resumed.state.selection.head).toBe(4);
    expect(getSearchHighlights(resumed)?.matches).toHaveLength(0);
    expect(resumed.commands.undo()).toBe(true);
    expect(session.getDraftMarkdown()).toBe('# 甲\n');
    expect(a.isDirty).toBe(false);
    expect(b.isDirty).toBe(true);
    expect(show(b).commands.undo()).toBe(true);
    expect(b.isDirty).toBe(false);
    expect(show(a).commands.redo()).toBe(true);
    expect(session.getDraftMarkdown()).toContain('继续写');
    expect(a.isDirty).toBe(true);
    expect(show(b).commands.redo()).toBe(true);
    expect(session.getDraftMarkdown()).toContain('单独修改');
    expect(session.getDraftMarkdown()).not.toContain('继续写');
  });

  it('rebases onto a completed background save without losing later edits or undo', () => {
    const { show, session } = setup();
    const a = createTab({ baselineMarkdown: '正文\n' });
    const editor = show(a);
    editor.commands.insertContent('已保存');
    const saved = session.getDraftMarkdown();
    editor.view.dispatch(closeHistory(editor.state.tr));
    editor.commands.insertContent('后续');
    show(createTab());
    a.baselineMarkdown = saved;
    a.diskFingerprint = 'new';
    const restored = show(a);
    expect(session.isDirty()).toBe(true);
    expect(restored.commands.undo()).toBe(true);
    expect(session.getDraftMarkdown()).toBe(saved);
    expect(a.isDirty).toBe(false);
    expect(restored.commands.undo()).toBe(true);
    expect(a.isDirty).toBe(true);
  });

  it('invalidates both branches after reload, recovery or tab replacement with the same id', () => {
    const { show, session } = setup();
    const a = createTab({ baselineMarkdown: '旧\n' });
    const b = createTab();
    show(a).commands.insertContent('本地修改');
    show(b);
    Object.assign(a, { generation: 2, baselineMarkdown: '新\n', draftMarkdown: '新\n', isDirty: false });
    expect(undoDepth(show(a).state)).toBe(0);
    expect(session.getDraftMarkdown()).toBe('新\n');
    session.editor!.commands.insertContent('改动');
    session.editor!.commands.undo();
    expect(redoDepth(session.editor!.state)).toBe(1);
    Object.assign(a, { generation: 3, draftMarkdown: '恢复\n', isDirty: true });
    expect(redoDepth(show(a).state)).toBe(0);
    expect(session.getDraftMarkdown()).toBe('恢复\n');
    session.editor!.commands.insertContent('再次修改');
    expect(undoDepth(show(createTab({ id: a.id })).state)).toBe(0);
  });

  it('keeps source offsets, text and preceding rich edits when returning through another tab', () => {
    const { show, session, source } = setup();
    const a = createTab({ baselineMarkdown: '原文\n' });
    show(a).commands.insertContent('排版');
    session.enterSource();
    source.value = '源码\n\n排版原文\n';
    source.setSelectionRange(0, 2, 'backward');
    session.recordEdit(a);
    show(createTab());
    const editor = show(a);
    expect(session.mode).toBe('source');
    expect(source.value).toBe('源码\n\n排版原文\n');
    expect(source.selectionDirection).toBe('backward');
    expect(session.exitSource(a)).toBe(true);
    expect(editor.commands.undo()).toBe(true);
    expect(session.getDraftMarkdown()).toBe('排版原文\n');
    expect(editor.commands.undo()).toBe(true);
    expect(session.isDirty()).toBe(false);
  });

  it('uses only unique matching headings after a fingerprint change', () => {
    const { show } = setup();
    const a = createTab({ baselineMarkdown: '开头\n\n## 第二节\n\n结束\n' });
    a.restoreHeading = headingFingerprint('第二节');
    expect(show(a).state.selection.$from.parent.textContent).toBe('第二节');
    const b = createTab({ baselineMarkdown: '开头\n\n## 第二节\n\n## 第二节\n' });
    b.restoreHeading = headingFingerprint('第二节');
    expect(show(b).state.selection.$from.parent.textContent).toBe('开头');
  });

  it('allows a Setext heading to normalize without mistaking an intact comment for a loss', () => {
    const { show, session } = setup();
    const raw = '标题\n===\n\n<!--原样保留-->\n\n\n末段';
    const tab = createTab({ baselineMarkdown: raw, draftMarkdown: raw });
    show(tab);
    show(createTab());
    show(tab);
    expect(session.mode).toBe('wysiwyg');
    expect(session.isDirty()).toBe(false);
    expect(session.getCurrentMarkdown()).toBe('# 标题\n\n<!--原样保留-->\n\n末段\n');
  });

  it('keeps the original protected source through blocked conversion, tab switches and recovery', () => {
    const { show, session, source } = setup();
    const raw = '标题\n===\n\n<!--原样保留-->\n\n[尚未定义][missing]\n\n\n末段';
    const a = createTab({ baselineMarkdown: raw, draftMarkdown: raw });
    show(a);
    expect(session.sourceReason).toBeTruthy();
    expect(session.mode).toBe('source');
    expect(session.isDirty()).toBe(false);
    expect(session.exitSource(a)).toBe(false);
    expect(session.getCurrentMarkdown()).toBe(raw);
    source.value += '新修改';
    session.recordEdit(a);
    a.isDirty = true;
    show(createTab());
    expect(draftForSave(a)).toBe(raw + '新修改');
    show(a);
    expect(session.getCurrentMarkdown()).toBe(raw + '新修改');
    const recovered = createTab({ baselineMarkdown: raw, draftMarkdown: a.draftMarkdown, isDirty: true });
    show(recovered);
    expect(session.mode).toBe('source');
    expect(session.getCurrentMarkdown()).toBe(raw + '新修改');
    expect(session.isDirty()).toBe(true);
  });

  it('recaptures a Save As path rewrite during a cancelled window close even without a new edit', async () => {
    const { show, session, source } = setup();
    const workspace = new WorkspaceController(vi.fn());
    const other = createTab({ draftMarkdown: '未保存\n', isDirty: true });
    const a = createTab({ baselineMarkdown: '![示例](a.png)\n' });
    workspace.add(other);
    workspace.add(a);
    show(a);
    session.enterSource();
    let resolveSave!: (saved: boolean) => void;
    const done = new Promise<boolean>(resolve => { resolveSave = resolve; });
    const saves = new Map([[a, { done }]]);
    const close = new CloseController(workspace, session, saves, {
      dismissDialogs: vi.fn(),
      flush: () => {
        close.beforeDetach(a);
        return null;
      },
      activate: async id => {
        const tab = workspace.find(id)!;
        workspace.activate(tab);
        const view = session.mount(tab, close.sourceViewFor(tab));
        if (view) session.restoreSourceView(tab, view, false);
        return true;
      },
      confirm: async () => 'cancel',
      save: async () => false,
      discard: vi.fn(async () => {}),
      remove: async () => false,
      restoreView: vi.fn(),
      forceClose: async () => false,
    });
    const closing = close.request();
    const rewritten = '![示例](images/a.png)\n';
    source.value = session.sourceText = a.draftMarkdown = a.baselineMarkdown = rewritten;
    source.setSelectionRange(6, 12);
    saves.clear();
    resolveSave(true);
    await closing;
    expect(workspace.active).toBe(a);
    expect(source.value).toBe(rewritten);
    expect(source.selectionStart).toBe(6);
    expect(source.selectionEnd).toBe(12);
    expect(a.editRevision).toBe(0);
  });

  it('evicts the least recently used history without losing its draft', () => {
    const { show, session } = setup();
    const a = createTab();
    show(a).commands.insertContent('保留草稿');
    for (let i = 0; i < 9; i++) show(createTab()).commands.insertContent(String(i));
    expect(undoDepth(show(a).state)).toBe(0);
    expect(session.getDraftMarkdown()).toBe('保留草稿\n');
    expect(session.isDirty()).toBe(true);
  });
});
