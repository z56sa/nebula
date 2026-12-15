const E = require('../../utils/emojis');
const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder } = require('discord.js');
const db = require('../../database');
const caseService = require('../../services/caseService');
const { getGuildLang, t } = require('../../utils/lang');

const ACTION_COLORS = { warn: '#f39c12', timeout: '#e67e22', kick: '#e67e22', ban: '#e74c3c', unban: '#2ecc71' };

function actionLabel(lang, action) {
  return t(lang, 'moderation.cases.action_' + action) || action;
}

function caseEmbed(lang, c) {
  const embed = new EmbedBuilder()
    .setColor(ACTION_COLORS[c.action] || '#8b5cf6')
    .setTitle(t(lang, 'moderation.cases.case_title', { no: c.case_no }))
    .addFields(
      { name: t(lang, 'moderation.cases.field_action'), value: actionLabel(lang, c.action), inline: true },
      { name: t(lang, 'moderation.cases.field_target'), value: '<@' + c.target_id + '>', inline: true },
      { name: t(lang, 'moderation.cases.field_moderator'), value: c.moderator_id === 'AUTO' ? 'AUTO' : '<@' + c.moderator_id + '>', inline: true },
      { name: t(lang, 'moderation.cases.field_reason'), value: String(c.reason || '—').slice(0, 1024) },
      { name: t(lang, 'moderation.cases.field_time'), value: '<t:' + Math.floor((c.created_at || 0)) + ':R>', inline: true },
      { name: t(lang, 'moderation.cases.field_expires'), value: c.expires_at ? '<t:' + Math.floor(c.expires_at) + ':R>' : t(lang, 'moderation.cases.expires_never'), inline: true }
    )
    .setTimestamp(c.created_at ? new Date(Number(c.created_at) * 1000) : undefined);
  if (c.notes) embed.addFields({ name: t(lang, 'moderation.cases.field_notes'), value: String(c.notes).slice(0, 1024) });
  return embed;
}

function historyEmbed(lang, guildId, targetUser, limit) {
  const rows = caseService.userHistory(db.db, guildId, targetUser.id, limit);
  const embed = new EmbedBuilder().setColor('#8b5cf6')
    .setTitle(t(lang, 'moderation.cases.view_title', { tag: targetUser.tag }))
    .setThumbnail(targetUser.displayAvatarURL({ dynamic: true }));
  if (!rows.length) {
    embed.setDescription(t(lang, 'moderation.cases.view_empty', { tag: targetUser.tag }));
  } else {
    embed.setDescription(rows.map(c => t(lang, 'moderation.cases.view_row', {
      no: c.case_no, action: actionLabel(lang, c.action),
      ts: Math.floor((c.created_at || 0)), reason: String(c.reason || '—').slice(0, 200),
    })).join('\n\n'));
    embed.setFooter({ text: t(lang, 'moderation.cases.view_footer', { count: rows.length }) });
  }
  return embed;
}

function browseEmbed(lang, guildId, limit) {
  const { rows } = caseService.listCases(db.db, guildId, { limit });
  const embed = new EmbedBuilder().setColor('#8b5cf6')
    .setTitle(t(lang, 'moderation.cases.browse_title'));
  if (!rows.length) {
    embed.setDescription(t(lang, 'moderation.cases.browse_empty'));
  } else {
    embed.setDescription(rows.map(c => t(lang, 'moderation.cases.browse_row', {
      no: c.case_no, action: actionLabel(lang, c.action), target: c.target_id,
      ts: Math.floor((c.created_at || 0)), reason: String(c.reason || '—').slice(0, 160),
    })).join('\n\n'));
  }
  return embed;
}

