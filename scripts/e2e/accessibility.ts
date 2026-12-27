import path from 'node:path';
import { check, eq, page, resetFreshWelcome, section, shots, sleep, workspaceState } from './harness.ts';
import {
  applyThemeViaMenu, contrastOn, hexToRgbString, matchesLastColour, opaqueBackdrop, overOpaque,
  parseCssColor,
} from './colors.ts';

await section('accessibility-regressions', async () => {
  await page.setViewportSize({ width: 1180, height: 800 });
  for (const themeId of ['github-light', 'github-dark', 'paper']) {
    await resetFreshWelcome();
    await applyThemeViaMenu(themeId);

    // #1 — every dialog Button variant (default/outline/ghost) paints a solid,
    // opaque >=3:1 keyboard outline on the modal surface.
    await page.keyboard.press('ControlOrMeta+k');
    await page.waitForSelector('.modal-card');
    await sleep(220);
    const seenButtons = new Map<string, {
      focusVisible: boolean; style: string; width: number; offset: number; color: string;
    }>();
    for (let i = 0; i < 10 && seenButtons.size < 3; i += 1) {
      await page.keyboard.press('Tab');
      await sleep(45);
      const info = await page.evaluate(() => {
        const el = window.__lqTest.active;
        if (el.tagName !== 'BUTTON' || !el.closest('.modal-card')) return null;
        const cs = getComputedStyle(el);
        return {
          variant: el.dataset.variant,
          slot: el.dataset.slot,
          name: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 12),
          focusVisible: el.matches(':focus-visible'),
          style: cs.outlineStyle,
          width: Number.parseFloat(cs.outlineWidth),
          color: cs.outlineColor,
          offset: Number.parseFloat(cs.outlineOffset),
          shadow: cs.boxShadow,
        };
      });
      if (info && info.variant) seenButtons.set(info.variant, info);
    }
    const modalBg = await page.locator('.modal-card').evaluate(el => getComputedStyle(el).backgroundColor);
    for (const variant of ['default', 'outline', 'ghost']) {
      const info = seenButtons.get(variant);
      check(Boolean(info), `${themeId}: keyboard Tab reaches ${variant} dialog button`);
      if (!info) continue;
      check(info.focusVisible, `${themeId}: ${variant} dialog button matches :focus-visible`);
      eq(info.style, 'solid', `${themeId}: ${variant} dialog button outline-style is solid`);
      check(info.width >= 2 && info.offset === 2, `${themeId}: ${variant} dialog button outline is 2px + 2px offset`, JSON.stringify(info));
      check(parseCssColor(info.color)[3] === 1, `${themeId}: ${variant} dialog button ring is opaque`, info.color);
      const ratio = contrastOn(info.color, opaqueBackdrop(modalBg));
      check(ratio >= 3, `${themeId}: ${variant} dialog ring >=3:1 on modal surface (${ratio.toFixed(2)}:1)`, `${info.color} on ${modalBg}`);
    }
    await page.screenshot({ path: path.join(shots, `a11y-dialog-focus-${themeId}.png`) });
    await page.keyboard.press('Escape');
    await sleep(200);

    // #6 — native menubar: real keyboard ArrowDown opens Edit and focuses
    // 撤销; its solid ring must be >=3:1 on the focused item background.
    await page.locator('.menubar__button', { hasText: '编辑' }).focus();
    await page.keyboard.press('ArrowDown');
    await sleep(180);
    const nativeMenuFocus = await page.evaluate(() => {
      const el = window.__lqTest.active;
      const cs = getComputedStyle(el);
      return {
        role: el.getAttribute('role'),
        menuItem: el.dataset.menuItem,
        focusVisible: el.matches(':focus-visible'),
        style: cs.outlineStyle,
        width: Number.parseFloat(cs.outlineWidth),
        offset: Number.parseFloat(cs.outlineOffset),
        color: cs.outlineColor,
        bg: cs.backgroundColor,
        focusedInsideMenu: Boolean(el.closest('.menu-panel')),
      };
    });
    check(nativeMenuFocus.role === 'menuitem' && nativeMenuFocus.focusedInsideMenu, `${themeId}: keyboard ArrowDown opens Edit menu with a focused menuitem`, JSON.stringify(nativeMenuFocus));
    check(nativeMenuFocus.focusVisible, `${themeId}: native menu item matches :focus-visible`);
    check(nativeMenuFocus.style === 'solid' && nativeMenuFocus.width >= 2 && nativeMenuFocus.offset === -2, `${themeId}: native menu item outline is solid 2px inset`, JSON.stringify(nativeMenuFocus));
    check(parseCssColor(nativeMenuFocus.color)[3] === 1, `${themeId}: native menu item ring is opaque`, nativeMenuFocus.color);
    const nativeMenuRatio = contrastOn(nativeMenuFocus.color, opaqueBackdrop(nativeMenuFocus.bg));
    check(nativeMenuRatio >= 3, `${themeId}: native menu item ring >=3:1 on focused row (${nativeMenuRatio.toFixed(2)}:1)`, `${nativeMenuFocus.color} on ${nativeMenuFocus.bg}`);
    await page.keyboard.press('ArrowDown');
    await sleep(110);
    const nativeMenuNext = await page.evaluate(() => {
      const el = window.__lqTest.active;
      const cs = getComputedStyle(el);
      return { menuItem: el.dataset.menuItem, focusVisible: el.matches(':focus-visible'), style: cs.outlineStyle, color: cs.outlineColor, bg: cs.backgroundColor };
    });
    check(nativeMenuNext.menuItem !== nativeMenuFocus.menuItem && nativeMenuNext.focusVisible && nativeMenuNext.style === 'solid', `${themeId}: ArrowDown moves the native menu ring to the next item`, JSON.stringify(nativeMenuNext));
    const nativeMenuNextRatio = contrastOn(nativeMenuNext.color, opaqueBackdrop(nativeMenuNext.bg));
    check(nativeMenuNextRatio >= 3, `${themeId}: next native menu item ring >=3:1 (${nativeMenuNextRatio.toFixed(2)}:1)`, `${nativeMenuNext.color} on ${nativeMenuNext.bg}`);
    await page.keyboard.press('Escape');
    await sleep(160);

    // #5 — Radix theme menu: keyboard ArrowDown moves focus; the ring is solid,
    // opaque and >=3:1 against the highlighted row; the single check mark stays
    // on the selected theme while focus moves independently.
    await page.locator('#theme-tag').focus();
    await page.keyboard.press('Enter');
    await sleep(220);
    const readThemeMenu = () => page.evaluate(() => {
      const el = window.__lqTest.active;
      const cs = getComputedStyle(el);
      const menu = el.closest('[data-slot="dropdown-menu-content"]');
      const radios = Array.from(document.querySelectorAll('[role="menuitemradio"]'));
      return {
        theme: document.documentElement.dataset.theme,
        role: el.getAttribute('role'),
        text: el.textContent.trim(),
        focusVisible: el.matches(':focus-visible'),
        style: cs.outlineStyle,
        width: Number.parseFloat(cs.outlineWidth),
        offset: Number.parseFloat(cs.outlineOffset),
        color: cs.outlineColor,
        bg: cs.backgroundColor,
        menuBg: menu ? getComputedStyle(menu).backgroundColor : null,
        selected: radios.filter(r => r.getAttribute('aria-checked') === 'true').map(r => r.textContent.trim()),
        checks: radios.map(r => ({ checked: r.getAttribute('aria-checked'), hasCheck: Boolean(r.querySelector('[data-slot="dropdown-menu-radio-item-indicator"] svg')) })),
        items: radios.map(r => {
          const rcs = getComputedStyle(r);
          return { text: r.textContent.trim(), focused: r === el, focusVisible: r.matches(':focus-visible'), outlineStyle: rcs.outlineStyle, outlineWidth: rcs.outlineWidth, outlineColor: rcs.outlineColor, outlineOffset: rcs.outlineOffset, boxShadow: rcs.boxShadow };
        }),
      };
    });
    const firstItem = await readThemeMenu();
    eq(firstItem.role, 'menuitemradio', `${themeId}: theme menu focuses a menuitemradio`);
    eq(firstItem.theme, themeId, `${themeId}: theme dropdown opens on its theme`);
    check(firstItem.focusVisible, `${themeId}: theme menu item matches :focus-visible`);
    eq(firstItem.style, 'solid', `${themeId}: theme menu outline-style is solid`);
    check(firstItem.width >= 2 && firstItem.offset === -2, `${themeId}: theme menu outline is inset 2px`, JSON.stringify(firstItem));
    check(parseCssColor(firstItem.color)[3] === 1, `${themeId}: theme menu ring is opaque`, firstItem.color);
    const firstRingRatio = contrastOn(firstItem.color, opaqueBackdrop(firstItem.bg));
    check(firstRingRatio >= 3, `${themeId}: theme menu ring >=3:1 on focused row (${firstRingRatio.toFixed(2)}:1)`, `${firstItem.color} on ${firstItem.bg}`);
    eq(firstItem.selected.length, 1, `${themeId}: exactly one theme radio is selected`);
    check(firstItem.checks.some(c => c.checked === 'true' && c.hasCheck), `${themeId}: selected theme keeps its check indicator`);
    // Exactly one row (the focused one) may paint a ring. `outline-solid` was
    // once unconditional, which boxed all resting rows with thick
    // UA-default outlines in the native Tauri WebView.
    // Computed outline-width keeps the UA initial `medium` (3px) even when
    // outline-style is `none`, so the painted-state contract is style + shadow.
    const restingItems = firstItem.items.filter(item => !item.focused);
    check(restingItems.length === firstItem.items.length - 1 && restingItems.every(item => item.outlineStyle === 'none' && item.boxShadow === 'none'), `${themeId}: unfocused theme menu items have no resting outline or box-shadow`, JSON.stringify(restingItems));
    check(firstItem.items.filter(item => item.outlineStyle !== 'none').length === 1, `${themeId}: exactly one theme menu row paints an outline`, JSON.stringify(firstItem.items));
    await page.keyboard.press('ArrowDown');
    await sleep(140);
    const secondItem = await readThemeMenu();
    eq(secondItem.role, 'menuitemradio', `${themeId}: ArrowDown keeps focus on a menuitemradio`);
    const restingAfterArrow = secondItem.items.filter(item => !item.focused);
    check(restingAfterArrow.length === secondItem.items.length - 1 && restingAfterArrow.every(item => item.outlineStyle === 'none' && item.boxShadow === 'none'), `${themeId}: unfocused rows stay outline-free after ArrowDown`, JSON.stringify(restingAfterArrow));
    check(secondItem.items.filter(item => item.outlineStyle === 'solid').length === 1 && secondItem.items.filter(item => item.outlineStyle !== 'none').length === 1, `${themeId}: only the ArrowDown-focused row paints a solid outline`, JSON.stringify(secondItem.items));
    check(secondItem.text !== firstItem.text, `${themeId}: ArrowDown moves focus to a different theme option`, `${firstItem.text} -> ${secondItem.text}`);
    eq(secondItem.theme, themeId, `${themeId}: ArrowDown only moves focus, not the applied theme`);
    check(secondItem.focusVisible && secondItem.style === 'solid', `${themeId}: ArrowDown target has a solid focus outline`, JSON.stringify(secondItem));
    check(parseCssColor(secondItem.color)[3] === 1, `${themeId}: ArrowDown target ring is opaque`, secondItem.color);
    const secondRingRatio = contrastOn(secondItem.color, opaqueBackdrop(secondItem.bg));
    check(secondRingRatio >= 3, `${themeId}: ArrowDown target ring >=3:1 (${secondRingRatio.toFixed(2)}:1)`, `${secondItem.color} on ${secondItem.bg}`);
    eq(secondItem.selected.join('|'), firstItem.selected.join('|'), `${themeId}: check mark stays on the selected theme while focus moves`);
    await page.keyboard.press('Escape');
    await sleep(180);

    // #3 — Find: active hits on muted content (completed task, quote, strike)
    // use explicit ink >=4.5:1; ordinary hits keep muted text >=4.5:1.
    await page.keyboard.press('ControlOrMeta+f');
    await sleep(220);
    type FindSample = { color: string; bg: string; shadow: string; paneBg: string };
    const activeSamples: Record<string, FindSample> = {};
    const normalSamples: Record<string, FindSample> = {};
    for (const query of ['写下', '的', '工具']) {
      await page.locator('#find-query').fill(query);
      await sleep(280);
      const total = await page.locator('.tiptap .find-match').count();
      const limit = Math.min(total, query === '的' ? 30 : 8);
      for (let i = 0; i < limit; i += 1) {
        const sample = await page.evaluate(() => {
          const el = document.querySelector('.tiptap .find-match--active');
          if (!el) return null;
          const paneBg = getComputedStyle(window.__lqTest.element('.editor-pane')).backgroundColor;
          const collect = (node: Element) => {
            const cs = getComputedStyle(node);
            let parent = node.parentElement;
            let muted = false;
            let why = '';
            for (let depth = 0; depth < 6 && parent; depth += 1) {
              if (parent.tagName === 'S') { muted = true; why = 'strike'; }
              if (parent.tagName === 'BLOCKQUOTE') { muted = true; why = 'quote'; }
              if (parent.tagName === 'H6') { muted = true; why = 'h6'; }
              if (parent.getAttribute('data-checked') === 'true') { muted = true; why = 'task'; }
              parent = parent.parentElement;
            }
            return { text: node.textContent, muted, why, color: cs.color, bg: cs.backgroundColor, shadow: cs.boxShadow };
          };
          const active = collect(el);
          const normals = Array.from(document.querySelectorAll('.tiptap .find-match:not(.find-match--active)'))
            .map(collect)
            .filter(item => item.muted);
          return { active, normals, paneBg };
        });
        if (sample) {
          if (sample.active.muted && !activeSamples[sample.active.why]) {
            activeSamples[sample.active.why] = { ...sample.active, paneBg: sample.paneBg };
          }
          if (!activeSamples.normal && !sample.active.muted) {
            activeSamples.normal = { ...sample.active, paneBg: sample.paneBg };
          }
          for (const item of sample.normals) {
            if (!normalSamples[item.why]) normalSamples[item.why] = { ...item, paneBg: sample.paneBg };
          }
        }
        await page.keyboard.press('Enter');
        await sleep(90);
      }
    }
    for (const why of ['task', 'strike', 'quote']) {
      const active = activeSamples[why];
      check(Boolean(active), `${themeId}: active find hit over ${why} captured`, JSON.stringify(Object.keys(activeSamples)));
      if (active) {
        const bg = overOpaque(active.bg, opaqueBackdrop(active.paneBg));
        const ratio = contrastOn(active.color, bg);
        check(ratio >= 4.5, `${themeId}: active find on ${why} >=4.5:1 (${ratio.toFixed(2)}:1)`, `${active.color} on ${active.bg} over ${active.paneBg}`);
        check(active.shadow.includes('inset') && active.shadow.includes('2px'), `${themeId}: active find on ${why} keeps its 2px underline`, active.shadow);
      }
      const normal = normalSamples[why];
      check(Boolean(normal), `${themeId}: ordinary find hit over ${why} captured`);
      if (normal) {
        const bg = overOpaque(normal.bg, opaqueBackdrop(normal.paneBg));
        const ratio = contrastOn(normal.color, bg);
        check(ratio >= 4.5, `${themeId}: ordinary find on ${why} keeps >=4.5:1 (${ratio.toFixed(2)}:1)`, `${normal.color} on ${normal.bg} over ${normal.paneBg}`);
      }
    }
    if (activeSamples.normal) {
      const bg = overOpaque(activeSamples.normal.bg, opaqueBackdrop(activeSamples.normal.paneBg));
      const ratio = contrastOn(activeSamples.normal.color, bg);
      check(ratio >= 4.5, `${themeId}: active find on body text >=4.5:1 (${ratio.toFixed(2)}:1)`, `${activeSamples.normal.color} on ${activeSamples.normal.bg}`);
    }
    await page.keyboard.press('Escape');
    await sleep(160);

    // #9 — light syntax comments; dark/paper must not regress.
    const syntax = await page.evaluate(() => {
      const el = document.querySelector('.hljs-comment');
      if (!el) return null;
      const pre = el.closest('pre');
      if (!pre) throw new Error('Syntax comment is outside a code block');
      return { color: getComputedStyle(el).color, bg: getComputedStyle(pre).backgroundColor };
    });
    check(Boolean(syntax), `${themeId}: hljs comment present`);
    if (syntax) {
      const ratio = contrastOn(syntax.color, opaqueBackdrop(syntax.bg));
      check(ratio >= 4.5, `${themeId}: syntax comment >=4.5:1 on code background (${ratio.toFixed(2)}:1)`, `${syntax.color} on ${syntax.bg}`);
    }

    // #10 — pressed source toggle label on resting and hovered tint.
    await page.locator('#source-toggle').click();
    await page.mouse.move(640, 320);
    await sleep(220);
    const pressedRest = await page.evaluate(() => {
      const el = window.__lqTest.element('#source-toggle');
      const cs = getComputedStyle(el);
      return { pressed: el.getAttribute('aria-pressed'), color: cs.color, bg: cs.backgroundColor, barBg: getComputedStyle(window.__lqTest.element('.statusbar')).backgroundColor };
    });
    eq(pressedRest.pressed, 'true', `${themeId}: source toggle is pressed`);
    const barBg = opaqueBackdrop(pressedRest.barBg);
    const restRatio = contrastOn(pressedRest.color, overOpaque(pressedRest.bg, barBg));
    check(restRatio >= 4.5, `${themeId}: pressed source toggle >=4.5:1 at rest (${restRatio.toFixed(2)}:1)`, JSON.stringify(pressedRest));
    await page.locator('#source-toggle').hover();
    await sleep(180);
    const pressedHover = await page.evaluate(() => {
      const cs = getComputedStyle(window.__lqTest.element('#source-toggle'));
      return { color: cs.color, bg: cs.backgroundColor };
    });
    const hoverRatio = contrastOn(pressedHover.color, overOpaque(pressedHover.bg, barBg));
    check(hoverRatio >= 4.5, `${themeId}: pressed source toggle >=4.5:1 on hover tint (${hoverRatio.toFixed(2)}:1)`, JSON.stringify(pressedHover));
    await page.mouse.move(640, 320);
    await page.locator('#source-toggle').click();
    await sleep(200);

    // #6 #11 — task checkboxes: the 24x24 label is the hit target with the
    // 16px box centred inside; keyboard focus ring is solid and >=3:1 in
    // both checked and unchecked states. A keyboard event establishes
    // keyboard modality after the pointer-driven toggles above.
    await page.keyboard.press('Shift');
    await sleep(40);
    const taskBoxes = await page.evaluate(() => {
      const boxes = Array.from(document.querySelectorAll<HTMLInputElement>('.tiptap ul[data-type="taskList"] input[type="checkbox"]'));
      const canvas = getComputedStyle(window.__lqTest.element('.editor-pane')).backgroundColor;
      return boxes.map(input => {
        input.focus();
        const cs = getComputedStyle(input);
        const label = input.closest('label');
        if (!label) throw new Error('Task checkbox is missing its label');
        const lr = label.getBoundingClientRect();
        const ir = input.getBoundingClientRect();
        return {
          checked: input.checked,
          focusVisible: input.matches(':focus-visible'),
          style: cs.outlineStyle,
          width: Number.parseFloat(cs.outlineWidth),
          offset: Number.parseFloat(cs.outlineOffset),
          color: cs.outlineColor,
          labelW: lr.width,
          labelH: lr.height,
          inputW: ir.width,
          inputH: ir.height,
          centerDx: Math.abs((lr.left + lr.width / 2) - (ir.left + ir.width / 2)),
          centerDy: Math.abs((lr.top + lr.height / 2) - (ir.top + ir.height / 2)),
          canvas,
        };
      });
    });
    eq(taskBoxes.length, 3, `${themeId}: welcome task list exposes three checkboxes`);
    check(taskBoxes.map(b => b.checked).join(',') === 'true,true,false', `${themeId}: task boxes include checked and unchecked states`);
    for (const box of taskBoxes) {
      const state = box.checked ? 'checked' : 'unchecked';
      check(box.focusVisible && box.style === 'solid' && box.width >= 2, `${themeId}: ${state} task checkbox shows solid focus outline`, JSON.stringify(box));
      check(parseCssColor(box.color)[3] === 1, `${themeId}: ${state} task checkbox ring is opaque`, box.color);
      const ratio = contrastOn(box.color, opaqueBackdrop(box.canvas));
      check(ratio >= 3, `${themeId}: ${state} task checkbox ring >=3:1 on canvas (${ratio.toFixed(2)}:1)`, `${box.color} on ${box.canvas}`);
      check(box.labelW >= 24 && box.labelH >= 24, `${themeId}: ${state} task label hit target >=24x24 (${box.labelW}x${box.labelH})`);
      check(Math.abs(box.inputW - 16) <= 0.6 && Math.abs(box.inputH - 16) <= 0.6 && box.centerDx <= 0.6 && box.centerDy <= 0.6, `${themeId}: ${state} task checkbox stays visually 16px and centred in its label`, JSON.stringify(box));
    }

    // #8 #11 + targets: tab close icon/dirty dot contrast and >=24px hit rects.
    await page.locator('.tiptap').click();
    await page.keyboard.type('x');
    await sleep(240);
    const dirtyActive = await page.evaluate(() => {
      const tab = window.__lqTest.element('.tab-item.is-active');
      const dot = window.__lqTest.element('.tab-dirty', tab);
      return { cls: tab.className, dotDisplay: getComputedStyle(dot).display, dotBg: getComputedStyle(dot).backgroundColor, tabBg: getComputedStyle(tab).backgroundColor };
    });
    check(dirtyActive.cls.includes('is-dirty') && dirtyActive.dotDisplay !== 'none', `${themeId}: active dirty tab shows its dot`);
    const activeDotRatio = contrastOn(dirtyActive.dotBg, opaqueBackdrop(dirtyActive.tabBg));
    check(activeDotRatio >= 3, `${themeId}: active dirty dot >=3:1 on active tab (${activeDotRatio.toFixed(2)}:1)`, JSON.stringify(dirtyActive));
    await page.keyboard.press('ControlOrMeta+n');
    await sleep(260);
    const wsTwo = await workspaceState();
    eq(wsTwo.tabs.length, 2, `${themeId}: two tabs available for tab checks`);
    const firstTabId = wsTwo.tabs[0].id;
    const secondTabId = wsTwo.tabs[1].id;
    const tabAudit = await page.evaluate(() => {
      const rect = (el: Element) => { const b = el.getBoundingClientRect(); return { x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1), right: +b.right.toFixed(1), bottom: +b.bottom.toFixed(1) }; };
      const tabs = Array.from(document.querySelectorAll<HTMLElement>('.tab-item'));
      const closes = Array.from(document.querySelectorAll<HTMLElement>('.tab-close'));
      return {
        barBg: getComputedStyle(window.__lqTest.element('#tab-bar')).backgroundColor,
        canvasBg: getComputedStyle(window.__lqTest.element('.editor-pane')).backgroundColor,
        tabs: tabs.map(el => ({ cls: el.className, id: el.id, tabId: el.dataset.tabId, tabIndex: el.tabIndex, selected: el.getAttribute('aria-selected'), rect: rect(el), bg: getComputedStyle(el).backgroundColor, borderColor: getComputedStyle(el).borderColor, shadow: getComputedStyle(el).boxShadow, dot: getComputedStyle(window.__lqTest.element('.tab-dirty', el)).display !== 'none' ? getComputedStyle(window.__lqTest.element('.tab-dirty', el)).backgroundColor : null })),
        closes: closes.map(el => ({ cls: el.className, id: el.id, tabId: el.dataset.tabId, active: el.dataset.active, aria: el.getAttribute('aria-label'), rect: rect(el), color: getComputedStyle(el).color, opacity: getComputedStyle(el).opacity, iconColor: el.querySelector('svg') ? getComputedStyle(el.querySelectorAll('svg')[0]).stroke : null })),
      };
    });
    eq(tabAudit.tabs.length, 2, `${themeId}: two role=tab controls rendered`);
    eq(tabAudit.closes.length, 2, `${themeId}: two sibling close buttons rendered`);
    check(tabAudit.tabs[0].cls.includes('is-dirty') && tabAudit.tabs[0].tabIndex === -1 && tabAudit.tabs[0].selected === 'false', `${themeId}: inactive first tab stays dirty and out of tab order`, JSON.stringify(tabAudit.tabs[0]));
    check(tabAudit.tabs[1].tabIndex === 0 && tabAudit.tabs[1].selected === 'true', `${themeId}: active second tab is the roving tab stop`, JSON.stringify(tabAudit.tabs[1]));
    // Resting active pill: matte canvas surface with an outer elevation shadow only.
    // An inset shadow here would be the old saturated top rail.
    const restingTab = tabAudit.tabs.find(tab => tab.cls.split(' ').includes('is-active'));
    check(restingTab && restingTab.shadow !== 'none' && !restingTab.shadow.includes('inset'), `${themeId}: resting active tab is lifted by an outer shadow, not an inset accent rail`, restingTab?.shadow);
    for (const close of tabAudit.closes) {
      check(close.rect.w >= 24 && close.rect.h >= 24, `${themeId}: tab close target >=24x24 (${close.rect.w}x${close.rect.h})`);
      eq(close.opacity, '1', `${themeId}: tab close icon opacity is 1`);
      const bg = close.active === 'true' ? opaqueBackdrop(tabAudit.canvasBg) : opaqueBackdrop(tabAudit.barBg);
      const ratio = contrastOn(close.color, bg);
      check(ratio >= 3, `${themeId}: tab close (${close.active === 'true' ? 'active' : 'inactive'}) icon >=3:1 (${ratio.toFixed(2)}:1)`, `${close.color} on ${close.active === 'true' ? tabAudit.canvasBg : tabAudit.barBg}`);
      eq(close.iconColor, close.color, `${themeId}: tab close svg stroke follows the icon colour`);
    }
    const inactiveDot = tabAudit.tabs[0].dot;
    check(Boolean(inactiveDot), `${themeId}: inactive dirty tab dot visible`);
    if (inactiveDot) {
      const ratio = contrastOn(inactiveDot, opaqueBackdrop(tabAudit.barBg));
      check(ratio >= 3, `${themeId}: inactive dirty dot >=3:1 on tab bar (${ratio.toFixed(2)}:1)`, `${inactiveDot} on ${tabAudit.barBg}`);
    }
    const themeTagRect = await page.locator('#theme-tag').evaluate(el => { const b = el.getBoundingClientRect(); return { w: b.width, h: b.height }; });
    check(themeTagRect.w >= 24 && themeTagRect.h >= 24, `${themeId}: wide theme-tag target >=24px high (${themeTagRect.w.toFixed(1)}x${themeTagRect.h.toFixed(1)})`);

    // #4 — real Shift+Tab traversal from the new-tab button reaches the active
    // role=tab; its two-layer inset ring (canvas spacer + focus colour) is >=3:1
    // and the resting pill carries no accent rail.
    await page.locator('.tab-new').focus();
    let reachedActiveTab = false;
    for (let i = 0; i < 8 && !reachedActiveTab; i += 1) {
      await page.keyboard.press('Shift+Tab');
      await sleep(55);
      reachedActiveTab = await page.evaluate(() => document.activeElement?.getAttribute('role') === 'tab');
    }
    check(reachedActiveTab, `${themeId}: real Shift+Tab reaches the active role=tab`);
    const activeFocus = await page.evaluate(() => {
      const el = window.__lqTest.active;
      const cs = getComputedStyle(el);
      return {
        role: el.getAttribute('role'),
        isActive: el.classList.contains('is-active'),
        tabId: el.dataset.tabId,
        focusVisible: el.matches(':focus-visible'),
        shadow: cs.boxShadow,
        bg: cs.backgroundColor,
        ringHex: getComputedStyle(document.documentElement).getPropertyValue('--lq-focus-ring').trim(),
      };
    });
    check(activeFocus.role === 'tab' && activeFocus.isActive && activeFocus.tabId === secondTabId, `${themeId}: keyboard focus lands on the active tab`, JSON.stringify(activeFocus));
    check(activeFocus.focusVisible, `${themeId}: active tab matches :focus-visible`);
    const activeRing = hexToRgbString(activeFocus.ringHex);
    check((activeFocus.shadow.match(/inset/g) || []).length >= 2 && activeFocus.shadow.includes(activeRing), `${themeId}: active tab shows a two-layer inset focus ring (canvas spacer + ring)`, activeFocus.shadow);
    const activeRingRatio = contrastOn(matchesLastColour(activeFocus.shadow), opaqueBackdrop(activeFocus.bg));
    check(activeRingRatio >= 3, `${themeId}: active tab focus ring >=3:1 on active tab (${activeRingRatio.toFixed(2)}:1)`, `${activeFocus.shadow} on ${activeFocus.bg}`);
    await page.screenshot({ path: path.join(shots, `a11y-active-tab-focus-${themeId}.png`) });
    const inactiveFocus = await page.evaluate(() => {
      const el = window.__lqTest.element('.tab-item:not(.is-active)');
      el.focus();
      const cs = getComputedStyle(el);
      return {
        isActive: el.classList.contains('is-active'),
        focusVisible: el.matches(':focus-visible'),
        shadow: cs.boxShadow,
        bg: cs.backgroundColor,
        barBg: getComputedStyle(window.__lqTest.element('#tab-bar')).backgroundColor,
        ringHex: getComputedStyle(document.documentElement).getPropertyValue('--lq-focus-ring').trim(),
      };
    });
    check(!inactiveFocus.isActive && inactiveFocus.focusVisible, `${themeId}: inactive tab receives keyboard focus`, JSON.stringify(inactiveFocus));
    const inactiveRing = hexToRgbString(inactiveFocus.ringHex);
    check((inactiveFocus.shadow.match(/inset/g) || []).length >= 1 && inactiveFocus.shadow.includes(inactiveRing), `${themeId}: inactive tab shows its inset focus ring`, inactiveFocus.shadow);
    const inactiveRingRatio = contrastOn(matchesLastColour(inactiveFocus.shadow), overOpaque(inactiveFocus.bg, opaqueBackdrop(inactiveFocus.barBg)));
    check(inactiveRingRatio >= 3, `${themeId}: inactive tab focus ring >=3:1 (${inactiveRingRatio.toFixed(2)}:1)`, `${inactiveFocus.shadow} on ${inactiveFocus.bg} over ${inactiveFocus.barBg}`);

    // #7 — keyboard arrows still switch tabs and move focus; Ctrl+Tab cycling
    // remains intact after the DOM restructure.
    await page.locator('.tab-item.is-active').focus();
    await page.keyboard.press('ArrowLeft');
    await sleep(280);
    let wsArrow = await workspaceState();
    eq(wsArrow.activeTabId, firstTabId, `${themeId}: ArrowLeft activates the previous tab`);
    let arrowFocus = await page.evaluate(() => ({ role: document.activeElement?.getAttribute('role'), tabId: window.__lqTest.active.dataset.tabId, active: document.activeElement?.classList.contains('is-active'), shadow: getComputedStyle(window.__lqTest.active).boxShadow }));
    check(arrowFocus.role === 'tab' && arrowFocus.tabId === firstTabId && arrowFocus.active, `${themeId}: ArrowLeft moves focus to the newly active tab`, JSON.stringify(arrowFocus));
    check((arrowFocus.shadow.match(/inset/g) || []).length >= 2, `${themeId}: arrow-focused active tab keeps its visible ring`, arrowFocus.shadow);
    await page.keyboard.press('ArrowRight');
    await sleep(280);
    wsArrow = await workspaceState();
    eq(wsArrow.activeTabId, secondTabId, `${themeId}: ArrowRight activates the next tab`);
    await page.keyboard.press('Control+Tab');
    await sleep(280);
    wsArrow = await workspaceState();
    eq(wsArrow.activeTabId, firstTabId, `${themeId}: Ctrl+Tab still cycles after the tab refactor`);
    await page.keyboard.press('Control+Shift+Tab');
    await sleep(280);
    wsArrow = await workspaceState();
    eq(wsArrow.activeTabId, secondTabId, `${themeId}: Ctrl+Shift+Tab still cycles backwards`);

    // #7 — accessible structure: role=tablist owns only role=tab buttons, tabs
    // contain no interactive descendants, close/new live outside, and the
    // single tabpanel is labelled by the active tab's stable unique id.
    const aria = await page.evaluate(() => {
      const list = window.__lqTest.element('#tab-bar');
      const tabs = Array.from(list.querySelectorAll<HTMLElement>('[role="tab"]'));
      const children = Array.from(list.children);
      const activeEl = window.__lqTest.element('.tab-item.is-active');
      const panel = window.__lqTest.element('#editor-pane');
      const closes = Array.from(document.querySelectorAll<HTMLElement>('.tab-close'));
      const newBtn = document.querySelector<HTMLElement>('.tab-new');
      const interactiveSelector = 'button, a, input, select, textarea, [tabindex], [role="button"], [role="tab"], [role="link"]';
      const allIds = [...tabs.map(t => t.id), ...closes.map(c => c.id)];
      return {
        listRole: list.getAttribute('role'),
        childTags: children.map(c => c.tagName),
        childRoles: children.map(c => c.getAttribute('role')),
        tabs: tabs.map(t => ({
          tag: t.tagName,
          role: t.getAttribute('role'),
          id: t.id,
          tabId: t.dataset.tabId,
          selected: t.getAttribute('aria-selected'),
          tabIndex: t.tabIndex,
          controls: t.getAttribute('aria-controls'),
          label: t.getAttribute('aria-label'),
          nestedInteractive: Array.from(t.querySelectorAll(interactiveSelector)).length,
          nestedButtons: Array.from(t.querySelectorAll('button, a, input, select, textarea')).length,
          descendantRoles: Array.from(t.querySelectorAll('[role]')).map(el => el.getAttribute('role')),
        })),
        listOwnedInteractive: Array.from(list.querySelectorAll(interactiveSelector)).map(el => ({ tag: el.tagName, role: el.getAttribute('role') })),
        closes: closes.map(c => ({
          tag: c.tagName,
          id: c.id,
          tabId: c.dataset.tabId,
          label: c.getAttribute('aria-label'),
          inTablist: Boolean(c.closest('[role="tablist"]')),
          inTab: Boolean(c.closest('[role="tab"]')),
          resolved: document.getElementById(c.id) === c,
        })),
        newBtn: newBtn ? { tag: newBtn.tagName, cls: newBtn.className, action: newBtn.dataset.tabAction, label: newBtn.getAttribute('aria-label'), inTablist: Boolean(newBtn.closest('[role="tablist"]')), inTab: Boolean(newBtn.closest('[role="tab"]')), resolved: document.getElementById('tab-bar') !== newBtn } : null,
        panel: { id: panel.id, role: panel.getAttribute('role'), labelledby: panel.getAttribute('aria-labelledby'), labelResolvesToActive: document.getElementById(panel.getAttribute('aria-labelledby') || '') === activeEl },
        activeId: activeEl.id,
        allIds,
        uniqueIds: new Set(allIds).size === allIds.length,
        duplicateDomIds: allIds.filter(id => document.querySelectorAll(`[id="${id}"]`).length !== 1),
      };
    });
    eq(aria.listRole, 'tablist', `${themeId}: #tab-bar is role=tablist`);
    eq(aria.tabs.length, 2, `${themeId}: tablist exposes two tabs`);
    check(aria.childTags.every(tag => tag === 'BUTTON') && aria.childRoles.every(role => role === 'tab'), `${themeId}: every DOM child of tablist is a role=tab button`, JSON.stringify({ tags: aria.childTags, roles: aria.childRoles }));
    check(aria.listOwnedInteractive.length === aria.tabs.length && aria.listOwnedInteractive.every(el => el.tag === 'BUTTON' && el.role === 'tab'), `${themeId}: tablist contains no other interactive control`, JSON.stringify(aria.listOwnedInteractive));
    check(aria.tabs.every(tab => tab.tag === 'BUTTON' && tab.role === 'tab' && tab.controls === 'editor-pane' && tab.label && tab.id === `tab-${tab.tabId}`), `${themeId}: each tab is a labelled button role=tab with stable id and aria-controls`, JSON.stringify(aria.tabs));
    check(aria.tabs.every(tab => tab.nestedInteractive === 0 && tab.nestedButtons === 0 && tab.descendantRoles.length === 0), `${themeId}: no tab contains a nested interactive control or ARIA role`, JSON.stringify(aria.tabs.map(t => ({ nested: t.nestedInteractive, roles: t.descendantRoles }))));
    const tabStops = aria.tabs.filter(tab => tab.tabIndex === 0);
    check(tabStops.length === 1 && tabStops[0].selected === 'true' && aria.tabs.every(tab => tab.selected === (tab.tabIndex === 0 ? 'true' : 'false')), `${themeId}: roving tabindex keeps only the selected tab tabbable`, JSON.stringify(aria.tabs.map(t => ({ ti: t.tabIndex, sel: t.selected }))));
    check(aria.closes.length === 2 && aria.closes.every(c => c.tag === 'BUTTON' && c.id === `tab-close-${c.tabId}` && c.label && !c.inTablist && !c.inTab && c.resolved), `${themeId}: close buttons are independent, uniquely identified controls outside tab/tablist`, JSON.stringify(aria.closes));
    check(aria.newBtn && aria.newBtn.tag === 'BUTTON' && aria.newBtn.cls.includes('tab-new') && aria.newBtn.action === 'new' && aria.newBtn.label === '新建标签页' && !aria.newBtn.inTablist && !aria.newBtn.inTab, `${themeId}: + new-tab button stays outside tablist/tab with its hooks`, JSON.stringify(aria.newBtn));
    eq(aria.panel.role, 'tabpanel', `${themeId}: #editor-pane is role=tabpanel`);
    check(aria.panel.labelledby === aria.activeId && aria.panel.labelResolvesToActive, `${themeId}: tabpanel aria-labelledby points at the active tab id`, JSON.stringify(aria.panel));
    check(aria.uniqueIds && aria.duplicateDomIds.length === 0, `${themeId}: tab and close ids are unique in the document`, JSON.stringify({ ids: aria.allIds, duplicates: aria.duplicateDomIds }));
    // Labels follow the active document title/dirty state in syncActiveTabItem.
    const activeLabel = aria.tabs.find(tab => tab.tabIndex === 0)?.label || '';
    const activeClose = aria.closes.find(c => c.tabId === secondTabId);
    check(activeLabel.includes('未保存') === false && activeClose?.label === '关闭 未命名', `${themeId}: synced active tab and close labels stay consistent`, `${activeLabel} / ${activeClose?.label}`);
  }
});
