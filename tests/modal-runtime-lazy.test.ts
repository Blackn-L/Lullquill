import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ModalApi } from '../src/ui/modal';

afterEach(() => {
  vi.doUnmock('../src/ui/modal-runtime');
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('ModalHost lazy React runtime fallback', () => {
  it('queues present() until the runtime chunk arrives, then renders and dismisses cleanly', async () => {
    vi.resetModules();
    const { ModalHost } = await import('../src/ui/modal');
    const container = document.createElement('div');
    document.body.append(container);
    const host = new ModalHost(container);
    let dismissed = 0;
    try {
      // No explicit preload: mirrors opening the image manager before the
      // dialog bundle has ever been requested.
      host.present(() => createElement('div', { id: 'late-dialog' }, 'late dialog body'), {
        onDismiss: () => {
          dismissed += 1;
          host.close();
        },
      });
      expect(host.isOpen).toBe(true);
      await vi.waitFor(() => {
        expect(container.textContent).toContain('late dialog body');
      });
      expect(host.isOpen).toBe(true);

      host.dismiss();
      expect(dismissed).toBe(1);
      expect(host.isOpen).toBe(false);
      await vi.waitFor(() => {
        expect(container.textContent).toBe('');
      });
    } finally {
      host.close(false);
      container.remove();
    }
  });

  it('can cancel a dialog before its runtime resolves without rendering stale content', async () => {
    vi.resetModules();
    const { ModalHost } = await import('../src/ui/modal');
    const container = document.createElement('div');
    document.body.append(container);
    const host = new ModalHost(container);
    try {
      host.present(() => createElement('div', null, 'should never show'));
      expect(host.isOpen).toBe(true);
      host.close(false);
      expect(host.isOpen).toBe(false);
      await new Promise(resolve => setTimeout(resolve, 250));
      expect(container.textContent).toBe('');
      expect(host.isOpen).toBe(false);
    } finally {
      host.close(false);
      container.remove();
    }
  });

  it('reports a rejected runtime import through onRuntimeError, settles, and retries after the failure is evicted', async () => {
    vi.resetModules();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.doMock('../src/ui/modal-runtime', () => {
      throw new Error('runtime chunk unavailable');
    });
    const { ModalHost } = await import('../src/ui/modal');
    const container = document.createElement('div');
    document.body.append(container);
    const host = new ModalHost(container);
    const errors: unknown[] = [];
    let dismissed = 0;
    try {
      host.present(() => createElement('div', { id: 'never-rendered' }, 'never'), {
        onRuntimeError: error => errors.push(error),
        onDismiss: () => {
          dismissed += 1;
          host.close();
        },
      });
      expect(host.isOpen).toBe(true);

      await vi.waitFor(() => {
        expect(errors).toHaveLength(1);
      });
      expect(errors[0]).toBeInstanceOf(Error);
      // Vitest wraps a throwing mock factory in its own Error; what matters is
      // that the real rejection reaches onRuntimeError with a usable message.
      expect((errors[0] as Error).message.length).toBeGreaterThan(0);
      await vi.waitFor(() => {
        expect(dismissed).toBe(1);
      });
      expect(host.isOpen).toBe(false);
      expect(container.textContent).toBe('');
      expect(consoleError.mock.calls.some(args => String(args[0]).includes('Unable to load modal runtime'))).toBe(true);

      // The rejected import promise was evicted: the next present retries the
      // real import on the same host and renders once it arrives.
      vi.doUnmock('../src/ui/modal-runtime');
      let retryReports = 0;
      host.present(() => createElement('div', { id: 'recovered' }, 'recovered dialog body'), {
        onRuntimeError: () => {
          retryReports += 1;
        },
      });
      await vi.waitFor(() => {
        expect(container.textContent).toContain('recovered dialog body');
      });
      expect(retryReports).toBe(0);
      expect(host.isOpen).toBe(true);
      expect(dismissed).toBe(1);
    } finally {
      host.close(false);
      container.remove();
    }
  });

  it('reports a mount failure through onRuntimeError and retries attaching on the next present', async () => {
    vi.resetModules();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let attempts = 0;
    vi.doMock('../src/ui/modal-runtime', async () => {
      const actual = await vi.importActual<typeof import('../src/ui/modal-runtime')>('../src/ui/modal-runtime');
      return {
        createReactModalRenderer: (container: HTMLElement) => {
          attempts += 1;
          if (attempts === 1) {
            throw new Error('modal root mount failed');
          }
          return actual.createReactModalRenderer(container);
        },
      };
    });
    const { ModalHost } = await import('../src/ui/modal');
    const container = document.createElement('div');
    document.body.append(container);
    const host = new ModalHost(container);
    const errors: unknown[] = [];
    let dismissed = 0;
    try {
      host.present(() => createElement('div', null, 'after mount retry'), {
        onRuntimeError: error => errors.push(error),
        onDismiss: () => {
          dismissed += 1;
          host.close();
        },
      });
      await vi.waitFor(() => {
        expect(errors).toHaveLength(1);
      });
      expect((errors[0] as Error).message).toBe('modal root mount failed');
      expect(dismissed).toBe(1);
      expect(host.isOpen).toBe(false);
      expect(container.textContent).toBe('');

      host.present(() => createElement('div', null, 'mounted on second attempt'), {
        onRuntimeError: error => errors.push(error),
      });
      await vi.waitFor(() => {
        expect(container.textContent).toContain('mounted on second attempt');
      });
      expect(attempts).toBe(2);
      expect(errors).toHaveLength(1);
      expect(host.isOpen).toBe(true);
    } finally {
      host.close(false);
      container.remove();
    }
  });

  it('still settles when onRuntimeError itself throws', async () => {
    vi.resetModules();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.doMock('../src/ui/modal-runtime', () => {
      throw new Error('load failed');
    });
    const { ModalHost } = await import('../src/ui/modal');
    const container = document.createElement('div');
    document.body.append(container);
    const host = new ModalHost(container);
    let dismissed = 0;
    try {
      host.present(() => createElement('div', null, 'never'), {
        onRuntimeError: () => {
          throw new Error('feedback callback exploded');
        },
        onDismiss: () => {
          dismissed += 1;
          host.close();
        },
      });
      await vi.waitFor(() => {
        expect(dismissed).toBe(1);
      });
      expect(host.isOpen).toBe(false);
      expect(container.textContent).toBe('');
      // Both the runtime failure and the throwing callback were logged, and
      // the failure was contained rather than becoming an unhandled rejection.
      expect(consoleError.mock.calls.some(args => String(args[0]).includes('Modal runtime error handler failed'))).toBe(true);
    } finally {
      host.close(false);
      container.remove();
    }
  });

  it('openImageManager reports runtime failure through options.onToast and resolves without a ghost dialog', async () => {
    vi.resetModules();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.doMock('../src/ui/modal-runtime', () => {
      throw new Error('runtime chunk 404');
    });
    const { ModalHost } = await import('../src/ui/modal');
    const { openImageManager } = await import('../src/ui/image-manager');
    const container = document.createElement('div');
    document.body.append(container);
    const host = new ModalHost(container);
    const toasts: Array<{ message: string; kind: string }> = [];
    let settled = 0;
    try {
      const closed = openImageManager(host, {
        documentPath: null,
        getMarkdown: () => '',
        mode: 'wysiwyg',
        editor: null,
        onToast: (message, kind) => toasts.push({ message, kind }),
      }).then(() => {
        settled += 1;
      });
      expect(host.isOpen).toBe(true);
      await closed;
      expect(settled).toBe(1);
      expect(host.isOpen).toBe(false);
      expect(toasts).toHaveLength(1);
      expect(toasts[0].kind).toBe('error');
      expect(toasts[0].message.startsWith('无法打开图片资源：')).toBe(true);
      expect(toasts[0].message.length).toBeGreaterThan('无法打开图片资源：'.length);
      expect(container.textContent).toBe('');
    } finally {
      host.close(false);
      container.remove();
    }
  });
});

describe('ModalHost focus restoration on cancellation', () => {
  function buttons(): { opener: HTMLButtonElement; later: HTMLButtonElement } {
    const opener = document.createElement('button');
    opener.textContent = 'opener';
    const later = document.createElement('button');
    later.textContent = 'later';
    document.body.append(opener, later);
    return { opener, later };
  }

  it('cancel(false) suppresses focus restore even when onDismiss closes with the default restoreFocus', async () => {
    vi.resetModules();
    const { ModalHost, preloadModalRuntime } = await import('../src/ui/modal');
    await preloadModalRuntime();
    const container = document.createElement('div');
    document.body.append(container);
    const host = new ModalHost(container);
    const { opener, later } = buttons();
    let dismissed = 0;
    try {
      opener.focus();
      expect(document.activeElement).toBe(opener);
      host.present(() => createElement('div', { id: 'focus-dialog' }, 'dialog'), {
        onDismiss: () => {
          dismissed += 1;
          // Dialog finish helpers call host.close() with the default restore.
          host.close();
        },
      });
      expect(host.isOpen).toBe(true);
      later.focus();
      expect(document.activeElement).toBe(later);

      host.cancel(false);
      expect(dismissed).toBe(1);
      expect(host.isOpen).toBe(false);
      expect(container.textContent).toBe('');
      // Forced cancellation must not steal focus back from the later target.
      expect(document.activeElement).toBe(later);

      // Idempotent after settlement.
      host.cancel(false);
      host.close();
      expect(dismissed).toBe(1);
    } finally {
      host.close(false);
      opener.remove();
      later.remove();
      container.remove();
    }
  });

  it('dismiss()/cancel(true) and normal programmatic finish still restore focus to the opener', async () => {
    vi.resetModules();
    const { ModalHost, preloadModalRuntime } = await import('../src/ui/modal');
    await preloadModalRuntime();
    const container = document.createElement('div');
    document.body.append(container);
    const host = new ModalHost(container);
    const { opener, later } = buttons();
    try {
      // Dismissal path: cancel(true) → onDismiss finish → host.close() default.
      opener.focus();
      let dismissed = 0;
      host.present(() => createElement('div', null, 'dismissable dialog'), {
        onDismiss: () => {
          dismissed += 1;
          host.close();
        },
      });
      later.focus();
      expect(document.activeElement).toBe(later);
      host.dismiss();
      expect(dismissed).toBe(1);
      expect(host.isOpen).toBe(false);
      expect(document.activeElement).toBe(opener);

      // Normal programmatic finish: ModalApi.close() defaults to restoring.
      opener.focus();
      let dialogApi: ModalApi | null = null;
      host.present(api => {
        dialogApi = api;
        return createElement('div', null, 'programmatic dialog');
      });
      later.focus();
      expect(document.activeElement).toBe(later);
      dialogApi!.close();
      expect(host.isOpen).toBe(false);
      expect(document.activeElement).toBe(opener);
      expect(dismissed).toBe(1);
    } finally {
      host.close(false);
      opener.remove();
      later.remove();
      container.remove();
    }
  });
});
