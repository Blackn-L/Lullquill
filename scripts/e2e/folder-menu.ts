import path from 'node:path';
import { check, createNativeDesktop, eq, mockRoot, nativeDeferred, required, section, url } from './harness.ts';
import { contrastOn, opaqueBackdrop, parseCssColor } from './colors.ts';

// Same-folder Markdown quick picker: the chip at the trailing end of the tab
// strip opens a read-only sibling listing; selecting opens or focuses tabs.
await section('folder-menu', async () => {
  const mock = await createNativeDesktop();
  try {
    const p = mock.page;
    const notesDir = path.join(mockRoot, 'notes');
    const otherDir = path.join(mockRoot, 'other');
    const A = path.join(notesDir, 'alpha.md');
    const B = path.join(notesDir, 'Beta.MD');
    const C = path.join(notesDir, 'gamma.txt');
    const D = path.join(notesDir, 'delta.markdown');
    const N = path.join(notesDir, 'notes.pdf');
    const O = path.join(otherDir, 'outside.md');
    mock.setFile(A, '# Alpha\n\nAlpha body.\n');
    mock.setFile(B, '# Beta\n\nBeta body.\n');
    mock.setFile(C, '# Gamma\n\nGamma body.\n');
    mock.setFile(D, '# Delta\n\nDelta body.\n');
    mock.setFile(N, 'not markdown');
    mock.setFile(O, '# Outside\n\nOther folder.\n');
    await p.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    await p.waitForSelector('#folder-menu-trigger', { timeout: 6000 });
    const trigger = p.locator('#folder-menu-trigger');
    const folderCalls = () => mock.calls.filter(call => call.cmd === 'list_folder_markdown_files');
    const readMenu = () => p.evaluate(() => {
      const menu = window.__lqTest.element('.folder-menu');
      const menuStyle = getComputedStyle(menu);
      const menuRect = menu.getBoundingClientRect();
      const triggerEl = window.__lqTest.element('#folder-menu-trigger');
      const triggerStyle = getComputedStyle(triggerEl);
      const triggerRect = triggerEl.getBoundingClientRect();
      const titleEl = window.__lqTest.element('.folder-menu__title', menu);
      const countEl = window.__lqTest.element('.folder-menu__count', menu);
      const pathEl = window.__lqTest.element('.folder-menu__path', menu);
      const locationEl = menu.querySelector<HTMLButtonElement>('.folder-menu__location');
      const openIcon = menu.querySelector('.folder-menu__open-icon');
      const hintEl = menu.querySelector<HTMLElement>('.folder-menu__hint');
      const locationRect = locationEl?.getBoundingClientRect();
      const countRect = countEl.getBoundingClientRect();
      const textStyle = (el: Element) => {
        const { color, fontSize, fontWeight, fontFamily } = getComputedStyle(el);
        return { color, fontSize, fontWeight, fontFamily };
      };
      const rowStyle = (row: HTMLElement) => {
        const cs = getComputedStyle(row);
        const dot = row.querySelector('.folder-menu__dirty-dot');
        const check = row.querySelector('.folder-menu__check');
        const fileIcon = row.querySelector('.folder-menu__file-icon');
        return {
          path: row.dataset.folderPath ?? null,
          name: row.querySelector('.folder-menu__file-name')?.textContent ?? '',
          active: row.dataset.active ?? null,
          ariaCurrent: row.getAttribute('aria-current'),
          dirty: row.dataset.dirty ?? null,
          backgroundColor: cs.backgroundColor,
          color: cs.color,
          fontWeight: cs.fontWeight,
          padding: cs.padding,
          gap: cs.gap,
          minHeight: cs.minHeight,
          height: +row.getBoundingClientRect().height.toFixed(2),
          hasCheck: Boolean(check),
          checkAriaHidden: check ? check.getAttribute('aria-hidden') : null,
          checkColor: check ? getComputedStyle(check).color : null,
          iconColor: fileIcon ? getComputedStyle(fileIcon).color : null,
          hasDot: Boolean(dot),
          dotColor: dot ? getComputedStyle(dot).backgroundColor : null,
          dotWidth: dot ? getComputedStyle(dot).width : null,
          dotHeight: dot ? getComputedStyle(dot).height : null,
          dirtyTitle: row.querySelector('.folder-menu__dirty')?.getAttribute('title') ?? null,
          hiddenDirty: row.querySelector('.folder-menu__dirty [class~="sr-only"]')?.textContent ?? null,
          rowTitle: row.getAttribute('title'),
        };
      };
      return {
        menu: {
          x: +menuRect.x.toFixed(2),
          y: +menuRect.y.toFixed(2),
          right: +menuRect.right.toFixed(2),
          bottom: +menuRect.bottom.toFixed(2),
          width: +menuRect.width.toFixed(2),
          height: +menuRect.height.toFixed(2),
          backgroundColor: menuStyle.backgroundColor,
          borderColor: menuStyle.borderColor,
          borderRadius: menuStyle.borderRadius,
          boxShadow: menuStyle.boxShadow,
          maxHeight: menuStyle.maxHeight,
          overflowY: menuStyle.overflowY,
          ariaLabel: menu.getAttribute('aria-label'),
          separator: Boolean(menu.querySelector('.folder-menu__separator')),
          role: menu.getAttribute('role'),
        },
        trigger: {
          x: +triggerRect.x.toFixed(2),
          right: +triggerRect.right.toFixed(2),
          top: +triggerRect.top.toFixed(2),
          bottom: +triggerRect.bottom.toFixed(2),
          width: +triggerRect.width.toFixed(2),
          height: +triggerRect.height.toFixed(2),
          backgroundColor: triggerStyle.backgroundColor,
          color: triggerStyle.color,
          expanded: triggerEl.getAttribute('aria-expanded'),
          ariaLabel: triggerEl.getAttribute('aria-label'),
          titleAttr: triggerEl.getAttribute('title'),
        },
        location: locationEl && locationRect ? {
          tag: locationEl.tagName,
          type: locationEl.getAttribute('type'),
          className: locationEl.className,
          ariaLabel: locationEl.getAttribute('aria-label'),
          titleAttr: locationEl.getAttribute('title'),
          text: locationEl.innerText,
          containsTitle: Boolean(locationEl.contains(titleEl)),
          containsPath: locationEl.contains(pathEl),
          containsCount: locationEl.contains(countEl),
          hasOpenIcon: Boolean(locationEl.contains(openIcon)),
          openIconColor: openIcon ? getComputedStyle(openIcon).color : null,
          rect: { left: +locationRect.left.toFixed(2), right: +locationRect.right.toFixed(2), top: +locationRect.top.toFixed(2), bottom: +locationRect.bottom.toFixed(2), height: +locationRect.height.toFixed(2) },
          borderRadius: getComputedStyle(locationEl).borderRadius,
          backgroundColor: getComputedStyle(locationEl).backgroundColor,
          color: getComputedStyle(locationEl).color,
          countOutside: !locationEl.contains(countEl),
          countRect: { left: +countRect.left.toFixed(2), right: +countRect.right.toFixed(2), top: +countRect.top.toFixed(2), bottom: +countRect.bottom.toFixed(2) },
        } : null,
        hint: hintEl?.innerText ?? null,
        hintText: hintEl?.textContent ?? null,
        hintLines: hintEl ? Array.from(hintEl.querySelectorAll('.folder-menu__hint-line')).map(el => el.textContent ?? '') : [],
        hintStyle: hintEl ? { ...textStyle(hintEl), borderTopWidth: getComputedStyle(hintEl).borderTopWidth, borderTopColor: getComputedStyle(hintEl).borderTopColor } : null,
        title: titleEl?.textContent ?? null,
        titleStyle: textStyle(titleEl),
        titleTitle: titleEl?.getAttribute('title') ?? null,
        count: countEl?.textContent ?? null,
        countStyle: textStyle(countEl),
        path: pathEl?.textContent ?? null,
        pathTitle: pathEl?.getAttribute('title') ?? null,
        pathStyle: textStyle(pathEl),
        rows: Array.from(menu.querySelectorAll<HTMLElement>('.folder-menu__item[data-folder-path]')).map(rowStyle),
      };
    });
    type Menu = Awaited<ReturnType<typeof readMenu>>;
    const alphaRow = (template: Menu) => required(template.rows.find(row => row.name === 'alpha.md'), 'alpha.md row');
    const betaRow = (template: Menu) => required(template.rows.find(row => row.name === 'Beta.MD'), 'Beta.MD row');
    const deltaRow = (template: Menu) => required(template.rows.find(row => row.name === 'delta.markdown'), 'delta.markdown row');

    // 1) Unsaved welcome placeholder: trigger is present and helpful, but never fetches.
    eq(await trigger.evaluate(el => el.tagName), 'BUTTON', 'folder trigger is a native button');
    eq(await trigger.getAttribute('type'), 'button', 'folder trigger has type=button');
    eq(await trigger.getAttribute('aria-label'), '当前目录：保存当前文档后，可在这里查看本目录的 Markdown 文档', 'unsaved trigger explains the current-directory list is unavailable until saving');
    eq((await trigger.innerText()).trim(), '当前目录', 'unsaved trigger label falls back to 当前目录');
    eq(await trigger.getAttribute('title'), '当前目录：保存当前文档后，可在这里查看本目录的 Markdown 文档', 'unsaved trigger title uses the current-directory wording');
    check((await trigger.getAttribute('title') || '').includes('保存'), 'unsaved trigger tooltip explains how saving enables the folder list');
    eq(await trigger.getAttribute('aria-expanded'), 'false', 'trigger starts collapsed');
    await trigger.click();
    await p.waitForSelector('.folder-menu');
    await mock.sleep(140);
    eq(await trigger.getAttribute('aria-expanded'), 'true', 'trigger reports aria-expanded while open');
    eq(folderCalls().length, 0, 'unsaved document never calls list_folder_markdown_files');
    const unsaved = await p.evaluate(() => {
      const menu = window.__lqTest.element('.folder-menu');
      return {
        text: menu.innerText,
        ariaLabel: menu.getAttribute('aria-label'),
        items: menu.querySelectorAll('[data-folder-path]').length,
        allMenuItems: menu.querySelectorAll('[role="menuitem"]').length,
        title: menu.querySelector('.folder-menu__empty-title')?.textContent ?? null,
        body: menu.querySelector('.folder-menu__empty-text')?.textContent ?? null,
        icon: Boolean(menu.querySelector('.folder-menu__empty-icon')),
        hint: menu.querySelector('.folder-menu__hint')?.textContent ?? null,
      };
    });
    eq(unsaved.ariaLabel, '当前目录文档', 'unsaved picker still uses the current-directory dialog label');
    eq(unsaved.title, '保存后可查看当前目录', 'unsaved empty state title names the current directory');
    check(Boolean(unsaved.body?.includes('当前目录') && unsaved.body?.includes('Markdown')), 'unsaved menu explains that saving enables the current-directory list', unsaved.body ?? '');
    eq(unsaved.hint, null, 'unsaved empty state has no file-listing footer hint');
    check(unsaved.icon, 'unsaved empty state has a quiet folder icon');
    eq(unsaved.items, 0, 'unsaved menu renders no file rows');
    eq(unsaved.allMenuItems, 0, 'unsaved menu renders no menu items');
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !document.querySelector('.folder-menu'));
    await mock.sleep(120);
    eq(await trigger.getAttribute('aria-expanded'), 'false', 'Escape collapses the controlled menu');
    eq(await p.evaluate(() => document.activeElement?.id || ''), 'folder-menu-trigger', 'Escape returns focus to the folder trigger');

    // Open files across two folders; only the active document's folder is listed.
    await mock.openFileByDialog(A);
    await mock.openFileByDialog(B);
    await mock.openFileByDialog(C);
    // delta.markdown stays closed for now: it is listed as a sibling but has no tab yet.
    await mock.openFileByDialog(O);
    await p.locator('.tab-item', { hasText: 'alpha.md' }).click();
    await mock.sleep(240);
    eq((await trigger.innerText()).trim(), 'notes', 'trigger label derives the active folder name from documentPath');
    eq(await trigger.getAttribute('aria-label'), '当前目录：notes', 'saved trigger aria-label names the current directory');
    eq(await trigger.getAttribute('title'), '当前目录：notes（点击查看本目录的 Markdown 文档）', 'saved trigger title invites opening the current-directory document list');
    const rest = await trigger.evaluate(el => {
      const cs = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const inactive = window.__lqTest.element('.tab-item:not(.is-active)');
      const add = window.__lqTest.element('.tab-new').getBoundingClientRect();
      const workspace = window.__lqTest.element('.workspace-tabs').getBoundingClientRect();
      return {
        rect: { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height },
        add: { x: add.x, y: add.y, right: add.right, bottom: add.bottom, width: add.width, height: add.height },
        workspace: { x: workspace.x, right: workspace.right, paddingRight: parseFloat(getComputedStyle(window.__lqTest.element('.workspace-tabs')).paddingRight) },
        radius: cs.borderRadius, paddingTop: cs.paddingTop, paddingRight: cs.paddingRight, paddingBottom: cs.paddingBottom, paddingLeft: cs.paddingLeft,
        gap: cs.gap, fontWeight: cs.fontWeight, color: cs.color, backgroundColor: cs.backgroundColor,
        inactiveColor: getComputedStyle(inactive).color, inactiveWeight: getComputedStyle(inactive).fontWeight,
      };
    });
    check(Math.abs(rest.rect.height - 28) <= 0.5, `resting trigger is 28px tall (${rest.rect.height})`);
    eq(rest.radius, '8px', 'trigger radius is 8px');
    check(rest.paddingTop === '0px' && rest.paddingRight === '8px' && rest.paddingBottom === '0px' && rest.paddingLeft === '8px', 'trigger padding is 0 8px', JSON.stringify(rest));
    eq(rest.gap, '6px', 'trigger icon/label/chevron gap is 6px');
    eq(rest.fontWeight, '400', 'trigger label uses regular weight');
    eq(rest.fontWeight, rest.inactiveWeight, 'trigger weight matches inactive tabs');
    eq(rest.color, rest.inactiveColor, 'resting trigger uses the muted inactive-tab ink');
    eq(rest.backgroundColor, 'rgba(0, 0, 0, 0)', 'resting trigger has no fill');
    check(Math.abs((rest.rect.y + rest.rect.bottom) / 2 - (rest.add.y + rest.add.bottom) / 2) <= 0.6, 'trigger is vertically centered with the + control / tab pills', JSON.stringify(rest));
    check(rest.add.right < rest.rect.x && rest.rect.right <= rest.workspace.right - rest.workspace.paddingRight + 0.6, 'trigger sits at the trailing end of the strip after +', JSON.stringify(rest));

    // 2) Real pointer click opens the menu and lists only same-folder openable docs.
    mock.calls = [];
    await trigger.click();
    await p.waitForSelector('.folder-menu [data-folder-path]');
    await mock.sleep(200);
    eq(folderCalls().length, 1, 'opening the menu fetches the sibling list once');
    eq(folderCalls()[0]?.args.documentPath, A, 'list_folder_markdown_files receives the camelCase documentPath argument of the active document');
    let menu = await readMenu();
    check(Boolean(menu), 'menu content is portaled and open');
    check(Math.abs(menu.menu.width - 312) <= 1, `menu width is about 312px (${menu.menu.width})`);
    eq(menu.menu.borderRadius, '10px', 'menu radius is 10px');
    check(menu.menu.backgroundColor !== 'rgba(0, 0, 0, 0)' && menu.menu.borderColor !== 'rgba(0, 0, 0, 0)', 'menu paints the raised surface with a border');
    check(menu.menu.boxShadow !== 'none', 'menu keeps the existing shadow token');
    eq(menu.menu.maxHeight, '380px', 'menu height is capped at 380px on a tall viewport');
    eq(menu.menu.overflowY, 'auto', 'menu content scrolls vertically');
    eq(menu.menu.separator, true, 'header is separated from rows');
    check(menu.menu.ariaLabel === '当前目录文档' && menu.menu.role === 'dialog', 'picker exposes a named dialog for the current-directory documents');
    eq(await p.getByRole('menu', { name: '当前目录文件' }).count(), 1, 'file rows belong to a separate menu named for current-directory files');
    eq(menu.menu.x, 858, 'menu aligns its trailing edge with the trigger');
    eq(menu.menu.right, menu.trigger.right, 'menu right edge matches trigger right edge');
    eq(menu.title, 'notes', 'header shows the actual folder name from the listing');
    eq(menu.titleStyle.fontWeight, '600', 'header folder name uses weight 600');
    eq(menu.titleStyle.fontSize, '13px', 'header folder name is 13px');
    eq(menu.count, '共 4 篇', 'header count reports the total openable Markdown siblings without search');
    eq(menu.countStyle.fontSize, '11.5px', 'header count is 11.5px');
    eq(menu.countStyle.color, rest.color, 'header count uses muted ink');
    eq(menu.path, notesDir, 'header second line shows the full directory path');
    eq(menu.pathTitle, notesDir, 'header path keeps the full path in title for truncation');
    eq(menu.pathStyle.fontSize, '11.5px', 'header path is 11.5px');
    eq(menu.pathStyle.color, rest.color, 'header path uses muted ink');
    check(/mono/i.test(menu.pathStyle.fontFamily), 'header path uses the monospace font stack', menu.pathStyle.fontFamily);
    check(Boolean(menu.location), 'header exposes a location button');
    eq(menu.location?.tag, 'BUTTON', 'header location is a native button');
    eq(menu.location?.type, 'button', 'header location button has type=button');
    eq(menu.location?.ariaLabel, '在文件资源管理器中打开当前目录', 'header location button aria-label says it opens the current directory in the file manager');
    eq(menu.location?.titleAttr, '在文件资源管理器中打开当前目录', 'header location button title repeats the file-manager action');
    eq(menu.location?.containsTitle, true, 'directory name is inside the clickable location button');
    eq(menu.location?.containsPath, true, 'full directory path is inside the clickable location button');
    eq(menu.location?.hasOpenIcon, true, 'location button carries the FolderOpen icon');
    eq(menu.location?.openIconColor, rest.color, 'location FolderOpen icon uses muted ink');
    eq(menu.location?.containsCount, false, 'header count is outside the clickable location button');
    check(Boolean(menu.location?.countOutside) && (menu.location?.countRect.left ?? 0) >= (menu.location?.rect.right ?? Infinity), 'header count sits to the right of the location button without covering it', JSON.stringify({ location: menu.location?.rect, count: menu.location?.countRect }));
    eq(menu.location?.backgroundColor, 'rgba(0, 0, 0, 0)', 'location button rests transparent');
    eq(menu.location?.color, menu.trigger.color, 'location button uses the primary ink on the raised menu surface');
    eq(menu.location?.borderRadius, '7px', 'location button uses the shared 7px matte radius');
    eq(menu.hint, '仅列出本层 Markdown 文件（md / markdown / mdown / mkd / txt）', 'footer hint explains the listed extensions and non-recursive scope');
    eq(menu.hintStyle?.fontSize, '11.5px', 'footer hint uses quiet small type');
    eq(menu.hintStyle?.color, rest.color, 'footer hint uses muted ink');
    eq(menu.hintStyle?.borderTopWidth, '1px', 'footer hint is separated by a soft hairline');
    check(menu.hintLines.length === 1 && menu.hintLines[0] === '仅列出本层 Markdown 文件（md / markdown / mdown / mkd / txt）', 'multi-file folder shows only the scope hint', JSON.stringify(menu.hintLines));
    check(menu.trigger.backgroundColor !== 'rgba(0, 0, 0, 0)' && menu.trigger.backgroundColor === alphaRow(menu).backgroundColor, 'open trigger and active row share the neutral surface-hover fill');
    eq(menu.trigger.color, alphaRow(menu).color, 'open trigger uses the ink colour');
    check(menu.rows.map(row => row.name).join(',') === 'alpha.md,Beta.MD,delta.markdown,gamma.txt', 'menu lists only same-folder md/MD/markdown/txt docs in deterministic order', JSON.stringify(menu.rows.map(row => row.name)));
    check(menu.rows.every(row => row.path && row.path.startsWith(notesDir + path.sep)), 'every row keeps its absolute native path');
    check(!menu.rows.some(row => row.path === N || row.path === O), 'non-Markdown and other-folder files are excluded');
    let activeRow = alphaRow(menu);
    eq(activeRow.ariaCurrent, 'true', 'active document row exposes aria-current=true');
    eq(activeRow.active, 'true', 'active row carries data-active=true');
    eq(activeRow.hasCheck, true, 'active row shows the Check icon');
    eq(activeRow.checkAriaHidden, 'true', 'Check icon is aria-hidden');
    eq(activeRow.checkColor, alphaRow(menu).color, 'Check icon uses ink rather than accent colour');
    eq(activeRow.fontWeight, '500', 'active row title uses weight 500');
    eq(activeRow.backgroundColor, menu.trigger.backgroundColor, 'active row uses neutral surface-hover background');
    eq(activeRow.color, menu.trigger.color, 'active row uses ink colour');
    eq(activeRow.hasDot, false, 'clean active row has no dirty dot');
    for (const row of menu.rows) {
      check(Math.abs(row.height - 32) <= 0.6 && row.minHeight === '32px', `row "${row.name}" is 32px tall on desktop`, JSON.stringify({ height: row.height, minHeight: row.minHeight }));
      eq(row.padding, '6px 10px', `row "${row.name}" has comfortable padding`);
      eq(row.gap, '8px', `row "${row.name}" uses a consistent icon/text gap`);
      eq(row.iconColor, rest.color, `row "${row.name}" FileText icon uses muted ink`);
      check(row.iconColor !== row.color, `row "${row.name}" icon is quieter than the file name`);
    }
    for (const row of menu.rows.filter(row => row.name !== 'alpha.md')) {
      eq(row.ariaCurrent, null, `inactive row ${row.name} has no aria-current`);
      eq(row.hasCheck, false, `inactive row ${row.name} has no Check icon`);
      eq(row.fontWeight, '400', `inactive row ${row.name} keeps regular weight`);
      eq(row.backgroundColor, 'rgba(0, 0, 0, 0)', `inactive row ${row.name} rests transparent`);
      eq(row.hasDot, false, `clean inactive row ${row.name} has no dirty dot`);
    }

    // 3) Clicking an already-open sibling focuses its existing tab (no duplicate).
    const wsBeforeBeta = await mock.workspace();
    const betaTabId = wsBeforeBeta.tabs.find(tab => tab.path === B)?.id;
    check(Boolean(betaTabId), 'Beta.MD is already open in a tab');
    await p.locator('.folder-menu [data-folder-path]', { hasText: 'Beta.MD' }).click();
    await p.waitForFunction(() => window.__lqTest.api.getState().title === 'Beta.MD', null, { timeout: 5000 });
    await mock.sleep(260);
    let ws = await mock.workspace();
    eq(ws.tabs.length, wsBeforeBeta.tabs.length, 'clicking an already-open sibling does not duplicate its tab');
    eq(ws.activeTabId, betaTabId, 'clicking an already-open sibling focuses its existing tab');
    eq(await p.locator('.folder-menu').count(), 0, 'selecting a row closes the menu');
    eq((await mock.markdown()).includes('Beta body.'), true, 'focused tab mounts the existing Beta document');

    // 4) Keyboard: focus trigger, ArrowDown opens, focus ring is opaque >=3:1, arrows move it, Escape restores focus.
    mock.calls = [];
    await trigger.focus();
    await p.keyboard.press('ArrowDown');
    await p.waitForSelector('.folder-menu [data-folder-path]');
    await mock.sleep(180);
    eq(folderCalls().length, 1, 'keyboard opening also fetches once');
    const readFocus = () => p.evaluate(() => {
      const el = window.__lqTest.active;
      const cs = getComputedStyle(el);
      const menuEl = window.__lqTest.element('.folder-menu');
      return {
        role: el.getAttribute('role'),
        ariaLabel: el.getAttribute('aria-label'),
        name: el.querySelector?.('.folder-menu__file-name')?.textContent ?? '',
        inMenu: Boolean(menuEl && el.closest('.folder-menu') === menuEl),
        focusVisible: el.matches(':focus-visible'),
        outlineStyle: cs.outlineStyle,
        outlineWidth: parseFloat(cs.outlineWidth),
        outlineColor: cs.outlineColor,
        outlineOffset: parseFloat(cs.outlineOffset),
        backgroundColor: cs.backgroundColor,
        menuBackgroundColor: getComputedStyle(menuEl).backgroundColor,
      };
    });
    const firstFocus = await readFocus();
    eq(firstFocus.role, 'menuitem', 'ArrowDown opens the menu with focus on a menuitem');
    eq(firstFocus.name, 'alpha.md', 'ArrowDown on the trigger focuses the first file main item');
    eq(firstFocus.ariaLabel, null, 'file main item keeps its accessible name from the file name');
    eq(firstFocus.inMenu, true, 'keyboard focus stays inside the portaled menu');
    eq(firstFocus.focusVisible, true, 'keyboard-focused row matches :focus-visible');
    eq(firstFocus.outlineStyle, 'solid', 'keyboard focus ring keeps the shared solid outline');
    check(firstFocus.outlineWidth >= 2 && firstFocus.outlineOffset === -2, 'keyboard focus ring is 2px inset', JSON.stringify(firstFocus));
    check(parseCssColor(firstFocus.outlineColor)[3] === 1, 'keyboard focus ring is opaque', firstFocus.outlineColor);
    const firstBackdrop = firstFocus.backgroundColor === 'rgba(0, 0, 0, 0)' ? firstFocus.menuBackgroundColor : firstFocus.backgroundColor;
    const firstRingRatio = contrastOn(firstFocus.outlineColor, opaqueBackdrop(firstBackdrop));
    check(firstRingRatio >= 3, `keyboard focus ring contrast on focused row >=3:1 (${firstRingRatio.toFixed(2)}:1)`, `${firstFocus.outlineColor} on ${firstBackdrop}`);
    await p.keyboard.press('ArrowDown');
    await mock.sleep(140);
    const secondFocus = await readFocus();
    check(secondFocus.role === 'menuitem' && secondFocus.ariaLabel === '更多操作：alpha.md' && secondFocus.focusVisible && secondFocus.outlineStyle === 'solid', 'ArrowDown moves the focus ring onto the row more-actions trigger in Radix roving order', JSON.stringify({ first: firstFocus.name, second: secondFocus }));
    const secondBackdrop = secondFocus.backgroundColor === 'rgba(0, 0, 0, 0)' ? secondFocus.menuBackgroundColor : secondFocus.backgroundColor;
    const secondRingRatio = contrastOn(secondFocus.outlineColor, opaqueBackdrop(secondBackdrop));
    check(secondRingRatio >= 3, `moved focus ring stays >=3:1 on the more-actions trigger (${secondRingRatio.toFixed(2)}:1)`, `${secondFocus.outlineColor} on ${secondBackdrop}`);
    await p.keyboard.press('ArrowDown');
    await mock.sleep(140);
    const thirdFocus = await readFocus();
    check(thirdFocus.role === 'menuitem' && thirdFocus.name === 'Beta.MD' && thirdFocus.focusVisible && thirdFocus.outlineStyle === 'solid', 'ArrowDown continues from the more-actions trigger to the next file main item', JSON.stringify(thirdFocus));
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !document.querySelector('.folder-menu'));
    await mock.sleep(140);
    eq(await p.evaluate(() => document.activeElement?.id || ''), 'folder-menu-trigger', 'Escape from keyboard navigation returns focus to the trigger');

    // 5) Dirty active tab: amber dot + hidden/tooltip 未保存, while active row keeps check.
    await p.locator('.tiptap').click();
    await p.keyboard.insertText(' Beta local edit');
    await mock.sleep(240);
    eq((await mock.state()).isDirty, true, 'editing the active Beta tab marks it dirty');
    mock.calls = [];
    await trigger.click();
    await p.waitForSelector('.folder-menu [data-folder-path]');
    await mock.sleep(200);
    menu = await readMenu();
    const dirtyActiveRow = betaRow(menu);
    eq(dirtyActiveRow.active, 'true', 'dirty active row is still marked active');
    eq(dirtyActiveRow.ariaCurrent, 'true', 'dirty active row keeps aria-current=true');
    eq(dirtyActiveRow.hasCheck && dirtyActiveRow.hasDot, true, 'dirty active row shows both Check and dirty dot');
    eq(dirtyActiveRow.dirtyTitle, '未保存', 'dirty dot exposes title 未保存');
    eq(dirtyActiveRow.hiddenDirty, '未保存', 'dirty dot carries visually hidden text 未保存');
    eq(dirtyActiveRow.dotWidth, '6px', 'dirty dot is a small 6px dot');
    eq(dirtyActiveRow.dotHeight, '6px', 'dirty dot height is 6px');
    eq(dirtyActiveRow.name, 'Beta.MD', 'row still displays the file name as identity');
    eq(dirtyActiveRow.backgroundColor, menu.trigger.backgroundColor, 'dirty active row retains neutral surface-hover');
    const tabDotColor = await p.evaluate(() => { const dot = document.querySelector('.tab-item.is-dirty .tab-dirty'); return dot ? getComputedStyle(dot).backgroundColor : null; });
    eq(dirtyActiveRow.dotColor, tabDotColor, 'menu dirty dot uses the same attention token colour as tab dirty dots');
    const dirtyRatio = contrastOn(required(dirtyActiveRow.dotColor, 'dirty dot colour'), opaqueBackdrop(dirtyActiveRow.backgroundColor));
    check(dirtyRatio >= 3, `dirty dot on active row >=3:1 (${dirtyRatio.toFixed(2)}:1)`, `${dirtyActiveRow.dotColor} on ${dirtyActiveRow.backgroundColor}`);
    check(alphaRow(menu).hasDot === false && typeof alphaRow(menu).ariaCurrent !== 'string' && !alphaRow(menu).hasCheck, 'clean inactive Alpha row returns to plain state once Beta is active');
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !document.querySelector('.folder-menu'));
    await mock.sleep(120);

    // 6) Clicking a closed sibling opens it in a new clean active tab; dirty open tabs keep their dot.
    const tabsBeforeDelta = (await mock.workspace()).tabs.length;
    await trigger.click();
    await p.waitForSelector('.folder-menu [data-folder-path]');
    await mock.sleep(160);
    eq(betaRow(await readMenu()).name, 'Beta.MD', 'menu shows Beta active before opening Delta');
    await p.locator('.folder-menu [data-folder-path]', { hasText: 'delta.markdown' }).click();
    await p.waitForFunction(() => window.__lqTest.api.getState().title === 'delta.markdown', null, { timeout: 5000 });
    await mock.sleep(280);
    ws = await mock.workspace();
    const activeDelta = ws.tabs.find(tab => tab.id === ws.activeTabId);
    eq(ws.tabs.length, tabsBeforeDelta + 1, 'clicking a closed sibling opens it in a new tab');
    check(activeDelta && activeDelta.path === D && activeDelta.title === 'delta.markdown' && activeDelta.isDirty === false, 'new Delta tab is active, bound to its path, clean and titled by file name', JSON.stringify(activeDelta));
    check((await mock.markdown()).includes('Delta body.'), 'editor shows the newly opened sibling content');
    eq((await trigger.innerText()).trim(), 'notes', 'trigger still names the same folder for the newly active saved document');
    eq(await trigger.getAttribute('aria-label'), '当前目录：notes', 'trigger aria-label stays in sync after switching documents');
    const callsBeforeReopen = folderCalls().length;
    await trigger.click();
    await p.waitForSelector('.folder-menu [data-folder-path]');
    await mock.sleep(200);
    eq(folderCalls().length, callsBeforeReopen + 1, 'reopening the menu refetches the folder listing');
    menu = await readMenu();
    const dirtyInactiveRow = betaRow(menu);
    const cleanActiveDelta = deltaRow(menu);
    eq(dirtyInactiveRow.active, 'false', 'dirty inactive Beta row is no longer active');
    eq(dirtyInactiveRow.ariaCurrent, null, 'dirty inactive Beta row has no aria-current');
    eq(dirtyInactiveRow.hasCheck, false, 'dirty inactive Beta row has no Check icon');
    eq(dirtyInactiveRow.hasDot, true, 'dirty inactive Beta row keeps its dirty dot');
    eq(dirtyInactiveRow.dirtyTitle, '未保存', 'inactive dirty dot keeps title 未保存');
    eq(dirtyInactiveRow.hiddenDirty, '未保存', 'inactive dirty dot keeps visually hidden 未保存');
    eq(dirtyInactiveRow.fontWeight, '400', 'dirty inactive row keeps regular weight');
    eq(dirtyInactiveRow.backgroundColor, 'rgba(0, 0, 0, 0)', 'dirty inactive row keeps transparent resting fill');
    eq(dirtyInactiveRow.dotColor, tabDotColor, 'inactive dirty dot uses the attention token');
    const inactiveDirtyRatio = contrastOn(required(dirtyInactiveRow.dotColor, 'dirty dot colour'), opaqueBackdrop(menu.menu.backgroundColor));
    check(inactiveDirtyRatio >= 3, `dirty dot on inactive row >=3:1 against raised surface (${inactiveDirtyRatio.toFixed(2)}:1)`, `${dirtyInactiveRow.dotColor} on ${menu.menu.backgroundColor}`);
    eq(cleanActiveDelta.ariaCurrent, 'true', 'newly opened Delta is the active row');
    eq(cleanActiveDelta.hasCheck && cleanActiveDelta.hasDot === false && cleanActiveDelta.dirty === 'false', true, 'clean active Delta row shows Check and no dirty dot');
    eq(cleanActiveDelta.fontWeight, '500', 'clean active Delta row uses weight 500');
    eq(cleanActiveDelta.backgroundColor, menu.trigger.backgroundColor, 'clean active Delta row uses neutral surface-hover');
    eq(alphaRow(menu).hasDot || alphaRow(menu).hasCheck || typeof alphaRow(menu).ariaCurrent === 'string', false, 'clean inactive Alpha row stays plain');
    eq(menu.count, '共 4 篇', 'count remains four siblings after opening Delta');

    // 7) Clicking the already-active row is harmless and closes the menu.
    const activeBeforeSelf = required((await mock.workspace()).activeTabId, 'active tab id');
    await p.locator('.folder-menu [data-folder-path][data-active="true"]').click();
    await mock.sleep(280);
    ws = await mock.workspace();
    eq(await p.locator('.folder-menu').count(), 0, 'clicking the active row closes the menu');
    check(ws.tabs.length === tabsBeforeDelta + 1 && ws.activeTabId === activeBeforeSelf && (await mock.state()).title === 'delta.markdown', 'clicking the already-active row keeps tabs and active document unchanged');

    // 8) Narrow strips: icon-only trigger still fits beside + at 390px and 320px.
    for (const width of [390, 320]) {
      await p.setViewportSize({ width, height: 700 });
      await mock.sleep(300);
      const narrow = await p.evaluate(() => {
        const rect = (el: Element) => { const r = el.getBoundingClientRect(); return { left: +r.left.toFixed(2), right: +r.right.toFixed(2), top: +r.top.toFixed(2), bottom: +r.bottom.toFixed(2), width: +r.width.toFixed(2), height: +r.height.toFixed(2) }; };
        const triggerEl = window.__lqTest.element('#folder-menu-trigger');
        const add = rect(window.__lqTest.element('.tab-new'));
        const chevron = triggerEl.querySelector('.folder-trigger__chevron');
        if (!chevron) throw new Error('Missing folder trigger chevron');
        const trig = rect(triggerEl);
        return {
          innerWidth,
          docScrollWidth: document.documentElement.scrollWidth,
          trigger: trig,
          add,
          labelDisplay: getComputedStyle(window.__lqTest.element('.folder-trigger__label')).display,
          chevronDisplay: getComputedStyle(chevron).display,
          iconVisible: Boolean(triggerEl.querySelector('.folder-trigger__icon')?.getBoundingClientRect().width),
          ariaLabel: triggerEl.getAttribute('aria-label'),
        };
      });
      eq(narrow.innerWidth, width, `${width}px: viewport applied`);
      eq(narrow.labelDisplay, 'none', `${width}px: trigger text label is hidden`);
      eq(narrow.chevronDisplay, 'none', `${width}px: decorative chevron is hidden so the folder icon stays centered`);
      eq(narrow.iconVisible, true, `${width}px: folder icon remains visible`);
      check(Math.abs(narrow.trigger.width - 28) <= 0.6 && Math.abs(narrow.trigger.height - 28) <= 0.6, `${width}px: icon-only trigger is a 28x28 target`, JSON.stringify(narrow.trigger));
      eq(narrow.ariaLabel, '当前目录：notes', `${width}px: icon-only trigger keeps its descriptive aria-label`);
      check(narrow.add.right <= width && narrow.trigger.right <= width && narrow.add.width >= 24 && narrow.add.right <= narrow.trigger.left + 0.5, `${width}px: + control and folder trigger both remain on screen`, JSON.stringify({ add: narrow.add, trigger: narrow.trigger }));
      check(Math.abs((width - narrow.trigger.right) - 10) <= 0.8, `${width}px: trigger stays anchored at the trailing strip gutter`, JSON.stringify(narrow.trigger));
      check(Math.abs((narrow.trigger.top + narrow.trigger.bottom) / 2 - (narrow.add.top + narrow.add.bottom) / 2) <= 0.6, `${width}px: icon-only trigger stays vertically aligned with +`, JSON.stringify(narrow));
      check(narrow.docScrollWidth <= width, `${width}px: folder trigger adds no document horizontal overflow`, `scrollWidth ${narrow.docScrollWidth}`);
      await trigger.click();
      await p.waitForSelector('.folder-menu [data-folder-path]');
      await mock.sleep(180);
      const box = await p.evaluate(() => { const m = window.__lqTest.element('.folder-menu').getBoundingClientRect(); return { left: +m.left.toFixed(1), right: +m.right.toFixed(1), top: +m.top.toFixed(1), bottom: +m.bottom.toFixed(1), width: +m.width.toFixed(1) }; });
      check(box.left >= 0 && box.right <= width && box.width <= 312 && box.bottom <= 700 && box.top >= 0, `${width}px: menu stays within the viewport`, JSON.stringify(box));
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.querySelector('.folder-menu'));
      await mock.sleep(140);
    }
  } finally {
    await mock.close();
  }

  // Async contract: loading, stale-response guard, error inline state, empty folder result.
  {
    const mock = await createNativeDesktop();
    try {
      const p = mock.page;
      const raceDir = path.join(mockRoot, 'race');
      const R1 = path.join(raceDir, 'one.md');
      const R2 = path.join(raceDir, 'two.md');
      const R3 = path.join(raceDir, 'three.md');
      mock.setFile(R1, '# One\n\nOne body.\n');
      mock.setFile(R2, '# Two\n\nTwo body.\n');
      await p.goto(url, { waitUntil: 'networkidle' });
      await mock.waitReady();
      await mock.openFileByDialog(R1);
      await p.waitForSelector('#folder-menu-trigger', { timeout: 6000 });
      const trigger = p.locator('#folder-menu-trigger');
      const readNames = () => p.evaluate(() => Array.from(document.querySelectorAll('.folder-menu [data-folder-path] .folder-menu__file-name')).map(el => el.textContent));

      const gate = nativeDeferred();
      const seen = nativeDeferred();
      let firstList = true;
      mock.beforeInvoke = async (cmd, _args, m) => {
        if (cmd === 'list_folder_markdown_files' && firstList) {
          firstList = false;
          seen.resolve();
          await gate.promise;
          // Stale snapshot captured before three.md existed; delivered only after release.
          m.folderOverride = { directory: raceDir, directoryName: 'race', files: [{ path: R2, name: 'two.md' }] };
        }
      };
      await trigger.click();
      await seen.promise;
      await p.waitForSelector('.folder-menu');
      await mock.sleep(100);
      const loading = await p.evaluate(() => {
        const menu = window.__lqTest.element('.folder-menu');
        return {
          text: menu.innerText,
          spinner: Boolean(menu.querySelector('.folder-menu__spinner')),
          items: menu.querySelectorAll('[data-folder-path]').length,
          title: menu.querySelector('.folder-menu__title')?.textContent ?? null,
        };
      });
      check(loading.spinner && loading.text.includes('正在读取文件夹'), 'pending list call shows an inline loading spinner and status', JSON.stringify(loading));
      eq(loading.items, 0, 'loading state renders no file rows');
      eq(loading.title, 'race', 'loading header still shows the folder name derived from the document path');

      // Close while the first request is still pending, add a file, reopen: fresh rows win.
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.querySelector('.folder-menu'));
      mock.setFile(R3, '# Three\n\nThree body.\n');
      await trigger.click();
      await p.waitForFunction(() => document.querySelectorAll('.folder-menu [data-folder-path]').length === 3, null, { timeout: 5000 });
      await mock.sleep(160);
      eq((await readNames()).join(','), 'one.md,three.md,two.md', 'reopening refetches the current folder contents');
      gate.resolve();
      await mock.sleep(280);
      check((await p.locator('.folder-menu').count()) === 1, 'menu remains open after the stale response arrives');
      eq((await readNames()).join(','), 'one.md,three.md,two.md', 'late stale response from the closed request is ignored');
      eq(await p.locator('.folder-menu__status').count(), 0, 'loading state is cleared after fresh data is shown');
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.querySelector('.folder-menu'));

      // Native rejection is shown inline in the menu without an unhandled rejection.
      const nativeError = `无法读取文件夹“${raceDir}”：没有权限读取该文件夹。`;
      mock.beforeInvoke = async (cmd, _args, _mock) => {
        if (cmd === 'list_folder_markdown_files') throw nativeError;
      };
      await trigger.click();
      await p.waitForSelector('.folder-menu__error', { timeout: 5000 });
      await mock.sleep(100);
      const failed = await p.evaluate(() => ({
        text: document.querySelector('.folder-menu__error')?.textContent ?? '',
        role: document.querySelector('.folder-menu__error')?.getAttribute('role') ?? null,
        items: document.querySelectorAll('.folder-menu [data-folder-path]').length,
        spinner: Boolean(document.querySelector('.folder-menu__spinner')),
        title: document.querySelector('.folder-menu__title')?.textContent ?? null,
      }));
      eq(failed.text, nativeError, 'native rejection message is shown verbatim inside the menu');
      eq(failed.role, 'alert', 'inline error uses role=alert');
      eq(failed.items, 0, 'error state renders no file rows');
      eq(failed.spinner, false, 'error state replaces the loading spinner');
      eq(failed.title, 'race', 'error state keeps the folder header context');
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.querySelector('.folder-menu'));
      // Reopening after the failure refetches and recovers.
      mock.beforeInvoke = null;
      await trigger.click();
      await p.waitForFunction(() => document.querySelectorAll('.folder-menu [data-folder-path]').length === 3, null, { timeout: 5000 });
      eq((await readNames()).join(','), 'one.md,three.md,two.md', 'closing and reopening after an error refetches successfully');
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.querySelector('.folder-menu'));

      // Empty folder result (active document has no openable Markdown siblings).
      const emptyDir = path.join(mockRoot, 'empty');
      const onlyRtf = path.join(emptyDir, 'note.rtf');
      mock.setFile(onlyRtf, '# Note\n\nNot a listed extension.\n');
      await mock.openFileByDialog(onlyRtf);
      await mock.sleep(240);
      eq((await trigger.innerText()).trim(), 'empty', 'trigger derives the new active folder name for a saved document');
      await trigger.click();
      await p.waitForSelector('.folder-menu .folder-menu__empty--folder', { timeout: 5000 });
      await mock.sleep(120);
      const empty = await p.evaluate(() => ({
        text: document.querySelector('.folder-menu .folder-menu__empty--folder .folder-menu__empty-text')?.textContent ?? '',
        title: document.querySelector('.folder-menu__title')?.textContent ?? null,
        count: document.querySelector('.folder-menu__count')?.textContent ?? null,
        path: document.querySelector('.folder-menu__path')?.textContent ?? null,
        items: document.querySelectorAll('.folder-menu [data-folder-path]').length,
        icon: Boolean(document.querySelector('.folder-menu .folder-menu__empty--folder .folder-menu__empty-icon')),
        hint: document.querySelector<HTMLElement>('.folder-menu__hint')?.innerText ?? null,
        location: document.querySelector('.folder-menu__location')?.getAttribute('aria-label') ?? null,
      }));
      eq(empty.text, '这个文件夹里暂时没有 Markdown 文件。', 'empty folder shows the exact quiet empty-state message');
      check(empty.icon, 'empty folder state keeps a small muted file icon');
      eq(empty.title, 'empty', 'empty folder header still shows the actual folder name');
      eq(empty.count, '共 0 篇', 'empty folder header counts zero documents');
      eq(empty.path, emptyDir, 'empty folder header still shows the full directory path');
      eq(empty.items, 0, 'empty folder renders no file rows');
      eq(empty.location, '在文件资源管理器中打开当前目录', 'empty folder still offers opening the directory itself');
      eq(empty.hint, '仅列出本层 Markdown 文件（md / markdown / mdown / mkd / txt）', 'empty folder keeps the quiet extension-scope hint');
      await p.keyboard.press('Escape');
      await p.waitForFunction(() => !document.querySelector('.folder-menu'));
    } finally {
      await mock.close();
    }
  }
});

