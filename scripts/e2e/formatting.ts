import path from 'node:path';
import {
  check, clearDoc, context, editKeys, eq, insert, markdown, menuItem, openMenu, page,
  press, resetClean, section, shots, sleep,
} from './harness.ts';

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
  const imageInfo = await page.evaluate(() => ({
    src: document.querySelector('.tiptap img')?.getAttribute('src'),
    alt: document.querySelector('.tiptap img')?.getAttribute('alt'),
    md: window.__lqTest.api.getMarkdown(),
  }));
  check(imageInfo.src === 'assets/demo.png' && imageInfo.alt === '示意图', 'image inserted with relative src and alt', JSON.stringify(imageInfo));
  check(imageInfo.md.includes('![示意图](assets/demo.png)'), 'image serialises to Markdown', imageInfo.md);
});

await section('formatting-and-table-toolbar', async () => {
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
  await sleep(200);
  const tableInfo = await page.evaluate(() => ({
    tables: document.querySelectorAll('.tiptap table').length,
    rows: document.querySelectorAll('.tiptap table tr').length,
    cols: document.querySelectorAll('.tiptap table tr:first-child th, .tiptap table tr:first-child td').length,
    headers: document.querySelectorAll('.tiptap table th').length,
    toolbarHidden: window.__lqTest.element('#table-toolbar').hidden,
  }));
  check(tableInfo.tables === 1 && tableInfo.rows === 3 && tableInfo.cols === 3 && tableInfo.headers === 3, 'Ctrl+T inserts 3×3 table with header row', JSON.stringify(tableInfo));
  eq(tableInfo.toolbarHidden, false, 'table context toolbar visible');
  await sleep(120);
  const toolbar = await page.evaluate(() => {
    const t = window.__lqTest.element('#table-toolbar').getBoundingClientRect().toJSON();
    const table = window.__lqTest.element('.tiptap table').getBoundingClientRect().toJSON();
    return { t, table, winW: innerWidth, winH: innerHeight };
  });
  check(toolbar.t.left >= 0 && toolbar.t.right <= toolbar.winW && toolbar.t.top >= 40 && toolbar.t.bottom <= toolbar.winH - 32, 'table toolbar within viewport', JSON.stringify(toolbar));
  await page.screenshot({ path: path.join(shots, '70-table-toolbar-1180.png') });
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
  await sleep(60);
  await page.locator('[data-table-action="addRowAfter"]').click();
  await sleep(140);
  let counts = await page.evaluate(() => ({ rows: document.querySelectorAll('.tiptap table tr').length, cols: document.querySelectorAll('.tiptap table tr:first-child > *').length }));
  eq(counts.rows, 4, 'toolbar 加行 adds a row below');
  await page.locator('[data-table-action="addColumnAfter"]').click();
  await sleep(140);
  counts = await page.evaluate(() => ({ rows: document.querySelectorAll('.tiptap table tr').length, cols: document.querySelectorAll('.tiptap table tr:first-child > *').length }));
  eq(counts.cols, 4, 'toolbar 加列 adds a column to the right');
  await page.locator('[data-table-action="deleteRow"]').click();
  await sleep(140);
  counts = await page.evaluate(() => ({ rows: document.querySelectorAll('.tiptap table tr').length, cols: document.querySelectorAll('.tiptap table tr:first-child > *').length }));
  eq(counts.rows, 3, 'toolbar 删行 removes current row');
  await page.locator('[data-table-action="deleteColumn"]').click();
  await sleep(140);
  counts = await page.evaluate(() => ({ rows: document.querySelectorAll('.tiptap table tr').length, cols: document.querySelectorAll('.tiptap table tr:first-child > *').length }));
  eq(counts.cols, 3, 'toolbar 删列 removes current column');
  const tableText = await page.locator('.tiptap').innerText();
  check(tableText.includes('列二'), 'untouched header content survives toolbar row/column actions', tableText.replace(/\s+/g, ' '));
  await page.screenshot({ path: path.join(shots, '71-table-after-actions-1180.png') });
  await page.locator('[data-table-action="deleteTable"]').click();
  await sleep(160);
  eq(await page.locator('.tiptap table').count(), 0, 'toolbar 删除表格 removes table');
  eq(await page.locator('#table-toolbar').isHidden(), true, 'toolbar hides after table deleted');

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
    fDisabled > 0 && fEnabled === 1 && (await menuItem('format.assets').isEnabled()),
    'format menu in source mode disables rich-only items but keeps 图片资源… enabled',
    `${fDisabled}/${fEnabled}`,
  );
  await press('Escape');
  await openMenu('文件');
  eq(await page.locator('.menu-panel .menu-item:disabled').count(), 0, 'file menu remains enabled in source mode');
  await press('Escape');
  await press('ControlOrMeta+/');
  await sleep(180);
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
