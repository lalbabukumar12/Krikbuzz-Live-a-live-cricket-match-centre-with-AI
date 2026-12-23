import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { getEnv } from '../src/config/env.js';
import { prisma } from '../src/lib/prisma.js';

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

void describe('Auth, roles, and matches integration', async () => {
  const app = createApp();
  const runId = String(Date.now());
  const fanEmail = `Fan.User.${runId}@Example.COM`;
  const fanNormalizedEmail = fanEmail.toLowerCase();
  const fanPassword = 'FanPassword123!';
  const injectedEmail = `injected.${runId}@example.com`;
  const createdEmails = [fanNormalizedEmail, injectedEmail];

  let fanToken = '';
  let adminToken = '';

  before(async () => {
    await prisma.$connect();
  });

  after(async () => {
    await prisma.ball.deleteMany({ where: { matchId: 'demo' } });
    await prisma.match.update({
      where: { id: 'demo' },
      data: { lastSeq: 0, currentCycle: 1, currentInnings: 1 },
    });
    await prisma.user.deleteMany({
      where: { email: { in: createdEmails } },
    });
    await prisma.$disconnect();
  });

  await it('POST /api/auth/signup validates input and returns 400 for bad payload', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      email: 'not-an-email',
      password: '123',
      name: '',
    });

    assert.equal(res.status, 400);
    assert.equal((res.body as ErrorResponseBody).code, 'VALIDATION_ERROR');
  });

  await it('POST /api/auth/signup normalizes email, creates fan, returns token without passwordHash', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      email: fanEmail,
      password: fanPassword,
      name: 'Test Fan',
    });

    assert.equal(res.status, 201);
    const body = res.body as AuthResponseBody;
    assert.ok(typeof body.token === 'string' && body.token.length > 0);
    assert.equal(body.user.email, fanNormalizedEmail);
    assert.equal(body.user.name, 'Test Fan');
    assert.equal(body.user.role, 'fan');
    assert.equal('passwordHash' in body.user, false);
    fanToken = body.token;
  });

  await it('POST /api/auth/signup returns 409 on duplicate email', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      email: fanNormalizedEmail,
      password: fanPassword,
      name: 'Duplicate Fan',
    });

    assert.equal(res.status, 409);
    assert.equal((res.body as ErrorResponseBody).code, 'CONFLICT');
  });

  await it('POST /api/auth/signup ignores role injection attempt and always creates fan', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      email: injectedEmail,
      password: 'Password123!',
      name: 'Sneaky User',
      role: 'admin',
    });

    assert.equal(res.status, 201);
    const body = res.body as AuthResponseBody;
    assert.equal(body.user.role, 'fan');

    const dbUser = await prisma.user.findUnique({
      where: { email: injectedEmail },
      select: { role: true },
    });
    assert.equal(dbUser?.role, 'fan');
  });

  await it('POST /api/auth/login returns token and user without passwordHash', async () => {
    const res = await request(app).post('/api/auth/login').send({
      email: fanEmail,
      password: fanPassword,
    });

    assert.equal(res.status, 200);
    const body = res.body as AuthResponseBody;
    assert.ok(typeof body.token === 'string' && body.token.length > 0);
    assert.equal(body.user.email, fanNormalizedEmail);
    assert.equal(body.user.role, 'fan');
    assert.equal('passwordHash' in body.user, false);
  });

  await it('POST /api/auth/login returns identical 401 error for wrong email and wrong password', async () => {
    const wrongEmailRes = await request(app).post('/api/auth/login').send({
      email: `missing.${runId}@example.com`,
      password: fanPassword,
    });

    const wrongPasswordRes = await request(app).post('/api/auth/login').send({
      email: fanNormalizedEmail,
      password: 'WrongPassword999!',
    });

    assert.equal(wrongEmailRes.status, 401);
    assert.equal(wrongPasswordRes.status, 401);
    assert.deepEqual(wrongEmailRes.body, wrongPasswordRes.body);
  });

  await it('GET /api/matches returns seeded demo match', async () => {
    const res = await request(app).get('/api/matches');

    assert.equal(res.status, 200);
    const body = res.body as { matches: Array<{ id: string }> };
    assert.ok(Array.isArray(body.matches));
    assert.ok(body.matches.some((m) => m.id === 'demo'));
  });

  await it('POST /api/matches/:id/simulate rejects anonymous with 401', async () => {
    const noAuthRes = await request(app).post('/api/matches/demo/simulate');
    assert.equal(noAuthRes.status, 401);

    const badTokenRes = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', 'Bearer invalid.jwt.token');
    assert.equal(badTokenRes.status, 401);
  });

  await it('POST /api/matches/:id/simulate rejects fan with 403', async () => {
    const res = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${fanToken}`);

    assert.equal(res.status, 403);
    assert.equal((res.body as ErrorResponseBody).code, 'FORBIDDEN');
  });

  await it('POST /api/matches/:id/simulate succeeds for seeded admin', async () => {
    const env = getEnv();
    const loginRes = await request(app).post('/api/auth/login').send({
      email: env.ADMIN_EMAIL,
      password: env.ADMIN_PASSWORD,
    });

    assert.equal(loginRes.status, 200);
    const loginBody = loginRes.body as AuthResponseBody;
    assert.equal(loginBody.user.role, 'admin');
    adminToken = loginBody.token;

    const simRes = await request(app)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`);

    assert.equal(simRes.status, 200);
    const simBody = simRes.body as {
      ball?: { matchId?: string; seq?: number };
    };
    assert.ok(simBody.ball);
    assert.equal(simBody.ball.matchId, 'demo');
    assert.ok(typeof simBody.ball.seq === 'number' && simBody.ball.seq >= 1);
  });
});
