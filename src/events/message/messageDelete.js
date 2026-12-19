const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const { EmbedBuilder } = require('discord.js');
const db = require('../../database');
const config = require('../../config.json');

module.exports = {
  name: 'messageDelete',
  async execute(message) {
    if (!message.guild) return;
    if (message.partial) {
      try {
        await message.fetch();
      } catch (e) {
        // الرسالة تم حذفها قبل أن يتمكن البوت من جلبها
      }
    }
    if (message.author?.bot) return;

    const settings = db.getGuildSettings(message.guild.id);

    // --- كشف الغوست بينج (Anti-Ghost-Ping) ---
    if (settings.anti_ghost_ping) {
      // تحقق أن الرسالة تحتوي على ذكر (mention) وليست من المشرفين
      const hasMentions = message.mentions?.users?.size > 0 || message.mentions?.roles?.size > 0;
      const isAdmin = message.member?.permissions?.has(0x8n); // Administrator
      if (hasMentions && !isAdmin) {
        const mentionedUsers = [...(message.mentions?.users?.values() || [])];
        const mentionedRoles = [...(message.mentions?.roles?.values() || [])];
        const logChannelId = settings.antinuke_alert_channel || settings.security_logs_channel || settings.log_channel_messages || settings.log_channel;
        const alertCh = logChannelId ? (message.guild.channels.cache.get(logChannelId) || await message.guild.channels.fetch(logChannelId).catch(() => null)) : null;

        // 🔒 لا ترسل في شات الأعضاء إطلاقاً إذا لم تكن هناك روم سجلات محددة
        if (!alertCh || !alertCh.isTextBased()) return;

        const ghostEmbed = new EmbedBuilder()
          .setColor('#FF4500')
          .setTitle(E.bot + E.bot + __tr(' Ghost Ping مكتشف!'))
          .setDescription(__tr("تم حذف رسالة تحتوي على ذكر في <#{0}>", { 0: (message.channel.id) }))
          .addFields(
            { name: E.user + E.user + __tr(' المرسل'), value: `<@${message.author.id}> (${message.author.tag})`, inline: true },
            { name: E.textchannels + E.textchannels + __tr(' الروم'), value: `<#${message.channel.id}>`, inline: true },
            { name: E.fun + E.fun + __tr(' تم ذكر'), value: [
              ...mentionedUsers.map(u => `<@${u.id}>`),
              ...mentionedRoles.map(r => `<@&${r.id}>`)
            ].join(', ') || 'غير معروف', inline: false },
            { name: E.logs + E.logs + __tr(' محتوى الرسالة'), value: message.content ? (message.content.length > 800 ? message.content.substring(0, 800) + '...' : message.content) : __tr('*غير متوفر*'), inline: false }
          )
          .setTimestamp()
          .setFooter({ text: 'Nebula Security • Anti-Ghost-Ping' });

        alertCh.send({ embeds: [ghostEmbed] }).catch(() => {});
        return; // لا ترسل لوق الحذف العادي إذا كان Ghost Ping
      }
    }

    // --- لوق الرسائل المحذوفة العادية: عبر نظام السجلات الموحد (events/logs/messageLog.js) ---
    // لا نرسل هنا لتفادي التكرار — معالج messageLog يراعي مفاتيح الداشبورد والقنوات.
    return;
  }
};
