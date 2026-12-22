/**
 * Sprint 2 tests: advanced tickets (intake form, canned responses, archive search,
 * category config, rating gate) + deeper economy (member market escrow, coin history)
 * + dashboard guild extras router.
 * Pure/stubbed — no native SQLite, Discord gateway or extra dependencies required.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const express = require('express');
const Module = require('module');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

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
    if (typeof body === 'string') opts.body = body;
    else {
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

// ============================================================
// Dashboard guild extras router fixture
// ============================================================
const CH = '123456789012345678';
const ROLE = '223456789012345678';
const CAT = '323456789012345678';
const USER = '423456789012345678';

function buildExtrasFixture() {
  const calls = {
    search: [], cannedGet: [], cannedAdd: [], cannedRemove: [], panelCats: [], settings: [],
    userTx: [], marketList: [], cancel: [], logs: [], txPrepare: [], limits: { api: 0, sensitive: 0 }
  };
  const panels = {
    panel_1: {
      panel_id: 'panel_1', guild_id: 'g1', title: 'Support',
      categories_json: JSON.stringify({ cat_1: { label: 'General', description: 'Desc', emoji: '🎫', enabled: true } })
    },
    panel_other: {
      panel_id: 'panel_other', guild_id: 'g2', title: 'Other',
      categories_json: JSON.stringify({ cat_2: { label: 'Help', enabled: true } })
    }
  };
  const listings = {
    5: { id: 5, guild_id: 'g1', seller_id: 'seller1', inventory_id: 11, item_id: 2, item_name: 'VIP', price: 500, status: 'active' },
    6: { id: 6, guild_id: 'g1', seller_id: 'seller1', inventory_id: 12, item_id: 2, item_name: 'Gone', price: 100, status: 'sold' }
  };
  const canned = [{ id: 3, guild_id: 'g1', title: 'Rule', content: 'Please read the rules.' }];
  const database = {
    searchTicketArchives(gid, q, limit) {
      calls.search.push([gid, q, limit]);
      return [
        { id: 1, guild_id: gid, channel_id: CH, channel_name: 'ticket-1', user_id: USER, category: 'General', reason: 'help', transcript_html: '<html>secret</html>' },
        { id: 2, guild_id: gid, channel_id: CH, channel_name: 'ticket-2', user_id: USER, category: 'Billing', reason: '', transcript_html: null }
      ];
    },
    getCannedResponses(gid, limit) { calls.cannedGet.push([gid, limit]); return canned.slice(); },
    addCannedResponse(gid, title, content, createdBy) {
      calls.cannedAdd.push([gid, title, content, createdBy]);
      if (title === 'FAIL') return null;
      return { id: 9, guild_id: gid, title, content, created_by: createdBy };
    },
    removeCannedResponse(gid, key) {
      calls.cannedRemove.push([gid, key]);
      return key === '3';
    },
    getTicketPanel(pid) { return panels[pid] || null; },
    updateTicketPanelCategories(pid, json) {
      calls.panelCats.push([pid, json]);
      if (!panels[pid]) return false;
      panels[pid].categories_json = json;
      return true;
    },
    setGuildSetting(gid, key, value) { calls.settings.push([gid, key, value]); return true; },
    getUserCoinTransactions(uid, gid, limit) {
      calls.userTx.push([uid, gid, limit]);
      return [{ id: 1, user_id: uid, guild_id: gid, source: 'daily', amount: 50, balance_after: 150, created_at: 1700000000, note: 'daily' }];
    },
    getMarketListings(gid, opts) { calls.marketList.push([gid, opts]); return [{ id: 5, guild_id: gid, seller_id: 'seller1', item_name: 'VIP', price: 500, status: opts.status }]; },
    getMarketListing(gid, id) { return listings[id] || null; },
    cancelMarketListing(gid, sellerId, id) {
      calls.cancel.push([gid, sellerId, id]);
      if (id === 6) throw new Error('NOT_ACTIVE');
      return Object.assign({}, listings[id], { status: 'cancelled' });
    }
  };
  const rawDb = {
    prepare(sql) {
      calls.txPrepare.push(sql);
      return { all: (gid, limit) => [{ id: 9, guild_id: gid, user_id: 'u9', source: 'daily', amount: 50, balance_after: 50, created_at: 1700000000 }] };
    }
  };
  const requireGuildPermission = (rq, res, next) => {
    if (rq.headers['x-auth'] !== '1') return res.status(401).json({ success: false, error: 'Unauthorized' });
    rq.session = { user: { id: 'admin1', username: 'admin' } };
    next();
  };
  const apiLimiter = (rq, res, next) => { calls.limits.api++; next(); };
  const sensitiveActionLimiter = (rq, res, next) => { calls.limits.sensitive++; next(); };
  const logAction = (...args) => { calls.logs.push(args); };
  const app = express();
  app.use(require('../src/dashboard/routes/guildExtras')({
    database, rawDb, requireGuildPermission, apiLimiter, sensitiveActionLimiter, logAction
  }));
  return { app, calls, panels, database, rawDb };
}

// ============================================================
// Board 1: dashboard guild extras router
// ============================================================
(async () => {
  await check('guild extras router: all 8 routes reject unauthenticated requests with 401', async () => {
    const f = buildExtrasFixture();
    await withServer(f.app, async (base) => {
      const cases = [
        ['GET', '/api/guild/g1/tickets/archives/search'],
        ['GET', '/api/guild/g1/tickets/canned'],
        ['POST', '/api/guild/g1/tickets/canned'],
        ['DELETE', '/api/guild/g1/tickets/canned/3'],
        ['PUT', '/api/guild/g1/tickets/panels/panel_1/categories/cat_1'],
        ['GET', '/api/guild/g1/economy/transactions'],
        ['GET', '/api/guild/g1/economy/market'],
        ['DELETE', '/api/guild/g1/economy/market/5']
      ];
      for (const [method, url] of cases) {
        const r = await req(base, method, url, { body: method === 'GET' || method === 'DELETE' ? undefined : {} });
        assert.strictEqual(r.status, 401, method + ' ' + url);
        assert.strictEqual(r.json.success, false);
      }
    });
    assert.strictEqual(f.calls.search.length, 0);
    assert.strictEqual(f.calls.cannedAdd.length, 0);
    assert.strictEqual(f.calls.marketList.length, 0);
    assert.strictEqual(f.calls.txPrepare.length, 0);
    assert.strictEqual(f.calls.limits.api, 0);
    assert.strictEqual(f.calls.limits.sensitive, 0);
  });

  await check('guild extras router: archive search clamps params and hides raw transcript html', async () => {
    const f = buildExtrasFixture();
    const auth = { 'x-auth': '1' };
    await withServer(f.app, async (base) => {
      let r = await req(base, 'GET', `/api/guild/g1/tickets/archives/search?q=${encodeURIComponent('  help  ')}&limit=999`, { headers: auth });
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.json.success, true);
      assert.strictEqual(r.json.query, 'help');
      assert.strictEqual(r.json.rows.length, 2);
      assert.strictEqual(r.json.rows[0].has_transcript, true);
      assert.strictEqual(r.json.rows[1].has_transcript, false);
      assert.ok(!('transcript_html' in r.json.rows[0]));
      assert.ok(!r.text.includes('secret'));
      assert.deepStrictEqual(f.calls.search[0], ['g1', 'help', 50]);
      assert.strictEqual(f.calls.limits.api, 1);

      r = await req(base, 'GET', '/api/guild/g1/tickets/archives/search?limit=-3', { headers: auth });
      assert.strictEqual(r.status, 200);
      assert.deepStrictEqual(f.calls.search[1], ['g1', '', 1]);

      const orig = f.database.searchTicketArchives;
      f.database.searchTicketArchives = () => { throw new Error('search down'); };
      r = await req(base, 'GET', '/api/guild/g1/tickets/archives/search?q=x', { headers: auth });
      assert.strictEqual(r.status, 500);
      assert.ok(!r.text.includes('search down'));
      f.database.searchTicketArchives = orig;
    });
  });

  await check('guild extras router: canned responses list/add/remove with validation, logs and limiters', async () => {
    const f = buildExtrasFixture();
    const auth = { 'x-auth': '1' };
    await withServer(f.app, async (base) => {
      let r = await req(base, 'GET', '/api/guild/g1/tickets/canned', { headers: auth });
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.json.rows.length, 1);
      assert.deepStrictEqual(f.calls.cannedGet[0], ['g1', 100]);

      r = await req(base, 'POST', '/api/guild/g1/tickets/canned', { headers: auth, body: { title: '  ', content: 'x' } });
      assert.strictEqual(r.status, 400);
      r = await req(base, 'POST', '/api/guild/g1/tickets/canned', { headers: auth, body: { title: 'T', content: '   ' } });
      assert.strictEqual(r.status, 400);
      assert.strictEqual(f.calls.cannedAdd.length, 0);
      assert.strictEqual(f.calls.logs.length, 0);

      const longTitle = 'T'.repeat(120);
      const longContent = 'C'.repeat(2000);
      r = await req(base, 'POST', '/api/guild/g1/tickets/canned', { headers: auth, body: { title: longTitle, content: longContent } });
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.json.canned.id, 9);
      assert.strictEqual(f.calls.cannedAdd[0][1].length, 80);
      assert.strictEqual(f.calls.cannedAdd[0][2].length, 1800);
      assert.strictEqual(f.calls.cannedAdd[0][3], 'admin1');
      assert.strictEqual(f.calls.logs[0][2], 'ticket.canned_add');
      assert.strictEqual(f.calls.logs[0][3], '9');

      r = await req(base, 'POST', '/api/guild/g1/tickets/canned', { headers: auth, body: { title: 'FAIL', content: 'x' } });
      assert.strictEqual(r.status, 400);

      r = await req(base, 'DELETE', '/api/guild/g1/tickets/canned/abc', { headers: auth });
      assert.strictEqual(r.status, 400);
      r = await req(base, 'DELETE', '/api/guild/g1/tickets/canned/0', { headers: auth });
      assert.strictEqual(r.status, 400);
      r = await req(base, 'DELETE', '/api/guild/g1/tickets/canned/4', { headers: auth });
      assert.strictEqual(r.status, 404);
      r = await req(base, 'DELETE', '/api/guild/g1/tickets/canned/3', { headers: auth });
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.json.success, true);
      assert.strictEqual(f.calls.logs[f.calls.logs.length - 1][2], 'ticket.canned_remove');

      const apiBefore = f.calls.limits.api;
      const sensBefore = f.calls.limits.sensitive;
      await req(base, 'GET', '/api/guild/g1/tickets/canned', { headers: auth });
      assert.strictEqual(f.calls.limits.api, apiBefore + 1);
      await req(base, 'POST', '/api/guild/g1/tickets/canned', { headers: auth, body: { title: 'A', content: 'B' } });
      assert.strictEqual(f.calls.limits.sensitive, sensBefore + 1);
      await req(base, 'DELETE', '/api/guild/g1/tickets/canned/3', { headers: auth });
      assert.strictEqual(f.calls.limits.sensitive, sensBefore + 2);
    });
  });

  await check('guild extras router: category config validates section/panel/ids and syncs guild settings', async () => {
    const f = buildExtrasFixture();
    const auth = { 'x-auth': '1' };
    await withServer(f.app, async (base) => {
      let r = await req(base, 'PUT', '/api/guild/g1/tickets/panels/panel_1/categories/cat_9', { headers: auth, body: {} });
      assert.strictEqual(r.status, 400);
      r = await req(base, 'PUT', '/api/guild/g1/tickets/panels/missing/categories/cat_1', { headers: auth, body: {} });
      assert.strictEqual(r.status, 404);
      r = await req(base, 'PUT', '/api/guild/g1/tickets/panels/panel_other/categories/cat_2', { headers: auth, body: {} });
      assert.strictEqual(r.status, 404);
      r = await req(base, 'PUT', '/api/guild/g1/tickets/panels/panel_1/categories/cat_1', { headers: auth, body: { role: 'not-a-role' } });
      assert.strictEqual(r.status, 400);
      r = await req(base, 'PUT', '/api/guild/g1/tickets/panels/panel_1/categories/cat_1', { headers: auth, body: { category: 'bad' } });
      assert.strictEqual(r.status, 400);
      assert.strictEqual(f.calls.panelCats.length, 0);

      r = await req(base, 'PUT', '/api/guild/g1/tickets/panels/panel_1/categories/cat_1', {
        headers: auth,
        body: { role: ROLE, category: CAT, label: 'Billing', description: 'Payments', emoji: '💳', enabled: '0' }
      });
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.json.success, true);
      assert.strictEqual(r.json.section, 'cat_1');
      assert.strictEqual(r.json.config.role, ROLE);
      assert.strictEqual(r.json.config.category, CAT);
      assert.strictEqual(r.json.config.label, 'Billing');
      assert.strictEqual(r.json.config.description, 'Payments');
      assert.strictEqual(r.json.config.enabled, false);
      const saved = JSON.parse(f.panels.panel_1.categories_json);
      assert.strictEqual(saved.cat_1.label, 'Billing');
      assert.strictEqual(saved.cat_1.enabled, false);
      const sync = f.calls.settings[0];
      assert.strictEqual(sync[0], 'g1');
      assert.strictEqual(sync[1], 'ticket_panel_categories');
      const arr = JSON.parse(sync[2]);
      assert.deepStrictEqual(arr, [{ label: 'Billing', desc: 'Payments', emoji: '💳', enabled: 0, role: ROLE, category: CAT }]);
      const lastLog = f.calls.logs[f.calls.logs.length - 1];
      assert.strictEqual(lastLog[2], 'ticket.category_config');
      assert.strictEqual(lastLog[3], 'panel_1:cat_1');

      // Clearing role/category with empty strings + enabled as string "false"
      r = await req(base, 'PUT', '/api/guild/g1/tickets/panels/panel_1/categories/cat_1', {
        headers: auth, body: { role: '', category: '', enabled: 'false' }
      });
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.json.config.role, null);
      assert.strictEqual(r.json.config.category, null);
      assert.strictEqual(r.json.config.enabled, false);

      // Second section appended, keeping sorted order
      r = await req(base, 'PUT', '/api/guild/g1/tickets/panels/panel_1/categories/cat_3', {
        headers: auth, body: { label: 'Apps', enabled: true }
      });
      assert.strictEqual(r.status, 200);
      const arr2 = JSON.parse(f.calls.settings[f.calls.settings.length - 1][2]);
      assert.deepStrictEqual(arr2.map(x => x.label), ['Billing', 'Apps']);
      assert.strictEqual(arr2.find(x => x.label === 'Apps').enabled, 1);
    });
  });

  await check('guild extras router: economy transactions history (user + guild-wide) with clamps', async () => {
    const f = buildExtrasFixture();
    const auth = { 'x-auth': '1' };
    await withServer(f.app, async (base) => {
      const apiStart = f.calls.limits.api;
      let r = await req(base, 'GET', '/api/guild/g1/economy/transactions?user_id=bad', { headers: auth });
      assert.strictEqual(r.status, 400);
      r = await req(base, 'GET', `/api/guild/g1/economy/transactions?user_id=${USER}&limit=999`, { headers: auth });
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.json.rows.length, 1);
      assert.deepStrictEqual(f.calls.userTx[0], [USER, 'g1', 100]);

      r = await req(base, 'GET', '/api/guild/g1/economy/transactions?limit=0', { headers: auth });
      assert.strictEqual(r.status, 200);
      assert.strictEqual(f.calls.txPrepare.length, 1);
      assert.ok(/FROM coin_transactions WHERE guild_id = \?/i.test(f.calls.txPrepare[0]));
      assert.strictEqual(r.json.rows[0].guild_id, 'g1');
      assert.strictEqual(f.calls.limits.api, apiStart + 3);
    });
  });

  await check('guild extras router: market list status filter and admin cancel validations', async () => {
    const f = buildExtrasFixture();
    const auth = { 'x-auth': '1' };
    await withServer(f.app, async (base) => {
      const sensStart = f.calls.limits.sensitive;
      let r = await req(base, 'GET', '/api/guild/g1/economy/market?status=sold&limit=999', { headers: auth });
      assert.strictEqual(r.status, 200);
      assert.strictEqual(f.calls.marketList[0][0], 'g1');
      assert.deepStrictEqual(f.calls.marketList[0][1], { status: 'sold', limit: 100 });
      r = await req(base, 'GET', '/api/guild/g1/economy/market?status=evil', { headers: auth });
      assert.strictEqual(f.calls.marketList[1][1].status, 'active');

      r = await req(base, 'DELETE', '/api/guild/g1/economy/market/abc', { headers: auth });
      assert.strictEqual(r.status, 400);
      r = await req(base, 'DELETE', '/api/guild/g1/economy/market/999', { headers: auth });
      assert.strictEqual(r.status, 404);
      r = await req(base, 'DELETE', '/api/guild/g1/economy/market/6', { headers: auth });
      assert.strictEqual(r.status, 400);
      r = await req(base, 'DELETE', '/api/guild/g1/economy/market/5', { headers: auth });
      assert.strictEqual(r.status, 200);
      assert.strictEqual(r.json.listing.status, 'cancelled');
      assert.deepStrictEqual(f.calls.cancel[1], ['g1', 'seller1', 5]);
      const lastLog = f.calls.logs[f.calls.logs.length - 1];
      assert.strictEqual(lastLog[2], 'market.admin_cancel');
      assert.strictEqual(lastLog[3], '5');
      assert.strictEqual(lastLog[4], 'seller=seller1');
      assert.strictEqual(f.calls.limits.sensitive, sensStart + 4);
    });
  });

  // ============================================================
  // Board 2: slash command structure + behavior (stubbed DB)
  // ============================================================
  const svc = {
    listings: [{ id: 5, guild_id: 'g1', seller_id: 'seller1', item_name: 'VIP', item_id: 2, quantity: 1, price: 500 }],
    created: null, createError: null,
    cancelled: null, cancelError: null,
    bought: null, buyError: null,
    txs: [],
    canned: [{ id: 3, guild_id: 'g1', title: 'Rule', content: 'Please read the rules.' }],
    panels: {
      panel_1: { panel_id: 'panel_1', guild_id: 'g1', title: 'Support', categories_json: JSON.stringify({ cat_1: { label: 'General', description: '', emoji: '', role: null, category: null, enabled: true } }) }
    },
    archives: [],
    settings: [],
    archiveCalls: [],
    dmSends: []
  };
  const fakeDatabase = {
    db: {
      prepare(sql) {
        return {
          run: (...args) => {
            if (/nebula_guild_features/i.test(sql)) svc.featureWrite = args;
            return { changes: 1 };
          },
          get: () => null,
          all: () => []
        };
      }
    },
    getGuildSettings: () => ({ bot_language: 'EN', bot_language_manual: 1, tickets_enabled: 1, ticket_rating_enabled: 1 }),
    setGuildSetting: (gid, key, value) => { svc.settings.push([gid, key, value]); return true; },
    getMarketListings: (gid, opts) => svc.listings,
    createMarketListing: (gid, uid, invId, price) => {
      if (svc.createError) throw new Error(svc.createError);
      return svc.created || { id: 7, guild_id: gid, seller_id: uid, inventory_id: invId, item_id: 2, item_name: 'VIP', price };
    },
    cancelMarketListing: (gid, uid, id) => {
      if (svc.cancelError) throw new Error(svc.cancelError);
      return svc.cancelled || { id, seller_id: uid, item_id: 2, item_name: 'VIP' };
    },
    buyMarketListing: (gid, uid, id) => {
      if (svc.buyError) throw new Error(svc.buyError);
      return svc.bought || { listing: { id, seller_id: 'seller1' }, itemName: 'VIP', price: 500, buyerBalance: 1500 };
    },
    getUserCoinTransactions: (uid, gid, limit) => { svc.archiveCalls.push(['tx', uid, gid, limit]); return svc.txs; },
    getCannedResponses: () => svc.canned,
    getCannedResponse: (gid, key) => svc.canned.find(r => String(r.id) === String(key) || r.title === key) || null,
    addCannedResponse: (gid, title, content, by) => {
      if (title === 'FAIL') return null;
      return { id: 4, guild_id: gid, title, content, created_by: by };
    },
    removeCannedResponse: (gid, key) => String(key) === '3',
    getTicketPanel: (pid) => svc.panels[pid] || null,
    updateTicketPanelCategories: (pid, json) => { if (!svc.panels[pid]) return false; svc.panels[pid].categories_json = json; return true; },
    getGuildTicketPanels: () => Object.values(svc.panels),
    searchTicketArchives: (gid, q, limit) => { svc.archiveCalls.push([gid, q, limit]); return svc.archives; },
    getTicketArchive: () => null,
    getTranscript: () => null,
    getTranscriptById: () => null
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

  const ticketCmd = require('../src/commands/tickets/ticket');
  const ticketFormCmd = require('../src/commands/tickets/ticket-form');
  const ticketSetupSrc = read('src/commands/tickets/ticket-setup.js');
  const shopCmd = require('../src/commands/economy/shop');
  const accountCmd = require('../src/commands/economy/account');
  const interactionSrc = read('src/events/interaction/interactionCreate.js');
  const dbSrc = read('src/database/index.js');
  const tursoSrc = read('src/database/tursoSync.js');

  function fakeInteraction({ sub, strings = {}, integers = {}, channel = null, client = null } = {}) {
    const out = { replies: [], edits: [], deferred: [] };
    const interaction = {
      out,
      guild: { id: 'g1', name: 'Guild 1', channels: { cache: new Map(), fetch: async () => channel } },
      guildId: 'g1',
      user: { id: 'u1', username: 'u1', tag: 'u1#0001' },
      member: { permissions: { has: () => true } },
      client: client || { users: { fetch: async () => null }, guilds: { cache: new Map() } },
      options: {
        getSubcommand: () => sub,
        getString: (n) => (n in strings ? strings[n] : null),
        getInteger: (n) => (n in integers ? integers[n] : null),
        getBoolean: () => null,
        getUser: () => null,
        getChannel: () => null,
        getRole: () => null,
        getFocused: () => ({ name: 'item_id', value: '' })
      },
      reply: async (p) => { out.replies.push(p); return p; },
      deferReply: async (p) => { out.deferred.push(p); return p; },
      editReply: async (p) => { out.edits.push(p); return p; }
    };
    return interaction;
  }

  await check('/ticket builder: adds 5 Sprint 2 subcommands (≤25 total), archive search + autocomplete options', async () => {
    const json = ticketCmd.data.toJSON();
    const names = json.options.map(o => o.name);
    assert.ok(names.length <= 25, 'subcommand count ' + names.length);
    for (const n of ['canned-add', 'canned-remove', 'canned-list', 'canned-send', 'category-config']) {
      assert.ok(names.includes(n), 'missing subcommand ' + n);
    }
    const archive = json.options.find(o => o.name === 'archive');
    assert.ok(archive.options.some(o => o.name === 'search'));
    const remove = json.options.find(o => o.name === 'canned-remove');
    assert.strictEqual(remove.options.find(o => o.name === 'canned').autocomplete, true);
    const send = json.options.find(o => o.name === 'canned-send');
    assert.strictEqual(send.options.find(o => o.name === 'canned').autocomplete, true);
    const cfg = json.options.find(o => o.name === 'category-config');
    assert.strictEqual(cfg.options.find(o => o.name === 'panel').autocomplete, true);
    const section = cfg.options.find(o => o.name === 'section');
    assert.deepStrictEqual(section.choices.map(c => c.value), ['cat_1', 'cat_2', 'cat_3', 'cat_4']);
    for (const n of ['role', 'category', 'label', 'emoji', 'enabled']) {
      assert.ok(cfg.options.some(o => o.name === n), 'missing category-config option ' + n);
    }
    assert.strictEqual(typeof ticketCmd.autocomplete, 'function');
  });

  await check('/ticket-form builder: 5 intake questions + clear boolean, saves JSON in nebula_guild_features', async () => {
    const json = ticketFormCmd.data.toJSON();
    assert.deepStrictEqual(json.options.map(o => o.name), ['question1', 'question2', 'question3', 'question4', 'question5', 'clear']);
    let i = fakeInteraction();
    let reply = await ticketFormCmd.execute(Object.assign(i, {
      guild: { id: 'g1' },
      options: { getBoolean: () => true, getString: () => null }
    }));
    assert.ok(reply.content.includes('cleared'));
    assert.strictEqual(svc.featureWrite[0], 'g1');
    assert.strictEqual(svc.featureWrite[1], 'ticket_form');
    assert.strictEqual(svc.featureWrite[2], JSON.stringify({ questions: [] }));

    const values = { question1: 'Order ID?', question2: '  ', question3: 'Issue?', question4: '', question5: 'Extra?' };
    i = fakeInteraction();
    reply = await ticketFormCmd.execute(Object.assign(i, {
      guild: { id: 'g1' },
      options: { getBoolean: () => false, getString: (n) => values[n] || null }
    }));
    assert.ok(reply.content.includes('Order ID?'));
    assert.deepStrictEqual(JSON.parse(svc.featureWrite[2]).questions, ['Order ID?', 'Issue?', 'Extra?']);
  });

  await check('/shop builder + market sell/cancel/buy/market behavior with error mapping', async () => {
    const json = shopCmd.data.toJSON();
    const names = json.options.map(o => o.name);
    for (const n of ['market', 'sell', 'cancel', 'buy']) assert.ok(names.includes(n), 'missing /shop ' + n);
    const sell = json.options.find(o => o.name === 'sell');
    assert.strictEqual(sell.options.find(o => o.name === 'item_id').autocomplete, true);
    assert.strictEqual(typeof shopCmd.autocomplete, 'function');

    // market embed
    let i = fakeInteraction({ sub: 'market' });
    await shopCmd.execute(i);
    assert.strictEqual(i.out.replies.length, 1);
    assert.strictEqual(i.out.replies[0].flags, 64);
    assert.strictEqual(i.out.replies[0].embeds.length, 1);
    const marketJson = i.out.replies[0].embeds[0].toJSON();
    assert.ok(marketJson.description.includes('#5') && marketJson.description.includes('VIP'));
    assert.ok(marketJson.description.includes(Number(500).toLocaleString()));

    // sell success
    i = fakeInteraction({ sub: 'sell', strings: { item_id: '11' }, integers: { price: 500 } });
    await shopCmd.execute(i);
    assert.ok(i.out.replies[0].content.includes('#7') && i.out.replies[0].content.includes('VIP') && i.out.replies[0].content.includes(Number(500).toLocaleString()));
    assert.strictEqual(i.out.replies[0].flags, 64);

    // sell errors mapped to localized messages (EN)
    for (const [code, needle] of [
      ['INVALID_PRICE', 'Invalid price'],
      ['ITEM_NOT_FOUND', 'Inventory item not found'],
      ['ALREADY_LISTED', 'already listed'],
      ['NOT_OWNER', 'do not own']
    ]) {
      svc.createError = code;
      i = fakeInteraction({ sub: 'sell', strings: { item_id: '11' }, integers: { price: 1 } });
      await shopCmd.execute(i);
      assert.ok(i.out.replies[0].content.toLowerCase().includes(needle.toLowerCase()), code + ' -> ' + i.out.replies[0].content);
    }
    svc.createError = null;

    // cancel success + error
    i = fakeInteraction({ sub: 'cancel', integers: { listing_id: 7 } });
    await shopCmd.execute(i);
    assert.ok(i.out.replies[0].content.includes('#7'));
    svc.cancelError = 'NOT_ACTIVE';
    i = fakeInteraction({ sub: 'cancel', integers: { listing_id: 7 } });
    await shopCmd.execute(i);
    assert.ok(i.out.replies[0].content.includes('no longer active'));
    svc.cancelError = null;

    // buy success + seller DM + errors
    const dm = [];
    const client = { users: { fetch: async () => ({ send: async (p) => { dm.push(p); } }) }, guilds: { cache: new Map() } };
    i = fakeInteraction({ sub: 'buy', integers: { listing_id: 5 }, client });
    await shopCmd.execute(i);
    assert.ok(i.out.replies[0].content.includes('#5') && i.out.replies[0].content.includes(Number(1500).toLocaleString()));
    assert.strictEqual(dm.length, 1);
    assert.ok(dm[0].content.includes('VIP'));
    for (const [code, needle] of [
      ['OWN_LISTING', 'your own listing'],
      ['INSUFFICIENT_FUNDS', 'Insufficient Orbit'],
      ['LISTING_NOT_FOUND', 'not found']
    ]) {
      svc.buyError = code;
      i = fakeInteraction({ sub: 'buy', integers: { listing_id: 5 } });
      await shopCmd.execute(i);
      assert.ok(i.out.replies[0].content.toLowerCase().includes(needle.toLowerCase()), code + ' -> ' + i.out.replies[0].content);
    }
    svc.buyError = null;

    // autocomplete filters by query
    const respond = [];
    const acI = {
      guildId: 'g1',
      user: { id: 'u1' },
      options: { getFocused: () => ({ name: 'item_id', value: 'zzz' }) },
      respond: async (c) => { respond.push(c); }
    };
    await shopCmd.autocomplete(acI);
    assert.deepStrictEqual(respond[0], []);
  });

  await check('/account history builder + embed from coin transactions, transfer blocked when item is listed', async () => {
    const json = accountCmd.data.toJSON();
    const names = json.options.map(o => o.name);
    assert.ok(names.includes('history'));
    const hist = json.options.find(o => o.name === 'history');
    const limitOpt = hist.options.find(o => o.name === 'limit');
    assert.strictEqual(limitOpt.min_value, 1);
    assert.strictEqual(limitOpt.max_value, 50);

    svc.txs = [
      { id: 2, user_id: 'u1', guild_id: 'g1', source: 'daily', amount: 50, balance_after: 150, created_at: 1700000000, note: 'daily reward' },
      { id: 1, user_id: 'u1', guild_id: 'g1', source: 'market_buy', amount: -500, balance_after: 100, created_at: 1699990000, note: null }
    ];
    svc.archiveCalls.length = 0;
    let i = fakeInteraction({ sub: 'history', integers: { limit: 10 } });
    await accountCmd.execute(i);
    assert.deepStrictEqual(svc.archiveCalls[0], ['tx', 'u1', 'g1', 10]);
    assert.strictEqual(i.out.replies[0].flags, 64);
    const emb = i.out.replies[0].embeds[0].toJSON();
    assert.strictEqual(emb.title, 'Orbit transaction history');
    assert.ok(emb.description.includes('+' + Number(50).toLocaleString()));
    assert.ok(emb.description.includes('-' + Number(500).toLocaleString()));
    assert.ok(emb.description.includes(Number(150).toLocaleString()));
    assert.strictEqual(emb.footer.text, 'Last 2 transaction(s)');

    svc.txs = [];
    i = fakeInteraction({ sub: 'history' });
    await accountCmd.execute(i);
    const emptyEmb = i.out.replies[0].embeds[0].toJSON();
    assert.strictEqual(emptyEmb.description, 'No Orbit transactions yet.');

    // transfer of a listed item is blocked before any update
    const listedRow = { id: 12, user_id: 'u1', guild_id: 'g1', item_id: 2, is_listed: 1 };
    let updateRan = false;
    const prevDb = fakeDatabase.db;
    fakeDatabase.db = {
      prepare(sql) {
        return {
          get: () => listedRow,
          run: () => { updateRan = true; return { changes: 1 }; },
          all: () => []
        };
      }
    };
    try {
      i = fakeInteraction({ sub: 'transfer', strings: { item_id: '12' } });
      i.options.getUser = () => ({ id: 'u2', toString: () => '<@u2>' });
      await accountCmd.execute(i);
      assert.ok(i.out.replies[0].content.includes('listed on the market'));
      assert.strictEqual(updateRan, false);
    } finally {
      fakeDatabase.db = prevDb;
    }
  });

  await check('/ticket canned responses: add/remove/list/send behavior + validation', async () => {
    let i = fakeInteraction();
    i.options = { getString: (n) => (n === 'title' ? 'Welcome' : 'Hello there') };
    await ticketCmd.handleCannedAdd(i, 'EN');
    assert.ok(i.out.replies[0].content.includes('#4') && i.out.replies[0].content.includes('Welcome'));
    assert.strictEqual(i.out.replies[0].flags, 64);

    i = fakeInteraction();
    i.options = { getString: (n) => (n === 'title' ? 'FAIL' : 'x') };
    await ticketCmd.handleCannedAdd(i, 'EN');
    assert.ok(i.out.replies[0].content.includes('Could not save'));

    i = fakeInteraction();
    i.options = { getString: () => '3' };
    await ticketCmd.handleCannedRemove(i, 'EN');
    assert.ok(i.out.replies[0].content.includes('removed'));
    i = fakeInteraction();
    i.options = { getString: () => '999' };
    await ticketCmd.handleCannedRemove(i, 'EN');
    assert.ok(i.out.replies[0].content.includes('not found'));

    i = fakeInteraction();
    await ticketCmd.handleCannedList(i, 'EN');
    const listEmb = i.out.edits[0].embeds[0].toJSON();
    assert.strictEqual(listEmb.title, 'Canned responses');
    assert.ok(listEmb.description.includes('Rule') && listEmb.description.includes('Please read the rules.'));

    // send to explicit target channel
    const sent = [];
    const target = { id: 'ch9', isTextBased: () => true, send: async (p) => { sent.push(p); } };
    i = fakeInteraction();
    i.options = { getString: () => '3', getChannel: () => ({ id: 'ch9' }) };
    i.guild.channels = { cache: new Map([['ch9', target]]), fetch: async () => target };
    await ticketCmd.handleCannedSend(i, 'EN');
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(sent[0].content, 'Please read the rules.');
    assert.ok(i.out.replies[0].content.includes('ch9'));

    // invalid channel target
    i = fakeInteraction();
    i.options = { getString: () => '3', getChannel: () => ({ id: 'voice' }) };
    i.guild.channels = { cache: new Map([['voice', { id: 'voice', isTextBased: () => false }]]), fetch: async () => null };
    await ticketCmd.handleCannedSend(i, 'EN');
    assert.ok(i.out.replies[0].content.includes('cannot receive messages'));

    // missing canned
    i = fakeInteraction();
    i.options = { getString: () => '777', getChannel: () => null };
    await ticketCmd.handleCannedSend(i, 'EN');
    assert.ok(i.out.replies[0].content.includes('not found'));
  });

  await check('/ticket category-config updates panel categories_json and syncs guild_settings', async () => {
    svc.panels.panel_1.categories_json = JSON.stringify({ cat_1: { label: 'General', description: '', emoji: '', role: null, category: null, enabled: true } });
    svc.settings.length = 0;
    let i = fakeInteraction();
    i.options = {
      getString: (n) => ({ panel: 'missing', section: 'cat_1' }[n] ?? null),
      getRole: () => null, getChannel: () => null, getBoolean: () => null
    };
    await ticketCmd.handleCategoryConfig(i, 'EN', {});
    assert.ok(i.out.replies[0].content.includes('Ticket panel not found'));

    // no changes
    i = fakeInteraction();
    i.options = {
      getString: (n) => ({ panel: 'panel_1', section: 'cat_1' }[n] ?? null),
      getRole: () => null, getChannel: () => null, getBoolean: () => null
    };
    await ticketCmd.handleCategoryConfig(i, 'EN', {});
    assert.ok(i.out.replies[0].content.includes('at least one option'));

    // invalid category channel (not type 4)
    i = fakeInteraction();
    i.options = {
      getString: (n) => ({ panel: 'panel_1', section: 'cat_1' }[n] ?? null),
      getRole: () => null, getChannel: () => ({ id: 'textch', type: 0 }), getBoolean: () => null
    };
    await ticketCmd.handleCategoryConfig(i, 'EN', {});
    assert.ok(i.out.replies[0].content.includes('Discord category'));

    // valid update
    i = fakeInteraction();
    i.options = {
      getString: (n) => ({ panel: 'panel_1', section: 'cat_2', label: 'Billing', emoji: '💳' }[n] ?? null),
      getRole: () => ({ id: 'role9' }),
      getChannel: () => ({ id: 'cat9', type: 4 }),
      getBoolean: (n) => (n === 'enabled' ? false : null)
    };
    await ticketCmd.handleCategoryConfig(i, 'EN', {});
    assert.strictEqual(i.out.replies[0].flags, 64);
    const emb = i.out.replies[0].embeds[0].toJSON();
    assert.strictEqual(emb.title, 'Section updated');
    const cats = JSON.parse(svc.panels.panel_1.categories_json);
    assert.strictEqual(cats.cat_2.label, 'Billing');
    assert.strictEqual(cats.cat_2.role, 'role9');
    assert.strictEqual(cats.cat_2.category, 'cat9');
    assert.strictEqual(cats.cat_2.enabled, false);
    assert.strictEqual(cats.cat_1.label, 'General');
    assert.strictEqual(svc.settings.length, 1);
    assert.strictEqual(svc.settings[0][1], 'ticket_panel_categories');
    const arr = JSON.parse(svc.settings[0][2]);
    assert.strictEqual(arr.find(x => x.label === 'Billing').role, 'role9');
    assert.strictEqual(arr.find(x => x.label === 'Billing').category, 'cat9');
    assert.strictEqual(arr.find(x => x.label === 'Billing').enabled, 0);
    assert.strictEqual(arr.find(x => x.label === 'General').enabled, 1);
  });

  await check('/ticket archive search: empty result message and result embed', async () => {
    svc.archives = [];
    svc.archiveCalls.length = 0;
    let i = fakeInteraction({ sub: 'archive' });
    i.options = { getString: (n) => (n === 'search' ? 'invoice' : null), getInteger: () => 5 };
    await ticketCmd.handleArchive(i, 'EN');
    assert.deepStrictEqual(svc.archiveCalls[0], ['g1', 'invoice', 5]);
    assert.ok(i.out.edits[0].content.includes('invoice'));
    assert.ok(i.out.edits[0].content.includes('No archived tickets match'));

    svc.archives = [{ id: 11, channel_id: CH, channel_name: 'billing-1', user_id: USER, category: 'Billing', reason: 'refund', closed_by: 'u2', closed_at: 1700000000 }];
    i = fakeInteraction({ sub: 'archive' });
    i.options = { getString: (n) => (n === 'search' ? 'refund' : null), getInteger: () => 10 };
    await ticketCmd.handleArchive(i, 'EN');
    const emb = i.out.edits[0].embeds[0].toJSON();
    assert.strictEqual(emb.title, 'Archive search: refund');
    assert.ok(emb.description.includes('#11') && emb.description.includes('billing-1') && emb.description.includes('refund'));
    assert.ok(emb.footer.text.includes('1 result'));
  });

  await check('rating gate + section-disabled gate + intake modal wiring present', async () => {
    assert.ok(interactionSrc.includes("ticket_form_modal|"));
    assert.ok(interactionSrc.includes('tickets.form.expired'));
    assert.ok(interactionSrc.includes("tickets.form.modal_title"));
    assert.ok(interactionSrc.includes('tickets.rating.disabled'));
    assert.ok(interactionSrc.includes('tickets.category.section_disabled'));
    assert.ok(/const _ratingOn = isTicketRatingEnabled\(settings\)/.test(read('src/commands/tickets/ticket.js')));
    assert.ok(interactionSrc.includes('_isTicketRatingEnabled(settings)'));
    assert.ok(interactionSrc.includes("_ticketFormSessions"));
    assert.ok(interactionSrc.includes("getTextInputValue('q' + i)"));
    assert.ok(ticketSetupSrc.includes("'ticket_panel_categories'"));
    assert.ok(ticketSetupSrc.includes('categories_json: categoriesJson'));
  });

  await check('database layer: transactional market escrow + exports + turso sync tables/columns', async () => {
    for (const fn of ['getGuildFeature', 'setGuildFeature', 'getGuildFeatureJSON', 'addCannedResponse', 'removeCannedResponse',
      'getCannedResponses', 'getCannedResponse', 'searchTicketArchives', 'updateTicketPanelCategories',
      'getUserCoinTransactions', 'getMarketListings', 'getMarketListing', 'getUserMarketListings',
      'createMarketListing', 'cancelMarketListing', 'buyMarketListing']) {
      assert.ok(new RegExp('\\b' + fn + '\\b').test(dbSrc), 'missing DB function ' + fn);
      assert.ok(new RegExp('\\b' + fn + '\\b').test(dbSrc.slice(dbSrc.indexOf('module.exports ='))), 'not exported: ' + fn);
    }
    assert.ok(dbSrc.includes('const createMarketListing = db.transaction('));
    assert.ok(dbSrc.includes('const cancelMarketListing = db.transaction('));
    assert.ok(dbSrc.includes('const buyMarketListing = db.transaction('));
    assert.ok(dbSrc.includes('COALESCE(is_listed, 0) = 0'));
    assert.ok(dbSrc.includes('COALESCE(ui.is_listed, 0) = 0') || dbSrc.includes('COALESCE(is_listed, 0) = 0'));
    assert.ok(dbSrc.includes("'market_buy'") && dbSrc.includes("'market_sell'"));
    assert.ok(dbSrc.includes('LEFT JOIN ticket_transcripts t ON t.id = a.transcript_id'));
    assert.ok(dbSrc.includes('ESCAPE'));
    assert.ok(dbSrc.includes('INSERT OR IGNORE INTO tickets (guild_id, channel_id, user_id, category, status, ticket_number, form_answers)'));
    assert.ok(/ALTER TABLE tickets ADD COLUMN form_answers TEXT/.test(dbSrc));
    assert.ok(/ALTER TABLE user_inventory ADD COLUMN is_listed INTEGER DEFAULT 0/.test(dbSrc));

    for (const t of ['nebula_guild_features', 'ticket_canned_responses', 'market_listings']) {
      assert.ok(tursoSrc.includes("{ table: '" + t + "'"), 'turso generic sync missing ' + t);
    }
    assert.ok(tursoSrc.includes('ALTER TABLE tickets ADD COLUMN form_answers TEXT'));
    assert.ok(tursoSrc.includes('ALTER TABLE user_inventory ADD COLUMN is_listed INTEGER DEFAULT 0'));
  });

  await check('i18n: Sprint 2 keys exist in EN/AR + all locales registered via extra4', async () => {
    const en = {};
    const ar = {};
    for (const part of ['dictionary', 'dict-tickets']) {
      const m = require('../src/lang/' + part + '.js');
      Object.assign(en, m.en || {});
      Object.assign(ar, m.ar || {});
    }
    const keys = [
      'tickets.form.modal_title', 'tickets.form.expired', 'tickets.rating.disabled',
      'tickets.archive.search_empty', 'tickets.archive.search_title', 'tickets.archive.search_footer',
      'tickets.canned.added', 'tickets.canned.add_failed', 'tickets.canned.removed', 'tickets.canned.not_found',
      'tickets.canned.empty', 'tickets.canned.list_title', 'tickets.canned.list_footer', 'tickets.canned.invalid_channel',
      'tickets.canned.send_failed', 'tickets.canned.sent',
      'tickets.category.panel_not_found', 'tickets.category.no_changes', 'tickets.category.invalid_category',
      'tickets.category.save_failed', 'tickets.category.section_disabled', 'tickets.category.disabled_state',
      'tickets.category.enabled_state', 'tickets.category.updated_title', 'tickets.category.field_panel',
      'tickets.category.field_section', 'tickets.category.field_label', 'tickets.category.field_role',
      'tickets.category.field_category', 'tickets.category.field_enabled',
      'economy.market.invalid_price', 'economy.market.item_not_found', 'economy.market.already_listed',
      'economy.market.listing_not_found', 'economy.market.not_owner', 'economy.market.not_active',
      'economy.market.own_listing', 'economy.market.insufficient_funds', 'economy.market.action_failed',
      'economy.market.title', 'economy.market.empty', 'economy.market.seller', 'economy.market.footer',
      'economy.market.listed', 'economy.market.cancelled', 'economy.market.bought', 'economy.market.seller_dm',
      'economy.market.prefix_usage', 'economy.history.title', 'economy.history.footer', 'economy.history.empty',
      'economy.history.balance', 'account.item_listed'
    ];
    for (const k of keys) {
      assert.ok(k in en, 'missing EN key ' + k);
      assert.ok(k in ar, 'missing AR key ' + k);
      assert.ok(String(en[k]).trim().length > 0 && String(ar[k]).trim().length > 0, 'empty translation ' + k);
    }
    assert.ok(read('src/utils/lang.js').includes("'../lang/dict-i18n-extra4'"));
    assert.ok(read('tests/validate_i18n.js').includes("extra4"));
    const extra4 = require('../src/lang/dict-i18n-extra4.js');
    assert.ok(Object.keys(extra4).length >= 35, 'extra4 locales: ' + Object.keys(extra4).length);
  });

  Module._load = origLoad;

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('FATAL', e);
  process.exit(1);
});
