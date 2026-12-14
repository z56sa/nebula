/* Unit tests: TOTP 2FA service, generic-sync planner, context-menu commands, /remind.
 * Pure/stubbed — no native sqlite or Discord gateway needed. */
const Module = require('module');
const path = require('path');
const ROOT = path.join(__dirname, '..');

let pass = 0, fail = 0;
function ok(cond, label) { console.log((cond ? 'PASS' : 'FAIL'), label); cond ? pass++ : fail++; }

/* ── stub database module with in-memory fake ── */
function makeFakeDb(seedTables) {
  const tables = {};
  for (const [t, rows] of Object.entries(seedTables || {})) tables[t] = rows.map(r => ({ ...r }));
  const rowsOf = (t) => tables[t] || (tables[t] = []);
  return {
    _tables: tables,
    prepare(sql) {
      const tableM = sql.match(/(?:FROM|INTO|UPDATE)\s+(\w+)/i);
      const table = tableM && tableM[1];
      if (/SELECT \* FROM user_2fa WHERE user_id/i.test(sql)) {
        return { get: (uid) => rowsOf('user_2fa').find(r => String(r.user_id) === String(uid)) || null, all: () => rowsOf('user_2fa') };
      }
      if (/INSERT INTO user_2fa/i.test(sql)) {
        return {
          run: (uid, secret, hashes) => {
            const existing = rowsOf('user_2fa').find(r => String(r.user_id) === String(uid));
            if (existing) { existing.secret = secret; existing.enabled = 0; existing.backup_hashes = hashes; }
            else rowsOf('user_2fa').push({ user_id: String(uid), secret, enabled: 0, backup_hashes: hashes });
            return { changes: 1 };
          },
        };
      }
      if (/UPDATE user_2fa SET enabled = 1/i.test(sql)) {
        return { run: (ts, uid) => { const r = rowsOf('user_2fa').find(x => String(x.user_id) === String(uid)); if (r) r.enabled = 1; } };
      }
      if (/UPDATE user_2fa SET backup_hashes/i.test(sql)) {
        return { run: (hashes, ts, uid) => { const r = rowsOf('user_2fa').find(x => String(x.user_id) === String(uid)); if (r) r.backup_hashes = hashes; } };
      }
      if (/UPDATE user_2fa SET enabled = 0/i.test(sql)) {
        return { run: (ts, uid) => { const r = rowsOf('user_2fa').find(x => String(x.user_id) === String(uid)); if (r) { r.enabled = 0; r.secret = ''; r.backup_hashes = '[]'; } } };
      }
      if (/SELECT coins, level FROM users/i.test(sql)) {
        return { get: () => ({ coins: 500, level: 3 }) };
      }
      return { get: () => null, all: () => [], run: () => ({ changes: 0 }) };
      void table;
    },
    transaction(fn) { return () => fn(); },
  };
}

const fakeDb = makeFakeDb({
  user_2fa: [],
  _reminders: [],
});
const fakeReminders = [];
const fakeDatabase = {
  db: fakeDb,
  getEquippedBadgeIds: () => [],
  getWarnings: () => [],
  hasBadge: () => false,
  getOwnedBackgroundIds: () => new Set(),
  setBadgeEquipped: () => {},
  setWallpaper: () => {},
  equipCosmetic: () => {},
  trackCommandUse: () => {},
  createReminder: (u, g, c, m, at) => { const id = fakeReminders.length + 1; fakeReminders.push({ id, user_id: u, guild_id: g, channel_id: c, message: m, remind_at: at }); return id; },
  getUserReminders: (u) => fakeReminders.filter(r => String(r.user_id) === String(u)),
  deleteReminder: (id, u) => {
    const i = fakeReminders.findIndex(r => r.id === Number(id) && String(r.user_id) === String(u));
    if (i < 0) return false;
    fakeReminders.splice(i, 1);
    return true;
  },
  getDueReminders: (now) => fakeReminders.filter(r => r.remind_at <= now),
  deleteReminderById: (id) => { const i = fakeReminders.findIndex(r => r.id === Number(id)); if (i >= 0) fakeReminders.splice(i, 1); },
};
const dbPath = require.resolve(path.join(ROOT, 'src', 'database', 'index.js'));
require.cache[dbPath] = new Module(dbPath, module.parent);
require.cache[dbPath].exports = fakeDatabase;
require.cache[dbPath].loaded = true;

