import type {
  BackupSummary,
  SyncPullResponse,
  SyncRecord,
} from '../shared/types';

export interface RateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface AiChatMessageContentPart {
  type: 'text' | 'image_url';
  text?: string;
  image_url?: {
    url: string;
  };
}

export interface AiChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | AiChatMessageContentPart[];
}

export interface AiRunInput {
  messages: AiChatMessage[];
  max_tokens?: number;
  temperature?: number;
}

export interface AiRunResponse {
  response?: string;
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }>;
    };
  }>;
}

export interface AiBinding {
  run(model: string, input: AiRunInput): Promise<AiRunResponse | string>;
}

export interface Env {
  ASSETS: Fetcher;
  AI: AiBinding;
  STORE: DurableObjectNamespace;
  LOGIN_LIMITER: RateLimitBinding;
  AI_LIMITER: RateLimitBinding;
  VISION_MODEL: string;
  VISION_FALLBACK_MODELS: string;
  TEXT_MODEL: string;
  APP_ACCESS_CODE: string;
  SESSION_SECRET: string;
}

export type StorePushResult =
  | {
      status: 200;
      version: number;
    }
  | {
      status: 409;
      version: number;
      records: SyncRecord[];
    };

export type StoreRestoreResult =
  | {
      ok: true;
      version: number;
      restoredCount: number;
    }
  | {
      ok: false;
      notFound: true;
    };

export interface StoreClearResult {
  ok: true;
  version: number;
  clearedCount: number;
}

export interface StoreBackend {
  pull(since: number): Promise<SyncPullResponse>;
  push(baseVersion: number, changes: SyncRecord[], nowMs?: number): Promise<StorePushResult>;
  listBackups(): Promise<BackupSummary[]>;
  restoreBackup(backupId: number, nowMs?: number): Promise<StoreRestoreResult>;
  clearCloud(nowMs?: number): Promise<StoreClearResult>;
}
