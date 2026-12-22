/* Bot dictionary completeness validator (CI-safe, no scratch deps).
 * Canonical keys = merged EN from the source dictionary files (utils/lang PARTS order).
 * For every locale: merged(core, extra, full) must cover all keys, placeholders must match EN. */
const fs = require('fs');
const path = require('path');

const LANG_DIR = path.join(__dirname, '..', 'src', 'lang');
const PARTS = ['dictionary', 'dict-general', 'dict-moderation', 'dict-tickets', 'dict-admin', 'dict-events', 'dict-games'];

const en = {};
const ar = {};
for (const p of PARTS) {
  const m = require(path.join(LANG_DIR, p + '.js'));
  Object.assign(en, m.en || {});
  Object.assign(ar, m.ar || {});
}
const extra = require(path.join(LANG_DIR, 'dict-i18n-extra.js'));
Object.assign(ar, extra.ar || {});
const extra2 = require(path.join(LANG_DIR, 'dict-i18n-extra2.js'));
const extra3 = require(path.join(LANG_DIR, 'dict-i18n-extra3.js'));
const extra4 = require(path.join(LANG_DIR, 'dict-i18n-extra4.js'));
Object.assign(ar, extra2.ar || {});
Object.assign(ar, extra4.ar || {});
const EN_KEYS = Object.keys(en);
const { SUPPORTED } = require(path.join(LANG_DIR, 'locales.js'));
const core = require(path.join(LANG_DIR, 'dict-i18n-core.js'));

function ph(s) { return (String(s).match(/\{[^}]+\}/g) || []).filter(t => !t.includes('{E:')).sort().join('|'); }
function check(code, table, label) {
  const missing = EN_KEYS.filter(k => !(k in table));
  const extraKeys = Object.keys(table).filter(k => !(k in en));
  let phMis = 0, empty = 0;
  for (const k of EN_KEYS) {
    const v = table[k];
    if (v == null) continue;
    if (String(v).trim() === '') empty++;
    if (ph(v) !== ph(en[k])) phMis++;
  }
  const pct = ((EN_KEYS.length - missing.length) / EN_KEYS.length * 100).toFixed(1);
  console.log(label.padEnd(6), pct + '%', 'missing:' + missing.length, 'extra:' + extraKeys.length, 'phMis:' + phMis, 'empty:' + empty);
  if (missing.length || extraKeys.length || phMis || empty) {
    if (missing.length) console.log('  MISSING SAMPLE:', missing.slice(0, 8).join(', '));
    if (extraKeys.length) console.log('  EXTRA SAMPLE:', extraKeys.slice(0, 8).join(', '));
    return 1;
  }
  return 0;
}

let failures = 0;
// AR is a source language with a few legacy extra keys (e.g. youtube.ar.*), so only
// its coverage/empty check is enforced here.
{
  const missingAr = EN_KEYS.filter(k => !(k in ar));
  const emptyAr = EN_KEYS.filter(k => (k in ar) && String(ar[k]).trim() === '');
  const pctAr = ((EN_KEYS.length - missingAr.length) / EN_KEYS.length * 100).toFixed(1);
  console.log('AR'.padEnd(6), pctAr + '%', 'missing:' + missingAr.length, 'empty:' + emptyAr.length);
  if (missingAr.length) console.log('  MISSING SAMPLE:', missingAr.slice(0, 8).join(', '));
  if (missingAr.length || emptyAr.length) failures++;
}
for (const code of SUPPORTED) {
  if (code === 'EN' || code === 'AR') continue;
  const key = code.toLowerCase();
  const table = {};
  if (core[key]) Object.assign(table, core[key]);
  if (extra[key]) Object.assign(table, extra[key]);
  if (extra2[key]) Object.assign(table, extra2[key]);
  if (extra3[key]) Object.assign(table, extra3[key]);
  if (extra4[key]) Object.assign(table, extra4[key]);
  const fullPath = path.join(LANG_DIR, 'full', key + '.js');
  if (fs.existsSync(fullPath)) {
    delete require.cache[require.resolve(fullPath)];
    const full = require(fullPath);
    Object.assign(table, full[key] || full[code] || {});
  }
  failures += check(code, table, code);
}
console.log(failures ? ('FAILED locales: ' + failures) : ('ALL BOT LOCALES COMPLETE (' + EN_KEYS.length + ' keys)'));
process.exit(failures ? 1 : 0);
