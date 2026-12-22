const E = require('../utils/emojis');
const { DEFAULT_TIMEZONE, normalizeTimezone, getZonedPeriod } = require('../utils/period');
const { normalizeNoticeLang } = require('../services/honeypotLangs');
// ========================================================
// FILE: src/database/index.js
// قاعدة بيانات SQLite متزامنة (Synchronous) باستخدام better-sqlite3
// ========================================================
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const tursoSync = require('./tursoSync');
const metrics = require('../utils/metrics');
const _guildTzCache = new Map();
// Short TTL cache for guild settings to avoid a DB read on every message/command.
// Explicitly invalidated on writes; bounded to keep memory safe on public bots.
const _guildSettingsCache = new Map();
const _GUILD_SETTINGS_CACHE_TTL_MS = Math.max(0, Number(process.env.GUILD_SETTINGS_CACHE_TTL_MS ?? 3000));
const _GUILD_SETTINGS_CACHE_MAX = 5000;
function invalidateGuildSettingsCache(guildId) {
  try {
    if (guildId === undefined || guildId === null) _guildSettingsCache.clear();
    else _guildSettingsCache.delete(String(guildId));
  } catch (e) {}
}

// Short TTL cache for auto-responder lookups (read on every message).
const _autoRespondersCache = new Map();
const _AUTO_RESPONDERS_CACHE_TTL_MS = Math.max(0, Number(process.env.AUTO_RESPONDERS_CACHE_TTL_MS ?? 3000));
const _AUTO_RESPONDERS_CACHE_MAX = 5000;
function invalidateAutoRespondersCache(guildId) {
  try {
    if (guildId === undefined || guildId === null) _autoRespondersCache.clear();
    else _autoRespondersCache.delete(String(guildId));
  } catch (e) {}
}

// مجلد البيانات (يدعم Persistent Volume في Railway أو أي استضافة عبر متغير البيئة DATA_DIR أو DATABASE_PATH)
const customDbPath = process.env.DATABASE_PATH;
let dbPath;

if (customDbPath) {
  const dir = path.dirname(customDbPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  dbPath = customDbPath;
} else {
  const customDataDir = process.env.DATA_DIR || path.join(__dirname, '../../data');
  if (!fs.existsSync(customDataDir)) fs.mkdirSync(customDataDir, { recursive: true });
  dbPath = path.join(customDataDir, 'nebula.db');
}

const db = new Database(dbPath);

// تحسين الأمان واستقرار حفظ البيانات لضمان عدم ضياع العملات أو البيانات عند إطفاء البوت
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');   // FULL كان يجعل كل write تنتظر disk flush - NORMAL آمن مع WAL وأسرع بكثير
db.pragma('wal_autocheckpoint = 100');
db.pragma('foreign_keys = ON');
db.pragma('cache_size = -32000');    // 32MB cache للقراءة السريعة
db.pragma('temp_store = MEMORY');    // العمليات المؤقتة في الذاكرة
db.pragma('mmap_size = 134217728'); // 128MB memory-mapped I/O
db.pragma('busy_timeout = 5000');   // انتظار الأقفال بدل الفشل الفوري

// حفظ نسخة احتياطية فورية تلقائية كل 5 دقائق
const _backupTimer = setInterval(() => {
  try {
    const backupDir = path.join(path.dirname(dbPath), 'backups');
    if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
    const backupFile = path.join(backupDir, 'nebula_auto_backup.db');
    db.backup(backupFile).catch(err => console.error('[DB-BACKUP] Error:', err.message));
  } catch (e) {}
}, 5 * 60 * 1000);
if (typeof _backupTimer.unref === 'function') _backupTimer.unref();

let _dbClosed = false;

function closeDatabase() {
  if (_dbClosed) return;
  _dbClosed = true;
  try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch (e) {}
  try { db.close(); } catch (e) {}
}

function getDbHealth() {
  const start = Date.now();
  try {
    if (_dbClosed) return { ok: false, error: 'closed', latencyMs: 0 };
    db.prepare('SELECT 1').get();
    return { ok: true, latencyMs: Date.now() - start };
  } catch (e) {
    return { ok: false, error: e && e.message ? e.message : 'db error', latencyMs: Date.now() - start };
  }
}

// حفظ البيانات فوراً عند إيقاف تشغيل البوت أو إعادة تشغيل السيرفر
async function safeExit(code = 0) {
  try {
    // ✅ Flush pending Turso writes first so recent dashboard saves survive the restart
    await Promise.race([
      tursoSync.flush(8000),
      new Promise(r => setTimeout(r, 9000))
    ]);
  } catch (e) {}
  try {
    console.log('[DB] ' + E.save + E.save + ' Flushing and closing database safely...');
    closeDatabase();
  } catch (e) {}
  process.exit(code);
}

// ==========================================
// إنشاء الجداول
// ==========================================
db.exec(`
  CREATE TABLE IF NOT EXISTS guild_settings (
    guild_id TEXT PRIMARY KEY,
    prefix TEXT DEFAULT '#',
    welcome_channel TEXT,
    welcome_message TEXT,
    welcome_image INTEGER DEFAULT 1,
    log_channel TEXT,
    ticket_category TEXT,
    ticket_log_channel TEXT,
    support_role TEXT,
    auto_role TEXT,
    leveling_enabled INTEGER DEFAULT 1,
    level_message TEXT,
    level_channel TEXT DEFAULT 'current',
    level_multiplier REAL DEFAULT 1.0,
    anti_link INTEGER DEFAULT 0,
    anti_spam INTEGER DEFAULT 0,
    anti_caps INTEGER DEFAULT 0,
    anti_emoji_spam INTEGER DEFAULT 0,
    anti_line_spam INTEGER DEFAULT 0,
    anti_mass_mention INTEGER DEFAULT 0,
    max_mentions INTEGER DEFAULT 4,
    max_emojis INTEGER DEFAULT 5,
    max_lines INTEGER DEFAULT 8,
    bad_words_enabled INTEGER DEFAULT 0,
    bad_words_list TEXT DEFAULT '',
    automod_action TEXT DEFAULT 'warn',
    automod_whitelist_role TEXT,
    automod_whitelist_channel TEXT,
    anti_alt_days INTEGER DEFAULT 0,
    verification_enabled INTEGER DEFAULT 0,
    verification_type TEXT DEFAULT 'button',
    verification_role TEXT,
    anti_nuke_enabled INTEGER DEFAULT 0,
    anti_nuke_action TEXT DEFAULT 'kick',
    temp_voice_enabled INTEGER DEFAULT 0,
    temp_voice_category TEXT,
    temp_voice_channel TEXT,
    boost_enabled INTEGER DEFAULT 1,
    boost_channel TEXT,
    boost_message TEXT DEFAULT '${E.party} شكراً [user] لدعمك السيرفر بالبوست! أصبح عدد البوستات الآن [totalBoosts] بوست!',
    boost_dm_enabled INTEGER DEFAULT 0,
    boost_dm_message TEXT DEFAULT 'شكراً جزيلاً لدعمك سيرفر [serverName] بالبوست! ${E.rocket}',
    boost_embed_enabled INTEGER DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS honeypot_config (
    guild_id TEXT PRIMARY KEY,
    enabled INTEGER DEFAULT 0,
    channel_id TEXT,
    log_channel_id TEXT,
    action TEXT DEFAULT 'softban' CHECK(action IN ('softban','ban','kick')),
    delete_days INTEGER DEFAULT 1,
    notice_message_id TEXT,
    notice_lang TEXT DEFAULT 'en',
    updated_at INTEGER DEFAULT (strftime('%s','now'))
  );

  CREATE TABLE IF NOT EXISTS users (
    user_id TEXT NOT NULL,
    guild_id TEXT NOT NULL,
    xp INTEGER DEFAULT 0,
    level INTEGER DEFAULT 1,
    coins INTEGER DEFAULT 0,
    reputation INTEGER DEFAULT 0,
    last_daily INTEGER DEFAULT 0,
    last_message_xp INTEGER DEFAULT 0,
    wallpaper TEXT DEFAULT 'default',
    warnings INTEGER DEFAULT 0,
    streak INTEGER DEFAULT 0,
    bank_balance INTEGER DEFAULT 0,
    daily_xp INTEGER DEFAULT 0,
    weekly_xp INTEGER DEFAULT 0,
    xp_day TEXT DEFAULT '',
    xp_week TEXT DEFAULT '',
    PRIMARY KEY (user_id, guild_id)
  );

  CREATE TABLE IF NOT EXISTS tickets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL,
    category TEXT DEFAULT 'General',
    status TEXT DEFAULT 'open',
    created_at INTEGER DEFAULT (strftime('%s','now')),
    closed_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS warnings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    moderator_id TEXT NOT NULL,
    reason TEXT,
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );

  CREATE TABLE IF NOT EXISTS mod_cases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    case_no INTEGER NOT NULL,
    action TEXT NOT NULL,
    target_id TEXT NOT NULL,
    moderator_id TEXT,
    reason TEXT,
    details TEXT,
    notes TEXT,
    expires_at INTEGER,
    duration TEXT,
    duration_seconds INTEGER DEFAULT 0,
    target_tag TEXT,
    moderator_tag TEXT,
    edit_history TEXT,
    updated_at INTEGER,
    updated_by TEXT,
    created_at INTEGER DEFAULT (strftime('%s','now')),
    UNIQUE(guild_id, case_no)
  );
  CREATE INDEX IF NOT EXISTS idx_mod_cases_action ON mod_cases(guild_id, action);
  CREATE INDEX IF NOT EXISTS idx_mod_cases_target ON mod_cases(guild_id, target_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_mod_cases_created ON mod_cases(guild_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS verification_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    method TEXT,
    result TEXT NOT NULL,
    detail TEXT,
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );
  CREATE INDEX IF NOT EXISTS idx_verify_attempts_guild ON verification_attempts(guild_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS dashboard_actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    actor_id TEXT,
    actor_tag TEXT,
    action TEXT NOT NULL,
    target_id TEXT,
    details TEXT,
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );
  CREATE INDEX IF NOT EXISTS idx_dashboard_actions_guild ON dashboard_actions(guild_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS job_failures (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT,
    job_type TEXT NOT NULL,
    ref_id TEXT,
    error TEXT,
    attempts INTEGER DEFAULT 0,
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );

  CREATE TABLE IF NOT EXISTS reaction_roles (
    custom_id TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    role_id TEXT NOT NULL,
    message_id TEXT,
    channel_id TEXT
  );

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

  CREATE TABLE IF NOT EXISTS level_rewards (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    level INTEGER NOT NULL,
    role_id TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS giveaways (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    message_id TEXT UNIQUE,
    prize TEXT NOT NULL,
    winners_count INTEGER DEFAULT 1,
    host_id TEXT NOT NULL,
    end_time INTEGER NOT NULL,
    status TEXT DEFAULT 'active',
    entries TEXT DEFAULT '[]'
  );

  -- ${E.trophy} Giveaway Winners History (سجل فائزي السحوبات)
  CREATE TABLE IF NOT EXISTS giveaway_winners (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    giveaway_message_id TEXT NOT NULL,
    guild_id TEXT NOT NULL,
    channel_id TEXT,
    prize TEXT,
    host_id TEXT,
    user_id TEXT NOT NULL,
    entry_type TEXT DEFAULT 'winner', -- winner / reroll
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );
  CREATE INDEX IF NOT EXISTS idx_gw_winners_guild ON giveaway_winners(guild_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_gw_winners_msg ON giveaway_winners(giveaway_message_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS temp_voices (
    channel_id TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );

  CREATE TABLE IF NOT EXISTS applications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    questions TEXT NOT NULL,
    log_channel TEXT,
    accepted_role TEXT,
    status TEXT DEFAULT 'open',
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );

  CREATE TABLE IF NOT EXISTS application_submissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    app_id INTEGER NOT NULL,
    user_id TEXT NOT NULL,
    answers TEXT NOT NULL,
    status TEXT DEFAULT 'pending',
    reviewed_by TEXT,
    submitted_at INTEGER DEFAULT (strftime('%s','now'))
  );

  CREATE TABLE IF NOT EXISTS application_points (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    points INTEGER DEFAULT 0,
    PRIMARY KEY (guild_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS stars (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    giver_id TEXT NOT NULL,
    receiver_id TEXT NOT NULL,
    message_id TEXT,
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );

  -- ${E.trophy} Game Stats (إحصائيات الألعاب والموسم)
  CREATE TABLE IF NOT EXISTS game_stats (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    game_type TEXT NOT NULL,
    season_key TEXT NOT NULL DEFAULT 'all',
    wins INTEGER DEFAULT 0,
    games_played INTEGER DEFAULT 0,
    coins_earned INTEGER DEFAULT 0,
    best_score INTEGER DEFAULT 0,
    last_played_at INTEGER DEFAULT 0,
    PRIMARY KEY (guild_id, user_id, game_type, season_key)
  );
  CREATE INDEX IF NOT EXISTS idx_game_stats_season ON game_stats(guild_id, game_type, season_key, wins DESC, coins_earned DESC);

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

  CREATE TABLE IF NOT EXISTS staff_shifts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    start_time INTEGER NOT NULL,
    status TEXT DEFAULT 'active', -- 'active', 'ended', 'auto_logged_out'
    end_time INTEGER,
    duration_seconds INTEGER DEFAULT 0,
    ended_by TEXT DEFAULT 'user', -- 'user', 'auto_afk', 'auto_offline', 'admin'
    last_action_time INTEGER,
    UNIQUE(guild_id, user_id, status)
  );

  CREATE TABLE IF NOT EXISTS staff_shift_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    start_time INTEGER NOT NULL,
    end_time INTEGER NOT NULL,
    duration_seconds INTEGER NOT NULL,
    ended_by TEXT DEFAULT 'user',
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );

  CREATE TABLE IF NOT EXISTS staff_actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    staff_id TEXT NOT NULL,
    action_type TEXT NOT NULL, -- ticket_close, ban, kick, mute, warn, unban, unmute
    target_id TEXT,
    reason TEXT,
    details TEXT,
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );

  CREATE TABLE IF NOT EXISTS staff_goals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    title TEXT NOT NULL,
    target_type TEXT NOT NULL, -- tickets, mod_actions, messages, voice_hours
    target_value INTEGER NOT NULL,
    reward_points INTEGER DEFAULT 100,
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );

  -- ${E.autoroles} Staff Auto Promotions (رتب وترقيات الإدارة التلقائية حسب النقاط)
  CREATE TABLE IF NOT EXISTS staff_ranks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    role_id TEXT NOT NULL,
    required_points INTEGER NOT NULL,
    rank_name TEXT,
    created_at INTEGER DEFAULT (strftime('%s','now')),
    UNIQUE(guild_id, role_id)
  );

  -- ${E.copy} Staff Tasks (مهام الإدارة مع النقاط والمكافآت)
  CREATE TABLE IF NOT EXISTS staff_tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    assigned_to TEXT, -- user_id أو NULL للكل
    points INTEGER DEFAULT 50,
    status TEXT DEFAULT 'pending', -- pending, completed, cancelled
    created_by TEXT NOT NULL,
    completed_at INTEGER,
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );

  -- ${E.ticket} Ticket Panels (لوحات التذاكر المخصصة)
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

  -- ${E.star} Ticket Ratings (تقييمات موظفي الدعم)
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

  -- ${E.logs} Ticket Transcripts (سجلات التذاكر)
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
  CREATE INDEX IF NOT EXISTS idx_ticket_transcripts_guild ON ticket_transcripts(guild_id, created_at DESC);

  -- ${E.logs} Ticket Archives (أرشيف التذاكر المغلقة)
  CREATE TABLE IF NOT EXISTS ticket_archives (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    channel_name TEXT,
    user_id TEXT NOT NULL,
    category TEXT DEFAULT 'General',
    claimed_by TEXT,
    closed_by TEXT,
    reason TEXT,
    created_at INTEGER,
    closed_at INTEGER,
    transcript_id INTEGER,
    created_at_ts INTEGER DEFAULT (strftime('%s','now'))
  );
  CREATE INDEX IF NOT EXISTS idx_ticket_archives_guild ON ticket_archives(guild_id, created_at_ts DESC);
  CREATE INDEX IF NOT EXISTS idx_ticket_archives_channel ON ticket_archives(guild_id, channel_id, created_at_ts DESC);

  -- ${E.invite} Invites System (نظام تتبع الدعوات)
  CREATE TABLE IF NOT EXISTS invites (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    regular INTEGER DEFAULT 0,
    leaves INTEGER DEFAULT 0,
    fake INTEGER DEFAULT 0,
    bonus INTEGER DEFAULT 0,
    PRIMARY KEY (guild_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS invite_members (
    guild_id TEXT NOT NULL,
    member_id TEXT NOT NULL,
    inviter_id TEXT,
    code TEXT,
    is_fake INTEGER DEFAULT 0,
    is_left INTEGER DEFAULT 0,
    joined_at INTEGER DEFAULT (strftime('%s','now')),
    PRIMARY KEY (guild_id, member_id)
  );

  -- ${E.giveaway} Invite Role Rewards (نظام مكافآت رتب الدعوات)
  CREATE TABLE IF NOT EXISTS invite_rewards (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    role_id TEXT NOT NULL,
    required_invites INTEGER NOT NULL,
    UNIQUE(guild_id, required_invites)
  );

  -- ${E.fun} حالة البوت المحفوظة (تُستعاد تلقائياً بعد إعادة التشغيل)
  CREATE TABLE IF NOT EXISTS bot_presence (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    status TEXT DEFAULT 'online',
    activity_type TEXT,
    activity_text TEXT
  );

  -- ${E.shield} Whitelist & Anti Mod System (القائمة البيضاء ونظام الحماية من العقوبات)
  CREATE TABLE IF NOT EXISTS protection_whitelist (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    type TEXT DEFAULT 'whitelist', -- 'whitelist' (عضو موثوق) or 'antimod' (محمي من العقوبات)
    added_by TEXT,
    created_at INTEGER DEFAULT (strftime('%s','now')),
    UNIQUE(guild_id, user_id, type)
  );

  -- ${E.copy} Security & Moderation Logs System (سجلات الأمان والإشراف)
  CREATE TABLE IF NOT EXISTS security_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    category TEXT NOT NULL,
    action_type TEXT NOT NULL,
    executor_id TEXT,
    target_id TEXT,
    reason TEXT,
    details TEXT,
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );

  -- ${E.shield} Unban Appeals System (طلبات فك الحظر)
  CREATE TABLE IF NOT EXISTS unban_appeals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    username TEXT,
    ban_reason TEXT,
    appeal_reason TEXT NOT NULL,
    promise TEXT,
    status TEXT DEFAULT 'pending', -- pending, accepted, rejected
    reviewed_by TEXT,
    review_note TEXT,
    created_at INTEGER DEFAULT (strftime('%s','now')),
    updated_at INTEGER
  );

  -- ${E.trophy} Custom Roles Store (نظام شراء وتخصيص الرتب الخاصة)
  CREATE TABLE IF NOT EXISTS custom_roles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    role_id TEXT NOT NULL UNIQUE,
    role_name TEXT NOT NULL,
    role_color TEXT,
    role_icon TEXT,
    expires_at INTEGER, -- timestamp
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );

  -- ${E.voice} Rented Channels (استئجار الرومات الصوتية والكتابية الخاصة)
  CREATE TABLE IF NOT EXISTS rented_channels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    channel_id TEXT NOT NULL UNIQUE,
    channel_type TEXT DEFAULT 'voice', -- voice, text
    channel_name TEXT NOT NULL,
    expires_at INTEGER,
    allowed_users TEXT DEFAULT '[]',
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );

  -- ${E.colors} Cosmetic Bundles & Avatar Frames (حزم المظهر وإطارات الهوية)
  CREATE TABLE IF NOT EXISTS user_cosmetics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    item_type TEXT NOT NULL, -- avatar_frame, badge, profile_title
    item_id TEXT NOT NULL,
    item_name TEXT,
    is_equipped INTEGER DEFAULT 0,
    created_at INTEGER DEFAULT (strftime('%s','now')),
    UNIQUE(user_id, item_type, item_id)
  );

  -- ${E.trophy} Permanent Achievements (إنجازات دائمة)
  CREATE TABLE IF NOT EXISTS user_achievements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    guild_id TEXT NOT NULL,
    achievement_id TEXT NOT NULL,
    reward_coins INTEGER DEFAULT 0,
    meta TEXT,
    awarded_at INTEGER DEFAULT (strftime('%s','now')),
    UNIQUE(user_id, guild_id, achievement_id)
  );
  CREATE INDEX IF NOT EXISTS idx_user_achievements_guild ON user_achievements(guild_id, awarded_at DESC);

  -- Scheduled announcements (dashboard-managed)
  CREATE TABLE IF NOT EXISTS scheduled_announcements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    content TEXT,
    embed_json TEXT,
    send_at INTEGER NOT NULL,
    repeat_interval TEXT DEFAULT 'none',
    status TEXT DEFAULT 'pending',
    attempts INTEGER DEFAULT 0,
    last_error TEXT,
    created_by TEXT,
    created_at INTEGER DEFAULT (strftime('%s','now')),
    sent_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_scheduled_announcements_due ON scheduled_announcements(status, send_at);
  CREATE INDEX IF NOT EXISTS idx_scheduled_announcements_guild ON scheduled_announcements(guild_id, send_at);

  -- Daily guild analytics snapshots
  CREATE TABLE IF NOT EXISTS guild_analytics (
    guild_id TEXT NOT NULL,
    day TEXT NOT NULL,
    member_count INTEGER DEFAULT 0,
    online_count INTEGER DEFAULT 0,
    created_at INTEGER DEFAULT (strftime('%s','now')),
    PRIMARY KEY (guild_id, day)
  );

  -- Top.gg / vote webhook records
  CREATE TABLE IF NOT EXISTS vote_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    source TEXT DEFAULT 'topgg',
    voted_at INTEGER DEFAULT (strftime('%s','now')),
    reward_guild_id TEXT,
    reward_coins INTEGER DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_vote_records_user ON vote_records(user_id, voted_at DESC);
`);

// 🎫 Sprint 2: canned ticket responses + guild feature flags + member market.
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS nebula_guild_features (
      guild_id TEXT NOT NULL,
      feature_key TEXT NOT NULL,
      feature_value TEXT,
      PRIMARY KEY (guild_id, feature_key)
    );

    CREATE TABLE IF NOT EXISTS ticket_canned_responses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      created_by TEXT,
      created_at INTEGER DEFAULT (strftime('%s','now'))
    );
    CREATE INDEX IF NOT EXISTS idx_ticket_canned_guild ON ticket_canned_responses(guild_id, id DESC);

    CREATE TABLE IF NOT EXISTS market_listings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      seller_id TEXT NOT NULL,
      inventory_id INTEGER NOT NULL,
      item_id INTEGER,
      item_name TEXT,
      quantity INTEGER DEFAULT 1,
      price INTEGER NOT NULL,
      status TEXT DEFAULT 'active',
      buyer_id TEXT,
      created_at INTEGER DEFAULT (strftime('%s','now')),
      updated_at INTEGER DEFAULT (strftime('%s','now')),
      closed_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_market_guild_status ON market_listings(guild_id, status, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_market_inventory ON market_listings(inventory_id, status);
  `);
} catch (e) { console.error('[DB] Sprint 2 tables create error:', e.message); }
try { db.exec("ALTER TABLE tickets ADD COLUMN form_answers TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE user_inventory ADD COLUMN is_listed INTEGER DEFAULT 0;"); } catch(e) {}



// Migrations - إضافة الأعمدة الجديدة بشكل آمن
try { db.exec("ALTER TABLE guild_settings ADD COLUMN auto_publish INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE honeypot_config ADD COLUMN notice_message_id TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE honeypot_config ADD COLUMN notice_lang TEXT DEFAULT 'en';"); } catch(e) {}
try { db.exec("ALTER TABLE auto_responders ADD COLUMN match_mode TEXT DEFAULT 'contains';"); } catch(e) {}
try { db.exec("ALTER TABLE auto_responders ADD COLUMN reply_type TEXT DEFAULT 'text';"); } catch(e) {}
try { db.exec("ALTER TABLE auto_responders ADD COLUMN case_sensitive INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE auto_responders ADD COLUMN delete_trigger INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE auto_responders ADD COLUMN cooldown_seconds INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE auto_responders ADD COLUMN allowed_channels TEXT DEFAULT '';"); } catch(e) {}
try { db.exec("ALTER TABLE auto_responders ADD COLUMN allowed_roles TEXT DEFAULT '';"); } catch(e) {}
try { db.exec("ALTER TABLE auto_responders ADD COLUMN exempt_channels TEXT DEFAULT '';"); } catch(e) {}
try { db.exec("ALTER TABLE auto_responders ADD COLUMN exempt_roles TEXT DEFAULT '';"); } catch(e) {}
try { db.exec("ALTER TABLE unban_appeals ADD COLUMN appeal_type TEXT DEFAULT 'ban';"); } catch(e) {}
try { db.exec("ALTER TABLE unban_appeals ADD COLUMN case_no INTEGER;"); } catch(e) {}
try { db.exec("ALTER TABLE reminders ADD COLUMN attempts INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE reminders ADD COLUMN last_error TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE auto_responders ADD COLUMN is_active INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE auto_responders ADD COLUMN uses_count INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE auto_responders ADD COLUMN created_at INTEGER DEFAULT (strftime('%s','now'));"); } catch(e) {}

try { db.exec("ALTER TABLE guild_settings ADD COLUMN staff_activity_enabled INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN staff_role TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN staff_log_channel TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN staff_login_channel TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN staff_banner_url TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN staff_banner_enabled INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN staff_auto_logout INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE staff_activity ADD COLUMN shift_seconds INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE staff_activity ADD COLUMN total_shifts INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE users ADD COLUMN streak INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE users ADD COLUMN bank_balance INTEGER DEFAULT 0;"); } catch(e) {}

try { db.exec("ALTER TABLE users ADD COLUMN last_work INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE users ADD COLUMN last_game_reward INTEGER DEFAULT 0;"); } catch(e) {}

// 📊 عدادات XP اليومية والأسبوعية + جدولة نشر المتصدرين
try { db.exec("ALTER TABLE users ADD COLUMN daily_xp INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE users ADD COLUMN weekly_xp INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE users ADD COLUMN xp_day TEXT DEFAULT '';"); } catch(e) {}
try { db.exec("ALTER TABLE users ADD COLUMN xp_week TEXT DEFAULT '';"); } catch(e) {}
try { db.exec("CREATE INDEX IF NOT EXISTS idx_users_daily_lb ON users(guild_id, xp_day, daily_xp DESC);"); } catch(e) {}
try { db.exec("CREATE INDEX IF NOT EXISTS idx_users_weekly_lb ON users(guild_id, xp_week, weekly_xp DESC);"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN lb_daily_enabled INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN lb_daily_time TEXT DEFAULT '20:00';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN lb_daily_channel TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN lb_daily_last_sent TEXT DEFAULT '';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN lb_weekly_enabled INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN lb_weekly_day INTEGER DEFAULT 6;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN lb_weekly_time TEXT DEFAULT '20:00';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN lb_weekly_channel TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN lb_weekly_last_sent TEXT DEFAULT '';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN lb_timezone TEXT DEFAULT 'Asia/Riyadh';"); } catch(e) {}

// 🪙 سجل حركات العملات الموحّد — كل تغيير رصيد يكتب سطراً هنا ويظهر بلوحة «Last 5 Orbit Transactions»
// + جداول المتجر (كانت تُنشأ يدوياً خارج الكود — الآن النشر الجديد ينشئها لوحده)
try {
  db.exec(`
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
    CREATE INDEX IF NOT EXISTS idx_coin_tx_user ON coin_transactions (user_id, created_at);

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
} catch(e) { console.error('[DB] ledger/store tables create error:', e.message); }
try { db.exec("ALTER TABLE store_items ADD COLUMN name_en TEXT DEFAULT '';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN boost_enabled INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN boost_channel TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN boost_message TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN boost_dm_enabled INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN boost_dm_message TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN boost_embed_enabled INTEGER DEFAULT 0;"); } catch(e) {}

