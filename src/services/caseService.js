/**
 * Moderation cases + verification attempts + dashboard audit + job failures.
 * Pure SQL helpers over a better-sqlite3 handle (database.db) so they stay
 * unit-testable with a fake handle. All per-guild scoped.
 */
'use strict';

const ACTION_MAP = {
  warn: 'warn',
  ban: 'ban', tempban: 'ban',
  kick: 'kick',
  timeout: 'timeout', mute: 'timeout', tempmute: 'timeout',
  unban: 'unban',
  note: 'note',
};

const WARN_PERIODS = { week: 7, '2weeks': 14, '3weeks': 21, month: 30 };

function _clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function recordCase(dbh, input) {
  const data = input || {};
  const { guildId, action, targetId, moderatorId, reason, details, settings } = data;
  const mapped = ACTION_MAP[action];
  if (!mapped || !guildId || !targetId || !dbh) return null;
  try {
    const run = () => {
      const row = dbh.prepare('SELECT COALESCE(MAX(case_no), 0) AS n FROM mod_cases WHERE guild_id = ?').get(guildId);
      const caseNo = (row && row.n ? Number(row.n) : 0) + 1;
      const now = Math.floor(Date.now() / 1000);
      const durationSeconds = _clampInt(data.durationSeconds, 0, 366 * 86400, 0);
      let expiresAt = null;
      const requestedExpiry = Number(data.expiresAt);
      if (Number.isFinite(requestedExpiry) && requestedExpiry > 0) {
        expiresAt = Math.floor(requestedExpiry);
      } else if (mapped === 'warn' && settings && settings.auto_clear_punishments) {
        const days = WARN_PERIODS[settings.auto_clear_period] || 7;
        expiresAt = now + days * 86400;
      } else if ((mapped === 'timeout' || mapped === 'ban') && durationSeconds > 0) {
        expiresAt = now + durationSeconds;
      }
      const duration = data.duration != null ? String(data.duration).slice(0, 64) : null;
      const targetTag = data.targetTag != null ? String(data.targetTag).slice(0, 120) : null;
      const moderatorTag = data.moderatorTag != null ? String(data.moderatorTag).slice(0, 120) : null;
      const notes = data.notes != null ? String(data.notes).slice(0, 4000) : null;
      const info = dbh.prepare(
        'INSERT INTO mod_cases (guild_id, case_no, action, target_id, moderator_id, reason, details, expires_at, duration, duration_seconds, target_tag, moderator_tag, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(
        guildId, caseNo, mapped, String(targetId),
        moderatorId != null ? String(moderatorId) : null,
        reason || null, details || null, expiresAt,
        duration, durationSeconds, targetTag, moderatorTag, notes
      );
      return dbh.prepare('SELECT * FROM mod_cases WHERE id = ?').get(info.lastInsertRowid);
    };
    return dbh.transaction ? dbh.transaction(run)() : run();
  } catch (e) {
    return null;
  }
}

function getCase(dbh, guildId, caseNo) {
  try {
    return dbh.prepare('SELECT * FROM mod_cases WHERE guild_id = ? AND case_no = ?').get(guildId, Number(caseNo)) || null;
  } catch (e) { return null; }
}

