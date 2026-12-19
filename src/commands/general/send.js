const { tr: __tr } = require('../../utils/textI18n');
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');
const { t } = require('../../utils/lang');

module.exports = {
  name: 'send',
  description: __tr('ارسال رسالة لروم محدد عن طريق البوت'),
  aliases: ['ارسل'],
  data: new SlashCommandBuilder()
    .setName('send')
    .setDescription(__tr('ارسال رسالة لروم محدد'))
    .addChannelOption(opt => opt.setName('channel').setDescription('الروم').addChannelTypes(ChannelType.GuildText).setRequired(true))
    .addStringOption(opt => opt.setName('message').setDescription('الرسالة').setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages),

  async execute(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.ManageMessages)) {
      return interaction.reply({ content: t(interaction.guild.id, 'general.say.no_perm'), flags: 64 });
    }
    const ch = interaction.options.getChannel('channel');
    const msg = interaction.options.getString('message');
    // 🔒 بدون منشن عابر (everyone/here/roles/users) + سقف طول يشبه ديسكورد
    await ch.send({ content: String(msg).slice(0, 2000), allowedMentions: { parse: [] } });
    return interaction.reply({ content: t(interaction.guild.id, 'general.send.sent'), flags: 64 });
  }
};
