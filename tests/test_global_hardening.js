/**
 * Unit tests for global-grade hardening modules:
 * anti-abuse limiter, metrics, health snapshots, public URLs, logger, onboarding.
 * Pure/stubbed — no native SQLite or Discord gateway required.
 */
const assert = require('assert');
const Module = require('module');

let pass = 0, fail = 0;
function ok(cond, label) {
  if (cond) { pass++; console.log('PASS', label); }
  else { fail++; console.log('FAIL', label); }
}
function check(name, fn) {
  try { fn(); ok(true, name); }
  catch (e) { ok(false, `${name} — ${e.message}`); }
}
async function checkAsync(name, fn) {
  try { await fn(); ok(true, name); }
  catch (e) { ok(false, `${name} — ${e.message}`); }
}

// Stub database module (used by utils/lang when testing onboarding)
const fakeDatabase = { getGuildSettings: () => ({}) };
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === '../database' || request === '../../database' || request === './database') return fakeDatabase;
  if (request === 'better-sqlite3') {
    return function FakeDatabase() {
      return {
        pragma() {}, exec() {}, prepare() { return { get() { return null; }, all() { return []; }, run() { return { changes: 0 }; } }; },
        backup() { return Promise.resolve(); }, close() {}
      };
    };
  }
  return origLoad.apply(this, arguments);
};

const antiAbuse = require('../src/utils/antiAbuse');
const metrics = require('../src/utils/metrics');
const health = require('../src/utils/health');
const publicUrls = require('../src/utils/publicUrls');
const logger = require('../src/utils/logger');
const onboarding = require('../src/services/guildOnboarding');

