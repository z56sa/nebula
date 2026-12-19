/**
 * Applies Discord command localizations (description_localizations, name_localizations
 * for choices/context menus) from the generated map in src/lang/discord-command-locales.js.
 * The base command text stays untouched; every Discord-supported locale gets a localized
 * string so users worldwide see commands in their client language.
 */
const LOCALIZATION_MAP = require('../lang/discord-command-locales');

const LIMIT_COMMAND_DESC = 100;
const LIMIT_OPTION_DESC = 100;
const LIMIT_CHOICE_NAME = 100;
const LIMIT_CONTEXT_NAME = 32;

function truncateText(text, max) {
  if (text.length <= max) return text;
  if (max <= 1) return text.slice(0, max);
  let cut = text.slice(0, max - 1);
  // لا تقطع داخل وسم إيموجي ديسكورد مثل <:name:id>
  const lt = cut.lastIndexOf('<');
  const gt = cut.lastIndexOf('>');
  if (lt > gt) cut = cut.slice(0, lt);
  return cut.trimEnd() + '…';
}

function buildLocMap(source, maxLen) {
  if (typeof source !== 'string' || !source) return null;
  const map = LOCALIZATION_MAP[source];
  if (!map || typeof map !== 'object') return null;
  const out = {};
  for (const [locale, value] of Object.entries(map)) {
    if (typeof value !== 'string' || !value.trim()) continue;
    out[locale] = truncateText(value, maxLen);
  }
  return Object.keys(out).length ? out : null;
}

function applyOptionLocalizations(options) {
  if (!Array.isArray(options)) return;
  for (const opt of options) {
    if (!opt || typeof opt !== 'object') continue;
    if (typeof opt.description === 'string') {
      const loc = buildLocMap(opt.description, LIMIT_OPTION_DESC);
      if (loc) opt.description_localizations = loc;
    }
    if (Array.isArray(opt.choices)) {
      for (const choice of opt.choices) {
        if (!choice || typeof choice.name !== 'string') continue;
        const loc = buildLocMap(choice.name, LIMIT_CHOICE_NAME);
        if (loc) choice.name_localizations = loc;
      }
    }
    if (Array.isArray(opt.options)) applyOptionLocalizations(opt.options);
  }
}

function applyCommandLocalizations(payload) {
  if (!payload || typeof payload !== 'object') return payload;
  // Context menu commands (USER=2, MESSAGE=3) only have a name
  if (payload.type === 2 || payload.type === 3) {
    if (typeof payload.name === 'string') {
      const loc = buildLocMap(payload.name, LIMIT_CONTEXT_NAME);
      if (loc) payload.name_localizations = loc;
    }
    return payload;
  }
  if (typeof payload.description === 'string') {
    const loc = buildLocMap(payload.description, LIMIT_COMMAND_DESC);
    if (loc) payload.description_localizations = loc;
  }
  if (Array.isArray(payload.options)) applyOptionLocalizations(payload.options);
  return payload;
}

module.exports = { applyCommandLocalizations, buildLocMap };
