import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  check, clearDoc, context, editKeys, eq, insert, markdown, menuItem, openMenu, page,
  pasteText, press, resetClean, section, shots, sleep,
} from './harness.ts';

await section('paste-plain', async () => {
  await resetClean();
  const literal = '**文字**\t<em>原样</em>\n# 保留标题符号\n[TOC]\n$y$\n    四个空格\nhttps://example.org';
  await page.locator('.tiptap').focus();
  const shortcut = (text: string, offset?: number) => page.evaluate(({ text, offset }) => {
    const { editor } = window.__lqTest;
    const target = editor.view.dom;
    if (offset !== undefined) {
      // Move the DOM caret and paste in the same task, before selectionchange.
      editor.commands.setTextSelection(1);
      window.getSelection()!.collapse(target.querySelector('p')!.firstChild!, offset);
    }
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', text);
    clipboardData.setData('text/html', '<h1>带格式</h1>');
    target.dispatchEvent(new KeyboardEvent('keydown', {
      code: 'KeyV', key: 'V', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true,
    }));
    target.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, { text, offset });
  await shortcut(literal);
  eq(await page.evaluate(() => window.__lqTest.editor.getText({ blockSeparator: '\n' })), literal,
    'plain shortcut bypasses HTML, Markdown and TSV');
  eq(await page.locator('.tiptap :is(strong, em, table, h1)').count(), 0, 'paste has no formatting marks');
  await press(editKeys.undo);
  eq((await markdown()).trim(), '', 'one undo removes plain paste');
  await page.evaluate(text => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText: async () => text } });
  }, literal);
  try {
    await openMenu('编辑');
    await menuItem('edit.pastePlain').click();
    eq(await page.evaluate(() => window.__lqTest.editor.getText({ blockSeparator: '\n' })), literal,
      'menu inserts the literal clipboard text');
    await press('ControlOrMeta+/');
    const source = page.locator('#source-editor');
    await source.waitFor();
    await press('ControlOrMeta+/');
    await page.locator('.tiptap').waitFor();
    eq(await page.evaluate(() => window.__lqTest.editor.getText({ blockSeparator: '\n' })), literal,
      'plain paste survives switching to source and back');
    eq(await page.locator('.tiptap :is(h1, pre, [data-toc], [data-math], a)').count(), 0,
      'literal markers, indentation and URLs stay plain after the round trip');
    await page.evaluate(() => {
      const { editor } = window.__lqTest;
      editor.commands.setTextSelection(1);
      navigator.clipboard.readText = async () => {
        // The DOM caret can move before selectionchange reaches ProseMirror.
        window.getSelection()!.collapse(editor.view.dom.querySelector('p')!.firstChild!, 2);
        return '迟到的剪贴板';
      };
    });
    await openMenu('编辑');
    await menuItem('edit.pastePlain').click();
    eq(await page.evaluate(() => window.__lqTest.editor.getText({ blockSeparator: '\n' })), literal,
      'moving the caret while awaiting the clipboard prevents stale insertion');
    await page.evaluate(() => {
      const { editor } = window.__lqTest;
      navigator.clipboard.readText = async () => {
        editor.commands.insertContentAt(editor.state.doc.content.size - 1, '新', { updateSelection: false });
        return '迟到的剪贴板';
      };
    });
    await openMenu('编辑');
    await menuItem('edit.pastePlain').click();
    eq(await page.evaluate(() => window.__lqTest.editor.getText({ blockSeparator: '\n' })), literal + '新',
      'a document change away from the caret cancels pending paste');
    await shortcut('追加', 2);
    eq(await page.evaluate(() => window.__lqTest.editor.getText({ blockSeparator: '\n' })),
      literal.slice(0, 2) + '追加' + literal.slice(2) + '新', 'plain paste follows a caret moved just before the shortcut');
    await page.evaluate(text => { navigator.clipboard.readText = async () => text; }, literal);
    await press('ControlOrMeta+/');
    await source.fill('前后');
    await source.evaluate(() => window.__lqTest.source.setSelectionRange(1, 1));
    await openMenu('编辑');
    await menuItem('edit.pastePlain').click();
    eq(await source.inputValue(), '前' + literal + '后', 'plain paste inserts at the source caret');
    await press(editKeys.undo);
    eq(await source.inputValue(), '前后', 'source paste supports native undo');
  } finally {
    await page.evaluate(() => Reflect.deleteProperty(navigator, 'clipboard'));
  }
});

interface ClipboardFileFixture {
  name?: string;
  type?: string;
  png?: string;
}

/**
 * Dispatch a synthetic paste carrying real DataTransfer flavours plus optional
 * image-preview files, the same shape Office puts on the system clipboard.
 */
async function pasteClipboardFixture(
  payload: { text?: string; html?: string; uriList?: string; files?: ClipboardFileFixture[] },
  targetSelector = '.tiptap',
) {
  const outcome = await page.evaluate(({ payload, targetSelector }) => {
    const transfer = new DataTransfer();
    if (typeof payload.text === 'string') transfer.setData('text/plain', payload.text);
    if (typeof payload.html === 'string') transfer.setData('text/html', payload.html);
    if (typeof payload.uriList === 'string') transfer.setData('text/uri-list', payload.uriList);
    for (const file of payload.files ?? []) {
      const bytes = file.png
        ? Uint8Array.from(atob(file.png), char => char.charCodeAt(0))
        : new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
      transfer.items.add(new File([bytes], file.name ?? 'image.png', { type: file.type ?? 'image/png' }));
    }
    const target = document.querySelector(targetSelector);
    if (!(target instanceof HTMLElement)) throw new Error(`Missing paste target: ${targetSelector}`);
    const event = new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return { prevented: event.defaultPrevented };
  }, { payload, targetSelector });
  await sleep(180);
  return outcome;
}

const richText = () => page.evaluate(() => window.__lqTest.editor.getText({ blockSeparator: '\n' }));

