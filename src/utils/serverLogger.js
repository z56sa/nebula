const { tr: __tr } = require('./textI18n');
const E = require('./emojis');
const { EmbedBuilder } = require('discord.js');
const db = require('../database');
const { isEnabled } = require('./isEnabled');

// ✅ السجلات المدعومة
const ALLOWED_LOG_EVENTS = new Set([
  // الأعضاء والرتب
  'member_ban', 'member_timeout', 'member_untimeout', 'member_kick', 'member_unban', 'member_join', 'member_leave', 'member_nick_change',
  'member_boost_add', 'member_boost_remove',
  'role_give_member', 'role_remove_member', 'role_create', 'role_update', 'role_delete',

  // الرسائل
  'msg_delete', 'msg_purge', 'msg_update', 'msg_pin', 'msg_unpin',

  // القنوات والثريدات
  'channel_create', 'channel_update', 'channel_delete', 'thread_create', 'thread_update', 'thread_delete', 'channel_perms_update',

  // السيرفر والدعوات
  'server_update', 'invite_create', 'invite_delete', 'bot_add',

  // الإيموجي والستيكرز
  'emoji_create', 'emoji_update', 'emoji_delete', 'sticker_create', 'sticker_update', 'sticker_delete',

  // الفعاليات المجدولة (Scheduled Events)
  'event_create', 'event_update', 'event_delete', 'event_start', 'event_end', 'event_user_interested',

  // الرومات الصوتية
  'vc_join', 'vc_leave', 'vc_switch', 'vc_disconnect', 'vc_mute_server', 'vc_unmute_server',
  'vc_deafen_server', 'vc_undeafen_server', 'vc_stream_start', 'vc_stream_stop',

  // أوتومود
  'automod_rule_create', 'automod_rule_update', 'automod_rule_delete'
]);

/**
 * Dispatch an audit log event
 * @param {import('discord.js').Guild} guild
 * @param {string} eventId
 * @param {string} catKey
 * @param {object} embedData - { title, desc, fields, color, author, thumbnail, footer }
 */
