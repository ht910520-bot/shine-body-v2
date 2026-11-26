import {
  DEFAULT_DAILY_KCAL_TARGET,
  SETTING_IDS,
  type ExerciseRecord,
  type MealRecord,
  type SettingRecord,
  type SyncRecord,
  type WeightRecord,
} from '../../shared/types';

export const LOCAL_STORE_KEY = 'shine-body-v2:store:v1';

export interface LocalStoreState {
  records: Record<string, SyncRecord>;
  dirtyIds: string[];
  serverVersion: number;
  lastSyncedAt: number | null;
}

export function createEmptyStoreState(): LocalStoreState {
  return {
    records: {},
    dirtyIds: [],
    serverVersion: 0,
    lastSyncedAt: null,
  };
}

export function loadLocalStore(): LocalStoreState {
  try {
    const raw = window.localStorage.getItem(LOCAL_STORE_KEY);
    if (!raw) return createEmptyStoreState();
    const parsed = JSON.parse(raw) as Partial<LocalStoreState>;
    const records =
      parsed.records && typeof parsed.records === 'object' ? parsed.records : {};
    const dirtyIds = Array.isArray(parsed.dirtyIds)
      ? parsed.dirtyIds.filter((id): id is string => typeof id === 'string')
      : [];
    const serverVersion =
      typeof parsed.serverVersion === 'number' &&
      Number.isSafeInteger(parsed.serverVersion) &&
      parsed.serverVersion >= 0
        ? parsed.serverVersion
        : 0;
    const lastSyncedAt =
      typeof parsed.lastSyncedAt === 'number' && Number.isFinite(parsed.lastSyncedAt)
        ? parsed.lastSyncedAt
        : null;
    return { records, dirtyIds, serverVersion, lastSyncedAt };
  } catch {
    return createEmptyStoreState();
  }
}

export function saveLocalStore(state: LocalStoreState): void {
  try {
    window.localStorage.setItem(LOCAL_STORE_KEY, JSON.stringify(state));
  } catch {
    // Storage quota exceeded or unavailable; ignore to avoid crashing UI
  }
}

export function clearLocalStore(): void {
  try {
    window.localStorage.removeItem(LOCAL_STORE_KEY);
  } catch {
    // ignore
  }
}

export function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function selectActiveWeights(records: Record<string, SyncRecord>): WeightRecord[] {
  return Object.values(records)
    .filter((r): r is WeightRecord => r.kind === 'weight' && !r.deleted)
    .sort((a, b) => {
      if (a.data.date !== b.data.date) {
        return a.data.date < b.data.date ? 1 : -1; // newest date first
      }
      return b.updatedAt - a.updatedAt;
    });
}

export function selectActiveMealsByDate(
  records: Record<string, SyncRecord>,
  date: string,
): MealRecord[] {
  return Object.values(records)
    .filter((r): r is MealRecord => r.kind === 'meal' && !r.deleted && r.data.date === date)
    .sort((a, b) => a.updatedAt - b.updatedAt);
}

export function selectActiveExercisesByDate(
  records: Record<string, SyncRecord>,
  date: string,
): ExerciseRecord[] {
  return Object.values(records)
    .filter(
      (r): r is ExerciseRecord => r.kind === 'exercise' && !r.deleted && r.data.date === date,
    )
    .sort((a, b) => a.updatedAt - b.updatedAt);
}

export function selectSettings(records: Record<string, SyncRecord>): {
  dailyKcalTarget: number;
  goalWeightKg: number | null;
} {
  let dailyKcalTarget = DEFAULT_DAILY_KCAL_TARGET;
  let goalWeightKg: number | null = null;

  const kcalRec = records[SETTING_IDS.dailyKcalTarget];
  if (
    kcalRec &&
    kcalRec.kind === 'setting' &&
    !kcalRec.deleted &&
    kcalRec.data.key === 'dailyKcalTarget' &&
    typeof kcalRec.data.value === 'number'
  ) {
    dailyKcalTarget = kcalRec.data.value;
  }

  const goalRec = records[SETTING_IDS.goalWeightKg];
  if (
    goalRec &&
    goalRec.kind === 'setting' &&
    !goalRec.deleted &&
    goalRec.data.key === 'goalWeightKg'
  ) {
    goalWeightKg = goalRec.data.value;
  }

  // Fallback scan in case a setting was stored under a different UUID
  for (const rec of Object.values(records)) {
    if (rec.kind !== 'setting' || rec.deleted) continue;
    const s = rec as SettingRecord;
    if (s.data.key === 'dailyKcalTarget' && typeof s.data.value === 'number') {
      if (!kcalRec || s.updatedAt > kcalRec.updatedAt) {
        dailyKcalTarget = s.data.value;
      }
    }
    if (s.data.key === 'goalWeightKg') {
      if (!goalRec || s.updatedAt > goalRec.updatedAt) {
        goalWeightKg = s.data.value;
      }
    }
  }

  return { dailyKcalTarget, goalWeightKg };
}
