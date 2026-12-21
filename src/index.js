const E = require('./utils/emojis');
/**
 * Nebula Bot + Dashboard entrypoint.
 *
 * Both the Discord bot (commands/events) and the web dashboard
 * run on Render as a single Node.js web service.
 *
 * - Web service: hosts the dashboard at /dashboard/*
 * - Discord client: handles all bot commands and events
 * - Turso: persists user data across Render restarts
 */

console.log('[INIT] Starting Nebula Dashboard process...');
console.log('[INIT] Node Version:', process.version);
console.log('[INIT] Environment PORT:', process.env.PORT);

require('dotenv').config();

// Optional outbound IP logging (disabled by default to avoid third-party calls on every boot).
if (process.env.LOG_OUTBOUND_IP === '1') {
    fetch('https://api.ipify.org').then(r => r.text()).then(ip => console.log('[IP] Outbound IP:', ip)).catch(e => console.log('[IP] failed', e.message));
}

const express = require('express');
const helmet = require('helmet');
const { Client, GatewayIntentBits, Partials } = require('discord.js');
const dashboardServer = require('./dashboard/server');
const logger = require('./utils/logger');
const metrics = require('./utils/metrics');
const health = require('./utils/health');
const publicUrls = require('./utils/publicUrls');
const { reportError } = require('./utils/errorReporter');
const securityAlerts = require('./services/securityAlerts');

const app = express();
app.disable('x-powered-by');

// Render terminates HTTPS at its proxy and forwards the request to this process.
// Trust the first proxy so express-session can correctly set secure cookies.
app.set('trust proxy', 1);

// 🛡️ Security headers — CSP حقيقية (متوافقة مع الصفحات المبنية بسكربتات/أنماط داخلية وonclick inline)
// المصادر الخارجية مقفولة على ما تستعمله الصفحات فعلاً: cdn.tailwindcss (سكربت)، cdnjs + Google Fonts (أنماط/خطوط)، img https:+data:
// CSP_STRICT=1 يفعّل الوضع الصارم (بدون unsafe-inline) للصفحات التي لا تعتمد سكربتات/معالجات داخلية.
const _cspStrict = process.env.CSP_STRICT === '1';
const _cspDirectives = {
    defaultSrc: ["'self'"],
    scriptSrc: _cspStrict ? ["'self'"] : ["'self'", "'unsafe-inline'", "https://cdn.tailwindcss.com"],
    scriptSrcAttr: _cspStrict ? ["'none'"] : ["'unsafe-inline'"], // معالجات onclick الداخلية بالصفحات
    styleSrc: _cspStrict ? ["'self'", "https://fonts.googleapis.com"] : ["'self'", "'unsafe-inline'", "https://cdnjs.cloudflare.com", "https://fonts.googleapis.com"],
    fontSrc: ["'self'", "data:", "https://cdnjs.cloudflare.com", "https://fonts.gstatic.com"],
    imgSrc: ["'self'", "https:", "data:", "blob:"],
    mediaSrc: ["'self'", "https:"],
    connectSrc: ["'self'"],
    objectSrc: ["'none'"],
    frameSrc: ["'none'"],
    workerSrc: ["'self'", "blob:"],
    manifestSrc: ["'self'"],
    baseUri: ["'self'"],
    formAction: ["'self'"],
    frameAncestors: ["'self'"],
    upgradeInsecureRequests: null // التشغيل المحلي بالايف http — عند Render البروكسي يقدم https أصلاً
};
app.use(helmet({
    crossOriginEmbedderPolicy: false, // ضروري: صور أفتار/أيقونات من cdn.discordapp.com بدون CORP headers
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    contentSecurityPolicy: {
        directives: _cspDirectives,
        reportOnly: process.env.CSP_REPORT_ONLY === '1'
    }
}));
// Permissions-Policy: قفل صلاحيات المتصفح الحساسة (الكاميرا/المايك/الموقع/الدفع) على كل الصفحات
app.use((req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()');
    next();
});

const PORT = Number(process.env.PORT || 3000);

// The dashboard code reads req.cookies without requiring cookie-parser.
// Keep this tiny parser local so we don't add another dependency.
app.use((req, _res, next) => {
    const raw = req.headers.cookie || '';
    req.cookies = {};
    for (const part of raw.split(';')) {
        const idx = part.indexOf('=');
        if (idx === -1) continue;
        const key = part.slice(0, idx).trim();
        const value = part.slice(idx + 1).trim();
        if (key) {
            try {
                req.cookies[key] = decodeURIComponent(value);
            } catch {
                req.cookies[key] = value;
            }
        }
    }
    next();
});

