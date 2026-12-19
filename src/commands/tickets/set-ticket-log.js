const { tr: __tr } = require('../../utils/textI18n');
// وسيط بريفكس فقط: أمر السلاش /set-ticket-log دُمج داخل /set (ticket-log) لتحرير موضع من حد الـ100
const { PermissionFlagsBits } = require('discord.js');
const db = require('../../database');
const { getGuildLang, t } = require('../../utils/lang');

module.exports = {
  name: 'set-ticket-log',
  description: __tr('تحديد روم سجلات التذاكر'),
  aliases: ['لوق-تذاكر'],
  async executePrefix(message) {
    const lang = getGuildLang(message.guild.id);
    if (!message.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return message.reply(t(lang, 'tickets.common.no_admin'));
    }
    const ch = message.mentions.channels.first();
    if (!ch) return message.reply(t(lang, 'admin.setlogs.prefix_need_mention'));
    db.updateGuildSetting(message.guild.id, 'ticket_log_channel', ch.id);
    return message.reply(t(lang, 'tickets.setticketlog.success'));
  }
};
