const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const { sendServerLog } = require('../../utils/serverLogger');
const { AuditLogEvent } = require('discord.js');

module.exports = {
  name: 'guildMemberRemove',
  async execute(member) {
    const guild = member.guild;
    const user = member.user;

    let eventId = 'member_leave';
    let title = E.send + E.send + __tr(' خروج عضو');
    let desc = __tr("**{0}** غادر السيرفر", { 0: (user.tag) });
    let executor = null;

    try {
      await new Promise(r => setTimeout(r, 500));
      const auditLogs = await guild.fetchAuditLogs({ limit: 1, type: AuditLogEvent.MemberKick });
      const kickEntry = auditLogs.entries.first();
      if (kickEntry && kickEntry.target?.id === user.id && (Date.now() - kickEntry.createdTimestamp) < 5000) {
        eventId = 'member_kick';
        title = E.kick + E.kick + __tr(' طرد عضو');
        desc = __tr("**{0}** تم طرده من السيرفر", { 0: (user.tag) });
        executor = kickEntry.executor;
      }
    } catch (e) {}

    await sendServerLog(guild, eventId, 'members', {
      title,
      desc,
      fields: [
        { name: E.user + E.user + __tr(' العضو'), value: `${user.tag}`, inline: true },
        { name: E.user + E.user + __tr(' الأيدي'), value: user.id, inline: true },
        { name: E.moderation + E.moderation + __tr(' المنفذ'), value: executor ? `<@${executor.id}>` : 'N/A', inline: true },
        { name: E.members + E.members + __tr(' إجمالي الأعضاء'), value: `${guild.memberCount}`, inline: false }
      ],
      thumbnail: user.displayAvatarURL({ dynamic: true })
    });
  }
};
