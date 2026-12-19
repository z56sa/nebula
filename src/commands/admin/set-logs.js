const { tr: __tr } = require('../../utils/textI18n');
// وسيط بريفكس فقط: أمر السلاش /set-logs دُمج داخل /set (logs) لتحرير موضع من حد الـ100
const { PermissionFlagsBits } = require('discord.js');
const db = require('../../database');
const { getGuildLang, t } = require('../../utils/lang');

module.exports = {
  name: 'set-logs',
  description: __tr('تعيين روم لسجلات البوت الشاملة (Audit Logs)'),
  aliases: ['لوق', 'سجلات'],
  async executePrefix(message) {
    const lang = getGuildLang(message.guild.id);
    if (!message.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return message.reply(t(lang, 'admin.common.no_admin'));
    }
    const channel = message.mentions.channels.first();
    if (!channel) return message.reply(t(lang, 'admin.setlogs.prefix_need_mention'));
    db.updateGuildSetting(message.guild.id, 'log_channel', channel.id);
    message.reply(t(lang, 'admin.setlogs.set', { channel: channel.id }));
  }
};
