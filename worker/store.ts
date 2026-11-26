import { DurableObject } from 'cloudflare:workers';
import { mergeRecord } from '../shared/merge';
import type { BackupSummary, RecordKind, SyncPullResponse, SyncRecord } from '../shared/types';
import { AUTO_BACKUP_INTERVAL_MS, MAX_BACKUPS } from './store-memory';
import type {
  StoreBackend,
  StoreClearResult,
  StorePushResult,
  StoreRestoreResult,
} from './types';

interface RecordRow {
  [key: string]: SqlStorageValue;
  id: string;
  kind: string;
  updated_at: number;
  deleted: number;
  data: string;
}

interface BackupRow {
  [key: string]: SqlStorageValue;
  id: number;
  created_at: number;
  version: number;
  payload: string;
}

interface MetaRow {
  [key: string]: SqlStorageValue;
  value: string;
}

function rowToRecord(row: RecordRow): SyncRecord {
  return {
    id: row.id,
    kind: row.kind as RecordKind,
    updatedAt: Number(row.updated_at),
    deleted: Number(row.deleted) === 1,
    data: JSON.parse(row.data),
  } as SyncRecord;
}

export class ShineStore extends DurableObject {
  private initialized = false;

  private ensureSchema(): void {
    if (this.initialized) return;
    const sql = this.ctx.storage.sql;
    sql.exec(`
      CREATE TABLE IF NOT EXISTS records (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        deleted INTEGER NOT NULL,
        data TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS record_versions (
        id TEXT PRIMARY KEY,
        version INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS backups (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at INTEGER NOT NULL,
        version INTEGER NOT NULL,
        payload TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_record_versions_version ON record_versions(version);
    `);
    sql.exec(`INSERT OR IGNORE INTO meta (key, value) VALUES ('version', '0')`);
    this.initialized = true;
  }

  private getVersion(): number {
    const rows = this.ctx.storage.sql
      .exec<MetaRow>(`SELECT value FROM meta WHERE key = 'version'`)
      .toArray();
    return rows.length > 0 ? Number(rows[0]!.value) : 0;
  }

