import { createPredictionSchema } from '@krikbuzz/shared';
import { Router } from 'express';
import { NotFoundError, UnauthorizedError, asyncHandler } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import { requireAuth } from '../middleware/auth.js';
import {
  createPredictionExclusive,
  getCurrentPredictionWindowFromDb,
  getLeaderboard,
  mapDbPredictionToDto,
} from '../services/predictionService.js';
import { matchSimulator } from '../services/simulator.js';

export function createPredictionsRouter(): Router {
  const router = Router();

  router.get(
    '/:id/predictions/window',
    asyncHandler(async (req, res) => {
      const matchId = req.params.id;
      if (!matchId) {
        throw new NotFoundError('Match not found');
      }
      const window = await getCurrentPredictionWindowFromDb(matchId);
      res.status(200).json({ window });
    }),
  );

  router.get(
    '/:id/predictions/me',
    requireAuth,
    asyncHandler(async (req, res) => {
      const matchId = req.params.id;
      const userId = req.user?.id;
      if (!matchId) {
        throw new NotFoundError('Match not found');
      }
      if (!userId) {
        throw new UnauthorizedError('Authentication required');
      }

      const match = await prisma.match.findUnique({
        where: { id: matchId },
        select: { id: true },
      });
      if (!match) {
        throw new NotFoundError('Match not found');
      }

      const rows = await prisma.prediction.findMany({
        where: {
          matchId: match.id,
          userId,
        },
        orderBy: [{ cycle: 'desc' }, { innings: 'desc' }, { over: 'desc' }],
        take: 40,
      });

      res.status(200).json({
        predictions: rows.map(mapDbPredictionToDto),
      });
    }),
  );

  router.post(
    '/:id/predictions',
    requireAuth,
    asyncHandler(async (req, res) => {
      const matchId = req.params.id;
      const userId = req.user?.id;
      if (!matchId) {
        throw new NotFoundError('Match not found');
      }
      if (!userId) {
        throw new UnauthorizedError('Authentication required');
      }

      const input = createPredictionSchema.parse(req.body);
      const prediction = await matchSimulator.runExclusive(matchId, () =>
        createPredictionExclusive({
          matchId,
          userId,
          innings: input.innings,
          over: input.over,
          bucket: input.bucket,
        }),
      );

      res.status(201).json({ prediction });
    }),
  );

  router.get(
    '/:id/leaderboard',
    asyncHandler(async (req, res) => {
      const matchId = req.params.id;
      if (!matchId) {
        throw new NotFoundError('Match not found');
      }

      const match = await prisma.match.findUnique({
        where: { id: matchId },
        select: { id: true },
      });
      if (!match) {
        throw new NotFoundError('Match not found');
      }

      const leaderboard = await getLeaderboard(match.id);
      res.status(200).json({ leaderboard });
    }),
  );

  return router;
}
