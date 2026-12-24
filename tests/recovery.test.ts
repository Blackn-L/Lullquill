import { createElement } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { RecoverySnapshot } from '../src/bridge';
import { ModalHost, preloadModalRuntime } from '../src/ui/modal';
import {
  AutosaveScheduler,
  DEFAULT_AUTOSAVE_MAX_INTERVAL_MS,
  DEFAULT_AUTOSAVE_TRAILING_MS,
  createBrowserRecoveryStore,
  createMemoryRecoveryStore,
  createSerializedRecoveryStore,
  listBrowserRecoveriesSync,
  mergeRecoverySnapshots,
  type RecoveryStore,
} from '../src/lib/recovery';
import type { StorageLike } from '../src/lib/workspace';

class MemoryStorage implements StorageLike {
  readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

const snap = (id: string, content: string, updatedAt: number, path: string | null = null): RecoverySnapshot => ({
  id,
  path,
  title: '未命名',
  content,
  updatedAt,
});

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('browser recovery store', () => {
  it('round-trips snapshots under the fallback key in newest-first order', async () => {
    const storage = new MemoryStorage();
    const store = createBrowserRecoveryStore(storage);
    await store.save(snap('a', 'first draft', 100));
    await store.save(snap('b', 'second draft', 300, 'C:\\notes\\b.md'));
    await store.save(snap('c', 'third draft', 200));
    expect(await store.list()).toEqual([
      { ...snap('b', 'second draft', 300, 'C:\\notes\\b.md') },
      { ...snap('c', 'third draft', 200) },
      { ...snap('a', 'first draft', 100) },
    ]);
    expect(listBrowserRecoveriesSync(storage).map(item => item.id)).toEqual(['b', 'c', 'a']);
    const raw = storage.getItem('lullquill.recovery.v1') ?? '';
    expect(JSON.parse(raw)).toHaveProperty('a.content', 'first draft');
  });

  it('replaces by id, deletes, and tolerates corrupt storage', async () => {
    const storage = new MemoryStorage();
    const store = createBrowserRecoveryStore(storage);
    await store.save(snap('a', 'v1', 1));
    await store.save(snap('a', 'v2', 2));
    expect(await store.list()).toEqual([{ ...snap('a', 'v2', 2) }]);
    await store.delete('a');
    expect(await store.list()).toEqual([]);
    await store.delete('missing');
    storage.setItem('lullquill.recovery.v1', '{broken');
    expect(await store.list()).toEqual([]);
    await store.save(snap('x', 'still works', 5));
    expect((await store.list()).map(item => item.id)).toEqual(['x']);
  });

  it('is a safe no-op with unavailable storage', async () => {
    const store = createBrowserRecoveryStore(null);
    await expect(store.save(snap('a', 'x', 1))).resolves.toBeUndefined();
    await expect(store.list()).resolves.toEqual([]);
    await expect(store.delete('a')).resolves.toBeUndefined();
  });
});

describe('serialized recovery queue', () => {
  it('never lets an in-flight save land after a later delete', async () => {
    const gate = deferred();
    const saved: RecoverySnapshot[] = [];
    const deleted: string[] = [];
    const inner: RecoveryStore = {
      async save(snapshot) {
        if (snapshot.id === 'slow') {
          await gate.promise;
        }
        saved.push(snapshot);
      },
      async list() {
        return saved.slice();
      },
      async delete(id) {
        deleted.push(id);
      },
    };
    const queued = createSerializedRecoveryStore(inner);
    const savePromise = queued.save(snap('slow', 'draft', 1));
    const deletePromise = queued.delete('slow');
    const laterSave = queued.save(snap('other', 'newer', 2));
    let deletedEarly = false;
    void deletePromise.then(() => {
      deletedEarly = true;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(deletedEarly).toBe(false);
    expect(deleted).toEqual([]);
    gate.resolve();
    await Promise.all([savePromise, deletePromise, laterSave]);
    expect(saved.map(item => item.id)).toEqual(['slow', 'other']);
    expect(deleted).toEqual(['slow']);
    await queued.idle();
  });

  it('continues after a rejected operation and reports idle without rejecting', async () => {
    const calls: string[] = [];
    const inner: RecoveryStore = {
      async save(snapshot) {
        calls.push(`save:${snapshot.id}`);
        if (snapshot.id === 'bad') {
          throw new Error('disk unavailable');
        }
      },
      async list() {
        calls.push('list');
        return [];
      },
      async delete(id) {
        calls.push(`delete:${id}`);
      },
    };
    const queued = createSerializedRecoveryStore(inner);
    const failing = queued.save(snap('bad', 'x', 1));
    const next = queued.delete('bad');
    await expect(failing).rejects.toThrow('disk unavailable');
    await expect(next).resolves.toBeUndefined();
    expect(calls).toEqual(['save:bad', 'delete:bad']);
    await expect(queued.idle()).resolves.toBeUndefined();
  });

  it('memory store clones snapshots and sorts descending', async () => {
    const store = createMemoryRecoveryStore();
    const original = snap('a', 'draft', 10);
    await store.save(original);
    await store.save(snap('b', 'other', 20));
    original.content = 'mutated';
    expect((await store.list()).map(item => [item.id, item.content])).toEqual([
      ['b', 'other'],
      ['a', 'draft'],
    ]);
  });
});

function manualClock() {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; onFire: () => void }>();
  const api = {
    now: () => now,
    setTimeout: (onFire: () => void, delayMs: number): unknown => {
      const id = nextId++;
      timers.set(id, { at: now + Math.max(0, delayMs), onFire });
      return id;
    },
    clearTimeout: (handle: unknown): void => {
      timers.delete(handle as number);
    },
  };
  const advance = (ms: number): void => {
    const target = now + ms;
    for (;;) {
      let earliestId: number | null = null;
      let earliestAt = Number.POSITIVE_INFINITY;
      for (const [id, timer] of timers) {
        if (timer.at <= target && timer.at < earliestAt) {
          earliestId = id;
          earliestAt = timer.at;
        }
      }
      if (earliestId === null) {
        break;
      }
      const timer = timers.get(earliestId)!;
      timers.delete(earliestId);
      now = timer.at;
      timer.onFire();
    }
    now = target;
  };
  return { api, advance, timers };
}

describe('AutosaveScheduler (trailing debounce + hard max interval)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('uses the documented 1200ms trailing / 5000ms max defaults with real timers', () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const scheduler = new AutosaveScheduler();
    const fired: number[] = [];
    expect(DEFAULT_AUTOSAVE_TRAILING_MS).toBe(1200);
    expect(DEFAULT_AUTOSAVE_MAX_INTERVAL_MS).toBe(5000);
    expect(scheduler.schedule('doc', () => fired.push(Date.now()))).toBe(1200);
    vi.advanceTimersByTime(1199);
    expect(fired).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(fired).toEqual([11_200]);
    expect(scheduler.isPending('doc')).toBe(false);
  });

