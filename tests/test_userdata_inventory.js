/* Unit tests: userData service (export/delete local+remote) and /account inventory embed.
 * Uses in-memory fakes — no native sqlite / Discord needed. */
const Module = require('module');
const path = require('path');
const ROOT = path.join(__dirname, '..');

let pass = 0, fail = 0;
function ok(cond, label) { console.log((cond ? 'PASS' : 'FAIL'), label); cond ? pass++ : fail++; }

function makeFakeDb(seed) {
  const tables = {};
  for (const [t, rows] of Object.entries(seed || {})) tables[t] = rows.map(r => ({ ...r }));
  function rowsOf(table) { return tables[table] || (tables[table] = []); }
  function matches(row, where, args) {
    if (!where) return true;
    const conds = where.split(/\s+OR\s+/i).map(s => s.trim());
    return conds.some((c, i) => {
      const m = c.match(/^(\w+)\s*=\s*\?/);
      if (!m) return false;
      return String(row[m[1]]) === String(args[i]);
    });
  }
  return {
    _tables: tables,
    prepare(sql) {
      const isDelete = /^\s*DELETE FROM\s+(\w+)/i.test(sql);
      const selM = sql.match(/FROM\s+(\w+)/i);
      const table = selM && selM[1];
      const whereM = sql.match(/WHERE\s+(.+)$/i);
      const where = whereM ? whereM[1].trim() : null;
      return {
        all(...args) {
          if (sql.includes('user_inventory')) return (seed.__inventory || []).slice();
          return rowsOf(table).filter(r => matches(r, where, args));
        },
        get(...args) { const a = this.all(...args); return a[0]; },
        run(...args) {
          if (isDelete) {
            const t = sql.match(/DELETE FROM\s+(\w+)/i)[1];
            tables[t] = rowsOf(t).filter(r => !matches(r, where, args));
          }
          return { changes: 0 };
        },
      };
    },
    transaction(fn) { return () => fn(); },
  };
}

function makeFakeTurso(store, failOnTable) {
  const calls = [];
  return {
    enabled: true,
    calls,
    client: {
      async execute({ sql, args = [] }) {
        calls.push(sql);
        if (sql.includes('COUNT(*)')) {
          const rows = (store.users || []).filter(r => String(r.user_id) === String(args[0]));
          return { rows: [{ c: rows.length }] };
        }
        const m = sql.match(/DELETE FROM\s+(\w+)\s+WHERE\s+(.+)$/i) || sql.match(/DELETE FROM\s+(\w+)/i);
        if (m) {
          const table = m[1];
          if (failOnTable === table) throw new Error('remote boom ' + table);
          const where = m[2] || '';
          const conds = where.split(/\s+OR\s+/i).map(s => s.trim());
          store[table] = (store[table] || []).filter(row => !conds.some((c, i) => {
            const cm = c.match(/^(\w+)\s*=\s*\?/);
            return cm && String(row[cm[1]]) === String(args[i]);
          }));
          return { rows: [] };
        }
        return { rows: [] };
      },
    },
  };
}

