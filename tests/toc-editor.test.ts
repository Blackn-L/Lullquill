import { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createEditorExtensions, settleTrailingNode } from '../src/editor/extensions';
import { sourcePositions } from '../src/editor/source-positions';
import { normalizeMarkdown } from '../src/lib/markdown';
import { pressEnter, typeText } from './helpers/tiptap-input';

const editors: Editor[] = [];
function mount(content: string): Editor {
  const editor = new Editor({ extensions: createEditorExtensions(), content, contentType: 'markdown' });
  editors.push(editor);
  settleTrailingNode(editor);
  return editor;
}

afterEach(() => {
  while (editors.length) editors.pop()!.destroy();
});

describe('document table of contents', () => {
  it('renders keyboard links for headings and only serializes the original marker', () => {
    const source = '[TOC]\n\n# 起点\n\n## **分节** A\n\n#### 分节 A\n\n正文';
    const editor = mount(source);
    const toc = editor.view.dom.querySelector('[data-toc]')!;
    const links = Array.from(toc.querySelectorAll('a'));
    expect(links.map(link => link.textContent)).toEqual(['起点', '分节 A', '分节 A']);
    expect(links.map(link => link.getAttribute('href'))).toEqual(['#起点', '#分节-a', '#分节-a-1']);
    expect(links.map(link => link.style.getPropertyValue('--toc-depth'))).toEqual(['0', '1', '2']);
    expect(normalizeMarkdown(editor.getMarkdown())).toBe(normalizeMarkdown(source));
    expect(editor.getHTML()).not.toContain('href=');
    editor.commands.insertContentAt(editor.state.doc.content.size - 1, '段落');
    expect(toc.querySelector('a')).toBe(links[0]);
    editor.commands.insertContentAt(2, '新');
    expect(toc.querySelector('a')?.getAttribute('href')).toBe('#新起点');
    expect(editor.getMarkdown().match(/新起点/g)).toHaveLength(1);
  });

  it('recognizes whole lines, preserving code and normal links with the same label', () => {
    const editor = mount('前文\n[toc]\n后文\n\n[TOC](notes.md)\n\n正文 [TOC]\n\n`[TOC]`\n\n~~~\n[TOC]\n~~~');
    expect(editor.view.dom.querySelectorAll('[data-toc]')).toHaveLength(1);
    expect(editor.view.dom.querySelector('[data-toc]')?.textContent).toContain('暂无标题');
    expect(editor.getMarkdown()).toContain('[toc]');
    expect(editor.getMarkdown()).toContain('[TOC](notes.md)');
    expect(editor.view.dom.querySelector('pre')?.textContent).toContain('[TOC]');
  });

  it('maps the marker boundaries and subsequent heading across editor modes', () => {
    const source = '  [ToC]  \n\n# TOC\n';
    const editor = mount(source);
    const { toSource, toRich } = sourcePositions(editor.state.doc, source);
    expect(toSource(0)).toBe(0);
    expect(toSource(1, true)).toBe(source.indexOf('\n'));
    expect(toRich(source.indexOf('\n'))).toBe(1);
    expect(toSource(2)).toBe(source.indexOf('TOC'));
  });

  it('inserts and undoes a marker without duplicating headings or changing other editors', () => {
    const editor = mount('# Intro\n\n正文');
    const other = mount('[TOC]\n\n# 别篇');
    editor.commands.setTextSelection(1);
    expect(editor.commands.insertToc()).toBe(true);
    expect(editor.view.dom.querySelector('[data-toc] a')?.textContent).toBe('Intro');
    expect(other.view.dom.querySelector('[data-toc] a')?.textContent).toBe('别篇');
    expect(normalizeMarkdown(editor.getMarkdown())).toBe('[TOC]\n\n# Intro\n\n正文\n');
    expect(editor.commands.undo()).toBe(true);
    expect(editor.view.dom.querySelector('[data-toc]')).toBeNull();
  });

  it('commits typed markers on Enter and leaves an editable paragraph', () => {
    const editor = mount('');
    typeText(editor, '[TOC]');
    expect(editor.view.dom.querySelector('[data-toc]')).toBeNull();
    pressEnter(editor);
    typeText(editor, '正文');
    expect(editor.view.dom.querySelector('[data-toc]')).not.toBeNull();
    expect(normalizeMarkdown(editor.getMarkdown())).toBe('[TOC]\n\n正文\n');
  });

  it('accepts text immediately after a menu insertion in an empty document', () => {
    const editor = mount('');
    editor.commands.insertToc();
    typeText(editor, '正文');
    expect(normalizeMarkdown(editor.getMarkdown())).toBe('[TOC]\n\n正文\n');
  });
});
