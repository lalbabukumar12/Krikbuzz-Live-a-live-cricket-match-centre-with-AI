import type { BallWsMessage, CommentaryWsMessage } from '@krikbuzz/shared';
import { getEnv } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { ballPubSub } from '../lib/pubsub.js';
import { getLLMProvider, type LLMProvider } from '../llm/index.js';
import {
  buildBatchCommentaryPrompt,
  COMMENTARY_SYSTEM_PROMPT,
  generateTemplateCommentary,
  validateCommentaryLine,
} from './commentaryGenerator.js';

interface CommentaryJob {
  ball: BallWsMessage;
  rosterNames: Set<string>;
}

export interface CommentaryWorkerOptions {
  maxQueueSize?: number;
  batchSize?: number;
  batchWaitMs?: number;
  rpmLimit?: number;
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
  private readonly failureThreshold: number;
  private readonly circuitCooldownMs: number;
  private readonly llmTimeoutMs: number;
  private providerOverride: LLMProvider | null | undefined;

  private consecutiveFailures = 0;
  private circuitOpenUntil = 0;
  private isProcessing = false;
  private batchTimer: NodeJS.Timeout | null = null;
  private stopped = false;
  private drainResolvers: Array<() => void> = [];

  constructor(options: CommentaryWorkerOptions = {}) {
    const env = getEnv();
    this.maxQueueSize = options.maxQueueSize ?? 200;
    this.batchSize = options.batchSize ?? env.LLM_COMMENTARY_BATCH_SIZE;
    this.batchWaitMs = options.batchWaitMs ?? 120;
    this.rpmLimit = options.rpmLimit ?? env.LLM_COMMENTARY_RPM;
    this.failureThreshold = options.failureThreshold ?? 3;
    this.circuitCooldownMs = options.circuitCooldownMs ?? 30_000;
    this.llmTimeoutMs = options.llmTimeoutMs ?? 3000;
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

    this.queue.push({ ball, rosterNames });

    if (!this.isProcessing) {
      if (this.queue.length >= this.batchSize) {
        this.clearBatchTimer();
        void this.processLoop();
      } else if (!this.batchTimer) {
        this.batchTimer = setTimeout(() => {
          this.batchTimer = null;
          void this.processLoop();
        }, this.batchWaitMs);
      }
    }
  }

  public async drain(): Promise<void> {
    this.clearBatchTimer();
    if (this.queue.length > 0 && !this.isProcessing) {
      void this.processLoop();
    }
    if (!this.isProcessing && this.queue.length === 0) {
      return;
    }
    await new Promise<void>((resolve) => {
      this.drainResolvers.push(resolve);
    });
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
  }

  public start(): void {
    this.stopped = false;
  }

  private clearBatchTimer(): void {
    if (this.batchTimer) {
      clearTimeout(this.batchTimer);
      this.batchTimer = null;
    }
  }

  private canCallLLM(now = Date.now()): boolean {
    if (this.isCircuitOpen(now)) {
      return false;
    }
    const cutoff = now - 60_000;
    while (this.callTimestamps.length > 0 && (this.callTimestamps[0] ?? 0) <= cutoff) {
      this.callTimestamps.shift();
    }
    return this.callTimestamps.length < this.rpmLimit;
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

  private async processLoop(): Promise<void> {
    if (this.isProcessing) {
      return;
    }
    this.isProcessing = true;

    try {
      while (this.queue.length > 0 && !this.stopped) {
        const batch = this.queue.splice(0, this.batchSize);
        await this.processBatch(batch);
      }
    } finally {
      this.isProcessing = false;
      if (this.queue.length > 0 && !this.stopped) {
        void this.processLoop();
      } else {
        const resolvers = this.drainResolvers.splice(0);
        for (const r of resolvers) {
          r();
        }
      }
    }
  }

  private async processBatch(batch: CommentaryJob[]): Promise<void> {
    const provider =
      this.providerOverride !== undefined
        ? this.providerOverride
        : getLLMProvider();

    let llmMap: Record<string, unknown> | null = null;

    if (provider && this.canCallLLM()) {
      this.callTimestamps.push(Date.now());
      try {
        const raw = await provider.generateText({
          systemInstruction: COMMENTARY_SYSTEM_PROMPT,
          userContent: buildBatchCommentaryPrompt(batch.map((j) => j.ball)),
          jsonMode: true,
          timeoutMs: this.llmTimeoutMs,
          temperature: 0.3,
          maxOutputTokens: 512,
        });

        const parsed: unknown = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          llmMap = parsed as Record<string, unknown>;
          this.recordSuccess();
        } else {
          this.recordFailure();
        }
      } catch {
        this.recordFailure();
      }
    }

    await Promise.all(
      batch.map(async (job) => {
        const candidate = llmMap?.[String(job.ball.seq)];
        const validated =
          typeof candidate === 'string'
            ? validateCommentaryLine(candidate, job.ball, job.rosterNames)
            : null;
        const finalText = validated ?? generateTemplateCommentary(job.ball);
        await this.saveAndBroadcast(job.ball, finalText);
      }),
    );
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
