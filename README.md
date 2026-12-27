# Krikbuzz Live

Real-time AI-powered cricket match centre built as a strict TypeScript monorepo. Delivers ball-by-ball updates in under 1 second, zero-loss WebSocket catch-up after disconnects, server-locked over predictions with a live leaderboard, AI-moderated fan chat, grounded "Ask the match" Q&A, AI innings summaries, PWA offline scorecard, and Web Push wicket alerts.

---

## Features

- **Live Match Centre (`M2`, `M3`, `M7`)**: Sticky scoreboard (runs, wickets, legal overs, run rate, target & required rate in 2nd innings, batters/bowler, current over ball chips), newest-first ball feed, and accessible `aria-live` updates.
- **Zero-Loss Reconnect (`M3`)**: `useLiveMatch` tracks `lastSeq` and reconnects with exponential backoff + jitter using `?since=<lastSeq>`, receiving every missed ball in strict order before live events.
- **Auth & Roles (`M1`)**: Email/password signup & login with `bcrypt`, JWT Bearer tokens, brute-force rate limiting, and server-enforced `fan` / `admin` roles. Every authenticated request resolves the account from the database, so role changes and deletions apply immediately. Admin sign-in uses a dedicated, stricter rate-limited endpoint, and the admin account is bootstrapped idempotently from `ADMIN_EMAIL` / `ADMIN_PASSWORD`.
- **Admin Control Room**: Role-guarded `/admin` dashboard (plus `/admin/login`) for managing matches (create with default squads, edit title/format/status, bowl manual deliveries, delete non-demo matches), moderating fan chat, and promoting/demoting users with self-demotion and last-admin protections.
- **Over Predictions & Leaderboard (`M4`)**: Predict `0-5`, `6-10`, or `11+` runs for the next over. Locked server-side on first delivery, one prediction per user per `(match, cycle, innings, over)` via DB unique constraint, scored idempotently (`10` pts exact, `3` pts adjacent).
- **AI-Moderated Fan Chat (`M5`)**: Real-time chat over WebSocket, Redis atomic sliding-window rate limit (`5` messages / `10s`, HTTP `429` with `Retry-After`), local obfuscation/slur filter + Gemini JSON moderation (`HTTP 422`), prompt-injection hardened.
- **Async AI Commentary (`M6a`)**: Non-blocking background worker with rate-limit batching, circuit breaker, strict anti-hallucination output validation, and varied template fallback.
- **Grounded "Ask the Match" (`M6b`, Voice Bonus)**: Stats computed strictly in PostgreSQL/TypeScript from stored balls; LLM (with keyword fallback) maps questions to validated intents. Refuses predictions/weather/unknown facts without inventing numbers. Supports Web Speech API (`en-IN` / `hi-IN`).
- **Horizontally Scaled WS Hub (`G1`)**: Redis Pub/Sub fan-out across multiple API instances behind Nginx (no sticky sessions required), Redis leader lock for singleton simulator/workers, and DB gap recovery if Pub/Sub drops a message.
- **AI Innings Summary (`G2`)**: Fact-checked 3-highlight summary generated once per completed innings.
- **PWA & Web Push (Bonus)**: Service worker offline shell + `localStorage` scorecard fallback + opt-in VAPID Web Push wicket alerts with per-subscription cooldown.

---

## Architecture

```mermaid
flowchart LR
    Client["Web Client (React + PWA)"] -->|"HTTPS / WSS"| Nginx["Nginx Reverse Proxy"]
    Nginx -->|"Round-robin (no sticky)"| Api1["API Instance 1 (Express + ws)"]
    Nginx -->|"Round-robin (no sticky)"| Api2["API Instance 2 (Express + ws)"]
    Api1 <-->|"Pub/Sub + Leader Lock + Rate Limit"| Redis[("Redis 7")]
    Api2 <-->|"Pub/Sub + Leader Lock + Rate Limit"| Redis
    Api1 <-->|"Prisma ORM"| Postgres[("PostgreSQL 16")]
    Api2 <-->|"Prisma ORM"| Postgres
    Api1 -.->|"Async Commentary / Moderation / Ask / Summary"| Gemini["Gemini LLM Provider (Optional)"]
```

---

## Workspace Structure

- `apps/api` — Express + `ws` server, Prisma schema/migrations, scoring engine, simulator, LLM workers
- `apps/web` — React + Vite + Tailwind CSS mobile-first client & PWA
- `packages/shared` — Shared TypeScript types and Zod schemas
- `scripts/contract-test.ts` — Black-box public contract test suite
- `scripts/load-test.ts` — 1,000-client WebSocket fan-out latency benchmark
- `docs/SPEC.md` — Project specification & architectural decisions
- `docs/DEMO_SCRIPT.md` — 3-minute live demo walkthrough

---

## Setup & Running

