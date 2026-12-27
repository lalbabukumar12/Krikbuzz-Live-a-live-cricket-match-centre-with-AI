import type {
  BallWsMessage,
  ExtrasType,
  InningsSummarySnapshot,
  Player,
  ScoreboardSnapshot,
  WicketType,
} from '@krikbuzz/shared';

export interface MatchTeamsConfig {
  matchId: string;
  oversPerInnings: number;
  teamAName: string;
  teamAShort: string;
  teamAPlayers: Player[];
  teamBName: string;
  teamBShort: string;
  teamBPlayers: Player[];
}

export interface DeliveryInput {
  runsBatter: number;
  runsExtras: number;
  extrasType: ExtrasType | null;
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissedPlayer?: string | null;
  dismissedRole?: 'striker' | 'non_striker';
  commentary?: string | null;
}

export interface MatchEngineState extends MatchTeamsConfig {
  cycle: number;
  innings: 1 | 2;
  lastSeq: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  target: number | null;
  innings1Score: InningsSummarySnapshot | null;
  striker: string;
  nonStriker: string;
  nextBatterIndex: number;
  bowler: string;
  lastBowler: string | null;
  bowlerOvers: Record<string, number>;
  isInningsComplete: boolean;
  isMatchComplete: boolean;
  resultText: string | null;
}

export function formatOvers(legalBalls: number): string {
  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInCurrentOver = legalBalls % 6;
  return `${String(completedOvers)}.${String(ballsInCurrentOver)}`;
}

export function computeRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) {
    return 0;
  }
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

export function maxOversPerBowler(oversPerInnings: number): number {
  return Math.max(1, Math.ceil(oversPerInnings / 5));
}

function selectNextBowler(
  bowlingPlayers: Player[],
  bowlerOvers: Record<string, number>,
  lastBowler: string | null,
  oversPerInnings: number,
): string {
  const quota = maxOversPerBowler(oversPerInnings);
  const underQuota = bowlingPlayers.filter(
    (p) => (bowlerOvers[p.name] ?? 0) < quota,
  );

  const specialists = underQuota.filter(
    (p) =>
      (p.role === 'bowler' || p.role === 'all_rounder') &&
      p.name !== lastBowler,
  );

  const nonKeepers = underQuota.filter(
    (p) => p.role !== 'wicket_keeper' && p.name !== lastBowler,
  );

  const notLast = underQuota.filter((p) => p.name !== lastBowler);

  const pool =
    specialists.length > 0
      ? specialists
      : nonKeepers.length > 0
        ? nonKeepers
        : notLast.length > 0
          ? notLast
          : underQuota.length > 0
            ? underQuota
            : bowlingPlayers;

  let chosen = pool[0];
  let minOvers = chosen ? (bowlerOvers[chosen.name] ?? 0) : 0;

  for (const candidate of pool) {
    const oversBowled = bowlerOvers[candidate.name] ?? 0;
    if (oversBowled < minOvers) {
      chosen = candidate;
      minOvers = oversBowled;
    }
  }

  return chosen?.name ?? 'Bowler';
}

function getTeamsForInnings(
  config: MatchTeamsConfig,
  innings: 1 | 2,
): {
  battingTeam: string;
  battingTeamShort: string;
  battingPlayers: Player[];
  bowlingTeam: string;
  bowlingTeamShort: string;
  bowlingPlayers: Player[];
} {
  if (innings === 1) {
    return {
      battingTeam: config.teamAName,
      battingTeamShort: config.teamAShort,
      battingPlayers: config.teamAPlayers,
      bowlingTeam: config.teamBName,
      bowlingTeamShort: config.teamBShort,
      bowlingPlayers: config.teamBPlayers,
    };
  }
  return {
    battingTeam: config.teamBName,
    battingTeamShort: config.teamBShort,
    battingPlayers: config.teamBPlayers,
    bowlingTeam: config.teamAName,
    bowlingTeamShort: config.teamAShort,
    bowlingPlayers: config.teamAPlayers,
  };
}

export function createInitialInningsState(
  config: MatchTeamsConfig,
  options: {
    cycle: number;
    innings: 1 | 2;
    lastSeq: number;
    target: number | null;
    innings1Score: InningsSummarySnapshot | null;
  },
): MatchEngineState {
  const { battingPlayers, bowlingPlayers } = getTeamsForInnings(
    config,
    options.innings,
  );

  const striker = battingPlayers[0]?.name ?? 'Batter 1';
  const nonStriker = battingPlayers[1]?.name ?? 'Batter 2';
  const bowler = selectNextBowler(
    bowlingPlayers,
    {},
    null,
    config.oversPerInnings,
  );

  return {
    ...config,
    cycle: options.cycle,
    innings: options.innings,
    lastSeq: options.lastSeq,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    target: options.target,
    innings1Score: options.innings1Score,
    striker,
    nonStriker,
    nextBatterIndex: 2,
    bowler,
    lastBowler: null,
    bowlerOvers: {},
    isInningsComplete: false,
    isMatchComplete: false,
    resultText: null,
  };
}