app.use(express.urlencoded({ extended: true }));
// 🔒 (سد R10-5) سقف الجسم العام نزل 2MB — يكفي أكبر دفعة مزامنة (~1.3MB بحدودها 3000 صف) وكل مسارات الحفظ.
// المسار الوحيد المحتاج أجساماً ضخمة (رفع صور 8MB ثنائية ≈ 11MB base64) يتلقى سقفه الخاص عبر التوجيه تحت
const _heavyJsonParser = express.json({ limit: '12mb' });
const _smallJsonParser = express.json({ limit: '2mb' });
const _uploadImageRe = /^\/api\/guild\/[^/]+\/upload-image$/;
app.use(function bodyLimitRouter(req, res, next) {
    if (_uploadImageRe.test(req.path)) return _heavyJsonParser(req, res, next);
    return _smallJsonParser(req, res, next);
});

const client = new Client({
    // sharding تلقائي: Discord يحدد عدد الشاردات الموصى به عند تسجيل الدخول.
    // يمكن تجاوزه عبر SHARDS (رقم أو JSON مثل [0,1]) عند الحاجة.
    shards: (() => {
        const raw = String(process.env.SHARDS || '').trim();
        if (!raw) return 'auto';
        if (raw === 'auto') return 'auto';
        try {
            const parsed = JSON.parse(raw);
            if (parsed === 'auto' || typeof parsed === 'number' || Array.isArray(parsed)) return parsed;
        } catch (e) {}
        const num = Number(raw);
        return Number.isFinite(num) && num > 0 ? num : 'auto';
    })(),
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildModeration,
        GatewayIntentBits.GuildPresences,
        GatewayIntentBits.GuildEmojisAndStickers,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.GuildMessageReactions,
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.DirectMessages,
        GatewayIntentBits.DirectMessageReactions,
        GatewayIntentBits.DirectMessageTyping,
        GatewayIntentBits.MessageContent
    ],
    partials: [
        Partials.GuildMember,
        Partials.User,
        Partials.Channel,
        Partials.Message,
        Partials.Reaction
    ]
});
global._nebulaClient = client;

const aiAutoHealer = require('./services/aiAutoHealer');
const commandHandler = require('./handlers/commandHandler');
const eventHandler = require('./handlers/eventHandler');

// Initialize AI Auto-Healer immediately (hooks process errors before client is ready)
aiAutoHealer.init(null);

// Load commandHandler & eventHandler
(async () => {
    try {
        await commandHandler(client);
        eventHandler(client);
        console.log('[Discord] Commands & Events loaded successfully ' + E.success + E.success);
    } catch(err) {
        console.error('[Discord] Failed to load handlers:', err);
    }
})();