### Prerequisites
- Node.js `>= 20` and npm `>= 10`
- Docker & Docker Compose (or local PostgreSQL 16+ and Redis 7+)

### Local Development
1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Configure environment:**
   ```bash
   cp .env.example .env
   ```
3. **Start Postgres & Redis:**
   ```bash
   docker compose up -d postgres redis
   ```
4. **Generate Prisma client, migrate, and seed:**
   ```bash
   npm run db:generate
   npm run db:migrate
   npm run db:seed
   ```
5. **Start dev servers:**
   ```bash
   npm run dev
   ```
   - API + WS: `http://localhost:4000` (`GET /api/health` -> `{"status":"ok"}`)
   - Web client: `http://localhost:5173`

### Full Docker Stack (2 API Instances + Nginx + Postgres + Redis)
```bash
docker compose up --build
```
Open `http://localhost` (Nginx proxies `/api` and `/ws` across `api-1` and `api-2`).

---

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `test`, or `production` |
| `PORT` | `4000` | API + WebSocket HTTP port |
| `CORS_ORIGIN` | `http://localhost:5173` | Allowed origin(s), comma-separated |
| `DATABASE_URL` | — | PostgreSQL connection string |
| `REDIS_URL` | `redis://localhost:6379` | Redis connection string |
| `JWT_SECRET` | dev fallback | JWT signing secret (min 16 chars in dev; in production must be a unique non-example secret of 32+ chars or the API refuses to boot) |
| `JWT_EXPIRES_IN` | `7d` | JWT token lifetime |
| `AUTH_RATE_LIMIT_WINDOW_MS` | `60000` | Auth brute-force window (ms) |
| `AUTH_RATE_LIMIT_MAX` | `100` | Max auth attempts per IP per window |
| `ADMIN_EMAIL` | `admin@krikbuzz.live` | Admin account email (cannot be claimed by public signup) |
| `ADMIN_PASSWORD` | `AdminPassword123!` | Admin account password. In production this must be a non-default value of 12+ chars; otherwise admin sign-in fails closed with `503 ADMIN_SIGN_IN_DISABLED` and public features keep working |
| `ADMIN_NAME` | `Match Admin` | Seeded admin display name |
| `GEMINI_API_KEY` | `""` | Optional Gemini API key (template/local fallback when empty) |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Gemini model name |
| `LLM_COMMENTARY_RPM` | `15` | Max commentary LLM requests per minute |
| `LLM_COMMENTARY_BATCH_SIZE` | `4` | Max balls batched per commentary request |
| `PUBSUB_DRIVER` | `memory` | `memory` or `redis` |
| `LEADER_ELECTION_ENABLED` | `false` | `true` for multi-instance Redis leader lock |
| `LEADER_TTL_MS` | `5000` | Leader lock lease TTL (ms) |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | `""` | Optional Web Push VAPID keys |
| `VAPID_SUBJECT` | `mailto:admin@krikbuzz.live` | VAPID contact URI |
| `PUSH_COOLDOWN_MS` | `60000` | Per-subscription wicket push cooldown (ms) |
| `SIMULATOR_ENABLED` | `true` | Enable demo match auto-simulator |
| `SIMULATOR_INTERVAL_MS` | `2000` | Milliseconds between simulated deliveries (`100`–`3000`) |
| `MAX_RETAINED_CYCLES` | `5` | Number of recent demo cycles retained before pruning |
| `VITE_API_URL` / `VITE_WS_URL` | `http://localhost:4000` / `ws://localhost:4000` | Web client endpoints |

---

## API & WebSocket Reference