function prepareNextDeliveryState(
  state: MatchEngineState,
): MatchEngineState {
  if (state.isMatchComplete) {
    return createInitialInningsState(state, {
      cycle: state.cycle + 1,
      innings: 1,
      lastSeq: state.lastSeq,
      target: null,
      innings1Score: null,
    });
  }

  if (state.isInningsComplete && state.innings === 1) {
    const { battingTeamShort } = getTeamsForInnings(state, 1);
    return createInitialInningsState(state, {
      cycle: state.cycle,
      innings: 2,
      lastSeq: state.lastSeq,
      target: state.runs + 1,
      innings1Score: {
        battingTeamShort,
        runs: state.runs,
        wickets: state.wickets,
        overs: formatOvers(state.legalBalls),
      },
    });
  }

  return state;
}

export function toScoreboardSnapshot(
  state: MatchEngineState,
): ScoreboardSnapshot {
  const {
    battingTeam,
    battingTeamShort,
    bowlingTeam,
    bowlingTeamShort,
  } = getTeamsForInnings(state, state.innings);

  const maxLegalBalls = state.oversPerInnings * 6;
  const ballsRemaining = Math.max(0, maxLegalBalls - state.legalBalls);
  const runsNeeded =
    state.innings === 2 && state.target !== null
      ? Math.max(0, state.target - state.runs)
      : null;

  const requiredRunRate =
    state.innings === 2 && runsNeeded !== null && runsNeeded > 0 && ballsRemaining > 0
      ? Number(((runsNeeded * 6) / ballsRemaining).toFixed(2))
      : state.innings === 2 && runsNeeded === 0
        ? 0
        : null;

  return {
    matchId: state.matchId,
    cycle: state.cycle,
    innings: state.innings,
    battingTeam,
    battingTeamShort,
    bowlingTeam,
    bowlingTeamShort,
    runs: state.runs,
    wickets: state.wickets,
    legalBalls: state.legalBalls,
    overs: formatOvers(state.legalBalls),
    runRate: computeRunRate(state.runs, state.legalBalls),
    target: state.target,
    runsNeeded,
    ballsRemaining,
    requiredRunRate,
    isInningsComplete: state.isInningsComplete,
    isMatchComplete: state.isMatchComplete,
    resultText: state.resultText,
    striker: state.striker,
    nonStriker: state.nonStriker,
    bowler: state.bowler,
    lastSeq: state.lastSeq,
    innings1Score: state.innings1Score,
  };
}

