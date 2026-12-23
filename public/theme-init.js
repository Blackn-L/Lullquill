/*
 * Lullquill first-paint theme bootstrap.
 *
 * This tiny classic script is loaded synchronously from <head> before the
 * application bundle and styles are evaluated. It mirrors the registry in
 * src/lib/themes.ts and is served from our own origin so the strict
 * `script-src 'self'` CSP stays intact (no inline script, no eval).
 */
(function () {
  var themes = {
    'github-light': { dark: false, scheme: 'light', color: '#ffffff' },
    'github-dark': { dark: true, scheme: 'dark', color: '#0d1117' },
    paper: { dark: false, scheme: 'light', color: '#faf6ec' }
  };

  var id = 'github-light';
  try {
    var stored = window.localStorage.getItem('lullquill.theme');
    if (typeof stored === 'string' && Object.prototype.hasOwnProperty.call(themes, stored)) {
      id = stored;
    }
  } catch (error) {
    // Storage can throw in private modes or locked-down WebViews: keep the
    // static github-light defaults already present in the HTML.
  }

  var theme = themes[id];
  var root = document.documentElement;
  root.setAttribute('data-theme', id);
  if (theme.dark) {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
  root.style.colorScheme = theme.scheme;

  var head = document.head;
  if (!head) {
    return;
  }
  var schemeMeta = head.querySelector('meta[name="color-scheme"]');
  if (schemeMeta) {
    schemeMeta.setAttribute('content', theme.scheme);
  }
  var themeMeta = head.querySelector('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.setAttribute('content', theme.color);
  }
})();
