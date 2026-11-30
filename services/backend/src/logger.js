'use strict';

/**
 * Minimal structured (JSON-lines) logger. CloudWatch Logs Insights can query
 * every field directly, e.g. `filter level = "error" | stats count() by bin(1m)`.
 */
function createLogger({ service = 'backend', silent = false, sink = console } = {}) {
  const write = (level, msg, fields = {}) => {
    if (silent) {
      return;
    }
    const line = JSON.stringify({ time: new Date().toISOString(), level, service, msg, ...fields });
    if (level === 'error') {
      sink.error(line);
    } else {
      sink.log(line);
    }
  };
  return {
    info: (msg, fields) => write('info', msg, fields),
    warn: (msg, fields) => write('warn', msg, fields),
    error: (msg, fields) => write('error', msg, fields),
  };
}

module.exports = { createLogger };
