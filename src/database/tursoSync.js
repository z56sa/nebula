const E = require('../utils/emojis');
/**
 * @module tursoSync
 * @description Background synchronization between local SQLite (better-sqlite3) and remote Turso database.
 * Ensures that coins, XP, daily streak, and essential settings persist across Render redeploys and restarts.
 *
 * Designed for Render:
 * - TURSO_DATABASE_URL / TURSO_URL
 * - TURSO_AUTH_TOKEN / TURSO_TOKEN
 */

const { createClient } = require('@libsql/client');
const crypto = require('crypto');

function _hashRow(row) {
  try {
    const keys = Object.keys(row || {}).sort();
    const norm = {};
    for (const k of keys) {
      let v = row[k];
      if (typeof v === 'bigint') v = Number(v);
      norm[k] = v === undefined ? null : v;
    }
    return crypto.createHash('sha1').update(JSON.stringify(norm)).digest('hex');
  } catch (e) { return ''; }
}

/**
 * تخطيط مزامنة جدول عام (نقي، قابل للاختبار):
 * - deletions: مفاتيح كانت باللقطة وغابت محلياً ولم تُشهد حذفها بعد → تُنشأ شواهد حذف.
 * - push: صفوف محلية جديدة/متغيرة عن اللقطة وغير مشهودة الحذف.
 * - pull: صفوف بعيدة غائبة محلياً أو مختلفة التجزئة عن المحلي وغير مشهودة الحذف.
 */
function planGenericSync(localRows, remoteRows, snapshotHashes, tombstonedPks, pkCols) {
  const pkOf = (r) => JSON.stringify(pkCols.map(pk => (r && r[pk] !== undefined ? r[pk] : null)));
  const local = new Map();
  for (const r of localRows || []) { try { local.set(pkOf(r), r); } catch (e) {} }
  const remote = new Map();
  for (const r of remoteRows || []) { try { remote.set(pkOf(r), r); } catch (e) {} }
  const tomb = new Set(tombstonedPks || []);
  const deletions = [];
  for (const pk of Object.keys(snapshotHashes || {})) {
    if (!local.has(pk) && !tomb.has(pk)) deletions.push(pk);
  }
  const delSet = new Set(deletions);
  const push = [];
  for (const [pk, row] of local) {
    if (tomb.has(pk)) continue;
    if (!snapshotHashes || snapshotHashes[pk] !== _hashRow(row)) push.push(row);
  }
  const pull = [];
  for (const [pk, row] of remote) {
    if (tomb.has(pk) || delSet.has(pk)) continue;
    const lh = local.has(pk) ? _hashRow(local.get(pk)) : null;
    if (lh === null || lh !== _hashRow(row)) pull.push(row);
  }
  return { push, pull, deletions };
}

// جداول عامة دائمة تُزامَن مع Turso (استعادة عند الإقلاع + دفع/سحب دوري).
// تُستثنى الجداول المؤقتة/الكاش (temp_voices, recent_welcomes…) وسجل الأمان المتنامي (security_logs).
const GENERIC_SYNC_TABLES = [
  { table: 'warnings', pk: ['id'] },
  { table: 'warn_punishments', pk: ['id'] },
  { table: 'reaction_roles', pk: ['custom_id'] },
  { table: 'level_rewards', pk: ['id'] },
  { table: 'applications', pk: ['id'] },
  { table: 'application_submissions', pk: ['id'] },
  { table: 'application_points', pk: ['guild_id', 'user_id'] },
  { table: 'stars', pk: ['id'] },
  { table: 'staff_shift_logs', pk: ['id'] },
  { table: 'staff_actions', pk: ['id'] },
  { table: 'staff_goals', pk: ['id'] },
  { table: 'staff_tasks', pk: ['id'] },
  { table: 'invites', pk: ['guild_id', 'user_id'] },
  { table: 'invite_members', pk: ['guild_id', 'member_id'] },
  { table: 'protection_whitelist', pk: ['id'] },
  { table: 'unban_appeals', pk: ['id'] },
  { table: 'custom_roles', pk: ['id'] },
  { table: 'rented_channels', pk: ['id'] },
  { table: 'user_cosmetics', pk: ['id'] },
  { table: 'stat_channels', pk: ['id'] },
  { table: 'tracked_guilds', pk: ['guild_id'] },
  { table: 'bot_presence', pk: ['id'] },
  { table: 'security_logs', pk: ['id'] },
  { table: 'mod_cases', pk: ['id'] },
  { table: 'verification_attempts', pk: ['id'] },
  { table: 'dashboard_actions', pk: ['id'] },
  { table: 'job_failures', pk: ['id'] },
  { table: 'reminders', pk: ['id'] },
  { table: 'command_stats', pk: ['command'] },
  { table: 'user_2fa', pk: ['user_id'] },
  { table: 'user_passkeys', pk: ['id'] },
  { table: 'sessions', pk: ['sid'] },
  { table: 'store_items', pk: ['id'] },
  { table: 'giveaway_winners', pk: ['id'] },
  { table: 'game_stats', pk: ['guild_id', 'user_id', 'game_type', 'season_key'] },
  { table: 'user_achievements', pk: ['id'] },
  { table: 'ticket_archives', pk: ['id'] },
  { table: 'scheduled_announcements', pk: ['id'] },
  { table: 'guild_analytics', pk: ['guild_id', 'day'] },
  { table: 'vote_records', pk: ['id'] },
  // Sprint 2: feature flags, canned ticket responses, member market
  { table: 'nebula_guild_features', pk: ['guild_id', 'feature_key'] },
  { table: 'ticket_canned_responses', pk: ['id'] },
  { table: 'market_listings', pk: ['id'] },
];

