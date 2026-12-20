const { LOCALES } = require('../lang/locales');

// رموز لغات رسالة التحذير (نفس لغات البوت الـ37) بصيغة lowercase
const NOTICE_LANG_CODES = LOCALES.map(l => l.code.toLowerCase());
const _NOTICE_LANG_SET = new Set(NOTICE_LANG_CODES);
const _NOTICE_LANG_ALIASES = {
  'pt-br': 'pt-br', 'zh-cn': 'zh-cn', 'zh-tw': 'zh-tw', 'fil': 'fil',
  'tl': 'fil', 'fil-ph': 'fil', 'nb': 'no', 'nn': 'no', 'ckb': 'ku',
  'he-il': 'he', 'en-us': 'en', 'en-gb': 'en', 'ar-sa': 'ar', 'ar-eg': 'ar',
  'es-es': 'es', 'es-419': 'es', 'pt-pt': 'pt', 'zh-hans': 'zh-cn',
  'zh-sg': 'zh-cn', 'zh-hant': 'zh-tw', 'zh-hk': 'zh-tw', 'zh-mo': 'zh-tw',
  'sr-rs': 'sr', 'sr-latn': 'sr',
};

function normalizeNoticeLang(value) {
  const s = String(value || '').trim().toLowerCase().replace(/_/g, '-');
  if (!s) return 'en';
  if (_NOTICE_LANG_SET.has(s)) return s;
  if (_NOTICE_LANG_ALIASES[s]) return _NOTICE_LANG_ALIASES[s];
  const base = s.split('-')[0];
  if (_NOTICE_LANG_ALIASES[base]) return _NOTICE_LANG_ALIASES[base];
  if (_NOTICE_LANG_SET.has(base)) return base;
  return 'en';
}

module.exports = { NOTICE_LANG_CODES, normalizeNoticeLang };
