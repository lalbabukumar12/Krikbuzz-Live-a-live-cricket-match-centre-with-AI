import type { ExtrasType, Player, WicketType } from '@krikbuzz/shared';
import { computeRunRate, formatOvers } from './scoring.js';

export interface StoredBallForStats {
  seq: number;
  cycle: number;
  innings: number;
  over: number;
  ballInOver: number;
  isLegal: boolean;
  runsBatter: number;
  runsExtras: number;
  totalRuns: number;
  extrasType: ExtrasType | null;
  isBoundaryFour: boolean;
  isBoundarySix: boolean;
  isWicket: boolean;
  wicketType: WicketType | null;
  dismissedPlayer: string | null;
  battingTeam: string;
  bowlingTeam: string;
  striker: string;
  nonStriker: string;
  bowler: string;
}

export interface BatterStats {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissal: string | null;
}

export interface BowlerStats {
  name: string;
  legalBalls: number;
  overs: string;
  runsConceded: number;
  wickets: number;
  economy: number;
  wides: number;
  noBalls: number;
}

export interface ExtrasStats {
  total: number;
  wides: number;
  noBalls: number;
  byes: number;
  legByes: number;
}

export interface PartnershipStats {
  wicketNumber: number;
  batters: [string, string];
  runs: number;
  balls: number;
}

export interface FallOfWicket {
  wicketNumber: number;
  score: number;
  overs: string;
  player: string;
  wicketType: WicketType | null;
}

export interface InningsStats {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  fours: number;
  sixes: number;
  extras: ExtrasStats;
  battingCard: BatterStats[];
  bowlingFigures: BowlerStats[];
  partnerships: PartnershipStats[];
  fallOfWickets: FallOfWicket[];
  runsByOver: Record<number, number>;
}

export interface MatchCycleStats {
  matchId: string;
  oversPerInnings: number;
  totalBalls: number;
  currentInnings: 1 | 2;
  innings1: InningsStats | null;
  innings2: InningsStats | null;
  target: number | null;
  runsNeeded: number | null;
  ballsRemaining: number;
  requiredRunRate: number | null;
  recentBalls: StoredBallForStats[];
  rosterNames: string[];
}

function buildInningsStats(
  innings: 1 | 2,
  balls: StoredBallForStats[],
): InningsStats | null {
  if (balls.length === 0) {
    return null;
  }

  const first = balls[0];
  if (!first) {
    return null;
  }

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let fours = 0;
  let sixes = 0;
  const extras: ExtrasStats = {
    total: 0,
    wides: 0,
    noBalls: 0,
    byes: 0,
    legByes: 0,
  };

  const battersMap = new Map<string, BatterStats>();
  const bowlersMap = new Map<string, BowlerStats>();
  const partnerships: PartnershipStats[] = [];
  const fallOfWickets: FallOfWicket[] = [];
  const runsByOver: Record<number, number> = {};

  let activePartnershipRuns = 0;
  let activePartnershipBalls = 0;
  let activePartnershipBatters: [string, string] = [
    first.striker,
    first.nonStriker,
  ];
  let wicketNumber = 1;

  const ensureBatter = (name: string): BatterStats => {
    let entry = battersMap.get(name);
    if (!entry) {
      entry = {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        isOut: false,
        dismissal: null,
      };
      battersMap.set(name, entry);
    }
    return entry;
  };

  const ensureBowler = (name: string): BowlerStats => {
    let entry = bowlersMap.get(name);
    if (!entry) {
      entry = {
        name,
        legalBalls: 0,
        overs: '0.0',
        runsConceded: 0,
        wickets: 0,
        economy: 0,
        wides: 0,
        noBalls: 0,
      };
      bowlersMap.set(name, entry);
    }
    return entry;
  };

  for (const ball of balls) {
    runs += ball.totalRuns;
    if (ball.isLegal) {
      legalBalls += 1;
    }
    if (ball.isBoundaryFour) {
      fours += 1;
    }
    if (ball.isBoundarySix) {
      sixes += 1;
    }

    runsByOver[ball.over] = (runsByOver[ball.over] ?? 0) + ball.totalRuns;

    extras.total += ball.runsExtras;
    if (ball.extrasType === 'wide') extras.wides += ball.runsExtras;
    if (ball.extrasType === 'no_ball') extras.noBalls += ball.runsExtras;
    if (ball.extrasType === 'bye') extras.byes += ball.runsExtras;
    if (ball.extrasType === 'leg_bye') extras.legByes += ball.runsExtras;

    const striker = ensureBatter(ball.striker);
    ensureBatter(ball.nonStriker);

    striker.runs += ball.runsBatter;
    // Cricket rule: wides are NOT balls faced by the batter
    if (ball.extrasType !== 'wide') {
      striker.balls += 1;
    }
    if (ball.isBoundaryFour) {
      striker.fours += 1;
    }
    if (ball.isBoundarySix) {
      striker.sixes += 1;
    }
    striker.strikeRate =
      striker.balls === 0
        ? 0
        : Number(((striker.runs * 100) / striker.balls).toFixed(1));

    const bowler = ensureBowler(ball.bowler);
    if (ball.isLegal) {
      bowler.legalBalls += 1;
      bowler.overs = formatOvers(bowler.legalBalls);
    }
    if (ball.extrasType === 'wide') {
      bowler.wides += 1;
    }
    if (ball.extrasType === 'no_ball') {
      bowler.noBalls += 1;
    }
    // Cricket rule: byes and leg-byes are NOT charged to the bowler
    const bowlerExtras =
      ball.extrasType === 'wide' || ball.extrasType === 'no_ball'
        ? ball.runsExtras
        : 0;
    bowler.runsConceded += ball.runsBatter + bowlerExtras;

    activePartnershipRuns += ball.totalRuns;
    if (ball.extrasType !== 'wide') {
      activePartnershipBalls += 1;
    }
    activePartnershipBatters = [ball.striker, ball.nonStriker];

    if (ball.isWicket) {
      wickets += 1;
      const outName = ball.dismissedPlayer ?? ball.striker;
      const outBatter = ensureBatter(outName);
      outBatter.isOut = true;
      outBatter.dismissal = ball.wicketType ?? 'out';

      // Cricket rule: run outs are NOT credited to the bowler
      if (ball.wicketType !== 'run_out') {
        bowler.wickets += 1;
      }

      fallOfWickets.push({
        wicketNumber,
        score: runs,
        overs: formatOvers(legalBalls),
        player: outName,
        wicketType: ball.wicketType,
      });

      partnerships.push({
        wicketNumber,
        batters: activePartnershipBatters,
        runs: activePartnershipRuns,
        balls: activePartnershipBalls,
      });

      wicketNumber += 1;
      activePartnershipRuns = 0;
      activePartnershipBalls = 0;
    }

    bowler.economy =
      bowler.legalBalls === 0
        ? 0
        : Number(((bowler.runsConceded * 6) / bowler.legalBalls).toFixed(2));
  }

  // Include active unbroken partnership if runs or balls occurred after last wicket
  if (activePartnershipRuns > 0 || activePartnershipBalls > 0) {
    partnerships.push({
      wicketNumber,
      batters: activePartnershipBatters,
      runs: activePartnershipRuns,
      balls: activePartnershipBalls,
    });
  }

  return {
    innings,
    battingTeam: first.battingTeam,
    bowlingTeam: first.bowlingTeam,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: computeRunRate(runs, legalBalls),
    fours,
    sixes,
    extras,
    battingCard: Array.from(battersMap.values()),
    bowlingFigures: Array.from(bowlersMap.values()),
    partnerships,
    fallOfWickets,
    runsByOver,
  };
}

