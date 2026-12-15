/* Bot dictionary completeness validator (CI-safe, no scratch deps).
 * Canonical keys = merged EN from the 6 source dictionary files (utils/lang PARTS order).
 * For every locale: merged(core, full) must cover all keys, placeholders must match EN. */
const fs = require('fs');
const path = require('path');

const LANG_DIR = path.join(__dirname, '..', 'src', 'lang');
const PARTS = ['dictionary', 'dict-general', 'dict-moderation', 'dict-tickets', 'dict-admin', 'dict-events'];

const en = {};
const ar = {};
for (const p of PARTS) {
  const m = require(path.join(LANG_DIR, p + '.js'));
  Object.assign(en, m.en || {});
  Object.assign(ar, m.ar || {});
}
const EN_KEYS = Object.keys(en);
const { SUPPORTED } = require(path.join(LANG_DIR, 'locales.js'));
const core = require(path.join(LANG_DIR, 'dict-i18n-core.js'));

function ph(s) { return (String(s).match(/\{[^}]+\}/g) || []).filter(t => !t.includes('{E:')).sort().join('|'); }

let failures = 0;
const arMissing = EN_KEYS.filter(k => !(k in ar));
console.log('AR coverage:', EN_KEYS.length - arMissing.length + '/' + EN_KEYS.length);
if (arMissing.length) { failures++; console.log('AR MISSING:', arMissing.slice(0, 8).join(', ')); }

for (const code of SUPPORTED) {
  if (code === 'EN' || code === 'AR') continue;
  const key = code.toLowerCase();
  const table = {};
  if (core[key]) Object.assign(table, core[key]);
  const fullPath = path.join(LANG_DIR, 'full', key + '.js');
  if (fs.existsSync(fullPath)) {
    delete require.cache[require.resolve(fullPath)];
    const full = require(fullPath);
    Object.assign(table, full[key] || full[code] || {});
  }
  const missing = EN_KEYS.filter(k => !(k in table));
  const extra = Object.keys(table).filter(k => !(k in en));
  let phMis = 0, empty = 0;
  for (const k of EN_KEYS) {
    const v = table[k];
    if (v == null) continue;
    if (String(v).trim() === '') empty++;
    if (ph(v) !== ph(en[k])) phMis++;
  }
  const pct = ((EN_KEYS.length - missing.length) / EN_KEYS.length * 100).toFixed(1);
  console.log(code.padEnd(6), pct + '%', 'missing:' + missing.length, 'extra:' + extra.length, 'phMis:' + phMis, 'empty:' + empty);
  if (missing.length || extra.length || phMis || empty) failures++;
}
console.log(failures ? ('FAILED locales: ' + failures) : 'ALL BOT LOCALES COMPLETE (' + EN_KEYS.length + ' keys)');
process.exit(failures ? 1 : 0);