class TursoSync {
  constructor() {
    this.client = null;
    this.enabled = false;
    this.syncQueue = [];
    this.isProcessingQueue = false;

    // 🔍 حقول تشخيص (تُعرض على صفحة الداشبورد لمعرفة سبب أي فارغ)
    this.lastPull = { at: 0, rows: 0, ok: null, err: null };
    this.lastPacketError = null;

    // Support Turso environment variables configured in Render Dashboard
    const cleanEnv = (value) => String(value || '').trim().replace(/^['"]|['"]$/g, '');
    const url = cleanEnv(
      process.env.TURSO_DATABASE_URL ||
      process.env.TURSO_DATABASE_UR ||
      process.env.TURSO_URL ||
      process.env.TURSO_DB_URL ||
      process.env.LIBSQL_URL ||
      process.env.DATABASE_URL
    );
    const authToken = cleanEnv(
      process.env.TURSO_AUTH_TOKEN ||
      process.env.TURSO_TOKEN ||
      process.env.TURSO_DATABASE_TOKEN ||
      process.env.LIBSQL_AUTH_TOKEN ||
      process.env.LIBSQL_TOKEN
    );

    if (url && (url.startsWith('libsql://') || url.startsWith('https://'))) {
      try {
        this.client = createClient({
          url,
          authToken: authToken || undefined,
        });
        this.enabled = true;
        console.log('[TURSO] ' + E.language + E.language + ' Turso Cloud Database Sync initialized on Render successfully.');
        console.log('[TURSO] ' + E.lock + E.lock + ' URL configured: yes | Auth token configured: ' + (authToken ? 'yes' : 'no'));
      } catch (err) {
        console.error('[TURSO] ' + E.warn + E.warn + ' Failed to initialize Turso client on Render:', err.message);
      }
    } else {
      console.log('[TURSO] ' + E.info + E.info + ' Turso credentials not detected. Add TURSO_DATABASE_URL and TURSO_AUTH_TOKEN to BOTH Render services (nebula-bot AND nebula-dashboard).');
    }
  }

  /**
   * Initializes tables on Turso and restores data into local SQLite at startup
   */
  async initAndRestore(localDb) {
    if (!this.enabled || !this.client) return;

    try {
      // 🔍 فحص مصادقة صريح عند الإقلاع: توكن غائب/خاطئ على هذه النسخة يعني أن كل مزامنة الشراء ستفشل
      try {
        await this.client.execute('SELECT 1');
      } catch (authErr) {
        console.error('[TURSO] ' + E.error + E.error + ' Auth/connection check FAILED on this service — TURSO_AUTH_TOKEN/TURSO_DATABASE_URL are missing or wrong here; purchases cannot be confirmed durable until fixed:', authErr && authErr.message);
      }
      // 1. Create essential persistent tables in Turso
      await this.client.execute(`
        CREATE TABLE IF NOT EXISTS users (
          user_id TEXT NOT NULL,
          guild_id TEXT NOT NULL,
          xp INTEGER DEFAULT 0,
          level INTEGER DEFAULT 1,
          coins INTEGER DEFAULT 0,
          bank_balance INTEGER DEFAULT 0,
          reputation INTEGER DEFAULT 0,
          last_daily INTEGER DEFAULT 0,
          last_work INTEGER DEFAULT 0,
          last_game_reward INTEGER DEFAULT 0,
          last_message_xp INTEGER DEFAULT 0,
          wallpaper TEXT DEFAULT 'default',
          warnings INTEGER DEFAULT 0,
          streak INTEGER DEFAULT 0,
          daily_xp INTEGER DEFAULT 0,
          weekly_xp INTEGER DEFAULT 0,
          xp_day TEXT DEFAULT '',
          xp_week TEXT DEFAULT '',
          PRIMARY KEY (user_id, guild_id)
        );
      `);

      // Add columns safely if table already existed
      try { await this.client.execute("ALTER TABLE users ADD COLUMN bank_balance INTEGER DEFAULT 0;"); } catch (e) {}
      try { await this.client.execute("ALTER TABLE users ADD COLUMN last_work INTEGER DEFAULT 0;"); } catch (e) {}
      try { await this.client.execute("ALTER TABLE users ADD COLUMN last_game_reward INTEGER DEFAULT 0;"); } catch (e) {}
      try { await this.client.execute("ALTER TABLE users ADD COLUMN reputation INTEGER DEFAULT 0;"); } catch (e) {}
      try { await this.client.execute("ALTER TABLE users ADD COLUMN last_message_xp INTEGER DEFAULT 0;"); } catch (e) {}
      try { await this.client.execute("ALTER TABLE users ADD COLUMN streak INTEGER DEFAULT 0;"); } catch (e) {}
      try { await this.client.execute("ALTER TABLE users ADD COLUMN wallpaper TEXT DEFAULT 'default';"); } catch (e) {}
      try { await this.client.execute("ALTER TABLE users ADD COLUMN daily_xp INTEGER DEFAULT 0;"); } catch (e) {}
      try { await this.client.execute("ALTER TABLE users ADD COLUMN weekly_xp INTEGER DEFAULT 0;"); } catch (e) {}
      try { await this.client.execute("ALTER TABLE users ADD COLUMN xp_day TEXT DEFAULT '';"); } catch (e) {}
      try { await this.client.execute("ALTER TABLE users ADD COLUMN xp_week TEXT DEFAULT '';"); } catch (e) {}

      // 🧬 فحص مخطط users عن بُعد: لو الجدول قديم بلا PRIMARY KEY(user_id, guild_id)
      // فإن كل upsert (queueUserSync / pull) يفشل بصمت والمزامنة تموت — نصلحه تلقائياً
      try {
        const sch = await this.client.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'");
        const schSql = String(sch?.rows?.[0]?.sql || sch?.rows?.[0]?.Sql || '');
        if (schSql && !/PRIMARY\s+KEY\s*\(\s*user_id\s*,\s*guild_id\s*\)/i.test(schSql)) {
          console.error('[TURSO] ' + E.warn + E.warn + ' users table in Turso has an OLD schema without PRIMARY KEY(user_id, guild_id) — migrating automatically...');
          await this.client.execute(`
            CREATE TABLE users_fixed_sync (
              user_id TEXT NOT NULL,
              guild_id TEXT NOT NULL,
              xp INTEGER DEFAULT 0,
              level INTEGER DEFAULT 1,
              coins INTEGER DEFAULT 0,
              bank_balance INTEGER DEFAULT 0,
              reputation INTEGER DEFAULT 0,
              last_daily INTEGER DEFAULT 0,
              last_work INTEGER DEFAULT 0,
              last_game_reward INTEGER DEFAULT 0,
              last_message_xp INTEGER DEFAULT 0,
              wallpaper TEXT DEFAULT 'default',
              warnings INTEGER DEFAULT 0,
              streak INTEGER DEFAULT 0,
              daily_xp INTEGER DEFAULT 0,
              weekly_xp INTEGER DEFAULT 0,
              xp_day TEXT DEFAULT '',
              xp_week TEXT DEFAULT '',
              PRIMARY KEY (user_id, guild_id)
            );
          `);
          try {
            await this.client.execute(`INSERT OR IGNORE INTO users_fixed_sync
              (user_id, guild_id, xp, level, coins, bank_balance, reputation, last_daily, last_work, last_game_reward, last_message_xp, wallpaper, warnings, streak, daily_xp, weekly_xp, xp_day, xp_week)
              SELECT user_id, guild_id, COALESCE(xp,0), COALESCE(level,1), COALESCE(coins,0), COALESCE(bank_balance,0), COALESCE(reputation,0), COALESCE(last_daily,0), COALESCE(last_work,0), COALESCE(last_game_reward,0), COALESCE(last_message_xp,0), COALESCE(wallpaper,'default'), COALESCE(warnings,0), COALESCE(streak,0), COALESCE(daily_xp,0), COALESCE(weekly_xp,0), COALESCE(xp_day,''), COALESCE(xp_week,'') FROM users`);
          } catch (copyErr) {
            await this.client.execute(`INSERT OR IGNORE INTO users_fixed_sync (user_id, guild_id, xp, level, coins)
              SELECT user_id, guild_id, COALESCE(xp,0), COALESCE(level,1), COALESCE(coins,0) FROM users`);
          }
          await this.client.execute('DROP TABLE users');
          await this.client.execute('ALTER TABLE users_fixed_sync RENAME TO users');
          console.log('[TURSO] ' + E.success + E.success + ' users table schema fixed and data preserved.');
        }
      } catch (pkErr) {
        console.error('[TURSO] PK schema check/fix error:', pkErr.message);
      }

      await this.client.execute(`
        CREATE TABLE IF NOT EXISTS guild_settings (
          guild_id TEXT PRIMARY KEY,
          prefix TEXT DEFAULT '#',
          welcome_channel TEXT,
          log_channel TEXT,
          economy_enabled INTEGER DEFAULT 1,
          settings_json TEXT DEFAULT '{}'
        );
      `);

      // Add settings_json column to existing guild_settings table if missing
      try { await this.client.execute("ALTER TABLE guild_settings ADD COLUMN settings_json TEXT DEFAULT '{}';"); } catch (e) {}

      // 1.4b Banner bytes table (بانر الترحيب — منفصل عن settings_json حتى لا تتضخم المزامنة)
      await this.client.execute(`
        CREATE TABLE IF NOT EXISTS guild_banners (
          guild_id TEXT PRIMARY KEY,
          mime TEXT,
          data_b64 TEXT,
          updated_at INTEGER DEFAULT 0
        );
      `);

      // 1.5 Create user_profiles table in Turso for persistent usernames & avatars
      await this.client.execute(`
        CREATE TABLE IF NOT EXISTS user_profiles (
          user_id TEXT PRIMARY KEY,
          username TEXT,
          display_name TEXT,
          avatar TEXT,
          avatar_url TEXT,
          updated_at INTEGER DEFAULT 0
        );
      `);

      await this.client.execute(`
        CREATE TABLE IF NOT EXISTS user_privacy (
          user_id TEXT PRIMARY KEY,
          hide_all INTEGER NOT NULL DEFAULT 0,
          hide_from_coins_lb INTEGER NOT NULL DEFAULT 0,
          hide_from_xp_lb INTEGER NOT NULL DEFAULT 0,
          hide_from_rep_lb INTEGER NOT NULL DEFAULT 0,
          hide_balance INTEGER NOT NULL DEFAULT 0,
          updated_at INTEGER DEFAULT 0
        );
      `);

      await this.client.execute(`
        CREATE TABLE IF NOT EXISTS user_backgrounds (
          user_id TEXT NOT NULL,
          background_id TEXT NOT NULL,
          purchased_at INTEGER DEFAULT 0,
          PRIMARY KEY (user_id, background_id)
        );
      `);

      await this.client.execute(`
        CREATE TABLE IF NOT EXISTS user_badges (
          user_id TEXT NOT NULL,
          badge_id TEXT NOT NULL,
          equipped INTEGER DEFAULT 0,
          acquired_at INTEGER DEFAULT 0,
          PRIMARY KEY (user_id, badge_id)
        );
      `);


      // 🪙 1.5b سجل حركات العملات الموحّد + جداول المتجر — تنشأ بTurso بعدّه حتى النسخة الجديدة تعمل بطبق
      await this.client.execute(`
        CREATE TABLE IF NOT EXISTS coin_transactions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id TEXT NOT NULL,
          guild_id TEXT NOT NULL,
          source TEXT NOT NULL DEFAULT 'unknown',
          amount INTEGER NOT NULL DEFAULT 0,
          balance_after INTEGER DEFAULT 0,
          note TEXT,
          created_at INTEGER DEFAULT (strftime('%s','now'))
        );
      `);
      try { await this.client.execute(`CREATE INDEX IF NOT EXISTS idx_coin_tx_user ON coin_transactions (user_id, created_at);`); } catch (e) {}

      await this.client.execute(`
        CREATE TABLE IF NOT EXISTS store_items (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          guild_id TEXT NOT NULL,
          name TEXT NOT NULL,
          description TEXT,
          item_type TEXT DEFAULT 'role',
          icon TEXT DEFAULT '${E.giveaway}',
          image_url TEXT,
          price INTEGER DEFAULT 0,
          original_price INTEGER DEFAULT 0,
          stock INTEGER DEFAULT -1,
          role_id TEXT,
          booster_multiplier REAL DEFAULT 1,
          booster_duration INTEGER DEFAULT 0,
          cooldown_seconds INTEGER DEFAULT 0,
          is_featured INTEGER DEFAULT 0,
          badge_label TEXT,
          is_active INTEGER DEFAULT 1,
          total_sold INTEGER DEFAULT 0,
          updated_at INTEGER DEFAULT (strftime('%s','now')),
          created_at INTEGER DEFAULT (strftime('%s','now'))
        );
      `);

      await this.client.execute(`
        CREATE TABLE IF NOT EXISTS store_transactions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          guild_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          item_id INTEGER NOT NULL,
          item_name TEXT NOT NULL,
          amount INTEGER DEFAULT 1,
          price_paid INTEGER DEFAULT 0,
          status TEXT DEFAULT 'success',
          created_at INTEGER DEFAULT (strftime('%s','now'))
        );
      `);

      await this.client.execute(`
        CREATE TABLE IF NOT EXISTS user_inventory (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id TEXT NOT NULL,
          guild_id TEXT NOT NULL,
          item_id INTEGER NOT NULL,
          quantity INTEGER DEFAULT 1,
          is_active INTEGER DEFAULT 1,
          expires_at INTEGER DEFAULT 0,
          created_at INTEGER DEFAULT (strftime('%s','now'))
        );
      `);

      // 1.6 Create auto_responders table in Turso
      await this.client.execute(`
        CREATE TABLE IF NOT EXISTS auto_responders (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          guild_id TEXT NOT NULL,
          trigger_word TEXT NOT NULL,
          reply_text TEXT NOT NULL,
          match_mode TEXT DEFAULT 'contains',
          reply_type TEXT DEFAULT 'text',
          case_sensitive INTEGER DEFAULT 0,
          delete_trigger INTEGER DEFAULT 0,
          cooldown_seconds INTEGER DEFAULT 0,
          allowed_channels TEXT DEFAULT '',
          allowed_roles TEXT DEFAULT '',
          exempt_channels TEXT DEFAULT '',
          exempt_roles TEXT DEFAULT '',
          is_active INTEGER DEFAULT 1,
          uses_count INTEGER DEFAULT 0,
          created_at INTEGER DEFAULT (strftime('%s','now'))
        );
      `);
      try { await this.client.execute("ALTER TABLE auto_responders ADD COLUMN match_mode TEXT DEFAULT 'contains';"); } catch(e) {}
      try { await this.client.execute("ALTER TABLE auto_responders ADD COLUMN reply_type TEXT DEFAULT 'text';"); } catch(e) {}
      try { await this.client.execute("ALTER TABLE auto_responders ADD COLUMN case_sensitive INTEGER DEFAULT 0;"); } catch(e) {}
      try { await this.client.execute("ALTER TABLE auto_responders ADD COLUMN delete_trigger INTEGER DEFAULT 0;"); } catch(e) {}
      try { await this.client.execute("ALTER TABLE auto_responders ADD COLUMN cooldown_seconds INTEGER DEFAULT 0;"); } catch(e) {}
      try { await this.client.execute("ALTER TABLE auto_responders ADD COLUMN allowed_channels TEXT DEFAULT '';"); } catch(e) {}
      try { await this.client.execute("ALTER TABLE auto_responders ADD COLUMN allowed_roles TEXT DEFAULT '';"); } catch(e) {}
      try { await this.client.execute("ALTER TABLE auto_responders ADD COLUMN exempt_channels TEXT DEFAULT '';"); } catch(e) {}
      try { await this.client.execute("ALTER TABLE auto_responders ADD COLUMN exempt_roles TEXT DEFAULT '';"); } catch(e) {}
      try { await this.client.execute("ALTER TABLE auto_responders ADD COLUMN is_active INTEGER DEFAULT 1;"); } catch(e) {}
      try { await this.client.execute("ALTER TABLE auto_responders ADD COLUMN uses_count INTEGER DEFAULT 0;"); } catch(e) {}

      // 1.6b Ticket system tables (panels/tickets/ratings/transcripts — persistence across restarts)
      await this.client.execute(`
        CREATE TABLE IF NOT EXISTS tickets (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          guild_id TEXT NOT NULL,
          channel_id TEXT NOT NULL UNIQUE,
          user_id TEXT NOT NULL,
          category TEXT DEFAULT 'General',
          status TEXT DEFAULT 'open',
          created_at INTEGER DEFAULT (strftime('%s','now')),
          closed_at INTEGER,
          ticket_number INTEGER DEFAULT 1,
          claimed_by TEXT,
          claimed_at INTEGER,
          closed_by TEXT,
          close_reason TEXT,
          transcript_url TEXT
        );
      `);
      await this.client.execute(`
        CREATE TABLE IF NOT EXISTS ticket_panels (
          panel_id TEXT PRIMARY KEY,
          guild_id TEXT NOT NULL,
          channel_id TEXT,
          message_id TEXT,
          title TEXT,
          description TEXT,
          button_label TEXT,
          button_emoji TEXT,
          button_style TEXT,
          welcome_msg TEXT,
          support_role TEXT,
          category_id TEXT,
          naming_scheme TEXT,
          logs_channel TEXT,
          categories_json TEXT,
          created_at INTEGER DEFAULT (strftime('%s','now'))
        );
      `);
      await this.client.execute(`
        CREATE TABLE IF NOT EXISTS ticket_ratings (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          guild_id TEXT NOT NULL,
          ticket_channel_id TEXT,
          user_id TEXT NOT NULL,
          staff_id TEXT NOT NULL,
          stars INTEGER NOT NULL,
          feedback TEXT,
          created_at INTEGER DEFAULT (strftime('%s','now'))
        );
      `);
      await this.client.execute(`
        CREATE TABLE IF NOT EXISTS ticket_transcripts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          guild_id TEXT NOT NULL,
          channel_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          closed_by TEXT,
          reason TEXT,
          html_content TEXT,
          created_at INTEGER DEFAULT (strftime('%s','now'))
        );
      `);
      // Sprint 2: new columns on existing persisted tables (safe if already present)
      try { await this.client.execute("ALTER TABLE tickets ADD COLUMN form_answers TEXT;"); } catch (e) {}
      try { await this.client.execute("ALTER TABLE user_inventory ADD COLUMN is_listed INTEGER DEFAULT 0;"); } catch (e) {}
      // 🔒 العقوبات + الجيوايز/الاقتراحات/الشيفتات: القرص مؤقت على Render — بدونها فريم الريستارت يخرب عقوبات شغّالة (سجن/كتم/بان مؤقت)
      await this.client.execute(`
        CREATE TABLE IF NOT EXISTS jail_users (
          guild_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          moderator_id TEXT NOT NULL,
          reason TEXT,
          old_roles TEXT DEFAULT '[]',
          jailed_at INTEGER,
          jail_until INTEGER,
          PRIMARY KEY (guild_id, user_id)
        );
      `);
      await this.client.execute(`
        CREATE TABLE IF NOT EXISTS temp_mutes (
          id INTEGER PRIMARY KEY,
          guild_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          moderator_id TEXT NOT NULL,
          reason TEXT,
          unmute_at INTEGER NOT NULL,
          created_at INTEGER
        );
      `);
      await this.client.execute(`
        CREATE TABLE IF NOT EXISTS temp_bans (
          id INTEGER PRIMARY KEY,
          guild_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          moderator_id TEXT NOT NULL,
          reason TEXT,
          unban_at INTEGER NOT NULL,
          created_at INTEGER
        );
      `);
      await this.client.execute(`
        CREATE TABLE IF NOT EXISTS temp_roles (
          guild_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          role_id TEXT NOT NULL,
          expires_at INTEGER,
          added_by TEXT,
          created_at INTEGER,
          PRIMARY KEY (guild_id, user_id, role_id)
        );
      `);
      await this.client.execute(`
        CREATE TABLE IF NOT EXISTS giveaways (
          id INTEGER PRIMARY KEY,
          guild_id TEXT NOT NULL,
          channel_id TEXT NOT NULL,
          message_id TEXT UNIQUE,
          prize TEXT NOT NULL,
          winners_count INTEGER DEFAULT 1,
          host_id TEXT NOT NULL,
          end_time INTEGER NOT NULL,
          required_role TEXT,
          min_level INTEGER DEFAULT 0,
          min_account_age INTEGER DEFAULT 0,
          extra_role TEXT,
          min_invites INTEGER DEFAULT 0,
          status TEXT DEFAULT 'active',
          entries TEXT DEFAULT '[]',
          description TEXT,
          color TEXT,
          image TEXT,
          emoji TEXT,
          btn_style TEXT,
          entry_mode TEXT,
          notify_winners INTEGER DEFAULT 1,
          created_at INTEGER
        );
      `);
      await this.client.execute(`
        CREATE TABLE IF NOT EXISTS suggestions (
          id INTEGER PRIMARY KEY,
          guild_id TEXT NOT NULL,
          channel_id TEXT,
          message_id TEXT UNIQUE,
          user_id TEXT NOT NULL,
          title TEXT,
          content TEXT NOT NULL,
          category TEXT,
          status TEXT,
          status_reason TEXT,
          reviewed_by TEXT,
          reviewed_at INTEGER,
          upvotes TEXT DEFAULT '[]',
          downvotes TEXT DEFAULT '[]',
          created_at INTEGER
        );
      `);
      await this.client.execute(`
        CREATE TABLE IF NOT EXISTS staff_shifts (
          id INTEGER PRIMARY KEY,
          guild_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          start_time INTEGER NOT NULL,
          status TEXT DEFAULT 'active',
          end_time INTEGER,
          duration_seconds INTEGER DEFAULT 0,
          ended_by TEXT DEFAULT 'user',
          last_action_time INTEGER
        );
      `);
      // 🔒 (سد R5-2) عمود آخر تفاعل للشيفت بالتلسو كمان — إعادة إنشاء الجدول ما تكفي للقواعد القديمة
      try { await this.client.execute('ALTER TABLE staff_shifts ADD COLUMN last_action_time INTEGER'); } catch (e) {}
      // 1.6.1 يجب التأكد ان الاعمدة الجديدة للباقات موجودة (قواعد تورسو أقدم من الأعمدة الجديدة)
      for (const col of ['required_role TEXT', 'min_level INTEGER DEFAULT 0', 'min_account_age INTEGER DEFAULT 0', 'extra_role TEXT', 'min_invites INTEGER DEFAULT 0', 'description TEXT', 'color TEXT', 'image TEXT', 'emoji TEXT', 'btn_style TEXT', 'entry_mode TEXT', 'notify_winners INTEGER DEFAULT 1', 'created_at INTEGER']) {
        try {
          const parts = col.split(' ');
          await this.client.execute({ sql: `ALTER TABLE giveaways ADD COLUMN ${parts[0]} ${parts.slice(1).join(' ')}` });
        } catch (e) { /* العمود موجود مسبقاً */ }
      }
      // 1.7 Create staff_activity and staff_ranks tables in Turso
      await this.client.execute(`
        CREATE TABLE IF NOT EXISTS staff_activity (
          guild_id TEXT NOT NULL,
          user_id TEXT NOT NULL,
          tickets_closed INTEGER DEFAULT 0,
          mod_actions INTEGER DEFAULT 0,
          bans_count INTEGER DEFAULT 0,
          kicks_count INTEGER DEFAULT 0,
          mutes_count INTEGER DEFAULT 0,
          warns_count INTEGER DEFAULT 0,
          messages_count INTEGER DEFAULT 0,
          voice_seconds INTEGER DEFAULT 0,
          streak_days INTEGER DEFAULT 0,
          last_active_day TEXT,
          points INTEGER DEFAULT 0,
          shift_seconds INTEGER DEFAULT 0,
          total_shifts INTEGER DEFAULT 0,
          PRIMARY KEY (guild_id, user_id)
        );
      `);

      await this.client.execute(`
        CREATE TABLE IF NOT EXISTS staff_ranks (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          guild_id TEXT NOT NULL,
          role_id TEXT NOT NULL,
          required_points INTEGER NOT NULL,
          rank_name TEXT,
          created_at INTEGER DEFAULT (strftime('%s','now')),
          UNIQUE(guild_id, role_id)
        );
      `);

      await this.client.execute(`
        CREATE TABLE IF NOT EXISTS invite_rewards (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          guild_id TEXT NOT NULL,
          role_id TEXT NOT NULL,
          required_invites INTEGER NOT NULL,
          UNIQUE(guild_id, role_id)
        );
      `);

      console.log('[TURSO] ' + E.success + E.success + ' Turso remote tables verified.');


      // 2. Restore users data from Turso to local SQLite (Restoring coins/streak/XP after container restart)
      try {
      const usersResult = await this.client.execute('SELECT * FROM users');
      if (usersResult.rows && usersResult.rows.length > 0) {
        console.log(`[TURSO] ${E.refresh} Restoring ${usersResult.rows.length} users from Turso into local SQLite...`);
        const insertOrReplace = localDb.prepare(`
          INSERT INTO users (user_id, guild_id, xp, level, coins, bank_balance, reputation, last_daily, last_work, last_game_reward, last_message_xp, wallpaper, warnings, streak, daily_xp, weekly_xp, xp_day, xp_week)
          VALUES (@user_id, @guild_id, @xp, @level, @coins, @bank_balance, @reputation, @last_daily, @last_work, @last_game_reward, @last_message_xp, @wallpaper, @warnings, @streak, @daily_xp, @weekly_xp, @xp_day, @xp_week)
          ON CONFLICT(user_id, guild_id) DO UPDATE SET
            coins = MAX(users.coins, excluded.coins),
            bank_balance = MAX(users.bank_balance, excluded.bank_balance),
            xp = MAX(users.xp, excluded.xp),
            level = MAX(users.level, excluded.level),
            last_daily = MAX(users.last_daily, excluded.last_daily),
            last_work = MAX(users.last_work, excluded.last_work),
            last_game_reward = MAX(users.last_game_reward, excluded.last_game_reward),
            streak = MAX(users.streak, excluded.streak),
            xp_day = CASE
              WHEN COALESCE(excluded.xp_day, '') > COALESCE(users.xp_day, '') THEN excluded.xp_day
              ELSE COALESCE(users.xp_day, '')
            END,
            daily_xp = CASE
              WHEN COALESCE(excluded.xp_day, '') > COALESCE(users.xp_day, '') THEN excluded.daily_xp
              WHEN COALESCE(excluded.xp_day, '') = COALESCE(users.xp_day, '') THEN MAX(COALESCE(users.daily_xp, 0), COALESCE(excluded.daily_xp, 0))
              ELSE COALESCE(users.daily_xp, 0)
            END,
            xp_week = CASE
              WHEN COALESCE(excluded.xp_week, '') > COALESCE(users.xp_week, '') THEN excluded.xp_week
              ELSE COALESCE(users.xp_week, '')
            END,
            weekly_xp = CASE
              WHEN COALESCE(excluded.xp_week, '') > COALESCE(users.xp_week, '') THEN excluded.weekly_xp
              WHEN COALESCE(excluded.xp_week, '') = COALESCE(users.xp_week, '') THEN MAX(COALESCE(users.weekly_xp, 0), COALESCE(excluded.weekly_xp, 0))
              ELSE COALESCE(users.weekly_xp, 0)
            END;
        `);

        const restoreTransaction = localDb.transaction((rows) => {
          for (const row of rows) {
            insertOrReplace.run({
              user_id: String(row.user_id),
              guild_id: String(row.guild_id),
              xp: Number(row.xp || 0),
              level: Number(row.level || 1),
              coins: Number(row.coins || 0),
              bank_balance: Number(row.bank_balance || 0),
              reputation: Number(row.reputation || 0),
              last_daily: Number(row.last_daily || 0),
              last_work: Number(row.last_work || 0),
              last_game_reward: Number(row.last_game_reward || 0),
              last_message_xp: Number(row.last_message_xp || 0),
              wallpaper: String(row.wallpaper || 'default'),
              warnings: Number(row.warnings || 0),
              streak: Number(row.streak || 0),
              daily_xp: Number(row.daily_xp || 0),
              weekly_xp: Number(row.weekly_xp || 0),
              xp_day: String(row.xp_day || ''),
              xp_week: String(row.xp_week || '')
            });
          }
        });

        restoreTransaction(usersResult.rows);
        console.log('[TURSO] ' + E.party + E.party + ' Data restoration complete! All gold and users successfully preserved.');
      } else {
        // If Turso is currently empty, push existing local users to Turso
        console.log('[TURSO] ' + E.info + E.info + ' Turso is currently empty. Initializing remote database with local data...');
        this.backupAllLocalUsers(localDb);
      }
      } catch (usersErr) {
        console.error('[TURSO] ' + E.warn + E.warn + ' Error restoring users table:', usersErr.message);
      }

      // 3. Restore user_profiles from Turso into local SQLite
      try {
        const profilesResult = await this.client.execute('SELECT * FROM user_profiles');
        if (profilesResult.rows && profilesResult.rows.length > 0) {
          console.log(`[TURSO] ${E.refresh} Restoring ${profilesResult.rows.length} user profiles from Turso into local SQLite...`);
          const insertProfile = localDb.prepare(`
            INSERT INTO user_profiles (user_id, username, display_name, avatar, avatar_url, updated_at)
            VALUES (@user_id, @username, @display_name, @avatar, @avatar_url, @updated_at)
            ON CONFLICT(user_id) DO UPDATE SET
              username = COALESCE(excluded.username, user_profiles.username),
              display_name = COALESCE(excluded.display_name, user_profiles.display_name),
              avatar = COALESCE(excluded.avatar, user_profiles.avatar),
              avatar_url = COALESCE(excluded.avatar_url, user_profiles.avatar_url),
              updated_at = excluded.updated_at
          `);

          const restoreProfilesTx = localDb.transaction((rows) => {
            for (const row of rows) {
              insertProfile.run({
                user_id: String(row.user_id),
                username: row.username ? String(row.username) : null,
                display_name: row.display_name ? String(row.display_name) : null,
                avatar: row.avatar ? String(row.avatar) : null,
                avatar_url: row.avatar_url ? String(row.avatar_url) : null,
                updated_at: Number(row.updated_at || 0)
              });
            }
          });

          restoreProfilesTx(profilesResult.rows);
          console.log('[TURSO] ' + E.party + E.party + ' User profiles successfully restored from Turso!');
        } else {
          this.backupAllLocalProfiles(localDb);
        }
      } catch (profErr) {
        console.error('[TURSO] ' + E.warn + E.warn + ' Error restoring user profiles:', profErr.message);
      }

      // 4. ✅ Restore guild_settings (including command_configs/aliases) from Turso into local SQLite
      try {
        const guildSettingsResult = await this.client.execute(
          "SELECT guild_id, settings_json FROM guild_settings WHERE settings_json IS NOT NULL AND settings_json != '{}'"
        );
        if (guildSettingsResult.rows && guildSettingsResult.rows.length > 0) {
          console.log(`[TURSO] ${E.refresh} Restoring ${guildSettingsResult.rows.length} guild settings from Turso into local SQLite...`);
          const restoreSettingsTx = localDb.transaction((rows) => {
            for (const row of rows) {
              try {
                const settingsObj = JSON.parse(row.settings_json || '{}');
                if (!settingsObj || typeof settingsObj !== 'object') continue;
                // Ensure guild row exists
                localDb.prepare('INSERT OR IGNORE INTO guild_settings (guild_id) VALUES (?)').run(String(row.guild_id));
                // Apply each setting key
                for (const [key, value] of Object.entries(settingsObj)) {
                  // 🔒 حراسة: المفتاح لازم يكون معرّف SQLite صالح — بيانات بعيدة تالفة/مسروقة لا تلمس SQL أبداً
                  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(String(key))) continue;
                  try {
                    localDb.prepare(`UPDATE guild_settings SET ${key} = ? WHERE guild_id = ?`).run(
                      typeof value === 'object' ? JSON.stringify(value) : value,
                      String(row.guild_id)
                    );
                  } catch (colErr) {
                    if (colErr.message && colErr.message.includes('no such column')) {
                      try {
                        const colType = typeof value === 'number' ? 'INTEGER' : 'TEXT';
                        localDb.exec(`ALTER TABLE guild_settings ADD COLUMN ${key} ${colType};`);
                        localDb.prepare(`UPDATE guild_settings SET ${key} = ? WHERE guild_id = ?`).run(
                          typeof value === 'object' ? JSON.stringify(value) : value,
                          String(row.guild_id)
                        );
                      } catch (addErr) {}
                    }
                  }
                }
              } catch (parseErr) {
                console.error(`[TURSO] ${E.warn} Failed to parse settings_json for guild ${row.guild_id}:`, parseErr.message);
              }
            }
          });
          restoreSettingsTx(guildSettingsResult.rows);
          console.log('[TURSO] ' + E.success + E.success + ' Guild settings (including command aliases) restored from Turso!');
          // ✅ Restore ticket system + autoresponders (user content must survive restarts)
          try { await this.restoreTable(localDb, 'auto_responders', 'id'); } catch (e) {}
          try { await this.restoreTable(localDb, 'ticket_panels', 'panel_id'); } catch (e) {}
          try { await this.restoreTable(localDb, 'tickets', 'id'); } catch (e) {}
          try { await this.restoreTable(localDb, 'ticket_ratings', 'id'); } catch (e) {}
          try { await this.restoreTable(localDb, 'ticket_transcripts', 'id'); } catch (e) {}
          try { await this.restoreTable(localDb, 'coin_transactions', 'id'); } catch (e) {}
          try { await this.restoreTable(localDb, 'store_items', 'id'); } catch (e) {}
          try { await this.restoreTable(localDb, 'store_transactions', 'id'); } catch (e) {}
          try { await this.restoreTable(localDb, 'user_inventory', 'id'); } catch (e) {}
          // 🔒 ضروري: العقوبات/القرع/الاقتراحات/الشيفتات تستعاد من Turso — فقدانها على القرص المؤقت يعني تيمبان/سجن دائم وقرعة مسحوبة
          try { await this.restoreTable(localDb, 'jail_users', ['guild_id', 'user_id']); } catch (e) {}
          try { await this.restoreTable(localDb, 'temp_mutes', 'id'); } catch (e) {}
          try { await this.restoreTable(localDb, 'temp_bans', 'id'); } catch (e) {}
          try { await this.restoreTable(localDb, 'temp_roles', ['guild_id', 'user_id', 'role_id']); } catch (e) {}
          try { await this.restoreTable(localDb, 'giveaways', 'id'); } catch (e) {}
          try { await this.restoreTable(localDb, 'suggestions', 'id'); } catch (e) {}
          try { await this.restoreTable(localDb, 'staff_shifts', 'id'); } catch (e) {}
          // ✅ Push back any local-only rows (created before sync existed) so nothing is lost
          try { await this.backupTable(localDb, 'auto_responders', 'id'); } catch (e) {}
          try { await this.backupTable(localDb, 'ticket_panels', 'panel_id'); } catch (e) {}
          try { await this.backupTable(localDb, 'tickets', 'id'); } catch (e) {}
          try { await this.backupTable(localDb, 'ticket_ratings', 'id'); } catch (e) {}
          try { await this.backupTable(localDb, 'ticket_transcripts', 'id'); } catch (e) {}
          try { await this.backupTable(localDb, 'coin_transactions', 'id'); } catch (e) {}
          try { await this.backupTable(localDb, 'store_items', 'id'); } catch (e) {}
          try { await this.backupTable(localDb, 'store_transactions', 'id'); } catch (e) {}
          try { await this.backupTable(localDb, 'user_inventory', 'id'); } catch (e) {}
          // 🔒 ونفسها بالعكس: صفوف محلية قديمة أُنشئت قبل وجود التزامن — تُدفع ب Turso حتى لا تضيع
          try { await this.backupTable(localDb, 'jail_users', ['guild_id', 'user_id']); } catch (e) {}
          try { await this.backupTable(localDb, 'temp_mutes', 'id'); } catch (e) {}
          try { await this.backupTable(localDb, 'temp_bans', 'id'); } catch (e) {}
          try { await this.backupTable(localDb, 'temp_roles', ['guild_id', 'user_id', 'role_id']); } catch (e) {}
          try { await this.backupTable(localDb, 'giveaways', 'id'); } catch (e) {}
          try { await this.backupTable(localDb, 'suggestions', 'id'); } catch (e) {}
          try { await this.backupTable(localDb, 'staff_shifts', 'id'); } catch (e) {}
        } else {
          // Turso has no guild settings yet — push local ones to Turso
          console.log('[TURSO] ' + E.info + E.info + ' No guild settings in Turso yet. Pushing local guild settings to Turso...');
          this.backupAllLocalGuildSettings(localDb);
        }
      } catch (gsErr) {
        console.error('[TURSO] ' + E.warn + E.warn + ' Error restoring guild settings:', gsErr.message);
      }

      // 🔒 إعدادات الخصوصية: استعادة من Turso + دفع المحلي (حتى لا تضيع عند إعادة تشغيل Render)
      try { await this.restoreTable(localDb, 'user_privacy', 'user_id'); } catch (e) {}
      try { await this.backupTable(localDb, 'user_privacy', 'user_id'); } catch (e) {}
      try { await this.restoreTable(localDb, 'user_backgrounds', ['user_id', 'background_id']); } catch (e) {}
      try { await this.backupTable(localDb, 'user_backgrounds', ['user_id', 'background_id']); } catch (e) {}
      try { await this.restoreTable(localDb, 'user_badges', ['user_id', 'badge_id']); } catch (e) {}
      try { await this.backupTable(localDb, 'user_badges', ['user_id', 'badge_id']); } catch (e) {}

      // جداول عامة دائمة: إنشاء بعيد من سكيمة المحلي ثم مزامنة كاملة (لقطات + شواهد حذف)
      for (const g of GENERIC_SYNC_TABLES) {
        try { await this.ensureRemoteTable(localDb, g.table); } catch (e) {}
      }
      try { await this.syncGenericTables(localDb); } catch (e) {}

      // 4.5 Restore guild banner bytes from Turso + rewrite local files so /uploads URLs keep working
      try {
        const bannerRes = await this.client.execute('SELECT guild_id, mime, data_b64 FROM guild_banners');
        if (bannerRes?.rows?.length > 0) {
          console.log(`[TURSO] ${E.refresh} Restoring ${bannerRes.rows.length} guild banners from Turso...`);
          const upBanner = localDb.prepare(`
            INSERT INTO guild_banners (guild_id, mime, data_b64, updated_at)
            VALUES (@guild_id, @mime, @data_b64, @updated_at)
            ON CONFLICT(guild_id) DO UPDATE SET
              mime = excluded.mime, data_b64 = excluded.data_b64, updated_at = excluded.updated_at
          `);
          const fs = require('fs');
          const path = require('path');
          const upDir = path.join(__dirname, '..', 'dashboard', 'public', 'uploads');
          try { if (!fs.existsSync(upDir)) fs.mkdirSync(upDir, { recursive: true }); } catch {}
          const txB = localDb.transaction((rows) => {
            for (const r of rows) {
              try {
                const gid = String(r.guild_id);
                const b64 = r.data_b64 ? String(r.data_b64) : '';
                if (!b64) continue;
                upBanner.run({ guild_id: gid, mime: r.mime ? String(r.mime) : 'image/png', data_b64: b64, updated_at: Date.now() });
                // أعد كتابة الملف المحلي بنفس الاسم المخزن في welcome_banner_image حتى يعمل الرابط مجدداً
                try {
                  const gs = localDb.prepare('SELECT welcome_banner_image FROM guild_settings WHERE guild_id = ?').get(gid);
                  const m = String(gs?.welcome_banner_image || '').match(/\/uploads\/([^?#\/]+)$/);
                  if (m) {
                    const fp = path.join(upDir, path.basename(m[1]));
                    if (!fs.existsSync(fp)) {
                      // 🔒 فحص magic bytes قبل الكتابة: الصف القادم من Turso لازم يكون صورة حقيقية (لا HTML/JS مخادع)
                      const _b = Buffer.from(b64, 'base64');
                      const _isImage = _b.length > 16 && (
                        (_b[0] === 0x89 && _b[1] === 0x50 && _b[2] === 0x4E && _b[3] === 0x47) ||        // PNG
                        (_b[0] === 0xFF && _b[1] === 0xD8) ||                                          // JPEG
                        (_b.toString('ascii', 0, 3) === 'GIF') ||                                      // GIF
                        (_b.toString('ascii', 0, 4) === 'RIFF' && _b.toString('ascii', 8, 12) === 'WEBP') // WEBP
                      );
                      if (_isImage) fs.writeFileSync(fp, _b); else console.log('[TURSO] ' + E.warn + E.warn + ' Banner restore skipped — payload is not a real image (guild ' + gid + ').');
                    }
                  }
                } catch {}
              } catch {}
            }
          });
          txB(bannerRes.rows);
          console.log('[TURSO] ' + E.success + E.success + ' Guild banners restored (bytes + files).');
        } else {
          this.backupAllLocalBanners(localDb);
        }
      } catch (bErr) {
        console.error('[TURSO] ' + E.warn + E.warn + ' Error restoring guild banners:', bErr.message);
      }

      // 5. Restore staff_activity from Turso
      try {
        const staffRes = await this.client.execute('SELECT * FROM staff_activity');
        if (staffRes?.rows?.length > 0) {
          console.log(`[TURSO] ${E.refresh} Restoring ${staffRes.rows.length} staff activity records from Turso into local SQLite...`);
          const insStaff = localDb.prepare(`
            INSERT INTO staff_activity (guild_id, user_id, tickets_closed, mod_actions, bans_count, kicks_count, mutes_count, warns_count, messages_count, voice_seconds, streak_days, last_active_day, points, shift_seconds, total_shifts)
            VALUES (@guild_id, @user_id, @tickets_closed, @mod_actions, @bans_count, @kicks_count, @mutes_count, @warns_count, @messages_count, @voice_seconds, @streak_days, @last_active_day, @points, @shift_seconds, @total_shifts)
            ON CONFLICT(guild_id, user_id) DO UPDATE SET
              tickets_closed = MAX(staff_activity.tickets_closed, excluded.tickets_closed),
              mod_actions = MAX(staff_activity.mod_actions, excluded.mod_actions),
              points = MAX(staff_activity.points, excluded.points),
              shift_seconds = MAX(staff_activity.shift_seconds, excluded.shift_seconds),
              total_shifts = MAX(staff_activity.total_shifts, excluded.total_shifts);
          `);
          const tx = localDb.transaction((rows) => {
            for (const r of rows) {
              insStaff.run({
                guild_id: String(r.guild_id),
                user_id: String(r.user_id),
                tickets_closed: Number(r.tickets_closed || 0),
                mod_actions: Number(r.mod_actions || 0),
                bans_count: Number(r.bans_count || 0),
                kicks_count: Number(r.kicks_count || 0),
                mutes_count: Number(r.mutes_count || 0),
                warns_count: Number(r.warns_count || 0),
                messages_count: Number(r.messages_count || 0),
                voice_seconds: Number(r.voice_seconds || 0),
                streak_days: Number(r.streak_days || 0),
                last_active_day: r.last_active_day ? String(r.last_active_day) : null,
                points: Number(r.points || 0),
                shift_seconds: Number(r.shift_seconds || 0),
                total_shifts: Number(r.total_shifts || 0)
              });
            }
          });
          tx(staffRes.rows);
          console.log('[TURSO] ' + E.success + E.success + ' Staff activity successfully restored from Turso!');
        } else {
          this.backupAllLocalStaffActivity(localDb);
        }
      } catch (staffErr) {
        console.error('[TURSO] ' + E.warn + E.warn + ' Error restoring staff activity:', staffErr.message);
      }

      // 6. Restore staff_ranks from Turso
      try {
        const ranksRes = await this.client.execute('SELECT * FROM staff_ranks');
        if (ranksRes?.rows?.length > 0) {
          const insRank = localDb.prepare(`
            INSERT INTO staff_ranks (guild_id, role_id, required_points, rank_name)
            VALUES (@guild_id, @role_id, @required_points, @rank_name)
            ON CONFLICT(guild_id, role_id) DO UPDATE SET
              required_points = excluded.required_points,
              rank_name = excluded.rank_name;
          `);
          const rTx = localDb.transaction((rows) => {
            for (const r of rows) {
              insRank.run({
                guild_id: String(r.guild_id),
                role_id: String(r.role_id),
                required_points: Number(r.required_points || 0),
                rank_name: r.rank_name ? String(r.rank_name) : null
              });
            }
          });
          rTx(ranksRes.rows);
          console.log('[TURSO] ' + E.success + E.success + ' Staff ranks successfully restored from Turso!');
        } else {
          this.backupAllLocalStaffRanks(localDb);
        }
      } catch (rankErr) {
        console.error('[TURSO] ' + E.warn + E.warn + ' Error restoring staff ranks:', rankErr.message);
      }

      // 7. Restore invite_rewards from Turso
      try {
        const rewardsRes = await this.client.execute('SELECT * FROM invite_rewards');
        if (rewardsRes?.rows?.length > 0) {
          const insReward = localDb.prepare(`
            INSERT INTO invite_rewards (guild_id, role_id, required_invites)
            VALUES (@guild_id, @role_id, @required_invites)
            ON CONFLICT(guild_id, role_id) DO UPDATE SET
              required_invites = excluded.required_invites;
          `);
          const rewTx = localDb.transaction((rows) => {
            for (const r of rows) {
              insReward.run({
                guild_id: String(r.guild_id),
                role_id: String(r.role_id),
                required_invites: Number(r.required_invites || 0)
              });
            }
          });
          rewTx(rewardsRes.rows);
          console.log('[TURSO] ' + E.success + E.success + ' Invite rewards successfully restored from Turso!');
        } else {
          this.backupAllLocalInviteRewards(localDb);
        }
      } catch (rewErr) {
        console.error('[TURSO] ' + E.warn + E.warn + ' Error restoring invite rewards:', rewErr.message);
      }

      // ✅ بعد انتهاء كل الاستعادة — مسح cache الداشبورد حتى يظهر الـ leaderboard بالبيانات الصحيحة
      if (typeof global._nebulaDashboardClearCaches === 'function') {
        setTimeout(() => {
          try { global._nebulaDashboardClearCaches(); } catch(e) {}
        }, 1000);
      }

    } catch (err) {
      console.error('[TURSO] ' + E.warn + E.warn + ' Error during initAndRestore:', err.message);
    } finally {
      // ⏱️ المزامنة الدورية تبدأ دائماً حتى لو فشلت خطوة من خطوات الاستعادة
      try { this._startPeriodicPull(localDb); } catch (e) {}
    }
  }

  /**
   * 🔄 جدولة مزامنة دورية خفيفة لسحب أحدث الرصيد والبروفايلات من Turso كل دقيقتين
   */
  _startPeriodicPull(localDb) {
    if (!this.enabled || !this.client) return;
    if (this._periodicSyncStarted) return;
    this._periodicSyncStarted = true;
    setInterval(() => {
      this.pullLatestFromTurso(localDb).catch(e => console.error('[TURSO] Periodic pull error:', e.message));
    }, 2 * 60 * 1000);
    console.log('[TURSO] ' + E.clock + E.clock + ' Periodic pull from Turso scheduled (every 2 minutes).');
  }

  /**
   * 🩹 Self-heal: سحب فوري من Turso عند حاجة الداشبورد (مخنوق — مرّة بالدقيقة كحد أقصى)
   * يعيد true إذا نفّذ سحبة فعلية.
   */
  async ensureFreshPull(localDb, minIntervalMs = 60000) {
    if (!this.enabled || !this.client || !localDb || !localDb.prepare) return false;
    const now = Date.now();
    if (this._lastTursoPull && (now - this._lastTursoPull) < minIntervalMs) return false;
    this._lastTursoPull = now;
    try {
      const before = localDb.prepare('SELECT COUNT(*) as n FROM users').get()?.n || 0;
      await this.pullLatestFromTurso(localDb);
      const after = localDb.prepare('SELECT COUNT(*) as n FROM users').get()?.n || 0;
      if (after > before) console.log(`[TURSO] ${E.welcome} Self-heal pull: +${after - before} users pulled into local DB.`);
      return true;
    } catch (e) {
      return false;
    }
  }

  /**
   * 🔄 يسحب أحدث العملات والبيانات من Turso لتحديث SQLite المحلي باستمرار
   */
  async pullLatestFromTurso(localDb) {
    if (!this.enabled || !this.client) return;
    try {
      const res = await this.client.execute('SELECT user_id, guild_id, coins, bank_balance, xp, level, reputation, streak, last_daily, wallpaper, daily_xp, weekly_xp, xp_day, xp_week FROM users');
      if (res?.rows?.length > 0) {
        const updateStmt = localDb.prepare(`
          INSERT INTO users (user_id, guild_id, xp, level, coins, bank_balance, reputation, last_daily, wallpaper, streak, daily_xp, weekly_xp, xp_day, xp_week)
          VALUES (@user_id, @guild_id, @xp, @level, @coins, @bank_balance, @reputation, @last_daily, @wallpaper, @streak, @daily_xp, @weekly_xp, @xp_day, @xp_week)
          ON CONFLICT(user_id, guild_id) DO UPDATE SET
            coins = MAX(users.coins, excluded.coins),
            bank_balance = MAX(users.bank_balance, excluded.bank_balance),
            xp = MAX(users.xp, excluded.xp),
            level = MAX(users.level, excluded.level),
            reputation = MAX(users.reputation, excluded.reputation),
            last_daily = MAX(users.last_daily, excluded.last_daily),
            streak = MAX(users.streak, excluded.streak),
            wallpaper = CASE WHEN excluded.wallpaper IS NOT NULL AND excluded.wallpaper != 'default' THEN excluded.wallpaper ELSE users.wallpaper END,
            xp_day = CASE
              WHEN COALESCE(excluded.xp_day, '') > COALESCE(users.xp_day, '') THEN excluded.xp_day
              ELSE COALESCE(users.xp_day, '')
            END,
            daily_xp = CASE
              WHEN COALESCE(excluded.xp_day, '') > COALESCE(users.xp_day, '') THEN excluded.daily_xp
              WHEN COALESCE(excluded.xp_day, '') = COALESCE(users.xp_day, '') THEN MAX(COALESCE(users.daily_xp, 0), COALESCE(excluded.daily_xp, 0))
              ELSE COALESCE(users.daily_xp, 0)
            END,
            xp_week = CASE
              WHEN COALESCE(excluded.xp_week, '') > COALESCE(users.xp_week, '') THEN excluded.xp_week
              ELSE COALESCE(users.xp_week, '')
            END,
            weekly_xp = CASE
              WHEN COALESCE(excluded.xp_week, '') > COALESCE(users.xp_week, '') THEN excluded.weekly_xp
              WHEN COALESCE(excluded.xp_week, '') = COALESCE(users.xp_week, '') THEN MAX(COALESCE(users.weekly_xp, 0), COALESCE(excluded.weekly_xp, 0))
              ELSE COALESCE(users.weekly_xp, 0)
            END;
        `);
        const tx = localDb.transaction((rows) => {
          for (const row of rows) {
            updateStmt.run({
              user_id: String(row.user_id),
              guild_id: String(row.guild_id || 'global'),
              xp: Number(row.xp || 0),
              level: Number(row.level || 1),
              coins: Number(row.coins || 0),
              bank_balance: Number(row.bank_balance || 0),
              reputation: Number(row.reputation || 0),
              last_daily: Number(row.last_daily || 0),
              wallpaper: String(row.wallpaper || 'default'),
              streak: Number(row.streak || 0),
              daily_xp: Number(row.daily_xp || 0),
              weekly_xp: Number(row.weekly_xp || 0),
              xp_day: String(row.xp_day || ''),
              xp_week: String(row.xp_week || '')
            });
          }
        });
        tx(res.rows);
        this._lastPullRows = res.rows.length;
      }

      // أيضا سحب user_profiles
      const profRes = await this.client.execute('SELECT user_id, username, display_name, avatar, avatar_url, updated_at FROM user_profiles');
      if (profRes?.rows?.length > 0) {
        const profStmt = localDb.prepare(`
          INSERT INTO user_profiles (user_id, username, display_name, avatar, avatar_url, updated_at)
          VALUES (@user_id, @username, @display_name, @avatar, @avatar_url, @updated_at)
          ON CONFLICT(user_id) DO UPDATE SET
            display_name = COALESCE(excluded.display_name, user_profiles.display_name),
            username = COALESCE(excluded.username, user_profiles.username),
            avatar = COALESCE(excluded.avatar, user_profiles.avatar),
            avatar_url = COALESCE(excluded.avatar_url, user_profiles.avatar_url),
            updated_at = MAX(user_profiles.updated_at, excluded.updated_at);
        `);
        const profTx = localDb.transaction((rows) => {
          for (const r of rows) {
            profStmt.run({
              user_id: String(r.user_id),
              username: r.username ? String(r.username) : null,
              display_name: r.display_name ? String(r.display_name) : null,
              avatar: r.avatar ? String(r.avatar) : null,
              avatar_url: r.avatar_url ? String(r.avatar_url) : null,
              updated_at: Number(r.updated_at || 0)
            });
          }
        });
        profTx(profRes.rows);
      }

      // أيضا سحب user_privacy (إعدادات الخصوصية — الأحدث حسب updated_at يفوز)
      try {
        const privRes = await this.client.execute('SELECT user_id, hide_all, hide_from_coins_lb, hide_from_xp_lb, hide_from_rep_lb, hide_balance, updated_at FROM user_privacy');
        if (privRes?.rows?.length > 0) {
          const privStmt = localDb.prepare(`
            INSERT INTO user_privacy (user_id, hide_all, hide_from_coins_lb, hide_from_xp_lb, hide_from_rep_lb, hide_balance, updated_at)
            VALUES (@user_id, @hide_all, @hide_from_coins_lb, @hide_from_xp_lb, @hide_from_rep_lb, @hide_balance, @updated_at)
            ON CONFLICT(user_id) DO UPDATE SET
              hide_all = CASE WHEN excluded.updated_at >= user_privacy.updated_at THEN excluded.hide_all ELSE user_privacy.hide_all END,
              hide_from_coins_lb = CASE WHEN excluded.updated_at >= user_privacy.updated_at THEN excluded.hide_from_coins_lb ELSE user_privacy.hide_from_coins_lb END,
              hide_from_xp_lb = CASE WHEN excluded.updated_at >= user_privacy.updated_at THEN excluded.hide_from_xp_lb ELSE user_privacy.hide_from_xp_lb END,
              hide_from_rep_lb = CASE WHEN excluded.updated_at >= user_privacy.updated_at THEN excluded.hide_from_rep_lb ELSE user_privacy.hide_from_rep_lb END,
              hide_balance = CASE WHEN excluded.updated_at >= user_privacy.updated_at THEN excluded.hide_balance ELSE user_privacy.hide_balance END,
              updated_at = MAX(user_privacy.updated_at, excluded.updated_at);
          `);
          const privTx = localDb.transaction((rows) => {
            for (const r of rows) {
              privStmt.run({
                user_id: String(r.user_id),
                hide_all: Number(r.hide_all || 0),
                hide_from_coins_lb: Number(r.hide_from_coins_lb || 0),
                hide_from_xp_lb: Number(r.hide_from_xp_lb || 0),
                hide_from_rep_lb: Number(r.hide_from_rep_lb || 0),
                hide_balance: Number(r.hide_balance || 0),
                updated_at: Number(r.updated_at || 0)
              });
            }
          });
          privTx(privRes.rows);
        }
      } catch (e) {}

      // أيضا سحب user_backgrounds (ملكية الخلفيات)
      try {
        const bgRes = await this.client.execute('SELECT user_id, background_id, purchased_at FROM user_backgrounds');
        if (bgRes?.rows?.length > 0) {
          const bgStmt = localDb.prepare(`
            INSERT INTO user_backgrounds (user_id, background_id, purchased_at)
            VALUES (@user_id, @background_id, @purchased_at)
            ON CONFLICT(user_id, background_id) DO UPDATE SET
              purchased_at = MIN(user_backgrounds.purchased_at, excluded.purchased_at);
          `);
          const bgTx = localDb.transaction((rows) => {
            for (const r of rows) {
              bgStmt.run({
                user_id: String(r.user_id),
                background_id: String(r.background_id),
                purchased_at: Number(r.purchased_at || 0)
              });
            }
          });
          bgTx(bgRes.rows);
        }
      } catch (e) {}

      // أيضا سحب user_badges (ملكية الشارات وحالة التفعيل)
      try {
        const bdRes = await this.client.execute('SELECT user_id, badge_id, equipped, acquired_at FROM user_badges');
        if (bdRes?.rows?.length > 0) {
          const bdStmt = localDb.prepare(`
            INSERT INTO user_badges (user_id, badge_id, equipped, acquired_at)
            VALUES (@user_id, @badge_id, @equipped, @acquired_at)
            ON CONFLICT(user_id, badge_id) DO UPDATE SET
              equipped = excluded.equipped,
              acquired_at = MIN(user_badges.acquired_at, excluded.acquired_at);
          `);
          const bdTx = localDb.transaction((rows) => {
            for (const r of rows) {
              bdStmt.run({
                user_id: String(r.user_id),
                badge_id: String(r.badge_id),
                equipped: Number(r.equipped || 0),
                acquired_at: Number(r.acquired_at || 0)
              });
            }
          });
          bdTx(bdRes.rows);
        }
      } catch (e) {}

      // جداول عامة دائمة: مزامنة بلقطات تجزئة وشواهد حذف (لا بعث للصفوف المحذوفة)
      try { await this.syncGenericTables(localDb); } catch (e) {}

      this.lastPull = { at: Date.now(), rows: this._lastPullRows || 0, ok: true, err: null };
    } catch (e) {
      this.lastPull = { at: Date.now(), rows: 0, ok: false, err: e.message };
      console.error('[TURSO] ' + E.warn + E.warn + ' Pull from Turso failed:', e.message);
    }
  }

  /**
   * Syncs a specific user's latest coins, streak, and daily state immediately to Turso
   */
  queueUserSync(userData) {
    if (!this.enabled || !this.client || !userData || !userData.user_id) return;

    const sql = `
      INSERT INTO users (user_id, guild_id, xp, level, coins, bank_balance, reputation, last_daily, last_work, last_game_reward, last_message_xp, wallpaper, warnings, streak, daily_xp, weekly_xp, xp_day, xp_week)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, guild_id) DO UPDATE SET
        coins = excluded.coins,
        bank_balance = excluded.bank_balance,
        xp = excluded.xp,
        level = excluded.level,
        last_daily = excluded.last_daily,
        last_work = excluded.last_work,
        last_game_reward = excluded.last_game_reward,
        streak = excluded.streak,
        reputation = excluded.reputation,
        wallpaper = excluded.wallpaper,
        warnings = excluded.warnings,
        daily_xp = excluded.daily_xp,
        weekly_xp = excluded.weekly_xp,
        xp_day = excluded.xp_day,
        xp_week = excluded.xp_week;
    `;
    const args = [
      String(userData.user_id),
      String(userData.guild_id || 'global'),
      Number(userData.xp || 0),
      Number(userData.level || 1),
      Number(userData.coins || 0),
      Number(userData.bank_balance || 0),
      Number(userData.reputation || 0),
      Number(userData.last_daily || 0),
      Number(userData.last_work || 0),
      Number(userData.last_game_reward || 0),
      Number(userData.last_message_xp || 0),
      String(userData.wallpaper || 'default'),
      Number(userData.warnings || 0),
      Number(userData.streak || 0),
      Number(userData.daily_xp || 0),
      Number(userData.weekly_xp || 0),
      String(userData.xp_day || ''),
      String(userData.xp_week || '')
    ];

    this.enqueue({ sql, args });
  }

  // 🛡️ pkCol يقبل مصفوفة (مفاتيح مركبة مثل jail_users(guild_id, user_id)) أو نص مفرد
  _normPks(pkCol) {
    const list = Array.isArray(pkCol) ? pkCol : String(pkCol || '').split('|');
    const ok = list.map(c => String(c || '').trim()).filter(c => /^[A-Za-z_][A-Za-z0-9_]*$/.test(c));
    return (ok.length > 0 && ok.length === list.length) ? ok : null;
  }

  /**
   * ✅ Generic row sync for any table with a PK (auto_responders, tickets, ticket_panels, ...
   * and composite-key rows like jail_users / temp_roles). Upserts the full row into Turso.
   */
  queueTableRowSync(table, pkCol, row) {
    if (!this.enabled || !this.client || !table || !pkCol || !row) return;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(table)) return;
    const built = this._buildRowUpsert(table, pkCol, row);
    if (!built) return;
    this.enqueue(built);
  }

  _buildRowUpsert(table, pkCol, row) {
    const pks = this._normPks(pkCol);
    if (!pks) return null;
    try {
      const cols = Object.keys(row).filter(c => /^[A-Za-z_][A-Za-z0-9_]*$/.test(c) && row[c] !== undefined);
      if (!pks.every(pk => cols.includes(pk))) return null;
      const args = cols.map(c => {
        const v = row[c];
        if (typeof v === 'bigint') return Number(v);
        return (typeof v === 'object' && v !== null) ? JSON.stringify(v) : v;
      });
      const ph = cols.map(() => '?').join(', ');
      const upd = cols.filter(c => !pks.includes(c)).map(c => `${c} = excluded.${c}`).join(', ');
      const sql = upd
        ? `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${ph}) ON CONFLICT(${pks.join(', ')}) DO UPDATE SET ${upd};`
        : `INSERT OR IGNORE INTO ${table} (${cols.join(', ')}) VALUES (${ph});`;
      return { sql, args };
    } catch (e) { return null; }
  }

  // كتابة مباشرة مؤكدة لصف واحد في Turso مع إعادة محاولة بتراجع أسي (مسار الشراء الحرج)
  async upsertRowNow(table, pkCol, row, attempts = 5) {
    if (!this.enabled || !this.client) return false;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(table)) return false;
    const built = this._buildRowUpsert(table, pkCol, row);
    if (!built) return false;
    let delay = 300;
    let lastErr = null;
    for (let i = 0; i < attempts; i++) {
      try {
        await this.client.execute(built);
        return true;
      } catch (e) {
        lastErr = e;
        if (i < attempts - 1) await new Promise(r => setTimeout(r, delay));
        delay = Math.min(4000, delay * 2);
      }
    }
    console.error('[TURSO] ' + E.error + E.error + ' upsertRowNow failed for', table, 'after', attempts, 'attempts:', lastErr && lastErr.message);
    return false;
  }

  // مطالبة Turso لرسالة الحالة: مفتاح فريد لكل نافذة زمنية — عملية واحدة فقط تفوز عبر كل النسخ
  async claimOnce(key) {
    if (!this.enabled || !this.client) return true;
    try {
      await this.client.execute(`CREATE TABLE IF NOT EXISTS bot_online_claims (claim_key TEXT PRIMARY KEY, claimed_at INTEGER NOT NULL)`);
      const r = await this.client.execute({
        sql: 'INSERT OR IGNORE INTO bot_online_claims (claim_key, claimed_at) VALUES (?, ?)',
        args: [String(key), Date.now()],
      });
      const affected = r && (r.rowsAffected !== undefined ? r.rowsAffected : (r.changes !== undefined ? r.changes : 1));
      return Number(affected) > 0;
    } catch (e) {
      console.error('[TURSO] ' + E.warn + E.warn + ' claimOnce unavailable, allowing send (in-process guard still applies):', e && e.message);
      return true; // عند تعذر Turso: لا نمنع الرسالة (الحارس داخل العملية يبقى)
    }
  }

  // تحرير مطالبة (عند فشل الشراء/التعويض حتى لا يُحظر المستخدم نهائياً من العنصر)
  async releaseClaim(key) {
    if (!this.enabled || !this.client) return false;
    try {
      await this.client.execute({ sql: 'DELETE FROM bot_online_claims WHERE claim_key = ?', args: [String(key)] });
      return true;
    } catch (e) { return false; }
  }

  /**
   * ✅ Generic row delete for any table (single or composite pk).
   * `id` يقبل قيمة واحدة أو قيم مرتّبة بنفس ترتيب pkCol للمركب.
   */
  queueTableRowDelete(table, pkCol, id) {
    if (!this.enabled || !this.client || !table || !pkCol || id === undefined || id === null) return;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(table)) return;
    const pks = this._normPks(pkCol);
    if (!pks) return;
    try {
      const vals = Array.isArray(id) ? id : [id];
      if (vals.length !== pks.length) return;
      const whr = pks.map(pk => `${pk} = ?`).join(' AND ');
      this.enqueue({ sql: `DELETE FROM ${table} WHERE ${whr}`, args: vals });
    } catch (e) {}
  }

  /**
   * ✅ Pushes all local rows of a table to Turso (used at boot to preserve
   * pre-existing rows created before sync existed — union with restore).
   */
  async backupTable(localDb, table, pkCol) {
    if (!this.enabled || !this.client) return 0;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(table)) return 0;
    // 🔒 (سد R5-1) دعم المفتاح المركّب — كان يتخرب على المصفوفة ("guild_id,user_id" تفشل بالـregex)
    // فاستعادة/دفع jail_users وtemp_roles عند الإقلاع كانت ترجع 0 صامتة والعقوبات تضيع بعد كل نشر
    const pks = this._normPks(pkCol);
    if (!pks) return 0;
    try {
      const rows = localDb.prepare(`SELECT * FROM ${table}`).all();
      let n = 0;
      for (const r of rows) {
        try {
          if (!r || typeof r !== 'object' || Array.isArray(r)) continue;
          if (!pks.every(pk => r[pk] !== undefined && r[pk] !== null)) continue;
          this.queueTableRowSync(table, pks, r);
          n++;
        } catch (e) {}
      }
      if (n > 0) console.log(`[TURSO] ${E.send} Pushed ${n} local rows of ${table} to Turso.`);
      return n;
    } catch (e) { return 0; }
  }