const OFFICE_POWERPOINT_HTML = [
  '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:p="urn:schemas-microsoft-com:office:powerpoint">',
  '<head><meta name=ProgId content=PowerPoint.Slide><meta name=Generator content="Microsoft PowerPoint 16">',
  '<style>p.MsoNormal{margin:0;font-family:Calibri;color:#C00000;mso-fareast-font-family:Calibri}</style></head>',
  '<body><!--StartFragment--><p class=MsoNormal style="background:yellow"><b><span style="font-size:40.0pt;color:#C00000">项目汇报</span></b><o:p></o:p></p><!--EndFragment--></body></html>',
].join('');

await section('clipboard-paste-routing', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });

  // Office text + HTML + PNG preview in an untitled/unsaved document.
  await resetClean();
  await page.locator('.tiptap').click();
  const officePaste = await pasteClipboardFixture({
    text: '项目汇报',
    html: OFFICE_POWERPOINT_HTML,
    files: [{ name: 'image.png' }],
  });
  check(officePaste.prevented, 'Office text with an image preview is claimed by clipboard routing');
  eq(await richText(), '项目汇报', 'untitled document inserts the Office text directly without a save prompt');
  eq((await markdown()).trim(), '项目汇报', 'Office text serialises as one plain paragraph');
  eq(await page.locator('.tiptap :is(strong, em, b, i, span[style], img[src])').count(), 0,
    'Office fonts, colors, bold styling and the preview picture never enter the document');
  eq(await page.locator('.toast').count(), 0, 'no save prompt, preview notice or error toast appears for the text paste');

  // Valid multi-line text + preview, no HTML flavour: literal plain text wins.
  await clearDoc();
  const multiLine = '第一行 **原样**\r\n第二行\n\n- 第三行';
  const multiPaste = await pasteClipboardFixture({
    text: multiLine,
    files: [{ name: 'image.png' }],
  });
  check(multiPaste.prevented, 'plain text with only a preview file is still claimed for text insertion');
  eq(await richText(), '第一行 **原样**\n第二行\n\n- 第三行', 'multi-line text with a preview keeps every line break');
  eq(await page.locator('.tiptap :is(strong, ul, li, h1, h2, img[src])').count(), 0,
    'Markdown-looking text with a preview stays literal and inserts no image');
  eq(await page.locator('.toast').count(), 0, 'multi-line plain text needs no saved document and raises no toast');

  // Replace a selection, then undo once.
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('前文旧词后文');
  await sleep(80);
  const selected = await page.evaluate(() => {
    const { editor } = window.__lqTest;
    editor.chain().focus().setTextSelection({ from: 3, to: 5 }).run();
    return editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to);
  });
  eq(selected, '旧词', 'setup: the word to replace is selected');
  const replacePaste = await pasteClipboardFixture({
    text: '项目汇报',
    html: OFFICE_POWERPOINT_HTML,
    files: [{ name: 'image.png' }],
  });
  check(replacePaste.prevented, 'Office text replaces an existing selection');
  eq(await richText(), '前文项目汇报后文', 'pasting Office text replaces exactly the selected range');
  eq(await page.locator('.tiptap :is(strong, em, img[src])').count(), 0, 'replacement adds neither Office marks nor an image');
  eq(await page.locator('.toast').count(), 0, 'selection replacement raises no toast');
  await press(editKeys.undo);
  await sleep(140);
  eq(await richText(), '前文旧词后文', 'one undo restores the replaced selection');
  eq(await page.locator('.tiptap img[src]').count(), 0, 'undo leaves no preview image behind');

  // Excel rectangular TSV + Office HTML + PNG preview -> table.
  await resetClean();
  await page.locator('.tiptap').click();
  const excelHtml = [
    '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">',
    '<head><meta name=ProgId content=Excel.Sheet><meta name=Generator content="Microsoft Excel 16">',
    '<style>table{mso-displayed-decimal-separator:"\\.";} td{mso-number-format:General;color:red}</style></head>',
    '<body><table><tr><td>名称</td><td>数量</td><td>备注</td></tr><tr><td>苹果</td><td>3</td><td></td></tr></table></body></html>',
  ].join('');
  const tsv = '名称\t数量\t备注\r\n苹果\t3\t\r\n梨\t5\t新品\r\n';
  const excelPaste = await pasteClipboardFixture({
    text: tsv,
    html: excelHtml,
    files: [{ name: 'image.png' }],
  });
  check(excelPaste.prevented, 'Excel TSV with a preview is handled as text/table paste');
  eq(await page.locator('.tiptap table').count(), 1, 'Excel TSV with a preview creates one table');
  eq(await page.locator('.tiptap th').count(), 3, 'the first Excel row becomes three header cells');
  eq(await page.locator('.tiptap td').count(), 6, 'both remaining Excel rows become body cells');
  const excelCells = await page.locator('.tiptap tr').evaluateAll(rows =>
    rows.map(row => Array.from(row.children).map(cell => cell.textContent ?? '')));
  eq(JSON.stringify(excelCells), JSON.stringify([['名称', '数量', '备注'], ['苹果', '3', ''], ['梨', '5', '新品']]),
    'Excel cells keep their text and empty cells');
  eq(await page.locator('.tiptap img[src]').count(), 0, 'the Excel preview bitmap is not imported');
  eq(await page.locator('.toast').count(), 0, 'Excel table paste raises no toast');
  check((await markdown()).includes('| 梨'), 'the Excel table serialises to Markdown');
  await press(editKeys.undo);
  await sleep(140);
  eq(await page.locator('.tiptap table').count(), 0, 'one undo removes the complete pasted Excel table');
  eq(await richText(), '', 'undoing the Excel paste restores the empty document');

  await pasteClipboardFixture({
    text: '名称\t说明\r\n项目\t"第一行\r\n第二行 ""Q"""\r\n',
    html: excelHtml, files: [{}],
  });
  eq(await page.locator('.tiptap tr').count(), 2, 'quoted Excel newlines stay in the same row');
  check((await markdown()).includes('第一行<br>第二行 "Q"'), 'quoted Excel cells keep line breaks and quotes');
  await press(editKeys.undo);
  await sleep(140);
  eq(await richText(), '', 'one undo removes a quoted multiline table');

  // Actual LibreOffice macOS selection transfer data, exported via UNO.
  // Calc flattens the cell newline in text/plain but retains it in text/html.
  for (const app of ['writer', 'calc']) {
    await resetClean();
    await page.locator('.tiptap').click();
    const fixture = new URL(`../../tests/fixtures/clipboard/libreoffice-${app}.json`, import.meta.url);
    await pasteClipboardFixture(JSON.parse(readFileSync(fixture, 'utf8')));
    if (app === 'calc') {
      eq(await page.locator('.tiptap tr').count(), 2, 'LibreOffice Calc keeps both rows');
      check((await markdown()).includes('第一行<br>第二行 "Q"'), 'Calc keeps its HTML cell break');
    } else {
      eq((await richText()).trim(), '项目汇报\n第二段', 'LibreOffice Writer keeps both paragraphs');
    }
    eq(await page.locator('.tiptap img[src], .toast').count(), 0, `${app} paste needs no image import or save`);
  }

  // Source mode: same Office payload, native undo.
  await resetClean();
  await press('ControlOrMeta+/');
  await sleep(160);
  const source = page.locator('#source-editor');
  await source.waitFor();
  await source.fill('前文旧词后文');
  await source.evaluate(el => {
    el.focus();
    if (!(el instanceof HTMLTextAreaElement)) throw new Error('Source surface is not a textarea');
    el.setSelectionRange(2, 4);
  });
  await sleep(60);
  const sourcePaste = await pasteClipboardFixture({
    text: '项目汇报',
    html: OFFICE_POWERPOINT_HTML,
    files: [{ name: 'image.png' }],
  }, '#source-editor');
  check(sourcePaste.prevented, 'source-mode Office text with a preview is routed to the textarea');
  eq(await source.inputValue(), '前文项目汇报后文', 'source mode inserts Office text at the selection without a save prompt');
  eq(await page.locator('.toast').count(), 0, 'source-mode text paste raises no save prompt, preview notice or error');
  eq(await page.locator('.tiptap img[src]').count(), 0, 'source-mode text paste saves no preview image');
  await press(editKeys.undo);
  await sleep(140);
  eq(await source.inputValue(), '前文旧词后文', 'one native undo restores the replaced source selection');

  // Genuine web rich HTML + text + attached preview file stays rich HTML.
  await resetClean();
  await page.locator('.tiptap').click();
  await pasteClipboardFixture({
    text: '**不应转换**',
    html: '<p><strong>网页</strong> <em>内容</em></p>',
    files: [{ name: 'image.png' }],
  });
  const webRich = await page.evaluate(() => ({
    strong: document.querySelector('.tiptap strong')?.textContent,
    em: document.querySelector('.tiptap em')?.textContent,
    text: window.__lqTest.editor.getText({ blockSeparator: '\n' }),
  }));
  eq(webRich.strong, '网页', 'rich web HTML with an attached preview still keeps <strong>');
  eq(webRich.em, '内容', 'rich web HTML with an attached preview still keeps <em>');
  check(!webRich.text.includes('不应转换'), 'rich web HTML is not downgraded to the plain text flavour');
  eq(await page.locator('.tiptap img[src]').count(), 0, 'the preview file is not imported a second time over rich HTML');
  eq(await page.locator('.toast').count(), 0, 'rich HTML with an attached preview raises no preview notice');
  check((await markdown()).includes('**网页**') && (await markdown()).includes('*内容*'), 'rich web paste still serialises its marks');

  await clearDoc();
  await page.locator('.tiptap').click();
  await pasteClipboardFixture({
    text: '公开正文',
    html: '<style>.meta{display:none!important}.show{display:inline}</style>' +
      '<p><span class="meta" style="display:block">隐藏</span><strong>公开</strong>' +
      '<i style="visibility:hidden">保密</i><span hidden class="show">正文</span></p>',
    files: [{}],
  });
  eq(await richText(), '公开正文', 'clipboard CSS removes hidden inline content and honors display overrides');
  eq(await page.locator('.tiptap strong').textContent(), '公开', 'visible clipboard formatting survives cleanup');
  await clearDoc();
  await page.locator('.tiptap').click();
  await pasteClipboardFixture({ text: '第一段\r\n图片 文件/扫描 图.CR2\r\n第二段', files: [{}] });
  eq(await richText(), '第一段\n第二段', 'image metadata lines do not leak into multiline plain text');

  // Pure Markdown text without any attached image keeps the existing smart paste.
  await clearDoc();
  await page.locator('.tiptap').click();
  await pasteText('**智能加粗**');
  eq(await page.locator('.tiptap strong').textContent(), '智能加粗', 'Markdown smart paste still works when no image shares the gesture');

  // Explicit plain-text shortcut always keeps the existing literal insertion,
  // even when the clipboard also carries Office HTML and a preview bitmap.
  await resetClean();
  await page.locator('.tiptap').focus();
  await page.evaluate(({ html }) => {
    const transfer = new DataTransfer();
    transfer.setData('text/plain', '项目汇报 **原样**');
    transfer.setData('text/html', html);
    transfer.items.add(new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], 'image.png', { type: 'image/png' }));
    const target = window.__lqTest.editor.view.dom;
    target.dispatchEvent(new KeyboardEvent('keydown', {
      code: 'KeyV', key: 'V', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true,
    }));
    target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, { html: OFFICE_POWERPOINT_HTML });
  await sleep(220);
  eq(await richText(), '项目汇报 **原样**', 'explicit plain paste inserts the original text exactly once with a preview attached');
  eq(await page.locator('.tiptap :is(strong, em, img[src])').count(), 0, 'explicit plain paste adds no Office marks or preview image');
  eq(await page.locator('.toast').count(), 0, 'explicit plain paste raises no toast');
  eq(await page.locator('.tiptap > p').count(), 1, 'explicit plain paste does not duplicate its paragraph');
});

