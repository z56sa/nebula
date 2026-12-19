const { tr: __tr } = require('./textI18n');
const fs = require('fs');
const path = require('path');
const _dbMod = require('../database');
const rawDb = _dbMod.db || _dbMod;
const backgrounds = require('../data/shopBackgrounds');

let _badgesCache = null;
function getBackgroundCatalog() {
  return Array.isArray(backgrounds) ? backgrounds : [];
}

function getBadgeCatalog() {
  if (_badgesCache) return _badgesCache;
  try {
    const p = path.join(__dirname, '..', 'dashboard', 'public', 'badges', 'badges.json');
    const data = JSON.parse(fs.readFileSync(p, 'utf8'));
    _badgesCache = (Array.isArray(data) ? data : []).map(b => ({
      id: String(b.id),
      name: String(b.name || b.id).replace(/^وسام\s*/, '').trim(),
      desc: String(b.desc || ''),
      price: Number(b.price) || 0,
      category: String(b.category || 'misc')
    }));
  } catch (e) {
    _badgesCache = [];
  }
  return _badgesCache;
}

function getBalance(userId) {
  try {
    if (_dbMod.isUnlimitedGold && _dbMod.isUnlimitedGold(userId)) return 999999999999999;
    const row = rawDb.prepare('SELECT SUM(coins) AS total FROM users WHERE user_id = ?').get(String(userId));
    return Number(row?.total || 0);
  } catch (e) { return 0; }
}

function _syncProfileWallpaper(userId, wallpaper) {
  try {
    rawDb.prepare('CREATE TABLE IF NOT EXISTS user_profiles (user_id TEXT PRIMARY KEY, wallpaper_url TEXT)').run();
    try { rawDb.prepare('ALTER TABLE user_profiles ADD COLUMN wallpaper_url TEXT').run(); } catch (e) {}
    rawDb.prepare('INSERT INTO user_profiles (user_id, wallpaper_url) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET wallpaper_url = excluded.wallpaper_url').run(String(userId), wallpaper);
  } catch (e) {}
}

function _spendInTransaction(userId, price) {
  const unlimited = _dbMod.isUnlimitedGold && _dbMod.isUnlimitedGold(userId);
  if (unlimited || price <= 0) return { ok: true, unlimited: !!unlimited, row: null };
  const row = rawDb.prepare('SELECT SUM(coins) AS total FROM users WHERE user_id = ?').get(String(userId));
  const balance = Number(row?.total || 0);
  if (balance < price) return { ok: false, error: 'رصيدك غير كافٍ لهذا الشراء.' };
  const rows = rawDb.prepare('SELECT * FROM users WHERE user_id = ? AND coins > 0 ORDER BY coins DESC').all(String(userId));
  if (!rows.length) return { ok: false, error: __tr('لا يوجد رصيد كافٍ لخصم المبلغ.') };
  let remaining = Math.floor(Number(price) || 0);
  let lastRow = null;
  for (const r of rows) {
    if (remaining <= 0) break;
    const available = Math.max(0, Number(r.coins) || 0);
    const take = Math.min(available, remaining);
    if (take <= 0) continue;
    rawDb.prepare('UPDATE users SET coins = coins - ? WHERE user_id = ? AND guild_id = ?').run(take, String(userId), r.guild_id);
    const updatedRow = rawDb.prepare('SELECT * FROM users WHERE user_id = ? AND guild_id = ?').get(String(userId), r.guild_id) || null;
    try {
      rawDb.prepare('INSERT INTO coin_transactions (user_id, guild_id, source, amount, balance_after, note) VALUES (?, ?, ?, ?, ?, ?)')
        .run(String(userId), r.guild_id, 'shop_buy', -take, updatedRow?.coins || 0, 'shop purchase');
    } catch (e) {}
    try { if (_dbMod.tursoSync?.queueUserSync && updatedRow) _dbMod.tursoSync.queueUserSync(updatedRow); } catch (e) {}
    lastRow = updatedRow;
    remaining -= take;
  }
  if (remaining > 0) return { ok: false, error: __tr('لا يوجد رصيد كافٍ لخصم المبلغ.') };
  return { ok: true, balance: balance - Math.floor(Number(price) || 0), row: lastRow };
}

function _syncRow(table, pk, row) {
  try { if (row && _dbMod.tursoSync?.queueTableRowSync) _dbMod.tursoSync.queueTableRowSync(table, pk, row); } catch (e) {}
}

