import { Editor } from '@tiptap/core';
import { NodeSelection } from '@tiptap/pm/state';
import { afterEach, describe, expect, it } from 'vitest';
import { EditorSession } from '../src/editor/editor-session';
import { createEditorExtensions, settleTrailingNode } from '../src/editor/extensions';
import { preservedMarkdownFallback } from '../src/editor/preserved-markdown';
import { sourcePositions } from '../src/editor/source-positions';
import { captureDocument, safeArticle } from '../src/export/render';
import { extractSourceHeadings, normalizeMarkdown } from '../src/lib/markdown';
import { createTab } from '../src/lib/workspace';

const cleanup: Array<() => void> = [];

function mount(content: string) {
  const element = document.createElement('div');
  document.body.append(element);
  const editor = new Editor({ element, extensions: createEditorExtensions(), content, contentType: 'markdown' });
  settleTrailingNode(editor);
  cleanup.push(() => {
    editor.destroy();
    element.remove();
  });
  return editor;
}

afterEach(() => {
  for (const action of cleanup.splice(0)) action();
});

const yaml = '---\ntitle: "原题"\ntags: [a, b]\n# 内部说明\nabstract: |\n  一  \n\n\n  二\n---';
const comment = '<!-- 编校\n# 并非标题\n\n\n&nbsp;\n-->';
const details = '<details open>\n<summary>补充</summary>\n\n# 折叠标题\n\n\n<details>内层</details>\n</details>';
const notes = '[^甲]: 同一个脚注。  \n    第二行\n\n\n    另起一段\n[^2]: 注二';
const definitions = '[ref]: <https://example.org/a> "标题"\n[副本]: ./副本.md\n[unused]: /other';
const original = [
  yaml + '\n# 正文',
  '原句[^甲]、[^2]和另一次[^甲]。文中<!-- 隐藏 -->批注。',
  '见[网站][REF]和[副本][]、[副本]。',
  definitions, comment, details, notes, '末段',
].join('\n\n') + '\n';