await section('folder-menu-search', async () => {
  const mock = await createNativeDesktop();
  const listing = nativeDeferred();
  try {
    const p = mock.page;
    const dir = path.join(mockRoot, 'notes');
    const original = path.join(dir, 'alpha.md');
    const report = path.join(dir, '周报 12月.MD');
    mock.setFile(original, 'Alpha body.\n');
    mock.setFile(report, 'Report body.\n');
    mock.setFile(path.join(dir, 'Beta one.mdown'), 'One.\n');
    mock.setFile(path.join(dir, 'beta two.txt'), 'Two.\n');
    for (let i = 0; i < 20; i++) mock.setFile(path.join(dir, `draft-${i}.md`), 'Draft.\n');
    await p.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    await mock.openFileByDialog(original);
    await p.setViewportSize({ width: 320, height: 360 });
    const trigger = p.locator('#folder-menu-trigger');
    const search = p.getByRole('searchbox', { name: '搜索文件名' });
    const names = p.locator('.folder-menu__file-name');
    const inSearch = () => search.evaluate(el => document.activeElement === el);
    mock.calls = [];
    mock.beforeInvoke = async (...[cmd]) => {
      if (cmd === 'list_folder_markdown_files') await listing.promise;
    };
    await trigger.click();
    await search.waitFor();
    eq(await inSearch(), true, 'search accepts typing while the folder is loading');
    await p.keyboard.type('Beta');
    listing.resolve();
    await p.locator('#folder-results').waitFor({ timeout: 5000 });
    eq(await names.count(), 2, 'the first listing already reflects the pending query');
    eq(await search.getAttribute('aria-controls'), 'folder-results', 'file name search identifies its results');
    await search.fill('');
    eq(await names.count(), 24, 'clearing the query restores all siblings');
    eq(await p.locator('.folder-menu__count').innerText(), '共 24 篇', 'without a search the count reports only the total');
    eq(await p.locator('.folder-menu__hint').innerText(), '仅列出本层 Markdown 文件（md / markdown / mdown / mkd / txt）', '24-file folder shows the ordinary scope hint');

    const lastMainItem = '#folder-results > .folder-menu__row:last-child > .folder-menu__item[data-folder-path]';
    await p.keyboard.press('ArrowUp');
    await p.waitForFunction(selector => document.activeElement === document.querySelector(selector), lastMainItem);
    const narrow = await p.evaluate(() => {
      const input = window.__lqTest.rect('.folder-menu__input');
      const popup = window.__lqTest.rect('.folder-menu');
      const last = window.__lqTest.rect(window.__lqTest.active);
      const list = window.__lqTest.element('#folder-results');
      const hint = window.__lqTest.rect('.folder-menu__hint');
      return {
        input, popup, last, hint, scroll: list.scrollTop, overflow: list.scrollWidth > list.clientWidth,
        popupOverflow: window.__lqTest.element('.folder-menu').scrollWidth > window.__lqTest.element('.folder-menu').clientWidth,
        firstName: window.__lqTest.active.querySelector('.folder-menu__file-name')?.textContent ?? null,
      };
    });
    check(
      narrow.firstName === '周报 12月.MD' && narrow.scroll > 0 && !narrow.overflow && !narrow.popupOverflow && narrow.popup.l >= 0 && narrow.popup.r <= 320 &&
        narrow.input.t >= narrow.popup.t && narrow.input.b <= narrow.last.t && narrow.last.b <= narrow.hint.t + 0.6 && narrow.hint.b <= 360,
      '320px: the file list scrolls to the last main row while search and the footer hint stay visible without horizontal overflow', JSON.stringify(narrow),
    );
    await p.keyboard.press('Tab');
    eq(await inSearch(), true, 'Tab returns from a file to the search field');

    await p.keyboard.type('x');
    await p.keyboard.press('ControlOrMeta+z');
    eq(await inSearch(), true, 'undo in search keeps focus out of the editor');
    eq(await search.inputValue(), '', 'native undo edits the query');
    await p.keyboard.type('bEtA ');
    eq((await names.allTextContents()).join(','), 'Beta one.mdown,beta two.txt', 'live search accepts mixed case and spaces');
    eq(await p.locator('.folder-menu__count').innerText(), '2 / 24 篇', 'search reports matches and total');
    await names.first().hover();
    await search.hover();
    eq(await inSearch(), true, 'hovering over files preserves the search caret');
    await p.keyboard.type('missing');
    eq(await names.count(), 0, 'unmatched search hides all rows');
    eq(await p.locator('#folder-results[role="status"]').innerText(), '没有匹配的文件。', 'empty search has a live status');
    await p.keyboard.press('Enter');
    eq(await inSearch(), true, 'Enter with no results stays in search');
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => document.activeElement?.id === 'folder-menu-trigger');
    await p.keyboard.press('Enter');
    await search.waitFor();
    eq(await search.inputValue(), '', 'closing clears the query');
    await p.locator('#folder-results').waitFor({ timeout: 5000 });
    eq(await names.count(), 24, 'keyboard reopening restores the full listing');
    eq(await inSearch(), true, 'Enter on the trigger focuses search');

    await search.dispatchEvent('compositionstart');
    await p.keyboard.insertText('周报');
    await p.keyboard.press('ArrowDown');
    await p.keyboard.press('Enter');
    await p.keyboard.press('Escape');
    eq(await inSearch(), true, 'IME candidate navigation, confirmation and cancellation keep the picker open');
    eq(await names.count(), 24, 'IME preedit leaves committed results intact');
    await search.dispatchEvent('compositionend');
    eq((await names.allTextContents()).join(','), '周报 12月.MD', 'Chinese search applies on composition end');
    await p.keyboard.press('ArrowDown');
    eq(await p.locator('#folder-results .folder-menu__item[data-folder-path]:focus .folder-menu__file-name').innerText(), '周报 12月.MD', 'ArrowDown focuses the first matching main item');
    await p.keyboard.press('ArrowUp');
    eq(await inSearch(), true, 'ArrowUp on the first result returns to search');
    await p.keyboard.press('Tab');
    eq(await inSearch(), false, 'Tab moves into the results');
    await p.keyboard.press('Shift+Tab');
    eq(await inSearch(), true, 'Shift+Tab returns from a result to search');
    eq(mock.calls.filter(call => call.cmd === 'list_folder_markdown_files').length, 2, 'search only lists once per opening');
    eq(mock.calls.filter(call => call.cmd === 'read_markdown_file').length, 0, 'search and IME confirmation read no files');
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => window.__lqTest.api.getState().title === '周报 12月.MD');
    await p.waitForFunction(() => !document.querySelector('.folder-menu') && document.activeElement?.matches('.tiptap'));
    eq((await mock.workspace()).tabs.filter(tab => tab.path === report).length, 1, 'Enter in search opens exactly the matching file');
    eq((await mock.workspace()).tabs.find(tab => tab.path === original)?.isDirty, false, 'search typing leaves the original document clean');
  } finally {
    listing.resolve();
    await mock.close();
  }
});

