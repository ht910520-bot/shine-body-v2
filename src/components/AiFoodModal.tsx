import { useState, type ChangeEvent } from 'react';
import {
  MEAL_TYPE_LABELS,
  MEAL_TYPE_ORDER,
  type AiFoodAnalysis,
  type MealData,
  type MealType,
} from '../../shared/types';
import { MAX_AI_HINT_LENGTH, MAX_AI_TEXT_LENGTH } from '../../shared/validation';
import { ApiError, analyzeFoodByPhoto, analyzeFoodByText } from '../lib/api';
import { downsizeImageToJpegDataUrl } from '../lib/image';

interface AiFoodModalProps {
  date: string;
  defaultMealType: MealType;
  onClose: () => void;
  onAddMeal: (meal: MealData) => void;
  onUnauthorized: () => void;
}

const CONFIDENCE_LABELS: Record<AiFoodAnalysis['confidence'], { text: string; cls: string }> = {
  high: { text: '高信心度', cls: 'bg-emerald-100 text-emerald-700' },
  medium: { text: '中信心度', cls: 'bg-amber-100 text-amber-800' },
  low: { text: '低信心度', cls: 'bg-rose-100 text-rose-700' },
};

export function AiFoodModal({
  date,
  defaultMealType,
  onClose,
  onAddMeal,
  onUnauthorized,
}: AiFoodModalProps) {
  const [mode, setMode] = useState<'photo' | 'text'>('photo');
  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);
  const [hint, setHint] = useState('');
  const [description, setDescription] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Analysis review & editable form state
  const [baseResult, setBaseResult] = useState<AiFoodAnalysis | null>(null);
  const [shareDivisor, setShareDivisor] = useState<number>(1);
  const [mealType, setMealType] = useState<MealType>(defaultMealType);
  const [name, setName] = useState('');
  const [calories, setCalories] = useState('0');
  const [protein, setProtein] = useState('0');
  const [carbs, setCarbs] = useState('0');
  const [fat, setFat] = useState('0');
  const [notes, setNotes] = useState('');

  const applyScaledResult = (result: AiFoodAnalysis, divisor: number) => {
    const safeDiv = divisor > 0 ? divisor : 1;
    setName(result.name);
    setCalories(String(Math.round(result.calories / safeDiv)));
    setProtein(String(Math.round((result.protein / safeDiv) * 10) / 10));
    setCarbs(String(Math.round((result.carbs / safeDiv) * 10) / 10));
    setFat(String(Math.round((result.fat / safeDiv) * 10) / 10));
    const shareNote = safeDiv !== 1 ? `（除以 ${safeDiv} 人份）` : '';
    setNotes(`${result.notes}${shareNote}`.trim());
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const dataUrl = await downsizeImageToJpegDataUrl(file);
      setPreviewDataUrl(dataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : '圖片處理失敗');
    }
  };

  const handleAnalyze = async () => {
    setError(null);
    setLoading(true);
    try {
      let result: AiFoodAnalysis;
      if (mode === 'photo') {
        if (!previewDataUrl) {
          setError('請先選擇或拍攝一張食物照片');
          setLoading(false);
          return;
        }
        result = await analyzeFoodByPhoto(previewDataUrl, hint);
      } else {
        if (!description.trim()) {
          setError('請輸入餐點或食物描述');
          setLoading(false);
          return;
        }
        result = await analyzeFoodByText(description.trim());
      }
      setBaseResult(result);
      setShareDivisor(1);
      applyScaledResult(result, 1);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setError(err instanceof Error ? err.message : 'AI 分析失敗，請稍後再試');
    } finally {
      setLoading(false);
    }
  };

  const handleDivisorChange = (nextDiv: number) => {
    if (!Number.isFinite(nextDiv) || nextDiv <= 0) return;
    setShareDivisor(nextDiv);
    if (baseResult) {
      applyScaledResult(baseResult, nextDiv);
    }
  };

  const handleSave = () => {
    const trimmedName = name.trim();
    const kcal = Math.max(0, Math.round(Number(calories) || 0));
    if (!trimmedName) {
      setError('請輸入食物名稱');
      return;
    }
    const meal: MealData = {
      date,
      mealType,
      name: trimmedName,
      calories: kcal,
      protein: Number.isFinite(Number(protein)) ? Math.max(0, Number(protein)) : undefined,
      carbs: Number.isFinite(Number(carbs)) ? Math.max(0, Number(carbs)) : undefined,
      fat: Number.isFinite(Number(fat)) ? Math.max(0, Number(fat)) : undefined,
      note: notes.trim() || undefined,
    };
    onAddMeal(meal);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 p-0 backdrop-blur-xs sm:items-center sm:p-4">
      <div className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-5 shadow-xl sm:rounded-3xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-bold text-slate-800">AI 飲食熱量分析</h2>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-slate-500 hover:bg-slate-200"
            aria-label="關閉"
          >
            ✕
          </button>
        </div>

        {/* Mode switch */}
        <div className="mb-4 grid grid-cols-2 gap-2 rounded-2xl bg-rose-50 p-1">
          <button
            type="button"
            onClick={() => {
              setMode('photo');
              setError(null);
            }}
            className={`rounded-xl py-2 text-sm font-semibold transition ${
              mode === 'photo'
                ? 'bg-white text-rose-600 shadow-xs'
                : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            📷 拍照 / 選圖
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('text');
              setError(null);
            }}
            className={`rounded-xl py-2 text-sm font-semibold transition ${
              mode === 'text'
                ? 'bg-white text-rose-600 shadow-xs'
                : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            ✍️ 文字描述
          </button>
        </div>

        {mode === 'photo' ? (
          <div className="space-y-3">
            <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-rose-200 bg-rose-50/40 p-4 text-center transition hover:bg-rose-50">
              {previewDataUrl ? (
                <img
                  src={previewDataUrl}
                  alt="餐點預覽"
                  className="max-h-48 rounded-xl object-contain"
                />
              ) : (
                <>
                  <span className="text-2xl">📸</span>
                  <span className="text-sm font-medium text-slate-600">點擊拍照或從相簿選擇照片</span>
                  <span className="text-xs text-slate-400">自動縮放至 1024px JPEG 以加速辨識</span>
                </>
              )}
              <input
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleFileChange}
                className="hidden"
              />
            </label>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                補充提示（選填，例如「半飯、去皮」）
              </label>
              <input
                type="text"
                maxLength={MAX_AI_HINT_LENGTH}
                value={hint}
                onChange={(e) => setHint(e.target.value)}
                placeholder="例如：無糖、只吃一半..."
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-rose-400 focus:outline-none"
              />
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-600">
              輸入餐點內容與份量（最多 {MAX_AI_TEXT_LENGTH} 字）
            </label>
            <textarea
              rows={3}
              maxLength={MAX_AI_TEXT_LENGTH}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="例如：雞腿便當半飯、燙青菜一份、無糖豆漿 300ml"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-rose-400 focus:outline-none"
            />
            <div className="text-right text-xs text-slate-400">
              {description.length} / {MAX_AI_TEXT_LENGTH}
            </div>
          </div>
        )}

        <button
          type="button"
          disabled={loading}
          onClick={() => void handleAnalyze()}
          className="mt-3 w-full rounded-xl bg-gradient-to-r from-rose-400 to-pink-500 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:opacity-95 disabled:opacity-60"
        >
          {loading ? 'AI 正在估算營養成分...' : '開始 AI 分析'}
        </button>

        {error && (
          <div className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
            {error}
          </div>
        )}

        {/* Editable review form */}
        {baseResult && (
          <div className="mt-4 space-y-3 border-t border-slate-100 pt-4">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-slate-700">檢視與微調結果</span>
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${CONFIDENCE_LABELS[baseResult.confidence].cls}`}
              >
                {CONFIDENCE_LABELS[baseResult.confidence].text}
              </span>
            </div>

            {/* Share divider */}
            <div className="rounded-xl bg-amber-50/80 p-3">
              <div className="mb-1.5 flex items-center justify-between text-xs font-medium text-amber-900">
                <span>份數 / 人數分食除以</span>
                <span>目前：÷ {shareDivisor}</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {[1, 2, 3, 4].map((num) => (
                  <button
                    key={num}
                    type="button"
                    onClick={() => handleDivisorChange(num)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                      shareDivisor === num
                        ? 'bg-amber-500 text-white'
                        : 'bg-white text-amber-800 ring-1 ring-amber-200'
                    }`}
                  >
                    {num === 1 ? '1 人份' : `${num} 人分`}
                  </button>
                ))}
                <input
                  type="number"
                  min={0.5}
                  max={20}
                  step={0.5}
                  value={shareDivisor}
                  onChange={(e) => handleDivisorChange(Number(e.target.value))}
                  aria-label="自訂分食人數"
                  className="w-16 rounded-lg border border-amber-200 bg-white px-2 py-1 text-xs text-slate-700"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="col-span-2">
                <label className="mb-1 block text-xs text-slate-500">餐點名稱</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs text-slate-500">餐別</label>
                <select
                  value={mealType}
                  onChange={(e) => setMealType(e.target.value as MealType)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
                >
                  {MEAL_TYPE_ORDER.map((t) => (
                    <option key={t} value={t}>
                      {MEAL_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs text-slate-500">熱量 (kcal)</label>
                <input
                  type="number"
                  min={0}
                  max={10000}
                  value={calories}
                  onChange={(e) => setCalories(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-rose-600"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="mb-1 block text-xs text-slate-500">蛋白質 (g)</label>
                <input
                  type="number"
                  min={0}
                  step={0.1}
                  value={protein}
                  onChange={(e) => setProtein(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-2.5 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-500">碳水 (g)</label>
                <input
                  type="number"
                  min={0}
                  step={0.1}
                  value={carbs}
                  onChange={(e) => setCarbs(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-2.5 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-500">脂肪 (g)</label>
                <input
                  type="number"
                  min={0}
                  step={0.1}
                  value={fat}
                  onChange={(e) => setFat(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-2.5 py-1.5 text-sm"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs text-slate-500">備註</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs text-slate-600"
              />
            </div>

            <button
              type="button"
              onClick={handleSave}
              className="w-full rounded-xl bg-emerald-500 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-600"
            >
              加入{MEAL_TYPE_LABELS[mealType]}紀錄
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
