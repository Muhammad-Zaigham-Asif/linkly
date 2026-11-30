'use strict';

const request = require('supertest');
const { createApp, MAX_CODE_ATTEMPTS } = require('../src/app');
const { createFakeRepo, silentLogger } = require('./helpers');

function build(options = {}) {
  const repo = options.repo || createFakeRepo();
  const app = createApp({ repo, logger: silentLogger, version: 'v1.0.7', ...options });
  return { app, repo };
}

describe('health endpoints', () => {
  test('GET /api/health reports ok and db up', async () => {
    const { app } = build();
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', service: 'backend', version: 'v1.0.7', db: 'up' });
  });

  test('GET /api/health stays 200 (liveness) when the db is down', async () => {
    const { app } = build({ repo: createFakeRepo({ failPing: true }) });
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.db).toBe('down');
  });

  test('GET /api/ready is 200 when the db answers', async () => {
    const { app } = build();
    const res = await request(app).get('/api/ready');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ready');
  });

  test('GET /api/ready is 503 when the db is down', async () => {
    const { app } = build({ repo: createFakeRepo({ failPing: true }) });
    const res = await request(app).get('/api/ready');
    expect(res.status).toBe(503);
    expect(res.body.status).toBe('unavailable');
  });

  test('does not expose the x-powered-by header', async () => {
    const { app } = build();
    const res = await request(app).get('/api/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});

describe('POST /api/links', () => {
  test('creates a short link for a valid URL', async () => {
    const { app, repo } = build();
    const res = await request(app).post('/api/links').send({ url: 'https://example.com/a?b=1' });
    expect(res.status).toBe(201);
    expect(res.body.url).toBe('https://example.com/a?b=1');
    expect(res.body.code).toMatch(/^[A-Za-z0-9]{7}$/);
    expect(res.body.shortPath).toBe(`/r/${res.body.code}`);
    expect(res.body.clicks).toBe(0);
    expect(repo.rows.size).toBe(1);
  });

  test.each([
    [{}],
    [{ url: '' }],
    [{ url: 'not a url' }],
    [{ url: 'javascript:alert(1)' }],
    [{ url: 'ftp://example.com/file' }],
    [{ url: 42 }],
  ])('rejects invalid payload %j with 400', async (payload) => {
    const { app } = build();
    const res = await request(app).post('/api/links').send(payload);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('invalid_url');
  });

  test('rejects malformed JSON with 400', async () => {
    const { app } = build();
    const res = await request(app).post('/api/links').set('Content-Type', 'application/json').send('{"url": ');
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('bad_request');
  });

  test('retries when a generated code collides', async () => {
    const codes = ['dupe123', 'dupe123', 'fresh45'];
    const { app } = build({ codeGenerator: () => codes.shift() });
    await request(app).post('/api/links').send({ url: 'https://a.example' }).expect(201);
    const res = await request(app).post('/api/links').send({ url: 'https://b.example' });
    expect(res.status).toBe(201);
    expect(res.body.code).toBe('fresh45');
  });

  test('returns 500 after exhausting code attempts', async () => {
    const { app } = build({ codeGenerator: () => 'always1' });
    await request(app).post('/api/links').send({ url: 'https://a.example' }).expect(201);
    const res = await request(app).post('/api/links').send({ url: 'https://b.example' });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'internal_error' });
    expect(MAX_CODE_ATTEMPTS).toBeGreaterThan(1);
  });

  test('returns 500 without leaking details when the db fails', async () => {
    const repo = createFakeRepo();
    repo.create = async () => {
      throw new Error('secret internal detail');
    };
    const { app } = build({ repo });
    const res = await request(app).post('/api/links').send({ url: 'https://a.example' });
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain('secret');
  });
});

describe('reading links', () => {
  test('GET /api/links lists most recent first and honours limit', async () => {
    const { app } = build();
    for (const u of ['https://1.example', 'https://2.example', 'https://3.example']) {
      await request(app).post('/api/links').send({ url: u }).expect(201);
    }
    const res = await request(app).get('/api/links?limit=2');
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(2);
    expect(res.body.items[0].url).toBe('https://3.example/');
    expect(res.body.items[0].shortPath).toMatch(/^\/r\//);
  });

  test('GET /api/links/:code returns the link', async () => {
    const { app } = build();
    const created = await request(app).post('/api/links').send({ url: 'https://x.example' });
    const res = await request(app).get(`/api/links/${created.body.code}`);
    expect(res.status).toBe(200);
    expect(res.body.url).toBe('https://x.example/');
  });

  test('GET /api/links/:code returns 404 for unknown and malformed codes', async () => {
    const { app } = build();
    await request(app).get('/api/links/abcdefg').expect(404);
    await request(app).get('/api/links/bad!code').expect(404);
  });
});

describe('GET /r/:code', () => {
  test('redirects with 302 and counts the click', async () => {
    const { app } = build();
    const created = await request(app).post('/api/links').send({ url: 'https://dest.example/p' });
    const res = await request(app).get(`/r/${created.body.code}`);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('https://dest.example/p');
    const after = await request(app).get(`/api/links/${created.body.code}`);
    expect(after.body.clicks).toBe(1);
  });

  test('returns 404 for unknown and malformed codes', async () => {
    const { app } = build();
    await request(app).get('/r/zzzzzzz').expect(404);
    await request(app).get('/r/x').expect(404);
  });
});

test('unknown routes return JSON 404', async () => {
  const { app } = build();
  const res = await request(app).get('/nope');
  expect(res.status).toBe(404);
  expect(res.body).toEqual({ error: 'not_found' });
});
