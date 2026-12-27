import {
  playerSchema,
  type InningsSummaryDto,
} from '@krikbuzz/shared';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import {
  computeMatchCycleStats,
  getTopScorers,
  getTopWicketTakers,
  type InningsStats,
} from '../engine/stats.js';
import { prisma } from '../lib/prisma.js';
import { ballPubSub, safePublishEvent, type BallPubSub } from '../lib/pubsub.js';
import { getLLMProvider, type LLMProvider } from '../llm/index.js';

export interface InningsSummaryFacts {
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
  runRate: number;
  topScorer: { name: string; runs: number; balls: number } | null;
  bestBowler: {
    name: string;
    wickets: number;
    runsConceded: number;
    overs: string;
  } | null;
  biggestOver: { over: number; runs: number } | null;
  keyPartnership: { batters: [string, string]; runs: number; balls: number } | null;
}

const summaryOutputSchema = z.object({
  summary: z.string().trim().min(10).max(280),
  highlights: z.tuple([
    z.string().trim().min(5).max(160),
    z.string().trim().min(5).max(160),
    z.string().trim().min(5).max(160),
  ]),
});

function extractInningsFacts(
  matchId: string,
  cycle: number,
  inn: InningsStats,
): InningsSummaryFacts {
  const topScorerRaw = getTopScorers(inn)[0] ?? null;
  const bestBowlerRaw = getTopWicketTakers(inn)[0] ?? null;

  let biggestOver: { over: number; runs: number } | null = null;
  for (const [overStr, overRuns] of Object.entries(inn.runsByOver)) {
    const overNum = Number(overStr);
    if (!biggestOver || overRuns > biggestOver.runs) {
      biggestOver = { over: overNum, runs: overRuns };
    }
  }

  let keyPartnership: {
    batters: [string, string];
    runs: number;
    balls: number;
  } | null = null;
  for (const p of inn.partnerships) {
    if (!keyPartnership || p.runs > keyPartnership.runs) {
      keyPartnership = {
        batters: p.batters,
        runs: p.runs,
        balls: p.balls,
      };
    }
  }

  return {
    matchId,
    cycle,
    innings: inn.innings,
    battingTeam: inn.battingTeam,
    bowlingTeam: inn.bowlingTeam,
    runs: inn.runs,
    wickets: inn.wickets,
    overs: inn.overs,
    runRate: inn.runRate,
    topScorer: topScorerRaw
      ? {
          name: topScorerRaw.name,
          runs: topScorerRaw.runs,
          balls: topScorerRaw.balls,
        }
      : null,
    bestBowler: bestBowlerRaw
      ? {
          name: bestBowlerRaw.name,
          wickets: bestBowlerRaw.wickets,
          runsConceded: bestBowlerRaw.runsConceded,
          overs: bestBowlerRaw.overs,
        }
      : null,
    biggestOver,
    keyPartnership,
  };
}

function buildTemplateInningsSummary(
  facts: InningsSummaryFacts,
): InningsSummaryDto {
  const summary = `${facts.battingTeam} posted ${String(facts.runs)}/${String(facts.wickets)} in ${facts.overs} overs (RR ${facts.runRate.toFixed(2)}) against ${facts.bowlingTeam} in innings ${String(facts.innings)}.`;

  const h1 = facts.topScorer
    ? `Top scorer: ${facts.topScorer.name} made ${String(facts.topScorer.runs)} off ${String(facts.topScorer.balls)} balls.`
    : `Team total: ${String(facts.runs)}/${String(facts.wickets)} in ${facts.overs} overs.`;

  const h2 = facts.bestBowler
    ? `Best bowling: ${facts.bestBowler.name} took ${String(facts.bestBowler.wickets)}/${String(facts.bestBowler.runsConceded)} in ${facts.bestBowler.overs} overs.`
    : `Run rate: ${facts.runRate.toFixed(2)} runs per over.`;

  const h3 = facts.biggestOver
    ? `Biggest over: Over ${String(facts.biggestOver.over)} produced ${String(facts.biggestOver.runs)} runs.`
    : facts.keyPartnership
      ? `Key stand: ${facts.keyPartnership.batters[0]} & ${facts.keyPartnership.batters[1]} added ${String(facts.keyPartnership.runs)} runs.`
      : `Innings ${String(facts.innings)} concluded at ${String(facts.runs)}/${String(facts.wickets)}.`;

  return {
    matchId: facts.matchId,
    cycle: facts.cycle,
    innings: facts.innings,
    battingTeam: facts.battingTeam,
    bowlingTeam: facts.bowlingTeam,
    summary,
    highlights: [h1, h2, h3],
    createdAt: new Date().toISOString(),
  };
}

