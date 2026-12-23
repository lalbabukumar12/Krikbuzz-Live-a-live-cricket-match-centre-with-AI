import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import type { BallWsMessage } from '@krikbuzz/shared';
import { WebSocket } from 'ws';
import { createApp } from '../src/app.js';
import {
  InMemoryLeaderLockBackend,
  LeaderElector,
} from '../src/lib/leader.js';
import { prisma } from '../src/lib/prisma.js';
import { InMemoryBallPubSub } from '../src/lib/pubsub.js';
import { CommentaryWorker } from '../src/services/commentaryWorker.js';
import { MatchSimulator } from '../src/services/simulator.js';
import { attachWebSocketHub } from '../src/ws/hub.js';

function openWsClient(url: string): Promise<{
  ws: WebSocket;
  balls: BallWsMessage[];
  waitForSeq: (targetSeq: number, timeoutMs?: number) => Promise<void>;
}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const balls: BallWsMessage[] = [];
    const waiters: Array<() => void> = [];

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
        balls.push(parsed as BallWsMessage);
        for (const w of waiters) {
          w();
        }
      }
    });

    ws.once('open', () => {
      const waitForSeq = (
        targetSeq: number,
        timeoutMs = 5000,
      ): Promise<void> => {
        if (balls.some((b) => b.seq >= targetSeq)) {
          return Promise.resolve();
        }
        return new Promise((res, rej) => {
          const timer = setTimeout(() => {
            rej(new Error(`Timed out waiting for seq ${String(targetSeq)}`));
          }, timeoutMs);
          waiters.push(() => {
            if (balls.some((b) => b.seq >= targetSeq)) {
              clearTimeout(timer);
              res();
            }
          });
        });
      };

      resolve({ ws, balls, waitForSeq });
    });

    ws.once('error', reject);
  });
}