await section('links-and-images', async () => {
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('访问官网');
  await press(editKeys.selectAll);
  await press('ControlOrMeta+k');
  await sleep(200);
  eq((await page.locator('.modal-title').textContent())?.trim(), '超链接', 'Ctrl+K opens link dialog');
  eq(await page.locator('#link-text').inputValue(), '访问官网', 'selected text prefilled');
  eq(await page.evaluate(() => document.activeElement?.id), 'link-href', 'focus starts on href for selected text');
  await press('Enter');
  await sleep(100);
  eq(await page.locator('.modal-card').count(), 1, 'empty URL keeps dialog open');
  eq(await page.locator('#link-error').isVisible(), true, 'empty URL shows error');
  check((await page.locator('#link-error').textContent())?.includes('请输入链接地址'), 'empty URL error copy');
  eq(await page.locator('#link-href').getAttribute('aria-invalid'), 'true', 'invalid input marked aria-invalid');
  await page.screenshot({ path: path.join(shots, '60-link-modal-error-1180.png') });
  await page.locator('#link-href').fill('example.com/docs');
  await sleep(50);
  eq(await page.locator('#link-error').isVisible(), false, 'error clears on input');
  await press('Enter');
  await sleep(220);
  eq(await page.locator('.modal-card').count(), 0, 'Enter submits link form');
  const linkInfo = await page.evaluate(() => ({
    href: document.querySelector('.tiptap a')?.getAttribute('href'),
    text: document.querySelector('.tiptap a')?.textContent,
    md: window.__lqTest.api.getMarkdown(),
  }));
  check(linkInfo.href === 'https://example.com/docs' && linkInfo.text === '访问官网', 'link applied to selected text with https prefix', JSON.stringify(linkInfo));
  check(linkInfo.md.includes('[访问官网](https://example.com/docs)'), 'link serialises to Markdown', linkInfo.md);

  // Edit existing link: cursor inside link, Ctrl+K.
  await page.locator('.tiptap a').click();
  await press('ControlOrMeta+k');
  await sleep(200);
  eq((await page.locator('.modal-title').textContent())?.trim(), '编辑链接', 'Ctrl+K inside link opens edit dialog');
  eq(await page.locator('#link-text').inputValue(), '访问官网', 'existing link text prefilled');
  eq(await page.locator('#link-href').inputValue(), 'https://example.com/docs', 'existing href prefilled');
  eq(await page.locator('[data-action="remove"]').isVisible(), true, 'remove link button visible when editing');
  eq(await page.evaluate(() => document.activeElement?.id), 'link-href', 'focus on href when editing');
  await press('Tab');
  eq(await page.locator('[data-action="open"]:focus').count(), 1, 'Tab reaches Open for an existing external link');
  await page.locator('#link-href').fill('example.org/new page');
  check(await page.locator('[data-action="open"]').isDisabled(), 'a pending address edit cannot open the old link');
  await press('Enter');
  await sleep(200);
  const edited = await page.evaluate(() => ({
    href: document.querySelector('.tiptap a')?.getAttribute('href'),
    text: document.querySelector('.tiptap a')?.textContent,
    md: window.__lqTest.api.getMarkdown(),
  }));
  eq(await page.locator('.modal-card').count(), 0, 'edited link dialog closes');
  eq(edited.href, 'https://example.org/new%20page', 'href updated and whitespace encoded by edit dialog');
  check(edited.md.includes('[访问官网](https://example.org/new%20page)'), 'space in edited link URL is stored safely in Markdown', edited.md);
  const savedMd = edited.md;
  // Reparse stability via source toggle.
  await press('ControlOrMeta+/');
  await sleep(150);
  await press('ControlOrMeta+/');
  await sleep(220);
  check((await markdown()) === savedMd, 'edited link with space survives source round trip', await markdown());
  eq((await page.locator('.tiptap a[href="https://example.org/new%20page"]').count()), 1, 'link target preserved after reparse');

  // Remove link.
  await page.locator('.tiptap a').click();
  await press('ControlOrMeta+k');
  await sleep(170);
  await page.locator('[data-action="remove"]').click();
  await sleep(180);
  eq(await page.locator('.tiptap a').count(), 0, 'remove link removes mark');
  check((await page.locator('.tiptap').textContent())?.includes('访问官网'), 'removing link keeps text');
  eq((await markdown()).trim(), '访问官网', 'removing link serialises plain text');

  // Insert link with empty selection -> text field first, fallback text uses URL.
  await clearDoc();
  await page.locator('.tiptap').click();
  await press('ControlOrMeta+k');
  await sleep(160);
  eq(await page.evaluate(() => document.activeElement?.id), 'link-text', 'focus on text when nothing selected');
  eq(await page.locator('[data-action="remove"]').count(), 0, 'remove button hidden for new link');
  await page.locator('#link-href').fill('mailto:hello@example.com');
  await press('Enter');
  await sleep(200);
  check((await page.locator('.tiptap a').textContent()) === 'mailto:hello@example.com' && (await page.locator('.tiptap a').getAttribute('href')) === 'mailto:hello@example.com', 'empty display text falls back to URL');
  check((await markdown()).includes('[mailto:hello@example.com](mailto:hello@example.com)'), 'inserted link serialises');

  // Ctrl+Click in browser preview: toast, never navigates or throws.
  const pagesBefore = context.pages().length;
  await page.locator('.tiptap a').click({ modifiers: ['ControlOrMeta'] });
  await sleep(180);
  check((await page.locator('.toast').innerText()).includes('浏览器预览模式不支持打开外部链接'), 'Ctrl+click link shows friendly browser-preview toast');
  eq(context.pages().length, pagesBefore, 'Ctrl+click does not navigate the editor');

  // Image dialog.
  await clearDoc();
  await page.locator('.tiptap').click();
  await press('ControlOrMeta+Shift+i');
  await sleep(180);
  eq((await page.locator('.modal-title').textContent())?.trim(), '插入图片', 'Ctrl+Shift+I opens image dialog');
  eq(await page.evaluate(() => document.activeElement?.id), 'image-src', 'focus starts on image URL');
  await press('Enter');
  await sleep(80);
  eq(await page.locator('#image-error').isVisible(), true, 'empty image URL shows error');
  await page.locator('#image-src').fill('javascript:alert(1)');
  await press('Enter');
  await sleep(80);
  check((await page.locator('#image-error').textContent())?.includes('不支持此图片协议'), 'unsafe image URL rejected');
  await page.locator('#image-alt').fill('示意图');
  await page.locator('#image-src').fill('assets/demo.png');
  await page.screenshot({ path: path.join(shots, '61-image-modal-1180.png') });
  await press('Enter');
  await sleep(200);
  // Inline images render with ProseMirror's empty caret-separator <img> (no src)
  // in front of them, so target the real image element.
  const imageInfo = await page.evaluate(() => ({
    src: document.querySelector('.tiptap img[src]')?.getAttribute('src'),
    alt: document.querySelector('.tiptap img[src]')?.getAttribute('alt'),
    md: window.__lqTest.api.getMarkdown(),
  }));
  check(imageInfo.src === 'assets/demo.png' && imageInfo.alt === '示意图', 'image inserted with relative src and alt', JSON.stringify(imageInfo));
  check(imageInfo.md.includes('![示意图](assets/demo.png)'), 'image serialises to Markdown', imageInfo.md);
});

