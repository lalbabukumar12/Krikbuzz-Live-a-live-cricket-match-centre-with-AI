import type {
  BallWsMessage,
  LeaderboardEntry,
  PredictionBucket,
  PredictionDto,
  PredictionResultWsMessage,
  PredictionWindow,
  ScoreboardSnapshot,
} from '@krikbuzz/shared';
import {
  Prisma,
  PredictionStatus,
  type Prediction,
} from '@prisma/client';
import {
  calculatePredictionPoints,
  computePredictionWindow,
  fromPrismaBucket,
  getBucketForRuns,
  toPrismaBucket,
} from '../engine/predictions.js';
import { ConflictError, NotFoundError } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import { ballPubSub, safePublishEvent } from '../lib/pubsub.js';

export function mapDbPredictionToDto(row: Prediction): PredictionDto {
  return {
    id: row.id,
    matchId: row.matchId,
    userId: row.userId,
    cycle: row.cycle,
    innings: row.innings,
    over: row.over,
    bucket: fromPrismaBucket(row.bucket),
    status: row.status,
    pointsAwarded: row.pointsAwarded,
    actualRuns: row.actualRuns,
    scoredAt: row.scoredAt ? row.scoredAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function getLeaderboard(
  matchId: string,
): Promise<LeaderboardEntry[]> {
  const scoredRows = await prisma.prediction.findMany({
    where: {
      matchId,
      status: PredictionStatus.scored,
    },
    select: {
      userId: true,
      pointsAwarded: true,
      user: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  });

  const byUser = new Map<
    string,
    { userId: string; name: string; points: number; correctCount: number }
  >();

  for (const row of scoredRows) {
    const pts = row.pointsAwarded ?? 0;
    const existing = byUser.get(row.userId);
    if (existing) {
      existing.points += pts;
      if (pts === 10) {
        existing.correctCount += 1;
      }
    } else {
      byUser.set(row.userId, {
        userId: row.user.id,
        name: row.user.name,
        points: pts,
        correctCount: pts === 10 ? 1 : 0,
      });
    }
  }

  const sorted = Array.from(byUser.values()).sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.correctCount !== a.correctCount) return b.correctCount - a.correctCount;
    const nameCmp = a.name.localeCompare(b.name);
    if (nameCmp !== 0) return nameCmp;
    return a.userId.localeCompare(b.userId);
  });

  return sorted.map((entry, idx) => ({
    rank: idx + 1,
    userId: entry.userId,
    name: entry.name,
    points: entry.points,
    correctCount: entry.correctCount,
  }));
}

export async function getCurrentPredictionWindowFromDb(
  matchId: string,
): Promise<PredictionWindow | null> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: {
      id: true,
      oversPerInnings: true,
      currentCycle: true,
      currentInnings: true,
      lastSeq: true,
    },
  });

  if (!match) {
    throw new NotFoundError('Match not found');
  }

  const latestBall = await prisma.ball.findFirst({
    where: { matchId: match.id },
    orderBy: { seq: 'desc' },
    select: {
      cycle: true,
      innings: true,
      over: true,
      scoreboard: true,
    },
  });

  if (!latestBall || !latestBall.scoreboard) {
    return {
      matchId: match.id,
      cycle: match.currentCycle,
      innings: match.currentInnings,
      over: 1,
      isOpen: true,
    };
  }

  const sb = latestBall.scoreboard as unknown as ScoreboardSnapshot;
  const activeOver = Math.floor(sb.legalBalls / 6) + 1;
  const currentOverStarted =
    !sb.isInningsComplete &&
    latestBall.cycle === sb.cycle &&
    latestBall.innings === sb.innings &&
    latestBall.over === activeOver;

  return computePredictionWindow({
    matchId: match.id,
    cycle: sb.cycle,
    innings: sb.innings,
    legalBalls: sb.legalBalls,
    oversPerInnings: match.oversPerInnings,
    isInningsComplete: sb.isInningsComplete,
    isMatchComplete: sb.isMatchComplete,
    currentOverStarted,
  });
}

export async function scoreOverIdempotent(
  tx: Prisma.TransactionClient,
  params: {
    matchId: string;
    cycle: number;
    innings: number;
    over: number;
  },
): Promise<PredictionResultWsMessage | null> {
  const pending = await tx.prediction.findMany({
    where: {
      matchId: params.matchId,
      cycle: params.cycle,
      innings: params.innings,
      over: params.over,
      status: PredictionStatus.pending,
    },
  });

  if (pending.length === 0) {
    return null;
  }

  const overBalls = await tx.ball.findMany({
    where: {
      matchId: params.matchId,
      cycle: params.cycle,
      innings: params.innings,
      over: params.over,
    },
    select: { totalRuns: true },
  });

  const actualRuns = overBalls.reduce((sum, b) => sum + b.totalRuns, 0);
  const actualBucket = getBucketForRuns(actualRuns);
  const now = new Date();

  const results: PredictionResultWsMessage['results'] = [];

  for (const pred of pending) {
    const bucket = fromPrismaBucket(pred.bucket);
    const pointsAwarded = calculatePredictionPoints(bucket, actualRuns);

    const updated = await tx.prediction.updateMany({
      where: {
        id: pred.id,
        status: PredictionStatus.pending,
      },
      data: {
        status: PredictionStatus.scored,
        pointsAwarded,
        actualRuns,
        scoredAt: now,
      },
    });

    if (updated.count > 0) {
      results.push({
        userId: pred.userId,
        bucket,
        pointsAwarded,
        status: 'scored',
      });
    }
  }

  if (results.length === 0) {
    return null;
  }

  return {
    type: 'prediction_result',
    matchId: params.matchId,
    cycle: params.cycle,
    innings: params.innings,
    over: params.over,
    actualRuns,
    actualBucket,
    results,
  };
}

