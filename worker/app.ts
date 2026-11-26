import {
  CLEAR_CLOUD_CONFIRM_TEXT,
  MAX_AI_HINT_LENGTH,
  MAX_AI_TEXT_LENGTH,
  MAX_IMAGE_BASE64_BYTES,
  MAX_SYNC_BODY_BYTES,
  validateSyncPushRequest,
} from '../shared/validation';
import { analyzeFoodPhoto, analyzeFoodText, normalizeImageDataUrl } from './ai';
import {
  SESSION_COOKIE_NAME,
  buildClearSessionCookie,
  buildSessionCookie,
  checkOriginMatchesHost,
  constantTimeEqual,
  getClientIp,
  jsonResponse,
  parseCookie,
  signSessionToken,
  verifySessionToken,
  withSecurityHeaders,
} from './security';
import type { Env, StoreBackend } from './types';

const MAX_VISION_BODY_BYTES = MAX_IMAGE_BASE64_BYTES + 64 * 1024;
const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const utf8Encoder = new TextEncoder();

async function readJsonBodyWithLimit(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; data: unknown } | { ok: false; status: number; error: string }> {
  const contentLengthHeader = request.headers.get('Content-Length');
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false, status: 400, error: `請求內容超過上限（${maxBytes} bytes）` };
    }
  }

  let text: string;
  try {
    text = await request.text();
  } catch {
    return { ok: false, status: 400, error: '無法讀取請求內容' };
  }

  const byteLen = utf8Encoder.encode(text).byteLength;
  if (byteLen > maxBytes) {
    return { ok: false, status: 400, error: `請求內容超過上限（${maxBytes} bytes）` };
  }

  if (!text.trim()) {
    return { ok: false, status: 400, error: '請求內容不得為空' };
  }

  try {
    return { ok: true, data: JSON.parse(text) };
  } catch {
    return { ok: false, status: 400, error: 'JSON 格式錯誤' };
  }
}

export interface ApiEnv {
  ASSETS?: Pick<Fetcher, 'fetch'>;
  AI: Env['AI'];
  LOGIN_LIMITER: Env['LOGIN_LIMITER'];
  AI_LIMITER: Env['AI_LIMITER'];
  VISION_MODEL: string;
  VISION_FALLBACK_MODELS: string;
  TEXT_MODEL: string;
  APP_ACCESS_CODE: string;
  SESSION_SECRET: string;
}

