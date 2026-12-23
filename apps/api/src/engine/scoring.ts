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

export function selectNextBowler(
  bowlingPlayers: Player[],
  bowlerOvers: Record<string, number>,
  lastBowler: string | null,
): string {
  const specialists = bowlingPlayers.filter(
    (p) =>
      (p.role === 'bowler' || p.role === 'all_rounder') &&
      (bowlerOvers[p.name] ?? 0) < 4 &&
      p.name !== lastBowler,
  );

  const fallbackNonKeepers =
    specialists.length > 0
      ? specialists
      : bowlingPlayers.filter(
          (p) =>
            p.role !== 'wicket_keeper' &&
            (bowlerOvers[p.name] ?? 0) < 4 &&
            p.name !== lastBowler,
        );

  const pool =
    fallbackNonKeepers.length > 0
      ? fallbackNonKeepers
      : bowlingPlayers.filter((p) => (bowlerOvers[p.name] ?? 0) < 4);

  const candidates = pool.length > 0 ? pool : bowlingPlayers;

  let chosen = candidates[0];
  let minOvers = chosen ? (bowlerOvers[chosen.name] ?? 0) : 0;

  for (const candidate of candidates) {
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
  const bowler = selectNextBowler(bowlingPlayers, {}, null);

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

export function prepareNextDeliveryState(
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
  const isBoundaryFour = delivery.extrasType === null && runsBatter === 4;
  const isBoundarySix = delivery.extrasType === null && runsBatter === 6;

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
  const dismissedPlayer = delivery.isWicket
    ? (delivery.dismissedPlayer ?? deliveryStriker)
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

export function generateRealisticDelivery(
  rng: () => number = Math.random,
): DeliveryInput {
  const roll = rng();

  if (roll < 0.28) {
    return {
      runsBatter: 0,
      runsExtras: 0,
      extrasType: null,
      isWicket: false,
      wicketType: null,
    };
  }
  if (roll < 0.6) {
    return {
      runsBatter: 1,
      runsExtras: 0,
      extrasType: null,
      isWicket: false,
      wicketType: null,
    };
  }
  if (roll < 0.72) {
    return {
      runsBatter: 2,
      runsExtras: 0,
      extrasType: null,
      isWicket: false,
      wicketType: null,
    };
  }
  if (roll < 0.74) {
    return {
      runsBatter: 3,
      runsExtras: 0,
      extrasType: null,
      isWicket: false,
      wicketType: null,
    };
  }
  if (roll < 0.85) {
    return {
      runsBatter: 4,
      runsExtras: 0,
      extrasType: null,
      isWicket: false,
      wicketType: null,
    };
  }
  if (roll < 0.91) {
    return {
      runsBatter: 6,
      runsExtras: 0,
      extrasType: null,
      isWicket: false,
      wicketType: null,
    };
  }
  if (roll < 0.94) {
    return {
      runsBatter: 0,
      runsExtras: 1,
      extrasType: 'wide',
      isWicket: false,
      wicketType: null,
    };
  }
  if (roll < 0.955) {
    return {
      runsBatter: rng() < 0.5 ? 0 : 1,
      runsExtras: 1,
      extrasType: 'no_ball',
      isWicket: false,
      wicketType: null,
    };
  }
  if (roll < 0.97) {
    return {
      runsBatter: 0,
      runsExtras: 1,
      extrasType: rng() < 0.5 ? 'bye' : 'leg_bye',
      isWicket: false,
      wicketType: null,
    };
  }

  const wicketTypes: WicketType[] = [
    'caught',
    'bowled',
    'lbw',
    'run_out',
    'stumped',
  ];
  const wicketType =
    wicketTypes[Math.floor(rng() * wicketTypes.length)] ?? 'caught';

  return {
    runsBatter: 0,
    runsExtras: 0,
    extrasType: null,
    isWicket: true,
    wicketType,
  };
}
