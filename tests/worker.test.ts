import { describe, expect, it } from 'vitest';
import type { SyncRecord } from '../shared/types';
import { handleRequest, type ApiEnv } from '../worker/app';
import { SESSION_COOKIE_NAME, signSessionToken } from '../worker/security';
import { AUTO_BACKUP_INTERVAL_MS, MAX_BACKUPS, MemoryShineStore } from '../worker/store-memory';
import type { AiBinding, AiRunInput } from '../worker/types';

function createTestEnv(overrides: Partial<ApiEnv> = {}): ApiEnv {
  let loginCalls = 0;
  let aiCalls = 0;

  const defaultAi: AiBinding = {
    async run(_model: string, _input: AiRunInput) {
      return {
        response: JSON.stringify({
          name: '雞腿便當',
          calories: 780,
          protein: 35,
          carbs: 85,
          fat: 28,
          confidence: 'high',
          notes: '去皮可減少約 120 大卡',
        }),
      };
    },
  };

  return {
    ASSETS: {
      async fetch() {
        return new Response('<html>SPA</html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
      },
    },
    AI: defaultAi,
    LOGIN_LIMITER: {
      async limit() {
        loginCalls += 1;
        return { success: loginCalls <= 5 };
      },
    },
    AI_LIMITER: {
      async limit() {
        aiCalls += 1;
        return { success: aiCalls <= 20 };
      },
    },
    VISION_MODEL: '@cf/meta/llama-4-scout-17b-16e-instruct',
    VISION_FALLBACK_MODELS:
      '@cf/google/gemma-4-26b-a4b-it,@cf/mistralai/mistral-small-3.1-24b-instruct',
    TEXT_MODEL: '@cf/google/gemma-4-26b-a4b-it',
    APP_ACCESS_CODE: 'shine-secret-2026',
    SESSION_SECRET: 'super-strong-hmac-signing-key-32bytes',
    ...overrides,
  };
}

async function makeAuthCookie(env: ApiEnv, nowMs = Date.now()): Promise<string> {
  const token = await signSessionToken(env.SESSION_SECRET, nowMs);
  return `${SESSION_COOKIE_NAME}=${token}`;
}

function makeWeightRecord(id: string, kg: number, updatedAt: number): SyncRecord {
  return {
    id,
    kind: 'weight',
    updatedAt,
    deleted: false,
    data: { date: '2026-11-26', kg },
  };
}

describe('Worker API security, auth, and headers', () => {
  it('serves GET /api/health without auth and sets security headers on API & static assets', async () => {
    const env = createTestEnv();
    const store = new MemoryShineStore();

    const healthRes = await handleRequest(
      new Request('https://shine.example/api/health'),
      env,
      store,
      1_700_000_000_000,
    );
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(healthRes.headers.get('X-Frame-Options')).toBe('DENY');
    expect(healthRes.headers.get('Referrer-Policy')).toBe('same-origin');
    expect(healthRes.headers.get('Content-Security-Policy')).toContain("default-src 'self'");

    const healthBody = (await healthRes.json()) as { ok: boolean; name: string; time: string };
    expect(healthBody.ok).toBe(true);
    expect(healthBody.name).toBe('shine-body-v2');
    expect(healthBody.time).toBe(new Date(1_700_000_000_000).toISOString());

    // Static asset response also gets security headers
    const spaRes = await handleRequest(
      new Request('https://shine.example/'),
      env,
      store,
    );
    expect(spaRes.status).toBe(200);
    expect(spaRes.headers.get('X-Frame-Options')).toBe('DENY');
    expect(spaRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });

  it('requires valid session cookie on protected /api/* routes and rejects expired tokens', async () => {
    const env = createTestEnv();
    const store = new MemoryShineStore();

    const unauth = await handleRequest(
      new Request('https://shine.example/api/sync?since=0'),
      env,
      store,
    );
    expect(unauth.status).toBe(401);

    // Expired token (31 days later)
    const issuedAt = 1_700_000_000_000;
    const cookie = await makeAuthCookie(env, issuedAt);
    const expired = await handleRequest(
      new Request('https://shine.example/api/sync?since=0', {
        headers: { Cookie: cookie },
      }),
      env,
      store,
      issuedAt + 31 * 24 * 60 * 60 * 1000,
    );
    expect(expired.status).toBe(401);
  });

  it('authenticates via POST /api/login, enforces rate limit, and sets hardened HttpOnly cookie', async () => {
    const env = createTestEnv();
    const store = new MemoryShineStore();

    const okRes = await handleRequest(
      new Request('https://shine.example/api/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'CF-Connecting-IP': '1.2.3.4',
          Origin: 'https://shine.example',
        },
        body: JSON.stringify({ code: 'shine-secret-2026' }),
      }),
      env,
      store,
    );
    expect(okRes.status).toBe(200);
    const setCookie = okRes.headers.get('Set-Cookie') ?? '';
    expect(setCookie).toContain('sb_session=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Secure');
    expect(setCookie).toContain('SameSite=Strict');
    expect(setCookie).toContain('Path=/');

    // Wrong code -> 401
    for (let i = 0; i < 4; i++) {
      const bad = await handleRequest(
        new Request('https://shine.example/api/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
          body: JSON.stringify({ code: 'wrong' }),
        }),
        env,
        store,
      );
      expect(bad.status).toBe(401);
    }

    // 6th attempt -> 429 rate limited
    const limited = await handleRequest(
      new Request('https://shine.example/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
        body: JSON.stringify({ code: 'shine-secret-2026' }),
      }),
      env,
      store,
    );
    expect(limited.status).toBe(429);
  });

  it('enforces POST-only logout (GET -> 405) and Origin CSRF checks', async () => {
    const env = createTestEnv();
    const store = new MemoryShineStore();
    const cookie = await makeAuthCookie(env);

    const getLogout = await handleRequest(
      new Request('https://shine.example/api/logout', {
        method: 'GET',
        headers: { Cookie: cookie },
      }),
      env,
      store,
    );
    expect(getLogout.status).toBe(405);

    const crossOriginPost = await handleRequest(
      new Request('https://shine.example/api/logout', {
        method: 'POST',
        headers: { Cookie: cookie, Origin: 'https://evil.example' },
      }),
      env,
      store,
    );
    expect(crossOriginPost.status).toBe(403);

    const postLogout = await handleRequest(
      new Request('https://shine.example/api/logout', {
        method: 'POST',
        headers: { Cookie: cookie, Origin: 'https://shine.example' },
      }),
      env,
      store,
    );
    expect(postLogout.status).toBe(200);
    expect(postLogout.headers.get('Set-Cookie')).toContain('Max-Age=0');
  });
});

