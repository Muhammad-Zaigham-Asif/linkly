'use strict';

const MAX_URL_LENGTH = 2048;

/**
 * Returns a normalised absolute http(s) URL, or null when the input is not acceptable.
 * Only http and https are allowed so the redirect endpoint can never be used to
 * serve javascript:, data: or file: URLs.
 */
function normalizeUrl(input) {
  if (typeof input !== 'string') {
    return null;
  }
  const trimmed = input.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_URL_LENGTH) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  if (!parsed.hostname || parsed.username || parsed.password) {
    return null;
  }
  return parsed.toString();
}

function parseLimit(value, { fallback = 20, max = 50 } = {}) {
  const n = Number.parseInt(value, 10);
  if (Number.isNaN(n) || n < 1) {
    return fallback;
  }
  return Math.min(n, max);
}

module.exports = { normalizeUrl, parseLimit, MAX_URL_LENGTH };
