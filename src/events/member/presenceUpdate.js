const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const { EmbedBuilder } = require('discord.js');
const db = require('../../database');
const { isEnabled } = require('../../utils/isEnabled');

module.exports = {
  name: 'presenceUpdate',
  async execute(oldPresence, newPresence, client) {
    try {
      if (!newPresence || !newPresence.guild || !newPresence.userId) return;
      const guild = newPresence.guild;
      const userId = newPresence.userId;

      // فحص هل العضو مسجل في شفت نشط حالياً
      const activeShift = db.getActiveStaffShift(guild.id, userId);
      if (!activeShift) return;

      const settings = db.getGuildSettings(guild.id);
      // التحقق من تفعيل ميزة الخروج التلقائي
      if (!isEnabled(settings.staff_auto_logout, false)) return;

      const newStatus = newPresence.status; // 'online', 'idle', 'dnd', 'offline'

      // إذا أصبح خامل (Idle / AFK) أو غير متصل تماماً أو مخفي (Offline / Invisible)
      if (newStatus === 'idle' || newStatus === 'offline' || newStatus === 'invisible') {
        const isAfk = newStatus === 'idle';
        const exitReason = isAfk ? 'auto_afk' : 'auto_offline';
        const result = db.endStaffShift(guild.id, userId, exitReason);
        if (result && result.success) {
          const durationHours = Math.floor(result.duration / 3600);
          const durationMins = Math.floor((result.duration % 3600) / 60);
          const durationSecs = result.duration % 60;
          const durationStr = `${durationHours > 0 ? `${durationHours} ساعة و ` : ''}${durationMins} دقيقة و ${durationSecs} ثانية`;

          const logChannelId = settings.staff_log_channel || settings.log_channel;
          const logChannel = logChannelId ? guild.channels.cache.get(logChannelId) : null;

          if (logChannel && logChannel.isTextBased()) {
            const autoLogoutEmbed = new EmbedBuilder()
              .setColor(isAfk ? '#f59e0b' : '#ef4444')
              .setTitle(isAfk ? E.dnd + E.dnd + ' تسجيل خروج تلقائي (Auto Logout - خامل / AFK)' : E.warn + E.warn + __tr(' تسجيل خروج تلقائي (Auto Logout - غير متصل)'))
              .setDescription(__tr("تم تسجيل خروج <@{0}> تلقائياً بسبب ({1}) لضمان دقة ساعات العمل.", { 0: (userId), 1: (isAfk ? 'الخمول وعدم التفاعل / AFK' : 'الخروج من ديسكورد') }))
              .addFields(
                { name: E.user + E.user + __tr(' الإداري'), value: `<@${userId}>`, inline: true },
                { name: E.clock + E.clock + __tr(' مدة التواجد الفعلي'), value: `\`${durationStr}\``, inline: true },
                { name: E.star + E.star + __tr(' النقاط المحتسبة'), value: __tr("+{0} نقطة", { 0: (result.pointsEarned) }), inline: true },
                { name: E.pin + E.pin + __tr(' السبب'), value: isAfk ? __tr('خامل / وضع الـ AFK (Idle)') : __tr('خروج من الديسكورد (Offline / Invisible)'), inline: false }
              )
              .setFooter({ text: __tr('نظام مراقبة نشاط الإدارة الذكي • Nebula') })
              .setTimestamp();

            await logChannel.send({ embeds: [autoLogoutEmbed] }).catch(() => {});
          }
        }
      }
    } catch (err) {
      // ignore transient presence errors
    }
  }
};
