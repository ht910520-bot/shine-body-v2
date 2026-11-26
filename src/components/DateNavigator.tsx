import { formatDisplayDate, getTodayDateString, shiftDateString } from '../lib/date';

interface DateNavigatorProps {
  date: string;
  onChange: (nextDate: string) => void;
}

export function DateNavigator({ date, onChange }: DateNavigatorProps) {
  const today = getTodayDateString();
  const isToday = date === today;

  return (
    <div className="flex items-center justify-between gap-2 rounded-2xl bg-white/85 px-3 py-2 shadow-sm ring-1 ring-rose-100">
      <button
        type="button"
        onClick={() => onChange(shiftDateString(date, -1))}
        className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-600 transition hover:bg-rose-50 active:scale-95"
        aria-label="前一天"
      >
        ‹
      </button>

      <div className="flex items-center gap-2">
        <label className="relative flex cursor-pointer items-center gap-1.5 rounded-xl px-2 py-1 text-sm font-semibold text-slate-700 hover:bg-rose-50">
          <span>{formatDisplayDate(date)}</span>
          <input
            type="date"
            value={date}
            onChange={(e) => {
              if (e.target.value) onChange(e.target.value);
            }}
            className="absolute inset-0 cursor-pointer opacity-0"
            aria-label="選擇日期"
          />
        </label>
        {!isToday && (
          <button
            type="button"
            onClick={() => onChange(today)}
            className="rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-medium text-rose-700 hover:bg-rose-200"
          >
            回今天
          </button>
        )}
      </div>

      <button
        type="button"
        onClick={() => onChange(shiftDateString(date, 1))}
        className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-600 transition hover:bg-rose-50 active:scale-95"
        aria-label="後一天"
      >
        ›
      </button>
    </div>
  );
}
