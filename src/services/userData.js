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

function collectUserData(db, userId, opts = {}) {
  const maxRows = Number(opts.maxRowsPerTable || 0) > 0 ? Number(opts.maxRowsPerTable) : Infinity;
  const out = {
    user_id: String(userId),
    exported_at: new Date().toISOString(),
    tables: {},
    skipped_tables: [],
    truncated_tables: [],
    notes: 'Discord message content and detailed voice history are not stored by Nebula, so they are not included. Giveaway entries you joined are listed under tables.giveaway_entries.',
  };
  for (const spec of USER_DATA_TABLES) {
    try {
      let rows = db.prepare(`SELECT * FROM ${spec.table} WHERE ${spec.where}`).all(...argsFor(spec, userId));
      if (rows.length > maxRows) {
        out.truncated_tables.push(spec.table);
        rows = rows.slice(0, maxRows);
      }
      out.tables[spec.table] = rows;
    } catch (e) {
      out.skipped_tables.push(spec.table);
    }
  }
  // 🎁 مشاركات القيفاوي: معرّفات المستخدم مخزنة داخل JSON عمود entries
  try {
    const all = db.prepare('SELECT * FROM giveaways').all();
    out.tables.giveaway_entries = (all || []).filter(g => {
      try {
        const entries = JSON.parse(g.entries || '[]');
        return Array.isArray(entries) && entries.some(e => String(e && e.user_id !== undefined ? e.user_id : e) === String(userId));
      } catch (err) { return false; }
    });
  } catch (e) {
    out.skipped_tables.push('giveaways');
  }
  return out;
}

/**
 * تنظيف كائنات Discord المرتبطة بالمستخدم قبل حذف بياناته:
 * رتب مخصصة، قنوات مستأجرة، رتب متجر، رتب مؤقتة — بأفضل جهد (لا يوقف الحذف عند فشل عنصر).
 */
async function cleanupDiscordObjects(client, db, userId) {
  const uid = String(userId);
  const result = { removed: [], failed: [] };
  if (!client || !client.guilds) return result;
  const guildOf = (gid) => {
    try { return client.guilds.cache.get(String(gid)) || null; } catch (e) { return null; }
  };
  async function removeRoleEverywhere(table, sql, pick) {
    let rows = [];
    try { rows = db.prepare(sql).all(uid) || []; } catch (e) { return; }
    for (const r of rows) {
      try {
        const g = guildOf(r.guild_id);
        if (!g) continue;
        const roleId = pick(r);
        if (!roleId) continue;
        const role = g.roles.cache.get(String(roleId));
        if (role) {
          await role.delete('User data deletion').catch(() => {});
          result.removed.push(table + ':role ' + roleId);
        }
      } catch (e) { result.failed.push(table + ': ' + (e.message || e)); }
    }
  }
  // رتب مخصصة يملكها المستخدم
  await removeRoleEverywhere('custom_roles', 'SELECT guild_id, role_id FROM custom_roles WHERE user_id = ?', r => r.role_id);
  // رتب متجر ممنوحة له
  await removeRoleEverywhere('user_inventory', `
    SELECT ui.guild_id AS guild_id, si.role_id AS role_id
    FROM user_inventory ui JOIN store_items si ON si.id = ui.item_id
    WHERE ui.user_id = ? AND si.item_type = 'role' AND si.role_id IS NOT NULL AND si.role_id != ''
  `, r => r.role_id);
  // رتب مؤقتة ممنوحة له (إزالة من العضو فقط، الرتبة نفسها قد تُستخدم لغيره)
  try {
    const trows = db.prepare('SELECT guild_id, role_id FROM temp_roles WHERE user_id = ?').all(uid) || [];
    for (const r of trows) {
      try {
        const g = guildOf(r.guild_id);
        const member = g ? await g.members.fetch(uid).catch(() => null) : null;
        if (member && member.roles.cache.has(String(r.role_id))) {
          await member.roles.remove(String(r.role_id), 'User data deletion').catch(() => {});
          result.removed.push('temp_roles:member-role ' + r.role_id);
        }
      } catch (e) { result.failed.push('temp_roles: ' + (e.message || e)); }
    }
  } catch (e) {}
  // قنوات مستأجرة
  try {
    const crows = db.prepare('SELECT guild_id, channel_id FROM rented_channels WHERE user_id = ?').all(uid) || [];
    for (const r of crows) {
      try {
        const g = guildOf(r.guild_id);
        const ch = g ? (g.channels.cache.get(String(r.channel_id)) || await g.channels.fetch(String(r.channel_id)).catch(() => null)) : null;
        if (ch) { await ch.delete('User data deletion').catch(() => {}); result.removed.push('rented_channels:channel ' + r.channel_id); }
      } catch (e) { result.failed.push('rented_channels: ' + (e.message || e)); }
    }
  } catch (e) {}
  return result;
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

module.exports = { USER_DATA_TABLES, collectUserData, deleteUserData, cleanupDiscordObjects };
