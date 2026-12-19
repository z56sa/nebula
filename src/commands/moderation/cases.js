const { tr: __tr } = require('../../utils/textI18n');
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const db = require('../../database');
const caseService = require('../../services/caseService');
const moderationCenter = require('../../services/moderationCenter');
const { resolveAccess } = require('../../services/modAccess');
const { getGuildLang, t } = require('../../utils/lang');

const ACTION_CHOICES = [
  { name: 'All actions', value: 'all' },
  { name: 'Timeout', value: 'timeout' },
  { name: 'Ban', value: 'ban' },
  { name: 'Kick', value: 'kick' },
  { name: 'Warning', value: 'warn' },
  { name: 'Unban', value: 'unban' },
  { name: 'Note', value: 'note' },
];

function accessFor(member, guildId) {
  try { return resolveAccess(member, db.getGuildSettings(guildId)); } catch (e) { return { isStaff: false, isRecordAdmin: false }; }
}

function notFound(lang, no) {
  return t(lang, 'moderation.ui.case_not_found', { no });
}

async function recordMemberNote(guild, targetUser, text, author, lang) {
  const created = caseService.recordCase(db.db, {
    guildId: guild.id,
    action: 'note',
    targetId: targetUser.id,
    moderatorId: author.id,
    moderatorTag: author.tag,
    targetTag: targetUser.tag,
    reason: text,
    details: 'member-note',
    settings: db.getGuildSettings(guild.id),
  });
  return created;
}

