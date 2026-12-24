import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { BallWsMessage, MatchDto } from '@krikbuzz/shared';
import { WebSocket, WebSocketServer } from 'ws';
import {
  applyBallToMatches,
  DashboardMatchStream,
  type WsLike,
} from '../src/lib/liveDashboard.js';

function makeBall(seq: number, runs: number, wickets: number, overs: string): BallWsMessage {
  return {
    type: 'ball',
    id: `ball-${String(seq)}`,
    matchId: 'demo',
    seq,
    cycle: 1,
    innings: 1,
    over: 2,
    ballInOver: 3,
    isLegal: true,
    runsBatter: 6,
    runsExtras: 0,
    totalRuns: 6,
    extrasType: null,
    extras: null,
    isBoundaryFour: false,
    isBoundarySix: true,
    isWicket: wickets > 0,
    wicketType: wickets > 0 ? 'caught' : null,
    dismissedPlayer: wickets > 0 ? 'R. Sharma' : null,
    wicket: {
      isWicket: wickets > 0,
      wicketType: wickets > 0 ? 'caught' : null,
      dismissedPlayer: wickets > 0 ? 'R. Sharma' : null,
    },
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
      wickets,
      legalBalls: 9,
      overs,
      runRate: 12,
      target: null,
      runsNeeded: null,
      ballsRemaining: 111,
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

function makeMatch(seq: number, runs: number, wickets: number, overs: string): MatchDto {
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
    scoreboard: makeBall(seq, runs, wickets, overs).scoreboard,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

void describe('Dashboard live score updates', () => {
  void it('MatchesPage subscribes to live updates via useLiveDashboard instead of only fetching once', () => {
    const matchesPagePath = path.resolve(
      import.meta.dirname,
      '../src/pages/MatchesPage.tsx',
    );
    const source = fs.readFileSync(matchesPagePath, 'utf8');
    assert.match(
      source,
      /useLiveDashboard/,
      'MatchesPage must use useLiveDashboard so scores update live over WebSocket',
    );
  });

  void it('updates dashboard match scoreboard in <1s, ignores duplicates, and catches up via since on reconnect', async () => {
    const wss = new WebSocketServer({ port: 0 });
    const address = wss.address();
    assert.ok(address && typeof address === 'object');
    const port = address.port;

    const requestedUrls: string[] = [];
    const connectedSockets: WebSocket[] = [];

    wss.on('connection', (ws, req) => {
      requestedUrls.push(req.url ?? '');
      connectedSockets.push(ws);

      const url = new URL(req.url ?? '/', 'http://localhost');
      const since = Number(url.searchParams.get('since') ?? '0');
      if (since === 9) {
        // Replay missed ball seq=10 on reconnect
        ws.send(JSON.stringify(makeBall(10, 19, 1, '1.4')));
      }
    });

    let matches = [makeMatch(8, 12, 0, '1.2')];
    const statuses: string[] = [];

    const stream = new DashboardMatchStream({
      matchId: 'demo',
      initialSeq: 8,
      buildUrl: (matchId, since) =>
        `ws://127.0.0.1:${String(port)}/ws?matchId=${matchId}&since=${String(since)}`,
      createSocket: (url) => new WebSocket(url) as unknown as WsLike,
      isOnline: () => true,
      onBall: (ball) => {
        matches = applyBallToMatches(matches, ball);
      },
      onStatusChange: (status) => {
        statuses.push(status);
      },
    });

    try {
      stream.start();

      // Wait for first WS connection
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error('Timed out waiting for initial WS connection'));
        }, 2000);
        const check = setInterval(() => {
          if (connectedSockets.length >= 1 && statuses.includes('Live')) {
            clearInterval(check);
            clearTimeout(timer);
            resolve();
          }
        }, 20);
      });

      // Push live ball seq=9 and measure update time
      const sentAt = Date.now();
      connectedSockets[0]?.send(JSON.stringify(makeBall(9, 18, 0, '1.3')));
      // Also send duplicate seq=9 and stale seq=8
      connectedSockets[0]?.send(JSON.stringify(makeBall(9, 99, 0, '1.3')));
      connectedSockets[0]?.send(JSON.stringify(makeBall(8, 0, 0, '1.2')));

      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error('Timed out waiting for live ball seq=9'));
        }, 1000);
        const check = setInterval(() => {
          if (matches[0]?.scoreboard.lastSeq === 9) {
            clearInterval(check);
            clearTimeout(timer);
            resolve();
          }
        }, 10);
      });

      const latencyMs = Date.now() - sentAt;
      assert.ok(latencyMs < 1000, `Expected <1000ms update, got ${String(latencyMs)}ms`);
      const afterLive = matches[0];
      assert.ok(afterLive);
      assert.equal(afterLive.scoreboard.runs, 18);
      assert.equal(afterLive.scoreboard.overs, '1.3');

      // Simulate disconnect, then immediate reconnect (e.g. tab visible / online)
      connectedSockets[0]?.close();
      await new Promise((r) => setTimeout(r, 30));
      stream.reconnectNow();

      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error('Timed out waiting for catch-up ball seq=10'));
        }, 2000);
        const check = setInterval(() => {
          if (matches[0]?.scoreboard.lastSeq === 10) {
            clearInterval(check);
            clearTimeout(timer);
            resolve();
          }
        }, 10);
      });

      const afterCatchup = matches[0];
      assert.ok(afterCatchup);
      assert.equal(afterCatchup.scoreboard.runs, 19);
      assert.equal(afterCatchup.scoreboard.wickets, 1);
      assert.equal(afterCatchup.scoreboard.overs, '1.4');
      assert.ok(
        requestedUrls.some((u) => u.includes('since=9')),
        `Expected reconnect with since=9, got: ${requestedUrls.join(', ')}`,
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
});
