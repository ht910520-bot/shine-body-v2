import { useCallback, useEffect, useState } from 'react';
import {
  SETTING_IDS,
  type ExerciseData,
  type MealData,
  type MealType,
  type WeightData,
} from '../shared/types';
import { AiFoodModal } from './components/AiFoodModal';
import { SyncBadge } from './components/SyncBadge';
import { checkSession } from './lib/api';
import { getTodayDateString } from './lib/date';
import {
  generateUuid,
  selectActiveExercisesByDate,
  selectActiveMealsByDate,
  selectActiveWeights,
  selectSettings,
} from './lib/storage';
import { useSyncStore } from './lib/sync';
import { LoginPage } from './pages/LoginPage';
import { MealsTab } from './pages/MealsTab';
import { SettingsTab } from './pages/SettingsTab';
import { TodayTab } from './pages/TodayTab';
import { WeightTab } from './pages/WeightTab';

type TabKey = 'today' | 'weight' | 'meals' | 'settings';

const TAB_ITEMS: Array<{ key: TabKey; label: string; icon: string }> = [
  { key: 'today', label: '今天', icon: '☀️' },
  { key: 'weight', label: '體重', icon: '⚖️' },
  { key: 'meals', label: '飲食', icon: '🍽️' },
  { key: 'settings', label: '設定', icon: '⚙️' },
];

