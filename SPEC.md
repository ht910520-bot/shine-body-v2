# 閃耀體態 v2 (shine-body-v2) — build spec

A brand-new, single-user, zh-TW (繁體中文) mobile-first PWA: "閃耀體態 AI 飲食卡路里管家".
Do NOT copy code from any other project. Build from scratch in THIS folder only.

## Stack (required)
- One Cloudflare Worker serving a Vite + React 19 + TypeScript SPA (static assets binding `ASSETS`) and a JSON API under `/api/*`.
- Worker name: `shine-body-v2`. `wrangler.jsonc` with: `main: ./worker/index.ts`, compatibility_date `2026-11-01`, `nodejs_compat`,
  assets { directory: "./dist/client" (or whatever the build emits), binding ASSETS, not_found_handling single-page-application, run_worker_first: ["/api/*"] },
  `ai` binding `AI`, Durable Object binding `STORE` -> class `ShineStore` with a `migrations` entry using `new_sqlite_classes: ["ShineStore"]`,
  a rate limiting binding: `"ratelimits": [{ "name": "LOGIN_LIMITER", "namespace_id": "1001", "simple": { "limit": 5, "period": 60 } }, { "name": "AI_LIMITER", "namespace_id": "1002", "simple": { "limit": 20, "period": 60 } }]`.
  vars: `VISION_MODEL="@cf/google/gemma-4-26b-a4b-it"`, `VISION_FALLBACK_MODELS="@cf/mistralai/mistral-small-3.1-24b-instruct,@cf/google/gemma-3-12b-it"`, `TEXT_MODEL="@cf/meta/llama-3.1-8b-instruct-fast"` (do NOT use llama-3.2-11b-vision, it needs a license). Call models with the chat `messages` format; for vision send `{type:"image_url", image_url:{url:"data:image/jpeg;base64,..."}}` content parts.
- Secrets (never in repo): `APP_ACCESS_CODE`, `SESSION_SECRET`. Provide `.dev.vars.example` with empty values; `.gitignore` must ignore `.dev.vars`, `.env*`, `node_modules`, `dist`, `.wrangler`.
- Package manager: npm (package-lock.json committed). Scripts: `dev`, `build` (vite build), `lint` (tsc --noEmit for app and worker), `test` (vitest run), `deploy` (build + wrangler deploy).
- Tests with vitest (pure unit tests of shared logic + worker handlers with a fake/in-memory store; do not require network).
- `.github/workflows/ci.yml`: on push/PR, Node 22, `npm ci`, `npm run lint`, `npm test`, `npm run build`. No deploy step, no secrets.

## Features (same concept as the original app)
1. Access-code login page (`/login`, SPA route or static). User enters access code -> `POST /api/login`.
2. 體重 weight tracking: add/edit/delete entries (date + kg, validate 25–300 kg), history list, line chart (SVG, no heavy chart lib needed), latest weight, change vs first, optional goal weight.
3. 飲食 meal log: per day, meals 早餐/午餐/晚餐/點心, each item name + kcal + protein/carbs/fat (g) optional + note. Daily total vs daily kcal target (settings).
4. 運動 exercise log: 快走/跑步/瑜伽/其他 + minutes + kcal burned (simple MET estimate), subtracted in daily net.
5. AI food analysis:
   - Photo: user picks/takes a photo; client downsizes to max 1024px JPEG; `POST /api/analyze-food` {imageBase64, hint?} -> Workers AI vision model returns JSON {name, calories, protein, carbs, fat, confidence, notes} in zh-TW. User reviews/edits the numbers before adding to a meal.
   - Text: `POST /api/analyze-text` {description} -> same JSON. Optional "份數/人數" share divider.
   - Robust JSON extraction from model output (strip code fences, find first {...}), clamp numbers, fallback model list on failure; limit request size (image <= 1.5 MB base64, text <= 500 chars).
6. Settings: daily kcal target, goal weight, sync status, "清除本機資料", "清除雲端資料" (separate), "下載備份 JSON" export, list/restore of server backups.

