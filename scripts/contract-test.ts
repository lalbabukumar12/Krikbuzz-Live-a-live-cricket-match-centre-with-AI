import assert from 'node:assert/strict';
import WebSocket from 'ws';

const rawBaseUrl = process.argv[2] ?? process.env.BASE_URL ?? 'http://localhost:4000';
const BASE_URL = rawBaseUrl.replace(/\/+$/, '');
const WS_BASE_URL = BASE_URL.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');

const ADMIN_EMAIL = process.env.ADMIN_EMAIL ?? 'admin@krikbuzz.live';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD ?? 'AdminPassword123!';

interface JsonResponse<T = Record<string, unknown>> {
  status: number;
  headers: Headers;
  body: T;
}

async function request<T = Record<string, unknown>>(
  path: string,
  options: {
    method?: string;
    token?: string;
    body?: unknown;
  } = {},
): Promise<JsonResponse<T>> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers['Authorization'] = `Bearer ${options.token}`;
  }

  const res = await fetch(`${BASE_URL}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  let parsed: unknown = {};
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { raw: text };
    }
  }

  return {
    status: res.status,
    headers: res.headers,
    body: parsed as T,
  };
}

function step(name: string): void {
  console.log(`\n[PASS] ${name}`);
}

async function run(): Promise<void> {
  console.log(`Running black-box contract tests against ${BASE_URL}`);

  // 1. Health
  const health = await request<{ status: string }>('/api/health');
  assert.equal(health.status, 200, 'GET /api/health must return 200');
  assert.equal(health.body.status, 'ok', 'GET /api/health must return { status: "ok" }');
  step('GET /api/health -> { status: "ok" }');

  // 2. Signup (with role injection attempt) & Login
  const uniqueSuffix = `${String(Date.now())}-${String(Math.floor(Math.random() * 10000))}`;
  const fanEmail = `contract-fan-${uniqueSuffix}@example.com`;
  const fanPassword = 'ContractTestPassword123!';

  const signup = await request<{
    token: string;
    user: { id: string; email: string; name: string; role: string; passwordHash?: string };
  }>('/api/auth/signup', {
    method: 'POST',
    body: {
      email: fanEmail.toUpperCase(),
      password: fanPassword,
      name: 'Contract Fan',
      role: 'admin', // injection attempt
    },
  });
  assert.equal(signup.status, 201, 'POST /api/auth/signup must return 201');
  assert.ok(signup.body.token, 'Signup must return token');
  assert.equal(signup.body.user.role, 'fan', 'Signup must force role "fan"');
  assert.equal(signup.body.user.email, fanEmail, 'Signup must lowercase email');
  assert.equal(signup.body.user.passwordHash, undefined, 'Never return passwordHash');

  const login = await request<{ token: string; user: { id: string; role: string } }>(
    '/api/auth/login',
    {
      method: 'POST',
      body: { email: fanEmail, password: fanPassword },
    },
  );
  assert.equal(login.status, 200, 'POST /api/auth/login must return 200');
  assert.ok(login.body.token, 'Login must return token');
  const fanToken = login.body.token;
  step('POST /api/auth/signup & POST /api/auth/login (fan role enforced)');

  // 3. Admin Login & Matches
  const adminLogin = await request<{ token: string; user: { role: string } }>(
    '/api/auth/login',
    {
      method: 'POST',
      body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
    },
  );
  assert.equal(adminLogin.status, 200, 'Admin login must succeed');
  assert.equal(adminLogin.body.user.role, 'admin', 'Seeded admin must have admin role');
  const adminToken = adminLogin.body.token;

  const matchesRes = await request<{
    matches: Array<{
      id: string;
      lastSeq: number;
      currentInnings: number;
      scoreboard: {
        innings: number;
        overs: string;
        legalBalls: number;
        isInningsComplete: boolean;
      };
    }>;
  }>('/api/matches');
  assert.equal(matchesRes.status, 200, 'GET /api/matches must return 200');
  const demoMatch = matchesRes.body.matches.find((m) => m.id === 'demo');
  assert.ok(demoMatch, 'GET /api/matches must include match "demo"');
  step('GET /api/matches includes "demo"');

  // 4. Role checks on POST /api/matches/demo/simulate
  const simAnon = await request('/api/matches/demo/simulate', { method: 'POST' });
  assert.equal(simAnon.status, 401, 'Anonymous simulate must return 401');

  const simFan = await request('/api/matches/demo/simulate', {
    method: 'POST',
    token: fanToken,
  });
  assert.equal(simFan.status, 403, 'Fan simulate must return 403');

  const simAdmin1 = await request<{ ball: { seq: number; innings: number; over: number } }>(
    '/api/matches/demo/simulate',
    {
      method: 'POST',
      token: adminToken,
    },
  );
  assert.ok(
    simAdmin1.status === 200 || simAdmin1.status === 201,
    `Admin simulate must succeed (got ${String(simAdmin1.status)})`,
  );
  const seqBeforeWs = simAdmin1.body.ball.seq;
  step('POST /api/matches/:id/simulate enforces 401/403/admin');

  // 5. WebSocket catch-up + live latency (<1000ms)
  const simAdmin2 = await request<{ ball: { seq: number } }>(
    '/api/matches/demo/simulate',
    { method: 'POST', token: adminToken },
  );
  assert.ok(simAdmin2.body.ball.seq > seqBeforeWs, 'seq must strictly increase');
  const missedSeq = simAdmin2.body.ball.seq;

  const wsReceivedSeqs: number[] = [];
  const wsReceivedAt = new Map<number, number>();
  let liveLatencyMs = -1;

  await new Promise<void>((resolve, reject) => {
    const ws = new WebSocket(`${WS_BASE_URL}/ws?matchId=demo&since=${String(seqBeforeWs)}`);
    let simTriggeredAt = 0;
    let liveTargetSeq = 0;

    const tryFinish = (): void => {
      if (liveTargetSeq > 0) {
        const receivedTime = wsReceivedAt.get(liveTargetSeq);
        if (receivedTime !== undefined) {
          liveLatencyMs = Math.max(0, receivedTime - simTriggeredAt);
          clearTimeout(timer);
          ws.close();
          resolve();
        }
      }
    };

    const timer = setTimeout(() => {
      ws.close();
      reject(new Error('WebSocket contract test timed out'));
    }, 8000);

    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    ws.on('open', () => {
      // Wait briefly for catch-up of missedSeq, then trigger a live ball
      setTimeout(() => {
        void (async () => {
          try {
            simTriggeredAt = Date.now();
            const res = await request<{ ball: { seq: number } }>(
              '/api/matches/demo/simulate',
              { method: 'POST', token: adminToken },
            );
            liveTargetSeq = res.body.ball.seq;
            tryFinish();
          } catch (err) {
            clearTimeout(timer);
            ws.close();
            reject(err instanceof Error ? err : new Error(String(err)));
          }
        })();
      }, 250);
    });

    ws.on('message', (raw) => {
      const text = Buffer.isBuffer(raw)
        ? raw.toString('utf8')
        : Array.isArray(raw)
          ? Buffer.concat(raw).toString('utf8')
          : raw instanceof ArrayBuffer
            ? Buffer.from(raw).toString('utf8')
            : '';
      const msg = JSON.parse(text) as { type: string; seq?: number };
      if (msg.type === 'ball' && typeof msg.seq === 'number') {
        wsReceivedSeqs.push(msg.seq);
        wsReceivedAt.set(msg.seq, Date.now());
        tryFinish();
      }
    });
  });

  assert.ok(wsReceivedSeqs.includes(missedSeq), 'WS catch-up must deliver missed seq');
  for (let i = 1; i < wsReceivedSeqs.length; i += 1) {
    const curr = wsReceivedSeqs[i] ?? 0;
    const prev = wsReceivedSeqs[i - 1] ?? 0;
    assert.ok(
      curr > prev,
      'WS ball seqs must be strictly increasing with no duplicates',
    );
  }
  assert.ok(
    liveLatencyMs >= 0 && liveLatencyMs < 1000,
    `WS live delivery latency must be < 1000ms (got ${String(liveLatencyMs)}ms)`,
  );
  step(`WebSocket /ws catch-up & live delivery (${String(liveLatencyMs)}ms < 1000ms)`);

  // 6. GET /api/matches/demo/balls?since=<seq>
  const ballsRes = await request<{ balls: Array<{ seq: number; type: string }> }>(
    `/api/matches/demo/balls?since=${String(seqBeforeWs)}`,
  );
  assert.equal(ballsRes.status, 200, 'GET /balls must return 200');
  assert.ok(ballsRes.body.balls.length >= 2, 'GET /balls?since must return subsequent balls');
  assert.ok(
    ballsRes.body.balls.every((b) => b.seq > seqBeforeWs && b.type === 'ball'),
    'Every ball must have seq > since and type "ball"',
  );
  step('GET /api/matches/:id/balls?since=<seq>');

  // 7. Predictions + Leaderboard
  const latestBall = ballsRes.body.balls[ballsRes.body.balls.length - 1] as unknown as {
    innings: number;
    over: number;
    scoreboard: { isInningsComplete: boolean; legalBalls: number };
  };
  const targetInnings =
    latestBall.scoreboard.isInningsComplete && latestBall.innings === 1
      ? 2
      : latestBall.innings;
  const targetOver =
    latestBall.scoreboard.isInningsComplete
      ? 1
      : latestBall.over < 20
        ? latestBall.over + 1
        : 1;

  const predRes = await request('/api/matches/demo/predictions', {
    method: 'POST',
    token: fanToken,
    body: { innings: targetInnings, over: targetOver, bucket: '6-10' },
  });
  assert.ok(
    predRes.status === 201 || predRes.status === 200 || predRes.status === 409,
    `POST /predictions returned unexpected status ${String(predRes.status)}`,
  );

  const lbRes = await request<{
    leaderboard: Array<{ name: string; points: number; email?: string }>;
  }>('/api/matches/demo/leaderboard');
  assert.equal(lbRes.status, 200, 'GET /leaderboard must return 200');
  assert.ok(Array.isArray(lbRes.body.leaderboard), 'Leaderboard must be an array');
  for (const row of lbRes.body.leaderboard) {
    assert.equal(row.email, undefined, 'Leaderboard must never expose email');
  }
  step('POST /api/matches/:id/predictions & GET /api/matches/:id/leaderboard');

  // 8. Chat: valid, 422 abuse, and 429 rate limit (>5 in 10s)
  const chatOk = await request('/api/matches/demo/chat', {
    method: 'POST',
    token: fanToken,
    body: { text: 'What a cracker of a delivery!' },
  });
  assert.ok(chatOk.status === 201 || chatOk.status === 200, 'Clean chat must succeed');

  const chatAbuse = await request('/api/matches/demo/chat', {
    method: 'POST',
    token: fanToken,
    body: { text: 'you are a fucking idiot' },
  });
  assert.equal(chatAbuse.status, 422, 'Abusive chat must return 422');

  let hit429 = false;
  for (let i = 0; i < 6; i += 1) {
    const r = await request('/api/matches/demo/chat', {
      method: 'POST',
      token: fanToken,
      body: { text: `Go team go! #${String(i)}` },
    });
    if (r.status === 429) {
      hit429 = true;
      break;
    }
  }
  assert.ok(hit429, 'Sending >5 chat messages within 10s must return 429');
  step('POST /api/matches/:id/chat (allowed, 422 moderation, 429 rate limit)');

  // 9. Ask the match (no auth required)
  const askRes = await request<{ answer: string }>('/api/matches/demo/ask', {
    method: 'POST',
    body: { question: 'What is the current score?' },
  });
  assert.equal(askRes.status, 200, 'POST /ask must return 200');
  assert.equal(typeof askRes.body.answer, 'string', 'POST /ask must return answer string');
  assert.ok(askRes.body.answer.length > 0, 'Answer must not be empty');

  const askRefuse = await request<{ answer: string }>('/api/matches/demo/ask', {
    method: 'POST',
    body: { question: 'Who will win the match and what is the weather?' },
  });
  assert.equal(askRefuse.status, 200, 'Unsupported ask must still return 200');
  assert.ok(askRefuse.body.answer.length > 0, 'Refusal answer must not be empty');
  step('POST /api/matches/:id/ask (stats + refusal)');

  console.log('\nAll black-box contract tests PASSED!');
}

run().catch((err: unknown) => {
  console.error('\n[FAIL] Contract test failed:', err);
  process.exit(1);
});
