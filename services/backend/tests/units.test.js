'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { generateCode, isValidCode, ALPHABET } = require('../src/codegen');
const { normalizeUrl, parseLimit, MAX_URL_LENGTH } = require('../src/validation');
const { loadConfig } = require('../src/config');
const { createLogger } = require('../src/logger');
const { migrate, withRetry, MIGRATION_LOCK_ID } = require('../src/db');
const { createLinksRepository, isUniqueViolation, toLink } = require('../src/linksRepository');

describe('codegen', () => {
  test('generates base62 codes of the requested length', () => {
    for (let i = 0; i < 200; i += 1) {
      const code = generateCode();
      expect(code).toHaveLength(7);
      expect([...code].every((c) => ALPHABET.includes(c))).toBe(true);
    }
    expect(generateCode(12)).toHaveLength(12);
  });

  test('validates codes', () => {
    expect(isValidCode('abc123X')).toBe(true);
    expect(isValidCode('ab')).toBe(false);
    expect(isValidCode('a'.repeat(17))).toBe(false);
    expect(isValidCode('../etc')).toBe(false);
    expect(isValidCode(undefined)).toBe(false);
  });
});

describe('validation', () => {
  test('normalizes good URLs', () => {
    expect(normalizeUrl('  https://Example.com/path ')).toBe('https://example.com/path');
    expect(normalizeUrl('http://example.com')).toBe('http://example.com/');
  });

  test('rejects bad URLs', () => {
    expect(normalizeUrl('mailto:a@b.c')).toBeNull();
    expect(normalizeUrl('https://user:pw@example.com')).toBeNull();
    expect(normalizeUrl(`https://e.com/${'a'.repeat(MAX_URL_LENGTH)}`)).toBeNull();
    expect(normalizeUrl('   ')).toBeNull();
    expect(normalizeUrl(null)).toBeNull();
    expect(normalizeUrl('http://')).toBeNull();
  });

  test('parses limits', () => {
    expect(parseLimit(undefined)).toBe(20);
    expect(parseLimit('5')).toBe(5);
    expect(parseLimit('0')).toBe(20);
    expect(parseLimit('abc')).toBe(20);
    expect(parseLimit('500')).toBe(50);
  });
});

describe('config', () => {
  test('uses defaults for local development', () => {
    const cfg = loadConfig({ PGPASSWORD: 'pw' });
    expect(cfg.port).toBe(3000);
    expect(cfg.version).toBe('dev');
    expect(cfg.db).toMatchObject({
      host: 'localhost',
      port: 5432,
      database: 'linkly',
      user: 'linkly',
      password: 'pw',
      ssl: false,
    });
  });

  test('reads credentials from a secret file and enables TLS with a CA', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'linkly-'));
    const secretFile = path.join(dir, 'db.json');
    const caFile = path.join(dir, 'ca.pem');
    fs.writeFileSync(secretFile, JSON.stringify({ username: 'app', password: 's3cret' }));
    fs.writeFileSync(caFile, 'CERT');
    const cfg = loadConfig({
      DB_SECRET_FILE: secretFile,
      DB_SSL: 'true',
      DB_SSL_CA_FILE: caFile,
      PGHOST: 'db.internal',
      PORT: '4000',
      APP_VERSION: 'v1.2.3',
    });
    expect(cfg.db.user).toBe('app');
    expect(cfg.db.password).toBe('s3cret');
    expect(cfg.db.ssl).toEqual({ rejectUnauthorized: true, ca: 'CERT' });
    expect(cfg.port).toBe(4000);
    expect(cfg.version).toBe('v1.2.3');
  });

  test('enables TLS without a custom CA', () => {
    expect(loadConfig({ DB_SSL: 'true' }).db.ssl).toEqual({ rejectUnauthorized: true });
  });

  test('fails fast on an incomplete secret file', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'linkly-')), 'db.json');
    fs.writeFileSync(file, JSON.stringify({ username: 'only-user' }));
    expect(() => loadConfig({ DB_SECRET_FILE: file })).toThrow(/username/);
  });
});