await section('folder-menu-single-file', async () => {
  const mock = await createNativeDesktop();
  try {
    const p = mock.page;
    const dir = path.join(mockRoot, 'solo-notes');
    const only = path.join(dir, 'solo.md');
    const second = path.join(dir, 'second.md');
    const scopeHint = '仅列出本层 Markdown 文件（md / markdown / mdown / mkd / txt）';
    const noOthersHint = '当前目录没有其他 Markdown 文档';
    mock.setFile(only, '# Solo\n\nOnly body.\n');
    await p.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    await mock.openFileByDialog(only);
    await p.waitForFunction(() => window.__lqTest.api.getState().title === 'solo.md');
    const trigger = p.locator('#folder-menu-trigger');
    const count = p.locator('.folder-menu__count');
    const search = p.getByRole('searchbox', { name: '搜索文件名' });
    const hintLines = () => p.locator('.folder-menu__hint-line').allInnerTexts();

    await trigger.click();
    await p.waitForSelector('.folder-menu [data-folder-path]');
    await mock.sleep(160);
    eq(await count.innerText(), '共 1 篇', 'single-file folder reports one total without a search');
    eq((await hintLines()).join('|'), `${noOthersHint}|${scopeHint}`, 'single active document explains there are no other Markdown documents and keeps the extension scope');
    const hintBox = await p.evaluate(() => {
      const hint = window.__lqTest.element('.folder-menu__hint');
      const results = window.__lqTest.element('#folder-results');
      const menu = window.__lqTest.element('.folder-menu');
      return {
        afterResults: Boolean(results.nextElementSibling?.classList.contains('folder-menu__hint')),
        text: hint.innerText,
        color: getComputedStyle(hint).color,
        resultsColor: getComputedStyle(window.__lqTest.element('.folder-menu__count')).color,
        menuOverflow: menu.scrollWidth > menu.clientWidth,
      };
    });
    eq(hintBox.afterResults, true, 'single-file footer sits below the results list');
    check(hintBox.text.includes(noOthersHint) && hintBox.text.includes(scopeHint), 'footer text is clear about the lack of sibling documents', hintBox.text);
    eq(hintBox.color, hintBox.resultsColor, 'single-file note stays a quiet muted hint');
    eq(hintBox.menuOverflow, false, 'long extension hint wraps without horizontal overflow');

    // With an active search the notice must not claim there are no other docs:
    // it falls back to the ordinary scope reminder and match/total count.
    await search.fill('sol');
    await mock.sleep(80);
    eq(await count.innerText(), '1 / 1 篇', 'search on a one-file folder reports match / total');
    eq((await hintLines()).join('|'), scopeHint, 'search suppresses the no-other-documents notice');
    await search.fill('missing');
    eq(await count.innerText(), '0 / 1 篇', 'unmatched search on a one-file folder still shows 0 / 1');
    eq((await hintLines()).join('|'), scopeHint, 'unmatched search keeps only the ordinary scope hint');
    eq(await p.locator('#folder-results[role="status"]').innerText(), '没有匹配的文件。', 'unmatched single-file search keeps the live empty status');
    await search.fill('');
    eq((await hintLines()).join('|'), `${noOthersHint}|${scopeHint}`, 'clearing search restores the single-file notice');

    // Hovering the trailing ellipsis must not steal the caret from search or
    // arm Radix's hover-open timer; an actual click still opens the submenu.
    await search.focus();
    const more = p.getByRole('menuitem', { name: '更多操作：solo.md' });
    await more.hover();
    await mock.sleep(200);
    eq(await search.evaluate(el => document.activeElement === el), true, 'hovering the more-actions trigger preserves the search caret');
    eq(await p.locator('.folder-menu__submenu').count(), 0, 'hovering does not open the submenu while search keeps focus');
    await more.click();
    await p.waitForSelector('.folder-menu__submenu');
    await mock.sleep(120);
    eq(await more.getAttribute('aria-expanded'), 'true', 'clicking the ellipsis still opens its submenu');
    eq(await p.locator('.folder-menu__submenu').isVisible(), true, 'submenu is visible after click despite hover focus protection');
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !document.querySelector('.folder-menu'));

    // A second sibling removes the single-file notice.
    mock.setFile(second, '# Second\n\nSecond body.\n');
    await trigger.click();
    await p.waitForFunction(() => document.querySelectorAll('.folder-menu [data-folder-path]').length === 2);
    await mock.sleep(140);
    eq(await count.innerText(), '共 2 篇', 'adding another Markdown doc changes the total');
    eq((await hintLines()).join('|'), scopeHint, 'two-file folder shows only the ordinary scope hint');
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !document.querySelector('.folder-menu'));

    // Defensive wording: a listing without a usable directoryName falls back
    // to the generic current-directory label in the trigger and header.
    mock.folderOverride = {
      directory: dir,
      directoryName: '   ',
      files: [{ path: only, name: 'solo.md' }, { path: second, name: 'second.md' }],
    };
    await trigger.click();
    await p.waitForFunction(() => document.querySelector('.folder-menu__title')?.textContent === '当前目录', null, { timeout: 5000 });
    await mock.sleep(120);
    eq((await trigger.innerText()).trim(), '当前目录', 'nameless saved folder falls back to the visible 当前目录 label');
    eq(await trigger.getAttribute('aria-label'), '当前目录', 'nameless saved folder keeps a descriptive 当前目录 aria-label');
    eq(await trigger.getAttribute('title'), '当前目录（点击查看本目录的 Markdown 文档）', 'nameless saved folder keeps the current-directory title with its action');
    eq(await p.locator('.folder-menu__title').innerText(), '当前目录', 'header falls back to 当前目录 when the listing has no folder name');
    eq(await p.locator('.folder-menu__location').getAttribute('aria-label'), '在文件资源管理器中打开当前目录', 'fallback header still offers the location action');
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !document.querySelector('.folder-menu'));
  } finally {
    await mock.close();
  }
});

