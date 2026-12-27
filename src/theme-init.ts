/*
 * Lullquill first-paint theme bootstrap (TypeScript source).
 *
 * vite.config.ts compiles this file to the classic `/theme-init.js` script that
 * index.html loads synchronously from <head> before the application bundle and
 * styles are evaluated. It stays same-origin plain JavaScript at runtime so the
 * strict `script-src 'self'` CSP remains intact (no inline script, no eval).
 *
 * Keep the theme table in sync with src/lib/theme-store.ts.
 */
interface ThemeBootstrap {
  dark: boolean;
  scheme: 'light' | 'dark';
  color: string;
}

(() => {
  const themes: Record<string, ThemeBootstrap> = {
    'github-light': { dark: false, scheme: 'light', color: '#ffffff' },
    'github-dark': { dark: true, scheme: 'dark', color: '#0d1117' },
    paper: { dark: false, scheme: 'light', color: '#faf6ec' },
  };

  let id = 'github-light';
  try {
    const stored = window.localStorage.getItem('lullquill.theme');
    if (stored === 'system') {
      id = window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'github-dark' : 'github-light';
    } else if (typeof stored === 'string' && Object.prototype.hasOwnProperty.call(themes, stored)) {
      id = stored;
    }
  } catch {
    // Storage can throw in private modes or locked-down WebViews: keep the
    // static github-light defaults already present in the HTML.
  }

  const theme = themes[id];
  const root = document.documentElement;
  root.setAttribute('data-theme', id);
  if (theme.dark) {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
  root.style.colorScheme = theme.scheme;

  const head = document.head;
  if (!head) {
    return;
  }
  const schemeMeta = head.querySelector('meta[name="color-scheme"]');
  if (schemeMeta) {
    schemeMeta.setAttribute('content', theme.scheme);
  }
  const themeMeta = head.querySelector('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.setAttribute('content', theme.color);
  }
})();
