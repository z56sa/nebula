/**
 * Generic retry helper for background jobs (deliveries, scheduled sends, polls).
 * Usage:
 *   const { withRetry, logFailure } = require('./jobRetry');
 *   await withRetry(() => channel.send(x), { tries: 3, delays: [1000, 3000] });
 * Failures are recorded through caseService.logJobFailure by callers.
 */
'use strict';

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function withRetry(fn, opts = {}) {
  const tries = Math.max(1, Number(opts.tries) || 3);
  const delays = Array.isArray(opts.delays) && opts.delays.length ? opts.delays : [1000, 3000, 9000];
  let lastErr = null;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      return await fn(attempt);
    } catch (e) {
      lastErr = e;
      if (attempt < tries - 1) await sleep(delays[Math.min(attempt, delays.length - 1)]);
    }
  }
  throw lastErr;
}

module.exports = { withRetry, sleep };