client.once('clientReady', async () => {
    logger.info('[Dashboard Discord] Connected as ' + client.user.tag);
    logger.info('[Dashboard Discord] Guilds: ' + client.guilds.cache.size);
    try { securityAlerts.setClient(client); } catch (_) {}
    try {
        metrics.setGauge('discord_guilds', client.guilds.cache.size);
        metrics.setGauge('shards_total', client.shard?.count || 1);
    } catch (_) {}

    // ⏱️ الخدمات الخلفية العامة (إعلانات مجدولة، تحليلات، صيانة القاعدة، مراقبة/تنبيهات)
    try { require('./services/scheduledAnnouncements').start(client); } catch (e) { logger.warn('[Announcements] start failed: ' + e.message); }
    try { require('./services/analyticsService').start(client); } catch (e) { logger.warn('[Analytics] start failed: ' + e.message); }
    try { require('./services/dbMaintenance').start(); } catch (e) { logger.warn('[DB Maintenance] start failed: ' + e.message); }
    try { require('./services/monitorAlerts').start(client); } catch (e) { logger.warn('[MonitorAlerts] start failed: ' + e.message); }

    // Attach Discord client to Auto-Healer so it can send owner DMs
    aiAutoHealer.init(client);

    // ✅ بدء مسّاح العقوبات التلقائي (auto_clear)
    try { require('./utils/autoClear').ensureAutoClear(); } catch (e) {}
    // ✅ بدء خدمة شفتات الإدارة (انتهاء الشفتات/السجن/الكتم/الرتب المؤقتة والترقيات)
    try {
      const StaffShiftService = require('./services/staffShiftService');
      if (!global._staffShiftSvc) {
        global._staffShiftSvc = new StaffShiftService(client);
        global._staffShiftSvc.start();
      }
    } catch (e) { console.error('[StaffShiftService] start failed:', e.message); }

    // Register slash commands to Discord globally (مرة واحدة فقط — الحارس يمنع النداءات المكررة من ready.js)
    if (client.registerSlashCommands && !client._slashRegistered) {
        client._slashRegistered = true;
        client.registerSlashCommands().catch(err => {
            console.error('[Dashboard Discord] Error registering slash commands:', err);
        });
    }

    // ✅ بدء خدمة القيف اواي (تراقب السحوبات المنتهية — تستعيد القيف اواي حتى بعد إعادة التشغيل)
    try {
        const GiveawayService = require('./services/giveawayService');
        if (!global._nebulaGiveawaySvc) {
            global._nebulaGiveawaySvc = new GiveawayService(client);
            global._nebulaGiveawaySvc.start();
        }
    } catch (e) { console.error('[GiveawayService] start failed:', e.message); }

    // ✅ خدمة تنبيهات SLA للتذاكر
    try {
        const TicketSlaService = require('./services/ticketSlaService');
        if (!global._nebulaTicketSlaSvc) {
            global._nebulaTicketSlaSvc = new TicketSlaService(client);
            global._nebulaTicketSlaSvc.start();
        }
    } catch (e) { console.error('[TicketSlaService] start failed:', e.message); }

    // ✅ بدء خدمة التذكيرات الشخصية
    try {
        const ReminderService = require('./services/reminderService');
        if (!global._nebulaReminderSvc) {
            global._nebulaReminderSvc = new ReminderService(client);
            global._nebulaReminderSvc.start();
        }
    } catch (e) { console.error('[ReminderService] start failed:', e.message); }

    // ✅ بدء خدمة النشر التلقائي المجدول لمتصدري المستويات (يومي/أسبوعي)
    try {
        const LevelLeaderboardService = require('./services/levelLeaderboardService');
        if (!global._nebulaLevelLeaderboardSvc) {
            global._nebulaLevelLeaderboardSvc = new LevelLeaderboardService(client);
            global._nebulaLevelLeaderboardSvc.start();
        }
    } catch (e) { console.error('[LevelLeaderboardService] start failed:', e.message); }

    // ✅ بدء خدمة قنوات الإحصائيات (تحديث دوري كل 10 دقائق بدلاً من تحديث لحظة الحفظ فقط)
    try {
        const StatChannelsService = require('./services/statChannels');
        if (!global._nebulaStatSvc) {
            global._nebulaStatSvc = new StatChannelsService(client);
            global._nebulaStatSvc.start();
        }
    } catch (e) { console.error('[StatChannels] start failed:', e.message); }

    // ✅ ربط الحارس الأمني (فحص المرفقات/المفاتيح المكشوفة في الرسائل + مراقب الصحة)
    try {
        const { SecurityGuardian } = require('./services/securityGuardian');
        if (!client.securityGuardian) {
            client.securityGuardian = new SecurityGuardian(client);
            client.securityGuardian.startHealthMonitor();
        }
    } catch (e) { console.error('[SecurityGuardian] init failed:', e.message); }

    // استعادة صورة البوت الأصلية من App Icon في Developer Portal
    try {
        const appInfo = await client.rest.get('/applications/@me');
        if (appInfo?.icon && appInfo?.id) {
            const iconUrl = `https://cdn.discordapp.com/app-icons/${appInfo.id}/${appInfo.icon}.png?size=512`;
            const imgRes = await fetch(iconUrl);
            const buf = await imgRes.arrayBuffer();
            const b64 = Buffer.from(buf).toString('base64');
            await client.user.setAvatar(`data:image/png;base64,${b64}`);
            console.log('[Dashboard Discord] Bot avatar restored to App Icon ' + E.success + E.success);
        }
    } catch(e) {
        console.error('[Dashboard Discord] Avatar restore skipped:', e.message);
    }
});

client.on('error', (error) => {
    logger.error('[Dashboard Discord] Client error:', error);
    try { reportError(error instanceof Error ? error : new Error(String(error)), 'discord:client'); } catch (_) {}
});

client.on('warn', (message) => {
    logger.warn('[Dashboard Discord] ' + message);
});

client.on('shardReady', (id) => {
    try { metrics.inc('shard_ready_total'); } catch (_) {}
    logger.info(`[Shard] ${id} ready`);
});

