// Browser-side globals used inside Playwright page.evaluate callbacks.
// The callbacks are serialized into Edge and address the real app DOM and its
// dev bridge dynamically, so Element/Window are intentionally open here.
export {};

declare global {
  interface Window {
    [key: string]: any;
  }

  interface Element {
    [key: string]: any;
  }

  interface EventTarget {
    [key: string]: any;
  }
}
