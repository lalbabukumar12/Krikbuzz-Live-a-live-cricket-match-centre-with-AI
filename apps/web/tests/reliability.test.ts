import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { BallWsMessage, MatchDto } from '@krikbuzz/shared';
import { WebSocket, WebSocketServer } from 'ws';
import {
  DashboardMatchStream,
  mergeMatchesWithServer,
  type WsLike,
} from '../src/lib/liveDashboard.js';
import { computeReconnectDelay } from '../src/lib/reconnect.js';

function makeBall(seq: number, runs: number): BallWsMessage {
  return {
    type: 'ball',
    id: `ball-${String(seq)}`,
    matchId: 'demo',
    seq,
    cycle: 1,
    innings: 1,
    over: 1,
    ballInOver: seq,
    isLegal: true,
    runsBatter: runs,
    runsExtras: 0,
    totalRuns: runs,
    extrasType: null,
    extras: null,
    isBoundaryFour: false,
    isBoundarySix: false,
    isWicket: false,
    wicketType: null,
    dismissedPlayer: null,
    wicket: { isWicket: false, wicketType: null, dismissedPlayer: null },
    battingTeam: 'India XI',
    bowlingTeam: 'Australia XI',
    striker: 'R. Sharma',
    nonStriker: 'V. Kohli',
    bowler: 'M. Starc',
    commentary: null,
    scoreboard: {
      matchId: 'demo',
      cycle: 1,
      innings: 1,
      battingTeam: 'India XI',
      battingTeamShort: 'IND',
      bowlingTeam: 'Australia XI',
      bowlingTeamShort: 'AUS',
      runs,
      wickets: 0,
      legalBalls: seq,
      overs: `0.${String(seq)}`,
      runRate: 6,
      target: null,
      runsNeeded: null,
      ballsRemaining: 100,
      requiredRunRate: null,
      innings1Score: null,
      striker: 'R. Sharma',
      nonStriker: 'V. Kohli',
      bowler: 'M. Starc',
      lastSeq: seq,
      isInningsComplete: false,
      isMatchComplete: false,
      resultText: null,
    },
    createdAt: new Date().toISOString(),
  };
}

function makeMatch(seq: number, runs: number): MatchDto {
  return {
    id: 'demo',
    title: 'India XI vs Australia XI',
    format: 'T20',
    status: 'live',
    teamAName: 'India XI',
    teamAShort: 'IND',
    teamAPlayers: [],
    teamBName: 'Australia XI',
    teamBShort: 'AUS',
    teamBPlayers: [],
    oversPerInnings: 20,
    currentCycle: 1,
    currentInnings: 1,
    lastSeq: seq,
    isSimulatorRunning: true,
    scoreboard: makeBall(seq, runs).scoreboard,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

async function waitFor(
  predicate: () => boolean,
  timeoutMs = 2000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error('Timed out waiting for condition');
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

void describe('Dashboard resilience', () => {
  void it('computes bounded exponential reconnect delays', () => {
    const first = computeReconnectDelay(0);
    const later = computeReconnectDelay(4);
    const capped = computeReconnectDelay(50);
    assert.ok(first >= 500 && first < 1000);
    assert.ok(later >= 8000);
    assert.ok(capped < 16_000);
  });

  void it('keeps live data over a slightly stale REST snapshot but trusts a reset', () => {
    const live = makeMatch(10, 40);
    const staleFresh = makeMatch(9, 36);
    const merged = mergeMatchesWithServer([live], [staleFresh]);
    const mergedMatch = merged[0];
    assert.ok(mergedMatch);
    assert.equal(mergedMatch.scoreboard.lastSeq, 10);
    assert.equal(mergedMatch.scoreboard.runs, 40);

    const resetFresh = makeMatch(1, 4);
    const afterReset = mergeMatchesWithServer([live], [resetFresh]);
    const resetMatch = afterReset[0];
    assert.ok(resetMatch);
    assert.equal(resetMatch.scoreboard.lastSeq, 1);
    assert.equal(resetMatch.scoreboard.runs, 4);
  });

  void it('recovers a skipped live seq by reconnecting with since and replaying in order', async () => {
    const wss = new WebSocketServer({ port: 0 });
    const address = wss.address();
    assert.ok(address && typeof address === 'object');
    const port = address.port;

    const requestedUrls: string[] = [];
    const sockets: WebSocket[] = [];

    wss.on('connection', (ws, req) => {
      requestedUrls.push(req.url ?? '');
      sockets.push(ws);
      const url = new URL(req.url ?? '/', 'http://localhost');
      const since = url.searchParams.get('since');
      if (since === null) {
        ws.send(JSON.stringify(makeBall(1, 2)));
      } else if (since === '1') {
        ws.send(JSON.stringify(makeBall(2, 3)));
        ws.send(JSON.stringify(makeBall(3, 4)));
      }
    });

    const received: number[] = [];
    const statuses: string[] = [];
    const stream = new DashboardMatchStream({
      matchId: 'demo',
      initialSeq: 0,
      buildUrl: (matchId, since) =>
        `ws://127.0.0.1:${String(port)}/ws?matchId=${matchId}${
          since > 0 ? `&since=${String(since)}` : ''
        }`,
      createSocket: (url) => new WebSocket(url) as unknown as WsLike,
      isOnline: () => true,
      onBall: (ball) => {
        received.push(ball.seq);
      },
      onStatusChange: (status) => {
        statuses.push(status);
      },
    });

    try {
      stream.start();
      await waitFor(() => received.includes(1));

      // Skip seq 2: the stream must resync instead of silently advancing.
      sockets[0]?.send(JSON.stringify(makeBall(3, 4)));
      await waitFor(() => received.length === 3);
      assert.deepEqual(received, [1, 2, 3]);
      assert.ok(
        requestedUrls.some((url) => url.includes('since=1')),
        `Expected reconnect with since=1, got: ${requestedUrls.join(', ')}`,
      );
    } finally {
      stream.dispose();
      await new Promise<void>((resolve) => {
        wss.close(() => {
          resolve();
        });
      });
    }
  });

  void it('resyncs from scratch when the server reports a stale since cursor', async () => {
    const wss = new WebSocketServer({ port: 0 });
    const address = wss.address();
    assert.ok(address && typeof address === 'object');
    const port = address.port;

    const requestedUrls: string[] = [];
    let connectionCount = 0;

    wss.on('connection', (ws, req) => {
      connectionCount += 1;
      requestedUrls.push(req.url ?? '');
      if (connectionCount === 1) {
        ws.close(4009, 'Stale since cursor');
        return;
      }
      ws.send(JSON.stringify(makeBall(1, 1)));
    });

    const received: number[] = [];
    const stream = new DashboardMatchStream({
      matchId: 'demo',
      initialSeq: 50,
      buildUrl: (matchId, since) =>
        `ws://127.0.0.1:${String(port)}/ws?matchId=${matchId}&since=${String(since)}`,
      createSocket: (url) => new WebSocket(url) as unknown as WsLike,
      isOnline: () => true,
      onBall: (ball) => {
        received.push(ball.seq);
      },
    });

    try {
      stream.start();
      await waitFor(() => received.includes(1));
      assert.equal(connectionCount, 2);
      const reconnectUrl = requestedUrls[1] ?? '';
      assert.match(reconnectUrl, /since=0/);
    } finally {
      stream.dispose();
      await new Promise<void>((resolve) => {
        wss.close(() => {
          resolve();
        });
      });
    }
  });
});
