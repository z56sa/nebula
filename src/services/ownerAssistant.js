const { tr: __tr } = require('../utils/textI18n');
const E = require('../utils/emojis');
/**
 * Owner Personal Assistant — DM-only AI assistant for the bot owner.
 *
 * Security model:
 *  - Handles ONLY Discord DM messages from the configured OWNER_ID
 *    (env OWNER_ID, else config ownerId/owner_id, else app owner).
 *  - Everyone else's DMs are ignored silently; guild messages never reach it.
 *  - Sensitive operations (restart, guild settings changes) require an
 *    explicit confirmation reply within 120 seconds.
 *  - No API keys or env values are ever included in replies.
 */
const db = require('../database');
const config = require('../../config.json');
const { askAI, clearUserConversation } = require('../utils/ai');
const { SUPPORTED, normalizeLang, nativeName } = require('../utils/lang');

// ── In-memory error log ring buffer (console capture) ─────────────────────
const LOG_BUFFER = [];
const LOG_MAX = 250;
function stripAnsi(s) {
  return String(s).replace(/\x1b\[[0-9;]*m/g, '');
}
function pushLog(level, args) {
  try {
    let text = args.map(a => {
      if (a instanceof Error) return a.stack || a.message;
      if (typeof a === 'string') return a;
      try { return JSON.stringify(a); } catch { return String(a); }
    }).join(' ');
    text = stripAnsi(text).slice(0, 600);
    LOG_BUFFER.push({ t: new Date().toISOString(), level, text });
    if (LOG_BUFFER.length > LOG_MAX) LOG_BUFFER.splice(0, LOG_BUFFER.length - LOG_MAX);
  } catch { /* never break logging */ }
}
if (!global.__nebulaLogCapture) {
  global.__nebulaLogCapture = true;
  const origError = console.error.bind(console);
  const origWarn = console.warn.bind(console);
  console.error = (...a) => { pushLog('error', a); origError(...a); };
  console.warn = (...a) => { pushLog('warn', a); origWarn(...a); };
  process.on('unhandledRejection', (err) => {
    pushLog('error', ['unhandledRejection:', err && (err.stack || err.message || String(err))]);
  });
}

// ── Owner resolution ───────────────────────────────────────────────────────
let cachedAppOwnerId = null;
async function resolveOwnerId(client) {
  const fromEnv = process.env.OWNER_ID || config.ownerId || config.owner_id || config.ownerID || null;
  if (fromEnv) return String(fromEnv);
  if (cachedAppOwnerId) return cachedAppOwnerId;
  try {
    const app = client && client.application;
    if (app && app.owner && app.owner.id) {
      cachedAppOwnerId = String(app.owner.id);
      return cachedAppOwnerId;
    }
    if (app && typeof app.fetch === 'function') {
      const fetched = await app.fetch();
      if (fetched && fetched.owner && fetched.owner.id) {
        cachedAppOwnerId = String(fetched.owner.id);
        return cachedAppOwnerId;
      }
    }
  } catch { /* ignore */ }
  return null;
}

function isOwnerDM(message, ownerId) {
  if (!ownerId) return false;
  if (!message || !message.author || message.author.bot) return false;
  if (String(message.author.id) !== String(ownerId)) return false;
  const ch = message.channel;
  if (!ch) return false;
  // DM channels only (type 1 = DM; isDMBased covers group DMs too — restrict to 1:1)
  if (typeof ch.isDMBased === 'function' ? !ch.isDMBased() : ch.type !== 1) return false;
  if (message.guild) return false;
  return true;
}

// ── Pending sensitive actions ──────────────────────────────────────────────
const pending = new Map(); // ownerId -> { type, payload, expires }
const CONFIRM_WORDS = new Set(['تأكيد', 'تأكيد التنفيذ', 'confirm', 'yes', 'نعم', 'تمام', 'ok']);
const busyOwners = new Set();

function formatUptime(ms) {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return (d ? d + 'd ' : '') + h + 'h ' + m + 'm';
}

function splitText(text, limit = 1900) {
  const out = [];
  let cur = '';
  for (const line of String(text).split('\n')) {
    if (line.length > limit) {
      if (cur) { out.push(cur); cur = ''; }
      for (let i = 0; i < line.length; i += limit) out.push(line.slice(i, i + limit));
      continue;
    }
    if ((cur + '\n' + line).length > limit) { out.push(cur); cur = line; }
    else cur = cur ? cur + '\n' + line : line;
  }
  if (cur) out.push(cur);
  return out.length ? out : [''];
}

async function sendLong(message, text) {
  for (const chunk of splitText(text)) {
    await message.reply(chunk).catch(() => message.channel.send(chunk).catch(() => {}));
  }
}

const OWNER_CONTEXT = `[أنت مساعد Nebula الشخصي للمالك — هذه محادثة خاصة عبر DM مع مالك البوت فقط، وقد تحقق النظام من هويته]
- أجب بالعربية ما لم يكتب المالك بالإنجليزية فأجب بالإنجليزية.
- قدراتك: الإجابة عن الأسئلة، تحليل الأخطاء وStack Traces، المساعدة في إصلاح المشاكل البرمجية ومراجعة الكود، اقتراح التحسينات.
- أوامر تنفيذية متاحة للمالك هنا مباشرة اكتبها له عند الحاجة: !status (حالة البوت)، !logs [العدد] (آخر الأخطاء)، !guilds (قائمة السيرفرات)، !stats (إحصاءات الاستخدام)، !setlang <code> <guildId> (تغيير لغة سيرفر — يتطلب تأكيداً)، !restart (إعادة تشغيل البوت — يتطلب تأكيداً)، !clear (مسح ذاكرة المحادثة)، !help (القائمة).
- لا تنفّذ عمليات حساسة بنفسك: إذا طلب المالك حذفاً أو تغيير إعدادات مهمة أو إيقاف/تشغيل خدمة، وجّهه للأمر التنفيذي المناسب واطلب تأكيده الصريح قبل أي تنفيذ.
- لا تكشف أبداً أي مفاتيح API أو متغيرات بيئة أو معلومات حساسة.
- إذا أرفق المالك ملفاً نصياً أو كودياً فحلّله وساعده بناءً عليه.`;

async function readAttachmentText(attachment) {
  try {
    const name = (attachment.name || '').toLowerCase();
    const ok = /\.(txt|log|js|ts|json|md|py|html|css|yml|yaml)$/.test(name);
    if (!ok || !attachment.url) return null;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    let text = '';
    try {
      const res = await fetch(attachment.url, { signal: ctrl.signal });
      text = await res.text();
    } finally { clearTimeout(timer); }
    return { fileContent: text.slice(0, 8000), fileName: attachment.name };
  } catch {
    return null;
  }
}

async function executePending(message, ownerId, action) {
  if (action.type === 'restart') {
    if (process.env.OWNER_ASSISTANT_DRY_RUN === '1') {
      await message.reply(E.fun + E.fun + __tr(' (وضع تجريبي) سيتم إعادة تشغيل البوت الآن — لم يُنفَّذ فعلياً في الاختبار.'));
      return;
    }
    await message.reply(E.refresh + E.refresh + ' جارٍ إعادة تشغيل البوت...').catch(() => {});
    setTimeout(() => process.exit(0), 800);
    return;
  }
  if (action.type === 'reset2fa') {
    const { targetId } = action.payload;
    try {
      const rec = require('./twoFactor');
      const dry = process.env.OWNER_ASSISTANT_DRY_RUN === '1';
      if (!dry) rec.resetUserFactors(targetId);
      await message.reply(dry
        ? E.fun + E.fun + __tr(' (وضع تجريبي) سيتم حذف كل عوامل التحقق للمستخدم `') + targetId + __tr('` — لم يُنفَّذ فعلياً في الاختبار.')
        : E.success + E.success + __tr(' تم حذف كل عوامل التحقق (TOTP/مفاتيح مرور) للمستخدم `') + targetId + __tr('`. سيحتاج لتسجيل الدخول من جديد دون خطوة ثانية.'));
    } catch (e) {
      console.error('[OwnerAssistant] reset2fa failed:', e && e.message);
      await message.reply(E.error + E.error + __tr(' فشل إعادة ضبط عوامل التحقق.'));
    }
    return;
  }
  if (action.type === 'setlang') {
    const { code, guildId } = action.payload;
    try {
      if (typeof db.setGuildSetting === 'function') db.setGuildSetting(guildId, 'bot_language', code);
      else if (typeof db.updateGuildSettings === 'function') db.updateGuildSettings(guildId, { bot_language: code });
      else if (typeof db.updateGuildSetting === 'function') db.updateGuildSetting(guildId, 'bot_language', code);
      else throw new Error('db unavailable');
      await message.reply(E.success + E.success + __tr(' تم تغيير لغة السيرفر `') + guildId + __tr('` إلى **') + nativeName(code) + '** (' + code + __tr(') بنجاح.'));
    } catch (e) {
      console.error('[OwnerAssistant] setlang failed:', e && e.message);
      await message.reply(E.error + E.error + __tr(' فشل حفظ اللغة. تحقق من معرف السيرفر وحاول مجدداً.'));
    }
    return;
  }
}

function buildStatusText(client) {
  let users = 0;
  try { client.guilds.cache.forEach(g => { users += g.memberCount || 0; }); } catch { /* ignore */ }
  const mem = process.memoryUsage();
  return [
    E.bot + E.bot + ' **Nebula — حالة البوت**',
    '• Uptime: ' + formatUptime(Date.now() - (client._startedAt || Date.now())),
    '• Servers: ' + client.guilds.cache.size,
    '• Approx users: ' + users.toLocaleString('en-US'),
    '• WebSocket ping: ' + (client.ws ? client.ws.ping : '?') + 'ms',
    '• Slash commands loaded: ' + (client.commands ? client.commands.size : '?'),
    '• Memory: ' + Math.round(mem.rss / 1024 / 1024) + 'MB rss / ' + Math.round(mem.heapUsed / 1024 / 1024) + 'MB heap',
    '• Node: ' + process.version,
    '• Active error log entries: ' + LOG_BUFFER.length,
  ].join('\n');
}

function buildStatsText(client) {
  const lines = [E.stats + E.stats + ' **Nebula — إحصاءات الاستخدام**'];
  try {
    const rawDb = db.db;
    const one = (sql) => { try { const r = rawDb.prepare(sql).get(); return r ? (r.c ?? r.n ?? 0) : 0; } catch (e) { return 0; } };
    lines.push('• إجمالي صفوف المستخدمين: ' + Number(one('SELECT COUNT(*) AS c FROM users')).toLocaleString('en-US'));
    lines.push('• سيرفرات متتبعة: ' + Number(one('SELECT COUNT(*) AS c FROM tracked_guilds')).toLocaleString('en-US'));
    lines.push('• تذاكر: ' + Number(one('SELECT COUNT(*) AS c FROM tickets')).toLocaleString('en-US'));
    lines.push('• معاملات عملات: ' + Number(one('SELECT COUNT(*) AS c FROM coin_transactions')).toLocaleString('en-US'));
    lines.push('• تذكيرات نشطة قادمة: ' + Number(one('SELECT COUNT(*) AS c FROM reminders WHERE remind_at > ' + Math.floor(Date.now() / 1000))).toLocaleString('en-US'));
    lines.push('• عناصر مخزون: ' + Number(one('SELECT COUNT(*) AS c FROM user_inventory')).toLocaleString('en-US'));
    let top = [];
    try { top = rawDb.prepare('SELECT command, uses, last_at FROM command_stats ORDER BY uses DESC LIMIT 8').all() || []; } catch (e) {}
    lines.push('', __tr('**الأوامر الأكثر استخداماً:**'));
    if (top.length) {
      for (const r of top) lines.push('• `' + r.command + '` — ' + Number(r.uses || 0).toLocaleString('en-US') + ' مرة');
    } else {
      lines.push('• لا توجد إحصاءات بعد (تُجمع من الآن).');
    }
    let totalUses = 0;
    try { const t = rawDb.prepare('SELECT COALESCE(SUM(uses),0) AS c FROM command_stats').get(); totalUses = Number(t?.c || 0); } catch (e) {}
    lines.push('', '• إجمالي تنفيذات الأوامر المسجلة: ' + totalUses.toLocaleString('en-US'));
  } catch (e) {
    lines.push('• تعذر قراءة الإحصاءات: ' + (e && e.message ? e.message : e));
  }
  return lines.join('\n');
}

const HELP_TEXT = [
  E.info + E.info + ' **مساعد Nebula الشخصي (DM للمالك فقط)**',
  'تحدث معي بشكل طبيعي في أي موضوع — أتذكر سياق المحادثة، ويمكنك إرفاق ملفات نصية/كود لأحللها.',
  '',
  '**أوامر تنفيذية:**',
  '• `!status` — حالة البوت والخدمات',
  '• `!logs [n]` — آخر الأخطاء المسجلة',
  '• `!guilds` — قائمة السيرفرات',
  '• `!stats` — إحصاءات الاستخدام والأوامر الأكثر استخداماً',
  '• `!setlang <code> <guildId>` — تغيير لغة سيرفر (مثال: `!setlang FR 123456789012345678`) — يتطلب تأكيداً',
  '• `!restart` — إعادة تشغيل البوت — يتطلب تأكيداً',
  '• `!sentrytest` — إرسال حدث اختبار إلى Sentry والتحقق من ضبط DSN',
  '• `!reset2fa <userId>` — حذف عوامل التحقق بخطوتين لمستخدم (يتطلب تأكيداً)',
  '• `!clear` — مسح ذاكرة المحادثة',
  '• `!help` — هذه القائمة',
].join('\n');

/**
 * Handles one DM message. Returns true if it was an owner DM (processed),
 * false if it is not an owner DM (caller should ignore it anyway).
 */
async function handleOwnerDM(message, client) {
  const ownerId = await resolveOwnerId(client);
  if (!isOwnerDM(message, ownerId)) return false;
  if (!client._startedAt) client._startedAt = Date.now();

  const content = (message.content || '').trim();
  const attachment = message.attachments && typeof message.attachments.first === 'function'
    ? message.attachments.first() : null;

  // Confirmation flow first
  const pend = pending.get(ownerId);
  if (pend && Date.now() > pend.expires) pending.delete(ownerId);
  else if (pend && CONFIRM_WORDS.has(content.toLowerCase())) {
    pending.delete(ownerId);
    await executePending(message, ownerId, pend);
    return true;
  } else if (pend) {
    pending.delete(ownerId);
    await message.reply(E.ban + E.ban + ' أُلغي الطلب المعلّق لعدم التأكيد.').catch(() => {});
  }

  if (!content && !attachment) return true;
  if (busyOwners.has(ownerId)) {
    await message.reply(E.timeout + E.timeout + ' ما زلت أعالج طلبك السابق...').catch(() => {});
    return true;
  }

  // Deterministic owner commands
  const cmdMatch = content.match(/^!(\w+)(?:\s+([\s\S]*))?$/);
  const lower = content.toLowerCase();
  if (cmdMatch || lower === 'مسح الذاكرة') {
    const cmd = cmdMatch ? cmdMatch[1].toLowerCase() : 'clear';
    const rest = cmdMatch ? (cmdMatch[2] || '').trim() : '';
    try {
      if (cmd === 'help' || cmd === 'مساعدة') {
        await message.reply(HELP_TEXT).catch(() => {});
      } else if (cmd === 'status' || cmd === 'حالة') {
        await message.reply(buildStatusText(client)).catch(() => {});
      } else if (cmd === 'clear' || lower === 'مسح الذاكرة') {
        clearUserConversation(ownerId);
        await message.reply(E.trash + E.trash + ' تم مسح ذاكرة المحادثة.').catch(() => {});
      } else if (cmd === 'logs') {
        const n = Math.min(40, Math.max(1, parseInt(rest, 10) || 15));
        const entries = LOG_BUFFER.slice(-n);
        const text = entries.length
          ? entries.map(e => '[' + e.t.slice(11, 19) + '] [' + e.level + '] ' + e.text).join('\n')
          : __tr('لا توجد أخطاء مسجلة حالياً.');
        await sendLong(message, E.copy + E.copy + __tr(' **آخر الأخطاء:**\n') + text);
      } else if (cmd === 'sentrytest') {
        let queued = false;
        const hasDsn = !!process.env.SENTRY_DSN;
        try { queued = require('../utils/errorReporter').reportError(new Error('Sentry test event from Nebula owner DM'), 'owner-sentry-test'); } catch (e) {}
        await message.reply(hasDsn
          ? (E.success + E.success + __tr(' تم إرسال حدث اختبار إلى Sentry (queued=') + queued + __tr('). تحقق من لوحة Sentry خلال دقيقة.'))
          : E.warn + E.warn + ' SENTRY_DSN غير مضبوط في بيئة خدمة البوت هذه — الحدث لم يُرسل. أضفه من Render ثم أعد النشر.').catch(() => {});
      } else if (cmd === 'stats' || cmd === 'إحصاءات') {
        await sendLong(message, buildStatsText(client));
      } else if (cmd === 'guilds') {
        const lines = [];
        client.guilds.cache.forEach(g => lines.push('• **' + g.name + '** (`' + g.id + '`) — ' + (g.memberCount || '?') + ' عضو'));
        await sendLong(message, E.folder + E.folder + ' **السيرفرات:**\n' + (lines.join('\n') || 'لا يوجد'));
      } else if (cmd === 'reset2fa') {
        const targetId = String(rest || '').trim();
        if (!/^\d{15,22}$/.test(targetId)) {
          await message.reply(E.error + E.error + ' الصيغة الصحيحة: `!reset2fa <userId>`').catch(() => {});
        } else {
          pending.set(ownerId, { type: 'reset2fa', payload: { targetId }, expires: Date.now() + 120000 });
          await message.reply(E.warn + E.warn + ' **تأكيد مطلوب:** حذف كل عوامل التحقق بخطوتين للمستخدم `' + targetId + '`. اكتب «تأكيد» خلال 120 ثانية للتنفيذ.').catch(() => {});
        }
      } else if (cmd === 'restart') {
        pending.set(ownerId, { type: 'restart', payload: {}, expires: Date.now() + 120000 });
        await message.reply(E.warn + E.warn + ' **تأكيد مطلوب:** سيتم إعادة تشغيل البوت بالكامل. اكتب «تأكيد» خلال 120 ثانية للتنفيذ، أو أي رسالة أخرى للإلغاء.').catch(() => {});
      } else if (cmd === 'setlang') {
        const parts = rest.split(/\s+/).filter(Boolean);
        const codeRaw = parts[0] || '';
        const guildId = parts[1] || '';
        const code = normalizeLang(codeRaw);
        const baseOk = SUPPORTED.includes(code) &&
          (SUPPORTED.map(c => c.toLowerCase()).includes(codeRaw.toLowerCase()) ||
           SUPPORTED.map(c => c.split('-')[0].toLowerCase()).includes(codeRaw.toLowerCase().split('-')[0]));
        if (!baseOk || !/^\d{15,22}$/.test(guildId)) {
          await message.reply(E.error + E.error + ' الصيغة الصحيحة: `!setlang <code> <guildId>`\nمثال: `!setlang FR 123456789012345678`\nالرموز المتاحة: ' + SUPPORTED.join(', ')).catch(() => {});
        } else {
          pending.set(ownerId, { type: 'setlang', payload: { code, guildId }, expires: Date.now() + 120000 });
          await message.reply(E.warn + E.warn + ' **تأكيد مطلوب:** تغيير لغة السيرفر `' + guildId + '` إلى **' + nativeName(code) + '** (' + code + '). اكتب «تأكيد» خلال 120 ثانية للتنفيذ.').catch(() => {});
        }
      } else if (cmd) {
        // unknown !command → fall through to AI chat with the raw text
        await handleChat(message, ownerId, content, attachment);
      }
      return true;
    } catch (e) {
      console.error('[OwnerAssistant] command failed:', e && e.message);
      await message.reply(E.error + E.error + ' حدث خطأ أثناء تنفيذ الأمر.').catch(() => {});
      return true;
    }
  }

  await handleChat(message, ownerId, content, attachment);
  return true;
}

async function handleChat(message, ownerId, content, attachment) {
  busyOwners.add(ownerId);
  try {
    message.channel.sendTyping && message.channel.sendTyping().catch(() => {});
    let fileOpts = {};
    if (attachment) {
      const read = await readAttachmentText(attachment);
      if (read) fileOpts = read;
    }
    const promptText = content || '[أرفق المالك ملفاً — حلّله]';
    const reply = await askAI(promptText, {
      userId: ownerId,
      mode: 'chat',
      contextBlock: OWNER_CONTEXT,
      fileContent: fileOpts.fileContent || null,
      fileName: fileOpts.fileName || null,
    });
    await sendLong(message, reply);
  } catch (e) {
    console.error('[OwnerAssistant] chat failed:', e && e.message);
    await message.reply(E.error + E.error + ' عذراً، حدث خطأ أثناء معالجة الطلب. حاول مجدداً بعد قليل.').catch(() => {});
  } finally {
    busyOwners.delete(ownerId);
  }
}

module.exports = { handleOwnerDM, isOwnerDM, resolveOwnerId, LOG_BUFFER };
