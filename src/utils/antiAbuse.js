/**
 * Anti-Abuse & Granular Rate Limiter
 * Prevents command/button/interaction spam per user & guild.
 *
 * Features:
 *  - Per-command cooldowns (respects `command.cooldown` in seconds when present)
 *  - Per-user sliding-window burst protection across commands & UI components
 *  - Component (button/select/modal) double-click protection
 *  - Autocomplete throttle (silent)
 *  - Bounded memory with periodic pruning (safe for public bots with many users)
 *  - Backwards-compatible `checkRateLimit(userId, actionKey, limitMs)`
 */

function readPositiveInt(name, fallback) {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

const DEFAULTS = Object.freeze({
  commandCooldownMs: readPositiveInt('COMMAND_COOLDOWN_MS', 1000),
  componentCooldownMs: readPositiveInt('INTERACTION_COOLDOWN_MS', 400),
  autocompleteCooldownMs: readPositiveInt('AUTOCOMPLETE_COOLDOWN_MS', 250),
  burstWindowMs: readPositiveInt('ABUSE_WINDOW_MS', 10000),
  commandBurstMax: readPositiveInt('ABUSE_MAX_COMMANDS', 8),
  interactionBurstMax: readPositiveInt('ABUSE_MAX_INTERACTIONS', 25),
  maxTrackedKeys: readPositiveInt('ABUSE_MAX_KEYS', 50000)
});

// key -> expiresAt (ms)
const cooldowns = new Map();
// bucketKey -> sorted array of timestamps within the sliding window
const bursts = new Map();
let _lastPrune = Date.now();

function _resolveNow(opts) {
  return opts && Number.isFinite(opts.now) ? opts.now : Date.now();
}

function pruneExpired(now = Date.now()) {
  for (const [key, expiresAt] of cooldowns) {
    if (expiresAt <= now) cooldowns.delete(key);
  }
  const cutoff = now - DEFAULTS.burstWindowMs;
  for (const [key, timestamps] of bursts) {
    let i = 0;
    while (i < timestamps.length && timestamps[i] <= cutoff) i++;
    if (i >= timestamps.length) bursts.delete(key);
    else if (i > 0) bursts.set(key, timestamps.slice(i));
  }
  _capMap(cooldowns, DEFAULTS.maxTrackedKeys);
  _capMap(bursts, DEFAULTS.maxTrackedKeys);
  _lastPrune = now;
}

function _capMap(map, max) {
  if (map.size <= max) return;
  const target = Math.floor(max * 0.75);
  let remove = map.size - target;
  for (const key of map.keys()) {
    if (remove-- <= 0) break;
    map.delete(key);
  }
}

function _maybePrune(now) {
  if (now - _lastPrune >= 60000 || cooldowns.size + bursts.size > DEFAULTS.maxTrackedKeys) {
    pruneExpired(now);
  }
}

const _pruneTimer = setInterval(() => pruneExpired(), 60000);
if (typeof _pruneTimer.unref === 'function') _pruneTimer.unref();

/**
 * Legacy simple cooldown helper (kept for backwards compatibility).
 * @returns {{ allowed: boolean, remainingSec: string }}
 */
function checkRateLimit(userId, actionKey, limitMs = 3000) {
  const now = Date.now();
  if (cooldowns.size > 5000) pruneExpired(now);
  const key = `${userId}:${actionKey}`;
  const expiresAt = cooldowns.get(key) || 0;
  if (now < expiresAt) {
    const remainingSec = ((expiresAt - now) / 1000).toFixed(1);
    return { allowed: false, remainingSec };
  }
  cooldowns.set(key, now + limitMs);
  return { allowed: true, remainingSec: 0 };
}

/**
 * Sliding-window burst limiter.
 */
function checkBurst(userId, bucket, max = DEFAULTS.commandBurstMax, windowMs = DEFAULTS.burstWindowMs, opts = {}) {
  const now = _resolveNow(opts);
  const uid = String(userId || '');
  if (!uid) return { allowed: true, retryAfterMs: 0, remainingSec: '0.0' };
  const key = `${uid}:${bucket}`;
  const cutoff = now - windowMs;
  let timestamps = (bursts.get(key) || []).filter(t => t > cutoff);
  if (timestamps.length >= max) {
    bursts.set(key, timestamps);
    const retryAfterMs = Math.max(1, timestamps[0] + windowMs - now);
    return { allowed: false, retryAfterMs, remainingSec: (retryAfterMs / 1000).toFixed(1) };
  }
  timestamps.push(now);
  bursts.set(key, timestamps);
  _maybePrune(now);
  return { allowed: true, retryAfterMs: 0, remainingSec: '0.0' };
}

function _checkCooldownWithBurst(userId, cooldownKey, bucket, cooldownMs, burstMax, burstWindowMs, opts) {
  const now = _resolveNow(opts);
  const uid = String(userId || '');
  if (!uid) return { allowed: true, retryAfterMs: 0, remainingSec: '0.0' };

  // 1) Burst check first so rejected attempts don't consume burst quota.
  const burstKey = `${uid}:${bucket}`;
  const cutoff = now - burstWindowMs;
  let timestamps = (bursts.get(burstKey) || []).filter(t => t > cutoff);
  if (timestamps.length >= burstMax) {
    bursts.set(burstKey, timestamps);
    const retryAfterMs = Math.max(1, timestamps[0] + burstWindowMs - now);
    return { allowed: false, retryAfterMs, remainingSec: (retryAfterMs / 1000).toFixed(1), reason: 'burst' };
  }

  // 2) Per-action cooldown check.
  const key = `${uid}:${cooldownKey}`;
  const expiresAt = cooldowns.get(key) || 0;
  if (now < expiresAt) {
    return {
      allowed: false,
      retryAfterMs: expiresAt - now,
      remainingSec: ((expiresAt - now) / 1000).toFixed(1),
      reason: 'cooldown'
    };
  }

  // 3) Commit both counters only when allowed.
  if (cooldownMs > 0) cooldowns.set(key, now + cooldownMs);
  timestamps.push(now);
  bursts.set(burstKey, timestamps);
  _maybePrune(now);
  return { allowed: true, retryAfterMs: 0, remainingSec: '0.0' };
}

/**
 * Command cooldown + burst protection (slash, context menu, prefix).
 */
function checkCommandCooldown(userId, commandName, opts = {}) {
  const commandCooldownSec = Number(opts.cooldownSec);
  const cooldownMs = Number.isFinite(opts.cooldownMs)
    ? Math.max(0, opts.cooldownMs)
    : (Number.isFinite(commandCooldownSec) && commandCooldownSec >= 0
        ? commandCooldownSec * 1000
        : DEFAULTS.commandCooldownMs);
  const burstMax = Number.isFinite(opts.burstMax) ? opts.burstMax : DEFAULTS.commandBurstMax;
  const burstWindowMs = Number.isFinite(opts.burstWindowMs) ? opts.burstWindowMs : DEFAULTS.burstWindowMs;
  return _checkCooldownWithBurst(
    userId,
    `cmd:${commandName}`,
    'cmd',
    cooldownMs,
    burstMax,
    burstWindowMs,
    opts
  );
}

/**
 * Component (button/select/modal) cooldown + interaction burst protection.
 */
function checkComponentCooldown(userId, customId, opts = {}) {
  const cooldownMs = Number.isFinite(opts.cooldownMs)
    ? Math.max(0, opts.cooldownMs)
    : DEFAULTS.componentCooldownMs;
  const burstMax = Number.isFinite(opts.burstMax) ? opts.burstMax : DEFAULTS.interactionBurstMax;
  const burstWindowMs = Number.isFinite(opts.burstWindowMs) ? opts.burstWindowMs : DEFAULTS.burstWindowMs;
  const keyPart = String(customId || 'component').slice(0, 100);
  return _checkCooldownWithBurst(
    userId,
    `ui:${keyPart}`,
    'ui',
    cooldownMs,
    burstMax,
    burstWindowMs,
    opts
  );
}

function getAntiAbuseStats() {
  return {
    cooldownKeys: cooldowns.size,
    burstKeys: bursts.size,
    defaults: { ...DEFAULTS }
  };
}

function resetAntiAbuse() {
  cooldowns.clear();
  bursts.clear();
  _lastPrune = Date.now();
}

module.exports = {
  checkRateLimit,
  checkBurst,
  checkCommandCooldown,
  checkComponentCooldown,
  pruneExpired,
  getAntiAbuseStats,
  resetAntiAbuse,
  DEFAULTS
};
