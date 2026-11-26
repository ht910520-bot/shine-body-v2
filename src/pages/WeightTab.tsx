import { useState, type FormEvent } from 'react';
import type { WeightData, WeightRecord } from '../../shared/types';
import { isValidWeightKg } from '../../shared/validation';
import { WeightChart } from '../components/WeightChart';
import { getTodayDateString } from '../lib/date';

interface WeightTabProps {
  weights: WeightRecord[]; // newest first
  goalWeightKg: number | null;
  onSaveWeight: (data: WeightData, existingId?: string) => void;
  onDeleteWeight: (id: string) => void;
}

export function WeightTab({
  weights,
  goalWeightKg,
  onSaveWeight,
  onDeleteWeight,
}: WeightTabProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [date, setDate] = useState<string>(getTodayDateString());
  const [kgInput, setKgInput] = useState<string>('');
  const [note, setNote] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  const latest = weights[0] ?? null;
  const earliest = weights.length > 0 ? weights[weights.length - 1]! : null;
  const changeFromFirst =
    latest && earliest && weights.length >= 2
      ? Math.round((latest.data.kg - earliest.data.kg) * 10) / 10
      : null;
  const diffFromGoal =
    latest && goalWeightKg !== null
      ? Math.round((latest.data.kg - goalWeightKg) * 10) / 10
      : null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const kg = Number(kgInput);
    if (!isValidWeightKg(kg)) {
      setError('體重必須介於 25 至 300 公斤之間');
      return;
    }
    if (!date) {
      setError('請選擇日期');
      return;
    }
    onSaveWeight(
      {
        date,
        kg: Math.round(kg * 10) / 10,
        note: note.trim() || undefined,
      },
      editingId ?? undefined,
    );
    setEditingId(null);
    setKgInput('');
    setNote('');
    setDate(getTodayDateString());
  };

  const handleStartEdit = (rec: WeightRecord) => {
    setEditingId(rec.id);
    setDate(rec.data.date);
    setKgInput(String(rec.data.kg));
    setNote(rec.data.note ?? '');
    setError(null);
  };

  return (
    <div className="space-y-4">
      {/* Stats Summary Cards */}
      <section className="grid grid-cols-3 gap-2">
        <div className="rounded-2xl bg-white/90 p-3.5 text-center shadow-sm ring-1 ring-rose-100">
          <div className="text-[11px] text-slate-500">最新體重</div>
          <div className="mt-1 text-xl font-extrabold text-rose-600">
            {latest ? latest.data.kg.toFixed(1) : '--'}
            <span className="ml-0.5 text-xs font-normal text-slate-400">kg</span>
          </div>
        </div>

        <div className="rounded-2xl bg-white/90 p-3.5 text-center shadow-sm ring-1 ring-rose-100">
          <div className="text-[11px] text-slate-500">較首筆變化</div>
          <div
            className={`mt-1 text-xl font-extrabold ${
              changeFromFirst === null
                ? 'text-slate-400'
                : changeFromFirst <= 0
                  ? 'text-emerald-600'
                  : 'text-amber-600'
            }`}
          >
            {changeFromFirst === null
              ? '--'
              : `${changeFromFirst > 0 ? '+' : ''}${changeFromFirst.toFixed(1)}`}
            {changeFromFirst !== null && (
              <span className="ml-0.5 text-xs font-normal text-slate-400">kg</span>
            )}
          </div>
        </div>

        <div className="rounded-2xl bg-white/90 p-3.5 text-center shadow-sm ring-1 ring-rose-100">
          <div className="text-[11px] text-slate-500">
            {goalWeightKg !== null ? `目標 ${goalWeightKg.toFixed(1)}` : '目標體重'}
          </div>
          <div className="mt-1 text-xl font-extrabold text-sky-600">
            {diffFromGoal !== null
              ? `${diffFromGoal > 0 ? '+' : ''}${diffFromGoal.toFixed(1)}`
              : goalWeightKg !== null
                ? `${goalWeightKg.toFixed(1)}`
                : '未設定'}
            {diffFromGoal !== null && (
              <span className="ml-0.5 text-xs font-normal text-slate-400">kg</span>
            )}
          </div>
        </div>
      </section>

      {/* SVG Line Chart */}
      <WeightChart records={weights} goalWeightKg={goalWeightKg} />

      {/* Add / Edit Weight Form */}
      <section className="rounded-3xl bg-white/95 p-4 shadow-sm ring-1 ring-rose-100">
        <h2 className="mb-3 text-sm font-bold text-slate-800">
          {editingId ? '編輯體重紀錄' : '新增體重紀錄'}
        </h2>
        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-xs text-slate-500">日期</label>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">體重 (25–300 kg)</label>
              <input
                type="number"
                step="0.1"
                min={25}
                max={300}
                required
                placeholder="例如：58.5"
                value={kgInput}
                onChange={(e) => setKgInput(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-rose-600"
              />
            </div>
          </div>

          <input
            type="text"
            maxLength={300}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="備註（選填，例如：早晨空腹）"
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
          />

          {error && (
            <div className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
              {error}
            </div>
          )}

          <div className="flex gap-2">
            {editingId && (
              <button
                type="button"
                onClick={() => {
                  setEditingId(null);
                  setKgInput('');
                  setNote('');
                  setDate(getTodayDateString());
                }}
                className="flex-1 rounded-xl border border-slate-200 py-2.5 text-sm font-semibold text-slate-600"
              >
                取消編輯
              </button>
            )}
            <button
              type="submit"
              className="flex-1 rounded-xl bg-gradient-to-r from-rose-400 to-pink-500 py-2.5 text-sm font-bold text-white shadow-sm hover:opacity-95"
            >
              {editingId ? '儲存更新' : '記錄體重'}
            </button>
          </div>
        </form>
      </section>

      {/* History List */}
      <section className="rounded-3xl bg-white/90 p-4 shadow-sm ring-1 ring-rose-100">
        <h2 className="mb-2 text-sm font-bold text-slate-800">
          歷史紀錄（共 {weights.length} 筆）
        </h2>

        {weights.length === 0 ? (
          <p className="py-5 text-center text-xs text-slate-400">尚未有任何體重資料</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {weights.map((rec, idx) => {
              const prev = weights[idx + 1];
              const delta = prev
                ? Math.round((rec.data.kg - prev.data.kg) * 10) / 10
                : null;
              return (
                <li key={rec.id} className="flex items-center justify-between py-2.5">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-slate-800">
                        {rec.data.kg.toFixed(1)} kg
                      </span>
                      {delta !== null && (
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            delta <= 0
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-amber-50 text-amber-700'
                          }`}
                        >
                          {delta > 0 ? `+${delta.toFixed(1)}` : delta.toFixed(1)}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-400">
                      {rec.data.date}
                      {rec.data.note ? ` · ${rec.data.note}` : ''}
                    </div>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleStartEdit(rec)}
                      className="rounded-lg px-2 py-1 text-xs text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    >
                      編輯
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteWeight(rec.id)}
                      className="rounded-lg px-2 py-1 text-xs text-rose-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      刪除
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
