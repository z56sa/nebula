/**
 * استعادة الوصول بالبريد — رمز من 6 أرقام يُرسل عبر SMTP إن كان مهيأً،
 * ويُقبل عند بوابة التحقق بخطوتين بدل TOTP/PIN. بلا SMTP: not_configured.
 */
const crypto = require('crypto');
const database = require('../database');

function rawDb() { return database.db; }

function smtpConfigured() {
  return !!(process.env.SMTP_HOST && (process.env.SMTP_FROM || process.env.SMTP_USER));
}

function _row(userId) {
  try { return rawDb().prepare('SELECT * FROM user_recovery WHERE user_id = ?').get(String(userId)) || null; }
  catch (e) { return null; }
}

function hasRecoveryEmail(userId) {
  try {
    const r = _row(userId);
    return !!(r && r.email);
  } catch (e) { return false; }
}

function _codeHash(code) {
  return crypto.createHash('sha256').update(String(code)).digest('hex');
}

function _syncRow(userId) {
  try {
    const ts = require('../database/tursoSync');
    const row = _row(userId);
    if (ts && ts.enabled && row) ts.queueTableRowSync('user_recovery', ['user_id'], row);
  } catch (e) {}
}

async function sendRecoveryCode(userId, email) {
  const to = String(email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) || to.length > 254) return { ok: false, error: 'invalid_email' };
  if (!smtpConfigured()) return { ok: false, error: 'not_configured' };
  let nodemailer = null;
  try { nodemailer = require('nodemailer'); } catch (e) { return { ok: false, error: 'not_configured' }; }
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === '1',
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '' } : undefined,
  });
  await transport.sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    to,
    subject: 'Nebula recovery code',
    text: 'Your Nebula recovery code is: ' + code + '\nIt expires in 15 minutes. If you did not request this, ignore this email.',
  });
  const expiresAt = Date.now() + 15 * 60 * 1000;
  rawDb().prepare(`
    INSERT INTO user_recovery (user_id, email, code_hash, expires_at, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET email = excluded.email, code_hash = excluded.code_hash, expires_at = excluded.expires_at, updated_at = excluded.updated_at
  `).run(String(userId), to, _codeHash(code), expiresAt, Date.now());
  _syncRow(userId);
  return { ok: true };
}

function verifyRecoveryCode(userId, code) {
  try {
    const r = _row(userId);
    if (!r || !r.code_hash || !r.expires_at || Date.now() > Number(r.expires_at)) return false;
    const clean = String(code || '').trim();
    if (!/^\d{6}$/.test(clean)) return false;
    if (_codeHash(clean) !== r.code_hash) return false;
    rawDb().prepare("UPDATE user_recovery SET code_hash = '', expires_at = 0, updated_at = ? WHERE user_id = ?").run(Date.now(), String(userId));
    _syncRow(userId);
    return true;
  } catch (e) { return false; }
}

/** إعادة ضبط كل عوامل المصادقة لمستخدم (من مساعد المالك !reset2fa) */
function resetUserFactors(userId) {
  const uid = String(userId);
  const ops = [
    ['user_2fa', 'DELETE FROM user_2fa WHERE user_id = ?'],
    ['user_pin', 'DELETE FROM user_pin WHERE user_id = ?'],
    ['user_recovery', 'DELETE FROM user_recovery WHERE user_id = ?'],
    ['user_passkeys', 'DELETE FROM user_passkeys WHERE user_id = ?'],
  ];
  let ts = null;
  try { ts = require('../database/tursoSync'); } catch (e) {}
  for (const [table, sql] of ops) {
    try { rawDb().prepare(sql).run(uid); } catch (e) {}
    try {
      if (ts && ts.enabled) {
        if (table === 'user_passkeys') {
          // حذف كل مفاتيح المستخدم عن بُعد: جلب المعرفات قبل الحذف المحلي مستحيل هنا؛ تُرفع عبر tombstone عام لاحقاً
          ts.queueTableRowDelete(table, ['user_id'], uid);
        } else {
          ts.queueTableRowDelete(table, ['user_id'], uid);
        }
      }
    } catch (e) {}
  }
  return { ok: true };
}

function getRecoveryEmail(userId) {
  try {
    const r = _row(userId);
    return (r && r.email) || '';
  } catch (e) { return ''; }
}

module.exports = { smtpConfigured, sendRecoveryCode, verifyRecoveryCode, hasRecoveryEmail, getRecoveryEmail, resetUserFactors };
