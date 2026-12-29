import { Editor, type JSONContent } from '@tiptap/core';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { flushSync } from 'react-dom';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createChineseFormatPlan } from '../src/editor/chinese-format';
import { createEditorExtensions, settleTrailingNode } from '../src/editor/extensions';
import { openChineseFormatDialog } from '../src/ui/chinese-format-dialog';
import { ModalHost, preloadModalRuntime } from '../src/ui/modal';

const all = { spacing: true, punctuation: true, units: true };
const off = { spacing: false, punctuation: false, units: false };
const sample = '使用Rust开发,速度是100MB,版本v0.1.6。';
const formatted = '使用 Rust 开发，速度是 100 MB，版本 v0.1.6。';
const cleanup: Array<() => void> = [];

function mount(content: string | JSONContent = '') {
  const editor = new Editor({
    extensions: createEditorExtensions(),
    content,
    contentType: typeof content === 'string' ? 'markdown' : 'json',
  });
  settleTrailingNode(editor);
  cleanup.push(() => editor.destroy());
  return editor;
}

function sourceEditor(raw: string) {
  const editor = mount('隐藏编辑器A');
  const source = document.createElement('textarea');
  source.value = raw;
  document.body.append(source);
  const previous = Object.getOwnPropertyDescriptor(document, 'execCommand');
  // happy-dom lacks native editing. Mirror the observable insertText contract.
  const exec = vi.fn((command: string, _ui: boolean, text: string) => {
    if (document.activeElement !== source || command !== 'insertText') return false;
    source.setRangeText(text, source.selectionStart, source.selectionEnd, 'end');
    source.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  });
  Object.defineProperty(document, 'execCommand', { configurable: true, value: exec });
  cleanup.push(() => {
    source.remove();
    if (previous) Object.defineProperty(document, 'execCommand', previous);
    else Reflect.deleteProperty(document, 'execCommand');
  });
  const plan = (selectionOnly = false, options = all) =>
    createChineseFormatPlan(editor, source, options, selectionOnly);
  return { source, exec, plan, editor };
}

afterEach(() => {
  for (const action of cleanup.splice(0).reverse()) action();
});

