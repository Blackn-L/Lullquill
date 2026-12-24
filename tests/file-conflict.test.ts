import { describe, expect, it } from 'vitest';
import type { FileStamp } from '../src/bridge';
import {
  classifyDiskStamp,
  conflictKey,
  expectedFingerprintForChosenTarget,
  isConflictResult,
  isWrittenResult,
  shouldForceOverwrite,
  shouldPromptDirtyConflict,
} from '../src/lib/file-conflict';

const stamp = (patch: Partial<FileStamp> = {}): FileStamp => ({
  path: 'C:\\Notes\\A.md',
  exists: true,
  fingerprint: 'fp-1',
  size: 12,
  modifiedMs: 1000,
  ...patch,
});

describe('classifyDiskStamp', () => {
  it('reports unchanged when the content fingerprint matches', () => {
    expect(classifyDiskStamp('fp-1', stamp())).toBe('none');
  });

  it('reports modified when the fingerprint differs or metadata-only fingerprint changes', () => {
    expect(classifyDiskStamp('fp-1', stamp({ fingerprint: 'fp-2' }))).toBe('modified');
    expect(classifyDiskStamp('fp-1', stamp({ fingerprint: null, modifiedMs: 2000 }))).toBe('unknown');
  });

  it('reports deleted whenever the file no longer exists', () => {
    expect(classifyDiskStamp('fp-1', stamp({ exists: false, fingerprint: null, size: null, modifiedMs: null }))).toBe('deleted');
    expect(classifyDiskStamp(null, stamp({ exists: false, fingerprint: null, size: null, modifiedMs: null }))).toBe('deleted');
  });

  it('is deliberately inconclusive without a usable expected fingerprint', () => {
    expect(classifyDiskStamp(null, stamp())).toBe('unknown');
    expect(classifyDiskStamp(undefined, stamp())).toBe('unknown');
    expect(classifyDiskStamp('', stamp())).toBe('unknown');
    expect(classifyDiskStamp('fp-1', stamp({ fingerprint: null }))).toBe('unknown');
  });
});

describe('dirty conflict prompt throttling', () => {
  it('prompts once per distinct disk fingerprint and again for a new one', () => {
    const first = stamp({ fingerprint: 'fp-2' });
    expect(shouldPromptDirtyConflict(null, first)).toBe(true);
    const key = conflictKey(first);
    expect(key).toBe('exists:fp-2');
    expect(shouldPromptDirtyConflict(key, first)).toBe(false);
    // A metadata-only change for the same content fingerprint is not a new prompt.
    expect(shouldPromptDirtyConflict(key, stamp({ fingerprint: 'fp-2', modifiedMs: 9999, size: 77 }))).toBe(false);
    expect(shouldPromptDirtyConflict(key, stamp({ fingerprint: 'fp-3' }))).toBe(true);
  });

  it('treats a missing file as its own throttled state', () => {
    const missing = stamp({ exists: false, fingerprint: null, size: null, modifiedMs: null });
    expect(conflictKey(missing)).toBe('missing');
    expect(shouldPromptDirtyConflict('exists:fp-2', missing)).toBe(true);
    expect(shouldPromptDirtyConflict('missing', missing)).toBe(false);
    expect(shouldPromptDirtyConflict('missing', stamp())).toBe(true);
  });

  it('uses size/mtime only when the backend supplies no fingerprint', () => {
    expect(conflictKey(stamp({ fingerprint: null, size: 3, modifiedMs: 4 }))).toBe('exists:unknown:3:4');
  });
});

describe('checked write helpers', () => {
  it('narrows result unions without treating conflicts as writes', () => {
    const written = { status: 'written' as const, path: 'C:\\A.md', fingerprint: 'fp-2' };
    const conflict = { status: 'conflict' as const, current: stamp({ fingerprint: 'fp-9' }) };
    expect(isWrittenResult(written)).toBe(true);
    expect(isWrittenResult(conflict)).toBe(false);
    expect(isConflictResult(conflict)).toBe(true);
    expect(isConflictResult(written)).toBe(false);
  });

  it('only allows overwrite for explicit overwrite/recreate choices', () => {
    expect(shouldForceOverwrite('overwrite')).toBe(true);
    expect(shouldForceOverwrite('recreate')).toBe(true);
    expect(shouldForceOverwrite('cancel')).toBe(false);
    expect(shouldForceOverwrite('reload')).toBe(false);
    expect(shouldForceOverwrite('saveAs')).toBe(false);
  });

  it('expects null for a brand-new target and the existing fingerprint otherwise', () => {
    expect(expectedFingerprintForChosenTarget(stamp({ exists: false, fingerprint: null, size: null, modifiedMs: null }))).toBeNull();
    expect(expectedFingerprintForChosenTarget(stamp({ fingerprint: 'fp-existing' }))).toBe('fp-existing');
  });
});
