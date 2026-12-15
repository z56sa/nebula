const E = require('../../utils/emojis');
const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder } = require('discord.js');
const db = require('../../database');
const config = require('../../config.json');
const { getGuildLang, t } = require('../../utils/lang');
const caseService = require('../../services/caseService');

async function doUnbanOneInteraction(interaction, lang) {
  const userId = interaction.options.getString('userid');
  try {
    await interaction.guild.bans.remove(userId, t(lang, 'moderation.unban.audit_by', { tag: interaction.user.tag }));
    if (db.removeTempBan) db.removeTempBan(interaction.guild.id, userId);
    caseService.recordCase(db.db, { guildId: interaction.guild.id, action: 'unban', targetId: userId, moderatorId: interaction.user.id, reason: t(lang, 'moderation.unban.audit_by', { tag: interaction.user.tag }), settings: db.getGuildSettings(interaction.guild.id) });

    const embed = new EmbedBuilder()
      .setColor(config.colors.success)
      .setTitle(t(lang, 'moderation.unban.title'))
      .setDescription(t(lang, 'moderation.unban.desc', { id: userId }))
      .setFooter({ text: t(lang, 'moderation.unban.footer', { tag: interaction.user.tag }) })
      .setTimestamp();

    await interaction.reply({ embeds: [embed] });
  } catch {
    await interaction.reply({ content: t(lang, 'moderation.unban.fail'), flags: 64 });
  }
}

async function doUnbanAllInteraction(interaction) {
  const limit = interaction.options.getInteger('limit') || 100;
  if (!interaction.guild.members.me.permissions.has(PermissionFlagsBits.BanMembers)) {
    return interaction.reply({ content: E.error + E.error + ' I need the Ban Members permission to unban users.', ephemeral: true });
  }
  await interaction.deferReply({ ephemeral: true });
  const bans = await interaction.guild.bans.fetch({ limit });
  if (!bans.size) {
    return interaction.editReply(E.info + E.info + ' There are no banned users in this server.');
  }
  let unbanned = 0;
  let failed = 0;
  for (const [userId] of bans) {
    if (unbanned >= limit) break;
    try {
      await interaction.guild.members.unban(userId, `Bulk unban by ${interaction.user.tag}`);
      unbanned++;
    } catch {
      failed++;
    }
  }
  return interaction.editReply(`${E.success} **Unban All**: Unbanned **${unbanned}** users (Failed: ${failed}).`);
}

module.exports = {
  name: 'unban',
  description: 'إلغاء حظر عضو أو فك حظر جماعي من السيرفر',
  aliases: ['انبان'],
  data: new SlashCommandBuilder()
    .setName('unban')
    .setDescription('Unban a member or bulk unban')
    .addSubcommand(sub =>
      sub.setName('user')
        .setDescription('Unban a member by ID')
        .addStringOption(opt => opt.setName('userid').setDescription('Banned member ID').setRequired(true)))
    .addSubcommand(sub =>
      sub.setName('all')
        .setDescription('Bulk unban members from the server')
        .addIntegerOption(opt =>
          opt.setName('limit')
            .setDescription('Maximum number of users to unban (default 100, max 1000)')
            .setMinValue(1)
            .setMaxValue(1000)
            .setRequired(false)))
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers),

  async execute(interaction) {
    const lang = getGuildLang(interaction.guild?.id);
    if (!interaction.member.permissions.has(PermissionFlagsBits.BanMembers)) {
      return interaction.reply({ content: t(lang, 'moderation.unban.no_perm'), flags: 64 });
    }
    if (interaction.options.getSubcommand() === 'all') return doUnbanAllInteraction(interaction);
    return doUnbanOneInteraction(interaction, lang);
  },

  async executePrefix(message, args) {
    const lang = getGuildLang(message.guild?.id);
    if (!message.member.permissions.has(PermissionFlagsBits.BanMembers)) {
      return message.reply(t(lang, 'moderation.unban.prefix_no_perm'));
    }
    if (String((args && args[0]) || '').toLowerCase() === 'all') {
      const limit = Math.min(1000, Math.max(1, Number(args[1]) || 100));
      if (!message.guild.members.me.permissions.has(PermissionFlagsBits.BanMembers)) {
        return message.reply(E.error + E.error + ' I need the Ban Members permission to unban users.');
      }
      const bans = await message.guild.bans.fetch({ limit }).catch(() => null);
      if (!bans || !bans.size) return message.reply(E.info + E.info + ' There are no banned users in this server.');
      let unbanned = 0, failed = 0;
      for (const [uid] of bans) {
        if (unbanned >= limit) break;
        try { await message.guild.members.unban(uid, `Bulk unban by ${message.author.tag}`); unbanned++; }
        catch { failed++; }
      }
      return message.reply(`${E.success} **Unban All**: Unbanned **${unbanned}** users (Failed: ${failed}).`);
    }
    const userId = args[0];
    if (!userId) return message.reply(t(lang, 'moderation.unban.prefix_usage'));

    try {
      await message.guild.bans.remove(userId, t(lang, 'moderation.unban.audit_by', { tag: message.author.tag }));
      if (db.removeTempBan) db.removeTempBan(message.guild.id, userId);
      caseService.recordCase(db.db, { guildId: message.guild.id, action: 'unban', targetId: userId, moderatorId: message.author.id, reason: t(lang, 'moderation.unban.audit_by', { tag: message.author.tag }), settings: db.getGuildSettings(message.guild.id) });
      const embed = new EmbedBuilder()
        .setColor(config.colors.success)
        .setTitle(t(lang, 'moderation.unban.title'))
        .setDescription(t(lang, 'moderation.unban.desc', { id: userId }))
        .setFooter({ text: t(lang, 'moderation.unban.footer', { tag: message.author.tag }) })
        .setTimestamp();

      await message.reply({ embeds: [embed] });
    } catch {
      message.reply(t(lang, 'moderation.unban.prefix_fail'));
    }
  }
};
