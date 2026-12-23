import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';
import { getEnv } from '../config/env.js';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, '-inf', now - windowMs)
local count = redis.call('ZCARD', key)
if count >= limit then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local retryAfterMs = windowMs
  if oldest[2] then
    retryAfterMs = math.max(1, (tonumber(oldest[2]) + windowMs) - now)
  end
  return {0, count, retryAfterMs}
end

redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, windowMs)
return {1, count + 1, 0}
`;

class InMemorySlidingWindow {
  private readonly buckets = new Map<string, number[]>();

  public check(
    key: string,
    limit: number,
    windowMs: number,
    now = Date.now(),
  ): RateLimitResult {
    const cutoff = now - windowMs;
    const existing = this.buckets.get(key) ?? [];
    const active = existing.filter((ts) => ts > cutoff);

    if (active.length >= limit) {
      const oldest = active[0] ?? now;
      const retryAfterMs = Math.max(1, oldest + windowMs - now);
      this.buckets.set(key, active);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
      };
    }

    active.push(now);
    this.buckets.set(key, active);
    return {
      allowed: true,
      remaining: Math.max(0, limit - active.length),
      retryAfterSeconds: 0,
    };
  }

  public clear(): void {
    this.buckets.clear();
  }
}

export class SlidingWindowRateLimiter {
  private redis: Redis | null = null;
  private redisAvailable = false;
  private connectAttempted = false;
  private readonly fallback = new InMemorySlidingWindow();

  private async ensureRedis(): Promise<Redis | null> {
    if (this.redisAvailable && this.redis) {
      return this.redis;
    }
    if (this.connectAttempted) {
      return null;
    }
    this.connectAttempted = true;

    const env = getEnv();
    const client = new Redis(env.REDIS_URL, {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 500,
      retryStrategy: () => null,
    });

    client.on('error', () => {
      this.redisAvailable = false;
    });

    try {
      await client.connect();
      await client.ping();
      this.redis = client;
      this.redisAvailable = true;
      return client;
    } catch {
      client.disconnect();
      this.redisAvailable = false;
      return null;
    }
  }

  public async consume(
    key: string,
    limit: number,
    windowMs: number,
  ): Promise<RateLimitResult> {
    const client = await this.ensureRedis();
    if (client && this.redisAvailable) {
      try {
        const now = Date.now();
        const member = `${String(now)}:${randomUUID()}`;
        const raw = (await client.eval(
          SLIDING_WINDOW_LUA,
          1,
          key,
          String(now),
          String(windowMs),
          String(limit),
          member,
        )) as [number, number, number];

        const allowed = raw[0] === 1;
        const count = raw[1];
        const retryAfterMs = raw[2];

        return {
          allowed,
          remaining: allowed ? Math.max(0, limit - count) : 0,
          retryAfterSeconds: allowed ? 0 : Math.ceil(retryAfterMs / 1000),
        };
      } catch {
        this.redisAvailable = false;
      }
    }

    return this.fallback.check(key, limit, windowMs);
  }

  public resetInMemory(): void {
    this.fallback.clear();
  }

  public async close(): Promise<void> {
    if (this.redis) {
      await this.redis.quit().catch(() => undefined);
      this.redis = null;
      this.redisAvailable = false;
    }
  }
}

export const chatRateLimiter = new SlidingWindowRateLimiter();
