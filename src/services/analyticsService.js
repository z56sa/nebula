/**
 * Advanced analytics: records daily guild snapshots (members/online) and exposes
 * growth + command usage data for the dashboard.
 */
const metrics = require('../utils/metrics');
const logger = require('../utils/logger');

let _timer = null;
let _client = null;
let _lastSnapshot = null;

function _intervalMs() {
  const n = Number(process.env.ANALYTICS_INTERVAL_MS);
  return Number.isFinite(n) && n >= 60000 ? n : 6 * 60 * 60 * 1000;
}

function todayKey(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

function recordSnapshot(client, deps = {}) {
  const database = deps.database || require('../database');
  if (!database || typeof database.upsertGuildAnalytics !== 'function') return { recorded: 0 };
  const day = todayKey(deps.now);
  let recorded = 0;
  const guilds = client && client.guilds && client.guilds.cache ? client.guilds.cache : new Map();
  for (const guild of guilds.values()) {
    try {
      const memberCount = Number(guild.memberCount || (guild.members && guild.members.cache && guild.members.cache.size) || 0);
      const onlineCount = Number((guild.presences && guild.presences.cache && guild.presences.cache.size) || 0);
      database.upsertGuildAnalytics(guild.id, day, { member_count: memberCount, online_count: onlineCount });
      recorded++;
    } catch {}
  }
  _lastSnapshot = { at: Date.now(), day, recorded };
  try { metrics.setGauge('analytics_guilds_snapshotted', recorded); } catch {}
  return { recorded, day };
}

function getGuildAnalytics(guildId, opts = {}) {
  const database = opts.database || require('../database');
  const days = Math.max(1, Math.min(90, Number(opts.days) || 30));
  let growth = [];
  let topCommands = [];
  try {
    if (typeof database.getGuildAnalyticsRows === 'function') growth = database.getGuildAnalyticsRows(guildId, days) || [];
  } catch {}
  try {
    if (typeof database.getTopCommandStats === 'function') topCommands = database.getTopCommandStats(opts.commandLimit || 10) || [];
  } catch {}
  const latest = growth.length ? growth[growth.length - 1] : null;
  const first = growth.length ? growth[0] : null;
  return {
    guildId,
    days,
    growth,
    topCommands,
    summary: {
      currentMembers: latest ? Number(latest.member_count || 0) : 0,
      memberDelta: latest && first ? Number(latest.member_count || 0) - Number(first.member_count || 0) : 0,
      points: growth.length
    }
  };
}

function start(client) {
  _client = client || _client;
  if (_timer) return;
  _timer = setInterval(() => {
    try { recordSnapshot(_client); } catch (e) { logger.warn('[Analytics] snapshot failed: ' + (e && e.message)); }
  }, _intervalMs());
  if (typeof _timer.unref === 'function') _timer.unref();
  setTimeout(() => { try { recordSnapshot(_client); } catch {} }, 45000).unref?.();
}

function stop() {
  if (_timer) clearInterval(_timer);
  _timer = null;
}

function getStatus() {
  return { running: !!_timer, intervalMs: _intervalMs(), lastSnapshot: _lastSnapshot };
}

function _resetForTests() {
  stop();
  _client = null;
  _lastSnapshot = null;
}

module.exports = { start, stop, todayKey, recordSnapshot, getGuildAnalytics, getStatus, _resetForTests };
