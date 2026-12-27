import type { BallWsMessage, CommentaryWsMessage } from '@krikbuzz/shared';
import { getEnv } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { ballPubSub } from '../lib/pubsub.js';
import { getLLMProvider } from '../llm/index.js';
import { LLMProviderError, type LLMProvider } from '../llm/provider.js';
import {
  buildBatchCommentaryPrompt,
  COMMENTARY_SYSTEM_PROMPT,
  generateTemplateCommentary,
  normalizeCommentaryKey,
  parseCommentaryResponse,
  validateCommentaryLine,
} from './commentaryGenerator.js';

const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT_COOLDOWN_CAP_MS = 60_000;
const MAX_RECENT_LINES_PER_MATCH = 8;
const MAX_TRACKED_MATCHES = 50;
const MIN_ARRIVAL_INTERVAL_MS = 200;
const MAX_ARRIVAL_INTERVAL_MS = 15_000;
const ARRIVAL_GAP_RESET_MS = 30_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

interface CommentaryJob {
  ball: BallWsMessage;
  rosterNames: Set<string>;
  enqueuedAt: number;
}

export interface CommentaryWorkerOptions {
  maxQueueSize?: number;
  batchSize?: number;
  batchWaitMs?: number;
  rpmLimit?: number;
  maxRateWaitMs?: number;
  failureThreshold?: number;
  circuitCooldownMs?: number;
  llmTimeoutMs?: number;
  providerOverride?: LLMProvider | null;
}

export class CommentaryWorker {
  private readonly queue: CommentaryJob[] = [];
  private readonly callTimestamps: number[] = [];
  private readonly maxQueueSize: number;
  private readonly batchSize: number;
  private readonly batchWaitMs: number;
  private readonly rpmLimit: number;
  private readonly maxRateWaitMs: number;
  private readonly failureThreshold: number;
  private readonly circuitCooldownMs: number;
  private readonly llmTimeoutMs: number;
  private providerOverride: LLMProvider | null | undefined;

  private consecutiveFailures = 0;
  private circuitOpenUntil = 0;
  private rateLimitedUntil = 0;
  private isProcessing = false;
  private batchTimer: NodeJS.Timeout | null = null;
  private stopped = false;
  private drainResolvers: Array<() => void> = [];

  private lastArrivalAt: number | null = null;
  private arrivalIntervalMs: number | null = null;
  private readonly recentLinesByMatch = new Map<string, string[]>();

  constructor(options: CommentaryWorkerOptions = {}) {
    const env = getEnv();
    this.maxQueueSize = options.maxQueueSize ?? 200;
    this.batchSize = options.batchSize ?? env.LLM_COMMENTARY_BATCH_SIZE;
    this.batchWaitMs = options.batchWaitMs ?? env.LLM_COMMENTARY_BATCH_WAIT_MS;
    this.rpmLimit = options.rpmLimit ?? env.LLM_COMMENTARY_RPM;
    this.maxRateWaitMs = options.maxRateWaitMs ?? 3000;
    this.failureThreshold = options.failureThreshold ?? 3;
    this.circuitCooldownMs = options.circuitCooldownMs ?? 30_000;
    this.llmTimeoutMs = options.llmTimeoutMs ?? 3500;
    this.providerOverride = options.providerOverride;
  }

  public setProviderOverride(provider: LLMProvider | null | undefined): void {
    this.providerOverride = provider;
  }

  public resetCircuit(): void {
    this.consecutiveFailures = 0;
    this.circuitOpenUntil = 0;
  }

  public getQueueLength(): number {
    return this.queue.length;
  }

  public isCircuitOpen(now = Date.now()): boolean {
    return now < this.circuitOpenUntil;
  }

  public enqueue(ball: BallWsMessage, rosterNames: Set<string>): void {
    if (this.stopped) {
      return;
    }

    const now = Date.now();
    this.recordArrival(now);

    // Bound queue size: if full, drop oldest job (template fallback for dropped item)
    if (this.queue.length >= this.maxQueueSize) {
      const dropped = this.queue.shift();
      if (dropped) {
        void this.saveAndBroadcast(
          dropped.ball,
          generateTemplateCommentary(dropped.ball),
        );
      }
    }

    this.queue.push({ ball, rosterNames, enqueuedAt: now });

    if (!this.isProcessing) {
      this.scheduleProcessing(now);
    }
  }

  public async drain(): Promise<void> {
    this.clearBatchTimer();
    if (this.stopped) {
      this.resolveDrainWaiters();
      return;
    }

    for (;;) {
      if (this.isProcessing) {
        await new Promise<void>((resolve) => {
          this.drainResolvers.push(resolve);
        });
        continue;
      }
      if (this.isStopped()) {
        this.resolveDrainWaiters();
        return;
      }
      if (this.queue.length === 0) {
        this.clearBatchTimer();
        return;
      }
      await this.processLoop(true);
    }
  }

  public async stop(): Promise<void> {
    this.stopped = true;
    this.clearBatchTimer();
    this.queue.length = 0;
    if (this.isProcessing) {
      await new Promise<void>((resolve) => {
        this.drainResolvers.push(resolve);
      });
    }
    this.resolveDrainWaiters();
  }

