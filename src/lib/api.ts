import type {
  AiFoodAnalysis,
  BackupSummary,
  SyncPullResponse,
  SyncPushConflictResponse,
  SyncPushSuccessResponse,
  SyncRecord,
} from '../../shared/types';

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function parseErrorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    if (body && typeof body.error === 'string' && body.error.trim()) {
      return body.error;
    }
  } catch {
    // ignore JSON parse errors
  }
  return `請求失敗（${res.status}）`;
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: 'same-origin',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    throw new ApiError(res.status, await parseErrorMessage(res));
  }
  return (await res.json()) as T;
}

export async function loginWithCode(code: string): Promise<void> {
  await apiFetch<{ ok: true }>('/api/login', {
    method: 'POST',
    body: JSON.stringify({ code }),
  });
}

export async function logoutSession(): Promise<void> {
  await apiFetch<{ ok: true }>('/api/logout', {
    method: 'POST',
  });
}

export async function checkSession(): Promise<boolean> {
  try {
    await apiFetch<{ ok: true; authenticated: true }>('/api/session', {
      method: 'GET',
    });
    return true;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      return false;
    }
    // Offline or network error: allow working offline with cached data
    return true;
  }
}

export async function pullSync(since: number): Promise<SyncPullResponse> {
  return apiFetch<SyncPullResponse>(`/api/sync?since=${Math.max(0, Math.floor(since))}`, {
    method: 'GET',
  });
}

export type PushSyncResult =
  | { status: 200; data: SyncPushSuccessResponse }
  | { status: 409; data: SyncPushConflictResponse };

export async function pushSync(
  baseVersion: number,
  changes: SyncRecord[],
): Promise<PushSyncResult> {
  const res = await fetch('/api/sync', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ baseVersion, changes }),
  });

  if (res.status === 409) {
    const data = (await res.json()) as SyncPushConflictResponse;
    return { status: 409, data };
  }

  if (!res.ok) {
    throw new ApiError(res.status, await parseErrorMessage(res));
  }

  const data = (await res.json()) as SyncPushSuccessResponse;
  return { status: 200, data };
}

export async function fetchBackups(): Promise<BackupSummary[]> {
  const res = await apiFetch<{ backups: BackupSummary[] }>('/api/backups', {
    method: 'GET',
  });
  return res.backups;
}

export async function restoreServerBackup(
  backupId: number,
): Promise<{ ok: true; version: number; restoredCount: number }> {
  return apiFetch<{ ok: true; version: number; restoredCount: number }>(
    `/api/backups/${backupId}/restore`,
    { method: 'POST' },
  );
}

export async function clearCloudData(
  confirm: string,
): Promise<{ ok: true; version: number; clearedCount: number }> {
  return apiFetch<{ ok: true; version: number; clearedCount: number }>('/api/clear-cloud', {
    method: 'POST',
    body: JSON.stringify({ confirm }),
  });
}

export async function analyzeFoodByPhoto(
  imageBase64: string,
  hint?: string,
): Promise<AiFoodAnalysis> {
  return apiFetch<AiFoodAnalysis>('/api/analyze-food', {
    method: 'POST',
    body: JSON.stringify({ imageBase64, hint: hint?.trim() || undefined }),
  });
}

export async function analyzeFoodByText(description: string): Promise<AiFoodAnalysis> {
  return apiFetch<AiFoodAnalysis>('/api/analyze-text', {
    method: 'POST',
    body: JSON.stringify({ description }),
  });
}
