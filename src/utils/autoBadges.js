const E = require('./emojis');
const _dbMod = require('../database');
const db = _dbMod.db || _dbMod;
const { evaluateAchievements, getAchievementsFor } = require('./achievements');

/**
 * التحقق من استحقاق الإنجازات/الأوسمة الدائمة ومنحها للعضو
 * @param {string} userId
 * @param {string|null} guildId
 */
function checkAndAwardAutoBadges(userId, guildId = null) {
  try {
    let gid = guildId;
    if (!gid) {
      const row = db.prepare('SELECT guild_id FROM users WHERE user_id = ? ORDER BY level DESC, coins DESC LIMIT 1').get(String(userId));
      gid = row?.guild_id || null;
    }
    if (gid) {
      evaluateAchievements(userId, gid, { force: true });
      return getAchievementsFor(userId, gid)
        .filter(a => a.unlocked)
        .map(a => `${a.icon} ${a.name} — ${a.description}${a.reward ? ` (+${a.reward} Orbit)` : ''}`);
    }
    const user = db.prepare('SELECT level, coins FROM users WHERE user_id = ? ORDER BY level DESC, coins DESC LIMIT 1').get(String(userId));
    if (!user) return [];
    const awarded = [];
    if (Number(user.level || 0) >= 5) awarded.push(E.star + E.star + ' نجم صاعد (Level 5+)');
    if (Number(user.coins || 0) >= 1000) awarded.push(E.economy + E.economy + ' مدخر (1000+ Orbit)');
    return awarded;
  } catch {
    return [];
  }
}

module.exports = { checkAndAwardAutoBadges };
