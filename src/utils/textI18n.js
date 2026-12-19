/**
 * Runtime localization for legacy hardcoded Arabic strings.
 *
 * The bot historically contains Arabic literals scattered across commands and
 * events. New code should keep using t(lang, key). This helper lets older
 * strings be translated without rewriting every call site into a dictionary
 * key: the Arabic source text itself is the lookup key.
 *
 * The active language is carried with AsyncLocalStorage and is set once by the
 * event handler for every Discord event (guild / interaction locale).
 */
const { AsyncLocalStorage } = require('node:async_hooks');
const { getGuildLang, normalizeLang } = require('./lang');
const TABLE = require('../lang/dict-runtime');

const als = new AsyncLocalStorage();

function applyVars(text, vars) {
  if (!vars || typeof vars !== 'object') return text;
  return text.replace(/\{([A-Za-z0-9_]+)\}/g, (m, name) => (
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : m
  ));
}

/**
 * Translate a hardcoded Arabic string using the current event language.
 * Unknown strings are returned untouched (Arabic remains the safe fallback).
 * Leading/trailing whitespace is preserved so concatenated emoji prefixes keep
 * their original spacing.
 */
function tr(text, vars) {
  if (typeof text !== 'string' || !text) return text;
  const lang = (als.getStore() || {}).lang || 'AR';
  if (lang === 'AR') return applyVars(text, vars);
  const lead = (text.match(/^\s*/) || [''])[0];
  const trail = (text.match(/\s*$/) || [''])[0];
  const core = text.slice(lead.length, text.length - trail.length);
  if (!core) return text;
  const entry = TABLE[core];
  const translated = entry && (entry[lang.toLowerCase()] || entry[lang]);
  if (!translated) return applyVars(text, vars);
  return lead + applyVars(translated, vars) + trail;
}

function resolveGuildId(ctx) {
  if (!ctx || typeof ctx !== 'object') return null;
  if (ctx.guildId) return ctx.guildId;
  if (ctx.preferredLocale && ctx.id) return ctx.id; // Guild object (guildCreate/update, etc.)
  const guild = ctx.guild
    || (ctx.member && ctx.member.guild)
    || (ctx.message && (ctx.message.guild || ctx.message.guildId))
    || (ctx.channel && ctx.channel.guild)
    || (ctx.reaction && ctx.reaction.message && (ctx.reaction.message.guild || ctx.reaction.message.guildId));
  return (guild && (guild.id || (typeof guild === 'string' ? guild : null))) || null;
}

function withLang(langOrGuildId, fn) {
  let lang = 'AR';
  try {
    if (typeof langOrGuildId === 'string' && langOrGuildId) {
      lang = /^\d{5,}$/.test(langOrGuildId)
        ? getGuildLang(langOrGuildId)
        : normalizeLang(langOrGuildId);
    }
  } catch (e) { /* keep Arabic fallback */ }
  return als.run({ lang }, fn);
}

/** Wrap an event execution with the language of its guild/interaction. */
function withLangForContext(ctx, fn) {
  try {
    const guildId = resolveGuildId(ctx);
    if (guildId) return withLang(guildId, fn);
    const locale = ctx && (ctx.locale || ctx.guildLocale || ctx.preferredLocale || (ctx.guild && ctx.guild.preferredLocale));
    if (locale) return withLang(locale, fn);
  } catch (e) { /* fall through */ }
  return fn();
}

module.exports = { tr, withLang, withLangForContext, getCurrentLang: () => (als.getStore() || {}).lang || 'AR' };