export function validateSummaryOutput(
  rawJson: string,
  facts: InningsSummaryFacts,
  rosterNames: string[],
): { summary: string; highlights: [string, string, string] } | null {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawJson);
  } catch {
    return null;
  }

  const parsed = summaryOutputSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return null;
  }

  const combined = `${parsed.data.summary} ${parsed.data.highlights.join(' ')}`;
  if (/[\r\n]/.test(parsed.data.summary)) {
    return null;
  }

  const allowedNumbers = new Set<string>([
    String(facts.innings),
    String(facts.runs),
    String(facts.wickets),
    facts.overs,
    String(facts.runRate),
    facts.runRate.toFixed(2),
    ...facts.overs.split('.'),
  ]);
  if (facts.topScorer) {
    allowedNumbers.add(String(facts.topScorer.runs));
    allowedNumbers.add(String(facts.topScorer.balls));
  }
  if (facts.bestBowler) {
    allowedNumbers.add(String(facts.bestBowler.wickets));
    allowedNumbers.add(String(facts.bestBowler.runsConceded));
    allowedNumbers.add(facts.bestBowler.overs);
    for (const part of facts.bestBowler.overs.split('.')) {
      allowedNumbers.add(part);
    }
  }
  if (facts.biggestOver) {
    allowedNumbers.add(String(facts.biggestOver.over));
    allowedNumbers.add(String(facts.biggestOver.runs));
  }
  if (facts.keyPartnership) {
    allowedNumbers.add(String(facts.keyPartnership.runs));
    allowedNumbers.add(String(facts.keyPartnership.balls));
  }

  const numMatches = combined.match(/\b\d+(?:\.\d+)?\b/g) ?? [];
  for (const num of numMatches) {
    if (!allowedNumbers.has(num)) {
      return null;
    }
  }

  const allowedNames = new Set<string>();
  if (facts.topScorer) allowedNames.add(facts.topScorer.name.toLowerCase());
  if (facts.bestBowler) allowedNames.add(facts.bestBowler.name.toLowerCase());
  if (facts.keyPartnership) {
    allowedNames.add(facts.keyPartnership.batters[0].toLowerCase());
    allowedNames.add(facts.keyPartnership.batters[1].toLowerCase());
  }

  const lower = combined.toLowerCase();
  for (const name of rosterNames) {
    const n = name.trim().toLowerCase();
    if (!n || allowedNames.has(n)) {
      continue;
    }
    if (lower.includes(n)) {
      return null;
    }
  }

  return parsed.data;
}

const SUMMARY_SYSTEM_PROMPT = `You are a cricket match summarizer.
Given ONLY the structured JSON innings facts, write:
1. "summary": one concise sentence summarizing the innings.
2. "highlights": an array of EXACTLY 3 concise plain-text highlight strings.
STRICT RULES:
- Use ONLY numbers and player names present in the provided JSON facts.
- Do NOT invent any other numbers, player names, or external facts.
- Return ONLY strict JSON: {"summary": "...", "highlights": ["...", "...", "..."]}`;

export async function generateInningsSummaryIfNeeded(params: {
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  pubSub?: BallPubSub;
  providerOverride?: LLMProvider | null;
}): Promise<InningsSummaryDto | null> {
  const match = await prisma.match.findUnique({
    where: { id: params.matchId },
    select: {
      id: true,
      oversPerInnings: true,
      teamAPlayers: true,
      teamBPlayers: true,
      inningsSummaries: true,
    },
  });

  if (!match) {
    return null;
  }

  const existingList = Array.isArray(match.inningsSummaries)
    ? (match.inningsSummaries as unknown as InningsSummaryDto[])
    : [];

  const alreadyExists = existingList.find(
    (s) => s.cycle === params.cycle && s.innings === params.innings,
  );
  if (alreadyExists) {
    return alreadyExists;
  }

  const balls = await prisma.ball.findMany({
    where: {
      matchId: params.matchId,
      cycle: params.cycle,
      innings: params.innings,
    },
    orderBy: { seq: 'asc' },
    select: {
      seq: true,
      cycle: true,
      innings: true,
      over: true,
      ballInOver: true,
      isLegal: true,
      runsBatter: true,
      runsExtras: true,
      totalRuns: true,
      extrasType: true,
      isBoundaryFour: true,
      isBoundarySix: true,
      isWicket: true,
      wicketType: true,
      dismissedPlayer: true,
      battingTeam: true,
      bowlingTeam: true,
      striker: true,
      nonStriker: true,
      bowler: true,
    },
  });

  if (balls.length === 0) {
    return null;
  }

  const teamAPlayers = playerSchema.array().parse(match.teamAPlayers);
  const teamBPlayers = playerSchema.array().parse(match.teamBPlayers);

  const cycleStats = computeMatchCycleStats({
    matchId: params.matchId,
    oversPerInnings: match.oversPerInnings,
    teamAPlayers,
    teamBPlayers,
    ballsInCycle: balls,
  });

  const innStats =
    params.innings === 1 ? cycleStats.innings1 : cycleStats.innings2;
  if (!innStats) {
    return null;
  }

  const facts = extractInningsFacts(params.matchId, params.cycle, innStats);
  const fallback = buildTemplateInningsSummary(facts);

  let finalSummary = fallback;
  const provider =
    params.providerOverride !== undefined
      ? params.providerOverride
      : getLLMProvider();

  if (provider) {
    try {
      const raw = await provider.generateText({
        systemInstruction: SUMMARY_SYSTEM_PROMPT,
        userContent: JSON.stringify(facts),
        jsonMode: true,
        timeoutMs: 3000,
        temperature: 0.2,
        maxOutputTokens: 320,
      });
      const validated = validateSummaryOutput(
        raw,
        facts,
        cycleStats.rosterNames,
      );
      if (validated) {
        finalSummary = {
          ...fallback,
          summary: validated.summary,
          highlights: validated.highlights,
        };
      }
    } catch {
      // Keep template fallback
    }
  }

  const nextList = [
    ...existingList.filter((s) => s.cycle === params.cycle),
    finalSummary,
  ];

  await prisma.match.update({
    where: { id: params.matchId },
    data: {
      inningsSummaries: nextList as unknown as Prisma.InputJsonValue,
    },
  });

  const pubSub = params.pubSub ?? ballPubSub;
  await safePublishEvent(pubSub, {
    type: 'innings_summary',
    matchId: params.matchId,
    summary: finalSummary,
  });

  return finalSummary;
}
