import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import type { BallWsMessage, CommentaryWsMessage } from '@krikbuzz/shared';
import request from 'supertest';
import { WebSocket } from 'ws';
import { createApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { FakeLLMProvider } from '../src/llm/index.js';
import {
  generateTemplateCommentary,
  validateCommentaryLine,
} from '../src/services/commentaryGenerator.js';
import { commentaryWorker } from '../src/services/commentaryWorker.js';
import { matchSimulator } from '../src/services/simulator.js';
import { attachWebSocketHub } from '../src/ws/hub.js';

void describe('AI commentary worker and validator', async () => {
  const app = createApp();
  const testMatchId = `comm-test-${String(Date.now())}`;
  let server: http.Server;
  let wsHub: ReturnType<typeof attachWebSocketHub>;
  let wsUrl = '';

  before(async () => {
    await prisma.$connect();
    commentaryWorker.start();
    commentaryWorker.resetCircuit();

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
    commentaryWorker.setProviderOverride(undefined);
    commentaryWorker.resetCircuit();
    await commentaryWorker.drain();
    await wsHub.close();
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
    await prisma.match.deleteMany({ where: { id: testMatchId } });
    matchSimulator.clearCache(testMatchId);
    await prisma.$disconnect();
  });

  await it('validates commentary strictly against ball data and rejects markdown, multiline, and invented facts', async () => {
    const ball = await matchSimulator.bowlOne(testMatchId, {
      runsBatter: 4,
      runsExtras: 0,
      extrasType: null,
      isWicket: false,
      wicketType: null,
    });
    await commentaryWorker.drain();

    const roster = new Set([
      ball.striker,
      ball.nonStriker,
      ball.bowler,
      'Zaid Qureshi',
      'Mayank Tiwari',
    ]);

    assert.equal(
      validateCommentaryLine(
        `${ball.striker} hits 4 off ${ball.bowler}!`,
        ball,
        roster,
      ),
      `${ball.striker} hits 4 off ${ball.bowler}!`,
    );

    // Reject multiline
    assert.equal(
      validateCommentaryLine('Line 1\nLine 2', ball, roster),
      null,
    );

    // Reject markdown
    assert.equal(
      validateCommentaryLine(`**Four** by ${ball.striker}`, ball, roster),
      null,
    );

    // Reject invented number (e.g. 145 km/h)
    assert.equal(
      validateCommentaryLine(
        `${ball.striker} hits a 145 km/h ball for 4`,
        ball,
        roster,
      ),
      null,
    );

    // Reject player name not involved in this ball
    assert.equal(
      validateCommentaryLine(
        `Mayank Tiwari watches ${ball.striker} hit 4`,
        ball,
        roster,
      ),
      null,
    );

    // Reject overly long line
    assert.equal(
      validateCommentaryLine('a'.repeat(201), ball, roster),
      null,
    );
  });

  await it('slow LLM does not delay ball delivery and commentary arrives asynchronously', async () => {
    const slowProvider = new FakeLLMProvider(async (req) => {
      await new Promise((r) => setTimeout(r, 800));
      const input = JSON.parse(req.userContent) as {
        deliveries: Array<{ seq: number; striker: string; bowler: string }>;
      };
      const out: Record<string, string> = {};
      for (const d of input.deliveries) {
        out[String(d.seq)] = `${d.striker} faces ${d.bowler} cleanly.`;
      }
      return JSON.stringify(out);
    });
    commentaryWorker.setProviderOverride(slowProvider);

    const ws = new WebSocket(wsUrl);
    const ballEvents: BallWsMessage[] = [];
    const commEvents: CommentaryWsMessage[] = [];

    await new Promise<void>((resolve) => {
      ws.once('open', () => {
        resolve();
      });
    });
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
      const parsed = JSON.parse(text) as { type?: string };
      if (parsed.type === 'ball') {
        ballEvents.push(parsed as BallWsMessage);
      } else if (parsed.type === 'commentary') {
        commEvents.push(parsed as CommentaryWsMessage);
      }
    });

    const t0 = Date.now();
    const ball = await matchSimulator.bowlOne(testMatchId, {
      runsBatter: 1,
      runsExtras: 0,
      extrasType: null,
      isWicket: false,
      wicketType: null,
    });
    const bowlMs = Date.now() - t0;

    // Ball saving + delivery must NOT wait for the 800ms LLM call
    assert.ok(bowlMs < 400, `Expected < 400ms, got ${String(bowlMs)}ms`);

    await commentaryWorker.drain();
    await new Promise((r) => setTimeout(r, 50));

    const liveBall = ballEvents.find((b) => b.seq === ball.seq);
    assert.ok(liveBall);
    assert.equal(liveBall.type, 'ball');

    const comm = commEvents.find((c) => c.seq === ball.seq);
    assert.ok(comm);
    assert.equal(comm.type, 'commentary');
    assert.ok(comm.text.includes(ball.striker));

    const apiBalls = await request(app).get(
      `/api/matches/${testMatchId}/balls?since=0`,
    );
    assert.equal(apiBalls.status, 200);
    const saved = (apiBalls.body as { balls: BallWsMessage[] }).balls.find(
      (b) => b.seq === ball.seq,
    );
    assert.equal(saved?.commentary, comm.text);

    ws.close();
  });

  await it('falls back to template commentary on LLM failure or invalid output and opens circuit breaker', async () => {
    let callCount = 0;
    const failingProvider = new FakeLLMProvider(() => {
      callCount += 1;
      throw new Error('429 Quota exceeded');
    });
    commentaryWorker.setProviderOverride(failingProvider);
    commentaryWorker.resetCircuit();

    // 3 consecutive batches fail -> triggers circuit breaker
    for (let i = 0; i < 3; i += 1) {
      await matchSimulator.bowlOne(testMatchId);
      await commentaryWorker.drain();
    }

    assert.equal(commentaryWorker.isCircuitOpen(), true);
    const callsWhenOpened = callCount;

    // Next ball should immediately use template commentary WITHOUT calling LLM
    const b4 = await matchSimulator.bowlOne(testMatchId);
    await commentaryWorker.drain();
    assert.equal(callCount, callsWhenOpened);

    const apiBalls = await request(app).get(
      `/api/matches/${testMatchId}/balls?since=0`,
    );
    assert.equal(apiBalls.status, 200);
    const balls = (apiBalls.body as { balls: BallWsMessage[] }).balls;
    for (const b of balls) {
      assert.ok(
        typeof b.commentary === 'string' && b.commentary.length > 0,
        `Ball seq ${String(b.seq)} missing commentary`,
      );
    }

    const expectedTemplate = generateTemplateCommentary(b4);
    const savedB4 = balls.find((b) => b.seq === b4.seq);
    assert.equal(savedB4?.commentary, expectedTemplate);
  });
});
