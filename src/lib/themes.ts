/**
 * Public theme entry point.
 *
 * The framework-free registry/runtime lives in ./theme-store (and is what the
 * native controller imports). This barrel keeps the original `@/lib/themes`
 * API — including the React `useTheme` binding — for existing React consumers
 * such as shadcn's Sonner wrapper. Native entry code must import
 * ./theme-store directly so React stays out of the entry chunk.
 */
export * from './theme-store';
export { useTheme, useThemePreference } from './use-theme';
