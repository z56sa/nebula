const { tr: __tr } = require('../utils/textI18n');
const { ContextMenuCommandBuilder, ApplicationCommandType, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const db = require('../database');
const { getGuildLang, t } = require('../utils/lang');

module.exports = {
  name: __tr('عرض الملف'),
  data: new ContextMenuCommandBuilder()
    .setName(__tr('عرض الملف'))
    .setType(ApplicationCommandType.User),

  async execute(interaction) {
    const lang = getGuildLang(interaction.guildId);
    const targetUser = interaction.targetUser;
    const member = interaction.targetMember || null;
    const none = t(lang, 'ctx.user.none');

    let balance = null, level = null;
    try {
      const row = db.db.prepare('SELECT coins, level FROM users WHERE user_id = ? AND guild_id = ?')
        .get(String(targetUser.id), String(interaction.guildId));
      if (row) { balance = Number(row.coins || 0); level = Number(row.level || 1); }
    } catch (e) {}

    let warnings = null;
    try {
      if (interaction.memberPermissions && interaction.memberPermissions.has(PermissionFlagsBits.ManageMessages)) {
        const rows = db.getWarnings ? db.getWarnings(interaction.guildId, targetUser.id) : [];
        warnings = Array.isArray(rows) ? rows.length : null;
      }
    } catch (e) {}

    let badgesText = none;
    try {
      const ids = db.getEquippedBadgeIds(targetUser.id) || [];
      if (ids.length) badgesText = ids.join(', ');
    } catch (e) {}

    const embed = new EmbedBuilder()
      .setColor('#9831f9')
      .setTitle(t(lang, 'ctx.user.title'))
      .setThumbnail(targetUser.displayAvatarURL({ size: 128 }) || null)
      .addFields(
        { name: t(lang, 'ctx.user.account_created'), value: '<t:' + Math.floor(targetUser.createdTimestamp / 1000) + ':R>', inline: true },
        { name: t(lang, 'ctx.user.joined'), value: member && member.joinedTimestamp ? '<t:' + Math.floor(member.joinedTimestamp / 1000) + ':R>' : none, inline: true },
        { name: t(lang, 'ctx.user.roles'), value: member ? String(Math.max(0, member.roles.cache.size - 1)) : none, inline: true }
      );
    if (balance !== null && level !== null) {
      embed.addFields(
        { name: t(lang, 'ctx.user.balance'), value: balance.toLocaleString('en-US'), inline: true },
        { name: t(lang, 'ctx.user.level'), value: String(level), inline: true }
      );
    }
    embed.addFields({ name: t(lang, 'ctx.user.badges'), value: badgesText.slice(0, 300), inline: true });
    if (warnings !== null) {
      embed.addFields({ name: t(lang, 'ctx.user.warnings'), value: String(warnings), inline: true });
    }
    return interaction.reply({ embeds: [embed], flags: 64 });
  },
};
