import http from 'node:http';
import { createApp } from './app.js';
import { getEnv } from './config/env.js';
import { LeaderElector, RedisLeaderLockBackend } from './lib/leader.js';
import { prisma } from './lib/prisma.js';
import { ballPubSub } from './lib/pubsub.js';
import { chatRateLimiter } from './lib/rateLimit.js';
import { commentaryWorker } from './services/commentaryWorker.js';
import { matchSimulator } from './services/simulator.js';
import { attachWebSocketHub } from './ws/hub.js';

async function main(): Promise<void> {
  const env = getEnv();
  await prisma.$connect();

  const app = createApp();
  const server = http.createServer(
    { keepAliveTimeout: 65_000, headersTimeout: 66_000 },
    app,
  );
  const wsHub = attachWebSocketHub(server);

  let leaderElector: LeaderElector | null = null;
  let leaderBackend: RedisLeaderLockBackend | null = null;

  if (env.SIMULATOR_ENABLED && env.NODE_ENV !== 'test') {
    if (env.LEADER_ELECTION_ENABLED) {
      leaderBackend = new RedisLeaderLockBackend(env.REDIS_URL);
      leaderElector = new LeaderElector({
        backend: leaderBackend,
        ttlMs: env.LEADER_TTL_MS,
        onBecomeLeader: async () => {
          console.log(
            `[leader] Instance ${leaderElector?.instanceId ?? ''} became leader`,
          );
          await matchSimulator.startDemoLoop(env.SIMULATOR_INTERVAL_MS);
        },
        onLoseLeadership: async () => {
          console.log(
            `[leader] Instance ${leaderElector?.instanceId ?? ''} lost leadership`,
          );
          await matchSimulator.stopDemoLoop();
        },
      });
      leaderElector.start();
    } else {
      await matchSimulator.startDemoLoop(env.SIMULATOR_INTERVAL_MS);
    }
  }

  server.listen(env.PORT, () => {
    console.log(
      `[api] Krikbuzz Live API + WS listening on http://localhost:${String(env.PORT)} (${env.NODE_ENV})`,
    );
  });

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`[api] Received ${signal}, shutting down...`);
    const forceExitTimer = setTimeout(() => {
      console.error('[api] Shutdown timed out; forcing exit');
      process.exit(1);
    }, 10_000);
    forceExitTimer.unref();

    void Promise.resolve(leaderElector?.stop(true))
      .then(() => matchSimulator.stopDemoLoop())
      .then(() => commentaryWorker.stop())
      .then(() => wsHub.close())
      .then(() => chatRateLimiter.close())
      .then(() => leaderBackend?.close())
      .then(() => ballPubSub.close?.())
      .finally(() => {
        server.close(() => {
          void prisma.$disconnect().finally(() => {
            clearTimeout(forceExitTimer);
            process.exit(0);
          });
        });
      });
  };

  process.on('SIGINT', () => {
    shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    shutdown('SIGTERM');
  });
}

process.on('unhandledRejection', (reason) => {
  console.error('[api] Unhandled promise rejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('[api] Uncaught exception:', err);
});

main().catch((err: unknown) => {
  console.error('[api] Failed to start server:', err);
  process.exit(1);
});