### REST Endpoints
- `GET /api/health` → `{ "status": "ok" }`
- `POST /api/auth/signup` `{ email, password, name }` → `201` `{ token, user }` (always creates `fan`)
- `POST /api/auth/login` `{ email, password }` → `200` `{ token, user }`
- `POST /api/auth/admin/login` `{ email, password }` → `200` `{ token, user }` for admin accounts only (`403` for fans, stricter 10 attempts / 15 min rate limit)
- `GET /api/auth/me` *(auth)* → `{ user }` (current database-backed account)
- `GET /api/matches` → `{ matches }` (includes live `scoreboard`)
- `GET /api/matches/:id/balls?since=<seq>` → `{ balls }` (`seq > since`, ascending)
- `GET /api/matches/:id/summaries` → `{ summaries }`
- `POST /api/matches/:id/predictions` *(auth)* `{ innings, over, bucket }` (`"0-5" | "6-10" | "11+"`)
- `GET /api/matches/:id/predictions/window` & `GET /api/matches/:id/predictions/me` *(auth)*
- `GET /api/matches/:id/leaderboard` → `{ leaderboard }` (no emails exposed)
- `GET /api/matches/:id/chat` & `POST /api/matches/:id/chat` *(auth)* `{ text }` (`422` abuse, `429` rate limit)
- `POST /api/matches/:id/ask` `{ question }` → `{ answer }`
- `POST /api/matches/:id/simulate` *(admin auth)* → bowls 1 serialized delivery
- **Admin only** (`/api/admin/*`, `401` anonymous, `403` fan — role re-checked in DB per request):
  - `GET /api/admin/overview` → `{ admin, counts }`
  - `GET /api/admin/matches` → `{ matches }` (with ball/prediction/chat counts)
  - `POST /api/admin/matches` `{ title, format?, status?, teamAName, teamAShort, teamBName, teamBShort, oversPerInnings?, id?, teamAPlayers?, teamBPlayers? }` → `201` `{ match }`
  - `PATCH /api/admin/matches/:id` `{ title?, format?, status?, oversPerInnings? }` → `{ match }` (`oversPerInnings` only before the first delivery; demo match must stay `live`)
  - `DELETE /api/admin/matches/:id` → `{ id, deleted }` (demo match cannot be deleted)
  - `GET /api/admin/chat?matchId=` → `{ messages }`, `DELETE /api/admin/chat/:id` → `{ id, deleted }`
  - `GET /api/admin/users` → `{ users }`, `PATCH /api/admin/users/:id/role` `{ role: "fan" | "admin" }` → `{ user }` (cannot demote yourself, the configured admin, or the last admin)
- `GET /api/push/vapid-public-key`, `POST /api/push/subscribe`, `POST /api/push/unsubscribe`

### WebSocket `/ws?matchId=<id>&since=<seq>`
- Anonymous read-only connections allowed; invalid `matchId` or `since` closes with `4000`/`4004`.
- `since` omitted: sends recent balls of current innings + live events.
- `since` provided (including `0`): sends every stored ball with `seq > since` in order, then live events without gaps/duplicates.
- Message types: `ball` (with monotonic `seq`), `commentary`, `chat`, `prediction_window`, `prediction_result`, `leaderboard`, `innings_summary`.

---

## Key Design Decisions

1. **Zero-Gap WebSocket Catch-Up**: On connection, the server subscribes to the Pub/Sub channel first and buffers incoming live events, queries PostgreSQL for `seq > since`, flushes buffered events with `seq > lastSentSeq`, and then switches to direct live streaming.
2. **Leader Election & Overlap Protection**: In multi-instance deployments, a Redis `SET NX PX` lock with owner-checked Lua renewal/release ensures only one instance runs the demo simulator and background workers. A unique `(matchId, seq)` constraint in PostgreSQL guarantees no duplicate `seq` even during brief failover overlap.
3. **Race-Safe Prediction Locking**: Predictions are checked and inserted inside a serializable/atomic database flow against the current match state (`over` not yet started) and enforced by a unique `(userId, matchId, cycle, innings, over)` constraint.
4. **Grounded AI Answers**: All cricket metrics (batters, bowlers, partnerships, fall of wickets, extras, overs, run rates) are computed deterministically in TypeScript from PostgreSQL rows. The LLM is restricted to intent/parameter classification (with a keyword fallback) and template formatting.
5. **Bounded Forever-Loop Storage**: When the demo advances to a new cycle, balls and predictions older than `MAX_RETAINED_CYCLES` (default `5`) are pruned asynchronously while `Match.lastSeq` remains strictly monotonic.

---

## Verification & Load Test Results

- **Unit & Integration Suite (`npm run test`)**: **44/44** tests passing across 12 suites (auth, scoring engine, simulator recovery/concurrency, WebSocket catch-up, predictions/locking, moderated chat & rate limits, commentary worker, Ask the Match, 2-instance scaling & failover, innings summary, Web Push).
- **1,000-Client WebSocket Load Test (`npx tsx scripts/load-test.ts`)**:
  - Delivered: **5,000 / 5,000** messages
  - Latency: **p50 = 49.00ms**, **p95 = 86.14ms**, **max = 90.81ms** (target `< 1000ms`)
- **Black-Box Contract Suite (`npx tsx scripts/contract-test.ts`)**: All contract endpoints verified end-to-end (live WS delivery latency `26ms`).

---

## Known Limitations

- **Cycle Pruning**: `GET /api/matches/:id/balls?since=0` returns all balls within the retained window (`MAX_RETAINED_CYCLES`, default 5 full matches) so responses stay fast and bounded over weeks of continuous operation.
- **Browser Lighthouse / Chrome DevTools**: Automated Lighthouse auditing was not run in this CLI-only environment because headless Chrome remote debugging was unavailable; responsive layout (`360px+`), keyboard `focus-visible` outlines, semantic landmarks, and `aria-live` regions were verified in source and production build.
- **Public Deployment**: Requires user selection of hosting provider (comparison prepared in Step 12).
