/**
 * Desktop chrome platform detection and native shortcut labels.
 *
 * Lullquill ships the same web UI to three desktop shells. Detection is kept
 * pure so it can be exercised without mutating a real browser navigator; the
 * module-level PLATFORM is evaluated once when the frontend boots.
 */

export type DesktopPlatform = 'windows' | 'macos' | 'linux';

export interface NavigatorLike {
  readonly platform?: string | null;
  readonly userAgent?: string | null;
  readonly userAgentData?: { readonly platform?: string | null } | null;
}

function defaultNavigator(): NavigatorLike | null {
  return typeof navigator === 'undefined' ? null : navigator;
}

/** Classify a platform or user-agent string. Unknown values return null. */
function classify(value: string | null | undefined): DesktopPlatform | null {
  const text = value?.trim();
  if (!text) {
    return null;
  }
  // iOS/iPadOS report Macintosh-like identifiers; both belong to the Apple
  // chrome family (⌘/⇧/⌥ labels and Mac-style conventions).
  if (/mac|iphone|ipad|ipod|ios/i.test(text)) {
    return 'macos';
  }
  if (/linux|x11/i.test(text)) {
    return 'linux';
  }
  if (/win/i.test(text)) {
    return 'windows';
  }
  return null;
}

/**
 * Detect the desktop chrome from a navigator-like object.
 *
 * `navigator.platform` wins when it identifies a known desktop so browsers
 * that expose a fixed user agent still get the right chrome. User-Agent
 * Client Hints and the UA string are fallbacks for environments that omit or
 * obscure platform. Anything unrecognised deliberately falls back to the
 * original Windows shell, keeping the existing browser preview unchanged.
 */
export function detectPlatform(navLike: NavigatorLike | null | undefined = defaultNavigator()): DesktopPlatform {
  if (!navLike) {
    return 'windows';
  }

  const fromPlatform = classify(navLike.platform);
  if (fromPlatform) {
    return fromPlatform;
  }

  const fromClientHint = classify(navLike.userAgentData?.platform);
  if (fromClientHint) {
    return fromClientHint;
  }

  return classify(navLike.userAgent) ?? 'windows';
}

/** Platform of the frontend currently running. */
export const PLATFORM: DesktopPlatform = detectPlatform();

type MacModifier = 'control' | 'alt' | 'shift' | 'command';

/**
 * Format a shortcut from the raw, canonical menu data for display.
 *
 * Windows and Linux keep every string byte-for-byte unchanged (existing
 * tests and users expect Ctrl labels). macOS uses Apple's native glyphs in
 * the conventional modifier order and maps the redo accelerator to ⇧⌘Z.
 * Non-keyboard labels such as `---` or `Tab / Shift+Tab` pass through.
 */
export function formatShortcut(keys: string, platform: DesktopPlatform = PLATFORM): string {
  if (platform !== 'macos') {
    return keys;
  }

  const parts = keys.split('+');
  if (parts.length < 2) {
    return keys;
  }

  const modifiers = new Set<MacModifier>();
  let key = '';
  for (let index = 0; index < parts.length; index += 1) {
    const token = parts[index];
    if (index === parts.length - 1) {
      key = token;
      break;
    }
    switch (token.toLowerCase()) {
      case 'ctrl':
      case 'control':
        modifiers.add('control');
        break;
      case 'cmd':
      case 'command':
      case 'meta':
        modifiers.add('command');
        break;
      case 'alt':
      case 'option':
        modifiers.add('alt');
        break;
      case 'shift':
        modifiers.add('shift');
        break;
      default:
        // Not a modifier+key accelerator (for example a prose label that
        // happens to contain a plus); leave it untouched.
        return keys;
    }
  }

  if (!key) {
    return keys;
  }
  // Standalone Tab / Shift+Tab are documentation, not an accelerator chord.
  if (!modifiers.has('control') && !modifiers.has('command') && !modifiers.has('alt')) {
    return keys;
  }

  if (modifiers.has('control')) {
    // macOS reserves the Command variants for app switching, hiding and signing out.
    const name = key.toLowerCase();
    const shifted = modifiers.has('shift');
    const reserved = name === 'tab' || (name === 'h' && !shifted) || (name === 'q' && shifted);
    if (!reserved || modifiers.has('alt') || modifiers.has('command')) {
      modifiers.delete('control');
      modifiers.add('command');
    }
  }

  let displayKey = key;
  if (modifiers.has('command') && !modifiers.has('alt') && !modifiers.has('shift') && key.toUpperCase() === 'Y') {
    // Windows/Linux use Ctrl+Y for Redo; macOS uses Shift+Command+Z.
    modifiers.add('shift');
    displayKey = 'Z';
  }

  let symbols = modifiers.has('control') ? '⌃' : '';
  if (modifiers.has('alt')) {
    symbols += '⌥';
  }
  if (modifiers.has('shift')) {
    symbols += '⇧';
  }
  if (modifiers.has('command')) {
    symbols += '⌘';
  }

  // Letters, digits and punctuation hug the modifier glyphs (⌘N, ⇧⌘[).
  // Named or non-Latin keys keep a plus for legibility (⌘+Enter, ⌘+单击).
  const attaches = displayKey.length === 1;
  return `${symbols}${attaches ? '' : '+'}${displayKey}`;
}