  public start(): void {
    this.stopped = false;
  }

  private recordArrival(now: number): void {
    if (this.lastArrivalAt !== null) {
      const delta = now - this.lastArrivalAt;
      if (delta >= ARRIVAL_GAP_RESET_MS) {
        this.arrivalIntervalMs = null;
      } else if (delta >= 50) {
        this.arrivalIntervalMs =
          this.arrivalIntervalMs === null
            ? delta
            : this.arrivalIntervalMs * 0.7 + delta * 0.3;
      }
    }
    this.lastArrivalAt = now;
  }

  private isStopped(): boolean {
    return this.stopped;
  }

  private resolveProvider(): LLMProvider | null {
    if (this.providerOverride !== undefined) {
      return this.providerOverride;
    }
    return getLLMProvider();
  }

  /**
   * At steady state, choose the batch size that fits the arrival rate inside the
   * RPM budget so every delivery can still get AI commentary instead of falling
   * back to templates once the per-minute request limit is hit.
   */
  private desiredBatchSize(): number {
    if (this.arrivalIntervalMs === null) {
      return 1;
    }
    const interval = Math.min(
      MAX_ARRIVAL_INTERVAL_MS,
      Math.max(MIN_ARRIVAL_INTERVAL_MS, this.arrivalIntervalMs),
    );
    const ballsPerMinute = 60_000 / interval;
    const needed = Math.ceil(ballsPerMinute / this.rpmLimit);
    return Math.min(this.batchSize, Math.max(1, needed));
  }

  private getBatchDeadline(job: CommentaryJob, targetBatch: number): number {
    const intervalsToWait = Math.max(0, targetBatch - 1);
    const estimatedWait = intervalsToWait * (this.arrivalIntervalMs ?? 0);
    return job.enqueuedAt + Math.min(this.batchWaitMs, estimatedWait);
  }

  private shouldHoldForBatch(now = Date.now()): boolean {
    const oldest = this.queue[0];
    if (!oldest) {
      return false;
    }
    const provider = this.resolveProvider();
    if (!provider || this.isCircuitOpen(now) || now < this.rateLimitedUntil) {
      return false;
    }
    const target = this.desiredBatchSize();
    if (target <= 1 || this.queue.length >= target) {
      return false;
    }
    return now < this.getBatchDeadline(oldest, target);
  }

  private scheduleProcessing(now = Date.now()): void {
    if (this.isProcessing || this.stopped || this.queue.length === 0) {
      return;
    }
    this.clearBatchTimer();
    let delay = 0;
    const oldest = this.queue[0];
    if (oldest && this.shouldHoldForBatch(now)) {
      delay = Math.max(0, this.getBatchDeadline(oldest, this.desiredBatchSize()) - now);
    }
    this.batchTimer = setTimeout(() => {
      this.batchTimer = null;
      void this.processLoop();
    }, delay);
  }

  private clearBatchTimer(): void {
    if (this.batchTimer) {
      clearTimeout(this.batchTimer);
      this.batchTimer = null;
    }
  }

  private resolveDrainWaiters(): void {
    const resolvers = this.drainResolvers.splice(0);
    for (const resolve of resolvers) {
      resolve();
    }
  }

  private pruneCallTimestamps(now: number): void {
    const cutoff = now - RATE_WINDOW_MS;
    while (
      this.callTimestamps.length > 0 &&
      (this.callTimestamps[0] ?? 0) <= cutoff
    ) {
      this.callTimestamps.shift();
    }
  }

  private nextRateSlotAt(now = Date.now()): number {
    this.pruneCallTimestamps(now);
    if (this.callTimestamps.length < this.rpmLimit) {
      return now;
    }
    const index = this.callTimestamps.length - this.rpmLimit;
    const oldestInWindow = this.callTimestamps[index] ?? now;
    return oldestInWindow + RATE_WINDOW_MS + 25;
  }

  private async waitForRateSlot(): Promise<boolean> {
    const now = Date.now();
    const slotAt = this.nextRateSlotAt(now);
    const waitMs = slotAt - now;
    if (waitMs <= 0) {
      return true;
    }
    if (waitMs > this.maxRateWaitMs) {
      return false;
    }
    await sleep(waitMs);
    return !this.stopped;
  }

