'use strict';

/** In-memory stand-in for the Postgres repository, used by the API tests. */
function createFakeRepo({ failPing = false } = {}) {
  const rows = new Map();
  let clock = Date.parse('2026-01-01T00:00:00Z');
  return {
    rows,
    failPing,
    async ping() {
      if (this.failPing) {
        throw new Error('connection refused');
      }
    },
    async create(code, url) {
      if (rows.has(code)) {
        const err = new Error('duplicate key');
        err.code = '23505';
        throw err;
      }
      clock += 1000;
      const link = { code, url, clicks: 0, createdAt: new Date(clock).toISOString() };
      rows.set(code, link);
      return { ...link };
    },
    async findByCode(code) {
      return rows.has(code) ? { ...rows.get(code) } : null;
    },
    async recent(limit) {
      return [...rows.values()]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, limit)
        .map((l) => ({ ...l }));
    },
    async recordClick(code) {
      const link = rows.get(code);
      if (!link) {
        return null;
      }
      link.clicks += 1;
      return link.url;
    },
  };
}

const silentLogger = { info() {}, warn() {}, error() {} };

module.exports = { createFakeRepo, silentLogger };
