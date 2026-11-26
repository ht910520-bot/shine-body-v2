import { useState, type FormEvent } from 'react';
import {
  MEAL_TYPE_LABELS,
  MEAL_TYPE_ORDER,
  type MealData,
  type MealRecord,
  type MealType,
} from '../../shared/types';
import { DateNavigator } from '../components/DateNavigator';

interface MealsTabProps {
  date: string;
  onDateChange: (next: string) => void;
  dailyKcalTarget: number;
  meals: MealRecord[];
  onSaveMeal: (data: MealData, existingId?: string) => void;
  onDeleteMeal: (id: string) => void;
  onOpenAiModal: (mealType: MealType) => void;
}

export function MealsTab({
  date,
  onDateChange,
  dailyKcalTarget,
  meals,
  onSaveMeal,
  onDeleteMeal,
  onOpenAiModal,
}: MealsTabProps) {
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [mealType, setMealType] = useState<MealType>('lunch');
  const [name, setName] = useState('');
  const [calories, setCalories] = useState('');
  const [protein, setProtein] = useState('');
  const [carbs, setCarbs] = useState('');
  const [fat, setFat] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const totalKcal = meals.reduce((s, m) => s + m.data.calories, 0);
  const pct = Math.min(100, Math.round((totalKcal / Math.max(1, dailyKcalTarget)) * 100));

  const openAddForm = (type: MealType) => {
    setEditingId(null);
    setMealType(type);
    setName('');
    setCalories('');
    setProtein('');
    setCarbs('');
    setFat('');
    setNote('');
    setError(null);
    setShowForm(true);
  };

  const openEditForm = (rec: MealRecord) => {
    setEditingId(rec.id);
    setMealType(rec.data.mealType);
    setName(rec.data.name);
    setCalories(String(rec.data.calories));
    setProtein(rec.data.protein !== undefined ? String(rec.data.protein) : '');
    setCarbs(rec.data.carbs !== undefined ? String(rec.data.carbs) : '');
    setFat(rec.data.fat !== undefined ? String(rec.data.fat) : '');
    setNote(rec.data.note ?? '');
    setError(null);
    setShowForm(true);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmed = name.trim();
    const kcal = Number(calories);
    if (!trimmed) {
      setError('請輸入餐點名稱');
      return;
    }
    if (!Number.isFinite(kcal) || kcal < 0 || kcal > 10000) {
      setError('熱量必須為 0 至 10000 之間的數字');
      return;
    }

    const parseOptionalNum = (val: string): number | undefined => {
      if (val.trim() === '') return undefined;
      const n = Number(val);
      return Number.isFinite(n) && n >= 0 ? Math.round(n * 10) / 10 : undefined;
    };

    onSaveMeal(
      {
        date,
        mealType,
        name: trimmed,
        calories: Math.round(kcal),
        protein: parseOptionalNum(protein),
        carbs: parseOptionalNum(carbs),
        fat: parseOptionalNum(fat),
        note: note.trim() || undefined,
      },
      editingId ?? undefined,
    );
    setShowForm(false);
    setEditingId(null);
  };

  return (
    <div className="space-y-4">
      <DateNavigator date={date} onChange={onDateChange} />

      {/* Daily target bar & AI CTA */}
      <section className="rounded-3xl bg-white/95 p-4 shadow-sm ring-1 ring-rose-100">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs text-slate-500">當日飲食總熱量</p>
            <p className="text-2xl font-extrabold text-slate-800">
              {totalKcal} <span className="text-xs font-normal text-slate-400">/ {dailyKcalTarget} kcal</span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenAiModal('lunch')}
            className="rounded-2xl bg-gradient-to-r from-rose-400 to-pink-500 px-3.5 py-2 text-xs font-bold text-white shadow-sm hover:opacity-95"
          >
            ✨ AI 拍照/文字分析
          </button>
        </div>
        <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-rose-50">
          <div
            className={`h-full rounded-full ${totalKcal > dailyKcalTarget ? 'bg-rose-500' : 'bg-gradient-to-r from-rose-400 to-amber-400'}`}
            style={{ width: `${pct}%` }}
          />
        </div>
      </section>

      {/* Manual Meal Add/Edit Form */}
      {showForm && (
        <section className="rounded-3xl bg-white p-4 shadow-md ring-2 ring-rose-200">
          <h3 className="mb-3 text-sm font-bold text-slate-800">
            {editingId ? '編輯飲食項目' : `新增${MEAL_TYPE_LABELS[mealType]}項目`}
          </h3>
          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="grid grid-cols-4 gap-1.5">
              {MEAL_TYPE_ORDER.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setMealType(t)}
                  className={`rounded-xl py-1.5 text-xs font-semibold ${
                    mealType === t ? 'bg-rose-500 text-white' : 'bg-rose-50 text-slate-600'
                  }`}
                >
                  {MEAL_TYPE_LABELS[t]}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="col-span-2">
                <label className="mb-1 block text-xs text-slate-500">食物名稱</label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例如：舒肥雞胸沙拉"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-500">熱量 (kcal)</label>
                <input
                  type="number"
                  required
                  min={0}
                  max={10000}
                  value={calories}
                  onChange={(e) => setCalories(e.target.value)}
                  placeholder="350"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-rose-600"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="mb-1 block text-xs text-slate-500">蛋白質 g（選填）</label>
                <input
                  type="number"
                  min={0}
                  step="0.1"
                  value={protein}
                  onChange={(e) => setProtein(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-500">碳水 g（選填）</label>
                <input
                  type="number"
                  min={0}
                  step="0.1"
                  value={carbs}
                  onChange={(e) => setCarbs(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-500">脂肪 g（選填）</label>
                <input
                  type="number"
                  min={0}
                  step="0.1"
                  value={fat}
                  onChange={(e) => setFat(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>

            <input
              type="text"
              maxLength={300}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="備註（選填）"
              className="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs"
            />

            {error && (
              <div className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowForm(false);
                  setEditingId(null);
                }}
                className="rounded-xl px-3 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-100"
              >
                取消
              </button>
              <button
                type="submit"
                className="rounded-xl bg-rose-500 px-4 py-1.5 text-xs font-bold text-white hover:bg-rose-600"
              >
                {editingId ? '儲存變更' : '新增飲食'}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Meal sections by category */}
      {MEAL_TYPE_ORDER.map((type) => {
        const items = meals.filter((m) => m.data.mealType === type);
        const subtotal = items.reduce((s, m) => s + m.data.calories, 0);

        return (
          <section
            key={type}
            className="rounded-3xl bg-white/90 p-4 shadow-sm ring-1 ring-rose-100"
          >
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-slate-800">{MEAL_TYPE_LABELS[type]}</h3>
                <span className="rounded-full bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-600">
                  {subtotal} kcal
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onOpenAiModal(type)}
                  className="rounded-lg bg-pink-50 px-2.5 py-1 text-xs font-semibold text-pink-600 hover:bg-pink-100"
                >
                  ✨ AI
                </button>
                <button
                  type="button"
                  onClick={() => openAddForm(type)}
                  className="rounded-lg bg-rose-100 px-2.5 py-1 text-xs font-bold text-rose-700 hover:bg-rose-200"
                >
                  + 手動
                </button>
              </div>
            </div>

            {items.length === 0 ? (
              <p className="py-2 text-xs text-slate-400">尚未記錄{MEAL_TYPE_LABELS[type]}</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {items.map((item) => (
                  <li key={item.id} className="flex items-start justify-between gap-2 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-slate-800">{item.data.name}</p>
                      {(item.data.protein !== undefined ||
                        item.data.carbs !== undefined ||
                        item.data.fat !== undefined) && (
                        <p className="mt-0.5 text-[11px] text-slate-400">
                          {[
                            item.data.protein !== undefined ? `蛋 ${item.data.protein}g` : null,
                            item.data.carbs !== undefined ? `碳 ${item.data.carbs}g` : null,
                            item.data.fat !== undefined ? `脂 ${item.data.fat}g` : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      )}
                      {item.data.note && (
                        <p className="mt-0.5 text-[11px] text-slate-400">{item.data.note}</p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span className="text-sm font-bold text-rose-600">
                        {item.data.calories} kcal
                      </span>
                      <button
                        type="button"
                        onClick={() => openEditForm(item)}
                        className="rounded-lg px-1.5 py-1 text-xs text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                      >
                        編輯
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteMeal(item.id)}
                        className="rounded-lg px-1.5 py-1 text-xs text-rose-400 hover:bg-rose-50 hover:text-rose-600"
                      >
                        刪除
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
