import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { setTheme, THEME_BY_ID, THEME_IDS, THEMES } from '../src/lib/theme-store';
import { useTheme } from '../src/lib/use-theme';
import * as themesBarrel from '../src/lib/themes';

// React 19 only emits its act() warning unless this flag is present; tests run
// in happy-dom like the rest of the suite.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('useTheme React binding (lazy island hook)', () => {
  it('stays available through the @/lib/themes barrel used by shadcn Sonner', () => {
    expect(themesBarrel.useTheme).toBe(useTheme);
    expect(themesBarrel.THEMES).toBe(THEMES);
    expect(themesBarrel.setTheme).toBe(setTheme);
    expect(themesBarrel.THEME_IDS).toEqual(['github-light', 'github-dark', 'paper']);
  });

  it('subscribes a mounted React island to theme changes and stops on unmount', async () => {
    setTheme('github-light', null);
    const container = document.createElement('div');
    document.body.append(container);
    const observed: string[] = [];
    function Probe() {
      const theme = useTheme();
      observed.push(theme.id);
      return createElement('span', { 'data-probe-theme': theme.id }, `${theme.label}|${theme.colorScheme}`);
    }

    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(createElement(Probe));
      });
      expect(container.textContent).toBe('GitHub 浅色|light');
      expect(container.firstElementChild?.getAttribute('data-probe-theme')).toBe('github-light');

      await act(async () => {
        setTheme('github-dark', null);
      });
      expect(container.textContent).toBe('GitHub 深色|dark');
      expect(container.firstElementChild?.getAttribute('data-probe-theme')).toBe('github-dark');
      expect(document.documentElement.dataset.theme).toBe('github-dark');

      await act(async () => {
        setTheme('paper', null);
      });
      expect(container.textContent).toBe('暖纸|light');
      expect(container.firstElementChild?.getAttribute('data-probe-theme')).toBe('paper');

      const rendersAfterPaper = observed.length;
      await act(async () => {
        setTheme('paper', null);
      });
      // Same-id writes notify nobody, so the island does not re-render.
      expect(observed.length).toBe(rendersAfterPaper);
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
      setTheme('github-light', null);
    }

    const rendersAfterUnmount = observed.length;
    setTheme('github-dark', null);
    expect(observed.length).toBe(rendersAfterUnmount);
    setTheme('github-light', null);
  });

  it('renders every registered theme definition', async () => {
    expect(THEME_IDS).toHaveLength(3);
    for (const id of THEME_IDS) {
      setTheme(id, null);
      const container = document.createElement('div');
      const root = createRoot(container);
      function Probe() {
        const theme = useTheme();
        return createElement('span', null, theme.label);
      }
      await act(async () => {
        root.render(createElement(Probe));
      });
      expect(container.textContent).toBe(THEME_BY_ID[id].label);
      await act(async () => {
        root.unmount();
      });
    }
    setTheme('github-light', null);
  });
});
