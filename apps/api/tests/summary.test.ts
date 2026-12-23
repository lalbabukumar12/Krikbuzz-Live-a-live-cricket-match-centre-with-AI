import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import type { InningsSummaryDto, InningsSummaryWsMessage } from '@krikbuzz/shared';
import request from 'supertest';
import { WebSocket } from 'ws';
import { createApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { FakeLLMProvider, setLLMProviderOverride } from '../src/llm/index.js';
import {
  generateInningsSummaryIfNeeded,
  validateSummaryOutput,
} from '../src/services/summaryService.js';
import { matchSimulator } from '../src/services/simulator.js';
import { attachWebSocketHub } from '../src/ws/hub.js';

void describe('AI innings summary (G2)', async () => {
  const app = createApp();
  const testMatchId = `summary-test-${String(Date.now())}`;
  let server: http.Server;
  let wsHub: ReturnType<typeof attachWebSocketHub>;
  let wsUrl = '';

  before(async () => {
    await prisma.$connect();
    setLLMProviderOverride(null);
    const demo = await prisma.match.findUniqueOrThrow({ where: { id: 'demo' } });
    await prisma.match.create({
      data: {
        id: testMatchId,
        title: demo.title,
        format: demo.format,
        status: 'live',
        teamAName: demo.teamAName,
        teamAShort: demo.teamAShort,
        teamAPlayers: demo.teamAPlayers as object,
        teamBName: demo.teamBName,
        teamBShort: demo.teamBShort,
        teamBPlayers: demo.teamBPlayers as object,
        oversPerInnings: demo.oversPerInnings,
        currentCycle: 1,
        currentInnings: 1,
        lastSeq: 0,
        isSimulatorRunning: false,
      },
    });

    server = http.createServer(app);
    wsHub = attachWebSocketHub(server, { heartbeatIntervalMs: 60_000 });
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          wsUrl = `ws://127.0.0.1:${String(addr.port)}/ws?matchId=${testMatchId}`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    setLLMProviderOverride(undefined);
    await wsHub.close();
    await new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
    await prisma.match.deleteMany({ where: { id: testMatchId } });
    matchSimulator.clearCache(testMatchId);
    await prisma.$disconnect();
  });

  await it('validates LLM summary against facts and rejects invented numbers', () => {
    const facts = {
      matchId: testMatchId,
      cycle: 1,
      innings: 1 as const,
      battingTeam: 'Mumbai Mavericks',
      bowlingTeam: 'Bengaluru Blazers',
      runs: 24,
      wickets: 10,
      overs: '1.4',
      runRate: 14.4,
      topScorer: { name: 'Aarav Kulkarni', runs: 12, balls: 4 },
      bestBowler: {
        name: 'Yashwant Shetty',
        wickets: 5,
        runsConceded: 12,
        overs: '1.0',
      },
      biggestOver: { over: 1, runs: 18 },
      keyPartnership: {
        batters: ['Aarav Kulkarni', 'Rohan Deshmukh'] as [string, string],
        runs: 18,
        balls: 6,
      },
    };

    const badJson = JSON.stringify({
      summary: 'Mumbai Mavericks scored 24/10 with a 999 km/h ball.',
      highlights: ['Highlight one', 'Highlight two', 'Highlight three'],
    });
    assert.equal(validateSummaryOutput(badJson, facts, ['Mayank Tiwari']), null);

    const goodJson = JSON.stringify({
      summary: 'Mumbai Mavericks posted 24/10 in 1.4 overs.',
      highlights: [
        'Aarav Kulkarni scored 12 off 4 balls.',
        'Yashwant Shetty took 5/12 in 1.0 overs.',
        'Over 1 produced 18 runs.',
      ],
    });
    assert.ok(validateSummaryOutput(goodJson, facts, ['Mayank Tiwari']));
  });

  await it('generates summary once per innings, stores it, broadcasts over WS, and serves via GET', async () => {
    const ws = new WebSocket(wsUrl);
    const summariesWs: InningsSummaryWsMessage[] = [];
    await new Promise<void>((resolve) => {
      ws.once('open', () => {
        resolve();
      });
    });
    await new Promise((r) => setTimeout(r, 80));

    ws.on('message', (raw) => {
      const text =
        typeof raw === 'string'
          ? raw
          : Buffer.isBuffer(raw)
            ? raw.toString('utf8')
            : Array.isArray(raw)
              ? Buffer.concat(raw).toString('utf8')
              : Buffer.from(raw).toString('utf8');
      const parsed = JSON.parse(text) as { type?: string };
      if (parsed.type === 'innings_summary') {
        summariesWs.push(parsed as InningsSummaryWsMessage);
      }
    });

    // Bowl 10 wickets in innings 1 (with a 6 on ball 1)
    await matchSimulator.bowlOne(testMatchId, {
      runsBatter: 6,
      runsExtras: 0,
      extrasType: null,
      isWicket: false,
      wicketType: null,
    });
    for (let w = 0; w < 10; w += 1) {
      await matchSimulator.bowlOne(testMatchId, {
        runsBatter: 0,
        runsExtras: 0,
        extrasType: null,
        isWicket: true,
        wicketType: 'bowled',
      });
    }

    await new Promise((r) => setTimeout(r, 150));

    // Verify GET /api/matches/:id/summaries returns 1 summary with 3 highlights
    const res = await request(app).get(`/api/matches/${testMatchId}/summaries`);
    assert.equal(res.status, 200);
    const list = (res.body as { summaries: InningsSummaryDto[] }).summaries;
    assert.equal(list.length, 1);
    assert.ok(list[0]);
    assert.equal(list[0].innings, 1);
    assert.equal(list[0].highlights.length, 3);

    // Calling generateInningsSummaryIfNeeded again is idempotent (returns same summary, no duplicate)
    let llmCalled = false;
    const fake = new FakeLLMProvider(() => {
      llmCalled = true;
      return '{}';
    });
    const second = await generateInningsSummaryIfNeeded({
      matchId: testMatchId,
      cycle: 1,
      innings: 1,
      providerOverride: fake,
    });
    assert.equal(llmCalled, false);
    assert.equal(second?.summary, list[0].summary);

    assert.ok(summariesWs.length >= 1);
    assert.equal(summariesWs[0]?.summary.highlights.length, 3);

    ws.close();
  });
});
