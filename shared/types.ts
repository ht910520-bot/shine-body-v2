export type RecordKind = 'weight' | 'meal' | 'exercise' | 'setting';

export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack';

export type ExerciseType = 'brisk_walk' | 'run' | 'yoga' | 'other';

export type SettingKey = 'dailyKcalTarget' | 'goalWeightKg';

export interface WeightData {
  date: string; // YYYY-MM-DD
  kg: number; // 25..300
  note?: string;
}

export interface MealData {
  date: string; // YYYY-MM-DD
  mealType: MealType;
  name: string;
  calories: number;
  protein?: number;
  carbs?: number;
  fat?: number;
  note?: string;
}

export interface ExerciseData {
  date: string; // YYYY-MM-DD
  exerciseType: ExerciseType;
  minutes: number;
  calories: number;
  note?: string;
}

export interface SettingData {
  key: SettingKey;
  value: number | null;
}

export interface BaseSyncRecord<K extends RecordKind, D> {
  id: string;
  kind: K;
  updatedAt: number; // ms epoch
  deleted: boolean;
  data: D;
}

export type WeightRecord = BaseSyncRecord<'weight', WeightData>;
export type MealRecord = BaseSyncRecord<'meal', MealData>;
export type ExerciseRecord = BaseSyncRecord<'exercise', ExerciseData>;
export type SettingRecord = BaseSyncRecord<'setting', SettingData>;

export type SyncRecord = WeightRecord | MealRecord | ExerciseRecord | SettingRecord;

export const SETTING_IDS: Record<SettingKey, string> = {
  dailyKcalTarget: '00000000-0000-4000-8000-000000000001',
  goalWeightKg: '00000000-0000-4000-8000-000000000002',
};

export const DEFAULT_DAILY_KCAL_TARGET = 1800;

export const MEAL_TYPE_ORDER: MealType[] = ['breakfast', 'lunch', 'dinner', 'snack'];

export const MEAL_TYPE_LABELS: Record<MealType, string> = {
  breakfast: '早餐',
  lunch: '午餐',
  dinner: '晚餐',
  snack: '點心',
};

export const EXERCISE_TYPE_ORDER: ExerciseType[] = ['brisk_walk', 'run', 'yoga', 'other'];

export const EXERCISE_TYPE_LABELS: Record<ExerciseType, string> = {
  brisk_walk: '快走',
  run: '跑步',
  yoga: '瑜伽',
  other: '其他',
};

export const EXERCISE_MET_VALUES: Record<ExerciseType, number> = {
  brisk_walk: 4.3,
  run: 8.3,
  yoga: 3.0,
  other: 4.5,
};

export type AiConfidence = 'high' | 'medium' | 'low';

export interface AiFoodItem {
  name: string;
  grams: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}

export interface AiFoodAnalysis {
  name: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  confidence: AiConfidence;
  notes: string;
  items?: AiFoodItem[];
}

export interface SyncPullResponse {
  version: number;
  records: SyncRecord[];
}

export interface SyncPushRequest {
  baseVersion: number;
  changes: SyncRecord[];
}

export interface SyncPushSuccessResponse {
  version: number;
}

export interface SyncPushConflictResponse {
  version: number;
  records: SyncRecord[];
}

export interface BackupSummary {
  id: number;
  createdAt: number;
  version: number;
  count: number;
}

export interface HealthResponse {
  ok: true;
  name: 'shine-body-v2';
  time: string;
}
