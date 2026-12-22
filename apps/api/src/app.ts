import cors from 'cors';
import express, { type Express } from 'express';
import { getEnv } from './config/env.js';
import { errorHandler, notFoundHandler } from './lib/errors.js';
import { createAuthRouter } from './routes/auth.js';
import { healthRouter } from './routes/health.js';
import { createMatchesRouter } from './routes/matches.js';

export function createApp(): Express {
  const env = getEnv();
  const app = express();

  const allowedOrigins = env.CORS_ORIGIN.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.use(
    cors({
      origin: allowedOrigins.length === 1 ? allowedOrigins[0] : allowedOrigins,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  app.use('/api', healthRouter);
  app.use('/api/auth', createAuthRouter());
  app.use('/api/matches', createMatchesRouter());

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
