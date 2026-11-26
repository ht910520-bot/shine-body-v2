import {
  EXERCISE_MET_VALUES,
  EXERCISE_TYPE_ORDER,
  MEAL_TYPE_ORDER,
  type AiConfidence,
  type AiFoodAnalysis,
  type AiFoodItem,
  type ExerciseData,
  type ExerciseType,
  type MealData,
  type MealType,
  type RecordKind,
  type SettingData,
  type SettingKey,
  type SyncPushRequest,
  type SyncRecord,
  type WeightData,
} from './types';

export const MAX_SYNC_RECORDS = 5000;
export const MAX_SYNC_BODY_BYTES = 256 * 1024;
export const MAX_IMAGE_BASE64_BYTES = Math.floor(1.5 * 1024 * 1024);
export const MAX_AI_TEXT_LENGTH = 500;
export const MAX_AI_HINT_LENGTH = 200;
export const CLEAR_CLOUD_CONFIRM_TEXT = '清除雲端';

const VALID_KINDS = new Set<RecordKind>(['weight', 'meal', 'exercise', 'setting']);
const VALID_MEAL_TYPES = new Set<MealType>(MEAL_TYPE_ORDER);
const VALID_EXERCISE_TYPES = new Set<ExerciseType>(EXERCISE_TYPE_ORDER);
const VALID_SETTING_KEYS = new Set<SettingKey>(['dailyKcalTarget', 'goalWeightKg']);