export function computeMatchCycleStats(params: {
  matchId: string;
  oversPerInnings: number;
  teamAPlayers: Player[];
  teamBPlayers: Player[];
  ballsInCycle: StoredBallForStats[];
}): MatchCycleStats {
  const innings1Balls = params.ballsInCycle.filter((b) => b.innings === 1);
  const innings2Balls = params.ballsInCycle.filter((b) => b.innings === 2);

  const innings1 = buildInningsStats(1, innings1Balls);
  const innings2 = buildInningsStats(2, innings2Balls);
  const currentInnings: 1 | 2 = innings2 ? 2 : 1;

  const target = innings1 && innings2 ? innings1.runs + 1 : null;
  const maxLegalBalls = params.oversPerInnings * 6;
  const activeStats = currentInnings === 2 ? innings2 : innings1;
  const legalBalls = activeStats?.legalBalls ?? 0;
  const ballsRemaining = Math.max(0, maxLegalBalls - legalBalls);
  const runsNeeded =
    target !== null && innings2 ? Math.max(0, target - innings2.runs) : null;
  const requiredRunRate =
    runsNeeded !== null && runsNeeded > 0 && ballsRemaining > 0
      ? Number(((runsNeeded * 6) / ballsRemaining).toFixed(2))
      : runsNeeded === 0
        ? 0
        : null;

  const rosterNames = [
    ...params.teamAPlayers.map((p) => p.name),
    ...params.teamBPlayers.map((p) => p.name),
  ];

  return {
    matchId: params.matchId,
    oversPerInnings: params.oversPerInnings,
    totalBalls: params.ballsInCycle.length,
    currentInnings,
    innings1,
    innings2,
    target,
    runsNeeded,
    ballsRemaining,
    requiredRunRate,
    recentBalls: params.ballsInCycle.slice(-20),
    rosterNames,
  };
}

export function getTopScorers(stats: InningsStats): BatterStats[] {
  if (stats.battingCard.length === 0) {
    return [];
  }
  const maxRuns = Math.max(...stats.battingCard.map((b) => b.runs));
  return stats.battingCard.filter((b) => b.runs === maxRuns);
}

export function getTopWicketTakers(stats: InningsStats): BowlerStats[] {
  const withWickets = stats.bowlingFigures.filter((b) => b.wickets > 0);
  if (withWickets.length === 0) {
    return [];
  }
  const maxWickets = Math.max(...withWickets.map((b) => b.wickets));
  return withWickets.filter((b) => b.wickets === maxWickets);
}

export function resolvePlayerName(
  query: string,
  rosterNames: string[],
): string | null {
  const cleaned = query.trim().toLowerCase();
  if (!cleaned || cleaned.length < 2) {
    return null;
  }

  const exact = rosterNames.find((n) => n.toLowerCase() === cleaned);
  if (exact) {
    return exact;
  }

  const matches = rosterNames.filter((n) =>
    n.toLowerCase().includes(cleaned),
  );
  if (matches.length === 1) {
    return matches[0] ?? null;
  }

  return null;
}
