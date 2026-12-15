const E = require('./emojis');
const _dbMod = require('../database');
const db = _dbMod.db || _dbMod;

/**
 * التحقق من استحقاق الأوسمة التلقائية ومنحها للعضو
 * @param {string} userId
 */
function checkAndAwardAutoBadges(userId) {
  try {
    const user = db.prepare('SELECT xp, level, coins FROM users WHERE user_id = ?').get(userId);
    if (!user) return [];
    const awarded = [];
    if (Number(user.level || 0) >= 10) awarded.push(E.star + E.star + ' نجم متفاعل (Level 10+)');
    if (Number(user.coins || 0) >= 1000) awarded.push(E.economy + E.economy + ' ثري (1000+ Orbit)');
    return awarded;
  } catch {
    return [];
  }
}

module.exports = { checkAndAwardAutoBadges };
