const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('lockdown')
    .setDescription(__tr('وضع الطوارئ: قفل أو فتح جميع الرومات العامة'))
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption(opt =>
      opt.setName('mode').setDescription(__tr('تفعيل أو إيقاف')).setRequired(true)
        .addChoices({ name: __tr('قفل (On)'), value: 'on' }, { name: __tr('فتح (Off)'), value: 'off' })
    ),

  async execute(interaction) {
    await interaction.deferReply({ ephemeral: true });
    const mode = interaction.options.getString('mode');
    const lock = mode === 'on';
    const everyone = interaction.guild.roles.everyone;
    let count = 0;

    for (const [, ch] of interaction.guild.channels.cache) {
      if (ch.type === ChannelType.GuildText) {
        try {
          await ch.permissionOverwrites.edit(everyone, { SendMessages: lock ? false : null });
          count++;
        } catch {}
      }
    }

    return interaction.editReply({
      content: lock
        ? __tr("{0} تم تفعيل **وضع الطوارئ (Lockdown)** وقفل **{1}** روم عام.", { 0: (E.warn), 1: (count) })
        : __tr("{0} تم إيقاف **وضع الطوارئ** وفتح **{1}** روم عام.", { 0: (E.success), 1: (count) })
    });
  }
};
