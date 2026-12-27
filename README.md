# Krikbuzz Live

Real-time AI-powered cricket match centre built as a strict TypeScript monorepo. Delivers ball-by-ball updates in under 1 second, zero-loss WebSocket catch-up after disconnects, server-locked over predictions with a live leaderboard, AI-moderated fan chat, grounded "Ask the match" Q&A, AI innings summaries, PWA offline scorecard, and Web Push wicket alerts.

---

## Features

- **Live Match Centre (`M2`, `M3`, `M7`)**: Sticky scoreboard (runs, wickets, legal overs, run rate, target & required rate in 2nd innings, batters/bowler, current over ball chips), newest-first ball feed, and accessible `aria-live` updates.
- **Zero-Loss Reconnect (`M3`)**: `useLiveMatch` tracks `lastSeq` and reconnects with exponential backoff + jitter using `?since=<lastSeq>`, receiving every missed ball in strict order before live events.
- **Auth & Roles (`M1`)**: Email/password signup & login with `bcrypt`, JWT Bearer tokens, brute-force rate limiting, and server-enforced `fan` / `admin` roles.
- **Over Predictions & Leaderboard (`M4`)**: Predict `0-5`, `6-10`, or `11+` runs for the next over. Locked server-side on first delivery, one prediction per user per `(match, cycle, innings, over)` via DB unique constraint, scored idempotently (`10` pts exact, `3` pts adjacent).
- **AI-Moderated Fan Chat (`M5`)**: Real-time chat over WebSocket, Redis atomic sliding-window rate limit (`5` messages / `10s`, HTTP `429` with `Retry-After`), local obfuscation/slur filter + Gemini JSON moderation (`HTTP 422`), prompt-injection hardened.
- **Async AI Commentary (`M6a`)**: Non-blocking background worker with rate-limit batching, circuit breaker, strict anti-hallucination output validation, and varied template fallback.
- **Grounded "Ask the Match" (`M6b`, Voice Bonus)**: Stats computed strictly in PostgreSQL/TypeScript from stored balls; LLM (with keyword fallback) maps questions to validated intents. Refuses predictions/weather/unknown facts without inventing numbers. Supports Web Speech API (`en-IN` / `hi-IN`).
- **Horizontally Scaled WS Hub (`G1`)**: Redis Pub/Sub fan-out across multiple API instances behind Nginx (no sticky sessions required), Redis leader lock for singleton simulator/workers, and DB gap recovery if Pub/Sub drops a message.
- **AI Innings Summary (`G2`)**: Fact-checked 3-highlight summary generated once per completed innings.
- **PWA & Web Push (Bonus)**: Service worker offline shell + throttled `localStorage` scorecard and match-list fallbacks + opt-in VAPID Web Push wicket alerts with per-subscription cooldown.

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
| `JWT_SECRET` | dev fallback | JWT signing secret (min 16 chars; set strong secret in prod) |
| `JWT_EXPIRES_IN` | `7d` | JWT token lifetime |
| `AUTH_RATE_LIMIT_WINDOW_MS` | `60000` | Auth brute-force window (ms) |
| `AUTH_RATE_LIMIT_MAX` | `100` | Max auth attempts per IP per window |
| `ADMIN_EMAIL` | `admin@krikbuzz.live` | Seeded admin email |
| `ADMIN_PASSWORD` | `AdminPassword123!` | Seeded admin password |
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
- `GET /api/health/ready` → `200 { "status": "ready" }` when PostgreSQL responds, otherwise `503` (dependency-free liveness stays at `/api/health`)
- `POST /api/auth/signup` `{ email, password, name }` → `201` `{ token, user }` (always creates `fan`)
- `POST /api/auth/login` `{ email, password }` → `200` `{ token, user }`
- `GET /api/matches` → `{ matches }` (includes live `scoreboard`)
- `GET /api/matches/:id/balls?since=<seq>` → `{ balls }` (`seq > since`, ascending)
- `GET /api/matches/:id/summaries` → `{ summaries }`
- `POST /api/matches/:id/predictions` *(auth)* `{ innings, over, bucket }` (`"0-5" | "6-10" | "11+"`)
- `GET /api/matches/:id/predictions/window` & `GET /api/matches/:id/predictions/me` *(auth)*
- `GET /api/matches/:id/leaderboard` → `{ leaderboard }` (no emails exposed)
- `GET /api/matches/:id/chat` & `POST /api/matches/:id/chat` *(auth)* `{ text }` (`422` abuse, `429` rate limit)
- `POST /api/matches/:id/ask` `{ question }` → `{ answer }`
- `POST /api/matches/:id/simulate` *(admin auth)* → bowls 1 serialized delivery
- `GET /api/push/vapid-public-key`, `POST /api/push/subscribe`, `POST /api/push/unsubscribe`