try { db.exec("ALTER TABLE guild_settings ADD COLUMN leave_enabled INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN leave_channel TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN leave_message TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN welcome_dm_enabled INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN welcome_dm_message TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN welcome_embed_enabled INTEGER DEFAULT 0;"); } catch(e) {}

try { db.exec("ALTER TABLE guild_settings ADD COLUMN verify_enabled INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN verify_channel TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN verify_role TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN verify_message TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN verification_enabled INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN verification_channel TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN verification_role TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN verification_type TEXT DEFAULT 'button';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN warn_mute_threshold INTEGER DEFAULT 3;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN warn_kick_threshold INTEGER DEFAULT 5;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN unverified_role TEXT;"); } catch(e) {}

try { db.exec("ALTER TABLE guild_settings ADD COLUMN ticket_enabled INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN ticket_max_open INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN ticket_welcome_msg TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN ticket_panel_channel TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN ticket_panel_title TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN ticket_panel_desc TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN ticket_role TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN ticket_rating_enabled INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN ticket_feedback_channel TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN ticket_rating_channel TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN ticket_sla_hours INTEGER DEFAULT 24;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN ticket_sla_claim_hours INTEGER DEFAULT 2;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN ticket_sla_channel TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE user_profiles ADD COLUMN wallpaper_url TEXT;"); } catch(e) {}

try { db.exec("ALTER TABLE guild_settings ADD COLUMN ticket_panel_banner TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN ticket_welcome_image TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN ticket_counter INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN ticket_panel_type TEXT DEFAULT 'select';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN ticket_panel_placeholder TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN ticket_panel_categories TEXT;"); } catch(e) {}

try { db.exec("ALTER TABLE tickets ADD COLUMN ticket_number INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE tickets ADD COLUMN claimed_by TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE tickets ADD COLUMN claimed_at INTEGER;"); } catch(e) {}
try { db.exec("ALTER TABLE tickets ADD COLUMN closed_by TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE tickets ADD COLUMN close_reason TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE tickets ADD COLUMN transcript_url TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE tickets ADD COLUMN sla_alerted_at INTEGER;"); } catch(e) {}
try { db.exec("ALTER TABLE tickets ADD COLUMN sla_stage INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE applications ADD COLUMN panel_image TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN welcome_banner_image TEXT;"); } catch(e) {}
// ✅ bytes بانر الترحيب (ثبات دائم بلا أي رسالة ديسكورد — تُزامَن مع Turso وتُستعاد عند الإقلاع)
try { db.exec("CREATE TABLE IF NOT EXISTS guild_banners (guild_id TEXT PRIMARY KEY, mime TEXT, data_b64 TEXT, updated_at INTEGER);"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN level_up_image TEXT;"); } catch(e) {}

try { db.exec("ALTER TABLE giveaways ADD COLUMN required_role TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE giveaways ADD COLUMN min_level INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE giveaways ADD COLUMN min_account_age INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE giveaways ADD COLUMN extra_role TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE giveaways ADD COLUMN min_invites INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE giveaways ADD COLUMN hosted_by TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE giveaways ADD COLUMN guild_id TEXT;"); } catch(e) {}
// ✅ حفظ مظهر الجائزة (الوصف/اللون/الصورة/الإيموجي) حتى تبقى بعد إعادة التشغيل
try { db.exec("ALTER TABLE giveaways ADD COLUMN description TEXT DEFAULT '';"); } catch(e) {}
try { db.exec("ALTER TABLE giveaways ADD COLUMN color TEXT DEFAULT '';"); } catch(e) {}
try { db.exec("ALTER TABLE giveaways ADD COLUMN image TEXT DEFAULT '';"); } catch(e) {}
try { db.exec("ALTER TABLE giveaways ADD COLUMN emoji TEXT DEFAULT '';"); } catch(e) {}
// ✅ خيارات الإنشاء من الداشبورد (ستايل الزر/طريقة الدخول/إعلان الفائزين)
try { db.exec("ALTER TABLE giveaways ADD COLUMN btn_style TEXT DEFAULT 'Primary';"); } catch(e) {}
try { db.exec("ALTER TABLE giveaways ADD COLUMN entry_mode TEXT DEFAULT 'button';"); } catch(e) {}
try { db.exec("ALTER TABLE giveaways ADD COLUMN notify_winners INTEGER DEFAULT 1;"); } catch(e) {}

try { db.exec("ALTER TABLE guild_settings ADD COLUMN economy_enabled INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN daily_amount INTEGER DEFAULT 500;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN work_cooldown INTEGER DEFAULT 4;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN transfer_tax REAL DEFAULT 5.0;"); } catch(e) {}

try { db.exec("ALTER TABLE guild_settings ADD COLUMN automod_enabled INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN anti_spoilers INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN anti_zalgo INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN anti_emoji INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN anti_text_repeat INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN anti_repeat_messages INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN anti_stickers INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN anti_long_messages INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN strict_bad_words_enabled INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN whitelist_words_list TEXT DEFAULT '';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN automod_exempt_users TEXT DEFAULT '';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN automod_log_channel TEXT;"); } catch(e) {}

// إنشاء جدول العقوبات التلقائية للتحذيرات (Warn Punishments)
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS warn_punishments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      warn_count INTEGER NOT NULL,
      action_type TEXT NOT NULL, -- 'timeout_5m', 'timeout_1h', 'timeout_24h', 'kick', 'ban'
      created_at INTEGER DEFAULT (strftime('%s','now'))
    );
  `);
} catch(e) {}

// إعدادات الرتب التلقائية واللفل المتقدمة (Autoroles & Leveling Settings)
try { db.exec("ALTER TABLE guild_settings ADD COLUMN autorole_id TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN autoroles_enabled INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN autorole_bot_id TEXT;"); } catch(e) {}
// ✅ FIX: أعمدة ناقصة كانت تعتمد على الإنشاء التلقائي — تثبيتها صراحة لضمان عمل كل الأنظمة
try { db.exec("ALTER TABLE guild_settings ADD COLUMN welcome_enabled INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN welcome_embed_color TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN leave_embed_enabled INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN leave_embed_color TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN tickets_enabled INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN boost_msg_enabled INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN booster_reward_role TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN temp_voice_name_template TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN temp_voice_user_limit INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN colors_enabled INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN color_picker_channel TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN colors_required_role TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN color_role_ids TEXT DEFAULT '';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN staff_max_shift_hours INTEGER DEFAULT 12;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN staff_inactivity_minutes INTEGER DEFAULT 30;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN suggestions_auto_thread INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN security_logs_enabled INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN mod_logs_enabled INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN lock_dashboard INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN shop_items TEXT DEFAULT '[]';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN shop_channel_id TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN verify_role TEXT;"); } catch(e) {}
// ✅ مفاتيح الحماية والسجلات المقروءة فعلياً من المحركات
try { db.exec("ALTER TABLE guild_settings ADD COLUMN antinuke_alert_channel TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN antinuke_whitelist_role TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN antinuke_punishment TEXT DEFAULT 'strip_roles';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN antinuke_ban_limit INTEGER DEFAULT 3;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN antinuke_role_limit INTEGER DEFAULT 3;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN antinuke_channel_limit INTEGER DEFAULT 3;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN antinuke_kick_limit INTEGER DEFAULT 3;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN level_text_xp_enabled INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN level_voice_xp_enabled INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN level_cooldown_seconds INTEGER DEFAULT 120;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN level_voice_xp_rate INTEGER DEFAULT 3;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN level_voice_min_members INTEGER DEFAULT 2;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN level_ignore_deafened INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN level_ignore_muted INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN level_ignore_afk INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN level_up_msg_enabled INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN level_voice_msg TEXT DEFAULT 'مبروك {user}! وصلت للمستوى الصوتي **{level}**! " + E.voice + E.voice + "';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN level_dm_msg_enabled INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN level_stack_roles INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN level_exempt_channels TEXT DEFAULT '';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN level_exempt_voice_channels TEXT DEFAULT '';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN level_exempt_roles TEXT DEFAULT '';"); } catch(e) {}

// ترقية جدول مكافآت اللفل لدعم الرتب الصوتية والمشتركة
try { db.exec("ALTER TABLE level_rewards ADD COLUMN reward_type TEXT DEFAULT 'text';"); } catch(e) {}
try { db.exec("ALTER TABLE level_rewards ADD COLUMN voice_level INTEGER DEFAULT 0;"); } catch(e) {}

// ترقية جدول الإشراف والعقوبات الشاملة (Moderation System Settings)
try { db.exec("ALTER TABLE guild_settings ADD COLUMN mod_warn_enabled INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN mod_mute_enabled INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN mod_badwords_enabled INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN mod_caps_enabled INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN mod_mention_spam_enabled INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN mod_emoji_spam_enabled INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN mod_staff_roles TEXT DEFAULT '';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN mod_exempt_roles TEXT DEFAULT '';"); } catch(e) {}
// Extended moderation case records (durations, member/moderator tags, edit audit trail)
try { db.exec("ALTER TABLE mod_cases ADD COLUMN duration TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE mod_cases ADD COLUMN duration_seconds INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE mod_cases ADD COLUMN target_tag TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE mod_cases ADD COLUMN moderator_tag TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE mod_cases ADD COLUMN edit_history TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE mod_cases ADD COLUMN updated_at INTEGER;"); } catch(e) {}
try { db.exec("ALTER TABLE mod_cases ADD COLUMN updated_by TEXT;"); } catch(e) {}
try { db.exec("CREATE INDEX IF NOT EXISTS idx_mod_cases_action ON mod_cases(guild_id, action);"); } catch(e) {}

// نظام الاقتراحات والشكاوي المتقدم (Suggestions System)
try { db.exec("ALTER TABLE guild_settings ADD COLUMN suggestions_enabled INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN suggestions_channel TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN suggestions_log_channel TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN suggestions_staff_roles TEXT DEFAULT '';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN suggestions_dm_notify INTEGER DEFAULT 1;"); } catch(e) {}
// إعدادات الأوامر المعطلة وتحكم لوحة الداشبورد (Commands Toggle Control)
try { db.exec("ALTER TABLE guild_settings ADD COLUMN disabled_commands TEXT DEFAULT '[]';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN command_configs TEXT DEFAULT '{}';"); } catch(e) {}
// نظام مكافحة الغزو والأعضاء الوهميين (Anti-Raid)
try { db.exec("ALTER TABLE guild_settings ADD COLUMN antiraid_enabled INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN raid_threshold INTEGER DEFAULT 5;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN anti_bot INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN antiraid_dm_notify INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN antiraid_action TEXT DEFAULT 'kick';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN antiraid_log_channel TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN antiraid_whitelist_roles TEXT DEFAULT '';"); } catch(e) {}
// تخصيص مظهر البوت لكل سيرفر (Per-Server Bot Appearance)
try { db.exec("ALTER TABLE guild_settings ADD COLUMN bot_nickname TEXT DEFAULT '';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN bot_about TEXT DEFAULT '';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN bot_avatar TEXT DEFAULT '';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN bot_banner TEXT DEFAULT '';"); } catch(e) {}
// إعدادات تتبع الدعوات المتقدم (Advanced Invite Tracker Settings)
try { db.exec("ALTER TABLE guild_settings ADD COLUMN invites_log_channel TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN invites_fake_days INTEGER DEFAULT 3;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN invites_reward_stack INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN invites_remove_on_leave INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN invites_dm_notify INTEGER DEFAULT 1;"); } catch(e) {}
// إعدادات الستاف الإضافية (Staff Advanced Settings)
try { db.exec("ALTER TABLE guild_settings ADD COLUMN staff_promotion_channel TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN staff_roles TEXT DEFAULT '[]';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN staff_dm_on_promotion INTEGER DEFAULT 1;"); } catch(e) {}
// إعدادات الرتب التلقائية المتعددة (Multi Autoroles)
try { db.exec("ALTER TABLE guild_settings ADD COLUMN autorole_extra_ids TEXT DEFAULT '[]';"); } catch(e) {}
// إعدادات البوت العامة وتصفير السجلات (General Settings & Punishment Auto-Clear)
try { db.exec("ALTER TABLE guild_settings ADD COLUMN bot_language TEXT DEFAULT 'EN';"); } catch(e) {}
// 🌍 الوضع التلقائي للغة: 0 = يتبع لغة السيرفر في ديسكورد (preferredLocale)، 1 = اختيار يدوي
try {
  const _gsLangCols = db.prepare("PRAGMA table_info(guild_settings)").all().map(c => c.name);
  if (!_gsLangCols.includes('bot_language_manual')) {
    db.exec("ALTER TABLE guild_settings ADD COLUMN bot_language_manual INTEGER DEFAULT 0;");
    // الحفاظ على اللغات التي اختارها أصحاب السيرفرات سابقاً كاختيار يدوي
    try { db.exec("UPDATE guild_settings SET bot_language_manual = 1 WHERE bot_language IS NOT NULL AND bot_language NOT IN ('', 'EN');"); } catch(e) {}
  }
} catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN auto_clear_punishments INTEGER DEFAULT 0;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN auto_clear_period TEXT DEFAULT 'week';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN auto_clear_types TEXT DEFAULT 'all';"); } catch(e) {}

try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS suggestions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      channel_id TEXT,
      message_id TEXT UNIQUE,
      user_id TEXT NOT NULL,
      title TEXT,
      content TEXT NOT NULL,
      category TEXT DEFAULT 'عام',
      status TEXT DEFAULT 'pending', -- 'pending', 'accepted', 'rejected', 'implemented', 'considered'
      status_reason TEXT,
      reviewed_by TEXT,
      reviewed_at INTEGER,
      upvotes TEXT DEFAULT '[]',
      downvotes TEXT DEFAULT '[]',
      created_at INTEGER DEFAULT (strftime('%s','now'))
    );
  `);
} catch(e) {}

// قنوات الإحصائيات (Stat Channels System)
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS stat_channels (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      stat_type TEXT NOT NULL,
      custom_prefix TEXT DEFAULT '',
      enabled INTEGER DEFAULT 1,
      UNIQUE(guild_id, channel_id)
    );
  `);
} catch(e) {}

// تحديث جدول التقديمات (Applications reviewer_role migration)
try {
  db.exec(`ALTER TABLE applications ADD COLUMN reviewer_role TEXT;`);
} catch(e) {}

// 🔒 جدول المسجونين (Jail System)
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS jail_users (
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      moderator_id TEXT NOT NULL,
      reason TEXT,
      old_roles TEXT DEFAULT '[]',
      jailed_at INTEGER DEFAULT (strftime('%s','now')),
      jail_until INTEGER,
      PRIMARY KEY (guild_id, user_id)
    );
  `);
} catch(e) {}

// 🔇 جدول الإسكات والرتب المؤقتة (Temp Mutes)
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS temp_mutes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      moderator_id TEXT NOT NULL,
      reason TEXT,
      unmute_at INTEGER NOT NULL,
      created_at INTEGER DEFAULT (strftime('%s','now'))
    );
  `);
} catch(e) {}

// 🔨 جدول الحظر المؤقت (Temp Bans) لضمان فك الحظر حتى بعد إعادة تشغيل البوت
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS temp_bans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      moderator_id TEXT NOT NULL,
      reason TEXT,
      unban_at INTEGER NOT NULL,
      created_at INTEGER DEFAULT (strftime('%s','now'))
    );
    CREATE INDEX IF NOT EXISTS idx_temp_bans_unban ON temp_bans(unban_at);
  `);
} catch(e) {}

// 🔒 (سد R5-2) عمود آخر تفاعل بالشيفت — السكيما القديمة ما كانت شايله فالخمول يُحسب من بداية الشفت بالغلط ويطلع الموظف "auto_inactive" رغم نشاطه
try { db.exec("ALTER TABLE staff_shifts ADD COLUMN last_action_time INTEGER;"); } catch (e) {}

// 🔒 (سد R6-2أ) مهاجرة عمود البنك عند الإقلاع بدل DDL متكرر داخل كل أمر بنك
try { db.exec("ALTER TABLE users ADD COLUMN bank_balance INTEGER DEFAULT 0;"); } catch (e) {}

// 🎭 جدول الرتب المؤقتة (Temp Roles) — بدلاً من setTimeout بالذاكرة فقط: وقت الانتهاء محفوظ بالداتابيس والفحص الدوري يزيل الرتبة حتى بعد الريستارت (سد role.js:133)
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS temp_roles (
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      added_by TEXT,
      created_at INTEGER DEFAULT (strftime('%s','now')),
      PRIMARY KEY (guild_id, user_id, role_id)
    );
    CREATE INDEX IF NOT EXISTS idx_temp_roles_expire ON temp_roles(expires_at);
  `);
} catch(e) {}

// إعدادات السجن والرول في guild_settings
try { db.exec("ALTER TABLE guild_settings ADD COLUMN jail_role TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN jail_channel TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN mute_role TEXT;"); } catch(e) {}

// أنظمة الخط التلقائي والاقتراحات والضريبة وناديكو (Autoline, Suggestions, Tax, Nadeko)
try { db.exec("ALTER TABLE guild_settings ADD COLUMN autoline_channels TEXT DEFAULT '[]';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN autoline_line TEXT DEFAULT '';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN autoline_mode TEXT DEFAULT 'line';"); } catch(e) {}

try { db.exec("ALTER TABLE guild_settings ADD COLUMN feedback_channel TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN feedback_line TEXT DEFAULT '';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN feedback_mode TEXT DEFAULT 'embed';"); } catch(e) {}

try { db.exec("ALTER TABLE guild_settings ADD COLUMN suggestions_line TEXT DEFAULT '';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN suggestion_mode TEXT DEFAULT 'embed';"); } catch(e) {}

try { db.exec("ALTER TABLE guild_settings ADD COLUMN tax_channel TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN tax_line TEXT DEFAULT '';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN tax_mode TEXT DEFAULT 'all';"); } catch(e) {}

try { db.exec("ALTER TABLE guild_settings ADD COLUMN nadeko_channels TEXT DEFAULT '[]';"); } catch(e) {}

// نظام السجلات الشامل (Server Logs System)
try { db.exec("ALTER TABLE guild_settings ADD COLUMN logs_enabled INTEGER DEFAULT 1;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN logs_config TEXT DEFAULT '{}';"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN log_channel TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN log_channel_members TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN log_channel_roles TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN log_channel_channels TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN log_channel_messages TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN log_channel_voice TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN log_channel_moderation TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN log_channel_server TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN log_channel_invites TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN log_channel_emojis TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN log_channel_events TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN log_channel_integrations TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN log_channel_automod TEXT;"); } catch(e) {}
try { db.exec("ALTER TABLE guild_settings ADD COLUMN log_channel_stage TEXT;"); } catch(e) {}

// ⏰ تذكيرات شخصية مجدولة
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS reminders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      message TEXT NOT NULL,
      remind_at INTEGER NOT NULL,
      created_at INTEGER DEFAULT (strftime('%s','now'))
    );
    CREATE INDEX IF NOT EXISTS idx_reminders_at ON reminders(remind_at);
    CREATE INDEX IF NOT EXISTS idx_reminders_user ON reminders(user_id);
  `);
} catch(e) {}

// 🔐 حماية الدخول بخطوتين (TOTP) لكل مستخدم
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_2fa (
      user_id TEXT PRIMARY KEY,
      secret TEXT NOT NULL DEFAULT '',
      enabled INTEGER DEFAULT 0,
      backup_hashes TEXT DEFAULT '[]',
      created_at INTEGER DEFAULT (strftime('%s','now')),
      updated_at INTEGER DEFAULT (strftime('%s','now'))
    );
  `);
} catch(e) {}

// 🔑 مفاتيح المرور (Passkeys/WebAuthn)
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_passkeys (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      public_key TEXT NOT NULL,
      counter INTEGER DEFAULT 0,
      label TEXT DEFAULT '',
      transports TEXT DEFAULT '[]',
      created_at INTEGER DEFAULT 0,
      last_used_at INTEGER DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_passkeys_user ON user_passkeys(user_id);
  `);
} catch(e) {}

// 📊 عدّاد استخدام الأوامر (للوحة المالك)
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS command_stats (
      command TEXT PRIMARY KEY,
      uses INTEGER DEFAULT 0,
      last_at INTEGER DEFAULT 0
    );
  `);
} catch(e) {}

// 🔄 جداول دعم مزامنة Turso العامة (لقطات + حذف موقوت)
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sync_tombstones (
      table_name TEXT NOT NULL,
      pk_json TEXT NOT NULL,
      deleted_at INTEGER NOT NULL,
      PRIMARY KEY (table_name, pk_json)
    );
    CREATE TABLE IF NOT EXISTS sync_snapshot (
      table_name TEXT NOT NULL,
      pk_json TEXT NOT NULL,
      hash TEXT NOT NULL,
      PRIMARY KEY (table_name, pk_json)
    );
  `);
} catch(e) {}

// جدول حفظ بيانات السيرفرات لضمان عدم ضياع الاسم والأعضاء والأونر ورابط الدعوة
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tracked_guilds (
      guild_id TEXT PRIMARY KEY,
      name TEXT,
      owner_id TEXT,
      owner_tag TEXT,
      member_count INTEGER DEFAULT 0,
      invite_url TEXT,
      icon_url TEXT,
      updated_at INTEGER DEFAULT 0
    );
  `);
} catch(e) {}

// ✅ Performance Indexes - تسريع استعلامات الداشبورد
// 🔇 منع رسائل الترحيب المكررة (تداخل النسخ أثناء النشر أو انضمام متكرر)
try { db.db.exec(`
  CREATE TABLE IF NOT EXISTS recent_welcomes (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    sent_at INTEGER NOT NULL,
    PRIMARY KEY (guild_id, user_id)
  );
`); } catch(e) {}
try { db.exec('CREATE INDEX IF NOT EXISTS idx_users_user_id ON users(user_id);'); } catch(e) {}
try { db.exec('CREATE INDEX IF NOT EXISTS idx_users_guild_id ON users(guild_id);'); } catch(e) {}
try { db.exec('CREATE INDEX IF NOT EXISTS idx_users_coins ON users(coins DESC);'); } catch(e) {}
try { db.exec('CREATE INDEX IF NOT EXISTS idx_users_xp ON users(xp DESC);'); } catch(e) {}
try { db.exec('CREATE INDEX IF NOT EXISTS idx_user_profiles_user_id ON user_profiles(user_id);'); } catch(e) {}
try { db.exec('CREATE INDEX IF NOT EXISTS idx_guild_settings_guild_id ON guild_settings(guild_id);'); } catch(e) {}

function trackGuildInfo(data) {
  if (!data || !data.guildId) return;
  try {
    db.prepare(`
      INSERT INTO tracked_guilds (guild_id, name, owner_id, owner_tag, member_count, invite_url, icon_url, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(guild_id) DO UPDATE SET
        name = COALESCE(excluded.name, tracked_guilds.name),
        owner_id = COALESCE(excluded.owner_id, tracked_guilds.owner_id),
        owner_tag = COALESCE(excluded.owner_tag, tracked_guilds.owner_tag),
        member_count = CASE WHEN excluded.member_count > 0 THEN excluded.member_count ELSE tracked_guilds.member_count END,
        invite_url = COALESCE(excluded.invite_url, tracked_guilds.invite_url),
        icon_url = COALESCE(excluded.icon_url, tracked_guilds.icon_url),
        updated_at = excluded.updated_at
    `).run(
      data.guildId,
      data.name || null,
      data.ownerId || null,
      data.ownerTag || null,
      data.memberCount || 0,
      data.inviteUrl || null,
      data.iconURL || null,
      data.updatedAt || Date.now()
    );
  } catch (e) {}
}

function getTrackedGuildInfo(guildId) {
  if (!guildId) return null;
  try {
    const row = db.prepare('SELECT * FROM tracked_guilds WHERE guild_id = ?').get(guildId);
    if (!row) return null;
    return {
      guildId: row.guild_id,
      name: row.name,
      ownerId: row.owner_id,
      ownerTag: row.owner_tag,
      memberCount: row.member_count,
      inviteUrl: row.invite_url,
      iconURL: row.icon_url,
      updatedAt: row.updated_at
    };
  } catch (e) {
    return null;
  }
}

// جدول كاش الرسائل الأخيرة لعرض المحتوى عند الحذف (يبقى حتى بعد إعادة التشغيل)
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS message_log_cache (
      message_id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      author_id TEXT NOT NULL,
      author_tag TEXT,
      author_avatar_url TEXT,
      content TEXT DEFAULT '',
      attachments_json TEXT DEFAULT '[]',
      created_at INTEGER DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_mlc_guild ON message_log_cache(guild_id);
    CREATE INDEX IF NOT EXISTS idx_mlc_channel ON message_log_cache(channel_id);
    CREATE INDEX IF NOT EXISTS idx_mlc_created ON message_log_cache(created_at);
  `);
} catch(e) {}

// جدول تتبع إجراءات Anti-Nuke (يبقى بعد إعادة التشغيل لمنع الاستغلال)
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS nuke_action_tracking (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      action_type TEXT NOT NULL,
      timestamp INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_nat_guild_user ON nuke_action_tracking(guild_id, user_id, action_type);
    CREATE INDEX IF NOT EXISTS idx_nat_timestamp ON nuke_action_tracking(timestamp);
  `);
} catch(e) {}

// جدول كاش بيانات المستخدمين (الاسم والصورة والمعرف) لحفظها في Turso وعرضها في لوحات الصدارة
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_profiles (
      user_id TEXT PRIMARY KEY,
      username TEXT,
      display_name TEXT,
      avatar TEXT,
      avatar_url TEXT,
      wallpaper_url TEXT,
      updated_at INTEGER DEFAULT 0
    );
  `);
} catch(e) {}

// جدول إعدادات خصوصية المستخدم (صف لكل مستخدم — يُزامَن مع Turso كجدول مستقل)
try {
  db.exec(`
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
} catch(e) {}

const PRIVACY_KEYS = ['hide_all', 'hide_from_coins_lb', 'hide_from_xp_lb', 'hide_from_rep_lb', 'hide_balance'];

function getUserPrivacy(userId) {
  const defaults = { hide_all: false, hide_from_coins_lb: false, hide_from_xp_lb: false, hide_from_rep_lb: false, hide_balance: false };
  if (!userId) return defaults;
  try {
    const r = db.prepare('SELECT hide_all, hide_from_coins_lb, hide_from_xp_lb, hide_from_rep_lb, hide_balance FROM user_privacy WHERE user_id = ?').get(String(userId));
    if (!r) return defaults;
    const out = {};
    for (const k of PRIVACY_KEYS) out[k] = Number(r[k] || 0) === 1;
    return out;
  } catch (e) { return defaults; }
}

function setUserPrivacy(userId, partial) {
  if (!userId || !partial || typeof partial !== 'object') return getUserPrivacy(userId);
  const entries = Object.entries(partial).filter(([k, v]) => PRIVACY_KEYS.includes(k) && typeof v === 'boolean');
  if (!entries.length) return getUserPrivacy(userId);
  const uid = String(userId);
  const now = Date.now();
  try {
    const sets = entries.map(([k]) => `${k} = ?`).join(', ');
    const vals = entries.map(([, v]) => (v ? 1 : 0));
    db.prepare(`INSERT INTO user_privacy (user_id, updated_at) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET ${sets}, updated_at = excluded.updated_at`).run(uid, now, ...vals);
    const row = db.prepare('SELECT * FROM user_privacy WHERE user_id = ?').get(uid);
    if (row) { try { syncRow('user_privacy', 'user_id', row); } catch (e) {} }
  } catch (e) {}
  return getUserPrivacy(uid);
}

// هل المستخدم مخفي من قائمة/عرض معين؟ (hide_all يغطي الكل)
function isHiddenFrom(userId, kind) {
  const p = getUserPrivacy(userId);
  if (p.hide_all) return true;
  if (kind === 'coins') return p.hide_from_coins_lb;
  if (kind === 'xp') return p.hide_from_xp_lb;
  if (kind === 'rep') return p.hide_from_rep_lb;
  if (kind === 'balance') return p.hide_balance;
  return false;
}

function getHiddenUserIds(kind) {
  const col = kind === 'coins' ? 'hide_from_coins_lb' : kind === 'xp' ? 'hide_from_xp_lb' : kind === 'rep' ? 'hide_from_rep_lb' : 'hide_balance';
  try {
    const rows = db.prepare(`SELECT user_id FROM user_privacy WHERE hide_all = 1 OR ${col} = 1`).all();
    return new Set(rows.map(r => String(r.user_id)));
  } catch (e) { return new Set(); }
}

// جدول ملكية خلفيات المتجر لكل مستخدم (يُزامَن مع Turso)
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_backgrounds (
      user_id TEXT NOT NULL,
      background_id TEXT NOT NULL,
      purchased_at INTEGER DEFAULT 0,
      PRIMARY KEY (user_id, background_id)
    );
  `);
} catch(e) {}

