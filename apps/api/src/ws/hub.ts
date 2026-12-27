import type { Server as HttpServer, IncomingMessage } from 'node:http';
import type { BallWsMessage, MatchWsEvent } from '@krikbuzz/shared';
import { WebSocket, WebSocketServer } from 'ws';
import { getEnv } from '../config/env.js';
import { isOriginAllowed, parseAllowedOrigins } from '../lib/origins.js';
import { prisma } from '../lib/prisma.js';
import { ballPubSub, type BallPubSub } from '../lib/pubsub.js';
import { mapDbBallToMessage } from '../services/simulator.js';

export const WS_CLOSE_CODES = {
  MISSING_MATCH_ID: 4000,
  INVALID_SINCE: 4001,
  UNKNOWN_MATCH: 4004,
  SLOW_CLIENT: 4008,
  STALE_SINCE: 4009,
} as const;

const DEFAULT_RECENT_INNINGS_BALLS = 24;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 30_000;
const DEFAULT_MAX_BUFFERED_AMOUNT = 64 * 1024;
const DEFAULT_MAX_CLIENT_BUFFERED_EVENTS = 256;
const DEFAULT_MAX_ROOM_PENDING_EVENTS = 512;

interface BufferedBall {
  seq: number;
  payload: string;
}

interface ClientContext {
  ws: WebSocket;
  matchId: string;
  isAlive: boolean;
  mode: 'buffering' | 'live';
  buffer: BufferedBall[];
  lastSentSeq: number;
  closed: boolean;
}

interface MatchMeta {
  id: string;
  currentCycle: number;
  currentInnings: number;
  lastSeq: number;
}

interface MatchRoom {
  clients: Set<ClientContext>;
  unsubscribe: () => void;
  lastDispatchedSeq: number;
  isRecoveringGap: boolean;
  pendingBallEvents: BallWsMessage[];
  meta: MatchMeta | null;
  metaPromise: Promise<MatchMeta | null> | null;
  recentBalls: BallWsMessage[] | null;
  recentPendingBalls: BallWsMessage[];
  recentLoadPromise: Promise<BallWsMessage[]> | null;
  catchupLoads: Map<number, Promise<BallWsMessage[]>>;
}

export interface WebSocketHubOptions {
  pubSub?: BallPubSub;
  recentInningsBalls?: number;
  heartbeatIntervalMs?: number;
  maxBufferedAmount?: number;
  maxClientBufferedEvents?: number;
  maxRoomPendingEvents?: number;
}

export interface WebSocketHub {
  wss: WebSocketServer;
  close: () => Promise<void>;
}

function parseConnectionParams(req: IncomingMessage): {
  matchId: string | null;
  since: number | null;
  sinceInvalid: boolean;
} {
  const rawUrl = req.url ?? '/';
  const url = new URL(rawUrl, 'http://localhost');
  const matchId = url.searchParams.get('matchId')?.trim() || null;

  if (!url.searchParams.has('since')) {
    return { matchId, since: null, sinceInvalid: false };
  }

  const rawSince = url.searchParams.get('since') ?? '';
  if (!/^\d+$/.test(rawSince)) {
    return { matchId, since: null, sinceInvalid: true };
  }

  const parsedSince = Number.parseInt(rawSince, 10);
  if (!Number.isSafeInteger(parsedSince) || parsedSince < 0) {
    return { matchId, since: null, sinceInvalid: true };
  }

  return { matchId, since: parsedSince, sinceInvalid: false };
}

