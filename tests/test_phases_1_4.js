/**
 * Tests for global-grade phases 1-4:
 *  - Phase 1: scheduled announcements, analytics, Top.gg votes, onboarding buttons, audit/API routes
 *  - Phase 2: TTL cache, circuit breaker + retry, background job queue, DB maintenance
 *  - Phase 3: security alerts, secret encryption, API route permission audit, CSP/headers, SECURITY.md
 *  - Phase 4: CI workflow, status page, Docker/render/deploy config, i18n keys
 * Pure/stubbed — no native SQLite or Discord gateway required.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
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

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// Stub database module for modules that lazily require it.
const fakeDatabase = {
  _settings: {},
  _sets: [],
  getGuildSettings() { return Object.assign({}, this._settings); },
  setGuildSetting(guildId, key, value) { this._sets.push({ guildId, key, value }); this._settings[key] = value; }
};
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

const { TtlCache } = require('../src/utils/ttlCache');
const circuit = require('../src/utils/circuitBreaker');
const secretBox = require('../src/utils/secretBox');
const { JobQueue } = require('../src/services/jobQueue');
const scheduled = require('../src/services/scheduledAnnouncements');
const analytics = require('../src/services/analyticsService');
const topggVotes = require('../src/services/topggVotes');
const onboarding = require('../src/services/guildOnboarding');
const securityAlerts = require('../src/services/securityAlerts');
const monitorAlerts = require('../src/services/monitorAlerts');
const dbMaintenance = require('../src/services/dbMaintenance');
const { t } = require('../src/utils/lang');

(async () => {
  // ===================== Phase 2: TTL cache =====================
  await checkAsync('ttlCache stores, hits, misses, expires and reports stats', async () => {
    let metricHits = 0, metricMisses = 0;
    const cache = new TtlCache({
      ttlMs: 25, max: 2, name: 'unit',
      metrics: { inc: (m) => { if (m === 'cache_hits_total') metricHits++; if (m === 'cache_misses_total') metricMisses++; } }
    });
    assert.strictEqual(cache.get('a'), undefined);
    cache.set('a', 1);
    assert.strictEqual(cache.get('a'), 1);
    assert.strictEqual(cache.has('a'), true);
    assert.strictEqual(metricHits, 1);
    assert.strictEqual(metricMisses, 1);
    cache.set('b', 2);
    cache.set('c', 3); // evicts oldest ('a')
    assert.strictEqual(cache.has('a'), false);
    assert.strictEqual(cache.size, 2);
    const st = cache.stats();
    assert.strictEqual(st.name, 'unit');
    assert.strictEqual(st.evictions, 1);
    await sleep(40);
    assert.strictEqual(cache.get('b'), undefined);
    assert.strictEqual(cache.has('c'), false);
    cache.delete('c');
    cache.clear();
    assert.strictEqual(cache.size, 0);
    cache.resetStats();
    assert.strictEqual(cache.stats().hits, 0);
  });

  // ===================== Phase 2: Circuit breaker + retry =====================
  await checkAsync('circuitBreaker opens, rejects, half-opens, closes and reopens on failure', async () => {
    let now = 100000;
    const cb = new circuit.CircuitBreaker('unit-cb', { failureThreshold: 2, resetTimeoutMs: 5000, now: () => now });
    const boom = async () => { throw new Error('boom'); };
    for (let i = 0; i < 2; i++) await cb.execute(boom).catch(() => {});
    assert.strictEqual(cb.getState().state, 'open');
    let rejected = null;
    await cb.execute(async () => 'ok').catch(e => { rejected = e; });
    assert.ok(rejected instanceof circuit.CircuitOpenError);
    assert.strictEqual(rejected.code, 'CIRCUIT_OPEN');
    assert.ok(rejected.retryAfterMs > 0 && rejected.retryAfterMs <= 5000);
    now += 5000;
    assert.strictEqual(cb.getState().state, 'half_open');
    await cb.execute(boom).catch(() => {});
    assert.strictEqual(cb.getState().state, 'open');
    now += 5000;
    assert.strictEqual(await cb.execute(async () => 'recovered'), 'recovered');
    assert.strictEqual(cb.getState().state, 'closed');
    assert.strictEqual(cb.getState().failures, 0);
    cb.reset();
  });

  await checkAsync('circuitBreaker registry and withRetry behaviour', async () => {
    const a = circuit.getBreaker('reg-a', { failureThreshold: 1, resetTimeoutMs: 1000 });
    assert.strictEqual(a, circuit.getBreaker('reg-a'));
    circuit.resetAllBreakers();
    assert.ok(Array.isArray(circuit.getBreakersStatus()));
    assert.strictEqual(circuit.defaultShouldRetry(Object.assign(new Error('bad'), { status: 400 })), false);
    assert.strictEqual(circuit.defaultShouldRetry(new circuit.CircuitOpenError('x', 1000)), false);
    assert.strictEqual(circuit.defaultShouldRetry(new Error('network')), true);

    let calls = 0, retries = 0;
    const value = await circuit.withRetry(async () => {
      calls++;
      if (calls < 3) throw new Error('flaky');
      return 'done';
    }, { retries: 3, baseDelayMs: 1, jitter: false, sleep: async () => {}, onRetry: () => { retries++; } });
    assert.strictEqual(value, 'done');
    assert.strictEqual(calls, 3);
    assert.strictEqual(retries, 2);

    let calls2 = 0;
    await assert.rejects(() => circuit.withRetry(async () => {
      calls2++;
      throw Object.assign(new Error('not found'), { status: 404 });
    }, { retries: 3, baseDelayMs: 1, sleep: async () => {} }));
    assert.strictEqual(calls2, 1);
  });

  // ===================== Phase 3: secretBox =====================
  check('secretBox encrypts/decrypts AES-256-GCM and handles legacy plaintext', () => {
    const saved = {
      ENCRYPTION_KEY: process.env.ENCRYPTION_KEY,
      SESSION_SECRET: process.env.SESSION_SECRET,
      BOT_TOKEN: process.env.BOT_TOKEN,
      DISCORD_TOKEN: process.env.DISCORD_TOKEN
    };
    try {
      delete process.env.ENCRYPTION_KEY;
      delete process.env.SESSION_SECRET;
      delete process.env.BOT_TOKEN;
      delete process.env.DISCORD_TOKEN;
      secretBox.resetKeyCache();
      assert.strictEqual(secretBox.isEnabled(), false);
      assert.strictEqual(secretBox.encrypt('x'), null);
      assert.strictEqual(secretBox.encryptIfEnabled('plain'), 'plain');
      assert.strictEqual(secretBox.decryptIfNeeded('plain'), 'plain');

      process.env.ENCRYPTION_KEY = 'a'.repeat(64);
      secretBox.resetKeyCache();
      assert.strictEqual(secretBox.isEnabled(), true);
      const c1 = secretBox.encrypt('JBSWY3DPEHPK3PXP');
      const c2 = secretBox.encrypt('JBSWY3DPEHPK3PXP');
      assert.ok(c1.startsWith('v1:'));
      assert.notStrictEqual(c1, c2);
      assert.strictEqual(secretBox.isEncrypted(c1), true);
      assert.strictEqual(secretBox.decrypt(c1), 'JBSWY3DPEHPK3PXP');
      assert.strictEqual(secretBox.decryptIfNeeded(c1), 'JBSWY3DPEHPK3PXP');
      assert.strictEqual(secretBox.decryptIfNeeded('legacy-plain'), 'legacy-plain');
      const parts = c1.split(':');
      const tampered = parts[0] + ':' + parts[1] + ':' + parts[2] + ':' + Buffer.from('tampered').toString('base64');
      assert.strictEqual(secretBox.decrypt(tampered), null);
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k]; else process.env[k] = v;
      }
      secretBox.resetKeyCache();
    }
  });

  // ===================== Phase 2: job queue =====================
  await checkAsync('jobQueue respects concurrency, retries, failure logging and stop', async () => {
    const failures = [];
    const q = new JobQueue({ name: 'unit', concurrency: 2, maxAttempts: 2, baseDelayMs: 2, maxDelayMs: 5, logFailure: (job, err) => failures.push(job.name + ':' + err.message) });
    let active = 0, maxActive = 0, done = 0;
    const gate = () => new Promise(r => setTimeout(r, 5));
    for (let i = 0; i < 4; i++) {
      q.add('slow', async () => { active++; maxActive = Math.max(maxActive, active); await gate(); active--; done++; });
    }
    await q.drain();
    assert.strictEqual(done, 4);
    assert.ok(maxActive <= 2, 'max concurrency exceeded: ' + maxActive);

    let flakyCalls = 0;
    q.add('flaky', async () => { flakyCalls++; if (flakyCalls === 1) throw new Error('first'); });
    await q.drain();
    assert.strictEqual(flakyCalls, 2);

    q.add('always', async () => { throw new Error('nope'); });
    await q.drain();
    assert.strictEqual(q.stats().failed, 1);
    assert.ok(failures.includes('always:nope'));

    q.stop();
    assert.strictEqual(q.add('after-stop', async () => {}), null);
  });

  // ===================== Phase 1: scheduled announcements =====================
  check('scheduledAnnouncements builds embeds and computes next repeat time', () => {
    const e = scheduled.buildEmbed({ title: 'Hello', description: 'World', color: '#ff0000', fields: [{ name: 'A', value: 'B' }] });
    assert.ok(e);
    const j = e.toJSON();
    assert.strictEqual(j.title, 'Hello');
    assert.strictEqual(j.description, 'World');
    assert.strictEqual(j.fields.length, 1);
    assert.ok(scheduled.buildEmbed(JSON.stringify({ title: 'FromString' })).toJSON().title === 'FromString');
    assert.strictEqual(scheduled.buildEmbed('{bad json'), null);
    assert.strictEqual(scheduled.buildEmbed(null), null);

    assert.strictEqual(scheduled.nextSendAt({ repeat_interval: 'none', send_at: 100 }), null);
    const nowSec = Math.floor(Date.now() / 1000);
    const daily = scheduled.nextSendAt({ repeat_interval: 'daily', send_at: nowSec - 10 });
    assert.ok(daily > nowSec && daily <= nowSec + 86400 + 2);
    const weekly = scheduled.nextSendAt({ repeat_interval: 'weekly', send_at: nowSec + 100 });
    assert.strictEqual(weekly, nowSec + 100 + 7 * 86400);
    const monthly = scheduled.nextSendAt({ repeat_interval: 'monthly', send_at: nowSec - 10 });
    assert.ok(monthly > nowSec);
  });

  await checkAsync('scheduledAnnouncements _tick sends, reschedules, and records failures', async () => {
    scheduled._resetForTests();
    const updates = [];
    const sentPayloads = [];
    const rows = [
      { id: 1, guild_id: 'g1', channel_id: 'c1', content: 'one off', embed_json: null, send_at: 100, repeat_interval: 'none', attempts: 0 },
      { id: 2, guild_id: 'g1', channel_id: 'c1', content: null, embed_json: JSON.stringify({ title: 'Repeat' }), send_at: 100, repeat_interval: 'daily', attempts: 0 },
      { id: 3, guild_id: 'missing', channel_id: 'c1', content: 'no guild', embed_json: null, send_at: 100, repeat_interval: 'none', attempts: 0 },
      { id: 4, guild_id: 'missing', channel_id: 'c1', content: 'last try', embed_json: null, send_at: 100, repeat_interval: 'none', attempts: 4 }
    ];
    const fakeDb = {
      getDueScheduledAnnouncements: () => rows,
      updateScheduledAnnouncement: (id, patch) => updates.push({ id, patch })
    };
    const channel = { send: async (p) => { sentPayloads.push(p); } };
    const client = {
      guilds: { cache: new Map([['g1', { channels: { cache: new Map([['c1', channel]]) } }]]) }
    };
    const summary = await scheduled._tick(client, { database: fakeDb, now: Date.now() });
    assert.strictEqual(summary.checked, 4);
    assert.strictEqual(summary.sent, 2);
    assert.strictEqual(summary.failed, 2);
    assert.strictEqual(summary.rescheduled, 1);
    assert.strictEqual(sentPayloads.length, 2);
    assert.strictEqual(sentPayloads[0].content, 'one off');
    assert.ok(sentPayloads[1].embeds && sentPayloads[1].embeds.length === 1);
    const u1 = updates.find(u => u.id === 1).patch;
    assert.strictEqual(u1.status, 'sent');
    const u2 = updates.find(u => u.id === 2).patch;
    assert.strictEqual(u2.status, 'pending');
    assert.ok(u2.send_at > Math.floor(Date.now() / 1000));
    const u3 = updates.find(u => u.id === 3).patch;
    assert.strictEqual(u3.status, 'pending');
    assert.strictEqual(u3.attempts, 1);
    assert.ok(u3.last_error.includes('guild unavailable'));
    const u4 = updates.find(u => u.id === 4).patch;
    assert.strictEqual(u4.status, 'failed');
    assert.strictEqual(u4.attempts, 5);
    const st = scheduled.getStatus();
    assert.strictEqual(st.sent, 2);
    assert.strictEqual(st.failed, 2);
    scheduled._resetForTests();
  });

  // ===================== Phase 1: analytics =====================
  check('analyticsService records snapshots and summarizes growth', () => {
    analytics._resetForTests();
    assert.strictEqual(analytics.todayKey(Date.UTC(2026, 0, 2, 12, 0, 0)), '2026-01-02');
    const upserts = [];
    const fakeDb = {
      upsertGuildAnalytics: (gid, day, data) => upserts.push({ gid, day, data }),
      getGuildAnalyticsRows: () => [
        { day: '2026-01-01', member_count: 100, online_count: 10 },
        { day: '2026-01-02', member_count: 130, online_count: 12 }
      ],
      getTopCommandStats: () => [{ command: 'help', uses: 42 }]
    };
    const client = {
      guilds: { cache: new Map([
        ['g1', { id: 'g1', memberCount: 10, presences: { cache: new Map([['p1', {}]]) } }],
        ['g2', { id: 'g2', memberCount: 20 }]
      ]) }
    };
    const res = analytics.recordSnapshot(client, { database: fakeDb, now: Date.UTC(2026, 0, 2) });
    assert.strictEqual(res.recorded, 2);
    assert.strictEqual(res.day, '2026-01-02');
    assert.strictEqual(upserts.length, 2);
    assert.strictEqual(upserts[0].data.online_count, 1);
    const data = analytics.getGuildAnalytics('g1', { database: fakeDb, days: 30 });
    assert.strictEqual(data.summary.currentMembers, 130);
    assert.strictEqual(data.summary.memberDelta, 30);
    assert.strictEqual(data.summary.points, 2);
    assert.strictEqual(data.topCommands[0].command, 'help');
    assert.strictEqual(analytics.getStatus().lastSnapshot.recorded, 2);
    analytics._resetForTests();
  });

  // ===================== Phase 1: Top.gg votes =====================
  await checkAsync('topggVotes verifies secret timing-safe and processes votes/rewards', async () => {
    const saved = {
      TOPGG_WEBHOOK_SECRET: process.env.TOPGG_WEBHOOK_SECRET,
      VOTE_REWARD_GUILD_ID: process.env.VOTE_REWARD_GUILD_ID,
      VOTE_REWARD_COINS: process.env.VOTE_REWARD_COINS
    };
    try {
      delete process.env.TOPGG_WEBHOOK_SECRET;
      assert.deepStrictEqual(topggVotes.verifySecret('x'), { configured: false, ok: false });
      process.env.TOPGG_WEBHOOK_SECRET = 'super-secret';
      assert.strictEqual(topggVotes.verifySecret('super-secret').ok, true);
      assert.strictEqual(topggVotes.verifySecret('wrong').ok, false);
      assert.strictEqual(topggVotes.verifySecret('').ok, false);

      const db = {
        coins: [],
        votes: [],
        addCoins(userId, guildId, amount, reason) { this.coins.push({ userId, guildId, amount, reason }); },
        recordVote(userId, source, guildId, reward) { this.votes.push({ userId, source, guildId, reward }); }
      };
      const bad = await topggVotes.processVote({ user: 'abc' }, { database: db });
      assert.strictEqual(bad.ok, false);
      const test = await topggVotes.processVote({ user: '123456789012345678', type: 'test' }, { database: db });
      assert.strictEqual(test.test, true);
      const ignored = await topggVotes.processVote({ user: '123456789012345678', type: 'other' }, { database: db });
      assert.strictEqual(ignored.ignored, true);

      process.env.VOTE_REWARD_GUILD_ID = '987654321098765432';
      process.env.VOTE_REWARD_COINS = '50';
      const dms = [];
      const client = {
        users: {
          fetch: async () => ({ send: async (p) => { dms.push(p); } })
        }
      };
      const up = await topggVotes.processVote({ user: '123456789012345678', type: 'upvote' }, { database: db, client });
      assert.strictEqual(up.ok, true);
      assert.strictEqual(up.rewarded, 50);
      assert.strictEqual(db.coins.length, 1);
      assert.strictEqual(db.coins[0].amount, 50);
      assert.strictEqual(db.votes.length, 1);
      assert.strictEqual(dms.length, 1);
      assert.ok(dms[0].content.includes('50'));
      const status = topggVotes.getStatus();
      assert.strictEqual(status.secretConfigured, true);
      assert.strictEqual(status.rewardGuildConfigured, true);
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k]; else process.env[k] = v;
      }
    }
  });

  // ===================== Phase 1: onboarding components =====================
  await checkAsync('onboarding builds interactive buttons and handles help/quick-setup', async () => {
    const rows = onboarding.buildOnboardingComponents({ preferredLocale: 'en-US' });
    assert.strictEqual(rows.length, 1);
    const buttons = rows[0].components;
    const ids = buttons.map(b => b.data && b.data.custom_id).filter(Boolean);
    assert.ok(ids.includes('onboard_quick_setup'));
    assert.ok(ids.includes('onboard_help'));

    assert.strictEqual(await onboarding.handleInteraction({ isButton: () => false }), false);

    const replies = [];
    const helpInteraction = {
      isButton: () => true,
      customId: 'onboard_help',
      guild: { preferredLocale: 'en-US' },
      reply: async (p) => { replies.push(p); }
    };
    assert.strictEqual(await onboarding.handleInteraction(helpInteraction), true);
    assert.ok(replies[0].embeds && replies[0].embeds.length === 1);
    assert.strictEqual(replies[0].flags, 64);

    fakeDatabase._settings = {};
    fakeDatabase._sets = [];
    const deniedReplies = [];
    const denied = {
      isButton: () => true,
      customId: 'onboard_quick_setup',
      guild: { preferredLocale: 'en-US' },
      guildId: 'g1',
      memberPermissions: { has: () => false },
      reply: async (p) => { deniedReplies.push(p); }
    };
    assert.strictEqual(await onboarding.handleInteraction(denied), true);
    assert.ok(deniedReplies[0].content && deniedReplies[0].content.length > 0);
    assert.strictEqual(fakeDatabase._sets.length, 0);

    const okReplies = [];
    const allowed = {
      isButton: () => true,
      customId: 'onboard_quick_setup',
      guild: { preferredLocale: 'en-US', systemChannel: { id: 'sys1' } },
      guildId: 'g1',
      memberPermissions: { has: () => true },
      reply: async (p) => { okReplies.push(p); }
    };
    assert.strictEqual(await onboarding.handleInteraction(allowed), true);
    const keys = fakeDatabase._sets.map(s => s.key);
    for (const k of ['auto_publish', 'leveling_enabled', 'anti_spam', 'anti_mass_mention', 'welcome_channel', 'welcome_enabled', 'log_channel']) {
      assert.ok(keys.includes(k), 'missing setting ' + k);
    }
    assert.ok(okReplies[0].embeds && okReplies[0].embeds.length === 1);
  });

  // ===================== Phase 3: security alerts + monitor =====================
  await checkAsync('securityAlerts applies per-key cooldown and reports status', async () => {
    const saved = {
      SECURITY_WEBHOOK_URL: process.env.SECURITY_WEBHOOK_URL,
      ALERT_WEBHOOK_URL: process.env.ALERT_WEBHOOK_URL,
      DISCORD_ALERT_WEBHOOK_URL: process.env.DISCORD_ALERT_WEBHOOK_URL,
      SECURITY_LOG_CHANNEL_ID: process.env.SECURITY_LOG_CHANNEL_ID
    };
    try {
      delete process.env.SECURITY_WEBHOOK_URL;
      delete process.env.ALERT_WEBHOOK_URL;
      delete process.env.DISCORD_ALERT_WEBHOOK_URL;
      delete process.env.SECURITY_LOG_CHANNEL_ID;
      securityAlerts.setClient(null);
      securityAlerts.clearCooldowns();
      const base = 1_000_000;
      const a = await securityAlerts.alert('unit_event', { x: 1 }, { cooldownMs: 60000, now: base });
      assert.strictEqual(a.skipped, false);
      assert.strictEqual(a.sent, false);
      const b = await securityAlerts.alert('unit_event', { x: 2 }, { cooldownMs: 60000, now: base + 1000 });
      assert.strictEqual(b.skipped, true);
      const c = await securityAlerts.alert('unit_other', {}, { cooldownMs: 0, now: base + 1000 });
      assert.strictEqual(c.skipped, false);
      const st = securityAlerts.getStatus();
      assert.strictEqual(st.webhookConfigured, false);
      assert.strictEqual(st.channelConfigured, false);
      securityAlerts.clearCooldowns();
      assert.strictEqual(securityAlerts.getStatus().activeCooldownKeys, 0);
    } finally {
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) delete process.env[k]; else process.env[k] = v;
      }
    }
  });

  await checkAsync('monitorAlerts reports ok/degraded states', async () => {
    monitorAlerts._resetForTests();
    const okRes = await monitorAlerts.check(null, { getDbHealth: () => ({ ok: true }), gatewayDisabled: true });
    assert.strictEqual(okRes.status, 'ok');
    assert.strictEqual(okRes.dbOk, true);
    const badRes = await monitorAlerts.check(null, { getDbHealth: () => ({ ok: false, error: 'disk' }), gatewayDisabled: true });
    assert.strictEqual(badRes.status, 'degraded');
    assert.ok(badRes.issues.join(' ').includes('database'));
    const gwRes = await monitorAlerts.check({ isReady: () => false }, { getDbHealth: () => ({ ok: true }), gatewayDisabled: false });
    assert.strictEqual(gwRes.status, 'degraded');
    assert.ok(gwRes.issues.join(' ').includes('discord'));
    const st = monitorAlerts.getStatus();
    assert.strictEqual(st.status, 'degraded');
    assert.ok(st.checks >= 3);
    monitorAlerts._resetForTests();
  });

  // ===================== Phase 2: dbMaintenance =====================
  await checkAsync('dbMaintenance integrity check and backup', async () => {
    const okDb = { prepare: () => ({ all: () => [{ integrity_check: 'ok' }], get: () => ({ file: '' }) }), backup: async (target) => { fs.writeFileSync(target, 'backup-data'); } };
    const integrity = dbMaintenance.runIntegrityCheck(okDb);
    assert.strictEqual(integrity.ok, true);
    const corrupt = dbMaintenance.runIntegrityCheck({ prepare: () => ({ all: () => [{ integrity_check: 'corrupt' }] }) });
    assert.strictEqual(corrupt.ok, false);
    assert.strictEqual(dbMaintenance.runIntegrityCheck(null).ok, false);
    assert.strictEqual((await dbMaintenance.runBackup(null)).skipped, true);
    const dir = path.join(os.tmpdir(), 'nebula-backup-test-' + Date.now());
    try {
      const b = await dbMaintenance.runBackup(okDb, { backupDir: dir });
      assert.strictEqual(b.ok, true);
      assert.ok(fs.existsSync(b.target));
      assert.strictEqual(b.size, 'backup-data'.length);
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
  });

  // ===================== Phase 3/4: static security + deploy audits =====================
  const serverSrc = read('src/dashboard/server.js');
  const indexSrc = read('src/index.js');
  const authSrc = read('src/dashboard/middleware/auth.js');
  const securitySrc = read('src/dashboard/middleware/security.js');
  const publicSrc = read('src/dashboard/routes/public.js');
  const topggSrc = read('src/dashboard/routes/topggWebhook.js');
  const insightsSrc = read('src/dashboard/routes/guildInsights.js');

  check('global originGuard/noStoreApi are registered and webhook route is exempt', () => {
    assert.ok(serverSrc.includes('app.use(originGuard)'));
    assert.ok(serverSrc.includes('app.use(noStoreApi)'));
    assert.ok(securitySrc.includes("p.startsWith('/api/webhooks/')"));
    assert.ok(serverSrc.includes("require('./routes/topggWebhook')({ client })"));
    assert.ok(topggSrc.includes("router.post('/api/webhooks/topgg'"));
    assert.ok(topggSrc.includes('votes.verifySecret'));
    assert.ok(securitySrc.includes("securityAlerts.alert('origin_guard_blocked'"));
  });

  check('all guild-scoped API routes require guild permission (store routes check membership)', () => {
    const sources = [
      { name: 'src/dashboard/server.js', src: serverSrc, obj: 'app' },
      { name: 'src/dashboard/routes/guildInsights.js', src: insightsSrc, obj: 'router' }
    ];
    const re = /\b(app|router)\.(get|post|put|patch|delete)\(\s*(['"])(\/api\/guilds?\/:guildId[^'"]*)\2([^\n]*)/g;
    const unprotected = [];
    for (const { name, src } of sources) {
      let m;
      while ((m = re.exec(src))) {
        const route = m[3];
        const rest = m[4];
        const lineNo = src.slice(0, m.index).split('\n').length;
        if (rest.includes('requireGuildPermission')) continue;
        if (route.startsWith('/api/guild/:guildId/store/')) continue; // membership-checked inside handler
        unprotected.push(name + ':' + lineNo + ' ' + m[1].toUpperCase() + ' ' + route);
      }
    }
    assert.deepStrictEqual(unprotected, [], 'unprotected guild routes: ' + unprotected.join(' | '));
    // store routes must verify membership in the handler body
    const storeIdx = serverSrc.indexOf("app.get('/api/guild/:guildId/store/items'");
    assert.ok(storeIdx > 0 && serverSrc.slice(storeIdx, storeIdx + 800).includes('_isStoreMember'));
  });

  check('new dashboard API routes exist with permission + limits', () => {
    for (const route of [
      "router.get('/api/guild/:guildId/announcements', requireGuildPermission",
      "router.post('/api/guild/:guildId/announcements', requireGuildPermission",
      "router.delete('/api/guild/:guildId/announcements/:id', requireGuildPermission",
      "router.get('/api/guild/:guildId/audit-log', requireGuildPermission",
      "router.get('/api/guild/:guildId/analytics', requireGuildPermission"
    ]) {
      assert.ok(insightsSrc.includes(route), 'missing route: ' + route);
    }
    assert.ok(serverSrc.includes("require('./routes/guildInsights')({"));
    assert.ok(serverSrc.includes("app.post('/api/guild/:guildId/ai/chat', requireGuildPermission"));
    assert.ok(insightsSrc.includes("log(guildId, req, 'announcement.create'"));
    assert.ok(serverSrc.includes("_logDashboardAction(guildId, req, 'settings.update'"));
    assert.ok(serverSrc.includes("name=\"auto_publish\""));
    assert.ok(serverSrc.includes('id="annList"'));
    assert.ok(serverSrc.includes('id="auditTbody"'));
    assert.ok(serverSrc.includes('id="advTopCommands"'));
  });

  check('security headers, CSP controls and auth-failure alerts are wired', () => {
    assert.ok(indexSrc.includes("res.setHeader('Permissions-Policy'"));
    assert.ok(indexSrc.includes('CSP_STRICT'));
    assert.ok(indexSrc.includes('CSP_REPORT_ONLY'));
    assert.ok(authSrc.includes('securityAlerts.alert'));
    assert.ok(authSrc.includes("'auth_forbidden'"));
    assert.ok(authSrc.includes("'auth_unauthorized'"));
    assert.ok(fs.existsSync(path.join(ROOT, 'SECURITY.md')));
    assert.ok(read('SECURITY.md').length > 500);
  });

  check('background services are started and stopped in index.js', () => {
    for (const needle of [
      "require('./services/scheduledAnnouncements').start(client)",
      "require('./services/analyticsService').start(client)",
      "require('./services/dbMaintenance').start()",
      "require('./services/monitorAlerts').start(client)",
      'securityAlerts.setClient(client)',
      "require('./services/jobQueue').stop()",
      "'./services/scheduledAnnouncements'",
      "'./services/analyticsService'",
      "'./services/dbMaintenance'",
      "'./services/monitorAlerts'"
    ]) {
      assert.ok(indexSrc.includes(needle), 'missing in index.js: ' + needle);
    }
  });

  check('phase 4 CI, status page, Docker and Render configs are updated', () => {
    const wf = read('.github/workflows/tests.yml');
    assert.ok(wf.includes('npm test'));
    const pkg = JSON.parse(read('package.json'));
    assert.ok(pkg.scripts.pretest.includes('check-command-limits.js'));
    assert.ok(pkg.scripts.pretest.includes('ci-audit.js'));
    assert.ok(fs.existsSync(path.join(ROOT, 'scripts/ci-audit.js')));
    assert.ok(read('scripts/ci-audit.js').includes('critical'));
    assert.ok(fs.existsSync(path.join(ROOT, '.github/dependabot.yml')));

    const status = read('src/dashboard/public/status.html');
    assert.ok(status.includes("fetch('/ready'"));
    assert.ok(status.includes('uptime'));
    assert.ok(status.includes('shards'));
    assert.ok(status.includes('commit'));
    assert.ok(status.includes('aria-live'));
    assert.ok(status.includes('@media'));
    const scriptMatch = status.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(scriptMatch, 'status page script missing');
    // Syntax check the inline status-page script.
    new Function(scriptMatch[1]);

    assert.ok(serverSrc.includes("require('./routes/public')({ client })"));
    assert.ok(publicSrc.includes('uptime: Math.round(process.uptime())'));
    assert.ok(publicSrc.includes('shards: {'));
    assert.ok(publicSrc.includes('commit: resolveCommit()'));

    const dockerfile = read('Dockerfile');
    assert.ok(dockerfile.includes('AS deps'));
    assert.ok(dockerfile.includes('USER node'));
    assert.ok(dockerfile.includes('HEALTHCHECK'));
    assert.ok(dockerfile.includes('npm ci --omit=dev'));

    const render = read('render.yaml');
    assert.ok(render.includes('healthCheckPath: /health'));
    assert.ok(render.includes('TOPGG_WEBHOOK_SECRET'));
    assert.ok(render.includes('ENCRYPTION_KEY'));

    const envExample = read('.env.example');
    assert.ok(envExample.includes('ENCRYPTION_KEY='));
    assert.ok(envExample.includes('TOPGG_WEBHOOK_SECRET='));
    assert.ok(envExample.includes('SECURITY_WEBHOOK_URL='));
    assert.ok(envExample.includes('METRICS_TOKEN='));

    const readme = read('README.md');
    assert.ok(readme.includes('SECURITY.md'));
    assert.ok(readme.includes('الإعلانات المجدولة'));
  });

  check('onboarding i18n keys exist in AR and other locales', () => {
    const keys = [
      'events.onboarding.btn_dashboard',
      'events.onboarding.btn_setup',
      'events.onboarding.btn_help',
      'events.onboarding.help_title',
      'events.onboarding.help_desc',
      'events.onboarding.need_manage',
      'events.onboarding.quick_title',
      'events.onboarding.quick_desc',
      'events.onboarding.quick_failed'
    ];
    for (const k of keys) {
      assert.notStrictEqual(t('AR', k), k, 'missing AR key ' + k);
      assert.notStrictEqual(t('FR', k), k, 'missing FR key ' + k);
      assert.notStrictEqual(t('EN', k), k, 'missing EN key ' + k);
    }
    assert.ok(String(t('AR', 'events.onboarding.quick_title')).length > 0);
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('FATAL', e);
  process.exit(1);
});