function getOwnedBackgroundIds(userId) {
  if (!userId) return new Set();
  try {
    return new Set(db.prepare('SELECT background_id FROM user_backgrounds WHERE user_id = ?').all(String(userId)).map(r => String(r.background_id)));
  } catch (e) { return new Set(); }
}

function hasBackground(userId, backgroundId) {
  if (!userId || !backgroundId) return false;
  try {
    return !!db.prepare('SELECT 1 FROM user_backgrounds WHERE user_id = ? AND background_id = ?').get(String(userId), String(backgroundId));
  } catch (e) { return false; }
}

// جدول ملكية شارات المتجر (يُزامَن مع Turso كجدول مستقل)
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_badges (
      user_id TEXT NOT NULL,
      badge_id TEXT NOT NULL,
      equipped INTEGER DEFAULT 0,
      acquired_at INTEGER DEFAULT 0,
      PRIMARY KEY (user_id, badge_id)
    );
  `);
} catch(e) {}

function getOwnedBadgeIds(userId) {
  if (!userId) return new Set();
  try {
    return new Set(db.prepare('SELECT badge_id FROM user_badges WHERE user_id = ?').all(String(userId)).map(r => String(r.badge_id)));
  } catch (e) { return new Set(); }
}

function hasBadge(userId, badgeId) {
  if (!userId || !badgeId) return false;
  try {
    return !!db.prepare('SELECT 1 FROM user_badges WHERE user_id = ? AND badge_id = ?').get(String(userId), String(badgeId));
  } catch (e) { return false; }
}

function getEquippedBadgeIds(userId) {
  if (!userId) return [];
  try {
    return db.prepare('SELECT badge_id FROM user_badges WHERE user_id = ? AND equipped = 1 ORDER BY acquired_at ASC, badge_id ASC LIMIT 3').all(String(userId)).map(r => String(r.badge_id));
  } catch (e) { return []; }
}

function setBadgeEquipped(userId, badgeId, equipped) {
  try {
    db.prepare('UPDATE user_badges SET equipped = ? WHERE user_id = ? AND badge_id = ?').run(equipped ? 1 : 0, String(userId), String(badgeId));
    const row = db.prepare('SELECT * FROM user_badges WHERE user_id = ? AND badge_id = ?').get(String(userId), String(badgeId));
    if (row) { try { syncRow('user_badges', ['user_id', 'badge_id'], row); } catch (e) {} }
  } catch (e) {}
}

function trackUserProfile(data) {
  if (!data || !data.userId) return;
  const userId = String(data.userId);
  const username = data.username ? String(data.username) : null;
  const displayName = data.displayName ? String(data.displayName) : (username || null);
  const avatar = data.avatar ? String(data.avatar) : null;
  const avatarUrl = data.avatarUrl ? String(data.avatarUrl) : (avatar ? `https://cdn.discordapp.com/avatars/${userId}/${avatar}.png` : null);
  const updatedAt = data.updatedAt || Date.now();

  try {
    db.prepare(`
      INSERT INTO user_profiles (user_id, username, display_name, avatar, avatar_url, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        username = COALESCE(excluded.username, user_profiles.username),
        display_name = COALESCE(excluded.display_name, user_profiles.display_name),
        avatar = COALESCE(excluded.avatar, user_profiles.avatar),
        avatar_url = COALESCE(excluded.avatar_url, user_profiles.avatar_url),
        updated_at = excluded.updated_at
    `).run(userId, username, displayName, avatar, avatarUrl, updatedAt);

    // مزامنة فورية إلى قاعدة بيانات Turso السحابية
    if (tursoSync && tursoSync.queueProfileSync) {
      tursoSync.queueProfileSync({
        user_id: userId,
        username,
        display_name: displayName,
        avatar,
        avatar_url: avatarUrl,
        updated_at: updatedAt
      });
    }
  } catch (e) {}
}

function getUserProfile(userId) {
  if (!userId) return null;
  try {
    return db.prepare('SELECT * FROM user_profiles WHERE user_id = ?').get(String(userId)) || null;
  } catch (e) {
    return null;
  }
}

function getTrackedUserProfiles(userIds = []) {
  if (!userIds || userIds.length === 0) return {};
  try {
    const placeholders = userIds.map(() => '?').join(',');
    const rows = db.prepare(`SELECT * FROM user_profiles WHERE user_id IN (${placeholders})`).all(...userIds.map(String));
    const map = {};
    for (const r of rows) {
      map[r.user_id] = r;
    }
    return map;
  } catch (e) {
    return {};
  }
}

console.log('[DB] ' + E.success + E.success + ' SQLite database initialized successfully');

// ==========================================
// Default-OFF: كل مفاتيح التفعيل مطفأة افتراضياً — المستخدم يفعّل يدوياً من الداشبورد
// (ترحيل لمرة واحدة لكل سيرفر + تصفير الصفوف الجديدة)
// ==========================================
const MODULE_OFF_FLAGS = [
  'staff_activity_enabled', 'staff_banner_enabled', 'staff_auto_logout',
  'boost_enabled', 'boost_dm_enabled', 'boost_embed_enabled', 'boost_msg_enabled',
  'leave_enabled', 'leave_embed_enabled',
  'welcome_enabled', 'welcome_dm_enabled', 'welcome_embed_enabled',
  'verify_enabled', 'verification_enabled',
  'ticket_enabled', 'tickets_enabled', 'ticket_rating_enabled',
  'economy_enabled',
  'automod_enabled', 'anti_spam', 'anti_spam_adv', 'anti_link', 'anti_invites',
  'anti_caps', 'anti_emoji', 'anti_emoji_spam', 'anti_spoilers', 'anti_zalgo',
  'anti_text_repeat', 'anti_repeat_messages', 'anti_stickers', 'anti_line_spam',
  'anti_long_messages', 'anti_mass_mention', 'bad_words_enabled', 'strict_bad_words_enabled',
  'autoroles_enabled',
  'colors_enabled',
  'security_logs_enabled', 'mod_logs_enabled', 'logs_enabled',
  // ✅ XP/المستويات: ما تنقفل هنا — هي جوهر الاقتصاد (تبقى على قيمها 1 افتراضياً)
  'level_up_msg_enabled', 'level_dm_msg_enabled', 'level_stack_roles',
  'level_ignore_deafened', 'level_ignore_muted', 'level_ignore_afk',
  'temp_voice_enabled',
  'mod_warn_enabled', 'mod_mute_enabled', 'mod_badwords_enabled',
  'mod_caps_enabled', 'mod_mention_spam_enabled', 'mod_emoji_spam_enabled',
  'suggestions_enabled', 'suggestions_dm_notify', 'suggestions_auto_thread',
  'antiraid_enabled', 'antiraid_dm_notify', 'anti_bot', 'anti_raid_fast',
  'anti_nuke_enabled', 'anti_bot_add',
  'anti_channel_create', 'anti_channel_delete', 'anti_channel_move',
  'anti_channel_permissions', 'anti_channel_update',
  'anti_dangerous_perms', 'anti_ghost_ping', 'anti_invite_links',
  'anti_join_danger_roles', 'anti_linked_roles', 'anti_nsfw_content',
  'anti_onboarding_danger', 'anti_prune',
  'anti_role_create', 'anti_role_delete', 'anti_role_update',
  'anti_scam', 'anti_server_icon_change', 'anti_server_name_change',
  'anti_webhook_create', 'anti_webhook_spam', 'anti_webhook_update',
  'anti_mass_ban', 'anti_mass_kick',
  'auto_clear_punishments',
  'autoresponder_enabled', 'giveaways_enabled', 'giveaway_enabled',
  'invites_enabled', 'invite_tracker_enabled',
  'applications_enabled', 'whitelist_enabled', 'protection_enabled',
  'moderation_enabled', 'admin_enabled',
  'staff_system_enabled', 'custom_shop_enabled'
];

function getExistingFlagColumns() {
  try {
    const cols = db.prepare('PRAGMA table_info(guild_settings)').all().map(c => c.name);
    const have = new Set(cols);
    return MODULE_OFF_FLAGS.filter(f => /^[A-Za-z_][A-Za-z0-9_]*$/.test(f) && have.has(f));
  } catch (e) { return []; }
}

function zeroModuleFlags(guildId) {
  const flags = getExistingFlagColumns();
  if (!flags.length || !guildId) return false;
  try {
    db.prepare(`UPDATE guild_settings SET ${flags.map(f => `${f} = 0`).join(', ')} WHERE guild_id = ?`).run(String(guildId));
    return true;
  } catch (e) { return false; }
}

function applyDefaultOffMigration() {
  try { db.exec('ALTER TABLE guild_settings ADD COLUMN flags_default_off_v1 INTEGER DEFAULT 0;'); } catch (e) {}
  let pending = [];
  try {
    pending = db.prepare('SELECT guild_id FROM guild_settings WHERE COALESCE(flags_default_off_v1, 0) = 0').all().map(r => r.guild_id);
  } catch (e) { return; }
  if (!pending.length) return;
  const flags = getExistingFlagColumns();
  try {
    if (flags.length) {
      db.prepare(`UPDATE guild_settings SET ${flags.map(f => `${f} = 0`).join(', ')}, flags_default_off_v1 = 1 WHERE COALESCE(flags_default_off_v1, 0) = 0`).run();
    } else {
      db.prepare('UPDATE guild_settings SET flags_default_off_v1 = 1 WHERE COALESCE(flags_default_off_v1, 0) = 0').run();
    }
  } catch (e) { console.error('[DB] default-off migration failed:', e.message); return; }
  // ادفع الصفوف المعدلة إلى Turso حتى لا تعيد الاستعادة/السحب القيم القديمة
  try {
    for (const gid of pending) {
      const row = db.prepare('SELECT * FROM guild_settings WHERE guild_id = ?').get(gid);
      if (row) tursoSync.queueGuildSettingsSync(gid, row);
    }
  } catch (e) {}
  console.log(`[DB] ${E.success} Default-OFF migration applied to ${pending.length} guild(s).`);
}

// ✅ ترحيل XP-ON: سيرفرات كانت مقفلة غصب (zeroModuleFlags القديمة) — نعيد تشغيل آليات كسب XP مرة واحدة
function applyXpDefaultOnMigration() {
  try { db.exec("ALTER TABLE guild_settings ADD COLUMN xp_default_on_v2 INTEGER DEFAULT 0;"); } catch (e) {}
  let pending = [];
  try {
    pending = db.prepare('SELECT guild_id FROM guild_settings WHERE COALESCE(xp_default_on_v2, 0) = 0').all().map(r => r.guild_id);
  } catch (e) { return; }
  if (!pending.length) return;
  try {
    db.prepare("UPDATE guild_settings SET leveling_enabled = 1, level_text_xp_enabled = 1, level_voice_xp_enabled = 1, xp_default_on_v2 = 1 WHERE COALESCE(xp_default_on_v2, 0) = 0").run();
  } catch (e) { console.error('[DB] xp default-on migration failed:', e.message); return; }
  try {
    for (const gid of pending) {
      const row = db.prepare('SELECT * FROM guild_settings WHERE guild_id = ?').get(gid);
      if (row) tursoSync.queueGuildSettingsSync(gid, row);
    }
  } catch (e) {}
  console.log(`[DB] ${E.success} XP default-ON migration applied to ${pending.length} guild(s).`);
}

Promise.resolve()
  .then(() => tursoSync.initAndRestore(db))
  .catch(e => console.error('[TURSO] Init error:', e.message))
  .then(() => { try { applyDefaultOffMigration(); } catch (e) { console.error('[DB] default-off error:', e.message); } })
  .then(() => { try { applyXpDefaultOnMigration(); } catch (e) { console.error('[DB] xp default-on error:', e.message); } })
  .then(() => { try { applyLockRemoval(); } catch (e) { console.error('[DB] lock-removal error:', e.message); } })
  .then(() => { try { applyNullStringPurge(); } catch (e) { console.error('[DB] nullstr-purge error:', e.message); } })
  .then(() => { try { applyAutoresponderBackfill(); } catch (e) { console.error('[DB] ar-backfill error:', e.message); } });

// تعبئة رجعية: سيرفرات لديها ردود نشطة ولم تلمس المفتاح الرئيسي تُعتبر مفعّلة (للدائرة والمفتاح)
function applyAutoresponderBackfill() {
  try { db.exec('ALTER TABLE guild_settings ADD COLUMN autoresponder_enabled INTEGER;'); } catch (e) {}
  let changed = [];
  try {
    changed = db.prepare(`SELECT guild_id FROM guild_settings WHERE autoresponder_enabled IS NULL AND EXISTS (SELECT 1 FROM auto_responders WHERE auto_responders.guild_id = guild_settings.guild_id AND COALESCE(is_active, 1) != 0)`).all().map(r => r.guild_id);
  } catch (e) { return; }
  if (!changed.length) return;
  try {
    db.prepare(`UPDATE guild_settings SET autoresponder_enabled = 1 WHERE autoresponder_enabled IS NULL AND EXISTS (SELECT 1 FROM auto_responders WHERE auto_responders.guild_id = guild_settings.guild_id AND COALESCE(is_active, 1) != 0)`).run();
  } catch (e) { return; }
  try {
    for (const gid of changed) {
      const row = db.prepare('SELECT * FROM guild_settings WHERE guild_id = ?').get(gid);
      if (row) tursoSync.queueGuildSettingsSync(gid, row);
    }
  } catch (e) {}
  console.log(`[DB] ${E.success} Autoresponder backfill applied to ${changed.length} guild(s).`);
}

// تنقية القيم النصية المخزنة حرفياً كـ 'null'/'undefined' (من إصدارات قديمة) — لمرة واحدة
const NULLSTR_PURGE_KEYS = [
  'ticket_welcome_image', 'ticket_panel_banner', 'ticket_panel_title',
  'ticket_panel_desc', 'ticket_panel_placeholder', 'ticket_welcome_msg',
  'welcome_banner_image', 'welcome_message', 'leave_message',
  'welcome_dm_message', 'boost_message', 'level_voice_msg'
];
function applyNullStringPurge() {
  try { db.exec('ALTER TABLE guild_settings ADD COLUMN flags_nullstr_purged_v1 INTEGER DEFAULT 0;'); } catch (e) {}
  let pending = [];
  try {
    pending = db.prepare('SELECT guild_id FROM guild_settings WHERE COALESCE(flags_nullstr_purged_v1, 0) = 0').all().map(r => r.guild_id);
  } catch (e) { return; }
  if (!pending.length) return;
  let cols = [];
  try {
    const have = new Set(db.prepare('PRAGMA table_info(guild_settings)').all().map(c => c.name));
    cols = NULLSTR_PURGE_KEYS.filter(k => have.has(k));
  } catch (e) { return; }
  try {
    for (const k of cols) {
      db.prepare(`UPDATE guild_settings SET ${k} = NULL WHERE TRIM(LOWER(${k})) IN ('null', 'undefined')`).run();
    }
    db.prepare('UPDATE guild_settings SET flags_nullstr_purged_v1 = 1 WHERE COALESCE(flags_nullstr_purged_v1, 0) = 0').run();
  } catch (e) { console.error('[DB] nullstr-purge failed:', e.message); return; }
  try {
    for (const gid of pending) {
      const row = db.prepare('SELECT * FROM guild_settings WHERE guild_id = ?').get(gid);
      if (row) tursoSync.queueGuildSettingsSync(gid, row);
    }
  } catch (e) {}
  console.log(`[DB] ${E.success} Null-string purge applied to ${pending.length} guild(s).`);
}

// إزالة قفل لوحة التحكم نهائياً: تصفير القيمة لكل السيرفرات (لمرة واحدة) ودفعها إلى Turso
function applyLockRemoval() {
  try { db.exec('ALTER TABLE guild_settings ADD COLUMN flags_lock_removed_v1 INTEGER DEFAULT 0;'); } catch (e) {}
  let pending = [];
  try {
    pending = db.prepare('SELECT guild_id FROM guild_settings WHERE COALESCE(flags_lock_removed_v1, 0) = 0').all().map(r => r.guild_id);
  } catch (e) { return; }
  if (!pending.length) return;
  try {
    db.prepare('UPDATE guild_settings SET lock_dashboard = 0, flags_lock_removed_v1 = 1 WHERE COALESCE(flags_lock_removed_v1, 0) = 0').run();
  } catch (e) {
    try { db.prepare('UPDATE guild_settings SET flags_lock_removed_v1 = 1 WHERE COALESCE(flags_lock_removed_v1, 0) = 0').run(); } catch (e2) { return; }
  }
  try {
    for (const gid of pending) {
      const row = db.prepare('SELECT * FROM guild_settings WHERE guild_id = ?').get(gid);
      if (row) tursoSync.queueGuildSettingsSync(gid, row);
    }
  } catch (e) {}
  console.log(`[DB] ${E.success} Dashboard lock removed for ${pending.length} guild(s).`);
}


// ==========================================
// Guild Settings
// ==========================================
function getGuildSettings(guildId) {
  const _cacheKey = String(guildId);
  if (_GUILD_SETTINGS_CACHE_TTL_MS > 0) {
    const _hit = _guildSettingsCache.get(_cacheKey);
    if (_hit && (Date.now() - _hit.at) < _GUILD_SETTINGS_CACHE_TTL_MS) {
      try { metrics.inc('cache_hits_total', { cache: 'guild_settings' }); } catch (e) {}
      return Object.assign({}, _hit.row);
    }
  }
  try { metrics.inc('cache_misses_total', { cache: 'guild_settings' }); } catch (e) {}
  let row = db.prepare('SELECT * FROM guild_settings WHERE guild_id = ?').get(guildId);
  if (!row) {
    db.prepare('INSERT OR IGNORE INTO guild_settings (guild_id) VALUES (?)').run(guildId);
    // ✅ الصفوف الجديدة: كل مفاتيح التفعيل مطفية افتراضياً (يتجاوز قيم DEFAULT في السكيما)
    try { zeroModuleFlags(guildId); } catch {}
    row = db.prepare('SELECT * FROM guild_settings WHERE guild_id = ?').get(guildId);
  }
  if (row && _GUILD_SETTINGS_CACHE_TTL_MS > 0) {
    if (_guildSettingsCache.size >= _GUILD_SETTINGS_CACHE_MAX) {
      const _oldestKey = _guildSettingsCache.keys().next().value;
      if (_oldestKey !== undefined) _guildSettingsCache.delete(_oldestKey);
    }
    _guildSettingsCache.set(_cacheKey, { row, at: Date.now() });
  }
  return row ? Object.assign({}, row) : { guild_id: guildId, prefix: '#' };
}

function setGuildSetting(guildId, key, value) {
  // 🔒 حراسة SQLi: اسم المفتاح لازم يكون معرّف SQLite صالح — أي مفتاح غريب ينرفض هنا (سد ثغرة الحقن من أي مسار)
  if (!key || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(String(key))) {
    console.error('[DB] ' + E.error + E.error + ' Rejected invalid settings key:', typeof key === 'string' ? key.slice(0, 60) : typeof key);
    return;
  }
  // 🔒 سد تضخم القاعدة: قيمة نصية بلا سقف = DB bloat بأرض أحد الإداريين. حقول JSON كبيرة لها سقف أوسع والبقية بسقف 8000 حرف
  if (typeof value === 'string') {
    const _bigKeys = ['command_configs', 'ticket_panel_categories', 'anti_spam_config', 'auto_responder_json', 'custom_commands_json'];
    const _cap = _bigKeys.includes(String(key)) ? 32000 : 8000;
    if (value.length > _cap) {
      console.warn(`[DB] ${E.error} Rejected oversized settings value for key "${key}" — length=${value.length} > cap=${_cap}`);
      return;
    }
  }
  // تأكد السجل موجود
  try { _guildSettingsCache.delete(String(guildId)); } catch (e) {}
  const _ins = db.prepare('INSERT OR IGNORE INTO guild_settings (guild_id) VALUES (?)').run(guildId);
  // الصفوف الجديدة: كل مفاتيح التفعيل مطفية افتراضياً ثم يُطبق المفتاح المطلوب فقط
  if (_ins && _ins.changes === 1) { try { zeroModuleFlags(guildId); } catch {} }

  if (key === 'lb_timezone') { try { _guildTzCache.delete(String(guildId)); } catch {} }

  // تأكد أن العمود موجود في الجدول، وإذا لم يكن موجوداً يتم إنشاؤه تلقائياً
  try {
    db.prepare(`UPDATE guild_settings SET ${key} = ? WHERE guild_id = ?`).run(value, guildId);
  } catch (err) {
    if (err.message && err.message.includes('no such column')) {
      // 🔒 حد أعلى لأعمدة الجدول — تكرار عبثي لمفاتيح مجهولة ما يقدر يضخّم السكيما للأبد
      try {
        const _colCount = db.prepare('PRAGMA table_info(guild_settings)').all().length;
        if (_colCount > 300) {
          console.warn(`[DB] ${E.error} Refusing to add settings column "${key}" — column budget exhausted (${_colCount})`);
          return;
        }
      } catch (e) {}
      try {
        const colType = typeof value === 'number' ? 'INTEGER' : 'TEXT';
        db.exec(`ALTER TABLE guild_settings ADD COLUMN ${key} ${colType};`);
        db.prepare(`UPDATE guild_settings SET ${key} = ? WHERE guild_id = ?`).run(value, guildId);
      } catch (addErr) {
        console.error(`Failed to add column ${key}:`, addErr);
        return;
      }
    } else {
      console.error(`Failed to update setting ${key}:`, err);
      return;
    }
  }
  // ✅ Sync full guild settings to Turso so single-key saves (dashboard toggles,
  // /set-shortcut, etc.) survive Render restarts (ephemeral disk + restore-on-boot)
  try { _guildSettingsCache.delete(String(guildId)); } catch (e) {}
  try {
    const updatedRow = db.prepare('SELECT * FROM guild_settings WHERE guild_id = ?').get(guildId);
    if (updatedRow) tursoSync.queueGuildSettingsSync(guildId, updatedRow);
  } catch (e) {}
}

function updateGuildSettings(guildId, settingsObj) {
  if (!settingsObj || typeof settingsObj !== 'object') return;
  for (const [key, value] of Object.entries(settingsObj)) {
    setGuildSetting(guildId, key, value);
  }
  // ✅ Sync full guild settings to Turso once after all keys are saved (bot reads aliases/configs from here)
  try {
    const updatedRow = db.prepare('SELECT * FROM guild_settings WHERE guild_id = ?').get(guildId);
    if (updatedRow) tursoSync.queueGuildSettingsSync(guildId, updatedRow);
  } catch (e) {}
}

// alias
function updateGuildSetting(guildId, key, value) {
  return setGuildSetting(guildId, key, value);
}

// 🧩 Guild Feature Flags (مفاتيح ميزات مستقلة عن guild_settings)
// جدول صغير (guild_id, feature_key, feature_value) — يخدم لوحة التذاكر بدون تضخيم guild_settings.
function getGuildFeature(guildId, key, fallback = null) {
  try {
    const row = db.prepare('SELECT feature_value FROM nebula_guild_features WHERE guild_id = ? AND feature_key = ?').get(String(guildId), String(key));
    if (!row) return fallback;
    return row.feature_value === null || row.feature_value === undefined ? fallback : row.feature_value;
  } catch (e) { return fallback; }
}

function setGuildFeature(guildId, key, value) {
  try {
    db.prepare(`
      INSERT INTO nebula_guild_features (guild_id, feature_key, feature_value)
      VALUES (?, ?, ?)
      ON CONFLICT(guild_id, feature_key) DO UPDATE SET feature_value = excluded.feature_value
    `).run(String(guildId), String(key), value === null || value === undefined ? null : String(value));
    try {
      const row = db.prepare('SELECT * FROM nebula_guild_features WHERE guild_id = ? AND feature_key = ?').get(String(guildId), String(key));
      syncRow('nebula_guild_features', ['guild_id', 'feature_key'], row);
    } catch (e) {}
    return true;
  } catch (e) {
    console.error('[DB] setGuildFeature failed:', e.message);
    return false;
  }
}

function getGuildFeatureJSON(guildId, key, fallback = null) {
  const raw = getGuildFeature(guildId, key, null);
  if (!raw) return fallback;
  try { return JSON.parse(raw); } catch (e) { return fallback; }
}

// ==========================================
// Guild Banner Bytes (بانر الترحيب — ثبات دائم بلا أي رسالة ديسكورد)
// ==========================================
function saveGuildBanner(guildId, buffer, ext) {
  if (!guildId || !buffer || !buffer.length) return false;
  try {
    const mime = ext === 'jpg' ? 'image/jpeg' : (ext === 'gif' ? 'image/gif' : (ext === 'webp' ? 'image/webp' : 'image/png'));
    db.prepare(`INSERT INTO guild_banners (guild_id, mime, data_b64, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(guild_id) DO UPDATE SET mime = excluded.mime, data_b64 = excluded.data_b64, updated_at = excluded.updated_at`)
      .run(String(guildId), mime, Buffer.from(buffer).toString('base64'), Date.now());
    return true;
  } catch (e) { console.error('[banner] save failed:', e.message); return false; }
}

function getGuildBanner(guildId) {
  try {
    const row = db.prepare('SELECT mime, data_b64 FROM guild_banners WHERE guild_id = ?').get(String(guildId));
    if (!row || !row.data_b64) return null;
    const buf = Buffer.from(String(row.data_b64), 'base64');
    if (!buf || !buf.length) return null;
    return { mime: row.mime || 'image/png', buffer: buf };
  } catch { return null; }
}

function deleteGuildBanner(guildId) {
  try { db.prepare('DELETE FROM guild_banners WHERE guild_id = ?').run(String(guildId)); } catch {}
}

// ==========================================
// Users / XP / Economy
// ==========================================
const UNLIMITED_GOLD_VALUE = 999999999999999;
function isUnlimitedGold(userId) {
  try {
    const raw = String(process.env.UNLIMITED_GOLD_IDS || '');
    if (!raw || !userId) return false;
    return raw.split(',').map(x => x.trim()).filter(Boolean).includes(String(userId));
  } catch (e) { return false; }
}

function getUser(userId, guildId) {
  let row = db.prepare('SELECT * FROM users WHERE user_id = ? AND guild_id = ?').get(userId, guildId);
  if (!row) {
    db.prepare('INSERT OR IGNORE INTO users (user_id, guild_id) VALUES (?, ?)').run(userId, guildId);
    row = db.prepare('SELECT * FROM users WHERE user_id = ? AND guild_id = ?').get(userId, guildId);
  }
  const _result = row || { user_id: userId, guild_id: guildId, xp: 0, level: 1, coins: 0, reputation: 0, last_daily: 0, last_message_xp: 0, wallpaper: 'default', warnings: 0, daily_xp: 0, weekly_xp: 0, xp_day: '', xp_week: '' };
  if (isUnlimitedGold(userId)) return { ..._result, coins: UNLIMITED_GOLD_VALUE };
  return _result;
}