  /**
   * ✅ Generic restore of a whole table from Turso into local SQLite at boot.
   */
  async restoreTable(localDb, table, pkCol) {
    if (!this.enabled || !this.client) return 0;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(table)) return 0;
    // 🔒 (سد R5-1) نفس الدعم المركب — استعادة jail_users/temp_roles من تلسو كانت واقفة هنا بصمت
    const pks = this._normPks(pkCol);
    if (!pks) return 0;
    try {
      const res = await this.client.execute(`SELECT * FROM ${table}`);
      if (!res || !res.rows || res.rows.length === 0) return 0;
      let n = 0;
      const tx = localDb.transaction((rows) => {
        for (const r of rows) {
          try {
            if (!r || typeof r !== 'object' || Array.isArray(r)) continue;
            const cols = Object.keys(r).filter(c => /^[A-Za-z_][A-Za-z0-9_]*$/.test(c));
            if (!pks.every(pk => cols.includes(pk))) continue;
            const vals = cols.map(c => {
              const v = r[c];
              if (typeof v === 'bigint') return Number(v);
              return (typeof v === 'object' && v !== null) ? JSON.stringify(v) : v;
            });
            const ph = cols.map(() => '?').join(', ');
            const upd = cols.filter(c => !pks.includes(c)).map(c => `${c} = excluded.${c}`).join(', ');
            const sql = upd
              ? `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${ph}) ON CONFLICT(${pks.join(', ')}) DO UPDATE SET ${upd}`
              : `INSERT OR IGNORE INTO ${table} (${cols.join(', ')}) VALUES (${ph})`;
            localDb.prepare(sql).run(...vals);
            n++;
          } catch (e) {}
        }
      });
      tx(res.rows);
      if (n > 0) console.log(`[TURSO] ${E.success} Restored ${n} rows into ${table}.`);
      return n;
    } catch (e) { return 0; }
  }

  /**
   * إنشاء الجدول عن بُعد من سكيمة SQLite المحلي (sqlite_master) + إضافة أي أعمدة
   * ناقصة أُضيفت محلياً عبر ALTER لاحقاً (مثل applications.reviewer_role).
   */
  async ensureRemoteTable(localDb, table) {
    if (!this.enabled || !this.client || !localDb) return;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(table)) return;
    try {
      const row = localDb.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(table);
      if (row && row.sql) {
        try { await this.client.execute(row.sql); } catch (e) { /* موجود أصلاً عن بُعد */ }
      }
      const localCols = localDb.prepare(`PRAGMA table_info(${table})`).all();
      const remote = await this.client.execute(`PRAGMA table_info(${table})`);
      const remoteCols = new Set((remote.rows || []).map(r => String(r.name)));
      for (const c of localCols) {
        if (!c || !c.name || remoteCols.has(String(c.name))) continue;
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(String(c.name))) continue;
        const type = /^[A-Za-z0-9_() ]*$/.test(String(c.type || 'TEXT')) && c.type ? String(c.type) : 'TEXT';
        try { await this.client.execute(`ALTER TABLE ${table} ADD COLUMN ${c.name} ${type}`); } catch (e) {}
      }
    } catch (e) {}
  }

  _pkJsonOf(row, pks) {
    return JSON.stringify(pks.map(pk => {
      const v = row ? row[pk] : null;
      return v === undefined ? null : v;
    }));
  }

  _upsertLocalRow(localDb, table, pks, r) {
    try {
      const cols = Object.keys(r || {}).filter(c => /^[A-Za-z_][A-Za-z0-9_]*$/.test(c));
      if (!pks.every(pk => cols.includes(pk))) return;
      const vals = cols.map(c => {
        const v = r[c];
        if (typeof v === 'bigint') return Number(v);
        return (typeof v === 'object' && v !== null) ? JSON.stringify(v) : v;
      });
      const ph = cols.map(() => '?').join(', ');
      const upd = cols.filter(c => !pks.includes(c)).map(c => `${c} = excluded.${c}`).join(', ');
      const sql = upd
        ? `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${ph}) ON CONFLICT(${pks.join(', ')}) DO UPDATE SET ${upd}`
        : `INSERT OR IGNORE INTO ${table} (${cols.join(', ')}) VALUES (${ph})`;
      localDb.prepare(sql).run(...vals);
    } catch (e) {}
  }

  _deleteLocalByPk(localDb, table, pks, pkJson) {
    try {
      const vals = JSON.parse(pkJson);
      const whr = pks.map(pk => `${pk} = ?`).join(' AND ');
      localDb.prepare(`DELETE FROM ${table} WHERE ${whr}`).run(...vals);
    } catch (e) {}
  }

  async _recordTombstone(localDb, table, pkJson) {
    const now = Date.now();
    try {
      localDb.prepare('INSERT INTO sync_tombstones (table_name, pk_json, deleted_at) VALUES (?, ?, ?) ON CONFLICT(table_name, pk_json) DO UPDATE SET deleted_at = excluded.deleted_at').run(table, pkJson, now);
    } catch (e) {}
    try {
      await this.client.execute({ sql: 'INSERT INTO _sync_tombstones (table_name, pk_json, deleted_at) VALUES (?, ?, ?) ON CONFLICT(table_name, pk_json) DO UPDATE SET deleted_at = excluded.deleted_at', args: [table, pkJson, now] });
    } catch (e) {}
  }

  /**
   * مزامنة الجداول العامة: شواهد حذف تمنع البعث، لقطات تجزئة تمنع إعادة دفع الثابت،
   * ودفع المتغير فقط ثم سحب البعيد. الحذف المحلي يُكتشف بمقارنة اللقطة السابقة.
   */
  async syncGenericTables(localDb) {
    if (!this.enabled || !this.client || !localDb) return;
    const genericNames = new Set(GENERIC_SYNC_TABLES.map(g => g.table));
    const pkByTable = Object.fromEntries(GENERIC_SYNC_TABLES.map(g => [g.table, g.pk]));
    try { await this.client.execute('CREATE TABLE IF NOT EXISTS _sync_tombstones (table_name TEXT NOT NULL, pk_json TEXT NOT NULL, deleted_at INTEGER NOT NULL, PRIMARY KEY(table_name, pk_json))'); } catch (e) {}
    // أ) سحب شواهد الحذف البعيدة وتطبيقها محلياً
    let remoteTombs = [];
    try {
      const res = await this.client.execute('SELECT table_name, pk_json, deleted_at FROM _sync_tombstones');
      remoteTombs = (res && res.rows) || [];
    } catch (e) {}
    for (const t of remoteTombs) {
      const table = String(t.table_name || '');
      if (!genericNames.has(table)) continue;
      const pkJson = String(t.pk_json || '');
      this._deleteLocalByPk(localDb, table, pkByTable[table], pkJson);
      try { localDb.prepare('INSERT OR IGNORE INTO sync_tombstones (table_name, pk_json, deleted_at) VALUES (?, ?, ?)').run(table, pkJson, Number(t.deleted_at || Date.now())); } catch (e) {}
    }
    // ب) دفع الشواهد المحلية + تقليم القديم (>30 يوم)
    const cutoff = Date.now() - 30 * 864e5;
    try {
      const locals = localDb.prepare('SELECT * FROM sync_tombstones').all() || [];
      for (const t of locals) {
        if (Number(t.deleted_at) < cutoff) continue;
        try { await this.client.execute({ sql: 'INSERT INTO _sync_tombstones (table_name, pk_json, deleted_at) VALUES (?,?,?) ON CONFLICT(table_name,pk_json) DO UPDATE SET deleted_at=excluded.deleted_at', args: [String(t.table_name), String(t.pk_json), Number(t.deleted_at)] }); } catch (e) {}
      }
      try { localDb.prepare('DELETE FROM sync_tombstones WHERE deleted_at < ?').run(cutoff); } catch (e) {}
      try { await this.client.execute({ sql: 'DELETE FROM _sync_tombstones WHERE deleted_at < ?', args: [cutoff] }); } catch (e) {}
    } catch (e) {}
    const tombSetByTable = {};
    try {
      for (const t of localDb.prepare('SELECT table_name, pk_json FROM sync_tombstones').all() || []) {
        (tombSetByTable[t.table_name] = tombSetByTable[t.table_name] || []).push(String(t.pk_json));
      }
    } catch (e) {}
    // ج) لكل جدول: كشف الحذف المحلي باللقطة + دفع المتغير فقط
    for (const g of GENERIC_SYNC_TABLES) {
      try {
        const snapshot = {};
        try {
          for (const s of localDb.prepare('SELECT pk_json, hash FROM sync_snapshot WHERE table_name = ?').all(g.table) || []) snapshot[String(s.pk_json)] = String(s.hash);
        } catch (e) {}
        let localRows = [], remoteRows = [];
        try { localRows = localDb.prepare(`SELECT * FROM ${g.table}`).all() || []; } catch (e) {}
        try { const rr = await this.client.execute(`SELECT * FROM ${g.table}`); remoteRows = (rr && rr.rows) || []; } catch (e) {}
        const plan = planGenericSync(localRows, remoteRows, snapshot, tombSetByTable[g.table] || [], g.pk);
        for (const pkJson of plan.deletions) {
          await this._recordTombstone(localDb, g.table, pkJson);
          try {
            const vals = JSON.parse(pkJson);
            const whr = g.pk.map(pk => `${pk} = ?`).join(' AND ');
            await this.client.execute({ sql: `DELETE FROM ${g.table} WHERE ${whr}`, args: vals });
          } catch (e) {}
          (tombSetByTable[g.table] = tombSetByTable[g.table] || []).push(pkJson);
        }
        for (const row of plan.push) {
          try { this.queueTableRowSync(g.table, g.pk, row); } catch (e) {}
        }
      } catch (e) {}
    }
    await this.flush(6000).catch(() => {});
    // د) سحب البعيد بعد الدفع ثم إعادة كتابة اللقطات من الحالة المحلية النهائية
    for (const g of GENERIC_SYNC_TABLES) {
      try {
        let remoteRows = [];
        try { const rr = await this.client.execute(`SELECT * FROM ${g.table}`); remoteRows = (rr && rr.rows) || []; } catch (e) { continue; }
        const tombSet = new Set(tombSetByTable[g.table] || []);
        let localNow = [];
        try { localNow = localDb.prepare(`SELECT * FROM ${g.table}`).all() || []; } catch (e) {}
        const localHashByPk = new Map(localNow.map(r => [this._pkJsonOf(r, g.pk), _hashRow(r)]));
        for (let ri = 0; ri < remoteRows.length; ri++) {
          const r = remoteRows[ri];
          const pkJson = this._pkJsonOf(r, g.pk);
          if (tombSet.has(pkJson)) continue;
          if (localHashByPk.get(pkJson) === _hashRow(r)) continue;
          this._upsertLocalRow(localDb, g.table, g.pk, r);
          if (ri % 500 === 499) await new Promise(res => setImmediate(res));
        }
        try { localNow = localDb.prepare(`SELECT * FROM ${g.table}`).all() || []; } catch (e) {}
        // Incremental snapshot rewrite (changed/stale rows only, yielded in chunks)
        // instead of delete-all + reinsert-all in one synchronous transaction,
        // which froze the event loop on large tables (e.g. security_logs).
        try {
          const existingSnap = new Map();
          for (const s of localDb.prepare('SELECT pk_json, hash FROM sync_snapshot WHERE table_name = ?').all(g.table) || []) existingSnap.set(String(s.pk_json), String(s.hash));
          const curPks = new Set();
          const upserts = [];
          for (const r of localNow) {
            const pk = this._pkJsonOf(r, g.pk);
            curPks.add(pk);
            const h = _hashRow(r);
            if (existingSnap.get(pk) !== h) upserts.push([g.table, pk, h]);
          }
          const stalePks = [...existingSnap.keys()].filter(pk => !curPks.has(pk));
          const delOne = localDb.prepare('DELETE FROM sync_snapshot WHERE table_name = ? AND pk_json = ?');
          const insOne = localDb.prepare('INSERT OR REPLACE INTO sync_snapshot (table_name, pk_json, hash) VALUES (?, ?, ?)');
          for (let ci = 0; ci < stalePks.length; ci++) {
            delOne.run(g.table, stalePks[ci]);
            if (ci % 500 === 499) await new Promise(res => setImmediate(res));
          }
          for (let ci = 0; ci < upserts.length; ci++) {
            insOne.run(...upserts[ci]);
            if (ci % 500 === 499) await new Promise(res => setImmediate(res));
          }
        } catch (e) {}
      } catch (e) {}
    }
  }

  /**
   * ✅ Syncs a guild's full settings (as JSON) to Turso immediately.
   * Call this whenever guild settings are updated (e.g., from the dashboard).
   */
  queueGuildSettingsSync(guildId, settingsRow) {
    if (!this.enabled || !this.client || !guildId || !settingsRow) return;

    // Store the full settings row as JSON (excluding guild_id itself)
    const { guild_id, ...rest } = settingsRow;
    const settingsJson = JSON.stringify(rest);

    const sql = `
      INSERT INTO guild_settings (guild_id, settings_json)
      VALUES (?, ?)
      ON CONFLICT(guild_id) DO UPDATE SET
        settings_json = excluded.settings_json;
    `;
    this.enqueue({ sql, args: [String(guildId), settingsJson] });
  }

  /**
   * ✅ Syncs a guild's banner bytes to Turso (separate table — never touches settings_json).
   */
  queueBannerSync(guildId, mime, dataB64) {
    if (!this.enabled || !this.client || !guildId || !dataB64) return;
    const sql = `
      INSERT INTO guild_banners (guild_id, mime, data_b64, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(guild_id) DO UPDATE SET
        mime = excluded.mime, data_b64 = excluded.data_b64, updated_at = excluded.updated_at;
    `;
    this.enqueue({ sql, args: [String(guildId), String(mime || 'image/png'), String(dataB64), Date.now()] });
  }

  queueBannerDelete(guildId) {
    if (!this.enabled || !this.client || !guildId) return;
    this.enqueue({ sql: 'DELETE FROM guild_banners WHERE guild_id = ?', args: [String(guildId)] });
  }

  async backupAllLocalBanners(localDb) {
    if (!this.enabled || !this.client) return;
    try {
      const rows = localDb.prepare('SELECT guild_id, mime, data_b64 FROM guild_banners').all();
      for (const row of rows) {
        if (row && row.guild_id && row.data_b64) this.queueBannerSync(row.guild_id, row.mime, String(row.data_b64));
      }
      console.log(`[TURSO] ${E.send} Pushed ${rows.length} guild banners to Turso.`);
    } catch (e) {}
  }

  /**
   * Pushes all local users to Turso
   */
  async backupAllLocalUsers(localDb) {
    if (!this.enabled || !this.client) return;
    try {
      const rows = localDb.prepare('SELECT * FROM users').all();
      for (const row of rows) {
        this.queueUserSync(row);
      }
    } catch (e) {}
  }

  /**
   * ✅ Pushes all local guild settings to Turso
   */
  async backupAllLocalGuildSettings(localDb) {
    if (!this.enabled || !this.client) return;
    try {
      const rows = localDb.prepare('SELECT * FROM guild_settings').all();
      for (const row of rows) {
        if (row && row.guild_id) {
          this.queueGuildSettingsSync(row.guild_id, row);
        }
      }
      console.log(`[TURSO] ${E.send} Pushed ${rows.length} guild settings to Turso.`);
    } catch (e) {
      console.error('[TURSO] ' + E.warn + E.warn + ' Failed to backup guild settings:', e.message);
    }
  }

  /**
   * Syncs a specific user's profile (username, avatar, display name) immediately to Turso
   */
  queueProfileSync(profileData) {
    if (!this.enabled || !this.client || !profileData || !profileData.user_id) return;

    const sql = `
      INSERT INTO user_profiles (user_id, username, display_name, avatar, avatar_url, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        username = COALESCE(excluded.username, user_profiles.username),
        display_name = COALESCE(excluded.display_name, user_profiles.display_name),
        avatar = COALESCE(excluded.avatar, user_profiles.avatar),
        avatar_url = COALESCE(excluded.avatar_url, user_profiles.avatar_url),
        updated_at = excluded.updated_at;
    `;
    const args = [
      String(profileData.user_id),
      profileData.username ? String(profileData.username) : null,
      profileData.display_name ? String(profileData.display_name) : null,
      profileData.avatar ? String(profileData.avatar) : null,
      profileData.avatar_url ? String(profileData.avatar_url) : null,
      Number(profileData.updated_at || Date.now())
    ];

    this.enqueue({ sql, args });
  }

  /**
   * Pushes all local user profiles to Turso
   */
  async backupAllLocalProfiles(localDb) {
    if (!this.enabled || !this.client) return;
    try {
      const rows = localDb.prepare('SELECT * FROM user_profiles').all();
      for (const row of rows) {
        this.queueProfileSync(row);
      }
    } catch (e) {}
  }

  /**
   * Syncs a single staff_activity row to Turso immediately
   */
  queueStaffActivitySync(guildId, userId, data) {
    if (!this.enabled || !this.client || !guildId || !userId) return;
    const sql = `
      INSERT INTO staff_activity (guild_id, user_id, tickets_closed, mod_actions, bans_count, kicks_count, mutes_count, warns_count, messages_count, voice_seconds, streak_days, last_active_day, points, shift_seconds, total_shifts)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(guild_id, user_id) DO UPDATE SET
        tickets_closed = MAX(staff_activity.tickets_closed, excluded.tickets_closed),
        mod_actions = MAX(staff_activity.mod_actions, excluded.mod_actions),
        bans_count = MAX(staff_activity.bans_count, excluded.bans_count),
        kicks_count = MAX(staff_activity.kicks_count, excluded.kicks_count),
        mutes_count = MAX(staff_activity.mutes_count, excluded.mutes_count),
        warns_count = MAX(staff_activity.warns_count, excluded.warns_count),
        messages_count = MAX(staff_activity.messages_count, excluded.messages_count),
        voice_seconds = MAX(staff_activity.voice_seconds, excluded.voice_seconds),
        points = MAX(staff_activity.points, excluded.points),
        shift_seconds = MAX(staff_activity.shift_seconds, excluded.shift_seconds),
        total_shifts = MAX(staff_activity.total_shifts, excluded.total_shifts),
        last_active_day = COALESCE(excluded.last_active_day, staff_activity.last_active_day);
    `;
    const args = [
      String(guildId), String(userId),
      Number(data.tickets_closed || 0), Number(data.mod_actions || 0),
      Number(data.bans_count || 0), Number(data.kicks_count || 0),
      Number(data.mutes_count || 0), Number(data.warns_count || 0),
      Number(data.messages_count || 0), Number(data.voice_seconds || 0),
      Number(data.streak_days || 0), data.last_active_day ? String(data.last_active_day) : null,
      Number(data.points || 0), Number(data.shift_seconds || 0), Number(data.total_shifts || 0)
    ];
    this.enqueue({ sql, args });
  }

  /**
   * Pushes all local staff_activity rows to Turso
   */
  async backupAllLocalStaffActivity(localDb) {
    if (!this.enabled || !this.client) return;
    try {
      const rows = localDb.prepare('SELECT * FROM staff_activity').all();
      for (const row of rows) {
        if (row && row.guild_id && row.user_id) {
          this.queueStaffActivitySync(row.guild_id, row.user_id, row);
        }
      }
      console.log(`[TURSO] ${E.send} Pushed ${rows.length} staff activity rows to Turso.`);
    } catch (e) {
      console.error('[TURSO] ' + E.warn + E.warn + ' Failed to backup staff activity:', e.message);
    }
  }

  /**
   * Pushes all local staff_ranks rows to Turso
   */
  async backupAllLocalStaffRanks(localDb) {
    if (!this.enabled || !this.client) return;
    try {
      const rows = localDb.prepare('SELECT * FROM staff_ranks').all();
      for (const row of rows) {
        if (row && row.guild_id && row.role_id) {
          const sql = `
            INSERT INTO staff_ranks (guild_id, role_id, required_points, rank_name)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(guild_id, role_id) DO UPDATE SET
              required_points = excluded.required_points,
              rank_name = excluded.rank_name;
          `;
          this.enqueue({ sql, args: [String(row.guild_id), String(row.role_id), Number(row.required_points || 0), row.rank_name ? String(row.rank_name) : null] });
        }
      }
      console.log(`[TURSO] ${E.send} Pushed ${rows.length} staff ranks to Turso.`);
    } catch (e) {
      console.error('[TURSO] ' + E.warn + E.warn + ' Failed to backup staff ranks:', e.message);
    }
  }

  /**
   * Pushes all local invite_rewards rows to Turso
   */
  async backupAllLocalInviteRewards(localDb) {
    if (!this.enabled || !this.client) return;
    try {
      const rows = localDb.prepare('SELECT * FROM invite_rewards').all();
      for (const row of rows) {
        if (row && row.guild_id && row.role_id) {
          const sql = `
            INSERT INTO invite_rewards (guild_id, role_id, required_invites)
            VALUES (?, ?, ?)
            ON CONFLICT(guild_id, role_id) DO UPDATE SET
              required_invites = excluded.required_invites;
          `;
          this.enqueue({ sql, args: [String(row.guild_id), String(row.role_id), Number(row.required_invites || 0)] });
        }
      }
      console.log(`[TURSO] ${E.send} Pushed ${rows.length} invite rewards to Turso.`);
    } catch (e) {
      console.error('[TURSO] ' + E.warn + E.warn + ' Failed to backup invite rewards:', e.message);
    }
  }

  enqueue(statement) {
    // 🔒 (سد R5-9) سقف صلب للطابور — انقطاع تلسو طويل ما يبلع الذاكرة، الجمل الجديدة تُسلّب بهدوء حتى ينفجس الصرف
    if (this.syncQueue.length > 5000) {
      if (!this._queueOverflowWarned) {
        this._queueOverflowWarned = true;
        console.error('[TURSO] ' + E.error + E.error + ' Sync queue overflow (>5000) — dropping new statements until the queue drains');
      }
      return;
    }
    this.syncQueue.push(statement);
    if (!this.isProcessingQueue) {
      this.processQueue();
    }
  }

  /**
   * Flushes all pending queued writes to Turso and resolves when done.
   * Use before responding to settings saves and before process shutdown
   * so dashboard changes (aliases, prefixes, ...) are never lost on restart.
   */
  async flush(timeoutMs = 10000) {
    if (!this.enabled || !this.client) return;
    try {
      if (!this.isProcessingQueue && this.syncQueue.length > 0) {
        this.processQueue().catch(() => {});
      }
      const start = Date.now();
      while ((this.isProcessingQueue || this.syncQueue.length > 0) && Date.now() - start < timeoutMs) {
        await new Promise(r => setTimeout(r, 100));
      }
    } catch (e) {}
  }

  // تصريف مع تقرير الجمل المسقَطة أثناء النافذة (يستخدمه مسار الشراء الحرج للتحقق)
  getStatus() {
    return {
      enabled: !!this.enabled,
      queued: Array.isArray(this.syncQueue) ? this.syncQueue.length : 0,
      processing: !!this.isProcessingQueue,
      dropped: this._droppedStatements || 0,
      lastError: this.lastPacketError || null,
      lastPullAt: (this.lastPull && this.lastPull.at) || 0,
      lastPullOk: this.lastPull ? this.lastPull.ok : null
    };
  }

  async flushWithReport(timeoutMs = 10000) {
    const before = this._droppedStatements || 0;
    await this.flush(timeoutMs);
    return { dropped: (this._droppedStatements || 0) - before };
  }

  async processQueue() {
    if (this.isProcessingQueue || this.syncQueue.length === 0) return;
    this.isProcessingQueue = true;

    while (this.syncQueue.length > 0) {
      const batch = this.syncQueue.splice(0, 20); // Process up to 20 statements in a batch
      try {
        await this.client.batch(batch, 'write');
        this.lastPacketError = null;
      } catch (err) {
        this.lastPacketError = err.message;
        console.error('[TURSO] Sync batch failed:', err.message);
        // 🔒 سد الصمت: الدفعة الفاشلة ما تنمسح كلها — كل جملة تنعاد ٣ مرات كأقصى حد (بدل رميها فوراً بلا سؤال)
        // — بعدها تتسرف مع تسجيل الخطأ؛ ما في سبام لانهائي ولا حلقة ميتة لأن العداد لكل جملة ثابت
        const _retryItems = [];
        for (const st of batch) {
          const _atm = (st._tAttempts || 0) + 1;
          if (_atm <= 6) { st._tAttempts = _atm; _retryItems.push(st); }
          else this._droppedStatements = (this._droppedStatements || 0) + 1;
        }
        if (_retryItems.length > 0) this.syncQueue.push(..._retryItems);
        else console.error('[TURSO] ' + E.error + E.error + ' سقطت جمل مزامنة نهائياً بعد ٦ محاولات (تم تسربها):', err.message);
        // تراجع أسي بسيط بين الدفعات الفاشلة حتى لا تحرق المحاولات أثناء انقطاع عابر
        await new Promise(r => setTimeout(r, 700));
      }
    }

    this.isProcessingQueue = false;
    this._queueOverflowWarned = false;
  }
}

module.exports = new TursoSync();
module.exports._planGenericSync = planGenericSync;
module.exports._hashRow = _hashRow;
