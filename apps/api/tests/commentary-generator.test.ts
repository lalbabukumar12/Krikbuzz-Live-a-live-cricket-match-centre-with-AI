import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type {
  BallWsMessage,
  ScoreboardSnapshot,
  WicketType,
} from '@krikbuzz/shared';
import { GeminiLLMProvider } from '../src/llm/gemini.js';
import { LLMProviderError } from '../src/llm/provider.js';
import {
  buildBatchCommentaryPrompt,
  generateTemplateCommentary,
  parseCommentaryResponse,
  validateCommentaryLine,
} from '../src/services/commentaryGenerator.js';

const ROSTER = new Set([
  'Virat Kohli',
  'Rohit Sharma',
  'Mitchell Starc',
  'Pat Cummins',
  'Zaid Qureshi',
]);

function makeBall(
  overrides: Partial<BallWsMessage> = {},
  scoreboardOverrides: Partial<ScoreboardSnapshot> = {},
): BallWsMessage {
  const scoreboard: ScoreboardSnapshot = {
    matchId: 'm1',
    cycle: 1,
    innings: 1,
    battingTeam: 'India',
    battingTeamShort: 'IND',
    bowlingTeam: 'Australia',
    bowlingTeamShort: 'AUS',
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    overs: '0.0',
    runRate: 0,
    target: null,
    runsNeeded: null,
    ballsRemaining: 120,
    requiredRunRate: null,
    isInningsComplete: false,
    isMatchComplete: false,
    resultText: null,
    striker: 'Virat Kohli',
    nonStriker: 'Rohit Sharma',
    bowler: 'Mitchell Starc',
    lastSeq: 1,
    innings1Score: null,
    ...scoreboardOverrides,
  };

  return {
    type: 'ball',
    id: 'ball-1',
    matchId: 'm1',
    seq: 1,
    cycle: 1,
    innings: 1,
    over: 1,
    ballInOver: 1,
    isLegal: true,
    runsBatter: 0,
    runsExtras: 0,
    totalRuns: 0,
    extrasType: null,
    extras: null,
    isBoundaryFour: false,
    isBoundarySix: false,
    isWicket: false,
    wicketType: null,
    dismissedPlayer: null,
    wicket: { isWicket: false, wicketType: null, dismissedPlayer: null },
    battingTeam: 'India',
    bowlingTeam: 'Australia',
    striker: 'Virat Kohli',
    nonStriker: 'Rohit Sharma',
    bowler: 'Mitchell Starc',
    commentary: null,
    scoreboard,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeWicketBall(
  wicketType: WicketType,
  dismissedPlayer = 'Virat Kohli',
  seq = 1,
): BallWsMessage {
  return makeBall(
    {
      seq,
      isWicket: true,
      wicketType,
      dismissedPlayer,
      wicket: { isWicket: true, wicketType, dismissedPlayer },
    },
    { wickets: 1, runs: 0, legalBalls: 1, overs: '0.1' },
  );
}

void describe('Template commentary quality and accuracy', () => {
  void it('never credits the bowler for a run out', () => {
    const ball = makeWicketBall('run_out', 'Rohit Sharma');
    for (let offset = 0; offset < 10; offset += 1) {
      const line = generateTemplateCommentary(ball, { variantOffset: offset });
      assert.match(line, /run out/i);
      assert.ok(!line.includes(ball.bowler), `Unexpected bowler credit: ${line}`);
      assert.ok(
        validateCommentaryLine(line, ball, ROSTER) !== null,
        `Template failed validation: ${line}`,
      );
    }
  });

  void it('varies template phrasing across deliveries', () => {
    const lines = new Set<string>();
    for (let seq = 1; seq <= 30; seq += 1) {
      lines.add(
        generateTemplateCommentary(
          makeBall({ seq, id: `ball-${String(seq)}` }),
        ),
      );
    }
    assert.ok(lines.size >= 6, `Expected varied templates, got ${String(lines.size)}`);
  });

  void it('produces templates that always pass the commentary validator', () => {
    const samples: BallWsMessage[] = [
      makeBall({ runsBatter: 4, totalRuns: 4, isBoundaryFour: true }, {
        runs: 4,
        legalBalls: 1,
        overs: '0.1',
      }),
      makeBall({ runsBatter: 6, totalRuns: 6, isBoundarySix: true }, {
        runs: 6,
        legalBalls: 1,
        overs: '0.1',
      }),
      makeBall({ totalRuns: 1, runsExtras: 1, extrasType: 'wide', isLegal: false, extras: { type: 'wide', runs: 1 } }, {
        runs: 1,
        legalBalls: 0,
        overs: '0.0',
      }),
      makeBall({ runsBatter: 2, runsExtras: 1, totalRuns: 3, extrasType: 'no_ball', isLegal: false, extras: { type: 'no_ball', runs: 1 } }, {
        runs: 3,
        legalBalls: 0,
        overs: '0.0',
      }),
      makeBall({ runsExtras: 1, totalRuns: 1, extrasType: 'no_ball', isLegal: false, extras: { type: 'no_ball', runs: 1 } }, {
        runs: 1,
        legalBalls: 0,
        overs: '0.0',
      }),
      makeBall({ runsExtras: 1, totalRuns: 1, extrasType: 'bye', isLegal: true, extras: { type: 'bye', runs: 1 } }, {
        runs: 1,
        legalBalls: 1,
        overs: '0.1',
      }),
      makeBall({ runsExtras: 2, totalRuns: 2, extrasType: 'leg_bye', isLegal: true, extras: { type: 'leg_bye', runs: 2 } }, {
        runs: 2,
        legalBalls: 1,
        overs: '0.1',
      }),
      makeBall({ totalRuns: 0 }),
      makeBall({ runsBatter: 1, totalRuns: 1 }, { runs: 1, legalBalls: 1, overs: '0.1' }),
      makeBall({ runsBatter: 3, totalRuns: 3 }, { runs: 3, legalBalls: 1, overs: '0.1' }),
      makeWicketBall('bowled'),
      makeWicketBall('caught'),
      makeWicketBall('lbw'),
      makeWicketBall('run_out'),
      makeWicketBall('stumped'),
      makeWicketBall('hit_wicket'),
      makeBall(
        { runsBatter: 4, totalRuns: 4, isBoundaryFour: true },
        {
          innings: 2,
          runs: 90,
          wickets: 3,
          legalBalls: 66,
          overs: '11.0',
          target: 150,
          runsNeeded: 60,
          ballsRemaining: 54,
          requiredRunRate: 6.67,
          isInningsComplete: true,
          isMatchComplete: true,
          resultText: 'IND won by 7 wickets',
        },
      ),
    ];

    for (const ball of samples) {
      for (let offset = 0; offset < 12; offset += 1) {
        const line = generateTemplateCommentary(ball, { variantOffset: offset });
        assert.ok(line.length <= 200, `Template too long (${String(line.length)}): ${line}`);
        assert.ok(
          validateCommentaryLine(line, ball, ROSTER) !== null,
          `Template failed validation: ${line}`,
        );
      }
    }
  });
});

void describe('Commentary validation', () => {
  const four = makeBall(
    {
      runsBatter: 4,
      totalRuns: 4,
      isBoundaryFour: true,
    },
    { runs: 4, legalBalls: 1, overs: '0.1' },
  );
  const dot = makeBall({ totalRuns: 0 });
  const bowled = makeWicketBall('bowled');

  void it('accepts natural lines with participant surnames', () => {
    const line = 'Kohli takes 4 off Starc!';
    assert.equal(validateCommentaryLine(line, four, ROSTER), line);
  });

  void it('does not misread roster short names as foreign players', () => {
    const roster = new Set(['Virat', 'Virat Kohli', 'Rohit Sharma', 'Mitchell Starc']);
    const line = 'Virat Kohli takes 4 off Mitchell Starc!';
    assert.equal(validateCommentaryLine(line, four, roster), line);
  });

  void it('rejects boundaries that did not happen', () => {
    assert.equal(validateCommentaryLine('Four! What a shot.', dot, ROSTER), null);
    assert.equal(validateCommentaryLine('That is a maximum!', four, ROSTER), null);
    assert.equal(
      validateCommentaryLine('Four runs to Kohli.', makeBall({ runsBatter: 2, totalRuns: 2 }), ROSTER),
      null,
    );
    assert.equal(validateCommentaryLine('Single taken by Kohli.', dot, ROSTER), null);
    assert.equal(validateCommentaryLine('No run, Kohli misses out.', four, ROSTER), null);
  });

  void it('rejects false or mismatched wicket claims', () => {
    assert.equal(validateCommentaryLine('Kohli is out!', dot, ROSTER), null);
    assert.equal(validateCommentaryLine('Caught! What a take.', bowled, ROSTER), null);
    assert.equal(
      validateCommentaryLine('Starc dismisses Kohli, run out!', makeWicketBall('run_out'), ROSTER),
      null,
    );
    assert.equal(
      validateCommentaryLine('Run out! Rohit is caught short of the crease.', makeWicketBall('run_out', 'Rohit Sharma'), ROSTER) !== null,
      true,
    );
  });

  void it('rejects false extras claims and invented numbers or players', () => {
    assert.equal(validateCommentaryLine('No ball called on Starc.', dot, ROSTER), null);
    assert.equal(validateCommentaryLine('Too wide from Starc.', dot, ROSTER), null);
    assert.equal(validateCommentaryLine('Kohli takes 2 off Starc.', dot, ROSTER), null);
    assert.equal(
      validateCommentaryLine('Zaid Qureshi watches Kohli take 4.', four, ROSTER),
      null,
    );
    assert.equal(
      validateCommentaryLine('Kohli takes 4 at 145 km/h.', four, ROSTER),
      null,
    );
  });

  void it('accepts chase numbers that exist in the ball data', () => {
    const chaseBall = makeBall(
      { runsBatter: 1, totalRuns: 1 },
      {
        innings: 2,
        runs: 100,
        wickets: 2,
        legalBalls: 60,
        overs: '10.0',
        target: 160,
        runsNeeded: 60,
        ballsRemaining: 60,
        requiredRunRate: 6,
      },
    );
    const line = 'Kohli takes 1, IND need 60 from 60 balls.';
    assert.equal(validateCommentaryLine(line, chaseBall, ROSTER), line);
  });
});

void describe('Prompt payload and response parsing', () => {
  void it('includes full ball context, chase equation, and recent lines', () => {
    const ball = makeBall(
      { runsBatter: 1, totalRuns: 1, seq: 42 },
      {
        innings: 2,
        runs: 100,
        wickets: 2,
        legalBalls: 60,
        overs: '10.0',
        target: 160,
        runsNeeded: 60,
        ballsRemaining: 60,
        requiredRunRate: 6,
      },
    );
    const prompt = JSON.parse(
      buildBatchCommentaryPrompt([ball], { recentLines: ['Earlier line.'] }),
    ) as {
      recentLines: string[];
      deliveries: Array<Record<string, unknown>>;
    };

    assert.deepEqual(prompt.recentLines, ['Earlier line.']);
    const delivery = prompt.deliveries[0];
    assert.ok(delivery);
    assert.equal(delivery.seq, 42);
    assert.equal(delivery.striker, 'Virat Kohli');
    assert.equal(delivery.bowler, 'Mitchell Starc');
    assert.equal(delivery.scoreAfter, 'IND 100/2 (10.0)');
    assert.deepEqual(delivery.chase, {
      target: 160,
      runsNeeded: 60,
      ballsRemaining: 60,
      requiredRunRate: 6,
    });
    assert.equal(delivery.overComplete, true);
  });

  void it('parses fenced and preamble-wrapped JSON responses', () => {
    assert.deepEqual(
      parseCommentaryResponse('```json\n{"1":"Four! Kohli finds the gap."}\n```'),
      { '1': 'Four! Kohli finds the gap.' },
    );
    assert.deepEqual(
      parseCommentaryResponse('Here you go:\n{"2":"Dot ball."}'),
      { '2': 'Dot ball.' },
    );
    assert.deepEqual(
      parseCommentaryResponse('[{"seq":3,"text":"Six! Kohli clears the rope."}]'),
      { '3': 'Six! Kohli clears the rope.' },
    );
    assert.equal(parseCommentaryResponse('not json at all'), null);
  });
});

void describe('Gemini provider request and retry behaviour', () => {
  interface CapturedRequest {
    url: string;
    headers: Record<string, string>;
    body: Record<string, unknown>;
  }

  function mockFetch(
    handler: (captured: CapturedRequest) => Response | Promise<Response>,
  ): { restore: () => void; calls: CapturedRequest[] } {
    const originalFetch = globalThis.fetch;
    const calls: CapturedRequest[] = [];
    globalThis.fetch = (async (
      input: string | URL | Request,
      init?: RequestInit,
    ): Promise<Response> => {
      const headerRecord: Record<string, string> = {};
      const rawHeaders: unknown = init?.headers;
      if (
        rawHeaders &&
        typeof rawHeaders === 'object' &&
        !Array.isArray(rawHeaders) &&
        !(rawHeaders instanceof Headers)
      ) {
        for (const [key, value] of Object.entries(
          rawHeaders as Record<string, string>,
        )) {
          headerRecord[key] = value;
        }
      }
      const rawBody = typeof init?.body === 'string' ? init.body : '{}';
      const captured: CapturedRequest = {
        url: typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url,
        headers: headerRecord,
        body: JSON.parse(rawBody) as Record<string, unknown>,
      };
      calls.push(captured);
      return handler(captured);
    });
    return {
      restore: () => {
        globalThis.fetch = originalFetch;
      },
      calls,
    };
  }

  function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json', ...headers },
    });
  }

  void it('disables Gemini 2.5 Flash thinking and keeps the key out of the URL', async () => {
    const mock = mockFetch(() =>
      jsonResponse({
        candidates: [{ content: { parts: [{ text: '{"1":"Four!"}' }] } }],
      }),
    );
    try {
      const provider = new GeminiLLMProvider({
        apiKey: 'test-key',
        model: 'gemini-2.5-flash',
      });
      const raw = await provider.generateText({
        systemInstruction: 'sys',
        userContent: '{}',
        jsonMode: true,
        temperature: 0.75,
        maxOutputTokens: 400,
        timeoutMs: 1000,
      });

      assert.equal(raw, '{"1":"Four!"}');
      assert.equal(mock.calls.length, 1);
      const call = mock.calls[0];
      assert.ok(call);
      assert.ok(!call.url.includes('key='));
      assert.equal(call.headers['x-goog-api-key'], 'test-key');
      const generationConfig = call.body.generationConfig as Record<string, unknown>;
      assert.deepEqual(generationConfig.thinkingConfig, { thinkingBudget: 0 });
      assert.equal(generationConfig.temperature, 0.75);
      assert.equal(generationConfig.maxOutputTokens, 400);
      assert.equal(generationConfig.responseMimeType, 'application/json');
    } finally {
      mock.restore();
    }
  });

  void it('surfaces 429 with retry-after instead of retrying inside the provider', async () => {
    const mock = mockFetch(() =>
      jsonResponse(
        { error: { code: 429, message: 'Quota exceeded', status: 'RESOURCE_EXHAUSTED' } },
        429,
        { 'retry-after': '12' },
      ),
    );
    try {
      const provider = new GeminiLLMProvider({
        apiKey: 'test-key',
        model: 'gemini-2.5-flash',
      });
      await assert.rejects(
        provider.generateText({
          systemInstruction: 'sys',
          userContent: '{}',
          timeoutMs: 1000,
        }),
        (err: unknown) => {
          assert.ok(err instanceof LLMProviderError);
          assert.equal(err.status, 429);
          assert.equal(err.retryAfterMs, 12_000);
          return true;
        },
      );
      assert.equal(mock.calls.length, 1);
    } finally {
      mock.restore();
    }
  });

  void it('retries transient 5xx errors and strips JSON fences', async () => {
    let attempt = 0;
    const mock = mockFetch(() => {
      attempt += 1;
      if (attempt === 1) {
        return jsonResponse({ error: 'unavailable' }, 503);
      }
      return jsonResponse({
        candidates: [
          { content: { parts: [{ text: '```json\n{"1":"Dot ball."}\n```' }] } },
        ],
      });
    });
    try {
      const provider = new GeminiLLMProvider({
        apiKey: 'test-key',
        model: 'gemini-2.5-flash',
      });
      const raw = await provider.generateText({
        systemInstruction: 'sys',
        userContent: '{}',
        jsonMode: true,
        timeoutMs: 2000,
      });
      assert.equal(raw, '{"1":"Dot ball."}');
      assert.equal(mock.calls.length, 2);
    } finally {
      mock.restore();
    }
  });

  void it('does not retry client errors and times out stuck requests', async () => {
    const badRequest = mockFetch(() => jsonResponse({ error: 'bad' }, 400));
    try {
      const provider = new GeminiLLMProvider({
        apiKey: 'test-key',
        model: 'gemini-2.5-flash',
      });
      await assert.rejects(
        provider.generateText({
          systemInstruction: 'sys',
          userContent: '{}',
          timeoutMs: 1000,
        }),
        (err: unknown) => err instanceof LLMProviderError && err.status === 400,
      );
      assert.equal(badRequest.calls.length, 1);
    } finally {
      badRequest.restore();
    }

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (_input: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    try {
      const provider = new GeminiLLMProvider({
        apiKey: 'test-key',
        model: 'gemini-2.5-flash',
      });
      await assert.rejects(
        provider.generateText({
          systemInstruction: 'sys',
          userContent: '{}',
          timeoutMs: 60,
        }),
        (err: unknown) =>
          err instanceof LLMProviderError && /timed out/i.test(err.message),
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
