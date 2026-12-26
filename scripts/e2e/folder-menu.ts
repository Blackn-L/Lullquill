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
        },
        title: titleEl?.textContent ?? null,
        titleStyle: textStyle(titleEl),
        titleTitle: titleEl?.getAttribute('title') ?? null,
        count: countEl?.textContent ?? null,
        countStyle: textStyle(countEl),
        path: pathEl?.textContent ?? null,
        pathTitle: pathEl?.getAttribute('title') ?? null,
        pathStyle: textStyle(pathEl),
        rows: Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]')).map(rowStyle),
      };
    });
    type Menu = Awaited<ReturnType<typeof readMenu>>;
    const alphaRow = (template: Menu) => required(template.rows.find(row => row.name === 'alpha.md'), 'alpha.md row');
    const betaRow = (template: Menu) => required(template.rows.find(row => row.name === 'Beta.MD'), 'Beta.MD row');
    const deltaRow = (template: Menu) => required(template.rows.find(row => row.name === 'delta.markdown'), 'delta.markdown row');

    // 1) Unsaved welcome placeholder: trigger is present and helpful, but never fetches.
    eq(await trigger.evaluate(el => el.tagName), 'BUTTON', 'folder trigger is a native button');
    eq(await trigger.getAttribute('type'), 'button', 'folder trigger has type=button');
    eq(await trigger.getAttribute('aria-label'), '同目录文档', 'unsaved trigger exposes generic aria-label');
    eq((await trigger.innerText()).trim(), '同目录', 'unsaved trigger label falls back to 同目录');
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
        items: menu.querySelectorAll('[role="menuitem"]').length,
        title: menu.querySelector('.folder-menu__empty-title')?.textContent ?? null,
        icon: Boolean(menu.querySelector('.folder-menu__empty-icon')),
      };
    });
    check(unsaved.text.includes('保存后可查看同目录文档') && unsaved.text.includes('保存之后') && unsaved.text.includes('Markdown'), 'unsaved menu explains that saving enables the same-folder list', unsaved.text);
    check(unsaved.icon, 'unsaved empty state has a quiet folder icon');
    eq(unsaved.items, 0, 'unsaved menu renders no file rows');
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
    eq(await trigger.getAttribute('aria-label'), '同目录文档：notes', 'saved trigger aria-label names the folder');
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
    await p.waitForSelector('.folder-menu [role="menuitem"]');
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
    check(menu.menu.ariaLabel === '同目录文档' && menu.menu.role === 'dialog', 'picker exposes a named dialog for search and results');
    eq(await p.getByRole('menu', { name: '同目录文件' }).count(), 1, 'file rows belong to a separate named menu');
    eq(menu.menu.x, 858, 'menu aligns its trailing edge with the trigger');
    eq(menu.menu.right, menu.trigger.right, 'menu right edge matches trigger right edge');
    eq(menu.title, 'notes', 'header shows the actual folder name from the listing');
    eq(menu.titleStyle.fontWeight, '600', 'header folder name uses weight 600');
    eq(menu.titleStyle.fontSize, '13px', 'header folder name is 13px');
    eq(menu.count, '4 篇', 'header count reports only openable Markdown siblings');
    eq(menu.countStyle.fontSize, '11.5px', 'header count is 11.5px');
    eq(menu.countStyle.color, rest.color, 'header count uses muted ink');
    eq(menu.path, notesDir, 'header second line shows the full directory path');
    eq(menu.pathTitle, notesDir, 'header path keeps the full path in title for truncation');
    eq(menu.pathStyle.fontSize, '11.5px', 'header path is 11.5px');
    eq(menu.pathStyle.color, rest.color, 'header path uses muted ink');
    check(/mono/i.test(menu.pathStyle.fontFamily), 'header path uses the monospace font stack', menu.pathStyle.fontFamily);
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
    await p.locator('.folder-menu [role="menuitem"]', { hasText: 'Beta.MD' }).click();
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
    await p.waitForSelector('.folder-menu [role="menuitem"]');
    await mock.sleep(180);
    eq(folderCalls().length, 1, 'keyboard opening also fetches once');
    const readFocus = () => p.evaluate(() => {
      const el = window.__lqTest.active;
      const cs = getComputedStyle(el);
      const menuEl = window.__lqTest.element('.folder-menu');
      return {
        role: el.getAttribute('role'),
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
    check(secondFocus.role === 'menuitem' && secondFocus.name !== firstFocus.name && secondFocus.focusVisible && secondFocus.outlineStyle === 'solid', 'ArrowDown moves the focus ring to the next row', JSON.stringify({ first: firstFocus.name, second: secondFocus.name }));
    const secondBackdrop = secondFocus.backgroundColor === 'rgba(0, 0, 0, 0)' ? secondFocus.menuBackgroundColor : secondFocus.backgroundColor;
    const secondRingRatio = contrastOn(secondFocus.outlineColor, opaqueBackdrop(secondBackdrop));
    check(secondRingRatio >= 3, `moved focus ring stays >=3:1 on the next row (${secondRingRatio.toFixed(2)}:1)`, `${secondFocus.outlineColor} on ${secondBackdrop}`);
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
    await p.waitForSelector('.folder-menu [role="menuitem"]');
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
    await p.waitForSelector('.folder-menu [role="menuitem"]');
    await mock.sleep(160);
    eq(betaRow(await readMenu()).name, 'Beta.MD', 'menu shows Beta active before opening Delta');
    await p.locator('.folder-menu [role="menuitem"]', { hasText: 'delta.markdown' }).click();
    await p.waitForFunction(() => window.__lqTest.api.getState().title === 'delta.markdown', null, { timeout: 5000 });
    await mock.sleep(280);
    ws = await mock.workspace();
    const activeDelta = ws.tabs.find(tab => tab.id === ws.activeTabId);
    eq(ws.tabs.length, tabsBeforeDelta + 1, 'clicking a closed sibling opens it in a new tab');
    check(activeDelta && activeDelta.path === D && activeDelta.title === 'delta.markdown' && activeDelta.isDirty === false, 'new Delta tab is active, bound to its path, clean and titled by file name', JSON.stringify(activeDelta));
    check((await mock.markdown()).includes('Delta body.'), 'editor shows the newly opened sibling content');
    eq((await trigger.innerText()).trim(), 'notes', 'trigger still names the same folder for the newly active saved document');
    eq(await trigger.getAttribute('aria-label'), '同目录文档：notes', 'trigger aria-label stays in sync after switching documents');
    const callsBeforeReopen = folderCalls().length;
    await trigger.click();
    await p.waitForSelector('.folder-menu [role="menuitem"]');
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
    eq(menu.count, '4 篇', 'count remains four siblings after opening Delta');

    // 7) Clicking the already-active row is harmless and closes the menu.
    const activeBeforeSelf = required((await mock.workspace()).activeTabId, 'active tab id');
    await p.locator('.folder-menu [role="menuitem"][data-active="true"]').click();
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
      eq(narrow.ariaLabel, '同目录文档：notes', `${width}px: icon-only trigger keeps its descriptive aria-label`);
      check(narrow.add.right <= width && narrow.trigger.right <= width && narrow.add.width >= 24 && narrow.add.right <= narrow.trigger.left + 0.5, `${width}px: + control and folder trigger both remain on screen`, JSON.stringify({ add: narrow.add, trigger: narrow.trigger }));
      check(Math.abs((width - narrow.trigger.right) - 10) <= 0.8, `${width}px: trigger stays anchored at the trailing strip gutter`, JSON.stringify(narrow.trigger));
      check(Math.abs((narrow.trigger.top + narrow.trigger.bottom) / 2 - (narrow.add.top + narrow.add.bottom) / 2) <= 0.6, `${width}px: icon-only trigger stays vertically aligned with +`, JSON.stringify(narrow));
      check(narrow.docScrollWidth <= width, `${width}px: folder trigger adds no document horizontal overflow`, `scrollWidth ${narrow.docScrollWidth}`);
      await trigger.click();
      await p.waitForSelector('.folder-menu [role="menuitem"]');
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
      const readNames = () => p.evaluate(() => Array.from(document.querySelectorAll('.folder-menu [role="menuitem"] .folder-menu__file-name')).map(el => el.textContent));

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
          items: menu.querySelectorAll('[role="menuitem"]').length,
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
      await p.waitForFunction(() => document.querySelectorAll('.folder-menu [role="menuitem"]').length === 3, null, { timeout: 5000 });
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
        items: document.querySelectorAll('.folder-menu [role="menuitem"]').length,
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
      await p.waitForFunction(() => document.querySelectorAll('.folder-menu [role="menuitem"]').length === 3, null, { timeout: 5000 });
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
        items: document.querySelectorAll('.folder-menu [role="menuitem"]').length,
        icon: Boolean(document.querySelector('.folder-menu .folder-menu__empty--folder .folder-menu__empty-icon')),
      }));
      eq(empty.text, '这个文件夹里暂时没有 Markdown 文件。', 'empty folder shows the exact quiet empty-state message');
      check(empty.icon, 'empty folder state keeps a small muted file icon');
      eq(empty.title, 'empty', 'empty folder header still shows the actual folder name');
      eq(empty.count, '0 篇', 'empty folder header counts zero documents');
      eq(empty.path, emptyDir, 'empty folder header still shows the full directory path');
      eq(empty.items, 0, 'empty folder renders no file rows');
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

    await p.keyboard.press('ArrowUp');
    await p.waitForFunction(() => document.activeElement === document.querySelector('#folder-results')?.lastElementChild);
    const narrow = await p.evaluate(() => {
      const input = window.__lqTest.rect('.folder-menu__input');
      const popup = window.__lqTest.rect('.folder-menu');
      const last = window.__lqTest.rect(window.__lqTest.active);
      const list = window.__lqTest.element('#folder-results');
      return { input, popup, last, scroll: list.scrollTop, overflow: list.scrollWidth > list.clientWidth };
    });
    check(
      narrow.scroll > 0 && !narrow.overflow && narrow.popup.l >= 0 && narrow.popup.r <= 320 &&
        narrow.input.t >= narrow.popup.t && narrow.input.b <= narrow.last.t && narrow.last.b <= 360,
      '320px: the file list scrolls to the last row while search stays visible', JSON.stringify(narrow),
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
    eq(await p.locator('#folder-results [role="menuitem"]:focus').innerText(), '周报 12月.MD', 'ArrowDown focuses the first match');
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
