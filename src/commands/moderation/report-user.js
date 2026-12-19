const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder } = require('discord.js');
const { submitTrustReport } = require('../../utils/trustShield');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('report-user')
    .setDescription(__tr('رفع بلاغ احتيال أو تخريب ضد مستخدم في شبكة السمعة'))
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(opt => opt.setName('user').setDescription('المستخدم المُبلَّغ عنه').setRequired(true))
    .addStringOption(opt =>
      opt.setName('reason').setDescription(__tr('نوع المخالفة')).setRequired(true).addChoices(
        { name: __tr('احتيال / نصب'), value: 'احتيال / نصب' },
        { name: __tr('تخريب سيرفرات'), value: 'تخريب سيرفرات' },
        { name: __tr('سبام روابط'), value: 'سبام روابط' },
        { name: __tr('حسابات وهمية'), value: 'حسابات وهمية' }
      )
    )
    .addStringOption(opt => opt.setName('evidence').setDescription('رابط أو وصف الدليل').setRequired(true)),

  async execute(interaction) {
    const target = interaction.options.getUser('user');
    const reason = interaction.options.getString('reason');
    const evidence = interaction.options.getString('evidence');

    submitTrustReport({
      targetId: target.id,
      reporterId: interaction.user.id,
      guildId: interaction.guild.id,
      reason,
      evidence
    });

    const embed = new EmbedBuilder()
      .setColor('#8b5cf6')
      .setTitle(E.mail + E.mail + __tr(' تم رفع البلاغ للمراجعة'))
      .setDescription(__tr("تم تسجيل بلاغ ضد **{0}** (`{1}`) بنجاح.\nلن تتأثر درجة الثقة عالمياً إلا بعد مراجعة الدليل واعتماده.", { 0: (target.tag), 1: (target.id) }))
      .addFields(
        { name: __tr('المخالفة'), value: reason, inline: true },
        { name: __tr('الحالة'), value: __tr('قيد المراجعة ') + E.timeout + E.timeout, inline: true }
      );

    return interaction.reply({ embeds: [embed], ephemeral: true });
  }
};
