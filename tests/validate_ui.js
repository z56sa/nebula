/* UI dictionary completeness validator (CI-safe).
 * Canonical AR keys = merged i18n.js dictionary + i18n-dash + i18n-dash2 + i18n-spa.
 * Landing keys = unique EN texts from dual-span pairs in index.html + standalone pages.
 * Each locale file public/i18n-full/<code>.js must cover both sets with matching placeholders. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PUB = path.join(__dirname, '..', 'src', 'dashboard', 'public');

function extractObject(src, marker) {
  const start = src.indexOf(marker);
  const braceStart = src.indexOf('{', start);
  let i = braceStart, depth = 0, inStr = null, esc = false;
  while (i < src.length) {
    const c = src[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === inStr) inStr = null;
    } else if (c === '"' || c === "'" || c === '`') inStr = c;
    else if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return src.slice(braceStart, i + 1); }
    i++;
  }
  return null;
}

const i18nSrc = fs.readFileSync(path.join(PUB, 'i18n.js'), 'utf8');
const dictionary = eval('(' + extractObject(i18nSrc, 'const dictionary = {') + ')');
const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(PUB, 'i18n-dash.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(PUB, 'i18n-dash2.js'), 'utf8'), sandbox);
vm.runInContext(fs.readFileSync(path.join(PUB, 'i18n-spa.js'), 'utf8'), sandbox);

const merged = {};
Object.assign(merged, dictionary, sandbox.window.NebulaDashDict || {}, sandbox.window.NebulaDashDict2 || {}, sandbox.window.NebulaSpaDict || {});
const AR_KEYS = Object.keys(merged);

// landing + standalone EN texts
const landingEn = new Set();
for (const page of ['index.html', 'protection.html', 'tickets.html', 'custom-commands.html']) {
  const html = fs.readFileSync(path.join(PUB, page), 'utf8');
  const re = /<([a-zA-Z0-9]+)[^>]*class="[^"]*lang-en[^"]*"[^>]*>([\s\S]*?)<\/\1>/g;
  let m;
  while ((m = re.exec(html))) {
    const t = m[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    if (t) landingEn.add(t);
  }
}
const LANDING_EN = [...landingEn];

const { SUPPORTED } = require(path.join(__dirname, '..', 'src', 'lang', 'locales.js'));
function ph(s) { return (String(s).match(/\{[^}]+\}/g) || []).sort().join('|'); }

let failures = 0;
for (const code of SUPPORTED) {
  if (code === 'EN' || code === 'AR') continue;
  const key = code.toLowerCase();
  const file = path.join(PUB, 'i18n-full', key + '.js');
  if (!fs.existsSync(file)) { console.log(code.padEnd(6), 'MISSING FILE'); failures++; continue; }
  const sb = { window: {} };
  vm.createContext(sb);
  vm.runInContext(fs.readFileSync(file, 'utf8'), sb);
  const full = sb.window.NebulaI18nFull || {};
  const ar = full[key] || {};
  const landing = (full.__landing || {})[key] || {};
  const missing = AR_KEYS.filter(k => !(k in ar));
  const extra = Object.keys(ar).filter(k => !(k in merged));
  const lMissing = LANDING_EN.filter(k => !(k in landing));
  const lExtra = Object.keys(landing).filter(k => !landingEn.has(k));
  let phMis = 0, empty = 0;
  for (const k of AR_KEYS) {
    const v = ar[k];
    if (v == null) continue;
    if (String(v).trim() === '') empty++;
    if (ph(v) !== ph(merged[k])) phMis++;
  }
  for (const k of LANDING_EN) {
    const v = landing[k];
    if (v == null) continue;
    if (String(v).trim() === '') empty++;
    if (ph(v) !== ph(k)) phMis++;
  }
  const total = AR_KEYS.length + LANDING_EN.length;
  const covered = (AR_KEYS.length - missing.length) + (LANDING_EN.length - lMissing.length);
  console.log(code.padEnd(6), (covered / total * 100).toFixed(1) + '%', 'missing:' + (missing.length + lMissing.length), 'extra:' + (extra.length + lExtra.length), 'phMis:' + phMis, 'empty:' + empty);
  if (missing.length || lMissing.length || extra.length || lExtra.length || phMis || empty) failures++;
}
console.log(failures ? ('FAILED locales: ' + failures) : 'ALL UI LOCALES COMPLETE (ar:' + AR_KEYS.length + ' landing:' + LANDING_EN.length + ')');
process.exit(failures ? 1 : 0);
