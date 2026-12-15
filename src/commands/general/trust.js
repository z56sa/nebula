const E = require('../../utils/emojis');
const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { getUserTrust } = require('../../utils/trustShield');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('trust')
    .setDescription('فحص موثوقية وسمعة عضو في شبكة الأمان العابرة للسيرفرات')
    .addUserOption(opt => opt.setName('user').setDescription('العضو المراد فحصه').setRequired(false)),

  async execute(interaction) {
    const target = interaction.options.getUser('user') || interaction.user;
    const trust = getUserTrust(target.id);
    const createdTs = Math.floor(target.createdTimestamp / 1000);
    const ageDays = Math.floor((Date.now() - target.createdTimestamp) / 86400000);

    const colorMap = { 'آمن': '#10b981', 'متوسط': '#f59e0b', 'عالي': '#ef4444', 'حرج': '#991b1b' };
    const embed = new EmbedBuilder()
      .setColor(colorMap[trust.risk_level] || '#8b5cf6')
      .setTitle(`${E.shield} فحص السمعة والثقة: ${target.username}`)
      .setThumbnail(target.displayAvatarURL({ dynamic: true }))
      .addFields(
        { name: E.stats + E.stats + ' درجة الثقة', value: `\`${trust.trust_score}/100\``, inline: true },
        { name: E.warn + E.warn + ' مستوى الخطورة', value: `**${trust.risk_level}**`, inline: true },
        { name: E.warn + E.warn + ' البلاغات المؤكدة', value: `\`${trust.confirmed_reports}\``, inline: true },
        { name: E.calendar + E.calendar + ' تاريخ إنشاء الحساب', value: `<t:${createdTs}:D> (${ageDays} يوم)`, inline: false }
      )
      .setFooter({ text: 'Nebula Global Trust & Scam Shield' })
      .setTimestamp();

    return interaction.reply({ embeds: [embed] });
  }
};
