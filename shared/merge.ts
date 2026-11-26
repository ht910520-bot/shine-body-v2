import type { SyncRecord } from './types';

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalStringify).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalStringify(obj[k])}`).join(',')}}`;
}

/**
 * Deterministic total order for last-writer-wins per-record merge.
 * Returns:
 *   > 0 if `a` wins over `b`
 *   < 0 if `b` wins over `a`
 *   0   if `a` and `b` are equivalent
 *
 * Rules:
 * 1. Higher `updatedAt` wins.
 * 2. On timestamp tie, `deleted === true` (tombstone) wins so deletions never resurrect.
 * 3. On remaining tie, compare `id`, `kind`, and canonical payload deterministically.
 */
export function compareRecords(a: SyncRecord, b: SyncRecord): number {
  if (a.updatedAt !== b.updatedAt) {
    return a.updatedAt - b.updatedAt;
  }
  if (a.deleted !== b.deleted) {
    return a.deleted ? 1 : -1;
  }
  if (a.id !== b.id) {
    return a.id < b.id ? -1 : 1;
  }
  if (a.kind !== b.kind) {
    return a.kind < b.kind ? -1 : 1;
  }
  const aData = canonicalStringify(a.data);
  const bData = canonicalStringify(b.data);
  if (aData === bData) {
    return 0;
  }
  return aData < bData ? -1 : 1;
}

export function recordsEqual(a: SyncRecord, b: SyncRecord): boolean {
  return compareRecords(a, b) === 0;
}

/**
 * Merge an incoming record into an existing record using per-record LWW.
 */
export function mergeRecord(
  existing: SyncRecord | undefined,
  incoming: SyncRecord,
): { record: SyncRecord; changed: boolean } {
  if (!existing) {
    return { record: incoming, changed: true };
  }
  const cmp = compareRecords(incoming, existing);
  if (cmp > 0) {
    return { record: incoming, changed: true };
  }
  return { record: existing, changed: false };
}

/**
 * Merge a list of incoming records into a record map (used by server & client).
 */
export function mergeRecordMap(
  existingMap: Record<string, SyncRecord>,
  incomingList: readonly SyncRecord[],
): { records: Record<string, SyncRecord>; changedIds: string[] } {
  const next: Record<string, SyncRecord> = { ...existingMap };
  const changedSet = new Set<string>();

  for (const incoming of incomingList) {
    const { record, changed } = mergeRecord(next[incoming.id], incoming);
    if (changed) {
      next[incoming.id] = record;
      changedSet.add(incoming.id);
    }
  }

  return {
    records: next,
    changedIds: Array.from(changedSet),
  };
}

/**
 * Merge server records into client local state while preserving dirty local changes
 * that are newer than (or win LWW against) older cloud copies.
 */
export function mergeServerIntoLocal(
  localRecords: Record<string, SyncRecord>,
  localDirtyIds: Iterable<string>,
  serverRecords: readonly SyncRecord[],
): { records: Record<string, SyncRecord>; dirtyIds: string[] } {
  const nextRecords: Record<string, SyncRecord> = { ...localRecords };
  const dirtySet = new Set<string>(localDirtyIds);

  for (const serverRec of serverRecords) {
    const localRec = nextRecords[serverRec.id];
    if (!localRec) {
      nextRecords[serverRec.id] = serverRec;
      dirtySet.delete(serverRec.id);
      continue;
    }

    const cmp = compareRecords(localRec, serverRec);
    if (cmp > 0) {
      // Local wins (e.g. dirty local edit or newer tombstone); keep local and keep dirty if it was dirty.
      // Even if it wasn't marked dirty due to unexpected state, keeping local intact prevents data loss.
      continue;
    }

    if (cmp < 0) {
      // Server wins (newer or tombstone tie-break); adopt server record and clear dirty flag.
      nextRecords[serverRec.id] = serverRec;
      dirtySet.delete(serverRec.id);
      continue;
    }

    // Equal: server already has this exact record version.
    dirtySet.delete(serverRec.id);
  }

  return {
    records: nextRecords,
    dirtyIds: Array.from(dirtySet),
  };
}
