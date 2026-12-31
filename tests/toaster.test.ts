import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('提示条的 hold 优先级', () => {
  let showNotice: ReturnType<typeof vi.fn>;
  let hideNotice: ReturnType<typeof vi.fn>;
  let mountToasterView: ReturnType<typeof vi.fn>;
  let currentToast: HTMLElement | null;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    document.body.innerHTML = '';
    currentToast = null;
    showNotice = vi.fn((_id: string, message: string, kind: string) => {
      if (!currentToast) {
        currentToast = document.createElement('div');
        currentToast.className = 'toast';
        document.body.append(currentToast);
      }
      currentToast.textContent = message;
      currentToast.dataset.kind = kind;
    });
    hideNotice = vi.fn(() => {
      currentToast?.remove();
      currentToast = null;
    });
    mountToasterView = vi.fn();
    vi.doMock('../src/ui/toaster-runtime', () => ({ showNotice, hideNotice, mountToasterView }));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.doUnmock('../src/ui/toaster-runtime');
    vi.resetModules();
    document.body.innerHTML = '';
  });

  async function loadToaster() {
    const container = document.createElement('div');
    document.body.append(container);
    const toaster = await import('../src/ui/toaster');
    toaster.mountToaster(container);
    return toaster;
  }

  const noticeId = 'lullquill-notice';

  it('hold 提示显示期间不被普通提示替换，结束后才显示排队的提示', async () => {
    const toaster = await loadToaster();
    toaster.notify('文档已更新，请重新选择内容后编辑链接', 'info', { hold: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(showNotice).toHaveBeenCalledTimes(1);
    expect(currentToast?.textContent).toBe('文档已更新，请重新选择内容后编辑链接');

    toaster.notify('已保存', 'success');
    expect(showNotice).toHaveBeenCalledTimes(1);
    expect(currentToast?.textContent).toBe('文档已更新，请重新选择内容后编辑链接');

    await vi.advanceTimersByTimeAsync(toaster.NOTICE_DURATION.info - 1);
    expect(showNotice).toHaveBeenCalledTimes(1);
    expect(hideNotice).not.toHaveBeenCalled();
    expect(currentToast?.textContent).toBe('文档已更新，请重新选择内容后编辑链接');

    await vi.advanceTimersByTimeAsync(1);
    expect(hideNotice).toHaveBeenCalledTimes(1);
    expect(showNotice).toHaveBeenCalledTimes(2);
    expect(showNotice).toHaveBeenLastCalledWith(noticeId, '已保存', 'success');
    expect(currentToast?.textContent).toBe('已保存');
    expect(currentToast?.dataset.kind).toBe('success');
  });

  it('hold 期间多条普通提示只保留最新一条，hold 结束后显示它', async () => {
    const toaster = await loadToaster();
    toaster.notify('文档已更新', 'info', { hold: true });
    await vi.advanceTimersByTimeAsync(0);

    toaster.notify('第一次普通提示', 'info');
    toaster.notify('较早的已保存', 'success');
    toaster.notify('最新到达的提示', 'info');
    expect(showNotice).toHaveBeenCalledTimes(1);
    expect(currentToast?.textContent).toBe('文档已更新');

    await vi.advanceTimersByTimeAsync(toaster.NOTICE_DURATION.info);
    expect(showNotice).toHaveBeenCalledTimes(2);
    expect(showNotice).toHaveBeenLastCalledWith(noticeId, '最新到达的提示', 'info');
    expect(currentToast?.textContent).toBe('最新到达的提示');
  });

  it('普通提示显示中到达 hold 提示时立即切换，后续普通提示等 hold 完整显示后出现', async () => {
    const toaster = await loadToaster();
    toaster.notify('普通提示', 'success');
    await vi.advanceTimersByTimeAsync(0);
    expect(currentToast?.textContent).toBe('普通提示');
    await vi.advanceTimersByTimeAsync(500);

    toaster.notify('文档已更新', 'info', { hold: true });
    expect(showNotice).toHaveBeenCalledTimes(2);
    expect(currentToast?.textContent).toBe('文档已更新');
    toaster.notify('随后的已保存', 'success');
    expect(showNotice).toHaveBeenCalledTimes(2);

    // The held notice gets its own full lifetime, not the previous timer's remainder.
    await vi.advanceTimersByTimeAsync(toaster.NOTICE_DURATION.info - 1);
    expect(showNotice).toHaveBeenCalledTimes(2);
    expect(currentToast?.textContent).toBe('文档已更新');
    await vi.advanceTimersByTimeAsync(1);
    expect(showNotice).toHaveBeenCalledTimes(3);
    expect(showNotice).toHaveBeenLastCalledWith(noticeId, '随后的已保存', 'success');
  });

  it('运行时就绪前到达的 hold 提示也不会被后到的普通提示挤掉', async () => {
    const toaster = await loadToaster();
    toaster.notify('文档已更新', 'info', { hold: true });
    toaster.notify('抢先到达的已保存', 'success');
    await vi.advanceTimersByTimeAsync(0);
    expect(showNotice).toHaveBeenLastCalledWith(noticeId, '文档已更新', 'info');

    await vi.advanceTimersByTimeAsync(toaster.NOTICE_DURATION.info);
    expect(showNotice).toHaveBeenLastCalledWith(noticeId, '抢先到达的已保存', 'success');
  });
});