client.on('shardDisconnect', (event, id) => {
    try { metrics.inc('shard_disconnect_total'); } catch (_) {}
    logger.warn(`[Shard] ${id} disconnected (code=${event?.code ?? 'unknown'})`);
});

client.on('shardReconnect', (id) => {
    try { metrics.inc('shard_reconnect_total'); } catch (_) {}
    logger.info(`[Shard] ${id} reconnecting`);
});

client.on('shardError', (error, id) => {
    try { metrics.inc('shard_error_total'); } catch (_) {}
    logger.error(`[Shard] ${id} error:`, error);
    try { reportError(error instanceof Error ? error : new Error(String(error)), `discord:shard:${id}`); } catch (_) {}
});

global._nebulaBootTime = Date.now();

function _healthSnapshot() {
    let dbHealth = null;
    try {
        const database = require('./database');
        dbHealth = typeof database.getDbHealth === 'function' ? database.getDbHealth() : { ok: !!database.db };
    } catch (e) {
        dbHealth = { ok: false, error: e && e.message ? e.message : 'database unavailable' };
    }
    let tursoSync = null;
    try { tursoSync = require('./database/tursoSync'); } catch (_) {}
    return health.buildHealth({
        client,
        getDbHealth: () => dbHealth,
        tursoSync,
        startedAt: global._nebulaBootTime,
        gatewayDisabled: process.env.DISABLE_BOT_GATEWAY === '1'
    });
}

// Liveness probe (always 200 while the process is serving).
app.get('/health', (_req, res) => {
    const snapshot = _healthSnapshot();
    res.status(200).json(health.toPublicHealth(snapshot));
});

// Readiness probe (503 until Discord gateway + DB are ready).
app.get('/ready', (_req, res) => {
    const snapshot = _healthSnapshot();
    res.status(snapshot.ok ? 200 : 503).json({
        ready: snapshot.ok,
        ...health.toPublicHealth(snapshot),
        memory: snapshot.memory,
        db: {
            ok: snapshot.db.ok,
            latencyMs: snapshot.db.latencyMs,
            turso: snapshot.db.turso
        }
    });
});

// Optional Prometheus metrics endpoint (enabled only when METRICS_TOKEN is configured).
app.get('/metrics', (req, res) => {
    const expected = String(process.env.METRICS_TOKEN || '').trim();
    if (!expected) return res.status(404).end();
    const provided = String(req.headers['x-metrics-token'] || (req.headers.authorization || '').replace(/^Bearer\s+/i, '')).trim();
    if (provided !== expected) return res.status(401).end();
    const snapshot = _healthSnapshot();
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.send(metrics.renderPrometheus(health.toPrometheusLines(snapshot)));
});

// Register the complete existing dashboard routes.
dashboardServer(app, client);

// 🌉 جسر مزامنة البيانات: يدفع مستخدمي البوت إلى صف الداشبورد عبر HTTP
// (يشتغل فقط إذا DASHBOARD_SYNC_URL مضبوط — موجودة برندر على خدمة البوت)
try {
    const dashboardBridge = require('./utils/dashboardBridge');
    dashboardBridge.start(() => require('./database').db);
} catch (e) {
    console.error('[BRIDGE] Failed to start dashboard bridge:', e.message);
}

let _keepAliveTimer = null;
const server = app.listen(PORT, '0.0.0.0', () => {
    logger.info('[Dashboard] Listening on 0.0.0.0:' + PORT);
    const keepAliveUrl = publicUrls.getKeepAliveUrl();
    if (keepAliveUrl) {
        _keepAliveTimer = setInterval(() => {
            fetch(keepAliveUrl).catch(() => {});
        }, 5 * 60 * 1000);
        if (typeof _keepAliveTimer.unref === 'function') _keepAliveTimer.unref();
        logger.info('[KeepAlive] Enabled for configured public URL.');
    }
});

