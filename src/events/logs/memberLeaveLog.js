const E = require('../../utils/emojis');
const { sendServerLog } = require('../../utils/serverLogger');
const { AuditLogEvent } = require('discord.js');

module.exports = {
  name: 'guildMemberRemove',
  async execute(member) {
    const guild = member.guild;
    const user = member.user;

    let eventId = 'member_leave';
    let title = E.send + E.send + ' خروج عضو';
    let desc = `**${user.tag}** غادر السيرفر`;
    let executor = null;

    try {
      await new Promise(r => setTimeout(r, 500));
      const auditLogs = await guild.fetchAuditLogs({ limit: 1, type: AuditLogEvent.MemberKick });
      const kickEntry = auditLogs.entries.first();
      if (kickEntry && kickEntry.target?.id === user.id && (Date.now() - kickEntry.createdTimestamp) < 5000) {
        eventId = 'member_kick';
        title = E.kick + E.kick + ' طرد عضو';
        desc = `**${user.tag}** تم طرده من السيرفر`;
        executor = kickEntry.executor;
      }
    } catch (e) {}

    await sendServerLog(guild, eventId, 'members', {
      title,
      desc,
      fields: [
        { name: E.user + E.user + ' العضو', value: `${user.tag}`, inline: true },
        { name: E.user + E.user + ' الأيدي', value: user.id, inline: true },
        { name: E.moderation + E.moderation + ' المنفذ', value: executor ? `<@${executor.id}>` : 'N/A', inline: true },
        { name: E.members + E.members + ' إجمالي الأعضاء', value: `${guild.memberCount}`, inline: false }
      ],
      thumbnail: user.displayAvatarURL({ dynamic: true })
    });
  }
};
