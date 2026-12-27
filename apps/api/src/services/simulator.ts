import {
  playerSchema,
  type BallWsMessage,
  type PredictionResultWsMessage,
  type ScoreboardSnapshot,
} from '@krikbuzz/shared';
import { Prisma, type Ball } from '@prisma/client';
import { getEnv } from '../config/env.js';
import {
  applyDelivery,
  generateRealisticDelivery,
  rebuildStateFromBalls,
  toScoreboardSnapshot,
  type DeliveryInput,
  type MatchEngineState,
  type MatchTeamsConfig,
} from '../engine/scoring.js';
import { NotFoundError } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import { ballPubSub, type BallPubSub } from '../lib/pubsub.js';
import {
  commentaryWorker,
  type CommentaryWorker,
} from './commentaryWorker.js';
import { generateInningsSummaryIfNeeded } from './summaryService.js';
import { sendWicketPushNotifications } from './pushService.js';
import {
  publishPredictionUpdatesAfterBall,
  reconcilePendingPredictions,
  scoreOverIdempotent,
  voidUnstartedPredictions,
} from './predictionService.js';

export function mapDbBallToMessage(row: Ball): BallWsMessage {
  const extrasType = row.extrasType;
  const wicketType = row.wicketType;
  const scoreboard = row.scoreboard as unknown as ScoreboardSnapshot;

  return {
    type: 'ball',
    id: row.id,
    matchId: row.matchId,
    seq: row.seq,
    cycle: row.cycle,
    innings: row.innings,
    over: row.over,
    ballInOver: row.ballInOver,
    isLegal: row.isLegal,
    runsBatter: row.runsBatter,
    runsExtras: row.runsExtras,
    totalRuns: row.totalRuns,
    extrasType,
    extras:
      extrasType !== null ? { type: extrasType, runs: row.runsExtras } : null,
    isBoundaryFour: row.isBoundaryFour,
    isBoundarySix: row.isBoundarySix,
    isWicket: row.isWicket,
    wicketType,
    dismissedPlayer: row.dismissedPlayer,
    wicket: {
      isWicket: row.isWicket,
      wicketType,
      dismissedPlayer: row.dismissedPlayer,
    },
    battingTeam: row.battingTeam,
    bowlingTeam: row.bowlingTeam,
    striker: row.striker,
    nonStriker: row.nonStriker,
    bowler: row.bowler,
    commentary: row.commentary,
    scoreboard,
    createdAt: row.createdAt.toISOString(),
  };
}

class StaleMatchStateError extends Error {
  constructor() {
    super('Match state out of date with database');
  }
}

export interface MatchSimulatorOptions {
  pubSub?: BallPubSub;
  commentary?: CommentaryWorker;
}

export class MatchSimulator {
  private readonly states = new Map<string, MatchEngineState>();
  private readonly rebuilds = new Map<string, Promise<MatchEngineState>>();
  private readonly queues = new Map<string, Promise<unknown>>();
  private readonly pubSub: BallPubSub;
  private readonly commentary: CommentaryWorker;
  private demoTimer: NodeJS.Timeout | null = null;
  private isLoopActive = false;

  constructor(options: MatchSimulatorOptions = {}) {
    this.pubSub = options.pubSub ?? ballPubSub;
    this.commentary = options.commentary ?? commentaryWorker;
  }

  private enqueue<T>(matchId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(matchId) ?? Promise.resolve();
    const next = previous.then(task);
    const tail = next.catch(() => undefined);
    this.queues.set(matchId, tail);
    void tail.finally(() => {
      if (this.queues.get(matchId) === tail) {
        this.queues.delete(matchId);
      }
    });
    return next;
  }

  public runExclusive<T>(matchId: string, task: () => Promise<T>): Promise<T> {
    return this.enqueue(matchId, task);
  }

  public clearCache(matchId?: string): void {
    if (matchId) {
      this.states.delete(matchId);
    } else {
      this.states.clear();
    }
  }

  public loadAndRebuildState(matchId: string): Promise<MatchEngineState> {
    const inFlight = this.rebuilds.get(matchId);
    if (inFlight) {
      return inFlight;
    }

    const rebuild = this.rebuildStateFromDatabase(matchId);
    this.rebuilds.set(matchId, rebuild);
    const cleanup = (): void => {
      if (this.rebuilds.get(matchId) === rebuild) {
        this.rebuilds.delete(matchId);
      }
    };
    void rebuild.then(cleanup, cleanup);
    return rebuild;
  }