function purchaseBackground(userId, guildId, backgroundId) {
  const item = getBackgroundCatalog().find(b => b.id === String(backgroundId));
  if (!item) return { ok: false, error: 'الخلفية غير موجودة.' };
  try {
    if (_dbMod.hasBackground(userId, item.id)) return { ok: false, error: 'أنت تملك هذه الخلفية بالفعل.' };
    const price = Math.max(0, Number(item.price) || 0);
    const result = rawDb.transaction(() => {
      const pay = _spendInTransaction(userId, price);
      if (!pay.ok) return pay;
      const purchasedAt = Date.now();
      rawDb.prepare('INSERT INTO user_backgrounds (user_id, background_id, purchased_at) VALUES (?, ?, ?)').run(String(userId), item.id, purchasedAt);
      return { ok: true, newBalance: pay.unlimited ? 999999999999999 : pay.balance, purchasedAt };
    })();
    if (result.ok) {
      _syncRow('user_backgrounds', ['user_id', 'background_id'], { user_id: String(userId), background_id: item.id, purchased_at: result.purchasedAt });
      try { _dbMod.setWallpaper(userId, guildId, item.wallpaper); } catch (e) {}
      _syncProfileWallpaper(userId, item.wallpaper);
    }
    return { ...result, item };
  } catch (e) {
    return { ok: false, error: 'تعذر إتمام الشراء: ' + e.message };
  }
}

function equipBackground(userId, guildId, backgroundId) {
  const item = getBackgroundCatalog().find(b => b.id === String(backgroundId));
  if (!item) return { ok: false, error: 'الخلفية غير موجودة.' };
  if (!_dbMod.hasBackground(userId, item.id)) return { ok: false, error: 'أنت لا تملك هذه الخلفية.' };
  try {
    _dbMod.setWallpaper(userId, guildId, item.wallpaper);
    _syncProfileWallpaper(userId, item.wallpaper);
    return { ok: true, item };
  } catch (e) { return { ok: false, error: 'تعذر تجهيز الخلفية.' }; }
}

function unequipBackground(userId, guildId) {
  try {
    _dbMod.setWallpaper(userId, guildId, 'default');
    _syncProfileWallpaper(userId, 'default');
    return { ok: true };
  } catch (e) { return { ok: false, error: 'تعذر إزالة الخلفية.' }; }
}

function purchaseBadge(userId, guildId, badgeId) {
  const item = getBadgeCatalog().find(b => b.id === String(badgeId));
  if (!item) return { ok: false, error: 'الوسام غير موجود.' };
  try {
    if (_dbMod.hasBadge(userId, item.id)) return { ok: false, error: 'أنت تملك هذا الوسام بالفعل.' };
    const price = Math.max(0, Number(item.price) || 0);
    const result = rawDb.transaction(() => {
      const pay = _spendInTransaction(userId, price);
      if (!pay.ok) return pay;
      const acquiredAt = Date.now();
      rawDb.prepare('INSERT INTO user_badges (user_id, badge_id, equipped, acquired_at) VALUES (?, ?, 0, ?)').run(String(userId), item.id, acquiredAt);
      return { ok: true, newBalance: pay.unlimited ? 999999999999999 : pay.balance, acquiredAt };
    })();
    if (result.ok) {
      _syncRow('user_badges', ['user_id', 'badge_id'], { user_id: String(userId), badge_id: item.id, equipped: 0, acquired_at: result.acquiredAt });
    }
    return { ...result, item };
  } catch (e) {
    return { ok: false, error: 'تعذر إتمام الشراء: ' + e.message };
  }
}

function equipBadge(userId, badgeId) {
  const item = getBadgeCatalog().find(b => b.id === String(badgeId));
  if (!item) return { ok: false, error: 'الوسام غير موجود.' };
  if (!_dbMod.hasBadge(userId, item.id)) return { ok: false, error: 'أنت لا تملك هذا الوسام.' };
  const equippedNow = _dbMod.getEquippedBadgeIds(userId);
  if (!equippedNow.includes(item.id) && equippedNow.length >= 3) {
    return { ok: false, error: 'الحد الأقصى 3 أوسمة مجهزة — أزل وساماً أولاً.' };
  }
  _dbMod.setBadgeEquipped(userId, item.id, true);
  return { ok: true, item, equippedIds: _dbMod.getEquippedBadgeIds(userId) };
}

function unequipBadge(userId, badgeId) {
  const item = getBadgeCatalog().find(b => b.id === String(badgeId));
  if (!item) return { ok: false, error: 'الوسام غير موجود.' };
  if (!_dbMod.hasBadge(userId, item.id)) return { ok: false, error: 'هذا الوسام غير مملوك.' };
  _dbMod.setBadgeEquipped(userId, item.id, false);
  return { ok: true, item, equippedIds: _dbMod.getEquippedBadgeIds(userId) };
}

module.exports = {
  getBackgroundCatalog,
  getBadgeCatalog,
  getBalance,
  purchaseBackground,
  equipBackground,
  unequipBackground,
  purchaseBadge,
  equipBadge,
  unequipBadge
};
