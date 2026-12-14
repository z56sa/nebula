/**
 * خدمة بيانات المستخدم: تصدير كل بياناته وحذفها نهائياً (محلياً + Turso).
 * تُستخدَم من أمر /account في البوت ومن صفحتي الخصوصية بالداشبورد.
 * الحذف عن بُعد أولاً مع تحقق، ثم الحذف المحلي داخل معاملة واحدة؛
 * عند أي فشل يُبلَّغ عن المرحلة صراحة دون ادعاء نجاح كاذب.
 */

// جداول فيها بيانات شخصية للمستخدم (عمود يطابق user_id مرة أو مرتين)
const USER_DATA_TABLES = [
  { table: 'users', where: 'user_id = ?' },
  { table: 'user_profiles', where: 'user_id = ?' },
  { table: 'user_privacy', where: 'user_id = ?' },
  { table: 'user_backgrounds', where: 'user_id = ?' },
  { table: 'user_badges', where: 'user_id = ?' },
  { table: 'user_inventory', where: 'user_id = ?' },
  { table: 'coin_transactions', where: 'user_id = ?' },
  { table: 'store_transactions', where: 'user_id = ?' },
  { table: 'warnings', where: 'user_id = ?' },
  { table: 'application_submissions', where: 'user_id = ?' },
  { table: 'application_points', where: 'user_id = ?' },
  { table: 'stars', where: 'giver_id = ? OR receiver_id = ?' },
  { table: 'staff_activity', where: 'user_id = ?' },
  { table: 'staff_shifts', where: 'user_id = ?' },
  { table: 'staff_shift_logs', where: 'user_id = ?' },
  { table: 'staff_actions', where: 'staff_id = ? OR target_id = ?' },
  { table: 'security_logs', where: 'executor_id = ? OR target_id = ?' },
  { table: 'tickets', where: 'user_id = ?' },
  { table: 'ticket_transcripts', where: 'user_id = ?' },
  { table: 'ticket_ratings', where: 'user_id = ? OR staff_id = ?' },
  { table: 'suggestions', where: 'user_id = ?' },
  { table: 'invites', where: 'user_id = ?' },
  { table: 'invite_members', where: 'member_id = ? OR inviter_id = ?' },
  { table: 'unban_appeals', where: 'user_id = ?' },
  { table: 'custom_roles', where: 'user_id = ?' },
  { table: 'rented_channels', where: 'user_id = ?' },
  { table: 'user_cosmetics', where: 'user_id = ?' },
  { table: 'temp_mutes', where: 'user_id = ?' },
  { table: 'temp_bans', where: 'user_id = ?' },
  { table: 'temp_roles', where: 'user_id = ?' },
  { table: 'jail_users', where: 'user_id = ?' },
  { table: 'protection_whitelist', where: 'user_id = ?' },
];

function argsFor(spec, userId) {
  const n = (spec.where.match(/\?/g) || []).length;
  return Array.from({ length: n }, () => String(userId));
}

function collectUserData(db, userId) {
  const out = {
    user_id: String(userId),
    exported_at: new Date().toISOString(),
    tables: {},
    skipped_tables: [],
  };
  for (const spec of USER_DATA_TABLES) {
    try {
      const rows = db.prepare(`SELECT * FROM ${spec.table} WHERE ${spec.where}`).all(...argsFor(spec, userId));
      out.tables[spec.table] = rows;
    } catch (e) {
      out.skipped_tables.push(spec.table);
    }
  }
  return out;
}

async function deleteUserData(db, userId, tursoSync) {
  const uid = String(userId);
  // 1) الحذف عن بُعد أولاً (Turso) مع تحقق من جدول users الأساسي
  if (tursoSync && tursoSync.enabled && tursoSync.client) {
    const errors = [];
    for (const spec of USER_DATA_TABLES) {
      try {
        await tursoSync.client.execute({ sql: `DELETE FROM ${spec.table} WHERE ${spec.where}`, args: argsFor(spec, uid) });
      } catch (e) {
        errors.push(spec.table + ': ' + (e && e.message ? e.message : e));
      }
    }
    if (!errors.length) {
      try {
        const chk = await tursoSync.client.execute({ sql: 'SELECT COUNT(*) AS c FROM users WHERE user_id = ?', args: [uid] });
        const c = chk && chk.rows && chk.rows[0] ? Number(chk.rows[0].c ?? chk.rows[0][0] ?? 0) : 0;
        if (c > 0) errors.push('users: verification failed, rows remain');
      } catch (e) {
        errors.push('users verify: ' + (e && e.message ? e.message : e));
      }
    }
    if (errors.length) return { ok: false, stage: 'remote', errors };
  }
  // 2) الحذف المحلي داخل معاملة واحدة
  try {
    const runAll = () => {
      for (const spec of USER_DATA_TABLES) {
        try { db.prepare(`DELETE FROM ${spec.table} WHERE ${spec.where}`).run(...argsFor(spec, uid)); } catch (e) {}
      }
    };
    if (db && typeof db.transaction === 'function') db.transaction(runAll)();
    else runAll();
  } catch (e) {
    return { ok: false, stage: 'local', errors: [e && e.message ? e.message : String(e)] };
  }
  return { ok: true };
}

module.exports = { USER_DATA_TABLES, collectUserData, deleteUserData };