export function applyDelivery(
  rawState: MatchEngineState,
  delivery: DeliveryInput,
): {
  nextState: MatchEngineState;
  ball: Omit<BallWsMessage, 'id' | 'createdAt'>;
} {
  const state = prepareNextDeliveryState(rawState);
  const {
    battingTeam,
    battingTeamShort,
    battingPlayers,
    bowlingTeam,
    bowlingTeamShort,
    bowlingPlayers,
  } = getTeamsForInnings(state, state.innings);

  const seq = state.lastSeq + 1;
  const isLegal =
    delivery.extrasType !== 'wide' && delivery.extrasType !== 'no_ball';
  const over = Math.floor(state.legalBalls / 6) + 1;
  const ballInOver = Math.min(6, (state.legalBalls % 6) + 1);

  const runsBatter = delivery.runsBatter;
  const runsExtras = delivery.runsExtras;
  const totalRuns = runsBatter + runsExtras;
  const canScoreBatterBoundary =
    delivery.extrasType === null || delivery.extrasType === 'no_ball';
  const isBoundaryFour = canScoreBatterBoundary && runsBatter === 4;
  const isBoundarySix = canScoreBatterBoundary && runsBatter === 6;

  const newRuns = state.runs + totalRuns;
  const newWickets = state.wickets + (delivery.isWicket ? 1 : 0);
  const newLegalBalls = state.legalBalls + (isLegal ? 1 : 0);
  const maxLegalBalls = state.oversPerInnings * 6;

  const isAllOut = newWickets >= 10;
  const isOversDone = newLegalBalls >= maxLegalBalls;
  const isTargetChased =
    state.innings === 2 && state.target !== null && newRuns >= state.target;
  const isInningsComplete = isAllOut || isOversDone || isTargetChased;
  const isMatchComplete = state.innings === 2 && isInningsComplete;

  let resultText: string | null = null;
  if (isMatchComplete) {
    const innings1Runs = state.target !== null ? state.target - 1 : 0;
    if (newRuns > innings1Runs) {
      const wicketsLeft = 10 - newWickets;
      resultText = `${battingTeamShort} won by ${String(wicketsLeft)} wicket${wicketsLeft === 1 ? '' : 's'}`;
    } else if (newRuns < innings1Runs) {
      const margin = innings1Runs - newRuns;
      resultText = `${bowlingTeamShort} won by ${String(margin)} run${margin === 1 ? '' : 's'}`;
    } else {
      resultText = 'Match tied';
    }
  }

  let crossingRuns = 0;
  if (delivery.extrasType === 'wide') {
    crossingRuns = Math.max(0, runsExtras - 1);
  } else if (
    delivery.extrasType === 'bye' ||
    delivery.extrasType === 'leg_bye'
  ) {
    crossingRuns = runsExtras;
  } else {
    crossingRuns = runsBatter;
  }

  const deliveryStriker = state.striker;
  const deliveryNonStriker = state.nonStriker;
  const deliveryBowler = state.bowler;
  const defaultDismissed =
    delivery.dismissedRole === 'non_striker'
      ? deliveryNonStriker
      : deliveryStriker;
  const dismissedPlayer = delivery.isWicket
    ? (delivery.dismissedPlayer ?? defaultDismissed)
    : null;

  let nextStriker = deliveryStriker;
  let nextNonStriker = deliveryNonStriker;
  let nextBatterIndex = state.nextBatterIndex;

  if (crossingRuns % 2 === 1) {
    [nextStriker, nextNonStriker] = [nextNonStriker, nextStriker];
  }

  if (delivery.isWicket && !isInningsComplete) {
    const incomingBatter =
      battingPlayers[nextBatterIndex]?.name ?? `Batter ${String(nextBatterIndex + 1)}`;
    nextBatterIndex += 1;

    if (dismissedPlayer === nextNonStriker) {
      nextNonStriker = incomingBatter;
    } else {
      nextStriker = incomingBatter;
    }
  }

  const nextBowlerOvers: Record<string, number> = { ...state.bowlerOvers };
  let nextBowler = deliveryBowler;
  let nextLastBowler = state.lastBowler;

  const overCompleted = isLegal && newLegalBalls % 6 === 0;
  if (overCompleted) {
    nextBowlerOvers[deliveryBowler] = (nextBowlerOvers[deliveryBowler] ?? 0) + 1;
    nextLastBowler = deliveryBowler;

    if (!isInningsComplete) {
      nextBowler = selectNextBowler(
        bowlingPlayers,
        nextBowlerOvers,
        nextLastBowler,
        state.oversPerInnings,
      );
      [nextStriker, nextNonStriker] = [nextNonStriker, nextStriker];
    }
  }

  const nextState: MatchEngineState = {
    ...state,
    lastSeq: seq,
    runs: newRuns,
    wickets: newWickets,
    legalBalls: newLegalBalls,
    striker: nextStriker,
    nonStriker: nextNonStriker,
    nextBatterIndex,
    bowler: nextBowler,
    lastBowler: nextLastBowler,
    bowlerOvers: nextBowlerOvers,
    isInningsComplete,
    isMatchComplete,
    resultText,
  };

  const scoreboard = toScoreboardSnapshot(nextState);

  const ball: Omit<BallWsMessage, 'id' | 'createdAt'> = {
    type: 'ball',
    matchId: state.matchId,
    seq,
    cycle: state.cycle,
    innings: state.innings,
    over,
    ballInOver,
    isLegal,
    runsBatter,
    runsExtras,
    totalRuns,
    extrasType: delivery.extrasType,
    extras:
      delivery.extrasType !== null
        ? { type: delivery.extrasType, runs: runsExtras }
        : null,
    isBoundaryFour,
    isBoundarySix,
    isWicket: delivery.isWicket,
    wicketType: delivery.isWicket ? delivery.wicketType : null,
    dismissedPlayer,
    wicket: {
      isWicket: delivery.isWicket,
      wicketType: delivery.isWicket ? delivery.wicketType : null,
      dismissedPlayer,
    },
    battingTeam,
    bowlingTeam,
    striker: deliveryStriker,
    nonStriker: deliveryNonStriker,
    bowler: deliveryBowler,
    commentary: delivery.commentary ?? null,
    scoreboard,
  };

  return { nextState, ball };
}