async function loginDashboardClient() {
    // 🏭 نسخة داشبورد فقط (DISABLE_BOT_GATEWAY=1): لا تسجيل دخول Gateway — نسخة رئيسية واحدة تشغّل البوت
    if (process.env.DISABLE_BOT_GATEWAY === '1') {
        console.log('[Dashboard] Bot gateway disabled on this instance (DISABLE_BOT_GATEWAY=1) — dashboard-only mode.');
        try { require('./services/monitorAlerts').start(client); } catch (e) {}
        return;
    }
    const token = process.env.DISCORD_TOKEN || process.env.BOT_TOKEN || process.env.DASHBOARD_BOT_TOKEN;

    if (!token) {
        console.error('[Discord] Missing BOT_TOKEN / DASHBOARD_BOT_TOKEN.');
        console.error('[Discord] Set BOT_TOKEN in your Render environment variables.');
        return;
    }


    let delay = 60000;

    while (!client.isReady()) {
        try {
            await client.login(token);
            return;
        } catch (error) {
            const status = error?.status || error?.code;
            const retryAfterMs = Number(error?.retryAfter || 0) * 1000;
            const baseWait = retryAfterMs > 0 ? retryAfterMs : (status === 429 ? 60000 : 15000);
            // تراجع أسي حقيقي (60s → ×2 حتى 15 دقيقة) حتى لا نطرق Discord باستمرار
            // ونمدّد حظر الـIP، وبدون client.destroy(): العميل المدمَّر لا يستطيع تسجيل الدخول مجدداً
            const waitMs = Math.max(baseWait, delay);

            console.error('[Dashboard Discord] Login failed (status ' + status + '):', error?.message || error);
            console.error('[Dashboard Discord] Retrying in ' + Math.ceil(waitMs / 1000) + 's.');

            await new Promise(resolve => setTimeout(resolve, waitMs));
            delay = Math.min(delay * 2, 15 * 60 * 1000);
        }
    }
}

let _shuttingDown = false;
async function shutdown(signal, exitCode = 0) {
    if (_shuttingDown) return;
    _shuttingDown = true;
    logger.info('[Dashboard] ' + signal + ' received. Shutting down...');
    if (_keepAliveTimer) {
        clearInterval(_keepAliveTimer);
        _keepAliveTimer = null;
    }
    // Stop background services
    for (const key of ['_nebulaGiveawaySvc', '_nebulaTicketSlaSvc', '_nebulaReminderSvc', '_nebulaLevelLeaderboardSvc', '_nebulaStatSvc', '_staffShiftSvc']) {
        try { if (global[key] && typeof global[key].stop === 'function') global[key].stop(); } catch (_) {}
    }
    for (const modPath of ['./services/botStats', './services/presenceRotator', './services/scheduledAnnouncements', './services/analyticsService', './services/dbMaintenance', './services/monitorAlerts']) {
        try {
            const svc = require(modPath);
            if (svc && typeof svc.stop === 'function') svc.stop();
        } catch (_) {}
    }
    try { require('./services/jobQueue').stop(); } catch (_) {}
    try { if (client.securityGuardian && typeof client.securityGuardian.stop === 'function') client.securityGuardian.stop(); } catch (_) {}
    // Flush pending Turso writes
    try {
        const tursoSync = require('./database/tursoSync');
        await Promise.race([
            tursoSync.flush(8000),
            new Promise(r => setTimeout(r, 9000))
        ]);
    } catch (_) {}
    try { client.destroy(); } catch (_) {}
    try {
        const database = require('./database');
        if (typeof database.closeDatabase === 'function') database.closeDatabase();
    } catch (_) {}
    const finish = () => process.exit(exitCode);
    try {
        if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
        server.close(finish);
    } catch (_) { finish(); }
    setTimeout(finish, 3000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// 🔒 (سد R6-3) شبكة أمان العملية: أي await بلا معالجة ما ينهار السيرفر بعد الآن
// (كان kick/kick_fault/timeout بلا catch يرمي unhandled rejection ويعمل kill للنود على Render)
process.on('unhandledRejection', (reason) => {
    logger.error('[CRASH-GUARD] unhandledRejection:', reason instanceof Error ? (reason.stack || reason.message) : reason);
    try { metrics.inc('unhandled_rejections_total'); } catch (_) {}
    try { reportError(reason instanceof Error ? reason : new Error(String(reason?.message ?? reason)), 'unhandledRejection'); } catch (_) {}
});
// خطأ استثنائي غير قابلة للاستمرار (حالة فاسدة محتملة): نسجل ثم ننزل نظيفًا بلمسة turso — Render يعيد الإقلاع
process.on('uncaughtException', (err) => {
    logger.error('[CRASH-GUARD] uncaughtException:', err instanceof Error ? (err.stack || err.message) : err);
    try { metrics.inc('uncaught_exceptions_total'); } catch (_) {}
    try { reportError(err instanceof Error ? err : new Error(String(err)), 'uncaughtException'); } catch (_) {}
    shutdown('uncaughtException', 1);
});

loginDashboardClient().catch(error => {
    logger.error('[Dashboard] Discord startup error:', error);
});
