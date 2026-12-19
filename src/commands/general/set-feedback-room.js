const { tr: __tr } = require('../../utils/textI18n');
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const db = require('../../database');
const { t } = require('../../utils/lang');

module.exports = {
  name: 'set-feedback-room',
  description: __tr('تحديد روم يتم فيه تحويل الرسائل لأراء'),
  aliases: ['تحديد-روم-الاراء'],


  async execute(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.ManageGuild)) {
      return interaction.reply({ content: t(interaction.guild.id, 'general.set-feedback-room.no_perm'), flags: 64 });
    }
    const channel = interaction.options.getChannel('channel');
    db.updateGuildSetting(interaction.guild.id, 'feedback_channel', channel.id);
    return interaction.reply({ content: t(interaction.guild.id, 'general.set-feedback-room.done') });
  }
};