function _getGuildTimezone(guildId) {
  const key = String(guildId || '');
  const now = Date.now();
  const hit = _guildTzCache.get(key);
  if (hit && (now - hit.at) < 60 * 1000) return hit.tz;
  let tz = DEFAULT_TIMEZONE;
  try {
    const row = db.prepare('SELECT lb_timezone FROM guild_settings WHERE guild_id = ?').get(key);
    if (row && row.lb_timezone) tz = normalizeTimezone(row.lb_timezone);
  } catch (e) {}
  _guildTzCache.set(key, { tz, at: now });
  return tz;
}

function addXp(userId, guildId, amount) {
  const user = getUser(userId, guildId);
  let xp = (user.xp || 0) + amount;
  let level = user.level || 1;
  let leveledUp = false;

  // معادلة احترافية لحساب الخبرة المطلوبة لكل لفل
  const getRequiredXp = (lvl) => Math.floor(lvl * 150 + 100);

  while (xp >= getRequiredXp(level)) {
    xp -= getRequiredXp(level);
    level += 1;
    leveledUp = true;
  }

  const gained = Number(amount) || 0;
  const period = getZonedPeriod(new Date(), _getGuildTimezone(guildId));
  const dayKey = period.dayKey;
  const weekKey = period.weekKey;
  const sameDay = String(user.xp_day || '') === dayKey;
  const sameWeek = String(user.xp_week || '') === weekKey;
  const dailyXp = (sameDay ? (Number(user.daily_xp) || 0) : 0) + gained;
  const weeklyXp = (sameWeek ? (Number(user.weekly_xp) || 0) : 0) + gained;

  db.prepare(`
    UPDATE users SET xp = ?, level = ?, last_message_xp = ?,
      daily_xp = ?, weekly_xp = ?, xp_day = ?, xp_week = ?
    WHERE user_id = ? AND guild_id = ?
  `).run(xp, level, Date.now(), dailyXp, weeklyXp, dayKey, weekKey, userId, guildId);

  const updatedUser = getUser(userId, guildId);
  tursoSync.queueUserSync(updatedUser);

  return { level, leveledUp, xp };
}

function getCoins(userId, guildId) {
  const user = getUser(userId, guildId);
  return user.coins || 0;
}

function getBank(userId, guildId) {
  const user = getUser(userId, guildId);
  return user.bank_balance || 0;
}

function setLastWork(userId, guildId, timestamp, minInterval = 0) {
  getUser(userId, guildId);
  // 🔒 حسم ذري (اختياري): بتمرير minInterval يصير التحديث شرطي — اللي يسبق يكتب والباقي changes=0 (بدون دبل صرف)
  if (minInterval && minInterval > 0) {
    const res = db.prepare('UPDATE users SET last_work = ? WHERE user_id = ? AND guild_id = ? AND (? - COALESCE(last_work, 0)) >= ?')
      .run(timestamp, userId, guildId, timestamp, minInterval);
    if (res.changes === 0) return false;
  } else {
    db.prepare('UPDATE users SET last_work = ? WHERE user_id = ? AND guild_id = ?').run(timestamp, userId, guildId);
  }
  const u = getUser(userId, guildId);
  tursoSync.queueUserSync(u);
  return true;
}

function depositBank(userId, guildId, amount) {
  // 🔒 قيد: مبالغ صحيحة موجبة فقط — يمنع انعكاس الرصيد بمبلغ سالب من أي مستدعي
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('INVALID_AMOUNT');
  if (isUnlimitedGold(userId)) { const u0 = getUser(userId, guildId); return { wallet: UNLIMITED_GOLD_VALUE, bank: u0.bank_balance || 0 }; }
  const user = getUser(userId, guildId);
  const coins = user.coins || 0;
  if (coins < amount) throw new Error('INSUFFICIENT_WALLET');
  db.prepare('UPDATE users SET coins = coins - ?, bank_balance = COALESCE(bank_balance, 0) + ? WHERE user_id = ? AND guild_id = ?')
    .run(amount, amount, userId, guildId);
  const u = getUser(userId, guildId);
  tursoSync.queueUserSync(u);
  return { wallet: u.coins || 0, bank: u.bank_balance || 0 };
}

function withdrawBank(userId, guildId, amount) {
  // 🔒 قيد: مبالغ صحيحة موجبة فقط — يمنع انعكاس الرصيد بمبلغ سالب من أي مستدعي
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('INVALID_AMOUNT');
  const user = getUser(userId, guildId);
  const bank = user.bank_balance || 0;
  if (bank < amount) throw new Error('INSUFFICIENT_BANK');
  db.prepare('UPDATE users SET bank_balance = bank_balance - ?, coins = coins + ? WHERE user_id = ? AND guild_id = ?')
    .run(amount, amount, userId, guildId);
  const u = getUser(userId, guildId);
  tursoSync.queueUserSync(u);
  return { wallet: u.coins || 0, bank: u.bank_balance || 0 };
}