const ID_REGEX = /^[A-Za-z0-9_-]{1,128}$/;
const DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidDateString(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = DATE_REGEX.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function isValidWeightKg(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 25 && value <= 300;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isOptionalString(value: unknown, maxLen: number): value is string | undefined {
  if (value === undefined) return true;
  return typeof value === 'string' && value.length <= maxLen;
}

function isOptionalNonNegativeNumber(
  value: unknown,
  max: number,
): value is number | undefined {
  if (value === undefined) return true;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max;
}

function validateWeightData(
  data: unknown,
  deleted: boolean,
): { ok: true; data: WeightData } | { ok: false; error: string } {
  if (!isPlainObject(data)) {
    return { ok: false, error: 'weight data must be an object' };
  }
  if (deleted && Object.keys(data).length === 0) {
    return { ok: true, data: { date: '1970-01-01', kg: 60 } };
  }
  if (!isValidDateString(data.date)) {
    return { ok: false, error: 'invalid weight date' };
  }
  if (!isValidWeightKg(data.kg)) {
    return { ok: false, error: 'weight kg must be between 25 and 300' };
  }
  if (!isOptionalString(data.note, 300)) {
    return { ok: false, error: 'invalid weight note' };
  }
  const clean: WeightData = {
    date: data.date,
    kg: Math.round(data.kg * 10) / 10,
  };
  if (data.note !== undefined && data.note.trim() !== '') {
    clean.note = data.note.trim();
  }
  return { ok: true, data: clean };
}

function validateMealData(
  data: unknown,
  deleted: boolean,
): { ok: true; data: MealData } | { ok: false; error: string } {
  if (!isPlainObject(data)) {
    return { ok: false, error: 'meal data must be an object' };
  }
  if (deleted && Object.keys(data).length === 0) {
    return {
      ok: true,
      data: { date: '1970-01-01', mealType: 'breakfast', name: '', calories: 0 },
    };
  }
  if (!isValidDateString(data.date)) {
    return { ok: false, error: 'invalid meal date' };
  }
  if (typeof data.mealType !== 'string' || !VALID_MEAL_TYPES.has(data.mealType as MealType)) {
    return { ok: false, error: 'invalid mealType' };
  }
  if (typeof data.name !== 'string' || data.name.trim().length === 0 || data.name.length > 120) {
    return { ok: false, error: 'invalid meal name' };
  }
  if (
    typeof data.calories !== 'number' ||
    !Number.isFinite(data.calories) ||
    data.calories < 0 ||
    data.calories > 10000
  ) {
    return { ok: false, error: 'invalid meal calories' };
  }
  if (!isOptionalNonNegativeNumber(data.protein, 1000)) {
    return { ok: false, error: 'invalid protein' };
  }
  if (!isOptionalNonNegativeNumber(data.carbs, 1000)) {
    return { ok: false, error: 'invalid carbs' };
  }
  if (!isOptionalNonNegativeNumber(data.fat, 1000)) {
    return { ok: false, error: 'invalid fat' };
  }
  if (!isOptionalString(data.note, 300)) {
    return { ok: false, error: 'invalid meal note' };
  }

  const clean: MealData = {
    date: data.date,
    mealType: data.mealType as MealType,
    name: data.name.trim(),
    calories: Math.round(data.calories),
  };
  if (data.protein !== undefined) clean.protein = Math.round(data.protein * 10) / 10;
  if (data.carbs !== undefined) clean.carbs = Math.round(data.carbs * 10) / 10;
  if (data.fat !== undefined) clean.fat = Math.round(data.fat * 10) / 10;
  if (data.note !== undefined && data.note.trim() !== '') clean.note = data.note.trim();

  return { ok: true, data: clean };
}

function validateExerciseData(
  data: unknown,
  deleted: boolean,
): { ok: true; data: ExerciseData } | { ok: false; error: string } {
  if (!isPlainObject(data)) {
    return { ok: false, error: 'exercise data must be an object' };
  }
  if (deleted && Object.keys(data).length === 0) {
    return {
      ok: true,
      data: { date: '1970-01-01', exerciseType: 'brisk_walk', minutes: 0, calories: 0 },
    };
  }
  if (!isValidDateString(data.date)) {
    return { ok: false, error: 'invalid exercise date' };
  }
  if (
    typeof data.exerciseType !== 'string' ||
    !VALID_EXERCISE_TYPES.has(data.exerciseType as ExerciseType)
  ) {
    return { ok: false, error: 'invalid exerciseType' };
  }
  if (
    typeof data.minutes !== 'number' ||
    !Number.isFinite(data.minutes) ||
    data.minutes < 1 ||
    data.minutes > 1440
  ) {
    return { ok: false, error: 'invalid exercise minutes' };
  }
  if (
    typeof data.calories !== 'number' ||
    !Number.isFinite(data.calories) ||
    data.calories < 0 ||
    data.calories > 10000
  ) {
    return { ok: false, error: 'invalid exercise calories' };
  }
  if (!isOptionalString(data.note, 300)) {
    return { ok: false, error: 'invalid exercise note' };
  }

  const clean: ExerciseData = {
    date: data.date,
    exerciseType: data.exerciseType as ExerciseType,
    minutes: Math.round(data.minutes),
    calories: Math.round(data.calories),
  };
  if (data.note !== undefined && data.note.trim() !== '') clean.note = data.note.trim();
  return { ok: true, data: clean };
}

function validateSettingData(
  data: unknown,
  deleted: boolean,
): { ok: true; data: SettingData } | { ok: false; error: string } {
  if (!isPlainObject(data)) {
    return { ok: false, error: 'setting data must be an object' };
  }
  if (deleted && Object.keys(data).length === 0) {
    return { ok: true, data: { key: 'dailyKcalTarget', value: null } };
  }
  if (typeof data.key !== 'string' || !VALID_SETTING_KEYS.has(data.key as SettingKey)) {
    return { ok: false, error: 'invalid setting key' };
  }
  const key = data.key as SettingKey;
  if (data.value === null) {
    return { ok: true, data: { key, value: null } };
  }
  if (typeof data.value !== 'number' || !Number.isFinite(data.value)) {
    return { ok: false, error: 'invalid setting value' };
  }
  if (key === 'dailyKcalTarget') {
    if (data.value < 500 || data.value > 10000) {
      return { ok: false, error: 'dailyKcalTarget must be between 500 and 10000' };
    }
    return { ok: true, data: { key, value: Math.round(data.value) } };
  }
  if (key === 'goalWeightKg') {
    if (!isValidWeightKg(data.value)) {
      return { ok: false, error: 'goalWeightKg must be between 25 and 300' };
    }
    return { ok: true, data: { key, value: Math.round(data.value * 10) / 10 } };
  }
  return { ok: false, error: 'unsupported setting key' };
}

export function validateSyncRecord(
  input: unknown,
): { ok: true; record: SyncRecord } | { ok: false; error: string } {
  if (!isPlainObject(input)) {
    return { ok: false, error: 'record must be an object' };
  }
  if (typeof input.id !== 'string' || !ID_REGEX.test(input.id)) {
    return { ok: false, error: 'invalid record id' };
  }
  if (typeof input.kind !== 'string' || !VALID_KINDS.has(input.kind as RecordKind)) {
    return { ok: false, error: 'invalid record kind' };
  }
  if (
    typeof input.updatedAt !== 'number' ||
    !Number.isSafeInteger(input.updatedAt) ||
    input.updatedAt < 0
  ) {
    return { ok: false, error: 'invalid updatedAt' };
  }
  if (typeof input.deleted !== 'boolean') {
    return { ok: false, error: 'deleted must be a boolean' };
  }

  const kind = input.kind as RecordKind;
  if (kind === 'weight') {
    const res = validateWeightData(input.data, input.deleted);
    if (!res.ok) return res;
    return {
      ok: true,
      record: {
        id: input.id,
        kind: 'weight',
        updatedAt: input.updatedAt,
        deleted: input.deleted,
        data: res.data,
      },
    };
  }
  if (kind === 'meal') {
    const res = validateMealData(input.data, input.deleted);
    if (!res.ok) return res;
    return {
      ok: true,
      record: {
        id: input.id,
        kind: 'meal',
        updatedAt: input.updatedAt,
        deleted: input.deleted,
        data: res.data,
      },
    };
  }
  if (kind === 'exercise') {
    const res = validateExerciseData(input.data, input.deleted);
    if (!res.ok) return res;
    return {
      ok: true,
      record: {
        id: input.id,
        kind: 'exercise',
        updatedAt: input.updatedAt,
        deleted: input.deleted,
        data: res.data,
      },
    };
  }
  const res = validateSettingData(input.data, input.deleted);
  if (!res.ok) return res;
  return {
    ok: true,
    record: {
      id: input.id,
      kind: 'setting',
      updatedAt: input.updatedAt,
      deleted: input.deleted,
      data: res.data,
    },
  };
}

export function validateSyncPushRequest(
  input: unknown,
): { ok: true; value: SyncPushRequest } | { ok: false; error: string } {
  if (!isPlainObject(input)) {
    return { ok: false, error: 'payload must be an object' };
  }
  if (
    typeof input.baseVersion !== 'number' ||
    !Number.isSafeInteger(input.baseVersion) ||
    input.baseVersion < 0
  ) {
    return { ok: false, error: 'baseVersion must be a non-negative integer' };
  }
  if (!Array.isArray(input.changes)) {
    return { ok: false, error: 'changes must be an array' };
  }
  if (input.changes.length > MAX_SYNC_RECORDS) {
    return { ok: false, error: `changes exceeds max ${MAX_SYNC_RECORDS} records` };
  }

  const changes: SyncRecord[] = [];
  for (let i = 0; i < input.changes.length; i++) {
    const validated = validateSyncRecord(input.changes[i]);
    if (!validated.ok) {
      return { ok: false, error: `changes[${i}]: ${validated.error}` };
    }
    changes.push(validated.record);
  }

  return {
    ok: true,
    value: {
      baseVersion: input.baseVersion,
      changes,
    },
  };
}

/**
 * Only allow same-origin relative paths:
 * must start with "/" and NOT with "//" or "/\\", no scheme, no control chars; otherwise "/".
 */
export function sanitizeNextRedirect(next: string | null | undefined): string {
  if (!next || typeof next !== 'string') return '/';
  const trimmed = next.trim();
  if (!trimmed.startsWith('/')) return '/';
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return '/';
  if (trimmed.includes('\\')) return '/';
  // Reject ASCII control chars (newline, CR, tab, null)
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return '/';
  }
  // Reject schemes embedded in path prefix like /http:// or javascript:
  const pathBeforeQuery = trimmed.split(/[?#]/, 1)[0] ?? '';
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(pathBeforeQuery)) return '/';
  if (/:\/\//.test(pathBeforeQuery)) return '/';

  try {
    const parsed = new URL(trimmed, 'https://shine.local');
    if (parsed.origin !== 'https://shine.local') return '/';
    if (!parsed.pathname.startsWith('/') || parsed.pathname.startsWith('//')) return '/';
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return '/';
  }
}

export function estimateExerciseCalories(
  type: ExerciseType,
  minutes: number,
  weightKg = 60,
): number {
  const safeMinutes = Math.max(0, Math.min(1440, Number.isFinite(minutes) ? minutes : 0));
  const safeWeight = isValidWeightKg(weightKg) ? weightKg : 60;
  const met = EXERCISE_MET_VALUES[type] ?? EXERCISE_MET_VALUES.other;
  return Math.round(met * safeWeight * (safeMinutes / 60));
}

/**
 * Robustly extract the first JSON object from an LLM text response.
 * Strips markdown code fences and locates the first balanced `{ ... }` block.
 */
export function extractJsonFromModelText(raw: string): unknown {
  if (typeof raw !== 'string') {
    throw new Error('Model response is not a string');
  }

  let cleaned = raw.trim();
  // Strip markdown fenced code blocks if present
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    cleaned = fenceMatch[1].trim();
  }

  const start = cleaned.indexOf('{');
  if (start === -1) {
    throw new Error('No JSON object found in model output');
  }

  let depth = 0;
  let inString = false;
  let escaped = false;
  let end = -1;

  for (let i = start; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }

  if (end === -1) {
    throw new Error('Unterminated JSON object in model output');
  }

  const jsonSlice = cleaned.slice(start, end + 1);
  return JSON.parse(jsonSlice);
}

function clampNumber(value: unknown, min: number, max: number, decimals = 0): number {
  let num = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(num)) num = 0;
  num = Math.max(min, Math.min(max, num));
  const factor = 10 ** decimals;
  return Math.round(num * factor) / factor;
}

function normalizeConfidence(value: unknown): AiConfidence {
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (lower === 'high' || lower.includes('高')) return 'high';
    if (lower === 'low' || lower.includes('低')) return 'low';
    if (lower === 'medium' || lower.includes('中')) return 'medium';
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (value >= 0.75) return 'high';
    if (value <= 0.4) return 'low';
    return 'medium';
  }
  return 'medium';
}

