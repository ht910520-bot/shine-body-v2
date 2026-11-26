import type { SyncStatus } from '../lib/sync';

interface SyncBadgeProps {
  status: SyncStatus;
  dirtyCount: number;
  errorMessage: string | null;
  onRetry: () => void;
}

export function SyncBadge({ status, dirtyCount, errorMessage, onRetry }: SyncBadgeProps) {
  if (status === 'syncing') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-100 px-3 py-1 text-xs font-medium text-sky-700">
        <span className="h-2 w-2 animate-pulse rounded-full bg-sky-500" />
        同步中
      </span>
    );
  }

  if (status === 'offline') {
    return (
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-xs font-medium text-amber-800 transition hover:bg-amber-200"
        title="點擊嘗試重新同步"
      >
        <span className="h-2 w-2 rounded-full bg-amber-500" />
        {dirtyCount > 0 ? `離線（有 ${dirtyCount} 筆未上傳）` : '離線'}
      </button>
    );
  }

  if (status === 'error') {
    return (
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex items-center gap-1.5 rounded-full bg-rose-100 px-3 py-1 text-xs font-medium text-rose-700 transition hover:bg-rose-200"
        title={errorMessage ?? '同步錯誤，點擊重試'}
      >
        <span className="h-2 w-2 rounded-full bg-rose-500" />
        錯誤 · 重試
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onRetry}
      className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 text-xs font-medium text-emerald-700 transition hover:bg-emerald-200"
      title="已與雲端同步，點擊手動檢查更新"
    >
      <span className="h-2 w-2 rounded-full bg-emerald-500" />
      已同步
    </button>
  );
}
