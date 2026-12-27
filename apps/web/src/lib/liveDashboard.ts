import type { BallWsMessage, MatchDto } from '@krikbuzz/shared';
import type { ConnectionStatus } from '../hooks/useLiveMatch';
import { computeReconnectDelay } from './reconnect';
import { buildMatchWsUrl } from './wsUrl';

const FATAL_CLOSE_CODES = new Set([4000, 4001, 4004]);
const STALE_SINCE_CLOSE_CODE = 4009;

export function applyBallToMatches(
  matches: MatchDto[],
  ball: BallWsMessage,
): MatchDto[] {
  const index = matches.findIndex((m) => m.id === ball.matchId);
  if (index === -1) {
    return matches;
  }

  const target = matches[index];
  if (!target) {
    return matches;
  }

  const currentSeq = Math.max(target.lastSeq, target.scoreboard.lastSeq);
  if (ball.seq <= currentSeq) {
    return matches;
  }

  const updatedMatch: MatchDto = {
    ...target,
    lastSeq: ball.seq,
    currentCycle: ball.cycle,
    currentInnings: ball.innings,
    scoreboard: ball.scoreboard,
  };

  const next = matches.slice();
  next[index] = updatedMatch;
  return next;
}

/**
 * Merges a REST snapshot into live state without letting a slightly stale
 * response overwrite newer scoreboard data already received over WebSocket.
 */
const MAX_STALE_SERVER_SEQ_LAG = 2;

export function mergeMatchesWithServer(
  previous: MatchDto[],
  fresh: MatchDto[],
): MatchDto[] {
  const previousById = new Map(previous.map((match) => [match.id, match]));
  return fresh.map((match) => {
    const existing = previousById.get(match.id);
    if (!existing) {
      return match;
    }
    const existingSeq = Math.max(existing.lastSeq, existing.scoreboard.lastSeq);
    const freshSeq = Math.max(match.lastSeq, match.scoreboard.lastSeq);
    if (
      existingSeq > freshSeq &&
      existingSeq - freshSeq <= MAX_STALE_SERVER_SEQ_LAG
    ) {
      // Only a small lag (REST snapshot racing a live frame): keep live data.
      return {
        ...match,
        lastSeq: existing.lastSeq,
        currentCycle: existing.currentCycle,
        currentInnings: existing.currentInnings,
        scoreboard: existing.scoreboard,
      };
    }
    // A large backwards jump means the server reset; trust the fresh snapshot.
    return match;
  });
}

export interface WsLike {
  readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  close: () => void;
}

export interface DashboardStreamOptions {
  matchId: string;
  initialSeq: number;
  buildUrl?: (matchId: string, since: number) => string;
  createSocket?: (url: string) => WsLike;
  isOnline?: () => boolean;
  onBall: (ball: BallWsMessage) => void;
  onStatusChange?: (status: ConnectionStatus) => void;
  onFatalError?: (code: number) => void;
}

function defaultBuildUrl(matchId: string, since: number): string {
  return buildMatchWsUrl(matchId, since > 0 ? since : null);
}

function getCloseCode(ev: unknown): number | null {
  if (typeof ev === 'object' && ev !== null && 'code' in ev) {
    const code = (ev as { code?: unknown }).code;
    return typeof code === 'number' ? code : null;
  }
  return null;
}

export class DashboardMatchStream {
  private readonly matchId: string;
  private lastSeq: number;
  private readonly buildUrl: (matchId: string, since: number) => string;
  private readonly createSocket: (url: string) => WsLike;
  private readonly isOnline: () => boolean;
  private readonly onBall: (ball: BallWsMessage) => void;
  private readonly onStatusChange?: (status: ConnectionStatus) => void;
  private readonly onFatalError?: (code: number) => void;

  private ws: WsLike | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
  private gapRecoveryAttempted = false;
  private disposed = false;

  constructor(options: DashboardStreamOptions) {
    this.matchId = options.matchId;
    this.lastSeq = options.initialSeq;
    this.buildUrl = options.buildUrl ?? defaultBuildUrl;
    this.createSocket =
      options.createSocket ??
      ((url: string) => new WebSocket(url) as unknown as WsLike);
    this.isOnline =
      options.isOnline ??
      (() => (typeof navigator === 'undefined' ? true : navigator.onLine));
    this.onBall = options.onBall;
    this.onStatusChange = options.onStatusChange;
    this.onFatalError = options.onFatalError;
  }

  public start(): void {
    if (this.disposed) return;
    this.connect();
  }