const MAX_AI_FOOD_ITEMS = 20;
const MAX_AI_ITEM_NAME_LENGTH = 60;

function normalizeAiFoodItems(rawItems: unknown): AiFoodItem[] {
  if (!Array.isArray(rawItems)) return [];
  const items: AiFoodItem[] = [];

  for (const entry of rawItems) {
    if (items.length >= MAX_AI_FOOD_ITEMS) break;
    if (!isPlainObject(entry)) continue;
    const rawName = typeof entry.name === 'string' ? entry.name.trim() : '';
    if (!rawName) continue;

    items.push({
      name: rawName.slice(0, MAX_AI_ITEM_NAME_LENGTH),
      grams: clampNumber(entry.grams, 0, 2000, 0),
      calories: clampNumber(entry.calories, 0, 3000, 0),
      protein: clampNumber(entry.protein, 0, 500, 1),
      carbs: clampNumber(entry.carbs, 0, 500, 1),
      fat: clampNumber(entry.fat, 0, 500, 1),
    });
  }

  return items;
}

export function normalizeAiFoodResult(raw: unknown): AiFoodAnalysis {
  if (!isPlainObject(raw)) {
    throw new Error('Parsed AI result is not an object');
  }

  const rawName = typeof raw.name === 'string' ? raw.name.trim() : '';
  const name = (rawName || '未命名食物').slice(0, 80);
  const confidence = normalizeConfidence(raw.confidence);
  const rawNotes = typeof raw.notes === 'string' ? raw.notes.trim() : '';
  const notes = rawNotes.slice(0, 300);

  const items = normalizeAiFoodItems(raw.items);

  if (items.length > 0) {
    const calories = Math.round(items.reduce((sum, item) => sum + item.calories, 0));
    const protein = Math.round(items.reduce((sum, item) => sum + item.protein, 0) * 10) / 10;
    const carbs = Math.round(items.reduce((sum, item) => sum + item.carbs, 0) * 10) / 10;
    const fat = Math.round(items.reduce((sum, item) => sum + item.fat, 0) * 10) / 10;

    return {
      name,
      calories,
      protein,
      carbs,
      fat,
      confidence,
      notes,
      items,
    };
  }

  const calories = clampNumber(raw.calories, 0, 5000, 0);
  const protein = clampNumber(raw.protein, 0, 500, 1);
  const carbs = clampNumber(raw.carbs, 0, 500, 1);
  const fat = clampNumber(raw.fat, 0, 500, 1);

  return {
    name,
    calories,
    protein,
    carbs,
    fat,
    confidence,
    notes,
  };
}
