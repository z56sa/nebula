const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder } = require('discord.js');
const db = require('../../database');
const config = require('../../config.json');
const { getGuildLang, t } = require('../../utils/lang');
const caseService = require('../../services/caseService');

async function fetchUserTag(client, id) {
  try {
    const user = client.users.cache.get(id) || await client.users.fetch(id);
    return user ? user.tag : null;
  } catch (e) { return null; }
}

function recordUnban(guildId, userId, moderator, reason, targetTag) {
  return caseService.recordCase(db.db, {
    guildId,
    action: 'unban',
    targetId: userId,
    moderatorId: moderator.id,
    moderatorTag: moderator.tag,
    targetTag,
    reason,
    settings: db.getGuildSettings(guildId),
  });
}

async function doUnbanOneInteraction(interaction, lang) {
  const userId = String(interaction.options.getString('userid') || '').trim();
  const reason = interaction.options.getString('reason') || t(lang, 'moderation.unban.default_reason');
  try {
    const targetTag = await fetchUserTag(interaction.client, userId);
    await interaction.guild.bans.remove(userId, t(lang, 'moderation.unban.audit_by', { tag: interaction.user.tag }));
    if (db.removeTempBan) db.removeTempBan(interaction.guild.id, userId);
    const created = recordUnban(interaction.guild.id, userId, interaction.user, reason, targetTag);

    const embed = new EmbedBuilder()
      .setColor(config.colors?.success || '#2ecc71')
      .setTitle(t(lang, 'moderation.unban.title'))
      .setDescription(t(lang, 'moderation.unban.desc', { id: userId }))
      .addFields(
        { name: t(lang, 'moderation.cases.field_reason'), value: String(reason).slice(0, 1024), inline: false },
        { name: t(lang, 'moderation.cases.field_case_id'), value: created ? `#${created.case_no}` : '—', inline: true }
      )
      .setFooter({ text: t(lang, 'moderation.unban.footer', { tag: interaction.user.tag }) })
      .setTimestamp();

    await interaction.reply({ embeds: [embed] });
  } catch {
    await interaction.reply({ content: t(lang, 'moderation.unban.fail'), flags: 64 });
  }
}

async function doUnbanAllInteraction(interaction, lang) {
  const limit = interaction.options.getInteger('limit') || 100;
  if (!interaction.guild.members.me.permissions.has(PermissionFlagsBits.BanMembers)) {
    return interaction.reply({ content: t(lang, 'moderation.unban.bulk_no_perm'), flags: 64 });
  }
  await interaction.deferReply({ flags: 64 });
  const bans = await interaction.guild.bans.fetch({ limit });
  if (!bans.size) {
    return interaction.editReply(t(lang, 'moderation.unban.bulk_empty'));
  }
  let unbanned = 0;
  let failed = 0;
  const reason = t(lang, 'moderation.unban.bulk_reason', { tag: interaction.user.tag });
  for (const [userId] of bans) {
    if (unbanned >= limit) break;
    try {
      await interaction.guild.members.unban(userId, reason);
      if (db.removeTempBan) db.removeTempBan(interaction.guild.id, userId);
      recordUnban(interaction.guild.id, userId, interaction.user, reason, null);
      unbanned++;
    } catch {
      failed++;
    }
  }
  return interaction.editReply(t(lang, 'moderation.unban.bulk_result', { unbanned, failed }));
}

module.exports = {
  name: 'unban',
  description: __tr('إلغاء حظر عضو أو فك حظر جماعي من السيرفر'),
  aliases: ['انبان'],
  data: new SlashCommandBuilder()
    .setName('unban')
    .setDescription('Unban a member or bulk unban')
    .addSubcommand(sub =>
      sub.setName('user')
        .setDescription('Unban a member by ID')
        .addStringOption(opt => opt.setName('userid').setDescription('Banned member ID').setRequired(true))
        .addStringOption(opt => opt.setName('reason').setDescription('Reason for lifting the ban').setRequired(false)))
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
    if (interaction.options.getSubcommand() === 'all') return doUnbanAllInteraction(interaction, lang);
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
        return message.reply(t(lang, 'moderation.unban.bulk_no_perm'));
      }
      const bans = await message.guild.bans.fetch({ limit }).catch(() => null);
      if (!bans || !bans.size) return message.reply(t(lang, 'moderation.unban.bulk_empty'));
      let unbanned = 0, failed = 0;
      const reason = t(lang, 'moderation.unban.bulk_reason', { tag: message.author.tag });
      for (const [uid] of bans) {
        if (unbanned >= limit) break;
        try {
          await message.guild.members.unban(uid, reason);
          if (db.removeTempBan) db.removeTempBan(message.guild.id, uid);
          recordUnban(message.guild.id, uid, message.author, reason, null);
          unbanned++;
        } catch { failed++; }
      }
      return message.reply(t(lang, 'moderation.unban.bulk_result', { unbanned, failed }));
    }
    const userId = args[0];
    if (!userId) return message.reply(t(lang, 'moderation.unban.prefix_usage'));

    try {
      const reason = args.slice(1).join(' ').trim() || t(lang, 'moderation.unban.default_reason');
      const targetTag = await fetchUserTag(message.client, userId);
      await message.guild.bans.remove(userId, t(lang, 'moderation.unban.audit_by', { tag: message.author.tag }));
      if (db.removeTempBan) db.removeTempBan(message.guild.id, userId);
      const created = recordUnban(message.guild.id, userId, message.author, reason, targetTag);
      const embed = new EmbedBuilder()
        .setColor(config.colors?.success || '#2ecc71')
        .setTitle(t(lang, 'moderation.unban.title'))
        .setDescription(t(lang, 'moderation.unban.desc', { id: userId }))
        .addFields(
          { name: t(lang, 'moderation.cases.field_reason'), value: String(reason).slice(0, 1024), inline: false },
          { name: t(lang, 'moderation.cases.field_case_id'), value: created ? `#${created.case_no}` : '—', inline: true }
        )
        .setFooter({ text: t(lang, 'moderation.unban.footer', { tag: message.author.tag }) })
        .setTimestamp();

      await message.reply({ embeds: [embed] });
    } catch {
      message.reply(t(lang, 'moderation.unban.prefix_fail'));
    }
  }
};