export interface StoredBallInput {
  seq: number;
  cycle: number;
  innings: number;
  runsBatter: number;
  runsExtras: number;
  extrasType: ExtrasType | null;
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissedPlayer: string | null;
  commentary: string | null;
}

export function rebuildStateFromBalls(
  config: MatchTeamsConfig,
  lastSeq: number,
  currentCycle: number,
  ballsInCycle: StoredBallInput[],
): MatchEngineState {
  let state = createInitialInningsState(config, {
    cycle: currentCycle,
    innings: 1,
    lastSeq:
      ballsInCycle.length > 0
        ? (ballsInCycle[0]?.seq ?? 1) - 1
        : lastSeq,
    target: null,
    innings1Score: null,
  });

  for (const stored of ballsInCycle) {
    state = {
      ...state,
      lastSeq: stored.seq - 1,
    };
    const result = applyDelivery(state, {
      runsBatter: stored.runsBatter,
      runsExtras: stored.runsExtras,
      extrasType: stored.extrasType,
      isWicket: stored.isWicket,
      wicketType: stored.wicketType,
      dismissedPlayer: stored.dismissedPlayer,
      commentary: stored.commentary,
    });
    state = result.nextState;
  }

  return {
    ...state,
    lastSeq: Math.max(state.lastSeq, lastSeq),
  };
}

export interface DeliveryContext {
  oversPerInnings?: number;
  innings?: 1 | 2;
  legalBalls?: number;
  runs?: number;
  wickets?: number;
  target?: number | null;
}

export function getDeliveryContext(
  state: MatchEngineState,
): Required<DeliveryContext> {
  const prepared = prepareNextDeliveryState(state);
  return {
    oversPerInnings: prepared.oversPerInnings,
    innings: prepared.innings,
    legalBalls: prepared.legalBalls,
    runs: prepared.runs,
    wickets: prepared.wickets,
    target: prepared.target,
  };
}

type OutcomeKey =
  | 'dot'
  | 'single'
  | 'two'
  | 'three'
  | 'four'
  | 'six'
  | 'wicket'
  | 'wide'
  | 'no_ball'
  | 'bye'
  | 'leg_bye';

type OutcomeWeights = Record<OutcomeKey, number>;

const POWERPLAY_WEIGHTS: OutcomeWeights = {
  dot: 28,
  single: 33,
  two: 9,
  three: 1,
  four: 14,
  six: 6,
  wicket: 4,
  wide: 1.6,
  no_ball: 0.35,
  bye: 0.4,
  leg_bye: 0.7,
};

const MIDDLE_WEIGHTS: OutcomeWeights = {
  dot: 33,
  single: 36,
  two: 10,
  three: 1.5,
  four: 9,
  six: 4.5,
  wicket: 4,
  wide: 1.5,
  no_ball: 0.3,
  bye: 0.5,
  leg_bye: 0.8,
};

const DEATH_WEIGHTS: OutcomeWeights = {
  dot: 26,
  single: 27,
  two: 11,
  three: 1.5,
  four: 12,
  six: 12,
  wicket: 6,
  wide: 1.9,
  no_ball: 0.55,
  bye: 0.4,
  leg_bye: 0.7,
};

const ATTACK_WEIGHTS: OutcomeWeights = {
  dot: 22,
  single: 24,
  two: 11,
  three: 1.5,
  four: 15,
  six: 17,
  wicket: 7,
  wide: 2,
  no_ball: 0.6,
  bye: 0.3,
  leg_bye: 0.6,
};

const PRESERVE_WEIGHTS: OutcomeWeights = {
  dot: 36,
  single: 40,
  two: 8,
  three: 0.5,
  four: 7,
  six: 2,
  wicket: 3,
  wide: 1.2,
  no_ball: 0.2,
  bye: 0.6,
  leg_bye: 0.9,
};

function mixWeights(
  base: OutcomeWeights,
  target: OutcomeWeights,
  amount: number,
): OutcomeWeights {
  const mixed = { ...base };
  for (const key of Object.keys(base) as OutcomeKey[]) {
    mixed[key] = base[key] * (1 - amount) + target[key] * amount;
  }
  return mixed;
}

function pickWeighted<T>(
  rng: () => number,
  entries: ReadonlyArray<readonly [T, number]>,
): T {
  const total = entries.reduce(
    (sum, [, weight]) => sum + Math.max(0, weight),
    0,
  );
  let roll = rng() * total;
  for (const [value, weight] of entries) {
    roll -= Math.max(0, weight);
    if (roll < 0) {
      return value;
    }
  }
  const last = entries[entries.length - 1];
  if (!last) {
    throw new Error('pickWeighted requires at least one entry');
  }
  return last[0];
}

