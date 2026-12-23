import type { BallWsMessage } from '@krikbuzz/shared';

const MAX_COMMENTARY_LENGTH = 200;

export function generateTemplateCommentary(ball: BallWsMessage): string {
  const sb = ball.scoreboard;
  const scoreTag = `${sb.battingTeamShort} ${String(sb.runs)}/${String(sb.wickets)} (${sb.overs})`;
  const variant = ball.seq % 3;

  if (ball.isWicket) {
    const out = ball.dismissedPlayer ?? ball.striker;
    const how = ball.wicketType ? ball.wicketType.replace('_', ' ') : 'out';
    if (variant === 0) {
      return `Wicket! ${ball.bowler} dismisses ${out} (${how}) — ${scoreTag}.`;
    }
    if (variant === 1) {
      return `Breakthrough for ${ball.bowler}! ${out} is ${how}, ${scoreTag}.`;
    }
    return `Gone! ${out} falls (${how}) to ${ball.bowler}, ${scoreTag}.`;
  }

  if (ball.isBoundarySix) {
    if (variant === 0) {
      return `Maximum! ${ball.striker} launches ${ball.bowler} for 6 — ${scoreTag}.`;
    }
    if (variant === 1) {
      return `Six runs! ${ball.striker} clears the rope off ${ball.bowler}, ${scoreTag}.`;
    }
    return `Huge hit! ${ball.striker} sends ${ball.bowler} for 6, ${scoreTag}.`;
  }

  if (ball.isBoundaryFour) {
    if (variant === 0) {
      return `Four! ${ball.striker} finds the boundary off ${ball.bowler} — ${scoreTag}.`;
    }
    if (variant === 1) {
      return `Boundary! ${ball.striker} picks up 4 off ${ball.bowler}, ${scoreTag}.`;
    }
    return `Cracking 4 by ${ball.striker} against ${ball.bowler}, ${scoreTag}.`;
  }

  if (ball.extrasType === 'wide') {
    return `Wide ball from ${ball.bowler}, ${String(ball.totalRuns)} extra added (${scoreTag}).`;
  }

  if (ball.extrasType === 'no_ball') {
    return `No ball by ${ball.bowler}, ${String(ball.totalRuns)} total runs (${scoreTag}).`;
  }

  if (ball.extrasType === 'bye' || ball.extrasType === 'leg_bye') {
    const label = ball.extrasType === 'bye' ? 'bye' : 'leg bye';
    return `${ball.bowler} to ${ball.striker}, ${String(ball.totalRuns)} ${label} (${scoreTag}).`;
  }

  if (ball.totalRuns === 0) {
    if (variant === 0) {
      return `Dot ball! ${ball.bowler} keeps ${ball.striker} quiet — ${scoreTag}.`;
    }
    if (variant === 1) {
      return `No run, tight delivery from ${ball.bowler} to ${ball.striker} (${scoreTag}).`;
    }
    return `${ball.striker} defends ${ball.bowler} for 0 (${scoreTag}).`;
  }

  const runWord = ball.totalRuns === 1 ? 'run' : 'runs';
  if (variant === 0) {
    return `${ball.striker} takes ${String(ball.totalRuns)} ${runWord} off ${ball.bowler} (${scoreTag}).`;
  }
  if (variant === 1) {
    return `${String(ball.totalRuns)} ${runWord} to ${ball.striker} against ${ball.bowler}, ${scoreTag}.`;
  }
  return `Rotated well: ${ball.striker} adds ${String(ball.totalRuns)} ${runWord} off ${ball.bowler} (${scoreTag}).`;
}

function getAllowedNumbersForBall(ball: BallWsMessage): Set<string> {
  const sb = ball.scoreboard;
  const allowed = new Set<string>([
    String(ball.runsBatter),
    String(ball.runsExtras),
    String(ball.totalRuns),
    String(ball.over),
    String(ball.over - 1),
    String(ball.ballInOver),
    `${String(ball.over - 1)}.${String(ball.ballInOver)}`,
    String(sb.runs),
    String(sb.wickets),
    String(sb.legalBalls),
    sb.overs,
    String(Math.floor(sb.legalBalls / 6)),
    String(sb.legalBalls % 6),
    String(sb.innings),
  ]);

  if (sb.target !== null) allowed.add(String(sb.target));
  if (sb.runsNeeded !== null) allowed.add(String(sb.runsNeeded));
  allowed.add(String(sb.ballsRemaining));

  return allowed;
}

export function validateCommentaryLine(
  rawText: string,
  ball: BallWsMessage,
  rosterNames: Set<string> = new Set(),
): string | null {
  const text = rawText.trim();
  if (!text || text.length > MAX_COMMENTARY_LENGTH) {
    return null;
  }

  // Must be a single line
  if (/[\r\n]/.test(text)) {
    return null;
  }

  // No markdown formatting
  if (/[`*_#]|\[[^\]]+\]\([^)]+\)/.test(text)) {
    return null;
  }

  // No numbers outside the ball data
  const allowedNumbers = getAllowedNumbersForBall(ball);
  const numberMatches = text.match(/\b\d+(?:\.\d+)?\b/g) ?? [];
  for (const num of numberMatches) {
    if (!allowedNumbers.has(num)) {
      return null;
    }
  }

  // No player names outside this ball's participants
  const allowedNames = new Set<string>([
    ball.striker.toLowerCase(),
    ball.nonStriker.toLowerCase(),
    ball.bowler.toLowerCase(),
    ...(ball.dismissedPlayer ? [ball.dismissedPlayer.toLowerCase()] : []),
  ]);

  const lower = text.toLowerCase();
  for (const name of rosterNames) {
    const n = name.trim().toLowerCase();
    if (!n || allowedNames.has(n)) {
      continue;
    }
    if (lower.includes(n)) {
      return null;
    }
  }

  return text;
}

export const COMMENTARY_SYSTEM_PROMPT = `You are a live cricket ball-by-ball commentator.
Write EXACTLY ONE concise, plain-text sentence of commentary for each delivery using ONLY the structured JSON ball data provided.
STRICT RULES:
- Do NOT invent shot directions (no covers, midwicket, square leg, fine leg, etc.), field positions, bowling speeds, pitch conditions, or player history.
- Do NOT include any numbers or player names that are not present in that ball's data.
- Do NOT use markdown, emojis, or line breaks. Maximum 180 characters per line.
- Return ONLY a JSON object mapping each ball's "seq" (as string key) to its one-line commentary string.`;

export function buildBatchCommentaryPrompt(balls: BallWsMessage[]): string {
  const payload = balls.map((b) => ({
    seq: b.seq,
    over: b.over,
    ballInOver: b.ballInOver,
    isLegal: b.isLegal,
    striker: b.striker,
    nonStriker: b.nonStriker,
    bowler: b.bowler,
    runsBatter: b.runsBatter,
    runsExtras: b.runsExtras,
    extrasType: b.extrasType,
    totalRuns: b.totalRuns,
    isWicket: b.isWicket,
    wicketType: b.wicketType,
    dismissedPlayer: b.dismissedPlayer,
    scoreAfter: `${b.scoreboard.battingTeamShort} ${String(b.scoreboard.runs)}/${String(b.scoreboard.wickets)} (${b.scoreboard.overs})`,
  }));

  return JSON.stringify({ deliveries: payload });
}