  it('captures continuous typing periodically across multiple max-interval windows, then trails after a short pause', () => {
    const clock = manualClock();
    const scheduler = new AutosaveScheduler({
      now: clock.api.now,
      setTimeout: clock.api.setTimeout,
      clearTimeout: clock.api.clearTimeout,
    });
    const firedAt: number[] = [];
    const onFire = () => firedAt.push(clock.api.now());
    scheduler.schedule('doc', onFire); // first dirty edit at t=0
    // Keep typing every 400ms for 12s: no 1.2s idle gap ever occurs.
    for (let step = 1; step <= 30; step += 1) {
      clock.advance(400);
      scheduler.schedule('doc', onFire);
    }
    // Periodic snapshots landed at 5s and 10s despite continuous edits.
    expect(firedAt).toEqual([5000, 10_000]);
    // Last edit was at 12s; stopping typing now writes the trailing snapshot 1.2s later.
    clock.advance(1199);
    expect(firedAt).toEqual([5000, 10_000]);
    clock.advance(1);
    expect(firedAt).toEqual([5000, 10_000, 13_200]);
    // Idle dirty tab does not keep snapshotting forever without new activity.
    clock.advance(20_000);
    expect(firedAt).toEqual([5000, 10_000, 13_200]);
    expect(clock.timers.size).toBe(0);
  });

