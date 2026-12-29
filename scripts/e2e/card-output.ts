import path from 'node:path';
import { check, createNativeDesktop, eq, mockRoot, required, section, url } from './harness.ts';

await section('card-output', async () => {
  const mock = await createNativeDesktop();
  try {
    const p = mock.page;
    const file = path.join(mockRoot, '湖边手记.md');
    mock.pendingOpenFiles.push(file);
    mock.setFile(file, '磁盘原稿');
    mock.setFile('图 1.png', 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aZkAAAAASUVORK5CYII=');
    const item = p.locator('[data-menu-item="file.exportCards"]');
    const toggle = p.locator('[data-menu-item="view.showCardExport"]');
    const dialog = p.locator('.modal--cards');
    const canvas = dialog.locator('canvas');
    const scope = p.locator('#cards-scope');
    const paging = p.locator('.cards-paging [aria-live]');
    const text = () => canvas.getAttribute('aria-label');
    const open = async () => {
      await p.locator('#menubar-button-file').click();
      await item.click();
      await dialog.waitFor();
    };
    const dismiss = async () => {
      await p.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
    };
    const calls = () => mock.calls.filter(call => call.cmd === 'export_card_images');
    const remote: string[] = [];
    p.on('request', req => {
      if (req.url().includes('example.invalid')) remote.push(req.url());
    });
    await p.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    await p.locator('#menubar-button-view').click();
    eq(await toggle.getAttribute('aria-checked'), 'true', 'image export is available by default');
    await toggle.click();
    await p.reload({ waitUntil: 'networkidle' });
    await mock.waitReady();
    await p.locator('#menubar-button-file').click();
    eq(await item.count(), 0, 'hidden command stays out of the file menu after restart');
    eq(await p.locator('[data-menu-item="file.exportQuote"]').count(), 0, 'the same switch hides quote cards');
    await p.keyboard.press('Escape');
    await p.locator('#menubar-button-view').click();
    await toggle.click();

    await p.evaluate(() => {
      const editor = window.__lqTest.editor;
      editor.commands.setContent('前**选中文字**后', { contentType: 'markdown' });
      editor.commands.setTextSelection({ from: 2, to: 6 });
    });
    await open();
    await canvas.waitFor();
    eq(await scope.inputValue(), 'selection', 'rich selection is the default scope');
    check((await text())?.endsWith('选中文字'), 'preview contains only the selected text');
    await scope.selectOption('document');
    await canvas.waitFor();
    check((await text())?.includes('前选中文字后'), 'scope switch renders the whole draft');
    await dismiss();
    check(await p.evaluate(() => window.__lqTest.editor.isFocused && window.getSelection()?.toString() === '选中文字'),
      'closing restores rich focus and selection');

    await p.keyboard.press('ControlOrMeta+/');
    const source = p.locator('#source-editor');
    const raw = [
      '# 湖畔', '![木屋](图%201.png)', '<!-- page -->', '**第二张**', '![远山](https://example.invalid/photo.jpg)',
      '## 回家', '最后一页',
    ].join('\n\n');
    await source.fill(raw);
    await source.evaluate(() => {
      const field = window.__lqTest.source;
      const from = field.value.indexOf('**');
      field.setSelectionRange(from, from + 7, 'backward');
    });
    const before = await mock.state();
    await open();
    await canvas.waitFor();
    check((await text())?.endsWith('第二张'), 'selected source renders Markdown marks');
    eq(mock.calls.filter(c => c.cmd === 'read_export_image').length, 0, 'selection leaves other images unread');
    await scope.selectOption('document');
    await canvas.waitFor();
    eq(await paging.textContent(), '1 / 3', 'manual and heading breaks create three pages');
    check((await text())?.includes('木屋'), 'first page includes the decoded local image');
    check((await dialog.locator('.cards-warnings').textContent())?.includes('1 张'), 'missing image is reported once');
    eq(remote.length, 0, 'the preview never requests a remote image');
    const png = await canvas.evaluate(el => (el as HTMLCanvasElement).toDataURL().split(',')[1]);
    await p.locator('#cards-next').click();
    check((await text())?.includes('远山'), 'remote image keeps its alt text');
    await p.keyboard.press('ArrowRight');
    check((await text())?.includes('最后一页'), 'arrow keys page through the preview');
    await p.locator('#cards-save-all').click();
    await dialog.locator('.cards-notice', { hasText: '已导出' }).waitFor();
    const batch = required(calls()[0], 'image export call').args;
    eq(batch.documentPath, file, 'native command receives the original path');
    eq(batch.name, '湖边手记', 'batch name uses the original stem');
    eq(batch.images.length, 3, 'all pages reach the native dialog');
    // Chromium's toBlob and toDataURL can compress the same pixels differently.
    check(await p.evaluate(async sources => {
      const pixels = await Promise.all(sources.map(async data => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + data;
        await image.decode();
        const sheet = document.createElement('canvas');
        sheet.width = image.naturalWidth;
        sheet.height = image.naturalHeight;
        const context = sheet.getContext('2d')!;
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, sheet.width, sheet.height).data;
      }));
      return pixels[0].length === pixels[1].length && pixels[0].every((value, i) => value === pixels[1][i]);
    }, [png, batch.images[0]]), 'first exported PNG matches every pixel of the preview');
    const bytes = Buffer.from(batch.images[2], 'base64');
    eq(bytes.readUInt32BE(16), 1080, 'PNG width');
    eq(bytes.readUInt32BE(20), 1440, 'PNG height');
    await p.locator('#cards-settings').click();
    await p.locator('#cards-by-heading').uncheck();
    eq(await paging.textContent(), '1 / 2', 'manual break still applies without heading pagination');
    await p.locator('#cards-cover').check();
    await p.locator('#cards-cover-title').fill('封面题字');
    check((await text())?.includes('封面题字'), 'cover can have a different title');
    await p.locator('#cards-ratio').selectOption('1:1');
    await p.locator('#cards-theme').selectOption('night');
    await p.locator('#cards-format').selectOption('jpeg');
    await p.locator('#cards-next').click();
    mock.cardExportResult = false;
    await p.locator('#cards-save').click();
    await dialog.locator('.cards-notice', { hasText: '取消' }).waitFor();
    mock.cardExportResult = true;
    await p.locator('#cards-save').click();
    await dialog.locator('.cards-notice', { hasText: '已导出' }).waitFor();
    const single = required(calls()[2], 'retried image save').args;
    eq(single.format, 'jpeg', 'save this page uses the chosen format');
    eq(single.images.length, 1, 'save this page sends exactly one image');
    eq(await p.evaluate(async data => {
      const image = new Image();
      image.src = 'data:image/jpeg;base64,' + data;
      await image.decode();
      return image.naturalWidth + 'x' + image.naturalHeight;
    }, single.images[0]), '1080x1080', 'JPEG decodes at the chosen size');
    await p.locator('#cards-ratio').selectOption('long');
    check((await text())?.includes('最后一页') && (await text())?.includes('封面题字'), 'long image combines all pages');
    await dismiss();
    eq(await source.inputValue(), raw, 'layout changes do not edit Markdown');
    eq((await mock.state()).revision, before.revision, 'draft revision stays intact');
    eq(mock.files.get(file), '磁盘原稿', 'export leaves the disk document intact');
    check(await p.evaluate(() => {
      const field = window.__lqTest.source;
      return field === document.activeElement && field.selectionDirection === 'backward'
        && field.value.slice(field.selectionStart, field.selectionEnd) === '**第二张**';
    }), 'focus and backward selection return to the source');
    await source.fill('');
    await open();
    await dialog.getByText(/没有可导出|暂无可导出/).first().waitFor();
    check(await p.locator('#cards-save').isDisabled(), 'empty drafts cannot be saved as blank images');
    await dismiss();
  } finally {
    await mock.close();
  }
});