  private async rebuildStateFromDatabase(
    matchId: string,
  ): Promise<MatchEngineState> {
    const match = await prisma.match.findUnique({
      where: { id: matchId },
    });

    if (!match) {
      throw new NotFoundError('Match not found');
    }

    const config: MatchTeamsConfig = {
      matchId: match.id,
      oversPerInnings: match.oversPerInnings,
      teamAName: match.teamAName,
      teamAShort: match.teamAShort,
      teamAPlayers: playerSchema.array().parse(match.teamAPlayers),
      teamBName: match.teamBName,
      teamBShort: match.teamBShort,
      teamBPlayers: playerSchema.array().parse(match.teamBPlayers),
    };

    const storedBalls = await prisma.ball.findMany({
      where: {
        matchId: match.id,
        cycle: match.currentCycle,
      },
      orderBy: { seq: 'asc' },
      select: {
        seq: true,
        cycle: true,
        innings: true,
        runsBatter: true,
        runsExtras: true,
        extrasType: true,
        isWicket: true,
        wicketType: true,
        dismissedPlayer: true,
        commentary: true,
      },
    });

    const rebuilt = rebuildStateFromBalls(
      config,
      match.lastSeq,
      match.currentCycle,
      storedBalls,
    );

    this.states.set(match.id, rebuilt);
    await reconcilePendingPredictions(match.id);
    return rebuilt;
  }

  public async getScoreboard(matchId: string): Promise<ScoreboardSnapshot> {
    const existing = this.states.get(matchId);
    if (existing) {
      return toScoreboardSnapshot(existing);
    }
    const rebuilt = await this.loadAndRebuildState(matchId);
    return toScoreboardSnapshot(rebuilt);
  }

