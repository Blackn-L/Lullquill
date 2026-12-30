import path from 'node:path';
import {
  check, eq, markdown, menuItem, openMenu, page, press, resetClean, section, shots, sleep, state,
} from './harness.ts';

await section('image-manager-smoke', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });
  await resetClean();

  // Browser preview: image paste is owned by the asset pipeline and explained.
  const beforePaste = await markdown();
  const pastePrevented = await page.evaluate(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], 'shot.png', { type: 'image/png' }));
    const event = new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true });
    window.__lqTest.element('.tiptap').dispatchEvent(event);
    return event.defaultPrevented;
  });
  await sleep(200);
  check(pastePrevented, 'image file paste is intercepted before the rich editor sees it');
  check((await page.locator('.toast').innerText()).includes('浏览器预览模式不支持保存本地图片'), 'image paste without a desktop gateway shows the existing friendly preview notice');
  eq(await markdown(), beforePaste, 'rejected preview image paste leaves the document unchanged');
  eq(await page.locator('.tiptap img[src]').count(), 0, 'no image node or binary payload is inserted in preview');
  eq(await page.locator('#source-editor').inputValue(), '', 'no Markdown image syntax is inserted in preview');

  // Format → 图片资源… opens the manager on an untitled document.
  await openMenu('格式');
  const formatIds = await page.locator('.menu-panel [data-menu-item]').evaluateAll(items => items.map(item => item.dataset.menuItem));
  check(formatIds.includes('format.image') && formatIds.includes('format.assets') && formatIds.includes('format.clear'), 'Format menu keeps 图片… and 清除格式 and adds 图片资源…', JSON.stringify(formatIds));
  check((await menuItem('format.image').isEnabled()) && (await menuItem('format.assets').isEnabled()), 'both 图片… and 图片资源… are enabled in rich mode');
  check((await menuItem('format.assets').innerText()).includes('图片资源…'), 'format.assets is labelled 图片资源…');
  await menuItem('format.assets').click();
  await page.waitForSelector('.image-manager-dialog', { timeout: 10000 });
  await sleep(200);
  eq(await page.locator('.modal-card').count(), 1, '图片资源… opens the resource manager dialog');
  eq((await page.locator('.modal-title').textContent())?.trim(), '图片资源', 'resource manager dialog title');
  eq(await page.locator('.image-manager-dialog').getAttribute('role'), 'dialog', 'resource manager is a modal dialog');
  const managerText = await page.locator('.image-manager').innerText();
  check(managerText.includes('请先保存文档后管理图片资源'), 'untitled document shows the manager explanation instead of assets', managerText.slice(0, 140));
  check(managerText.includes('assets'), 'manager explanation mentions the assets directory');
  eq(await page.locator('.image-manager__row').count(), 0, 'untitled document lists no assets');
  await page.screenshot({ path: path.join(shots, '134-image-manager-untitled.png') });
  await page.locator('.image-manager__footer [data-action="close"]').click();
  await sleep(220);
  eq(await page.locator('.modal-card').count(), 0, 'resource manager closes via 关闭');

  // Still reachable from source mode; rich-only image URL dialog stays disabled.
  await press('ControlOrMeta+/');
  await sleep(180);
  eq((await state()).mode, 'source', 'switched to source mode for manager availability check');
  await openMenu('格式');
  check((await menuItem('format.assets').isEnabled()) && (await menuItem('format.image').isDisabled()), '图片资源… stays enabled in source mode while rich-only 图片… is disabled');
  await menuItem('format.assets').click();
  await page.waitForSelector('.image-manager-dialog', { timeout: 10000 });
  await sleep(180);
  eq((await page.locator('.modal-title').textContent())?.trim(), '图片资源', 'resource manager opens from source mode');
  check((await page.locator('.image-manager').innerText()).includes('请先保存文档后管理图片资源'), 'source-mode untitled manager shows the same explanation');
  await page.locator('.image-manager__footer [data-action="close"]').click();
  await sleep(220);
  eq(await page.locator('.modal-card').count(), 0, 'source-mode resource manager closes');
  eq((await state()).mode, 'source', 'opening and closing the manager does not change editor mode');
  await press('ControlOrMeta+/');
  await sleep(180);
  eq((await state()).mode, 'wysiwyg', 'returns to rich mode after the manager smoke');
});
