import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import type { BallWsMessage } from '@krikbuzz/shared';
import { WebSocket } from 'ws';
import { createApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { matchSimulator } from '../src/services/simulator.js';
import { attachWebSocketHub, WS_CLOSE_CODES } from '../src/ws/hub.js';

function connectWs(
  url: string,
): Promise<{
  ws: WebSocket;
  messages: BallWsMessage[];
  waitForCount: (count: number, timeoutMs?: number) => Promise<BallWsMessage[]>;
  waitForClose: (timeoutMs?: number) => Promise<{ code: number; reason: string }>;
}> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url);
    const messages: BallWsMessage[] = [];
    const waiters: Array<() => void> = [];
    let closedInfo: { code: number; reason: string } | null = null;
    const closeWaiters: Array<(info: { code: number; reason: string }) => void> = [];

    ws.on('message', (data) => {
      const rawText =
        typeof data === 'string'
          ? data
          : Buffer.isBuffer(data)
            ? data.toString('utf8')
            : Array.isArray(data)
              ? Buffer.concat(data).toString('utf8')
              : Buffer.from(data).toString('utf8');
      const parsed = JSON.parse(rawText) as { type?: string };
      if (parsed.type !== 'ball') {
        return;
      }
      messages.push(parsed as BallWsMessage);
      for (const w of waiters) {
        w();
      }
    });

    ws.on('close', (code, reasonBuf) => {
      closedInfo = { code, reason: reasonBuf.toString('utf8') };
      for (const cw of closeWaiters) {
        cw(closedInfo);
      }
    });

    const waitForCount = (
      count: number,
      timeoutMs = 3000,
    ): Promise<BallWsMessage[]> => {
      if (messages.length >= count) {
        return Promise.resolve(messages.slice(0, count));
      }
      return new Promise((res, rej) => {
        const timer = setTimeout(() => {
          rej(
            new Error(
              `Timed out waiting for ${String(count)} messages (got ${String(messages.length)})`,
            ),
          );
        }, timeoutMs);
        const check = (): void => {
          if (messages.length >= count) {
            clearTimeout(timer);
            res(messages.slice(0, count));
          }
        };
        waiters.push(check);
      });
    };

    const waitForClose = (
      timeoutMs = 3000,
    ): Promise<{ code: number; reason: string }> => {
      if (closedInfo) {
        return Promise.resolve(closedInfo);
      }
      return new Promise((res, rej) => {
        const timer = setTimeout(() => {
          rej(new Error('Timed out waiting for ws close'));
        }, timeoutMs);
        closeWaiters.push((info) => {
          clearTimeout(timer);
          res(info);
        });
      });
    };

    resolve({ ws, messages, waitForCount, waitForClose });
  });
}

function waitForOpen(ws: WebSocket): Promise<void> {
  if (ws.readyState === WebSocket.OPEN) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    ws.once('open', () => {
      resolve();
    });
    ws.once('error', reject);
  });
}

