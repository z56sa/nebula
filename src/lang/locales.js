/**
 * سجل اللغات الموحد — مصدر واحد يستخدمه:
 *  - أمر اللغة في الديسكورد (set-language / set language)
 *  - إعداد لغة البوت في الداشبورد
 *  - utils/lang.js (التطبيع والترجمة)
 * القيم المخزنة في guild_settings.bot_language هي نفس رموز هذا السجل.
 */
const LOCALES = [
  { code: 'EN',    native: 'English',            flag: '🇺🇸' },
  { code: 'FR',    native: 'Français',           flag: '🇫🇷' },
  { code: 'ES',    native: 'Español',            flag: '🇪🇸' },
  { code: 'DE',    native: 'Deutsch',            flag: '🇩🇪' },
  { code: 'TR',    native: 'Türkçe',             flag: '🇹🇷' },
  { code: 'AR',    native: 'العربية',             flag: '🇸🇦', rtl: true },
  { code: 'PT',    native: 'Português',          flag: '🇵🇹' },
  { code: 'PT-BR', native: 'Português (BR)',     flag: '🇧🇷' },
  { code: 'IT',    native: 'Italiano',           flag: '🇮🇹' },
  { code: 'NL',    native: 'Nederlands',         flag: '🇳🇱' },
  { code: 'BG',    native: 'български',          flag: '🇧🇬' },
  { code: 'CS',    native: 'Čeština',            flag: '🇨🇿' },
  { code: 'DA',    native: 'Dansk',              flag: '🇩🇰' },
  { code: 'EL',    native: 'Ελληνικά',           flag: '🇬🇷' },
  { code: 'FI',    native: 'Suomi',              flag: '🇫🇮' },
  { code: 'HI',    native: 'हिन्दी',              flag: '🇮🇳' },
  { code: 'HR',    native: 'Hrvatski',           flag: '🇭🇷' },
  { code: 'HU',    native: 'Magyar',             flag: '🇭🇺' },
  { code: 'JA',    native: '日本語',              flag: '🇯🇵' },
  { code: 'KO',    native: '한국어',              flag: '🇰🇷' },
  { code: 'LT',    native: 'Lietuvių',           flag: '🇱🇹' },
  { code: 'NO',    native: 'Norsk',              flag: '🇳🇴' },
  { code: 'PL',    native: 'Polski',             flag: '🇵🇱' },
  { code: 'RO',    native: 'Română',             flag: '🇷🇴' },
  { code: 'RU',    native: 'Русский',            flag: '🇷🇺' },
  { code: 'SV',    native: 'Svenska',            flag: '🇸🇪' },
  { code: 'TH',    native: 'ไทย',                flag: '🇹🇭' },
  { code: 'UK',    native: 'Українська',         flag: '🇺🇦' },
  { code: 'VI',    native: 'Tiếng Việt',         flag: '🇻🇳' },
  { code: 'ZH-CN', native: '简体中文',             flag: '🇨🇳' },
  { code: 'ZH-TW', native: '繁體中文',             flag: '🇹🇼' },
  { code: 'FA',    native: 'فارسی',              flag: '🇮🇷', rtl: true },
  { code: 'HE',    native: 'עברית',              flag: '🇮🇱', rtl: true },
  { code: 'KU',    native: 'کوردی (سۆرانی)',      flag: '', rtl: true },
  { code: 'SR',    native: 'Српски',             flag: '🇷🇸' },
  { code: 'SK',    native: 'Slovenčina',         flag: '🇸🇰' },
  { code: 'FIL',   native: 'Filipino',           flag: '🇵🇭' },
];

const SUPPORTED = LOCALES.map(l => l.code);
const RTL_CODES = LOCALES.filter(l => l.rtl).map(l => l.code);

function localeByCode(code) {
  return LOCALES.find(l => l.code === code) || null;
}

module.exports = { LOCALES, SUPPORTED, RTL_CODES, localeByCode };
