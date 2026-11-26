import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { BackupSummary, SyncRecord } from '../../shared/types';
import { CLEAR_CLOUD_CONFIRM_TEXT, isValidWeightKg } from '../../shared/validation';
import {
  ApiError,
  clearCloudData,
  fetchBackups,
  logoutSession,
  restoreServerBackup,
} from '../lib/api';
import { formatTimestamp, getTodayDateString } from '../lib/date';
import type { SyncStatus } from '../lib/sync';

interface SettingsTabProps {
  dailyKcalTarget: number;
  goalWeightKg: number | null;
  serverVersion: number;
  dirtyCount: number;
  lastSyncedAt: number | null;
  syncStatus: SyncStatus;
  records: Record<string, SyncRecord>;
  onSaveSettings: (dailyKcalTarget: number, goalWeightKg: number | null) => void;
  onSyncNow: (forceFullPull?: boolean) => Promise<void>;
  onWipeLocal: () => Promise<void>;
  onUnauthorized: () => void;
  onLoggedOut: () => void;
}

export function SettingsTab({
  dailyKcalTarget,
  goalWeightKg,
  serverVersion,
  dirtyCount,
  lastSyncedAt,
  syncStatus,
  records,
  onSaveSettings,
  onSyncNow,
  onWipeLocal,
  onUnauthorized,
  onLoggedOut,
}: SettingsTabProps) {
  const [kcalInput, setKcalInput] = useState(String(dailyKcalTarget));
  const [goalInput, setGoalInput] = useState(goalWeightKg !== null ? String(goalWeightKg) : '');
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const [backups, setBackups] = useState<BackupSummary[]>([]);
  const [backupsLoading, setBackupsLoading] = useState(false);
  const [backupsError, setBackupsError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  // Two-step cloud clear dialog state
  const [clearCloudStep, setClearCloudStep] = useState<0 | 1 | 2>(0);
  const [clearConfirmInput, setClearConfirmInput] = useState('');
  const [clearBusy, setClearBusy] = useState(false);

  useEffect(() => {
    setKcalInput(String(dailyKcalTarget));
  }, [dailyKcalTarget]);

  useEffect(() => {
    setGoalInput(goalWeightKg !== null ? String(goalWeightKg) : '');
  }, [goalWeightKg]);

  const loadBackups = useCallback(async () => {
    setBackupsLoading(true);
    setBackupsError(null);
    try {
      const list = await fetchBackups();
      setBackups(list);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setBackupsError(err instanceof Error ? err.message : '無法取得雲端備份列表');
    } finally {
      setBackupsLoading(false);
    }
  }, [onUnauthorized]);

  useEffect(() => {
    void loadBackups();
  }, [loadBackups]);

  const handleSaveTargets = (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSaveMsg(null);

    const kcal = Number(kcalInput);
    if (!Number.isFinite(kcal) || kcal < 500 || kcal > 10000) {
      setFormError('每日熱量目標請設定在 500 至 10000 kcal 之間');
      return;
    }

    let nextGoal: number | null = null;
    if (goalInput.trim() !== '') {
      const g = Number(goalInput);
      if (!isValidWeightKg(g)) {
        setFormError('目標體重請設定在 25 至 300 公斤之間');
        return;
      }
      nextGoal = Math.round(g * 10) / 10;
    }

    onSaveSettings(Math.round(kcal), nextGoal);
    setSaveMsg('已儲存設定並排程同步');
  };

  const handleExportJson = () => {
    const payload = {
      app: 'shine-body-v2',
      exportedAt: new Date().toISOString(),
      serverVersion,
      records: Object.values(records),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `shine-body-v2-backup-${getTodayDateString()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleRestoreBackup = async (backup: BackupSummary) => {
    const ok = window.confirm(
      `確定要還原 #${backup.id}（${formatTimestamp(backup.createdAt)}，共 ${backup.count} 筆有效資料）嗎？系統會先自動備份目前狀態再進行還原。`,
    );
    if (!ok) return;
    setActionMsg(null);
    try {
      await restoreServerBackup(backup.id);
      await onSyncNow(true);
      await loadBackups();
      setActionMsg(`已成功還原備份 #${backup.id}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setActionMsg(err instanceof Error ? err.message : '還原失敗');
    }
  };

  const handleClearLocal = async () => {
    const ok = window.confirm(
      '確定要清除本機快取資料嗎？此操作不會影響雲端資料，清除後將重新從雲端拉取最新資料。',
    );
    if (!ok) return;
    setActionMsg(null);
    await onWipeLocal();
    setActionMsg('已清除本機資料並重新從雲端同步');
  };

  const handleClearCloudConfirm = async () => {
    if (clearConfirmInput.trim() !== CLEAR_CLOUD_CONFIRM_TEXT) return;
    setClearBusy(true);
    setActionMsg(null);
    try {
      await clearCloudData(clearConfirmInput.trim());
      setClearCloudStep(0);
      setClearConfirmInput('');
      await onSyncNow(true);
      await loadBackups();
      setActionMsg('已清除雲端資料（清除前已自動建立一份雲端備份）');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onUnauthorized();
        return;
      }
      setActionMsg(err instanceof Error ? err.message : '清除雲端資料失敗');
    } finally {
      setClearBusy(false);
    }
  };

  const handleLogout = async () => {
    try {
      await logoutSession();
    } catch {
      // still transition to login page
    }
    onLoggedOut();
  };

  return (
    <div className="space-y-4">
      {/* Personal Goals */}
      <section className="rounded-3xl bg-white/95 p-4 shadow-sm ring-1 ring-rose-100">
        <h2 className="mb-3 text-sm font-bold text-slate-800">個人目標設定</h2>
        <form onSubmit={handleSaveTargets} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs text-slate-500">每日熱量目標 (kcal)</label>
              <input
                type="number"
                min={500}
                max={10000}
                required
                value={kcalInput}
                onChange={(e) => setKcalInput(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-slate-500">目標體重 (kg，選填)</label>
              <input
                type="number"
                step="0.1"
                min={25}
                max={300}
                placeholder="例如：55.0"
                value={goalInput}
                onChange={(e) => setGoalInput(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold"
              />
            </div>
          </div>

          {formError && (
            <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700">{formError}</p>
          )}
          {saveMsg && (
            <p className="rounded-xl bg-emerald-50 px-3 py-2 text-xs text-emerald-700">{saveMsg}</p>
          )}

          <button
            type="submit"
            className="w-full rounded-xl bg-gradient-to-r from-rose-400 to-pink-500 py-2.5 text-sm font-bold text-white shadow-sm hover:opacity-95"
          >
            儲存目標
          </button>
        </form>
      </section>

      {/* Sync Info */}
      <section className="rounded-3xl bg-white/95 p-4 shadow-sm ring-1 ring-rose-100">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-800">雲端同步狀態</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              版本 v{serverVersion} · 未上傳 {dirtyCount} 筆 · 狀態：{syncStatus}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-400">
              最後同步：{lastSyncedAt ? formatTimestamp(lastSyncedAt) : '尚未同步'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void onSyncNow(false)}
            className="rounded-xl bg-sky-100 px-3.5 py-2 text-xs font-bold text-sky-700 hover:bg-sky-200"
          >
            立即同步
          </button>
        </div>
      </section>

      {/* Export & Server Backups */}
      <section className="rounded-3xl bg-white/95 p-4 shadow-sm ring-1 ring-rose-100">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-800">備份與還原</h2>
          <button
            type="button"
            onClick={handleExportJson}
            className="rounded-xl bg-amber-100 px-3 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-200"
          >
            下載備份 JSON
          </button>
        </div>

        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs text-slate-500">雲端自動快照（每 6 小時自動保留最新 30 份）</span>
          <button
            type="button"
            onClick={() => void loadBackups()}
            className="text-xs font-semibold text-rose-500 hover:underline"
          >
            重新整理
          </button>
        </div>

        {backupsLoading && <p className="py-3 text-center text-xs text-slate-400">載入備份列表中...</p>}
        {backupsError && (
          <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700">{backupsError}</p>
        )}
        {!backupsLoading && backups.length === 0 && !backupsError && (
          <p className="py-3 text-center text-xs text-slate-400">尚無雲端快照</p>
        )}
        {backups.length > 0 && (
          <ul className="max-h-56 divide-y divide-slate-100 overflow-y-auto">
            {backups.map((b) => (
              <li key={b.id} className="flex items-center justify-between py-2">
                <div>
                  <p className="text-xs font-semibold text-slate-700">
                    快照 #{b.id}（v{b.version} · {b.count} 筆）
                  </p>
                  <p className="text-[11px] text-slate-400">{formatTimestamp(b.createdAt)}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleRestoreBackup(b)}
                  className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-rose-100 hover:text-rose-700"
                >
                  還原
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {actionMsg && (
        <div className="rounded-2xl bg-sky-50 px-4 py-2.5 text-xs font-medium text-sky-800">
          {actionMsg}
        </div>
      )}

      {/* Danger Zone: Separate Local vs Cloud Clear */}
      <section className="rounded-3xl bg-white/95 p-4 shadow-sm ring-1 ring-rose-200">
        <h2 className="mb-3 text-sm font-bold text-rose-700">資料清除與帳號</h2>

        <div className="space-y-2.5">
          <div className="flex items-center justify-between rounded-2xl bg-slate-50 p-3">
            <div>
              <p className="text-xs font-bold text-slate-700">清除本機資料</p>
              <p className="text-[11px] text-slate-400">僅清空此裝置快取，重新從雲端載入</p>
            </div>
            <button
              type="button"
              onClick={() => void handleClearLocal()}
              className="rounded-xl bg-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-300"
            >
              清除本機資料
            </button>
          </div>

          <div className="rounded-2xl bg-rose-50/80 p-3">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-bold text-rose-700">清除雲端資料</p>
                <p className="text-[11px] text-rose-500">
                  會先建立備份快照，再於雲端標記全部刪除並同步至各裝置
                </p>
              </div>
              {clearCloudStep === 0 && (
                <button
                  type="button"
                  onClick={() => setClearCloudStep(1)}
                  className="shrink-0 rounded-xl bg-rose-500 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-600"
                >
                  清除雲端資料
                </button>
              )}
            </div>

            {clearCloudStep === 1 && (
              <div className="mt-3 space-y-2 border-t border-rose-200 pt-3">
                <p className="text-xs font-semibold text-rose-800">
                  第一步確認：您確定要清除所有雲端飲食、體重、運動與設定紀錄嗎？
                </p>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setClearCloudStep(0)}
                    className="rounded-lg bg-white px-3 py-1 text-xs text-slate-600"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={() => setClearCloudStep(2)}
                    className="rounded-lg bg-rose-600 px-3 py-1 text-xs font-bold text-white"
                  >
                    繼續下一步
                  </button>
                </div>
              </div>
            )}

            {clearCloudStep === 2 && (
              <div className="mt-3 space-y-2 border-t border-rose-200 pt-3">
                <p className="text-xs font-semibold text-rose-800">
                  第二步確認：請手動輸入「{CLEAR_CLOUD_CONFIRM_TEXT}」以執行清除
                </p>
                <input
                  type="text"
                  value={clearConfirmInput}
                  onChange={(e) => setClearConfirmInput(e.target.value)}
                  placeholder={`請輸入 ${CLEAR_CLOUD_CONFIRM_TEXT}`}
                  className="w-full rounded-xl border border-rose-300 bg-white px-3 py-2 text-xs"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setClearCloudStep(0);
                      setClearConfirmInput('');
                    }}
                    className="rounded-lg bg-white px-3 py-1 text-xs text-slate-600"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={clearBusy || clearConfirmInput.trim() !== CLEAR_CLOUD_CONFIRM_TEXT}
                    onClick={() => void handleClearCloudConfirm()}
                    className="rounded-lg bg-rose-600 px-3 py-1 text-xs font-bold text-white disabled:opacity-40"
                  >
                    {clearBusy ? '清除中...' : '確認清除雲端'}
                  </button>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => void handleLogout()}
            className="w-full rounded-2xl border border-slate-200 py-2.5 text-sm font-semibold text-slate-600 transition hover:bg-slate-100"
          >
            登出帳號
          </button>
        </div>
      </section>
    </div>
  );
}
