# Krikbuzz Live — 3-Minute Demo Script

**Goal:** Show a real-time cricket match centre that updates in under 1 second, recovers cleanly from network loss, prevents abuse in chat, rewards live predictions, and answers match questions without hallucinating numbers.

---

## 0:00 – 0:30 | Live Match Centre & Sub-Second Updates
1. Open the app at mobile width (`360px`) or desktop and click the live **demo** match.
2. Point out the sticky scoreboard: **runs/wickets**, **overs** (legal balls only), **run rate**, target & required rate in the 2nd innings, current batters/bowler, and **ball chips** for the current over.
3. Highlight the **Live** connection badge and watch a delivery arrive every ~2 seconds with its **AI commentary** appearing asynchronously right below the ball without ever delaying the score.
4. *(Optional)* Show **Wicket Alerts** opt-in button (Web Push) and **Innings Summary** card with 3 highlights when an innings completes.

## 0:30 – 1:10 | Network Drop & Zero-Loss Catch-Up
1. Open DevTools → Network → set throttling to **Offline** (or toggle airplane mode).
2. Point out the **Offline, last updated at ...** banner and the cached scorecard still visible (PWA offline support).
3. Wait **10–15 seconds** while the backend simulator keeps bowling balls.
4. Restore network (**Online**).
5. Show the `useLiveMatch` hook immediately reconnecting to `/ws?matchId=demo&since=<lastSeq>`, fetching every missed ball in exact `seq` order with **zero gaps and zero duplicates**, then seamlessly resuming live updates.

## 1:10 – 1:50 | Over Predictions & Live Leaderboard
1. Sign up or log in as a fan (`POST /api/auth/signup` always assigns `fan`).
2. Switch to the **Predict** tab: show the currently open next over (`N+1`) and tap one of the three large bucket buttons (`0-5`, `6-10`, `11+`).
3. Explain server-side locking: as soon as the first delivery of that over is bowled, predictions lock automatically (`409` on late/duplicate attempts).
4. Show the **Leaderboard** updating live over WebSocket when the over finishes (`10` pts exact bucket, `3` pts adjacent bucket).

## 1:50 – 2:30 | AI-Moderated Fan Chat & Rate Limiting
1. Switch to the **Chat** tab and send a normal cricket message like `"What a killer yorker!"` → allowed and broadcast immediately to all watchers.
2. Send an abusive/slur message (even with letter spacing or symbol substitutions) → blocked by moderation with **HTTP 422** and a friendly error banner.
3. Send 6 rapid messages within 10 seconds → **HTTP 429** with `Retry-After` enforced atomically via Redis sliding window.

## 2:30 – 3:00 | Grounded "Ask the Match" (Text + Voice)
1. Switch to the **Ask** tab (no login required).
2. Tap a suggested chip or type `"Who is the top scorer?"` (or Hinglish `"sabse zyada run kisne banaye"`), or tap the **Voice** mic button (`en-IN` / `hi-IN`).
3. Show the exact computed answer (all numbers calculated from stored PostgreSQL ball rows, never invented by the LLM).
4. Ask `"Who will win and what is the weather?"` → show the clear refusal stating the match data cannot answer it.
