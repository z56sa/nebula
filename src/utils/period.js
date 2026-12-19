'use strict';

/**
 * Shared timezone/period helpers for daily & weekly leaderboard tracking.
 * Period keys are computed in the guild's configured timezone (default: Asia/Riyadh):
 *  - dayKey  : YYYY-MM-DD of the local day
 *  - weekKey : YYYY-MM-DD of the local week start (Sunday)
 */
const DEFAULT_TIMEZONE = 'Asia/Riyadh';
const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const _tzValidity = new Map();
const _dtfCache = new Map();
const _periodCache = new Map();

function normalizeTimezone(tz) {
  const raw = String(tz == null ? '' : tz).trim();
  if (!raw) return DEFAULT_TIMEZONE;
  if (_tzValidity.has(raw)) return _tzValidity.get(raw);
  let ok = false;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: raw }).format(new Date());
    ok = true;
  } catch (e) {
    ok = false;
  }
  const result = ok ? raw : DEFAULT_TIMEZONE;
  _tzValidity.set(raw, result);
  return result;
}

function _getFormatter(tz) {
  let f = _dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    });
    _dtfCache.set(tz, f);
  }
  return f;
}

function parseHHMM(value) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value == null ? '' : value).trim());
  if (!m) return null;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (!Number.isInteger(hh) || !Number.isInteger(mm) || hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

function formatHHMM(value) {
  const mins = parseHHMM(value);
  if (mins == null) return '';
  return String(Math.floor(mins / 60)).padStart(2, '0') + ':' + String(mins % 60).padStart(2, '0');
}

function getZonedPeriod(now = new Date(), tz = DEFAULT_TIMEZONE) {
  const tzSafe = normalizeTimezone(tz);
  const ms = now instanceof Date ? now.getTime() : (Number.isFinite(Number(now)) ? Number(now) : Date.now());
  const cacheKey = tzSafe + '|' + Math.floor(ms / 60000);
  const cached = _periodCache.get(cacheKey);
  if (cached) return cached;

  let parts = {};
  try {
    for (const p of _getFormatter(tzSafe).formatToParts(new Date(ms))) parts[p.type] = p.value;
  } catch (e) {
    if (tzSafe !== 'UTC') return getZonedPeriod(now, 'UTC');
    parts = {};
  }

  const year = Number(parts.year) || 1970;
  const month = Number(parts.month) || 1;
  const day = Number(parts.day) || 1;
  const hour = Number(parts.hour) % 24;
  const minute = Number(parts.minute) || 0;
  const wdName = String(parts.weekday || '').slice(0, 3);
  let weekday = WEEKDAY_NAMES.indexOf(wdName);
  if (weekday < 0) weekday = 0;

  const dayKey = year + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
  // Week starts on Sunday (index 0) in the guild's timezone.
  const utcMidnight = Date.UTC(year, month - 1, day);
  const weekStart = new Date(utcMidnight - weekday * 86400000);
  const weekKey = weekStart.toISOString().slice(0, 10);

  const result = {
    tz: tzSafe,
    dayKey,
    weekKey,
    weekday,
    hour,
    minute,
    minutes: hour * 60 + minute
  };

  if (_periodCache.size > 500) _periodCache.clear();
  _periodCache.set(cacheKey, result);
  return result;
}

module.exports = {
  DEFAULT_TIMEZONE,
  WEEKDAY_NAMES,
  normalizeTimezone,
  parseHHMM,
  formatHHMM,
  getZonedPeriod
};
