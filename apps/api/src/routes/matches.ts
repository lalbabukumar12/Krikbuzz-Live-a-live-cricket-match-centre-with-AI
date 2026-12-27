import { Router } from 'express';
import { z } from 'zod';
import { NotFoundError, asyncHandler } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { mapDbBallToMessage, matchSimulator } from '../services/simulator.js';

const sinceQuerySchema = z.object({
  since: z.coerce.number().int().min(0).max(2_147_483_647).default(0),
});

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

      const matchesWithScoreboard = await Promise.all(
        matches.map(async (match) => ({
          ...match,
          scoreboard: await matchSimulator.getScoreboard(match.id),
        })),
      );

      res.status(200).json({ matches: matchesWithScoreboard });
    }),
  );

  router.get(
    '/:id/balls',
    asyncHandler(async (req, res) => {
      const matchId = req.params.id;
      const { since } = sinceQuerySchema.parse(req.query);

      const match = await prisma.match.findUnique({
        where: { id: matchId },
        select: { id: true },
      });

      if (!match) {
        throw new NotFoundError('Match not found');
      }

      const rows = await prisma.ball.findMany({
        where: {
          matchId: match.id,
          seq: { gt: since },
        },
        orderBy: { seq: 'asc' },
      });

      const balls = rows.map(mapDbBallToMessage);
      res.status(200).json({ balls });
    }),
  );

  router.get(
    '/:id/summaries',
    asyncHandler(async (req, res) => {
      const matchId = req.params.id;
      const match = await prisma.match.findUnique({
        where: { id: matchId },
        select: {
          id: true,
          currentCycle: true,
          inningsSummaries: true,
        },
      });

      if (!match) {
        throw new NotFoundError('Match not found');
      }

      const rawList = Array.isArray(match.inningsSummaries)
        ? (match.inningsSummaries as Array<{ cycle?: number }>)
        : [];
      const summaries = rawList.filter((s) => s.cycle === match.currentCycle);

      res.status(200).json({ summaries });
    }),
  );

  router.post(
    '/:id/simulate',
    requireAuth,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const matchId = req.params.id;
      if (!matchId) {
        throw new NotFoundError('Match not found');
      }

      const ball = await matchSimulator.bowlOne(matchId);
      res.status(200).json({ ball });
    }),
  );

  return router;
}
