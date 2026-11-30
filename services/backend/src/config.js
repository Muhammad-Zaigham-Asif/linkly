'use strict';

const fs = require('node:fs');

/**
 * Reads DB credentials either from plain env vars (local Docker Compose) or from a
 * JSON secret file mounted by the EC2 bootstrap script (AWS Secrets Manager value).
 */
function readCredentials(env) {
  if (env.DB_SECRET_FILE) {
    const secret = JSON.parse(fs.readFileSync(env.DB_SECRET_FILE, 'utf8'));
    if (!secret.username || !secret.password) {
      throw new Error('DB secret file must contain "username" and "password"');
    }
    return { user: secret.username, password: secret.password };
  }
  return { user: env.PGUSER || 'linkly', password: env.PGPASSWORD };
}

function readSsl(env) {
  if (env.DB_SSL !== 'true') {
    return false;
  }
  const ssl = { rejectUnauthorized: true };
  if (env.DB_SSL_CA_FILE) {
    ssl.ca = fs.readFileSync(env.DB_SSL_CA_FILE, 'utf8');
  }
  return ssl;
}

function loadConfig(env = process.env) {
  const { user, password } = readCredentials(env);
  return {
    port: Number(env.PORT || 3000),
    version: env.APP_VERSION || 'dev',
    db: {
      host: env.PGHOST || 'localhost',
      port: Number(env.PGPORT || 5432),
      database: env.PGDATABASE || 'linkly',
      user,
      password,
      ssl: readSsl(env),
      max: Number(env.DB_POOL_MAX || 10),
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30000,
    },
  };
}

module.exports = { loadConfig };