await section('folder-menu-file-actions', async () => {
  const mock = await createNativeDesktop();
  try {
    const p = mock.page;
    const dir = path.join(mockRoot, 'action-notes');
    const A = path.join(dir, 'alpha.md');
    const B = path.join(dir, 'Beta.MD');
    const G = path.join(dir, 'gamma.txt');
    mock.setFile(A, '# Alpha\n\nAlpha body stays put.\n');
    mock.setFile(B, '# Beta\n\nBeta body stays put.\n');
    mock.setFile(G, '# Gamma\n\nGamma body.\n');
    await p.addInitScript(() => {
      const probe = window as Window & { __copiedPaths?: string[] };
      probe.__copiedPaths = [];
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            (window as Window & { __copiedPaths?: string[] }).__copiedPaths?.push(text);
          },
        },
      });
    });
    await p.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    await mock.openFileByDialog(A);
    await p.waitForFunction(() => window.__lqTest.api.getState().title === 'alpha.md');
    const trigger = p.locator('#folder-menu-trigger');
    const openCalls = () => mock.calls.filter(call => call.cmd === 'open_document_location');
    const labels = () => p.locator('.folder-menu__submenu .folder-menu__action-label').allInnerTexts();
    const activeProbe = () => p.evaluate(() => {
      const el = document.activeElement;
      return {
        id: el?.id ?? '',
        tag: el?.tagName ?? '',
        className: typeof el?.className === 'string' ? el.className : '',
        inMenu: Boolean(el?.closest?.('.folder-menu')),
      };
    });
    const waitToast = (needle: string) => p.waitForFunction(
      text => Array.from(document.querySelectorAll('.toast')).some(el => el.textContent?.includes(text)),
      needle,
      { timeout: 5000 },
    );
    const moreAlpha = p.getByRole('menuitem', { name: '更多操作：alpha.md' });
    const moreBeta = p.getByRole('menuitem', { name: '更多操作：Beta.MD' });
    const baselineWs = await mock.workspace();
    const alphaTabId = required(baselineWs.activeTabId, 'active alpha tab');
    const baselineTabCount = baselineWs.tabs.length;

    await trigger.click();
    await p.waitForSelector('.folder-menu [data-folder-path]');
    await mock.sleep(180);

    // Row anatomy: main open item + sibling ellipsis submenu trigger, no nested buttons.
    const anatomy = await p.evaluate(() => {
      const main = document.querySelector<HTMLElement>('.folder-menu__item[data-folder-path]');
      const row = main?.parentElement;
      const more = row?.querySelector<HTMLElement>(':scope > .folder-menu__more');
      return {
        rowClass: row?.className ?? '',
        rowRole: row?.getAttribute('role'),
        mainTag: main?.tagName ?? '',
        mainRole: main?.getAttribute('role'),
        moreTag: more?.tagName ?? '',
        moreRole: more?.getAttribute('role'),
        mainFollowedByMore: Boolean(main && more && main.nextElementSibling === more),
        moreFollowedByMain: Boolean(more && main && more.previousElementSibling === main),
        nestedInteractive: Boolean(main?.querySelector('button,[role="menuitem"]') || more?.querySelector('button,[role="menuitem"]')),
      };
    });
    eq(anatomy.rowClass.includes('folder-menu__row'), true, 'every file row has a dedicated wrapper');
    eq(anatomy.rowRole, 'none', 'row wrapper is presentational (role=none), not a nested menu item');
    eq(anatomy.mainRole, 'menuitem', 'main open item keeps role=menuitem');
    eq(anatomy.moreRole, 'menuitem', 'ellipsis trigger is its own sibling menuitem');
    check(anatomy.mainFollowedByMore && anatomy.moreFollowedByMain && anatomy.mainTag === 'DIV' && anatomy.moreTag === 'DIV', 'main item and more trigger are adjacent sibling elements', JSON.stringify(anatomy));
    eq(anatomy.nestedInteractive, false, 'main item and more trigger contain no nested buttons or menu items');
    const moreInfo = await p.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('.folder-menu__more')).map(el => {
      const icon = el.querySelector('svg');
      return {
        label: el.getAttribute('aria-label'),
        title: el.getAttribute('title'),
        haspopup: el.getAttribute('aria-haspopup'),
        expanded: el.getAttribute('aria-expanded'),
        svgCount: el.querySelectorAll('svg').length,
        iconClass: icon?.getAttribute('class') ?? '',
        text: el.textContent?.trim() ?? '',
        tag: el.tagName,
      };
    }));
    eq(moreInfo.length, 3, 'every visible file row gets one trailing more-actions trigger');
    eq(moreInfo.map(info => info.label).join('|'), '更多操作：alpha.md|更多操作：Beta.MD|更多操作：gamma.txt', 'each ellipsis trigger names its own file for assistive tech');
    for (const info of moreInfo) {
      eq(info.tag, 'DIV', `more trigger for ${info.label} is a non-button menuitem`);
      eq(info.title, '更多操作', `more trigger for ${info.label} has the short hover title`);
      eq(info.haspopup, 'menu', `more trigger for ${info.label} announces its submenu`);
      eq(info.expanded, 'false', `more trigger for ${info.label} starts collapsed`);
      eq(info.svgCount, 1, `more trigger for ${info.label} renders only the MoreHorizontal icon`);
      check(/ellipsis/i.test(info.iconClass) && !/chevron/i.test(info.iconClass), `more trigger for ${info.label} uses the horizontal ellipsis glyph without the default right arrow`, info.iconClass);
      eq(info.text, '', `more trigger for ${info.label} is icon-only`);
    }

    // Clicking the ellipsis opens the row action submenu inside the same root menu.
    await moreBeta.click();
    await p.waitForSelector('.folder-menu__submenu');
    await mock.sleep(200);
    eq(await moreBeta.getAttribute('aria-expanded'), 'true', 'clicking the ellipsis expands its submenu trigger');
    eq(await p.locator('.folder-menu').count(), 1, 'opening a row submenu keeps the picker open');
    eq(await p.getByRole('menu', { name: '当前目录文件' }).count(), 1, 'file list menu remains present behind its submenus');
    eq(await p.getByRole('menu', { name: '更多操作：Beta.MD' }).count(), 1, 'submenu is named from its ellipsis trigger');
    eq((await labels()).join('|'), '重命名…|复制文件路径|打开文件位置', 'row submenu lists rename, copy path and open location in order');
    const submenu = await p.evaluate(() => {
      const sub = window.__lqTest.element('.folder-menu__submenu');
      const rect = sub.getBoundingClientRect();
      const items = Array.from(sub.querySelectorAll<HTMLElement>('[role="menuitem"]'));
      const shortcut = sub.querySelector<HTMLElement>('[data-slot="dropdown-menu-shortcut"]');
      const firstItem = items[0];
      const firstLabel = firstItem?.querySelector<HTMLElement>('.folder-menu__action-label');
      const cs = getComputedStyle(sub);
      return {
        role: sub.getAttribute('role'),
        labelledBy: sub.getAttribute('aria-labelledby'),
        triggerId: document.getElementById(sub.getAttribute('aria-labelledby') || '')?.className ?? '',
        labels: items.map(item => item.querySelector('.folder-menu__action-label')?.textContent ?? ''),
        shortcutText: shortcut?.textContent ?? null,
        shortcutSlot: shortcut?.getAttribute('data-slot') ?? null,
        shortcutOnRight: Boolean(shortcut && firstItem && firstLabel && shortcut.getBoundingClientRect().left > firstLabel.getBoundingClientRect().right - 0.5 && shortcut.getBoundingClientRect().right <= firstItem.getBoundingClientRect().right + 0.5),
        iconClasses: items.map(item => item.querySelector('svg')?.getAttribute('class') ?? ''),
        iconAriaHidden: items.map(item => item.querySelector('svg')?.getAttribute('aria-hidden') ?? null),
        rect: { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width },
        bg: cs.backgroundColor,
        radius: cs.borderRadius,
        shadow: cs.boxShadow,
        outerBg: getComputedStyle(window.__lqTest.element('.folder-menu')).backgroundColor,
        overflowX: sub.scrollWidth > sub.clientWidth,
      };
    });
    eq(submenu.role, 'menu', 'submenu exposes menu role');
    check(submenu.triggerId.split(/\s+/).includes('folder-menu__more') && Boolean(submenu.labelledBy), 'submenu is labelled by its ellipsis trigger', JSON.stringify({ labelledBy: submenu.labelledBy, triggerId: submenu.triggerId }));
    eq(submenu.labels.join('|'), '重命名…|复制文件路径|打开文件位置', 'submenu action labels are exact');
    eq(submenu.shortcutSlot, 'dropdown-menu-shortcut', 'rename shortcut uses the shared DropdownMenuShortcut component');
    eq(submenu.shortcutText, 'F2', 'rename shows F2 on its right-hand shortcut label');
    eq(submenu.shortcutOnRight, true, 'F2 shortcut is right-aligned beside the rename label inside its row');
    check(/pencil/i.test(submenu.iconClasses[0] ?? ''), 'rename action uses the Pencil icon', submenu.iconClasses[0]);
    check(/copy/i.test(submenu.iconClasses[1] ?? ''), 'copy action uses the Copy icon', submenu.iconClasses[1]);
    check(/folder-open/i.test(submenu.iconClasses[2] ?? ''), 'open-location action uses the FolderOpen icon', submenu.iconClasses[2]);
    check(submenu.iconAriaHidden.every(value => value === 'true'), 'submenu action icons are decorative', JSON.stringify(submenu.iconAriaHidden));
    check(submenu.rect.left >= 0 && submenu.rect.right <= 1180 && submenu.rect.top >= 0 && submenu.rect.bottom <= 800 && !submenu.overflowX, 'submenu opens fully inside the desktop viewport without horizontal overflow', JSON.stringify(submenu.rect));
    eq(submenu.bg, submenu.outerBg, 'submenu shares the raised menu surface token');
    eq(submenu.radius, '10px', 'submenu uses the same matte 10px radius as the picker');
    check(submenu.shadow !== 'none', 'submenu keeps the shared menu elevation shadow');
    eq((await mock.state()).title, 'alpha.md', 'opening an action submenu never opens the row file');

    // Copy file path via the submenu: mocked clipboard receives the absolute path, toast confirms.
    mock.calls = [];
    await p.locator('.folder-menu__submenu .folder-menu__action', { hasText: '复制文件路径' }).click();
    await waitToast('已复制文件路径');
    await p.waitForFunction(() => !document.querySelector('.folder-menu'));
    await mock.sleep(220);
    const copied = await p.evaluate(() => (window as unknown as { __copiedPaths?: string[] }).__copiedPaths ?? []);
    eq(copied.join('|'), B, 'copy file path writes the sibling absolute path to the clipboard');
    eq((await mock.toastTexts()).some(text => text.includes('已复制文件路径')), true, 'successful copy shows the 已复制文件路径 toast');
    eq(mock.calls.length, 0, 'copying a path needs no native command and reads no file');
    let focus = await activeProbe();
    eq(focus.id, 'folder-menu-trigger', 'copy path keeps the original trigger focus restoration');
    let ws = await mock.workspace();
    eq(ws.activeTabId, alphaTabId, 'copy action leaves the active document unchanged');
    eq(ws.tabs.length, baselineTabCount, 'copy action does not add a tab');
    eq(ws.tabs.some(tab => tab.path === B), false, 'copy action does not open the sibling file');

    // Right-clicking a row opens the same submenu without opening the document.
    await trigger.click();
    await p.waitForSelector('.folder-menu [data-folder-path]');
    await mock.sleep(160);
    const betaMain = p.locator('.folder-menu [data-folder-path]', { hasText: 'Beta.MD' });
    await betaMain.click({ button: 'right' });
    await p.waitForSelector('.folder-menu__submenu');
    await mock.sleep(200);
    eq(await moreBeta.getAttribute('aria-expanded'), 'true', 'right-clicking a row expands that row ellipsis submenu');
    eq(await moreAlpha.getAttribute('aria-expanded'), 'false', 'other rows keep their submenu closed');
    eq((await labels()).join('|'), '重命名…|复制文件路径|打开文件位置', 'context submenu exposes the same three actions as the ellipsis click');
    eq(await p.locator('.folder-menu').count(), 1, 'row context menu keeps the picker open');
    eq((await mock.state()).title, 'alpha.md', 'right-clicking a row never activates its file');
    eq((await mock.workspace()).activeTabId, alphaTabId, 'right-clicking a row leaves the active tab untouched');
    eq((await mock.workspace()).tabs.length, baselineTabCount, 'right-clicking a row adds no tab');
    eq((await mock.workspace()).tabs.some(tab => tab.path === B), false, 'right-clicking a closed row opens no sibling tab');
    check(await p.locator('.folder-menu__submenu').isVisible(), 'context-opened submenu is visible and actionable');

    // Open file location from the row submenu: command targets that file, close focus is suppressed.
    mock.calls = [];
    await p.locator('.folder-menu__submenu .folder-menu__action', { hasText: '打开文件位置' }).click();
    await p.waitForFunction(() => !document.querySelector('.folder-menu'));
    await mock.sleep(220);
    eq(openCalls().length, 1, 'row open-location invokes exactly one native command');
    eq(openCalls()[0]?.args.documentPath, B, 'row open-location targets the chosen sibling file');
    focus = await activeProbe();
    check(focus.id !== 'folder-menu-trigger' && !focus.inMenu, 'successful row open-location does not pull focus back to the trigger or menu', JSON.stringify(focus));
    eq(focus.tag, 'BODY', 'successful row open-location leaves webview focus off the trigger so the file manager can stay foreground');
    eq(JSON.stringify(mock.calls), JSON.stringify([{ cmd: 'open_document_location', args: { documentPath: B } }]), 'row open-location sends only the expected camelCase native request');
    eq((await mock.state()).title, 'alpha.md', 'opening a file location does not switch documents');

    // Header button: native command targets the directory, menu closes, focus is not stolen back.
    await mock.sleep(120);
    await trigger.click();
    await p.waitForSelector('.folder-menu [data-folder-path]');
    await mock.sleep(160);
    mock.calls = [];
    await p.locator('.folder-menu__location').click();
    await p.waitForFunction(() => !document.querySelector('.folder-menu'));
    await mock.sleep(220);
    eq(openCalls().length, 1, 'header open-location invokes one native command');
    eq(openCalls()[0]?.args.documentPath, A, 'header open-location passes the active document path so the controller reveals its directory');
    eq(JSON.stringify(openCalls()[0]?.args), JSON.stringify({ documentPath: A }), 'header open-location sends the documentPath camelCase argument');
    check((await activeProbe()).id !== 'folder-menu-trigger', 'successful header open-location suppresses Radix return focus to the trigger');
    focus = await activeProbe();
    eq(focus.tag, 'BODY', 'successful header open-location leaves focus out of the webview controls');
    eq(await p.locator('.folder-menu').count(), 0, 'successful header open-location closes the picker');
    eq((await mock.state()).title, 'alpha.md', 'opening the directory does not activate another file');

    // Header failure while the menu stays open: error toast, keep the user's place inside the picker.
    mock.openLocationError = '模拟无法打开目录位置';
    await trigger.click();
    await p.waitForSelector('.folder-menu [data-folder-path]');
    await mock.sleep(160);
    mock.calls = [];
    await p.locator('.folder-menu__location').click();
    await waitToast('模拟无法打开目录位置');
    await mock.sleep(200);
    eq(openCalls().length, 1, 'failed header open-location still attempted the native command once');
    eq(openCalls()[0]?.args.documentPath, A, 'failed header open-location passed the same directory document path');
    check((await mock.toastTexts()).some(text => text.includes('无法打开文件位置') && text.includes('模拟无法打开目录位置')), 'failed header open-location reports the controller error toast');
    eq(await p.locator('.folder-menu').count(), 1, 'failed header open-location keeps the menu open for retry');
    focus = await activeProbe();
    check(focus.className.includes('folder-menu__location'), 'failed header open-location leaves focus on the location button while the menu remains open', JSON.stringify(focus));
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !document.querySelector('.folder-menu'));
    await mock.sleep(160);
    eq((await activeProbe()).id, 'folder-menu-trigger', 'closing after a failed header open-location restores normal trigger focus');
    mock.openLocationError = null;

    // Header request fails only after the user already dismissed the menu:
    // the late false result must now put focus back on the trigger.
    mock.openLocationError = '模拟目录打开超时';
    const locationGate = nativeDeferred();
    const locationSeen = nativeDeferred();
    mock.beforeInvoke = async (cmd, _args, _mock) => {
      if (cmd === 'open_document_location') {
        locationSeen.resolve();
        await locationGate.promise;
      }
    };
    await trigger.click();
    await p.waitForSelector('.folder-menu [data-folder-path]');
    await mock.sleep(140);
    mock.calls = [];
    await p.locator('.folder-menu__location').click();
    await locationSeen.promise;
    eq(openCalls().length, 1, 'pending header open-location is already in flight');
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !document.querySelector('.folder-menu'));
    check((await activeProbe()).id !== 'folder-menu-trigger', 'dismissing during a pending open-location still suppresses return focus');
    locationGate.resolve();
    await waitToast('模拟目录打开超时');
    await p.waitForFunction(() => document.activeElement?.id === 'folder-menu-trigger', null, { timeout: 4000 });
    check((await mock.toastTexts()).some(text => text.includes('无法打开文件位置') && text.includes('模拟目录打开超时')), 'late header failure surfaces the controller error toast');
    eq((await activeProbe()).id, 'folder-menu-trigger', 'failed header open-location focuses the trigger once the menu is already closed');
    mock.beforeInvoke = null;
    mock.openLocationError = null;

    // Row open-location failure: Radix already closed the menu, so the false
    // result repairs focus to the trigger with the error toast visible.
    mock.openLocationError = '模拟无法打开文件位置';
    await trigger.click();
    await p.waitForSelector('.folder-menu [data-folder-path]');
    await mock.sleep(160);
    await moreBeta.click();
    await p.waitForSelector('.folder-menu__submenu');
    await mock.sleep(140);
    mock.calls = [];
    await p.locator('.folder-menu__submenu .folder-menu__action', { hasText: '打开文件位置' }).click();
    await p.waitForFunction(() => !document.querySelector('.folder-menu'));
    await waitToast('模拟无法打开文件位置');
    await p.waitForFunction(() => document.activeElement?.id === 'folder-menu-trigger', null, { timeout: 4000 });
    check((await mock.toastTexts()).some(text => text.includes('无法打开文件位置') && text.includes('模拟无法打开文件位置')), 'failed row open-location reports the controller error toast');
    eq(openCalls().length, 1, 'failed row open-location still invoked the native command once');
    eq(openCalls()[0]?.args.documentPath, B, 'failed row open-location targeted the chosen file');
    eq((await activeProbe()).id, 'folder-menu-trigger', 'failed row open-location repairs focus to the trigger after auto-close');
    eq((await mock.state()).title, 'alpha.md', 'failed row open-location leaves the active document unchanged');
    mock.openLocationError = null;
  } finally {
    await mock.close();
  }
});