describe('logger', () => {
  test('writes JSON lines and routes errors to stderr', () => {
    const sink = { log: jest.fn(), error: jest.fn() };
    const logger = createLogger({ sink });
    logger.info('hello', { a: 1 });
    logger.warn('careful');
    logger.error('boom');
    expect(JSON.parse(sink.log.mock.calls[0][0])).toMatchObject({
      level: 'info',
      msg: 'hello',
      a: 1,
      service: 'backend',
    });
    expect(sink.log).toHaveBeenCalledTimes(2);
    expect(JSON.parse(sink.error.mock.calls[0][0]).level).toBe('error');
  });

  test('silent logger writes nothing', () => {
    const sink = { log: jest.fn(), error: jest.fn() };
    createLogger({ sink, silent: true }).error('x');
    expect(sink.error).not.toHaveBeenCalled();
  });
});

describe('db helpers', () => {
  test('migrate takes and releases an advisory lock', async () => {
    const calls = [];
    const client = {
      query: jest.fn(async (sql, params) => calls.push([sql.trim().slice(0, 30), params])),
      release: jest.fn(),
    };
    await migrate({ connect: async () => client });
    expect(calls[0]).toEqual(['SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_ID]]);
    expect(calls[1][0]).toContain('CREATE TABLE IF NOT EXISTS');
    expect(calls[2]).toEqual(['SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_ID]]);
    expect(client.release).toHaveBeenCalled();
  });

  test('migrate releases the client even when the schema query fails', async () => {
    const client = {
      query: jest.fn(async (sql) => {
        if (sql.includes('CREATE TABLE')) {
          throw new Error('denied');
        }
      }),
      release: jest.fn(),
    };
    await expect(migrate({ connect: async () => client })).rejects.toThrow('denied');
    expect(client.release).toHaveBeenCalled();
  });

  test('withRetry retries then succeeds', async () => {
    const fn = jest.fn().mockRejectedValueOnce(new Error('not yet')).mockResolvedValue('ok');
    const logger = { warn: jest.fn() };
    await expect(withRetry(fn, { attempts: 3, delayMs: 1, logger, sleep: async () => {} })).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(2);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  test('withRetry gives up after the last attempt', async () => {
    const fn = jest.fn().mockRejectedValue(new Error('down'));
    await expect(withRetry(fn, { attempts: 2, delayMs: 1 })).rejects.toThrow('down');
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

describe('links repository', () => {
  const row = { code: 'abc1234', url: 'https://e.com/', clicks: '3', created_at: new Date('2026-02-01T00:00:00Z') };

  test('maps rows and uses parameterised queries', async () => {
    const pool = { query: jest.fn(async () => ({ rows: [row] })) };
    const repo = createLinksRepository(pool);
    await repo.ping();
    expect(await repo.create('abc1234', 'https://e.com/')).toEqual({
      code: 'abc1234',
      url: 'https://e.com/',
      clicks: 3,
      createdAt: '2026-02-01T00:00:00.000Z',
    });
    expect((await repo.findByCode('abc1234')).clicks).toBe(3);
    expect(await repo.recent(5)).toHaveLength(1);
    expect(await repo.recordClick('abc1234')).toBe('https://e.com/');
    // Regression test for the v1.0.2 incident: the INSERT must target the real table.
    expect(pool.query.mock.calls[1][0]).toMatch(/^INSERT INTO links \(code, url\)/);
    for (const [sql, params] of pool.query.mock.calls.slice(1)) {
      expect(sql).toMatch(/\$1/);
      expect(Array.isArray(params)).toBe(true);
    }
  });

  test('returns null when nothing matches', async () => {
    const repo = createLinksRepository({ query: async () => ({ rows: [] }) });
    expect(await repo.findByCode('nothere')).toBeNull();
    expect(await repo.recordClick('nothere')).toBeNull();
  });

  test('helpers', () => {
    expect(isUniqueViolation({ code: '23505' })).toBe(true);
    expect(isUniqueViolation(new Error('x'))).toBe(false);
    expect(isUniqueViolation(undefined)).toBe(false);
    expect(toLink({ ...row, created_at: '2026-01-01' }).createdAt).toBe('2026-01-01');
  });
});