export async function handleRequest(
  request: Request,
  env: ApiEnv,
  store: StoreBackend,
  nowMs = Date.now(),
): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;

  if (!pathname.startsWith('/api/')) {
    if (!env.ASSETS) {
      return withSecurityHeaders(new Response('Not found', { status: 404 }));
    }
    const assetRes = await env.ASSETS.fetch(request);
    return withSecurityHeaders(assetRes);
  }

  // 1. Health check (no auth)
  if (pathname === '/api/health') {
    if (request.method !== 'GET') {
      return jsonResponse({ error: 'Method Not Allowed' }, { status: 405, headers: { Allow: 'GET' } });
    }
    return jsonResponse({
      ok: true,
      name: 'shine-body-v2',
      time: new Date(nowMs).toISOString(),
    });
  }

  // 2. Method check for logout before auth so GET /api/logout always returns 405
  if (pathname === '/api/logout' && request.method !== 'POST') {
    return jsonResponse({ error: 'Method Not Allowed' }, { status: 405, headers: { Allow: 'POST' } });
  }

  // 3. CSRF Origin check on all state-changing API requests
  if (STATE_CHANGING_METHODS.has(request.method) && !checkOriginMatchesHost(request)) {
    return jsonResponse({ error: '跨來源請求已被拒絕（Origin 不符）' }, { status: 403 });
  }

  // 4. Login (no auth, rate-limited)
  if (pathname === '/api/login') {
    if (request.method !== 'POST') {
      return jsonResponse({ error: 'Method Not Allowed' }, { status: 405, headers: { Allow: 'POST' } });
    }

    const ip = getClientIp(request);
    const limitResult = await env.LOGIN_LIMITER.limit({ key: ip });
    if (!limitResult.success) {
      return jsonResponse({ error: '嘗試次數過多，請稍後再試' }, { status: 429 });
    }

    const bodyRes = await readJsonBodyWithLimit(request, 4096);
    if (!bodyRes.ok) {
      return jsonResponse({ error: bodyRes.error }, { status: bodyRes.status });
    }

    const code =
      typeof bodyRes.data === 'object' && bodyRes.data !== null && 'code' in bodyRes.data
        ? (bodyRes.data as { code?: unknown }).code
        : undefined;

    if (typeof code !== 'string' || code.length === 0 || code.length > 256) {
      return jsonResponse({ error: '請輸入有效的存取碼' }, { status: 400 });
    }

    if (!env.APP_ACCESS_CODE || !env.SESSION_SECRET) {
      return jsonResponse({ error: '伺服器尚未設定存取碼或金鑰' }, { status: 500 });
    }

    const matched = await constantTimeEqual(code, env.APP_ACCESS_CODE);
    if (!matched) {
      return jsonResponse({ error: '存取碼錯誤' }, { status: 401 });
    }

    const token = await signSessionToken(env.SESSION_SECRET, nowMs);
    return jsonResponse(
      { ok: true },
      {
        status: 200,
        headers: {
          'Set-Cookie': buildSessionCookie(token),
        },
      },
    );
  }

  // 5. All other /api/* endpoints require valid sb_session cookie
  const sessionToken = parseCookie(request.headers.get('Cookie'), SESSION_COOKIE_NAME);
  const authenticated = await verifySessionToken(sessionToken, env.SESSION_SECRET, nowMs);
  if (!authenticated) {
    return jsonResponse({ error: '尚未登入或登入已逾時' }, { status: 401 });
  }

  // 6. Authenticated routes
  if (pathname === '/api/session') {
    if (request.method !== 'GET') {
      return jsonResponse({ error: 'Method Not Allowed' }, { status: 405, headers: { Allow: 'GET' } });
    }
    return jsonResponse({ ok: true, authenticated: true });
  }

  if (pathname === '/api/logout') {
    return jsonResponse(
      { ok: true },
      {
        status: 200,
        headers: {
          'Set-Cookie': buildClearSessionCookie(),
        },
      },
    );
  }

  if (pathname === '/api/sync') {
    if (request.method === 'GET') {
      const sinceParam = url.searchParams.get('since');
      let since = 0;
      if (sinceParam !== null) {
        const parsed = Number(sinceParam);
        if (!Number.isSafeInteger(parsed) || parsed < 0) {
          return jsonResponse({ error: '無效的 since 版本參數' }, { status: 400 });
        }
        since = parsed;
      }
      const result = await store.pull(since);
      return jsonResponse(result);
    }

    if (request.method === 'POST') {
      const bodyRes = await readJsonBodyWithLimit(request, MAX_SYNC_BODY_BYTES);
      if (!bodyRes.ok) {
        return jsonResponse({ error: bodyRes.error }, { status: bodyRes.status });
      }
      const validated = validateSyncPushRequest(bodyRes.data);
      if (!validated.ok) {
        return jsonResponse({ error: validated.error }, { status: 400 });
      }
      const pushResult = await store.push(
        validated.value.baseVersion,
        validated.value.changes,
        nowMs,
      );
      if (pushResult.status === 409) {
        return jsonResponse(
          { version: pushResult.version, records: pushResult.records },
          { status: 409 },
        );
      }
      return jsonResponse({ version: pushResult.version }, { status: 200 });
    }

    return jsonResponse(
      { error: 'Method Not Allowed' },
      { status: 405, headers: { Allow: 'GET, POST' } },
    );
  }

  if (pathname === '/api/backups') {
    if (request.method !== 'GET') {
      return jsonResponse({ error: 'Method Not Allowed' }, { status: 405, headers: { Allow: 'GET' } });
    }
    const backups = await store.listBackups();
    return jsonResponse({ backups });
  }

  const restoreMatch = pathname.match(/^\/api\/backups\/(\d+)\/restore$/);
  if (restoreMatch) {
    if (request.method !== 'POST') {
      return jsonResponse({ error: 'Method Not Allowed' }, { status: 405, headers: { Allow: 'POST' } });
    }
    const backupId = Number(restoreMatch[1]);
    if (!Number.isSafeInteger(backupId) || backupId <= 0) {
      return jsonResponse({ error: '無效的備份編號' }, { status: 400 });
    }
    const restoreRes = await store.restoreBackup(backupId, nowMs);
    if (!restoreRes.ok) {
      return jsonResponse({ error: '找不到指定的備份' }, { status: 404 });
    }
    return jsonResponse(restoreRes);
  }

  if (pathname === '/api/clear-cloud') {
    if (request.method !== 'POST') {
      return jsonResponse({ error: 'Method Not Allowed' }, { status: 405, headers: { Allow: 'POST' } });
    }
    const bodyRes = await readJsonBodyWithLimit(request, 4096);
    if (!bodyRes.ok) {
      return jsonResponse({ error: bodyRes.error }, { status: bodyRes.status });
    }
    const confirm =
      typeof bodyRes.data === 'object' && bodyRes.data !== null && 'confirm' in bodyRes.data
        ? (bodyRes.data as { confirm?: unknown }).confirm
        : undefined;
    if (confirm !== CLEAR_CLOUD_CONFIRM_TEXT) {
      return jsonResponse(
        { error: `請輸入「${CLEAR_CLOUD_CONFIRM_TEXT}」以確認清除雲端資料` },
        { status: 400 },
      );
    }
    const clearRes = await store.clearCloud(nowMs);
    return jsonResponse(clearRes);
  }

  if (pathname === '/api/analyze-food') {
    if (request.method !== 'POST') {
      return jsonResponse({ error: 'Method Not Allowed' }, { status: 405, headers: { Allow: 'POST' } });
    }
    const ip = getClientIp(request);
    const limitResult = await env.AI_LIMITER.limit({ key: ip });
    if (!limitResult.success) {
      return jsonResponse({ error: 'AI 分析請求過於頻繁，請稍後再試' }, { status: 429 });
    }

    const bodyRes = await readJsonBodyWithLimit(request, MAX_VISION_BODY_BYTES);
    if (!bodyRes.ok) {
      return jsonResponse({ error: bodyRes.error }, { status: bodyRes.status });
    }

    const payload = bodyRes.data as { imageBase64?: unknown; hint?: unknown };
    if (typeof payload?.imageBase64 !== 'string' || payload.imageBase64.trim().length === 0) {
      return jsonResponse({ error: '請提供照片資料' }, { status: 400 });
    }
    if (utf8Encoder.encode(payload.imageBase64).byteLength > MAX_IMAGE_BASE64_BYTES) {
      return jsonResponse({ error: '照片檔案過大（上限 1.5 MB）' }, { status: 400 });
    }
    if (
      payload.hint !== undefined &&
      (typeof payload.hint !== 'string' || payload.hint.length > MAX_AI_HINT_LENGTH)
    ) {
      return jsonResponse({ error: `提示文字不得超過 ${MAX_AI_HINT_LENGTH} 字` }, { status: 400 });
    }

    const dataUrl = normalizeImageDataUrl(payload.imageBase64);
    if (!dataUrl) {
      return jsonResponse({ error: '照片格式不正確，僅支援 JPEG / PNG / WebP' }, { status: 400 });
    }

    try {
      const analysis = await analyzeFoodPhoto(
        {
          ai: env.AI,
          visionModel: env.VISION_MODEL,
          visionFallbackModels: env.VISION_FALLBACK_MODELS,
          textModel: env.TEXT_MODEL,
        },
        dataUrl,
        payload.hint,
      );
      return jsonResponse(analysis);
    } catch {
      return jsonResponse({ error: 'AI 照片分析暫時無法完成，請稍後重試或改用手動輸入' }, { status: 502 });
    }
  }

  if (pathname === '/api/analyze-text') {
    if (request.method !== 'POST') {
      return jsonResponse({ error: 'Method Not Allowed' }, { status: 405, headers: { Allow: 'POST' } });
    }
    const ip = getClientIp(request);
    const limitResult = await env.AI_LIMITER.limit({ key: ip });
    if (!limitResult.success) {
      return jsonResponse({ error: 'AI 分析請求過於頻繁，請稍後再試' }, { status: 429 });
    }

    const bodyRes = await readJsonBodyWithLimit(request, 8192);
    if (!bodyRes.ok) {
      return jsonResponse({ error: bodyRes.error }, { status: bodyRes.status });
    }

    const payload = bodyRes.data as { description?: unknown };
    if (typeof payload?.description !== 'string' || payload.description.trim().length === 0) {
      return jsonResponse({ error: '請輸入食物描述' }, { status: 400 });
    }
    if (payload.description.trim().length > MAX_AI_TEXT_LENGTH) {
      return jsonResponse({ error: `食物描述不得超過 ${MAX_AI_TEXT_LENGTH} 字` }, { status: 400 });
    }

    try {
      const analysis = await analyzeFoodText(
        {
          ai: env.AI,
          visionModel: env.VISION_MODEL,
          visionFallbackModels: env.VISION_FALLBACK_MODELS,
          textModel: env.TEXT_MODEL,
        },
        payload.description,
      );
      return jsonResponse(analysis);
    } catch {
      return jsonResponse({ error: 'AI 文字分析暫時無法完成，請稍後重試或改用手動輸入' }, { status: 502 });
    }
  }

  return jsonResponse({ error: 'Not Found' }, { status: 404 });
}