describe('Worker API sync, conflict handling, backups, and clear-cloud', () => {
  it('syncs records, handles 409 conflicts with LWW merge, and validates payload size', async () => {
    const env = createTestEnv();
    const store = new MemoryShineStore();
    const now = 1_700_000_000_000;
    const cookie = await makeAuthCookie(env, now);

    // Device A pushes record w1 at baseVersion 0
    const r1 = makeWeightRecord('w1', 60.5, now);
    const push1 = await handleRequest(
      new Request('https://shine.example/api/sync', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseVersion: 0, changes: [r1] }),
      }),
      env,
      store,
      now,
    );
    expect(push1.status).toBe(200);
    expect(await push1.json()).toEqual({ version: 1 });

    // Device B (stale baseVersion 0) pushes concurrent record w2 -> 409 with both w1 & w2 merged
    const r2 = makeWeightRecord('w2', 59.8, now + 100);
    const push2 = await handleRequest(
      new Request('https://shine.example/api/sync', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseVersion: 0, changes: [r2] }),
      }),
      env,
      store,
      now + 100,
    );
    expect(push2.status).toBe(409);
    const conflictBody = (await push2.json()) as { version: number; records: SyncRecord[] };
    expect(conflictBody.version).toBe(2);
    expect(conflictBody.records.map((r) => r.id).sort()).toEqual(['w1', 'w2']);

    // Pull since=1 returns only w2
    const pullDelta = await handleRequest(
      new Request('https://shine.example/api/sync?since=1', {
        headers: { Cookie: cookie },
      }),
      env,
      store,
      now + 200,
    );
    expect(pullDelta.status).toBe(200);
    const deltaBody = (await pullDelta.json()) as { version: number; records: SyncRecord[] };
    expect(deltaBody.version).toBe(2);
    expect(deltaBody.records.map((r) => r.id)).toEqual(['w2']);

    // Body > 256 KB -> 400
    const oversized = await handleRequest(
      new Request('https://shine.example/api/sync', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ baseVersion: 2, changes: [], pad: 'x'.repeat(260 * 1024) }),
      }),
      env,
      store,
      now + 300,
    );
    expect(oversized.status).toBe(400);
  });

  it('creates automatic backups every 6 hours, retains max 30, supports restore & clear-cloud', async () => {
    const env = createTestEnv();
    const store = new MemoryShineStore();
    let t = 1_700_000_000_000;
    const cookie = await makeAuthCookie(env, t);

    // Seed initial record
    await store.push(0, [makeWeightRecord('w1', 62, t)], t);

    // Trigger 32 auto-backups spaced > 6 hours apart -> keeps latest 30
    for (let i = 1; i <= 32; i++) {
      t += AUTO_BACKUP_INTERVAL_MS + 1000;
      const pull = await store.pull(0);
      await store.push(pull.version, [makeWeightRecord('w1', 62 - i * 0.1, t)], t);
    }

    const backupsRes = await handleRequest(
      new Request('https://shine.example/api/backups', {
        headers: { Cookie: cookie },
      }),
      env,
      store,
      t,
    );
    expect(backupsRes.status).toBe(200);
    const { backups } = (await backupsRes.json()) as {
      backups: Array<{ id: number; version: number; count: number }>;
    };
    expect(backups.length).toBe(MAX_BACKUPS);

    // Clear cloud requires exact confirmation text
    const badClear = await handleRequest(
      new Request('https://shine.example/api/clear-cloud', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: 'wrong' }),
      }),
      env,
      store,
      t + 1000,
    );
    expect(badClear.status).toBe(400);

    const goodClear = await handleRequest(
      new Request('https://shine.example/api/clear-cloud', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: '清除雲端' }),
      }),
      env,
      store,
      t + 2000,
    );
    expect(goodClear.status).toBe(200);

    // All records are tombstoned (not physically erased, so other devices learn of deletion)
    const afterClear = await store.pull(0);
    expect(afterClear.records.length).toBe(1);
    expect(afterClear.records[0]!.deleted).toBe(true);

    // Restore from the pre-clear backup snapshot
    const listAfterClear = await store.listBackups();
    const preClearBackup = listAfterClear[0]!;
    const restoreRes = await handleRequest(
      new Request(`https://shine.example/api/backups/${preClearBackup.id}/restore`, {
        method: 'POST',
        headers: { Cookie: cookie },
      }),
      env,
      store,
      t + 3000,
    );
    expect(restoreRes.status).toBe(200);

    const afterRestore = await store.pull(0);
    expect(afterRestore.records[0]!.deleted).toBe(false);
  });
});

