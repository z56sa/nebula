const _dbMod = require('../database');
const db = _dbMod.db || _dbMod;

// Permanent per-server achievements catalog. Rewards are paid once, ever.
const ACHIEVEMENTS = [
  { id: 'first_steps', name: 'الخطوات الأولى', description: 'الوصول إلى المستوى 5', icon: '🌟', reward: 100, check: s => s.level >= 5 },
  { id: 'rising_star', name: 'نجم صاعد', description: 'الوصول إلى المستوى 10', icon: '✨', reward: 250, check: s => s.level >= 10 },
  { id: 'veteran', name: 'المخضرم', description: 'الوصول إلى المستوى 25', icon: '🎖️', reward: 500, check: s => s.level >= 25 },
  { id: 'legend', name: 'أسطورة السيرفر', description: 'الوصول إلى المستوى 50', icon: '👑', reward: 1000, check: s => s.level >= 50 },
  { id: 'saver', name: 'المدخر', description: 'امتلاك 1,000 Orbit', icon: '🪙', reward: 100, check: s => s.coins >= 1000 },
  { id: 'rich', name: 'الثري', description: 'امتلاك 10,000 Orbit', icon: '💰', reward: 300, check: s => s.coins >= 10000 },
  { id: 'tycoon', name: 'قطب الأعمال', description: 'امتلاك 100,000 Orbit', icon: '🏦', reward: 1000, check: s => s.coins >= 100000 },
  { id: 'loyal', name: 'الوفي', description: 'سلسلة دخول يومي 7 أيام', icon: '🔥', reward: 150, check: s => s.streak >= 7 },
  { id: 'devoted', name: 'المخلص', description: 'سلسلة دخول يومي 30 يوم', icon: '💎', reward: 500, check: s => s.streak >= 30 },
  { id: 'social', name: 'اجتماعي', description: 'دعوة 5 أعضاء', icon: '🤝', reward: 200, check: s => s.invites >= 5 },
  { id: 'ambassador', name: 'السفير', description: 'دعوة 25 عضواً', icon: '📣', reward: 600, check: s => s.invites >= 25 },
  { id: 'gamer', name: 'لاعب', description: 'الفوز بأول لعبة', icon: '🎮', reward: 100, check: s => s.gameWins >= 1 },
  { id: 'champion', name: 'بطل الألعاب', description: 'الفوز بـ 25 لعبة', icon: '🏆', reward: 500, check: s => s.gameWins >= 25 },
  { id: 'lucky', name: 'محظوظ', description: 'الفوز بأول سحب', icon: '🎁', reward: 100, check: s => s.giveawayWins >= 1 },
  { id: 'lucky_legend', name: 'أسطورة الحظ', description: 'الفوز بـ 10 سحوبات', icon: '🍀', reward: 400, check: s => s.giveawayWins >= 10 },
  { id: 'support_hero', name: 'بطل الدعم', description: 'إغلاق 10 تذاكر دعم', icon: '🎫', reward: 300, check: s => s.ticketsClosed >= 10 },
  { id: 'popular', name: 'المشهور', description: 'الحصول على 10 نجوم', icon: '⭐', reward: 250, check: s => s.stars >= 10 }
];

const ACHIEVEMENT_MAP = new Map(ACHIEVEMENTS.map(a => [a.id, a]));
const _lastCheck = new Map();
const CHECK_THROTTLE_MS = 15000;

function safeNum(v) { return Number(v) || 0; }

