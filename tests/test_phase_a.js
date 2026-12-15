/* Phase A tests: case numbering/persistence semantics, action mapping,
   warn expiry, case edit/note, verification + dashboard audit logging,
   job failure logging — against an in-memory fake better-sqlite3 handle. */
const assert = require('assert');
const cs = require('../src/services/caseService');

let pass = 0, fail = 0;
function check(name, fn) {
  try { fn(); pass++; console.log('PASS', name); }
  catch (e) { fail++; console.log('FAIL', name, '-', e.message); }
}

// Minimal fake dbh implementing only the SQL shapes caseService uses.
function fakeDb() {
  const store = { mod_cases: [], verification_attempts: [], dashboard_actions: [], job_failures: [], seq: 0 };
  function match(whereTable) { return store[whereTable]; }
  const api = {
    transaction(fn) { return () => fn(); },
    prepare(sql) {
      const s = sql.replace(/\s+/g, ' ').trim();
      return {
        get(...params) {
          if (/SELECT COALESCE\(MAX\(case_no\)/.test(s)) {
            const g = params[0];
            const mx = store.mod_cases.filter(r => r.guild_id === g).reduce((m, r) => Math.max(m, r.case_no), 0);
            return { n: mx };
          }
          if (/SELECT \* FROM mod_cases WHERE id = \?/.test(s)) return store.mod_cases.find(r => r.id === params[0]) || null;
          if (/SELECT \* FROM mod_cases WHERE guild_id = \? AND case_no = \?/.test(s)) {
            return store.mod_cases.find(r => r.guild_id === params[0] && r.case_no === params[1]) || null;
          }
          if (/SELECT COUNT\(\*\) AS n FROM mod_cases/.test(s)) {
            return { n: filtered(s, params).length };
          }
          return null;
        },
        all(...params) {
          if (/FROM mod_cases/.test(s)) {
            let rows = filtered(s, params);
            const lim = params[params.length - 2], off = params[params.length - 1];
            rows = rows.slice().sort((a, b) => b.id - a.id).slice(off, off + lim);
            return rows;
          }
          if (/FROM verification_attempts/.test(s)) return store.verification_attempts.slice(-params[0]).reverse();
          if (/FROM dashboard_actions/.test(s)) return store.dashboard_actions.slice(-params[0]).reverse();
          return [];
        },
        run(...params) {
          if (/INSERT INTO mod_cases/.test(s)) {
            const row = { id: ++store.seq, guild_id: params[0], case_no: params[1], action: params[2], target_id: params[3], moderator_id: params[4], reason: params[5], details: params[6], notes: null, expires_at: params[7], created_at: Math.floor(Date.now() / 1000) };
            store.mod_cases.push(row);
            return { lastInsertRowid: row.id };
          }
          if (/UPDATE mod_cases SET/.test(s)) {
            const guildId = params[params.length - 2], caseNo = params[params.length - 1];
            const row = store.mod_cases.find(r => r.guild_id === guildId && r.case_no === caseNo);
            if (row) {
              if (/reason = \?/.test(s)) row.reason = params[0];
              if (/notes = \?/.test(s)) row.notes = params[0];
            }
            return {};
          }
          if (/INSERT INTO verification_attempts/.test(s)) { store.verification_attempts.push({ guild_id: params[0], user_id: params[1], method: params[2], result: params[3], detail: params[4] }); return {}; }
          if (/INSERT INTO dashboard_actions/.test(s)) { store.dashboard_actions.push({ guild_id: params[0], actor_id: params[1], actor_tag: params[2], action: params[3], target_id: params[4], details: params[5] }); return {}; }
          if (/INSERT INTO job_failures/.test(s)) { store.job_failures.push({ guild_id: params[0], job_type: params[1], ref_id: params[2], error: params[3], attempts: params[4] }); return {}; }
          return {};
        },
      };
      function filtered(sqlStr, params) {
        let rows = store.mod_cases.slice();
        const hasGuild = /guild_id = \?/.test(sqlStr);
        let idx = 0;
        if (hasGuild) { const g = params[idx++]; rows = rows.filter(r => r.guild_id === g); }
        if (/target_id = \?/.test(sqlStr) && !/target_id LIKE/.test(sqlStr)) { const t = params[idx++]; rows = rows.filter(r => r.target_id === t); }
        if (/action = \?/.test(sqlStr)) { const a = params[idx++]; rows = rows.filter(r => r.action === a); }
        if (/case_no = \? OR target_id LIKE \?/.test(sqlStr)) { const n = params[idx++], like = params[idx++].replace(/%/g, ''); rows = rows.filter(r => r.case_no === n || String(r.target_id).includes(like)); }
        else if (/target_id LIKE \? OR reason LIKE \?/.test(sqlStr)) { const a = params[idx++].replace(/%/g, ''), b = params[idx++].replace(/%/g, ''); rows = rows.filter(r => String(r.target_id).includes(a) || String(r.reason || '').includes(b)); }
        return rows;
      }
    },
  };
  api._store = store;
  return api;
}

const dbh = fakeDb();

check('recordCase maps actions (mute->timeout, tempban->ban)', () => {
  const c1 = cs.recordCase(dbh, { guildId: 'g1', action: 'mute', targetId: 'u1', moderatorId: 'm1', reason: 'spam' });
  assert.strictEqual(c1.action, 'timeout');
  const c2 = cs.recordCase(dbh, { guildId: 'g1', action: 'tempban', targetId: 'u2', moderatorId: 'm1', reason: 'raid' });
  assert.strictEqual(c2.action, 'ban');
});

check('unmapped action returns null', () => {
  assert.strictEqual(cs.recordCase(dbh, { guildId: 'g1', action: 'jail', targetId: 'u1' }), null);
  assert.strictEqual(cs.recordCase(dbh, { guildId: 'g1', action: 'untimeout', targetId: 'u1' }), null);
});

check('case numbers are sequential per guild and restart-safe (MAX+1 from store)', () => {
  const dbh2 = fakeDb();
  // simulate pre-existing rows from a previous process lifetime
  dbh2._store.mod_cases.push(
    { id: 1, guild_id: 'g9', case_no: 40, action: 'ban', target_id: 'x', moderator_id: 'm', reason: 'old', details: null, notes: null, expires_at: null, created_at: 1 },
  );
  dbh2._store.seq = 1;
  const c = cs.recordCase(dbh2, { guildId: 'g9', action: 'kick', targetId: 'u9', moderatorId: 'm9', reason: 'restart test' });
  assert.strictEqual(c.case_no, 41);
  const c2 = cs.recordCase(dbh2, { guildId: 'g9', action: 'warn', targetId: 'u9', moderatorId: 'm9', reason: 'again' });
  assert.strictEqual(c2.case_no, 42);
});

check('warn expiry derived from auto_clear settings; null when disabled', () => {
  const a = cs.recordCase(dbh, { guildId: 'g2', action: 'warn', targetId: 'u5', moderatorId: 'm1', reason: 'r', settings: { auto_clear_punishments: 1, auto_clear_period: '2weeks' } });
  assert.ok(a.expires_at && a.expires_at > Math.floor(Date.now() / 1000) + 13 * 86400 && a.expires_at < Math.floor(Date.now() / 1000) + 15 * 86400);
  const b = cs.recordCase(dbh, { guildId: 'g2', action: 'warn', targetId: 'u5', moderatorId: 'm1', reason: 'r2', settings: { auto_clear_punishments: 0 } });
  assert.strictEqual(b.expires_at, null);
});

check('getCase + userHistory + listCases filters', () => {
  const found = cs.getCase(dbh, 'g1', 1);
  assert.ok(found && found.case_no === 1);
  const hist = cs.userHistory(dbh, 'g1', 'u1', 10);
  assert.strictEqual(hist.length, 1);
  const all = cs.listCases(dbh, 'g1', {});
  assert.ok(all.total >= 2);
  const byAction = cs.listCases(dbh, 'g1', { action: 'ban' });
  assert.ok(byAction.rows.every(r => r.action === 'ban'));
  const byQ = cs.listCases(dbh, 'g1', { q: '1' });
  assert.ok(byQ.rows.some(r => r.case_no === 1));
});

check('editCase reason + appendCaseNote preserves both', () => {
  const upd = cs.editCase(dbh, 'g1', 1, { reason: 'edited reason' });
  assert.strictEqual(upd.reason, 'edited reason');
  const noted = cs.appendCaseNote(dbh, 'g1', 1, 'internal check done', 'mod9');
  assert.ok(String(noted.notes).includes('internal check done'));
  const noted2 = cs.appendCaseNote(dbh, 'g1', 1, 'second note', 'mod9');
  assert.ok(String(noted2.notes).includes('internal check done') && String(noted2.notes).includes('second note'));
});

check('verification attempts + dashboard actions + job failures logging', () => {
  cs.logVerificationAttempt(dbh, 'g1', 'u7', 'failed', 'captcha', 'wrong_answer');
  cs.logVerificationAttempt(dbh, 'g1', 'u7', 'success', 'captcha', null);
  const atts = cs.listVerificationAttempts(dbh, 'g1', 10);
  assert.strictEqual(atts.length, 2);
  assert.strictEqual(atts[0].result, 'success');
  cs.logDashboardAction(dbh, 'g1', 'admin1', 'admin#1', 'case.edit', 'u1', 'case#1 fields=reason');
  const acts = cs.listDashboardActions(dbh, 'g1', 10);
  assert.strictEqual(acts.length, 1);
  assert.strictEqual(acts[0].action, 'case.edit');
  cs.logJobFailure(dbh, 'g1', 'reminder.deliver', '42', new Error('boom'), 3);
  assert.strictEqual(dbh._store.job_failures.length, 1);
  assert.strictEqual(dbh._store.job_failures[0].job_type, 'reminder.deliver');
});

check('recordCase survives fake restart (new service call, same store)', () => {
  const before = dbh._store.mod_cases.filter(r => r.guild_id === 'g1').length;
  const c = cs.recordCase(dbh, { guildId: 'g1', action: 'unban', targetId: 'u3', moderatorId: 'm2', reason: 'appeal' });
  assert.strictEqual(c.case_no, before + 1);
  assert.strictEqual(c.action, 'unban');
});

check('resolveVerifiedRoleId: legacy "null" string never shadows canonical id', () => {
  assert.strictEqual(cs.resolveVerifiedRoleId({ verification_role: '1559218919741460610', verify_role: 'null' }), '1559218919741460610');
  assert.strictEqual(cs.resolveVerifiedRoleId({ verification_role: 'null', verify_role: '1559218919741460610' }), '1559218919741460610');
  assert.strictEqual(cs.resolveVerifiedRoleId({ verify_role: '1559218919741460610' }), '1559218919741460610');
  assert.strictEqual(cs.resolveVerifiedRoleId({ verification_role: '<@&1559218919741460610>' }), '1559218919741460610');
  assert.strictEqual(cs.resolveVerifiedRoleId({ verification_role: 'null', verify_role: '' }), null);
  assert.strictEqual(cs.resolveVerifiedRoleId({}), null);
  assert.strictEqual(cs.resolveVerifiedRoleId(null), null);
  assert.strictEqual(cs.resolveVerifiedRoleId({ verification_role: 'member' }), 'member');
});

console.log('RESULT pass=' + pass + ' fail=' + fail);
process.exit(fail ? 1 : 0);