void describe('Two-instance WebSocket scaling, leader failover, and gap recovery', async () => {
  const testMatchId = `cluster-test-${String(Date.now())}`;
  const sharedPubSub = new InMemoryBallPubSub();
  const commentaryA = new CommentaryWorker({ providerOverride: null });
  const commentaryB = new CommentaryWorker({ providerOverride: null });
  const simA = new MatchSimulator({
    pubSub: sharedPubSub,
    commentary: commentaryA,
  });
  const simB = new MatchSimulator({
    pubSub: sharedPubSub,
    commentary: commentaryB,
  });

  let serverA: http.Server;
  let serverB: http.Server;
  let hubA: ReturnType<typeof attachWebSocketHub>;
  let hubB: ReturnType<typeof attachWebSocketHub>;
  let wsUrlA = '';
  let wsUrlB = '';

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

    serverA = http.createServer(createApp());
    serverB = http.createServer(createApp());
    hubA = attachWebSocketHub(serverA, {
      pubSub: sharedPubSub,
      heartbeatIntervalMs: 60_000,
    });
    hubB = attachWebSocketHub(serverB, {
      pubSub: sharedPubSub,
      heartbeatIntervalMs: 60_000,
    });

    await Promise.all([
      new Promise<void>((resolve) => {
        serverA.listen(0, '127.0.0.1', () => {
          const addr = serverA.address();
          if (addr && typeof addr === 'object') {
            wsUrlA = `ws://127.0.0.1:${String(addr.port)}/ws?matchId=${testMatchId}`;
          }
          resolve();
        });
      }),
      new Promise<void>((resolve) => {
        serverB.listen(0, '127.0.0.1', () => {
          const addr = serverB.address();
          if (addr && typeof addr === 'object') {
            wsUrlB = `ws://127.0.0.1:${String(addr.port)}/ws?matchId=${testMatchId}`;
          }
          resolve();
        });
      }),
    ]);
  });

  after(async () => {
    await commentaryA.stop();
    await commentaryB.stop();
    await hubA.close();
    await hubB.close();
    await Promise.all([
      new Promise<void>((resolve) => {
        serverA.close(() => {
          resolve();
        });
      }),
      new Promise<void>((resolve) => {
        serverB.close(() => {
          resolve();
        });
      }),
    ]);
    await prisma.match.deleteMany({ where: { id: testMatchId } });
    await prisma.$disconnect();
  });

  await it('fans out balls from either instance to clients on both instances', async () => {
    const clientOnA = await openWsClient(wsUrlA);
    const clientOnB = await openWsClient(wsUrlB);

    const b1 = await simA.bowlOne(testMatchId);
    assert.equal(b1.seq, 1);

    // Non-leader instance B bowls via admin simulate path
    const b2 = await simB.bowlOne(testMatchId);
    assert.equal(b2.seq, 2);

    await Promise.all([clientOnA.waitForSeq(2), clientOnB.waitForSeq(2)]);

    assert.deepEqual(
      clientOnA.balls.map((b) => b.seq),
      [1, 2],
    );
    assert.deepEqual(
      clientOnB.balls.map((b) => b.seq),
      [1, 2],
    );

    clientOnA.ws.close();
    clientOnB.ws.close();
  });

  await it('fails over leader lock when leader dies without losing balls and supports cross-instance catch-up', async () => {
    const lockBackend = new InMemoryLeaderLockBackend();
    const clientOnB = await openWsClient(`${wsUrlB}&since=0`);
    await clientOnB.waitForSeq(2);

    let timerA: NodeJS.Timeout | null = null;
    let timerB: NodeJS.Timeout | null = null;

    const electorA = new LeaderElector({
      lockKey: `leader:${testMatchId}`,
      ttlMs: 500,
      renewIntervalMs: 150,
      acquireIntervalMs: 100,
      backend: lockBackend,
      onBecomeLeader: () => {
        timerA = setInterval(() => {
          void simA.bowlOne(testMatchId).catch(() => undefined);
        }, 120);
      },
      onLoseLeadership: () => {
        if (timerA) {
          clearInterval(timerA);
          timerA = null;
        }
      },
    });

    const electorB = new LeaderElector({
      lockKey: `leader:${testMatchId}`,
      ttlMs: 500,
      renewIntervalMs: 150,
      acquireIntervalMs: 100,
      backend: lockBackend,
      onBecomeLeader: () => {
        timerB = setInterval(() => {
          void simB.bowlOne(testMatchId).catch(() => undefined);
        }, 120);
      },
      onLoseLeadership: () => {
        if (timerB) {
          clearInterval(timerB);
          timerB = null;
        }
      },
    });

    electorA.start();
    await new Promise((r) => setTimeout(r, 60));
    electorB.start();

    assert.equal(electorA.isLeader(), true);
    assert.equal(electorB.isLeader(), false);

    // Wait for leader A to bowl up to at least seq 4
    await clientOnB.waitForSeq(4);

    // Simulate sudden death of leader A (stop without releasing lock!)
    await electorA.stop(false);

    // Wait for leader B to take over after TTL and bowl up to at least seq 7
    await clientOnB.waitForSeq(7, 5000);
    assert.equal(electorB.isLeader(), true);

    await electorB.stop(true);

    const receivedSeqs = clientOnB.balls.map((b) => b.seq);
    for (let i = 0; i < receivedSeqs.length; i += 1) {
      assert.equal(receivedSeqs[i], i + 1);
    }

    // Reconnect a new client to Instance A with since=3 -> receives 4..last without gaps
    const lastSeq = receivedSeqs[receivedSeqs.length - 1] ?? 0;
    const reconnectedToA = await openWsClient(`${wsUrlA}&since=3`);
    await reconnectedToA.waitForSeq(lastSeq);
    assert.deepEqual(
      reconnectedToA.balls.map((b) => b.seq),
      Array.from({ length: lastSeq - 3 }, (_, idx) => idx + 4),
    );

    clientOnB.ws.close();
    reconnectedToA.ws.close();
  });

  await it('recovers missing seq from database when pub/sub drops a ball', async () => {
    const client = await openWsClient(wsUrlB);
    const dbCountBefore = await prisma.ball.count({
      where: { matchId: testMatchId },
    });
    await client.waitForSeq(dbCountBefore);

    // Simulate a silent pub/sub drop by using a simulator with a disconnected pub/sub for 1 ball
    const silentPubSub = new InMemoryBallPubSub();
    const silentSim = new MatchSimulator({
      pubSub: silentPubSub,
      commentary: commentaryA,
    });
    const droppedBall = await silentSim.bowlOne(testMatchId);
    assert.equal(droppedBall.seq, dbCountBefore + 1);

    // Now bowl next ball via sharedPubSub -> hubB sees seq gap and recovers droppedBall from DB!
    const nextBall = await simA.bowlOne(testMatchId);
    assert.equal(nextBall.seq, dbCountBefore + 2);

    await client.waitForSeq(nextBall.seq);
    const tail = client.balls.slice(-2).map((b) => b.seq);
    assert.deepEqual(tail, [droppedBall.seq, nextBall.seq]);

    client.ws.close();
  });
});