  private recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.circuitOpenUntil = 0;
  }

  private recordFailure(now = Date.now()): void {
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.failureThreshold) {
      this.circuitOpenUntil = now + this.circuitCooldownMs;
    }
  }

  private async processLoop(flush = false): Promise<void> {
    if (this.isProcessing) {
      return;
    }
    this.isProcessing = true;

    try {
      while (this.queue.length > 0 && !this.stopped) {
        if (!flush && this.shouldHoldForBatch()) {
          break;
        }
        const batch = this.queue.splice(0, this.batchSize);
        if (batch.length === 0) {
          break;
        }
        await this.processBatch(batch);
      }
    } finally {
      this.isProcessing = false;
      if (!flush && !this.stopped && this.queue.length > 0) {
        this.scheduleProcessing();
      }
      this.resolveDrainWaiters();
    }
  }

  private async processBatch(batch: CommentaryJob[]): Promise<void> {
    const provider = this.resolveProvider();
    let llmMap: Record<string, string> | null = null;

    if (
      provider &&
      !this.isStopped() &&
      !this.isCircuitOpen() &&
      Date.now() >= this.rateLimitedUntil
    ) {
      const slotReady = await this.waitForRateSlot();
      if (
        slotReady &&
        !this.isStopped() &&
        !this.isCircuitOpen() &&
        Date.now() >= this.rateLimitedUntil
      ) {
        llmMap = await this.callLLM(provider, batch);
      }
    }

    const batchKeys = new Set<string>();
    let validatedCount = 0;
    const writes: Array<Promise<void>> = [];

    for (const job of batch) {
      const candidate = llmMap?.[String(job.ball.seq)];
      const validated =
        typeof candidate === 'string'
          ? validateCommentaryLine(candidate, job.ball, job.rosterNames)
          : null;

      let finalText: string;
      if (validated) {
        validatedCount += 1;
        const recentKeys = new Set<string>([
          ...this.getRecentLines(job.ball.matchId).map(normalizeCommentaryKey),
          ...batchKeys,
        ]);
        finalText = recentKeys.has(normalizeCommentaryKey(validated))
          ? this.pickTemplateAvoiding(job.ball, recentKeys)
          : validated;
      } else {
        finalText = generateTemplateCommentary(job.ball);
      }

      batchKeys.add(normalizeCommentaryKey(finalText));
      writes.push(this.saveAndBroadcast(job.ball, finalText));
    }

    if (llmMap) {
      if (validatedCount > 0) {
        this.recordSuccess();
      } else {
        this.recordFailure();
      }
    }

    await Promise.all(writes);
  }

  private async callLLM(
    provider: LLMProvider,
    batch: CommentaryJob[],
  ): Promise<Record<string, string> | null> {
    this.callTimestamps.push(Date.now());

    const matchIds = new Set(batch.map((job) => job.ball.matchId));
    const recentLines =
      matchIds.size === 1
        ? [...this.getRecentLines([...matchIds][0] ?? '')]
        : [];

    try {
      const raw = await provider.generateText({
        systemInstruction: COMMENTARY_SYSTEM_PROMPT,
        userContent: buildBatchCommentaryPrompt(
          batch.map((job) => job.ball),
          { recentLines },
        ),
        jsonMode: true,
        timeoutMs: this.llmTimeoutMs,
        temperature: 0.75,
        maxOutputTokens: Math.min(2048, 160 + batch.length * 140),
      });

      const map = parseCommentaryResponse(raw);
      if (!map) {
        this.recordFailure();
        return null;
      }
      return map;
    } catch (err) {
      if (err instanceof LLMProviderError && err.status === 429) {
        const requested = err.retryAfterMs ?? RATE_LIMIT_COOLDOWN_CAP_MS;
        const cooldown = Math.min(
          Math.max(requested, 1000),
          RATE_LIMIT_COOLDOWN_CAP_MS,
        );
        this.rateLimitedUntil = Date.now() + cooldown;
        return null;
      }
      this.recordFailure();
      return null;
    }
  }

  private getRecentLines(matchId: string): string[] {
    const lines = this.recentLinesByMatch.get(matchId);
    return lines ? [...lines] : [];
  }

  private rememberLine(matchId: string, text: string): void {
    const lines = this.recentLinesByMatch.get(matchId) ?? [];
    lines.push(text);
    if (lines.length > MAX_RECENT_LINES_PER_MATCH) {
      lines.splice(0, lines.length - MAX_RECENT_LINES_PER_MATCH);
    }
    this.recentLinesByMatch.set(matchId, lines);

    if (this.recentLinesByMatch.size > MAX_TRACKED_MATCHES) {
      const oldestKey = this.recentLinesByMatch.keys().next().value;
      if (typeof oldestKey === 'string') {
        this.recentLinesByMatch.delete(oldestKey);
      }
    }
  }

  private pickTemplateAvoiding(ball: BallWsMessage, avoidKeys: Set<string>): string {
    for (let offset = 0; offset < 6; offset += 1) {
      const candidate = generateTemplateCommentary(ball, {
        variantOffset: offset,
      });
      if (!avoidKeys.has(normalizeCommentaryKey(candidate))) {
        return candidate;
      }
    }
    return generateTemplateCommentary(ball, { variantOffset: 6 });
  }

  private async saveAndBroadcast(
    ball: BallWsMessage,
    text: string,
  ): Promise<void> {
    try {
      const updated = await prisma.ball.updateMany({
        where: { id: ball.id },
        data: { commentary: text },
      });
      if (updated.count === 0) {
        return;
      }

      this.rememberLine(ball.matchId, text);

      const event: CommentaryWsMessage = {
        type: 'commentary',
        matchId: ball.matchId,
        seq: ball.seq,
        text,
      };
      await ballPubSub.publishEvent(event);
    } catch {
      // Ignore DB errors if match/ball was cleaned up during shutdown/tests
    }
  }
}

export const commentaryWorker = new CommentaryWorker();