const ENMAP = {
  'remind.title': '⏰ Reminders', 'remind.none': 'You have no active reminders.',
  'remind.list_title': 'Your upcoming reminders', 'remind.cancelled': '✅ Reminder cancelled.',
  'remind.not_found': '❌ Reminder not found.', 'remind.set_done': '✅ Reminder set for {time}.',
  'ctx.message.title': '🔍 Message info', 'ctx.message.author': 'Author', 'ctx.message.channel': 'Channel',
  'ctx.message.sent': 'Sent', 'ctx.message.attachments': 'Attachments',
  'ctx.message.content': 'Content', 'ctx.message.no_content': '(no text content)',
  'ctx.message.delete_button': 'Delete message', 'ctx.message.deleted': '🗑️ Message deleted.',
  'ctx.message.no_permission': '❌ You need Manage Messages permission.',
  'ctx.user.title': '👤 Member info', 'ctx.user.account_created': 'Account created', 'ctx.user.joined': 'Joined',
  'ctx.user.roles': 'Roles', 'ctx.user.balance': 'Balance in this server', 'ctx.user.level': 'Level',
  'ctx.user.warnings': 'Warnings', 'ctx.user.badges': 'Equipped badges', 'ctx.user.none': 'None',
};
const langPath = require.resolve(path.join(ROOT, 'src', 'utils', 'lang.js'));
require.cache[langPath] = new Module(langPath, module.parent);
require.cache[langPath].exports = {
  getGuildLang: () => 'EN',
  t: (l, k, vars) => {
    let v = ENMAP[k] || k;
    if (vars) for (const [kk, vv] of Object.entries(vars)) v = v.split('{' + kk + '}').join(String(vv));
    return v;
  },
};
require.cache[langPath].loaded = true;

