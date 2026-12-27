import { randomUUID } from 'node:crypto';
import { Redis } from 'ioredis';

const RENEW_LUA = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("PEXPIRE", KEYS[1], ARGV[2])
end
return 0
`;

const RELEASE_LUA = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0
`;

export interface LeaderLockBackend {
  tryAcquire(key: string, owner: string, ttlMs: number): Promise<boolean>;
  renew(key: string, owner: string, ttlMs: number): Promise<boolean>;
  release(key: string, owner: string): Promise<boolean>;
  close?(): Promise<void>;
}

export class RedisLeaderLockBackend implements LeaderLockBackend {
  private readonly redis: Redis;

  constructor(redisUrl: string) {
    this.redis = new Redis(redisUrl, {
      maxRetriesPerRequest: 2,
      retryStrategy: (times) => Math.min(2000, times * 200),
    });
    this.redis.on('error', (err) => {
      console.error('[leader] Redis error:', err.message);
    });
  }

  public async tryAcquire(
    key: string,
    owner: string,
    ttlMs: number,
  ): Promise<boolean> {
    const res = await this.redis.set(key, owner, 'PX', ttlMs, 'NX');
    return res === 'OK';
  }

  public async renew(
    key: string,
    owner: string,
    ttlMs: number,
  ): Promise<boolean> {
    const res = await this.redis.eval(
      RENEW_LUA,
      1,
      key,
      owner,
      String(ttlMs),
    );
    return Number(res) === 1;
  }

  public async release(key: string, owner: string): Promise<boolean> {
    const res = await this.redis.eval(RELEASE_LUA, 1, key, owner);
    return Number(res) === 1;
  }

  public async close(): Promise<void> {
    await this.redis.quit().catch(() => undefined);
  }
}

export class InMemoryLeaderLockBackend implements LeaderLockBackend {
  private readonly locks = new Map<string, { owner: string; expiresAt: number }>();

  public tryAcquire(
    key: string,
    owner: string,
    ttlMs: number,
  ): Promise<boolean> {
    const now = Date.now();
    const existing = this.locks.get(key);
    if (existing && existing.expiresAt > now) {
      return Promise.resolve(false);
    }
    this.locks.set(key, { owner, expiresAt: now + ttlMs });
    return Promise.resolve(true);
  }

  public renew(key: string, owner: string, ttlMs: number): Promise<boolean> {
    const now = Date.now();
    const existing = this.locks.get(key);
    if (!existing || existing.expiresAt <= now || existing.owner !== owner) {
      return Promise.resolve(false);
    }
    existing.expiresAt = now + ttlMs;
    return Promise.resolve(true);
  }

  public release(key: string, owner: string): Promise<boolean> {
    const existing = this.locks.get(key);
    if (!existing || existing.owner !== owner) {
      return Promise.resolve(false);
    }
    this.locks.delete(key);
    return Promise.resolve(true);
  }
}

export interface LeaderElectorOptions {
  lockKey?: string;
  ttlMs?: number;
  renewIntervalMs?: number;
  acquireIntervalMs?: number;
  backend: LeaderLockBackend;
  onBecomeLeader: () => Promise<void> | void;
  onLoseLeadership: () => Promise<void> | void;
}

export class LeaderElector {
  public readonly instanceId = randomUUID();
  private readonly lockKey: string;
  private readonly ttlMs: number;
  private readonly renewIntervalMs: number;
  private readonly acquireIntervalMs: number;
  private readonly backend: LeaderLockBackend;
  private readonly onBecomeLeader: () => Promise<void> | void;
  private readonly onLoseLeadership: () => Promise<void> | void;

  private isLeaderState = false;
  private stopped = false;
  private timer: NodeJS.Timeout | null = null;
  private inFlight: Promise<void> | null = null;

  constructor(options: LeaderElectorOptions) {
    this.lockKey = options.lockKey ?? 'krikbuzz:leader:demo';
    this.ttlMs = options.ttlMs ?? 5000;
    this.renewIntervalMs =
      options.renewIntervalMs ?? Math.max(500, Math.floor(this.ttlMs / 3));
    this.acquireIntervalMs =
      options.acquireIntervalMs ?? Math.max(500, Math.floor(this.ttlMs / 3));
    this.backend = options.backend;
    this.onBecomeLeader = options.onBecomeLeader;
    this.onLoseLeadership = options.onLoseLeadership;
  }

  public isLeader(): boolean {
    return this.isLeaderState;
  }

  public start(): void {
    if (this.timer || this.inFlight) {
      return;
    }
    this.stopped = false;
    void this.tick();
  }

  public async stop(releaseLock = true): Promise<void> {
    this.stopped = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.inFlight) {
      await this.inFlight.catch(() => undefined);
    }
    if (this.isLeaderState) {
      this.isLeaderState = false;
      await this.onLoseLeadership();
      if (releaseLock) {
        await this.backend
          .release(this.lockKey, this.instanceId)
          .catch(() => undefined);
      }
    }
  }

  private scheduleNext(): void {
    if (this.stopped) {
      return;
    }
    const delay = this.isLeaderState
      ? this.renewIntervalMs
      : this.acquireIntervalMs;
    this.timer = setTimeout(() => {
      void this.tick();
    }, delay);
  }

  private async tick(): Promise<void> {
    if (this.stopped) {
      return;
    }

    const work = (async () => {
      try {
        if (this.isLeaderState) {
          const renewed = await this.backend.renew(
            this.lockKey,
            this.instanceId,
            this.ttlMs,
          );
          if (!renewed) {
            this.isLeaderState = false;
            await this.onLoseLeadership();
          }
        } else {
          const acquired = await this.backend.tryAcquire(
            this.lockKey,
            this.instanceId,
            this.ttlMs,
          );
          if (acquired && !this.stopped) {
            this.isLeaderState = true;
            await this.onBecomeLeader();
          }
        }
      } catch (err) {
        console.error('[leader] Election tick error:', err);
        if (this.isLeaderState) {
          this.isLeaderState = false;
          await this.onLoseLeadership();
        }
      } finally {
        this.scheduleNext();
      }
    })();

    this.inFlight = work;
    await work;
    this.inFlight = null;
  }
}
