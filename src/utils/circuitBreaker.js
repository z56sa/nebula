/**
 * Circuit breaker + retry helper for outbound integrations (Discord, Gemini, Turso, webhooks).
 * Prevents cascading failures and thundering-herd retries during outages.
 */
const metrics = require('./metrics');

class CircuitOpenError extends Error {
  constructor(name, retryAfterMs) {
    super(`Circuit ${name} is open (retry in ${Math.ceil(retryAfterMs / 1000)}s)`);
    this.name = 'CircuitOpenError';
    this.code = 'CIRCUIT_OPEN';
    this.retryAfterMs = retryAfterMs;
  }
}

class CircuitBreaker {
  constructor(name, { failureThreshold = 5, resetTimeoutMs = 30000, halfOpenMaxCalls = 1, now = () => Date.now() } = {}) {
    this.name = String(name || 'default');
    this.failureThreshold = Math.max(1, Number(failureThreshold) || 5);
    this.resetTimeoutMs = Math.max(1000, Number(resetTimeoutMs) || 30000);
    this.halfOpenMaxCalls = Math.max(1, Number(halfOpenMaxCalls) || 1);
    this._now = now;
    this.state = 'closed';
    this.failures = 0;
    this.successes = 0;
    this.totalFailures = 0;
    this.totalSuccesses = 0;
    this.openedAt = 0;
    this._halfOpenInFlight = 0;
  }

  _refreshState() {
    if (this.state === 'open' && this._now() - this.openedAt >= this.resetTimeoutMs) {
      this.state = 'half_open';
      this._halfOpenInFlight = 0;
    }
  }

  async execute(fn) {
    this._refreshState();
    if (this.state === 'open') {
      const retryAfterMs = Math.max(0, this.resetTimeoutMs - (this._now() - this.openedAt));
      try { metrics.inc('circuit_breaker_rejected_total', { breaker: this.name }); } catch {}
      throw new CircuitOpenError(this.name, retryAfterMs);
    }
    if (this.state === 'half_open') {
      if (this._halfOpenInFlight >= this.halfOpenMaxCalls) {
        try { metrics.inc('circuit_breaker_rejected_total', { breaker: this.name }); } catch {}
        throw new CircuitOpenError(this.name, this.resetTimeoutMs);
      }
      this._halfOpenInFlight++;
    }
    try {
      const result = await fn();
      this._onSuccess();
      return result;
    } catch (err) {
      this._onFailure();
      throw err;
    } finally {
      if (this.state === 'half_open' && this._halfOpenInFlight > 0) this._halfOpenInFlight--;
    }
  }

  _onSuccess() {
    this.successes++;
    this.totalSuccesses++;
    this.failures = 0;
    if (this.state !== 'closed') {
      try { metrics.inc('circuit_breaker_closed_total', { breaker: this.name }); } catch {}
    }
    this.state = 'closed';
  }

  _onFailure() {
    this.failures++;
    this.totalFailures++;
    if (this.state === 'half_open' || this.failures >= this.failureThreshold) {
      this.state = 'open';
      this.openedAt = this._now();
      try { metrics.inc('circuit_breaker_opened_total', { breaker: this.name }); } catch {}
    }
  }

  reset() {
    this.state = 'closed';
    this.failures = 0;
    this.openedAt = 0;
    this._halfOpenInFlight = 0;
  }

  getState() {
    this._refreshState();
    return {
      name: this.name,
      state: this.state,
      failures: this.failures,
      totalFailures: this.totalFailures,
      totalSuccesses: this.totalSuccesses,
      retryAfterMs: this.state === 'open' ? Math.max(0, this.resetTimeoutMs - (this._now() - this.openedAt)) : 0
    };
  }
}

const _breakers = new Map();
function getBreaker(name, opts) {
  const key = String(name || 'default');
  if (!_breakers.has(key)) _breakers.set(key, new CircuitBreaker(key, opts));
  return _breakers.get(key);
}
function resetAllBreakers() {
  for (const b of _breakers.values()) b.reset();
}
function getBreakersStatus() {
  return Array.from(_breakers.values()).map(b => b.getState());
}

function defaultShouldRetry(err) {
  if (!err) return false;
  if (err.code === 'CIRCUIT_OPEN') return false;
  const status = Number(err.status || err.statusCode || err.code || 0);
  if ([400, 401, 403, 404, 422].includes(status)) return false;
  return true;
}

const _defaultSleep = (ms) => new Promise(r => setTimeout(r, ms));

async function withRetry(fn, {
  retries = 3,
  baseDelayMs = 200,
  maxDelayMs = 5000,
  factor = 2,
  jitter = true,
  shouldRetry = defaultShouldRetry,
  onRetry = null,
  sleep = _defaultSleep,
  name = 'operation'
} = {}) {
  let attempt = 0;
  let lastErr;
  while (attempt <= retries) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastErr = err;
      if (attempt >= retries || !shouldRetry(err)) break;
      const exp = Math.min(maxDelayMs, baseDelayMs * Math.pow(factor, attempt));
      const delay = Math.max(0, Math.round(jitter ? exp * (0.5 + Math.random() * 0.5) : exp));
      try { metrics.inc('retry_attempts_total', { operation: name }); } catch {}
      if (typeof onRetry === 'function') {
        try { onRetry(err, attempt + 1, delay); } catch {}
      }
      await sleep(delay);
      attempt++;
    }
  }
  try { metrics.inc('retry_exhausted_total', { operation: name }); } catch {}
  throw lastErr;
}

module.exports = {
  CircuitBreaker,
  CircuitOpenError,
  getBreaker,
  resetAllBreakers,
  getBreakersStatus,
  withRetry,
  defaultShouldRetry
};
