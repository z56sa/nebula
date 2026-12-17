/**
 * مساعد لغات البوت الموحد (37 لغة — انظر lang/locales.js):
 * - لغة السيرفر تأتي من guild_settings.bot_language (نفس عمود أمر LANGUAGE والداشبورد).
 * - normalizeLang يقبل رموز Discord locale (en-US, pt-BR, zh-TW, nb, fil-PH...)
 *   ويعيد الرمز القياسي المخزن، وغير المعروف يسقط إلى EN.
 * - t() يبحث في لغة السيرفر، ثم الإنجليزية، ثم المفتاح نفسه.
 *
 * Usage:
 *   const { getGuildLang, t, normalizeLang, nativeName } = require('../../utils/lang');
 */
const db = require('../database');
const { LOCALES, SUPPORTED, RTL_CODES, localeByCode } = require('../lang/locales');
const E = require('./emojis');

const ALIASES = {
  NB: 'NO', NN: 'NO',
  CKB: 'KU',
  'FIL-PH': 'FIL', TL: 'FIL',
  'HE-IL': 'HE',
  'SR-LATN': 'SR', 'SR-RS': 'SR', 'SR-ME': 'SR',
  'ZH-HANS': 'ZH-CN', 'ZH-SG': 'ZH-CN', 'ZH-MY': 'ZH-CN',
  'ZH-HANT': 'ZH-TW', 'ZH-HK': 'ZH-TW', 'ZH-MO': 'ZH-TW',
  'ES-419': 'ES', 'ES-ES': 'ES',
  'PT-PT': 'PT',
  'EN-US': 'EN', 'EN-GB': 'EN',
  'AR-EG': 'AR', 'AR-SA': 'AR',
  'NO-NO': 'NO', 'NB-NO': 'NO',
};

function normalizeLang(value) {
  if (!value) return 'EN';
  const s = String(value).trim().toUpperCase().replace(/_/g, '-');
  if (ALIASES[s]) return ALIASES[s];
  if (SUPPORTED.includes(s)) return s;
  const base = s.split('-')[0];
  if (ALIASES[base]) return ALIASES[base];
  if (SUPPORTED.includes(base)) return base;
  return 'EN';
}

function nativeName(code) {
  const l = localeByCode(normalizeLang(code));
  return l ? l.native : normalizeLang(code);
}

function isRTL(code) {
  return RTL_CODES.includes(normalizeLang(code));
}

// Category dictionaries are merged here (each category owns its file).
function loadPart(path) {
  try {
    return require(path) || {};
  } catch {
    return {};
  }
}

const PARTS = [
  '../lang/dictionary', // economy + common + suggest (core)
  '../lang/dict-general',
  '../lang/dict-moderation',
  '../lang/dict-tickets',
  '../lang/dict-admin',
  '../lang/dict-events',
  '../lang/dict-games',
  '../lang/dict-i18n-core', // core keys translated for the remaining locales
];

const dict = {};
for (const code of SUPPORTED) dict[code] = {};
for (const partPath of PARTS) {
  const part = loadPart(partPath);
  for (const code of SUPPORTED) {
    const table = part[code.toLowerCase()] || part[code];
    if (table && typeof table === 'object') Object.assign(dict[code], table);
  }
}
// Full per-locale dictionaries (src/lang/full/<code>.js) override the core file.
for (const code of SUPPORTED) {
  const full = loadPart('../lang/full/' + code.toLowerCase());
  const table = full[code.toLowerCase()] || full[code];
  if (table && typeof table === 'object') Object.assign(dict[code], table);
}
dict.en = dict.EN;
dict.ar = dict.AR;

function getGuildLang(guildId) {
  try {
    if (!guildId) return 'EN';
    if (!db.getGuildSettings) return 'EN';
    const settings = db.getGuildSettings(guildId);
    const raw = settings && settings.bot_language ? settings.bot_language : 'EN';
    return normalizeLang(raw);
  } catch {
    return 'EN';
  }
}

function t(langOrGuildId, key, vars) {
  let lang = 'EN';
  const raw = String(langOrGuildId || '');
  if (/^\d{5,}$/.test(raw)) {
    lang = getGuildLang(raw);
  } else {
    lang = normalizeLang(raw);
  }
  const table = dict[lang] || {};
  let text = table[key];
  if (text == null) text = (dict.EN || {})[key];
  if (text == null) text = key;
  if (vars && typeof vars === 'object') {
    for (const [name, value] of Object.entries(vars)) {
      text = text.split('{' + name + '}').join(String(value));
    }
  }
  if (typeof text === 'string' && text.indexOf('{{E:') !== -1) {
    text = text.replace(/\{\{E:([a-z]+)\}\}/g, (m, n) => E[n] || m);
  }
  return text;
}

module.exports = { getGuildLang, t, normalizeLang, nativeName, isRTL, SUPPORTED, LOCALES, ALIASES };
