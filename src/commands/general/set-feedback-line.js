const { tr: __tr } = require('../../utils/textI18n');
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const db = require('../../database');
const { t } = require('../../utils/lang');

module.exports = {
  name: 'set-feedback-line',
  description: __tr('تحديد خط لروم الآراء'),
  aliases: ['خط-الاراء'],


  async execute(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.ManageGuild)) {
      return interaction.reply({ content: t(interaction.guild.id, 'general.set-feedback-line.no_perm'), flags: 64 });
    }
    const line = interaction.options.getString('line');
    db.updateGuildSetting(interaction.guild.id, 'feedback_line', line);
    return interaction.reply({ content: t(interaction.guild.id, 'general.set-feedback-line.done') });
  }
};