await section('card-presets-and-quotes', async () => {
  const mock = await createNativeDesktop();
  const p = mock.page;
  try {
    p.setDefaultTimeout(5000);
    await p.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    const field = (id: string) => p.locator('#cards-' + id);
    const canvas = p.locator('.cards-stage canvas');
    const open = async (command: 'exportQuote' | 'exportCards') => {
      await p.locator('#menubar-button-file').click();
      await p.locator('[data-menu-item="file.' + command + '"]').click();
      await canvas.waitFor();
      await field('settings').click();
    };
    const close = async () => {
      await p.keyboard.press('Escape');
      await p.locator('.modal--cards').waitFor({ state: 'hidden' });
    };
    const excerpt = '岸边落满了银杏叶。';
    await p.evaluate(excerpt => {
      const editor = window.__lqTest.editor;
      editor.commands.setContent('前' + excerpt + '后', { contentType: 'markdown' });
      editor.commands.setTextSelection({ from: 2, to: 2 + excerpt.length });
    }, excerpt);
    await open('exportQuote');
    eq(await p.locator('#cards-scope, #cards-cover, #cards-by-heading').count(), 0, 'quote uses only the selection');
    await field('theme').selectOption('night');
    await field('format').selectOption('jpeg');
    await field('quote-source').fill('江南手记');
    const label = await canvas.getAttribute('aria-label');
    check(label?.includes(excerpt) && label.includes('江南手记') && !label.includes('前') && !label.includes('后'),
      'the quote contains just the selected text and its source', label ?? '');
    await p.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          write: async ([item]: ClipboardItem[]) => {
            const blob = await item.getType('image/png');
            const bitmap = await createImageBitmap(blob);
            const copy = document.createElement('canvas');
            copy.width = bitmap.width;
            copy.height = bitmap.height;
            copy.getContext('2d')!.drawImage(bitmap, 0, 0);
            bitmap.close();
            const original = document.querySelector<HTMLCanvasElement>('.cards-stage canvas')!;
            const samePixels = original.toDataURL() === copy.toDataURL();
            original.dataset.copied = [blob.type, copy.width, copy.height, samePixels].join(',');
          },
        },
      });
    });
    await field('copy').click();
    await p.locator('.cards-notice', { hasText: '已复制' }).waitFor();
    eq(await canvas.getAttribute('data-copied'), 'image/png,1080,1440,true', 'PNG clipboard pixels match the original preview');
    await close();
    await open('exportCards');
    eq(await field('theme').inputValue(), 'paper', 'quote preferences are separate from normal cards');
    await field('template').selectOption('notes');
    await field('ratio').selectOption('1:1');
    await field('cover').check();
    await field('cover-template').selectOption('magazine');
    await field('cover-title').fill('临时标题');
    await field('cover-subtitle').fill('临时副题');
    await field('cover-author').fill('临时作者');
    await field('signature').fill('临时署名');
    const title = await canvas.getAttribute('aria-label');
    check(['临时标题', '临时副题', '临时作者'].every(word => title?.includes(word)), 'cover includes independent text fields');
    await field('store-preset').click();
    await p.getByLabel('模板名称').press('Escape');
    check(await field('store-preset').isVisible() && !await p.getByLabel('模板名称').count(),
      'Escape cancels naming a preset and leaves the preview open');
    await field('store-preset').click();
    await p.getByLabel('模板名称').fill('冬日手记');
    await p.getByRole('button', { name: '保存模板' }).click();
    eq(await field('preset').inputValue(), '冬日手记', 'new named template is active');
    await close();
    await p.keyboard.press('ControlOrMeta+/');
    const source = p.locator('#source-editor');
    await source.fill('新稿\n\n**另一篇文章**');
    await open('exportCards');
    eq(await field('ratio').inputValue(), '1:1', 'reopening restores the previous aspect ratio');
    check(!await field('cover').isChecked(), 'a fresh export starts without a cover');
    await field('template').selectOption('classic');
    await field('preset').selectOption('冬日手记');
    check(await field('cover').isChecked() && await field('cover-template').inputValue() === 'magazine' &&
      await field('template').inputValue() === 'notes', 'applying a preset restores distinct body and cover templates');
    for (const name of ['cover-title', 'cover-subtitle', 'cover-author', 'signature']) {
      eq(await field(name).inputValue(), '', name + ' is private to the previous export');
    }
    await p.getByRole('button', { name: '删除模板' }).click();
    await p.getByRole('button', { name: '确认删除' }).click();
    eq(await field('preset').count(), 0, 'deleting the last preset removes the picker');
    await close();
    await source.evaluate(() => window.__lqTest.source.setSelectionRange(4, 13, 'backward'));
    await open('exportQuote');
    check((await canvas.getAttribute('aria-label'))?.endsWith('另一篇文章'), 'source selection is typeset without Markdown syntax');
    eq(await field('quote-source').inputValue(), '', 'the previous attribution is cleared');
    eq(await field('theme').inputValue(), 'night', 'the quote theme is remembered independently');
    await close();
    eq(await source.inputValue(), '新稿\n\n**另一篇文章**', 'cards never rewrite the draft');
  } finally {
    await mock.close();
  }
});
