/**
 * Scheduled database maintenance: integrity checks and local backups.
 * Runs inside the background job queue so heavy I/O never blocks the event loop.
 */
const fs = require('fs');
const path = require('path');
const jobQueue = require('./jobQueue');
const logger = require('../utils/logger');
const metrics = require('../utils/metrics');

let _timer = null;
let _lastIntegrity = null;
let _lastBackup = null;
let _running = false;

function _intervalMs() {
  const n = Number(process.env.DB_MAINTENANCE_INTERVAL_MS);
  return Number.isFinite(n) && n >= 60000 ? n : 24 * 60 * 60 * 1000;
}

function runIntegrityCheck(rawDb) {
  const started = Date.now();
  try {
    if (!rawDb || typeof rawDb.prepare !== 'function') {
      return { ok: false, error: 'database unavailable', durationMs: 0 };
    }
    const rows = rawDb.prepare('PRAGMA integrity_check').all();
    const messages = (rows || []).map(r => r.integrity_check || Object.values(r)[0]);
    const ok = messages.length === 1 && String(messages[0]).toLowerCase() === 'ok';
    const result = {
      ok,
      messages: ok ? [] : messages.slice(0, 10),
      durationMs: Date.now() - started,
      checkedAt: Date.now()
    };
    _lastIntegrity = result;
    try {
      metrics.setGauge('db_integrity_ok', ok ? 1 : 0);
      metrics.setGauge('db_integrity_duration_ms', result.durationMs);
    } catch {}
    if (!ok) logger.error('[DB Maintenance] integrity_check failed: ' + messages.slice(0, 3).join('; '));
    return result;
  } catch (e) {
    const result = { ok: false, error: e && e.message ? e.message : String(e), durationMs: Date.now() - started, checkedAt: Date.now() };
    _lastIntegrity = result;
    return result;
  }
}

async function runBackup(rawDb, opts = {}) {
  const started = Date.now();
  try {
    if (!rawDb || typeof rawDb.backup !== 'function') {
      return { ok: false, skipped: true, reason: 'backup unsupported', durationMs: 0 };
    }
    const dbPath = (() => {
      try {
        const row = rawDb.prepare('PRAGMA database_list').get();
        return row && row.file ? row.file : '';
      } catch { return ''; }
    })();
    const dir = opts.backupDir || process.env.BACKUP_DIR || (dbPath ? path.join(path.dirname(dbPath), 'backups') : path.join(process.cwd(), 'data', 'backups'));
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, 'nebula_scheduled_backup.db');
    await rawDb.backup(target);
    let size = 0;
    try { size = fs.statSync(target).size; } catch {}
    const result = { ok: true, target, size, durationMs: Date.now() - started, at: Date.now() };
    _lastBackup = result;
    try { metrics.inc('db_backups_total', { ok: 'true' }); } catch {}
    return result;
  } catch (e) {
    const result = { ok: false, error: e && e.message ? e.message : String(e), durationMs: Date.now() - started, at: Date.now() };
    _lastBackup = result;
    try { metrics.inc('db_backups_total', { ok: 'false' }); } catch {}
    logger.warn('[DB Maintenance] backup failed: ' + result.error);
    return result;
  }
}

async function runOnce(opts = {}) {
  if (_running) return { skipped: true, reason: 'already running' };
  _running = true;
  try {
    let rawDb = opts.rawDb;
    if (!rawDb) {
      try { rawDb = require('../database').db; } catch {}
    }
    const integrity = runIntegrityCheck(rawDb);
    let backup = null;
    if (integrity.ok && rawDb) {
      backup = await runBackup(rawDb, opts);
    }
    return { integrity, backup };
  } finally {
    _running = false;
  }
}

function start() {
  if (_timer) return;
  const tick = () => {
    // Run through the shared background queue to serialize with other heavy jobs.
    jobQueue.enqueue('db_maintenance', () => runOnce());
  };
  _timer = setInterval(tick, _intervalMs());
  if (typeof _timer.unref === 'function') _timer.unref();
  setTimeout(tick, 30000).unref?.();
}

function stop() {
  if (_timer) clearInterval(_timer);
  _timer = null;
}

function getStatus() {
  return {
    running: !!_timer,
    intervalMs: _intervalMs(),
    lastIntegrity: _lastIntegrity,
    lastBackup: _lastBackup
  };
}

function _resetForTests() {
  stop();
  _lastIntegrity = null;
  _lastBackup = null;
  _running = false;
}

module.exports = { runIntegrityCheck, runBackup, runOnce, start, stop, getStatus, _resetForTests };
