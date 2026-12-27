import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { desktop } from '../src/bridge';
import { UpdateReminder } from '../src/lib/updates';

const day = 86_400_000;
const storageKey = 'lullquill.updates';

describe('desktop update reminders', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    localStorage.clear();
  });

  it('restores a pending reminder across restarts and checks daily without repeating the toast', async () => {
    const request = vi.spyOn(desktop, 'checkForUpdates').mockResolvedValue('0.1.10');
    const change = vi.fn();
    const first = new UpdateReminder(change);
    first.start();
    expect(request).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3000);
    expect(change).toHaveBeenLastCalledWith('0.1.10', true);
    first.stop();
    const next = new UpdateReminder(change);
    next.start();
    expect(change).toHaveBeenLastCalledWith('0.1.10', false);
    await vi.advanceTimersByTimeAsync(day - 1);
    expect(request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(request).toHaveBeenCalledTimes(2);
    expect(change).toHaveBeenLastCalledWith('0.1.10', false);
    next.stop();
  });

  it('limits skipping to the chosen version and always allows an explicit check', async () => {
    const request = vi.spyOn(desktop, 'checkForUpdates').mockResolvedValue('0.1.10');
    const updates = new UpdateReminder(vi.fn());
    await updates.check();
    updates.skip('0.1.10');
    const next = new UpdateReminder(vi.fn());
    next.start();
    expect(next.reminder).toBeNull();
    expect(await next.check()).toBe('0.1.10');
    expect(next.reminder).toBeNull();
    request.mockResolvedValue('0.2.0');
    await vi.advanceTimersByTimeAsync(day);
    expect(next.reminder).toBe('0.2.0');
    next.stop();
  });

  it('shares in-flight checks and respects disabling while a response is pending', async () => {
    let resolve!: (version: string) => void;
    const response = new Promise<string>(done => { resolve = done; });
    const request = vi.spyOn(desktop, 'checkForUpdates').mockReturnValue(response);
    const change = vi.fn();
    const updates = new UpdateReminder(change);
    updates.start();
    await vi.advanceTimersByTimeAsync(3000);
    const manual = updates.check();
    updates.setAutomatic(false);
    resolve('0.1.10');
    expect(await manual).toBe('0.1.10');
    expect(updates.reminder).toBeNull();
    expect(change).not.toHaveBeenCalledWith('0.1.10', true);
    const next = new UpdateReminder(change);
    next.start();
    await vi.advanceTimersByTimeAsync(day * 2);
    expect(request).toHaveBeenCalledTimes(1);
    expect(next.automatic).toBe(false);
    expect(await next.check()).toBe('0.1.10');
    expect(request).toHaveBeenCalledTimes(2);
    next.stop();
  });

  it('contains offline errors, rejects malformed results, and permits retry without waiting', async () => {
    const request = vi.spyOn(desktop, 'checkForUpdates').mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce('1.0.0/../../other').mockResolvedValue(null);
    const updates = new UpdateReminder(vi.fn());
    updates.start();
    await vi.advanceTimersByTimeAsync(3000);
    expect(updates.reminder).toBeNull();
    await vi.advanceTimersByTimeAsync(day / 2);
    expect(request).toHaveBeenCalledTimes(1);
    await expect(updates.check()).rejects.toThrow('版本号无效');
    expect(await updates.check()).toBeNull();
    updates.stop();
  });

  it('invalidates stale results after an upgrade and keeps the user preference', () => {
    localStorage.setItem(storageKey, JSON.stringify({
      installed: '0.0.1', automatic: false, available: '0.0.2', checkedAt: Date.now(),
    }));
    const updates = new UpdateReminder(vi.fn());
    expect(updates.automatic).toBe(false);
    updates.setAutomatic(true);
    expect(updates.reminder).toBeNull();
  });

  it('ignores cancelled progress and limits installation to a verified, current download', async () => {
    const updates = new UpdateReminder(vi.fn());
    const check = vi.spyOn(desktop, 'checkForUpdates').mockResolvedValue('0.1.10');
    let finish!: () => void;
    const first = new Promise<void>(resolve => { finish = resolve; });
    const download = vi.spyOn(desktop, 'downloadUpdate').mockReturnValueOnce(first).mockResolvedValue();
    const cancel = vi.spyOn(desktop, 'cancelUpdate').mockResolvedValue();
    const install = vi.spyOn(desktop, 'installUpdate').mockResolvedValue();
    const progress = vi.fn();
    await updates.check();
    await expect(updates.install('0.1.10')).rejects.toThrow();
    const controller = new AbortController();
    const pending = updates.download('0.1.10', controller.signal, progress);
    const [, id, report] = download.mock.calls[0];
    report(42);
    controller.abort();
    report(99);
    expect(progress).toHaveBeenCalledExactlyOnceWith(42);
    expect(cancel).toHaveBeenCalledExactlyOnceWith(id);
    finish();
    await pending;
    expect(updates.downloaded).toBeNull();
    await updates.download('0.1.10', new AbortController().signal, progress);
    check.mockResolvedValue('0.1.11');
    await updates.check();
    await expect(updates.install('0.1.10')).rejects.toThrow();
    await expect(updates.install('0.1.11')).rejects.toThrow();
    expect(install).not.toHaveBeenCalled();
    await updates.download('0.1.11', new AbortController().signal, progress);
    await updates.install('0.1.11');
    await expect(updates.install('0.1.11')).rejects.toThrow();
    expect(install).toHaveBeenCalledExactlyOnceWith('0.1.11');
  });
});
