const { tr: __tr } = require('../utils/textI18n');
const { ContextMenuCommandBuilder, ApplicationCommandType, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits } = require('discord.js');
const { getGuildLang, t } = require('../utils/lang');

module.exports = {
  name: __tr('فحص الرسالة'),
  data: new ContextMenuCommandBuilder()
    .setName(__tr('فحص الرسالة'))
    .setType(ApplicationCommandType.Message),

  async execute(interaction) {
    const lang = getGuildLang(interaction.guildId);
    const msg = interaction.targetMessage;
    const embed = new EmbedBuilder()
      .setColor('#9831f9')
      .setTitle(t(lang, 'ctx.message.title'))
      .addFields(
        { name: t(lang, 'ctx.message.author'), value: msg.author ? (msg.author.tag + '\n' + msg.author.id) : '-', inline: true },
        { name: t(lang, 'ctx.message.channel'), value: '<#' + msg.channelId + '>', inline: true },
        { name: t(lang, 'ctx.message.sent'), value: '<t:' + Math.floor(msg.createdTimestamp / 1000) + ':R>', inline: true },
        { name: t(lang, 'ctx.message.attachments'), value: String(msg.attachments ? msg.attachments.size : 0), inline: true },
        { name: t(lang, 'ctx.message.content'), value: (String(msg.content || '').trim() || t(lang, 'ctx.message.no_content')).slice(0, 800) }
      );
    const payload = { embeds: [embed], flags: 64 };
    try {
      if (interaction.memberPermissions && interaction.memberPermissions.has(PermissionFlagsBits.ManageMessages)) {
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setCustomId('ctx_delmsg_' + msg.id + '_' + msg.channelId)
            .setLabel(t(lang, 'ctx.message.delete_button'))
            .setStyle(ButtonStyle.Danger)
        );
        payload.components = [row];
      }
    } catch (e) {}
    return interaction.reply(payload);
  },
};