describe('Chinese typography rules', () => {
  it.each([
    [all, formatted],
    [{ ...off, spacing: true }, '使用 Rust 开发,速度是 100MB,版本 v0.1.6。'],
    [{ ...off, punctuation: true }, '使用Rust开发，速度是100MB，版本v0.1.6。'],
    [{ ...off, units: true }, '使用Rust开发,速度是100 MB,版本v0.1.6。'],
  ] as const)('previews independent options and applies once: %j', (options, expected) => {
    const editor = mount(sample);
    const plan = createChineseFormatPlan(editor, null, options, false);
    expect(plan.changes).toMatchObject([{ id: 0, before: sample, after: expected }]);
    expect(editor.getText()).toBe(sample);
    expect(plan.apply()).toBe(true);
    expect(editor.getText()).toBe(expected);
    expect(plan.apply()).toBe(false);
    expect(createChineseFormatPlan(editor, null, options, false).changes).toEqual([]);
  });

  it('keeps identifiers, emails, decimal points, clocks, versions and English punctuation intact', () => {
    const raw = [
      'Hello, world! OK? 𠀀Rust中文2,体积:1,024.5MB;耗时20ms!',
      '从12:30:45到14:00,版本v1.2.3和IPv6，访问192.168.1.1。',
      '联系 {{EMAIL_8j2fbzhm}} 或下载 https://example.org/图1kg?a=中文A&n=10MB。',
      '重3.5kg、宽8px、频率2.4GHz、温度37℃、速度100km/h、比例50%。',
      'UTF-8 USB3.0 B2B 10kgf H2O foo2ms ...',
    ].join('\n');
    const { source, plan } = sourceEditor(raw);
    expect(plan().apply()).toBe(true);
    expect(source.value).toBe([
      'Hello, world! OK? 𠀀 Rust 中文 2，体积：1,024.5 MB；耗时 20 ms！',
      '从 12:30:45 到 14:00，版本 v1.2.3 和 IPv6，访问 192.168.1.1。',
      '联系 {{EMAIL_8j2fbzhm}} 或下载 https://example.org/图1kg?a=中文A&n=10MB。',
      '重 3.5 kg、宽 8 px、频率 2.4 GHz、温度 37 ℃、速度 100 km/h、比例 50%。',
      'UTF-8 USB3.0 B2B 10kgf H2O foo2ms ...',
    ].join('\n'));
    expect(plan().changes).toEqual([]);
  });

  it('protects bare Chinese filenames and paths in both modes, including a partial selection', () => {
    const paths = [
      'assets/示例1.png', '../文件A/年报2.pdf', './资料3/中文10MB.md', '封面A1.png',
      '/Users/fodozmqn/中文1.jpg', 'C:\\写作1\\目录B\\笔记2.md', '\\\\server\\资源1\\截图A.png',
      'file:///Users/fodozmqn/中文1.jpg', 'www.example.org/文A/图片1.png',
    ].join('、');
    const raw = sample + paths + '，正文A。';
    const expected = formatted + paths + '，正文 A。';
    const { plan, source } = sourceEditor(raw);
    const offset = raw.indexOf('中文10MB');
    source.setSelectionRange(offset, offset + 6);
    expect(plan(true).changes).toEqual([]);
    expect(plan().apply()).toBe(true);
    expect(source.value).toBe(expected);
    const editor = mount({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: raw }] }] });
    expect(createChineseFormatPlan(editor, null, all, false).apply()).toBe(true);
    expect(editor.getText()).toBe(expected);
    expect(createChineseFormatPlan(editor, null, all, false).changes).toEqual([]);
  });

  it('consumes long digit and ASCII runs once even when no unit or domain follows', () => {
    const digits = '9'.repeat(200_000);
    const word = 'a'.repeat(200_000);
    const { plan, source } = sourceEditor('中文' + digits + 'X ' + word + '结尾\n' + digits + 'MB');
    expect(plan().apply()).toBe(true);
    expect(source.value).toBe('中文 ' + digits + 'X ' + word + ' 结尾\n' + digits + ' MB');
    expect(plan().changes).toEqual([]);
  });
});

