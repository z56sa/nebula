/**
 * Global bot statistics reporter (top.gg).
 * Enabled only when TOPGG_TOKEN (or TOPGG_API_TOKEN) is set.
 * Safe no-op otherwise; never throws into the caller.
 */
const logger = require('../utils/logger');

const API_BASE = 'https://top.gg/api';
const INTERVAL_MS = Math.max(5 * 60 * 1000, Number(process.env.BOT_STATS_INTERVAL_MS) || 30 * 60 * 1000);

let _timer = null;
let _client = null;
let _lastSentAt = 0;
let _lastError = null;
let _lastCount = null;

function getToken() {
  return String(process.env.TOPGG_TOKEN || process.env.TOPGG_API_TOKEN || '').trim();
}

async function _resolveGuildCount(client) {
  try {
    if (client && client.shard && typeof client.shard.fetchClientValues === 'function') {
      const counts = await client.shard.fetchClientValues('guilds.cache.size');
      if (Array.isArray(counts)) return counts.reduce((a, b) => a + (Number(b) || 0), 0);
    }
  } catch {}
  try {
    return client && client.guilds && client.guilds.cache ? client.guilds.cache.size : 0;
  } catch {
    return 0;
  }
}

async function postStats(client, opts = {}) {
  const token = getToken();
  if (!token) return { ok: false, skipped: true, reason: 'no_token' };
  if (!client || !client.user || !client.user.id) return { ok: false, skipped: true, reason: 'no_client' };
  const serverCount = opts.serverCount !== undefined
    ? Number(opts.serverCount) || 0
    : await _resolveGuildCount(client);
  try {
    const res = await fetch(`${API_BASE}/bots/${encodeURIComponent(client.user.id)}/stats`, {
      method: 'POST',
      headers: {
        'Authorization': token,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ server_count: serverCount, shard_count: client.shard?.count })
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      _lastError = `HTTP ${res.status}: ${body.slice(0, 200)}`;
      logger.warn('[BotStats] top.gg post failed: ' + _lastError);
      return { ok: false, status: res.status, error: _lastError };
    }
    _lastSentAt = Date.now();
    _lastCount = serverCount;
    _lastError = null;
    logger.debug(`[BotStats] Posted server_count=${serverCount} to top.gg`);
    return { ok: true, serverCount };
  } catch (e) {
    _lastError = e && e.message ? e.message : String(e);
    logger.warn('[BotStats] top.gg request error: ' + _lastError);
    return { ok: false, error: _lastError };
  }
}

function start(client) {
  if (!getToken()) {
    logger.debug('[BotStats] TOPGG_TOKEN not set; stats reporter disabled.');
    return false;
  }
  if (_timer) return true;
  _client = client;
  // First post shortly after startup, then periodically.
  const initial = setTimeout(() => { postStats(_client).catch(() => {}); }, 30 * 1000);
  if (typeof initial.unref === 'function') initial.unref();
  _timer = setInterval(() => { postStats(_client).catch(() => {}); }, INTERVAL_MS);
  if (typeof _timer.unref === 'function') _timer.unref();
  logger.info('[BotStats] top.gg stats reporter enabled.');
  return true;
}

function stop() {
  if (_timer) {
    clearInterval(_timer);
    _timer = null;
  }
  _client = null;
}

function getStatus() {
  return {
    enabled: !!getToken(),
    running: !!_timer,
    intervalMs: INTERVAL_MS,
    lastSentAt: _lastSentAt,
    lastCount: _lastCount,
    lastError: _lastError
  };
}

module.exports = {
  start,
  stop,
  postStats,
  getStatus,
  _resolveGuildCount
};