async function sendServerLog(guild, eventId, catKey, embedData = {}, opts = {}) {
    if (!guild) return;
    if (!ALLOWED_LOG_EVENTS.has(eventId)) return;

    try {
        const settings = db.getGuildSettings(guild.id) || {};
        if (!isEnabled(settings.logs_enabled, false)) return;
        // ✅ بوابات السجلات التفصيلية (الغائب = مطفي)
        if (catKey === 'moderation' && !isEnabled(settings.mod_logs_enabled, false)) return;
        if ((catKey === 'server' || catKey === 'automod') && !isEnabled(settings.security_logs_enabled, false)) return;

        let logsConfig = {};
        try {
            logsConfig = settings.logs_config ? (typeof settings.logs_config === 'string' ? JSON.parse(settings.logs_config) : settings.logs_config) : {};
        } catch(e) { logsConfig = {}; }

        const logCfg = logsConfig[eventId];

        // ✅ مطفي افتراضياً — يُرسل فقط عند التفعيل الصريح من الداشبورد (أو opts.force للاختبار)
        let eventOn = false;
        if (logCfg && (logCfg.enabled === true || logCfg.enabled === 1 || logCfg.enabled === '1')) {
            eventOn = true;
        }

        if (!eventOn && !(opts && opts.force)) return;

        // Channel determination priority:
        // 1. Specific event channel
        // 2. Dedicated module channel (automod/antiraid) then category channel (e.g. log_channel_messages)
        // 3. General fallback log_channel
        let targetChannelId = (logCfg && logCfg.channel_id)
            || (catKey === 'automod' ? (settings.automod_log_channel || null) : null)
            || settings['log_channel_' + catKey] || settings.log_channel;
        if (!targetChannelId) {
            // Find in categorized channels
            const catChannelNameMap = {
                members: E.target + E.target + '┃سجل-الأعضاء',
                roles: E.autoroles + E.autoroles + '┃سجل-الرتب',
                channels: E.pin + E.pin + '┃سجل-القنوات',
                messages: E.textchannels + E.textchannels + '┃سجل-الرسائل',
                voice: E.voice + E.voice + '┃سجل-الصوتيات',
                moderation: E.shield + E.shield + '┃سجل-الإشراف',
                server: E.general + E.general + '┃سجل-السيرفر',
                invites: E.invite + E.invite + '┃سجل-الدعوات',
                emojis: E.fun + E.fun + '┃سجل-الإيموجي',
                events: E.calendar + E.calendar + '┃سجل-الفعاليات',
                integrations: E.general + E.general + '┃سجل-التكاملات',
                automod: E.bot + E.bot + '┃سجل-الرقابة',
                stage: E.megaphone + E.megaphone + '┃سجل-المنصة'
            };
            const matchName = catChannelNameMap[catKey];
            if (matchName) {
                const foundCh = guild.channels.cache.find(c => c.name === matchName);
                if (foundCh) targetChannelId = foundCh.id;
            }

            // ✅ لا تخمين أبداً: إذا ما أك قناة مضبوطة (قناة الحدث / قناة التصنيف / القناة الموحدة / روم سجلات البوت بنفسه)
            // ما ينرسل شي — كان الكود هنا يصطاد أي روم اسمه يحتوي log/سجل/لوق وهذا سبب وصول السجلات لرومات اعتباطية
        }

        if (!targetChannelId) return;

        const targetChannel = guild.channels.cache.get(targetChannelId) || await guild.channels.fetch(targetChannelId).catch(() => null);
        // 🔒 (سد R7-2ب) عزل السيرفر — إعداد يشير لقناة سيرفر آخر يُهبل بلا إرسال (عائلة cross-guild نفس سد R6)
        if (!targetChannel || !targetChannel.isTextBased() || (targetChannel.guildId && String(targetChannel.guildId) !== String(guild.id))) return;

        // ✅ حقل الفاعل (المنفّذ) — يُدرج أولاً إذا الحدث مرّر actor
        try {
            const { actorField } = require('./auditActor');
            if (embedData && embedData.actor) {
                embedData.fields = [actorField(embedData.actor), ...(embedData.fields || [])];
                delete embedData.actor;
            }
        } catch (e) {}

        const defaultColors = {
            members: '#5865F2',
            roles: '#9333ea',
            channels: '#3b82f6',
            messages: '#10b981',
            voice: '#ec4899',
            moderation: '#ef4444',
            server: '#f59e0b',
            invites: '#06b6d4',
            emojis: '#8b5cf6',
            events: '#14b8a6',
            integrations: '#6366f1',
            automod: '#f43f5e',
            stage: '#84cc16'
        };

        const finalColor = (logCfg && logCfg.color) || embedData.color || defaultColors[catKey] || '#9333ea';

        const embed = new EmbedBuilder()
            .setColor(finalColor)
            .setTimestamp();

        if (embedData.title) embed.setTitle(embedData.title);
        if (embedData.desc) embed.setDescription(embedData.desc);
        if (embedData.fields && Array.isArray(embedData.fields)) {
            embed.addFields(embedData.fields);
        }
        if (embedData.image) embed.setImage(embedData.image);
        if (embedData.author) embed.setAuthor(embedData.author);
        if (embedData.thumbnail) embed.setThumbnail(embedData.thumbnail);
        if (embedData.footer) {
            embed.setFooter(typeof embedData.footer === 'string' ? { text: embedData.footer } : embedData.footer);
        } else {
            embed.setFooter({ text: __tr("{0} • سجلات السيرفر الفورية", { 0: (guild.name) }), iconURL: guild.iconURL({ dynamic: true }) });
        }

        const sendOptions = { embeds: [embed] };
        if (embedData.files && Array.isArray(embedData.files) && embedData.files.length > 0) {
            sendOptions.files = embedData.files;
        }

        await targetChannel.send(sendOptions).catch((err) => {
            console.error(`[SERVER LOGS] ${E.error} Failed to send log [${eventId}] to channel #${targetChannel.name} (${targetChannel.id}):`, err.message);
        });
    } catch(err) {
        console.error('[SERVER LOGS] Error dispatching log event [' + eventId + ']:', err);
    }
}

module.exports = {
    sendServerLog
};