function MainApp({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [activeTab, setActiveTab] = useState<TabKey>('today');
  const [selectedDate, setSelectedDate] = useState<string>(getTodayDateString());
  const [aiModalMealType, setAiModalMealType] = useState<MealType | null>(null);

  const sync = useSyncStore(onUnauthorized);
  const { records, dirtyIds, serverVersion, lastSyncedAt } = sync.state;

  const weights = selectActiveWeights(records);
  const meals = selectActiveMealsByDate(records, selectedDate);
  const exercises = selectActiveExercisesByDate(records, selectedDate);
  const { dailyKcalTarget, goalWeightKg } = selectSettings(records);
  const latestWeightKg = weights[0]?.data.kg ?? null;

  const handleSaveWeight = (data: WeightData, existingId?: string) => {
    const id = existingId ?? generateUuid();
    const prev = records[id];
    sync.upsertRecord({
      id,
      kind: 'weight',
      updatedAt: Math.max(Date.now(), prev ? prev.updatedAt + 1 : 0),
      deleted: false,
      data,
    });
  };

  const handleSaveMeal = (data: MealData, existingId?: string) => {
    const id = existingId ?? generateUuid();
    const prev = records[id];
    sync.upsertRecord({
      id,
      kind: 'meal',
      updatedAt: Math.max(Date.now(), prev ? prev.updatedAt + 1 : 0),
      deleted: false,
      data,
    });
  };

  const handleSaveExercise = (data: ExerciseData, existingId?: string) => {
    const id = existingId ?? generateUuid();
    const prev = records[id];
    sync.upsertRecord({
      id,
      kind: 'exercise',
      updatedAt: Math.max(Date.now(), prev ? prev.updatedAt + 1 : 0),
      deleted: false,
      data,
    });
  };

  const handleSaveSettings = (nextDailyKcalTarget: number, nextGoalWeightKg: number | null) => {
    const now = Date.now();
    const prevKcal = records[SETTING_IDS.dailyKcalTarget];
    sync.upsertRecord({
      id: SETTING_IDS.dailyKcalTarget,
      kind: 'setting',
      updatedAt: Math.max(now, prevKcal ? prevKcal.updatedAt + 1 : 0),
      deleted: false,
      data: { key: 'dailyKcalTarget', value: nextDailyKcalTarget },
    });

    const prevGoal = records[SETTING_IDS.goalWeightKg];
    sync.upsertRecord({
      id: SETTING_IDS.goalWeightKg,
      kind: 'setting',
      updatedAt: Math.max(now, prevGoal ? prevGoal.updatedAt + 1 : 0),
      deleted: false,
      data: { key: 'goalWeightKg', value: nextGoalWeightKg },
    });
  };

  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col pb-24">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-30 flex items-center justify-between bg-[#fff7fa]/90 px-4 py-3 backdrop-blur-md">
        <div className="flex items-center gap-2">
          <img src="/favicon.svg" alt="" className="h-8 w-8 rounded-xl shadow-xs" />
          <div>
            <h1 className="text-base font-extrabold tracking-tight text-slate-800">閃耀體態</h1>
            <p className="text-[10px] font-medium text-rose-400">AI 飲食卡路里管家</p>
          </div>
        </div>

        <SyncBadge
          status={sync.status}
          dirtyCount={dirtyIds.length}
          errorMessage={sync.errorMessage}
          onRetry={() => void sync.syncNow(false)}
        />
      </header>

      {/* Main Content */}
      <main className="flex-1 px-4 pt-2">
        {activeTab === 'today' && (
          <TodayTab
            date={selectedDate}
            onDateChange={setSelectedDate}
            dailyKcalTarget={dailyKcalTarget}
            latestWeightKg={latestWeightKg}
            meals={meals}
            exercises={exercises}
            onSaveExercise={handleSaveExercise}
            onDeleteExercise={sync.deleteRecord}
            onOpenAiModal={() => setAiModalMealType('lunch')}
            onGoToTab={(tab) => setActiveTab(tab)}
          />
        )}

        {activeTab === 'weight' && (
          <WeightTab
            weights={weights}
            goalWeightKg={goalWeightKg}
            onSaveWeight={handleSaveWeight}
            onDeleteWeight={sync.deleteRecord}
          />
        )}

        {activeTab === 'meals' && (
          <MealsTab
            date={selectedDate}
            onDateChange={setSelectedDate}
            dailyKcalTarget={dailyKcalTarget}
            meals={meals}
            onSaveMeal={handleSaveMeal}
            onDeleteMeal={sync.deleteRecord}
            onOpenAiModal={(mealType) => setAiModalMealType(mealType)}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsTab
            dailyKcalTarget={dailyKcalTarget}
            goalWeightKg={goalWeightKg}
            serverVersion={serverVersion}
            dirtyCount={dirtyIds.length}
            lastSyncedAt={lastSyncedAt}
            syncStatus={sync.status}
            records={records}
            onSaveSettings={handleSaveSettings}
            onSyncNow={sync.syncNow}
            onWipeLocal={sync.wipeLocalAndReload}
            onUnauthorized={onUnauthorized}
            onLoggedOut={onUnauthorized}
          />
        )}
      </main>

      {/* Bottom Tab Bar */}
      <nav
        aria-label="主導覽列"
        className="safe-bottom fixed right-0 bottom-0 left-0 z-40 border-t border-rose-100 bg-white/95 backdrop-blur-md"
      >
        <div className="mx-auto grid max-w-md grid-cols-4 px-2 pt-2">
          {TAB_ITEMS.map((tab) => {
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className={`flex flex-col items-center gap-0.5 rounded-2xl py-1.5 transition ${
                  active ? 'bg-rose-50 text-rose-600' : 'text-slate-400 hover:text-slate-600'
                }`}
              >
                <span className="text-lg leading-none">{tab.icon}</span>
                <span className={`text-[11px] ${active ? 'font-bold' : 'font-medium'}`}>
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* AI Food Analysis Modal */}
      {aiModalMealType !== null && (
        <AiFoodModal
          date={selectedDate}
          defaultMealType={aiModalMealType}
          onClose={() => setAiModalMealType(null)}
          onAddMeal={(meal) => handleSaveMeal(meal)}
          onUnauthorized={onUnauthorized}
        />
      )}
    </div>
  );
}

export function App() {
  const [pathname, setPathname] = useState<string>(() => window.location.pathname);
  const [authChecked, setAuthChecked] = useState<boolean>(false);
  const [authenticated, setAuthenticated] = useState<boolean>(false);

  const navigate = useCallback((to: string) => {
    window.history.pushState({}, '', to);
    setPathname(new URL(to, window.location.origin).pathname);
  }, []);

  const redirectToLogin = useCallback(() => {
    setAuthenticated(false);
    setAuthChecked(true);
    const currentPath = `${window.location.pathname}${window.location.search}`;
    if (window.location.pathname !== '/login') {
      const target =
        currentPath && currentPath !== '/'
          ? `/login?next=${encodeURIComponent(currentPath)}`
          : '/login';
      navigate(target);
    }
  }, [navigate]);

  useEffect(() => {
    const onPopState = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (pathname === '/login') {
      setAuthChecked(true);
      return;
    }
    let cancelled = false;
    void checkSession().then((ok) => {
      if (cancelled) return;
      if (ok) {
        setAuthenticated(true);
        setAuthChecked(true);
      } else {
        redirectToLogin();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [pathname, redirectToLogin]);

  if (pathname === '/login') {
    return (
      <LoginPage
        onSuccess={(redirectPath) => {
          setAuthenticated(true);
          setAuthChecked(true);
          navigate(redirectPath);
        }}
      />
    );
  }

  if (!authChecked || !authenticated) {
    return (
      <div className="flex min-h-dvh items-center justify-center text-sm text-rose-400">
        載入中...
      </div>
    );
  }

  return <MainApp onUnauthorized={redirectToLogin} />;
}
