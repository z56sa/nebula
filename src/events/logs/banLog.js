const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const { sendServerLog } = require('../../utils/serverLogger');
const { AuditLogEvent } = require('discord.js');

module.exports = [
  {
    name: 'guildBanAdd',
    async execute(ban) {
      const guild = ban.guild;
      const user = ban.user;
      let executor = null, reason = null;
      try {
        await new Promise(r => setTimeout(r, 500));
        const logs = await guild.fetchAuditLogs({ limit: 1, type: AuditLogEvent.MemberBanAdd });
        const entry = logs.entries.first();
        if (entry && entry.target?.id === user.id) { executor = entry.executor; reason = entry.reason; }
      } catch (e) {}
      await sendServerLog(guild, 'member_ban', 'members', {
        title: E.ban + E.ban + __tr(' حظر عضو'),
        desc: __tr("**{0}** تم حظره من السيرفر", { 0: (user.tag) }),
        fields: [
          { name: E.user + E.user + __tr(' العضو'), value: `${user.tag}`, inline: true },
          { name: E.user + E.user + __tr(' الأيدي'), value: user.id, inline: true },
          { name: E.moderation + E.moderation + __tr(' المنفذ'), value: executor ? `<@${executor.id}>` : __tr('غير معروف'), inline: true },
          { name: E.applications + E.applications + ' السبب', value: reason || 'لا يوجد سبب', inline: false }
        ],
        thumbnail: user.displayAvatarURL({ dynamic: true })
      });
    }
  },
  {
    name: 'guildBanRemove',
    async execute(ban) {
      const guild = ban.guild;
      const user = ban.user;
      let executor = null;
      try {
        await new Promise(r => setTimeout(r, 500));
        const logs = await guild.fetchAuditLogs({ limit: 1, type: AuditLogEvent.MemberBanRemove });
        const entry = logs.entries.first();
        if (entry && entry.target?.id === user.id) executor = entry.executor;
      } catch (e) {}
      await sendServerLog(guild, 'member_unban', 'members', {
        title: E.unlock + E.unlock + __tr(' فك حظر عضو'),
        desc: __tr("**{0}** تم فك حظره", { 0: (user.tag) }),
        fields: [
          { name: E.user + E.user + __tr(' العضو'), value: `${user.tag}`, inline: true },
          { name: E.user + E.user + __tr(' الأيدي'), value: user.id, inline: true },
          { name: E.moderation + E.moderation + __tr(' المنفذ'), value: executor ? `<@${executor.id}>` : __tr('غير معروف'), inline: true }
        ],
        thumbnail: user.displayAvatarURL({ dynamic: true })
      });
    }
  }
];
