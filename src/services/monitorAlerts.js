/**
 * Periodic health monitor: watches DB health, gateway readiness and shard state,
 * sending one alert on degradation and one on recovery (with cooldown).
 */
const securityAlerts = require('./securityAlerts');
const logger = require('../utils/logger');
const metrics = require('../utils/metrics');

let _timer = null;
let _client = null;
let _lastStatus = null;
let _lastCheck = null;
let _checks = 0;
let _failures = 0;

function _intervalMs() {
  const n = Number(process.env.MONITOR_INTERVAL_MS);
  return Number.isFinite(n) && n >= 5000 ? n : 60000;
}

async function check(client, opts = {}) {
  const issues = [];
  let dbOk = true;
  try {
    const dbh = typeof opts.getDbHealth === 'function'
      ? opts.getDbHealth()
      : (() => {
          const database = require('../database');
          return typeof database.getDbHealth === 'function' ? database.getDbHealth() : { ok: !!database.db };
        })();
    if (!dbh || !dbh.ok) {
      dbOk = false;
      issues.push('database: ' + ((dbh && dbh.error) || 'unhealthy'));
    }
  } catch (e) {
    dbOk = false;
    issues.push('database: ' + (e && e.message ? e.message : 'error'));
  }

  const gatewayDisabled = process.env.DISABLE_BOT_GATEWAY === '1' || opts.gatewayDisabled === true;
  let ready = true;
  let ping = null;
  if (!gatewayDisabled && client) {
    try {
      ready = typeof client.isReady === 'function' ? !!client.isReady() : !!client.user;
      ping = client.ws ? Number(client.ws.ping) : null;
      if (!ready) issues.push('discord: gateway not ready');
    } catch {
      ready = false;
      issues.push('discord: client state unavailable');
    }
  }

  const status = (dbOk && (gatewayDisabled || ready)) ? 'ok' : 'degraded';
  _lastCheck = Date.now();
  _checks++;
  if (status !== 'ok') _failures++;
  try {
    metrics.setGauge('monitor_healthy', status === 'ok' ? 1 : 0);
    if (ping !== null && Number.isFinite(ping)) metrics.setGauge('discord_ping_ms', ping);
  } catch {}

  const prev = _lastStatus;
  _lastStatus = status;
  if (status !== 'ok' && prev !== 'degraded') {
    securityAlerts.alert('monitor_degraded', {
      issues: issues.join('; '),
      gatewayDisabled,
      uptimeSec: Math.round(process.uptime())
    }, { severity: 'critical', cooldownKey: 'monitor_degraded', cooldownMs: 5 * 60 * 1000 }).catch(() => {});
  } else if (status === 'ok' && prev === 'degraded') {
    securityAlerts.alert('monitor_recovered', {
      message: 'All monitored components are healthy again.',
      uptimeSec: Math.round(process.uptime())
    }, { severity: 'success', cooldownKey: 'monitor_recovered', cooldownMs: 60000 }).catch(() => {});
  }

  return { status, issues, dbOk, ready, ping, gatewayDisabled };
}

function start(client) {
  _client = client || _client;
  if (_timer) return;
  _timer = setInterval(() => {
    check(_client).catch((e) => logger.warn('[Monitor] check failed: ' + (e && e.message)));
  }, _intervalMs());
  if (typeof _timer.unref === 'function') _timer.unref();
  setTimeout(() => {
    check(_client).catch(() => {});
  }, 15000).unref?.();
}

function stop() {
  if (_timer) clearInterval(_timer);
  _timer = null;
}

function getStatus() {
  return {
    running: !!_timer,
    intervalMs: _intervalMs(),
    status: _lastStatus,
    lastCheck: _lastCheck,
    checks: _checks,
    failures: _failures
  };
}

function _resetForTests() {
  stop();
  _client = null;
  _lastStatus = null;
  _lastCheck = null;
  _checks = 0;
  _failures = 0;
}

module.exports = { start, stop, check, getStatus, _resetForTests };
