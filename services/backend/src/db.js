'use strict';

const { Pool } = require('pg');

// Arbitrary constant so that only one instance runs the migration at a time
// when several instances boot together behind the Auto Scaling Group.
const MIGRATION_LOCK_ID = 727274;

const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS links (
    code        VARCHAR(16) PRIMARY KEY,
    url         TEXT        NOT NULL,
    clicks      INTEGER     NOT NULL DEFAULT 0,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS links_created_at_idx ON links (created_at DESC);
`;

function createPool(dbConfig) {
  return new Pool(dbConfig);
}

async function migrate(pool) {
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);
    await client.query(SCHEMA_SQL);
  } finally {
    try {
      await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_ID]);
    } finally {
      client.release();
    }
  }
}

/** Retries `fn` with linear back-off; used while RDS / the db container is starting. */
async function withRetry(fn, { attempts = 10, delayMs = 3000, logger, sleep } = {}) {
  const wait = sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (logger) {
        logger.warn('database not ready, retrying', { attempt, error: err.message });
      }
      if (attempt < attempts) {
        await wait(delayMs * attempt);
      }
    }
  }
  throw lastError;
}

module.exports = { createPool, migrate, withRetry, SCHEMA_SQL, MIGRATION_LOCK_ID };