(async () => {
  /* ── TOTP ── */
  const tf = require(path.join(ROOT, 'src', 'services', 'twoFactor.js'));
  const rfcSecret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // base32 of ASCII "12345678901234567890"
  const vectors = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489'];
  let totpOk = true;
  vectors.forEach((expect, counter) => {
    if (tf.hotp(tf.base32Decode(rfcSecret), counter) !== expect) totpOk = false;
    if (tf.totp(rfcSecret, counter * 30000) !== expect) totpOk = false;
  });
  ok(totpOk, 'TOTP matches RFC 4226 test vectors');
  ok(tf.verifyTotp(rfcSecret, '755224', 0), 'verifyTotp accepts counter 0 code at t=0');
  ok(tf.verifyTotp(rfcSecret, '287082', 0), 'verifyTotp accepts +1 window code');
  ok(!tf.verifyTotp(rfcSecret, '000000', 0), 'verifyTotp rejects wrong code');
  const roundtrip = tf.base32Decode(tf.base32Encode(Buffer.from('hello nebula 2fa substr'))).toString();
  ok(roundtrip === 'hello nebula 2fa substr', 'base32 roundtrip');

  /* ── 2FA flow with fake db ── */
  const uid = '424242';
  ok(tf.isEnabled(uid) === false, '2FA initially disabled');
  const setup = tf.beginSetup(uid);
  ok(!!setup.secret && setup.backupCodes.length === 8 && setup.otpauth.startsWith('otpauth://totp/'), 'beginSetup returns secret+8 backup codes+otpauth');
  ok(tf.confirmSetup(uid, '000000') === false, 'confirmSetup rejects wrong code');
  ok(tf.confirmSetup(uid, tf.totp(setup.secret)) === true, 'confirmSetup accepts valid TOTP');
  ok(tf.isEnabled(uid) === true, '2FA enabled after confirm');
  ok(tf.verifyLogin(uid, tf.totp(setup.secret)) === true, 'verifyLogin accepts TOTP');
  const backupCode = setup.backupCodes[0];
  ok(tf.verifyLogin(uid, backupCode) === true, 'verifyLogin accepts backup code');
  ok(tf.verifyLogin(uid, backupCode) === false, 'backup code is single-use');
  ok(tf.verifyLogin(uid, '111111') === false, 'verifyLogin rejects garbage');
  ok(tf.verifyLogin('never-enabled-user', 'whatever') === true, 'verifyLogin passes when not enabled');
  ok(tf.disable(uid, tf.totp(setup.secret)) === true, 'disable accepts TOTP');
  ok(tf.isEnabled(uid) === false, '2FA disabled after disable()');

  /* ── generic sync planner ── */
  const ts = require(path.join(ROOT, 'src', 'database', 'tursoSync.js'));
  const plan = ts._planGenericSync;
  const h = (r) => ts._hashRow(r);
  const snap = { '[1]': h({ id: 1, v: 'a' }), '[4]': h({ id: 4, v: 'd' }), '[5]': h({ id: 5, v: 'e' }) };
  const p = plan(
    [{ id: 1, v: 'a' }, { id: 2, v: 'b' }],
    [{ id: 1, v: 'a' }, { id: 3, v: 'c' }, { id: 4, v: 'd' }, { id: 5, v: 'e' }],
    snap,
    ['[4]'],
    ['id']
  );
  ok(p.push.map(r => r.id).join(',') === '2', 'planner: pushes only new local row 2');
  ok(p.pull.map(r => r.id).join(',') === '3', 'planner: pulls only remote-only new row 3');
  ok(p.deletions.join(',') === '[5]', 'planner: detects local deletion of 5 (4 already tombstoned)');

  /* ── context menu commands ── */
  const { ApplicationCommandType } = require('discord.js');
  const msgCtx = require(path.join(ROOT, 'src', 'contextmenu', 'messageInfo.js'));
  const userCtx = require(path.join(ROOT, 'src', 'contextmenu', 'userInfo.js'));
  ok(msgCtx.data.toJSON().type === ApplicationCommandType.Message && msgCtx.data.toJSON().name === 'فحص الرسالة', 'message ctx builder type=3 + Arabic name');
  ok(userCtx.data.toJSON().type === ApplicationCommandType.User && userCtx.data.toJSON().name === 'عرض الملف', 'user ctx builder type=2 + Arabic name');

  let replied = null;
  const fakeMsgCtxInteraction = {
    guildId: 'g1',
    targetMessage: {
      id: '900', channelId: '800', createdTimestamp: 1700000000000,
      author: { tag: 'someone#0001', id: '111' },
      attachments: { size: 2 },
      content: 'hello world',
    },
    memberPermissions: { has: () => true },
    reply: async (x) => { replied = x; },
  };
  await msgCtx.execute(fakeMsgCtxInteraction);
  const emb = replied && replied.embeds && replied.embeds[0] ? replied.embeds[0].data : null;
  ok(!!emb && emb.title === '🔍 Message info', 'message ctx replies with info embed');
  ok(replied.components && replied.components[0].components[0].data.custom_id === 'ctx_delmsg_900_800', 'message ctx delete button for moderators');

  let replied2 = null;
  const fakeUserCtxInteraction = {
    guildId: 'g1',
    targetUser: {
      id: '111', tag: 'someone#0001', createdTimestamp: 1600000000000,
      displayAvatarURL: () => 'https://cdn.example.com/a.png',
    },
    targetMember: { joinedTimestamp: 1650000000000, roles: { cache: { size: 4 } } },
    memberPermissions: { has: () => false },
    reply: async (x) => { replied2 = x; },
  };
  await userCtx.execute(fakeUserCtxInteraction);
  const emb2 = replied2 && replied2.embeds && replied2.embeds[0] ? replied2.embeds[0].data : null;
  const fieldNames = emb2 ? emb2.fields.map(f => f.name) : [];
  ok(!!emb2 && fieldNames.includes('Balance in this server'), 'user ctx shows balance+level for non-moderator');
  ok(!fieldNames.includes('Warnings'), 'user ctx hides warnings from non-moderators');

  /* ── /remind ── */
  const remind = require(path.join(ROOT, 'src', 'commands', 'economy', 'remind.js'));
  const rjson = remind.data.toJSON();
  ok(rjson.name === 'remind' && rjson.options.map(o => o.name).join(',') === 'set,list,cancel', 'remind slash structure');
  let rReply = null;
  const fakeMsg = {
    guild: { id: 'g1' }, author: { id: '111' }, channelId: '800',
    reply: async (x) => { rReply = x; },
  };
  await remind.executePrefix(fakeMsg, ['list']);
  ok(!!(rReply && rReply.embeds && /no active reminders/i.test(rReply.embeds[0].data.description || '')), 'remind list empty state');
  rReply = null;
  await remind.executePrefix(fakeMsg, ['5', 'اجتماع بعد قليل']);
  ok(!!(rReply && /Reminder set for/.test(String(rReply))), 'remind set via prefix');
  ok(fakeReminders.length === 1 && fakeReminders[0].message.includes('اجتماع'), 'reminder stored with text');

  console.log('RESULT pass=' + pass + ' fail=' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ERR', e); process.exit(1); });
