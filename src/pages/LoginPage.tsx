import { useState, type FormEvent } from 'react';
import { sanitizeNextRedirect } from '../../shared/validation';
import { ApiError, loginWithCode } from '../lib/api';

interface LoginPageProps {
  onSuccess: (redirectPath: string) => void;
}

export function LoginPage({ onSuccess }: LoginPageProps) {
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!code.trim()) {
      setError('請輸入存取碼');
      return;
    }
    setLoading(true);
    setError(null);

    try {
      await loginWithCode(code.trim());
      const params = new URLSearchParams(window.location.search);
      const next = sanitizeNextRedirect(params.get('next'));
      onSuccess(next);
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) {
        setError('嘗試次數過多，請於 1 分鐘後再試');
      } else if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('無法連線到伺服器，請檢查網路狀態');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-dvh items-center justify-center px-5 py-10">
      <div className="w-full max-w-sm rounded-3xl bg-white/95 p-7 shadow-lg ring-1 ring-rose-100">
        <div className="mb-6 flex flex-col items-center text-center">
          <img src="/icon-192.svg" alt="閃耀體態" className="mb-3 h-16 w-16 rounded-2xl shadow-sm" />
          <h1 className="text-xl font-bold text-slate-800">閃耀體態</h1>
          <p className="mt-1 text-xs font-medium text-rose-500">AI 飲食卡路里管家</p>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div>
            <label htmlFor="access-code" className="mb-1.5 block text-xs font-semibold text-slate-600">
              個人存取碼
            </label>
            <input
              id="access-code"
              type="password"
              autoComplete="current-password"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="請輸入存取碼"
              className="w-full rounded-2xl border border-rose-200 bg-rose-50/30 px-4 py-3 text-sm text-slate-800 placeholder:text-slate-400 focus:border-rose-400 focus:bg-white focus:outline-none"
            />
          </div>

          {error && (
            <div className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-2xl bg-gradient-to-r from-rose-400 via-pink-400 to-amber-300 py-3 text-sm font-bold text-white shadow-sm transition hover:opacity-95 active:scale-[0.99] disabled:opacity-60"
          >
            {loading ? '驗證中...' : '進入管家'}
          </button>
        </form>
      </div>
    </div>
  );
}
