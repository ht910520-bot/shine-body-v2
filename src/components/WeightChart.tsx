import type { WeightRecord } from '../../shared/types';
import { formatShortDate } from '../lib/date';

interface WeightChartProps {
  records: WeightRecord[]; // newest first or any order; sorted internally oldest->newest
  goalWeightKg: number | null;
}

export function WeightChart({ records, goalWeightKg }: WeightChartProps) {
  const sorted = [...records]
    .sort((a, b) => (a.data.date < b.data.date ? -1 : a.data.date > b.data.date ? 1 : a.updatedAt - b.updatedAt))
    .slice(-30); // show recent 30 points for readability

  if (sorted.length === 0) {
    return (
      <div className="flex h-44 flex-col items-center justify-center rounded-2xl border border-dashed border-rose-200 bg-white/60 text-sm text-slate-400">
        尚無體重紀錄，新增第一筆後將顯示趨勢圖
      </div>
    );
  }

  const width = 340;
  const height = 180;
  const padLeft = 40;
  const padRight = 16;
  const padTop = 18;
  const padBottom = 28;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const values = sorted.map((r) => r.data.kg);
  if (goalWeightKg !== null) {
    values.push(goalWeightKg);
  }

  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const spread = Math.max(2, rawMax - rawMin);
  const minY = Math.floor((rawMin - spread * 0.2) * 10) / 10;
  const maxY = Math.ceil((rawMax + spread * 0.2) * 10) / 10;
  const rangeY = Math.max(0.5, maxY - minY);

  const toX = (idx: number) =>
    sorted.length === 1 ? padLeft + plotW / 2 : padLeft + (idx / (sorted.length - 1)) * plotW;
  const toY = (kg: number) => padTop + ((maxY - kg) / rangeY) * plotH;

  const points = sorted.map((r, i) => ({
    x: toX(i),
    y: toY(r.data.kg),
    kg: r.data.kg,
    date: r.data.date,
  }));

  const linePath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');

  const areaPath =
    points.length >= 2
      ? `${linePath} L ${points[points.length - 1]!.x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${points[0]!.x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`
      : '';

  const goalY = goalWeightKg !== null ? toY(goalWeightKg) : null;
  const midYVal = Math.round(((minY + maxY) / 2) * 10) / 10;

  return (
    <div className="rounded-2xl bg-white/90 p-3 shadow-sm ring-1 ring-rose-100">
      <div className="mb-1 flex items-center justify-between px-1">
        <span className="text-xs font-semibold text-slate-600">體重趨勢（最近 {sorted.length} 筆）</span>
        {goalWeightKg !== null && (
          <span className="text-xs text-emerald-600">--- 目標 {goalWeightKg.toFixed(1)} kg</span>
        )}
      </div>

      <svg viewBox={`0 0 ${width} ${height}`} className="h-44 w-full overflow-visible">
        <defs>
          <linearGradient id="weightArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#f472b6" stopOpacity="0.30" />
            <stop offset="100%" stopColor="#f472b6" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {/* Horizontal grid lines */}
        {[maxY, midYVal, minY].map((val, idx) => {
          const y = toY(val);
          return (
            <g key={idx}>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={y}
                y2={y}
                stroke="#f1f5f9"
                strokeWidth="1"
              />
              <text
                x={padLeft - 6}
                y={y + 3}
                textAnchor="end"
                fontSize="10"
                fill="#94a3b8"
              >
                {val.toFixed(1)}
              </text>
            </g>
          );
        })}

        {/* Goal weight dashed line */}
        {goalY !== null && (
          <line
            x1={padLeft}
            x2={width - padRight}
            y1={goalY}
            y2={goalY}
            stroke="#10b981"
            strokeWidth="1.5"
            strokeDasharray="4 4"
          />
        )}

        {/* Area & trend line */}
        {areaPath && <path d={areaPath} fill="url(#weightArea)" />}
        {points.length >= 2 && (
          <path
            d={linePath}
            fill="none"
            stroke="#ec4899"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {/* Data points */}
        {points.map((p, idx) => (
          <g key={`${p.date}-${idx}`}>
            <circle cx={p.x} cy={p.y} r="3.8" fill="#ffffff" stroke="#ec4899" strokeWidth="2.2" />
            {(idx === 0 || idx === points.length - 1) && (
              <text
                x={p.x}
                y={height - 8}
                textAnchor={idx === 0 ? 'start' : 'end'}
                fontSize="10"
                fill="#64748b"
              >
                {formatShortDate(p.date)}
              </text>
            )}
          </g>
        ))}
      </svg>
    </div>
  );
}
