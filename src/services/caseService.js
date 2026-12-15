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
};

const WARN_PERIODS = { week: 7, '2weeks': 14, '3weeks': 21, month: 30 };

function recordCase(dbh, input) {
  const { guildId, action, targetId, moderatorId, reason, details, settings } = input || {};
  const mapped = ACTION_MAP[action];
  if (!mapped || !guildId || !targetId || !dbh) return null;
  try {
    const run = () => {
      const row = dbh.prepare('SELECT COALESCE(MAX(case_no), 0) AS n FROM mod_cases WHERE guild_id = ?').get(guildId);
      const caseNo = (row && row.n ? Number(row.n) : 0) + 1;
      let expiresAt = null;
      if (mapped === 'warn' && settings && settings.auto_clear_punishments) {
        const days = WARN_PERIODS[settings.auto_clear_period] || 7;
        expiresAt = Math.floor(Date.now() / 1000) + days * 86400;
      }
      const info = dbh.prepare(
        'INSERT INTO mod_cases (guild_id, case_no, action, target_id, moderator_id, reason, details, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(guildId, caseNo, mapped, String(targetId), moderatorId != null ? String(moderatorId) : null, reason || null, details || null, expiresAt);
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
    if (/^\d+$/.test(q)) where.push('(case_no = ? OR target_id LIKE ?)');
    else where.push('(target_id LIKE ? OR reason LIKE ?)');
    if (/^\d+$/.test(q)) params.push(Number(q), '%' + q + '%');
    else params.push('%' + q + '%', '%' + q + '%');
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

function editCase(dbh, guildId, caseNo, fields = {}) {
  const sets = [];
  const params = [];
  if (fields.reason !== undefined) { sets.push('reason = ?'); params.push(String(fields.reason).slice(0, 1000) || null); }
  if (fields.notes !== undefined) { sets.push('notes = ?'); params.push(String(fields.notes).slice(0, 4000) || null); }
  if (!sets.length) return getCase(dbh, guildId, caseNo);
  params.push(guildId, Number(caseNo));
  dbh.prepare('UPDATE mod_cases SET ' + sets.join(', ') + ' WHERE guild_id = ? AND case_no = ?').run(...params);
  return getCase(dbh, guildId, caseNo);
}

function appendCaseNote(dbh, guildId, caseNo, note, byId) {
  const cur = getCase(dbh, guildId, caseNo);
  if (!cur) return null;
  const stamp = '[' + new Date().toISOString().slice(0, 16).replace('T', ' ') + ' by ' + (byId || 'system') + '] ';
  const notes = cur.notes ? String(cur.notes) + '\n' + stamp + String(note).slice(0, 1000) : stamp + String(note).slice(0, 1000);
  return editCase(dbh, guildId, caseNo, { notes });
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
  editCase,
  appendCaseNote,
  logVerificationAttempt,
  listVerificationAttempts,
  logDashboardAction,
  listDashboardActions,
  logJobFailure,
};
