import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { ReactNode } from 'react';

/**
 * React DOM adapter for ModalHost. Kept in its own lazily imported module so
 * React/ReactDOM never enter the native controller's entry chunk. Only the
 * facade in ./modal (and the tests' explicit preload) import this file.
 */
export type ModalRenderer = (node: ReactNode | null) => void;

export function createReactModalRenderer(container: HTMLElement): ModalRenderer {
  const root = createRoot(container);
  return node => {
    flushSync(() => {
      root.render(node);
    });
  };
}
