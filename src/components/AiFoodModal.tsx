import { useRef, useState, type ChangeEvent } from 'react';
import {
  MEAL_TYPE_LABELS,
  MEAL_TYPE_ORDER,
  type AiFoodAnalysis,
  type AiFoodItem,
  type MealData,
  type MealType,
} from '../../shared/types';
import { MAX_AI_HINT_LENGTH, MAX_AI_TEXT_LENGTH } from '../../shared/validation';
import { ApiError, analyzeFoodByPhoto, analyzeFoodByText } from '../lib/api';
import { IMAGE_READ_ERROR_MESSAGE, downsizeImageToJpegDataUrl } from '../lib/image';

interface AiFoodModalProps {
  date: string;
  defaultMealType: MealType;
  onClose: () => void;
  onAddMeal: (meal: MealData) => void;
  onUnauthorized: () => void;
}

interface EditableFoodItem {
  name: string;
  grams: string;
  calories: string;
  protein: number;
  carbs: number;
  fat: number;
  kcalPerGram: number | null;
  proteinPerGram: number | null;
  carbsPerGram: number | null;
  fatPerGram: number | null;
}

const CONFIDENCE_LABELS: Record<AiFoodAnalysis['confidence'], { text: string; cls: string }> = {
  high: { text: '高信心度', cls: 'bg-emerald-100 text-emerald-700' },
  medium: { text: '中信心度', cls: 'bg-amber-100 text-amber-800' },
  low: { text: '低信心度', cls: 'bg-rose-100 text-rose-700' },
};

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function toEditableItems(items: AiFoodItem[], divisor: number): EditableFoodItem[] {
  const safeDiv = divisor > 0 ? divisor : 1;
  return items.map((item) => {
    const hasGrams = item.grams > 0;
    const scaledGrams = Math.round(item.grams / safeDiv);
    const scaledCalories = Math.round(item.calories / safeDiv);
    const scaledProtein = round1(item.protein / safeDiv);
    const scaledCarbs = round1(item.carbs / safeDiv);
    const scaledFat = round1(item.fat / safeDiv);

    return {
      name: item.name,
      grams: String(scaledGrams),
      calories: String(scaledCalories),
      protein: scaledProtein,
      carbs: scaledCarbs,
      fat: scaledFat,
      kcalPerGram: hasGrams ? item.calories / item.grams : null,
      proteinPerGram: hasGrams ? item.protein / item.grams : null,
      carbsPerGram: hasGrams ? item.carbs / item.grams : null,
      fatPerGram: hasGrams ? item.fat / item.grams : null,
    };
  });
}

function sumEditableItems(items: EditableFoodItem[]): {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
} {
  let calories = 0;
  let protein = 0;
  let carbs = 0;
  let fat = 0;

  for (const item of items) {
    const kcal = Number(item.calories);
    if (Number.isFinite(kcal) && kcal > 0) {
      calories += kcal;
    }
    if (Number.isFinite(item.protein) && item.protein > 0) {
      protein += item.protein;
    }
    if (Number.isFinite(item.carbs) && item.carbs > 0) {
      carbs += item.carbs;
    }
    if (Number.isFinite(item.fat) && item.fat > 0) {
      fat += item.fat;
    }
  }

  return {
    calories: Math.round(calories),
    protein: round1(protein),
    carbs: round1(carbs),
    fat: round1(fat),
  };
}