describe('raw Markdown', () => {
  it('formats lines after a bare identifier and skips genuine HTML blocks', () => {
    const raw = '<Static>\n标题A\n\n<Panel>\n保留B\n</Panel>';
    const { source, plan } = sourceEditor(raw);
    expect(plan().apply()).toBe(true);
    expect(source.value).toBe(raw.replace('标题A', '标题 A'));
  });

  it('leaves protected blocks, code, math, references and destinations byte-for-byte intact', () => {
    const body = '使用**Rust**开发,大小**100**MB。见[API说明](<图/路径 A2.md> "标题1,3kg")和尾B。';
    const literals = [
      '---\ntitle: "中文A,1kg"\n---',
      '~~~md\n> ~~~\n- ~~~\n保留A,10kg\n~~~', '> ````ts\n> ```\n> 中文A,10kg\n> ````',
      '- ```js\n  代码A,10kg\n  ```', '    缩进A,10kg',
      '``包含`符号A,10kg`` 与 `代码A,10kg`', '`跨A\n行2,10kg`',
      '$公式A,10kg$ 与 \\(公式A,10kg\\)', '$$\n公式A,10kg\n$$', '\\[\n公式A,10kg\n\\]',
      '![图片A](assets/照片1(中文2).jpg "图,10kg")', '![甲A][图1] 见[说明A][图1]、[图1]。',
      '[图1]: <assets/图片 2.png>\n  "中文A,10kg"', '注[^标记1]', '[^标记1]: 段A\n    说明B,10kg',
      '文<!-- 说明A,10kg\n\n说明B -->末', '<details><summary>中文A</summary>\n\n内容A\n</details>',
      '片段<span title="中文A,10kg">内容</span>与<code>文字B,10kg</code>。',
      '转义\\,中文 &amp;中文', '[TOC]',
    ];
    const raw = literals.join('\n\n') + '\n\n' + body + '  \n\n';
    const result = '使用 **Rust** 开发，大小 **100** MB。见 [API 说明](<图/路径 A2.md> "标题1,3kg")和尾 B。';
    const { source, exec, plan, editor } = sourceEditor(raw);
    const input = vi.fn();
    source.addEventListener('input', input);
    const preview = plan();
    expect(preview.changes).toMatchObject([{ id: raw.indexOf(body), before: body + '  ', after: result + '  ' }]);
    expect(source.value).toBe(raw);
    expect(preview.apply()).toBe(true);
    expect(source.value).toBe(raw.replace(body, result));
    expect(input).toHaveBeenCalledOnce();
    expect(exec).toHaveBeenCalledOnce();
    expect(editor.getText()).toBe('隐藏编辑器A');
    expect(plan().changes).toEqual([]);
  });

  it('uses full-document context when selection endpoints fall inside protected text', () => {
    const raw = '前A `代码B,10kg` 和Rust,正文100MB [文档](https://a.test/文1) 后C';
    const { source, plan } = sourceEditor(raw);
    const from = raw.indexOf('代码');
    const to = raw.indexOf('1)');
    source.setSelectionRange(from, to, 'backward');
    const expected = raw.replace('和Rust,正文100MB', '和 Rust，正文 100 MB');
    expect(plan(true).apply()).toBe(true);
    expect(source.value).toBe(expected);
    expect(source.selectionStart).toBe(from);
    expect(source.selectionEnd).toBe(expected.indexOf('1)'));
    expect(source.selectionDirection).toBe('backward');
    expect(plan(true).changes).toEqual([]);
    source.setSelectionRange(1, 1);
    expect(plan(true).apply()).toBe(false);
  });

  it('maps the original selection, preserves Markdown prefixes and refuses a stale or non-undoable edit', () => {
    const raw = '1. 中文A\n2. 中文B\n\n```\n未闭合A,10MB';
    const { source, plan, exec } = sourceEditor(raw);
    const before = plan();
    expect(before.changes.map(change => change.after)).toEqual(['1. 中文 A', '2. 中文 B']);
    source.value += '!';
    expect(before.apply()).toBe(false);
    expect(exec).not.toHaveBeenCalled();
    source.value = raw;
    source.setSelectionRange(raw.indexOf('B'), raw.indexOf('B') + 1);
    exec.mockReturnValueOnce(false);
    expect(plan().apply()).toBe(false);
    expect(source.value).toBe(raw);
    expect(plan().apply()).toBe(true);
    expect(source.value.slice(source.selectionStart, source.selectionEnd)).toBe('B');
  });
});

