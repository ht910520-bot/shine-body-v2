import { describe, expect, it } from 'vitest';
import {
  compareRecords,
  mergeRecord,
  mergeRecordMap,
  mergeServerIntoLocal,
} from '../shared/merge';
import type { MealRecord, SyncRecord, WeightRecord } from '../shared/types';

function makeWeight(
  id: string,
  kg: number,
  updatedAt: number,
  deleted = false,
): WeightRecord {
  return {
    id,
    kind: 'weight',
    updatedAt,
    deleted,
    data: { date: '2026-11-26', kg },
  };
}

function makeMeal(
  id: string,
  name: string,
  calories: number,
  updatedAt: number,
  deleted = false,
): MealRecord {
  return {
    id,
    kind: 'meal',
    updatedAt,
    deleted,
    data: { date: '2026-11-26', mealType: 'lunch', name, calories },
  };
}

describe('shared/merge LWW per-record merge', () => {
  it('picks the record with higher updatedAt', () => {
    const older = makeWeight('w1', 60, 1000);
    const newer = makeWeight('w1', 59.5, 2000);

    expect(compareRecords(newer, older)).toBeGreaterThan(0);
    expect(mergeRecord(older, newer)).toEqual({ record: newer, changed: true });
    expect(mergeRecord(newer, older)).toEqual({ record: newer, changed: false });
  });

  it('never resurrects tombstones on timestamp tie or when tombstone is newer', () => {
    const live = makeWeight('w1', 60, 2000, false);
    const tombstoneSameTime = makeWeight('w1', 60, 2000, true);
    const olderLive = makeWeight('w1', 58, 1500, false);

    // Same timestamp: deleted=true wins over deleted=false
    expect(compareRecords(tombstoneSameTime, live)).toBeGreaterThan(0);
    expect(mergeRecord(live, tombstoneSameTime)).toEqual({
      record: tombstoneSameTime,
      changed: true,
    });
    expect(mergeRecord(tombstoneSameTime, live)).toEqual({
      record: tombstoneSameTime,
      changed: false,
    });

    // Older live record cannot resurrect newer tombstone
    expect(mergeRecord(tombstoneSameTime, olderLive)).toEqual({
      record: tombstoneSameTime,
      changed: false,
    });
  });

  it('keeps concurrent different records from multiple devices', () => {
    const deviceARec = makeWeight('w-a', 61.2, 1000);
    const deviceBRec = makeMeal('m-b', '雞胸沙拉', 380, 1000);

    const { records, changedIds } = mergeRecordMap({ [deviceARec.id]: deviceARec }, [deviceBRec]);
    expect(Object.keys(records).sort()).toEqual(['m-b', 'w-a']);
    expect(records['w-a']).toEqual(deviceARec);
    expect(records['m-b']).toEqual(deviceBRec);
    expect(changedIds).toEqual(['m-b']);
  });

  it('never overwrites a dirty local record with an older cloud copy', () => {
    const localDirty = makeMeal('m1', '牛肉麵（半麵）', 520, 5000);
    const olderCloud = makeMeal('m1', '牛肉麵', 720, 3000);

    const result = mergeServerIntoLocal(
      { m1: localDirty },
      ['m1'],
      [olderCloud],
    );

    expect(result.records.m1).toEqual(localDirty);
    expect(result.dirtyIds).toEqual(['m1']);
  });

  it('adopts a newer cloud record over an older dirty local record and clears dirty flag', () => {
    const localDirty = makeMeal('m1', '舊版便當', 650, 3000);
    const newerCloud = makeMeal('m1', '新版便當', 580, 5000);

    const result = mergeServerIntoLocal(
      { m1: localDirty },
      ['m1'],
      [newerCloud],
    );

    expect(result.records.m1).toEqual(newerCloud);
    expect(result.dirtyIds).toEqual([]);
  });

  it('clears dirty flag when server already holds the exact same record', () => {
    const rec = makeWeight('w1', 57.4, 4000);
    const result = mergeServerIntoLocal({ w1: rec }, ['w1'], [rec]);

    expect(result.records.w1).toEqual(rec);
    expect(result.dirtyIds).toEqual([]);
  });

  it('is commutative and idempotent across merge orders', () => {
    const a: SyncRecord = makeWeight('w1', 60.1, 1000);
    const b: SyncRecord = makeWeight('w1', 59.9, 1000);

    const ab = mergeRecordMap({ w1: a }, [b]).records.w1;
    const ba = mergeRecordMap({ w1: b }, [a]).records.w1;
    expect(ab).toEqual(ba);

    // Idempotence
    const aba = mergeRecordMap({ w1: ab! }, [a, b]).records.w1;
    expect(aba).toEqual(ab);
  });
});
