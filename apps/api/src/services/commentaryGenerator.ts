import type { BallWsMessage, WicketType } from '@krikbuzz/shared';

export const MAX_COMMENTARY_LENGTH = 200;
const MAX_PROMPT_COMMENTARY_LENGTH = 180;
const MAX_RECENT_LINES_IN_PROMPT = 6;

function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function pickVariant(
  key: string,
  variants: readonly string[],
  variantOffset: number,
): string {
  const hash = hashString(key);
  const mixed = ((hash ^ (hash >>> 16)) >>> 0) + variantOffset;
  const index = mixed % variants.length;
  return variants[index] ?? variants[0] ?? '';
}

function pluralize(word: string, count: number): string {
  return count === 1 ? word : `${word}s`;
}

export interface TemplateCommentaryOptions {
  variantOffset?: number;
}

export function generateTemplateCommentary(
  ball: BallWsMessage,
  options: TemplateCommentaryOptions = {},
): string {
  const sb = ball.scoreboard;
  const scoreTag = `${sb.battingTeamShort} ${String(sb.runs)}/${String(sb.wickets)} (${sb.overs})`;
  const variantOffset = options.variantOffset ?? 0;
  const key = `${String(ball.seq)}:${ball.id}:${String(ball.totalRuns)}:${ball.extrasType ?? ''}:${ball.wicketType ?? ''}`;
  const pick = (tag: string, variants: readonly string[]): string =>
    pickVariant(`${key}:${tag}`, variants, variantOffset);

  let line: string;

  if (ball.isWicket) {
    const out = ball.dismissedPlayer ?? ball.striker;
    const base = `Wicket! ${ball.bowler} gets ${out} — ${scoreTag}.`;

    switch (ball.wicketType) {
      case 'run_out':
        line = pick('run_out', [
          `Run out! ${out} is run out by the fielding side — ${scoreTag}.`,
          `Run out! ${out} has to go — ${scoreTag}.`,
          `Run out! ${out} is caught short of the crease — ${scoreTag}.`,
        ]);
        break;
      case 'bowled':
        line = pick('bowled', [
          `Bowled! ${ball.bowler} knocks over ${out} — ${scoreTag}.`,
          `Clean bowled! ${out} loses the stumps to ${ball.bowler} — ${scoreTag}.`,
          `Bowled! ${out} is beaten all ends up by ${ball.bowler} — ${scoreTag}.`,
        ]);
        break;
      case 'lbw':
        line = pick('lbw', [
          `LBW! ${ball.bowler} traps ${out} in front — ${scoreTag}.`,
          `Up goes the finger! ${out} is lbw to ${ball.bowler} — ${scoreTag}.`,
          `Plumb! ${out} is given lbw off ${ball.bowler} — ${scoreTag}.`,
        ]);
        break;
      case 'caught':
        line = pick('caught', [
          `Caught! ${ball.bowler} gets ${out} — ${scoreTag}.`,
          `Taken! ${out} is caught off ${ball.bowler} — ${scoreTag}.`,
          `Caught! ${out} has to go, ${ball.bowler} with the breakthrough — ${scoreTag}.`,
        ]);
        break;
      case 'stumped':
        line = pick('stumped', [
          `Stumped! ${ball.bowler} gets ${out} — ${scoreTag}.`,
          `Stumped! ${out} is out of the crease and the bails are off — ${scoreTag}.`,
          `Stumped! ${ball.bowler} strikes with the batter down the track — ${scoreTag}.`,
        ]);
        break;
      case 'hit_wicket':
        line = pick('hit_wicket', [
          `Hit wicket! ${out} is out off ${ball.bowler} — ${scoreTag}.`,
          `Hit wicket! ${out} clips the stumps off ${ball.bowler} — ${scoreTag}.`,
          `Hit wicket! ${ball.bowler} gets ${out} in unusual fashion — ${scoreTag}.`,
        ]);
        break;
      default:
        line = base;
        break;
    }
  } else if (ball.isBoundarySix) {
    line = pick('six', [
      `Maximum! ${ball.striker} launches ${ball.bowler} for six — ${scoreTag}.`,
      `Six! ${ball.striker} clears the rope off ${ball.bowler} — ${scoreTag}.`,
      `Huge hit! ${ball.striker} smashes ${ball.bowler} for six — ${scoreTag}.`,
      `Six runs! ${ball.striker} sends ${ball.bowler} over the boundary — ${scoreTag}.`,
      `Dispatched! ${ball.striker} sends ${ball.bowler} for six — ${scoreTag}.`,
      `Clean strike! ${ball.striker} hits ${ball.bowler} for a maximum — ${scoreTag}.`,
      `${ball.striker} goes big and clears the boundary off ${ball.bowler} — ${scoreTag}.`,
    ]);
  } else if (ball.isBoundaryFour) {
    line = pick('four', [
      `Four! ${ball.striker} finds the boundary off ${ball.bowler} — ${scoreTag}.`,
      `Cracking four! ${ball.striker} puts ${ball.bowler} away — ${scoreTag}.`,
      `Boundary! ${ball.striker} picks up four off ${ball.bowler} — ${scoreTag}.`,
      `Four runs! ${ball.striker} gets the better of ${ball.bowler} — ${scoreTag}.`,
      `Away for four! ${ball.striker} beats ${ball.bowler} — ${scoreTag}.`,
      `Four! ${ball.striker} connects cleanly off ${ball.bowler} — ${scoreTag}.`,
    ]);
  } else if (ball.extrasType === 'wide') {
    line = pick('wide', [
      `Wide! ${ball.bowler} strays and concedes ${String(ball.totalRuns)} — ${scoreTag}.`,
      `Wide called! ${String(ball.totalRuns)} ${pluralize('run', ball.totalRuns)} added off ${ball.bowler} — ${scoreTag}.`,
      `That is wide! ${ball.bowler} gives away ${String(ball.totalRuns)} — ${scoreTag}.`,
    ]);
  } else if (ball.extrasType === 'no_ball') {
    if (ball.runsBatter > 0) {
      line = pick('no_ball_bat', [
        `No ball! ${ball.bowler} oversteps and ${ball.striker} takes ${String(ball.runsBatter)} off the bat — ${scoreTag}.`,
        `No ball called on ${ball.bowler}, and ${ball.striker} adds ${String(ball.runsBatter)} — ${scoreTag}.`,
      ]);
    } else {
      line = pick('no_ball', [
        `No ball! ${ball.bowler} oversteps — ${scoreTag}.`,
        `No ball called on ${ball.bowler}, ${String(ball.totalRuns)} ${pluralize('run', ball.totalRuns)} added — ${scoreTag}.`,
      ]);
    }
  } else if (ball.extrasType === 'bye') {
    line = pick('bye', [
      `Byes! ${String(ball.totalRuns)} ${pluralize('run', ball.totalRuns)} off ${ball.bowler} — ${scoreTag}.`,
      `That is ${String(ball.totalRuns)} ${pluralize('bye', ball.totalRuns)} off ${ball.bowler} — ${scoreTag}.`,
    ]);
  } else if (ball.extrasType === 'leg_bye') {
    line = pick('leg_bye', [
      `Off the pads, leg ${pluralize('bye', ball.totalRuns)}! ${String(ball.totalRuns)} added to the total — ${scoreTag}.`,
      `Leg ${pluralize('bye', ball.totalRuns)}! ${String(ball.totalRuns)} ${pluralize('run', ball.totalRuns)} off ${ball.bowler} — ${scoreTag}.`,
    ]);
  } else if (ball.totalRuns === 0) {
    line = pick('dot', [
      `Dot ball! ${ball.bowler} keeps ${ball.striker} quiet — ${scoreTag}.`,
      `No run. ${ball.striker} cannot get ${ball.bowler} away — ${scoreTag}.`,
      `${ball.striker} defends ${ball.bowler} — ${scoreTag}.`,
      `${ball.bowler} to ${ball.striker}, no run — ${scoreTag}.`,
      `Pressure building: a dot ball for ${ball.bowler} against ${ball.striker} — ${scoreTag}.`,
      `${ball.striker} plays out a dot ball from ${ball.bowler} — ${scoreTag}.`,
      `Scoreless delivery from ${ball.bowler} to ${ball.striker} — ${scoreTag}.`,
      `Tight from ${ball.bowler}, no run for ${ball.striker} — ${scoreTag}.`,
    ]);
  } else if (ball.totalRuns === 1) {
    line = pick('single', [
      `Quick single! ${ball.striker} takes 1 off ${ball.bowler} — ${scoreTag}.`,
      `${ball.striker} adds 1 off ${ball.bowler} — ${scoreTag}.`,
      `1 run to ${ball.striker} from ${ball.bowler} — ${scoreTag}.`,
      `${ball.striker} rotates the strike with 1 off ${ball.bowler} — ${scoreTag}.`,
    ]);
  } else {
    const runs = String(ball.totalRuns);
    const runWord = pluralize('run', ball.totalRuns);
    line = pick('runs', [
      `${ball.striker} adds ${runs} ${runWord} off ${ball.bowler} — ${scoreTag}.`,
      `${runs} ${runWord} to ${ball.striker} from ${ball.bowler} — ${scoreTag}.`,
      `${ball.striker} picks up ${runs} off ${ball.bowler} — ${scoreTag}.`,
      `${ball.striker} works ${runs} ${runWord} off ${ball.bowler} — ${scoreTag}.`,
      `${ball.bowler} concedes ${runs} to ${ball.striker} — ${scoreTag}.`,
    ]);
  }

  let suffix = '';
  if (sb.resultText) {
    suffix = ` ${sb.resultText.replace(/\.$/, '')}.`;
  } else if (sb.isInningsComplete && sb.innings === 1) {
    suffix = ' Innings break.';
  }

  const full = `${line}${suffix}`;
  if (full.length <= MAX_COMMENTARY_LENGTH) {
    return full;
  }
  return line.slice(0, MAX_COMMENTARY_LENGTH);
}

