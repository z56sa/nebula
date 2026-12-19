const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { getUserTrust } = require('../../utils/trustShield');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('trust')
    .setDescription(__tr('فحص موثوقية وسمعة عضو في شبكة الأمان العابرة للسيرفرات'))
    .addUserOption(opt => opt.setName('user').setDescription('العضو المراد فحصه').setRequired(false)),

  async execute(interaction) {
    const target = interaction.options.getUser('user') || interaction.user;
    const trust = getUserTrust(target.id);
    const createdTs = Math.floor(target.createdTimestamp / 1000);
    const ageDays = Math.floor((Date.now() - target.createdTimestamp) / 86400000);

    const colorMap = { 'آمن': '#10b981', 'متوسط': '#f59e0b', 'عالي': '#ef4444', 'حرج': '#991b1b' };
    const embed = new EmbedBuilder()
      .setColor(colorMap[trust.risk_level] || '#8b5cf6')
      .setTitle(__tr("{0} فحص السمعة والثقة: {1}", { 0: (E.shield), 1: (target.username) }))
      .setThumbnail(target.displayAvatarURL({ dynamic: true }))
      .addFields(
        { name: E.stats + E.stats + __tr(' درجة الثقة'), value: `\`${trust.trust_score}/100\``, inline: true },
        { name: E.warn + E.warn + __tr(' مستوى الخطورة'), value: `**${trust.risk_level}**`, inline: true },
        { name: E.warn + E.warn + __tr(' البلاغات المؤكدة'), value: `\`${trust.confirmed_reports}\``, inline: true },
        { name: E.calendar + E.calendar + __tr(' تاريخ إنشاء الحساب'), value: __tr("<t:{0}:D> ({1} يوم)", { 0: (createdTs), 1: (ageDays) }), inline: false }
      )
      .setFooter({ text: 'Nebula Global Trust & Scam Shield' })
      .setTimestamp();

    return interaction.reply({ embeds: [embed] });
  }
};