await section('formatting-and-table-tools', async () => {
  await resetClean();
  await page.locator('.tiptap').click();
  await insert('格式测试');
  await press(editKeys.selectAll);
  await press('ControlOrMeta+b');
  await sleep(80);
  eq(await page.locator('.tiptap strong').textContent(), '格式测试', 'Ctrl+B bolds selection');
  await press('ControlOrMeta+i');
  await sleep(80);
  eq(await page.locator('.tiptap em').count(), 1, 'Ctrl+I italicises selection');
  await press('Alt+Shift+5');
  await sleep(80);
  eq(await page.locator('.tiptap s').count(), 1, 'Alt+Shift+5 strikes selection');
  await press('ControlOrMeta+e');
  await sleep(80);
  eq(await page.locator('.tiptap code').textContent(), '格式测试', 'Ctrl+E applies inline code');

  // Heading + paragraph shortcuts on fresh blocks.
  await clearDoc();
  await page.locator('.tiptap').click();
  await insert('标题快捷键');
  await press('ControlOrMeta+2');
  await sleep(80);
  eq((await page.locator('.tiptap h2').textContent()), '标题快捷键', 'Ctrl+2 makes H2');
  await press('Enter');
  await insert('引用快捷键');
  await press('ControlOrMeta+Shift+q');
  await sleep(80);
  check((await page.locator('.tiptap blockquote').count()) === 1, 'Ctrl+Shift+Q toggles blockquote');
  await press('ControlOrMeta+0');
  await sleep(80);
  eq(await page.locator('.tiptap blockquote').count(), 0, 'Ctrl+0 returns block to paragraph');

  // Paragraph menu: insert table 3x3 with header.
  await clearDoc();
  await page.locator('.tiptap').click();
  await insert('表格前');
  await press('Enter');
  await press('ControlOrMeta+t');
  const trigger = page.getByRole('button', { name: '表格操作' });
  const menu = page.locator('#table-tools-menu');
  await trigger.waitFor({ state: 'visible' });
  const tableInfo = await page.evaluate(() => ({
    tables: document.querySelectorAll('.tiptap table').length,
    rows: document.querySelectorAll('.tiptap table tr').length,
    cols: document.querySelectorAll('.tiptap table tr:first-child th, .tiptap table tr:first-child td').length,
    headers: document.querySelectorAll('.tiptap table th').length,
  }));
  check(tableInfo.tables === 1 && tableInfo.rows === 3 && tableInfo.cols === 3 && tableInfo.headers === 3, 'Ctrl+T inserts 3×3 table with header row', JSON.stringify(tableInfo));
  eq(await page.locator('[data-table-action]:visible').count(), 0, 'inserting a table keeps the commands hidden');
  const initial = await trigger.evaluate(el => {
    const { rect } = window.__lqTest;
    return { button: rect(el), editor: rect('.tiptap'), table: rect('.tableWrapper'), pane: rect('#editor-pane') };
  });
  check(
    initial.button.l >= initial.pane.l && initial.button.r <= initial.editor.l &&
      initial.button.t >= initial.table.t && initial.button.b <= initial.table.b,
    'table button sits in the margin beside the table', JSON.stringify(initial),
  );
  await page.screenshot({ path: path.join(shots, '70-table-trigger-1180.png') });
  // Type into header cells, then work from a body cell so deleting the current
  // row/column does not touch the header content we want to verify afterwards.
  await page.locator('.tiptap th').first().click();
  await insert('列一');
  await press('Tab');
  await insert('列二');
  await sleep(80);
  check((await page.locator('.tiptap').innerText()).includes('列一') && (await page.locator('.tiptap').innerText()).includes('列二'), 'typing and Tab work inside table cells');
  await page.locator('.tiptap td').first().click();
  await insert('数据');
  eq(await menu.isHidden(), true, 'clicking and typing in cells leaves the menu closed');
  eq(await trigger.evaluate(el => window.__lqTest.rect(el).t), initial.button.t, 'the button stays put as the caret moves');
  await trigger.click();
  eq(await trigger.getAttribute('aria-expanded'), 'true', 'the gutter button opens its menu');
  eq(await menu.locator('[data-table-action]').count(), 12, 'the menu includes move and alignment commands');
  await page.screenshot({ path: path.join(shots, '71-table-menu-1180.png') });
  await menu.locator('[data-table-action="addRowAfter"]').click();
  eq(await page.locator('.tiptap tr').count(), 4, 'add row inserts a row below');
  eq(await menu.isHidden(), true, 'running a command dismisses the menu');
  eq(await page.locator('.tiptap:focus').count(), 1, 'table commands return focus to the editor');
  await page.keyboard.type('x');
  eq(await page.locator('.tiptap td').first().textContent(), '数据x', 'typing after a mouse command continues at the original caret');

  await press('Shift+F10');
  await press('ArrowDown');
  eq(await page.evaluate(() => window.__lqTest.active.dataset.tableAction), 'addColumnAfter', 'Shift+F10 and arrows reach add column');
  await press('Enter');
  eq(await page.locator('.tiptap th').count(), 4, 'add column inserts a column to the right');
  await trigger.click();
  await menu.locator('[data-table-action="deleteRow"]').click();
  eq(await page.locator('.tiptap tr').count(), 3, 'delete row removes the current row');
  eq(await page.locator('.tiptap td', { hasText: '数据' }).count(), 0, 'the selected body row was removed');

  await page.locator('.tiptap th', { hasText: '列二' }).click();
  await page.locator('.tiptap th', { hasText: '列一' }).click({ button: 'right' });
  await menu.locator('[data-table-action="deleteColumn"]').click();
  eq(await page.locator('.tiptap th').count(), 3, 'delete column removes one column');
  const headers = await page.locator('.tiptap th').allTextContents();
  check(headers.includes('列二') && !headers.includes('列一'), 'right-click targets the clicked cell instead of the old caret', JSON.stringify(headers));
  await press('ContextMenu');
  await menu.locator('[data-table-action="deleteTable"]').click();
  eq(await page.locator('.tiptap table').count(), 0, 'the keyboard context menu can delete the table');
  check(await trigger.isHidden() && await menu.isHidden(), 'deleting a table hides both controls');

  // Source mode disables rich-only menus.
  await press('ControlOrMeta+/');
  await sleep(120);
  await openMenu('段落');
  const pDisabled = await page.locator('.menu-panel .menu-item:disabled').count();
  const pEnabled = await page.locator('.menu-panel .menu-item:not(:disabled)').count();
  eq(pDisabled, pEnabled + pDisabled, 'paragraph menu has no enabled items in source mode');
  check(pDisabled > 0, 'paragraph items disabled in source mode');
  await press('Escape');
  await openMenu('格式');
  const fDisabled = await page.locator('.menu-panel .menu-item:disabled').count();
  const fEnabled = await page.locator('.menu-panel .menu-item:not(:disabled)').count();
  check(
    fDisabled > 0 && fEnabled === 2 && (await menuItem('format.assets').isEnabled()) &&
      (await menuItem('format.chinese').isEnabled()),
    'source mode supports image management and Chinese typography in the format menu',
    `${fDisabled}/${fEnabled}`,
  );
  await press('Escape');
  await openMenu('文件');
  const disabledFileCommands = await page.locator('.menu-panel .menu-item:disabled')
    .evaluateAll(items => items.map(item => item.getAttribute('data-menu-item')));
  check(
    disabledFileCommands.includes('file.versions') && disabledFileCommands.includes('file.exportQuote') &&
      disabledFileCommands.every(id => id === 'file.versions' || id === 'file.reopenClosed' || id === 'file.exportQuote'),
    'untitled source without a selection disables version history and quote cards', JSON.stringify(disabledFileCommands),
  );
  await press('Escape');
  await press('ControlOrMeta+/');
  await sleep(180);
});