(async () => {
  const { collectUserData, deleteUserData } = require(path.join(ROOT, 'src', 'services', 'userData.js'));

  const seed = {
    users: [
      { user_id: '111', guild_id: 'g1', coins: 500 },
      { user_id: '222', guild_id: 'g1', coins: 900 },
    ],
    user_badges: [{ user_id: '111', badge_id: 'b1', equipped: 1 }],
    coin_transactions: [
      { user_id: '111', amount: 100 },
      { user_id: '222', amount: 50 },
    ],
    __inventory: [],
  };

  // 1) collect only own data
  const db1 = makeFakeDb(seed);
  const data = collectUserData(db1, '111');
  ok(data.tables.users.length === 1 && data.tables.users[0].coins === 500, 'collect: only own users row');
  ok(data.tables.user_badges.length === 1, 'collect: own badges');
  ok(data.tables.coin_transactions.length === 1 && data.tables.coin_transactions[0].amount === 100, 'collect: own transactions only');
  ok(data.skipped_tables.length === 0, 'collect: no skipped tables with fake db');

  // 2) remote failure leaves local untouched
  const db2 = makeFakeDb(seed);
  const remoteStore2 = { users: seed.users.map(r => ({ ...r })) };
  const tsFail = makeFakeTurso(remoteStore2, 'users');
  const resFail = await deleteUserData(db2, '111', tsFail);
  ok(resFail.ok === false && resFail.stage === 'remote', 'delete: remote failure reported with stage');
  ok(db2._tables.users.length === 2, 'delete: local untouched when remote fails');

  // 3) successful delete: remote + local, other user intact
  const db3 = makeFakeDb(seed);
  const remoteStore3 = { users: seed.users.map(r => ({ ...r })), user_badges: seed.user_badges.map(r => ({ ...r })) };
  const tsOk = makeFakeTurso(remoteStore3, null);
  const resOk = await deleteUserData(db3, '111', tsOk);
  ok(resOk.ok === true, 'delete: ok on full success');
  ok(db3._tables.users.length === 1 && db3._tables.users[0].user_id === '222', 'delete: local own rows gone, other user intact');
  ok((remoteStore3.users || []).length === 1 && remoteStore3.users[0].user_id === '222', 'delete: remote own rows gone, other intact');
  ok(tsOk.calls.some(s => s.includes('DELETE FROM user_privacy')), 'delete: remote delete issued for privacy table');

  // 4) /account command: slash structure + inventory embed (stubbed db/lang modules)
  const fakeRaw = makeFakeDb({ ...seed, __inventory: [
    { item_id: 7, quantity: 2, is_active: 1, expires_at: 0, created_at: 1, item_name: 'VIP Role', item_type: 'role' },
    { item_id: 9, quantity: 1, is_active: 1, expires_at: 1, created_at: 2, item_name: 'Old Boost', item_type: 'xp_booster' },
  ] });
  const dbPath = require.resolve(path.join(ROOT, 'src', 'database', 'index.js'));
  require.cache[dbPath] = new Module(dbPath, module.parent);
  require.cache[dbPath].exports = { db: fakeRaw };
  require.cache[dbPath].loaded = true;

  const langPath = require.resolve(path.join(ROOT, 'src', 'utils', 'lang.js'));
  const EN = {
    'economy.inventory.title': '🎒 Your Inventory',
    'economy.inventory.empty': 'Your inventory is empty. Buy items from the dashboard shop!',
    'economy.inventory.active': 'Active',
    'economy.inventory.inactive': 'Inactive',
    'economy.inventory.footer': "Items are managed from this server's shop in the dashboard.",
  };
  require.cache[langPath] = new Module(langPath, module.parent);
  require.cache[langPath].exports = { getGuildLang: () => 'EN', t: (l, k) => EN[k] || k };
  require.cache[langPath].loaded = true;

  const account = require(path.join(ROOT, 'src', 'commands', 'economy', 'account.js'));
  ok(account.name === 'account', 'command name account');
  const json = account.data.toJSON();
  const subs = json.options.map(o => o.name);
  ok(subs.join(',') === 'inventory,history,export,delete,transfer,activate,equip,unequip,badges,cosmetics', 'slash subs incl new: ' + subs.join(','));
  const del = json.options.find(o => o.name === 'delete');
  ok(!!(del && del.options && del.options.find(o => o.name === 'confirm')), 'delete sub has confirm option');
  ok(account.aliases.includes('inventory') && account.aliases.includes('privacy'), 'prefix aliases inventory/privacy');

  // buildInventoryEmbed is internal; exercise via executePrefix with fake message
  let replied = null;
  const fakeMsg = {
    guild: { id: 'g1' },
    author: { id: '111' },
    reply: async (x) => { replied = x; },
  };
  await account.executePrefix(fakeMsg, []);
  const desc = replied && replied.embeds && replied.embeds[0] ? replied.embeds[0].data.description : '';
  ok(/VIP Role/.test(desc) && /×2/.test(desc) && /Active/.test(desc), 'inventory embed lists item with qty+Active');
  ok(/Old Boost/.test(desc) && /Inactive/.test(desc), 'inventory embed marks expired item Inactive');

  console.log('RESULT pass=' + pass + ' fail=' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ERR', e); process.exit(1); });