void describe('WebSocket hub integration', async () => {
  let server: http.Server;
  let wsHub: ReturnType<typeof attachWebSocketHub>;
  let baseUrl = '';
  const testMatchId = `ws-test-${String(Date.now())}`;

  before(async () => {
    await prisma.$connect();
    const demo = await prisma.match.findUniqueOrThrow({
      where: { id: 'demo' },
    });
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

    const app = createApp();
    server = http.createServer(app);
    wsHub = attachWebSocketHub(server, {
      recentInningsBalls: 5,
      heartbeatIntervalMs: 5000,
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `ws://127.0.0.1:${String(addr.port)}/ws`;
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
    matchSimulator.clearCache(testMatchId);
    await prisma.$disconnect();
  });

  await it('rejects missing matchId, invalid since, and unknown matchId with proper close codes', async () => {
    const c1 = await connectWs(baseUrl);
    assert.equal((await c1.waitForClose()).code, WS_CLOSE_CODES.MISSING_MATCH_ID);

    const c2 = await connectWs(`${baseUrl}?matchId=${testMatchId}&since=-5`);
    assert.equal((await c2.waitForClose()).code, WS_CLOSE_CODES.INVALID_SINCE);

    const c3 = await connectWs(`${baseUrl}?matchId=${testMatchId}&since=abc`);
    assert.equal((await c3.waitForClose()).code, WS_CLOSE_CODES.INVALID_SINCE);

    const c4 = await connectWs(`${baseUrl}?matchId=does-not-exist`);
    assert.equal((await c4.waitForClose()).code, WS_CLOSE_CODES.UNKNOWN_MATCH);
  });

  await it('delivers live balls to anonymous watchers within 1 second', async () => {
    const client = await connectWs(`${baseUrl}?matchId=${testMatchId}`);
    await waitForOpen(client.ws);

    const start = Date.now();
    await matchSimulator.bowlOne(testMatchId, {
      runsBatter: 4,
      runsExtras: 0,
      extrasType: null,
      isWicket: false,
      wicketType: null,
    });

    const received = await client.waitForCount(1);
    const elapsedMs = Date.now() - start;

    assert.ok(received[0]);
    assert.equal(received[0].type, 'ball');
    assert.equal(received[0].seq, 1);
    assert.ok(elapsedMs < 1000, `Expected < 1000ms, got ${String(elapsedMs)}ms`);

    client.ws.close();
    await client.waitForClose();
  });

  await it('catches up with since while bowling concurrently with no gaps or duplicates', async () => {
    // Bowl balls 2, 3, 4 while disconnected
    await matchSimulator.bowlOne(testMatchId);
    await matchSimulator.bowlOne(testMatchId);
    await matchSimulator.bowlOne(testMatchId);

    // Reconnect with since=1 while concurrently bowling balls 5, 6, 7
    const client = await connectWs(`${baseUrl}?matchId=${testMatchId}&since=1`);
    const concurrentBowls = Promise.all([
      matchSimulator.bowlOne(testMatchId),
      matchSimulator.bowlOne(testMatchId),
      matchSimulator.bowlOne(testMatchId),
    ]);

    const received = await client.waitForCount(6, 5000);
    await concurrentBowls;

    // Wait briefly to ensure no duplicate arrives
    await new Promise((r) => setTimeout(r, 100));

    assert.equal(client.messages.length, 6);
    assert.deepEqual(
      received.map((m) => m.seq),
      [2, 3, 4, 5, 6, 7],
    );

    client.ws.close();
    await client.waitForClose();
  });

  await it('omitting since sends only recent balls of current innings plus live ones', async () => {
    // Currently 7 balls exist in DB; hub recentInningsBalls is 5 in this test
    const client = await connectWs(`${baseUrl}?matchId=${testMatchId}`);
    const initial = await client.waitForCount(5);

    assert.deepEqual(
      initial.map((m) => m.seq),
      [3, 4, 5, 6, 7],
    );

    await matchSimulator.bowlOne(testMatchId);
    const withLive = await client.waitForCount(6);
    assert.equal(withLive[5]?.seq, 8);

    client.ws.close();
    await client.waitForClose();
  });

  await it('since=0 sends all stored balls from seq 1', async () => {
    const client = await connectWs(`${baseUrl}?matchId=${testMatchId}&since=0`);
    const all = await client.waitForCount(8);

    assert.deepEqual(
      all.map((m) => m.seq),
      [1, 2, 3, 4, 5, 6, 7, 8],
    );

    client.ws.close();
    await client.waitForClose();
  });

  await it('closes with STALE_SINCE when the client cursor is ahead of the server', async () => {
    const client = await connectWs(
      `${baseUrl}?matchId=${testMatchId}&since=9999`,
    );
    const closeInfo = await client.waitForClose();
    assert.equal(closeInfo.code, WS_CLOSE_CODES.STALE_SINCE);
  });
});