module.exports = {
  name: 'cases',
  description: 'سجل حالات الإشراف — عرض وتفاصيل وتعديل',
  aliases: ['الحالات', 'سجل_الحالات'],
  data: new SlashCommandBuilder()
    .setName('cases')
    .setDescription('Moderation case records')
    .addSubcommand(sub => sub.setName('view').setDescription('Show a member moderation history')
      .addUserOption(opt => opt.setName('target').setDescription('The member').setRequired(true))
      .addIntegerOption(opt => opt.setName('limit').setDescription('Max cases (default 10)').setMinValue(1).setMaxValue(25).setRequired(false)))
    .addSubcommand(sub => sub.setName('browse').setDescription('Browse recent moderation cases')
      .addIntegerOption(opt => opt.setName('limit').setDescription('Max cases (default 10)').setMinValue(1).setMaxValue(25).setRequired(false)))
    .addSubcommand(sub => sub.setName('case').setDescription('Inspect a single case by number')
      .addIntegerOption(opt => opt.setName('number').setDescription('Case number').setRequired(true).setMinValue(1)))
    .addSubcommand(sub => sub.setName('edit').setDescription('Edit a case reason (staff)')
      .addIntegerOption(opt => opt.setName('number').setDescription('Case number').setRequired(true).setMinValue(1))
      .addStringOption(opt => opt.setName('reason').setDescription('New reason').setRequired(true)))
    .addSubcommand(sub => sub.setName('note').setDescription('Add an internal note to a case (staff)')
      .addIntegerOption(opt => opt.setName('number').setDescription('Case number').setRequired(true).setMinValue(1))
      .addStringOption(opt => opt.setName('text').setDescription('Internal note').setRequired(true))),

  async execute(interaction) {
    const lang = getGuildLang(interaction.guild?.id);
    const sub = interaction.options.getSubcommand();
    const isMod = interaction.member && interaction.member.permissions.has(PermissionFlagsBits.ModerateMembers);
    const noPerm = () => interaction.reply({ content: t(lang, 'moderation.cases.no_perm'), flags: 64 });

    if (sub === 'view') {
      const target = interaction.options.getUser('target');
      if (!isMod && target.id !== interaction.user.id) return noPerm();
      const limit = interaction.options.getInteger('limit') || 10;
      return interaction.reply({ embeds: [historyEmbed(lang, interaction.guild.id, target, limit)] });
    }
    if (sub === 'browse') {
      if (!isMod) return noPerm();
      const limit = interaction.options.getInteger('limit') || 10;
      return interaction.reply({ embeds: [browseEmbed(lang, interaction.guild.id, limit)] });
    }
    if (sub === 'case') {
      const no = interaction.options.getInteger('number');
      const c = caseService.getCase(db.db, interaction.guild.id, no);
      if (!c) return interaction.reply({ content: t(lang, 'moderation.cases.case_not_found', { no }), flags: 64 });
      if (!isMod && c.target_id !== interaction.user.id) return noPerm();
      return interaction.reply({ embeds: [caseEmbed(lang, c)] });
    }
    if (sub === 'edit') {
      if (!isMod) return noPerm();
      const no = interaction.options.getInteger('number');
      const reason = interaction.options.getString('reason');
      const updated = caseService.editCase(db.db, interaction.guild.id, no, { reason });
      if (!updated) return interaction.reply({ content: t(lang, 'moderation.cases.case_not_found', { no }), flags: 64 });
      return interaction.reply({ content: t(lang, 'moderation.cases.edit_done', { no }), flags: 64 });
    }
    if (sub === 'note') {
      if (!isMod) return noPerm();
      const no = interaction.options.getInteger('number');
      const text = interaction.options.getString('text');
      const updated = caseService.appendCaseNote(db.db, interaction.guild.id, no, text, interaction.user.id);
      if (!updated) return interaction.reply({ content: t(lang, 'moderation.cases.case_not_found', { no }), flags: 64 });
      return interaction.reply({ content: t(lang, 'moderation.cases.note_done', { no }), flags: 64 });
    }
  },

  async executePrefix(message, args) {
    const lang = getGuildLang(message.guild?.id);
    const isMod = message.member && message.member.permissions.has(PermissionFlagsBits.ModerateMembers);
    const sub = String(args[0] || '').toLowerCase();

    if (sub === 'view' || sub === 'history') {
      const target = message.mentions.users.first() || message.author;
      if (!isMod && target.id !== message.author.id) return message.reply(t(lang, 'moderation.cases.no_perm'));
      return message.reply({ embeds: [historyEmbed(lang, message.guild.id, target, 10)] });
    }
    if (sub === 'browse') {
      if (!isMod) return message.reply(t(lang, 'moderation.cases.no_perm'));
      return message.reply({ embeds: [browseEmbed(lang, message.guild.id, 10)] });
    }
    if (sub === 'edit') {
      if (!isMod) return message.reply(t(lang, 'moderation.cases.no_perm'));
      const no = parseInt(args[1], 10);
      const reason = args.slice(2).join(' ').trim();
      if (!no || !reason) return message.reply(t(lang, 'moderation.cases.usage'));
      const updated = caseService.editCase(db.db, message.guild.id, no, { reason });
      if (!updated) return message.reply(t(lang, 'moderation.cases.case_not_found', { no }));
      return message.reply(t(lang, 'moderation.cases.edit_done', { no }));
    }
    if (sub === 'note') {
      if (!isMod) return message.reply(t(lang, 'moderation.cases.no_perm'));
      const no = parseInt(args[1], 10);
      const text = args.slice(2).join(' ').trim();
      if (!no || !text) return message.reply(t(lang, 'moderation.cases.usage'));
      const updated = caseService.appendCaseNote(db.db, message.guild.id, no, text, message.author.id);
      if (!updated) return message.reply(t(lang, 'moderation.cases.case_not_found', { no }));
      return message.reply(t(lang, 'moderation.cases.note_done', { no }));
    }
    const no = parseInt(sub, 10);
    if (no > 0) {
      const c = caseService.getCase(db.db, message.guild.id, no);
      if (!c) return message.reply(t(lang, 'moderation.cases.case_not_found', { no }));
      if (!isMod && c.target_id !== message.author.id) return message.reply(t(lang, 'moderation.cases.no_perm'));
      return message.reply({ embeds: [caseEmbed(lang, c)] });
    }
    return message.reply(t(lang, 'moderation.cases.usage'));
  },
};
