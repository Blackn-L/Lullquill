import type { CheckedWriteResult, FileStamp, WrittenFileResult } from '../bridge';

export type ExternalChangeKind = 'none' | 'modified' | 'deleted' | 'unknown';

export interface DirtyConflictOptions {
  kind: 'modified' | 'deleted';
  title: string;
  path: string;
}

/**
 * Compare a recorded fingerprint with a fresh stamp.
 * - a missing file is always a deletion relative to a previously saved doc
 * - an unknown expected fingerprint or an existing stamp without a fingerprint
 *   is deliberately inconclusive rather than a false conflict
 */
export function classifyDiskStamp(
  expectedFingerprint: string | null | undefined,
  stamp: FileStamp,
): ExternalChangeKind {
  if (!stamp.exists) {
    return 'deleted';
  }
  if (typeof expectedFingerprint !== 'string' || !expectedFingerprint) {
    return 'unknown';
  }
  if (typeof stamp.fingerprint !== 'string' || !stamp.fingerprint) {
    return 'unknown';
  }
  return stamp.fingerprint === expectedFingerprint ? 'none' : 'modified';
}

/**
 * Stable key for "at most one automatic dirty-conflict prompt per distinct
 * disk state". Prefer the content fingerprint; fall back to metadata only when
 * the backend could not provide one.
 */
export function conflictKey(stamp: FileStamp): string {
  if (!stamp.exists) {
    return 'missing';
  }
  if (stamp.fingerprint) {
    return `exists:${stamp.fingerprint}`;
  }
  return `exists:unknown:${stamp.size ?? ''}:${stamp.modifiedMs ?? ''}`;
}

export function shouldPromptDirtyConflict(lastPromptKey: string | null, stamp: FileStamp): boolean {
  return lastPromptKey !== conflictKey(stamp);
}

export function isWrittenResult(result: CheckedWriteResult): result is WrittenFileResult {
  return Boolean(result) && result.status === 'written';
}

export function isConflictResult(
  result: CheckedWriteResult,
): result is Extract<CheckedWriteResult, { status: 'conflict' }> {
  return Boolean(result) && result.status === 'conflict';
}

/** Safe flag for a checked write: only an explicit user choice may overwrite. */
export function shouldForceOverwrite(choice: string): boolean {
  return choice === 'overwrite' || choice === 'recreate';
}

/**
 * The first save of an untitled tab (or Save As) must ask the backend whether
 * the chosen target already exists. An existing target's fingerprint is the
 * expected value; a brand-new target expects null.
 */
export function expectedFingerprintForChosenTarget(stamp: FileStamp): string | null {
  return stamp.exists ? stamp.fingerprint : null;
}
