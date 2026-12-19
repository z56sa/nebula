const { tr: __tr } = require('./textI18n');
const _dbMod = require('../database');
const db = _dbMod.db || _dbMod;

function ensureTrustTables() {
  try {
    db.prepare(`CREATE TABLE IF NOT EXISTS global_trust (
      user_id TEXT PRIMARY KEY,
      trust_score INTEGER DEFAULT 100,
      risk_level TEXT DEFAULT 'آمن',
      confirmed_reports INTEGER DEFAULT 0,
      updated_at TEXT
    )`).run();
    db.prepare(`CREATE TABLE IF NOT EXISTS trust_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      target_id TEXT,
      reporter_id TEXT,
      guild_id TEXT,
      reason TEXT,
      evidence TEXT,
      status TEXT DEFAULT 'قيد المراجعة',
      created_at TEXT
    )`).run();
    db.prepare(`CREATE TABLE IF NOT EXISTS trust_detections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT,
      user_id TEXT,
      username TEXT,
      risk_level TEXT,
      action_taken TEXT,
      created_at TEXT
    )`).run();
  } catch {}
}

function getUserTrust(userId) {
  ensureTrustTables();
  try {
    const row = db.prepare('SELECT * FROM global_trust WHERE user_id = ?').get(userId);
    if (row) return row;
  } catch {}
  return { user_id: userId, trust_score: 100, risk_level: 'آمن', confirmed_reports: 0, updated_at: null };
}

function submitTrustReport({ targetId, reporterId, guildId, reason, evidence }) {
  ensureTrustTables();
  db.prepare(
    'INSERT INTO trust_reports (target_id, reporter_id, guild_id, reason, evidence, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(targetId, reporterId, guildId, reason, evidence, 'قيد المراجعة', new Date().toISOString());
}

function recordDetection({ guildId, userId, username, riskLevel, actionTaken }) {
  ensureTrustTables();
  try {
    db.prepare(
      'INSERT INTO trust_detections (guild_id, user_id, username, risk_level, action_taken, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(guildId, userId, username, riskLevel, actionTaken, new Date().toISOString());
  } catch {}
}

module.exports = { ensureTrustTables, getUserTrust, submitTrustReport, recordDetection };
