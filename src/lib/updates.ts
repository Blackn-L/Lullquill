import { version as installed } from '../../package.json';
import { desktop } from '../bridge';

const STORAGE_KEY = 'lullquill.updates';
const DAY = 24 * 60 * 60 * 1000;

function isRelease(value: unknown): value is string {
  return typeof value === 'string' && /^(?:0|[1-9]\d{0,19})(?:\.(?:0|[1-9]\d{0,19})){2}$/.test(value);
}

function readPreferences() {
  const defaults = { automatic: true, skipped: null, available: null, checkedAt: 0 };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (!saved) return defaults;
    // After an upgrade, preserve user choices but invalidate the old comparison.
    const sameBuild = saved.installed === installed;
    return {
      automatic: saved.automatic !== false,
      skipped: isRelease(saved.skipped) ? saved.skipped : null,
      available: sameBuild && isRelease(saved.available) ? saved.available : null,
      checkedAt: sameBuild && Number.isFinite(saved.checkedAt) && saved.checkedAt > 0 &&
        saved.checkedAt <= Date.now() ? saved.checkedAt : 0,
    };
  } catch {
    return defaults;
  }
}

/** Automatic checks and the Help dialog share one request and one daily timer. */
export class UpdateReminder {
  private readonly prefs = readPreferences();
  private pending: Promise<string | null> | null = null;
  private timer?: number;
  private started = false;
  private requestId = 0;
  private readyVersion: string | null = null;

  constructor(private readonly onChange: (version: string | null, announce: boolean) => void) {}

  get automatic() { return this.prefs.automatic; }
  get skipped() { return this.prefs.skipped; }
  get downloaded() { return this.readyVersion; }
  get reminder() {
    const { automatic, available, skipped } = this.prefs;
    return automatic && available !== skipped ? available : null;
  }

  start(): void {
    this.started = true;
    this.onChange(this.reminder, false);
    this.schedule();
  }

  stop(): void {
    this.started = false;
    window.clearTimeout(this.timer);
  }

  setAutomatic(enabled: boolean): void {
    this.prefs.automatic = enabled;
    this.save();
  }

  skip(version: string | null): void {
    this.prefs.skipped = version;
    this.save();
  }

  async download(version: string, signal: AbortSignal, progress: (percent: number) => void): Promise<void> {
    if (signal.aborted || version !== this.prefs.available) throw new Error('请重新检查更新。');
    const id = ++this.requestId;
    this.readyVersion = null;
    const cancel = () => { void desktop.cancelUpdate(id).catch(() => {}); };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      await desktop.downloadUpdate(version, id, percent => {
        if (!signal.aborted && id === this.requestId) progress(percent);
      });
      if (!signal.aborted && id === this.requestId) this.readyVersion = version;
    } finally {
      signal.removeEventListener('abort', cancel);
    }
  }

  async install(version: string): Promise<void> {
    if (version !== this.readyVersion || version !== this.prefs.available) {
      throw new Error('请重新检查更新。');
    }
    this.readyVersion = null;
    await desktop.installUpdate(version);
  }

  private save(announce = false): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ installed, ...this.prefs }));
    } catch {
      // The setting still applies to this window when storage is unavailable.
    }
    if (this.started) {
      this.onChange(this.reminder, announce);
      this.schedule();
    }
  }

  private schedule(): void {
    window.clearTimeout(this.timer);
    if (!this.automatic || this.pending) return;
    const remaining = this.prefs.checkedAt + DAY - Date.now();
    // Let desktop startup and recovery finish before doing any network I/O.
    this.timer = window.setTimeout(() => {
      void this.check(true).catch(() => {
        // Offline launches stay quiet. A manual check can retry at any time.
      });
    }, Math.max(3000, Math.min(DAY, remaining)));
  }

  check(background = false): Promise<string | null> {
    if (this.pending) return this.pending;
    window.clearTimeout(this.timer);
    const previous = this.prefs.available;
    this.pending = desktop.checkForUpdates().then(version => {
      if (version !== null && !isRelease(version)) throw new Error('版本号无效');
      this.prefs.available = version;
      return version;
    }).finally(() => {
      this.pending = null;
      this.prefs.checkedAt = Date.now();
      this.save(background && previous !== this.prefs.available);
    });
    return this.pending;
  }
}
