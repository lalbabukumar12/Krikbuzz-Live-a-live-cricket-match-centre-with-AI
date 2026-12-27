import type { HealthResponse } from '@krikbuzz/shared';
import { Router } from 'express';
import { asyncHandler } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';

export const healthRouter = Router();

healthRouter.get('/health', (_req, res) => {
  const payload: HealthResponse = { status: 'ok' };
  res.status(200).json(payload);
});

healthRouter.get(
  '/health/ready',
  asyncHandler(async (_req, res) => {
    const timeoutMs = 1500;
    const timeout = new Promise<never>((_resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('Readiness check timed out'));
      }, timeoutMs);
      timer.unref();
    });
    try {
      await Promise.race([prisma.$queryRaw`SELECT 1`, timeout]);
      res.status(200).json({ status: 'ready', checks: { database: 'ok' } });
    } catch {
      res.status(503).json({
        status: 'unavailable',
        checks: { database: 'unavailable' },
      });
    }
  }),
);