export function attachWebSocketHub(
  server: HttpServer,
  options: WebSocketHubOptions = {},
): WebSocketHub {
  const pubSub = options.pubSub ?? ballPubSub;
  const recentLimit = options.recentInningsBalls ?? DEFAULT_RECENT_INNINGS_BALLS;
  const heartbeatMs =
    options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;
  const maxBufferedAmount =
    options.maxBufferedAmount ?? DEFAULT_MAX_BUFFERED_AMOUNT;
  const maxClientBufferedEvents =
    options.maxClientBufferedEvents ?? DEFAULT_MAX_CLIENT_BUFFERED_EVENTS;
  const maxRoomPendingEvents =
    options.maxRoomPendingEvents ?? DEFAULT_MAX_ROOM_PENDING_EVENTS;

  const allowedOrigins = parseAllowedOrigins(getEnv().CORS_ORIGIN);
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    verifyClient: (info, done) => {
      if (isOriginAllowed(info.req.headers.origin, allowedOrigins)) {
        done(true);
        return;
      }
      done(false, 403, 'Origin not allowed');
    },
  });
  const rooms = new Map<string, MatchRoom>();

  const sendPayload = (client: ClientContext, payload: string): boolean => {
    if (client.closed || client.ws.readyState !== WebSocket.OPEN) {
      return false;
    }

    if (client.ws.bufferedAmount > maxBufferedAmount) {
      client.closed = true;
      client.ws.close(WS_CLOSE_CODES.SLOW_CLIENT, 'Slow consumer');
      return false;
    }

    client.ws.send(payload);
    return true;
  };

  const removeClient = (client: ClientContext): void => {
    client.closed = true;
    const room = rooms.get(client.matchId);
    if (!room) {
      return;
    }
    room.clients.delete(client);
    if (room.clients.size === 0) {
      room.unsubscribe();
      rooms.delete(client.matchId);
    }
  };

  const recordRecentBall = (room: MatchRoom, ball: BallWsMessage): void => {
    if (room.recentBalls === null) {
      // Only track live balls while a DB seed is in flight; otherwise leave
      // the cache unseeded so the next snapshot query can load full history.
      if (room.recentLoadPromise) {
        if (!room.recentPendingBalls.some((b) => b.seq === ball.seq)) {
          room.recentPendingBalls.push(ball);
          if (room.recentPendingBalls.length > recentLimit) {
            room.recentPendingBalls.splice(
              0,
              room.recentPendingBalls.length - recentLimit,
            );
          }
        }
      }
    } else {
      const last = room.recentBalls[room.recentBalls.length - 1];
      if (!last || last.cycle !== ball.cycle || last.innings !== ball.innings) {
        room.recentBalls = [ball];
      } else if (!room.recentBalls.some((b) => b.seq === ball.seq)) {
        room.recentBalls.push(ball);
      }
      if (room.recentBalls.length > recentLimit) {
        room.recentBalls.splice(0, room.recentBalls.length - recentLimit);
      }
    }
    if (room.meta) {
      room.meta = {
        ...room.meta,
        currentCycle: ball.cycle,
        currentInnings: ball.innings,
        lastSeq: Math.max(room.meta.lastSeq, ball.seq),
      };
    }
  };

  const mergeRecentBalls = (
    room: MatchRoom,
    rows: BallWsMessage[],
  ): BallWsMessage[] => {
    const bySeq = new Map<number, BallWsMessage>();
    for (const ball of room.recentBalls ?? []) {
      bySeq.set(ball.seq, ball);
    }
    for (const ball of rows) {
      bySeq.set(ball.seq, ball);
    }
    for (const ball of room.recentPendingBalls) {
      bySeq.set(ball.seq, ball);
    }
    room.recentPendingBalls = [];
    let merged = Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
    const latest = merged[merged.length - 1];
    if (latest) {
      merged = merged.filter(
        (b) => b.cycle === latest.cycle && b.innings === latest.innings,
      );
    }
    if (merged.length > recentLimit) {
      merged = merged.slice(merged.length - recentLimit);
    }
    room.recentBalls = merged;
    return merged;
  };

  const dispatchToClients = (room: MatchRoom, event: MatchWsEvent): void => {
    if (event.type === 'ball') {
      recordRecentBall(room, event);
    }
    const serialized = JSON.stringify(event);
    for (const client of room.clients) {
      if (client.closed || client.ws.readyState !== WebSocket.OPEN) {
        continue;
      }
      if (event.type === 'ball') {
        if (client.mode === 'buffering') {
          if (client.buffer.length >= maxClientBufferedEvents) {
            client.closed = true;
            client.ws.close(
              WS_CLOSE_CODES.SLOW_CLIENT,
              'Catch-up backlog overflow',
            );
            continue;
          }
          client.buffer.push({ seq: event.seq, payload: serialized });
        } else if (event.seq > client.lastSentSeq) {
          if (sendPayload(client, serialized)) {
            client.lastSentSeq = event.seq;
          }
        }
      } else if (client.mode === 'live') {
        sendPayload(client, serialized);
      }
    }
  };

  const pushPendingEvent = (room: MatchRoom, event: BallWsMessage): void => {
    if (room.pendingBallEvents.length >= maxRoomPendingEvents) {
      room.pendingBallEvents.splice(
        0,
        room.pendingBallEvents.length - maxRoomPendingEvents + 1,
      );
    }
    room.pendingBallEvents.push(event);
  };

  const recoverRoomGap = async (
    matchId: string,
    room: MatchRoom,
  ): Promise<void> => {
    if (room.isRecoveringGap) {
      return;
    }
    room.isRecoveringGap = true;
    try {
      const missing = await prisma.ball.findMany({
        where: {
          matchId,
          seq: { gt: room.lastDispatchedSeq },
        },
        orderBy: { seq: 'asc' },
      });

      for (const row of missing) {
        const msg = mapDbBallToMessage(row);
        if (msg.seq > room.lastDispatchedSeq) {
          room.lastDispatchedSeq = msg.seq;
          dispatchToClients(room, msg);
        }
      }

      room.pendingBallEvents.sort((a, b) => a.seq - b.seq);
      for (const buffered of room.pendingBallEvents) {
        if (buffered.seq > room.lastDispatchedSeq) {
          room.lastDispatchedSeq = buffered.seq;
          dispatchToClients(room, buffered);
        } else if (buffered.seq > 0) {
          // Already delivered by the DB scan above, but a client that was
          // mid-catch-up may still need the frame; per-client lastSentSeq
          // de-duplicates live clients.
          dispatchToClients(room, buffered);
        }
      }
      room.pendingBallEvents.length = 0;
    } catch (err) {
      console.error('[ws] Room gap recovery failed:', err);
    } finally {
      room.isRecoveringGap = false;
    }
  };

  const loadMatchMeta = (
    room: MatchRoom,
    matchId: string,
  ): Promise<MatchMeta | null> => {
    if (room.meta) {
      return Promise.resolve(room.meta);
    }
    if (room.metaPromise) {
      return room.metaPromise;
    }
    const promise = prisma.match
      .findUnique({
        where: { id: matchId },
        select: {
          id: true,
          currentCycle: true,
          currentInnings: true,
          lastSeq: true,
        },
      })
      .then((match) => {
        if (!match) {
          return null;
        }
        room.meta = match;
        room.lastDispatchedSeq = Math.max(
          room.lastDispatchedSeq,
          match.lastSeq,
        );
        return match;
      })
      .finally(() => {
        if (room.metaPromise === promise) {
          room.metaPromise = null;
        }
      });
    room.metaPromise = promise;
    return promise;
  };

  const getRecentBalls = async (
    room: MatchRoom,
    matchId: string,
    meta: MatchMeta,
  ): Promise<BallWsMessage[]> => {
    if (room.recentLoadPromise) {
      return room.recentLoadPromise;
    }
    if (room.recentBalls !== null) {
      return room.recentBalls;
    }

    const promise = prisma.ball
      .findMany({
        where: {
          matchId,
          cycle: meta.currentCycle,
          innings: meta.currentInnings,
        },
        orderBy: { seq: 'desc' },
        take: recentLimit,
      })
      .then((rows) =>
        mergeRecentBalls(room, rows.reverse().map(mapDbBallToMessage)),
      );
    room.recentLoadPromise = promise;
    try {
      return await promise;
    } finally {
      if (room.recentLoadPromise === promise) {
        room.recentLoadPromise = null;
      }
    }
  };

  const loadCatchupRows = (
    room: MatchRoom,
    matchId: string,
    since: number,
  ): Promise<BallWsMessage[]> => {
    const existing = room.catchupLoads.get(since);
    if (existing) {
      return existing;
    }
    const promise = prisma.ball
      .findMany({
        where: { matchId, seq: { gt: since } },
        orderBy: { seq: 'asc' },
      })
      .then((rows) => rows.map(mapDbBallToMessage));
    room.catchupLoads.set(since, promise);
    const cleanup = (): void => {
      if (room.catchupLoads.get(since) === promise) {
        room.catchupLoads.delete(since);
      }
    };
    void promise.then(cleanup, cleanup);
    return promise;
  };

  const getOrCreateRoom = (matchId: string): MatchRoom => {
    const existing = rooms.get(matchId);
    if (existing) {
      return existing;
    }

    const clients = new Set<ClientContext>();
    const room: MatchRoom = {
      clients,
      unsubscribe: () => undefined,
      lastDispatchedSeq: 0,
      isRecoveringGap: false,
      pendingBallEvents: [],
      meta: null,
      metaPromise: null,
      recentBalls: null,
      recentPendingBalls: [],
      recentLoadPromise: null,
      catchupLoads: new Map(),
    };

    room.unsubscribe = pubSub.subscribeEvents(
      matchId,
      (event: MatchWsEvent) => {
        if (event.type !== 'ball') {
          dispatchToClients(room, event);
          return;
        }

        if (room.isRecoveringGap) {
          pushPendingEvent(room, event);
          return;
        }

        if (
          room.lastDispatchedSeq > 0 &&
          event.seq > room.lastDispatchedSeq + 1
        ) {
          pushPendingEvent(room, event);
          void recoverRoomGap(matchId, room);
          return;
        }

        if (event.seq > room.lastDispatchedSeq) {
          room.lastDispatchedSeq = event.seq;
        }
        dispatchToClients(room, event);
      },
    );

    rooms.set(matchId, room);
    return room;
  };

  const unsubscribeReconnect = pubSub.onReconnect?.(() => {
    for (const [matchId, room] of rooms.entries()) {
      if (room.lastDispatchedSeq > 0) {
        void recoverRoomGap(matchId, room);
      }
    }
  });

  const heartbeatTimer = setInterval(() => {
    const heartbeatPayload = JSON.stringify({
      type: 'heartbeat',
      ts: Date.now(),
      intervalMs: heartbeatMs,
    });
    for (const room of rooms.values()) {
      for (const client of room.clients) {
        if (!client.isAlive) {
          removeClient(client);
          client.ws.terminate();
          continue;
        }
        client.isAlive = false;
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.ping();
          if (client.mode === 'live') {
            sendPayload(client, heartbeatPayload);
          }
        }
      }
    }
  }, heartbeatMs);

  wss.on('connection', (ws, req) => {
    const { matchId, since, sinceInvalid } = parseConnectionParams(req);

    if (!matchId) {
      ws.close(WS_CLOSE_CODES.MISSING_MATCH_ID, 'matchId is required');
      return;
    }

    if (sinceInvalid) {
      ws.close(WS_CLOSE_CODES.INVALID_SINCE, 'Invalid since parameter');
      return;
    }

    const client: ClientContext = {
      ws,
      matchId,
      isAlive: true,
      mode: 'buffering',
      buffer: [],
      lastSentSeq: since ?? 0,
      closed: false,
    };

    const room = getOrCreateRoom(matchId);
    room.clients.add(client);

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('close', () => {
      removeClient(client);
    });

    ws.on('error', () => {
      removeClient(client);
    });

    const isClosed = (): boolean => client.closed;

    void (async () => {
      try {
        const meta = await loadMatchMeta(room, matchId);

        if (isClosed()) {
          return;
        }

        if (!meta) {
          removeClient(client);
          ws.close(WS_CLOSE_CODES.UNKNOWN_MATCH, 'Unknown matchId');
          return;
        }

        if (since !== null && since > meta.lastSeq) {
          // The caller's cursor is ahead of the server (e.g. the database was
          // reset). Ask it to resynchronise from a fresh snapshot instead of
          // silently streaming nothing.
          removeClient(client);
          ws.close(WS_CLOSE_CODES.STALE_SINCE, 'Stale since cursor');
          return;
        }

        const rows =
          since !== null
            ? await loadCatchupRows(room, matchId, since)
            : await getRecentBalls(room, matchId, meta);

        if (isClosed()) {
          return;
        }

        for (const msg of rows) {
          if (msg.seq <= client.lastSentSeq) {
            continue;
          }
          if (!sendPayload(client, JSON.stringify(msg))) {
            return;
          }
          client.lastSentSeq = msg.seq;
        }

        client.buffer.sort((a, b) => a.seq - b.seq);
        for (const buffered of client.buffer) {
          if (buffered.seq <= client.lastSentSeq) {
            continue;
          }
          if (!sendPayload(client, buffered.payload)) {
            return;
          }
          client.lastSentSeq = buffered.seq;
        }
        client.buffer.length = 0;
        client.mode = 'live';
      } catch (err) {
        console.error('[ws] Catch-up failed:', err);
        removeClient(client);
        if (ws.readyState === WebSocket.OPEN) {
          ws.close(1011, 'Internal error during catch-up');
        }
      }
    })();
  });

  const close = async (): Promise<void> => {
    clearInterval(heartbeatTimer);
    unsubscribeReconnect?.();
    for (const room of rooms.values()) {
      room.unsubscribe();
      for (const client of room.clients) {
        client.closed = true;
        client.ws.terminate();
      }
      room.clients.clear();
    }
    rooms.clear();

    await new Promise<void>((resolve, reject) => {
      wss.close((err) => {
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      });
    });
  };

  return { wss, close };
}