  private setVersion(version: number): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO meta (key, value) VALUES ('version', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      String(version),
    );
  }

  private getAllRecords(): SyncRecord[] {
    const rows = this.ctx.storage.sql
      .exec<RecordRow>(`SELECT id, kind, updated_at, deleted, data FROM records`)
      .toArray();
    return rows.map(rowToRecord);
  }

  private getRecordsSince(since: number): SyncRecord[] {
    if (since <= 0) {
      return this.getAllRecords();
    }
    const rows = this.ctx.storage.sql
      .exec<RecordRow>(
        `SELECT r.id, r.kind, r.updated_at, r.deleted, r.data
         FROM records r
         INNER JOIN record_versions rv ON rv.id = r.id
         WHERE rv.version > ?`,
        since,
      )
      .toArray();
    return rows.map(rowToRecord);
  }

  private upsertRecord(rec: SyncRecord, serverVersion: number): void {
    const sql = this.ctx.storage.sql;
    sql.exec(
      `INSERT INTO records (id, kind, updated_at, deleted, data)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         kind = excluded.kind,
         updated_at = excluded.updated_at,
         deleted = excluded.deleted,
         data = excluded.data`,
      rec.id,
      rec.kind,
      rec.updatedAt,
      rec.deleted ? 1 : 0,
      JSON.stringify(rec.data),
    );
    sql.exec(
      `INSERT INTO record_versions (id, version)
       VALUES (?, ?)
       ON CONFLICT(id) DO UPDATE SET version = excluded.version`,
      rec.id,
      serverVersion,
    );
  }

  private createSnapshot(nowMs: number, currentVersion: number): void {
    const allRecords = this.getAllRecords();
    const sql = this.ctx.storage.sql;
    sql.exec(
      `INSERT INTO backups (created_at, version, payload) VALUES (?, ?, ?)`,
      nowMs,
      currentVersion,
      JSON.stringify(allRecords),
    );
    sql.exec(
      `DELETE FROM backups
       WHERE id NOT IN (
         SELECT id FROM backups ORDER BY id DESC LIMIT ?
       )`,
      MAX_BACKUPS,
    );
  }

  private maybeAutoBackup(nowMs: number, currentVersion: number): void {
    const sql = this.ctx.storage.sql;
    const countRow = sql
      .exec<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM records`)
      .toArray()[0];
    if (!countRow || Number(countRow.cnt) === 0) return;

    const latestRows = sql
      .exec<{ created_at: number }>(
        `SELECT created_at FROM backups ORDER BY id DESC LIMIT 1`,
      )
      .toArray();
    if (
      latestRows.length === 0 ||
      nowMs - Number(latestRows[0]!.created_at) >= AUTO_BACKUP_INTERVAL_MS
    ) {
      this.createSnapshot(nowMs, currentVersion);
    }
  }

  private handlePull(since: number): SyncPullResponse {
    this.ensureSchema();
    const safeSince = Number.isFinite(since) && since > 0 ? Math.floor(since) : 0;
    const version = this.getVersion();
    const records = this.getRecordsSince(safeSince);
    return { version, records };
  }

  private handlePush(
    baseVersion: number,
    changes: SyncRecord[],
    nowMs = Date.now(),
  ): StorePushResult {
    this.ensureSchema();
    return this.ctx.storage.transactionSync(() => {
      const prevVersion = this.getVersion();
      if (changes.length > 0) {
        this.maybeAutoBackup(nowMs, prevVersion);
      }

      const winners: SyncRecord[] = [];
      for (const incoming of changes) {
        const existingRows = this.ctx.storage.sql
          .exec<RecordRow>(
            `SELECT id, kind, updated_at, deleted, data FROM records WHERE id = ?`,
            incoming.id,
          )
          .toArray();
        const existing = existingRows.length > 0 ? rowToRecord(existingRows[0]!) : undefined;
        const merged = mergeRecord(existing, incoming);
        if (merged.changed) {
          winners.push(merged.record);
        }
      }

      let nextVersion = prevVersion;
      if (winners.length > 0) {
        nextVersion = prevVersion + 1;
        this.setVersion(nextVersion);
        for (const rec of winners) {
          this.upsertRecord(rec, nextVersion);
        }
      }

      if (baseVersion !== prevVersion) {
        const serverRecords = this.getRecordsSince(baseVersion);
        return {
          status: 409 as const,
          version: nextVersion,
          records: serverRecords,
        };
      }

      return {
        status: 200 as const,
        version: nextVersion,
      };
    });
  }

  private handleListBackups(): BackupSummary[] {
    this.ensureSchema();
    const rows = this.ctx.storage.sql
      .exec<BackupRow>(
        `SELECT id, created_at, version, payload FROM backups ORDER BY id DESC LIMIT ?`,
        MAX_BACKUPS,
      )
      .toArray();
    return rows.map((row) => {
      let count = 0;
      try {
        const parsed = JSON.parse(row.payload) as SyncRecord[];
        if (Array.isArray(parsed)) {
          count = parsed.filter((r) => !r.deleted).length;
        }
      } catch {
        count = 0;
      }
      return {
        id: Number(row.id),
        createdAt: Number(row.created_at),
        version: Number(row.version),
        count,
      };
    });
  }

  private handleRestoreBackup(backupId: number, nowMs = Date.now()): StoreRestoreResult {
    this.ensureSchema();
    return this.ctx.storage.transactionSync(() => {
      const rows = this.ctx.storage.sql
        .exec<BackupRow>(
          `SELECT id, created_at, version, payload FROM backups WHERE id = ?`,
          backupId,
        )
        .toArray();
      if (rows.length === 0) {
        return { ok: false as const, notFound: true as const };
      }

      const prevVersion = this.getVersion();
      this.createSnapshot(nowMs, prevVersion);

      const backupRecords = JSON.parse(rows[0]!.payload) as SyncRecord[];
      const backupIds = new Set(backupRecords.map((r) => r.id));
      const existingRecords = this.getAllRecords();
      const existingById = new Map(existingRecords.map((r) => [r.id, r]));

      const nextVersion = prevVersion + 1;
      this.setVersion(nextVersion);

      for (const existing of existingRecords) {
        if (!backupIds.has(existing.id)) {
          this.upsertRecord(
            {
              ...existing,
              deleted: true,
              updatedAt: Math.max(existing.updatedAt + 1, nowMs),
            },
            nextVersion,
          );
        }
      }

      let restoredCount = 0;
      for (const rec of backupRecords) {
        const existing = existingById.get(rec.id);
        const bumpedUpdatedAt = Math.max(
          rec.updatedAt,
          existing ? existing.updatedAt + 1 : 0,
          nowMs,
        );
        const restored: SyncRecord = {
          ...rec,
          updatedAt: bumpedUpdatedAt,
        };
        this.upsertRecord(restored, nextVersion);
        if (!restored.deleted) {
          restoredCount += 1;
        }
      }

      return {
        ok: true as const,
        version: nextVersion,
        restoredCount,
      };
    });
  }

  private handleClearCloud(nowMs = Date.now()): StoreClearResult {
    this.ensureSchema();
    return this.ctx.storage.transactionSync(() => {
      const prevVersion = this.getVersion();
      this.createSnapshot(nowMs, prevVersion);

      const allRecords = this.getAllRecords();
      const nextVersion = prevVersion + 1;
      this.setVersion(nextVersion);

      let clearedCount = 0;
      for (const rec of allRecords) {
        if (!rec.deleted) clearedCount += 1;
        this.upsertRecord(
          {
            ...rec,
            deleted: true,
            updatedAt: Math.max(rec.updatedAt + 1, nowMs),
          },
          nextVersion,
        );
      }

      return {
        ok: true as const,
        version: nextVersion,
        clearedCount,
      };
    });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (request.method === 'GET' && pathname === '/pull') {
      const since = Number(url.searchParams.get('since') ?? '0');
      const result = this.handlePull(since);
      return Response.json(result);
    }

    if (request.method === 'POST' && pathname === '/push') {
      const body = (await request.json()) as {
        baseVersion: number;
        changes: SyncRecord[];
        nowMs?: number;
      };
      const result = this.handlePush(body.baseVersion, body.changes, body.nowMs);
      return Response.json(result);
    }

    if (request.method === 'GET' && pathname === '/backups') {
      const result = this.handleListBackups();
      return Response.json(result);
    }

    const restoreMatch = pathname.match(/^\/backups\/(\d+)\/restore$/);
    if (request.method === 'POST' && restoreMatch) {
      const id = Number(restoreMatch[1]);
      const result = this.handleRestoreBackup(id);
      return Response.json(result);
    }

    if (request.method === 'POST' && pathname === '/clear') {
      const result = this.handleClearCloud();
      return Response.json(result);
    }

    return new Response('Not found', { status: 404 });
  }
}

export function createDoStoreClient(namespace: DurableObjectNamespace): StoreBackend {
  const getStub = () => namespace.get(namespace.idFromName('default'));

  return {
    async pull(since: number): Promise<SyncPullResponse> {
      const res = await getStub().fetch(`https://store.internal/pull?since=${Math.max(0, Math.floor(since))}`);
      return (await res.json()) as SyncPullResponse;
    },
    async push(baseVersion: number, changes: SyncRecord[], nowMs?: number): Promise<StorePushResult> {
      const res = await getStub().fetch('https://store.internal/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseVersion, changes, nowMs }),
      });
      return (await res.json()) as StorePushResult;
    },
    async listBackups(): Promise<BackupSummary[]> {
      const res = await getStub().fetch('https://store.internal/backups');
      return (await res.json()) as BackupSummary[];
    },
    async restoreBackup(backupId: number): Promise<StoreRestoreResult> {
      const res = await getStub().fetch(`https://store.internal/backups/${backupId}/restore`, {
        method: 'POST',
      });
      return (await res.json()) as StoreRestoreResult;
    },
    async clearCloud(): Promise<StoreClearResult> {
      const res = await getStub().fetch('https://store.internal/clear', {
        method: 'POST',
      });
      return (await res.json()) as StoreClearResult;
    },
  };
}
