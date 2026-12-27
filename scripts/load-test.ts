import http from 'node:http';
import type { BallWsMessage } from '@krikbuzz/shared';
import { WebSocket } from 'ws';
import { createApp } from '../apps/api/src/app.js';
import { prisma } from '../apps/api/src/lib/prisma.js';
import { matchSimulator } from '../apps/api/src/services/simulator.js';
import { attachWebSocketHub } from '../apps/api/src/ws/hub.js';

const CLIENT_COUNT = Number(process.env.LOAD_TEST_CLIENTS ?? '1000');
const BALLS_TO_BOWL = Number(process.env.LOAD_TEST_BALLS ?? '5');
const CONNECT_BATCH_SIZE = 100;

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.ceil((p / 100) * sorted.length) - 1,
  );
  return sorted[idx] ?? 0;
}

async function main(): Promise<void> {
  await prisma.$connect();

  const matchId = `load-test-${String(Date.now())}`;
  const demo = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
  await prisma.match.create({
    data: {
      id: matchId,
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
  const server = http.createServer(app);
  const wsHub = attachWebSocketHub(server, {
    heartbeatIntervalMs: 60_000,
    maxBufferedAmount: 512 * 1024,
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve();
    });
  });

  const addr = server.address();
  if (!addr || typeof addr !== 'object') {
    throw new Error('Failed to bind server');
  }
  const wsUrl = `ws://127.0.0.1:${String(addr.port)}/ws?matchId=${matchId}`;

  console.log(
    `[load-test] Connecting ${String(CLIENT_COUNT)} WebSocket clients to ${wsUrl}...`,
  );

  const clients: WebSocket[] = [];
  const emitTimestamps = new Map<number, number>();
  const latencies: number[] = [];
  let expectedSeqStart = 0;

  // Connect in batches so we don't overwhelm the single-threaded accept queue
  for (let i = 0; i < CLIENT_COUNT; i += CONNECT_BATCH_SIZE) {
    const batchSize = Math.min(CONNECT_BATCH_SIZE, CLIENT_COUNT - i);
    const batch = await Promise.all(
      Array.from({ length: batchSize }, () => {
        return new Promise<WebSocket>((resolve, reject) => {
          const ws = new WebSocket(wsUrl);
          ws.once('open', () => {
            resolve(ws);
          });
          ws.once('error', reject);
          ws.on('message', (data) => {
            const receivedAt = performance.now();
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
            const msg = parsed as BallWsMessage;
            if (msg.seq >= expectedSeqStart) {
              const emittedAt = emitTimestamps.get(msg.seq);
              if (emittedAt !== undefined) {
                latencies.push(Math.max(0, receivedAt - emittedAt));
              }
            }
          });
        });
      }),
    );
    clients.push(...batch);
  }

  // Wait briefly for initial catch-up on all 1000 clients to settle
  await new Promise((r) => setTimeout(r, 300));

  const scoreboardBefore = await matchSimulator.getScoreboard(matchId);
  expectedSeqStart = scoreboardBefore.lastSeq + 1;

  console.log(
    `[load-test] ${String(clients.length)} clients connected. Bowling ${String(BALLS_TO_BOWL)} deliveries...`,
  );

  for (let b = 0; b < BALLS_TO_BOWL; b += 1) {
    const targetSeq = expectedSeqStart + b;
    emitTimestamps.set(targetSeq, performance.now());
    const ball = await matchSimulator.bowlOne(matchId);
    if (ball.seq !== targetSeq) {
      throw new Error(
        `Unexpected seq ${String(ball.seq)} (expected ${String(targetSeq)})`,
      );
    }
    // Wait for all clients to receive this ball before bowling the next
    const deadline = Date.now() + 5000;
    while (
      latencies.length < (b + 1) * CLIENT_COUNT &&
      Date.now() < deadline
    ) {
      await new Promise((r) => setTimeout(r, 10));
    }
  }

  latencies.sort((a, b) => a - b);
  const p50 = percentile(latencies, 50);
  const p95 = percentile(latencies, 95);
  const max = latencies[latencies.length - 1] ?? 0;

  console.log(
    `[load-test] Delivered ${String(latencies.length)}/${String(CLIENT_COUNT * BALLS_TO_BOWL)} messages`,
  );
  console.log(
    `[load-test] Latency (ms): p50=${p50.toFixed(2)}ms | p95=${p95.toFixed(2)}ms | max=${max.toFixed(2)}ms`,
  );

  for (const ws of clients) {
    ws.terminate();
  }
  await wsHub.close();
  await new Promise<void>((resolve) => {
    server.close(() => {
      resolve();
    });
  });
  await prisma.match.deleteMany({ where: { id: matchId } });
  matchSimulator.clearCache(matchId);
  await prisma.$disconnect();

  if (latencies.length < CLIENT_COUNT * BALLS_TO_BOWL) {
    throw new Error(
      `Missing deliveries: got ${String(latencies.length)} of ${String(CLIENT_COUNT * BALLS_TO_BOWL)}`,
    );
  }
  if (max >= 1000) {
    throw new Error(`Max latency ${max.toFixed(2)}ms exceeded 1000ms budget`);
  }
}

main().catch((err: unknown) => {
  console.error('[load-test] Failed:', err);
  process.exit(1);
});