function getAchievementStats(userId, guildId) {
  const stats = {
    level: 1, coins: 0, streak: 0, invites: 0, gameWins: 0,
    giveawayWins: 0, ticketsClosed: 0, stars: 0
  };
  if (!userId || !guildId) return stats;
  try {
    const user = db.prepare('SELECT level, coins, streak FROM users WHERE user_id = ? AND guild_id = ?').get(String(userId), String(guildId));
    if (user) {
      stats.level = Math.max(1, safeNum(user.level));
      stats.coins = Math.max(0, safeNum(user.coins));
      stats.streak = Math.max(0, safeNum(user.streak));
    }
  } catch (e) {}
  try {
    if (typeof _dbMod.getInvites === 'function') {
      const inv = _dbMod.getInvites(guildId, userId);
      stats.invites = Math.max(0, safeNum(inv?.total));
    }
  } catch (e) {}
  try {
    const r = db.prepare('SELECT COALESCE(SUM(wins), 0) AS w FROM game_stats WHERE guild_id = ? AND user_id = ?').get(String(guildId), String(userId));
    stats.gameWins = Math.max(0, safeNum(r?.w));
  } catch (e) {}
  try {
    const r = db.prepare('SELECT COUNT(*) AS c FROM giveaway_winners WHERE guild_id = ? AND user_id = ?').get(String(guildId), String(userId));
    stats.giveawayWins = Math.max(0, safeNum(r?.c));
  } catch (e) {}
  try {
    const r = db.prepare('SELECT COUNT(*) AS c FROM tickets WHERE guild_id = ? AND closed_by = ?').get(String(guildId), String(userId));
    const a = db.prepare('SELECT COUNT(*) AS c FROM ticket_archives WHERE guild_id = ? AND closed_by = ?').get(String(guildId), String(userId));
    const s = db.prepare('SELECT tickets_closed FROM staff_activity WHERE guild_id = ? AND user_id = ?').get(String(guildId), String(userId));
    stats.ticketsClosed = Math.max(safeNum(r?.c), safeNum(a?.c), safeNum(s?.tickets_closed));
  } catch (e) {}
  try {
    const r = db.prepare('SELECT COUNT(*) AS c FROM stars WHERE guild_id = ? AND receiver_id = ?').get(String(guildId), String(userId));
    stats.stars = Math.max(0, safeNum(r?.c));
  } catch (e) {}
  return stats;
}

/**
 * Evaluate and permanently award every achievement the member now qualifies for.
 * @returns {Array} newly awarded achievement definitions (with awardedAt)
 */
function evaluateAchievements(userId, guildId, opts = {}) {
  if (!userId || !guildId) return [];
  const key = `${guildId}:${userId}`;
  const now = Date.now();
  if (!opts.force) {
    const last = _lastCheck.get(key) || 0;
    if (now - last < CHECK_THROTTLE_MS) return [];
  }
  _lastCheck.set(key, now);
  if (_lastCheck.size > 5000) {
    for (const [k, t] of _lastCheck) {
      if (now - t > CHECK_THROTTLE_MS * 4) _lastCheck.delete(k);
    }
  }
  try {
    const stats = getAchievementStats(userId, guildId);
    let owned = new Set();
    try { owned = new Set(_dbMod.getUserAchievements(userId, guildId).map(r => String(r.achievement_id))); } catch (e) {}
    const newly = [];
    for (const ach of ACHIEVEMENTS) {
      if (owned.has(ach.id)) continue;
      if (!ach.check(stats)) continue;
      const res = _dbMod.awardAchievement(userId, guildId, ach.id, ach.reward, { stats });
      if (res && res.awarded) newly.push({ ...ach, rewardCoins: res.rewardCoins });
    }
    return newly;
  } catch (e) {
    return [];
  }
}

function getAchievementsFor(userId, guildId) {
  let rows = [];
  try { rows = _dbMod.getUserAchievements(userId, guildId); } catch (e) {}
  const owned = new Map(rows.map(r => [String(r.achievement_id), r]));
  return ACHIEVEMENTS.map(ach => {
    const row = owned.get(ach.id);
    return {
      ...ach,
      unlocked: !!row,
      awarded_at: row ? Number(row.awarded_at || 0) : 0
    };
  });
}

module.exports = { ACHIEVEMENTS, ACHIEVEMENT_MAP, getAchievementStats, evaluateAchievements, getAchievementsFor };
