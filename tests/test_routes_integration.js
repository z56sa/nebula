/**
 * Sprint 1 integration tests:
 *  - Extracted dashboard routers (public, topggWebhook, guildInsights) served by
 *    a real Express app on an ephemeral localhost port and called with fetch.
 *  - Static API route inventory audit + docs/API_ROUTES.md sync check.
 * No native SQLite, Discord gateway or extra dependencies required.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const express = require('express');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const config = require('../config.json');
const { collectRoutes, summarize, generateMarkdown } = require('../scripts/list-api-routes');

let pass = 0, fail = 0;
function ok(cond, label) {
  if (cond) { pass++; console.log('PASS', label); }
  else { fail++; console.log('FAIL', label); }
}
async function check(name, fn) {
  try { await fn(); ok(true, name); }
  catch (e) { ok(false, `${name} — ${e.message}`); }
}

async function withServer(app, fn) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    return await fn(base);
  } finally {
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

async function req(base, method, urlPath, { headers, body } = {}) {
  const opts = { method, headers: Object.assign({}, headers) };
  if (body !== undefined) {
    if (typeof body === 'string') {
      opts.body = body;
    } else {
      opts.body = JSON.stringify(body);
      if (!opts.headers['Content-Type'] && !opts.headers['content-type']) opts.headers['Content-Type'] = 'application/json';
    }
  }
  const res = await fetch(base + urlPath, opts);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, headers: res.headers };
}

function withEnv(overrides, fn) {
  const saved = {};
  for (const k of Object.keys(overrides)) {
    saved[k] = process.env[k];
    if (overrides[k] === undefined) delete process.env[k];
    else process.env[k] = overrides[k];
  }
  const finish = () => {
    for (const k of Object.keys(overrides)) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  };
  try {
    const out = fn();
    if (out && typeof out.then === 'function') return out.finally(finish);
    finish();
    return out;
  } catch (e) {
    finish();
    throw e;
  }
}

function buildInsightsFixture() {
  const calls = {
    list: [], create: [], del: [], audit: [], analytics: [], logs: [],
    limits: { api: 0, sensitive: 0 }
  };
  const CH = '123456789012345678';
  const OTHER_CH = '999999999999999999';
  const client = {
    guilds: {
      cache: new Map([
        ['g1', {
          channels: {
            cache: new Map([
              [CH, { id: CH, guildId: 'g1' }],
              [OTHER_CH, { id: OTHER_CH, guildId: 'other-guild' }]
            ])
          }
        }]
      ])
    }
  };
  const database = {
    listScheduledAnnouncements(gid, limit) {
      calls.list.push([gid, limit]);
      return [{ id: 1, guild_id: gid, channel_id: CH }];
    },
    createScheduledAnnouncement(gid, data) {
      calls.create.push([gid, data]);
      return Object.assign({ id: 9, guild_id: gid }, data);
    },
    deleteScheduledAnnouncement(gid, id) {
      calls.del.push([gid, id]);
      return { changes: id === 1 ? 1 : 0 };
    }
  };
  const rawDb = { marker: 'raw-db' };
  const caseService = {
    listDashboardActions(db, gid, limit) {
      calls.audit.push([db, gid, limit]);
      return [{ id: 7, action: 'settings.update' }];
    }
  };
  const analyticsService = {
    getGuildAnalytics(gid, opts) {
      calls.analytics.push([gid, opts]);
      return { summary: { currentMembers: 10 }, topCommands: [{ command: 'help', uses: 3 }] };
    }
  };
  const requireGuildPermission = (rq, res, next) => {
    if (rq.headers['x-auth'] !== '1') return res.status(401).json({ success: false, error: 'Unauthorized' });
    rq.session = { user: { id: 'u1', username: 'admin' } };
    next();
  };
  const apiLimiter = (rq, res, next) => { calls.limits.api++; next(); };
  const sensitiveActionLimiter = (rq, res, next) => { calls.limits.sensitive++; next(); };
  const logAction = (...args) => { calls.logs.push(args); };
  const app = express();
  app.use(require('../src/dashboard/routes/guildInsights')({
    client,
    database,
    rawDb,
    caseService,
    analyticsService,
    requireGuildPermission,
    apiLimiter,
    sensitiveActionLimiter,
    logAction
  }));
  return { app, calls, CH, OTHER_CH, rawDb, database, caseService, analyticsService };
}

(async () => {
  // ===================== public router =====================
  await check('public router: /api/version returns cached commit from RENDER_GIT_COMMIT', async () => {
    await withEnv({ RENDER_GIT_COMMIT: 'abc1234' }, async () => {
      const app = express();
      app.use(require('../src/dashboard/routes/public')({ client: null }));
      await withServer(app, async (base) => {
        const r1 = await req(base, 'GET', '/api/version');
        assert.strictEqual(r1.status, 200);
        assert.deepStrictEqual(r1.json, { ok: true, commit: 'abc1234' });
        // Cached inside the router: changing env afterwards does not change the response.
        process.env.RENDER_GIT_COMMIT = 'zzz9999';
        const r2 = await req(base, 'GET', '/api/version');
        assert.deepStrictEqual(r2.json, { ok: true, commit: 'abc1234' });
      });
    });
  });

  await check('public router: /api/bot-info aggregates stats, filters private guilds and handles errors', async () => {
    const savedBoot = global._nebulaBootTime;
    global._nebulaBootTime = '2026-01-01T00:00:00.000Z';
    try {
      await withEnv({ RENDER_GIT_COMMIT: 'abc1234', GUILD_ID: '555555555555555555' }, async () => {
        const guildsMap = new Map([
          ['1558818246944227418', { id: '1558818246944227418', name: 'Private Home', memberCount: 5 }],
          ['555555555555555555', { id: '555555555555555555', name: 'Env Guild', memberCount: 6 }],
          ['1', { id: '1', name: 'Nebula HQ', memberCount: 100 }],
          ['2', { id: '2', name: 'Support Server', memberCount: 200 }],
          ['3', { id: '3', name: 'Alpha', memberCount: 50, icon: 'iconhash' }],
          ['4', { id: '4', name: 'Beta', memberCount: 150, icon: null }]
        ]);
        const client = {
          user: { id: 'u1', username: 'NebulaBot', avatar: 'avhash', discriminator: '0' },
          guilds: { cache: guildsMap },
          ws: { ping: 42 },
          shard: { count: 2, ids: [1] }
        };
        const app = express();
        app.use(require('../src/dashboard/routes/public')({ client }));
        await withServer(app, async (base) => {
          const r = await req(base, 'GET', '/api/bot-info');
          assert.strictEqual(r.status, 200);
          const j = r.json;
          assert.strictEqual(j.id, 'u1');
          assert.strictEqual(j.username, 'NebulaBot');
          assert.strictEqual(j.avatar, 'https://cdn.discordapp.com/avatars/u1/avhash.png?size=128');
          assert.strictEqual(j.guildsCount, 6);
          assert.strictEqual(j.usersCount, 5 + 6 + 100 + 200 + 50 + 150);
          assert.strictEqual(j.ping, 42);
          assert.strictEqual(j.commit, 'abc1234');
          assert.strictEqual(j.startedAt, '2026-01-01T00:00:00.000Z');
          assert.ok(Number.isInteger(j.uptime) && j.uptime >= 0);
          assert.deepStrictEqual(j.shards, { count: 2, ids: [1] });
          assert.deepStrictEqual(j.guilds.map(g => g.name), ['Beta', 'Alpha']);
          assert.strictEqual(j.guilds[1].icon, 'https://cdn.discordapp.com/icons/3/iconhash.png?size=128');
          assert.strictEqual(j.guilds[0].icon, null);
        });

        // Null client → safe defaults.
        const appNull = express();
        appNull.use(require('../src/dashboard/routes/public')({ client: null }));
        await withServer(appNull, async (base) => {
          const r = await req(base, 'GET', '/api/bot-info');
          assert.strictEqual(r.status, 200);
          assert.strictEqual(r.json.id, config.clientId);
          assert.strictEqual(r.json.username, config.botName || 'Nebula');
          assert.strictEqual(r.json.avatar, null);
          assert.strictEqual(r.json.guildsCount, 0);
          assert.strictEqual(r.json.usersCount, 0);
          assert.strictEqual(r.json.ping, 0);
          assert.deepStrictEqual(r.json.shards, { count: 1, ids: [0] });
          assert.deepStrictEqual(r.json.guilds, []);
          assert.strictEqual(r.json.commit, 'abc1234');
        });

        // Throwing client getter → catch fallback payload.
        const brokenClient = { get guilds() { throw new Error('boom'); } };
        const appBroken = express();
        appBroken.use(require('../src/dashboard/routes/public')({ client: brokenClient }));
        await withServer(appBroken, async (base) => {
          const r = await req(base, 'GET', '/api/bot-info');
          assert.strictEqual(r.status, 200);
          assert.deepStrictEqual(r.json, { id: config.clientId, guildsCount: 0, ping: 0, usersCount: 0 });
        });

        // Negative ping clamped to 0.
        const appNegPing = express();
        appNegPing.use(require('../src/dashboard/routes/public')({
          client: { guilds: { cache: new Map() }, ws: { ping: -7 } }
        }));
        await withServer(appNegPing, async (base) => {
          const r = await req(base, 'GET', '/api/bot-info');
          assert.strictEqual(r.json.ping, 0);
          assert.deepStrictEqual(r.json.shards, { count: 1, ids: [0] });
        });
      });
    } finally {
      if (savedBoot === undefined) delete global._nebulaBootTime;
      else global._nebulaBootTime = savedBoot;
    }
  });

  // ===================== Top.gg webhook router =====================
  await check('topgg webhook router: 503 unconfigured, 401 bad secret, 200 valid, 500 on processing error', async () => {
    await withEnv({
      TOPGG_WEBHOOK_SECRET: undefined,
      SECURITY_WEBHOOK_URL: undefined,
      ALERT_WEBHOOK_URL: undefined,
      DISCORD_ALERT_WEBHOOK_URL: undefined,
      SECURITY_LOG_CHANNEL_ID: undefined
    }, async () => {
      const realVotes = require('../src/services/topggVotes');

      const appUnconfigured = express();
      appUnconfigured.use(require('../src/dashboard/routes/topggWebhook')({ client: null }));
      await withServer(appUnconfigured, async (base) => {
        const r = await req(base, 'POST', '/api/webhooks/topgg', {
          headers: { Origin: 'https://evil.example' },
          body: { user: '123456789012345678', type: 'test' }
        });
        assert.strictEqual(r.status, 503);
        assert.deepStrictEqual(r.json, { success: false, error: 'Top.gg webhook not configured' });
      });

      process.env.TOPGG_WEBHOOK_SECRET = 'integration-secret';
      const seen = [];
      const fakeVotes = {
        verifySecret: realVotes.verifySecret,
        processVote: async (body, deps) => {
          seen.push({ body, client: deps && deps.client });
          if (body && body.type === 'boom') throw new Error('processor failed');
          return { ok: true, rewarded: 25, echo: body.user };
        }
      };
      const fakeClient = { id: 'client-stub' };
      const app = express();
      app.use(require('../src/dashboard/routes/topggWebhook')({ client: fakeClient, topggVotes: fakeVotes }));
      await withServer(app, async (base) => {
        const bad = await req(base, 'POST', '/api/webhooks/topgg', {
          headers: { Authorization: 'Bearer wrong' },
          body: { user: '42', type: 'upvote' }
        });
        assert.strictEqual(bad.status, 401);
        assert.deepStrictEqual(bad.json, { success: false, error: 'Unauthorized' });
        assert.strictEqual(seen.length, 0);

        const ok1 = await req(base, 'POST', '/api/webhooks/topgg', {
          headers: { Authorization: 'Bearer integration-secret', Origin: 'https://evil.example' },
          body: { user: '42', type: 'upvote' }
        });
        assert.strictEqual(ok1.status, 200);
        assert.deepStrictEqual(ok1.json, { success: true, ok: true, rewarded: 25, echo: '42' });
        assert.strictEqual(seen.length, 1);
        assert.strictEqual(seen[0].client, fakeClient);
        assert.strictEqual(seen[0].body.user, '42');

        const ok2 = await req(base, 'POST', '/api/webhooks/topgg', {
          headers: { 'x-topgg-signature': 'integration-secret' },
          body: { user: '43', type: 'upvote' }
        });
        assert.strictEqual(ok2.status, 200);

        const ok3 = await req(base, 'POST', '/api/webhooks/topgg', {
          headers: { 'x-webhook-secret': 'integration-secret' },
          body: { user: '44', type: 'upvote' }
        });
        assert.strictEqual(ok3.status, 200);
        assert.strictEqual(seen.length, 3);

        const boom = await req(base, 'POST', '/api/webhooks/topgg', {
          headers: { Authorization: 'Bearer integration-secret' },
          body: { user: '45', type: 'boom' }
        });
        assert.strictEqual(boom.status, 500);
        assert.deepStrictEqual(boom.json, { success: false, error: 'Internal error' });
      });
    });
  });

  // ===================== guild insights router =====================
  await check('guild insights router: every route rejects unauthenticated requests with 401', async () => {
    const f = buildInsightsFixture();
    const future = Math.floor(Date.now() / 1000) + 3600;
    await withServer(f.app, async (base) => {
      const cases = [
        ['GET', '/api/guild/g1/announcements'],
        ['POST', '/api/guild/g1/announcements'],
        ['DELETE', '/api/guild/g1/announcements/1'],
        ['GET', '/api/guild/g1/audit-log'],
        ['GET', '/api/guild/g1/analytics']
      ];
      for (const [method, url] of cases) {
        const r = await req(base, method, url, {
          body: method === 'GET' ? undefined : { channel_id: f.CH, content: 'x', send_at: future }
        });
        assert.strictEqual(r.status, 401, method + ' ' + url);
        assert.strictEqual(r.json.success, false);
      }
    });
    assert.strictEqual(f.calls.list.length, 0);
    assert.strictEqual(f.calls.create.length, 0);
    assert.strictEqual(f.calls.del.length, 0);
    assert.strictEqual(f.calls.audit.length, 0);
    assert.strictEqual(f.calls.analytics.length, 0);
    assert.strictEqual(f.calls.limits.api, 0);
    assert.strictEqual(f.calls.limits.sensitive, 0);
  });

  await check('guild insights router: announcements list/create/delete validation + audit log + limiters', async () => {
    const f = buildInsightsFixture();
    const future = Math.floor(Date.now() / 1000) + 3600;
    const auth = { 'x-auth': '1' };
    await withServer(f.app, async (base) => {
      // LIST
      let r = await req(base, 'GET', '/api/guild/g1/announcements', { headers: auth });
      assert.strictEqual(r.status, 200);
      assert.deepStrictEqual(r.json, { success: true, rows: [{ id: 1, guild_id: 'g1', channel_id: f.CH }] });
      assert.deepStrictEqual(f.calls.list, [['g1', 100]]);

      // CREATE validation failures → nothing persisted, nothing logged
      r = await req(base, 'POST', '/api/guild/g1/announcements', { headers: auth, body: { channel_id: 'bad', content: 'hi', send_at: future } });
      assert.strictEqual(r.status, 400);
      r = await req(base, 'POST', '/api/guild/g1/announcements', { headers: auth, body: { channel_id: f.OTHER_CH, content: 'hi', send_at: future } });
      assert.strictEqual(r.status, 400);
      r = await req(base, 'POST', '/api/guild/g1/announcements', { headers: auth, body: { channel_id: f.CH, content: '   ', send_at: future } });
      assert.strictEqual(r.status, 400);
      r = await req(base, 'POST', '/api/guild/g1/announcements', { headers: auth, body: { channel_id: f.CH, content: 'past', send_at: future - 7200 - 120 } });
      assert.strictEqual(r.status, 400);
      r = await req(base, 'POST', '/api/guild/g1/announcements', { headers: auth, body: { channel_id: f.CH, content: 'x', send_at: 'not-a-date' } });
      assert.strictEqual(r.status, 400);
      assert.strictEqual(f.calls.create.length, 0);
      assert.strictEqual(f.calls.logs.length, 0);

      // CREATE valid text announcement; send_at in ms is converted to seconds; unknown repeat → none
      const ms = (future + 10) * 1000;
      r = await req(base, 'POST', '/api/guild/g1/announcements', {
        headers: auth,
        body: { channel_id: f.CH, content: 'Hello server', send_at: ms, repeat_interval: 'weekly' }
      });
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.json.success, true);
      assert.strictEqual(r.json.announcement.id, 9);
      assert.strictEqual(f.calls.create.length, 1);
      const [gid, data] = f.calls.create[0];
      assert.strictEqual(gid, 'g1');
      assert.strictEqual(data.channel_id, f.CH);
      assert.strictEqual(data.content, 'Hello server');
      assert.strictEqual(data.embed_json, null);
      assert.strictEqual(data.send_at, future + 10);
      assert.strictEqual(data.repeat_interval, 'weekly');
      assert.strictEqual(data.created_by, 'u1');
      assert.strictEqual(f.calls.logs.length, 1);
      const lg = f.calls.logs[0];
      assert.strictEqual(lg.length, 5);
      assert.strictEqual(lg[0], 'g1');
      assert.ok(lg[1] && lg[1].session && lg[1].session.user.id === 'u1');
      assert.strictEqual(lg[2], 'announcement.create');
      assert.strictEqual(lg[3], '9');
      assert.strictEqual(lg[4], 'channel=' + f.CH + ' repeat=weekly');

      // CREATE embed-only announcement with ISO date and invalid repeat → none
      const iso = new Date((future + 20) * 1000).toISOString();
      r = await req(base, 'POST', '/api/guild/g1/announcements', {
        headers: auth,
        body: { channel_id: f.CH, embed: { title: 'T', description: 'D' }, send_at_iso: iso, repeat_interval: 'hourly' }
      });
      assert.strictEqual(r.status, 200);
      assert.strictEqual(f.calls.create.length, 2);
      const d2 = f.calls.create[1][1];
      assert.strictEqual(d2.content, '');
      assert.deepStrictEqual(JSON.parse(d2.embed_json), { title: 'T', description: 'D' });
      assert.strictEqual(d2.send_at, future + 20);
      assert.strictEqual(d2.repeat_interval, 'none');

      // CREATE returns null → 400
      const origCreate = f.database.createScheduledAnnouncement;
      f.database.createScheduledAnnouncement = () => null;
      r = await req(base, 'POST', '/api/guild/g1/announcements', {
        headers: auth,
        body: { channel_id: f.CH, content: 'will fail', send_at: future }
      });
      assert.strictEqual(r.status, 400);
      f.database.createScheduledAnnouncement = origCreate;

      // DELETE validation / not found / success
      r = await req(base, 'DELETE', '/api/guild/g1/announcements/abc', { headers: auth });
      assert.strictEqual(r.status, 400);
      r = await req(base, 'DELETE', '/api/guild/g1/announcements/2', { headers: auth });
      assert.strictEqual(r.status, 404);
      r = await req(base, 'DELETE', '/api/guild/g1/announcements/1', { headers: auth });
      assert.strictEqual(r.status, 200);
      assert.deepStrictEqual(r.json, { success: true });
      assert.deepStrictEqual(f.calls.del, [['g1', 2], ['g1', 1]]);
      const dl = f.calls.logs[f.calls.logs.length - 1];
      assert.strictEqual(dl[0], 'g1');
      assert.strictEqual(dl[2], 'announcement.delete');
      assert.strictEqual(dl[3], '1');

      // Limiter wiring per route
      f.calls.limits.api = 0;
      f.calls.limits.sensitive = 0;
      await req(base, 'GET', '/api/guild/g1/announcements', { headers: auth });
      assert.strictEqual(f.calls.limits.api, 1);
      assert.strictEqual(f.calls.limits.sensitive, 0);
      await req(base, 'GET', '/api/guild/g1/audit-log', { headers: auth });
      assert.strictEqual(f.calls.limits.api, 2);
      await req(base, 'GET', '/api/guild/g1/analytics', { headers: auth });
      assert.strictEqual(f.calls.limits.api, 3);
      await req(base, 'POST', '/api/guild/g1/announcements', {
        headers: auth,
        body: { channel_id: f.CH, content: 'lim', send_at: future }
      });
      assert.strictEqual(f.calls.limits.sensitive, 1);
      await req(base, 'DELETE', '/api/guild/g1/announcements/1', { headers: auth });
      assert.strictEqual(f.calls.limits.sensitive, 2);
      assert.strictEqual(f.calls.limits.api, 3);
    });
  });

  await check('guild insights router: audit-log + analytics clamp params, return data and handle errors', async () => {
    const f = buildInsightsFixture();
    const auth = { 'x-auth': '1' };
    await withServer(f.app, async (base) => {
      let r = await req(base, 'GET', '/api/guild/g1/audit-log?limit=999', { headers: auth });
      assert.strictEqual(r.status, 200);
      assert.deepStrictEqual(r.json, { success: true, rows: [{ id: 7, action: 'settings.update' }] });
      assert.strictEqual(f.calls.audit[0][0], f.rawDb);
      assert.strictEqual(f.calls.audit[0][1], 'g1');
      assert.strictEqual(f.calls.audit[0][2], 200);

      await req(base, 'GET', '/api/guild/g1/audit-log?limit=abc', { headers: auth });
      assert.strictEqual(f.calls.audit[1][2], 50);

      r = await req(base, 'GET', '/api/guild/g1/analytics?days=999', { headers: auth });
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.json.success, true);
      assert.deepStrictEqual(r.json.summary, { currentMembers: 10 });
      assert.deepStrictEqual(r.json.topCommands, [{ command: 'help', uses: 3 }]);
      assert.deepStrictEqual(f.calls.analytics[0], ['g1', { days: 90 }]);

      await req(base, 'GET', '/api/guild/g1/analytics?days=-5', { headers: auth });
      assert.strictEqual(f.calls.analytics[1][1].days, 1);

      await req(base, 'GET', '/api/guild/g1/analytics?days=0', { headers: auth });
      assert.strictEqual(f.calls.analytics[2][1].days, 30);

      // Handler errors → 500 with generic error (no stack leak).
      const origAnalytics = f.analyticsService.getGuildAnalytics;
      f.analyticsService.getGuildAnalytics = () => { throw new Error('analytics down'); };
      r = await req(base, 'GET', '/api/guild/g1/analytics', { headers: auth });
      assert.strictEqual(r.status, 500);
      assert.strictEqual(r.json.success, false);
      assert.ok(!r.text.includes('analytics down'));
      f.analyticsService.getGuildAnalytics = origAnalytics;

      const origAudit = f.caseService.listDashboardActions;
      f.caseService.listDashboardActions = () => { throw new Error('audit down'); };
      r = await req(base, 'GET', '/api/guild/g1/audit-log', { headers: auth });
      assert.strictEqual(r.status, 500);
      assert.strictEqual(r.json.success, false);
      assert.ok(!r.text.includes('audit down'));
      f.caseService.listDashboardActions = origAudit;
    });
  });

  // ===================== API route inventory + security audit =====================
  await check('API route inventory: guild routes protected, public allowlist exact, docs in sync', async () => {
    const routes = collectRoutes();
    const s = summarize(routes);
    assert.strictEqual(s.unknown, 0, 'unknown API routes: ' + routes.filter(r => r.isApi && r.auth === 'none').map(r => r.method + ' ' + r.path).join(', '));
    assert.strictEqual(s.publicApi, 3);
    assert.strictEqual(s.apiRoutes, 118);

    assert.deepStrictEqual(
      routes.filter(r => r.auth === 'public').map(r => r.method + ' ' + r.path).sort(),
      ['GET /api/bot-info', 'GET /api/version', 'POST /api/webhooks/topgg']
    );

    const guildRoutes = routes.filter(r => r.guildScoped);
    assert.ok(guildRoutes.length >= 72, 'expected >= 72 guild routes, got ' + guildRoutes.length);
    const storeBuyerRoutes = new Set([
      'GET /api/guild/:guildId/store/items',
      'GET /api/guild/:guildId/store/inventory',
      'GET /api/guild/:guildId/store/transactions',
      'POST /api/guild/:guildId/store/buy/:itemId'
    ]);
    const unprotected = guildRoutes.filter((r) => {
      if (r.guards.includes('requireGuildPermission')) return false;
      if (storeBuyerRoutes.has(r.method + ' ' + r.path)) return !r.handlerCheck;
      return true;
    });
    assert.deepStrictEqual(unprotected.map(r => r.method + ' ' + r.path), []);

    const serverSrc = read('src/dashboard/server.js');
    for (const routeKey of storeBuyerRoutes) {
      const r = guildRoutes.find(x => x.method + ' ' + x.path === routeKey);
      assert.ok(r, 'missing store route ' + routeKey);
      const idx = serverSrc.indexOf("'" + r.path + "'");
      assert.ok(idx > 0, 'store route not found in server.js: ' + routeKey);
      assert.ok(serverSrc.slice(idx, idx + 1500).includes('_isStoreMember'), 'store route missing membership check: ' + routeKey);
    }

    // Extracted routers are mounted in server.js.
    assert.ok(serverSrc.includes("require('./routes/public')({ client })"));
    assert.ok(serverSrc.includes("require('./routes/topggWebhook')({ client })"));
    assert.ok(serverSrc.includes("require('./routes/guildInsights')({"));

    // Generated inventory matches the committed docs.
    const doc = read('docs/API_ROUTES.md');
    assert.strictEqual(doc, generateMarkdown(routes), 'docs/API_ROUTES.md is out of sync — run: node scripts/list-api-routes.js --write');
    assert.ok(doc.includes('/api/guild/:guildId/announcements'));
    assert.ok(doc.includes('/api/webhooks/topgg'));
    assert.ok(doc.includes('requireGuildPermission'));
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('FATAL', e);
  process.exit(1);
});
