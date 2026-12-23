import { Router } from 'express';
import { z } from 'zod';
import { getEnv } from '../config/env.js';
import { NotFoundError, asyncHandler } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import { isWebPushConfigured } from '../services/pushService.js';

const subscribeSchema = z.object({
  matchId: z.string().min(1),
  subscription: z.object({
    endpoint: z.string().url(),
    keys: z.object({
      p256dh: z.string().min(1),
      auth: z.string().min(1),
    }),
  }),
});

const unsubscribeSchema = z.object({
  endpoint: z.string().url(),
});

export function createPushRouter(): Router {
  const router = Router();

  router.get('/vapid-public-key', (_req, res) => {
    const env = getEnv();
    res.status(200).json({
      enabled: isWebPushConfigured(),
      publicKey: env.VAPID_PUBLIC_KEY || null,
    });
  });

  router.post(
    '/subscribe',
    asyncHandler(async (req, res) => {
      const input = subscribeSchema.parse(req.body);
      const match = await prisma.match.findUnique({
        where: { id: input.matchId },
        select: { id: true },
      });
      if (!match) {
        throw new NotFoundError('Match not found');
      }

      const saved = await prisma.pushSubscription.upsert({
        where: { endpoint: input.subscription.endpoint },
        update: {
          matchId: match.id,
          p256dh: input.subscription.keys.p256dh,
          auth: input.subscription.keys.auth,
        },
        create: {
          matchId: match.id,
          endpoint: input.subscription.endpoint,
          p256dh: input.subscription.keys.p256dh,
          auth: input.subscription.keys.auth,
        },
        select: { id: true, matchId: true, endpoint: true },
      });

      res.status(201).json({ subscription: saved });
    }),
  );

  router.post(
    '/unsubscribe',
    asyncHandler(async (req, res) => {
      const input = unsubscribeSchema.parse(req.body);
      await prisma.pushSubscription.deleteMany({
        where: { endpoint: input.endpoint },
      });
      res.status(200).json({ status: 'ok' });
    }),
  );

  return router;
}
