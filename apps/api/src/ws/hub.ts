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
} as const;

const DEFAULT_RECENT_INNINGS_BALLS = 24;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 30_000;
const DEFAULT_MAX_BUFFERED_AMOUNT = 64 * 1024;
const MAX_BUFFERED_EVENTS = 200;
const MAX_BALL_SEQ = 2_147_483_647;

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
  eventBuffer: string[];
  lastSentSeq: number;
  closed: boolean;
}

interface MatchRoom {
  clients: Set<ClientContext>;
  unsubscribe: () => void;
  lastDispatchedSeq: number;
  isRecoveringGap: boolean;
  pendingBallEvents: BallWsMessage[];
}

export interface WebSocketHubOptions {
  pubSub?: BallPubSub;
  recentInningsBalls?: number;
  heartbeatIntervalMs?: number;
  maxBufferedAmount?: number;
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
  if (
    !Number.isSafeInteger(parsedSince) ||
    parsedSince < 0 ||
    parsedSince > MAX_BALL_SEQ
  ) {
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

  const dispatchToClients = (room: MatchRoom, event: MatchWsEvent): void => {
    const serialized = JSON.stringify(event);
    for (const client of room.clients) {
      if (client.closed || client.ws.readyState !== WebSocket.OPEN) {
        continue;
      }
      if (event.type === 'ball') {
        if (client.mode === 'buffering') {
          client.buffer.push({ seq: event.seq, payload: serialized });
        } else if (event.seq > client.lastSentSeq) {
          if (sendPayload(client, serialized)) {
            client.lastSentSeq = event.seq;
          }
        }
      } else if (client.mode === 'buffering') {
        if (client.eventBuffer.length < MAX_BUFFERED_EVENTS) {
          client.eventBuffer.push(serialized);
        }
      } else {
        sendPayload(client, serialized);
      }
    }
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
        }
      }
      room.pendingBallEvents.length = 0;
    } catch (err) {
      console.error('[ws] Room gap recovery failed:', err);
    } finally {
      room.isRecoveringGap = false;
    }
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
    };

    room.unsubscribe = pubSub.subscribeEvents(
      matchId,
      (event: MatchWsEvent) => {
        if (event.type !== 'ball') {
          dispatchToClients(room, event);
          return;
        }

        if (room.isRecoveringGap) {
          room.pendingBallEvents.push(event);
          return;
        }

        if (
          room.lastDispatchedSeq > 0 &&
          event.seq > room.lastDispatchedSeq + 1
        ) {
          room.pendingBallEvents.push(event);
          void recoverRoomGap(matchId, room);
          return;
        }

        if (event.seq <= room.lastDispatchedSeq) {
          return;
        }

        room.lastDispatchedSeq = event.seq;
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
      eventBuffer: [],
      lastSentSeq: since ?? 0,
      closed: false,
    };

    const room = getOrCreateRoom(matchId);
    const roomSeqBeforeCatchUp = room.lastDispatchedSeq;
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
        const match = await prisma.match.findUnique({
          where: { id: matchId },
          select: { id: true, currentCycle: true, currentInnings: true },
        });

        if (isClosed()) {
          return;
        }

        if (!match) {
          removeClient(client);
          ws.close(WS_CLOSE_CODES.UNKNOWN_MATCH, 'Unknown matchId');
          return;
        }

        const rows =
          since !== null
            ? await prisma.ball.findMany({
                where: { matchId, seq: { gt: since } },
                orderBy: { seq: 'asc' },
              })
            : (
                await prisma.ball.findMany({
                  where: {
                    matchId,
                    cycle: match.currentCycle,
                    innings: match.currentInnings,
                  },
                  orderBy: { seq: 'desc' },
                  take: recentLimit,
                })
              ).reverse();

        if (isClosed()) {
          return;
        }

        const highestFetchedSeq = rows.reduce(
          (max, row) => (row.seq > max ? row.seq : max),
          0,
        );

        for (const row of rows) {
          const msg = mapDbBallToMessage(row);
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

        for (const payload of client.eventBuffer) {
          if (!sendPayload(client, payload)) {
            return;
          }
        }
        client.eventBuffer.length = 0;
        client.mode = 'live';

        if (roomSeqBeforeCatchUp === 0) {
          if (highestFetchedSeq > room.lastDispatchedSeq) {
            room.lastDispatchedSeq = highestFetchedSeq;
          }
        } else if (highestFetchedSeq > roomSeqBeforeCatchUp) {
          // Stored balls exist beyond what the room streamed, which means a
          // pub/sub frame was missed; replay the gap for every client.
          void recoverRoomGap(matchId, room);
        }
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
