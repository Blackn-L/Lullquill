import type { RecoverySnapshot } from '../bridge';
import type { StorageLike } from './workspace';

export const BROWSER_RECOVERY_STORAGE_KEY = 'lullquill.recovery.v1';

export interface RecoveryStore {
  save(snapshot: RecoverySnapshot): Promise<void>;
  list(): Promise<RecoverySnapshot[]>;
  delete(id: string): Promise<void>;
}

export interface SerializedRecoveryStore extends RecoveryStore {
  /** Resolves when every operation enqueued so far has settled (never rejects). */
  idle(): Promise<void>;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function normalizeRecoverySnapshot(value: unknown): RecoverySnapshot | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (typeof record.id !== 'string' || !record.id) {
    return null;
  }
  if (typeof record.content !== 'string') {
    return null;
  }
  const path = typeof record.path === 'string' && record.path ? record.path : null;
  const title = typeof record.title === 'string' && record.title.trim() ? record.title : '未命名';
  const updatedAt = isFiniteNumber(record.updatedAt) ? record.updatedAt : 0;
  return { id: record.id, path, title, content: record.content, updatedAt };
}

function readMap(storage: StorageLike): Record<string, RecoverySnapshot> {
  try {
    const raw = storage.getItem(BROWSER_RECOVERY_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const result: Record<string, RecoverySnapshot> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const snapshot = normalizeRecoverySnapshot(value);
      if (snapshot) {
        result[key] = { ...snapshot, id: snapshot.id || key };
      }
    }
    return result;
  } catch {
    return {};
  }
}

