/**
 * Application-level AES-256-GCM encryption for sensitive secrets at rest
 * (e.g. TOTP secrets). Key material comes from ENCRYPTION_KEY, falling back
 * to SESSION_SECRET / BOT_TOKEN so encryption works without extra config.
 *
 * Format: v1:<iv b64>:<authTag b64>:<ciphertext b64>
 * Legacy plaintext values are returned unchanged by decrypt().
 */
const crypto = require('crypto');

const PREFIX = 'v1:';
let _cachedKey = null;
let _cachedMaterial = null;

function _material() {
  return String(
    process.env.ENCRYPTION_KEY ||
    process.env.SESSION_SECRET ||
    process.env.BOT_TOKEN ||
    process.env.DISCORD_TOKEN ||
    ''
  ).trim();
}

function _deriveKey() {
  const material = _material();
  if (!material) return null;
  if (_cachedKey && _cachedMaterial === material) return _cachedKey;
  let key;
  if (/^[0-9a-fA-F]{64}$/.test(material)) {
    key = Buffer.from(material, 'hex');
  } else {
    key = crypto.scryptSync(material, 'nebula-secret-box-v1', 32);
  }
  _cachedKey = key;
  _cachedMaterial = material;
  return key;
}

function isEnabled() {
  return !!_deriveKey();
}

function isEncrypted(value) {
  return typeof value === 'string' && value.startsWith(PREFIX);
}

function encrypt(plain) {
  const key = _deriveKey();
  if (!key) return null;
  try {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ct = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return PREFIX + iv.toString('base64') + ':' + tag.toString('base64') + ':' + ct.toString('base64');
  } catch {
    return null;
  }
}

function decrypt(value) {
  if (!isEncrypted(value)) return value;
  const key = _deriveKey();
  if (!key) return null;
  try {
    const parts = String(value).split(':');
    if (parts.length !== 4 || parts[0] !== 'v1') return null;
    const iv = Buffer.from(parts[1], 'base64');
    const tag = Buffer.from(parts[2], 'base64');
    const ct = Buffer.from(parts[3], 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

function encryptIfEnabled(plain) {
  return encrypt(plain) || plain;
}

function decryptIfNeeded(value) {
  if (!isEncrypted(value)) return value;
  const out = decrypt(value);
  return out === null ? null : out;
}

function resetKeyCache() {
  _cachedKey = null;
  _cachedMaterial = null;
}

module.exports = {
  isEnabled,
  isEncrypted,
  encrypt,
  decrypt,
  encryptIfEnabled,
  decryptIfNeeded,
  resetKeyCache
};
