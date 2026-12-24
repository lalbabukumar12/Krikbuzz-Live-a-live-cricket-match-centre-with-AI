import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';

void describe('API foundation', async () => {
  await it('GET /api/health returns { status: "ok" }', async () => {
    process.env.DATABASE_URL ??=
      'postgresql://postgres:postgres@localhost:5432/krikbuzz?schema=public';

    const app = createApp();
    const res = await request(app).get('/api/health');

    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { status: 'ok' });
  });

  await it('unknown route returns 404 JSON error', async () => {
    process.env.DATABASE_URL ??=
      'postgresql://postgres:postgres@localhost:5432/krikbuzz?schema=public';

    const app = createApp();
    const res = await request(app).get('/api/does-not-exist');

    assert.equal(res.status, 404);
    assert.equal((res.body as { code?: string }).code, 'NOT_FOUND');
  });

  await it('serves built SPA index.html with no-cache headers for non-API routes', async () => {
    process.env.DATABASE_URL ??=
      'postgresql://postgres:postgres@localhost:5432/krikbuzz?schema=public';

    const app = createApp();
    const res = await request(app).get('/matches/demo');

    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'] ?? '', /text\/html/);
    assert.equal(
      res.headers['cache-control'],
      'no-cache, no-store, must-revalidate',
    );
  });
});
