import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { getEnv, isAdminSignInConfigured } from '../src/config/env.js';
import { prisma } from '../src/lib/prisma.js';
import { matchSimulator } from '../src/services/simulator.js';

interface AuthResponseBody {
  token: string;
  user: {
    id: string;
    email: string;
    name: string;
    role: string;
    passwordHash?: string;
  };
}

interface ErrorResponseBody {
  error: string;
  code: string;
}

interface AdminMatchBody {
  match: {
    id: string;
    title: string;
    status: string;
    oversPerInnings: number;
    teamAPlayers: unknown[];
    teamBPlayers: unknown[];
    counts: { balls: number; predictions: number; chatMessages: number };
  };
}

void describe('Admin authentication, authorization, and tooling', async () => {
  const app = createApp();
  const env = getEnv();
  const runId = String(Date.now());
  const fanEmail = `admin.tools.fan.${runId}@example.com`;
  const password = 'FanPassword123!';
  const matchId = `admin-test-${runId}`;

  let fanToken = '';
  let fanUserId = '';
  let adminToken = '';
  let chatMessageId = '';

  before(async () => {
    await prisma.$connect();

    const signupRes = await request(app).post('/api/auth/signup').send({
      email: fanEmail,
      password,
      name: 'Tools Fan',
    });
    assert.equal(signupRes.status, 201);
    const signupBody = signupRes.body as AuthResponseBody;
    fanToken = signupBody.token;
    fanUserId = signupBody.user.id;

    const adminLoginRes = await request(app)
      .post('/api/auth/admin/login')
      .send({ email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD });
    assert.equal(adminLoginRes.status, 200);
    adminToken = (adminLoginRes.body as AuthResponseBody).token;
  });

  after(async () => {
    matchSimulator.clearCache(matchId);
    await prisma.match.deleteMany({
      where: { id: { startsWith: 'admin-test-' } },
    });
    await prisma.user.deleteMany({
      where: { email: { in: [fanEmail] } },
    });
    await prisma.$disconnect();
  });

  await it('admin login rejects invalid credentials and non-admin accounts', async () => {
    const wrongPassword = await request(app)
      .post('/api/auth/admin/login')
      .send({ email: env.ADMIN_EMAIL, password: 'WrongPassword999!' });
    assert.equal(wrongPassword.status, 401);
    assert.equal((wrongPassword.body as ErrorResponseBody).code, 'UNAUTHORIZED');

    const fanAttempt = await request(app)
      .post('/api/auth/admin/login')
      .send({ email: fanEmail, password });
    assert.equal(fanAttempt.status, 403);
    assert.equal((fanAttempt.body as ErrorResponseBody).code, 'FORBIDDEN');
  });

  await it('admin login succeeds for the seeded admin account', async () => {
    const res = await request(app)
      .post('/api/auth/admin/login')
      .send({ email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD });

    assert.equal(res.status, 200);
    const body = res.body as AuthResponseBody;
    assert.equal(body.user.role, 'admin');
    assert.equal(body.user.email, env.ADMIN_EMAIL.toLowerCase());
    assert.equal('passwordHash' in body.user, false);
  });

  await it('GET /api/auth/me returns the current database-backed user', async () => {
    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${fanToken}`);

    assert.equal(res.status, 200);
    const body = res.body as { user: AuthResponseBody['user'] };
    assert.equal(body.user.id, fanUserId);
    assert.equal(body.user.email, fanEmail);
    assert.equal(body.user.role, 'fan');
  });

  await it('rejects signups attempting to claim the configured admin email', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      email: env.ADMIN_EMAIL,
      password: 'AnotherPassword123!',
      name: 'Impostor',
    });

    assert.equal(res.status, 409);
    assert.equal((res.body as ErrorResponseBody).code, 'CONFLICT');
  });

  await it('requires admin auth on every admin endpoint (401 anonymous, 403 fan)', async () => {
    const probes: Array<{ method: 'get' | 'post' | 'patch' | 'delete'; path: string; body?: unknown }> = [
      { method: 'get', path: '/api/admin/overview' },
      { method: 'get', path: '/api/admin/matches' },
      { method: 'post', path: '/api/admin/matches', body: {} },
      { method: 'patch', path: '/api/admin/matches/demo', body: { title: 'Hijacked' } },
      { method: 'delete', path: '/api/admin/matches/demo' },
      { method: 'get', path: '/api/admin/chat' },
      { method: 'delete', path: '/api/admin/chat/unknown-id' },
      { method: 'get', path: '/api/admin/users' },
      { method: 'patch', path: `/api/admin/users/${fanUserId}/role`, body: { role: 'admin' } },
    ];

    for (const probe of probes) {
      const anonymousAgent = request(app);
      const anonymousRes = await anonymousAgent[probe.method](probe.path).send(
        probe.body as object | undefined,
      );
      assert.equal(
        anonymousRes.status,
        401,
        `Expected 401 for anonymous ${probe.method.toUpperCase()} ${probe.path}`,
      );

      const fanAgent = request(app);
      const fanRes = await fanAgent[probe.method](probe.path)
        .set('Authorization', `Bearer ${fanToken}`)
        .send(probe.body as object | undefined);
      assert.equal(
        fanRes.status,
        403,
        `Expected 403 for fan ${probe.method.toUpperCase()} ${probe.path}`,
      );
      assert.equal((fanRes.body as ErrorResponseBody).code, 'FORBIDDEN');
    }
  });

  await it('GET /api/admin/overview returns admin identity and counts', async () => {
    const res = await request(app)
      .get('/api/admin/overview')
      .set('Authorization', `Bearer ${adminToken}`);

    assert.equal(res.status, 200);
    const body = res.body as {
      admin: { email: string; role: string };
      counts: {
        matches: number;
        liveMatches: number;
        users: number;
        admins: number;
        chatMessages: number;
        balls: number;
      };
    };
    assert.equal(body.admin.role, 'admin');
    assert.equal(body.admin.email, env.ADMIN_EMAIL.toLowerCase());
    assert.ok(body.counts.matches >= 1);
    assert.ok(body.counts.users >= 1);
    assert.ok(body.counts.admins >= 1);
    assert.ok(body.counts.balls >= 0);
  });

  await it('admin can create, update, simulate, and delete a match', async () => {
    const createRes = await request(app)
      .post('/api/admin/matches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        id: matchId,
        title: `Admin Test ${runId} Cup`,
        format: 'T10',
        status: 'scheduled',
        teamAName: 'Admin XI',
        teamAShort: 'adx',
        teamBName: 'Tools XI',
        teamBShort: 'tlx',
        oversPerInnings: 10,
      });

    assert.equal(createRes.status, 201);
    const created = (createRes.body as AdminMatchBody).match;
    assert.equal(created.id, matchId);
    assert.equal(created.status, 'scheduled');
    assert.equal(created.oversPerInnings, 10);
    assert.equal(created.teamAPlayers.length, 11);
    assert.equal(created.teamBPlayers.length, 11);
    assert.deepEqual(created.counts, { balls: 0, predictions: 0, chatMessages: 0 });

    const duplicateRes = await request(app)
      .post('/api/admin/matches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        id: matchId,
        title: 'Duplicate',
        teamAName: 'Dup A',
        teamAShort: 'DAA',
        teamBName: 'Dup B',
        teamBShort: 'DBB',
      });
    assert.equal(duplicateRes.status, 409);

    const invalidRes = await request(app)
      .post('/api/admin/matches')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: 'Bad Teams',
        teamAName: 'Same XI',
        teamAShort: 'SMI',
        teamBName: 'same xi',
        teamBShort: 'SMI',
      });
    assert.equal(invalidRes.status, 400);

    const updateRes = await request(app)
      .patch(`/api/admin/matches/${matchId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'Renamed Admin Cup', status: 'live' });
    assert.equal(updateRes.status, 200);
    const updated = (updateRes.body as AdminMatchBody).match;
    assert.equal(updated.title, 'Renamed Admin Cup');
    assert.equal(updated.status, 'live');

    const listRes = await request(app)
      .get('/api/admin/matches')
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(listRes.status, 200);
    const listed = (listRes.body as { matches: Array<{ id: string }> }).matches;
    assert.ok(listed.some((match) => match.id === matchId));

    const simulateRes = await request(app)
      .post(`/api/matches/${matchId}/simulate`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(simulateRes.status, 200);

    const oversAfterDelivery = await request(app)
      .patch(`/api/admin/matches/${matchId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ oversPerInnings: 5 });
    assert.equal(oversAfterDelivery.status, 409);

    const demoStatusRes = await request(app)
      .patch('/api/admin/matches/demo')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'completed' });
    assert.equal(demoStatusRes.status, 409);

    const demoDeleteRes = await request(app)
      .delete('/api/admin/matches/demo')
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(demoDeleteRes.status, 409);

    const deleteRes = await request(app)
      .delete(`/api/admin/matches/${matchId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(deleteRes.status, 200);
    assert.deepEqual(deleteRes.body, { id: matchId, deleted: true });

    const deleteAgainRes = await request(app)
      .delete(`/api/admin/matches/${matchId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(deleteAgainRes.status, 404);
  });

  await it('admin can review and delete fan chat messages', async () => {
    const sendRes = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'Classic cover drive, pass the strike' });
    assert.equal(sendRes.status, 201);
    chatMessageId = (sendRes.body as { message: { id: string } }).message.id;

    const listRes = await request(app)
      .get('/api/admin/chat?matchId=demo')
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(listRes.status, 200);
    const messages = (
      listRes.body as {
        messages: Array<{ id: string; userName: string; userEmail: string }>;
      }
    ).messages;
    const found = messages.find((message) => message.id === chatMessageId);
    assert.ok(found);
    assert.equal(found.userEmail, fanEmail);

    const deleteRes = await request(app)
      .delete(`/api/admin/chat/${chatMessageId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(deleteRes.status, 200);

    const publicChatRes = await request(app).get('/api/matches/demo/chat');
    assert.equal(publicChatRes.status, 200);
    const publicMessages = (
      publicChatRes.body as { messages: Array<{ id: string }> }
    ).messages;
    assert.equal(
      publicMessages.some((message) => message.id === chatMessageId),
      false,
    );
  });

  await it('role changes apply immediately to existing tokens', async () => {
    const promoteRes = await request(app)
      .patch(`/api/admin/users/${fanUserId}/role`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'admin' });
    assert.equal(promoteRes.status, 200);
    const promoted = (
      promoteRes.body as { user: { role: string; passwordHash?: string } }
    ).user;
    assert.equal(promoted.role, 'admin');
    assert.equal('passwordHash' in promoted, false);

    // The token issued while this user was a fan now carries admin access
    // because authorization is resolved from the database on every request.
    const afterPromotion = await request(app)
      .get('/api/admin/overview')
      .set('Authorization', `Bearer ${fanToken}`);
    assert.equal(afterPromotion.status, 200);

    const selfDemoteRes = await request(app)
      .patch(`/api/admin/users/${fanUserId}/role`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ role: 'fan' });
    assert.equal(selfDemoteRes.status, 409);

    const configuredAdminId = await prisma.user.findUniqueOrThrow({
      where: { email: env.ADMIN_EMAIL.toLowerCase() },
      select: { id: true },
    });
    const demoteRes = await request(app)
      .patch(`/api/admin/users/${configuredAdminId.id}/role`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ role: 'fan' });
    assert.equal(demoteRes.status, 409);

    const demoteFanRes = await request(app)
      .patch(`/api/admin/users/${fanUserId}/role`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ role: 'fan' });
    assert.equal(demoteFanRes.status, 200);

    // Same token is now rejected immediately, without waiting for expiry.
    const afterDemotion = await request(app)
      .get('/api/admin/overview')
      .set('Authorization', `Bearer ${fanToken}`);
    assert.equal(afterDemotion.status, 403);
  });

  await it('tokens for deleted accounts are rejected with 401', async () => {
    const tempEmail = `admin.tools.temp.${runId}@example.com`;
    const signupRes = await request(app).post('/api/auth/signup').send({
      email: tempEmail,
      password,
      name: 'Temp User',
    });
    assert.equal(signupRes.status, 201);
    const temp = signupRes.body as AuthResponseBody;

    await prisma.user.delete({ where: { id: temp.user.id } });

    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${temp.token}`);
    assert.equal(meRes.status, 401);
    assert.equal((meRes.body as ErrorResponseBody).code, 'UNAUTHORIZED');
  });

  await it('admin sign-in fails closed in production when ADMIN_PASSWORD is weak', () => {
    const base = getEnv();
    assert.equal(
      isAdminSignInConfigured({
        ...base,
        NODE_ENV: 'production',
        ADMIN_PASSWORD: 'AdminPassword123!',
      }),
      false,
    );
    assert.equal(
      isAdminSignInConfigured({
        ...base,
        NODE_ENV: 'production',
        ADMIN_PASSWORD: 'short',
      }),
      false,
    );
    assert.equal(
      isAdminSignInConfigured({
        ...base,
        NODE_ENV: 'production',
        ADMIN_PASSWORD: 'Krikbuzz-Prod-Admin-2026!',
      }),
      true,
    );
  });
});
