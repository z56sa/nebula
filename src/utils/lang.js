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
const metrics = require('./metrics');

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
  '../lang/dict-i18n-extra', // supplemental keys for every locale (post-release additions)
  '../lang/dict-i18n-extra2', // global-grade additions (cooldowns + onboarding)
  '../lang/dict-i18n-extra3', // onboarding quick-setup buttons + help card
  '../lang/dict-i18n-extra4', // Sprint 2: ticket form/canned/category/archive + member market + coin history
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

const _guildLangCache = new Map();
const GUILD_LANG_TTL = 30000;

function invalidateGuildLang(guildId) {
  try { _guildLangCache.delete(String(guildId)); } catch (e) {}
}

function getGuildLang(guildId) {
  try {
    if (!guildId) return 'EN';
    if (!db.getGuildSettings) return 'EN';
    const key = String(guildId);
    const cached = _guildLangCache.get(key);
    if (cached && cached.expires > Date.now()) {
      try { metrics.inc('cache_hits_total', { cache: 'guild_lang' }); } catch (e) {}
      return cached.lang;
    }
    try { metrics.inc('cache_misses_total', { cache: 'guild_lang' }); } catch (e) {}
    const settings = db.getGuildSettings(guildId) || {};
    let lang;
    // اختيار يدوي صريح من أمر اللغة أو لوحة التحكم
    if (Number(settings.bot_language_manual) === 1 && settings.bot_language) {
      lang = normalizeLang(settings.bot_language);
    } else {
      // وضع تلقائي: اتباع لغة السيرفر الأساسية في ديسكورد (إن وُجدت)
      try {
        const cli = global._nebulaClient;
        const guild = cli && cli.guilds && cli.guilds.cache ? cli.guilds.cache.get(key) : null;
        if (guild && guild.preferredLocale) lang = normalizeLang(guild.preferredLocale);
      } catch { /* ignore */ }
      if (!lang) {
        const raw = settings && settings.bot_language ? settings.bot_language : 'EN';
        lang = normalizeLang(raw);
      }
    }
    if (_guildLangCache.size > 5000) _guildLangCache.clear();
    _guildLangCache.set(key, { lang, expires: Date.now() + GUILD_LANG_TTL });
    return lang;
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

module.exports = { getGuildLang, invalidateGuildLang, t, normalizeLang, nativeName, isRTL, SUPPORTED, LOCALES, ALIASES };
