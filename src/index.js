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

fetch('https://api.ipify.org').then(r => r.text()).then(ip => console.log('[IP] Outbound IP:', ip)).catch(e => console.log('[IP] failed', e.message));

const express = require('express');
const helmet = require('helmet');
const { Client, GatewayIntentBits, Partials } = require('discord.js');
const dashboardServer = require('./dashboard/server');

const app = express();

// Render terminates HTTPS at its proxy and forwards the request to this process.
// Trust the first proxy so express-session can correctly set secure cookies.
app.set('trust proxy', 1);

// 🛡️ Security headers — CSP حقيقية (متوافقة مع الصفحات المبنية بسكربتات/أنماط داخلية وonclick inline)
// المصادر الخارجية مقفولة على ما تستعمله الصفحات فعلاً: cdn.tailwindcss (سكربت)، cdnjs + Google Fonts (أنماط/خطوط)، img https:+data:
app.use(helmet({
    crossOriginEmbedderPolicy: false, // ضروري: صور أفتار/أيقونات من cdn.discordapp.com بدون CORP headers
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "'unsafe-inline'", "https://cdn.tailwindcss.com"],
            scriptSrcAttr: ["'unsafe-inline'"], // معالجات onclick الداخلية بالصفحات
            styleSrc: ["'self'", "'unsafe-inline'", "https://cdnjs.cloudflare.com", "https://fonts.googleapis.com"],
            fontSrc: ["'self'", "data:", "https://cdnjs.cloudflare.com", "https://fonts.gstatic.com"],
            imgSrc: ["'self'", "https:", "data:", "blob:"],
            connectSrc: ["'self'"],
            objectSrc: ["'none'"],
            baseUri: ["'self'"],
            formAction: ["'self'"],
            frameAncestors: ["'self'"],
            upgradeInsecureRequests: null // التشغيل المحلي بالايف http — عند Render البروكسي يقدم https أصلاً
        }
    }
}));

const PORT = Number(process.env.PORT || 3000);

// Render health/port endpoint.
app.get('/health', (_req, res) => {
    res.status(200).json({
        status: 'ok',
        service: 'nebula-dashboard',
        discord: client.isReady() ? 'ready' : 'connecting'
    });
});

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

client.once('ready', async () => {
    console.log('[Dashboard Discord] Connected as ' + client.user.tag);
    console.log('[Dashboard Discord] Guilds: ' + client.guilds.cache.size);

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
    console.error('[Dashboard Discord] Client error:', error);
});

// Register the complete existing dashboard routes.
global._nebulaBootTime = Date.now();
dashboardServer(app, client);

// 🌉 جسر مزامنة البيانات: يدفع مستخدمي البوت إلى صف الداشبورد عبر HTTP
// (يشتغل فقط إذا DASHBOARD_SYNC_URL مضبوط — موجودة برندر على خدمة البوت)
try {
    const dashboardBridge = require('./utils/dashboardBridge');
    dashboardBridge.start(() => require('./database').db);
} catch (e) {
    console.error('[BRIDGE] Failed to start dashboard bridge:', e.message);
}

const server = app.listen(PORT, '0.0.0.0', () => {
    console.log('[Dashboard] Listening on 0.0.0.0:' + PORT);
    const keepAliveUrl = process.env.RENDER_EXTERNAL_URL || 'https://nebula-q06l.onrender.com';
    setInterval(() => {
        fetch(keepAliveUrl).catch(() => {});
    }, 5 * 60 * 1000);
});

async function loginDashboardClient() {
    // 🏭 نسخة داشبورد فقط (DISABLE_BOT_GATEWAY=1): لا تسجيل دخول Gateway — نسخة رئيسية واحدة تشغّل البوت
    if (process.env.DISABLE_BOT_GATEWAY === '1') {
        console.log('[Dashboard] Bot gateway disabled on this instance (DISABLE_BOT_GATEWAY=1) — dashboard-only mode.');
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

async function shutdown(signal) {
    console.log('[Dashboard] ' + signal + ' received. Shutting down...');
    try {
        const tursoSync = require('./database/tursoSync');
        await Promise.race([
            tursoSync.flush(8000),
            new Promise(r => setTimeout(r, 9000))
        ]);
    } catch {}
    try { client.destroy(); } catch {}
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 10000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// 🔒 (سد R6-3) شبكة أمان العملية: أي await بلا معالجة ما ينهار السيرفر بعد الآن
// (كان kick/kick_fault/timeout بلا catch يرمي unhandled rejection ويعمل kill للنود على Render)
process.on('unhandledRejection', (reason) => {
    console.error('[CRASH-GUARD] unhandledRejection:', reason instanceof Error ? (reason.stack || reason.message) : reason);
    try { require('./utils/errorReporter').reportError(reason instanceof Error ? reason : new Error(String(reason?.message ?? reason)), 'unhandledRejection'); } catch (e) {}
});
// خطأ استثنائي غير قابلة للاستمرار (حالة فاسدة محتملة): نسجل ثم ننزل نظيفًا بلمسة turso — Render يعيد الإقلاع
process.on('uncaughtException', (err) => {
    console.error('[CRASH-GUARD] uncaughtException:', err instanceof Error ? (err.stack || err.message) : err);
    try { require('./utils/errorReporter').reportError(err, 'uncaughtException'); } catch (e) {}
    shutdown('uncaughtException');
});

loginDashboardClient().catch(error => {
    console.error('[Dashboard] Discord startup error:', error);
});