  it('writes on a short idle pause well before the max interval', () => {
    const clock = manualClock();
    const scheduler = new AutosaveScheduler({
      now: clock.api.now,
      setTimeout: clock.api.setTimeout,
      clearTimeout: clock.api.clearTimeout,
    });
    const fired: number[] = [];
    const onFire = () => fired.push(clock.api.now());
    scheduler.schedule('doc', onFire);
    clock.advance(500);
    expect(scheduler.schedule('doc', onFire)).toBe(1200);
    clock.advance(500);
    expect(scheduler.schedule('doc', onFire)).toBe(1200);
    expect(fired).toEqual([]);
    clock.advance(1199);
    expect(fired).toEqual([]);
    clock.advance(1);
    expect(fired).toEqual([2200]);
  });

  it('anchors a new max clock at the previous fire while typing continues', () => {
    const clock = manualClock();
    const scheduler = new AutosaveScheduler({
      trailingMs: 1200,
      maxIntervalMs: 5000,
      now: clock.api.now,
      setTimeout: clock.api.setTimeout,
      clearTimeout: clock.api.clearTimeout,
    });
    const fired: number[] = [];
    const onFire = () => fired.push(clock.api.now());
    scheduler.schedule('doc', onFire);
    for (let step = 1; step <= 25; step += 1) {
      // 500ms typing cadence continuously through 12.5s.
      clock.advance(500);
      scheduler.schedule('doc', onFire);
    }
    // Snapshot gaps during continuous typing never exceed the 5000ms max.
    expect(fired.slice(0, 2)).toEqual([5000, 10_000]);
    for (let index = 1; index < fired.length; index += 1) {
      expect(fired[index] - fired[index - 1]).toBeLessThanOrEqual(5000);
    }
  });

  it('cancels pending timers and starts a fresh cycle on the next edit', () => {
    const clock = manualClock();
    const scheduler = new AutosaveScheduler({
      now: clock.api.now,
      setTimeout: clock.api.setTimeout,
      clearTimeout: clock.api.clearTimeout,
    });
    const fired: number[] = [];
    const onFire = () => fired.push(clock.api.now());
    scheduler.schedule('doc', onFire);
    clock.advance(500);
    scheduler.cancel('doc');
    expect(scheduler.isPending('doc')).toBe(false);
    clock.advance(6000);
    expect(fired).toEqual([]);
    // New edit starts a new trailing window; a stale callback cannot fire.
    expect(scheduler.schedule('doc', onFire)).toBe(1200);
    clock.advance(1200);
    expect(fired).toEqual([7700]);
  });

  it('tracks tabs independently and forget drops bookkeeping', () => {
    const clock = manualClock();
    const scheduler = new AutosaveScheduler({
      now: clock.api.now,
      setTimeout: clock.api.setTimeout,
      clearTimeout: clock.api.clearTimeout,
    });
    const fired: string[] = [];
    scheduler.schedule('a', () => fired.push('a'));
    clock.advance(600);
    scheduler.schedule('b', () => fired.push('b'));
    clock.advance(300);
    scheduler.forget('a'); // due at 1200ms, cancelled at 900ms
    expect(scheduler.isPending('a')).toBe(false);
    expect(scheduler.isPending('b')).toBe(true);
    clock.advance(300);
    expect(fired).toEqual([]); // t=1200: a's cancelled timer did not fire
    clock.advance(600);
    expect(fired).toEqual(['b']); // t=1800
    scheduler.dispose();
    expect(scheduler.isPending('b')).toBe(false);
    expect(clock.timers.size).toBe(0);
  });
});

