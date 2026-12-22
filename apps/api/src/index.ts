import { createApp } from './app.js';
import { getEnv } from './config/env.js';
import { prisma } from './lib/prisma.js';

async function main(): Promise<void> {
  const env = getEnv();
  await prisma.$connect();

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    console.log(
      `[api] Krikbuzz Live API listening on http://localhost:${String(env.PORT)} (${env.NODE_ENV})`,
    );
  });

  const shutdown = (signal: string): void => {
    console.log(`[api] Received ${signal}, shutting down...`);
    server.close(() => {
      void prisma.$disconnect().finally(() => {
        process.exit(0);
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

main().catch((err: unknown) => {
  console.error('[api] Failed to start server:', err);
  process.exit(1);
});
