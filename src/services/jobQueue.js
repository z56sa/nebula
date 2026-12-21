/**
 * In-process background job queue with bounded concurrency, retries with
 * exponential backoff, and persistent failure logging (job_failures table).
 */
const metrics = require('../utils/metrics');
const logger = require('../utils/logger');

let _seq = 0;

class JobQueue {
  constructor({ name = 'default', concurrency = 2, maxAttempts = 3, baseDelayMs = 500, maxDelayMs = 30000, logFailure = null } = {}) {
    this.name = name;
    this.concurrency = Math.max(1, Number(concurrency) || 1);
    this.maxAttempts = Math.max(1, Number(maxAttempts) || 1);
    this.baseDelayMs = Math.max(0, Number(baseDelayMs) || 0);
    this.maxDelayMs = Math.max(this.baseDelayMs, Number(maxDelayMs) || 0);
    this.logFailure = logFailure;
    this.pending = [];
    this.active = 0;
    this.processed = 0;
    this.failed = 0;
    this.stopped = false;
    this._timers = new Set();
    this._idleResolvers = [];
  }

  add(jobName, fn, meta = {}) {
    if (typeof fn !== 'function') return null;
    if (this.stopped) return null;
    const id = ++_seq;
    const job = {
      id,
      name: String(jobName || 'job'),
      fn,
      meta: meta || {},
      attempts: 0,
      maxAttempts: Math.max(1, Number(meta.maxAttempts) || this.maxAttempts)
    };
    this.pending.push(job);
    this._drain();
    return id;
  }

  _drain() {
    while (!this.stopped && this.active < this.concurrency && this.pending.length) {
      const job = this.pending.shift();
      this.active++;
      this._run(job);
    }
    if (this.active === 0 && this.pending.length === 0 && this._timers.size === 0) {
      const resolvers = this._idleResolvers.splice(0);
      for (const r of resolvers) r();
    }
  }

  async _run(job) {
    job.attempts++;
    try {
      await job.fn(job);
      this.processed++;
      try { metrics.inc('jobs_processed_total', { queue: this.name, job: job.name }); } catch {}
    } catch (err) {
      if (job.attempts < job.maxAttempts && !this.stopped) {
        const delay = Math.min(this.maxDelayMs, this.baseDelayMs * Math.pow(2, job.attempts - 1));
        try { metrics.inc('jobs_retried_total', { queue: this.name, job: job.name }); } catch {}
        const t = setTimeout(() => {
          this._timers.delete(t);
          if (this.stopped) return;
          this.pending.push(job);
          this._drain();
        }, delay);
        this._timers.add(t);
      } else {
        this.failed++;
        try { metrics.inc('jobs_failed_total', { queue: this.name, job: job.name }); } catch {}
        logger.warn(`[JobQueue:${this.name}] ${job.name} failed after ${job.attempts} attempt(s): ${err && err.message ? err.message : err}`);
        if (typeof this.logFailure === 'function') {
          try { this.logFailure(job, err); } catch {}
        }
      }
    } finally {
      this.active--;
      this._drain();
    }
  }

  drain() {
    if (this.active === 0 && this.pending.length === 0 && this._timers.size === 0) return Promise.resolve();
    return new Promise(resolve => this._idleResolvers.push(resolve));
  }

  stop() {
    this.stopped = true;
    for (const t of this._timers) clearTimeout(t);
    this._timers.clear();
    this.pending.length = 0;
    const resolvers = this._idleResolvers.splice(0);
    for (const r of resolvers) r();
  }

  stats() {
    return {
      name: this.name,
      concurrency: this.concurrency,
      pending: this.pending.length,
      active: this.active,
      processed: this.processed,
      failed: this.failed,
      stopped: this.stopped
    };
  }
}

function _persistFailure(job, err) {
  try {
    const database = require('../database');
    const raw = database && database.db;
    if (!raw) return;
    const caseService = require('./caseService');
    if (caseService && typeof caseService.logJobFailure === 'function') {
      caseService.logJobFailure(raw, job.meta && job.meta.guildId, job.name, job.meta && job.meta.refId, err, job.attempts);
    }
  } catch {}
}

const defaultQueue = new JobQueue({ name: 'default', concurrency: 2, maxAttempts: 3, logFailure: _persistFailure });

module.exports = {
  JobQueue,
  enqueue: (name, fn, meta) => defaultQueue.add(name, fn, meta),
  getQueue: () => defaultQueue,
  stats: () => defaultQueue.stats(),
  stop: () => defaultQueue.stop()
};