## Data model & sync (MUST avoid these known flaws of the old app)
- Every record (weight entry, meal item, exercise, setting) has: `id` (uuid), `updatedAt` (ms, client time), `deleted` (boolean tombstone), plus payload. Deleting = set deleted:true + new updatedAt (tombstone), never physical removal on the client before sync.
- Local storage: IndexedDB or localStorage holding records + `dirtyIds` (set of ids changed since last successful push) + `serverVersion` (last known). Dirty state MUST be persisted (survives reload/offline). On `pagehide`/`visibilitychange hidden` flush with `fetch(..., {keepalive:true})`.
- Merge = per-record last-writer-wins by `updatedAt` (tie-break by id/deleted=true wins). Shared pure module `shared/merge.ts` used by both client and server, fully unit tested (tombstones don't resurrect, concurrent different records both kept, dirty local never overwritten by older cloud).
- Server: ONE Durable Object instance (`idFromName("default")`) class `ShineStore` with SQLite storage (`ctx.storage.sql`): table `records(id TEXT PRIMARY KEY, kind TEXT, updated_at INTEGER, deleted INTEGER, data TEXT)`, table `meta(key, value)` holding a monotonic `version` integer, table `backups(id INTEGER PK, created_at, version, payload TEXT)`.
- API:
  - `GET /api/sync?since=<version>` -> {version, records:[changed since]} (since=0 -> all).
  - `POST /api/sync` {baseVersion, changes:[records]} -> if baseVersion !== current version AND any incoming record conflicts (server copy changed after baseVersion) -> still apply per-record LWW merge server-side atomically, but respond `409` with {version, records: server changes since baseVersion} so the client merges and retries; otherwise 200 {version}. Simpler acceptable alternative: 409 whenever baseVersion != version, client then pulls, merges, re-pushes. Each successful write increments version by 1, inside a single DO (serialized, atomic).
  - Automatic backups in the DO: before a write, if last backup is older than 6 hours, snapshot all records into `backups`; keep the latest 30; also always snapshot before a clear. `GET /api/backups` (list id/created_at/version/count), `POST /api/backups/:id/restore` (snapshots current first, then restores, bumps version).
  - `POST /api/clear-cloud` requires body {confirm: "清除雲端"} (the client shows a second confirmation dialog where the user must type it). Snapshot first, then write tombstones (so other devices also learn of the deletion) and bump version.
  - Validate all payloads (kinds, types, sizes; max 5000 records per request, max 256 KB body) -> 400 on bad input.
- Client: "清除本機資料" only wipes local IndexedDB/localStorage (with confirm), next load pulls from cloud. "清除雲端資料" is separate, two-step confirm.
- Sync UI states: 已同步 / 同步中 / 離線（有 N 筆未上傳） / 錯誤 (with retry). On 401 redirect to login.

## Security
- Login: `POST /api/login` {code} compared in constant time with `APP_ACCESS_CODE`. Rate limited by `LOGIN_LIMITER` keyed by `CF-Connecting-IP` (429 when exceeded). On success set cookie `sb_session` = HMAC-SHA256(SESSION_SECRET) signed token containing exp (30 days) — HttpOnly; Secure; SameSite=Strict; Path=/. Verify signature + exp on every `/api/*` except `/api/health` and `/api/login`.
- `POST /api/logout` only (GET -> 405), clears cookie. All state-changing endpoints require POST/PUT and also check `Origin` header matches the request host when present (CSRF defense).
- Login redirect `next` param: only allow same-origin relative paths: must start with "/" and NOT with "//" or "/\\", no scheme; otherwise "/". Unit test it.
- Security headers on all responses: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`, a reasonable CSP.
- AI endpoints rate limited by `AI_LIMITER`.
- `GET /api/health` -> {ok:true, name:"shine-body-v2", time}. No auth.

## UI
- zh-TW, mobile-first, clean pastel design (Tailwind v4 via @tailwindcss/vite is fine), bottom tab bar: 今天 / 體重 / 飲食 / 設定. PWA manifest + icons (simple SVG) + basic service worker for offline app shell (do NOT cache /api).
- Keep code organized: `src/` (client), `worker/` (worker + DO), `shared/` (types, merge, validation).

## README.md (繁體中文)
Setup, local dev (`.dev.vars`), `wrangler secret put APP_ACCESS_CODE` / `SESSION_SECRET`, deploy, architecture & sync design, backups.

## Done when
`npm ci && npm run lint && npm test && npm run build` all pass locally. Do not deploy, do not run `wrangler login`, do not push, do not create remotes.