describe('Worker AI endpoints', () => {
  it('falls back to secondary vision model on failure, uses max_tokens >= 1536, and returns items', async () => {
    const calledModels: string[] = [];
    let receivedImageUrl = '';
    let receivedMaxTokens = 0;

    const env = createTestEnv({
      AI: {
        async run(model: string, input: AiRunInput) {
          calledModels.push(model);
          receivedMaxTokens = input.max_tokens ?? 0;
          const userMsg = input.messages.find((m) => m.role === 'user');
          if (userMsg && Array.isArray(userMsg.content)) {
            const imgPart = userMsg.content.find((p) => p.type === 'image_url');
            if (imgPart?.image_url?.url) {
              receivedImageUrl = imgPart.image_url.url;
            }
          }
          if (model === '@cf/meta/llama-4-scout-17b-16e-instruct') {
            throw new Error('primary model busy');
          }
          return {
            response:
              '```json\n{"name":"鮪魚飯糰","calories":210,"protein":6.5,"carbs":38,"fat":3.2,"confidence":"medium","notes":"超商三角飯糰","items":[{"name":"白飯與海苔","grams":85,"calories":145,"protein":3,"carbs":33,"fat":0.5},{"name":"鮪魚美乃滋內餡","grams":25,"calories":75,"protein":3.5,"carbs":5,"fat":4.5}]}\n```',
          };
        },
      },
    });
    const store = new MemoryShineStore();
    const cookie = await makeAuthCookie(env);

    const res = await handleRequest(
      new Request('https://shine.example/api/analyze-food', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/',
          hint: '便利商店',
        }),
      }),
      env,
      store,
    );

    expect(res.status).toBe(200);
    expect(receivedMaxTokens).toBeGreaterThanOrEqual(1536);
    expect(calledModels).toEqual([
      '@cf/meta/llama-4-scout-17b-16e-instruct',
      '@cf/google/gemma-4-26b-a4b-it',
    ]);
    expect(receivedImageUrl.startsWith('data:image/jpeg;base64,')).toBe(true);
    expect(await res.json()).toEqual({
      name: '鮪魚飯糰',
      calories: 220,
      protein: 6.5,
      carbs: 38,
      fat: 5,
      confidence: 'medium',
      notes: '超商三角飯糰',
      items: [
        { name: '白飯與海苔', grams: 85, calories: 145, protein: 3, carbs: 33, fat: 0.5 },
        { name: '鮪魚美乃滋內餡', grams: 25, calories: 75, protein: 3.5, carbs: 5, fat: 4.5 },
      ],
    });
  });

  it('uses unique Gemma 4 -> Scout -> Mistral fallback chain for /api/analyze-text', async () => {
    const calledModels: string[] = [];
    let userPromptText = '';

    const env = createTestEnv({
      AI: {
        async run(model: string, input: AiRunInput) {
          calledModels.push(model);
          const userMsg = input.messages.find((m) => m.role === 'user');
          if (userMsg && typeof userMsg.content === 'string') {
            userPromptText = userMsg.content;
          }
          if (model !== '@cf/mistralai/mistral-small-3.1-24b-instruct') {
            throw new Error(`${model} unavailable`);
          }
          return {
            response: JSON.stringify({
              name: '排骨便當',
              calories: 920,
              protein: 36,
              carbs: 108,
              fat: 36,
              confidence: 'medium',
              notes: '台灣外食便當標準份量',
              items: [
                { name: '炸排骨', grams: 160, calories: 380, protein: 25, carbs: 14, fat: 25 },
                { name: '白飯', grams: 280, calories: 420, protein: 7, carbs: 92, fat: 1 },
                { name: '配菜與烹調油', grams: 140, calories: 120, protein: 4, carbs: 8, fat: 8 },
              ],
            }),
          };
        },
      },
    });
    const store = new MemoryShineStore();
    const cookie = await makeAuthCookie(env);

    const res = await handleRequest(
      new Request('https://shine.example/api/analyze-text', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: '排骨便當' }),
      }),
      env,
      store,
    );

    expect(res.status).toBe(200);
    expect(calledModels).toEqual([
      '@cf/google/gemma-4-26b-a4b-it',
      '@cf/meta/llama-4-scout-17b-16e-instruct',
      '@cf/mistralai/mistral-small-3.1-24b-instruct',
    ]);
    expect(userPromptText).toContain('以台灣外食／便當實際份量估算，含飯、醬與油');
    const body = (await res.json()) as { calories: number; items?: unknown[] };
    expect(body.calories).toBe(920);
    expect(body.items).toHaveLength(3);
  });

  it('rejects oversized image (>1.5 MB) and oversized text (>500 chars), and enforces AI_LIMITER', async () => {
    const env = createTestEnv({
      AI_LIMITER: {
        async limit() {
          return { success: false };
        },
      },
    });
    const store = new MemoryShineStore();
    const cookie = await makeAuthCookie(env);

    const rateLimited = await handleRequest(
      new Request('https://shine.example/api/analyze-text', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: '拿鐵一杯' }),
      }),
      env,
      store,
    );
    expect(rateLimited.status).toBe(429);

    const openEnv = createTestEnv();
    const longText = await handleRequest(
      new Request('https://shine.example/api/analyze-text', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: '飯'.repeat(501) }),
      }),
      openEnv,
      store,
    );
    expect(longText.status).toBe(400);

    const hugeImage = await handleRequest(
      new Request('https://shine.example/api/analyze-food', {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: `data:image/jpeg;base64,${'A'.repeat(1_600_000)}`,
        }),
      }),
      openEnv,
      store,
    );
    expect(hugeImage.status).toBe(400);
  });
});