function listCases(dbh, guildId, opts = {}) {
  const limit = Math.max(1, Math.min(100, Number(opts.limit) || 20));
  const offset = Math.max(0, Number(opts.offset) || 0);
  const where = ['guild_id = ?'];
  const params = [guildId];
  if (opts.targetId) { where.push('target_id = ?'); params.push(String(opts.targetId)); }
  if (opts.action) { where.push('action = ?'); params.push(String(opts.action)); }
  if (opts.q) {
    const q = String(opts.q).trim().replace(/^#/, '');
    if (/^\d+$/.test(q)) {
      where.push('(case_no = ? OR target_id LIKE ?)');
      params.push(Number(q), '%' + q + '%');
    } else {
      where.push('(target_id LIKE ? OR target_tag LIKE ? OR reason LIKE ? OR moderator_tag LIKE ? OR details LIKE ?)');
      params.push('%' + q + '%', '%' + q + '%', '%' + q + '%', '%' + q + '%', '%' + q + '%');
    }
  }
  const whereSql = where.join(' AND ');
  const totalRow = dbh.prepare('SELECT COUNT(*) AS n FROM mod_cases WHERE ' + whereSql).get(...params);
  const rows = dbh.prepare('SELECT * FROM mod_cases WHERE ' + whereSql + ' ORDER BY id DESC LIMIT ? OFFSET ?')
    .all(...params, limit, offset);
  return { rows, total: totalRow ? Number(totalRow.n) : 0 };
}

function userHistory(dbh, guildId, userId, limit = 25) {
  return listCases(dbh, guildId, { targetId: userId, limit }).rows;
}

function _statsWindow(dbh, guildId, days) {
  const since = days && Number(days) > 0 ? Math.floor(Date.now() / 1000) - Number(days) * 86400 : null;
  const where = since ? 'guild_id = ? AND created_at >= ?' : 'guild_id = ?';
  const params = since ? [guildId, since] : [guildId];
  const byAction = {};
  let total = 0;
  try {
    const rows = dbh.prepare('SELECT action, COUNT(*) AS n FROM mod_cases WHERE ' + where + ' GROUP BY action').all(...params) || [];
    for (const r of rows) {
      const key = String(r.action || 'unknown');
      byAction[key] = Number(r.n) || 0;
      total += byAction[key];
    }
  } catch (e) {}
  return { total, byAction, since };
}

function statsForGuild(dbh, guildId, opts = {}) {
  const days = opts.days != null ? Number(opts.days) : 0;
  const all = _statsWindow(dbh, guildId, 0);
  const period = days > 0 ? _statsWindow(dbh, guildId, days) : null;
  return { all, period };
}

function staffStats(dbh, guildId, opts = {}) {
  const limit = Math.max(1, Math.min(50, Number(opts.limit) || 10));
  const days = opts.days != null ? Number(opts.days) : 0;
  const since = days > 0 ? Math.floor(Date.now() / 1000) - days * 86400 : null;
  const where = since ? 'guild_id = ? AND created_at >= ?' : 'guild_id = ?';
  const params = since ? [guildId, since] : [guildId];
  try {
    return dbh.prepare(
      `SELECT moderator_id, MAX(moderator_tag) AS moderator_tag, COUNT(*) AS total,
        SUM(CASE WHEN action = 'ban' THEN 1 ELSE 0 END) AS bans,
        SUM(CASE WHEN action = 'kick' THEN 1 ELSE 0 END) AS kicks,
        SUM(CASE WHEN action = 'timeout' THEN 1 ELSE 0 END) AS timeouts,
        SUM(CASE WHEN action = 'warn' THEN 1 ELSE 0 END) AS warns,
        SUM(CASE WHEN action = 'unban' THEN 1 ELSE 0 END) AS unbans,
        SUM(CASE WHEN action = 'note' THEN 1 ELSE 0 END) AS notes,
        MAX(created_at) AS last_at
       FROM mod_cases WHERE ${where}
       GROUP BY moderator_id ORDER BY total DESC LIMIT ?`
    ).all(...params, limit) || [];
  } catch (e) { return []; }
}

function latestCases(dbh, guildId, limit = 10) {
  try {
    return listCases(dbh, guildId, { limit }).rows;
  } catch (e) { return []; }
}

function searchCaseTargets(dbh, guildId, query, limit = 10) {
  const q = String(query || '').trim();
  if (!q) return [];
  const term = '%' + q + '%';
  const max = Math.max(1, Math.min(25, Number(limit) || 10));
  try {
    return dbh.prepare(
      `SELECT target_id, MAX(target_tag) AS target_tag, COUNT(*) AS n, MAX(created_at) AS last_at
       FROM mod_cases WHERE guild_id = ? AND (target_id LIKE ? OR target_tag LIKE ?)
       GROUP BY target_id ORDER BY last_at DESC LIMIT ?`
    ).all(guildId, term, term, max) || [];
  } catch (e) { return []; }
}

function editCase(dbh, guildId, caseNo, fields = {}, actor = null) {
  const before = getCase(dbh, guildId, caseNo);
  if (!before) return null;
  const oldReason = before.reason || '';
  const oldNotes = before.notes || '';
  const oldHistory = before.edit_history || '';
  const sets = [];
  const params = [];
  if (fields.reason !== undefined) { sets.push('reason = ?'); params.push(String(fields.reason).slice(0, 1000) || null); }
  if (fields.notes !== undefined) { sets.push('notes = ?'); params.push(String(fields.notes).slice(0, 4000) || null); }
  if (!sets.length) return before;
  params.push(guildId, Number(caseNo));
  dbh.prepare('UPDATE mod_cases SET ' + sets.join(', ') + ' WHERE guild_id = ? AND case_no = ?').run(...params);

  // Append-only audit trail for every authorized edit.
  try {
    const changes = [];
    if (fields.reason !== undefined && String(fields.reason || '') !== String(oldReason)) {
      changes.push('reason: "' + String(oldReason).slice(0, 120) + '" -> "' + String(fields.reason || '').slice(0, 120) + '"');
    }
    if (fields.notes !== undefined && String(fields.notes || '') !== String(oldNotes)) {
      changes.push('notes updated');
    }
    if (changes.length) {
      const actorId = actor && actor.id != null ? String(actor.id) : (fields.updatedBy != null ? String(fields.updatedBy) : null);
      const actorTag = actor && actor.tag ? String(actor.tag) : '';
      const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
      const entry = '[' + stamp + (actorTag ? ' ' + actorTag : (actorId ? ' ' + actorId : '')) + '] ' + changes.join(' | ');
      const history = ((oldHistory ? String(oldHistory) + '\n' : '') + entry).slice(-8000);
      dbh.prepare('UPDATE mod_cases SET edit_history = ?, updated_at = ?, updated_by = ? WHERE guild_id = ? AND case_no = ?')
        .run(history, Math.floor(Date.now() / 1000), actorId, guildId, Number(caseNo));
    }
  } catch (e) {}
  return getCase(dbh, guildId, caseNo);
}

function appendCaseNote(dbh, guildId, caseNo, note, byId) {
  const cur = getCase(dbh, guildId, caseNo);
  if (!cur) return null;
  const stamp = '[' + new Date().toISOString().slice(0, 16).replace('T', ' ') + ' by ' + (byId || 'system') + '] ';
  const notes = cur.notes ? String(cur.notes) + '\n' + stamp + String(note).slice(0, 1000) : stamp + String(note).slice(0, 1000);
  return editCase(dbh, guildId, caseNo, { notes }, { id: byId || 'system' });
}

/**
 * Resolves the verified role id from guild settings.
 * Canonical key verification_role wins; legacy verify_role is only a fallback,
 * and junk values ('null'/'undefined' strings, mentions) are normalized/skipped
 * so a stale legacy value can never shadow the correct canonical one.
 */
function resolveVerifiedRoleId(settings) {
  if (!settings) return null;
  let fallbackRaw = null;
  for (const c of [settings.verification_role, settings.verify_role]) {
    if (c == null) continue;
    const v = String(c).trim().replace(/^<@&/, '').replace(/>$/, '');
    if (!v || v === 'null' || v === 'undefined') continue;
    if (/^\d{16,20}$/.test(v)) return v;
    if (!fallbackRaw) fallbackRaw = v;
  }
  return fallbackRaw;
}

function logVerificationAttempt(dbh, guildId, userId, result, method, detail) {
  try {
    dbh.prepare('INSERT INTO verification_attempts (guild_id, user_id, method, result, detail) VALUES (?, ?, ?, ?, ?)')
      .run(guildId, String(userId), method || null, String(result), detail ? String(detail).slice(0, 300) : null);
  } catch (e) {}
}

function listVerificationAttempts(dbh, guildId, limit = 50) {
  try {
    return dbh.prepare('SELECT * FROM verification_attempts WHERE guild_id = ? ORDER BY id DESC LIMIT ?')
      .all(guildId, Math.max(1, Math.min(200, Number(limit) || 50))) || [];
  } catch (e) { return []; }
}

function logDashboardAction(dbh, guildId, actorId, actorTag, action, targetId, details) {
  try {
    dbh.prepare('INSERT INTO dashboard_actions (guild_id, actor_id, actor_tag, action, target_id, details) VALUES (?, ?, ?, ?, ?, ?)')
      .run(guildId, actorId != null ? String(actorId) : null, actorTag || null, String(action), targetId != null ? String(targetId) : null, details ? String(details).slice(0, 1000) : null);
  } catch (e) {}
}

function listDashboardActions(dbh, guildId, limit = 50) {
  try {
    return dbh.prepare('SELECT * FROM dashboard_actions WHERE guild_id = ? ORDER BY id DESC LIMIT ?')
      .all(guildId, Math.max(1, Math.min(200, Number(limit) || 50))) || [];
  } catch (e) { return []; }
}

function logJobFailure(dbh, guildId, jobType, refId, error, attempts) {
  try {
    dbh.prepare('INSERT INTO job_failures (guild_id, job_type, ref_id, error, attempts) VALUES (?, ?, ?, ?, ?)')
      .run(guildId || null, String(jobType), refId != null ? String(refId) : null, String(error && error.message ? error.message : error).slice(0, 500), Number(attempts) || 0);
  } catch (e) {}
}

module.exports = {
  ACTION_MAP,
  resolveVerifiedRoleId,
  recordCase,
  getCase,
  listCases,
  userHistory,
  statsForGuild,
  staffStats,
  latestCases,
  searchCaseTargets,
  editCase,
  appendCaseNote,
  logVerificationAttempt,
  listVerificationAttempts,
  logDashboardAction,
  listDashboardActions,
  logJobFailure,
};
