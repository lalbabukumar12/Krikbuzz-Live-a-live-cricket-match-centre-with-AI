import { Router } from 'express';
import { NotFoundError, asyncHandler } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

export function createMatchesRouter(): Router {
  const router = Router();

  router.get(
    '/',
    asyncHandler(async (_req, res) => {
      const matches = await prisma.match.findMany({
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          title: true,
          format: true,
          status: true,
          teamAName: true,
          teamAShort: true,
          teamAPlayers: true,
          teamBName: true,
          teamBShort: true,
          teamBPlayers: true,
          oversPerInnings: true,
          currentCycle: true,
          currentInnings: true,
          lastSeq: true,
          isSimulatorRunning: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      res.status(200).json({ matches });
    }),
  );

  router.post(
    '/:id/simulate',
    requireAuth,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const matchId = req.params.id;
      const match = await prisma.match.findUnique({
        where: { id: matchId },
        select: { id: true },
      });

      if (!match) {
        throw new NotFoundError('Match not found');
      }

      res.status(200).json({
        status: 'ok',
        matchId: match.id,
        message: 'Simulator placeholder (implemented in Step 3)',
      });
    }),
  );

  return router;
}