describe('rich text', () => {
  it('keeps link destinations, nested marks and a backward selection across replacements and one undo', () => {
    const editor = mount('使用**Rust**开发,文件有128KB。见[**API**说明](./文1.md "标题2")和`中文3kg`。\n\n下一段API。');
    const doc = editor.state.doc;
    const to = 1 + doc.firstChild!.content.size;
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(doc, to, 1)));
    const preview = createChineseFormatPlan(editor, null, all, true);
    const after = '使用 Rust 开发，文件有 128 KB。见 API 说明和中文3kg。';
    expect(preview.changes).toMatchObject([{ id: 0, before: doc.firstChild!.textContent, after }]);
    expect(preview.apply()).toBe(true);
    expect(editor.getMarkdown()).toBe('使用 **Rust** 开发，文件有 128 KB。见 [**API** 说明](./文1.md "标题2")和`中文3kg`。\n\n下一段API。');
    expect(editor.state.selection.anchor).toBe(1 + after.length);
    expect(editor.state.selection.head).toBe(1);
    expect(createChineseFormatPlan(editor, null, all, true).changes).toEqual([]);
    expect(editor.commands.undo()).toBe(true);
    expect(editor.state.doc.eq(doc)).toBe(true);
    expect(editor.state.selection.anchor).toBe(to);
    expect(editor.commands.redo()).toBe(true);
    expect(editor.state.doc.firstChild!.textContent).toBe(after);
  });

  it('respects selected boundaries and remaps an interior caret in UTF-16 offsets', () => {
    const editor = mount('😀A中文B,中文C。');
    const from = 1 + '😀A'.length;
    const to = from + '中文B,中文'.length;
    editor.commands.setTextSelection({ from, to });
    expect(createChineseFormatPlan(editor, null, all, true).apply()).toBe(true);
    expect(editor.getText()).toBe('😀A中文 B，中文C。');
    expect(editor.state.selection.to).toBe(to + 1);
    editor.commands.setTextSelection(from + 1);
    expect(createChineseFormatPlan(editor, null, all, true).changes).toEqual([]);
    expect(createChineseFormatPlan(editor, null, all, false).apply()).toBe(true);
    expect(editor.getText()).toBe('😀A 中文 B，中文 C。');
    expect(editor.state.selection.from).toBe(from + 2);
    expect(editor.state.selection.empty).toBe(true);
  });

  it('keeps protected nodes, code, block structure and a selected image intact', () => {
    const raw = [
      '---\ntitle: 资料A,10kg\n---', '# 标题A', '> 正文B $公式A,10kg$ 与 <!-- 注释C -->[^例1]。',
      '- 任务C', '```ts\n代码A,10kg\n```', '$$\n公式A,10kg\n$$', '[^例1]: 说明B',
      '![图2](assets/中1.png)', '末尾A',
    ].join('\n\n');
    const editor = mount(raw);
    const doc = editor.state.doc;
    let image = 0;
    doc.descendants((node, pos) => {
      if (node.type.name === 'image') image = pos;
    });
    const before = editor.getMarkdown();
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(doc, image)));
    expect(createChineseFormatPlan(editor, null, all, false).apply()).toBe(true);
    expect(editor.getMarkdown()).toBe(before.replace('标题A', '标题 A').replace('正文B', '正文 B')
      .replace('任务C', '任务 C').replace('末尾A', '末尾 A'));
    expect(editor.state.selection).toBeInstanceOf(NodeSelection);
    expect(editor.state.selection.from).toBe(image + 3);
    expect(editor.commands.undo()).toBe(true);
    expect(editor.state.doc.eq(doc)).toBe(true);
  });

  it('rejects stale plans including a marks-only edit, read-only editors, and disabled rules', () => {
    const editor = mount(sample);
    expect(createChineseFormatPlan(editor, null, off, false).changes).toEqual([]);
    const plan = createChineseFormatPlan(editor, null, all, false);
    editor.commands.setTextSelection({ from: 1, to: 3 });
    editor.commands.toggleBold();
    expect(plan.apply()).toBe(false);
    const next = createChineseFormatPlan(editor, null, all, false);
    editor.setEditable(false);
    expect(next.apply()).toBe(false);
    expect(editor.getText()).toBe(sample);
  });

  it('batches thousands of character edits by text node and undoes them as one history event', () => {
    const paragraph = { type: 'paragraph', content: [{ type: 'text', text: sample }] };
    const editor = mount({ type: 'doc', content: Array(1500).fill(paragraph) });
    const doc = editor.state.doc;
    const updates: number[] = [];
    editor.on('update', ({ transaction }) => updates.push(transaction.steps.length));
    const plan = createChineseFormatPlan(editor, null, all, false);
    expect(plan.changes).toHaveLength(1500);
    expect(plan.apply()).toBe(true);
    expect(updates).toEqual([1500]);
    expect(editor.state.doc.lastChild?.textContent).toBe(formatted);
    expect(editor.commands.undo()).toBe(true);
    expect(editor.state.doc.eq(doc)).toBe(true);
  });
});

