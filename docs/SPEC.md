# Krikbuzz Live — Project Specification & Decisions

## PROJECT SPEC

Overview: Millions of fans watch the same match at once. The score must update in under 1 second, a fan who loses network must catch up without missing a ball, and the app must feel alive with commentary, predictions and chat.

### Components
- Mobile-first web client: live scoreboard, ball-by-ball feed, predictions, leaderboard, fan chat, "Ask the match"
- API (auth, matches, predictions, chat, ask) and a WebSocket hub that fans out every ball
- A ball simulator driving an always-live match with id `"demo"`, at least one ball every 3 seconds, looping forever
- Persistent storage for users, balls, predictions and chat
- An LLM for commentary, Q&A and moderation

### REQUIRED CONTRACT (automated tests use it, never change it)
- `GET /api/health` -> `{ "status": "ok" }`
- `POST /api/auth/signup` `{email,password,name}` and `POST /api/auth/login` `{email,password}` -> `{ "token", "user" }`. Bearer token auth.
- `GET /api/matches`
- `GET /api/matches/:id/balls?since=<seq>` -> `{ "balls": [...] }` (every ball after seq)
- WebSocket `/ws?matchId=<id>&since=<seq>`; every ball is a JSON message with `"type": "ball"` and an increasing integer `"seq"`
- `POST /api/matches/:id/predictions` `{innings, over, bucket}`, bucket is `"0-5"`, `"6-10"` or `"11+"`
- `GET /api/matches/:id/leaderboard`
- `POST /api/matches/:id/chat` `{text}`
- `POST /api/matches/:id/ask` `{question}` -> `{ "answer": "..." }`
- `POST /api/matches/:id/simulate` (admin only)

### MANDATORY REQUIREMENTS
- **M1**: Signup and login; roles `fan` and `admin` enforced on the server.
- **M2**: Every delivery stored with a sequence number; scoreboard with runs, wickets, overs (legal balls only) and run rate, correct to the ball.
- **M3**: WebSocket fan-out to every fan of a match within 1 second; a reconnecting client sends its last `seq` and gets all missed balls, in order, before live ones.
- **M4**: Before each over, fans predict the runs bucket for the next over. Locked when the over starts, one prediction per fan per over, scored after the over (10 for the right bucket, 3 for the next one), live leaderboard.
- **M5**: Realtime chat per match, rate limit of 5 messages per 10 seconds, AI moderation that blocks abuse with HTTP 422.
- **M6**: (a) One line of AI commentary for every ball, generated from ball data only, never blocking the live feed. (b) "Ask the match" answers questions like "who is the top scorer?" from stored data, never invents a number, and refuses what the data cannot answer.
- **M7**: Responsive mobile UI; loading, empty and error states; keyboard and screen reader basics.

### GOOD TO HAVE
- **G1**: WebSocket hub scaled across 2 instances with Redis pub/sub.
- **G2**: AI innings summary with 3 highlights when an innings ends.

### BONUS
- Push notifications for wickets, PWA with offline scorecard, voice "Ask the match".

---

## DECISIONS
- **Stack**: TypeScript everywhere. Monorepo with npm workspaces: `apps/api` (Express + ws), `apps/web` (React + Vite + Tailwind), `packages/shared` (types and zod schemas).
- **Database & Cache**: PostgreSQL with Prisma. Redis for pub/sub and rate limiting.
- **LLM**: Gemini behind a provider interface. API key and model name come from env variables. The app must still work without a key (template commentary, basic word-list moderation).
- **Sequence numbers**: `seq` is per match, strictly increasing, and never resets when the demo loops.
- **Demo loop**: The demo loop is tracked with an internal `cycle` number. `innings` (1 or 2) and `over` (starting at 1) are relative to the current cycle.
- **Auth**: Signup always creates a `fan`. The `admin` user is seeded from env variables.