function writeMap(storage: StorageLike, map: Record<string, RecoverySnapshot>): void {
  try {
    storage.setItem(BROWSER_RECOVERY_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Quota or disabled storage: recovery is best-effort in browser preview.
  }
}

/** Synchronous view used only for deciding which preview tabs have drafts. */
export function listBrowserRecoveriesSync(
  storage: StorageLike | null = defaultStorage(),
): RecoverySnapshot[] {
  if (!storage) {
    return [];
  }
  return Object.values(readMap(storage)).sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * Browser preview fallback with the same async API and semantics as the
 * desktop recovery commands. Stored as a map keyed by snapshot id.
 */
export function createBrowserRecoveryStore(
  storage: StorageLike | null = defaultStorage(),
): RecoveryStore {
  const read = (): Record<string, RecoverySnapshot> => {
    if (!storage) {
      return {};
    }
    return readMap(storage);
  };
  return {
    async save(snapshot: RecoverySnapshot): Promise<void> {
      if (!storage) {
        return;
      }
      const normalized = normalizeRecoverySnapshot(snapshot);
      if (!normalized) {
        return;
      }
      const map = read();
      map[normalized.id] = normalized;
      writeMap(storage, map);
    },
    async list(): Promise<RecoverySnapshot[]> {
      return Object.values(read()).sort((a, b) => b.updatedAt - a.updatedAt);
    },
    async delete(id: string): Promise<void> {
      if (!storage) {
        return;
      }
      const map = read();
      if (!(id in map)) {
        return;
      }
      delete map[id];
      writeMap(storage, map);
    },
  };
}

/**
 * Per-app FIFO queue. Every save/delete is serialized so a slow earlier save
 * can never land after a later delete and resurrect a discarded draft. A
 * failed operation never stalls the queue for subsequent work.
 */
export function createSerializedRecoveryStore(inner: RecoveryStore): SerializedRecoveryStore {
  let tail: Promise<void> = Promise.resolve();

  const enqueue = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = tail.then(operation, operation);
    tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };

  return {
    save(snapshot: RecoverySnapshot): Promise<void> {
      return enqueue(() => inner.save(snapshot));
    },
    list(): Promise<RecoverySnapshot[]> {
      return enqueue(() => inner.list());
    },
    delete(id: string): Promise<void> {
      return enqueue(() => inner.delete(id));
    },
    idle(): Promise<void> {
      return tail.then(
        () => undefined,
        () => undefined,
      );
    },
  };
}

/** A memory-only store, useful for unit tests and storage-disabled previews. */
export function createMemoryRecoveryStore(): RecoveryStore {
  const map = new Map<string, RecoverySnapshot>();
  return {
    async save(snapshot: RecoverySnapshot): Promise<void> {
      const normalized = normalizeRecoverySnapshot(snapshot);
      if (normalized) {
        map.set(normalized.id, { ...normalized });
      }
    },
    async list(): Promise<RecoverySnapshot[]> {
      return Array.from(map.values())
        .map(snapshot => ({ ...snapshot }))
        .sort((a, b) => b.updatedAt - a.updatedAt);
    },
    async delete(id: string): Promise<void> {
      map.delete(id);
    },
  };
}

/** Default idle debounce after the last edit. */
export const DEFAULT_AUTOSAVE_TRAILING_MS = 1200;
/**
 * Maximum time the first unsaved edit of a dirty cycle may wait before a
 * recovery snapshot is written, even if the user keeps typing continuously.
 */
export const DEFAULT_AUTOSAVE_MAX_INTERVAL_MS = 5000;

export interface AutosaveSchedulerOptions {
  trailingMs?: number;
  maxIntervalMs?: number;
  now?: () => number;
  setTimeout?: (handler: () => void, delayMs: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
}

interface AutosaveScheduleEntry {
  handle: unknown | null;
  token: number;
  cycleStartedAt: number | null;
  lastFiredAt: number | null;
}

function nonNegativeDelay(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
}

/**
 * Per-tab trailing debounce with a hard maximum wait.
 *
 * The first schedule of a dirty cycle starts a fixed max-interval clock. Later
 * schedule calls reset only the trailing timer, clamped to the remaining max
 * interval, so continuous typing cannot postpone snapshots forever. Firing
 * ends the cycle; if another edit arrives within the trailing window (typing
 * is still continuous), the next cycle's max clock is anchored at the previous
 * fire so periodic gaps never exceed maxInterval by an edit's arrival delay.
 * Once a trailing snapshot is written for an idle dirty tab, no further timers
 * fire until another edit or dirty save completion arrives.
 *
 * Timers/clock are injectable for deterministic unit tests; cancellation
 * invalidates any already-queued timer callback via a monotonically increasing
 * token.
 */
export class AutosaveScheduler {
  private readonly entries = new Map<string, AutosaveScheduleEntry>();
  private readonly trailingMs: number;
  private readonly maxIntervalMs: number;
  private readonly now: () => number;
  private readonly setTimer: (handler: () => void, delayMs: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(options: AutosaveSchedulerOptions = {}) {
    this.trailingMs = nonNegativeDelay(options.trailingMs, DEFAULT_AUTOSAVE_TRAILING_MS);
    this.maxIntervalMs = nonNegativeDelay(options.maxIntervalMs, DEFAULT_AUTOSAVE_MAX_INTERVAL_MS);
    this.now = options.now ?? (() => Date.now());
    this.setTimer =
      options.setTimeout ??
      ((handler, delayMs) => globalThis.setTimeout(handler, delayMs) as unknown);
    this.clearTimer =
      options.clearTimeout ?? (handle => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>));
  }

  /** Schedule/refresh a tab's snapshot timer; returns the delay chosen (tests/debug). */
  schedule(key: string, onFire: () => void, trailingOverrideMs?: number): number {
    let entry = this.entries.get(key);
    if (!entry) {
      entry = { handle: null, token: 0, cycleStartedAt: null, lastFiredAt: null };
      this.entries.set(key, entry);
    }
    const now = this.now();
    if (entry.handle === null || entry.cycleStartedAt === null) {
      const continuingTyping =
        entry.lastFiredAt !== null && now - entry.lastFiredAt <= this.trailingMs;
      entry.cycleStartedAt = continuingTyping ? (entry.lastFiredAt as number) : now;
      entry.lastFiredAt = null;
    }
    if (entry.handle !== null) {
      this.clearTimer(entry.handle);
      entry.handle = null;
    }
    entry.token += 1;
    const token = entry.token;
    const trailing = nonNegativeDelay(trailingOverrideMs, this.trailingMs);
    const remainingMax = Math.max(0, entry.cycleStartedAt + this.maxIntervalMs - now);
    const delay = Math.max(0, Math.min(trailing, remainingMax));
    entry.handle = this.setTimer(() => {
      const current = this.entries.get(key);
      if (!current || current.token !== token) {
        return;
      }
      current.handle = null;
      current.cycleStartedAt = null;
      current.lastFiredAt = this.now();
      onFire();
    }, delay);
    return delay;
  }

  /** Cancel a pending timer and end its current cycle; later edits start fresh. */
  cancel(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) {
      return;
    }
    if (entry.handle !== null) {
      this.clearTimer(entry.handle);
      entry.handle = null;
    }
    entry.token += 1;
    entry.cycleStartedAt = null;
    entry.lastFiredAt = null;
  }

  /** Cancel and drop all scheduler bookkeeping for a closed/reused tab id. */
  forget(key: string): void {
    this.cancel(key);
    this.entries.delete(key);
  }

  isPending(key: string): boolean {
    const entry = this.entries.get(key);
    return Boolean(entry) && entry?.handle !== null;
  }

  dispose(): void {
    for (const key of Array.from(this.entries.keys())) {
      this.forget(key);
    }
  }
}

/**
 * Union recovery lists by snapshot id (latest updatedAt wins), newest first.
 * Used as a fail-safe when the post-restore re-list fails, and for tests.
 */
export function mergeRecoverySnapshots(
  ...groups: ReadonlyArray<readonly RecoverySnapshot[]>
): RecoverySnapshot[] {
  const byId = new Map<string, RecoverySnapshot>();
  for (const group of groups) {
    for (const raw of group) {
      const snapshot = normalizeRecoverySnapshot(raw);
      if (!snapshot) {
        continue;
      }
      const existing = byId.get(snapshot.id);
      if (!existing || snapshot.updatedAt >= existing.updatedAt) {
        byId.set(snapshot.id, snapshot);
      }
    }
  }
  return Array.from(byId.values()).sort((a, b) => b.updatedAt - a.updatedAt);
}
