const { tr: __tr } = require('../utils/textI18n');
/**
 * مفاتيح المرور (WebAuthn/Passkeys) للداشبورد — تنفيذ خادمي يدوي بلا تبعيات.
 * دعم: attestation بنمط none وpacked-self، ومفاتيح EC2 (ES256/384/512) وRSA (RS256).
 * المفاتيح العامة ليست سرية وتُخزَّن JSON في user_passkeys (تُزامَن مع Turso).
 */
const crypto = require('crypto');
const database = require('../database');

function b64urlEncode(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function b64urlDecode(str) {
  let s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Buffer.from(s, 'base64');
}

function generateChallenge() {
  return b64urlEncode(crypto.randomBytes(32));
}

/* ── CBOR decoder (definite + indefinite, major types 0-5 و7 بسيط/عائم) ── */
function _readArg(buf, st, ai) {
  if (ai < 24) return ai;
  if (ai === 24) { const v = buf[st.i]; st.i += 1; return v; }
  if (ai === 25) { const v = buf.readUInt16BE(st.i); st.i += 2; return v; }
  if (ai === 26) { const v = buf.readUInt32BE(st.i); st.i += 4; return v; }
  if (ai === 27) { const v = buf.readBigUInt64BE(st.i); st.i += 8; return Number(v); }
  if (ai === 31) return -1; // indefinite
  throw new Error('CBOR: additional info غير مدعوم ' + ai);
}

function cborDecode(buf, st) {
  const state = st || { i: 0 };
  if (state.i >= buf.length) throw new Error('CBOR: unexpected end at offset ' + state.i + '/' + buf.length);
  const initial = buf[state.i++];
  const major = initial >> 5;
  const ai = initial & 31;
  if (major === 7) {
    if (ai === 20) return false;
    if (ai === 21) return true;
    if (ai === 22 || ai === 23) return null;
    if (ai === 25) { state.i += 2; return 0; }
    if (ai === 26) { const v = buf.readFloatBE(state.i); state.i += 4; return v; }
    if (ai === 27) { const v = buf.readDoubleBE(state.i); state.i += 8; return v; }
    if (ai === 31) throw new Error('CBOR: break مفاجئ');
    return null;
  }
  const arg = _readArg(buf, state, ai);
  if (major === 6) return cborDecode(buf, state); // وسم CBOR: تجاهله وفك القيمة التالية
  if (major === 0) return arg;
  if (major === 1) return -1 - arg;
  if (major === 2 || major === 3) {
    const chunks = [];
    if (arg === -1) {
      while (state.i < buf.length && buf[state.i] !== 0xff) chunks.push(cborDecode(buf, state));
      if (state.i < buf.length) state.i++; // break
    } else {
      if (arg < 0 || state.i + arg > buf.length) throw new Error('CBOR: length ' + arg + ' exceeds buffer (' + state.i + '/' + buf.length + ')');
      chunks.push(buf.subarray(state.i, state.i + arg));
      state.i += arg;
    }
    const joined = Buffer.concat(chunks.map(c => Buffer.isBuffer(c) ? c : Buffer.from(String(c), 'utf8')));
    return major === 2 ? joined : joined.toString('utf8');
  }
  if (major === 4) {
    const arr = [];
    if (arg === -1) {
      while (state.i < buf.length && buf[state.i] !== 0xff) arr.push(cborDecode(buf, state));
      if (state.i < buf.length) state.i++;
    } else {
      for (let n = 0; n < arg; n++) arr.push(cborDecode(buf, state));
    }
    return arr;
  }
  if (major === 5) {
    const obj = {};
    if (arg === -1) {
      while (state.i < buf.length && buf[state.i] !== 0xff) {
        const k = cborDecode(buf, state);
        obj[String(k)] = cborDecode(buf, state);
      }
      if (state.i < buf.length) state.i++;
    } else {
      for (let n = 0; n < arg; n++) {
        const k = cborDecode(buf, state);
        obj[String(k)] = cborDecode(buf, state);
      }
    }
    return obj;
  }
  throw new Error('CBOR: major غير معروف ' + major);
}

function cborDecodeFrom(buf, offset) {
  const st = { i: offset || 0 };
  const value = cborDecode(buf, st);
  return { value, next: st.i };
}

/* ── Authenticator data ── */
function parseAuthData(authData) {
  if (!Buffer.isBuffer(authData) || authData.length < 37) throw new Error('authData قصير');
  const rpIdHash = authData.subarray(0, 32);
  const flags = authData[32];
  const signCount = authData.readUInt32BE(33);
  let credId = null, coseKey = null;
  let cursor = 37;
  if (flags & 0x40) {
    const credLen = authData.readUInt16BE(cursor);
    cursor += 2;
    credId = authData.subarray(cursor, cursor + credLen);
    cursor += credLen;
    coseKey = cborDecodeFrom(authData, cursor).value;
  }
  return { rpIdHash, flags, signCount, credId, coseKey };
}

function coseToJwk(cose) {
  if (!cose || typeof cose !== 'object') throw new Error('COSE key مفقود');
  const kty = cose['1'];
  const alg = cose['3'];
  if (kty === 2) {
    const crv = cose['-1'];
    const curve = { 1: 'P-256', 2: 'P-384', 3: 'P-521' }[crv];
    if (!curve) throw new Error('COSE curve غير مدعوم');
    const hash = alg === -35 ? 'sha384' : alg === -36 ? 'sha512' : 'sha256';
    return {
      jwk: { kty: 'EC', crv: curve, x: b64urlEncode(cose['-2']), y: b64urlEncode(cose['-3']) },
      alg, hash,
    };
  }
  if (kty === 3) {
    return { jwk: { kty: 'RSA', n: b64urlEncode(cose['-1']), e: b64urlEncode(cose['-2']) }, alg, hash: 'sha256' };
  }
  throw new Error('COSE kty غير مدعوم: ' + kty);
}

function verifyWithJwk(publicKey, data, signature) {
  const pub = crypto.createPublicKey({ key: publicKey.jwk, format: 'jwk' });
  const opts = { key: pub };
  if (typeof publicKey.alg === 'number' && publicKey.alg < 0 && publicKey.alg >= -36) opts.dsaEncoding = 'ieee-p1363';
  return crypto.verify(publicKey.hash || 'sha256', data, opts, signature);
}

function _checkClientData(clientDataRaw, expectedType, expectedChallengeB64, rpId) {
  const cd = JSON.parse(clientDataRaw.toString('utf8'));
  if (cd.type !== expectedType) throw new Error('clientData type غير متطابق');
  const candidates = Array.isArray(expectedChallengeB64) ? expectedChallengeB64 : [expectedChallengeB64];
  let gotBuf = null;
  try { gotBuf = b64urlDecode(String(cd.challenge || '')); } catch (e) {}
  const challengeOk = candidates.some(exp => {
    try {
      const expBuf = b64urlDecode(String(exp || ''));
      return gotBuf && expBuf.length === gotBuf.length && crypto.timingSafeEqual(expBuf, gotBuf);
    } catch (e) { return false; }
  });
  if (!challengeOk) throw new Error('challenge غير متطابق');
  let originHost = '';
  try { originHost = new URL(String(cd.origin || '')).hostname; } catch (e) {}
  if (rpId && originHost !== rpId) throw new Error('origin غير متطابق مع rpId');
  return cd;
}

function _checkRpIdHash(authDataParsed, rpId) {
  const expected = crypto.createHash('sha256').update(String(rpId)).digest();
  if (!expected.equals(authDataParsed.rpIdHash)) throw new Error(__tr('rpIdHash غير متطابق'));
}

function verifyRegistration({ attestationObjectB64, clientDataJSONB64, expectedChallengeB64, rpId }) {
  const rawAtt = b64urlDecode(attestationObjectB64);
  let attObj = null;
  try {
    attObj = cborDecode(rawAtt);
  } catch (cborErr) {
    const marker = Buffer.from('authData', 'utf8');
    const idx = rawAtt.indexOf(marker);
    if (idx !== -1) {
      const st = { i: idx + marker.length };
      const authDataFallback = cborDecode(rawAtt, st);
      if (Buffer.isBuffer(authDataFallback)) {
        attObj = { fmt: 'none', authData: authDataFallback, attStmt: {} };
      }
    }
    if (!attObj) throw cborErr;
  }
  if (!attObj || typeof attObj !== 'object' || !attObj.authData) throw new Error('attestationObject غير صالح');
  const clientDataRaw = b64urlDecode(clientDataJSONB64);
  _checkClientData(clientDataRaw, 'webauthn.create', expectedChallengeB64, rpId);
  const authData = Buffer.isBuffer(attObj.authData) ? attObj.authData : Buffer.from(attObj.authData);
  const parsed = parseAuthData(authData);
  _checkRpIdHash(parsed, rpId);
  if (!(parsed.flags & 0x01)) throw new Error('علم UP مفقود');
  if (!parsed.credId) throw new Error('بيانات الاعتماد المُدخلة مفقودة (attestedCredentialData)');
  const publicKey = coseToJwk(parsed.coseKey);
  const fmt = String(attObj.fmt || 'none');
  if (fmt === 'packed') {
    const stmt = attObj.attStmt || {};
    if (!stmt.x5c && stmt.sig) {
      // packed self-attestation: تحقق التوقيع بمفتاح الاعتماد نفسه
      const signed = Buffer.concat([authData, crypto.createHash('sha256').update(clientDataRaw).digest()]);
      if (!verifyWithJwk(publicKey, signed, Buffer.from(stmt.sig))) throw new Error(__tr('توقيع packed غير صحيح'));
    }
    // مع x5c: سلسلة الشهادات لا تُتحقق (التسجيل مربوط بجلسة موثقة أصلاً — إثبات الحيازة يتم بالتوقيع لاحقاً)
  } else if (fmt !== 'none') {
    throw new Error('صيغة attestation غير مدعومة: ' + fmt);
  }
  return {
    credentialId: b64urlEncode(parsed.credId),
    publicKey,
    signCount: parsed.signCount,
  };
}

function verifyAssertion({ authenticatorDataB64, clientDataJSONB64, signatureB64, expectedChallengeB64, rpId, storedPublicKey, storedCounter }) {
  const authData = b64urlDecode(authenticatorDataB64);
  const clientDataRaw = b64urlDecode(clientDataJSONB64);
  _checkClientData(clientDataRaw, 'webauthn.get', expectedChallengeB64, rpId);
  const parsed = parseAuthData(authData);
  _checkRpIdHash(parsed, rpId);
  if (!(parsed.flags & 0x01)) throw new Error('علم UP مفقود');
  const signed = Buffer.concat([authData, crypto.createHash('sha256').update(clientDataRaw).digest()]);
  const signature = b64urlDecode(signatureB64);
  if (!verifyWithJwk(storedPublicKey, signed, signature)) throw new Error(__tr('توقيع المفتاح غير صحيح'));
  const prev = Number(storedCounter || 0);
  if ((parsed.signCount !== 0 || prev !== 0) && parsed.signCount <= prev) {
    throw new Error('signCount لم يتقدم (احتمال كلون)');
  }
  return { newCounter: parsed.signCount };
}

/* ── DB ── */
function rawDb() { return database.db; }

function savePasskey(userId, credentialId, publicKey, label, transports) {
  rawDb().prepare(`
    INSERT INTO user_passkeys (id, user_id, public_key, counter, label, transports, created_at)
    VALUES (?, ?, ?, 0, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET public_key = excluded.public_key, label = excluded.label
  `).run(String(credentialId), String(userId), JSON.stringify(publicKey), String(label || 'Passkey').slice(0, 60), JSON.stringify(Array.isArray(transports) ? transports : []), Date.now());
  syncPasskey(credentialId);
}

function listPasskeys(userId) {
  try {
    return (rawDb().prepare('SELECT id, user_id, label, transports, created_at, last_used_at FROM user_passkeys WHERE user_id = ? ORDER BY created_at DESC').all(String(userId)) || [])
      .map(r => {
        let transports = [];
        try { transports = JSON.parse(r.transports || '[]'); } catch (e) {}
        return { id: r.id, label: r.label || '', transports, created_at: r.created_at, last_used_at: r.last_used_at };
      });
  } catch (e) { return []; }
}

function getPasskey(credentialId) {
  try { return rawDb().prepare('SELECT * FROM user_passkeys WHERE id = ?').get(String(credentialId)) || null; }
  catch (e) { return null; }
}

function hasAnyPasskey(userId) {
  try {
    const r = rawDb().prepare('SELECT COUNT(*) AS c FROM user_passkeys WHERE user_id = ?').get(String(userId));
    return !!(r && Number(r.c) > 0);
  } catch (e) { return false; }
}

function deletePasskey(userId, credentialId) {
  const row = getPasskey(credentialId);
  if (!row || String(row.user_id) !== String(userId)) return false;
  try { rawDb().prepare('DELETE FROM user_passkeys WHERE id = ?').run(String(credentialId)); } catch (e) { return false; }
  try {
    const ts = require('../database/tursoSync');
    if (ts && ts.enabled) ts.queueTableRowDelete('user_passkeys', ['id'], String(credentialId));
  } catch (e) {}
  return true;
}

function touchPasskey(credentialId, counter) {
  try {
    rawDb().prepare('UPDATE user_passkeys SET counter = ?, last_used_at = ? WHERE id = ?').run(Number(counter || 0), Date.now(), String(credentialId));
    syncPasskey(credentialId);
  } catch (e) {}
}

function syncPasskey(credentialId) {
  try {
    const ts = require('../database/tursoSync');
    const row = getPasskey(credentialId);
    if (ts && ts.enabled && row) ts.queueTableRowSync('user_passkeys', ['id'], row);
  } catch (e) {}
}

module.exports = {
  b64urlEncode, b64urlDecode, generateChallenge,
  cborDecode, parseAuthData, coseToJwk, verifyWithJwk,
  verifyRegistration, verifyAssertion,
  savePasskey, listPasskeys, getPasskey, hasAnyPasskey, deletePasskey, touchPasskey,
};
