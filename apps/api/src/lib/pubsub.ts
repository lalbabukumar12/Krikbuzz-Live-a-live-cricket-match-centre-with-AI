import { EventEmitter } from 'node:events';
import type { BallWsMessage, MatchWsEvent } from '@krikbuzz/shared';
import { Redis } from 'ioredis';
import { getEnv } from '../config/env.js';
import { matchEventBus } from './eventBus.js';

export type BallPubSubListener = (ball: BallWsMessage) => void;
export type MatchEventPubSubListener = (event: MatchWsEvent) => void;

export interface BallPubSub {
  publish(ball: BallWsMessage): Promise<void> | void;
  publishEvent(event: MatchWsEvent): Promise<void> | void;
  subscribe(matchId: string, listener: BallPubSubListener): () => void;
  subscribeEvents(
    matchId: string,
    listener: MatchEventPubSubListener,
  ): () => void;
  onReconnect?(listener: () => void): () => void;
  close?(): Promise<void>;
}

export class InMemoryBallPubSub implements BallPubSub {
  public publish(ball: BallWsMessage): void {
    matchEventBus.emitBall(ball);
  }

  public publishEvent(event: MatchWsEvent): void {
    matchEventBus.emitEvent(event);
  }

  public subscribe(matchId: string, listener: BallPubSubListener): () => void {
    return matchEventBus.onBall(matchId, listener);
  }

  public subscribeEvents(
    matchId: string,
    listener: MatchEventPubSubListener,
  ): () => void {
    return matchEventBus.onEvent(matchId, listener);
  }
}

/**
 * Publishes an event without letting a transient broker failure (e.g. Redis
 * blip) fail the request or mutation that produced it. Durable readers recover
 * missed balls from PostgreSQL, and clients refresh over REST on reconnect.
 */
export async function safePublishEvent(
  pubSub: BallPubSub,
  event: MatchWsEvent,
): Promise<boolean> {
  try {
    await pubSub.publishEvent(event);
    return true;
  } catch (err) {
    console.error(
      `[pubsub] Failed to publish ${event.type} for match ${event.matchId}:`,
      err instanceof Error ? err.message : err,
    );
    return false;
  }
}

const CHANNEL_PREFIX = 'krikbuzz:match:';

class RedisBallPubSub implements BallPubSub {
  private readonly pub: Redis;
  private readonly sub: Redis;
  private readonly emitter = new EventEmitter();
  private readonly subscribedChannels = new Set<string>();
  private hasConnectedOnce = false;

  constructor(redisUrl: string) {
    this.emitter.setMaxListeners(200);
    this.pub = new Redis(redisUrl, {
      maxRetriesPerRequest: 3,
      retryStrategy: (times) => Math.min(2000, times * 200),
    });
    this.sub = new Redis(redisUrl, {
      maxRetriesPerRequest: null,
      retryStrategy: (times) => Math.min(2000, times * 200),
    });

    this.pub.on('error', (err) => {
      console.error('[pubsub] Redis pub error:', err.message);
    });
    this.sub.on('error', (err) => {
      console.error('[pubsub] Redis sub error:', err.message);
    });

    this.sub.on('ready', () => {
      if (this.hasConnectedOnce) {
        for (const channel of this.subscribedChannels) {
          void this.sub.subscribe(channel).catch(() => undefined);
        }
        this.emitter.emit('reconnect');
      }
      this.hasConnectedOnce = true;
    });

    this.sub.on('message', (channel, rawMessage) => {
      if (!channel.startsWith(CHANNEL_PREFIX)) {
        return;
      }
      const matchId = channel.slice(CHANNEL_PREFIX.length);
      try {
        const event = JSON.parse(rawMessage) as MatchWsEvent;
        this.emitter.emit(`event:${matchId}`, event);
        if (event.type === 'ball') {
          this.emitter.emit(`ball:${matchId}`, event);
        }
      } catch {
        // Ignore malformed pub/sub frames
      }
    });
  }

  public async publish(ball: BallWsMessage): Promise<void> {
    await this.publishEvent(ball);
  }

  public async publishEvent(event: MatchWsEvent): Promise<void> {
    const channel = `${CHANNEL_PREFIX}${event.matchId}`;
    await this.pub.publish(channel, JSON.stringify(event));
  }

  public subscribe(matchId: string, listener: BallPubSubListener): () => void {
    const channel = `${CHANNEL_PREFIX}${matchId}`;
    this.ensureSubscribed(channel);
    const key = `ball:${matchId}`;
    this.emitter.on(key, listener);
    return () => {
      this.emitter.off(key, listener);
      this.cleanupChannelIfUnused(matchId, channel);
    };
  }

  public subscribeEvents(
    matchId: string,
    listener: MatchEventPubSubListener,
  ): () => void {
    const channel = `${CHANNEL_PREFIX}${matchId}`;
    this.ensureSubscribed(channel);
    const key = `event:${matchId}`;
    this.emitter.on(key, listener);
    return () => {
      this.emitter.off(key, listener);
      this.cleanupChannelIfUnused(matchId, channel);
    };
  }

  public onReconnect(listener: () => void): () => void {
    this.emitter.on('reconnect', listener);
    return () => {
      this.emitter.off('reconnect', listener);
    };
  }

  public async close(): Promise<void> {
    this.subscribedChannels.clear();
    await Promise.all([
      this.sub.quit().catch(() => undefined),
      this.pub.quit().catch(() => undefined),
    ]);
  }

  private ensureSubscribed(channel: string): void {
    if (!this.subscribedChannels.has(channel)) {
      this.subscribedChannels.add(channel);
      void this.sub.subscribe(channel).catch(() => undefined);
    }
  }

  private cleanupChannelIfUnused(matchId: string, channel: string): void {
    const hasBallListeners = this.emitter.listenerCount(`ball:${matchId}`) > 0;
    const hasEventListeners =
      this.emitter.listenerCount(`event:${matchId}`) > 0;
    if (!hasBallListeners && !hasEventListeners) {
      this.subscribedChannels.delete(channel);
      void this.sub.unsubscribe(channel).catch(() => undefined);
    }
  }
}

function createBallPubSub(): BallPubSub {
  const env = getEnv();
  if (env.PUBSUB_DRIVER === 'redis' && env.NODE_ENV !== 'test') {
    return new RedisBallPubSub(env.REDIS_URL);
  }
  return new InMemoryBallPubSub();
}

export const ballPubSub: BallPubSub = createBallPubSub();
