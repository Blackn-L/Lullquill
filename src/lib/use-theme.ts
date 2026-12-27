import { useSyncExternalStore } from 'react';
import {
  DEFAULT_THEME_ID,
  getThemeId,
  getThemePreference,
  subscribeTheme,
  THEME_BY_ID,
  type ThemeDefinition,
  type ThemeId,
  type ThemePreference,
} from './theme-store';

/**
 * React binding shared by the theme menu and the Sonner toaster.
 *
 * Kept out of ./theme-store so the native TypeScript controller and its entry
 * chunk never pull React in; only lazily loaded React islands import this.
 * The snapshot is the serialisable theme id, so server-side snapshots and
 * hydration stay stable while the subscription takes over on the client.
 */
export function useTheme(): ThemeDefinition {
  const id: ThemeId = useSyncExternalStore<ThemeId>(
    subscribeTheme,
    getThemeId,
    () => DEFAULT_THEME_ID,
  );
  return THEME_BY_ID[id];
}

export function useThemePreference(): ThemePreference {
  return useSyncExternalStore(subscribeTheme, getThemePreference, () => DEFAULT_THEME_ID);
}
