'use strict';

const UNIQUE_VIOLATION = '23505';

function toLink(row) {
  return {
    code: row.code,
    url: row.url,
    clicks: Number(row.clicks),
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
  };
}

/** Thin data-access layer over node-postgres. Every query is parameterised. */
function createLinksRepository(pool) {
  return {
    async ping() {
      await pool.query('SELECT 1');
    },

    async create(code, url) {
      const { rows } = await pool.query(
        'INSERT INTO links (code, url) VALUES ($1, $2) RETURNING code, url, clicks, created_at',
        [code, url],
      );
      return toLink(rows[0]);
    },

    async findByCode(code) {
      const { rows } = await pool.query('SELECT code, url, clicks, created_at FROM links WHERE code = $1', [code]);
      return rows.length ? toLink(rows[0]) : null;
    },

    async recent(limit) {
      const { rows } = await pool.query(
        'SELECT code, url, clicks, created_at FROM links ORDER BY created_at DESC LIMIT $1',
        [limit],
      );
      return rows.map(toLink);
    },

    /** Increments the counter and returns the target URL in one round trip. */
    async recordClick(code) {
      const { rows } = await pool.query('UPDATE links SET clicks = clicks + 1 WHERE code = $1 RETURNING url', [code]);
      return rows.length ? rows[0].url : null;
    },
  };
}

function isUniqueViolation(err) {
  return Boolean(err) && err.code === UNIQUE_VIOLATION;
}

module.exports = { createLinksRepository, isUniqueViolation, toLink };