function selectOutcomeProfile(context: DeliveryContext): OutcomeWeights {
  const oversPerInnings = Math.max(1, context.oversPerInnings ?? 20);
  const innings = context.innings ?? 1;
  const legalBalls = Math.max(0, context.legalBalls ?? 0);
  const runs = Math.max(0, context.runs ?? 0);
  const wickets = Math.max(0, context.wickets ?? 0);
  const maxLegalBalls = oversPerInnings * 6;
  const progress = Math.min(1, legalBalls / maxLegalBalls);

  let weights =
    progress < 0.3
      ? POWERPLAY_WEIGHTS
      : progress < 0.75
        ? MIDDLE_WEIGHTS
        : DEATH_WEIGHTS;

  if (innings === 2 && typeof context.target === 'number') {
    const runsNeeded = context.target - runs;
    const ballsRemaining = maxLegalBalls - legalBalls;
    if (runsNeeded > 0 && ballsRemaining > 0) {
      const requiredRate = (runsNeeded * 6) / ballsRemaining;
      if (requiredRate >= 11) {
        weights = mixWeights(weights, ATTACK_WEIGHTS, 0.7);
      } else if (requiredRate <= 5 && wickets < 8) {
        weights = mixWeights(weights, PRESERVE_WEIGHTS, 0.7);
      }
    }
  }

  if (wickets >= 8) {
    weights = {
      ...weights,
      wicket: weights.wicket + 1.5,
      four: weights.four * 0.8,
      six: weights.six * 0.7,
    };
  }

  const lengthFactor = Math.min(1, Math.max(0.5, 20 / oversPerInnings));
  if (lengthFactor < 1) {
    const boundaryFactor = lengthFactor ** 1.3;
    weights = {
      ...weights,
      wicket: weights.wicket * lengthFactor,
      three: weights.three * boundaryFactor,
      four: weights.four * boundaryFactor,
      six: weights.six * boundaryFactor,
    };
  }

  return weights;
}

export function generateRealisticDelivery(
  rng: () => number = Math.random,
  context: DeliveryContext = {},
): DeliveryInput {
  const weights = selectOutcomeProfile(context);
  const outcome = pickWeighted<OutcomeKey>(rng, [
    ['dot', weights.dot],
    ['single', weights.single],
    ['two', weights.two],
    ['three', weights.three],
    ['four', weights.four],
    ['six', weights.six],
    ['wide', weights.wide],
    ['no_ball', weights.no_ball],
    ['bye', weights.bye],
    ['leg_bye', weights.leg_bye],
    ['wicket', weights.wicket],
  ]);

  if (outcome === 'wicket') {
    const wicketType = pickWeighted<WicketType>(rng, [
      ['caught', 48],
      ['bowled', 20],
      ['lbw', 10],
      ['run_out', 9],
      ['stumped', 7],
      ['hit_wicket', 2],
    ]);
    const dismissedRole: 'striker' | 'non_striker' =
      wicketType === 'run_out' && rng() < 0.35 ? 'non_striker' : 'striker';
    return {
      runsBatter: 0,
      runsExtras: 0,
      extrasType: null,
      isWicket: true,
      wicketType,
      dismissedRole,
    };
  }

  if (outcome === 'wide') {
    const roll = rng();
    const runsExtras = roll < 0.82 ? 1 : roll < 0.96 ? 2 : 4;
    return {
      runsBatter: 0,
      runsExtras,
      extrasType: 'wide',
      isWicket: false,
      wicketType: null,
    };
  }

  if (outcome === 'no_ball') {
    const roll = rng();
    const runsBatter = roll < 0.72 ? 0 : roll < 0.94 ? 1 : 4;
    return {
      runsBatter,
      runsExtras: 1,
      extrasType: 'no_ball',
      isWicket: false,
      wicketType: null,
    };
  }

  if (outcome === 'bye' || outcome === 'leg_bye') {
    const roll = rng();
    const runsExtras = roll < 0.8 ? 1 : roll < 0.98 ? 2 : 4;
    return {
      runsBatter: 0,
      runsExtras,
      extrasType: outcome,
      isWicket: false,
      wicketType: null,
    };
  }

  const runsBatterByOutcome: Record<
    Exclude<OutcomeKey, 'wicket' | 'wide' | 'no_ball' | 'bye' | 'leg_bye'>,
    number
  > = {
    dot: 0,
    single: 1,
    two: 2,
    three: 3,
    four: 4,
    six: 6,
  };

  return {
    runsBatter: runsBatterByOutcome[outcome],
    runsExtras: 0,
    extrasType: null,
    isWicket: false,
    wicketType: null,
  };
}
