const { tr: __tr, withLang } = require('../utils/textI18n');
const E = require('../utils/emojis');
/**
 * @module statChannels
 * @description خدمة قنوات الإحصائيات - تحدث قنوات صوتية بإحصائيات السيرفر كل 10 دقائق
 * Stat types: total_members, humans, bots, online, voice, text_channels, voice_channels, total_channels, roles
 */

const database = require('../database');

const STAT_TYPES = {
    // ── الإحصائيات الفردية ──
    total_members: {
        get label() { return E.members + E.members + __tr(' إجمالي الأعضاء'); },
        format: (g) => __tr("{0} إجمالي الأعضاء: {1}", { 0: E.members, 1: g.memberCount })
    },
    humans: {
        get label() { return E.user + E.user + __tr(' البشر'); },
        format: (g) => __tr("{0} البشر: {1}", { 0: E.user, 1: g.members.cache.filter(m => !m.user.bot).size })
    },
    bots: {
        get label() { return E.bot + E.bot + __tr(' البوتات'); },
        format: (g) => __tr("{0} البوتات: {1}", { 0: E.bot, 1: g.members.cache.filter(m => m.user.bot).size })
    },
    online: {
        get label() { return E.online + E.online + __tr(' الأعضاء الأونلاين'); },
        format: (g) => __tr("{0} أونلاين: {1}", { 0: E.online, 1: g.members.cache.filter(m => m.presence?.status !== 'offline' && m.presence?.status).size })
    },
    voice: {
        get label() { return E.voice + E.voice + __tr(' المتصلين صوتياً'); },
        format: (g) => __tr("{0} في الصوت: {1}", { 0: E.voice, 1: g.voiceStates.cache.filter(v => v.channelId).size })
    },
    text_channels: {
        get label() { return E.applications + E.applications + __tr(' القنوات النصية'); },
        format: (g) => __tr("{0} قنوات نصية: {1}", { 0: E.applications, 1: g.channels.cache.filter(c => c.type === 0).size })
    },
    voice_channels: {
        get label() { return E.voice + E.voice + __tr(' القنوات الصوتية'); },
        format: (g) => __tr("{0} قنوات صوتية: {1}", { 0: E.voice, 1: g.channels.cache.filter(c => c.type === 2).size })
    },
    total_channels: {
        get label() { return E.folder + E.folder + __tr(' عدد القنوات الكلي'); },
        format: (g) => __tr("{0} جميع القنوات: {1}", { 0: E.folder, 1: g.channels.cache.size })
    },
    roles: {
        get label() { return E.autoroles + E.autoroles + __tr(' الرتب الكلية'); },
        format: (g) => __tr("{0} الرتب: {1}", { 0: E.autoroles, 1: g.roles.cache.size })
    },
    boosts: {
        get label() { return E.economy + E.economy + __tr(' عدد البوستات'); },
        format: (g) => __tr("{0} البوستات: {1}", { 0: E.economy, 1: g.premiumSubscriptionCount || 0 })
    },
    boost_level: {
        get label() { return E.rocket + E.rocket + __tr(' مستوى البوست'); },
        format: (g) => __tr("{0} مستوى البوست: {1}", { 0: E.rocket, 1: g.premiumTier || 0 })
    },

    // ── الإحصائيات المجمّعة (قناة واحدة لعدة إحصائيات) ──
    combined_boosts:   {
        get label() { return E.economy + E.economy + E.rocket + E.rocket + __tr(' البوستات ومستواها'); },
        format: (g) => __tr("{0} {1} بوست │ {2} مستوى {3}", { 0: E.economy, 1: g.premiumSubscriptionCount || 0, 2: E.rocket, 3: g.premiumTier || 0 })
    },
    combined_roles_channels: {
        get label() { return E.autoroles + E.autoroles + E.folder + E.folder + __tr(' الرتب والقنوات الكلية'); },
        format: (g) => __tr("{0} {1} رتبة │ {2} {3} قناة", { 0: E.autoroles, 1: g.roles.cache.size, 2: E.folder, 3: g.channels.cache.size })
    },
    combined_channel_types: {
        get label() { return E.applications + E.applications + E.voice + E.voice + E.voice + E.voice + __tr(' أنواع القنوات والمتصلين'); },
        format: (g) => `${E.applications} ${g.channels.cache.filter(c => c.type === 0).size} │ ${E.voice} ${g.channels.cache.filter(c => c.type === 2).size} │ ${E.voice} ${g.voiceStates.cache.filter(v => v.channelId).size}`
    },
    combined_members: {
        get label() { return E.members + E.members + E.user + E.user + E.bot + E.bot + E.online + E.online + __tr(' إحصائيات الأعضاء'); },
        format: (g) => `${E.members} ${g.memberCount} │ ${E.online} ${g.members.cache.filter(m => m.presence?.status && m.presence.status !== 'offline').size} │ ${E.user} ${g.members.cache.filter(m => !m.user.bot).size} │ ${E.bot} ${g.members.cache.filter(m => m.user.bot).size}`
    },
};