await section('table-tools-interactions', async () => {
  await page.setViewportSize({ width: 320, height: 480 });
  try {
    await resetClean();
    await page.evaluate(() => {
      const table = '| 标题 | [链接](https://example.org) | C | D | E |\n| --- | --- | --- | --- | --- |\n| 正文 | 2 | 3 | 4 | 5 |';
      window.__lqTest.editor.commands.setContent(`表格前\n\n${table}\n\n${'表格后\n\n'.repeat(20)}`, { contentType: 'markdown' });
    });
    const trigger = page.locator('#table-tools-trigger');
    const menu = page.locator('#table-tools-menu');
    const wrapper = page.locator('.tiptap .tableWrapper');
    const before = await wrapper.boundingBox();
    await page.locator('.tiptap th').first().click();
    await trigger.waitFor({ state: 'visible' });
    const bounds = await trigger.evaluate(el => {
      const { rect } = window.__lqTest;
      const button = rect(el);
      const hit = document.elementFromPoint(button.l + button.w / 2, button.t + button.h / 2);
      return { button, left: rect('.tiptap').l, visible: hit?.closest('button') === el };
    });
    check(bounds.visible && bounds.button.l >= 0 && bounds.button.r <= bounds.left, '320px keeps the trigger clickable outside the text', JSON.stringify(bounds));
    eq(JSON.stringify(await wrapper.boundingBox()), JSON.stringify(before), 'entering a narrow table leaves its layout intact');

    await trigger.focus();
    await page.keyboard.down('Alt');
    await page.keyboard.down('Space');
    await page.keyboard.up('Alt');
    await page.keyboard.up('Space');
    eq(await menu.isHidden(), true, 'releasing Alt before Space leaves the focused menu button alone');
    await press('Enter');
    eq(await page.evaluate(() => window.__lqTest.active.dataset.tableAction), 'addRowAfter', 'keyboard activation focuses the first command');
    await press('Meta+ArrowDown');
    await press('Meta+Space');
    eq(await page.evaluate(() => window.__lqTest.active.dataset.tableAction), 'addRowAfter', 'Meta shortcuts neither navigate nor execute menu commands');
    await press('Escape');
    eq(await page.evaluate(() => window.__lqTest.active.id), 'table-tools-trigger', 'Esc returns to the invoking button');
    await press('ArrowDown');
    await page.locator('.tiptap > p').first().click();
    await trigger.waitFor({ state: 'hidden' });
    check(await menu.isHidden() && await page.locator('.tiptap:focus').count() === 1, 'outside click dismisses tools and places the caret in prose');

    await page.locator('.tiptap td').first().dblclick();
    const native = await page.evaluate(() => {
      const { element } = window.__lqTest;
      const context = (selector: string) => element(selector).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      const selection = window.getSelection()?.toString();
      const copy = context('.tiptap td p');
      const link = context('.tiptap th a');
      window.__lqTest.editor.commands.selectAll();
      return { selection, copy, link, all: context('.tiptap td') };
    });
    check(native.selection && native.copy && native.link && native.all && await menu.isHidden(), 'selected text, links and Select All retain their native context menus', JSON.stringify(native));
    await page.locator('.tiptap td').first().click();
    await page.locator('.tiptap td').nth(1).click({ modifiers: ['Shift'] });
    await page.locator('.tiptap td').first().click({ button: 'right' });
    await menu.waitFor({ state: 'visible' });
    await press('Escape');
    eq(await page.locator('.tiptap td.selectedCell').count(), 2, 'right-click inside a cell selection preserves its range');
    await trigger.click();
    await wrapper.evaluate(el => { el.scrollLeft = el.scrollWidth; });
    await menu.waitFor({ state: 'hidden' });
    eq(await trigger.evaluate(el => window.__lqTest.rect(el).l), bounds.button.l, 'horizontal scroll dismisses the menu and keeps the gutter anchored');
    await page.locator('#editor-pane').evaluate(el => { el.scrollTop = el.scrollHeight; });
    await trigger.waitFor({ state: 'hidden' });
    eq(await menu.isHidden(), true, 'scrolling past the table hides its controls');

    await page.evaluate(() => {
      window.__lqTest.editor.commands.setContent('| 唯一 |\n| --- |', { contentType: 'markdown' });
    });
    await page.locator('.tiptap th').click();
    await press('ControlOrMeta+Shift+f');
    await press('Shift+F10');
    eq(await menu.locator('[data-table-action="deleteRow"]').isDisabled(), true, 'the only row cannot be deleted');
    eq(await menu.locator('[data-table-action="deleteColumn"]').isDisabled(), true, 'the only column cannot be deleted');
    await press('End');
    await press('ArrowUp');
    eq(await page.evaluate(() => window.__lqTest.active.dataset.tableAction), 'alignRight', 'up skips disabled delete commands');
    await press('ArrowDown');
    eq(await page.evaluate(() => window.__lqTest.active.dataset.tableAction), 'deleteTable', 'down skips both disabled commands');
    await press('Escape');
    check(await menu.isHidden() && await page.locator('.is-focus-mode .tiptap:focus').count() === 1, 'Esc from the cell menu restores editing in focus mode');
    await press('Escape');
    eq(await page.locator('.is-focus-mode').count(), 0, 'the next Esc exits focus mode');
    await trigger.click();
    await press('ControlOrMeta+/');
    await page.locator('#source-editor').waitFor({ state: 'visible' });
    check(await trigger.isHidden() && await menu.isHidden(), 'source mode dismisses the table controls');
    await press('ControlOrMeta+/');
    await page.locator('.tiptap').waitFor({ state: 'visible' });
  } finally {
    await page.setViewportSize({ width: 1180, height: 800 });
  }
});