function addNumberVariants(allowed: Set<string>, value: number): void {
  allowed.add(String(value));
  if (Number.isInteger(value)) {
    return;
  }
  allowed.add(value.toFixed(1));
  allowed.add(value.toFixed(2));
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
  if (sb.requiredRunRate !== null) addNumberVariants(allowed, sb.requiredRunRate);
  allowed.add(String(sb.ballsRemaining));

  if (sb.resultText) {
    for (const num of sb.resultText.match(/\d+/g) ?? []) {
      allowed.add(num);
    }
  }

  return allowed;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsWholePhrase(haystack: string, needle: string): boolean {
  if (!needle) return false;
  return new RegExp(
    `(^|[^a-z0-9])${escapeRegExp(needle)}($|[^a-z0-9])`,
    'i',
  ).test(haystack);
}

function maskPhrases(text: string, phrases: readonly string[]): string {
  let masked = text;
  const sorted = [...phrases].sort((a, b) => b.length - a.length);
  for (const phrase of sorted) {
    if (!phrase) continue;
    const regex = new RegExp(
      `(^|[^a-z0-9])${escapeRegExp(phrase)}($|[^a-z0-9])`,
      'gi',
    );
    masked = masked.replace(regex, (_match, before: string, after: string) => {
      return `${before} ${after}`;
    });
  }
  return masked;
}

export function normalizeCommentaryKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const EMOJI_RE = /\p{Extended_Pictographic}/u;
const MARKDOWN_RE = /[`*_#]|\[[^\]]+\]\([^)]+\)/;
const HTML_RE = /<[^>]+>/;

const WICKET_TYPE_CLAIMS: ReadonlyArray<readonly [WicketType, RegExp]> = [
  ['bowled', /\bbowled\b/i],
  ['caught', /\bcaught\b(?!\s+short)/i],
  ['lbw', /\blbw\b|\bleg before wicket\b/i],
  ['run_out', /\brun[- ]out\b/i],
  ['stumped', /\bstumped\b/i],
  ['hit_wicket', /\bhit wicket\b/i],
];

function getParticipantNames(ball: BallWsMessage): string[] {
  const names = [
    ball.striker,
    ball.nonStriker,
    ball.bowler,
    ball.dismissedPlayer ?? '',
  ]
    .map((n) => n.trim().toLowerCase())
    .filter((n) => n.length > 0);
  return [...new Set(names)];
}

export function validateCommentaryLine(
  rawText: string,
  ball: BallWsMessage,
  rosterNames: Set<string> = new Set(),
): string | null {
  if (typeof rawText !== 'string' || /[\r\n]/.test(rawText)) {
    return null;
  }

  const text = rawText
    .trim()
    .replace(/^["'\u201c\u201d\u2018\u2019]+|["'\u201c\u201d\u2018\u2019]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (
    text.length < 8 ||
    text.length > MAX_COMMENTARY_LENGTH ||
    !/[A-Za-z]/.test(text)
  ) {
    return null;
  }

  if (EMOJI_RE.test(text) || MARKDOWN_RE.test(text) || HTML_RE.test(text)) {
    return null;
  }

  if (/^(as an ai|here is|here's|sure[,!])/i.test(text)) {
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
  const participantNames = getParticipantNames(ball);
  const participantSet = new Set(participantNames);
  const maskedText = maskPhrases(text, participantNames);
  for (const name of rosterNames) {
    const n = name.trim().toLowerCase();
    if (!n || participantSet.has(n)) {
      continue;
    }
    // A roster short name that is part of a participant's full name is not foreign.
    if (participantNames.some((participant) => participant.includes(n))) {
      continue;
    }
    if (containsWholePhrase(maskedText, n)) {
      return null;
    }
  }

  const semanticText = ball.scoreboard.resultText
    ? maskPhrases(text, [ball.scoreboard.resultText])
        .replace(/\bwon by \d+ wickets?\b/gi, ' ')
        .replace(/\bwon by \d+ runs?\b/gi, ' ')
    : text.replace(/\bwon by \d+ wickets?\b/gi, ' ');

  // Boundary claims must match the ball data
  const saysFour = /\bfour\b/i.test(semanticText);
  const saysSix = /\b(six|maximum)\b/i.test(semanticText);
  const saysBoundary = /\bboundary\b/i.test(semanticText);
  if (saysFour && !ball.isBoundaryFour) {
    return null;
  }
  if (saysSix && !ball.isBoundarySix) {
    return null;
  }
  if (saysBoundary && !ball.isBoundaryFour && !ball.isBoundarySix) {
    return null;
  }

  // Run outcome claims must match the ball data
  if (ball.totalRuns > 0 && /\b(no run|dot ball)\b/i.test(semanticText)) {
    return null;
  }
  if (ball.totalRuns !== 1 && /\bsingle\b/i.test(semanticText)) {
    return null;
  }

  // Dismissal claims must match the ball data. "plays out a dot ball" is not a wicket claim.
  if (!ball.isWicket) {
    const dismissalClaim =
      /\b(wicket|wickets|gone|dismissed|dismissal|stumped|lbw|caught|run[- ]out)\b/i.test(
        semanticText,
      ) ||
      /\b(?:is|are|was|were|been|got|gets|goes|went|given|ruled)\s+out\b/i.test(
        semanticText,
      ) ||
      /\bout\s+(?:for|caught|lbw|bowled|stumped|hit wicket)\b/i.test(
        semanticText,
      ) ||
      /(?:^|[!?]\s*)out\b/i.test(semanticText) ||
      /\bout\s*[!,]/i.test(semanticText);
    if (dismissalClaim) {
      return null;
    }
    if (/\bbowled\s+(?:him|her|them|the batter|out)\b/i.test(semanticText)) {
      return null;
    }
  } else if (ball.wicketType !== null) {
    for (const [type, regex] of WICKET_TYPE_CLAIMS) {
      if (type !== ball.wicketType && regex.test(semanticText)) {
        return null;
      }
    }
    if (ball.wicketType === 'run_out') {
      const bowlerName = ball.bowler.trim().toLowerCase();
      const bowlerTokens = new Set(
        [bowlerName, ...bowlerName.split(/\s+/).filter((part) => part.length >= 2)].filter(
          (token) => token.length > 0,
        ),
      );
      const creditsBowler = [...bowlerTokens].some((token) =>
        containsWholePhrase(semanticText, token),
      );
      if (
        creditsBowler &&
        /\b(dismisses|dismissed|takes the wicket|gets the wicket|strikes|struck|bowls|bowled|traps|picks up the wicket)\b/i.test(
          semanticText,
        )
      ) {
        return null;
      }
    }
  }

  // Extras claims must match the ball data
  if (/\bno[- ]ball\b/i.test(semanticText) && ball.extrasType !== 'no_ball') {
    return null;
  }
  if (/\bleg[- ]bye(s)?\b/i.test(semanticText) && ball.extrasType !== 'leg_bye') {
    return null;
  }
  if (
    /\bbye(s)?\b/i.test(semanticText) &&
    !/\bleg[- ]bye/i.test(semanticText) &&
    ball.extrasType !== 'bye'
  ) {
    return null;
  }
  if (/\bwide\b/i.test(semanticText) && ball.extrasType !== 'wide') {
    return null;
  }

  return text;
}

export const COMMENTARY_SYSTEM_PROMPT = `You are the lead text commentator for a live cricket feed. You write the one-line ball-by-ball updates that fans read as each delivery arrives.

INPUT
A JSON object with:
- "deliveries": an array of delivery records. Each has everything that is true about that ball: players, runs, extras, wicket, scoreAfter, chase equation, over/innings state and resultText.
- "recentLines" (optional): lines already published. Do not reuse their wording or structure.

OUTPUT
Return ONLY strict JSON mapping each delivery's "seq" (string key) to its single commentary line, e.g. {"42":"..."}. Every requested seq exactly once. No markdown, no code fences, no extra text.

FACTUAL RULES (a wrong fact makes the line unusable)
- Use only the striker, nonStriker, bowler and dismissedPlayer named in THAT delivery. You may use full names or surnames. Never name any other player, fielder, umpire or pundit.
- Use only numbers present in THAT delivery object (runs, extras, scoreAfter, chase values, over/ball numbers, resultText). Never invent bowling speeds, distances, angles, statistics, milestones, weather, pitch reports, field positions, crowd details or player history.
- Do not invent line, length, shot direction, field placement, or how the ball moved. No "outside off", "through covers", "back of a length", "yorker" etc.
- Wickets: if isWicket is false, never write wicket/out/gone/dismissed/bowled/lbw/caught/stumped. If isWicket is true:
  * wicketType "run_out": the batter is run out; do NOT credit the bowler.
  * "bowled", "lbw", "caught", "stumped", "hit_wicket": the bowler is credited; do not name a fielder or keeper.
  * Match the wicketType wording exactly (do not say caught for a bowled dismissal, etc.).
- Boundaries: say "four"/"boundary four" only when isBoundaryFour is true; say "six"/"maximum" only when isBoundarySix is true. Four leg byes or a boundary that includes extras is not a boundary four.
- Extras: "wide" adds runsExtras, is not a legal ball and does not count as a ball faced. "no_ball" adds runsExtras (plus runsBatter off the bat, credited to the striker). "bye"/"leg_bye" are runsExtras, not off the bat, and the striker gets no credit for them.
- Chase: if "chase" is present you may reference target/runsNeeded/ballsRemaining/requiredRunRate using those exact numbers. Do not predict a winner or declare a result unless resultText is provided.

STYLE
- Sound like a real human text commentator: present tense, crisp, lively, varied rhythm. Short punchy exclamations for wickets, boundaries and extras; fuller, calmer sentences for dots and singles.
- Vary openings and sentence shapes from ball to ball and within a batch. Never start consecutive lines with the same word or reuse a stock phrase. Avoid the lines in "recentLines".
- Include the score (scoreAfter) only when it adds value: wickets, boundaries, end of over, or the chase equation. Do not tag the full score onto every line.
- Qualities of the delivery may be described only if already implied by the facts (e.g. "straight", "full" are NOT in the data; avoid them). Keep the cricket brain honest: describe outcome and match situation, not imagined technique.
- Plain ASCII punctuation, no semicolons chains, at most one exclamation mark per line, no hashtags or emojis.
- Maximum ${String(MAX_PROMPT_COMMENTARY_LENGTH)} characters per line.

TONE REFERENCE (do not copy verbatim; rotate between this register and your own variations)
- "Wicket! A huge breakthrough as the batter has to go."
- "Four! Put away with authority, and the score moves along."
- "No run. A quiet delivery, and the bowler stays on top."
- "Single taken, and the striker keeps things ticking."
- "Six! Launched clean over the boundary."`;

export interface CommentaryPromptOptions {
  recentLines?: string[];
}

export function buildBatchCommentaryPrompt(
  balls: BallWsMessage[],
  options: CommentaryPromptOptions = {},
): string {
  const recentLines = (options.recentLines ?? [])
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .slice(-MAX_RECENT_LINES_IN_PROMPT);

  const payload = balls.map((b) => {
    const sb = b.scoreboard;
    const chase =
      sb.innings === 2 && sb.target !== null
        ? {
            target: sb.target,
            runsNeeded: sb.runsNeeded,
            ballsRemaining: sb.ballsRemaining,
            requiredRunRate: sb.requiredRunRate,
          }
        : null;

    return {
      seq: b.seq,
      innings: b.innings,
      over: b.over,
      ballInOver: b.ballInOver,
      isLegal: b.isLegal,
      battingTeam: sb.battingTeamShort,
      bowlingTeam: sb.bowlingTeamShort,
      striker: b.striker,
      nonStriker: b.nonStriker,
      bowler: b.bowler,
      runsBatter: b.runsBatter,
      runsExtras: b.runsExtras,
      extrasType: b.extrasType,
      totalRuns: b.totalRuns,
      isBoundaryFour: b.isBoundaryFour,
      isBoundarySix: b.isBoundarySix,
      isWicket: b.isWicket,
      wicketType: b.wicketType,
      dismissedPlayer: b.dismissedPlayer,
      scoreAfter: `${sb.battingTeamShort} ${String(sb.runs)}/${String(sb.wickets)} (${sb.overs})`,
      overComplete: b.isLegal && sb.legalBalls > 0 && sb.legalBalls % 6 === 0,
      chase,
      inningsComplete: sb.isInningsComplete,
      resultText: sb.resultText,
    };
  });

  return JSON.stringify({ recentLines, deliveries: payload });
}

function extractStringValue(value: unknown): string | null {
  if (typeof value === 'string') {
    return value;
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    for (const field of ['text', 'commentary', 'line', 'comment']) {
      const candidate = record[field];
      if (typeof candidate === 'string') {
        return candidate;
      }
    }
  }
  return null;
}

export function parseCommentaryResponse(
  raw: string,
): Record<string, string> | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  let body = trimmed;
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(body);
  if (fenced?.[1]) {
    body = fenced[1].trim();
  }

  if (!body.startsWith('{') && !body.startsWith('[')) {
    const objStart = body.indexOf('{');
    const arrStart = body.indexOf('[');
    const candidates = [objStart, arrStart].filter((index) => index >= 0);
    if (candidates.length === 0) {
      return null;
    }
    const start = Math.min(...candidates);
    const end = Math.max(body.lastIndexOf('}'), body.lastIndexOf(']'));
    if (end <= start) {
      return null;
    }
    body = body.slice(start, end + 1);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }

  const result: Record<string, string> = {};

  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const record = item as Record<string, unknown>;
      const seqValue = record.seq ?? record.id;
      const textValue = extractStringValue(record);
      if (
        (typeof seqValue === 'string' || typeof seqValue === 'number') &&
        textValue !== null
      ) {
        result[String(seqValue)] = textValue;
      }
    }
    return Object.keys(result).length > 0 ? result : null;
  }

  if (!parsed || typeof parsed !== 'object') {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  const source =
    record.commentary && typeof record.commentary === 'object' && !Array.isArray(record.commentary)
      ? (record.commentary as Record<string, unknown>)
      : record;

  for (const [key, value] of Object.entries(source)) {
    const text = extractStringValue(value);
    if (text !== null) {
      result[key.trim()] = text;
    }
  }

  return Object.keys(result).length > 0 ? result : null;
}
