import type { BallWsMessage, MatchDto } from '@krikbuzz/shared';
import type { ConnectionStatus } from '../hooks/useLiveMatch';

const BASE_BACKOFF_MS = 500;
const MAX_BACKOFF_MS = 15_000;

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
}

function defaultBuildUrl(matchId: string, since: number): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const params = new URLSearchParams({ matchId });
  if (since > 0) {
    params.set('since', String(since));
  }
  return `${protocol}//${window.location.host}/ws?${params.toString()}`;
}

export class DashboardMatchStream {
  private readonly matchId: string;
  private lastSeq: number;
  private readonly buildUrl: (matchId: string, since: number) => string;
  private readonly createSocket: (url: string) => WsLike;
  private readonly isOnline: () => boolean;
  private readonly onBall: (ball: BallWsMessage) => void;
  private readonly onStatusChange?: (status: ConnectionStatus) => void;

  private ws: WsLike | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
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
        if (
          parsed.type === 'ball' &&
          typeof parsed.seq === 'number' &&
          parsed.seq > this.lastSeq
        ) {
          this.lastSeq = parsed.seq;
          this.onBall(parsed as BallWsMessage);
        }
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

    socket.onclose = () => {
      if (this.disposed || this.ws !== socket) return;
      this.ws = null;
      if (!this.isOnline()) {
        this.onStatusChange?.('Offline');
        return;
      }
      this.onStatusChange?.('Reconnecting');
      const exp = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** this.attempt);
      const jitter = Math.floor(Math.random() * 250);
      this.attempt += 1;
      this.clearReconnectTimer();
      this.reconnectTimer = setTimeout(() => {
        this.connect();
      }, exp + jitter);
    };
  }
}