export async function voidUnstartedPredictions(
  tx: Prisma.TransactionClient,
  params: {
    matchId: string;
    cycle: number;
    innings: number;
    lastStartedOver: number;
  },
): Promise<number> {
  const res = await tx.prediction.updateMany({
    where: {
      matchId: params.matchId,
      cycle: params.cycle,
      innings: params.innings,
      over: { gt: params.lastStartedOver },
      status: PredictionStatus.pending,
    },
    data: {
      status: PredictionStatus.void,
      pointsAwarded: 0,
      scoredAt: new Date(),
    },
  });
  return res.count;
}

export async function reconcilePendingPredictions(
  matchId: string,
): Promise<void> {
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: {
      id: true,
      currentCycle: true,
      currentInnings: true,
    },
  });

  if (!match) {
    return;
  }

  const pending = await prisma.prediction.findMany({
    where: {
      matchId,
      status: PredictionStatus.pending,
    },
    select: {
      cycle: true,
      innings: true,
      over: true,
    },
  });

  if (pending.length === 0) {
    return;
  }

  const distinctOvers = new Map<
    string,
    { cycle: number; innings: number; over: number }
  >();
  for (const p of pending) {
    distinctOvers.set(`${String(p.cycle)}:${String(p.innings)}:${String(p.over)}`, p);
  }

  const anyScored = await prisma.$transaction(async (tx) => {
    let scored = false;
    for (const target of distinctOvers.values()) {
      const overBalls = await tx.ball.findMany({
        where: {
          matchId,
          cycle: target.cycle,
          innings: target.innings,
          over: target.over,
        },
        select: { isLegal: true },
      });

      const legalCount = overBalls.filter((b) => b.isLegal).length;

      const lastInningsBall = await tx.ball.findFirst({
        where: {
          matchId,
          cycle: target.cycle,
          innings: target.innings,
        },
        orderBy: { seq: 'desc' },
        select: { over: true, scoreboard: true },
      });

      const sb = lastInningsBall?.scoreboard as ScoreboardSnapshot | null;
      const inningsEnded =
        target.cycle < match.currentCycle ||
        (target.cycle === match.currentCycle &&
          target.innings < match.currentInnings) ||
        Boolean(sb?.isInningsComplete);

      if (legalCount >= 6 || (inningsEnded && overBalls.length > 0)) {
        const res = await scoreOverIdempotent(tx, {
          matchId,
          ...target,
        });
        if (res) {
          scored = true;
        }
      } else if (inningsEnded && overBalls.length === 0) {
        await tx.prediction.updateMany({
          where: {
            matchId,
            cycle: target.cycle,
            innings: target.innings,
            over: target.over,
            status: PredictionStatus.pending,
          },
          data: {
            status: PredictionStatus.void,
            pointsAwarded: 0,
            scoredAt: new Date(),
          },
        });
      }
    }
    return scored;
  });

  if (anyScored) {
    const leaderboard = await getLeaderboard(matchId);
    await safePublishEvent(ballPubSub, {
      type: 'leaderboard',
      matchId,
      leaderboard,
    });
  }
}

export async function createPredictionExclusive(params: {
  matchId: string;
  userId: string;
  innings: number;
  over: number;
  bucket: PredictionBucket;
}): Promise<PredictionDto> {
  const window = await getCurrentPredictionWindowFromDb(params.matchId);

  if (
    !window ||
    window.innings !== params.innings ||
    window.over !== params.over
  ) {
    throw new ConflictError(
      'Predictions are closed or locked for this over',
    );
  }

  try {
    const created = await prisma.prediction.create({
      data: {
        matchId: params.matchId,
        userId: params.userId,
        cycle: window.cycle,
        innings: params.innings,
        over: params.over,
        bucket: toPrismaBucket(params.bucket),
        status: PredictionStatus.pending,
      },
    });

    return mapDbPredictionToDto(created);
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === 'P2002'
    ) {
      throw new ConflictError(
        'You have already submitted a prediction for this over',
      );
    }
    throw err;
  }
}

export async function publishPredictionUpdatesAfterBall(params: {
  matchId: string;
  ball: BallWsMessage;
  oversPerInnings: number;
  resultEvent: PredictionResultWsMessage | null;
}): Promise<void> {
  const sb = params.ball.scoreboard;
  const activeOver = Math.floor(sb.legalBalls / 6) + 1;
  const currentOverStarted =
    !sb.isInningsComplete &&
    params.ball.cycle === sb.cycle &&
    params.ball.innings === sb.innings &&
    params.ball.over === activeOver;

  const window = computePredictionWindow({
    matchId: params.matchId,
    cycle: sb.cycle,
    innings: sb.innings,
    legalBalls: sb.legalBalls,
    oversPerInnings: params.oversPerInnings,
    isInningsComplete: sb.isInningsComplete,
    isMatchComplete: sb.isMatchComplete,
    currentOverStarted,
  });

  await safePublishEvent(ballPubSub, {
    type: 'prediction_window',
    matchId: params.matchId,
    window,
  });

  if (params.resultEvent) {
    await safePublishEvent(ballPubSub, params.resultEvent);
    const leaderboard = await getLeaderboard(params.matchId);
    await safePublishEvent(ballPubSub, {
      type: 'leaderboard',
      matchId: params.matchId,
      leaderboard,
    });
  }
}
