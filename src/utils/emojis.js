/**
 * Central custom-emoji registry (Discord Application Emojis).
 * Data file: src/emojis.json — { "nb_online": "<:nb_online:123456789012345678>", ... }
 * Drop the real file at src/emojis.json (or project root emojis.json) and every
 * E.* reference lights up with the real custom emoji — no code changes needed.
 * Missing entries fall back to a Unicode emoji so messages never break.
 */
const fs = require('fs');
const path = require('path');

const FALLBACKS = {
  online: '🟢', idle: '🟡', dnd: '🔴', offline: '⚫', success: '✅', error: '❌',
  warn: '⚠️', info: 'ℹ️', moderation: '🔨', ban: '🚫', kick: '👢', mute: '🔇',
  timeout: '⏳', lock: '🔒', unlock: '🔓', shield: '🛡️', ticket: '🎫',
  trophy: '🏆', star: '⭐', giveaway: '🎁', party: '🎉', economy: '💰',
  bank: '🏦', wallet: '💳', music: '🎵', voice: '🎤', welcome: '👋',
  logout: '🚪', stats: '📊', logs: '📜', applications: '📝', suggestions: '💡',
  invite: '🔗', colors: '🎨', general: '⚙️', bot: '🤖', megaphone: '📢',
  textchannels: '💬', search: '🔍', plus: '➕', minus: '➖', trash: '🗑️',
  send: '📩', mail: '📨', autoroles: '🏅', user: '👤', members: '👥',
  avatar: '🖼️', home: '🏠', clock: '⏰', bell: '🔔', eye: '👁️',
  rocket: '🚀', fun: '🎮', dice: '🎲', refresh: '🔄', pin: '📌',
  copy: '📋', language: '🌐', speed: '⚡', heart: '❤️', calendar: '📅',
  folder: '📁', target: '🎯', point: '👉', edit: '✏️', roleshop: '🛒',
  download: '⬇️', upload: '⬆️', save: '💾', levelup: '🔼',
};

function loadRaw() {
  const candidates = [
    path.join(__dirname, '..', 'emojis.json'),
    path.join(__dirname, '..', '..', 'emojis.json'),
  ];
  for (const p of candidates) {
    try {
      const data = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (data && typeof data === 'object') return data;
    } catch (e) { /* fall through to next candidate / fallbacks */ }
  }
  return {};
}

const RAW = loadRaw();

/**
 * Returns a discord.js emoji resolvable object { id, name, animated }
 * for buttons / select-menu options. Falls back to a Unicode emoji name.
 */
function parse(name) {
  const clean = String(name || '').replace(/^nb_/, '');
  const raw = RAW['nb_' + clean] || RAW[clean];
  if (typeof raw === 'string') {
    const m = raw.match(/^<(a?):([^:>]+):(\d+)>$/);
    if (m) return { id: m[3], name: m[2], animated: m[1] === 'a' };
  }
  return { name: FALLBACKS[clean] || clean };
}

const E = { parse };
for (const name of Object.keys(FALLBACKS)) {
  const raw = RAW['nb_' + name] || RAW[name];
  E[name] = (typeof raw === 'string' && raw) ? raw : FALLBACKS[name];
}

module.exports = E;
module.exports.E = E;
module.exports.FALLBACKS = FALLBACKS;
module.exports.parse = parse;