### WebSocket `/ws?matchId=<id>&since=<seq>`
- Anonymous read-only connections allowed; invalid `matchId` or `since` closes with `4000`/`4001`/`4004`. A cursor ahead of the server (e.g. after a DB reset) closes with `4009` so clients resync from scratch.
- `since` omitted: sends recent balls of current innings + live events (served from a per-room snapshot cache shared by concurrent connecting clients).
- `since` provided (including `0`): sends every stored ball with `seq > since` in order, then live events without gaps/duplicates.
- Message types: `ball` (with monotonic `seq`), `commentary`, `chat`, `prediction_window`, `prediction_result`, `leaderboard`, `innings_summary`, plus lightweight `heartbeat` frames used by clients to detect half-open connections.
- Catch-up buffers are bounded per client (`256` events) and per room (`512` pending events); slow consumers are closed with `4008` and recover through `since` on reconnect.

---

## Key Design Decisions

1. **Zero-Gap WebSocket Catch-Up**: On connection, the server subscribes to the Pub/Sub channel first and buffers incoming live events, queries PostgreSQL for `seq > since`, flushes buffered events with `seq > lastSentSeq`, and then switches to direct live streaming.
2. **Leader Election & Overlap Protection**: In multi-instance deployments, a Redis `SET NX PX` lock with owner-checked Lua renewal/release ensures only one instance runs the demo simulator and background workers. A unique `(matchId, seq)` constraint in PostgreSQL guarantees no duplicate `seq` even during brief failover overlap.
3. **Race-Safe Prediction Locking**: Predictions are checked and inserted inside a serializable/atomic database flow against the current match state (`over` not yet started) and enforced by a unique `(userId, matchId, cycle, innings, over)` constraint.
4. **Grounded AI Answers**: All cricket metrics (batters, bowlers, partnerships, fall of wickets, extras, overs, run rates) are computed deterministically in TypeScript from PostgreSQL rows. The LLM is restricted to intent/parameter classification (with a keyword fallback) and template formatting.
5. **Bounded Forever-Loop Storage**: When the demo advances to a new cycle, balls and predictions older than `MAX_RETAINED_CYCLES` (default `5`) are pruned asynchronously while `Match.lastSeq` remains strictly monotonic.
6. **Cached Catch-Up & Resilient Broadcasts**: Each WS room caches the current-innings snapshot and coalesces concurrent identical DB catch-up reads, so large connection storms don't stampede PostgreSQL. Simulator state rebuilds are coalesced per match. Redis/LLM publish failures are logged and never fail durable writes: hubs recover missed balls from PostgreSQL, and clients re-sync over REST on reconnect. The dashboard caches its last match list for offline rendering and refreshes in the background; the match centre persists its scorecard off a throttled write path and bounds in-memory buffers.

---

## Verification & Load Test Results

- **Unit & Integration Suite (`npm run test`)**: **46/46** API tests passing across 12 suites (auth, scoring engine, simulator recovery/concurrency, WebSocket catch-up & stale-cursor resync, predictions/locking, moderated chat & rate limits, commentary worker, Ask the Match, 2-instance scaling & failover, innings summary, Web Push) plus **6/6** web dashboard/reconnect tests.
- **1,000-Client WebSocket Load Test (`npx tsx scripts/load-test.ts`)**:
  - Delivered: **5,000 / 5,000** ball frames (the script now filters non-ball frames)
  - Latency: **p50 = 41.81ms**, **p95 = 102.62ms**, **max = 111.06ms** (target `< 1000ms`)
- **Black-Box Contract Suite (`npx tsx scripts/contract-test.ts`)**: All contract endpoints verified end-to-end (live WS delivery latency `26ms`).

---

## Known Limitations

- **Cycle Pruning**: `GET /api/matches/:id/balls?since=0` returns all balls within the retained window (`MAX_RETAINED_CYCLES`, default 5 full matches) so responses stay fast and bounded over weeks of continuous operation.
- **Browser Lighthouse / Chrome DevTools**: Automated Lighthouse auditing was not run in this CLI-only environment because headless Chrome remote debugging was unavailable; responsive layout (`360px+`), keyboard `focus-visible` outlines, semantic landmarks, and `aria-live` regions were verified in source and production build.
- **Public Deployment**: Requires user selection of hosting provider (comparison prepared in Step 12).