await section('folder-menu-rename', async () => {
  const mock = await createNativeDesktop();
  try {
    const p = mock.page;
    const dir = path.join(mockRoot, 'rename-notes');
    const A = path.join(dir, 'alpha.md');
    const B = path.join(dir, 'Beta.MD');
    const G = path.join(dir, 'gamma.txt');
    const NEW_NAME = 'alpha-renamed.md';
    const NEW_PATH = path.join(dir, NEW_NAME);
    const alphaContent = '# Alpha\n\nBody that must survive the rename byte for byte.\n';
    const betaContent = '# Beta\n\nBeta body stays untouched.\n';
    mock.setFile(A, alphaContent);
    mock.setFile(B, betaContent);
    mock.setFile(G, '# Gamma\n\nGamma body.\n');
    await p.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    await mock.openFileByDialog(A);
    await mock.openFileByDialog(B);
    await p.locator('.tab-item', { hasText: 'alpha.md' }).click();
    await p.waitForFunction(() => window.__lqTest.api.getState().title === 'alpha.md', null, { timeout: 5000 });
    await mock.sleep(240);
    const beforeWs = await mock.workspace();
    const alphaTab = required(beforeWs.tabs.find(tab => tab.path === A), 'alpha tab before rename');
    const betaTab = required(beforeWs.tabs.find(tab => tab.path === B), 'Beta tab before rename');
    const oldMtime = required(mock.mtimes.get(A), 'alpha mtime before rename');
    const renameCalls = () => mock.calls.filter(call => call.cmd === 'rename_markdown_file');
    const trigger = p.locator('#folder-menu-trigger');
    const input = p.locator('#rename-file-name');
    const waitToast = (needle: string) => p.waitForFunction(
      text => Array.from(document.querySelectorAll('.toast')).some(el => el.textContent?.includes(text)),
      needle,
      { timeout: 5000 },
    );

    await trigger.click();
    await p.waitForSelector('.folder-menu [data-folder-path]');
    await mock.sleep(160);
    await p.getByRole('menuitem', { name: '更多操作：alpha.md' }).click();
    await p.waitForSelector('.folder-menu__submenu');
    await mock.sleep(160);
    mock.calls = [];
    await p.locator('.folder-menu__submenu .folder-menu__action', { hasText: '重命名…' }).click();
    await input.waitFor({ state: 'visible', timeout: 6000 });
    await mock.sleep(180);
    eq(await p.locator('.modal-title').innerText(), '重命名文档', 'rename action opens the rename document dialog');
    eq(await input.inputValue(), 'alpha.md', 'rename dialog is prefilled with the chosen row file name');
    eq(await p.evaluate(() => document.activeElement?.id || ''), 'rename-file-name', 'rename dialog takes focus into its file-name field');
    eq(await p.locator('.folder-menu').count(), 0, 'selecting rename closes the folder menu before the dialog is shown');
    eq(renameCalls().length, 0, 'opening the rename dialog alone sends no native rename command');

    // Duplicate target: gamma.txt exists on disk (without an open tab, so the
    // native duplicate guard answers). The mock rejects in Chinese, the dialog
    // stays open with an inline alert, and nothing on disk or in the workspace moves.
    await input.fill('gamma.txt');
    eq(await p.locator('#rename-error').isHidden(), true, 'rename dialog starts without a visible validation error');
    await p.locator('[data-action="rename"]').click();
    await p.waitForFunction(() => {
      const error = document.getElementById('rename-error');
      return Boolean(error && !error.hasAttribute('hidden') && (error.textContent ?? '').includes('已存在'));
    }, null, { timeout: 5000 });
    await mock.sleep(140);
    const duplicateError = await p.locator('#rename-error').innerText();
    check(duplicateError.includes('无法重命名文件') && duplicateError.includes('gamma.txt') && duplicateError.includes('已存在'), 'duplicate target reports the native Chinese error inline', duplicateError);
    eq(await p.locator('#rename-error').getAttribute('role'), 'alert', 'inline rename error uses role=alert');
    eq(await input.isVisible() && await input.isEditable(), true, 'rename dialog stays open and editable after the rejected rename');
    eq(renameCalls().length, 1, 'duplicate submit reached the native rename command once');
    eq(renameCalls()[0]?.args.path, A, 'duplicate rename targeted alpha.md');
    eq(renameCalls()[0]?.args.newFileName, 'gamma.txt', 'duplicate rename sent the conflicting newFileName');
    eq(mock.files.get(A), alphaContent, 'duplicate failure leaves the source file and its content in place');
    eq(mock.files.get(G), '# Gamma\n\nGamma body.\n', 'duplicate failure never overwrites the existing target');
    eq(mock.files.has(NEW_PATH), false, 'duplicate failure creates no renamed file');
    eq(mock.mtimes.get(A), oldMtime, 'duplicate failure leaves the source mtime untouched');
    eq((await mock.state()).title, 'alpha.md', 'duplicate failure leaves the active document title unchanged');
    eq(await p.locator('.tab-item.is-active .tab-title').innerText(), 'alpha.md', 'duplicate failure leaves the tab title unchanged');

    // Corrected name: typing clears the inline error, submit renames on the
    // native side, and the controller rebinds title/path and refetches rows.
    await input.fill(NEW_NAME);
    eq(await p.locator('#rename-error').isHidden(), true, 'editing the name clears the inline error');
    await p.locator('[data-action="rename"]').click();
    await p.waitForFunction(() => window.__lqTest.api.getState().title === 'alpha-renamed.md', null, { timeout: 5000 });
    await p.waitForFunction(() => !document.querySelector('#rename-file-name'));
    await waitToast(NEW_NAME);
    await mock.sleep(320);
    eq(renameCalls().length, 2, 'successful rename invokes the native command after the rejected duplicate');
    eq(renameCalls()[1]?.args.path, A, 'successful rename sends the original absolute source path');
    eq(renameCalls()[1]?.args.newFileName, NEW_NAME, 'successful rename sends the corrected newFileName');
    eq(JSON.stringify(renameCalls()[1]?.args), JSON.stringify({ path: A, newFileName: NEW_NAME }), 'rename request uses the expected camelCase native arguments');
    eq(mock.files.has(A), false, 'successful rename removes the old path from the native file map');
    eq(mock.files.get(NEW_PATH), alphaContent, 'renamed file keeps the exact original content');
    eq(mock.mtimes.has(A), false, 'old path no longer carries a modification stamp');
    eq(mock.mtimes.get(NEW_PATH), oldMtime, 'renamed file keeps the original modification stamp');
    eq(mock.files.get(B), betaContent, 'renaming alpha leaves Beta content untouched');
    eq((await mock.toastTexts()).some(text => text.includes(`已重命名为“${NEW_NAME}”`)), true, 'successful rename shows the renamed toast');
    eq(await p.locator('#rename-file-name').count(), 0, 'successful rename closes the dialog');

    let ws = await mock.workspace();
    const renamedTab = required(ws.tabs.find(tab => tab.id === alphaTab.id), 'renamed alpha tab');
    check(renamedTab.path === NEW_PATH && renamedTab.title === NEW_NAME, 'active tab is rebound to the returned new path and title', JSON.stringify(renamedTab));
    eq(renamedTab.isDirty, false, 'clean active tab stays clean after rename');
    eq(renamedTab.id, alphaTab.id, 'rename keeps the tab id stable');
    eq(ws.activeTabId, alphaTab.id, 'renamed active tab stays active');
    eq(ws.tabs.length, beforeWs.tabs.length, 'rename does not add or remove tabs');
    const betaAfter = required(ws.tabs.find(tab => tab.id === betaTab.id), 'Beta tab after rename');
    check(betaAfter.path === B && betaAfter.title === 'Beta.MD', 'other open tabs keep their original path and title', JSON.stringify(betaAfter));
    const stateAfter = await mock.state();
    eq(stateAfter.title, NEW_NAME, 'active document state title reports the new name');
    eq(stateAfter.path, NEW_PATH, 'active document state path reports the new absolute path');
    eq(stateAfter.isDirty, false, 'rename leaves the active document clean');
    eq(await p.locator('.tab-item.is-active .tab-title').innerText(), NEW_NAME, 'active tab chip renders the new title');
    check((await p.title()).includes(NEW_NAME), 'window document title follows the renamed active document', await p.title());
    const editorFocus = await p.evaluate(() => {
      const el = document.activeElement;
      return { tag: el?.tagName ?? '', inEditor: Boolean(el && (el.closest?.('.tiptap') || el.id === 'source-editor')) };
    });
    check(editorFocus.inEditor, 'controller restores focus into the renamed active editor after the dialog closes', JSON.stringify(editorFocus));

    // Reopen: the listing is refetched from the native map and shows only the new name, still active.
    await trigger.click();
    await p.waitForFunction(() => document.querySelectorAll('.folder-menu [data-folder-path]').length === 3, null, { timeout: 5000 });
    await mock.sleep(180);
    const rows = await p.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('.folder-menu__item[data-folder-path]')).map(row => ({
      path: row.dataset.folderPath ?? '',
      name: row.querySelector('.folder-menu__file-name')?.textContent ?? '',
      active: row.dataset.active ?? '',
      ariaCurrent: row.getAttribute('aria-current'),
    })));
    eq(rows.map(row => row.name).join('|'), `${NEW_NAME}|Beta.MD|gamma.txt`, 'reopened folder menu lists the renamed file in native sorted order');
    eq(rows.some(row => row.name === 'alpha.md' || row.path === A), false, 'reopened list no longer shows the old name or old path');
    const activeRenamedRow = required(rows.find(row => row.path === NEW_PATH), 'renamed active row');
    check(activeRenamedRow.name === NEW_NAME && activeRenamedRow.active === 'true' && activeRenamedRow.ariaCurrent === 'true', 'renamed row is still marked active and current', JSON.stringify(activeRenamedRow));
    eq(await p.locator('.folder-menu__count').innerText(), '共 3 篇', 'renamed listing keeps the same document total');
    eq(await trigger.getAttribute('aria-label'), '当前目录：rename-notes', 'trigger aria-label still names the unchanged directory after rename');
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !document.querySelector('.folder-menu'));
  } finally {
    await mock.close();
  }
});

