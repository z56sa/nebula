const E = require('../../utils/emojis');
const { SlashCommandBuilder, PermissionFlagsBits, ChannelType } = require('discord.js');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('lockdown')
    .setDescription('وضع الطوارئ: قفل أو فتح جميع الرومات العامة')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption(opt =>
      opt.setName('mode').setDescription('تفعيل أو إيقاف').setRequired(true)
        .addChoices({ name: 'قفل (On)', value: 'on' }, { name: 'فتح (Off)', value: 'off' })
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
        ? `${E.warn} تم تفعيل **وضع الطوارئ (Lockdown)** وقفل **${count}** روم عام.`
        : `${E.success} تم إيقاف **وضع الطوارئ** وفتح **${count}** روم عام.`
    });
  }
};