describe('paragraph review', () => {
  const container = document.createElement('div');
  let host: ModalHost;

  beforeAll(async () => {
    await preloadModalRuntime();
    document.body.append(container);
    host = new ModalHost(container);
  });
  afterEach(() => host.cancel(false));
  afterAll(() => container.remove());

  function open(editor: Editor, source: HTMLTextAreaElement | null, isCurrent = () => true) {
    const onFailure = vi.fn();
    openChineseFormatDialog(host, { editor, source, isCurrent, onFailure });
    return onFailure;
  }

  function button(label: string) {
    return Array.from(document.querySelectorAll<HTMLButtonElement>('.modal--typeset button'))
      .find(element => element.textContent === label)!;
  }

  function row(number: number) {
    return document.querySelector<HTMLInputElement>(`.typeset-preview input[aria-label="第 ${number} 段"]`)!;
  }

  function choose(label: string, value: string) {
    const select = document.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
    select.value = value;
    flushSync(() => select.dispatchEvent(new Event('change', { bubbles: true })));
  }

  it.each([
    ['source', true], ['source', false], ['rich', true], ['rich', false],
  ] as const)('applies only checked duplicate paragraphs in %s (selection: %s)', (mode, selectionOnly) => {
    const line = '中文A, `保留B`';
    const result = '中文 A， `保留B`';
    const lines = Array<string>(5).fill(line);
    const raw = lines.join('\n\n');
    const native = mode === 'source' ? sourceEditor(raw) : null;
    const editor = native?.editor ?? mount(raw);
    const doc = editor.state.doc;
    if (native) {
      native.source.setSelectionRange(line.length + 2, raw.length - line.length - 2, 'backward');
    } else {
      const size = doc.firstChild!.nodeSize;
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(doc, 4 * size - 1, size + 1)));
    }
    const onFailure = open(editor, native?.source ?? null);
    expect(document.querySelectorAll('.typeset-preview dl')).toHaveLength(3);
    const [before, after] = document.querySelectorAll('.typeset-preview dd');
    expect(before.querySelector('mark')?.textContent).toBe(',');
    expect(after.querySelector('[aria-label="新增空格"]')?.textContent).toBe(' ');
    expect(after.querySelector('mark:last-of-type')?.textContent).toBe('，');
    expect(after.textContent).toBe(native ? result : '中文 A， 保留B');

    row(2).click();
    choose('排版范围', 'document');
    expect(row(3).checked).toBe(false);
    expect(row(2).checked).toBe(true);
    if (selectionOnly) choose('排版范围', 'selection');
    flushSync(() => button('全不选').click());
    expect(button('应用排版').disabled).toBe(true);
    flushSync(() => button('全选').click());
    expect(row(2).checked).toBe(true);
    row(1).click();
    row(1).click();
    row(2).click();
    expect(row(1).checked).toBe(true);
    expect(row(2).checked).toBe(false);
    button('应用排版').click();
    expect(onFailure).not.toHaveBeenCalled();
    const expected = selectionOnly ? [line, result, line, result, line] : [result, line, result, result, result];
    if (native) {
      expect(native.source.value).toBe(expected.join('\n\n'));
      expect(native.exec).toHaveBeenCalledOnce();
      expect(native.source.selectionDirection).toBe('backward');
      expect(native.source.value.slice(native.source.selectionStart, native.source.selectionEnd))
        .toBe(expected.slice(1, 4).join('\n\n'));
    } else {
      expect(editor.getMarkdown()).toBe(expected.join('\n\n'));
      expect(editor.state.selection.head).toBe(doc.firstChild!.nodeSize + (selectionOnly ? 1 : 2));
      expect(editor.commands.undo()).toBe(true);
      expect(editor.state.doc.eq(doc)).toBe(true);
    }
  });

  it('can reach the final paragraph and keeps off-page choices across page and rule changes', () => {
    const lines = Array<string>(401).fill('段A');
    lines[0] = '开头,';
    const { editor, source } = sourceEditor(lines.join('\n'));
    open(editor, source);
    choose('预览页', '20');
    expect(row(401).checked).toBe(true);
    row(401).click();
    document.querySelector<HTMLInputElement>('input[name="punctuation"]')!.click();
    choose('预览页', '19');
    expect(row(400).checked).toBe(false);
    flushSync(() => button('全不选').click());
    row(400).click();
    choose('预览页', '0');
    expect(row(1).checked).toBe(false);
    button('应用排版').click();
    lines[400] = '段 A';
    expect(source.value).toBe(lines.join('\n'));
  });

  it('rejects empty choices and an expired dialog after focus restoration', () => {
    const { source, editor, plan, exec } = sourceEditor(sample);
    expect(plan().apply(new Set())).toBe(false);
    source.focus();
    let current = true;
    const onFailure = open(editor, source, () => current);
    source.addEventListener('focus', () => { current = false; }, { once: true });
    button('应用排版').click();
    expect(document.activeElement).toBe(source);
    expect(onFailure).toHaveBeenCalledOnce();
    expect(exec).not.toHaveBeenCalled();
    expect(source.value).toBe(sample);
  });
});