module.exports = {
  name: 'cases',
  description: __tr('سجل حالات الإشراف — لوحة تفاعلية، بحث، ملاحظات وإحصائيات'),
  aliases: ['الحالات', 'سجل_الحالات'],
  data: new SlashCommandBuilder()
    .setName('cases')
    .setDescription('Moderation records center: cases, history, search, notes and stats')
    .addSubcommand(sub => sub.setName('panel').setDescription('Open the interactive moderation records dashboard'))
    .addSubcommand(sub => sub.setName('view').setDescription('Show a member full moderation history')
      .addUserOption(opt => opt.setName('target').setDescription('The member').setRequired(true))
      .addIntegerOption(opt => opt.setName('page').setDescription('History page (default 1)').setMinValue(1).setRequired(false)))
    .addSubcommand(sub => sub.setName('browse').setDescription('Browse moderation records with filters')
      .addStringOption(opt => opt.setName('action').setDescription('Filter by action type').setRequired(false).addChoices(...ACTION_CHOICES))
      .addIntegerOption(opt => opt.setName('page').setDescription('Page number (default 1)').setMinValue(1).setRequired(false)))
    .addSubcommand(sub => sub.setName('case').setDescription('Inspect a single case by number')
      .addIntegerOption(opt => opt.setName('number').setDescription('Case number').setRequired(true).setMinValue(1)))
    .addSubcommand(sub => sub.setName('edit').setDescription('Edit a case reason (record administrators only)')
      .addIntegerOption(opt => opt.setName('number').setDescription('Case number').setRequired(true).setMinValue(1))
      .addStringOption(opt => opt.setName('reason').setDescription('New reason').setRequired(true)))
    .addSubcommand(sub => sub.setName('note').setDescription('Add an internal note to a case (staff)')
      .addIntegerOption(opt => opt.setName('number').setDescription('Case number').setRequired(true).setMinValue(1))
      .addStringOption(opt => opt.setName('text').setDescription('Internal note').setRequired(true)))
    .addSubcommand(sub => sub.setName('search').setDescription('Search members and records by ID or name (staff)')
      .addStringOption(opt => opt.setName('query').setDescription('Member ID or name').setRequired(true)))
    .addSubcommand(sub => sub.setName('addnote').setDescription('Add a permanent member note as its own case (staff)')
      .addUserOption(opt => opt.setName('target').setDescription('The member').setRequired(true))
      .addStringOption(opt => opt.setName('text').setDescription('The note').setRequired(true))),

  async execute(interaction) {
    const lang = getGuildLang(interaction.guild?.id);
    const access = accessFor(interaction.member, interaction.guild?.id);
    const isStaff = access.isStaff;
    const noPerm = () => interaction.reply({ content: t(lang, 'moderation.cases.no_perm'), flags: 64 });
    const sub = interaction.options.getSubcommand();

    if (sub === 'panel') return moderationCenter.openPanel(interaction, lang);

    if (sub === 'view') {
      const target = interaction.options.getUser('target');
      if (!isStaff && target.id !== interaction.user.id) return noPerm();
      const page = Math.max(0, (interaction.options.getInteger('page') || 1) - 1);
      return interaction.reply(moderationCenter.historyPayload(lang, interaction.guild.id, target.id, target.tag, page, access));
    }

    if (sub === 'browse') {
      if (!isStaff) return noPerm();
      const action = interaction.options.getString('action') || 'all';
      const page = Math.max(0, (interaction.options.getInteger('page') || 1) - 1);
      return interaction.reply(moderationCenter.browsePayload(lang, interaction.guild.id, action, page));
    }

    if (sub === 'case') {
      const no = interaction.options.getInteger('number');
      const c = caseService.getCase(db.db, interaction.guild.id, no);
      if (!c) return interaction.reply({ content: notFound(lang, no), flags: 64 });
      if (!isStaff && c.target_id !== interaction.user.id) return noPerm();
      return interaction.reply(moderationCenter.casePayload(lang, c, access));
    }

    if (sub === 'edit') {
      if (!access.isRecordAdmin) return interaction.reply({ content: t(lang, 'moderation.ui.permission_edit_only'), flags: 64 });
      const no = interaction.options.getInteger('number');
      const reason = interaction.options.getString('reason');
      const updated = caseService.editCase(db.db, interaction.guild.id, no, { reason }, { id: interaction.user.id, tag: interaction.user.tag });
      if (!updated) return interaction.reply({ content: notFound(lang, no), flags: 64 });
      try { caseService.logDashboardAction(db.db, interaction.guild.id, interaction.user.id, interaction.user.tag, 'case.edit', updated.target_id, 'case#' + no + ' reason'); } catch (e) {}
      return interaction.reply(Object.assign({ content: t(lang, 'moderation.cases.edit_done', { no }), flags: 64 }, moderationCenter.casePayload(lang, updated, access)));
    }

    if (sub === 'note') {
      if (!isStaff) return noPerm();
      const no = interaction.options.getInteger('number');
      const text = interaction.options.getString('text');
      const updated = caseService.appendCaseNote(db.db, interaction.guild.id, no, text, interaction.user.id);
      if (!updated) return interaction.reply({ content: notFound(lang, no), flags: 64 });
      try { caseService.logDashboardAction(db.db, interaction.guild.id, interaction.user.id, interaction.user.tag, 'case.note', updated.target_id, 'case#' + no); } catch (e) {}
      return interaction.reply(Object.assign({ content: t(lang, 'moderation.cases.note_done', { no }), flags: 64 }, moderationCenter.casePayload(lang, updated, access)));
    }

    if (sub === 'search') {
      if (!isStaff) return noPerm();
      return moderationCenter.openSearch(interaction, interaction.options.getString('query'), lang);
    }

    if (sub === 'addnote') {
      if (!isStaff) return noPerm();
      const target = interaction.options.getUser('target');
      const text = interaction.options.getString('text');
      const created = await recordMemberNote(interaction.guild, target, text, interaction.user, lang);
      if (!created) return interaction.reply({ content: t(lang, 'moderation.ui.note_failed'), flags: 64 });
      try { caseService.logDashboardAction(db.db, interaction.guild.id, interaction.user.id, interaction.user.tag, 'case.note', target.id, 'case#' + created.case_no); } catch (e) {}
      return interaction.reply(Object.assign({ content: t(lang, 'moderation.ui.note_saved', { no: created.case_no }), flags: 64 }, moderationCenter.casePayload(lang, created, access)));
    }
  },

  async executePrefix(message, args) {
    const lang = getGuildLang(message.guild?.id);
    const access = accessFor(message.member, message.guild?.id);
    const isStaff = access.isStaff;
    const sub = String(args[0] || '').toLowerCase();

    if (!sub || sub === 'panel' || sub === 'لوحة' || sub === 'مركز') {
      return moderationCenter.sendPanel(message, lang);
    }

    if (sub === 'view' || sub === 'history' || sub === 'سجل') {
      let target = message.mentions.users.first() || null;
      if (!target && args[1] && /^\d{15,25}$/.test(args[1])) {
        target = await message.client.users.fetch(args[1]).catch(() => null);
        if (!target) return message.reply(t(lang, 'moderation.ui.target_not_found'));
      }
      if (!target) target = message.author;
      if (!isStaff && target.id !== message.author.id) return message.reply(t(lang, 'moderation.cases.no_perm'));
      const page = Math.max(0, (parseInt(args[2], 10) || 1) - 1);
      return message.reply(moderationCenter.historyPayload(lang, message.guild.id, target.id, target.tag, page, access));
    }

    if (sub === 'browse' || sub === 'سجلات') {
      if (!isStaff) return message.reply(t(lang, 'moderation.cases.no_perm'));
      const action = moderationCenter.ACTIONS.includes(args[1]) ? args[1] : 'all';
      const page = Math.max(0, (parseInt(args[2], 10) || 1) - 1);
      return message.reply(moderationCenter.browsePayload(lang, message.guild.id, action, page));
    }

    if (sub === 'stats' || sub === 'إحصائيات') {
      if (!isStaff) return message.reply(t(lang, 'moderation.cases.no_perm'));
      return message.reply(moderationCenter.statsPayload(lang, message.guild.id));
    }

    if (sub === 'staff' || sub === 'طاقم') {
      if (!isStaff) return message.reply(t(lang, 'moderation.cases.no_perm'));
      return message.reply(moderationCenter.staffPayload(lang, message.guild.id));
    }

    if (sub === 'search' || sub === 'بحث') {
      if (!isStaff) return message.reply(t(lang, 'moderation.cases.no_perm'));
      return moderationCenter.sendSearch(message, args.slice(1).join(' ').trim(), lang);
    }

    if (sub === 'addnote' || sub === 'ملاحظة') {
      if (!isStaff) return message.reply(t(lang, 'moderation.cases.no_perm'));
      const target = message.mentions.users.first() ||
        (args[1] && /^\d{15,25}$/.test(args[1]) ? await message.client.users.fetch(args[1]).catch(() => null) : null);
      const text = args.slice(target ? 2 : 1).join(' ').trim();
      if (!target || !text) return message.reply(t(lang, 'moderation.ui.note_required'));
      const created = await recordMemberNote(message.guild, target, text, message.author, lang);
      if (!created) return message.reply(t(lang, 'moderation.ui.note_failed'));
      return message.reply(Object.assign({ content: t(lang, 'moderation.ui.note_saved', { no: created.case_no }) }, moderationCenter.casePayload(lang, created, access)));
    }

    if (sub === 'edit' || sub === 'تعديل') {
      if (!access.isRecordAdmin) return message.reply(t(lang, 'moderation.ui.permission_edit_only'));
      const no = parseInt(args[1], 10);
      const reason = args.slice(2).join(' ').trim();
      if (!no || !reason) return message.reply(t(lang, 'moderation.cases.usage'));
      const updated = caseService.editCase(db.db, message.guild.id, no, { reason }, { id: message.author.id, tag: message.author.tag });
      if (!updated) return message.reply(notFound(lang, no));
      try { caseService.logDashboardAction(db.db, message.guild.id, message.author.id, message.author.tag, 'case.edit', updated.target_id, 'case#' + no + ' reason'); } catch (e) {}
      return message.reply(Object.assign({ content: t(lang, 'moderation.cases.edit_done', { no }) }, moderationCenter.casePayload(lang, updated, access)));
    }

    if (sub === 'note' || sub === 'ملاحظه') {
      if (!isStaff) return message.reply(t(lang, 'moderation.cases.no_perm'));
      const no = parseInt(args[1], 10);
      const text = args.slice(2).join(' ').trim();
      if (!no || !text) return message.reply(t(lang, 'moderation.cases.usage'));
      const updated = caseService.appendCaseNote(db.db, message.guild.id, no, text, message.author.id);
      if (!updated) return message.reply(notFound(lang, no));
      return message.reply(Object.assign({ content: t(lang, 'moderation.cases.note_done', { no }) }, moderationCenter.casePayload(lang, updated, access)));
    }

    const no = parseInt(sub, 10);
    if (no > 0) {
      const c = caseService.getCase(db.db, message.guild.id, no);
      if (!c) return message.reply(notFound(lang, no));
      if (!isStaff && c.target_id !== message.author.id) return message.reply(t(lang, 'moderation.cases.no_perm'));
      return message.reply(moderationCenter.casePayload(lang, c, access));
    }
    return message.reply(t(lang, 'moderation.cases.usage'));
  },
};