await section('block-tools-table-paste', async () => {
  await resetClean();
  await page.locator('.tiptap').click();
  await pasteText('名称\t单价\t库存\r\n苹果\t18\t5\r\n梨\t9\t3\r\n');
  eq(await page.locator('.tiptap th').count(), 3, 'plain TSV creates a 3-column header');
  eq(await page.locator('.tiptap td').count(), 6, 'TSV fills two data rows');
  await press(editKeys.undo);
  eq(await page.locator('.tiptap table').count(), 0, 'one undo removes the complete pasted table');
  await press(editKeys.redo);
  await page.locator('.tiptap td').first().click();
  await press('Shift+F10');
  await page.locator('[data-table-action="alignCenter"]').click();
  eq(await page.locator('.tiptap tr > :first-child').evaluateAll(cells =>
    cells.every(cell => getComputedStyle(cell).textAlign === 'center')), true, 'column alignment includes header and body');
  await press('ControlOrMeta+Alt+ArrowRight');
  await press('ControlOrMeta+Alt+ArrowDown');
  eq(await page.locator('.tiptap tr').last().locator('td').nth(1).textContent(), '苹果', 'move shortcuts follow the same cell');
  check(/\| -+ \| :-+: \| -+ \|/.test(await markdown()), 'alignment follows the moved column in Markdown');
  await pasteText('红苹果\t4\n青苹果\t7');
  eq(await page.locator('.tiptap tr').count(), 4, 'pasting into a cell expands the same table');
  eq(await page.locator('.tiptap table').count(), 1, 'TSV never nests tables');
  await press(editKeys.undo);
  eq(await page.locator('.tiptap tr').count(), 3, 'one undo restores the replaced range and removes new rows');
});

