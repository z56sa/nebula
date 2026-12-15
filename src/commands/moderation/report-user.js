const E = require('../../utils/emojis');
const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder } = require('discord.js');
const { submitTrustReport } = require('../../utils/trustShield');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('report-user')
    .setDescription('رفع بلاغ احتيال أو تخريب ضد مستخدم في شبكة السمعة')
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(opt => opt.setName('user').setDescription('المستخدم المُبلَّغ عنه').setRequired(true))
    .addStringOption(opt =>
      opt.setName('reason').setDescription('نوع المخالفة').setRequired(true).addChoices(
        { name: 'احتيال / نصب', value: 'احتيال / نصب' },
        { name: 'تخريب سيرفرات', value: 'تخريب سيرفرات' },
        { name: 'سبام روابط', value: 'سبام روابط' },
        { name: 'حسابات وهمية', value: 'حسابات وهمية' }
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
      .setTitle(E.mail + E.mail + ' تم رفع البلاغ للمراجعة')
      .setDescription(`تم تسجيل بلاغ ضد **${target.tag}** (\`${target.id}\`) بنجاح.\nلن تتأثر درجة الثقة عالمياً إلا بعد مراجعة الدليل واعتماده.`)
      .addFields(
        { name: 'المخالفة', value: reason, inline: true },
        { name: 'الحالة', value: 'قيد المراجعة ' + E.timeout + E.timeout, inline: true }
      );

    return interaction.reply({ embeds: [embed], ephemeral: true });
  }
};
