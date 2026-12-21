/**
 * حماية الدخول بخطوتين (TOTP) للداشبورد — بلا تبعيات خارجية.
 * السر ورموز الاسترداد (مجزأة SHA-256) في جدول user_2fa المُزامَن مع Turso.
 */
const crypto = require('crypto');
const database = require('../database');
const secretBox = require('../utils/secretBox');

function _storeSecret(secret) {
  try { return secretBox.encryptIfEnabled(secret); } catch { return secret; }
}
function _readSecret(row) {
  if (!row || !row.secret) return '';
  try {
    const out = secretBox.decryptIfNeeded(row.secret);
    return out === null ? '' : out;
  } catch { return row.secret; }
}

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buf) {
  let bits = 0, val = 0, out = '';
  for (const b of buf) {
    val = (val << 8) | b;
    bits += 8;
    while (bits >= 5) { bits -= 5; out += B32[(val >> bits) & 31]; }
  }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}

function base32Decode(str) {
  const clean = String(str || '').replace(/=+$/, '').replace(/\s+/g, '').toUpperCase();
  let bits = 0, val = 0;
  const bytes = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx < 0) continue;
    val = (val << 5) | idx;
    bits += 5;
    if (bits >= 8) { bits -= 8; bytes.push((val >> bits) & 255); }
  }
  return Buffer.from(bytes);
}

function hotp(secretBuf, counter) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', secretBuf).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const code = ((h[o] & 127) << 24) | ((h[o + 1] & 255) << 16) | ((h[o + 2] & 255) << 8) | (h[o + 3] & 255);
  return String(code % 1000000).padStart(6, '0');
}

function totp(secretB32, timeMs = Date.now()) {
  return hotp(base32Decode(secretB32), Math.floor(timeMs / 30000));
}

function verifyTotp(secretB32, code, timeMs = Date.now()) {
  const c = String(code || '').trim().replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return false;
  const counter = Math.floor(timeMs / 30000);
  const secretBuf = base32Decode(secretB32);
  for (let d = -1; d <= 1; d++) {
    if (counter + d < 0) continue;
    if (hotp(secretBuf, counter + d) === c) return true;
  }
  return false;
}

function generateSecret() {
  return base32Encode(crypto.randomBytes(20));
}

function generateBackupCodes(n = 8) {
  const codes = [];
  for (let i = 0; i < n; i++) {
    const h = crypto.randomBytes(5).toString('hex').toUpperCase();
    codes.push(h.slice(0, 4) + '-' + h.slice(4, 8) + '-' + h.slice(8, 10));
  }
  return codes;
}

function hashCode(code) {
  return crypto.createHash('sha256')
    .update(String(code || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase())
    .digest('hex');
}

function rawDb() { return database.db; }

function dbRow(userId) {
  try { return rawDb().prepare('SELECT * FROM user_2fa WHERE user_id = ?').get(String(userId)) || null; }
  catch (e) { return null; }
}

function isEnabled(userId) {
  const r = dbRow(userId);
  return !!(r && Number(r.enabled) === 1 && r.secret);
}

function beginSetup(userId) {
  const secret = generateSecret();
  const backupCodes = generateBackupCodes(8);
  const hashes = backupCodes.map(hashCode);
  rawDb().prepare(`
    INSERT INTO user_2fa (user_id, secret, enabled, backup_hashes, updated_at)
    VALUES (?, ?, 0, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET secret = excluded.secret, enabled = 0, backup_hashes = excluded.backup_hashes, updated_at = excluded.updated_at
  `).run(String(userId), _storeSecret(secret), JSON.stringify(hashes), Date.now());
  sync2faRow(userId);
  return {
    secret,
    backupCodes,
    otpauth: 'otpauth://totp/Nebula:' + encodeURIComponent(String(userId)) + '?secret=' + secret + '&issuer=Nebula',
  };
}

function confirmSetup(userId, code) {
  const r = dbRow(userId);
  if (!r || !r.secret) return false;
  if (!verifyTotp(_readSecret(r), code)) return false;
  rawDb().prepare('UPDATE user_2fa SET enabled = 1, updated_at = ? WHERE user_id = ?').run(Date.now(), String(userId));
  sync2faRow(userId);
  return true;
}

function parseBackupHashes(r) {
  try {
    const v = JSON.parse((r && r.backup_hashes) || '[]');
    return Array.isArray(v) ? v : [];
  } catch (e) { return []; }
}

function verifyLogin(userId, code) {
  const r = dbRow(userId);
  if (!r || Number(r.enabled) !== 1 || !r.secret) return true; // غير مفعّل: مرّر
  if (verifyTotp(_readSecret(r), code)) return true;
  const h = hashCode(code);
  const hashes = parseBackupHashes(r);
  if (hashes.includes(h)) {
    const rest = hashes.filter(x => x !== h);
    try { rawDb().prepare('UPDATE user_2fa SET backup_hashes = ?, updated_at = ? WHERE user_id = ?').run(JSON.stringify(rest), Date.now(), String(userId)); } catch (e) {}
    sync2faRow(userId);
    return true;
  }
  return false;
}

/** إعادة ضبط كل عوامل التحقق لمستخدم (من مساعد المالك !reset2fa) */
function resetUserFactors(userId) {
  const uid = String(userId);
  let ts = null;
  try { ts = require('../database/tursoSync'); } catch (e) {}
  try { rawDb().prepare('DELETE FROM user_2fa WHERE user_id = ?').run(uid); } catch (e) {}
  try { rawDb().prepare('DELETE FROM user_passkeys WHERE user_id = ?').run(uid); } catch (e) {}
  try {
    if (ts && ts.enabled) {
      ts.queueTableRowDelete('user_2fa', ['user_id'], uid);
      ts.queueTableRowDelete('user_passkeys', ['user_id'], uid);
    }
  } catch (e) {}
  return { ok: true };
}

function disable(userId, code) {
  const r = dbRow(userId);
  if (!r || !r.secret) return false;
  let ok = false;
  try { ok = verifyTotp(_readSecret(r), code); } catch (e) {}
  if (!ok) {
    const h = hashCode(code);
    ok = parseBackupHashes(r).includes(h);
  }
  if (!ok) return false;
  rawDb().prepare("UPDATE user_2fa SET enabled = 0, secret = '', backup_hashes = '[]', updated_at = ? WHERE user_id = ?")
    .run(Date.now(), String(userId));
  sync2faRow(userId);
  return true;
}

function sync2faRow(userId) {
  try {
    const ts = require('../database/tursoSync');
    const row = dbRow(userId);
    if (ts && ts.enabled && row) ts.queueTableRowSync('user_2fa', ['user_id'], row);
  } catch (e) {}
}

module.exports = {
  base32Encode, base32Decode, hotp, totp, verifyTotp,
  generateSecret, generateBackupCodes, hashCode,
  isEnabled, beginSetup, confirmSetup, verifyLogin, disable, resetUserFactors,
};