await section('block-tools-code', async () => {
  await page.setViewportSize({ width: 320, height: 480 });
  try {
    await resetClean();
    const text = 'const value = "' + 'abcdef'.repeat(18) + '";  \n\n// 末尾';
    await page.evaluate(code => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { async writeText(value: string) { document.body.dataset.copied = value; } },
      });
      window.__lqTest.editor.commands.setContent('```js\n' + code + '\n```', { contentType: 'markdown' });
    }, text);
    const pre = page.locator('.tiptap pre');
    await pre.click({ position: { x: 20, y: 20 } });
    const trigger = page.locator('#code-tools-trigger');
    const menu = page.locator('#code-tools-menu');
    await trigger.waitFor({ state: 'visible' });
    check(await trigger.evaluate(el => window.__lqTest.rect(el).r <= window.__lqTest.rect('.tiptap pre').l),
      'narrow code block trigger stays in the margin');
    await pre.click({ button: 'right', position: { x: 6, y: 6 } });
    check(await menu.evaluate(el => window.__lqTest.rect(el).t >= window.__lqTest.rect('.tiptap pre').b),
      'context menu uses available space below the code');
    await menu.locator('[data-code-action="copyCode"]').click();
    eq(await page.evaluate(() => document.body.dataset.copied), text, 'copy excludes fences and keeps whitespace');
    const initial = await markdown();
    await press('Shift+F10');
    await press('End');
    await press('Enter');
    eq(await pre.evaluate(el => el.scrollWidth <= el.clientWidth), true, 'wrapping fits a long token in the pane');
    eq(await markdown(), initial, 'wrapping does not modify Markdown');
    await trigger.click();
    eq(await menu.getByRole('menuitemcheckbox').getAttribute('aria-checked'), 'true', 'wrap check follows the current code block');
    await menu.locator('[data-code-action="setLanguage"]').click();
    const field = page.locator('#code-language');
    await field.waitFor({ state: 'visible' });
    eq(await field.inputValue(), 'js', 'language dialog starts with the current fence language');
    await field.fill('typescript');
    await press('Enter');
    await field.waitFor({ state: 'hidden' });
    eq(await markdown(), initial.replace('```js', '```typescript'), 'language change only edits the fence');
    await press(editKeys.undo);
    eq(await markdown(), initial, 'undo reverts the language change');
    eq(await pre.evaluate(el => getComputedStyle(el).whiteSpace), 'pre-wrap', 'wrap survives the language undo');
  } finally {
    await page.setViewportSize({ width: 1180, height: 800 });
  }
});

