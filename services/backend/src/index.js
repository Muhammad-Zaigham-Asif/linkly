'use strict';

const { loadConfig } = require('./config');
const { createLogger } = require('./logger');
const { createPool, migrate, withRetry } = require('./db');
const { createLinksRepository } = require('./linksRepository');
const { createApp } = require('./app');

async function main() {
  const config = loadConfig();
  const logger = createLogger({ service: 'backend' });
  const pool = createPool(config.db);
  pool.on('error', (err) => logger.error('idle database client error', { error: err.message }));

  await withRetry(() => migrate(pool), { logger });

  const app = createApp({ repo: createLinksRepository(pool), logger, version: config.version });
  const server = app.listen(config.port, () => {
    logger.info('backend listening', { port: config.port, version: config.version });
  });

  const shutdown = (signal) => {
    logger.info('shutting down', { signal });
    server.close(() => {
      pool.end().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error(JSON.stringify({ level: 'error', msg: 'fatal startup error', error: err.message }));
  process.exit(1);
});
