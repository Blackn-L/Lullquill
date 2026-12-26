import { describe, expect, it } from 'vitest';
import { detectPlatform, formatShortcut, type NavigatorLike } from '../src/lib/platform';
import { MENUS, SHORTCUT_GROUPS } from '../src/ui/menus';

describe('detectPlatform', () => {
  it('keeps Windows navigators on the custom Windows chrome', () => {
    expect(
      detectPlatform({
        platform: 'Win32',
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/141.0',
      }),
    ).toBe('windows');
    expect(detectPlatform({ platform: 'Win64' })).toBe('windows');
    expect(detectPlatform({ platform: 'Windows', userAgentData: { platform: 'Windows' } })).toBe('windows');
  });

  it('recognises macOS desktop identifiers and Apple user agents', () => {
    for (const platform of ['MacIntel', 'MacArm64', 'Macintosh', 'macOS', 'MacPPC']) {
      expect(detectPlatform({ platform }), platform).toBe('macos');
    }
    expect(
      detectPlatform({
        platform: 'MacIntel',
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
      }),
    ).toBe('macos');
    // iPadOS can expose a Mac platform string; UA-only Mac and iOS signals work too.
    expect(detectPlatform({ platform: '', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)' })).toBe('macos');
    expect(
      detectPlatform({
        platform: 'iPhone',
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15',
      }),
    ).toBe('macos');
    expect(detectPlatform({ userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X)' })).toBe('macos');
    expect(detectPlatform({ platform: '', userAgentData: { platform: 'macOS' } })).toBe('macos');
  });

  it('recognises Linux X11 and Linux desktop identifiers', () => {
    expect(
      detectPlatform({
        platform: 'Linux x86_64',
        userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36',
      }),
    ).toBe('linux');
    expect(detectPlatform({ platform: 'Linux aarch64' })).toBe('linux');
    expect(detectPlatform({ platform: 'Linux armv7l' })).toBe('linux');
    expect(detectPlatform({ platform: '', userAgent: 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:128.0)' })).toBe('linux');
    expect(detectPlatform({ userAgent: 'Mozilla/5.0 (X11; FreeBSD amd64)' })).toBe('linux');
    expect(detectPlatform({ userAgentData: { platform: 'Linux' } })).toBe('linux');
  });

  it('lets a known navigator.platform win over a mismatched UA (browser preview overrides)', () => {
    const windowsUa = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/141.0';
    expect(detectPlatform({ platform: 'MacIntel', userAgent: windowsUa })).toBe('macos');
    expect(detectPlatform({ platform: 'Linux x86_64', userAgent: windowsUa })).toBe('linux');
    expect(detectPlatform({ platform: 'MacIntel', userAgent: windowsUa, userAgentData: { platform: 'Windows' } })).toBe('macos');
    expect(detectPlatform({ platform: 'Linux x86_64', userAgent: windowsUa, userAgentData: { platform: 'Windows' } })).toBe('linux');
  });

  it('defaults Win32, missing and unknown navigators to Windows', () => {
    const unknowns: Array<NavigatorLike | null> = [
      null,
      {},
      { platform: '', userAgent: '' },
      { platform: 'Unknown', userAgent: 'SomeEmbeddedBrowser/1.0' },
      { userAgentData: { platform: 'Chrome OS' } },
      { platform: 'SunOS', userAgent: 'SomeEmbeddedBrowser/1.0' },
    ];
    for (const nav of unknowns) {
      expect(detectPlatform(nav), JSON.stringify(nav)).toBe('windows');
    }
    expect(detectPlatform()).toBe(detectPlatform(typeof navigator === 'undefined' ? null : navigator));
    expect(detectPlatform({ platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0)' })).toBe('windows');
  });
});

describe('formatShortcut', () => {
  const rawShortcuts = Array.from(
    new Set([
      ...MENUS.flatMap(menu => menu.items.flatMap(item => (item.shortcut ? [item.shortcut] : []))),
      ...SHORTCUT_GROUPS.flatMap(group => group.items.map(item => item.keys)),
    ]),
  );

  it('returns every raw shortcut byte-for-byte unchanged on Windows and Linux', () => {
    for (const raw of rawShortcuts) {
      expect(formatShortcut(raw, 'windows'), `windows: ${raw}`).toBe(raw);
      expect(formatShortcut(raw, 'linux'), `linux: ${raw}`).toBe(raw);
    }
    expect(rawShortcuts).toContain('Ctrl+Shift+[');
    expect(rawShortcuts).toContain('Ctrl+单击');
    expect(rawShortcuts).toContain('Tab / Shift+Tab');
  });

  it.each([
    ['Ctrl+N', '⌘N'],
    ['Ctrl+Tab', '⌃+Tab'],
    ['Ctrl+Shift+Tab', '⌃⇧+Tab'],
    ['Ctrl+H', '⌃H'],
    ['Ctrl+Shift+Q', '⌃⇧Q'],
    ['Shift+Control+Q', '⌃⇧Q'],
    ['Ctrl+Q', '⌘Q'],
    ['Ctrl+Shift+H', '⇧⌘H'],
    ['Ctrl+Alt+Tab', '⌥⌘+Tab'],
    ['Cmd+Tab', '⌘+Tab'],
    ['Meta+Shift+Tab', '⇧⌘+Tab'],
    ['Command+H', '⌘H'],
    ['Cmd+Shift+Q', '⇧⌘Q'],
    ['Ctrl+Shift+S', '⇧⌘S'],
    ['Ctrl+Shift+[', '⇧⌘['],
    ['Ctrl+/', '⌘/'],
    ['Alt+Shift+5', '⌥⇧5'],
    ['Ctrl+Enter', '⌘+Enter'],
    ['Ctrl+单击', '⌘+单击'],
    ['Ctrl+Y', '⇧⌘Z'],
    ['Ctrl+Shift+Z', '⇧⌘Z'],
    ['Ctrl+Z', '⌘Z'],
    ['Ctrl+0', '⌘0'],
    ['Ctrl+Shift+X', '⇧⌘X'],
    ['Tab / Shift+Tab', 'Tab / Shift+Tab'],
    ['Shift+Tab', 'Shift+Tab'],
    ['Tab', 'Tab'],
    ['---', '---'],
  ])('formats %s as %s on macOS', (raw, expected) => {
    expect(formatShortcut(raw, 'macos')).toBe(expected);
  });

  it('leaves non-accelerator labels untouched on macOS', () => {
    expect(formatShortcut('单击', 'macos')).toBe('单击');
    expect(formatShortcut('Ctrl+', 'macos')).toBe('Ctrl+');
    expect(formatShortcut('Hyper+N', 'macos')).toBe('Hyper+N');
  });
});
