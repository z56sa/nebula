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
      if (/user_pin|user_recovery/.test(sql)) {
        const table = /user_pin/.test(sql) ? 'user_pin' : 'user_recovery';
        const rows = rowsOf(table);
        if (/SELECT/.test(sql)) return { get: (uid) => rows.find(r => String(r.user_id) === String(uid)) || null, all: () => rows };
        if (/INSERT INTO/.test(sql)) return { run: (...args) => { const colsM = sql.match(/\(([^)]+)\)\s*VALUES/i); const cols = colsM ? colsM[1].split(',').map(s => s.trim()) : []; const obj = {}; cols.forEach((c, i) => { obj[c] = args[i]; }); const ex = rows.find(r => String(r.user_id) === String(obj.user_id)); if (ex) Object.assign(ex, obj); else rows.push(obj); return { changes: 1 }; } };
        if (/UPDATE user_recovery SET code_hash/.test(sql)) return { run: (ts, uid) => { const r = rows.find(x => String(x.user_id) === String(uid)); if (r) { r.code_hash = ''; r.expires_at = 0; } } };
        if (/DELETE FROM/.test(sql)) return { run: (uid) => { const i = rows.findIndex(r => String(r.user_id) === String(uid)); if (i >= 0) rows.splice(i, 1); return { changes: 1 }; } };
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

  /* ── Passkeys: software authenticator simulation ── */
  try {
    const pk = require(path.join(ROOT, 'src', 'services', 'passkeys.js'));
    const crypto2 = require('crypto');
    function encHead(major, arg) {
      if (arg < 24) return Buffer.from([(major << 5) | arg]);
      if (arg < 256) return Buffer.from([(major << 5) | 24, arg]);
      if (arg < 65536) { const b = Buffer.alloc(3); b[0] = (major << 5) | 25; b.writeUInt16BE(arg, 1); return b; }
      const b = Buffer.alloc(5); b[0] = (major << 5) | 26; b.writeUInt32BE(arg >>> 0, 1); return b;
    }
    const encInt = (n) => (n >= 0 ? encHead(0, n) : encHead(1, -1 - n));
    const encBytes = (buf) => Buffer.concat([encHead(2, buf.length), buf]);
    const encText = (s) => { const b = Buffer.from(s, 'utf8'); return Buffer.concat([encHead(3, b.length), b]); };
    const encMapInt = (entries) => Buffer.concat([encHead(5, entries.length), ...entries.flatMap(([k, v]) => [encInt(k), v])]);

    const kp = crypto2.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const jwk = kp.publicKey.export({ format: 'jwk' });
    const x = Buffer.from(jwk.x, 'base64url'), y = Buffer.from(jwk.y, 'base64url');
    const credIdRaw = crypto2.randomBytes(32);
    const cose = encMapInt([[1, encInt(2)], [3, encInt(-7)], [-1, encInt(1)], [-2, encBytes(x)], [-3, encBytes(y)]]);
    const rpIdHash = crypto2.createHash('sha256').update('localhost').digest();
    const head = Buffer.alloc(37);
    rpIdHash.copy(head, 0); head[32] = 0x41; head.writeUInt32BE(1, 33);
    const credLen = Buffer.alloc(2); credLen.writeUInt16BE(credIdRaw.length, 0);
    const authDataReg = Buffer.concat([head, credLen, credIdRaw, cose]);
    const attObj = Buffer.concat([
      encHead(5, 3), encText('fmt'), encText('none'),
      encText('attStmt'), encHead(5, 0),
      encText('authData'), encBytes(authDataReg),
    ]);
    const challenge = pk.generateChallenge();
    const cdReg = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge, origin: 'http://localhost:8099', crossOrigin: false }));
    const reg = pk.verifyRegistration({
      attestationObjectB64: pk.b64urlEncode(attObj),
      clientDataJSONB64: pk.b64urlEncode(cdReg),
      expectedChallengeB64: challenge,
      rpId: 'localhost',
    });
    ok(reg.credentialId === pk.b64urlEncode(credIdRaw), 'passkey registration parses credential id');
    ok(reg.publicKey.jwk.x === jwk.x && reg.publicKey.jwk.y === jwk.y, 'passkey COSE→JWK matches generated key');

    const head2 = Buffer.alloc(37);
    rpIdHash.copy(head2, 0); head2[32] = 0x05; head2.writeUInt32BE(2, 33);
    const challenge2 = pk.generateChallenge();
    const cdGet = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: challenge2, origin: 'http://localhost:8099', crossOrigin: false }));
    const signed = Buffer.concat([head2, crypto2.createHash('sha256').update(cdGet).digest()]);
    const sig = crypto2.sign('sha256', signed, { key: kp.privateKey, dsaEncoding: 'ieee-p1363' });
    const assertArgs = {
      authenticatorDataB64: pk.b64urlEncode(head2),
      clientDataJSONB64: pk.b64urlEncode(cdGet),
      signatureB64: pk.b64urlEncode(sig),
      expectedChallengeB64: challenge2,
      rpId: 'localhost',
      storedPublicKey: reg.publicKey,
      storedCounter: 1,
    };
    const assertOut = pk.verifyAssertion(assertArgs);
    ok(assertOut.newCounter === 2, 'passkey assertion verifies signature + counter');
    let cloneRejected = false;
    try { pk.verifyAssertion({ ...assertArgs, storedCounter: 2 }); } catch (e) { cloneRejected = true; }
    ok(cloneRejected, 'passkey assertion rejects non-advancing counter');
    let badSig = false;
    try {
      const bad = Buffer.from(sig); bad[0] ^= 0xff;
      pk.verifyAssertion({ ...assertArgs, signatureB64: pk.b64urlEncode(bad) });
    } catch (e) { badSig = true; }
    ok(badSig, 'passkey assertion rejects bad signature');
  } catch (e) {
    ok(false, 'passkey test crashed: ' + (e && e.message));
    console.error(e);
  }

  /* ── Merged hide/lock command pairs ── */
  try {
    const hideCmd = require(path.join(ROOT, 'src', 'commands', 'moderation', 'hide.js'));
    const lockCmd = require(path.join(ROOT, 'src', 'commands', 'moderation', 'lock.js'));
    const unhideCmd = require(path.join(ROOT, 'src', 'commands', 'moderation', 'unhide.js'));
    const unlockCmd = require(path.join(ROOT, 'src', 'commands', 'moderation', 'unlock.js'));
    ok(hideCmd.data.toJSON().name === 'hide' && unhideCmd.data.toJSON().name === 'unhide', 'hide/unhide standalone slash commands');
    ok(lockCmd.data.toJSON().name === 'lock' && unlockCmd.data.toJSON().name === 'unlock', 'lock/unlock standalone slash commands');
    let editVal = null, sent = null;
    const fakeModMsg = {
      guild: { id: 'g1', roles: { everyone: { id: 'everyone' } }, members: { me: { permissions: { has: () => true } } } },
      member: { permissions: { has: () => true } },
      channel: {
        permissionOverwrites: { edit: async (role, val) => { editVal = val; } },
        send: async (x) => { sent = x; },
      },
      reply: async () => {},
    };
    await hideCmd.executePrefix(fakeModMsg, []);
    ok(editVal && editVal.ViewChannel === false, 'prefix #hide sets ViewChannel false');
    editVal = null;
    await unhideCmd.executePrefix(fakeModMsg, []);
    ok(editVal && editVal.ViewChannel === null, 'prefix #unhide clears ViewChannel');
    editVal = null;
    await unlockCmd.executePrefix(fakeModMsg, []);
    ok(editVal && editVal.SendMessages === null, 'prefix #lock unlock clears SendMessages');
  } catch (e) {
    ok(false, 'merged pairs test crashed: ' + (e && e.message));
    console.error(e);
  }

  /* ── Merged command families (full merge plan) ── */
  try {
    const unbanCmd = require(path.join(ROOT, 'src', 'commands', 'moderation', 'unban.js'));
    ok(unbanCmd.data.toJSON().options.map(o => o.name).join(',') === 'user,all', 'unban subs user+all');
    const setCmd = require(path.join(ROOT, 'src', 'commands', 'admin', 'set.js'));
    const setSubs = setCmd.data.toJSON().options.map(o => o.name);
    ok(setSubs.includes('logs') && setSubs.includes('protection-logs') && setSubs.includes('ticket-log'), 'set subs include logs family: ' + setSubs.join(','));
    const timeoutCmd = require(path.join(ROOT, 'src', 'commands', 'moderation', 'timeout.js'));
    ok(timeoutCmd.data.toJSON().options.map(o => o.name).join(',') === 'set,remove', 'timeout subs set+remove');
    const taxCmd = require(path.join(ROOT, 'src', 'commands', 'economy', 'tax.js'));
    ok(taxCmd.data.toJSON().options.map(o => o.name).join(',') === 'calc,mode,line,room', 'tax subs calc/mode/line/room');
    const shimNames = [['moderation', 'unbanall.js'], ['admin', 'set-logs.js'], ['admin', 'set-protect-logs.js'], ['tickets', 'set-ticket-log.js'], ['moderation', 'untimeout.js'], ['economy', 'tax-mode.js'], ['economy', 'set-tax-line.js'], ['economy', 'set-tax-room.js']];
    let shimsOk = true;
    for (const [cat, file] of shimNames) {
      const m = require(path.join(ROOT, 'src', 'commands', cat, file));
      if (m.data) shimsOk = false;
    }
    ok(shimsOk, 'all absorbed commands are prefix-only shims (no global slot)');
  } catch (e) {
    ok(false, 'merge structure test crashed: ' + (e && e.message));
    console.error(e);
  }

  /* ── Passkeys: packed attestation (Windows Hello style) ── */
  try {
    const pk2 = require(path.join(ROOT, 'src', 'services', 'passkeys.js'));
    const crypto4 = require('crypto');
    const kp2 = crypto4.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const jwk2 = kp2.publicKey.export({ format: 'jwk' });
    const x2 = Buffer.from(jwk2.x, 'base64url'), y2 = Buffer.from(jwk2.y, 'base64url');
    const credId2 = crypto4.randomBytes(48);
    const encHead2 = (major, arg) => {
      if (arg < 24) return Buffer.from([(major << 5) | arg]);
      if (arg < 256) return Buffer.from([(major << 5) | 24, arg]);
      if (arg < 65536) { const b = Buffer.alloc(3); b[0] = (major << 5) | 25; b.writeUInt16BE(arg, 1); return b; }
      const b = Buffer.alloc(5); b[0] = (major << 5) | 26; b.writeUInt32BE(arg >>> 0, 1); return b;
    };
    const encInt2 = (n) => (n >= 0 ? encHead2(0, n) : encHead2(1, -1 - n));
    const encBytes2 = (buf) => Buffer.concat([encHead2(2, buf.length), buf]);
    const encText2 = (s) => { const b = Buffer.from(s, 'utf8'); return Buffer.concat([encHead2(3, b.length), b]); };
    const cose2 = Buffer.concat([encHead2(5, 5), encInt2(1), encInt2(2), encInt2(3), encInt2(-7), encInt2(-1), encInt2(1), encInt2(-2), encBytes2(x2), encInt2(-3), encBytes2(y2)]);
    const rpHash2 = crypto4.createHash('sha256').update('localhost').digest();
    const head3 = Buffer.alloc(37);
    rpHash2.copy(head3, 0); head3[32] = 0x41; head3.writeUInt32BE(7, 33);
    const credLen2 = Buffer.alloc(2); credLen2.writeUInt16BE(credId2.length, 0);
    const authData2 = Buffer.concat([head3, credLen2, credId2, cose2]);
    const certBytes = crypto4.randomBytes(900); // سلسلة شهادات وهمية بطول واقعي
    const attObj2 = Buffer.concat([
      encHead2(5, 3), encText2('fmt'), encText2('packed'),
      encText2('attStmt'), encHead2(5, 2), encText2('alg'), encInt2(-7), encText2('x5c'), encHead2(4, 1), encBytes2(certBytes),
      encText2('authData'), encBytes2(authData2),
    ]);
    // ملحوظة: ترتيب المفاتيح في الخريطة أعلاه مقصود غير مرتب (attStmt قبل authData كما ترسلها بعض المصادقات)
    const challenge3 = pk2.generateChallenge();
    const cdReg2 = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: challenge3, origin: 'http://localhost:8099', crossOrigin: false }));
    const reg2 = pk2.verifyRegistration({
      attestationObjectB64: pk2.b64urlEncode(attObj2),
      clientDataJSONB64: pk2.b64urlEncode(cdReg2),
      expectedChallengeB64: challenge3,
      rpId: 'localhost',
    });
    ok(reg2.credentialId === pk2.b64urlEncode(credId2), 'packed attestation with x5c accepted (real authenticator style)');
    ok(reg2.publicKey.jwk.x === jwk2.x, 'packed COSE key parsed correctly');
    const paddedChallenge = challenge3 + '='.repeat((4 - (challenge3.length % 4)) % 4);
    const reg3 = pk2.verifyRegistration({
      attestationObjectB64: pk2.b64urlEncode(attObj2),
      clientDataJSONB64: pk2.b64urlEncode(cdReg2),
      expectedChallengeB64: [pk2.generateChallenge(), paddedChallenge],
      rpId: 'localhost',
    });
    ok(reg3.credentialId === reg2.credentialId, 'packed registration accepts padded/array challenge variants');
  } catch (e) {
    ok(false, 'packed passkey test crashed: ' + (e && e.message));
    console.error(e);
  }

  console.log('RESULT pass=' + pass + ' fail=' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ERR', e); process.exit(1); });