class StatChannelsService {
    constructor(client) {
        this.client = client;
        this._interval = null;
        this.running = false;
    }

    start() {
        if (this.running) return;
        this.running = true;
        // Run immediately then every 10 minutes
        this._tick().catch(() => {});
        this._interval = setInterval(() => this._tick().catch(() => {}), 10 * 60 * 1000);
        console.log('[StatChannels] ' + E.success + E.success + ' Stat Channels Service started (every 10 minutes)');
    }

    stop() {
        if (this._interval) clearInterval(this._interval);
        this.running = false;
    }

    async _tick() {
        const rawDb = database.db;
        try {
            // Ensure table exists before querying
            rawDb.exec(`CREATE TABLE IF NOT EXISTS stat_channels (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                guild_id TEXT NOT NULL,
                channel_id TEXT NOT NULL,
                stat_type TEXT NOT NULL,
                custom_prefix TEXT DEFAULT '',
                enabled INTEGER DEFAULT 1,
                UNIQUE(guild_id, channel_id)
            )`);

            const rows = rawDb.prepare(
                "SELECT * FROM stat_channels WHERE enabled = 1"
            ).all();

            for (const row of rows) {
                await withLang(row.guild_id, () => this._updateChannel(row));
            }
        } catch (e) {
            console.error('[StatChannels] Tick error:', e.message);
        }
    }

    async _updateChannel(row) {
        try {
            const guild = this.client.guilds.cache.get(row.guild_id);
            if (!guild) return;

            // Fetch members to get accurate count
            if (!guild.members.cache.size || guild.members.cache.size < guild.memberCount) {
                await guild.members.fetch().catch(() => {});
            }

            const channel = guild.channels.cache.get(row.channel_id)
                || await guild.channels.fetch(row.channel_id).catch(() => null);
            if (!channel) return;

            const typeDef = STAT_TYPES[row.stat_type];
            if (!typeDef) return;

            const prefix = row.custom_prefix || '';
            let newName;
            try {
                if (prefix) {
                    const rawValue = this._getValue(row.stat_type, guild);
                    if (rawValue !== null && rawValue !== undefined) {
                        newName = `${prefix}: ${rawValue}`;
                    } else {
                        newName = `${prefix} │ ${typeDef.format(guild)}`;
                    }
                } else {
                    newName = typeDef.format(guild);
                }
            } catch (e) {
                newName = typeDef.format(guild);
            }

            // Only update if name changed to avoid rate limits
            if (channel.name !== newName) {
                await channel.setName(newName).catch(() => {});
            }
        } catch (e) {
            // Silently ignore per-channel errors (missing perms, etc.)
        }
    }

    _getValue(statType, guild) {
        switch (statType) {
            case 'total_members':  return guild.memberCount;
            case 'humans':         return guild.members.cache.filter(m => !m.user.bot).size;
            case 'bots':           return guild.members.cache.filter(m => m.user.bot).size;
            case 'online':         return guild.members.cache.filter(m => m.presence?.status && m.presence.status !== 'offline').size;
            case 'voice':          return guild.voiceStates.cache.filter(v => v.channelId).size;
            case 'text_channels':  return guild.channels.cache.filter(c => c.type === 0).size;
            case 'voice_channels': return guild.channels.cache.filter(c => c.type === 2).size;
            case 'total_channels': return guild.channels.cache.size;
            case 'roles':          return guild.roles.cache.size;
            case 'boosts':         return guild.premiumSubscriptionCount || 0;
            case 'boost_level':    return guild.premiumTier || 0;
            default:               return 0;
        }
    }

    // Force update a single guild immediately
    async forceUpdateGuild(guildId) {
        const rawDb = database.db;
        try {
            const rows = rawDb.prepare(
                "SELECT * FROM stat_channels WHERE guild_id = ? AND enabled = 1"
            ).all(guildId);
            for (const row of rows) {
                await withLang(row.guild_id, () => this._updateChannel(row));
            }
        } catch (e) {
            console.error('[StatChannels] Force update error:', e.message);
        }
    }
}

module.exports = StatChannelsService;
module.exports.STAT_TYPES = STAT_TYPES;
