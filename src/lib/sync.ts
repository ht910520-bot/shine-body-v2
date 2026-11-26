import { useCallback, useEffect, useRef, useState } from 'react';
import { mergeServerIntoLocal } from '../../shared/merge';
import type { SyncRecord } from '../../shared/types';
import { ApiError, pullSync, pushSync } from './api';
import {
  clearLocalStore,
  createEmptyStoreState,
  loadLocalStore,
  saveLocalStore,
  type LocalStoreState,
} from './storage';

export type SyncStatus = 'synced' | 'syncing' | 'offline' | 'error';

export interface SyncController {
  state: LocalStoreState;
  status: SyncStatus;
  errorMessage: string | null;
  upsertRecord: (record: SyncRecord) => void;
  deleteRecord: (id: string) => void;
  syncNow: (forceFullPull?: boolean) => Promise<void>;
  wipeLocalAndReload: () => Promise<void>;
}

const KEEPALIVE_MAX_BYTES = 60 * 1024;
const MAX_PUSH_RETRIES = 3;

export function useSyncStore(onUnauthorized: () => void): SyncController {
  const [state, setState] = useState<LocalStoreState>(() => loadLocalStore());
  const [status, setStatus] = useState<SyncStatus>(() => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return 'offline';
    return loadLocalStore().dirtyIds.length > 0 ? 'offline' : 'synced';
  });
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const stateRef = useRef<LocalStoreState>(state);
  const syncingRef = useRef<boolean>(false);
  const debounceRef = useRef<number | null>(null);
  const onUnauthorizedRef = useRef(onUnauthorized);
  onUnauthorizedRef.current = onUnauthorized;

  const commitState = useCallback((next: LocalStoreState) => {
    stateRef.current = next;
    saveLocalStore(next);
    setState(next);
  }, []);

  const syncNow = useCallback(
    async (forceFullPull = false): Promise<void> => {
      if (syncingRef.current) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setStatus('offline');
        return;
      }

      syncingRef.current = true;
      setStatus('syncing');
      setErrorMessage(null);

      try {
        // 1. Pull latest changes from server
        const current = stateRef.current;
        const since = forceFullPull ? 0 : current.serverVersion;
        const pulled = await pullSync(since);

        const afterPullMerged = mergeServerIntoLocal(
          stateRef.current.records,
          stateRef.current.dirtyIds,
          pulled.records,
        );
        const afterPullState: LocalStoreState = {
          records: afterPullMerged.records,
          dirtyIds: afterPullMerged.dirtyIds,
          serverVersion: pulled.version,
          lastSyncedAt: afterPullMerged.dirtyIds.length === 0 ? Date.now() : stateRef.current.lastSyncedAt,
        };
        commitState(afterPullState);

        // 2. Push remaining dirty records (with 409 conflict merge & retry)
        let attempts = 0;
        while (stateRef.current.dirtyIds.length > 0 && attempts < MAX_PUSH_RETRIES) {
          attempts += 1;
          const snapshot = stateRef.current;
          const changes: SyncRecord[] = [];
          const pushedTimestamps = new Map<string, number>();

          for (const id of snapshot.dirtyIds) {
            const rec = snapshot.records[id];
            if (rec) {
              changes.push(rec);
              pushedTimestamps.set(id, rec.updatedAt);
            }
          }

          if (changes.length === 0) {
            commitState({ ...snapshot, dirtyIds: [], lastSyncedAt: Date.now() });
            break;
          }

          const pushRes = await pushSync(snapshot.serverVersion, changes);

          if (pushRes.status === 200) {
            const latest = stateRef.current;
            const remainingDirty = latest.dirtyIds.filter((id) => {
              const pushedTs = pushedTimestamps.get(id);
              if (pushedTs === undefined) return true;
              const currentRec = latest.records[id];
              // Keep dirty if user edited again while request was in flight
              return currentRec !== undefined && currentRec.updatedAt > pushedTs;
            });
            commitState({
              ...latest,
              dirtyIds: remainingDirty,
              serverVersion: pushRes.data.version,
              lastSyncedAt: remainingDirty.length === 0 ? Date.now() : latest.lastSyncedAt,
            });
            if (remainingDirty.length === 0) break;
          } else {
            // 409 Conflict: merge server records into latest local state and update version
            const latest = stateRef.current;
            const merged = mergeServerIntoLocal(
              latest.records,
              latest.dirtyIds,
              pushRes.data.records,
            );
            commitState({
              records: merged.records,
              dirtyIds: merged.dirtyIds,
              serverVersion: pushRes.data.version,
              lastSyncedAt: merged.dirtyIds.length === 0 ? Date.now() : latest.lastSyncedAt,
            });
          }
        }

        if (stateRef.current.dirtyIds.length === 0) {
          setStatus('synced');
        } else {
          setStatus('offline');
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          onUnauthorizedRef.current();
          return;
        }
        const isOffline =
          (typeof navigator !== 'undefined' && !navigator.onLine) ||
          err instanceof TypeError;
        if (isOffline) {
          setStatus('offline');
          setErrorMessage(null);
        } else {
          setStatus('error');
          setErrorMessage(err instanceof Error ? err.message : '同步發生錯誤');
        }
      } finally {
        syncingRef.current = false;
      }
    },
    [commitState],
  );

  const scheduleSync = useCallback(() => {
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
    }
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null;
      void syncNow(false);
    }, 900);
  }, [syncNow]);

  const upsertRecord = useCallback(
    (record: SyncRecord) => {
      const prev = stateRef.current;
      const dirtySet = new Set(prev.dirtyIds);
      dirtySet.add(record.id);
      const next: LocalStoreState = {
        ...prev,
        records: {
          ...prev.records,
          [record.id]: record,
        },
        dirtyIds: Array.from(dirtySet),
      };
      commitState(next);
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setStatus('offline');
      } else {
        scheduleSync();
      }
    },
    [commitState, scheduleSync],
  );

  const deleteRecord = useCallback(
    (id: string) => {
      const prev = stateRef.current;
      const existing = prev.records[id];
      if (!existing) return;

      // Never physically remove before sync: write a tombstone with a newer timestamp
      const tombstone: SyncRecord = {
        ...existing,
        deleted: true,
        updatedAt: Math.max(Date.now(), existing.updatedAt + 1),
      };

      const dirtySet = new Set(prev.dirtyIds);
      dirtySet.add(id);
      const next: LocalStoreState = {
        ...prev,
        records: {
          ...prev.records,
          [id]: tombstone,
        },
        dirtyIds: Array.from(dirtySet),
      };
      commitState(next);
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setStatus('offline');
      } else {
        scheduleSync();
      }
    },
    [commitState, scheduleSync],
  );

  const wipeLocalAndReload = useCallback(async () => {
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    clearLocalStore();
    const empty = createEmptyStoreState();
    stateRef.current = empty;
    setState(empty);
    await syncNow(true);
  }, [syncNow]);

  // Initial pull/push on mount
  useEffect(() => {
    void syncNow(false);
  }, [syncNow]);

  // Online / offline + keepalive flush on pagehide & visibilitychange hidden
  useEffect(() => {
    const flushWithKeepalive = () => {
      const current = stateRef.current;
      if (current.dirtyIds.length === 0) return;
      const changes = current.dirtyIds
        .map((id) => current.records[id])
        .filter((r): r is SyncRecord => Boolean(r));
      if (changes.length === 0) return;

      const body = JSON.stringify({
        baseVersion: current.serverVersion,
        changes,
      });
      if (new TextEncoder().encode(body).byteLength > KEEPALIVE_MAX_BYTES) {
        return;
      }

      try {
        void fetch('/api/sync', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body,
          keepalive: true,
        });
      } catch {
        // ignore keepalive failure; dirtyIds remain persisted in localStorage
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushWithKeepalive();
      }
    };

    const handleOnline = () => {
      void syncNow(false);
    };

    const handleOffline = () => {
      setStatus('offline');
    };

    window.addEventListener('pagehide', flushWithKeepalive);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('pagehide', flushWithKeepalive);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
      }
    };
  }, [syncNow]);

  return {
    state,
    status,
    errorMessage,
    upsertRecord,
    deleteRecord,
    syncNow,
    wipeLocalAndReload,
  };
}