(async () => {
  // ---------- antiAbuse ----------
  check('antiAbuse legacy checkRateLimit blocks immediate reuse', () => {
    antiAbuse.resetAntiAbuse();
    const a = antiAbuse.checkRateLimit('u1', 'act', 5000);
    const b = antiAbuse.checkRateLimit('u1', 'act', 5000);
    assert.strictEqual(a.allowed, true);
    assert.strictEqual(b.allowed, false);
    assert.ok(Number(b.remainingSec) > 0);
  });

  check('antiAbuse command cooldown blocks same command and allows others/users', () => {
    antiAbuse.resetAntiAbuse();
    const t = 1_000_000;
    const a = antiAbuse.checkCommandCooldown('u1', 'ping', { now: t });
    assert.strictEqual(a.allowed, true);
    const b = antiAbuse.checkCommandCooldown('u1', 'ping', { now: t + 100 });
    assert.strictEqual(b.allowed, false);
    assert.strictEqual(b.reason, 'cooldown');
    assert.strictEqual(b.retryAfterMs, 900);
    assert.strictEqual(b.remainingSec, '0.9');
    const c = antiAbuse.checkCommandCooldown('u2', 'ping', { now: t + 100 });
    assert.strictEqual(c.allowed, true);
    const d = antiAbuse.checkCommandCooldown('u1', 'help', { now: t + 100 });
    assert.strictEqual(d.allowed, true);
    const e = antiAbuse.checkCommandCooldown('u1', 'ping', { now: t + 1000 });
    assert.strictEqual(e.allowed, true);
  });

  check('antiAbuse respects per-command cooldownSec', () => {
    antiAbuse.resetAntiAbuse();
    const t = 2_000_000;
    assert.strictEqual(antiAbuse.checkCommandCooldown('u1', 'slow', { now: t, cooldownSec: 5 }).allowed, true);
    const blocked = antiAbuse.checkCommandCooldown('u1', 'slow', { now: t + 1000, cooldownSec: 5 });
    assert.strictEqual(blocked.allowed, false);
    assert.strictEqual(blocked.retryAfterMs, 4000);
    assert.strictEqual(antiAbuse.checkCommandCooldown('u1', 'slow', { now: t + 5000, cooldownSec: 5 }).allowed, true);
  });

  check('antiAbuse burst limiter blocks rapid command spam', () => {
    antiAbuse.resetAntiAbuse();
    const t = 3_000_000;
    const opts = { now: t, cooldownMs: 0, burstMax: 3, burstWindowMs: 10000 };
    assert.strictEqual(antiAbuse.checkCommandCooldown('u1', 'a', opts).allowed, true);
    assert.strictEqual(antiAbuse.checkCommandCooldown('u1', 'b', { ...opts, now: t + 1 }).allowed, true);
    assert.strictEqual(antiAbuse.checkCommandCooldown('u1', 'c', { ...opts, now: t + 2 }).allowed, true);
    const blocked = antiAbuse.checkCommandCooldown('u1', 'd', { ...opts, now: t + 3 });
    assert.strictEqual(blocked.allowed, false);
    assert.strictEqual(blocked.reason, 'burst');
    assert.strictEqual(blocked.retryAfterMs, 9997);
  });

  check('antiAbuse component cooldown blocks double-click only', () => {
    antiAbuse.resetAntiAbuse();
    const t = 4_000_000;
    assert.strictEqual(antiAbuse.checkComponentCooldown('u1', 'btn_x', { now: t }).allowed, true);
    assert.strictEqual(antiAbuse.checkComponentCooldown('u1', 'btn_x', { now: t + 100 }).allowed, false);
    assert.strictEqual(antiAbuse.checkComponentCooldown('u1', 'btn_y', { now: t + 100 }).allowed, true);
    assert.strictEqual(antiAbuse.checkComponentCooldown('u1', 'btn_x', { now: t + 400 }).allowed, true);
  });

  check('antiAbuse pruneExpired clears stale entries', () => {
    antiAbuse.resetAntiAbuse();
    const t = 5_000_000;
    antiAbuse.checkCommandCooldown('u1', 'ping', { now: t });
    antiAbuse.checkComponentCooldown('u1', 'btn', { now: t });
    antiAbuse.pruneExpired(t + 60000);
    const stats = antiAbuse.getAntiAbuseStats();
    assert.strictEqual(stats.cooldownKeys, 0);
    assert.strictEqual(stats.burstKeys, 0);
  });

  // ---------- metrics ----------
  check('metrics render Prometheus with escaped labels', () => {
    metrics.resetMetrics();
    metrics.inc('test_total', { label: 'a"b' }, 2);
    metrics.setGauge('test_gauge', 5);
    const text = metrics.renderPrometheus(['extra_metric 1']);
    assert.ok(text.includes('test_total{label="a\\"b"} 2'));
    assert.ok(text.includes('test_gauge 5'));
    assert.ok(text.includes('extra_metric 1'));
    const snap = metrics.snapshot();
    assert.strictEqual(snap.gauges.test_gauge, 5);
  });

  // ---------- health ----------
  check('health builds ready snapshot with shards and DB/Turso status', () => {
    const client = {
      isReady: () => true,
      ws: { ping: 42.4 },
      guilds: { cache: new Map([['1', {}], ['2', {}], ['3', {}]]) },
      shard: { count: 2, ids: [0, 1] }
    };
    const tursoSync = { getStatus: () => ({ enabled: true, queued: 4, processing: true, dropped: 1, lastError: null }) };
    const snap = health.buildHealth({
      client,
      getDbHealth: () => ({ ok: true, latencyMs: 2 }),
      tursoSync,
      startedAt: Date.now() - 5000
    });
    assert.strictEqual(snap.ok, true);
    assert.ok(snap.uptimeSec >= 5);
    assert.strictEqual(snap.discord.pingMs, 42);
    assert.strictEqual(snap.discord.guilds, 3);
    assert.strictEqual(snap.discord.shards.count, 2);
    assert.strictEqual(snap.db.turso.queued, 4);
    assert.strictEqual(snap.db.turso.dropped, 1);
    const pub = health.toPublicHealth(snap);
    assert.strictEqual(pub.status, 'ok');
    assert.strictEqual(pub.discord, 'ready');
    assert.strictEqual(pub.db, 'ok');
    const prom = health.toPrometheusLines(snap).join('\n');
    assert.ok(prom.includes('nebula_up 1'));
    assert.ok(prom.includes('nebula_discord_guilds 3'));
    assert.ok(prom.includes('nebula_turso_queued 4'));
  });

  check('health reports degraded when DB fails, and gateway-disabled readiness', () => {
    const client = { isReady: () => false, ws: { ping: NaN }, guilds: { cache: new Map() } };
    const bad = health.buildHealth({ client, getDbHealth: () => ({ ok: false, error: 'boom' }) });
    assert.strictEqual(bad.ok, false);
    assert.strictEqual(health.toPublicHealth(bad).status, 'degraded');
    const dashOnly = health.buildHealth({
      client,
      getDbHealth: () => ({ ok: true, latencyMs: 1 }),
      gatewayDisabled: true
    });
    assert.strictEqual(dashOnly.ok, true);
    assert.strictEqual(health.toPublicHealth(dashOnly).discord, 'disabled');
  });

  // ---------- publicUrls ----------
  check('publicUrls normalizes and prefers env override', () => {
    assert.strictEqual(publicUrls.normalizeBaseUrl('https://example.com/a/'), 'https://example.com/a');
    assert.strictEqual(publicUrls.normalizeBaseUrl('javascript:alert(1)'), '');
    assert.strictEqual(publicUrls.normalizeBaseUrl('not a url'), '');
    const prev = process.env.DASHBOARD_URL;
    process.env.DASHBOARD_URL = 'https://dash.example.com/';
    try {
      assert.strictEqual(publicUrls.getDashboardBaseUrl(), 'https://dash.example.com');
    } finally {
      if (prev === undefined) delete process.env.DASHBOARD_URL;
      else process.env.DASHBOARD_URL = prev;
    }
  });

  // ---------- logger ----------
  check('logger JSON mode redacts sensitive metadata', () => {
    const prevFormat = process.env.LOG_FORMAT;
    const prevLevel = process.env.LOG_LEVEL;
    const prevLog = console.log;
    let captured = '';
    process.env.LOG_FORMAT = 'json';
    process.env.LOG_LEVEL = 'debug';
    console.log = (line) => { captured = line; };
    try {
      logger.info('hello', { token: 'secret-value', nested: { password: 'pw' }, ok: 1 });
    } finally {
      console.log = prevLog;
      if (prevFormat === undefined) delete process.env.LOG_FORMAT; else process.env.LOG_FORMAT = prevFormat;
      if (prevLevel === undefined) delete process.env.LOG_LEVEL; else process.env.LOG_LEVEL = prevLevel;
    }
    const entry = JSON.parse(captured);
    assert.strictEqual(entry.message, 'hello');
    assert.strictEqual(entry.level, 'INFO');
    assert.strictEqual(entry.meta.token, '[REDACTED]');
    assert.strictEqual(entry.meta.nested.password, '[REDACTED]');
    assert.strictEqual(entry.meta.ok, 1);
  });

  // ---------- onboarding ----------
  await checkAsync('onboarding builds localized embed and sends to system channel', async () => {
    const sent = [];
    const channel = {
      type: 0,
      isTextBased: () => true,
      permissionsFor: () => ({ has: () => true }),
      send: async (payload) => { sent.push(payload); return {}; }
    };
    const guild = {
      name: 'Test Server',
      preferredLocale: 'ar',
      systemChannel: channel,
      channels: { cache: new Map([['c1', channel]]) }
    };
    const client = { user: { displayAvatarURL: () => 'https://cdn.example/avatar.png' } };
    const embed = onboarding.buildOnboardingEmbed(guild, client);
    assert.ok(String(embed.data.title).includes('Nebula'));
    assert.ok(String(embed.data.description).includes('Test Server'));
    assert.strictEqual(embed.data.fields[0].name, 'روابط سريعة');
    const okSent = await onboarding.sendOnboarding(guild, client);
    assert.strictEqual(okSent, true);
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(sent[0].embeds.length, 1);
    assert.deepStrictEqual(sent[0].allowedMentions, { parse: [] });
  });

  await checkAsync('onboarding falls back to first text channel when no system channel', async () => {
    const sent = [];
    const channel = {
      type: 0,
      isTextBased: () => true,
      permissionsFor: () => ({ has: () => true }),
      send: async (payload) => { sent.push(payload); return {}; }
    };
    const guild = {
      name: 'Guild Two',
      preferredLocale: 'en-US',
      systemChannel: null,
      channels: { cache: new Map([['c1', channel]]) }
    };
    const okSent = await onboarding.sendOnboarding(guild, {});
    assert.strictEqual(okSent, true);
    assert.strictEqual(sent.length, 1);
    assert.ok(String(sent[0].embeds[0].data.title).includes('Welcome'));
  });

  // ---------- dashboard security middleware ----------
  check('originGuard allows same-origin POST and blocks cross-site', () => {
    const security = require('../src/dashboard/middleware/security');
    assert.strictEqual(security._hostOf('https://example.com:443/path'), 'example.com');
    const mkRes = () => ({
      statusCode: 200,
      headers: {},
      body: null,
      status(c) { this.statusCode = c; return this; },
      json(b) { this.body = b; return this; },
      type() { return this; },
      send(b) { this.body = b; return this; }
    });
    let nextCalled = 0;
    const baseReq = {
      method: 'POST',
      path: '/api/test',
      originalUrl: '/api/test',
      headers: { host: 'dash.example.com', origin: 'https://dash.example.com' }
    };
    security.originGuard(baseReq, mkRes(), () => { nextCalled++; });
    assert.strictEqual(nextCalled, 1);

    const blockedRes = mkRes();
    security.originGuard({
      ...baseReq,
      headers: { host: 'dash.example.com', origin: 'https://evil.example.com' }
    }, blockedRes, () => { nextCalled++; });
    assert.strictEqual(blockedRes.statusCode, 403);
    assert.strictEqual(nextCalled, 1);

    const csRes = mkRes();
    security.originGuard({
      ...baseReq,
      headers: { host: 'dash.example.com', 'sec-fetch-site': 'cross-site' }
    }, csRes, () => { nextCalled++; });
    assert.strictEqual(csRes.statusCode, 403);

    // GET requests always pass
    security.originGuard({ method: 'GET', path: '/', headers: {} }, mkRes(), () => { nextCalled++; });
    assert.strictEqual(nextCalled, 2);

    // Internal endpoints are exempt
    security.originGuard({
      method: 'POST',
      path: '/internal/sync/users',
      headers: { host: 'dash.example.com', 'sec-fetch-site': 'cross-site' }
    }, mkRes(), () => { nextCalled++; });
    assert.strictEqual(nextCalled, 3);
  });

  check('noStoreApi sets no-store headers for API paths', () => {
    const security = require('../src/dashboard/middleware/security');
    const headers = {};
    const res = { setHeader(k, v) { headers[k] = v; } };
    let next = 0;
    security.noStoreApi({ path: '/api/foo' }, res, () => { next++; });
    assert.strictEqual(headers['Cache-Control'], 'no-store');
    assert.strictEqual(next, 1);
    const headers2 = {};
    security.noStoreApi({ path: '/dashboard' }, { setHeader(k, v) { headers2[k] = v; } }, () => {});
    assert.strictEqual(headers2['Cache-Control'], undefined);
  });

  // ---------- bot stats ----------
  await checkAsync('botStats skips without token and posts with token', async () => {
    const botStats = require('../src/services/botStats');
    const prevToken = process.env.TOPGG_TOKEN;
    const prevFetch = global.fetch;
    delete process.env.TOPGG_TOKEN;
    const skipped = await botStats.postStats({ user: { id: '123' }, guilds: { cache: new Map([['1', {}]]) } });
    assert.strictEqual(skipped.skipped, true);
    let calledUrl = '';
    let calledBody = null;
    process.env.TOPGG_TOKEN = 'test-token';
    global.fetch = async (url, opts) => {
      calledUrl = String(url);
      calledBody = JSON.parse(opts.body);
      return { ok: true, status: 200, text: async () => '' };
    };
    try {
      const res = await botStats.postStats({ user: { id: '123' }, guilds: { cache: new Map([['1', {}], ['2', {}]]) } });
      assert.strictEqual(res.ok, true);
      assert.ok(calledUrl.includes('/bots/123/stats'));
      assert.strictEqual(calledBody.server_count, 2);
    } finally {
      global.fetch = prevFetch;
      if (prevToken === undefined) delete process.env.TOPGG_TOKEN; else process.env.TOPGG_TOKEN = prevToken;
    }
  });

  // ---------- presence rotation ----------
  check('presenceRotator builds expected activities and applies next presence', () => {
    const presence = require('../src/services/presenceRotator');
    const client = {
      user: {
        username: 'Nebula',
        presence: null,
        setPresence(p) { this.presence = p; }
      },
      guilds: { cache: new Map([['1', {}], ['2', {}], ['3', {}]]) }
    };
    const acts = presence.buildActivities(client);
    assert.strictEqual(acts.length, 3);
    assert.strictEqual(acts[0].name, '3 servers');
    presence.applyNext(client);
    assert.ok(Array.isArray(client.user.presence.activities));
    assert.strictEqual(client.user.presence.activities[0].name, '3 servers');
    assert.strictEqual(client.user.presence.status, 'online');
  });

  Module._load = origLoad;
  console.log(`RESULT pass=${pass} fail=${fail}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  Module._load = origLoad;
  console.error('TEST CRASH:', e);
  process.exit(1);
});
