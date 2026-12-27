import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { BallWsMessage, ScoreboardSnapshot } from '@krikbuzz/shared';
import { FakeLLMProvider } from '../src/llm/fake.js';
import { LLMProviderError } from '../src/llm/provider.js';
import { generateTemplateCommentary } from '../src/services/commentaryGenerator.js';

// The worker and pub/sub modules read env at import time; give the isolated test
// process a syntactically valid database URL without touching a real database.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgresql://user:pass@127.0.0.1:5432/krikbuzz_test';
process.env.PUBSUB_DRIVER = 'memory';

interface UpdateManyArgs {
  where: { id: string };
  data: { commentary: string };
}

function makeBall(seq: number, matchId: string): BallWsMessage {
  const scoreboard: ScoreboardSnapshot = {
    matchId,
    cycle: 1,
    innings: 1,
    battingTeam: 'India',
    battingTeamShort: 'IND',
    bowlingTeam: 'Australia',
    bowlingTeamShort: 'AUS',
    runs: 0,
    wickets: 0,
    legalBalls: seq,
    overs: `0.${String(seq)}`,
    runRate: 0,
    target: null,
    runsNeeded: null,
    ballsRemaining: 120 - seq,
    requiredRunRate: null,
    isInningsComplete: false,
    isMatchComplete: false,
    resultText: null,
    striker: 'Virat Kohli',
    nonStriker: 'Rohit Sharma',
    bowler: 'Mitchell Starc',
    lastSeq: seq,
    innings1Score: null,
  };

  return {
    type: 'ball',
    id: `ball-${String(seq)}`,
    matchId,
    seq,
    cycle: 1,
    innings: 1,
    over: 1,
    ballInOver: seq,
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
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function requestedSeqs(userContent: string): number[] {
  const parsed = JSON.parse(userContent) as {
    deliveries: Array<{ seq: number }>;
  };
  return parsed.deliveries.map((delivery) => delivery.seq);
}

void describe('CommentaryWorker batching, rate limiting and fallback', async () => {
  const { CommentaryWorker } = await import(
    '../src/services/commentaryWorker.js'
  );
  const { prisma } = await import('../src/lib/prisma.js');

  const savedCommentary = new Map<string, string>();
  const ballDelegate = prisma.ball as unknown as {
    updateMany: (args: UpdateManyArgs) => Promise<{ count: number }>;
  };
  let originalUpdateMany: typeof ballDelegate.updateMany;

  before(() => {
    originalUpdateMany = ballDelegate.updateMany;
    ballDelegate.updateMany = (args: UpdateManyArgs) => {
      savedCommentary.set(args.where.id, args.data.commentary);
      return Promise.resolve({ count: 1 });
    };
  });

  after(() => {
    ballDelegate.updateMany = originalUpdateMany;
    savedCommentary.clear();
  });

  const roster = new Set(['Virat Kohli', 'Rohit Sharma', 'Mitchell Starc']);

  await it('batches deliveries under rate pressure and still saves a line for every ball', async () => {
    savedCommentary.clear();
    const calls: number[][] = [];
    const provider = new FakeLLMProvider((req) => {
      const seqs = requestedSeqs(req.userContent);
      calls.push(seqs);
      const out: Record<string, string> = {};
      for (const seq of seqs) {
        out[String(seq)] = 'Virat Kohli faces Mitchell Starc cleanly.';
      }
      return JSON.stringify(out);
    });

    const worker = new CommentaryWorker({
      providerOverride: provider,
      batchSize: 4,
      batchWaitMs: 400,
      rpmLimit: 10,
      llmTimeoutMs: 500,
    });
    worker.start();

    const matchId = 'worker-batch-match';
    for (let seq = 1; seq <= 6; seq += 1) {
      worker.enqueue(makeBall(seq, matchId), roster);
      await sleep(80);
    }
    await sleep(500);
    await worker.drain();

    const deliveredSeqs = calls.flat();
    assert.equal(savedCommentary.size, 6);
    for (let seq = 1; seq <= 6; seq += 1) {
      const text = savedCommentary.get(`ball-${String(seq)}`);
      assert.ok(typeof text === 'string' && text.length > 0);
    }
    assert.equal(deliveredSeqs.length, 6, 'Every ball should reach the LLM exactly once');
    assert.ok(
      calls.length < 6,
      `Expected batching to combine deliveries, got ${String(calls.length)} calls for 6 balls`,
    );
    assert.ok(
      calls.some((batch) => batch.length >= 3),
      `Expected at least one multi-ball batch, got ${JSON.stringify(calls)}`,
    );
  });

  await it('skips the LLM once the per-minute budget is exhausted instead of queueing forever', async () => {
    savedCommentary.clear();
    let callCount = 0;
    const provider = new FakeLLMProvider((req) => {
      callCount += 1;
      const seqs = requestedSeqs(req.userContent);
      const out: Record<string, string> = {};
      for (const seq of seqs) {
        out[String(seq)] = 'Virat Kohli faces Mitchell Starc cleanly.';
      }
      return JSON.stringify(out);
    });

    const worker = new CommentaryWorker({
      providerOverride: provider,
      batchSize: 1,
      batchWaitMs: 0,
      rpmLimit: 1,
      maxRateWaitMs: 40,
      llmTimeoutMs: 500,
    });
    worker.start();

    const matchId = 'worker-ratelimit-match';
    const balls = [1, 2, 3].map((seq) => makeBall(seq, matchId));
    for (const ball of balls) {
      worker.enqueue(ball, roster);
      await worker.drain();
    }

    assert.equal(callCount, 1);
    assert.equal(savedCommentary.size, 3);
    for (const ball of balls) {
      assert.ok((savedCommentary.get(ball.id) ?? '').length > 0);
    }
    assert.equal(worker.isCircuitOpen(), false);
  });

  await it('treats provider 429 as a cooldown, not a circuit-breaker failure', async () => {
    savedCommentary.clear();
    let callCount = 0;
    const provider = new FakeLLMProvider(() => {
      callCount += 1;
      throw new LLMProviderError('Gemini API error 429: quota', {
        status: 429,
        retryAfterMs: 1500,
        retryable: false,
      });
    });

    const worker = new CommentaryWorker({
      providerOverride: provider,
      batchSize: 1,
      batchWaitMs: 0,
      rpmLimit: 15,
      llmTimeoutMs: 500,
      failureThreshold: 2,
    });
    worker.start();

    const matchId = 'worker-429-match';
    const first = makeBall(1, matchId);
    worker.enqueue(first, roster);
    await worker.drain();

    assert.equal(worker.isCircuitOpen(), false);
    assert.equal(savedCommentary.get(first.id), generateTemplateCommentary(first));

    const second = makeBall(2, matchId);
    worker.enqueue(second, roster);
    await worker.drain();

    assert.equal(callCount, 1, 'Requests during the 429 cooldown should not hit the provider');
    assert.equal(savedCommentary.get(second.id), generateTemplateCommentary(second));
    assert.equal(worker.isCircuitOpen(), false);
  });

  await it('accepts fenced JSON responses and falls back on unusable output', async () => {
    savedCommentary.clear();
    let mode: 'fenced' | 'garbage' = 'fenced';
    const provider = new FakeLLMProvider((req) => {
      const seqs = requestedSeqs(req.userContent);
      if (mode === 'garbage') {
        return 'Sure, here is something that is not JSON.';
      }
      const out: Record<string, string> = {};
      for (const seq of seqs) {
        out[String(seq)] = 'Virat Kohli faces Mitchell Starc cleanly.';
      }
      return `\`\`\`json\n${JSON.stringify(out)}\n\`\`\``;
    });

    const worker = new CommentaryWorker({
      providerOverride: provider,
      batchSize: 1,
      batchWaitMs: 0,
      rpmLimit: 15,
      llmTimeoutMs: 500,
    });
    worker.start();

    const matchId = 'worker-parse-match';
    const first = makeBall(1, matchId);
    worker.enqueue(first, roster);
    await worker.drain();
    assert.equal(
      savedCommentary.get(first.id),
      'Virat Kohli faces Mitchell Starc cleanly.',
    );

    mode = 'garbage';
    const second = makeBall(2, matchId);
    worker.enqueue(second, roster);
    await worker.drain();
    assert.equal(savedCommentary.get(second.id), generateTemplateCommentary(second));
  });
});
