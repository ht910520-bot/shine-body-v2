import { describe, expect, it } from 'vitest';
import {
  MAX_SYNC_RECORDS,
  estimateExerciseCalories,
  extractJsonFromModelText,
  isValidDateString,
  normalizeAiFoodResult,
  sanitizeNextRedirect,
  validateSyncPushRequest,
  validateSyncRecord,
} from '../shared/validation';

describe('sanitizeNextRedirect', () => {
  it('allows valid same-origin relative paths', () => {
    expect(sanitizeNextRedirect('/')).toBe('/');
    expect(sanitizeNextRedirect('/meals')).toBe('/meals');
    expect(sanitizeNextRedirect('/weight?days=30#chart')).toBe('/weight?days=30#chart');
  });

  it('rejects protocol-relative, backslash, external scheme, and control-char redirects', () => {
    expect(sanitizeNextRedirect(null)).toBe('/');
    expect(sanitizeNextRedirect(undefined)).toBe('/');
    expect(sanitizeNextRedirect('')).toBe('/');
    expect(sanitizeNextRedirect('//evil.example/phish')).toBe('/');
    expect(sanitizeNextRedirect('/\\evil.example')).toBe('/');
    expect(sanitizeNextRedirect('https://evil.example/steal')).toBe('/');
    expect(sanitizeNextRedirect('http://evil.example')).toBe('/');
    expect(sanitizeNextRedirect('javascript:alert(1)')).toBe('/');
    expect(sanitizeNextRedirect('/foo\\bar')).toBe('/');
    expect(sanitizeNextRedirect('/foo\r\nSet-Cookie: a=1')).toBe('/');
    expect(sanitizeNextRedirect('meals')).toBe('/');
  });
});

describe('record and sync payload validation', () => {
  it('validates real calendar dates strictly', () => {
    expect(isValidDateString('2026-11-26')).toBe(true);
    expect(isValidDateString('2024-02-29')).toBe(true);
    expect(isValidDateString('2026-02-29')).toBe(false);
    expect(isValidDateString('2026-13-01')).toBe(false);
    expect(isValidDateString('26-11-26')).toBe(false);
  });

  it('validates weight range 25..300 kg', () => {
    expect(
      validateSyncRecord({
        id: 'w1',
        kind: 'weight',
        updatedAt: 1000,
        deleted: false,
        data: { date: '2026-11-26', kg: 55.4 },
      }).ok,
    ).toBe(true);

    expect(
      validateSyncRecord({
        id: 'w2',
        kind: 'weight',
        updatedAt: 1000,
        deleted: false,
        data: { date: '2026-11-26', kg: 24.9 },
      }).ok,
    ).toBe(false);

    expect(
      validateSyncRecord({
        id: 'w3',
        kind: 'weight',
        updatedAt: 1000,
        deleted: false,
        data: { date: '2026-11-26', kg: 300.1 },
      }).ok,
    ).toBe(false);
  });

  it('rejects sync push with invalid kind, negative baseVersion, or > 5000 records', () => {
    expect(
      validateSyncPushRequest({
        baseVersion: -1,
        changes: [],
      }).ok,
    ).toBe(false);

    expect(
      validateSyncPushRequest({
        baseVersion: 0,
        changes: [
          {
            id: 'x1',
            kind: 'unknown',
            updatedAt: 1000,
            deleted: false,
            data: {},
          },
        ],
      }).ok,
    ).toBe(false);

    const tooMany = Array.from({ length: MAX_SYNC_RECORDS + 1 }, (_, i) => ({
      id: `id-${i}`,
      kind: 'weight',
      updatedAt: 1000,
      deleted: false,
      data: { date: '2026-11-26', kg: 60 },
    }));
    expect(
      validateSyncPushRequest({
        baseVersion: 0,
        changes: tooMany,
      }).ok,
    ).toBe(false);
  });
});

describe('exercise MET estimation', () => {
  it('computes sensible MET-based calories burned', () => {
    expect(estimateExerciseCalories('brisk_walk', 60, 60)).toBe(258);
    expect(estimateExerciseCalories('run', 30, 60)).toBe(249);
    expect(estimateExerciseCalories('yoga', 60, 50)).toBe(150);
  });
});

describe('AI JSON extraction and normalization', () => {
  it('extracts JSON from markdown code fences and surrounding prose', () => {
    const raw = `好的，以下是餐點估算結果：
\`\`\`json
{
  "name": "鮭魚藜麥飯",
  "calories": 620,
  "protein": 34.5,
  "carbs": 58,
  "fat": 22.3,
  "confidence": "高",
  "notes": "含烤鮭魚與少量橄欖油 {估算}"
}
\`\`\`
祝您用餐愉快！`;

    const parsed = extractJsonFromModelText(raw);
    const normalized = normalizeAiFoodResult(parsed);

    expect(normalized).toEqual({
      name: '鮭魚藜麥飯',
      calories: 620,
      protein: 34.5,
      carbs: 58,
      fat: 22.3,
      confidence: 'high',
      notes: '含烤鮭魚與少量橄欖油 {估算}',
    });
  });

  it('clamps out-of-range numeric fields and supplies defaults', () => {
    const normalized = normalizeAiFoodResult({
      name: '   ',
      calories: 99999,
      protein: -20,
      carbs: 'not-a-number',
      fat: 800,
      confidence: '低',
      notes: '測試',
    });

    expect(normalized).toEqual({
      name: '未命名食物',
      calories: 5000,
      protein: 0,
      carbs: 0,
      fat: 500,
      confidence: 'low',
      notes: '測試',
    });
  });
});