  public async bowlOne(
    matchId: string,
    customDelivery?: DeliveryInput,
  ): Promise<BallWsMessage> {
    return this.enqueue(matchId, async () => {
      const maxAttempts = 3;
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        const currentState =
          this.states.get(matchId) ?? (await this.loadAndRebuildState(matchId));

        const delivery = customDelivery ?? generateRealisticDelivery();
        const { nextState, ball } = applyDelivery(currentState, delivery);

        try {
          const { createdBall, resultEvent } = await prisma.$transaction(
            async (tx) => {
              const dbMatch = await tx.match.findUnique({
                where: { id: matchId },
                select: { lastSeq: true },
              });
              if (!dbMatch) {
                throw new NotFoundError('Match not found');
              }
              if (dbMatch.lastSeq !== currentState.lastSeq) {
                throw new StaleMatchStateError();
              }

              const created = await tx.ball.create({
                data: {
                  matchId: ball.matchId,
                  seq: ball.seq,
                  cycle: ball.cycle,
                  innings: ball.innings,
                  over: ball.over,
                  ballInOver: ball.ballInOver,
                  isLegal: ball.isLegal,
                  runsBatter: ball.runsBatter,
                  runsExtras: ball.runsExtras,
                  totalRuns: ball.totalRuns,
                  extrasType: ball.extrasType,
                  isBoundaryFour: ball.isBoundaryFour,
                  isBoundarySix: ball.isBoundarySix,
                  isWicket: ball.isWicket,
                  wicketType: ball.wicketType,
                  dismissedPlayer: ball.dismissedPlayer,
                  battingTeam: ball.battingTeam,
                  bowlingTeam: ball.bowlingTeam,
                  striker: ball.striker,
                  nonStriker: ball.nonStriker,
                  bowler: ball.bowler,
                  commentary: ball.commentary,
                  scoreboard: ball.scoreboard as unknown as Prisma.InputJsonValue,
                },
              });

              await tx.match.update({
                where: { id: matchId },
                data: {
                  lastSeq: ball.seq,
                  currentCycle: nextState.cycle,
                  currentInnings: nextState.innings,
                },
              });

              let scoredResult: PredictionResultWsMessage | null = null;
              const overEnded =
                ball.isLegal && ball.scoreboard.legalBalls % 6 === 0;
              if (overEnded || ball.scoreboard.isInningsComplete) {
                scoredResult = await scoreOverIdempotent(tx, {
                  matchId,
                  cycle: ball.cycle,
                  innings: ball.innings,
                  over: ball.over,
                });
              }

              if (ball.scoreboard.isInningsComplete) {
                await voidUnstartedPredictions(tx, {
                  matchId,
                  cycle: ball.cycle,
                  innings: ball.innings,
                  lastStartedOver: ball.over,
                });
              }

              return { createdBall: created, resultEvent: scoredResult };
            },
          );

          this.states.set(matchId, nextState);

          const message = mapDbBallToMessage(createdBall);
          try {
            await this.pubSub.publish(message);
          } catch (err) {
            // The ball is already durable in PostgreSQL; hubs recover missed
            // seqs from the database on the next dispatch or reconnect.
            console.error(
              '[simulator] Failed to publish ball; durable catch-up will recover:',
              err instanceof Error ? err.message : err,
            );
          }

          const rosterNames = new Set<string>([
            ...nextState.teamAPlayers.map((p) => p.name),
            ...nextState.teamBPlayers.map((p) => p.name),
          ]);
          this.commentary.enqueue(message, rosterNames);

          try {
            await publishPredictionUpdatesAfterBall({
              matchId,
              ball: message,
              oversPerInnings: nextState.oversPerInnings,
              resultEvent,
            });
          } catch (err) {
            console.error(
              '[simulator] Failed to publish prediction updates:',
              err instanceof Error ? err.message : err,
            );
          }

          if (message.isWicket && this.isLoopActive) {
            void sendWicketPushNotifications(message).catch((err: unknown) => {
              console.error('[push] Failed to send wicket push:', err);
            });
          }

          if (message.scoreboard.isInningsComplete) {
            void generateInningsSummaryIfNeeded({
              matchId,
              cycle: message.cycle,
              innings: message.innings === 2 ? 2 : 1,
              pubSub: this.pubSub,
            }).catch((err: unknown) => {
              console.error('[summary] Failed to generate innings summary:', err);
            });
          }

          if (nextState.cycle > message.cycle) {
            const pruneBeforeCycle =
              nextState.cycle - getEnv().MAX_RETAINED_CYCLES;
            if (pruneBeforeCycle > 0) {
              void this.pruneOldCycles(matchId, pruneBeforeCycle).catch(
                (err: unknown) => {
                  console.error('[simulator] Failed to prune old cycles:', err);
                },
              );
            }
          }

          return message;
        } catch (err) {
          const isSeqConflict =
            err instanceof StaleMatchStateError ||
            (err instanceof Prisma.PrismaClientKnownRequestError &&
              err.code === 'P2002');
          if (isSeqConflict && attempt < maxAttempts) {
            this.states.delete(matchId);
            await this.loadAndRebuildState(matchId);
            continue;
          }
          throw err;
        }
      }

      throw new Error('Failed to bowl delivery after conflict retries');
    });
  }

  public async startDemoLoop(intervalMs?: number): Promise<void> {
    if (this.isLoopActive) {
      return;
    }

    const env = getEnv();
    const delayMs = Math.min(
      3000,
      Math.max(100, intervalMs ?? env.SIMULATOR_INTERVAL_MS),
    );

    const demoMatch = await prisma.match.findUnique({
      where: { id: 'demo' },
      select: { id: true },
    });

    if (!demoMatch) {
      console.warn('[simulator] Match "demo" not found; simulator not started');
      return;
    }

    await this.loadAndRebuildState('demo');
    await prisma.match.update({
      where: { id: 'demo' },
      data: { isSimulatorRunning: true },
    });

    this.isLoopActive = true;
    console.log(
      `[simulator] Started demo loop (interval=${String(delayMs)}ms)`,
    );

    const scheduleNext = (): void => {
      if (!this.isLoopActive) {
        return;
      }
      this.demoTimer = setTimeout(() => {
        void this.bowlOne('demo')
          .catch((err: unknown) => {
            console.error('[simulator] Failed to bowl demo delivery:', err);
          })
          .finally(() => {
            scheduleNext();
          });
      }, delayMs);
    };

    scheduleNext();
  }

  public async stopDemoLoop(): Promise<void> {
    this.isLoopActive = false;
    if (this.demoTimer) {
      clearTimeout(this.demoTimer);
      this.demoTimer = null;
    }

    const pendingDemo = this.queues.get('demo');
    if (pendingDemo) {
      await pendingDemo.catch(() => undefined);
    }

    await prisma.match
      .updateMany({
        where: { id: 'demo' },
        data: { isSimulatorRunning: false },
      })
      .catch(() => undefined);
  }

  private async pruneOldCycles(
    matchId: string,
    maxCycleInclusive: number,
  ): Promise<void> {
    const recentChats = await prisma.chatMessage.findMany({
      where: { matchId },
      orderBy: { createdAt: 'desc' },
      take: 500,
      select: { id: true },
    });
    const keepChatIds = recentChats.map((c) => c.id);

    await prisma.$transaction([
      prisma.ball.deleteMany({
        where: {
          matchId,
          cycle: { lte: maxCycleInclusive },
        },
      }),
      prisma.prediction.deleteMany({
        where: {
          matchId,
          cycle: { lte: maxCycleInclusive },
        },
      }),
      ...(keepChatIds.length >= 500
        ? [
            prisma.chatMessage.deleteMany({
              where: {
                matchId,
                id: { notIn: keepChatIds },
              },
            }),
          ]
        : []),
    ]);
  }
}

export const matchSimulator = new MatchSimulator();
