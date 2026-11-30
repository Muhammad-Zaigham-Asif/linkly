/* Pure helpers shared by the browser UI and the Jest tests. */
(function (root) {
  'use strict';

  function looksLikeUrl(value) {
    if (typeof value !== 'string') {
      return false;
    }
    const trimmed = value.trim();
    if (trimmed.length === 0 || trimmed.length > 2048) {
      return false;
    }
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }

  function buildShortUrl(origin, shortPath) {
    return String(origin).replace(/\/+$/, '') + shortPath;
  }

  function formatClicks(n) {
    const count = Number(n) || 0;
    return count === 1 ? '1 click' : `${count} clicks`;
  }

  function truncate(text, max) {
    const s = String(text);
    return s.length > max ? `${s.slice(0, Math.max(0, max - 1))}…` : s;
  }

  const api = { looksLikeUrl, buildShortUrl, formatClicks, truncate };
  root.LinklyValidate = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window === 'undefined' ? globalThis : window);
