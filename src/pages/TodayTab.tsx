import { useState, type FormEvent } from 'react';
import {
  EXERCISE_TYPE_LABELS,
  EXERCISE_TYPE_ORDER,
  MEAL_TYPE_LABELS,
  MEAL_TYPE_ORDER,
  type ExerciseData,
  type ExerciseRecord,
  type ExerciseType,
  type MealRecord,
} from '../../shared/types';
import { estimateExerciseCalories } from '../../shared/validation';
import { DateNavigator } from '../components/DateNavigator';

interface TodayTabProps {
  date: string;
  onDateChange: (next: string) => void;
  dailyKcalTarget: number;
  latestWeightKg: number | null;
  meals: MealRecord[];
  exercises: ExerciseRecord[];
  onSaveExercise: (data: ExerciseData, existingId?: string) => void;
  onDeleteExercise: (id: string) => void;
  onOpenAiModal: () => void;
  onGoToTab: (tab: 'meals' | 'weight') => void;
}

export function TodayTab({
  date,
  onDateChange,
  dailyKcalTarget,
  latestWeightKg,
  meals,
  exercises,
  onSaveExercise,
  onDeleteExercise,
  onOpenAiModal,
  onGoToTab,
}: TodayTabProps) {
  const [showExerciseForm, setShowExerciseForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [exerciseType, setExerciseType] = useState<ExerciseType>('brisk_walk');
  const [minutes, setMinutes] = useState('30');
  const [customKcal, setCustomKcal] = useState('');
  const [note, setNote] = useState('');

  const intakeKcal = meals.reduce((sum, m) => sum + m.data.calories, 0);
  const burnedKcal = exercises.reduce((sum, e) => sum + e.data.calories, 0);
  const netKcal = intakeKcal - burnedKcal;
  const remainingKcal = dailyKcalTarget - netKcal;
  const progressPct = Math.max(0, Math.min(100, Math.round((netKcal / Math.max(1, dailyKcalTarget)) * 100)));

  const totalProtein = Math.round(meals.reduce((s, m) => s + (m.data.protein ?? 0), 0) * 10) / 10;
  const totalCarbs = Math.round(meals.reduce((s, m) => s + (m.data.carbs ?? 0), 0) * 10) / 10;
  const totalFat = Math.round(meals.reduce((s, m) => s + (m.data.fat ?? 0), 0) * 10) / 10;

  const estimatedKcal = estimateExerciseCalories(
    exerciseType,
    Number(minutes) || 0,
    latestWeightKg ?? 60,
  );

  const openAddExercise = () => {
    setEditingId(null);
    setExerciseType('brisk_walk');
    setMinutes('30');
    setCustomKcal('');
    setNote('');
    setShowExerciseForm(true);
  };

  const openEditExercise = (rec: ExerciseRecord) => {
    setEditingId(rec.id);
    setExerciseType(rec.data.exerciseType);
    setMinutes(String(rec.data.minutes));
    setCustomKcal(String(rec.data.calories));
    setNote(rec.data.note ?? '');
    setShowExerciseForm(true);
  };

  const handleExerciseSubmit = (e: FormEvent) => {
    e.preventDefault();
    const mins = Math.max(1, Math.min(1440, Math.round(Number(minutes) || 0)));
    const kcal =
      customKcal.trim() !== '' && Number.isFinite(Number(customKcal))
        ? Math.max(0, Math.round(Number(customKcal)))
        : estimateExerciseCalories(exerciseType, mins, latestWeightKg ?? 60);

    onSaveExercise(
      {
        date,
        exerciseType,
        minutes: mins,
        calories: kcal,
        note: note.trim() || undefined,
      },
      editingId ?? undefined,
    );
    setShowExerciseForm(false);
    setEditingId(null);
  };

  return (
    <div className="space-y-4">
      <DateNavigator date={date} onChange={onDateChange} />

      {/* Daily Net Calorie Summary */}
      <section className="rounded-3xl bg-gradient-to-br from-rose-100/90 via-pink-50 to-amber-50 p-5 shadow-sm ring-1 ring-rose-100">
        <div className="flex items-start justify-between">
          <div>
            <p className="text-xs font-medium text-slate-500">今日淨熱量（攝取 − 運動）</p>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-3xl font-extrabold text-slate-800">{netKcal}</span>
              <span className="text-xs font-medium text-slate-500">/ {dailyKcalTarget} kcal</span>
            </div>
          </div>
          <div className="text-right">
            <span
              className={`inline-block rounded-full px-3 py-1 text-xs font-bold ${
                remainingKcal >= 0
                  ? 'bg-emerald-100 text-emerald-700'
                  : 'bg-rose-200 text-rose-800'
              }`}
            >
              {remainingKcal >= 0 ? `還可攝取 ${remainingKcal} kcal` : `超出 ${Math.abs(remainingKcal)} kcal`}
            </span>
          </div>
        </div>

        {/* Progress bar */}
        <div className="mt-4 h-3 overflow-hidden rounded-full bg-white/80">
          <div
            className={`h-full rounded-full transition-all ${
              remainingKcal >= 0
                ? 'bg-gradient-to-r from-rose-400 to-amber-400'
                : 'bg-rose-500'
            }`}
            style={{ width: `${progressPct}%` }}
          />
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-2xl bg-white/80 py-2.5">
            <div className="text-[11px] text-slate-500">飲食攝取</div>
            <div className="text-base font-bold text-rose-600">{intakeKcal}</div>
          </div>
          <div className="rounded-2xl bg-white/80 py-2.5">
            <div className="text-[11px] text-slate-500">運動消耗</div>
            <div className="text-base font-bold text-emerald-600">−{burnedKcal}</div>
          </div>
          <div className="rounded-2xl bg-white/80 py-2.5">
            <div className="text-[11px] text-slate-500">最新體重</div>
            <div className="text-base font-bold text-sky-600">
              {latestWeightKg !== null ? `${latestWeightKg.toFixed(1)} kg` : '--'}
            </div>
          </div>
        </div>

        {/* Macros bar */}
        <div className="mt-3 flex items-center justify-around rounded-2xl bg-white/65 px-3 py-2 text-xs text-slate-600">
          <span>蛋白質 <strong className="text-slate-800">{totalProtein}g</strong></span>
          <span>碳水 <strong className="text-slate-800">{totalCarbs}g</strong></span>
          <span>脂肪 <strong className="text-slate-800">{totalFat}g</strong></span>
        </div>
      </section>

      {/* Quick Action Buttons */}
      <section className="grid grid-cols-3 gap-2">
        <button
          type="button"
          onClick={onOpenAiModal}
          className="flex flex-col items-center justify-center gap-1 rounded-2xl bg-gradient-to-br from-rose-400 to-pink-500 py-3 text-white shadow-sm transition active:scale-95"
        >
          <span className="text-lg">✨</span>
          <span className="text-xs font-bold">AI 食物分析</span>
        </button>
        <button
          type="button"
          onClick={() => onGoToTab('meals')}
          className="flex flex-col items-center justify-center gap-1 rounded-2xl bg-white py-3 text-slate-700 shadow-sm ring-1 ring-rose-100 transition hover:bg-rose-50 active:scale-95"
        >
          <span className="text-lg">🍱</span>
          <span className="text-xs font-semibold">記錄飲食</span>
        </button>
        <button
          type="button"
          onClick={() => onGoToTab('weight')}
          className="flex flex-col items-center justify-center gap-1 rounded-2xl bg-white py-3 text-slate-700 shadow-sm ring-1 ring-rose-100 transition hover:bg-rose-50 active:scale-95"
        >
          <span className="text-lg">⚖️</span>
          <span className="text-xs font-semibold">記錄體重</span>
        </button>
      </section>

      {/* Exercise Log */}
      <section className="rounded-3xl bg-white/90 p-4 shadow-sm ring-1 ring-rose-100">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-800">今日運動紀錄</h2>
            <p className="text-xs text-slate-400">以 MET 係數自動估算消耗熱量</p>
          </div>
          <button
            type="button"
            onClick={openAddExercise}
            className="rounded-xl bg-emerald-100 px-3 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-200"
          >
            + 新增運動
          </button>
        </div>

        {showExerciseForm && (
          <form
            onSubmit={handleExerciseSubmit}
            className="mb-4 space-y-3 rounded-2xl bg-emerald-50/70 p-3.5 ring-1 ring-emerald-100"
          >
            <div className="grid grid-cols-4 gap-1.5">
              {EXERCISE_TYPE_ORDER.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => {
                    setExerciseType(t);
                    setCustomKcal('');
                  }}
                  className={`rounded-xl py-1.5 text-xs font-semibold transition ${
                    exerciseType === t
                      ? 'bg-emerald-500 text-white shadow-xs'
                      : 'bg-white text-slate-600'
                  }`}
                >
                  {EXERCISE_TYPE_LABELS[t]}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-xs text-slate-600">時間（分鐘）</label>
                <input
                  type="number"
                  min={1}
                  max={1440}
                  required
                  value={minutes}
                  onChange={(e) => {
                    setMinutes(e.target.value);
                    setCustomKcal('');
                  }}
                  className="w-full rounded-xl border border-emerald-200 bg-white px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-600">消耗熱量 (kcal)</label>
                <input
                  type="number"
                  min={0}
                  max={10000}
                  value={customKcal === '' ? String(estimatedKcal) : customKcal}
                  onChange={(e) => setCustomKcal(e.target.value)}
                  className="w-full rounded-xl border border-emerald-200 bg-white px-3 py-1.5 text-sm font-semibold text-emerald-700"
                />
              </div>
            </div>

            <div>
              <input
                type="text"
                maxLength={300}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="備註（選填，例如：河濱公園快走）"
                className="w-full rounded-xl border border-emerald-200 bg-white px-3 py-1.5 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowExerciseForm(false);
                  setEditingId(null);
                }}
                className="rounded-xl px-3 py-1.5 text-xs font-medium text-slate-500 hover:bg-white"
              >
                取消
              </button>
              <button
                type="submit"
                className="rounded-xl bg-emerald-500 px-4 py-1.5 text-xs font-bold text-white hover:bg-emerald-600"
              >
                {editingId ? '儲存變更' : '加入紀錄'}
              </button>
            </div>
          </form>
        )}

        {exercises.length === 0 ? (
          <p className="py-4 text-center text-xs text-slate-400">尚未記錄運動，動一動更輕盈！</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {exercises.map((rec) => (
              <li key={rec.id} className="flex items-center justify-between py-2.5">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="rounded-lg bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">
                      {EXERCISE_TYPE_LABELS[rec.data.exerciseType]}
                    </span>
                    <span className="text-sm font-medium text-slate-700">{rec.data.minutes} 分鐘</span>
                  </div>
                  {rec.data.note && (
                    <p className="mt-0.5 text-xs text-slate-400">{rec.data.note}</p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-emerald-600">−{rec.data.calories} kcal</span>
                  <button
                    type="button"
                    onClick={() => openEditExercise(rec)}
                    className="rounded-lg px-2 py-1 text-xs text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  >
                    編輯
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteExercise(rec.id)}
                    className="rounded-lg px-2 py-1 text-xs text-rose-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    刪除
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Today's Meals Summary */}
      <section className="rounded-3xl bg-white/90 p-4 shadow-sm ring-1 ring-rose-100">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-800">今日飲食概覽</h2>
          <button
            type="button"
            onClick={() => onGoToTab('meals')}
            className="text-xs font-semibold text-rose-500 hover:underline"
          >
            管理全部 →
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          {MEAL_TYPE_ORDER.map((type) => {
            const list = meals.filter((m) => m.data.mealType === type);
            const sum = list.reduce((s, m) => s + m.data.calories, 0);
            return (
              <div key={type} className="rounded-2xl bg-rose-50/50 p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-700">{MEAL_TYPE_LABELS[type]}</span>
                  <span className="font-bold text-rose-600">{sum} kcal</span>
                </div>
                <p className="mt-1 truncate text-[11px] text-slate-400">
                  {list.length > 0 ? list.map((m) => m.data.name).join('、') : '尚無紀錄'}
                </p>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
