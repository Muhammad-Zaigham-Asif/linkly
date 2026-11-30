'use strict';

const express = require('express');
const { generateCode, isValidCode } = require('./codegen');
const { normalizeUrl, parseLimit } = require('./validation');
const { isUniqueViolation } = require('./linksRepository');

const MAX_CODE_ATTEMPTS = 5;

function createApp({ repo, logger, version = 'dev', codeGenerator = generateCode }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // behind the ALB / nginx
  app.use(express.json({ limit: '10kb' }));

  // Access log: one JSON line per request -> CloudWatch Logs.
  app.use((req, res, next) => {
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - started) / 1e6;
      logger.info('request', {
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Math.round(durationMs * 100) / 100,
      });
    });
    next();
  });

  // Liveness: used by the ALB target group and ASG. Does not fail when the DB is
  // down, so a database outage does not make the ASG recycle every instance.
  app.get('/api/health', async (_req, res) => {
    let db = 'up';
    try {
      await repo.ping();
    } catch {
      db = 'down';
    }
    res.json({ status: 'ok', service: 'backend', version, db });
  });

  // Readiness: used by the post-deployment smoke test. Fails when the DB is unreachable.
  app.get('/api/ready', async (_req, res) => {
    try {
      await repo.ping();
      res.json({ status: 'ready', service: 'backend', version });
    } catch (err) {
      logger.error('readiness check failed', { error: err.message });
      res.status(503).json({ status: 'unavailable', service: 'backend', version });
    }
  });

  app.post('/api/links', async (req, res) => {
    const url = normalizeUrl(req.body && req.body.url);
    if (!url) {
      return res.status(400).json({ error: 'invalid_url', message: 'Provide an absolute http(s) URL.' });
    }
    for (let attempt = 1; attempt <= MAX_CODE_ATTEMPTS; attempt += 1) {
      try {
        const link = await repo.create(codeGenerator(), url);
        logger.info('link created', { code: link.code });
        return res.status(201).json({ ...link, shortPath: `/r/${link.code}` });
      } catch (err) {
        if (!isUniqueViolation(err)) {
          throw err;
        }
      }
    }
    throw new Error('could not allocate a unique short code');
  });

  app.get('/api/links', async (req, res) => {
    const links = await repo.recent(parseLimit(req.query.limit));
    res.json({ items: links.map((l) => ({ ...l, shortPath: `/r/${l.code}` })) });
  });

  app.get('/api/links/:code', async (req, res) => {
    const { code } = req.params;
    const link = isValidCode(code) ? await repo.findByCode(code) : null;
    if (!link) {
      return res.status(404).json({ error: 'not_found' });
    }
    return res.json({ ...link, shortPath: `/r/${link.code}` });
  });

  app.get('/r/:code', async (req, res) => {
    const { code } = req.params;
    const url = isValidCode(code) ? await repo.recordClick(code) : null;
    if (!url) {
      return res.status(404).type('text/plain').send('Short link not found');
    }
    // Target URL was validated (http/https only) when the link was created.
    return res.redirect(302, url);
  });

  app.use((_req, res) => {
    res.status(404).json({ error: 'not_found' });
  });

  // Central error handler: log details, never leak stack traces to clients.
  app.use((err, req, res, _next) => {
    if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') {
      return res.status(400).json({ error: 'bad_request' });
    }
    logger.error('unhandled error', { error: err.message, path: req.path });
    return res.status(500).json({ error: 'internal_error' });
  });

  return app;
}

module.exports = { createApp, MAX_CODE_ATTEMPTS };