await section('nested-list-styles', async () => {
  await resetClean();
  await press('ControlOrMeta+/');
  await sleep(120);
  const nestedMd = [
    '- [ ] 尚未完成',
    '  - 嵌套的子项目',
    '  - 第二个子项目',
    '    - 更深一层',
    '- [x] 已完成',
    '  - [ ] 嵌套的任务',
    '  - 普通子项',
    '    1. 有序子项一',
    '    2. 有序子项二',
    '',
  ].join('\n');
  await page.locator('#source-editor').fill(nestedMd);
  await sleep(150);
  await press('ControlOrMeta+/');
  await sleep(300);
  const nestedInfo = await page.evaluate(() => {
    const root = window.__lqTest.element('.tiptap');
    const outerTasks = root.querySelectorAll('ul[data-type="taskList"]');
    const nestedBulletLis = Array.from(root.querySelectorAll('ul[data-type="taskList"] > li > div > ul:not([data-type="taskList"]) > li'));
    const nestedTaskList = root.querySelector('ul[data-type="taskList"] ul[data-type="taskList"]');
    const nestedTaskLis = nestedTaskList ? Array.from(nestedTaskList.querySelectorAll(':scope > li')) : [];
    const nestedOlLis = Array.from(root.querySelectorAll('ul[data-type="taskList"] ol > li'));
    const directTaskLis = Array.from(window.__lqTest.element('ul[data-type="taskList"]', root).querySelectorAll(':scope > li'));
    const style = (el: Element) => { const s = getComputedStyle(el); return { display: s.display, listStyleType: s.listStyleType, paddingLeft: s.paddingLeft }; };
    return {
      taskLists: outerTasks.length,
      nestedBullet: nestedBulletLis.map(el => ({ text: el.textContent.trim(), ...style(el) })),
      nestedTasks: nestedTaskLis.map(el => ({ text: el.textContent.trim(), ...style(el), checkbox: !!el.querySelector(':scope > label input[type="checkbox"]') })),
      nestedOrdered: nestedOlLis.map(el => ({ text: el.textContent.trim(), ...style(el) })),
      directTasks: directTaskLis.map(el => ({ text: el.textContent.trim(), ...style(el) })),
      html: root.innerHTML,
    };
  });
  check(nestedInfo.taskLists >= 2, 'nested taskList is its own list', JSON.stringify({ taskLists: nestedInfo.taskLists }));
  check(nestedInfo.nestedBullet.length === 3, 'ordinary nested bullets under task items exist', JSON.stringify(nestedInfo.nestedBullet));
  check(nestedInfo.nestedBullet.every(li => li.display === 'list-item' && li.listStyleType !== 'none'), 'nested ordinary bullet li keeps list-item display + visible marker', JSON.stringify(nestedInfo.nestedBullet));
  check(nestedInfo.nestedOrdered.length === 2 && nestedInfo.nestedOrdered.every(li => li.display === 'list-item' && li.listStyleType !== 'none'), 'nested ordered list under task keeps numbering marker', JSON.stringify(nestedInfo.nestedOrdered));
  check(nestedInfo.nestedTasks.length === 1 && nestedInfo.nestedTasks.every(li => li.display === 'flex' && li.listStyleType === 'none' && li.checkbox), 'nested task item still uses checkbox flex layout', JSON.stringify(nestedInfo.nestedTasks));
  check(nestedInfo.directTasks.length === 2 && nestedInfo.directTasks.every(li => li.display === 'flex' && li.listStyleType === 'none'), 'direct task items hide native markers', JSON.stringify(nestedInfo.directTasks));
  // Compare bounding boxes: nested marker would be painted left of the text; ensure the li content starts to the right.
  const markerSpace = await page.evaluate(() => {
    const li = window.__lqTest.element('.tiptap ul[data-type="taskList"] > li > div > ul:not([data-type="taskList"]) > li');
    const range = document.createRange();
    range.selectNodeContents(li);
    const r = range.getBoundingClientRect();
    const l = li.getBoundingClientRect();
    return { liLeft: l.left, liRight: l.right, textLeft: r.left };
  });
  check(markerSpace.liLeft < markerSpace.textLeft, 'nested bullet li has room for its marker before text', JSON.stringify(markerSpace));
  await page.screenshot({ path: path.join(shots, '44-nested-lists.png') });
});
