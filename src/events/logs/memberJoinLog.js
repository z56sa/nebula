const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const { sendServerLog } = require('../../utils/serverLogger');

module.exports = {
  name: 'guildMemberAdd',
  async execute(member) {
    const guild = member.guild;
    const user = member.user;
    await sendServerLog(guild, 'member_join', 'members', {
      title: E.mail + E.mail + __tr(' عضو جديد انضم'),
      desc: __tr("**{0}** انضم للسيرفر", { 0: (user.tag) }),
      fields: [
        { name: E.user + E.user + __tr(' العضو'), value: `<@${user.id}> (${user.tag})`, inline: true },
        { name: E.user + E.user + __tr(' الأيدي'), value: user.id, inline: true },
        { name: E.calendar + E.calendar + __tr(' تاريخ إنشاء الحساب'), value: `<t:${Math.floor(user.createdTimestamp / 1000)}:R>`, inline: true },
        { name: E.members + E.members + __tr(' إجمالي الأعضاء'), value: `${guild.memberCount}`, inline: false }
      ],
      thumbnail: user.displayAvatarURL({ dynamic: true })
    });
  }
};
