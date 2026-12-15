const E = require('../utils/emojis');
/**
 * @module staffShiftService
 * @description خلفية مراقبة ساعات الإدارة وتسجيل الخروج التلقائي بعد مدة معينة
 */

const { EmbedBuilder } = require('discord.js');
const db = require('../database');
const { isEnabled } = require('../utils/isEnabled');

class StaffShiftService {
    constructor(client) {
        this.client = client;
        this.running = false;
        this._interval = null;
    }

    start() {
        if (this.running) return;
        this.running = true;
        this._interval = setInterval(() => this._tick(), 60 * 1000);
        console.log('[StaffShiftService] ' + E.success + E.success + ' خدمة مراقبة شفتات الإدارة تعمل بنجاح (فحص كل دقيقة)');
    }

    stop() {
        if (this._interval) clearInterval(this._interval);
        this.running = false;
    }

    async _tick() {
        try {
            const activeShifts = db.getAllActiveShifts ? db.getAllActiveShifts() : [];
            // 🔒 إصلاح حرج (H1): ما عاد نرجّع مبكراً لو مافي شيفتات نشطة — فحوص انتهاء العقوبات
            // (سجون/كتمات/بانات مؤقتة/ترقيات/رتب/رومات) لازم تشتغل دايماً ولا ترتبط بمشيئة شيفت خوالي
            const shiftLoopList = (activeShifts && activeShifts.length > 0) ? activeShifts : [];

            const now = Math.floor(Date.now() / 1000);

            for (const shift of shiftLoopList) {
                const { guild_id, user_id, start_time } = shift;
                const settings = db.getGuildSettings(guild_id);
                if (!isEnabled(settings.staff_auto_logout, false)) continue;

                // ─── Fallback: فحص الحضور مباشرة (بديل عن presenceUpdate) ───
                // نتصرف فقط عند معرفة الحالة فعلياً — تجاهل الكاش الفارغ لتفادي طرد خاطئ
                const guild = this.client.guilds.cache.get(guild_id);
                if (guild) {
                    const member = guild.members.cache.get(user_id);
                    const presence = member?.presence;
                    const status = presence?.status;
                    if (status === 'offline' || status === 'invisible') {
                        const result = db.endStaffShift(guild_id, user_id, 'auto_offline');
                        if (result && result.success) {
                            const durationHours = Math.floor(result.duration / 3600);
                            const durationMins = Math.floor((result.duration % 3600) / 60);
                            const durationStr = `${durationHours > 0 ? `${durationHours} ساعة و ` : ''}${durationMins} دقيقة`;
                            const logChannelId = settings.staff_log_channel || settings.log_channel;
                            const logChannel = logChannelId ? guild.channels.cache.get(logChannelId) : null;
                            if (logChannel && logChannel.isTextBased()) {
                                const { EmbedBuilder } = require('discord.js');
                                const embed = new EmbedBuilder()
                                    .setColor('#ef4444')
                                    .setTitle(E.warn + E.warn + ' تسجيل خروج تلقائي (خروج من ديسكورد)')
                                    .setDescription(`تم تسجيل خروج <@${user_id}> تلقائياً لأنه خرج من ديسكورد.`)
                                    .addFields(
                                        { name: E.user + E.user + ' الإداري', value: `<@${user_id}>`, inline: true },
                                        { name: E.clock + E.clock + ' المدة', value: `\`${durationStr}\``, inline: true },
                                        { name: E.star + E.star + ' النقاط', value: `+${result.pointsEarned} نقطة`, inline: true }
                                    )
                                    .setFooter({ text: 'نظام مراقبة نشاط الإدارة • Nebula' })
                                    .setTimestamp();
                                await logChannel.send({ embeds: [embed] }).catch(() => {});
                            }
                        }
                        continue; // انتقل للشفت التالي
                    }
                }

                const maxHours = Number(settings.staff_max_shift_hours) || 12;
                const maxSeconds = maxHours * 3600;
                const elapsed = now - start_time;

                const inactivityMins = Number(settings.staff_inactivity_minutes) || 30;
                const lastAction = shift.last_action_time || start_time;
                const inactiveSeconds = now - lastAction;

                if (elapsed >= maxSeconds) {
                    const result = db.endStaffShift(guild_id, user_id, 'auto_timeout');
                    if (result && result.success) {
                        const durationHours = Math.floor(result.duration / 3600);
                        const durationMins = Math.floor((result.duration % 3600) / 60);
                        const durationStr = durationHours + ' ساعة و ' + durationMins + ' دقيقة';

                        const guild = this.client.guilds.cache.get(guild_id);
                        const logChannelId = settings.staff_log_channel || settings.log_channel;
                        const logChannel = (guild && logChannelId) ? guild.channels.cache.get(logChannelId) : null;

                        if (logChannel && logChannel.isTextBased()) {
                            const embed = new EmbedBuilder()
                                .setColor('#e11d48')
                                .setTitle(E.clock + E.clock + ' تسجيل خروج تلقائي (انتهاء الحد الأقصى للشفت)')
                                .setDescription(`تم تسجيل خروج الإداري <@${user_id}> تلقائياً بعد بلوغ الحد الأقصى للمدة المسموحة (${maxHours} ساعات متواصلة) لحفظ الساعات بدقة.`)
                                .addFields(
                                    { name: E.user + E.user + ' الإداري', value: `<@${user_id}>`, inline: true },
                                    { name: E.clock + E.clock + ' المدة المحتسبة', value: `\`${durationStr}\``, inline: true },
                                    { name: E.star + E.star + ' النقاط', value: `+${result.pointsEarned} نقطة`, inline: true }
                                )
                                .setFooter({ text: 'نظام حماية ساعات الإدارة • Nebula' })
                                .setTimestamp();

                            await logChannel.send({ embeds: [embed] }).catch(() => {});
                        }
                    }
                } else if (inactivityMins > 0 && inactiveSeconds >= (inactivityMins * 60)) {
                    // تسجيل خروج لعدم التفاعل (شات أو استلام تذاكر)
                    const result = db.endStaffShift(guild_id, user_id, 'auto_inactive');
                    if (result && result.success) {
                        const durationHours = Math.floor(result.duration / 3600);
                        const durationMins = Math.floor((result.duration % 3600) / 60);
                        const durationStr = durationHours > 0 
                            ? `${durationHours} ساعة و ${durationMins} دقيقة` 
                            : `${durationMins} دقيقة`;

                        const guild = this.client.guilds.cache.get(guild_id);
                        const logChannelId = settings.staff_log_channel || settings.log_channel;
                        const logChannel = (guild && logChannelId) ? guild.channels.cache.get(logChannelId) : null;

                        if (logChannel && logChannel.isTextBased()) {
                            const embed = new EmbedBuilder()
                                .setColor('#f59e0b')
                                .setTitle(E.idle + E.idle + ' تسجيل خروج تلقائي (عدم تفاعل)')
                                .setDescription(`تم تسجيل خروج الإداري <@${user_id}> تلقائياً لعدم التفاعل في الشات أو استلام التذاكر لمدة (${inactivityMins} دقيقة).`)
                                .addFields(
                                    { name: E.user + E.user + ' الإداري', value: `<@${user_id}>`, inline: true },
                                    { name: E.clock + E.clock + ' المدة المحتسبة', value: `\`${durationStr}\``, inline: true },
                                    { name: E.star + E.star + ' النقاط', value: `+${result.pointsEarned} نقطة`, inline: true }
                                )
                                .setFooter({ text: 'نظام حماية ساعات الإدارة • Nebula' })
                                .setTimestamp();

                            await logChannel.send({ embeds: [embed] }).catch(() => {});
                        }
                    }
                }
            }

            // ─── فحص انتهاء عقوبات السجن المؤقت (Expired Jails) ───
            if (db.getExpiredJails) {
                const expiredJails = db.getExpiredJails();
                for (const row of expiredJails) {
                    const guild = this.client.guilds.cache.get(row.guild_id);
                    if (guild) {
                        const member = guild.members.cache.get(row.user_id) || await guild.members.fetch(row.user_id).catch(() => null);
                        const settings = db.getGuildSettings(guild.id);
                        const jailRole = settings.jail_role ? guild.roles.cache.get(settings.jail_role) : guild.roles.cache.find(r => r.name.toLowerCase() === 'jailed' || r.name.includes('سجن'));
                        if (member) {
                            if (jailRole && member.roles.cache.has(jailRole.id)) {
                                await member.roles.remove(jailRole).catch(() => {});
                            }
                            if (row.old_roles) {
                                try {
                                    const oldRolesArr = JSON.parse(row.old_roles);
                                    if (oldRolesArr.length) await member.roles.add(oldRolesArr).catch(() => {});
                                } catch (e) {}
                            }
                        }
                    }
                    db.unjailUser(row.guild_id, row.user_id);
                }
            }

            // ─── فحص انتهاء عقوبات الكتم المؤقت (Expired Temp Mutes) ───
            if (db.getExpiredTempMutes) {
                const expiredMutes = db.getExpiredTempMutes();
                for (const row of expiredMutes) {
                    const guild = this.client.guilds.cache.get(row.guild_id);
                    if (guild) {
                        const member = guild.members.cache.get(row.user_id) || await guild.members.fetch(row.user_id).catch(() => null);
                        const settings = db.getGuildSettings(guild.id);
                        const muteRole = settings.mute_role ? guild.roles.cache.get(settings.mute_role) : guild.roles.cache.find(r => r.name.toLowerCase() === 'muted' || r.name.includes('مكتوم'));
                        if (member) {
                            if (muteRole && member.roles.cache.has(muteRole.id)) {
                                await member.roles.remove(muteRole).catch(() => {});
                            }
                            if (member.communicationDisabledUntilTimestamp) {
                                await member.timeout(null, 'انتهاء مدة الكتم التلقائي').catch(() => {});
                            }
                        }
                    }
                    db.removeTempMute(row.guild_id, row.user_id);
                }
            }

            // ─── فحص انتهاء عقوبات الحظر المؤقت (Expired Temp Bans) ───
            if (db.getExpiredTempBans) {
                const expiredBans = db.getExpiredTempBans();
                for (const row of expiredBans) {
                    const guild = this.client.guilds.cache.get(row.guild_id) || await this.client.guilds.fetch(row.guild_id).catch(() => null);
                    if (guild) {
                        await guild.bans.remove(row.user_id, 'انتهاء مدة الحظر المؤقت التلقائي').catch(() => {});
                    }
                    db.removeTempBan(row.guild_id, row.user_id);
                }
            }

            // ─── فحص الترقيات التلقائية لطاقم الإدارة (Staff Auto-Promotions) ───
            if (db.getStaffRanks && db.checkStaffPromotion) {
                for (const guild of this.client.guilds.cache.values()) {
                    const ranks = db.getStaffRanks(guild.id);
                    if (!ranks || ranks.length === 0) continue;

                    const leaderboard = db.getStaffLeaderboard ? db.getStaffLeaderboard(guild.id, 50) : [];
                    for (const staffMember of leaderboard) {
                        const promotion = db.checkStaffPromotion(guild.id, staffMember.user_id);
                        if (!promotion) continue;

                        const member = guild.members.cache.get(staffMember.user_id) || await guild.members.fetch(staffMember.user_id).catch(() => null);
                        if (!member) continue;

                        for (const r of promotion.allEligible) {
                            if (!member.roles.cache.has(r.role_id)) {
                                const roleToAdd = guild.roles.cache.get(r.role_id);
                                if (roleToAdd) {
                                    await member.roles.add(roleToAdd).catch(() => {});
                                    const settings = db.getGuildSettings(guild.id);
                                    const promoChannelId = settings.staff_promotion_channel || settings.staff_log_channel || settings.log_channel;
                                    const promoChannel = promoChannelId ? guild.channels.cache.get(promoChannelId) : null;
                                    const promoEmbed = new EmbedBuilder()
                                        .setColor('#10b981')
                                        .setTitle(E.autoroles + E.autoroles + ' ترقية تلقائية لإداري!')
                                        .setDescription(`تهانينا للإداري <@${member.id}>! حصل على ترقية تلقائية إلى رتبة <@&${r.role_id}> (${r.rank_name || roleToAdd.name}) بعد بلوغ نقاطه **${staffMember.points}** نقطة ${E.rocket}`)
                                        .setThumbnail(member.user.displayAvatarURL({ dynamic: true }))
                                        .setFooter({ text: 'Nebula Staff Auto-Promotion System' })
                                        .setTimestamp();
                                    if (promoChannel && promoChannel.isTextBased()) {
                                        await promoChannel.send({ embeds: [promoEmbed] }).catch(() => {});
                                    }
                                    if (settings.staff_dm_on_promotion !== 0) {
                                        await member.send({
                                            embeds: [
                                                new EmbedBuilder()
                                                    .setColor('#10b981')
                                                    .setTitle(`${E.autoroles} ترقية جديدة في سيرفر ${guild.name}!`)
                                                    .setDescription(`مبارك! لقد تمت ترقيتك تلقائياً إلى رتبة **${r.rank_name || roleToAdd.name}** نظير تفاعلك وجهدك الإداري المتميز ببلوغ **${staffMember.points}** نقطة.\n\nاستمر في العطاء والتألق! ${E.star}`)
                                                    .setTimestamp()
                                            ]
                                        }).catch(() => {});
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // ─── فحص انتهاء صلاحية الرتب الخاصة المؤقتة (Expired Custom Roles) ───
            if (db.getExpiredCustomRoles) {
                const expiredRoles = db.getExpiredCustomRoles();
                for (const row of expiredRoles) {
                    const guild = this.client.guilds.cache.get(row.guild_id);
                    if (guild) {
                        const role = guild.roles.cache.get(row.role_id);
                        if (role) await role.delete('انتهاء مدة صلاحية الرتبة المخصصة').catch(() => {});
                    }
                    db.deleteCustomRole(row.guild_id, row.role_id);
                }
            }

            // ─── فحص انتهاء الرومات المؤجرة (Expired Rented Channels) ───
            if (db.getExpiredRentedChannels) {
                const expiredChannels = db.getExpiredRentedChannels();
                for (const row of expiredChannels) {
                    const guild = this.client.guilds.cache.get(row.guild_id);
                    if (guild) {
                        const channel = guild.channels.cache.get(row.channel_id);
                        if (channel) await channel.delete('انتهاء مدة استئجار الروم').catch(() => {});
                    }
                    db.deleteRentedChannel(row.guild_id, row.channel_id);
                }
            }

            // ─── فحص انتهاء الرتب المؤقتة (Expired Temp Roles — جدول دائم بدل setTimeout بالذاكرة) ───
            if (db.getExpiredTempRoles) {
                const expiredTempRoles = db.getExpiredTempRoles();
                for (const row of expiredTempRoles) {
                    const guild = this.client.guilds.cache.get(row.guild_id);
                    if (guild) {
                        const member = guild.members.cache.get(row.user_id) || await guild.members.fetch(row.user_id).catch(() => null);
                        const role = row.role_id ? guild.roles.cache.get(row.role_id) : null;
                        if (member && role) await member.roles.remove(role, 'انتهاء مدة الرتبة المؤقتة').catch(() => {});
                    }
                    if (db.removeTempRoleJob) db.removeTempRoleJob(row.guild_id, row.user_id, row.role_id);
                }
            }

            // 🧹 (سد R5-8) تنظيف دوري لذاكرة سجل الرسائل — كانت الدالة بلا أي منادٍ والجدول يعمّر للأبد
            if (db.pruneOldMessageCache) { try { db.pruneOldMessageCache(); } catch (e) {} }
        } catch (e) {
            console.error('[StaffShiftService] Error in tick:', e.message);
        }
    }
}

module.exports = StaffShiftService;
