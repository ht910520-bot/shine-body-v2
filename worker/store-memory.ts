import { mergeRecord } from '../shared/merge';
import type { BackupSummary, SyncPullResponse, SyncRecord } from '../shared/types';
import type {
  StoreBackend,
  StoreClearResult,
  StorePushResult,
  StoreRestoreResult,
} from './types';

export const AUTO_BACKUP_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours
export const MAX_BACKUPS = 30;

interface StoredRecord {
  record: SyncRecord;
  serverVersion: number;
}

interface StoredBackup {
  id: number;
  createdAt: number;
  version: number;
  payload: SyncRecord[];
}

function cloneRecord(rec: SyncRecord): SyncRecord {
  return JSON.parse(JSON.stringify(rec)) as SyncRecord;
}

/**
 * In-memory StoreBackend matching ShineStore's exact semantics for unit tests.
 */
export class MemoryShineStore implements StoreBackend {
  private version = 0;
  private records = new Map<string, StoredRecord>();
  private backups: StoredBackup[] = [];
  private nextBackupId = 1;

  private snapshot(nowMs: number): void {
    const payload = Array.from(this.records.values()).map((entry) => cloneRecord(entry.record));
    this.backups.push({
      id: this.nextBackupId++,
      createdAt: nowMs,
      version: this.version,
      payload,
    });
    if (this.backups.length > MAX_BACKUPS) {
      this.backups.splice(0, this.backups.length - MAX_BACKUPS);
    }
  }

  private maybeAutoBackup(nowMs: number): void {
    if (this.records.size === 0) return;
    const latest = this.backups[this.backups.length - 1];
    if (!latest || nowMs - latest.createdAt >= AUTO_BACKUP_INTERVAL_MS) {
      this.snapshot(nowMs);
    }
  }

  async pull(since: number): Promise<SyncPullResponse> {
    const safeSince = Number.isFinite(since) && since > 0 ? Math.floor(since) : 0;
    const result: SyncRecord[] = [];
    for (const entry of this.records.values()) {
      if (safeSince === 0 || entry.serverVersion > safeSince) {
        result.push(cloneRecord(entry.record));
      }
    }
    return { version: this.version, records: result };
  }

  async push(
    baseVersion: number,
    changes: SyncRecord[],
    nowMs = Date.now(),
  ): Promise<StorePushResult> {
    const prevVersion = this.version;

    if (changes.length > 0) {
      this.maybeAutoBackup(nowMs);
    }

    const winners: SyncRecord[] = [];
    for (const incoming of changes) {
      const existing = this.records.get(incoming.id)?.record;
      const merged = mergeRecord(existing, incoming);
      if (merged.changed) {
        winners.push(cloneRecord(merged.record));
      }
    }

    if (winners.length > 0) {
      this.version += 1;
      for (const rec of winners) {
        this.records.set(rec.id, { record: rec, serverVersion: this.version });
      }
    }

    if (baseVersion !== prevVersion) {
      const sinceRecords: SyncRecord[] = [];
      for (const entry of this.records.values()) {
        if (baseVersion === 0 || entry.serverVersion > baseVersion) {
          sinceRecords.push(cloneRecord(entry.record));
        }
      }
      return {
        status: 409,
        version: this.version,
        records: sinceRecords,
      };
    }

    return {
      status: 200,
      version: this.version,
    };
  }

  async listBackups(): Promise<BackupSummary[]> {
    return [...this.backups]
      .reverse()
      .map((b) => ({
        id: b.id,
        createdAt: b.createdAt,
        version: b.version,
        count: b.payload.filter((r) => !r.deleted).length,
      }));
  }

  async restoreBackup(backupId: number, nowMs = Date.now()): Promise<StoreRestoreResult> {
    const target = this.backups.find((b) => b.id === backupId);
    if (!target) {
      return { ok: false, notFound: true };
    }

    // Always snapshot current state first
    this.snapshot(nowMs);

    this.version += 1;
    const backupMap = new Map<string, SyncRecord>();
    for (const rec of target.payload) {
      backupMap.set(rec.id, rec);
    }

    // Tombstone records not present in the backup so other devices converge
    for (const [id, existing] of this.records.entries()) {
      if (!backupMap.has(id)) {
        const nextUpdatedAt = Math.max(existing.record.updatedAt + 1, nowMs);
        this.records.set(id, {
          record: {
            ...cloneRecord(existing.record),
            deleted: true,
            updatedAt: nextUpdatedAt,
          },
          serverVersion: this.version,
        });
      }
    }

    // Restore records from backup with bumped timestamp so LWW accepts the restore
    let restoredCount = 0;
    for (const rec of target.payload) {
      const existing = this.records.get(rec.id)?.record;
      const bumpedUpdatedAt = Math.max(
        rec.updatedAt,
        existing ? existing.updatedAt + 1 : 0,
        nowMs,
      );
      const restored: SyncRecord = {
        ...cloneRecord(rec),
        updatedAt: bumpedUpdatedAt,
      };
      this.records.set(rec.id, {
        record: restored,
        serverVersion: this.version,
      });
      if (!restored.deleted) {
        restoredCount += 1;
      }
    }

    return {
      ok: true,
      version: this.version,
      restoredCount,
    };
  }

  async clearCloud(nowMs = Date.now()): Promise<StoreClearResult> {
    // Always snapshot current state before clear
    this.snapshot(nowMs);

    this.version += 1;
    let clearedCount = 0;
    for (const [id, entry] of this.records.entries()) {
      if (!entry.record.deleted) {
        clearedCount += 1;
      }
      const nextUpdatedAt = Math.max(entry.record.updatedAt + 1, nowMs);
      this.records.set(id, {
        record: {
          ...cloneRecord(entry.record),
          deleted: true,
          updatedAt: nextUpdatedAt,
        },
        serverVersion: this.version,
      });
    }

    return {
      ok: true,
      version: this.version,
      clearedCount,
    };
  }
}