describe('mergeRecoverySnapshots', () => {
  it('dedupes by id with the newest updatedAt, sorts descending and drops invalid entries', () => {
    const merged = mergeRecoverySnapshots(
      [snap('a', 'old', 10), snap('b', 'same', 20)],
      [snap('a', 'new', 30), snap('c', 'other', 25)],
      [{ id: '', content: 'bad', title: 'bad', path: null, updatedAt: 1 } as RecoverySnapshot],
    );
    expect(merged.map(item => [item.id, item.content, item.updatedAt])).toEqual([
      ['a', 'new', 30],
      ['c', 'other', 25],
      ['b', 'same', 20],
    ]);
  });
});

describe('ModalHost forced cancellation settlement', () => {
  // Production preloads the lazy React renderer with the dialog bundle; these
  // tests exercise the synchronous ModalHost contract after that preload.
  beforeAll(async () => {
    await preloadModalRuntime();
  });

  function mountHost(): { host: ModalHost; container: HTMLElement } {
    const container = document.createElement('div');
    document.body.appendChild(container);
    return { host: new ModalHost(container), container };
  }

  it('cancel() routes through onDismiss so a pending Promise resolves and closes exactly once', async () => {
    const { host, container } = mountHost();
    try {
      let settleCount = 0;
      let resolvePromise!: (choice: string) => void;
      const pending = new Promise<string>(resolve => {
        resolvePromise = resolve;
      });
      const settle = (choice: string) => {
        settleCount += 1;
        host.close();
        resolvePromise(choice);
      };
      host.present(() => createElement('div', { id: 'pending-dialog' }, 'dialog'), {
        onDismiss: () => settle('cancel'),
      });
      expect(host.isOpen).toBe(true);
      host.cancel(false);
      expect(settleCount).toBe(1);
      expect(host.isOpen).toBe(false);
      await expect(pending).resolves.toBe('cancel');
      // Repeated/system cancellation after settlement is a harmless no-op.
      host.cancel(false);
      host.close();
      expect(settleCount).toBe(1);
    } finally {
      host.close();
      container.remove();
    }
  });

  it('cancel() closes a dialog without onDismiss and fallback-closes if onDismiss forgets', () => {
    const { host, container } = mountHost();
    try {
      host.present(() => createElement('div', null, 'plain'));
      expect(host.isOpen).toBe(true);
      host.cancel();
      expect(host.isOpen).toBe(false);

      let called = 0;
      host.present(() => createElement('div', null, 'stuck'), {
        onDismiss: () => {
          called += 1;
          // Deliberately forgets host.close(); cancel must still unmount it.
        },
      });
      host.cancel(false);
      expect(called).toBe(1);
      expect(host.isOpen).toBe(false);
    } finally {
      host.close();
      container.remove();
    }
  });

  it('replacing an existing dialog settles the old Promise before mounting the new one', async () => {
    const { host, container } = mountHost();
    try {
      let oldSettled = 0;
      let resolveOld!: (value: string) => void;
      const oldPromise = new Promise<string>(resolve => {
        resolveOld = resolve;
      });
      host.present(() => createElement('div', null, 'old-dialog'), {
        onDismiss: () => {
          oldSettled += 1;
          host.close();
          resolveOld('dismissed-by-replacement');
        },
      });
      host.present(() => createElement('div', { id: 'new-dialog' }, 'new-content'), {
        onDismiss: () => {
          host.close();
        },
      });
      expect(oldSettled).toBe(1);
      await expect(oldPromise).resolves.toBe('dismissed-by-replacement');
      expect(host.isOpen).toBe(true);
      expect(container.textContent).toContain('new-content');
      host.dismiss();
      expect(host.isOpen).toBe(false);
    } finally {
      host.close();
      container.remove();
    }
  });

  it('dismiss() settles once and normal finish/close does not re-run onDismiss', () => {
    const { host, container } = mountHost();
    try {
      let dismissCount = 0;
      host.present(() => createElement('div', null, 'dismissable'), {
        onDismiss: () => {
          dismissCount += 1;
          host.close();
        },
      });
      host.dismiss();
      expect(dismissCount).toBe(1);
      expect(host.isOpen).toBe(false);
      host.dismiss();
      expect(dismissCount).toBe(1);
    } finally {
      host.close();
      container.remove();
    }
  });
});
