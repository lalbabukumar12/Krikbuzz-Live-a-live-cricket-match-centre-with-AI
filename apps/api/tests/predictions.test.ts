import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import type {
  LeaderboardEntry,
  MatchWsEvent,
  PredictionDto,
  PredictionWindow,
} from '@krikbuzz/shared';
import request from 'supertest';
import { WebSocket } from 'ws';
import { createApp } from '../src/app.js';
import {
  calculatePredictionPoints,
  getBucketForRuns,
} from '../src/engine/predictions.js';
import { prisma } from '../src/lib/prisma.js';
import {
  reconcilePendingPredictions,
  scoreOverIdempotent,
} from '../src/services/predictionService.js';
import { matchSimulator } from '../src/services/simulator.js';
import { attachWebSocketHub } from '../src/ws/hub.js';

void describe('Predictions and leaderboard', async () => {
  const app = createApp();
  const runId = String(Date.now());
  const testMatchId = `pred-test-${runId}`;
  const fan1Email = `pred-fan1-${runId}@example.com`;
  const fan2Email = `pred-fan2-${runId}@example.com`;
  let fan1Token = '';
  let fan2Token = '';
  let server: http.Server;
  let wsHub: ReturnType<typeof attachWebSocketHub>;
  let wsUrl = '';

  before(async () => {
    await prisma.$connect();
    const demo = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
    await prisma.match.create({
      data: {
        id: testMatchId,
        title: demo.title,
        format: demo.format,
        status: 'live',
        teamAName: demo.teamAName,
        teamAShort: demo.teamAShort,
        teamAPlayers: demo.teamAPlayers as object,
        teamBName: demo.teamBName,
        teamBShort: demo.teamBShort,
        teamBPlayers: demo.teamBPlayers as object,
        oversPerInnings: demo.oversPerInnings,
        currentCycle: 1,
        currentInnings: 1,
        lastSeq: 0,
        isSimulatorRunning: false,
      },
    });

    const s1 = await request(app).post('/api/auth/signup').send({
      email: fan1Email,
      password: 'Password123!',
      name: 'Alice Fan',
    });
    assert.equal(s1.status, 201);
    fan1Token = (s1.body as { token: string }).token;

    const s2 = await request(app).post('/api/auth/signup').send({
      email: fan2Email,
      password: 'Password123!',
      name: 'Bob Fan',
    });
    assert.equal(s2.status, 201);
    fan2Token = (s2.body as { token: string }).token;

    server = http.createServer(app);
    wsHub = attachWebSocketHub(server, { heartbeatIntervalMs: 60_000 });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          wsUrl = `ws://127.0.0.1:${String(addr.port)}/ws?matchId=${testMatchId}`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    await wsHub.close();
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
    await prisma.match.deleteMany({ where: { id: testMatchId } });
    await prisma.user.deleteMany({
      where: { email: { in: [fan1Email, fan2Email] } },
    });
    matchSimulator.clearCache(testMatchId);
    await prisma.$disconnect();
  });

  await it('scores all buckets and boundaries (5, 6, 10, 11) accurately', () => {
    assert.equal(getBucketForRuns(0), '0-5');
    assert.equal(getBucketForRuns(5), '0-5');
    assert.equal(getBucketForRuns(6), '6-10');
    assert.equal(getBucketForRuns(10), '6-10');
    assert.equal(getBucketForRuns(11), '11+');

    // Exact matches = 10
    assert.equal(calculatePredictionPoints('0-5', 5), 10);
    assert.equal(calculatePredictionPoints('6-10', 6), 10);
    assert.equal(calculatePredictionPoints('6-10', 10), 10);
    assert.equal(calculatePredictionPoints('11+', 11), 10);

    // Adjacent buckets = 3
    assert.equal(calculatePredictionPoints('0-5', 6), 3);
    assert.equal(calculatePredictionPoints('6-10', 5), 3);
    assert.equal(calculatePredictionPoints('6-10', 11), 3);
    assert.equal(calculatePredictionPoints('11+', 10), 3);

    // Non-adjacent = 0
    assert.equal(calculatePredictionPoints('0-5', 11), 0);
    assert.equal(calculatePredictionPoints('11+', 5), 0);
  });

  await it('enforces auth, validation, over locking, duplicates, and scoring with extras', async () => {
    const unauth = await request(app)
      .post(`/api/matches/${testMatchId}/predictions`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    assert.equal(unauth.status, 401);

    const badBucket = await request(app)
      .post(`/api/matches/${testMatchId}/predictions`)
      .set('Authorization', `Bearer ${fan1Token}`)
      .send({ innings: 1, over: 1, bucket: '99+' });
    assert.equal(badBucket.status, 400);

    // Far-future over rejected with 409
    const farFuture = await request(app)
      .post(`/api/matches/${testMatchId}/predictions`)
      .set('Authorization', `Bearer ${fan1Token}`)
      .send({ innings: 1, over: 2, bucket: '6-10' });
    assert.equal(farFuture.status, 409);

    // Over 1 open before first ball
    const p1 = await request(app)
      .post(`/api/matches/${testMatchId}/predictions`)
      .set('Authorization', `Bearer ${fan1Token}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    assert.equal(p1.status, 201);
    assert.equal((p1.body as { prediction: PredictionDto }).prediction.bucket, '6-10');

    // Duplicate prediction for same user/over rejected with 409
    const dup = await request(app)
      .post(`/api/matches/${testMatchId}/predictions`)
      .set('Authorization', `Bearer ${fan1Token}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    assert.equal(dup.status, 409);

    // Fan 2 predicts 0-5 for over 1
    const p2 = await request(app)
      .post(`/api/matches/${testMatchId}/predictions`)
      .set('Authorization', `Bearer ${fan2Token}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    assert.equal(p2.status, 201);

    // Connect WS to observe non-seq prediction events
    const ws = new WebSocket(wsUrl);
    const events: MatchWsEvent[] = [];
    await new Promise<void>((resolve) => {
      ws.once('open', () => {
        resolve();
      });
    });
    // Allow catch-up query to complete so client enters live mode
    await new Promise((r) => setTimeout(r, 80));
    ws.on('message', (raw) => {
      const text =
        typeof raw === 'string'
          ? raw
          : Buffer.isBuffer(raw)
            ? raw.toString('utf8')
            : Array.isArray(raw)
              ? Buffer.concat(raw).toString('utf8')
              : Buffer.from(raw).toString('utf8');
      events.push(JSON.parse(text) as MatchWsEvent);
    });

    // First delivery is a WIDE (+1 run, not legal) -> over 1 MUST lock immediately!
    await matchSimulator.bowlOne(testMatchId, {
      runsBatter: 0,
      runsExtras: 1,
      extrasType: 'wide',
      isWicket: false,
      wicketType: null,
    });

    // Over 1 now locked -> new fan prediction for over 1 must return 409
    const lockedRes = await request(app)
      .post(`/api/matches/${testMatchId}/predictions`)
      .set('Authorization', `Bearer ${fan1Token}`)
      .send({ innings: 1, over: 1, bucket: '0-5' });
    assert.equal(lockedRes.status, 409);

    // Window is now over 2 while over 1 is being bowled
    const winRes = await request(app).get(
      `/api/matches/${testMatchId}/predictions/window`,
    );
    assert.equal(winRes.status, 200);
    assert.equal(
      (winRes.body as { window: PredictionWindow | null }).window?.over,
      2,
    );

    // Bowl 6 legal balls of 1 run each -> over 1 total = 1 (wide) + 6 = 7 runs -> bucket "6-10"
    for (let i = 0; i < 6; i += 1) {
      await matchSimulator.bowlOne(testMatchId, {
        runsBatter: 1,
        runsExtras: 0,
        extrasType: null,
        isWicket: false,
        wicketType: null,
      });
    }

    // Check leaderboard: Alice (6-10) = 10 pts, Bob (0-5) = 3 pts, no emails exposed
    const lbRes = await request(app).get(
      `/api/matches/${testMatchId}/leaderboard`,
    );
    assert.equal(lbRes.status, 200);
    const lb = (lbRes.body as { leaderboard: LeaderboardEntry[] }).leaderboard;
    assert.equal(lb.length, 2);
    assert.ok(lb[0]);
    assert.ok(lb[1]);
    assert.equal(lb[0].name, 'Alice Fan');
    assert.equal(lb[0].points, 10);
    assert.equal(lb[0].correctCount, 1);
    assert.equal(lb[1].name, 'Bob Fan');
    assert.equal(lb[1].points, 3);
    assert.equal(lb[1].correctCount, 0);
    assert.equal('email' in (lb[0] as unknown as Record<string, unknown>), false);

    // Idempotency: re-running scoreOverIdempotent returns null and does not double-score
    const secondScore = await prisma.$transaction((tx) =>
      scoreOverIdempotent(tx, {
        matchId: testMatchId,
        cycle: 1,
        innings: 1,
        over: 1,
      }),
    );
    assert.equal(secondScore, null);

    // Wait for WS events to arrive
    await new Promise((r) => setTimeout(r, 150));
    const nonBallEvents = events.filter(
      (e) =>
        e.type === 'prediction_window' ||
        e.type === 'prediction_result' ||
        e.type === 'leaderboard',
    );
    assert.ok(nonBallEvents.some((e) => e.type === 'prediction_window'));
    assert.ok(nonBallEvents.some((e) => e.type === 'prediction_result'));
    assert.ok(nonBallEvents.some((e) => e.type === 'leaderboard'));
    for (const ev of nonBallEvents) {
      assert.equal(
        'seq' in ev,
        false,
        `Non-ball WebSocket event unexpectedly contains seq: ${JSON.stringify(ev)}`,
      );
    }

    ws.close();
  });

  await it('handles race at over start and voids unstarted predictions when innings ends early', async () => {
    // Currently over 2 has not started yet (over 1 just completed).
    // Race a prediction for over 2 against bowling the first ball of over 2!
    const [predRes] = await Promise.all([
      request(app)
        .post(`/api/matches/${testMatchId}/predictions`)
        .set('Authorization', `Bearer ${fan1Token}`)
        .send({ innings: 1, over: 2, bucket: '0-5' }),
      matchSimulator.bowlOne(testMatchId, {
        runsBatter: 0,
        runsExtras: 0,
        extrasType: null,
        isWicket: false,
        wicketType: null,
      }),
    ]);

    assert.ok(predRes.status === 201 || predRes.status === 409);

    // Over 2 already had 1 legal ball from the race test above (legalBalls=7).
    // Bowl 5 wickets to finish over 2 (legalBalls=12, 5 wickets down).
    for (let w = 0; w < 5; w += 1) {
      await matchSimulator.bowlOne(testMatchId, {
        runsBatter: 0,
        runsExtras: 0,
        extrasType: null,
        isWicket: true,
        wicketType: 'bowled',
      });
    }

    // Now at start of over 3 (5 wickets down). Bowl ball 1 of over 3 -> over 3 is in progress.
    await matchSimulator.bowlOne(testMatchId, {
      runsBatter: 0,
      runsExtras: 0,
      extrasType: null,
      isWicket: false,
      wicketType: null,
    });

    // Fan 2 predicts over 4 while over 3 is in progress
    const p4 = await request(app)
      .post(`/api/matches/${testMatchId}/predictions`)
      .set('Authorization', `Bearer ${fan2Token}`)
      .send({ innings: 1, over: 4, bucket: '6-10' });
    assert.equal(p4.status, 201);

    // Take the remaining 5 wickets inside over 3 (balls 2..6 of over 3) -> innings ends in over 3 BEFORE over 4 starts!
    for (let w = 0; w < 5; w += 1) {
      await matchSimulator.bowlOne(testMatchId, {
        runsBatter: 0,
        runsExtras: 0,
        extrasType: null,
        isWicket: true,
        wicketType: 'bowled',
      });
    }

    // Fan 2's prediction for over 4 (never started) must be void!
    const myRes = await request(app)
      .get(`/api/matches/${testMatchId}/predictions/me`)
      .set('Authorization', `Bearer ${fan2Token}`);
    assert.equal(myRes.status, 200);
    const over4Pred = (
      myRes.body as { predictions: PredictionDto[] }
    ).predictions.find((p) => p.innings === 1 && p.over === 4);
    assert.ok(over4Pred);
    assert.equal(over4Pred.status, 'void');
    assert.equal(over4Pred.pointsAwarded, 0);

    // Also test reconcilePendingPredictions idempotency on restart
    await reconcilePendingPredictions(testMatchId);
  });
});
