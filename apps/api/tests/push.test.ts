import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import {
  sendWicketPushNotifications,
  setWebPushSenderOverride,
} from '../src/services/pushService.js';
import { matchSimulator } from '../src/services/simulator.js';

void describe('Web Push wicket notifications', async () => {
  const app = createApp();
  const testMatchId = `push-test-${String(Date.now())}`;
  const ep1 = `https://push.example.com/sub1-${String(Date.now())}`;
  const ep2 = `https://push.example.com/expired-${String(Date.now())}`;

  before(async () => {
    await prisma.$connect();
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
  });

  after(async () => {
    setWebPushSenderOverride(null);
    await prisma.match.deleteMany({ where: { id: testMatchId } });
    matchSimulator.clearCache(testMatchId);
    await prisma.$disconnect();
  });

  await it('subscribes, enforces cooldown, removes expired 410 subscriptions, and unsubscribes', async () => {
    const subRes1 = await request(app)
      .post('/api/push/subscribe')
      .send({
        matchId: testMatchId,
        subscription: {
          endpoint: ep1,
          keys: { p256dh: 'key1', auth: 'auth1' },
        },
      });
    assert.equal(subRes1.status, 201);

    const subRes2 = await request(app)
      .post('/api/push/subscribe')
      .send({
        matchId: testMatchId,
        subscription: {
          endpoint: ep2,
          keys: { p256dh: 'key2', auth: 'auth2' },
        },
      });
    assert.equal(subRes2.status, 201);

    const sentPayloads: string[] = [];
    setWebPushSenderOverride((sub, payload) => {
      if (sub.endpoint === ep2) {
        const err = Object.assign(new Error('Gone'), { statusCode: 410 });
        return Promise.reject(err);
      }
      sentPayloads.push(payload);
      return Promise.resolve();
    });

    const w1 = await matchSimulator.bowlOne(testMatchId, {
      runsBatter: 0,
      runsExtras: 0,
      extrasType: null,
      isWicket: true,
      wicketType: 'bowled',
    });

    const r1 = await sendWicketPushNotifications(w1);
    assert.equal(r1.sent, 1);
    assert.equal(r1.removed, 1);
    assert.equal(sentPayloads.length, 1);
    assert.ok(sentPayloads[0]?.includes('WICKET!'));

    // Expired subscription ep2 must be removed from DB
    const remaining = await prisma.pushSubscription.findMany({
      where: { matchId: testMatchId },
    });
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0]?.endpoint, ep1);

    // Second wicket immediately after -> ep1 skipped due to cooldown
    const w2 = await matchSimulator.bowlOne(testMatchId, {
      runsBatter: 0,
      runsExtras: 0,
      extrasType: null,
      isWicket: true,
      wicketType: 'caught',
    });
    const r2 = await sendWicketPushNotifications(w2);
    assert.equal(r2.sent, 0);
    assert.equal(r2.skippedCooldown, 1);

    // Unsubscribe ep1
    const unsub = await request(app)
      .post('/api/push/unsubscribe')
      .send({ endpoint: ep1 });
    assert.equal(unsub.status, 200);
    const afterUnsub = await prisma.pushSubscription.count({
      where: { matchId: testMatchId },
    });
    assert.equal(afterUnsub, 0);
  });
});