  public reconnectNow(): void {
    if (this.disposed) return;
    if (!this.isOnline()) {
      this.onStatusChange?.('Offline');
      return;
    }
    this.clearReconnectTimer();
    this.attempt = 0;
    if (this.ws && this.ws.readyState <= 1) {
      return;
    }
    this.connect();
  }

  public handleOffline(): void {
    this.clearReconnectTimer();
    this.closeSocket();
    this.onStatusChange?.('Offline');
  }

  /**
   * Aligns the stream cursor with a fresh REST snapshot. If the server's
   * sequence went backwards (database reset/reseed), the stream reconnects
   * from scratch instead of waiting forever for a higher seq.
   */
  public syncServerSeq(seq: number): void {
    if (this.disposed || seq <= 0 || seq === this.lastSeq) return;
    if (seq > this.lastSeq) {
      this.lastSeq = seq;
      this.gapRecoveryAttempted = false;
      return;
    }
    this.lastSeq = 0;
    this.gapRecoveryAttempted = false;
    this.attempt = 0;
    this.clearReconnectTimer();
    this.closeSocket();
    if (this.isOnline()) {
      this.onStatusChange?.('Reconnecting');
      this.scheduleReconnect(0);
    } else {
      this.onStatusChange?.('Offline');
    }
  }

  public getLastSeq(): number {
    return this.lastSeq;
  }

  public dispose(): void {
    this.disposed = true;
    this.clearReconnectTimer();
    this.closeSocket();
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private scheduleReconnect(delayMs: number): void {
    if (this.disposed) return;
    this.clearReconnectTimer();
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delayMs);
  }

  private triggerCatchUp(): void {
    this.clearReconnectTimer();
    this.closeSocket();
    this.onStatusChange?.('Reconnecting');
    this.scheduleReconnect(25);
  }

  private closeSocket(): void {
    if (!this.ws) return;
    const socket = this.ws;
    this.ws = null;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
    try {
      socket.close();
    } catch {
      // Ignore close errors
    }
  }

  private connect(): void {
    if (this.disposed) return;
    if (!this.isOnline()) {
      this.onStatusChange?.('Offline');
      return;
    }

    this.closeSocket();
    this.onStatusChange?.('Reconnecting');

    const url = this.buildUrl(this.matchId, this.lastSeq);
    const socket = this.createSocket(url);
    this.ws = socket;

    socket.onopen = () => {
      if (this.disposed || this.ws !== socket) return;
      this.attempt = 0;
      this.onStatusChange?.('Live');
    };

    socket.onmessage = (event) => {
      if (this.disposed || this.ws !== socket) return;
      try {
        const text =
          typeof event.data === 'string' ? event.data : String(event.data);
        const parsed = JSON.parse(text) as { type?: string; seq?: number };
        if (parsed.type !== 'ball' || typeof parsed.seq !== 'number') {
          return;
        }
        if (parsed.seq <= this.lastSeq) {
          return;
        }
        if (parsed.seq > this.lastSeq + 1) {
          if (!this.gapRecoveryAttempted) {
            // A live frame skipped at least one seq. Reconnect with `since`
            // so the hub replays the durable PostgreSQL log in order.
            this.gapRecoveryAttempted = true;
            this.triggerCatchUp();
            return;
          }
          // Retention may have pruned the missing seqs; accept the jump.
        }
        this.gapRecoveryAttempted = false;
        this.lastSeq = parsed.seq;
        this.onBall(parsed as BallWsMessage);
      } catch {
        // Ignore malformed frames
      }
    };

    socket.onerror = () => {
      try {
        socket.close();
      } catch {
        // Ignore
      }
    };

    socket.onclose = (ev) => {
      if (this.disposed || this.ws !== socket) return;
      this.ws = null;
      const code = getCloseCode(ev);

      if (code === STALE_SINCE_CLOSE_CODE) {
        this.lastSeq = 0;
        this.gapRecoveryAttempted = false;
        this.onStatusChange?.('Reconnecting');
        this.scheduleReconnect(0);
        return;
      }

      if (code !== null && FATAL_CLOSE_CODES.has(code)) {
        this.onStatusChange?.('Offline');
        this.onFatalError?.(code);
        return;
      }

      if (!this.isOnline()) {
        this.onStatusChange?.('Offline');
        return;
      }
      this.onStatusChange?.('Reconnecting');
      const delay = computeReconnectDelay(this.attempt);
      this.attempt += 1;
      this.scheduleReconnect(delay);
    };
  }
}