describe('preserved Markdown', () => {
  it('keeps every protected byte when only the last paragraph is edited, saved and reopened', () => {
    expect(normalizeMarkdown(original.replaceAll('\n', '\r\n'))).toBe(original);
    const editor = mount(original);
    expect(editor.state.selection.$from.parent.type.name).toBe('heading');
    const rich = normalizeMarkdown(editor.getMarkdown());
    expect(rich).toBe(original);
    expect(preservedMarkdownFallback(original, rich)).toBeNull();
    expect(extractSourceHeadings(original)).toEqual([{ level: 1, text: '正文', line: 10, pos: original.indexOf('# 正文') }]);
    expect(editor.view.dom.querySelector('details[data-preserved="details"] summary')?.textContent).toBe('补充');
    expect(editor.view.dom.querySelector('a[href="https://example.org/a"]')?.textContent).toBe('网站');
    expect(editor.view.dom.querySelectorAll('a[href="./副本.md"]')).toHaveLength(2);
    expect(editor.commands.insertContentAt(editor.state.doc.content.size - 1, '改')).toBe(true);
    const saved = normalizeMarkdown(editor.getMarkdown());
    expect(saved).toBe(original.replace('末段', '末段改'));
    expect(normalizeMarkdown(mount(saved).getMarkdown())).toBe(saved);
    expect(editor.commands.undo()).toBe(true);
    expect(normalizeMarkdown(editor.getMarkdown())).toBe(original);
  });

  it('recognizes footnotes and definitions on adjacent lines without consuming the following paragraph', () => {
    const content = '正文[^1]和[链接][a]\n[^1]: 注文\n[a]: https://example.org\n后文\n';
    const editor = mount(content);
    expect(editor.view.dom.querySelectorAll('[data-footnote-ref]')).toHaveLength(1);
    expect(editor.view.dom.querySelector('[data-footnote]')?.textContent).toContain('注文');
    expect(editor.view.dom.querySelector('a[href="https://example.org"]')).toBeTruthy();
    expect(editor.state.doc.lastChild?.textContent).toBe('后文');
    expect(normalizeMarkdown(editor.getMarkdown())).toBe(content);
  });

  it('preserves shorthand images, multiline targets, repeated labels and the first defined destination', () => {
    const content = [
      '![题图][img] 和 [资料]。', '[img]: <assets/a b.png>\n  "图"\n[资料]:\n  ./notes.md\n[资料]: https://other.org',
      '尾段',
    ].join('\n\n') + '\n';
    const editor = mount(content);
    const dom = editor.view.dom;
    const image = dom.querySelector('[data-preserved="reference-image"] img[src]');
    expect(image?.getAttribute('src')).toBe('assets/a b.png');
    expect(image?.getAttribute('title')).toBe('图');
    expect(dom.querySelector('a')?.getAttribute('href')).toBe('./notes.md');
    expect(captureDocument(editor, null, false).querySelector('img')?.getAttribute('src')).toBe('assets/a b.png');
    expect(normalizeMarkdown(editor.getMarkdown())).toBe(content);
  });

  it('keeps the exact source editable if a construct cannot round-trip safely', () => {
    const raw = '正文包含[未能解析][missing]。\n\n\n尾段\n';
    const source = document.createElement('textarea');
    const session = new EditorSession(document.createElement('div'), source, { onUpdate() {}, onSelection() {} });
    cleanup.push(() => session.editor?.destroy());
    const tab = createTab({ baselineMarkdown: normalizeMarkdown(raw), draftMarkdown: raw });
    expect(session.mount(tab, null)).not.toBeNull();
    expect(session.sourceReason).toBeTruthy();
    expect(session.getCurrentMarkdown()).toBe(raw);
    expect(session.exitSource(tab)).toBe(false);
    source.value = raw + '\n[missing]: ./note.md\n';
    session.recordEdit(tab);
    expect(session.exitSource(tab)).toBe(true);
    expect(session.editor!.view.dom.querySelector('a')?.textContent).toBe('未能解析');
  });

  it('edits bare identifiers as text without swallowing the following table', () => {
    const raw = [
      '<Static>\n| 需求|人|\n|---|---|\n|**<Status>**|data_type|',
      '# List<T>', '类型 <user_id> 或 <value>。', '末段',
    ].join('\n\n');
    const source = document.createElement('textarea');
    const session = new EditorSession(document.createElement('div'), source, { onUpdate() {}, onSelection() {} });
    cleanup.push(() => session.editor?.destroy());
    const tab = createTab({ baselineMarkdown: raw, draftMarkdown: raw });
    session.mount(tab, null);
    const editor = session.editor!;
    expect(editor.view.dom.querySelector('[data-preserved]')).toBeNull();
    expect(editor.state.doc.firstChild?.firstChild?.isText).toBe(true);
    expect(editor.view.dom.querySelector('table strong')?.textContent).toBe('<Status>');
    expect(session.mode).toBe('wysiwyg');
    expect(session.isDirty()).toBe(false);
    editor.view.dispatch(editor.state.tr.insertText('2', 8));
    session.enterSource();
    expect(source.value).toContain('<Static2>');
    source.value = source.value.replace('末段', '末段改');
    session.recordEdit(tab);
    expect(session.exitSource(tab)).toBe(true);
    const saved = session.getCurrentMarkdown();
    for (const part of ['<Static2>', '**<Status>**', 'List<T>', '<user_id>', '<value>', '末段改']) {
      expect(saved).toContain(part);
    }
    expect(normalizeMarkdown(mount(saved).getMarkdown())).toBe(saved);
  });

  it('distinguishes literal identifiers from paired tags, attributes, custom elements and escaped examples', () => {
    const tags = ['<bracket>内文</bracket>', '<Panel>\n正文\n</Panel>', '<Widget prop="a">', '<x-card>', '<img>', '<DIV>', '<svg>'];
    const raw = ['<Token>', '&lt;Token&gt; 和 `&lt;Token&gt;`', ...tags, '末段'].join('\n\n') + '\n';
    const editor = mount(raw);
    expect(editor.view.dom.querySelectorAll('[data-preserved="html"]')).toHaveLength(tags.length + 1);
    expect(normalizeMarkdown(editor.getMarkdown())).toBe(raw);
    editor.view.dispatch(editor.state.tr.insertText('script', 2, 7));
    expect(editor.getMarkdown()).toMatch(/^&lt;script&gt;/);
    expect(mount(editor.getMarkdown()).view.dom.querySelector('script')).toBeNull();
  });

  it('keeps identifiers local to their paragraph, including quotes and nearby tag examples', () => {
    const raw = [
      '> <Static>\n> 下一行', '<Static> 和 `</Static>`', '<Static>\n~~~html\n</Static>\n~~~',
      '<Static><Other>', '<Static>\n| 需求 |\n| --- |\n| <Static>成对标签</Static> |', '末段',
    ].join('\n\n');
    const editor = mount(raw);
    expect(editor.view.dom.querySelectorAll('[data-preserved="html"]')).toHaveLength(2);
    expect(editor.view.dom.querySelector('blockquote')?.textContent).toBe('<Static>\n下一行');
    expect(editor.view.dom.querySelector('pre')?.textContent).toBe('</Static>');
    expect(editor.view.dom.querySelector('table')).toBeTruthy();
    expect(editor.getMarkdown()).toContain('<Static><Other>');
    expect(editor.getMarkdown()).toContain('> <Static>\n> 下一行');
  });

  it.each([
    '金额 $10 到 $20', '---\nhttps://example.org', '前文\n\n---\n版本: 2', '单独的 ][符号]',
    '行内 `<span> [资料][ref] $x$ <!-- 备注 -->`', '    <Static>', '~~~md\n[^1]: 注释\n~~~',
    '转义 \\<span\\> 和 \\[例\\]\\[ref\\]', '[文稿](<note>)', 'List<T> 和 <Status>',
  ])('skips lookalikes when other text is normalized in %s', example => {
    const raw = example + '\n\nfoo_bar & https://example.org\n';
    const rich = mount(raw).getMarkdown();
    expect(rich).toContain('foo\\_bar');
    expect(preservedMarkdownFallback(raw, rich)).toBeNull();
  });

  it('accepts equivalent text escapes, code fences and autolinks alongside protected content', () => {
    const raw = [
      yaml, '## data_type', '看[资料][ref]，**x86_64** & $x$。', 'https://example.org/a_b',
      '* foo_bar', '~~~js\nfoo_bar()\n~~~', '|需求|人|\n|---|---|\n|<Status>|a_b|\n|`a|b`|c|',
      '![图](<images/a b.png>)', definitions, comment,
    ].join('\n\n');
    const rich = mount(raw).getMarkdown();
    expect(rich).toContain('x86\\_64');
    expect(preservedMarkdownFallback(raw, rich)).toBeNull();
    expect(preservedMarkdownFallback(raw, rich.replace('x86', 'x64'))).toBeTruthy();
    expect(preservedMarkdownFallback(raw, rich.replace('foo_bar()', 'foobar()'))).toBeTruthy();
    expect(preservedMarkdownFallback(raw, rich.replace('a%20b.png', 'other.png'))).toBeTruthy();
  });

  it('compares actual line breaks in prose and in table cells', () => {
    const raw = '甲 <br/> 乙\n\n| 需求 |\n| --- |\n| 一<br />二 |';
    expect(preservedMarkdownFallback(raw, mount(raw).getMarkdown())).toBeNull();
    expect(preservedMarkdownFallback('甲<br>乙', '甲\n乙')).toBeTruthy();
    expect(preservedMarkdownFallback('甲<br title="提示">乙', '甲  \n乙')).toBeTruthy();
  });

  it('keeps leading inline comments in the same paragraph as continuations and later references', () => {
    const raw = [
      '> <!-- 草稿 --> 正文\n> 继续', '<!-- 说明 --> 行首\n    缩进', '<!-- 甲\n\n乙 --> [参考][note]',
      '[note]: ./note.md', '末段',
    ].join('\n\n') + '\n';
    const editor = mount(raw);
    expect(editor.view.dom.querySelectorAll('span[data-preserved="comment"]')).toHaveLength(3);
    expect(editor.view.dom.querySelector('a[href="./note.md"]')?.textContent).toBe('参考');
    expect(normalizeMarkdown(editor.getMarkdown())).toBe(raw);
  });

  it('detects protected syntax in nested contexts and preserves unresolved references', () => {
    for (const [raw, changed] of [
      ['---\n# comment\ntitle: 名称\n---', '名称'], ['\\(x\\)', 'x'], ['\\[x\\]', 'x'],
      ['> **[脚注][缺失]**', '> **脚注**'], ['[**强调**][missing]', '\\[**强调**\\]\\[missing\\]'],
      ['|甲|乙|\n|---|---|\n|a|$x$|', '|甲|乙|\n|---|---|\n|a|x|'],
      ['|甲|乙|\n|---|---|\n|a|b|<Static>|', '|甲|乙|\n|---|---|\n|a|b|'],
      ['[资料][]', '资料'], ['![图][缺失]', '图'],
      ['- [查看 ![图](p.png)](note)', '- 查看 ![图](p.png)'],
      ['<Widget>例</Widget>', '例'], ['<img src="a">', '<img src="b">'],
    ]) expect(preservedMarkdownFallback(raw, changed), raw).toBeTruthy();
  });

  it('allows ordinary formatting changes alongside intact protected syntax on open and mode switch', () => {
    const source = document.createElement('textarea');
    const session = new EditorSession(document.createElement('div'), source, { onUpdate() {}, onSelection() {} });
    cleanup.push(() => session.editor?.destroy());
    const body = [
      yaml, '标题\n====', '* 第一项[^甲]\n* 第二项', '看[资料][ref]，__重点__ 和 $x$。',
      '|列一|列二|\n|:--|--:|\n|内容|更多|', definitions, comment, details, notes, '尾段',
    ].join('\n\n') + '\n';
    const tab = createTab({ baselineMarkdown: body, draftMarkdown: body });
    expect(session.mount(tab, null)).toBeNull();
    expect(session.sourceReason).toBeNull();
    expect(session.isDirty()).toBe(false);
    expect(session.getCurrentMarkdown()).toContain('- 第一项[^甲]');
    session.enterSource();
    source.value = body.replace('尾段', '尾段改');
    session.recordEdit(tab);
    expect(session.exitSource(tab)).toBe(true);
    expect(session.isDirty()).toBe(true);
    const saved = session.getCurrentMarkdown();
    for (const part of [yaml, definitions, comment, details, notes, '[资料][ref]', '$x$', '尾段改']) {
      expect(saved).toContain(part);
    }
    expect(normalizeMarkdown(mount(saved).getMarkdown())).toBe(saved);
  });

  it('only ignores presentation differences in real Markdown structures', () => {
    for (const syntax of [yaml, comment, details, definitions, notes, '正文[^2]', '$x_1$', '<span>标签</span>']) {
      expect(preservedMarkdownFallback(syntax + '\n\n* 项', syntax + '\n\n- 项')).toBeNull();
    }
    for (const [raw, changed] of [
      ['---\ntitle: 标题\ntags:\n  * 一\n---', '---\ntitle: 标题\ntags:\n  - 一\n---'],
      ['<!--\n* 备注\n-->', '<!--\n- 备注\n-->'],
      ['<details>\n* 文字\n</details>', '<details>\n- 文字\n</details>'],
      ['[^1]: 甲\n    * 乙', '[^1]: 甲\n    - 乙'],
      ['$$\n* 数学\n$$', '$$\n- 数学\n$$'],
      ['[ref]: ./旧.md', '[ref]: ./新.md'],
      ['~~~md\n* 原文\n~~~', '~~~md\n- 原文\n~~~'],
      ['- [ ] 待办', '- [x] 待办'],
      ['1. 有序', '2. 有序'],
      ['* 第一项\n* 第二项', '- 第一项\n  - 第二项'],
      ['正文[^1] 和 $x$', '正文[^2] 和 $x$'],
      ['|a|b|\n|:--|--:|\n|1|2|', '| a | b |\n| ---: | ---: |\n| 1 | 2 |'],
      ['|a|b|\n|---|---|\n|1|2|3|', '| a | b |\n| --- | --- |\n| 1 | 2 |'],
    ]) {
      const before = [raw, '* 项', comment].join('\n\n');
      const after = [changed, '- 项', comment].join('\n\n');
      expect(preservedMarkdownFallback(before, after), raw).toBeTruthy();
    }
  });

  it('keeps the destination of a linked image even without any other protected syntax', () => {
    const raw = '[![许可](badge.png)](LICENSE)\n';
    const session = new EditorSession(document.createElement('div'), document.createElement('textarea'), {
      onUpdate() {}, onSelection() {},
    });
    cleanup.push(() => session.editor?.destroy());
    const tab = createTab({ baselineMarkdown: raw, draftMarkdown: raw });
    session.mount(tab, null);
    expect(session.getCurrentMarkdown()).toBe(raw);
    expect(session.isDirty()).toBe(false);
    expect(preservedMarkdownFallback(raw, '![许可](badge.png)\n')).toBeTruthy();
  });

  it('lets a recovered draft return to rich editing and change definitions in source', () => {
    const source = document.createElement('textarea');
    const session = new EditorSession(document.createElement('div'), source, { onUpdate() {}, onSelection() {} });
    const draft = original.replace('末段', '末段改');
    const tab = createTab({ baselineMarkdown: original, draftMarkdown: draft, isDirty: true });
    const other = createTab({ baselineMarkdown: '另一篇\n' });
    cleanup.push(() => {
      session.editor?.destroy();
      session.forgetTab(tab);
      session.forgetTab(other);
    });
    expect(session.mount(tab, null)).toBeNull();
    expect(session.mode).toBe('wysiwyg');
    expect(session.isDirty()).toBe(true);
    session.mount(other, null);
    session.mount(tab, null);
    session.enterSource();
    expect(source.value).toBe(draft);
    source.value = draft.replace('注二', '修订二').replace('末段改', '末段改[^new]') + '\n[^new]: 新注\n';
    session.recordEdit(tab);
    expect(session.exitSource(tab)).toBe(true);
    expect(session.editor!.view.dom.querySelector('[data-footnote="2"]')?.textContent).toContain('修订二');
    expect(session.editor!.view.dom.querySelector('[data-footnote-ref="new"]')).toBeTruthy();
    expect(session.getCurrentMarkdown()).toContain('[^new]: 新注');
  });

  it('navigates from a repeated reference to its definition and back with the keyboard', () => {
    const editor = mount(original);
    const dom = editor.view.dom;
    const reference = dom.querySelectorAll<HTMLElement>('[data-footnote-ref="甲"] a')[1];
    reference.click();
    const selection = editor.state.selection;
    expect(selection).toBeInstanceOf(NodeSelection);
    const note = dom.querySelector<HTMLElement>('[data-footnote="甲"]')!;
    expect(editor.view.nodeDOM(selection.from)).toBe(note);
    const positions = sourcePositions(editor.state.doc, original);
    expect(original.slice(positions.toSource(selection.from), positions.toSource(selection.to, true))).toBe(notes.split('\n[^2]')[0]);
    note.querySelector('a')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(editor.view.nodeDOM(editor.state.selection.from)).toBe(reference.parentElement);
    expect(normalizeMarkdown(editor.getMarkdown())).toBe(original);
  });

  it('exports a detached endnote section with unique backlinks and omits annotations', () => {
    const editor = mount(original);
    for (const source of [null, original]) {
      const article = safeArticle(captureDocument(editor, source, false));
      expect(article.textContent).not.toMatch(/内部说明|隐藏|编校|unused|原题/);
      expect(article.querySelector('details[open] summary')?.textContent).toBe('补充');
      expect(article.querySelectorAll('sup a[href="#lq-fn-1"]')).toHaveLength(2);
      expect(article.querySelector('#lq-fn-1 a')?.getAttribute('href')).toBe('#lq-fnref-1');
      expect(article.lastElementChild?.textContent).toContain('注二');
      expect(new Set([...article.querySelectorAll('[id]')].map(el => el.id)).size).toBe(5);
    }
    expect(editor.view.dom.querySelectorAll('[data-preserved="comment"]')).toHaveLength(2);
  });

  it('never activates author HTML, event attributes or unsafe reference destinations', () => {
    const raw = [
      '<details open onclick="run()"><summary><img src="bad" onerror="run()"></summary><script>bad()</script></details>',
      '<iframe srcdoc="<script>bad()</script>"></iframe>',
      '内联<img src="bad" onerror="run()">和<a href="javascript:run()">恶意链接</a>',
      '访问[这里][bad]。', '[bad]: javascript:run()', '后文',
    ].join('\n\n') + '\n';
    const editor = mount(raw);
    for (const root of [editor.view.dom, captureDocument(editor, raw, false)]) {
      expect(root.querySelector('img, script, iframe, [onclick], [onerror], [href]')).toBeNull();
    }
    expect(normalizeMarkdown(editor.getMarkdown())).toBe(raw);
  });

  it('skips code, escaped punctuation and ordinary rules, and scopes links to each parse', () => {
    const editor = mount(original);
    const raw = ['---', '普通段落', '---', '`[^1] <!-- 注释 -->` 和 \\[\\^2\\]', '~~~md\n[^1]: 例子\n~~~', '[副本]'].join('\n\n');
    editor.commands.setContent(raw, { contentType: 'markdown' });
    expect(editor.view.dom.querySelector('[data-preserved]')).toBeNull();
    expect(editor.view.dom.querySelectorAll('hr')).toHaveLength(2);
  });

  it('maps raw atoms in both directions even when their text repeats in the next paragraph', () => {
    const source = [yaml, '  [ToC]  ', '见[^甲]重复<!-- 重复 -->重复 $x_{1}$重复', '$$\nx_{1}\n$$',
      '[^甲]: ' + '重复'.repeat(150), '重复'].join('\n\n') + '\n';
    const editor = mount(source);
    const { doc } = editor.state;
    const positions = sourcePositions(doc, source);
    const atoms: string[] = [];
    doc.descendants((node, pos) => {
      if (!node.isAtom || node.isText) return;
      const raw = node.type.name === 'toc' ? '  [ToC]  ' : node.attrs.raw;
      const start = source.indexOf(raw);
      expect(positions.toSource(pos), node.type.name).toBe(start);
      expect(positions.toSource(pos + 1, true)).toBe(start + raw.length);
      expect(positions.toRich(start)).toBe(pos);
      expect(positions.toRich(start + raw.length)).toBe(pos + 1);
      atoms.push(node.type.name);
    });
    expect(atoms).toEqual(['preservedBlock', 'toc', 'preservedInline', 'preservedInline', 'mathInline', 'mathBlock', 'preservedBlock']);
    expect(positions.toSource(doc.content.size - 3)).toBe(source.lastIndexOf('重复'));
  });

  it('signals a lossy parse while allowing plain paragraphs and ordinary list normalization', () => {
    for (const part of [yaml, comment, details, definitions, notes, '正文[^2]', '$x_1$']) {
      expect(preservedMarkdownFallback(part + '\n\n正文', '正文\n')).toBeTruthy();
    }
    expect(preservedMarkdownFallback('普通文章\n\n* 列表', '普通文章\n\n- 列表\n')).toBeNull();
  });
});