// 🪙 عنصر السجل الموحّد — كل تغيير عملات يُكتب هنا (تفشل بدون إخلال: دماً لا يغلق أي شيء)
function recordCoinTransaction(userId, guildId, source, amount, balanceAfter, note) {
  try {
    const info = db.prepare(`
      INSERT INTO coin_transactions (user_id, guild_id, source, amount, balance_after, note)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(String(userId), String(guildId || 'global'), String(source || 'unknown'), Math.round(Number(amount) || 0), Math.max(0, Number(balanceAfter) || 0), note ? String(note).slice(0, 190) : null);
    // مزامنة السطر إلى Turso عبر المساعد الجاهز (صف على صف)
    try {
      const row = db.prepare('SELECT * FROM coin_transactions WHERE id = ?').get(info.lastInsertRowid);
      if (row && tursoSync.queueTableRowSync) tursoSync.queueTableRowSync('coin_transactions', 'id', row);
    } catch (e) {}
  } catch (e) {}
}

// فك كاش اللوحة بعد أي فعل مالي — رقم الذهب بالصفحة يحدث لحظياً بدون انتظار
function invalidateDashboardCaches() {
  try {
    if (typeof global !== 'undefined' && typeof global._nebulaDashboardClearCaches === 'function') global._nebulaDashboardClearCaches();
  } catch (e) {}
}

function addCoins(userId, guildId, amount, source) {
  getUser(userId, guildId);
  db.prepare('UPDATE users SET coins = coins + ? WHERE user_id = ? AND guild_id = ?').run(amount, userId, guildId);
  const u = getUser(userId, guildId);
  tursoSync.queueUserSync(u);
  recordCoinTransaction(userId, guildId, source || 'coins:add', amount, u.coins || 0);
  return u.coins || 0;
}

// 🎮 بوابة جائزة الألعاب اليومية: مرة وحدة باليوم (24 ساعة — مثل #daily) عبر كل الألعاب
// عملية صرف ذرّية: العلامة تتحدث بنفس UPDATE اللي دفع العملات — بدون سباق/دبل صرف
const GAME_REWARD_COOLDOWN_MS = 24 * 60 * 60 * 1000;

function claimGameReward(userId, guildId, amount, source) {
  const amt = Number(amount) || 0;
  if (amt <= 0) return { paid: true, skipped: true }; // جائزة صفر — ما تفقع شي
  const now = Date.now();
  getUser(userId, guildId);
  const res = db.prepare(`
    UPDATE users SET coins = coins + ?, last_game_reward = ?
    WHERE user_id = ? AND guild_id = ? AND (? - COALESCE(last_game_reward, 0)) >= ?
  `).run(Math.max(1, Math.round(amt)), now, userId, guildId, now, GAME_REWARD_COOLDOWN_MS);
  const u = getUser(userId, guildId);
  if (!res || res.changes === 0) {
    return { paid: false, lastAt: Number(u.last_game_reward || 0), nextInMs: GAME_REWARD_COOLDOWN_MS - (now - Number(u.last_game_reward || 0)) };
  }
  tursoSync.queueUserSync(u);
  recordCoinTransaction(userId, guildId, source || 'game', amt, u.coins || 0);
  invalidateDashboardCaches();
  return { paid: true, coins: u.coins || 0 };
}

function removeCoins(userId, guildId, amount) {
  if (isUnlimitedGold(userId)) return UNLIMITED_GOLD_VALUE;
  const user = getUser(userId, guildId);
  const before = user.coins || 0;
  db.prepare('UPDATE users SET coins = MAX(0, coins - ?) WHERE user_id = ? AND guild_id = ?').run(amount, userId, guildId);
  const u = getUser(userId, guildId);
  tursoSync.queueUserSync(u);
  recordCoinTransaction(userId, guildId, 'admin:remove', (u.coins || 0) - before, u.coins || 0);
  return u.coins || 0;
}

function setCoins(userId, guildId, amount) {
  if (isUnlimitedGold(userId)) return UNLIMITED_GOLD_VALUE;
  const user = getUser(userId, guildId);
  const before = user.coins || 0;
  db.prepare('UPDATE users SET coins = ? WHERE user_id = ? AND guild_id = ?').run(Math.max(0, amount), userId, guildId);
  const u = getUser(userId, guildId);
  tursoSync.queueUserSync(u);
  recordCoinTransaction(userId, guildId, 'admin:set', (u.coins || 0) - before, u.coins || 0);
  return u.coins || 0;
}

const transferCoins = db.transaction((guildId, senderId, receiverId, amount, tax = 0) => {
  // 🔒 كلبة الدفاع: المبلغ لازم يكون عدداً موجباً صحيحاً — الصفر/السالب/النص تحوّل رفض صريح
  amount = Math.floor(Number(amount) || 0);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('INVALID_AMOUNT');
  if (isUnlimitedGold(senderId)) throw new Error('UNLIMITED_TRANSFER_BLOCKED');
  const sender = getUser(senderId, guildId);
  const currentCoins = sender.coins || 0;
  const totalDeduction = amount + Math.max(0, tax);
  if (currentCoins < totalDeduction) {
    throw new Error('INSUFFICIENT_FUNDS');
  }

  db.prepare('UPDATE users SET coins = coins - ? WHERE user_id = ? AND guild_id = ?').run(totalDeduction, senderId, guildId);
  const receiverBefore = getUser(receiverId, guildId);
  db.prepare('UPDATE users SET coins = coins + ? WHERE user_id = ? AND guild_id = ?').run(amount, receiverId, guildId);

  const newSender = getUser(senderId, guildId);
  const newReceiver = getUser(receiverId, guildId);
  tursoSync.queueUserSync(newSender);
  tursoSync.queueUserSync(newReceiver);
  recordCoinTransaction(senderId, guildId, 'transfer:out', (newSender.coins || 0) - currentCoins, newSender.coins || 0);
  recordCoinTransaction(receiverId, guildId, 'transfer:in', (newReceiver.coins || 0) - (receiverBefore.coins || 0), newReceiver.coins || 0);
  return {
    senderBalance: newSender.coins || 0,
    receiverBalance: newReceiver.coins || 0
  };
});

function getLastDaily(userId, guildId = null) {
  if (guildId) {
    const row = db.prepare('SELECT last_daily FROM users WHERE user_id = ? AND guild_id = ?').get(userId, guildId);
    return row?.last_daily || 0;
  }
  const row = db.prepare('SELECT MAX(last_daily) as last_daily FROM users WHERE user_id = ?').get(userId);
  return row?.last_daily || 0;
}

function setLastDaily(userId, guildId, timestamp, streak = null, minInterval = 0) {
  getUser(userId, guildId);
  // 🔒 حسم ذري (اختياري): بتمرير minInterval يصير التحديث شرطي — اللي يسبق يكتب والباقي changes=0 (بدون دبل صرف)
  if (minInterval && minInterval > 0) {
    if (streak !== null && streak !== undefined) {
      const res = db.prepare('UPDATE users SET last_daily = ?, streak = ? WHERE user_id = ? AND guild_id = ? AND (? - COALESCE(last_daily, 0)) >= ?')
        .run(timestamp, streak, userId, guildId, timestamp, minInterval);
      if (res.changes === 0) return false;
    } else {
      const res = db.prepare('UPDATE users SET last_daily = ? WHERE user_id = ? AND guild_id = ? AND (? - COALESCE(last_daily, 0)) >= ?')
        .run(timestamp, userId, guildId, timestamp, minInterval);
      if (res.changes === 0) return false;
    }
  } else {
    if (streak !== null && streak !== undefined) {
      db.prepare('UPDATE users SET last_daily = ?, streak = ? WHERE user_id = ? AND guild_id = ?').run(timestamp, streak, userId, guildId);
    } else {
      db.prepare('UPDATE users SET last_daily = ? WHERE user_id = ? AND guild_id = ?').run(timestamp, userId, guildId);
    }
  }
  const u = getUser(userId, guildId);
  tursoSync.queueUserSync(u);
  return true;
}

function getWallpaper(userId) {
  const row = db.prepare('SELECT MAX(wallpaper) as wallpaper FROM users WHERE user_id = ?').get(userId);
  return row?.wallpaper || 'default';
}

function setWallpaper(userId, guildId, wallpaper) {
  if (wallpaper === undefined) {
    wallpaper = guildId;
    guildId = null;
  }
  if (guildId !== null && guildId !== undefined) getUser(userId, guildId);
  db.prepare('UPDATE users SET wallpaper = ? WHERE user_id = ?').run(wallpaper, userId);
  try {
    const rows = db.prepare('SELECT * FROM users WHERE user_id = ?').all(String(userId));
    for (const row of rows) tursoSync.queueUserSync(row);
  } catch (e) {}
}

function getLeaderboard(guildId, limit = 10) {
  const hidden = getHiddenUserIds('xp');
  return db.prepare(`
    SELECT u.*, p.username, p.display_name, p.avatar, p.avatar_url
    FROM users u
    LEFT JOIN user_profiles p ON u.user_id = p.user_id
    WHERE u.guild_id = ?
    ORDER BY u.xp DESC, u.level DESC
    LIMIT ?
  `).all(guildId, limit * 4 + 50).filter(u => !hidden.has(String(u.user_id))).map(u => isUnlimitedGold(u.user_id) ? { ...u, coins: UNLIMITED_GOLD_VALUE } : u).slice(0, limit);
}

// 🏆 متصدرو اليوم حسب XP المكتسب خلال اليوم (بتوقيت السيرفر المحدد)
function getDailyLeaderboard(guildId, limit = 10, tzOverride) {
  const hidden = getHiddenUserIds('xp');
  const tz = normalizeTimezone(tzOverride || _getGuildTimezone(guildId));
  const period = getZonedPeriod(new Date(), tz);
  return db.prepare(`
    SELECT u.*, p.username, p.display_name, p.avatar, p.avatar_url
    FROM users u
    LEFT JOIN user_profiles p ON u.user_id = p.user_id
    WHERE u.guild_id = ? AND COALESCE(u.xp_day, '') = ? AND COALESCE(u.daily_xp, 0) > 0
    ORDER BY u.daily_xp DESC, u.level DESC
    LIMIT ?
  `).all(guildId, period.dayKey, limit * 4 + 50)
    .filter(u => !hidden.has(String(u.user_id)))
    .map(u => ({ ...u, period_xp: Number(u.daily_xp) || 0 }))
    .slice(0, limit);
}

// 🏆 متصدرو الأسبوع حسب XP المكتسب خلال الأسبوع (الأحد - السبت بتوقيت السيرفر)
function getWeeklyLeaderboard(guildId, limit = 10, tzOverride) {
  const hidden = getHiddenUserIds('xp');
  const tz = normalizeTimezone(tzOverride || _getGuildTimezone(guildId));
  const period = getZonedPeriod(new Date(), tz);
  return db.prepare(`
    SELECT u.*, p.username, p.display_name, p.avatar, p.avatar_url
    FROM users u
    LEFT JOIN user_profiles p ON u.user_id = p.user_id
    WHERE u.guild_id = ? AND COALESCE(u.xp_week, '') = ? AND COALESCE(u.weekly_xp, 0) > 0
    ORDER BY u.weekly_xp DESC, u.level DESC
    LIMIT ?
  `).all(guildId, period.weekKey, limit * 4 + 50)
    .filter(u => !hidden.has(String(u.user_id)))
    .map(u => ({ ...u, period_xp: Number(u.weekly_xp) || 0 }))
    .slice(0, limit);
}

// السيرفرات المفعّلة لجدولة نشر المتصدرين
function getScheduledLeaderboardGuildIds() {
  try {
    return db.prepare(`
      SELECT guild_id FROM guild_settings
      WHERE COALESCE(lb_daily_enabled, 0) = 1 OR COALESCE(lb_weekly_enabled, 0) = 1
    `).all().map(r => String(r.guild_id));
  } catch (e) { return []; }
}

// قراءة الـ leaderboard مباشرة من Turso (للداشبورد على Render)
async function getLeaderboardFromTurso(guildId, limit = 20) {
  if (!tursoSync?.client || !tursoSync?.enabled) {
    // fallback للـ local SQLite إذا ما كان Turso متاح
    return getLeaderboard(guildId, limit);
  }
  try {
    const result = await tursoSync.client.execute({
      sql: `
        SELECT u.user_id, u.xp, u.level, u.coins, u.reputation,
               p.username, p.display_name, p.avatar, p.avatar_url
        FROM users u
        LEFT JOIN user_profiles p ON u.user_id = p.user_id
        WHERE u.guild_id = ?
        ORDER BY u.xp DESC, u.level DESC
        LIMIT ?
      `,
      args: [guildId, limit * 4 + 50]
    });
    if (!result?.rows?.length) return getLeaderboard(guildId, limit);
    return result.rows.map(r => ({
      user_id: String(r.user_id || ''),
      xp: Number(r.xp || 0),
      total_xp: Number(r.xp || 0),
      level: Number(r.level || 1),
      coins: Number(r.coins || 0),
      reputation: Number(r.reputation || 0),
      username: r.username ? String(r.username) : null,
      display_name: r.display_name ? String(r.display_name) : null,
      avatar: r.avatar ? String(r.avatar) : null,
      avatar_url: r.avatar_url ? String(r.avatar_url) : null,
    })).filter(r => !getHiddenUserIds('xp').has(String(r.user_id))).map(r => isUnlimitedGold(r.user_id) ? { ...r, coins: UNLIMITED_GOLD_VALUE } : r).slice(0, limit);
  } catch(e) {
    console.error('[TURSO] getLeaderboardFromTurso error:', e.message);
    return getLeaderboard(guildId, limit);
  }
}


function getCoinsLeaderboard(guildId, limit = 10) {
  const hidden = getHiddenUserIds('coins');
  return db.prepare(`
    SELECT u.*, p.username, p.display_name, p.avatar, p.avatar_url
    FROM users u
    LEFT JOIN user_profiles p ON u.user_id = p.user_id
    WHERE u.guild_id = ?
    ORDER BY u.coins DESC
    LIMIT ?
  `).all(guildId, limit * 4 + 50).filter(u => !hidden.has(String(u.user_id))).map(u => isUnlimitedGold(u.user_id) ? { ...u, coins: UNLIMITED_GOLD_VALUE } : u).slice(0, limit);
}

// ==========================================
// Warnings
// ==========================================
function addWarning(guildId, userId, moderatorId, reason = 'لا يوجد سبب') {
  db.prepare('INSERT INTO warnings (guild_id, user_id, moderator_id, reason) VALUES (?, ?, ?, ?)').run(guildId, userId, moderatorId, reason);
  const count = db.prepare('SELECT COUNT(*) as count FROM warnings WHERE guild_id = ? AND user_id = ?').get(guildId, userId);
  db.prepare('UPDATE users SET warnings = ? WHERE user_id = ? AND guild_id = ?').run(count.count, userId, guildId);
  return count.count;
}

function getWarnings(guildId, userId) {
  return db.prepare('SELECT * FROM warnings WHERE guild_id = ? AND user_id = ? ORDER BY created_at DESC').all(guildId, userId);
}

function clearWarnings(guildId, userId) {
  db.prepare('DELETE FROM warnings WHERE guild_id = ? AND user_id = ?').run(guildId, userId);
  db.prepare('UPDATE users SET warnings = 0 WHERE user_id = ? AND guild_id = ?').run(userId, guildId);
}

function deleteWarningById(warningId) {
  try { db.prepare('DELETE FROM warnings WHERE id = ?').run(warningId); } catch (e) {}
}

// ==========================================
// Tickets (نظام التذاكر المتقدم)
// ==========================================
// مزامنة صف واحد إلى Turso (تحمي البيانات من مسح قرص الاستضافة المؤقت)
function syncRow(table, pkCol, row) {
  try { if (tursoSync && tursoSync.queueTableRowSync) tursoSync.queueTableRowSync(table, pkCol, row); } catch (e) {}
}
function syncRowDelete(table, pkCol, id) {
  try { if (tursoSync && tursoSync.queueTableRowDelete) tursoSync.queueTableRowDelete(table, pkCol, id); } catch (e) {}
}
function createTicket(guildId, channelId, userId, category = 'General', formAnswers = null) {
  let ticketNumber = 1;
  try {
    const settings = db.prepare('SELECT ticket_counter FROM guild_settings WHERE guild_id = ?').get(guildId);
    ticketNumber = (settings?.ticket_counter || 0) + 1;
    db.prepare('UPDATE guild_settings SET ticket_counter = ? WHERE guild_id = ?').run(ticketNumber, guildId);
  } catch (e) {}

  let _answersJson = null;
  if (formAnswers) {
    try { _answersJson = typeof formAnswers === 'string' ? formAnswers.slice(0, 8000) : JSON.stringify(formAnswers).slice(0, 8000); } catch (e) {}
  }
  db.prepare('INSERT OR IGNORE INTO tickets (guild_id, channel_id, user_id, category, status, ticket_number, form_answers) VALUES (?, ?, ?, ?, ?, ?, ?)').run(guildId, channelId, userId, category, 'open', ticketNumber, _answersJson);
  const _tRow = db.prepare('SELECT * FROM tickets WHERE channel_id = ?').get(channelId);
  syncRow('tickets', 'id', _tRow);
  return _tRow;
}

function closeTicket(channelId, closedBy = null, reason = null) {
  // 🔒 (سد R6-3د) الإغلاق شرطي — التذكرة المغلقة ما تنغلق مرة ثانية (idempotent مع تاريخ الإغلاق الأول محفوظ)
  db.prepare("UPDATE tickets SET status = 'closed', closed_at = strftime('%s','now'), closed_by = ?, close_reason = ? WHERE channel_id = ? AND status != 'closed'")
    .run(closedBy, reason, channelId);
  const _tRow = db.prepare('SELECT * FROM tickets WHERE channel_id = ?').get(channelId);
  syncRow('tickets', 'id', _tRow);
  return _tRow;
}

function deleteTicket(channelId) {
  const _r = db.prepare('DELETE FROM tickets WHERE channel_id = ?').run(channelId);
  syncRowDelete('tickets', 'channel_id', channelId);
  return _r;
}

function getTicketByChannel(channelId) {
  return db.prepare('SELECT * FROM tickets WHERE channel_id = ?').get(channelId);
}

function getUserActiveTickets(guildId, userId) {
  return db.prepare("SELECT * FROM tickets WHERE guild_id = ? AND user_id = ? AND status = 'open'").all(guildId, userId);
}

function getGuildTickets(guildId, limit = 50) {
  return db.prepare('SELECT * FROM tickets WHERE guild_id = ? ORDER BY created_at DESC LIMIT ?').all(guildId, limit);
}

function claimTicket(channelId, staffId) {
  // 🔒 حماية TOCTOU: التحديث شرطي — الموظف الأخير فقط يكون قد استلم فعلاً، ونجيب .changes بدل CHECK-ثم-UPDATE
  const _res = db.prepare("UPDATE tickets SET claimed_by = ?, claimed_at = strftime('%s','now') WHERE channel_id = ? AND claimed_by IS NULL").run(staffId, channelId);
  const _tRow = db.prepare('SELECT * FROM tickets WHERE channel_id = ?').get(channelId);
  syncRow('tickets', 'id', _tRow);
  return (_res && _res.changes === 1);
}

function unclaimTicket(channelId) {
  db.prepare("UPDATE tickets SET claimed_by = NULL, claimed_at = NULL WHERE channel_id = ?").run(channelId);
  const _tRow = db.prepare('SELECT * FROM tickets WHERE channel_id = ?').get(channelId);
  syncRow('tickets', 'id', _tRow);
  return _tRow;
}

function transferTicket(channelId, targetStaffOrRoleId) {
  db.prepare("UPDATE tickets SET claimed_by = ? WHERE channel_id = ?").run(targetStaffOrRoleId, channelId);
  const _tRow = db.prepare('SELECT * FROM tickets WHERE channel_id = ?').get(channelId);
  syncRow('tickets', 'id', _tRow);
  return _tRow;
}

// 🎫 Ticket Panels (لوحات التذاكر)
function saveTicketPanel(p) {
  const _r = db.prepare(`
    INSERT OR REPLACE INTO ticket_panels
    (panel_id, guild_id, channel_id, message_id, title, description, button_label, button_emoji, button_style, welcome_msg, support_role, category_id, naming_scheme, logs_channel, categories_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    p.panel_id, p.guild_id, p.channel_id || null, p.message_id || null,
    p.title || E.ticket + E.ticket + ' نظام الدعم الفني', p.description || '', p.button_label || 'فتح تذكرة',
    p.button_emoji || E.send + E.send, p.button_style || 'Primary', p.welcome_msg || '',
    p.support_role || null, p.category_id || null, p.naming_scheme || 'ticket-{username}',
    p.logs_channel || null, p.categories_json ? (typeof p.categories_json === 'string' ? p.categories_json : JSON.stringify(p.categories_json)) : null
  );
  try {
    const _row = db.prepare('SELECT * FROM ticket_panels WHERE panel_id = ?').get(p.panel_id);
    syncRow('ticket_panels', 'panel_id', _row);
  } catch (e) {}
  return _r;
}

function getTicketPanel(panelId) {
  return db.prepare('SELECT * FROM ticket_panels WHERE panel_id = ?').get(panelId);
}

function getGuildTicketPanels(guildId) {
  return db.prepare('SELECT * FROM ticket_panels WHERE guild_id = ? ORDER BY created_at DESC').all(guildId);
}

function deleteTicketPanel(panelId) {
  const _r = db.prepare('DELETE FROM ticket_panels WHERE panel_id = ?').run(panelId);
  syncRowDelete('ticket_panels', 'panel_id', panelId);
  return _r;
}

// ⭐ Ticket Ratings (تقييمات الموظفين)
function addTicketRating(guildId, ticketChannelId, userId, staffId, stars, feedback = '') {
  stars = Math.min(5, Math.max(1, Number(stars) || 5));
  // 🔒 منع التزييف: تقييم واحد لكل (سيرفر، تذكرة، مقيِّم) — إعادة الضغط تُحدِّث بدل ما تتراكم صفوف ونقاط
  const _prev = db.prepare('SELECT id FROM ticket_ratings WHERE guild_id = ? AND ticket_channel_id = ? AND user_id = ?').get(guildId, ticketChannelId, userId);
  let _rid = null;
  if (_prev) {
    db.prepare('UPDATE ticket_ratings SET staff_id = ?, stars = ?, feedback = ? WHERE id = ?').run(staffId, stars, feedback, _prev.id);
    _rid = _prev.id;
  } else {
    const res = db.prepare(`
      INSERT INTO ticket_ratings (guild_id, ticket_channel_id, user_id, staff_id, stars, feedback)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(guildId, ticketChannelId, userId, staffId, stars, feedback);
    _rid = res.lastInsertRowid;
  }

  // نقاط الموظف فقط عند أول تقييم، وفقط إذا للموظف صف نشاط حقيقي مسبق (بدون إنشاء صفوف مفبرك عبر getStaffMember)
  try {
    const pointsBonus = stars >= 4 ? (stars * 5) : 0;
    if (!_prev && pointsBonus > 0) {
      const _realStaff = db.prepare('SELECT 1 FROM staff_activity WHERE guild_id = ? AND user_id = ?').get(guildId, staffId);
      if (_realStaff) {
        db.prepare('UPDATE staff_activity SET points = points + ? WHERE guild_id = ? AND user_id = ?').run(pointsBonus, guildId, staffId);
      }
    }
  } catch (e) {}

  try {
    const _row = db.prepare('SELECT * FROM ticket_ratings WHERE id = ?').get(_rid);
    syncRow('ticket_ratings', 'id', _row);
  } catch (e) {}
  return _rid;
}

function getStaffRatings(guildId, staffId) {
  return db.prepare('SELECT * FROM ticket_ratings WHERE guild_id = ? AND staff_id = ? ORDER BY created_at DESC').all(guildId, staffId);
}

function getStaffAverageRating(guildId, staffId) {
  const row = db.prepare('SELECT COUNT(*) as count, AVG(stars) as avg_stars FROM ticket_ratings WHERE guild_id = ? AND staff_id = ?').get(guildId, staffId);
  return {
    count: row?.count || 0,
    average: row?.avg_stars ? parseFloat(row.avg_stars.toFixed(1)) : 5.0
  };
}

// 📜 Ticket Transcripts
function saveTranscript(guildId, channelId, userId, closedBy = null, reason = null, htmlContent = '') {
  const _r = db.prepare(`
    INSERT INTO ticket_transcripts (guild_id, channel_id, user_id, closed_by, reason, html_content)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(guildId, channelId, userId, closedBy, reason, htmlContent);
  try {
    const _row = db.prepare('SELECT * FROM ticket_transcripts WHERE id = ?').get(_r.lastInsertRowid);
    syncRow('ticket_transcripts', 'id', _row);
  } catch (e) {}
  return _r;
}

function getTranscript(channelId) {
  return db.prepare('SELECT * FROM ticket_transcripts WHERE channel_id = ? ORDER BY id DESC LIMIT 1').get(channelId);
}

function getTranscriptById(id) {
  return db.prepare('SELECT * FROM ticket_transcripts WHERE id = ?').get(Number(id));
}

function getGuildTranscripts(guildId, limit = 20) {
  return db.prepare('SELECT id, guild_id, channel_id, user_id, closed_by, reason, created_at FROM ticket_transcripts WHERE guild_id = ? ORDER BY id DESC LIMIT ?').all(String(guildId), Math.max(1, Math.min(100, Number(limit) || 20)));
}

function archiveTicket(data = {}) {
  try {
    const guildId = String(data.guild_id || data.guildId || '');
    const channelId = String(data.channel_id || data.channelId || '');
    const channelName = data.channel_name || data.channelName || null;
    const userId = String(data.user_id || data.userId || '');
    const category = data.category || 'General';
    const claimedBy = data.claimed_by || data.claimedBy || null;
    const closedBy = data.closed_by || data.closedBy || null;
    const reason = data.reason || null;
    const createdAt = Number(data.created_at || data.createdAt || 0) || null;
    const closedAt = Number(data.closed_at || data.closedAt || 0) || Math.floor(Date.now() / 1000);
    const transcriptId = data.transcript_id || data.transcriptId || null;

    const existing = db.prepare('SELECT id FROM ticket_archives WHERE guild_id = ? AND channel_id = ? ORDER BY id DESC LIMIT 1').get(guildId, channelId);
    let archiveId;
    if (existing) {
      db.prepare(`
        UPDATE ticket_archives SET
          channel_name = ?, user_id = ?, category = ?, claimed_by = ?, closed_by = ?,
          reason = ?, created_at = COALESCE(?, created_at), closed_at = ?, transcript_id = COALESCE(?, transcript_id)
        WHERE id = ?
      `).run(channelName, userId, category, claimedBy, closedBy, reason, createdAt, closedAt, transcriptId, existing.id);
      archiveId = existing.id;
    } else {
      const res = db.prepare(`
        INSERT INTO ticket_archives
        (guild_id, channel_id, channel_name, user_id, category, claimed_by, closed_by, reason, created_at, closed_at, transcript_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(guildId, channelId, channelName, userId, category, claimedBy, closedBy, reason, createdAt, closedAt, transcriptId);
      archiveId = res.lastInsertRowid;
    }
    try {
      const row = db.prepare('SELECT * FROM ticket_archives WHERE id = ?').get(archiveId);
      syncRow('ticket_archives', 'id', row);
    } catch (e) {}
    return { lastInsertRowid: archiveId };
  } catch (e) { return null; }
}

function getTicketArchives(guildId, limit = 20) {
  return db.prepare('SELECT * FROM ticket_archives WHERE guild_id = ? ORDER BY id DESC LIMIT ?').all(String(guildId), Math.max(1, Math.min(100, Number(limit) || 20)));
}

function getTicketArchive(guildId, idOrChannel) {
  return db.prepare('SELECT * FROM ticket_archives WHERE guild_id = ? AND (id = ? OR channel_id = ?) ORDER BY id DESC LIMIT 1').get(String(guildId), Number(idOrChannel) || 0, String(idOrChannel || ''));
}

function getTicketStaffReport(guildId, sinceSeconds = 30 * 24 * 60 * 60) {
  const since = Math.floor(Date.now() / 1000) - Math.max(60, Number(sinceSeconds) || 0);
  const ratings = db.prepare(`
    SELECT staff_id, COUNT(*) AS total, AVG(stars) AS avg_stars,
           SUM(CASE WHEN stars >= 4 THEN 1 ELSE 0 END) AS positive
    FROM ticket_ratings WHERE guild_id = ? AND created_at >= ? GROUP BY staff_id
  `).all(String(guildId), since);
  const closed = db.prepare(`
    SELECT closed_by AS staff_id, COUNT(*) AS total
    FROM ticket_archives WHERE guild_id = ? AND closed_at >= ? AND closed_by IS NOT NULL
    GROUP BY closed_by
  `).all(String(guildId), since);
  const claims = db.prepare(`
    SELECT claimed_by AS staff_id, COUNT(*) AS total
    FROM ticket_archives WHERE guild_id = ? AND claimed_by IS NOT NULL AND COALESCE(closed_at, created_at_ts) >= ?
    GROUP BY claimed_by
  `).all(String(guildId), since);
  const map = new Map();
  const ensure = (id) => {
    const key = String(id || 'unknown');
    if (!map.has(key)) map.set(key, { staffId: key, ratings: 0, avgRating: 0, positive: 0, closed: 0, claimed: 0 });
    return map.get(key);
  };
  for (const r of ratings) {
    const row = ensure(r.staff_id);
    row.ratings = Number(r.total || 0);
    row.avgRating = r.avg_stars ? Number(Number(r.avg_stars).toFixed(2)) : 0;
    row.positive = Number(r.positive || 0);
  }
  for (const r of closed) ensure(r.staff_id).closed = Number(r.total || 0);
  for (const r of claims) ensure(r.staff_id).claimed = Number(r.total || 0);
  return [...map.values()].sort((a, b) => (b.closed + b.ratings) - (a.closed + a.ratings));
}

function getTicketSlaCandidates(guildId, olderThanSeconds = 24 * 60 * 60, limit = 25) {
  const cutoff = Math.floor(Date.now() / 1000) - Math.max(60, Number(olderThanSeconds) || 0);
  return db.prepare(`
    SELECT * FROM tickets
    WHERE guild_id = ? AND status = 'open' AND created_at <= ?
      AND COALESCE(sla_stage, 0) < 2
    ORDER BY created_at ASC LIMIT ?
  `).all(String(guildId), cutoff, Math.max(1, Math.min(100, Number(limit) || 25)));
}

function markTicketSlaAlerted(channelId, stage = 1) {
  try {
    db.prepare('UPDATE tickets SET sla_alerted_at = strftime(\'%s\',\'now\'), sla_stage = ? WHERE channel_id = ?').run(Number(stage) || 1, String(channelId));
    const row = db.prepare('SELECT * FROM tickets WHERE channel_id = ?').get(String(channelId));
    if (row) syncRow('tickets', 'id', row);
  } catch (e) {}
}

// 💬 Canned Responses (الردود الجاهزة للتذاكر)
function addCannedResponse(guildId, title, content, createdBy = null) {
  const _title = String(title || '').trim().slice(0, 80);
  const _content = String(content || '').trim().slice(0, 1800);
  if (!_title || !_content) return null;
  try {
    const info = db.prepare(`
      INSERT INTO ticket_canned_responses (guild_id, title, content, created_by)
      VALUES (?, ?, ?, ?)
    `).run(String(guildId), _title, _content, createdBy ? String(createdBy) : null);
    const row = db.prepare('SELECT * FROM ticket_canned_responses WHERE id = ?').get(info.lastInsertRowid);
    syncRow('ticket_canned_responses', 'id', row);
    return row;
  } catch (e) { return null; }
}

function removeCannedResponse(guildId, idOrTitle) {
  try {
    const key = String(idOrTitle || '').trim();
    if (!key) return false;
    let row = null;
    if (/^\d+$/.test(key)) row = db.prepare('SELECT * FROM ticket_canned_responses WHERE guild_id = ? AND id = ?').get(String(guildId), Number(key));
    if (!row) row = db.prepare('SELECT * FROM ticket_canned_responses WHERE guild_id = ? AND LOWER(title) = LOWER(?) ORDER BY id DESC LIMIT 1').get(String(guildId), key);
    if (!row) return false;
    db.prepare('DELETE FROM ticket_canned_responses WHERE id = ?').run(row.id);
    syncRowDelete('ticket_canned_responses', 'id', row.id);
    return true;
  } catch (e) { return false; }
}

function getCannedResponses(guildId, limit = 50) {
  try {
    return db.prepare('SELECT * FROM ticket_canned_responses WHERE guild_id = ? ORDER BY id DESC LIMIT ?')
      .all(String(guildId), Math.max(1, Math.min(100, Number(limit) || 50)));
  } catch (e) { return []; }
}

function getCannedResponse(guildId, idOrTitle) {
  try {
    const key = String(idOrTitle || '').trim();
    if (!key) return null;
    if (/^\d+$/.test(key)) {
      const byId = db.prepare('SELECT * FROM ticket_canned_responses WHERE guild_id = ? AND id = ?').get(String(guildId), Number(key));
      if (byId) return byId;
    }
    return db.prepare('SELECT * FROM ticket_canned_responses WHERE guild_id = ? AND LOWER(title) = LOWER(?) ORDER BY id DESC LIMIT 1').get(String(guildId), key);
  } catch (e) { return null; }
}

// 🔎 Ticket Archive Search (بحث في الأرشيف + محتوى النسخة النصية)
function searchTicketArchives(guildId, query = '', limit = 20) {
  const _limit = Math.max(1, Math.min(50, Number(limit) || 20));
  const q = String(query || '').trim().slice(0, 100);
  try {
    if (!q) {
      return db.prepare(`
        SELECT a.*, t.html_content AS transcript_html
        FROM ticket_archives a
        LEFT JOIN ticket_transcripts t ON t.id = a.transcript_id
        WHERE a.guild_id = ?
        ORDER BY a.id DESC LIMIT ?
      `).all(String(guildId), _limit);
    }
    const like = '%' + q.replace(/[%_]/g, m => '\\' + m) + '%';
    const numeric = /^\d+$/.test(q) ? Number(q) : -1;
    return db.prepare(`
      SELECT a.*, t.html_content AS transcript_html
      FROM ticket_archives a
      LEFT JOIN ticket_transcripts t ON t.id = a.transcript_id
      WHERE a.guild_id = ?
        AND (
          a.id = ? OR a.channel_id LIKE ? ESCAPE '\\' OR a.channel_name LIKE ? ESCAPE '\\'
          OR a.user_id LIKE ? ESCAPE '\\' OR a.category LIKE ? ESCAPE '\\'
          OR a.reason LIKE ? ESCAPE '\\' OR COALESCE(t.html_content, '') LIKE ? ESCAPE '\\'
        )
      ORDER BY a.id DESC LIMIT ?
    `).all(String(guildId), numeric, like, like, like, like, like, like, _limit);
  } catch (e) { return []; }
}

function updateTicketPanelCategories(panelId, categories) {
  try {
    const json = categories ? (typeof categories === 'string' ? categories : JSON.stringify(categories)) : null;
    db.prepare('UPDATE ticket_panels SET categories_json = ? WHERE panel_id = ?').run(json, String(panelId));
    const row = db.prepare('SELECT * FROM ticket_panels WHERE panel_id = ?').get(String(panelId));
    if (row) syncRow('ticket_panels', 'panel_id', row);
    return true;
  } catch (e) { return false; }
}

// 🪙 Coin transaction history (سجل حركات العملات)
function getUserCoinTransactions(userId, guildId = null, limit = 20) {
  const _limit = Math.max(1, Math.min(100, Number(limit) || 20));
  try {
    if (guildId) {
      return db.prepare('SELECT * FROM coin_transactions WHERE user_id = ? AND guild_id = ? ORDER BY id DESC LIMIT ?')
        .all(String(userId), String(guildId), _limit);
    }
    return db.prepare('SELECT * FROM coin_transactions WHERE user_id = ? ORDER BY id DESC LIMIT ?')
      .all(String(userId), _limit);
  } catch (e) { return []; }
}

// 🛒 Member Market (سوق الأعضاء — بيع عناصر المخزون بين الأعضاء)
function getMarketListings(guildId, options = {}) {
  const _limit = Math.max(1, Math.min(50, Number(options.limit) || 20));
  try {
    const status = String(options.status || 'active');
    if (status === 'all') {
      return db.prepare('SELECT * FROM market_listings WHERE guild_id = ? ORDER BY id DESC LIMIT ?').all(String(guildId), _limit);
    }
    return db.prepare('SELECT * FROM market_listings WHERE guild_id = ? AND status = ? ORDER BY id DESC LIMIT ?')
      .all(String(guildId), status, _limit);
  } catch (e) { return []; }
}

function getMarketListing(guildId, id) {
  try {
    return db.prepare('SELECT * FROM market_listings WHERE guild_id = ? AND id = ?').get(String(guildId), Number(id));
  } catch (e) { return null; }
}

function getUserMarketListings(guildId, sellerId, limit = 20) {
  try {
    return db.prepare("SELECT * FROM market_listings WHERE guild_id = ? AND seller_id = ? AND status = 'active' ORDER BY id DESC LIMIT ?")
      .all(String(guildId), String(sellerId), Math.max(1, Math.min(50, Number(limit) || 20)));
  } catch (e) { return []; }
}

// إنشاء عرض بيع: يقفل صف المخزون (is_listed=1) ذرّياً — ما ينباع مرتين
const createMarketListing = db.transaction((guildId, sellerId, inventoryId, price) => {
  const _price = Math.floor(Number(price) || 0);
  if (!Number.isSafeInteger(_price) || _price < 1 || _price > 100000000) throw new Error('INVALID_PRICE');
  const inv = db.prepare('SELECT * FROM user_inventory WHERE id = ? AND user_id = ? AND guild_id = ?').get(Number(inventoryId), String(sellerId), String(guildId));
  if (!inv) throw new Error('ITEM_NOT_FOUND');
  if (Number(inv.is_listed) === 1) throw new Error('ALREADY_LISTED');
  const lock = db.prepare('UPDATE user_inventory SET is_listed = 1 WHERE id = ? AND COALESCE(is_listed, 0) = 0').run(inv.id);
  if (!lock || lock.changes !== 1) throw new Error('ALREADY_LISTED');
  let itemName = null;
  try { itemName = db.prepare('SELECT name FROM store_items WHERE id = ?').get(inv.item_id)?.name || null; } catch (e) {}
  const info = db.prepare(`
    INSERT INTO market_listings (guild_id, seller_id, inventory_id, item_id, item_name, quantity, price, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'active')
  `).run(String(guildId), String(sellerId), inv.id, inv.item_id, itemName, Math.max(1, Number(inv.quantity) || 1), _price);
  const listing = db.prepare('SELECT * FROM market_listings WHERE id = ?').get(info.lastInsertRowid);
  const invRow = db.prepare('SELECT * FROM user_inventory WHERE id = ?').get(inv.id);
  syncRow('market_listings', 'id', listing);
  syncRow('user_inventory', 'id', invRow);
  return listing;
});

const cancelMarketListing = db.transaction((guildId, sellerId, listingId) => {
  const listing = db.prepare('SELECT * FROM market_listings WHERE id = ? AND guild_id = ?').get(Number(listingId), String(guildId));
  if (!listing) throw new Error('LISTING_NOT_FOUND');
  if (String(listing.seller_id) !== String(sellerId)) throw new Error('NOT_OWNER');
  const upd = db.prepare("UPDATE market_listings SET status = 'cancelled', closed_at = strftime('%s','now'), updated_at = strftime('%s','now') WHERE id = ? AND status = 'active'").run(listing.id);
  if (!upd || upd.changes !== 1) throw new Error('NOT_ACTIVE');
  db.prepare('UPDATE user_inventory SET is_listed = 0 WHERE id = ?').run(listing.inventory_id);
  const row = db.prepare('SELECT * FROM market_listings WHERE id = ?').get(listing.id);
  const invRow = db.prepare('SELECT * FROM user_inventory WHERE id = ?').get(listing.inventory_id);
  syncRow('market_listings', 'id', row);
  syncRow('user_inventory', 'id', invRow);
  return row;
});

// شراء عرض: خصم من المشتري + إضافة للبائع + نقل ملكية العنصر — كله داخل معاملة واحدة
const buyMarketListing = db.transaction((guildId, buyerId, listingId) => {
  const listing = db.prepare('SELECT * FROM market_listings WHERE id = ? AND guild_id = ?').get(Number(listingId), String(guildId));
  if (!listing) throw new Error('LISTING_NOT_FOUND');
  if (String(listing.seller_id) === String(buyerId)) throw new Error('OWN_LISTING');
  if (listing.status !== 'active') throw new Error('NOT_ACTIVE');
  const price = Math.max(0, Math.floor(Number(listing.price) || 0));
  const inv = db.prepare('SELECT * FROM user_inventory WHERE id = ? AND user_id = ? AND guild_id = ?').get(Number(listing.inventory_id), String(listing.seller_id), String(guildId));
  if (!inv) throw new Error('ITEM_NOT_FOUND');

  const buyer = getUser(buyerId, guildId);
  const seller = getUser(listing.seller_id, guildId);
  const unlimited = isUnlimitedGold(buyerId);
  const buyerBefore = Number(buyer.coins || 0);
  if (!unlimited && buyerBefore < price) throw new Error('INSUFFICIENT_FUNDS');

  const claim = db.prepare("UPDATE market_listings SET status = 'sold', buyer_id = ?, closed_at = strftime('%s','now'), updated_at = strftime('%s','now') WHERE id = ? AND status = 'active'").run(String(buyerId), listing.id);
  if (!claim || claim.changes !== 1) throw new Error('NOT_ACTIVE');

  if (!unlimited && price > 0) {
    db.prepare('UPDATE users SET coins = coins - ? WHERE user_id = ? AND guild_id = ?').run(price, String(buyerId), String(guildId));
  }
  if (price > 0) {
    db.prepare('UPDATE users SET coins = coins + ? WHERE user_id = ? AND guild_id = ?').run(price, String(listing.seller_id), String(guildId));
  }
  const move = db.prepare('UPDATE user_inventory SET user_id = ?, is_listed = 0 WHERE id = ? AND user_id = ?').run(String(buyerId), inv.id, String(listing.seller_id));
  if (!move || move.changes !== 1) throw new Error('ITEM_NOT_FOUND');

  const buyerAfter = getUser(buyerId, guildId);
  const sellerAfter = getUser(listing.seller_id, guildId);
  tursoSync.queueUserSync(buyerAfter);
  tursoSync.queueUserSync(sellerAfter);
  if (!unlimited) recordCoinTransaction(buyerId, guildId, 'market_buy', -price, buyerAfter.coins || 0, 'market listing #' + listing.id);
  recordCoinTransaction(listing.seller_id, guildId, 'market_sell', price, sellerAfter.coins || 0, 'market listing #' + listing.id);
  const row = db.prepare('SELECT * FROM market_listings WHERE id = ?').get(listing.id);
  const invRow = db.prepare('SELECT * FROM user_inventory WHERE id = ?').get(inv.id);
  syncRow('market_listings', 'id', row);
  syncRow('user_inventory', 'id', invRow);
  invalidateDashboardCaches();
  return {
    listing: row,
    itemName: listing.item_name || ('#' + listing.item_id),
    price,
    buyerBalance: buyerAfter.coins || 0,
    sellerBalance: sellerAfter.coins || 0
  };
});


// ==========================================
// 🔗 Invites System (متتبع الدعوات)
// ==========================================
function getInvites(guildId, userId) {
  let row = db.prepare('SELECT * FROM invites WHERE guild_id = ? AND user_id = ?').get(guildId, userId);
  if (!row) {
    db.prepare('INSERT OR IGNORE INTO invites (guild_id, user_id, regular, leaves, fake, bonus) VALUES (?, ?, 0, 0, 0, 0)').run(guildId, userId);
    row = db.prepare('SELECT * FROM invites WHERE guild_id = ? AND user_id = ?').get(guildId, userId);
  }
  const regular = row?.regular || 0;
  const leaves = row?.leaves || 0;
  const fake = row?.fake || 0;
  const bonus = row?.bonus || 0;
  const total = (regular + bonus) - (leaves + fake);
  return { ...row, regular, leaves, fake, bonus, total: Math.max(0, total) };
}

function addInviteRecord(guildId, inviterId, memberId, code = null, isFake = 0) {
  let existing = null;
  try {
    existing = db.prepare('SELECT * FROM invite_members WHERE guild_id = ? AND member_id = ?').get(guildId, memberId);
  } catch (e) {}

  const isSelf = Boolean(inviterId && inviterId === memberId);
  const isRejoin = Boolean(existing && existing.is_left);

  if (isSelf) {
    isFake = 1;
  }

  // حفظ سجل العضو المدعو مع وقت الانضمام
  db.prepare(`
    INSERT OR REPLACE INTO invite_members (guild_id, member_id, inviter_id, code, is_fake, is_left, joined_at)
    VALUES (?, ?, ?, ?, ?, 0, strftime('%s','now'))
  `).run(guildId, memberId, inviterId, code, isFake ? 1 : 0);

  if (inviterId && !isSelf) {
    getInvites(guildId, inviterId);
    if (isRejoin) {
      // إذا كان إعادة دخول لعضو دعا نفس الشخص سابقاً: استرجاع نقطة المغادرة
      if (existing?.inviter_id === inviterId) {
        db.prepare('UPDATE invites SET leaves = MAX(0, leaves - 1) WHERE guild_id = ? AND user_id = ?').run(guildId, inviterId);
      } else {
        if (isFake) {
          db.prepare('UPDATE invites SET fake = fake + 1 WHERE guild_id = ? AND user_id = ?').run(guildId, inviterId);
        } else {
          db.prepare('UPDATE invites SET regular = regular + 1 WHERE guild_id = ? AND user_id = ?').run(guildId, inviterId);
        }
      }
    } else {
      if (isFake) {
        db.prepare('UPDATE invites SET fake = fake + 1 WHERE guild_id = ? AND user_id = ?').run(guildId, inviterId);
      } else {
        db.prepare('UPDATE invites SET regular = regular + 1 WHERE guild_id = ? AND user_id = ?').run(guildId, inviterId);
      }
    }
  }

  return { isSelf, isRejoin, isFake: Boolean(isFake) };
}

function removeInviteMember(guildId, memberId) {
  const memberRecord = db.prepare('SELECT * FROM invite_members WHERE guild_id = ? AND member_id = ?').get(guildId, memberId);
  if (memberRecord && !memberRecord.is_left) {
    db.prepare('UPDATE invite_members SET is_left = 1 WHERE guild_id = ? AND member_id = ?').run(guildId, memberId);
    if (memberRecord.inviter_id && memberRecord.inviter_id !== memberId && !memberRecord.is_fake) {
      getInvites(guildId, memberRecord.inviter_id);
      db.prepare('UPDATE invites SET leaves = leaves + 1 WHERE guild_id = ? AND user_id = ?').run(guildId, memberRecord.inviter_id);
    }
    return memberRecord.inviter_id;
  }
  return null;
}

function addBonusInvites(guildId, userId, amount) {
  getInvites(guildId, userId);
  db.prepare('UPDATE invites SET bonus = bonus + ? WHERE guild_id = ? AND user_id = ?').run(amount, guildId, userId);
  return getInvites(guildId, userId);
}

function getInvitesLeaderboard(guildId, limit = 15) {
  const rows = db.prepare('SELECT * FROM invites WHERE guild_id = ?').all(guildId);
  return rows
    .map(r => ({
      ...r,
      total: Math.max(0, ((r.regular || 0) + (r.bonus || 0)) - ((r.leaves || 0) + (r.fake || 0)))
    }))
    .sort((a, b) => b.total - a.total)
    .slice(0, limit);
}

function getMemberInviter(guildId, memberId) {
  return db.prepare('SELECT * FROM invite_members WHERE guild_id = ? AND member_id = ?').get(guildId, memberId);
}

function resetInvites(guildId, userId = null) {
  if (userId) {
    db.prepare('DELETE FROM invites WHERE guild_id = ? AND user_id = ?').run(guildId, userId);
    db.prepare('DELETE FROM invite_members WHERE guild_id = ? AND inviter_id = ?').run(guildId, userId);
  } else {
    db.prepare('DELETE FROM invites WHERE guild_id = ?').run(guildId);
    db.prepare('DELETE FROM invite_members WHERE guild_id = ?').run(guildId);
  }
}

// 🎁 Invite Role Rewards Helpers
function getInviteRewards(guildId) {
  try {
    return db.prepare('SELECT * FROM invite_rewards WHERE guild_id = ? ORDER BY required_invites ASC').all(guildId);
  } catch (e) {
    return [];
  }
}

function addInviteReward(guildId, roleId, requiredInvites) {
  try {
    const res = db.prepare(`
      INSERT OR REPLACE INTO invite_rewards (guild_id, role_id, required_invites)
      VALUES (?, ?, ?)
    `).run(guildId, roleId, requiredInvites);
    if (tursoSync && tursoSync.enabled) {
      tursoSync.enqueue({
        sql: `INSERT INTO invite_rewards (guild_id, role_id, required_invites) VALUES (?, ?, ?)
              ON CONFLICT(guild_id, role_id) DO UPDATE SET required_invites = excluded.required_invites;`,
        args: [String(guildId), String(roleId), Number(requiredInvites)]
      });
    }
    return res;
  } catch (err) {
    console.error('Error adding invite reward:', err);
    throw err;
  }
}

function deleteInviteReward(guildId, idOrRole) {
  try {
    const res = db.prepare('DELETE FROM invite_rewards WHERE guild_id = ? AND (id = ? OR role_id = ?)').run(guildId, idOrRole, idOrRole);
    if (tursoSync && tursoSync.enabled) {
      tursoSync.enqueue({
        sql: 'DELETE FROM invite_rewards WHERE guild_id = ? AND (id = ? OR role_id = ?);',
        args: [String(guildId), idOrRole, idOrRole]
      });
    }
    return res;
  } catch (err) {
    console.error('Error deleting invite reward:', err);
    throw err;
  }
}

// ==========================================
// 🎭 حالة البوت المحفوظة (تُستعاد بعد إعادة التشغيل — قرار /set state يبقى شغّال)
// ==========================================
function getBotPresence() {
  try {
    return db.prepare('SELECT * FROM bot_presence WHERE id = 1').get() || null;
  } catch (e) {
    return null;
  }
}

function saveBotPresence(p) {
  const status = String((p && p.status) || 'online').slice(0, 16);
  const activityType = (p && p.activity_type) ? String(p.activity_type).slice(0, 24) : null;
  const activityText = (p && p.activity_text) ? String(p.activity_text).slice(0, 128) : null;
  db.prepare(`
    INSERT INTO bot_presence (id, status, activity_type, activity_text)
    VALUES (1, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET status = excluded.status, activity_type = excluded.activity_type, activity_text = excluded.activity_text
  `).run(status, activityType, activityText);
  return getBotPresence();
}

// ==========================================
// Temp Voice Channels
// ==========================================
function createTempVoice(channelId, guildId, userId) {
  return db.prepare('INSERT OR REPLACE INTO temp_voices (channel_id, guild_id, user_id) VALUES (?, ?, ?)').run(channelId, guildId, userId);
}

function isTempVoice(channelId) {
  const row = db.prepare('SELECT 1 FROM temp_voices WHERE channel_id = ?').get(channelId);
  return !!row;
}

function getTempVoice(channelId) {
  return db.prepare('SELECT * FROM temp_voices WHERE channel_id = ?').get(channelId);
}

function getTempVoiceByOwner(guildId, userId) {
  // 🔁 تمنع تكرار الرومات المؤقتة: نجهِّز الروم المملوك لعضو واحد بالسيرفر
  return db.prepare('SELECT * FROM temp_voices WHERE guild_id = ? AND user_id = ?').get(guildId, userId);
}

function getAllTempVoices() {
  try {
    return db.prepare('SELECT * FROM temp_voices').all();
  } catch (e) {
    return [];
  }
}

function deleteTempVoice(channelId) {
  return db.prepare('DELETE FROM temp_voices WHERE channel_id = ?').run(channelId);
}

// ==========================================
// Applications (نظام التقديمات)
// ==========================================
function createApplication(guildId, title, description, questions, logChannel, acceptedRole, reviewerRole = null, panelImage = null) {
  const qStr = typeof questions === 'string' ? questions : JSON.stringify(questions);
  const result = db.prepare(`
    INSERT INTO applications (guild_id, title, description, questions, log_channel, accepted_role, reviewer_role, panel_image)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(guildId, title, description, qStr, logChannel, acceptedRole, reviewerRole, panelImage);
  return db.prepare('SELECT * FROM applications WHERE id = ?').get(result.lastInsertRowid);
}

function updateApplication(id, title, description, questions, logChannel, acceptedRole, reviewerRole = null, status = 'open', panelImage = null, guildId = null) {
  const qStr = typeof questions === 'string' ? questions : JSON.stringify(questions);
  // 🔒 عزل سيرفر: بتمرير guildId يُمنع تعديل نموذج سيرفر آخر بمعرّفه فقط (سد IDOR)
  const _res = guildId
    ? db.prepare(`
        UPDATE applications
        SET title = ?, description = ?, questions = ?, log_channel = ?, accepted_role = ?, reviewer_role = ?, status = ?, panel_image = COALESCE(?, panel_image)
        WHERE id = ? AND guild_id = ?
      `).run(title, description, qStr, logChannel, acceptedRole, reviewerRole, status, panelImage, id, guildId)
    : db.prepare(`
        UPDATE applications
        SET title = ?, description = ?, questions = ?, log_channel = ?, accepted_role = ?, reviewer_role = ?, status = ?, panel_image = COALESCE(?, panel_image)
        WHERE id = ?
      `).run(title, description, qStr, logChannel, acceptedRole, reviewerRole, status, panelImage, id);
  if (guildId && _res.changes === 0) return null;
  return getApplication(id, guildId);
}

function getApplications(guildId) {
  return db.prepare('SELECT * FROM applications WHERE guild_id = ? ORDER BY id DESC').all(guildId);
}

function getApplication(id, guildId = null) {
  // 🔒 عزل سيرفر: بتمرير guildId يُمنع قراءة نموذج سيرفر آخر بمعرّفه فقط
  if (guildId) return db.prepare('SELECT * FROM applications WHERE id = ? AND guild_id = ?').get(id, guildId) || null;
  return db.prepare('SELECT * FROM applications WHERE id = ?').get(id);
}

function deleteApplication(id, guildId = null) {
  // 🔒 عزل سيرفر: بتمرير guildId يُمنع حذف نموذج سيرفر آخر بمعرّفه فقط
  if (guildId) return db.prepare('DELETE FROM applications WHERE id = ? AND guild_id = ?').run(id, guildId);
  return db.prepare('DELETE FROM applications WHERE id = ?').run(id);
}

function createSubmission(guildId, appId, userId, answers) {
  const aStr = typeof answers === 'string' ? answers : JSON.stringify(answers);
  const result = db.prepare(`
    INSERT INTO application_submissions (guild_id, app_id, user_id, answers)
    VALUES (?, ?, ?, ?)
  `).run(guildId, appId, userId, aStr);
  return db.prepare('SELECT * FROM application_submissions WHERE id = ?').get(result.lastInsertRowid);
}

function getSubmission(id) {
  return db.prepare('SELECT * FROM application_submissions WHERE id = ?').get(id);
}

function getPendingSubmissions(guildId) {
  return db.prepare("SELECT * FROM application_submissions WHERE guild_id = ? AND status = 'pending' ORDER BY id DESC").all(guildId);
}

function updateSubmissionStatus(id, status, reviewedBy, guildId = null, onlyPending = false) {
  // 🔒 عزل سيرفر: بتمرير guildId ما تنقبل طلبات سيرفرات ثانية بمعرّفها فقط
  // 🔒 سباق الضغط المزدوج: بإسناد onlyPending=true، التحديث يطبق فقط لو الطلب لسا 'pending' — أقل تغيير يعني صار معالج مسبقاً
  if (guildId && onlyPending)
    return db.prepare("UPDATE application_submissions SET status = ?, reviewed_by = ? WHERE id = ? AND guild_id = ? AND status = 'pending'").run(status, reviewedBy, id, guildId);
  if (guildId) return db.prepare('UPDATE application_submissions SET status = ?, reviewed_by = ? WHERE id = ? AND guild_id = ?').run(status, reviewedBy, id, guildId);
  return db.prepare('UPDATE application_submissions SET status = ?, reviewed_by = ? WHERE id = ?').run(status, reviewedBy, id);
}

function getUserApplicationPoints(guildId, userId) {
  const row = db.prepare('SELECT points FROM application_points WHERE guild_id = ? AND user_id = ?').get(guildId, userId);
  return row ? row.points : 0;
}

function setUserApplicationPoints(guildId, userId, points) {
  return db.prepare('INSERT OR REPLACE INTO application_points (guild_id, user_id, points) VALUES (?, ?, ?)').run(guildId, userId, points);
}

function addApplicationPoint(guildId, userId, amount = 1) {
  const current = getUserApplicationPoints(guildId, userId);
  return setUserApplicationPoints(guildId, userId, current + amount);
}

function resetApplicationPoints(guildId, userId = null) {
  if (userId) {
    return db.prepare('DELETE FROM application_points WHERE guild_id = ? AND user_id = ?').run(guildId, userId);
  }
  return db.prepare('DELETE FROM application_points WHERE guild_id = ?').run(guildId);
}

// ==========================================
// Reaction Roles
// ==========================================
function setReactionRole(customId, guildId, roleId, messageId, channelId) {
  db.prepare('INSERT OR REPLACE INTO reaction_roles (custom_id, guild_id, role_id, message_id, channel_id) VALUES (?, ?, ?, ?, ?)').run(customId, guildId, roleId, messageId, channelId);
}

function getReactionRole(customId) {
  return db.prepare('SELECT * FROM reaction_roles WHERE custom_id = ?').get(customId);
}

function getGuildReactionRoles(guildId) {
  return db.prepare('SELECT * FROM reaction_roles WHERE guild_id = ?').all(guildId);
}

function deleteReactionRole(customId) {
  db.prepare('DELETE FROM reaction_roles WHERE custom_id = ?').run(customId);
}

// ==========================================
// Auto Responders
// ==========================================
// 🔒 ReDoS guard: فحص أنماط regex من المستخدمين وقت الكتابة — (طول معقول + رفض التكرار المتداخل الكارثي)
const _maxTriggerLen = 120;
function unsafeUserRegex(mode, pattern) {
  if (String(mode || '') !== 'regex') return null;
  const p = String(pattern || '').trim();
  if (!p) return null;
  if (p.length > _maxTriggerLen) return 'نمط الـ regex طويل جداً — الحد الأقصى ' + _maxTriggerLen + ' حرفاً';
  // تكرار متداخل: مجموعة بداخلها كوينتر ثم الكوينة نفسها مكررة — الصنف الأشهر للاصطدام الكارثي (مثال: (a+)+ / (?:a*){3,})
  const _nestedQuant = new RegExp('\\([^()]*[+*]\\)\\s*([+*]|\\{\\d+(?:,\\d+)*\\})');
  if (_nestedQuant.test(p)) return 'نمط الـ regex يحتوي تكراراً متداخلاً خطيراً (nested quantifier) — مرفوض حمايةً للأداء';
  return null;
}

function addAutoResponder(guildId, data) {
  // 🔒 نقطة تفتيش موحدة (داشبورد + أوامر) — النمط regex غير الآمن يُرفض قبل الحفظ
  if (data && typeof data === 'object') {
    const _mode = data.match_mode || data.matchMode || 'contains';
    const _pattern = data.trigger_word || data.triggerWord || '';
    const _bad = unsafeUserRegex(_mode, _pattern);
    if (_bad) return { error: _bad };
  }
  if (typeof data === 'string') {
    const triggerWord = data;
    const replyText = arguments[2] || '';
    const _r = db.prepare('INSERT INTO auto_responders (guild_id, trigger_word, reply_text) VALUES (?, ?, ?)').run(guildId, triggerWord.trim(), replyText);
    invalidateAutoRespondersCache(guildId);
    try {
      const _row = db.prepare('SELECT * FROM auto_responders WHERE id = ?').get(_r.lastInsertRowid);
      syncRow('auto_responders', 'id', _row);
    } catch (e) {}
    return _r;
  }
  const _r = db.prepare(`
    INSERT INTO auto_responders (
      guild_id, trigger_word, reply_text, match_mode, reply_type,
      case_sensitive, delete_trigger, cooldown_seconds,
      allowed_channels, allowed_roles, exempt_channels, exempt_roles, is_active
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    guildId,
    data.trigger_word || data.triggerWord,
    data.reply_text || data.replyText,
    data.match_mode || data.matchMode || 'contains',
    data.reply_type || data.replyType || 'text',
    data.case_sensitive || data.caseSensitive ? 1 : 0,
    data.delete_trigger || data.deleteTrigger ? 1 : 0,
    data.cooldown_seconds || data.cooldownSeconds || 0,
    data.allowed_channels || data.allowedChannels || '',
    data.allowed_roles || data.allowedRoles || '',
    data.exempt_channels || data.exemptChannels || '',
    data.exempt_roles || data.exemptRoles || '',
    data.is_active !== undefined ? (data.is_active ? 1 : 0) : 1
  );
  invalidateAutoRespondersCache(guildId);
  try {
    const _row = db.prepare('SELECT * FROM auto_responders WHERE id = ?').get(_r.lastInsertRowid);
    syncRow('auto_responders', 'id', _row);
  } catch (e) {}
  return _r;
}

function getAutoResponders(guildId) {
  const _key = String(guildId);
  if (_AUTO_RESPONDERS_CACHE_TTL_MS > 0) {
    const _hit = _autoRespondersCache.get(_key);
    if (_hit && (Date.now() - _hit.at) < _AUTO_RESPONDERS_CACHE_TTL_MS) {
      try { metrics.inc('cache_hits_total', { cache: 'auto_responders' }); } catch (e) {}
      return _hit.rows;
    }
  }
  try { metrics.inc('cache_misses_total', { cache: 'auto_responders' }); } catch (e) {}
  const rows = db.prepare('SELECT * FROM auto_responders WHERE guild_id = ? ORDER BY id DESC').all(guildId);
  if (_AUTO_RESPONDERS_CACHE_TTL_MS > 0) {
    if (_autoRespondersCache.size >= _AUTO_RESPONDERS_CACHE_MAX) {
      const _oldest = _autoRespondersCache.keys().next().value;
      if (_oldest !== undefined) _autoRespondersCache.delete(_oldest);
    }
    _autoRespondersCache.set(_key, { rows, at: Date.now() });
  }
  return rows;
}

function deleteAutoResponder(guildId, idOrTrigger) {
  invalidateAutoRespondersCache(guildId);
  let changes = 0;
  if (typeof idOrTrigger === 'number' || !isNaN(idOrTrigger)) {
    const r1 = db.prepare('DELETE FROM auto_responders WHERE guild_id = ? AND id = ?').run(guildId, Number(idOrTrigger));
    syncRowDelete('auto_responders', 'id', Number(idOrTrigger));
    changes = Number(r1.changes) || 0;
  } else {
    let _ids = [];
    try { _ids = db.prepare('SELECT id FROM auto_responders WHERE guild_id = ? AND trigger_word = ?').all(guildId, String(idOrTrigger).trim()).map(r => r.id); } catch (e) {}
    const r2 = db.prepare('DELETE FROM auto_responders WHERE guild_id = ? AND trigger_word = ?').run(guildId, String(idOrTrigger).trim());
    changes = Number(r2.changes) || 0;
    try { for (const _id of _ids) syncRowDelete('auto_responders', 'id', _id); } catch (e) {}
  }
  return { changes };
}

function incrementAutoResponderUse(id) {
  db.prepare('UPDATE auto_responders SET uses_count = uses_count + 1 WHERE id = ?').run(id);
}

// ==========================================
// 🏆 Permanent Achievements
// ==========================================
function awardAchievement(userId, guildId, achievementId, rewardCoins = 0, meta = null) {
  if (!userId || !guildId || !achievementId) return { awarded: false, reason: 'invalid' };
  try {
    const res = db.prepare(`
      INSERT OR IGNORE INTO user_achievements (user_id, guild_id, achievement_id, reward_coins, meta)
      VALUES (?, ?, ?, ?, ?)
    `).run(String(userId), String(guildId), String(achievementId), Math.max(0, Number(rewardCoins) || 0), meta ? (typeof meta === 'string' ? meta : JSON.stringify(meta)) : null);
    const awarded = !!(res && res.changes > 0);
    if (awarded) {
      try {
        const row = db.prepare('SELECT * FROM user_achievements WHERE user_id = ? AND guild_id = ? AND achievement_id = ?').get(String(userId), String(guildId), String(achievementId));
        syncRow('user_achievements', 'id', row);
      } catch (e) {}
      if (Number(rewardCoins) > 0 && typeof addCoins === 'function') {
        try { addCoins(userId, guildId, Number(rewardCoins), 'achievement:' + achievementId); } catch (e) {}
      }
      return { awarded: true, rewardCoins: Math.max(0, Number(rewardCoins) || 0) };
    }
    return { awarded: false };
  } catch (e) { return { awarded: false, error: e.message }; }
}

function getUserAchievements(userId, guildId) {
  try {
    return db.prepare('SELECT * FROM user_achievements WHERE user_id = ? AND guild_id = ? ORDER BY awarded_at DESC').all(String(userId), String(guildId));
  } catch (e) { return []; }
}

function getGuildAchievements(guildId, limit = 20) {
  try {
    return db.prepare('SELECT * FROM user_achievements WHERE guild_id = ? ORDER BY awarded_at DESC LIMIT ?').all(String(guildId), Math.max(1, Math.min(100, Number(limit) || 20)));
  } catch (e) { return []; }
}

// ==========================================
// Level Rewards
// ==========================================
function addLevelReward(guildId, level, roleId, rewardType = 'text', voiceLevel = 0) {
  return db.prepare(`
    INSERT INTO level_rewards (guild_id, level, role_id, reward_type, voice_level)
    VALUES (?, ?, ?, ?, ?)
  `).run(guildId, level, roleId, rewardType, voiceLevel);
}

function getLevelRewards(guildId, rewardType = null) {
  if (rewardType) {
    return db.prepare('SELECT * FROM level_rewards WHERE guild_id = ? AND reward_type = ? ORDER BY level ASC, voice_level ASC').all(guildId, rewardType);
  }
  return db.prepare('SELECT * FROM level_rewards WHERE guild_id = ? ORDER BY level ASC, voice_level ASC').all(guildId);
}

function removeLevelReward(guildId, idOrLevel) {
  if (typeof idOrLevel === 'number' || !isNaN(idOrLevel)) {
    db.prepare('DELETE FROM level_rewards WHERE guild_id = ? AND (id = ? OR level = ?)').run(guildId, Number(idOrLevel), Number(idOrLevel));
  } else {
    db.prepare('DELETE FROM level_rewards WHERE guild_id = ? AND id = ?').run(guildId, idOrLevel);
  }
}

// ==========================================
// Stars
// ==========================================
function addStar(guildId, giverId, receiverId, messageId) {
  // منع التقييم المزدوج
  const exists = db.prepare('SELECT id FROM stars WHERE guild_id = ? AND giver_id = ? AND message_id = ?').get(guildId, giverId, messageId);
  if (exists) return false;
  db.prepare('INSERT INTO stars (guild_id, giver_id, receiver_id, message_id) VALUES (?, ?, ?, ?)').run(guildId, giverId, receiverId, messageId);
  try { require('../utils/achievements').evaluateAchievements(receiverId, guildId, { force: true }); } catch (e) {}
  return true;
}

function getStars(guildId, userId) {
  const row = db.prepare('SELECT COUNT(*) as count FROM stars WHERE guild_id = ? AND receiver_id = ?').get(guildId, userId);
  return row ? row.count : 0;
}

// ==========================================
// 🎮 Game Stats & Seasonal Leaderboard
// ==========================================
function getGameSeasonKey(date = new Date()) {
  try {
    const d = date instanceof Date ? date : new Date(date);
    const y = d.getUTCFullYear();
    const q = Math.floor(d.getUTCMonth() / 3) + 1;
    return `${y}-Q${q}`;
  } catch (e) {
    return `${new Date().getUTCFullYear()}-Q${Math.floor(new Date().getUTCMonth() / 3) + 1}`;
  }
}

function recordGameResult(guildId, userId, gameType, opts = {}) {
  if (!guildId || !userId || !gameType) return null;
  const season = opts.season || getGameSeasonKey();
  const won = opts.won ? 1 : 0;
  const coins = Math.max(0, Number(opts.coins) || 0);
  const score = Math.max(0, Number(opts.score) || 0);
  try {
    db.prepare(`
      INSERT INTO game_stats (guild_id, user_id, game_type, season_key, wins, games_played, coins_earned, best_score, last_played_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
      ON CONFLICT(guild_id, user_id, game_type, season_key) DO UPDATE SET
        wins = wins + excluded.wins,
        games_played = games_played + 1,
        coins_earned = coins_earned + excluded.coins_earned,
        best_score = MAX(best_score, excluded.best_score),
        last_played_at = excluded.last_played_at
    `).run(String(guildId), String(userId), String(gameType), String(season), won, coins, score, Date.now());
    try {
      const row = db.prepare('SELECT * FROM game_stats WHERE guild_id = ? AND user_id = ? AND game_type = ? AND season_key = ?')
        .get(String(guildId), String(userId), String(gameType), String(season));
      if (row) syncRow('game_stats', ['guild_id', 'user_id', 'game_type', 'season_key'], row);
    } catch (e) {}
    return { season, won: !!won, coins, score };
  } catch (e) { return null; }
}

function getUserGameStats(guildId, userId, season = null) {
  const s = season || getGameSeasonKey();
  return db.prepare('SELECT * FROM game_stats WHERE guild_id = ? AND user_id = ? AND season_key = ? ORDER BY wins DESC, coins_earned DESC').all(String(guildId), String(userId), String(s));
}

function getGameLeaderboard(guildId, gameType = null, season = null, limit = 10) {
  const s = season || getGameSeasonKey();
  const lim = Math.max(1, Math.min(50, Number(limit) || 10));
  if (gameType && gameType !== 'all') {
    return db.prepare(`
      SELECT g.*, p.username, p.display_name, p.avatar, p.avatar_url
      FROM game_stats g LEFT JOIN user_profiles p ON g.user_id = p.user_id
      WHERE g.guild_id = ? AND g.game_type = ? AND g.season_key = ?
      ORDER BY g.wins DESC, g.coins_earned DESC, g.games_played DESC LIMIT ?
    `).all(String(guildId), String(gameType), String(s), lim);
  }
  return db.prepare(`
    SELECT g.user_id, SUM(g.wins) AS wins, SUM(g.games_played) AS games_played,
           SUM(g.coins_earned) AS coins_earned, MAX(g.best_score) AS best_score,
           MAX(p.username) AS username, MAX(p.display_name) AS display_name,
           MAX(p.avatar) AS avatar, MAX(p.avatar_url) AS avatar_url
    FROM game_stats g LEFT JOIN user_profiles p ON g.user_id = p.user_id
    WHERE g.guild_id = ? AND g.season_key = ?
    GROUP BY g.user_id
    ORDER BY wins DESC, coins_earned DESC, games_played DESC LIMIT ?
  `).all(String(guildId), String(s), lim);
}

// ==========================================
// Giveaways (نظام السحوبات المتقدم)
// ==========================================
function createGiveaway(messageId, channelId, guildId, prize, winnersCount, endTime, hostId, requiredRole = null, minLevel = 0, minAccountAge = 0, extraRole = null, opts = {}) {
  const desc = (opts && typeof opts === 'object' ? (opts.description ?? opts.desc) : '') || '';
  const color = (opts && typeof opts === 'object' ? opts.color : '') || '';
  const image = (opts && typeof opts === 'object' ? opts.image : '') || '';
  const emoji = (opts && typeof opts === 'object' ? opts.emoji : '') || '';
  const btnStyle = (opts && typeof opts === 'object' && opts.btnStyle) || 'Primary';
  const entryMode = (opts && typeof opts === 'object' && opts.entryMode) || 'button';
  const notifyWinners = (opts && typeof opts === 'object' && (opts.notifyWinners === 0 || opts.notifyWinners === '0' || opts.notifyWinners === false)) ? 0 : 1;
  const minInvites = (opts && typeof opts === 'object' ? Math.max(0, Number(opts.minInvites || opts.min_invites || 0) || 0) : 0);
  // توافق: إذا مُرر extraRole ككائن opts من استدعاءات قديمة
  let _extra = extraRole;
  if (_extra && typeof _extra === 'object') { _extra = null; }
  try {
    db.prepare(`
      INSERT OR REPLACE INTO giveaways
      (message_id, channel_id, guild_id, prize, winners_count, host_id, end_time, required_role, min_level, min_account_age, extra_role, min_invites, status, entries, description, color, image, emoji, btn_style, entry_mode, notify_winners)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', '[]', ?, ?, ?, ?, ?, ?, ?)
    `).run(messageId, channelId, guildId, prize, winnersCount || 1, hostId, endTime, requiredRole, minLevel || 0, minAccountAge || 0, _extra, minInvites, desc, color, image, emoji, btnStyle, entryMode, notifyWinners);
  } catch (e) {
    // توافق مع قواعد قديمة بدون الأعمدة الجديدة
    db.prepare(`
      INSERT OR REPLACE INTO giveaways
      (message_id, channel_id, guild_id, prize, winners_count, host_id, end_time, required_role, min_level, min_account_age, extra_role, status, entries)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', '[]')
    `).run(messageId, channelId, guildId, prize, winnersCount || 1, hostId, endTime, requiredRole, minLevel || 0, minAccountAge || 0, _extra);
  }

  const _gwRow = db.prepare('SELECT * FROM giveaways WHERE message_id = ?').get(messageId);
  // 🔒 جان القرص: القرعة يُزامَن تلسو — بلاها الريستارت يمسح قرعة شغّالة ويضيع فائزينها
  try { syncRow('giveaways', 'id', _gwRow); } catch (e) {}
  return _gwRow;
}


function getGiveaway(messageId) {
  return db.prepare('SELECT * FROM giveaways WHERE message_id = ?').get(messageId);
}

function getActiveGiveaways() {
  return db.prepare("SELECT * FROM giveaways WHERE status = 'active' AND end_time <= ?").all(Date.now());
}

function getGiveawayEntries(messageId) {
  const row = db.prepare('SELECT entries FROM giveaways WHERE message_id = ?').get(messageId);
  if (!row || !row.entries) return [];
  try {
    return JSON.parse(row.entries);
  } catch (e) {
    return [];
  }
}

function updateGiveawayEntries(messageId, entries) {
  const jsonStr = typeof entries === 'string' ? entries : JSON.stringify(entries);
  db.prepare('UPDATE giveaways SET entries = ? WHERE message_id = ?').run(jsonStr, messageId);
  // 🔒 قائمة المشاركين تتزامن بعد أي تغيّر — ما ترجع للنسخة القديمة بعد الريستارت
  try { syncRow('giveaways', 'id', db.prepare('SELECT * FROM giveaways WHERE message_id = ?').get(messageId)); } catch (e) {}
}

function addGiveawayEntry(messageId, userId) {
  const entries = getGiveawayEntries(messageId);
  if (!entries.includes(userId)) {
    entries.push(userId);
    updateGiveawayEntries(messageId, entries);
    return { added: true, count: entries.length };
  }
  return { added: false, count: entries.length };
}

function removeGiveawayEntry(messageId, userId) {
  let entries = getGiveawayEntries(messageId);
  if (entries.includes(userId)) {
    entries = entries.filter(id => id !== userId);
    updateGiveawayEntries(messageId, entries);
    return { removed: true, count: entries.length };
  }
  return { removed: false, count: entries.length };
}

function toggleGiveawayEntry(messageId, userId) {
  const entries = getGiveawayEntries(messageId);
  if (entries.includes(userId)) {
    const updated = entries.filter(id => id !== userId);
    updateGiveawayEntries(messageId, updated);
    return { joined: false, count: updated.length };
  } else {
    entries.push(userId);
    updateGiveawayEntries(messageId, entries);
    return { joined: true, count: entries.length };
  }
}

function endGiveaway(messageId) {
  db.prepare("UPDATE giveaways SET status = 'ended' WHERE message_id = ?").run(messageId);
  // 🔒 الحالة النهائية تزامن تلسو — ما ترجع القرعة 'active' بعد الريستارت
  try { syncRow('giveaways', 'id', db.prepare('SELECT * FROM giveaways WHERE message_id = ?').get(messageId)); } catch (e) {}
}

function getGuildGiveaways(guildId) {
  return db.prepare('SELECT * FROM giveaways WHERE guild_id = ? ORDER BY id DESC').all(guildId);
}

function addGiveawayWinner(giveawayMessageId, guildId, channelId, prize, hostId, userId, entryType = 'winner') {
  try {
    const res = db.prepare(`
      INSERT INTO giveaway_winners (giveaway_message_id, guild_id, channel_id, prize, host_id, user_id, entry_type)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(String(giveawayMessageId), String(guildId), channelId || null, prize || null, hostId || null, String(userId), entryType === 'reroll' ? 'reroll' : 'winner');
    try {
      const row = db.prepare('SELECT * FROM giveaway_winners WHERE id = ?').get(res.lastInsertRowid);
      syncRow('giveaway_winners', 'id', row);
    } catch (e) {}
    return res;
  } catch (e) { return null; }
}

function getGiveawayWinners(giveawayMessageId) {
  return db.prepare('SELECT * FROM giveaway_winners WHERE giveaway_message_id = ? ORDER BY id ASC').all(String(giveawayMessageId));
}

function getGuildGiveawayWinners(guildId, limit = 20) {
  return db.prepare('SELECT * FROM giveaway_winners WHERE guild_id = ? ORDER BY id DESC LIMIT ?').all(String(guildId), Math.max(1, Math.min(100, Number(limit) || 20)));
}

// ==========================================
// 👮 Staff Activity System
// ==========================================
function getStaffMember(guildId, userId) {
  let member = db.prepare('SELECT * FROM staff_activity WHERE guild_id = ? AND user_id = ?').get(guildId, userId);
  if (!member) {
    db.prepare(`
      INSERT INTO staff_activity (guild_id, user_id, tickets_closed, mod_actions, bans_count, kicks_count, mutes_count, warns_count, messages_count, voice_seconds, streak_days, points)
      VALUES (?, ?, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)
    `).run(guildId, userId);
    member = db.prepare('SELECT * FROM staff_activity WHERE guild_id = ? AND user_id = ?').get(guildId, userId);
  }
  return member;
}

function updateStaffActivityStreak(guildId, userId) {
  const today = new Date().toISOString().slice(0, 10);
  const staff = getStaffMember(guildId, userId);
  if (staff.last_active_day === today) return;

  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  let newStreak = (staff.last_active_day === yesterday) ? (staff.streak_days + 1) : 1;

  db.prepare('UPDATE staff_activity SET streak_days = ?, last_active_day = ? WHERE guild_id = ? AND user_id = ?')
    .run(newStreak, today, guildId, userId);
}

function recordStaffAction(guildId, staffId, actionType, targetId = null, reason = null, details = null, extra = null) {
  try {
    getStaffMember(guildId, staffId);
    updateStaffActivityStreak(guildId, staffId);

    // تسجيل الحدث في سجل الإجراءات
    db.prepare(`
      INSERT INTO staff_actions (guild_id, staff_id, action_type, target_id, reason, details)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(guildId, staffId, actionType, targetId, reason, details);

    // 📋 حالة إشراف تلقائية لكل عقوبة مسجلة (Phase A)
    try {
      const _cs = require('../services/caseService');
      const _extra = (extra && typeof extra === 'object') ? extra : {};
      _cs.recordCase(db, { guildId, action: actionType, targetId, moderatorId: staffId, reason, details, settings: getGuildSettings(guildId), ..._extra });
    } catch (e) {}

    // تحديث العدادات والنقاط
    let pointsToAdd = 10;
    let colToIncrement = 'mod_actions';

    if (actionType === 'ticket_close') {
      colToIncrement = 'tickets_closed';
      pointsToAdd = 25;
    } else if (actionType === 'ticket_claim') {
      colToIncrement = 'mod_actions';
      pointsToAdd = 10;
    } else if (actionType === 'ban') {
      colToIncrement = 'bans_count';
      pointsToAdd = 20;
    } else if (actionType === 'kick') {
      colToIncrement = 'kicks_count';
      pointsToAdd = 15;
    } else if (actionType === 'mute') {
      colToIncrement = 'mutes_count';
      pointsToAdd = 10;
    } else if (actionType === 'warn') {
      colToIncrement = 'warns_count';
      pointsToAdd = 5;
    }

    if (colToIncrement === 'tickets_closed') {
      db.prepare(`
        UPDATE staff_activity
        SET tickets_closed = tickets_closed + 1, points = points + ?
        WHERE guild_id = ? AND user_id = ?
      `).run(pointsToAdd, guildId, staffId);
    } else {
      db.prepare(`
        UPDATE staff_activity
        SET mod_actions = mod_actions + 1, ${colToIncrement} = ${colToIncrement} + 1, points = points + ?
        WHERE guild_id = ? AND user_id = ?
      `).run(pointsToAdd, guildId, staffId);
    }
  } catch (err) {
    console.error('[DB] recordStaffAction error:', err);
  }
}

function addStaffMessages(guildId, staffId, count = 1) {
  try {
    getStaffMember(guildId, staffId);
    updateStaffActivityStreak(guildId, staffId);
    db.prepare('UPDATE staff_activity SET messages_count = messages_count + ?, points = points + 1 WHERE guild_id = ? AND user_id = ?')
      .run(count, guildId, staffId);
  } catch (e) {}
}

function addStaffVoiceTime(guildId, staffId, seconds) {
  try {
    getStaffMember(guildId, staffId);
    updateStaffActivityStreak(guildId, staffId);
    const points = Math.floor(seconds / 300); // 1 point per 5 mins
    db.prepare('UPDATE staff_activity SET voice_seconds = voice_seconds + ?, points = points + ? WHERE guild_id = ? AND user_id = ?')
      .run(seconds, points, guildId, staffId);
  } catch (e) {}
}

function getStaffLeaderboard(guildId, limit = 25) {
  return db.prepare(`
    SELECT *,
      (tickets_closed * 25 + mod_actions * 10 + messages_count * 1 + (voice_seconds / 300) * 1) as performance_score
    FROM staff_activity
    WHERE guild_id = ?
    ORDER BY performance_score DESC, points DESC
    LIMIT ?
  `).all(guildId, limit);
}

function getStaffActionLogs(guildId, limit = 50) {
  return db.prepare('SELECT * FROM staff_actions WHERE guild_id = ? ORDER BY created_at DESC LIMIT ?').all(guildId, limit);
}

function getStaffGoals(guildId) {
  return db.prepare('SELECT * FROM staff_goals WHERE guild_id = ? ORDER BY created_at DESC').all(guildId);
}

function addStaffGoal(guildId, title, targetType, targetValue, rewardPoints = 100) {
  const stmt = db.prepare('INSERT INTO staff_goals (guild_id, title, target_type, target_value, reward_points) VALUES (?, ?, ?, ?, ?)');
  return stmt.run(guildId, title, targetType, targetValue, rewardPoints);
}

function deleteStaffGoal(id, guildId) {
  return db.prepare('DELETE FROM staff_goals WHERE id = ? AND guild_id = ?').run(id, guildId);
}

// 🎖️ Staff Ranks & Auto-Promotions Helpers
function getStaffRanks(guildId) {
  try {
    return db.prepare('SELECT * FROM staff_ranks WHERE guild_id = ? ORDER BY required_points ASC').all(guildId);
  } catch (e) {
    return [];
  }
}

function setStaffRank(guildId, roleId, requiredPoints, rankName = null) {
  try {
    const stmt = db.prepare(`
      INSERT INTO staff_ranks (guild_id, role_id, required_points, rank_name)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(guild_id, role_id) DO UPDATE SET required_points = excluded.required_points, rank_name = excluded.rank_name
    `);
    return stmt.run(guildId, roleId, requiredPoints, rankName);
  } catch (e) {
    console.error('[DB] setStaffRank error:', e);
    return null;
  }
}

function removeStaffRank(guildId, roleId) {
  try {
    return db.prepare('DELETE FROM staff_ranks WHERE guild_id = ? AND role_id = ?').run(guildId, roleId);
  } catch (e) {
    return null;
  }
}

function checkStaffPromotion(guildId, userId) {
  try {
    const staff = getStaffMember(guildId, userId);
    if (!staff) return null;
    const ranks = getStaffRanks(guildId);
    if (!ranks || ranks.length === 0) return null;

    // العثور على أعلى رتبة يستحقها العضو بناءً على نقاطه
    const eligibleRanks = ranks.filter(r => staff.points >= r.required_points);
    if (eligibleRanks.length === 0) return null;

    const highestRank = eligibleRanks[eligibleRanks.length - 1];
    return {
      highestRank,
      allEligible: eligibleRanks,
      staffPoints: staff.points
    };
  } catch (e) {
    console.error('[DB] checkStaffPromotion error:', e);
    return null;
  }
}

function addStaffPoints(guildId, staffId, pointsToAdd, reason = 'مكافأة إدارية') {
  try {
    getStaffMember(guildId, staffId);
    db.prepare('UPDATE staff_activity SET points = points + ? WHERE guild_id = ? AND user_id = ?')
      .run(pointsToAdd, guildId, staffId);
    recordStaffAction(guildId, staffId, 'points_award', null, reason, `+${pointsToAdd} نقطة`);
    return getStaffMember(guildId, staffId);
  } catch (e) {
    console.error('[DB] addStaffPoints error:', e);
    return null;
  }
}

// 📋 Staff Tasks Helpers
function addStaffTask(guildId, title, description, assignedTo = null, points = 50, createdBy = 'Admin') {
  try {
    const stmt = db.prepare(`
      INSERT INTO staff_tasks (guild_id, title, description, assigned_to, points, created_by)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    return stmt.run(guildId, title, description, assignedTo, points, createdBy);
  } catch (e) {
    console.error('[DB] addStaffTask error:', e);
    return null;
  }
}

function getStaffTasks(guildId, status = null) {
  try {
    if (status) {
      return db.prepare('SELECT * FROM staff_tasks WHERE guild_id = ? AND status = ? ORDER BY created_at DESC').all(guildId, status);
    }
    return db.prepare('SELECT * FROM staff_tasks WHERE guild_id = ? ORDER BY created_at DESC').all(guildId);
  } catch (e) {
    console.error('[DB] getStaffTasks error:', e);
    return [];
  }
}

function completeStaffTask(taskId, guildId, completedBy) {
  try {
    const task = db.prepare('SELECT * FROM staff_tasks WHERE id = ? AND guild_id = ?').get(taskId, guildId);
    if (!task || task.status !== 'pending') return { success: false, reason: 'المهمة غير صالحة أو مكتملة مسبقاً' };

    const now = Math.floor(Date.now() / 1000);
    db.prepare('UPDATE staff_tasks SET status = "completed", completed_at = ?, assigned_to = COALESCE(assigned_to, ?) WHERE id = ?')
      .run(now, completedBy, taskId);

    // إضافة النقاط للإداري المنجز
    addStaffPoints(guildId, completedBy, task.points, `إنجاز مهمة إدارية: ${task.title}`);

    return { success: true, task, points: task.points };
  } catch (e) {
    console.error('[DB] completeStaffTask error:', e);
    return { success: false, error: e.message };
  }
}

function cancelStaffTask(taskId, guildId) {
  try {
    return db.prepare('UPDATE staff_tasks SET status = "cancelled" WHERE id = ? AND guild_id = ?').run(taskId, guildId);
  } catch (e) {
    return null;
  }
}

function resetStaffStats(guildId, userId = null) {
  if (userId) {
    return db.prepare('UPDATE staff_activity SET tickets_closed = 0, mod_actions = 0, bans_count = 0, kicks_count = 0, mutes_count = 0, warns_count = 0, messages_count = 0, voice_seconds = 0, streak_days = 0, points = 0, shift_seconds = 0, total_shifts = 0 WHERE guild_id = ? AND user_id = ?').run(guildId, userId);
  }
  return db.prepare('UPDATE staff_activity SET tickets_closed = 0, mod_actions = 0, bans_count = 0, kicks_count = 0, mutes_count = 0, warns_count = 0, messages_count = 0, voice_seconds = 0, streak_days = 0, points = 0, shift_seconds = 0, total_shifts = 0 WHERE guild_id = ?').run(guildId);
}

// 🕒 Staff Shifts & Attendance (تسجيل الحضور والانصراف والساعات)
function startStaffShift(guildId, userId) {
  try {
    getStaffMember(guildId, userId);
    const existing = db.prepare("SELECT * FROM staff_shifts WHERE guild_id = ? AND user_id = ? AND status = 'active'").get(guildId, userId);
    if (existing) return { success: false, error: 'already_active', shift: existing };

    const now = Math.floor(Date.now() / 1000);
    const res = db.prepare("INSERT INTO staff_shifts (guild_id, user_id, start_time, status) VALUES (?, ?, ?, 'active')").run(guildId, userId, now);
    const shift = db.prepare("SELECT * FROM staff_shifts WHERE id = ?").get(res.lastInsertRowid);
    // 🔒 الشفت النشط يُزامَن — بعد الريستارت البوت يعرف منو شفت-إن (متابعة الساعات ما تنقطع)
    try { if (shift) syncRow('staff_shifts', 'id', shift); } catch (e) {}
    return { success: true, shift };
  } catch (err) {
    console.error('[DB] startStaffShift error:', err);
    return { success: false, error: err.message };
  }
}

function endStaffShift(guildId, userId, endedBy = 'user') {
  try {
    const shift = db.prepare("SELECT * FROM staff_shifts WHERE guild_id = ? AND user_id = ? AND status = 'active'").get(guildId, userId);
    if (!shift) return { success: false, error: 'not_active' };

    const now = Math.floor(Date.now() / 1000);
    const duration = Math.max(1, now - shift.start_time);

    // إنهاء الشفت وحفظه في السجل
    db.prepare("DELETE FROM staff_shifts WHERE id = ?").run(shift.id);
    // 🔒 حذف الشفت النشط يُزامَن (وإلا يرجع "نشط" بعد الريستارت لعضو خلّص شيفت)
    try { syncRowDelete('staff_shifts', 'id', shift.id); } catch (e) {}
    db.prepare(`
      INSERT INTO staff_shift_logs (guild_id, user_id, start_time, end_time, duration_seconds, ended_by)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(guildId, userId, shift.start_time, now, duration, endedBy);

    // احتساب النقاط بناءً على الساعات (نقطة لكل 10 دقائق عمل)
    const pointsEarned = Math.max(1, Math.floor(duration / 600));

    // تحديث إحصائيات الإداري
    getStaffMember(guildId, userId);
    updateStaffActivityStreak(guildId, userId);
    db.prepare(`
      UPDATE staff_activity
      SET shift_seconds = shift_seconds + ?, total_shifts = total_shifts + 1, points = points + ?
      WHERE guild_id = ? AND user_id = ?
    `).run(duration, pointsEarned, guildId, userId);

    return {
      success: true,
      duration,
      pointsEarned,
      startTime: shift.start_time,
      endTime: now,
      endedBy
    };
  } catch (err) {
    console.error('[DB] endStaffShift error:', err);
    return { success: false, error: err.message };
  }
}

function getActiveStaffShift(guildId, userId) {
  try {
    return db.prepare("SELECT * FROM staff_shifts WHERE guild_id = ? AND user_id = ? AND status = 'active'").get(guildId, userId);
  } catch (e) {
    return null;
  }
}

function getAllActiveShifts(guildId = null) {
  try {
    if (guildId) {
      return db.prepare("SELECT * FROM staff_shifts WHERE guild_id = ? AND status = 'active'").all(guildId);
    }
    return db.prepare("SELECT * FROM staff_shifts WHERE status = 'active'").all();
  } catch (e) {
    return [];
  }
}

function touchStaffShiftAction(guildId, userId) {
  try {
    const now = Math.floor(Date.now() / 1000);
    db.prepare("UPDATE staff_shifts SET last_action_time = ? WHERE guild_id = ? AND user_id = ? AND status = 'active'")
      .run(now, guildId, userId);
  } catch (e) {}
}

function getStaffHoursLeaderboard(guildId, limit = 25) {
  try {
    return db.prepare(`
      SELECT user_id, shift_seconds, total_shifts, points,
             ROUND(CAST(shift_seconds AS REAL) / 3600, 2) as total_hours
      FROM staff_activity
      WHERE guild_id = ?
      ORDER BY shift_seconds DESC, total_shifts DESC
      LIMIT ?
    `).all(guildId, limit);
  } catch (e) {
    return [];
  }
}

function getStaffPointsLeaderboard(guildId, limit = 25) {
  try {
    return db.prepare(`
      SELECT user_id, points, shift_seconds, total_shifts, tickets_closed, mod_actions,
             ROUND(CAST(shift_seconds AS REAL) / 3600, 2) as total_hours
      FROM staff_activity
      WHERE guild_id = ?
      ORDER BY points DESC, shift_seconds DESC
      LIMIT ?
    `).all(guildId, limit);
  } catch (e) {
    return [];
  }
}

function setStaffPoints(guildId, userId, points) {
  try {
    getStaffMember(guildId, userId);
    return db.prepare("UPDATE staff_activity SET points = ? WHERE guild_id = ? AND user_id = ?").run(points, guildId, userId);
  } catch (e) {
    return null;
  }
}

// ملاحظة: addStaffPoints الكاملة معرّفة أعلاه (مع تسجيل الإجراء) — لا تع重新 تعريفها هنا

// ==========================================
// 🛡️ Whitelist & Anti Mod Helpers
// ==========================================
function getProtectionWhitelist(guildId, type = null) {
  if (type) {
    return db.prepare('SELECT * FROM protection_whitelist WHERE guild_id = ? AND type = ? ORDER BY created_at DESC').all(guildId, type);
  }
  return db.prepare('SELECT * FROM protection_whitelist WHERE guild_id = ? ORDER BY created_at DESC').all(guildId);
}

function addProtectionWhitelist(guildId, userId, type = 'whitelist', addedBy = null) {
  try {
    const stmt = db.prepare('INSERT OR IGNORE INTO protection_whitelist (guild_id, user_id, type, added_by) VALUES (?, ?, ?, ?)');
    return stmt.run(guildId, userId, type, addedBy);
  } catch (err) {
    console.error('Error adding to protection whitelist:', err);
    return null;
  }
}

function removeProtectionWhitelist(guildId, userId, type = 'whitelist') {
  return db.prepare('DELETE FROM protection_whitelist WHERE guild_id = ? AND user_id = ? AND type = ?').run(guildId, userId, type);
}

function isUserWhitelisted(guildId, userId, type = 'whitelist') {
  try {
    const row = db.prepare("SELECT id FROM protection_whitelist WHERE guild_id = ? AND user_id = ? AND (type = ? OR type = 'antimod')").get(guildId, userId, type);
    return !!row;
  } catch(e) {
    return false;
  }
}

// ==========================================
// 📋 Security & Moderation Logs Helpers
// ==========================================
function logSecurityEvent(guildId, category, actionType, executorId = null, targetId = null, reason = '', details = '') {
  try {
    const stmt = db.prepare(`
      INSERT INTO security_logs (guild_id, category, action_type, executor_id, target_id, reason, details)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    return stmt.run(guildId, category, actionType, executorId, targetId, reason, details);
  } catch (err) {
    console.error('Error logging security event:', err);
    return null;
  }
}

function getSecurityLogs(guildId, category = null, limit = 50) {
  if (category) {
    return db.prepare('SELECT * FROM security_logs WHERE guild_id = ? AND category = ? ORDER BY created_at DESC LIMIT ?').all(guildId, category, limit);
  }
  return db.prepare('SELECT * FROM security_logs WHERE guild_id = ? ORDER BY created_at DESC LIMIT ?').all(guildId, limit);
}

// ==========================================
// ⚠️ Warn Punishments Helpers
// ==========================================
function getWarnPunishments(guildId) {
  return db.prepare('SELECT * FROM warn_punishments WHERE guild_id = ? ORDER BY warn_count ASC').all(guildId);
}

function addWarnPunishment(guildId, warnCount, actionType) {
  const stmt = db.prepare('INSERT INTO warn_punishments (guild_id, warn_count, action_type) VALUES (?, ?, ?)');
  return stmt.run(guildId, warnCount, actionType);
}

function deleteWarnPunishment(id, guildId) {
  return db.prepare('DELETE FROM warn_punishments WHERE id = ? AND guild_id = ?').run(id, guildId);
}

// ==========================================
// Stats
// ==========================================
function getSystemStats() {
  const users = db.prepare('SELECT COUNT(DISTINCT user_id) as count FROM users').get();
  const guilds = db.prepare('SELECT COUNT(*) as count FROM guild_settings').get();
  const tickets = db.prepare("SELECT COUNT(*) as count FROM tickets WHERE status = 'open'").get();
  return {
    totalUsers: users?.count || 0,
    totalGuilds: guilds?.count || 0,
    openTickets: tickets?.count || 0
  };
}

// ==========================================
// Export
// ==========================================
// ── ⏰ تذكيرات + 📊 عدّاد أوامر ──
function createReminder(userId, guildId, channelId, message, remindAt) {
  const info = db.prepare('INSERT INTO reminders (user_id, guild_id, channel_id, message, remind_at) VALUES (?, ?, ?, ?, ?)')
    .run(String(userId), String(guildId), String(channelId), String(message), Number(remindAt));
  try {
    const row = db.prepare('SELECT * FROM reminders WHERE id = ?').get(info.lastInsertRowid);
    if (row) syncRow('reminders', ['id'], row);
  } catch (e) {}
  return info.lastInsertRowid;
}

function getUserReminders(userId) {
  try {
    return db.prepare('SELECT * FROM reminders WHERE user_id = ? AND remind_at > ? ORDER BY remind_at ASC LIMIT 25')
      .all(String(userId), Math.floor(Date.now() / 1000));
  } catch (e) { return []; }
}

function deleteReminder(id, userId) {
  try {
    const row = db.prepare('SELECT * FROM reminders WHERE id = ? AND user_id = ?').get(Number(id), String(userId));
    if (!row) return false;
    db.prepare('DELETE FROM reminders WHERE id = ?').run(Number(id));
    try { syncRowDelete('reminders', ['id'], row.id); } catch (e) {}
    return true;
  } catch (e) { return false; }
}

function getDueReminders(nowSec) {
  try {
    return db.prepare('SELECT * FROM reminders WHERE remind_at <= ? ORDER BY remind_at ASC LIMIT 50').all(Number(nowSec));
  } catch (e) { return []; }
}

function deleteReminderById(id) {
  try {
    const row = db.prepare('SELECT * FROM reminders WHERE id = ?').get(Number(id));
    db.prepare('DELETE FROM reminders WHERE id = ?').run(Number(id));
    if (row) { try { syncRowDelete('reminders', ['id'], row.id); } catch (e) {} }
  } catch (e) {}
}

function trackCommandUse(commandName) {
  try {
    const name = String(commandName || '').trim().slice(0, 64);
    if (!name) return;
    db.prepare(`
      INSERT INTO command_stats (command, uses, last_at) VALUES (?, 1, ?)
      ON CONFLICT(command) DO UPDATE SET uses = uses + 1, last_at = excluded.last_at
    `).run(name, Math.floor(Date.now() / 1000));
    const row = db.prepare('SELECT * FROM command_stats WHERE command = ?').get(name);
    if (row) syncRow('command_stats', ['command'], row);
  } catch (e) {}
}

function getTopCommandStats(limit = 10) {
  try {
    return db.prepare('SELECT command, uses, last_at FROM command_stats ORDER BY uses DESC LIMIT ?')
      .all(Math.max(1, Math.min(50, Number(limit) || 10))) || [];
  } catch (e) { return []; }
}

// ==========================================
// Scheduled Announcements
// ==========================================
function createScheduledAnnouncement(guildId, data = {}) {
  try {
    const repeat = ['none', 'daily', 'weekly', 'monthly'].includes(String(data.repeat_interval || 'none').toLowerCase())
      ? String(data.repeat_interval || 'none').toLowerCase() : 'none';
    const content = data.content ? String(data.content).slice(0, 2000) : null;
    const embedJson = data.embed_json
      ? (typeof data.embed_json === 'string' ? data.embed_json : JSON.stringify(data.embed_json)).slice(0, 12000)
      : null;
    const r = db.prepare(`
      INSERT INTO scheduled_announcements (guild_id, channel_id, content, embed_json, send_at, repeat_interval, status, created_by)
      VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
    `).run(String(guildId), String(data.channel_id), content, embedJson, Math.floor(Number(data.send_at)), repeat, data.created_by ? String(data.created_by) : null);
    const row = db.prepare('SELECT * FROM scheduled_announcements WHERE id = ?').get(r.lastInsertRowid);
    if (row) syncRow('scheduled_announcements', 'id', row);
    return row;
  } catch (e) { return null; }
}

function listScheduledAnnouncements(guildId, limit = 50) {
  try {
    return db.prepare('SELECT * FROM scheduled_announcements WHERE guild_id = ? ORDER BY send_at ASC LIMIT ?')
      .all(String(guildId), Math.max(1, Math.min(100, Number(limit) || 50))) || [];
  } catch (e) { return []; }
}

function getDueScheduledAnnouncements(nowSec, limit = 20) {
  try {
    return db.prepare("SELECT * FROM scheduled_announcements WHERE status = 'pending' AND send_at <= ? ORDER BY send_at ASC LIMIT ?")
      .all(Math.floor(Number(nowSec) || 0), Math.max(1, Math.min(100, Number(limit) || 20))) || [];
  } catch (e) { return []; }
}

function updateScheduledAnnouncement(id, patch = {}) {
  try {
    const allowed = ['status', 'attempts', 'last_error', 'sent_at', 'send_at'];
    const keys = Object.keys(patch).filter(k => allowed.includes(k));
    if (!keys.length) return false;
    const sets = keys.map(k => `${k} = ?`).join(', ');
    const vals = keys.map(k => patch[k] === undefined ? null : patch[k]);
    db.prepare(`UPDATE scheduled_announcements SET ${sets} WHERE id = ?`).run(...vals, Number(id));
    const row = db.prepare('SELECT * FROM scheduled_announcements WHERE id = ?').get(Number(id));
    if (row) syncRow('scheduled_announcements', 'id', row);
    return true;
  } catch (e) { return false; }
}

function deleteScheduledAnnouncement(guildId, id) {
  try {
    const row = db.prepare('SELECT * FROM scheduled_announcements WHERE id = ? AND guild_id = ?').get(Number(id), String(guildId));
    if (!row) return { changes: 0 };
    const r = db.prepare('DELETE FROM scheduled_announcements WHERE id = ? AND guild_id = ?').run(Number(id), String(guildId));
    try { syncRowDelete('scheduled_announcements', 'id', Number(id)); } catch (e) {}
    return { changes: Number(r.changes) || 0 };
  } catch (e) { return { changes: 0 }; }
}

// ==========================================
// Guild Analytics
// ==========================================
function upsertGuildAnalytics(guildId, day, data = {}) {
  try {
    const d = String(day || new Date().toISOString().slice(0, 10));
    db.prepare(`
      INSERT INTO guild_analytics (guild_id, day, member_count, online_count)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(guild_id, day) DO UPDATE SET
        member_count = excluded.member_count,
        online_count = excluded.online_count
    `).run(String(guildId), d, Math.max(0, Number(data.member_count) || 0), Math.max(0, Number(data.online_count) || 0));
    const row = db.prepare('SELECT * FROM guild_analytics WHERE guild_id = ? AND day = ?').get(String(guildId), d);
    if (row) { try { syncRow('guild_analytics', ['guild_id', 'day'], row); } catch (e) {} }
    return row;
  } catch (e) { return null; }
}

function getGuildAnalyticsRows(guildId, days = 30) {
  try {
    const n = Math.max(1, Math.min(90, Number(days) || 30));
    return db.prepare('SELECT * FROM guild_analytics WHERE guild_id = ? ORDER BY day DESC LIMIT ?')
      .all(String(guildId), n)
      .reverse();
  } catch (e) { return []; }
}

// ==========================================
// Vote Records
// ==========================================
function recordVote(userId, source, rewardGuildId, rewardCoins) {
  try {
    const r = db.prepare('INSERT INTO vote_records (user_id, source, reward_guild_id, reward_coins) VALUES (?, ?, ?, ?)')
      .run(String(userId), String(source || 'topgg'), rewardGuildId ? String(rewardGuildId) : null, Math.max(0, Number(rewardCoins) || 0));
    const row = db.prepare('SELECT * FROM vote_records WHERE id = ?').get(r.lastInsertRowid);
    if (row) { try { syncRow('vote_records', 'id', row); } catch (e) {} }
    return row;
  } catch (e) { return null; }
}

function getUserVotes(userId, limit = 20) {
  try {
    return db.prepare('SELECT * FROM vote_records WHERE user_id = ? ORDER BY id DESC LIMIT ?')
      .all(String(userId), Math.max(1, Math.min(100, Number(limit) || 20))) || [];
  } catch (e) { return []; }
}

function getHoneypotConfig(guildId) {
  try {
    const row = db.prepare('SELECT * FROM honeypot_config WHERE guild_id = ?').get(String(guildId));
    if (row) return row;
    return { guild_id: String(guildId), enabled: 0, channel_id: null, log_channel_id: null, action: 'softban', delete_days: 1, notice_message_id: null, notice_lang: 'en' };
  } catch (e) { return { guild_id: String(guildId), enabled: 0, channel_id: null, log_channel_id: null, action: 'softban', delete_days: 1, notice_message_id: null, notice_lang: 'en' }; }
}

function setHoneypotNoticeMessage(guildId, messageId) {
  try {
    db.prepare('UPDATE honeypot_config SET notice_message_id = ?, updated_at = strftime(\'%s\',\'now\') WHERE guild_id = ?')
      .run(messageId ? String(messageId) : null, String(guildId));
    return true;
  } catch (e) { return false; }
}

function setHoneypotConfig(guildId, config) {
  const guildIdStr = String(guildId);
  const enabled = config.enabled ? 1 : 0;
  const channelId = config.channel_id ? String(config.channel_id) : null;
  const logChannelId = config.log_channel_id ? String(config.log_channel_id) : null;
  const action = ['softban', 'ban', 'kick'].includes(config.action) ? config.action : 'softban';
  const _rawDays = Number(config.delete_days);
  const deleteDays = Number.isFinite(_rawDays) ? Math.min(7, Math.max(0, _rawDays)) : 1;
  const noticeLang = normalizeNoticeLang(config.notice_lang);
  try {
    db.prepare(`INSERT INTO honeypot_config (guild_id, enabled, channel_id, log_channel_id, action, delete_days, notice_lang, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, strftime('%s','now'))
      ON CONFLICT(guild_id) DO UPDATE SET
        enabled = excluded.enabled,
        channel_id = excluded.channel_id,
        log_channel_id = excluded.log_channel_id,
        action = excluded.action,
        delete_days = excluded.delete_days,
        notice_lang = excluded.notice_lang,
        updated_at = excluded.updated_at`).run(guildIdStr, enabled, channelId, logChannelId, action, deleteDays, noticeLang);
    return getHoneypotConfig(guildIdStr);
  } catch (e) { return null; }
}

module.exports = {
  getHoneypotConfig,
  setHoneypotConfig,
  setHoneypotNoticeMessage,
  invalidateAutoRespondersCache,
  getTopCommandStats,
  createScheduledAnnouncement,
  listScheduledAnnouncements,
  getDueScheduledAnnouncements,
  updateScheduledAnnouncement,
  deleteScheduledAnnouncement,
  upsertGuildAnalytics,
  getGuildAnalyticsRows,
  recordVote,
  getUserVotes,
  db,
  getDbHealth,
  closeDatabase,
  safeExit,
  invalidateGuildSettingsCache,
  getGuildSettings,
  setGuildSetting,
  updateGuildSetting,
  updateGuildSettings,
  getGuildFeature,
  setGuildFeature,
  getGuildFeatureJSON,
  getUserCoinTransactions,
  saveGuildBanner,
  getGuildBanner,
  deleteGuildBanner,
  getUser,
  addXp,
  addCoins,
  removeCoins,
  setCoins,
  getLastDaily,
  setLastDaily,
  setWallpaper,
  getLeaderboard,
  getLeaderboardFromTurso,
  getDailyLeaderboard,
  getWeeklyLeaderboard,
  getScheduledLeaderboardGuildIds,
  getCoinsLeaderboard,
  createReminder,
  getUserReminders,
  deleteReminder,
  getDueReminders,
  deleteReminderById,
  trackCommandUse,
  getUserPrivacy,
  setUserPrivacy,
  isHiddenFrom,
  getHiddenUserIds,
  PRIVACY_KEYS,
  getOwnedBadgeIds,
  hasBadge,
  getEquippedBadgeIds,
  setBadgeEquipped,
  isUnlimitedGold,
  UNLIMITED_GOLD_VALUE,
  getOwnedBackgroundIds,
  hasBackground,
  addWarning,
  getWarnings,
  clearWarnings,
  deleteWarningById,
  // 🎫 Tickets
  createTicket,
  closeTicket,
  deleteTicket,
  getTicket: getTicketByChannel,
  getTicketByChannel,
  getUserActiveTickets,
  getGuildTickets,
  claimTicket,
  unclaimTicket,
  transferTicket,
  saveTicketPanel,
  getTicketPanel,
  getGuildTicketPanels,
  deleteTicketPanel,
  addTicketRating,
  getStaffRatings,
  getStaffAverageRating,
  saveTranscript,
  getTranscript,
  getTranscriptById,
  getGuildTranscripts,
  archiveTicket,
  getTicketArchives,
  getTicketArchive,
  getTicketStaffReport,
  getTicketSlaCandidates,
  markTicketSlaAlerted,
  searchTicketArchives,
  updateTicketPanelCategories,
  addCannedResponse,
  removeCannedResponse,
  getCannedResponses,
  getCannedResponse,
  // 🛒 Member Market
  getMarketListings,
  getMarketListing,
  getUserMarketListings,
  createMarketListing,
  cancelMarketListing,
  buyMarketListing,
  // 🔗 Invites
  getInvites,
  addInviteRecord,
  removeInviteMember,
  addBonusInvites,
  getInvitesLeaderboard,
  getMemberInviter,
  resetInvites,
  getInviteRewards,
  addInviteReward,
  deleteInviteReward,
  // 🎁 Giveaways
  createGiveaway,
  getGiveaway,
  getActiveGiveaways,
  getGiveawayEntries,
  updateGiveawayEntries,
  addGiveawayEntry,
  removeGiveawayEntry,
  toggleGiveawayEntry,
  endGiveaway,
  addGiveawayWinner,
  getGiveawayWinners,
  getGuildGiveawayWinners,
  // 🏆 Achievements
  awardAchievement,
  getUserAchievements,
  getGuildAchievements,
  // 🎮 Game Stats
  getGameSeasonKey,
  recordGameResult,
  getUserGameStats,
  getGameLeaderboard,
  // 🎭 حالة البوت المحفوظة
  getBotPresence,
  saveBotPresence,
  // Temp Voice
  createTempVoice,
  isTempVoice,
  getTempVoice,
  getTempVoiceByOwner,
  getAllTempVoices,
  deleteTempVoice,
  setReactionRole,
  getReactionRole,
  getGuildReactionRoles,
  deleteReactionRole,
  addAutoResponder,
  getAutoResponders,
  deleteAutoResponder,
  incrementAutoResponderUse,
  addLevelReward,
  getLevelRewards,
  removeLevelReward,
  addStar,
  getStars,
  createApplication,
  updateApplication,
  getApplications,
  getApplication,
  deleteApplication,
  createSubmission,
  getSubmission,
  getPendingSubmissions,
  updateSubmissionStatus,
  getUserApplicationPoints,
  setUserApplicationPoints,
  addApplicationPoint,
  resetApplicationPoints,
  // 👮 Staff Activity Exports
  getStaffMember,
  recordStaffAction,
  addStaffMessages,
  addStaffVoiceTime,
  getStaffLeaderboard,
  getStaffActionLogs,
  getStaffGoals,
  addStaffGoal,
  deleteStaffGoal,
  resetStaffStats,
  startStaffShift,
  endStaffShift,
  getActiveStaffShift,
  getAllActiveShifts,
  touchStaffShiftAction,
  getStaffHoursLeaderboard,
  getStaffPointsLeaderboard,
  setStaffPoints,
  addStaffPoints,
  // 🛡️ Protection Whitelist & Logs Exports
  getProtectionWhitelist,
  addProtectionWhitelist,
  removeProtectionWhitelist,
  isUserWhitelisted,
  logSecurityEvent,
  getSecurityLogs,
  getWarnPunishments,
  addWarnPunishment,
  deleteWarnPunishment,
  // 🎁 Giveaway Exports
  createGiveaway,
  getGiveaway,
  getActiveGiveaways,
  getGiveawayEntries,
  updateGiveawayEntries,
  addGiveawayEntry,
  removeGiveawayEntry,
  toggleGiveawayEntry,
  endGiveaway,
  getGuildGiveaways: (guildId) => db.prepare('SELECT * FROM giveaways WHERE guild_id = ? ORDER BY end_time DESC LIMIT 50').all(guildId),
  addGiveawayWinner,
  getGiveawayWinners,
  getGuildGiveawayWinners,
  awardAchievement,
  getUserAchievements,
  getGuildAchievements,
  getGameSeasonKey,
  recordGameResult,
  getUserGameStats,
  getGameLeaderboard,
  // 💡 Suggestions Exports
  createSuggestion: (data) => {
    const res = db.prepare(`
      INSERT INTO suggestions (guild_id, channel_id, message_id, user_id, title, content, category, status, upvotes, downvotes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, '[]', '[]')
    `).run(
      data.guild_id, data.channel_id || null, data.message_id || null,
      data.user_id, data.title || null, data.content,
      data.category || 'عام', data.status || 'pending'
    );
    const _sRow = db.prepare('SELECT * FROM suggestions WHERE id = ?').get(res.lastInsertRowid);
    // 🔒 الاقتراح يُزامَن تلسو — الريستارت ما يمسح اقتراحات الأعضاء
    try { syncRow('suggestions', 'id', _sRow); } catch (e) {}
    return _sRow;
  },
  getGuildSuggestions: (guildId, status = null) => {
    if (status) {
      return db.prepare('SELECT * FROM suggestions WHERE guild_id = ? AND status = ? ORDER BY id DESC').all(guildId, status);
    }
    return db.prepare('SELECT * FROM suggestions WHERE guild_id = ? ORDER BY id DESC').all(guildId);
  },
  getSuggestion: (idOrMsgId) => {
    if (!isNaN(idOrMsgId)) {
      return db.prepare('SELECT * FROM suggestions WHERE id = ? OR message_id = ?').get(Number(idOrMsgId), String(idOrMsgId));
    }
    return db.prepare('SELECT * FROM suggestions WHERE message_id = ?').get(String(idOrMsgId));
  },
  updateSuggestionStatus: (id, status, statusReason = null, reviewerId = null, guildId = null) => {
    // 🔒 عزل سيرفر: بتمرير guildId يُمنع تعديل اقتراحات سيرفر آخر بمعرّفه فقط (سد IDOR)
    if (guildId) {
      db.prepare(`
        UPDATE suggestions
        SET status = ?, status_reason = ?, reviewed_by = ?, reviewed_at = strftime('%s','now')
        WHERE (id = ? OR message_id = ?) AND guild_id = ?
      `).run(status, statusReason, reviewerId, id, id, guildId);
      const _r1 = db.prepare('SELECT * FROM suggestions WHERE guild_id = ? AND (id = ? OR message_id = ?)').get(guildId, id, id) || null;
      try { if (_r1) syncRow('suggestions', 'id', _r1); } catch (e) {}
      return _r1;
    }
    db.prepare(`
      UPDATE suggestions
      SET status = ?, status_reason = ?, reviewed_by = ?, reviewed_at = strftime('%s','now')
      WHERE id = ? OR message_id = ?
    `).run(status, statusReason, reviewerId, id, id);
    const _r2 = db.prepare('SELECT * FROM suggestions WHERE id = ? OR message_id = ?').get(id, id);
    try { if (_r2) syncRow('suggestions', 'id', _r2); } catch (e) {}
    return _r2;
  },
  voteSuggestion: (id, userId, voteType = 'up') => {
    const row = db.prepare('SELECT * FROM suggestions WHERE id = ? OR message_id = ?').get(id, id);
    if (!row) return null;
    let upvotes = [];
    let downvotes = [];
    try { upvotes = JSON.parse(row.upvotes || '[]'); } catch(e) {}
    try { downvotes = JSON.parse(row.downvotes || '[]'); } catch(e) {}

    const wasUp = upvotes.includes(userId);
    const wasDown = downvotes.includes(userId);

    upvotes = upvotes.filter(u => u !== userId);
    downvotes = downvotes.filter(u => u !== userId);

    let action = 'voted';
    if (voteType === 'up') {
      if (wasUp) {
        action = 'removed';
      } else {
        upvotes.push(userId);
      }
    } else if (voteType === 'down') {
      if (wasDown) {
        action = 'removed';
      } else {
        downvotes.push(userId);
      }
    }

    db.prepare('UPDATE suggestions SET upvotes = ?, downvotes = ? WHERE id = ?').run(
      JSON.stringify(upvotes), JSON.stringify(downvotes), row.id
    );
    // 🔒 تصويت يُزامَن تلسو (العدّاد ما يصفّر مع الريستارت)
    try { syncRow('suggestions', 'id', db.prepare('SELECT * FROM suggestions WHERE id = ?').get(row.id)); } catch (e) {}
    return {
      upvotesCount: upvotes.length,
      downvotesCount: downvotes.length,
      action,
      voteType
    };
  },
  deleteSuggestion: (id) => db.prepare('DELETE FROM suggestions WHERE id = ? OR message_id = ?').run(id, id),
  // 🔒 Jail System Exports
  jailUser: (guildId, userId, moderatorId, reason, oldRoles = [], jailUntil = null) => {
    try {
      db.prepare(`
        INSERT OR REPLACE INTO jail_users (guild_id, user_id, moderator_id, reason, old_roles, jailed_at, jail_until)
        VALUES (?, ?, ?, ?, ?, strftime('%s','now'), ?)
      `).run(guildId, userId, moderatorId, reason, JSON.stringify(oldRoles), jailUntil);
      // 🔒 القرص مؤقت: صف السجن ينكتب ب Turso حتى ما يضيع عند الريستارت ويصير السجن دائماً بالغلط
      try {
        syncRow('jail_users', ['guild_id', 'user_id'], db.prepare('SELECT * FROM jail_users WHERE guild_id = ? AND user_id = ?').get(guildId, userId));
      } catch (e) {}
      return true;
    } catch(e) {
      console.error('Error jailing user:', e);
      return false;
    }
  },
  unjailUser: (guildId, userId) => {
    try {
      const _jr = db.prepare('SELECT * FROM jail_users WHERE guild_id = ? AND user_id = ?').get(guildId, userId);
      db.prepare('DELETE FROM jail_users WHERE guild_id = ? AND user_id = ?').run(guildId, userId);
      // 🔒 الحذف يزامن تلسو — ما يرجع الصف مع الريستارت
      try { if (_jr) syncRowDelete('jail_users', ['guild_id', 'user_id'], [String(guildId), String(userId)]); } catch (e) {}
      return _jr;
    } catch (err) {
      return null;
    }
  },
  getJailUser: (guildId, userId) => {
    return db.prepare('SELECT * FROM jail_users WHERE guild_id = ? AND user_id = ?').get(guildId, userId);
  },
  getGuildJailedUsers: (guildId) => {
    return db.prepare('SELECT * FROM jail_users WHERE guild_id = ?').all(guildId);
  },
  getExpiredJails: () => {
    const now = Math.floor(Date.now() / 1000);
    return db.prepare('SELECT * FROM jail_users WHERE jail_until IS NOT NULL AND jail_until <= ?').all(now);
  },
  // 🔇 Temp Mutes System Exports
  addTempMute: (guildId, userId, moderatorId, reason, unmuteAt) => {
    try {
      const _res = db.prepare(`
        INSERT INTO temp_mutes (guild_id, user_id, moderator_id, reason, unmute_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(guildId, userId, moderatorId, reason, unmuteAt);
      // 🔒 مزامنة صف الكتم — ما يضيع مع القرص المؤقت ويلتهث الكتم يصير دائماً
      try {
        const _mRow = db.prepare('SELECT * FROM temp_mutes WHERE id = ?').get(_res.lastInsertRowid);
        if (_mRow) syncRow('temp_mutes', 'id', _mRow);
      } catch (e) {}
      return _res;
    } catch(e) { return null; }
  },
  removeTempMute: (guildId, userId) => {
    let _old = [];
    try { _old = db.prepare('SELECT id FROM temp_mutes WHERE guild_id = ? AND user_id = ?').all(guildId, userId); } catch (e) {}
    const _res = db.prepare('DELETE FROM temp_mutes WHERE guild_id = ? AND user_id = ?').run(guildId, userId);
    // 🔒 وحذف الكتم يزامن تلسو (صفوف هذا العضو تنمسح بلا رجوع)
    try { for (const r of _old) syncRowDelete('temp_mutes', 'id', r.id); } catch (e) {}
    return _res;
  },
  getTempMute: (guildId, userId) => {
    return db.prepare('SELECT * FROM temp_mutes WHERE guild_id = ? AND user_id = ? ORDER BY unmute_at DESC').get(guildId, userId);
  },
  getExpiredTempMutes: () => {
    const now = Math.floor(Date.now() / 1000);
    return db.prepare('SELECT * FROM temp_mutes WHERE unmute_at <= ?').all(now);
  },
  // 🔨 Temp Bans System Exports
  addTempBan: (guildId, userId, moderatorId, reason, unbanAt) => {
    try {
      const _res = db.prepare(`
        INSERT INTO temp_bans (guild_id, user_id, moderator_id, reason, unban_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(guildId, userId, moderatorId, reason, unbanAt);
      // 🔒 مزامنة البان المؤقت — فقدانه عند الريستارت يعني بان دائم ما ينفك
      try {
        const _bRow = db.prepare('SELECT * FROM temp_bans WHERE id = ?').get(_res.lastInsertRowid);
        if (_bRow) syncRow('temp_bans', 'id', _bRow);
      } catch (e) {}
      return _res;
    } catch(e) { return null; }
  },
  removeTempBan: (guildId, userId) => {
    let _old = [];
    try { _old = db.prepare('SELECT id FROM temp_bans WHERE guild_id = ? AND user_id = ?').all(guildId, userId); } catch (e) {}
    const _res = db.prepare('DELETE FROM temp_bans WHERE guild_id = ? AND user_id = ?').run(guildId, userId);
    try { for (const r of _old) syncRowDelete('temp_bans', 'id', r.id); } catch (e) {}
    return _res;
  },
  getExpiredTempBans: () => {
    const now = Math.floor(Date.now() / 1000);
    return db.prepare('SELECT * FROM temp_bans WHERE unban_at <= ?').all(now);
  },
  // 🎭 Temp Roles System Exports (مثبت بس — السكان نفس لاصول العقوبات ب services)
  addTempRoleJob: (guildId, userId, roleId, expiresAt, addedBy = null) => {
    try {
      db.prepare(`
        INSERT OR REPLACE INTO temp_roles (guild_id, user_id, role_id, expires_at, added_by)
        VALUES (?, ?, ?, ?, ?)
      `).run(guildId, userId, roleId, expiresAt, addedBy);
      try { syncRow('temp_roles', ['guild_id', 'user_id', 'role_id'], db.prepare('SELECT * FROM temp_roles WHERE guild_id = ? AND user_id = ? AND role_id = ?').get(guildId, userId, roleId)); } catch (e) {}
      return true;
    } catch (e) { return false; }
  },
  removeTempRoleJob: (guildId, userId, roleId) => {
    try {
      db.prepare('DELETE FROM temp_roles WHERE guild_id = ? AND user_id = ? AND role_id = ?').run(guildId, userId, roleId);
      try { syncRowDelete('temp_roles', ['guild_id', 'user_id', 'role_id'], [String(guildId), String(userId), String(roleId)]); } catch (e) {}
      return true;
    } catch (e) { return false; }
  },
  getExpiredTempRoles: () => {
    const now = Math.floor(Date.now() / 1000);
    return db.prepare('SELECT * FROM temp_roles WHERE expires_at <= ?').all(now);
  },
  // Compatibility aliases
  getTopXp: getLeaderboard,
  getTopCredits: getCoinsLeaderboard,
  addCredits: addCoins,
  getUser,
  getCoins,
  getBank,
  depositBank,
  withdrawBank,
  setLastWork,
  addCoins,
  claimGameReward,
  removeCoins,
  setCoins,
  transferCoins,
  getLastDaily,
  setLastDaily,
  getCoinsLeaderboard,
  getLeaderboard,
  getDailyLeaderboard,
  getWeeklyLeaderboard,
  getUserRank: (userId, guildId) => {
    const user = getUser(userId, guildId);
    const level = user.level || 1;
    const xp = user.xp || 0;
    // الترتيب حسب اللفل ثم الخبرة داخل السيرفر (الخبرة المخزنة هي المتبقي داخل اللفل الحالي)
    const row = db.prepare(`
      SELECT COUNT(*) + 1 AS rank FROM users
      WHERE guild_id = ? AND (level > ? OR (level = ? AND xp > ?))
    `).get(guildId, level, level, xp);
    return { xp, level, rank: row?.rank || 1 };
  },
  getWallpaper,
  setWallpaper,
  setDaily: (userId, guildId, now, amount) => {
    addCoins(userId, guildId, amount);
    setLastDaily(userId, guildId, now);
    const u = getUser(userId, guildId);
    return u.coins || 0;
  },
  getStaffRanks,
  setStaffRank,
  removeStaffRank,
  checkStaffPromotion,
  addStaffPoints,
  addStaffTask,
  getStaffTasks,
  completeStaffTask,
  cancelStaffTask,
  trackGuildInfo,
  getTrackedGuildInfo,
  trackUserProfile,
  getUserProfile,
  getTrackedUserProfiles,

  // ⚖️ Unban Appeals API
  addUnbanAppeal: (guildId, userId, username, banReason, appealReason, promise, appealType = 'ban', caseNo = null) => {
    try {
      return db.prepare(`
        INSERT INTO unban_appeals (guild_id, user_id, username, ban_reason, appeal_reason, promise, appeal_type, case_no)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(guildId, userId, username, banReason, appealReason, promise, appealType, caseNo);
    } catch(e) { return null; }
  },
  getGuildAppeals: (guildId, status = 'pending') => {
    try {
      if (status === 'all') return db.prepare('SELECT * FROM unban_appeals WHERE guild_id = ? ORDER BY created_at DESC').all(guildId);
      return db.prepare('SELECT * FROM unban_appeals WHERE guild_id = ? AND status = ? ORDER BY created_at DESC').all(guildId, status);
    } catch(e) { return []; }
  },
  getUserAppeal: (guildId, userId) => {
    try {
      return db.prepare('SELECT * FROM unban_appeals WHERE guild_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 1').get(guildId, userId);
    } catch(e) { return null; }
  },
  updateAppealStatus: (appealId, status, reviewedBy, note = '') => {
    try {
      const now = Math.floor(Date.now() / 1000);
      return db.prepare('UPDATE unban_appeals SET status = ?, reviewed_by = ?, review_note = ?, updated_at = ? WHERE id = ?')
        .run(status, reviewedBy, note, now, appealId);
    } catch(e) { return null; }
  },

  // 👑 Custom Roles API
  addCustomRole: (guildId, userId, roleId, roleName, roleColor, roleIcon, expiresAt) => {
    try {
      return db.prepare(`
        INSERT INTO custom_roles (guild_id, user_id, role_id, role_name, role_color, role_icon, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(guildId, userId, roleId, roleName, roleColor, roleIcon, expiresAt);
    } catch(e) { return null; }
  },
  getUserCustomRole: (guildId, userId) => {
    try {
      return db.prepare('SELECT * FROM custom_roles WHERE guild_id = ? AND user_id = ?').get(guildId, userId);
    } catch(e) { return null; }
  },
  getExpiredCustomRoles: () => {
    try {
      const now = Math.floor(Date.now() / 1000);
      return db.prepare('SELECT * FROM custom_roles WHERE expires_at IS NOT NULL AND expires_at <= ?').all(now);
    } catch(e) { return []; }
  },
  deleteCustomRole: (guildId, roleId) => {
    try {
      return db.prepare('DELETE FROM custom_roles WHERE guild_id = ? AND role_id = ?').run(guildId, roleId);
    } catch(e) { return null; }
  },

  // 🎙️ Rented Channels API
  addRentedChannel: (guildId, userId, channelId, channelType, channelName, expiresAt) => {
    try {
      return db.prepare(`
        INSERT INTO rented_channels (guild_id, user_id, channel_id, channel_type, channel_name, expires_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(guildId, userId, channelId, channelType, channelName, expiresAt);
    } catch(e) { return null; }
  },
  getUserRentedChannel: (guildId, userId) => {
    try {
      return db.prepare('SELECT * FROM rented_channels WHERE guild_id = ? AND user_id = ?').get(guildId, userId);
    } catch(e) { return null; }
  },
  getExpiredRentedChannels: () => {
    try {
      const now = Math.floor(Date.now() / 1000);
      return db.prepare('SELECT * FROM rented_channels WHERE expires_at IS NOT NULL AND expires_at <= ?').all(now);
    } catch(e) { return []; }
  },
  deleteRentedChannel: (guildId, channelId) => {
    try {
      return db.prepare('DELETE FROM rented_channels WHERE guild_id = ? AND channel_id = ?').run(guildId, channelId);
    } catch(e) { return null; }
  },

  // 🎨 User Cosmetics API
  equipCosmetic: (userId, itemType, itemId, itemName) => {
    try {
      db.prepare('UPDATE user_cosmetics SET is_equipped = 0 WHERE user_id = ? AND item_type = ?').run(userId, itemType);
      return db.prepare(`
        INSERT INTO user_cosmetics (user_id, item_type, item_id, item_name, is_equipped)
        VALUES (?, ?, ?, ?, 1)
        ON CONFLICT(user_id, item_type, item_id) DO UPDATE SET is_equipped = 1
      `).run(userId, itemType, itemId, itemName);
    } catch(e) { return null; }
  },
  getUserEquippedCosmetics: (userId) => {
    try {
      return db.prepare('SELECT * FROM user_cosmetics WHERE user_id = ? AND is_equipped = 1').all(userId);
    } catch(e) { return []; }
  },

  // 📜 Ticket Transcripts
  saveTranscript,
  getTranscript,
  addTicketRating,
  getStaffRatings,
  getStaffAverageRating,

  getDb: () => db,
  tursoSync,
  getTursoUser: async (userId) => {
    if (!tursoSync.enabled || !tursoSync.client) return null;
    try {
      const res = await tursoSync.client.execute({
        sql: 'SELECT SUM(coins) as total_coins, MAX(level) as max_level, MAX(xp) as max_xp, MAX(reputation) as max_rep, MAX(streak) as max_streak, MAX(last_daily) as last_daily, MAX(wallpaper) as wallpaper FROM users WHERE user_id = ?',
        args: [String(userId)]
      });
      if (res.rows && res.rows.length > 0 && res.rows[0].total_coins !== null) {
        return {
          coins: Number(res.rows[0].total_coins || 0),
          level: Number(res.rows[0].max_level || 1),
          xp: Number(res.rows[0].max_xp || 0),
          reputation: Number(res.rows[0].max_rep || 0),
          streak: Number(res.rows[0].max_streak || 0),
          last_daily: Number(res.rows[0].last_daily || 0),
          wallpaper: res.rows[0].wallpaper ? String(res.rows[0].wallpaper) : null
        };
      }
    } catch(e) {
      console.error('[TURSO] Error fetching user in getTursoUser:', e.message);
    }
    return null;
  },

  // ──────────────────────────────────────────────────────────
  // 📨 Message Log Cache (لحفظ بيانات الرسائل قبل حذفها)
  // ──────────────────────────────────────────────────────────
  saveMessageToLogCache: (data) => {
    try {
      if (!data || !data.messageId) return;
      db.prepare(`
        INSERT INTO message_log_cache (message_id, guild_id, channel_id, author_id, author_tag, author_avatar_url, content, attachments_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(message_id) DO UPDATE SET
          content = excluded.content,
          author_tag = excluded.author_tag,
          author_avatar_url = excluded.author_avatar_url,
          attachments_json = excluded.attachments_json
      `).run(
        String(data.messageId),
        String(data.guildId || ''),
        String(data.channelId || ''),
        String(data.authorId || ''),
        String(data.authorTag || ''),
        String(data.authorAvatarUrl || ''),
        String(data.content || ''),
        JSON.stringify(data.attachments || []),
        Math.floor(Date.now() / 1000)
      );
    } catch(e) {}
  },

  getMessageFromLogCache: (messageId) => {
    try {
      const row = db.prepare('SELECT * FROM message_log_cache WHERE message_id = ?').get(String(messageId));
      if (!row) return null;
      return {
        ...row,
        attachments: (() => { try { return JSON.parse(row.attachments_json || '[]'); } catch { return []; } })()
      };
    } catch(e) { return null; }
  },

  deleteMessageFromLogCache: (messageId) => {
    try {
      db.prepare('DELETE FROM message_log_cache WHERE message_id = ?').run(String(messageId));
    } catch(e) {}
  },

  pruneOldMessageCache: () => {
    try {
      const cutoff = Math.floor(Date.now() / 1000) - (7 * 24 * 60 * 60); // 7 أيام
      db.prepare('DELETE FROM message_log_cache WHERE created_at < ?').run(cutoff);
    } catch(e) {}
  },

  // ---- Anti-Nuke persistent tracking ----
  saveNukeAction: (guildId, userId, actionType) => {
    try {
      db.prepare('INSERT INTO nuke_action_tracking (guild_id, user_id, action_type, timestamp) VALUES (?, ?, ?, ?)')
        .run(String(guildId), String(userId), String(actionType), Date.now());
    } catch(e) {}
  },

  getNukeActions: (guildId, userId, actionType, sinceMs) => {
    try {
      return db.prepare(
        'SELECT timestamp FROM nuke_action_tracking WHERE guild_id = ? AND user_id = ? AND action_type = ? AND timestamp > ?'
      ).all(String(guildId), String(userId), String(actionType), sinceMs).map(r => r.timestamp);
    } catch(e) { return []; }
  },

  pruneNukeActions: () => {
    try {
      const cutoff = Date.now() - 2 * 60 * 1000; // احتفظ بآخر دقيقتين فقط
      db.prepare('DELETE FROM nuke_action_tracking WHERE timestamp < ?').run(cutoff);
    } catch(e) {}
  },

  db
};