await section('folder-menu-keyboard-actions', async () => {
  const mock = await createNativeDesktop();
  try {
    const p = mock.page;
    const dir = path.join(mockRoot, 'keyboard-actions');
    const A = path.join(dir, 'alpha.md');
    const B = path.join(dir, 'Beta.MD');
    const G = path.join(dir, 'gamma.txt');
    const alphaContent = '# Alpha\n\nKeyboard focus anchor.\n';
    const betaContent = '# Beta\n\nBeta must stay untouched by cancelled F2.\n';
    const gammaContent = '# Gamma\n\nGamma untouched.\n';
    const locationLabel = '在文件资源管理器中打开当前目录';
    mock.setFile(A, alphaContent);
    mock.setFile(B, betaContent);
    mock.setFile(G, gammaContent);
    await p.addInitScript(() => {
      const probe = window as Window & { __copiedPaths?: string[] };
      probe.__copiedPaths = [];
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            (window as Window & { __copiedPaths?: string[] }).__copiedPaths?.push(text);
          },
        },
      });
    });
    await p.goto(url, { waitUntil: 'networkidle' });
    await mock.waitReady();
    await mock.openFileByDialog(A);
    await p.waitForFunction(() => window.__lqTest.api.getState().title === 'alpha.md');
    await mock.sleep(240);
    const baselineWs = await mock.workspace();
    const trigger = p.locator('#folder-menu-trigger');
    const search = p.getByRole('searchbox', { name: '搜索文件名' });
    const input = p.locator('#rename-file-name');
    const openCalls = () => mock.calls.filter(call => call.cmd === 'open_document_location');
    const renameCalls = () => mock.calls.filter(call => call.cmd === 'rename_markdown_file');
    const copiedPaths = () => p.evaluate(() => (window as unknown as { __copiedPaths?: string[] }).__copiedPaths ?? []);
    const activeProbe = () => p.evaluate(() => {
      const el = document.activeElement;
      return {
        id: el?.id ?? '',
        tag: el?.tagName ?? '',
        className: typeof el?.className === 'string' ? el.className : '',
        role: el?.getAttribute?.('role') ?? null,
        ariaLabel: el?.getAttribute?.('aria-label') ?? null,
        fileName: el?.querySelector?.('.folder-menu__file-name')?.textContent ?? '',
        actionLabel: el?.querySelector?.('.folder-menu__action-label')?.textContent ?? '',
        inMenu: Boolean(el?.closest?.('.folder-menu')),
        inEditor: Boolean(el && (el.closest?.('.tiptap') || el.id === 'source-editor')),
      };
    });
    const pressDown = async () => {
      await p.keyboard.press('ArrowDown');
      await mock.sleep(100);
    };
    const waitDialog = () => p.waitForSelector('#rename-file-name', { state: 'visible', timeout: 6000 });
    const waitDialogGone = () => p.waitForFunction(() => !document.querySelector('#rename-file-name'), null, { timeout: 5000 });

    // Pointer opening puts the caret in search. Shift+Tab reaches the directory
    // button; Tab returns to search; ArrowDown enters the first file main item.
    await trigger.click();
    await search.waitFor({ state: 'visible' });
    await mock.sleep(200);
    let info = await activeProbe();
    check(info.className.includes('folder-menu__input'), 'pointer opening focuses the search field before any file row', JSON.stringify(info));
    await p.keyboard.press('Shift+Tab');
    await mock.sleep(90);
    info = await activeProbe();
    check(info.tag === 'BUTTON' && info.className.includes('folder-menu__location') && info.ariaLabel === locationLabel, 'Shift+Tab from search focuses the clickable directory button', JSON.stringify(info));
    await p.keyboard.press('Tab');
    await mock.sleep(90);
    info = await activeProbe();
    check(info.className.includes('folder-menu__input'), 'Tab from the directory button returns focus to search', JSON.stringify(info));
    await p.keyboard.press('Shift+Tab');
    await mock.sleep(90);
    check((await activeProbe()).className.includes('folder-menu__location'), 'Shift+Tab again lands on the directory button');
    await p.keyboard.press('ArrowDown');
    await mock.sleep(130);
    info = await activeProbe();
    check(info.role === 'menuitem' && info.fileName === 'alpha.md' && info.className.includes('folder-menu__item'), 'ArrowDown from the directory button focuses the first file main item', JSON.stringify(info));
    await p.keyboard.press('ArrowUp');
    await mock.sleep(110);
    check((await activeProbe()).className.includes('folder-menu__input'), 'ArrowUp on the first file main item returns focus to search');
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => !document.querySelector('.folder-menu') && document.activeElement?.matches('.tiptap'), null, { timeout: 5000 });
    await mock.sleep(220);
    info = await activeProbe();
    check(info.inEditor && info.id !== 'folder-menu-trigger' && (await mock.state()).title === 'alpha.md', 'Enter in search opens/focuses the first file and hands focus to its editor', JSON.stringify(info));

    // Directory button is a real keyboard button: both Enter and Space run the
    // same file-manager action as a click and keep close focus off the trigger.
    for (const key of ['Enter', 'Space'] as const) {
      await trigger.click();
      await search.waitFor({ state: 'visible' });
      await mock.sleep(180);
      await p.keyboard.press('Shift+Tab');
      await mock.sleep(90);
      info = await activeProbe();
      check(info.className.includes('folder-menu__location'), `${key}: directory button is keyboard focused before activating`);
      mock.calls = [];
      await p.keyboard.press(key);
      await p.waitForFunction(() => !document.querySelector('.folder-menu'), null, { timeout: 5000 });
      await mock.sleep(220);
      eq(openCalls().length, 1, `${key} on the directory button opens the current directory once`);
      eq(openCalls()[0]?.args.documentPath, A, `${key} on the directory button sends the active document path`);
      info = await activeProbe();
      check(info.id !== 'folder-menu-trigger' && info.tag === 'BODY', `${key} on the directory button suppresses return focus to the trigger`, JSON.stringify(info));
      eq((await mock.state()).title, 'alpha.md', `${key} on the directory button does not open a file row`);
    }

    // F2 on a file main item starts rename for that row; Escape cancels with
    // no native rename and restores the folder trigger as the dialog's origin.
    await trigger.click();
    await search.waitFor({ state: 'visible' });
    await mock.sleep(180);
    await pressDown(); // first main: alpha.md
    await pressDown(); // alpha ellipsis
    await pressDown(); // Beta.MD main
    info = await activeProbe();
    check(info.role === 'menuitem' && info.fileName === 'Beta.MD' && info.className.includes('folder-menu__item'), 'keyboard roving reaches the Beta.MD main item', JSON.stringify(info));
    mock.calls = [];
    await p.keyboard.press('F2');
    await waitDialog();
    await mock.sleep(200);
    eq(await input.inputValue(), 'Beta.MD', 'F2 on the main item opens rename prefilled for that file');
    eq(await p.locator('.folder-menu').count(), 0, 'F2 on the main item closes the folder menu');
    eq(renameCalls().length, 0, 'F2 only opens the dialog; no native rename happens before submit');
    await p.keyboard.press('Escape');
    await waitDialogGone();
    await mock.sleep(280);
    info = await activeProbe();
    check(info.id === 'folder-menu-trigger', 'cancelling an F2 rename restores focus to the folder trigger', JSON.stringify(info));
    eq(renameCalls().length, 0, 'cancelling F2 sends no native rename command');
    eq(mock.files.get(B), betaContent, 'cancelling F2 leaves the focused file content unchanged');
    eq((await mock.state()).title, 'alpha.md', 'cancelling F2 keeps the original active document');
    eq((await mock.workspace()).tabs.some(tab => tab.path === B), false, 'cancelling F2 opens no tab for the targeted file');

    // F2 on an ellipsis trigger targets the same row. Reach Beta's trigger by
    // keyboard only: alpha main -> alpha more -> Beta main -> Beta more.
    await trigger.focus();
    await p.keyboard.press('ArrowDown');
    await p.waitForSelector('.folder-menu [data-folder-path]');
    await mock.sleep(180);
    eq((await activeProbe()).fileName, 'alpha.md', 'ArrowDown on the focused trigger opens with the first main item focused');
    await pressDown(); // alpha more
    await pressDown(); // Beta main
    await pressDown(); // Beta more
    info = await activeProbe();
    check(info.role === 'menuitem' && info.className.includes('folder-menu__more') && info.ariaLabel === '更多操作：Beta.MD', 'keyboard roving reaches the Beta.MD ellipsis trigger', JSON.stringify(info));
    mock.calls = [];
    await p.keyboard.press('F2');
    await waitDialog();
    await mock.sleep(200);
    eq(await input.inputValue(), 'Beta.MD', 'F2 on an ellipsis trigger opens rename for its own row file');
    eq(await p.locator('.folder-menu').count(), 0, 'F2 on the ellipsis trigger closes the folder menu');
    eq(renameCalls().length, 0, 'F2 on the ellipsis trigger sends no native rename before submit');
    await p.keyboard.press('Escape');
    await waitDialogGone();
    await mock.sleep(280);
    info = await activeProbe();
    check(info.id === 'folder-menu-trigger', 'cancelling an ellipsis-trigger F2 rename restores focus to the folder trigger', JSON.stringify(info));
    eq(mock.files.get(B), betaContent, 'cancelling ellipsis-trigger F2 leaves the file untouched');
    eq(renameCalls().length, 0, 'cancelling ellipsis-trigger F2 sends no native rename command');

    // Native Radix submenu keyboard model: Enter on the focused ellipsis opens
    // it and enters the first action; Up/Down cycle actions; Enter selects.
    await p.keyboard.press('ArrowDown');
    await p.waitForSelector('.folder-menu [data-folder-path]');
    await mock.sleep(180);
    info = await activeProbe();
    check(info.fileName === 'alpha.md' && info.role === 'menuitem', 'ArrowDown on the trigger after cancel focuses the first main item again', JSON.stringify(info));
    await pressDown(); // alpha ellipsis
    info = await activeProbe();
    eq(info.ariaLabel, '更多操作：alpha.md', 'ArrowDown moves from the main item to its ellipsis trigger');
    await p.keyboard.press('Enter');
    await p.waitForSelector('.folder-menu__submenu', { state: 'visible', timeout: 4000 });
    await mock.sleep(260);
    info = await activeProbe();
    check(info.className.includes('folder-menu__action') && info.actionLabel === '重命名…', 'Enter on the ellipsis opens its submenu and focuses the first action', JSON.stringify(info));
    eq(await p.locator('.folder-menu').count(), 1, 'keyboard-opened submenu keeps the root menu present');
    eq(await p.locator('.folder-menu__submenu').isVisible(), true, 'keyboard-opened submenu is visible');
    await p.keyboard.press('ArrowDown');
    await mock.sleep(110);
    eq((await activeProbe()).actionLabel, '复制文件路径', 'ArrowDown moves native submenu focus to the second action');
    await p.keyboard.press('ArrowDown');
    await mock.sleep(110);
    eq((await activeProbe()).actionLabel, '打开文件位置', 'ArrowDown moves native submenu focus to the third action');
    await p.keyboard.press('ArrowUp');
    await mock.sleep(110);
    eq((await activeProbe()).actionLabel, '复制文件路径', 'ArrowUp moves native submenu focus back up');
    await mock.sleep(110);
    mock.calls = [];
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => Array.from(document.querySelectorAll('.toast')).some(el => el.textContent?.includes('已复制文件路径')), null, { timeout: 5000 });
    await p.waitForFunction(() => !document.querySelector('.folder-menu'), null, { timeout: 5000 });
    await mock.sleep(240);
    eq((await copiedPaths()).join('|'), A, 'Enter on the focused copy action copies the targeted row path');
    eq(openCalls().length + renameCalls().length, 0, 'keyboard copy invokes neither open-location nor rename native commands');
    eq(mock.calls.length, 0, 'keyboard copy from the submenu needs no native command');
    eq((await activeProbe()).id, 'folder-menu-trigger', 'copy selected by keyboard returns focus to the trigger');
    eq((await mock.state()).title, 'alpha.md', 'copy from keyboard leaves the active document unchanged');

    // Escape inside the native submenu closes the picker without running an action.
    await p.keyboard.press('ArrowDown');
    await p.waitForSelector('.folder-menu [data-folder-path]');
    await mock.sleep(180);
    await pressDown(); // alpha ellipsis
    eq((await activeProbe()).ariaLabel, '更多操作：alpha.md', 'ellipsis trigger is focused again for the Escape check');
    await p.keyboard.press('Enter');
    await p.waitForSelector('.folder-menu__submenu', { state: 'visible', timeout: 4000 });
    await mock.sleep(260);
    eq((await activeProbe()).actionLabel, '重命名…', 'submenu first action is focused before Escape');
    mock.calls = [];
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !document.querySelector('.folder-menu'), null, { timeout: 5000 });
    await mock.sleep(260);
    info = await activeProbe();
    eq(info.id, 'folder-menu-trigger', 'Escape inside the submenu closes the picker and returns focus to the trigger');
    eq(await p.locator('#rename-file-name').count(), 0, 'Escape inside the submenu runs no rename action');
    eq((await copiedPaths()).join('|'), A, 'Escape inside the submenu copies nothing further');
    const escapeCalls = mock.calls.map(call => call.cmd);
    check(
      openCalls().length === 0 && renameCalls().length === 0 &&
        escapeCalls.every(cmd => cmd !== 'read_markdown_file' && cmd !== 'write_markdown_file_checked' && cmd !== 'list_folder_markdown_files'),
      'Escape inside the submenu triggers no file action or folder reload',
      JSON.stringify(escapeCalls),
    );
    eq(mock.files.get(A), alphaContent, 'Escape inside the submenu leaves source files untouched');
    eq((await mock.workspace()).tabs.length, baselineWs.tabs.length, 'keyboard action checks add no workspace tabs');
  } finally {
    await mock.close();
  }
});
