import type { Mark, Node as ProseMirrorNode } from '@tiptap/pm/model';

/**
 * Content revision tracking without serializing the document.
 *
 * ProseMirror nodes are immutable and structurally shared, so a `WeakMap`
 * keyed by node object can reuse the fingerprints of unchanged subtrees. A
 * single edit only re-hashes the changed block and its ancestors, not the
 * Markdown serializer output for the whole document.
 *
 * The 32-bit hash is only a fast negative/positive filter. Whenever it equals
 * the baseline we confirm with ProseMirror's structural equality, so a hash
 * collision can never make a modified document look clean.
 */
export class RevisionTracker {
  private readonly fingerprints = new WeakMap<ProseMirrorNode, number>();
  private baselineDoc: ProseMirrorNode | null = null;
  private baselineFingerprint: number | null = null;

  /** Number of distinct immutable nodes fingerprinted so far. */
  visits = 0;

  fingerprint(doc: ProseMirrorNode): number {
    const existing = this.fingerprints.get(doc);
    if (existing !== undefined) {
      return existing;
    }
    this.visits += 1;

    let hash = 0x811c9dc5;
    hash = mixString(hash, doc.type.name);
    hash = mix(hash, 0x1f);
    hash = mixAttrs(hash, doc.attrs);
    hash = mix(hash, 0x1e);
    hash = mixMarks(hash, doc.marks);
    hash = mix(hash, 0x1d);

    if (doc.isText) {
      hash = mixString(hash, doc.text ?? '');
    } else {
      for (let index = 0; index < doc.childCount; index += 1) {
        const child = doc.child(index);
        hash = mix(hash, this.fingerprint(child));
      }
    }

    // Make the final value independent from trailing zero bytes.
    hash = finish(hash);
    this.fingerprints.set(doc, hash);
    return hash;
  }

  /** Remember an immutable snapshot as the on-disk baseline. */
  markSaved(doc: ProseMirrorNode): void {
    this.baselineDoc = doc;
    this.baselineFingerprint = this.fingerprint(doc);
  }

  /** True when `doc` differs from the last saved/loaded snapshot. */
  isDirty(doc: ProseMirrorNode): boolean {
    if (!this.baselineDoc || this.baselineFingerprint === null) {
      return true;
    }
    const current = this.fingerprint(doc);
    if (current !== this.baselineFingerprint) {
      return true;
    }
    return !structurallyEqual(doc, this.baselineDoc);
  }
}

/**
 * Exact confirmation after a fingerprint match. This deliberately compares
 * node type names and values instead of using ProseMirror's `Node.eq`: two
 * Editor instances have distinct schema NodeType objects even when their
 * documents are identical (for example after remounting on a mode switch).
 */
function structurallyEqual(a: ProseMirrorNode, b: ProseMirrorNode): boolean {
  if (a === b) {
    return true;
  }
  if (a.type.name !== b.type.name || a.isText !== b.isText || a.text !== b.text) {
    return false;
  }
  if (!valuesEqual(a.attrs, b.attrs) || a.marks.length !== b.marks.length) {
    return false;
  }
  for (let index = 0; index < a.marks.length; index += 1) {
    const left = a.marks[index];
    const right = b.marks[index];
    if (left.type.name !== right.type.name || !valuesEqual(left.attrs, right.attrs)) {
      return false;
    }
  }
  if (a.childCount !== b.childCount) {
    return false;
  }
  for (let index = 0; index < a.childCount; index += 1) {
    if (!structurallyEqual(a.child(index), b.child(index))) {
      return false;
    }
  }
  return true;
}

function valuesEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') {
    return false;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    return left.every((item, index) => valuesEqual(item, right[index]));
  }
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  const aKeys = Object.keys(a).filter(key => a[key] !== undefined);
  const bKeys = Object.keys(b).filter(key => b[key] !== undefined);
  if (aKeys.length !== bKeys.length) {
    return false;
  }
  return aKeys.every(key => Object.prototype.hasOwnProperty.call(b, key) && valuesEqual(a[key], b[key]));
}

/** A location hint for changed files. Recent metadata never stores heading text. */
export function headingFingerprint(text: string): number {
  return finish(mixString(0x811c9dc5, text.trim()));
}

function mix(hash: number, value: number): number {
  return Math.imul((hash ^ value) >>> 0, 0x01000193) >>> 0;
}

function mixString(hash: number, value: string): number {
  let next = mix(hash, value.length);
  for (let index = 0; index < value.length; index += 1) {
    next = mix(next, value.charCodeAt(index));
  }
  return next;
}

function finish(hash: number): number {
  let value = hash ^ (hash >>> 16);
  value = Math.imul(value, 0x85ebca6b) >>> 0;
  value = value ^ (value >>> 13);
  value = Math.imul(value, 0xc2b2ae35) >>> 0;
  return (value ^ (value >>> 16)) >>> 0;
}

function mixAttrs(hash: number, attrs: Record<string, unknown> | null | undefined): number {
  if (!attrs) {
    return mix(hash, 0);
  }
  const keys = Object.keys(attrs);
  if (keys.length === 0) {
    return mix(hash, 0);
  }
  keys.sort();
  let next = mix(hash, keys.length);
  for (const key of keys) {
    next = mixString(next, key);
    next = mixValue(next, attrs[key]);
  }
  return next;
}

function mixValue(hash: number, value: unknown): number {
  if (value === null || value === undefined) {
    return mix(hash, 0x01);
  }
  switch (typeof value) {
    case 'string':
      return mixString(mix(hash, 0x02), value);
    case 'number':
      // Normalise NaN, negative zero and infinities through their text form.
      return mixString(mix(hash, 0x03), String(value));
    case 'boolean':
      return mix(hash, value ? 0x04 : 0x05);
    case 'bigint':
      return mixString(mix(hash, 0x06), value.toString());
    case 'object': {
      if (Array.isArray(value)) {
        let next = mix(hash, 0x07);
        next = mix(next, value.length);
        for (const item of value) {
          next = mixValue(next, item);
        }
        return next;
      }
      // Attr values in the schema are plain objects or arrays; sorting keys
      // keeps the fingerprint independent of property insertion order.
      const record = value as Record<string, unknown>;
      const keys = Object.keys(record).sort();
      let next = mix(hash, 0x08);
      next = mix(next, keys.length);
      for (const key of keys) {
        next = mixString(next, key);
        next = mixValue(next, record[key]);
      }
      return next;
    }
    default:
      return mixString(mix(hash, 0x09), String(value));
  }
}

function mixMarks(hash: number, marks: readonly Mark[]): number {
  let next = mix(hash, marks.length);
  for (const mark of marks) {
    next = mixString(next, mark.type.name);
    next = mixAttrs(next, mark.attrs);
  }
  return next;
}