export function AiFoodModal({
  date,
  defaultMealType,
  onClose,
  onAddMeal,
  onUnauthorized,
}: AiFoodModalProps) {
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const albumInputRef = useRef<HTMLInputElement | null>(null);

  const [mode, setMode] = useState<'photo' | 'text'>('photo');
  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);
  const [processingImage, setProcessingImage] = useState(false);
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
  const [editableItems, setEditableItems] = useState<EditableFoodItem[]>([]);

  const applyTotals = (totals: {
    calories: number;
    protein: number;
    carbs: number;
    fat: number;
  }) => {
    setCalories(String(totals.calories));
    setProtein(String(totals.protein));
    setCarbs(String(totals.carbs));
    setFat(String(totals.fat));
  };

  const applyScaledResult = (result: AiFoodAnalysis, divisor: number) => {
    const safeDiv = divisor > 0 ? divisor : 1;
    setName(result.name);

    if (result.items && result.items.length > 0) {
      const nextItems = toEditableItems(result.items, safeDiv);
      setEditableItems(nextItems);
      applyTotals(sumEditableItems(nextItems));
    } else {
      setEditableItems([]);
      applyTotals({
        calories: Math.round(result.calories / safeDiv),
        protein: round1(result.protein / safeDiv),
        carbs: round1(result.carbs / safeDiv),
        fat: round1(result.fat / safeDiv),
      });
    }

    const shareNote = safeDiv !== 1 ? `（除以 ${safeDiv} 人份）` : '';
    setNotes(`${result.notes}${shareNote}`.trim());
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    setError(null);
    setProcessingImage(true);
    try {
      const dataUrl = await downsizeImageToJpegDataUrl(file);
      setPreviewDataUrl(dataUrl);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : IMAGE_READ_ERROR_MESSAGE);
    } finally {
      setProcessingImage(false);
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

  const handleItemNameChange = (index: number, nextName: string) => {
    setEditableItems((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, name: nextName } : item)),
    );
  };

  const handleItemGramsChange = (index: number, rawValue: string) => {
    const next = editableItems.map((item, idx) => {
      if (idx !== index) return item;
      const parsed = Number(rawValue);
      const safeGrams = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;

      if (item.kcalPerGram !== null) {
        return {
          ...item,
          grams: rawValue,
          calories: String(Math.round(safeGrams * item.kcalPerGram)),
          protein:
            item.proteinPerGram !== null ? round1(safeGrams * item.proteinPerGram) : item.protein,
          carbs: item.carbsPerGram !== null ? round1(safeGrams * item.carbsPerGram) : item.carbs,
          fat: item.fatPerGram !== null ? round1(safeGrams * item.fatPerGram) : item.fat,
        };
      }
      return { ...item, grams: rawValue };
    });
    setEditableItems(next);
    applyTotals(sumEditableItems(next));
  };

  const handleItemCaloriesChange = (index: number, rawValue: string) => {
    const next = editableItems.map((item, idx) => {
      if (idx !== index) return item;
      const parsedKcal = Number(rawValue);
      const parsedGrams = Number(item.grams);
      const nextKcalPerGram =
        Number.isFinite(parsedKcal) &&
        parsedKcal >= 0 &&
        Number.isFinite(parsedGrams) &&
        parsedGrams > 0
          ? parsedKcal / parsedGrams
          : item.kcalPerGram;
      return {
        ...item,
        calories: rawValue,
        kcalPerGram: nextKcalPerGram,
      };
    });
    setEditableItems(next);
    applyTotals(sumEditableItems(next));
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
            {/* Hidden file inputs: camera (with capture) and album (without capture) */}
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleFileChange}
              className="hidden"
            />
            <input
              ref={albumInputRef}
              type="file"
              accept="image/*,.heic,.heif,image/heic,image/heif"
              onChange={handleFileChange}
              className="hidden"
            />

            <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-rose-200 bg-rose-50/40 p-4 text-center">
              {previewDataUrl ? (
                <img
                  src={previewDataUrl}
                  alt="餐點預覽"
                  className="max-h-48 rounded-xl object-contain"
                />
              ) : (
                <>
                  <span className="text-2xl">📸</span>
                  <span className="text-sm font-medium text-slate-600">
                    {processingImage ? '正在轉換並壓縮照片...' : '請拍照或從相簿選擇餐點照片'}
                  </span>
                  <span className="text-xs text-slate-400">
                    支援 iPhone HEIC，自動轉為 1024px JPEG
                  </span>
                </>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={processingImage || loading}
                onClick={() => cameraInputRef.current?.click()}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 py-2.5 text-sm font-semibold text-rose-600 transition hover:bg-rose-100 disabled:opacity-60"
              >
                <span>📷</span>
                <span>拍照</span>
              </button>
              <button
                type="button"
                disabled={processingImage || loading}
                onClick={() => albumInputRef.current?.click()}
                className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
              >
                <span>🖼️</span>
                <span>從相簿選</span>
              </button>
            </div>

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
          disabled={loading || processingImage}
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

            {/* Per-item breakdown */}
            {editableItems.length > 0 && (
              <div className="space-y-2 rounded-xl border border-slate-100 bg-slate-50/70 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700">
                    分項明細（{editableItems.length} 項）
                  </span>
                  <span className="text-[11px] text-slate-400">修改克數或熱量會同步更新總計</span>
                </div>
                <div className="space-y-2">
                  {editableItems.map((item, idx) => (
                    <div
                      key={idx}
                      className="rounded-lg border border-slate-200/80 bg-white p-2 space-y-1.5"
                    >
                      <div className="grid grid-cols-12 items-center gap-1.5">
                        <input
                          type="text"
                          value={item.name}
                          onChange={(e) => handleItemNameChange(idx, e.target.value)}
                          aria-label={`品項 ${idx + 1} 名稱`}
                          className="col-span-6 rounded-lg border border-slate-200 px-2 py-1 text-xs font-medium text-slate-700 focus:border-rose-400 focus:outline-none"
                        />
                        <div className="col-span-3 flex items-center gap-1">
                          <input
                            type="number"
                            min={0}
                            max={2000}
                            value={item.grams}
                            onChange={(e) => handleItemGramsChange(idx, e.target.value)}
                            aria-label={`品項 ${idx + 1} 克數`}
                            className="w-full rounded-lg border border-slate-200 px-1.5 py-1 text-right text-xs text-slate-700 focus:border-rose-400 focus:outline-none"
                          />
                          <span className="text-[11px] text-slate-400">g</span>
                        </div>
                        <div className="col-span-3 flex items-center gap-1">
                          <input
                            type="number"
                            min={0}
                            max={3000}
                            value={item.calories}
                            onChange={(e) => handleItemCaloriesChange(idx, e.target.value)}
                            aria-label={`品項 ${idx + 1} 熱量`}
                            className="w-full rounded-lg border border-slate-200 px-1.5 py-1 text-right text-xs font-semibold text-rose-600 focus:border-rose-400 focus:outline-none"
                          />
                          <span className="text-[11px] text-slate-400">卡</span>
                        </div>
                      </div>
                      {(item.protein > 0 || item.carbs > 0 || item.fat > 0) && (
                        <div className="text-[11px] text-slate-400">
                          蛋白 {item.protein}g · 碳水 {item.carbs}g · 脂肪 {item.fat}g
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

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
