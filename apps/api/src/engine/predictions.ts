import type {
  PredictionBucket,
  PredictionWindow,
} from '@krikbuzz/shared';
import { PredictionBucket as PrismaPredictionBucket } from '@prisma/client';

const BUCKET_INDEX: Record<PredictionBucket, number> = {
  '0-5': 0,
  '6-10': 1,
  '11+': 2,
} as const;

export function toPrismaBucket(bucket: PredictionBucket): PrismaPredictionBucket {
  switch (bucket) {
    case '0-5':
      return PrismaPredictionBucket.BUCKET_0_5;
    case '6-10':
      return PrismaPredictionBucket.BUCKET_6_10;
    case '11+':
      return PrismaPredictionBucket.BUCKET_11_PLUS;
  }
}

export function fromPrismaBucket(bucket: PrismaPredictionBucket): PredictionBucket {
  switch (bucket) {
    case PrismaPredictionBucket.BUCKET_0_5:
      return '0-5';
    case PrismaPredictionBucket.BUCKET_6_10:
      return '6-10';
    case PrismaPredictionBucket.BUCKET_11_PLUS:
      return '11+';
  }
}

export function getBucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) {
    return '0-5';
  }
  if (runs <= 10) {
    return '6-10';
  }
  return '11+';
}

export function calculatePredictionPoints(
  predicted: PredictionBucket,
  actualRuns: number,
): number {
  const actualBucket = getBucketForRuns(actualRuns);
  if (predicted === actualBucket) {
    return 10;
  }
  const diff = Math.abs(BUCKET_INDEX[predicted] - BUCKET_INDEX[actualBucket]);
  return diff === 1 ? 3 : 0;
}

export interface PredictionWindowInput {
  matchId: string;
  cycle: number;
  innings: number;
  legalBalls: number;
  oversPerInnings: number;
  isInningsComplete: boolean;
  isMatchComplete: boolean;
  currentOverStarted: boolean;
}

export function computePredictionWindow(
  input: PredictionWindowInput,
): PredictionWindow | null {
  if (input.isMatchComplete) {
    return {
      matchId: input.matchId,
      cycle: input.cycle + 1,
      innings: 1,
      over: 1,
      isOpen: true,
    };
  }

  if (input.isInningsComplete && input.innings === 1) {
    return {
      matchId: input.matchId,
      cycle: input.cycle,
      innings: 2,
      over: 1,
      isOpen: true,
    };
  }

  const currentOver = Math.floor(input.legalBalls / 6) + 1;
  if (!input.currentOverStarted) {
    return {
      matchId: input.matchId,
      cycle: input.cycle,
      innings: input.innings,
      over: currentOver,
      isOpen: true,
    };
  }

  if (currentOver < input.oversPerInnings) {
    return {
      matchId: input.matchId,
      cycle: input.cycle,
      innings: input.innings,
      over: currentOver + 1,
      isOpen: true,
    };
  }

  return null;
}
