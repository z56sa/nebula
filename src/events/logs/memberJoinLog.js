const E = require('../../utils/emojis');
const { sendServerLog } = require('../../utils/serverLogger');

module.exports = {
  name: 'guildMemberAdd',
  async execute(member) {
    const guild = member.guild;
    const user = member.user;
    await sendServerLog(guild, 'member_join', 'members', {
      title: E.mail + E.mail + ' عضو جديد انضم',
      desc: `**${user.tag}** انضم للسيرفر`,
      fields: [
        { name: E.user + E.user + ' العضو', value: `<@${user.id}> (${user.tag})`, inline: true },
        { name: E.user + E.user + ' الأيدي', value: user.id, inline: true },
        { name: E.calendar + E.calendar + ' تاريخ إنشاء الحساب', value: `<t:${Math.floor(user.createdTimestamp / 1000)}:R>`, inline: true },
        { name: E.members + E.members + ' إجمالي الأعضاء', value: `${guild.memberCount}`, inline: false }
      ],
      thumbnail: user.displayAvatarURL({ dynamic: true })
    });
  }
};
