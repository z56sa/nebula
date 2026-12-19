const { tr: __tr } = require('../../utils/textI18n');
// وسيط بريفكس فقط: أمر السلاش /set-protection-logs دُمج داخل /set (protection-logs) لتحرير موضع من حد الـ100
const { PermissionFlagsBits } = require('discord.js');
const db = require('../../database');
const { getGuildLang, t } = require('../../utils/lang');

module.exports = {
  name: 'set-protect-logs',
  description: __tr('تعيين روم لسجلات الحماية والنوك'),
  aliases: ['روم-سجلات-الحماية'],
  async executePrefix(message) {
    const lang = getGuildLang(message.guild.id);
    if (!message.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return message.reply(t(lang, 'admin.common.no_admin'));
    }
    const ch = message.mentions.channels.first();
    if (!ch) return message.reply(t(lang, 'admin.setlogs.prefix_need_mention'));
    db.updateGuildSetting(message.guild.id, 'antinuke_alert_channel', ch.id);
    db.updateGuildSetting(message.guild.id, 'antinuke_log_channel', ch.id);
    return message.reply(t(lang, 'admin.setprotectlogs.success'));
  }
};
