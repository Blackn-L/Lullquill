import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ModalHost, preloadModalRuntime } from '../src/ui/modal';
import { openPdfDialog } from '../src/ui/pdf-dialog';

const platform = vi.hoisted(() => ({ PLATFORM: 'macos' }));
vi.mock('../src/lib/platform', () => platform);

const container = document.createElement('div');
const trigger = document.createElement('button');
let host: ModalHost;

beforeAll(async () => {
  await preloadModalRuntime();
  document.body.append(trigger, container);
  host = new ModalHost(container);
});

afterEach(() => {
  host.cancel(false);
  platform.PLATFORM = 'macos';
});
afterAll(() => {
  container.remove();
  trigger.remove();
});

function control(selector: string) {
  const element = document.querySelector<HTMLElement>(`[role="dialog"] ${selector}`);
  if (!element) throw new Error(`Missing PDF dialog control: ${selector}`);
  return element;
}

describe('PDF settings dialog', () => {
  it('previews the latest layout, ignores stale pages and releases the document on cancel', async () => {
    const preview = (name: string) => ({
      width: 800, height: 1100, pageCount: 2,
      async render(page: number) {
        const sheet = document.createElement('div');
        sheet.textContent = name + page;
        return sheet;
      },
      dispose: vi.fn(),
    });
    const older = preview('旧稿');
    const current = preview('新稿');
    let finish!: (value: typeof older) => void;
    const load = vi.fn().mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(current);
    const result = openPdfDialog(host, false, false, load);
    const submit = control('button[type="submit"]') as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
    control('input[value="A5"]').click();
    await vi.waitFor(() => expect(control('.pdf-sheet').textContent).toBe('新稿1'));
    expect(load.mock.calls[1][0].paper).toBe('A5');
    finish(older);
    await vi.waitFor(() => expect(older.dispose).toHaveBeenCalledOnce());
    control('[aria-label="下一页"]').click();
    await vi.waitFor(() => expect(control('.pdf-sheet').textContent).toBe('新稿2'));
    expect(submit.disabled).toBe(false);
    control('[data-action="cancel"]').click();
    await expect(result).resolves.toBeNull();
    expect(current.dispose).toHaveBeenCalledOnce();
  });

  it('offers a retry after a failed preview without losing settings', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('生成失败')).mockResolvedValueOnce({
      width: 800, height: 1100, pageCount: 1,
      render: async () => document.createElement('canvas'), dispose: vi.fn(),
    });
    const result = openPdfDialog(host, false, true, load);
    control('input[value="Letter"]').click();
    await vi.waitFor(() => expect(control('[role="alert"]').textContent).toContain('生成失败'));
    control('[data-action="retry"]').click();
    await vi.waitFor(() => expect(control('.pdf-sheet canvas')).toBeTruthy());
    control('button[type="submit"]').click();
    await expect(result).resolves.toMatchObject({ paper: 'Letter', toc: true });
  });

  it.each([
    ['macos', false, '系统页眉和页码'],
    ['macos', true, '显示页码'],
    ['windows', false, '显示页码'],
    ['linux', false, '显示页码'],
  ] as const)('labels page numbers on %s (browser preview: %s)', async (os, preview, label) => {
    platform.PLATFORM = os;
    const result = openPdfDialog(host, preview);
    const checkbox = control('input[name="pageNumbers"]');
    expect(checkbox.closest('label')?.textContent).toBe(label);
    const hint = document.getElementById('pdf-header-hint');
    if (os === 'macos' && !preview) {
      expect(checkbox.getAttribute('aria-describedby')).toBe(hint?.id);
      expect(hint?.textContent).toContain('Lullquill');
      expect(hint?.textContent).toContain('系统时间');
    } else {
      expect(hint).toBeNull();
      expect(checkbox.hasAttribute('aria-describedby')).toBe(false);
    }
    host.cancel();
    await expect(result).resolves.toBeNull();
  });

  it('focuses the first paper choice and submits the desktop defaults', async () => {
    trigger.focus();
    const result = openPdfDialog(host, false);
    expect(document.activeElement).toBe(control('input[value="A4"]'));
    const submit = control('button[type="submit"]');
    expect(submit.textContent).toBe('导出 PDF');
    submit.click();
    await expect(result).resolves.toEqual({
      paper: 'A4',
      landscape: false,
      margin: 'normal',
      theme: 'github-light',
      pageNumbers: true,
      highlight: true,
      images: true,
    });
    expect(host.isOpen).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it('explains browser printing and returns all changed settings', async () => {
    const result = openPdfDialog(host, true);
    expect(control('[data-slot="dialog-description"]').textContent).toContain('另存为 PDF');
    const submit = control('button[type="submit"]');
    expect(submit.textContent).toBe('打开打印对话框');
    for (const value of ['Letter', 'true', 'wide', 'paper']) {
      control(`input[value="${value}"]`).click();
    }
    for (const name of ['pageNumbers', 'highlight', 'images']) {
      control(`input[name="${name}"]`).click();
    }
    submit.click();
    await expect(result).resolves.toEqual({
      paper: 'Letter',
      landscape: true,
      margin: 'wide',
      theme: 'paper',
      pageNumbers: false,
      highlight: false,
      images: false,
    });
  });

  it('discards changes on Escape and restores focus', async () => {
    trigger.focus();
    const result = openPdfDialog(host, false);
    control('input[value="A5"]').click();
    expect(control('input[value="A4"]').tabIndex).toBe(-1);
    expect(control('input[value="A5"]').tabIndex).toBe(0);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await expect(result).resolves.toBeNull();
    expect(document.activeElement).toBe(trigger);

    const reopened = openPdfDialog(host, false);
    expect(control('input[name="paper"]:checked').getAttribute('value')).toBe('A4');
    control('[data-action="cancel"]').click();
    await expect(reopened).resolves.toBeNull();
    expect(host.isOpen).toBe(false);
  });

  it('settles a replaced dialog without closing its replacement', async () => {
    const first = openPdfDialog(host, false);
    const second = openPdfDialog(host, true);
    await expect(first).resolves.toBeNull();
    expect(host.isOpen).toBe(true);
    control('[aria-label="关闭对话框"]').click();
    await expect(second).resolves.toBeNull();
    expect(host.isOpen).toBe(false);
  });
});
