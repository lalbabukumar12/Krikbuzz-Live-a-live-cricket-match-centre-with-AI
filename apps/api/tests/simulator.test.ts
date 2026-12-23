import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { BallWsMessage } from '@krikbuzz/shared';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { getEnv } from '../src/config/env.js';
import { matchEventBus } from '../src/lib/eventBus.js';
import { prisma } from '../src/lib/prisma.js';
import { matchSimulator } from '../src/services/simulator.js';

void describe('Simulator, catch-up, restart recovery, and concurrency', async () => {
  const app = createApp();
  let adminToken = '';

  before(async () => {
    await prisma.$connect();
    await prisma.ball.deleteMany({ where: { matchId: 'demo' } });
    await prisma.match.update({
      where: { id: 'demo' },
      data: { lastSeq: 0, currentCycle: 1, currentInnings: 1 },
    });
    matchSimulator.clearCache('demo');

    const env = getEnv();
    const loginRes = await request(app).post('/api/auth/login').send({
      email: env.ADMIN_EMAIL,
      password: env.ADMIN_PASSWORD,
    });
    assert.equal(loginRes.status, 200);
    adminToken = (loginRes.body as { token: string }).token;
  });

  after(async () => {
    await matchSimulator.stopDemoLoop();
    await prisma.ball.deleteMany({ where: { matchId: 'demo' } });
    await prisma.match.update({
      where: { id: 'demo' },
      data: { lastSeq: 0, currentCycle: 1, currentInnings: 1 },
    });
    matchSimulator.clearCache('demo');
    await prisma.$disconnect();
  });

  await it('persists ball before emitting on eventBus and returns balls since seq', async () => {
    const emittedBalls: BallWsMessage[] = [];
    let dbCountAtEmit = 0;

    const unsubscribe = matchEventBus.onBall('demo', (ball) => {
      emittedBalls.push(ball);
      assert.equal(ball.type, 'ball');
      assert.equal(ball.seq, 1);
    });

    const b1 = await matchSimulator.bowlOne('demo', {
      runsBatter: 4,
      runsExtras: 0,
      extrasType: null,
      isWicket: false,
      wicketType: null,
    });
    unsubscribe();

    dbCountAtEmit = await prisma.ball.count({ where: { matchId: 'demo', seq: 1 } });
    assert.equal(dbCountAtEmit, 1);
    assert.equal(emittedBalls.length, 1);
    assert.equal(b1.seq, 1);
    assert.equal(b1.scoreboard.runs, 4);

    await matchSimulator.bowlOne('demo', {
      runsBatter: 1,
      runsExtras: 0,
      extrasType: null,
      isWicket: false,
      wicketType: null,
    });

    const ballsAll = await request(app).get('/api/matches/demo/balls');
    assert.equal(ballsAll.status, 200);
    const allBody = ballsAll.body as { balls: BallWsMessage[] };
    assert.equal(allBody.balls.length, 2);
    assert.deepEqual(
      allBody.balls.map((b) => b.seq),
      [1, 2],
    );

    const ballsSince1 = await request(app).get('/api/matches/demo/balls?since=1');
    assert.equal(ballsSince1.status, 200);
    const sinceBody = ballsSince1.body as { balls: BallWsMessage[] };
    assert.equal(sinceBody.balls.length, 1);
    assert.equal(sinceBody.balls[0]?.seq, 2);
  });

  await it('recovers state from stored balls after simulated server restart', async () => {
    const beforeClearScoreboard = await matchSimulator.getScoreboard('demo');
    assert.equal(beforeClearScoreboard.lastSeq, 2);
    assert.equal(beforeClearScoreboard.runs, 5);

    // Simulate process restart by wiping in-memory state
    matchSimulator.clearCache('demo');

    const rebuiltScoreboard = await matchSimulator.getScoreboard('demo');
    assert.deepEqual(rebuiltScoreboard, beforeClearScoreboard);

    const nextBall = await matchSimulator.bowlOne('demo', {
      runsBatter: 6,
      runsExtras: 0,
      extrasType: null,
      isWicket: false,
      wicketType: null,
    });
    assert.equal(nextBall.seq, 3);
    assert.equal(nextBall.scoreboard.runs, 11);
  });

  await it('serializes concurrent simulate calls without duplicate or skipped seq', async () => {
    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app)
          .post('/api/matches/demo/simulate')
          .set('Authorization', `Bearer ${adminToken}`),
      ),
    );

    for (const res of responses) {
      assert.equal(res.status, 200);
    }

    const seqs = responses
      .map((r) => (r.body as { ball: BallWsMessage }).ball.seq)
      .sort((a, b) => a - b);

    assert.deepEqual(seqs, [4, 5, 6, 7, 8]);

    const matchesRes = await request(app).get('/api/matches');
    assert.equal(matchesRes.status, 200);
    const demoMatch = (
      matchesRes.body as {
        matches: Array<{ id: string; lastSeq: number; scoreboard: { lastSeq: number } }>;
      }
    ).matches.find((m) => m.id === 'demo');

    assert.ok(demoMatch);
    assert.equal(demoMatch.lastSeq, 8);
    assert.equal(demoMatch.scoreboard.lastSeq, 8);
  });
});
