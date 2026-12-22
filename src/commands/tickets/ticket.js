const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
// Avoid stale hardcoded fallback URLs
const { getDashboardBaseUrl } = require('../../utils/publicUrls');

// ========================================================
// FILE: src/commands/tickets/ticket.js
// أوامر إدارة التذاكر المتقدمة (Close, Claim, Unclaim, Transfer, Transcript, Add, Remove)
// ========================================================
const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder } = require('discord.js');
const db = require('../../database');
const { generateHtmlTranscript } = require('../../utils/transcript');
const config = require('../../config.json');
const { getGuildLang, t } = require('../../utils/lang');

function isTicketRatingEnabled(settings) {
  if (!settings) return true;
  const v = settings.ticket_rating_enabled;
  if (v === undefined || v === null || v === '') return true;
  return !['0', 'false', 'off', 'no'].includes(String(v).toLowerCase()) && Number(v) !== 0;
}

module.exports = {
  name: 'ticket',
  description: __tr('إدارة التذكرة الحالية (إغلاق، استلام، نقل، سجل، إضافة/إزالة عضو)'),
  aliases: ['تذكرة', 'تكت'],
  data: new SlashCommandBuilder()
    .setName('ticket')
    .setDescription('Advanced ticket management commands')

    .addSubcommand(sub =>
      sub.setName('close')
        .setDescription('Close and save the current ticket transcript')

        .addStringOption(opt => opt.setName('reason').setDescription('Ticket close reason').setRequired(false))
    )
    .addSubcommand(sub =>
      sub.setName('claim')
        .setDescription('Claim the ticket as support staff')

    )
    .addSubcommand(sub =>
      sub.setName('unclaim')
        .setDescription('Unclaim the ticket and make it available to others')

    )
    .addSubcommand(sub =>
      sub.setName('transfer')
        .setDescription('Transfer the ticket to another support staff member')

        .addUserOption(opt => opt.setName('staff').setDescription('The staff member to transfer the ticket to').setRequired(true))
    )
    .addSubcommand(sub =>
      sub.setName('transcript')
        .setDescription('Generate and download the interactive transcript (HTML)')

    )
    .addSubcommand(sub =>
      sub.setName('add')
        .setDescription('Add a member to the current ticket')

        .addUserOption(opt => opt.setName('user').setDescription('The member to add').setRequired(true))
    )
    .addSubcommand(sub =>
      sub.setName('remove')
        .setDescription('Remove a member from the current ticket')

        .addUserOption(opt => opt.setName('user').setDescription('The member to remove').setRequired(true))
    )
    .addSubcommand(sub =>
      sub.setName('report')
        .setDescription('Staff performance report: closed tickets, claims and ratings')
        .addUserOption(opt => opt.setName('staff').setDescription('Filter by a specific staff member').setRequired(false))
        .addIntegerOption(opt => opt.setName('days').setDescription('Time window in days (default 30)').setMinValue(1).setMaxValue(365).setRequired(false))
    )
    .addSubcommand(sub =>
      sub.setName('archive')
        .setDescription('List archived tickets or download a saved HTML transcript')
        .setDescription('List archived tickets, search archives, or download a saved HTML transcript')
        .addStringOption(opt => opt.setName('ticket').setDescription('Archive ID or closed ticket channel ID').setRequired(false))
        .addStringOption(opt => opt.setName('search').setDescription('Search archived tickets by user, category, reason, channel or transcript text').setRequired(false))
        .addIntegerOption(opt => opt.setName('limit').setDescription('Number of archived tickets to list (default 10)').setMinValue(1).setMaxValue(50).setRequired(false))
    )
    .addSubcommand(sub =>
      sub.setName('sla')
        .setDescription('Show open tickets and SLA status for the support team')
        .addIntegerOption(opt => opt.setName('hours').setDescription('SLA response limit in hours (default 24)').setMinValue(1).setMaxValue(720).setRequired(false))
        .addIntegerOption(opt => opt.setName('claim_hours').setDescription('Unclaimed alert threshold in hours (default 2)').setMinValue(1).setMaxValue(720).setRequired(false))
        .addChannelOption(opt => opt.setName('channel').setDescription('Channel used for SLA alerts (default: ticket log channel)').setRequired(false))
    )
    .addSubcommand(sub =>
      sub.setName('canned-add')
        .setDescription('Add a canned response for support tickets')
        .addStringOption(opt => opt.setName('title').setDescription('Short name to recall this response').setRequired(true).setMaxLength(80))
        .addStringOption(opt => opt.setName('content').setDescription('Response text sent to the ticket').setRequired(true).setMaxLength(1800))
    )
    .addSubcommand(sub =>
      sub.setName('canned-remove')
        .setDescription('Remove a canned response')
        .addStringOption(opt => opt.setName('canned').setDescription('Canned response (choose from list)').setAutocomplete(true).setRequired(true))
    )
    .addSubcommand(sub =>
      sub.setName('canned-list')
        .setDescription('List saved canned responses')
    )
    .addSubcommand(sub =>
      sub.setName('canned-send')
        .setDescription('Send a canned response to the current channel or a chosen channel')
        .addStringOption(opt => opt.setName('canned').setDescription('Canned response (choose from list)').setAutocomplete(true).setRequired(true))
        .addChannelOption(opt => opt.setName('channel').setDescription('Channel to send the response in (default: current)').setRequired(false))
    )
    .addSubcommand(sub =>
      sub.setName('category-config')
        .setDescription('Configure a dropdown section: support role, category, label and enabled state')
        .addStringOption(opt => opt.setName('panel').setDescription('Ticket panel to configure').setAutocomplete(true).setRequired(true))
        .addStringOption(opt => opt.setName('section').setDescription('Section to edit').setRequired(true)
          .addChoices(
            { name: 'Section 1 (cat_1)', value: 'cat_1' },
            { name: 'Section 2 (cat_2)', value: 'cat_2' },
            { name: 'Section 3 (cat_3)', value: 'cat_3' },
            { name: 'Section 4 (cat_4)', value: 'cat_4' }
          ))
        .addRoleOption(opt => opt.setName('role').setDescription('Support role assigned to tickets from this section').setRequired(false))
        .addChannelOption(opt => opt.setName('category').setDescription('Discord category where tickets from this section open').setRequired(false))
        .addStringOption(opt => opt.setName('label').setDescription('Section label shown in the dropdown').setRequired(false).setMaxLength(80))
        .addStringOption(opt => opt.setName('emoji').setDescription('Section emoji').setRequired(false).setMaxLength(60))
        .addBooleanOption(opt => opt.setName('enabled').setDescription('Enable or disable this section').setRequired(false))
    ),

  async autocomplete(interaction) {
    try {
      const focused = interaction.options.getFocused(true);
      if (!focused) return interaction.respond([]);
      const q = String(focused.value || '').toLowerCase();
      const gid = interaction.guildId;
      let choices = [];
      if (focused.name === 'canned') {
        const rows = db.getCannedResponses ? db.getCannedResponses(gid, 25) : [];
        choices = rows.map(r => ({ name: `${r.title} (#${r.id})`.slice(0, 100), value: String(r.id) }));
      } else if (focused.name === 'panel') {
        const rows = db.getGuildTicketPanels ? db.getGuildTicketPanels(gid) : [];
        choices = (rows || []).slice(0, 25).map(p => ({ name: String(p.title || p.panel_id).slice(0, 100), value: String(p.panel_id) }));
      }
      return interaction.respond(choices.filter(c => c.name.toLowerCase().includes(q) || c.value.toLowerCase().includes(q)).slice(0, 25));
    } catch (e) {
      try { await interaction.respond([]); } catch (_) {}
    }
  },

  async execute(interaction, client) {
    const lang = getGuildLang(interaction.guild.id);
    const sub = interaction.options.getSubcommand();
    const settings = db.getGuildSettings(interaction.guild.id);
    const supportRoleId = settings.support_role || settings.ticket_role || settings.staff_role;
    const isStaff = interaction.member.permissions.has(PermissionFlagsBits.ManageChannels) ||
      interaction.member.permissions.has(PermissionFlagsBits.Administrator) ||
      (supportRoleId && interaction.member.roles.cache.has(supportRoleId));

    // Global ticket management subcommands do not require being inside a ticket channel.
    if (sub === 'report' || sub === 'archive' || sub === 'sla' || sub === 'canned-add' || sub === 'canned-remove' || sub === 'canned-list' || sub === 'canned-send' || sub === 'category-config') {
      if (!isStaff && !interaction.member.permissions.has(PermissionFlagsBits.ManageGuild)) {
        return interaction.reply({ content: t(lang, 'tickets.ticket.staff_only'), flags: 64 });
      }
      if (sub === 'report') return this.handleReport(interaction, lang);
      if (sub === 'archive') return this.handleArchive(interaction, lang);
      if (sub === 'sla') return this.handleSla(interaction, lang, settings);
      if (sub === 'canned-add') return this.handleCannedAdd(interaction, lang);
      if (sub === 'canned-remove') return this.handleCannedRemove(interaction, lang);
      if (sub === 'canned-list') return this.handleCannedList(interaction, lang);
      if (sub === 'canned-send') return this.handleCannedSend(interaction, lang);
      if (sub === 'category-config') return this.handleCategoryConfig(interaction, lang, settings);
    }

    const ticket = db.getTicket(interaction.channel.id);
    if (!ticket) {
      return interaction.reply({ content: t(lang, 'tickets.common.not_in_ticket_channel'), flags: 64 });
    }

    if (sub === 'close') {
      // 🔒 بوابة: صاحب التذكرة أو طاقم الدعم فقط (نفس قواعد زر الإغلاق)
      if (!isStaff && String(ticket.user_id) !== String(interaction.user.id)) {
        return interaction.reply({ content: t(lang, 'tickets.common.owner_or_staff'), flags: 64 });
      }
      const reason = interaction.options.getString('reason') || t(lang, 'tickets.ticket.default_reason');
      await interaction.deferReply().catch(() => {});

      db.closeTicket(interaction.channel.id, interaction.user.id, reason);
      if (db.recordStaffAction) {
        db.recordStaffAction(interaction.guild.id, interaction.user.id, 'ticket_close', ticket.user_id, reason);
      }
      try { require('../../utils/achievements').evaluateAchievements(interaction.user.id, interaction.guild.id, { force: true }); } catch (e) {}

      await interaction.editReply(t(lang, 'tickets.ticket.close_generating', { reason }));

      // توليد Transcript وحفظ أرشيف التذكرة (حتى لو فشل توليد HTML)
      const transcriptResult = await generateHtmlTranscript(interaction.channel).catch(() => null);
      let transcriptSaveId = null;
      if (transcriptResult) {
        const trSave = db.saveTranscript(interaction.guild.id, interaction.channel.id, ticket.user_id, interaction.user.id, reason, transcriptResult.html);
        transcriptSaveId = trSave?.lastInsertRowid || null;
      }
      try {
        if (db.archiveTicket) {
          db.archiveTicket({
            guild_id: interaction.guild.id,
            channel_id: interaction.channel.id,
            channel_name: interaction.channel.name,
            user_id: ticket.user_id,
            category: ticket.category || 'General',
            claimed_by: ticket.claimed_by || null,
            closed_by: interaction.user.id,
            reason,
            created_at: ticket.created_at || null,
            closed_at: Math.floor(Date.now() / 1000),
            transcript_id: transcriptSaveId
          });
        }
      } catch (e) {}
      if (transcriptResult) {
        const baseUrl = getDashboardBaseUrl();
        const webUrl = `${baseUrl}/transcript/${interaction.channel.id}`;

        // إرسال لقناة السجلات
        const logChannelId = settings.ticket_log_channel || settings.log_channel;
        if (logChannelId) {
          const logChannel = interaction.guild.channels.cache.get(logChannelId);
          // 🔒 (سد R7-3) فحص النوع + سقف السبب — سبب طويل غير محدود كان يفشل الإيمبد عند حد الحقل 1024 (فحسب API)
          // فيضيع إعلان الترانسكربت بصمت
          if (logChannel && logChannel.isTextBased()) {
            const _safeReason = String(reason || '—').slice(0, 400);
            const closeEmbed = new EmbedBuilder()
              .setColor(config.colors.danger || '#ef4444')
              .setTitle(t(lang, 'tickets.ticket.log_title'))
              .addFields(
                { name: t(lang, 'tickets.ticket.log_field_channel'), value: `\`${interaction.channel.name}\``, inline: true },
                { name: t(lang, 'tickets.ticket.log_field_owner'), value: `<@${ticket.user_id}>`, inline: true },
                { name: t(lang, 'tickets.ticket.log_field_closed_by'), value: `${interaction.user}`, inline: true },
                { name: t(lang, 'tickets.ticket.log_field_web'), value: t(lang, 'tickets.ticket.log_web_link', { url: webUrl }), inline: false },
                { name: t(lang, 'tickets.ticket.log_field_reason'), value: `\`${_safeReason}\``, inline: false }
              )
              .setTimestamp();
            await logChannel.send({ embeds: [closeEmbed], files: [transcriptResult.attachment] }).catch(() => {});
          }
        }

        // إرسال للمستخدم في الخاص مع أزرار التقييم — يحترم مفتاح ticket_rating_enabled
        try {
          const _ratingOn = isTicketRatingEnabled(settings);
          const user = _ratingOn ? await client.users.fetch(ticket.user_id).catch(() => null) : null;
          if (user) {
            const staffId = ticket.claimed_by || interaction.user.id;
            const rateEmbed = new EmbedBuilder()
              .setColor('#9333ea')
              .setTitle(t(lang, 'tickets.ticket.rate_title'))
              .setDescription(t(lang, 'tickets.ticket.rate_desc', { user: user.username, guild: interaction.guild.name, url: webUrl }))
              .setTimestamp();

            const ratingRow = new ActionRowBuilder().addComponents(
              new ButtonBuilder().setCustomId(`rate_ticket_1_${interaction.channel.id}_${staffId}_${interaction.guild.id}`).setLabel(E.star + E.star + ' 1').setStyle(ButtonStyle.Secondary),
              new ButtonBuilder().setCustomId(`rate_ticket_2_${interaction.channel.id}_${staffId}_${interaction.guild.id}`).setLabel(E.star + E.star + ' 2').setStyle(ButtonStyle.Secondary),
              new ButtonBuilder().setCustomId(`rate_ticket_3_${interaction.channel.id}_${staffId}_${interaction.guild.id}`).setLabel(E.star + E.star + ' 3').setStyle(ButtonStyle.Secondary),
              new ButtonBuilder().setCustomId(`rate_ticket_4_${interaction.channel.id}_${staffId}_${interaction.guild.id}`).setLabel(E.star + E.star + ' 4').setStyle(ButtonStyle.Primary),
              new ButtonBuilder().setCustomId(`rate_ticket_5_${interaction.channel.id}_${staffId}_${interaction.guild.id}`).setLabel(t(lang, 'tickets.ticket.rate_5')).setStyle(ButtonStyle.Success)
            );

            await user.send({ embeds: [rateEmbed], components: [ratingRow], files: [transcriptResult.attachment] }).catch(() => {});
          }
        } catch (e) {}
      }

      setTimeout(async () => {
        try {
          db.deleteTicket(interaction.channel.id);
          await interaction.channel.delete().catch(() => {});
        } catch (e) {}
      }, 5000);

    } else if (sub === 'claim') {
      if (!isStaff) return interaction.reply({ content: t(lang, 'tickets.ticket.staff_only'), flags: 64 });
      if (ticket.claimed_by) {
        return interaction.reply({ content: t(lang, 'tickets.ticket.already_claimed', { user: ticket.claimed_by }), flags: 64 });
      }

      db.claimTicket(interaction.channel.id, interaction.user.id);
      if (db.recordStaffAction) {
        db.recordStaffAction(interaction.guild.id, interaction.user.id, 'ticket_claim', ticket?.user_id || null, 'استلام تذكرة');
      }
      if (db.touchStaffShiftAction) db.touchStaffShiftAction(interaction.guild.id, interaction.user.id);
      await interaction.channel.permissionOverwrites.edit(interaction.user.id, {
        ViewChannel: true,
        SendMessages: true,
        AttachFiles: true,
        ReadMessageHistory: true
      }).catch(() => {});

      return interaction.reply({
        embeds: [new EmbedBuilder().setColor('#10b981').setDescription(t(lang, 'tickets.ticket.claimed', { user: interaction.user }))]
      });

    } else if (sub === 'unclaim') {
      if (!isStaff) return interaction.reply({ content: t(lang, 'tickets.ticket.staff_only'), flags: 64 });
      if (!ticket.claimed_by) {
        return interaction.reply({ content: t(lang, 'tickets.ticket.not_claimed'), flags: 64 });
      }

      db.unclaimTicket(interaction.channel.id);
      return interaction.reply({ content: t(lang, 'tickets.ticket.unclaimed', { user: interaction.user }) });

    } else if (sub === 'transfer') {
      if (!isStaff) return interaction.reply({ content: t(lang, 'tickets.ticket.staff_only'), flags: 64 });
      const targetUser = interaction.options.getUser('staff');

      db.transferTicket(interaction.channel.id, targetUser.id);
      await interaction.channel.permissionOverwrites.edit(targetUser.id, {
        ViewChannel: true,
        SendMessages: true,
        AttachFiles: true,
        ReadMessageHistory: true
      }).catch(() => {});

      return interaction.reply({
        embeds: [new EmbedBuilder().setColor('#3b82f6').setDescription(t(lang, 'tickets.ticket.transferred', { user: targetUser }))]
      });

    } else if (sub === 'transcript') {
      await interaction.deferReply().catch(() => {});
      const result = await generateHtmlTranscript(interaction.channel).catch(() => null);
      if (!result) {
        return interaction.editReply(t(lang, 'tickets.ticket.transcript_fail'));
      }
      return interaction.editReply({
        content: t(lang, 'tickets.ticket.transcript_done'),
        files: [result.attachment]
      });

    } else if (sub === 'add') {
      // 🔒 بوابة: طاقم الدعم فقط
      if (!isStaff) return interaction.reply({ content: t(lang, 'tickets.ticket.staff_only'), flags: 64 });
      await interaction.deferReply({ flags: 64 }).catch(() => { });
      const user = interaction.options.getUser('user');
      await interaction.channel.permissionOverwrites.edit(user.id, {
        ViewChannel: true,
        SendMessages: true,
        AttachFiles: true,
        ReadMessageHistory: true
      });
      await interaction.editReply(t(lang, 'tickets.ticket.added', { user }));
    } else if (sub === 'remove') {
      // 🔒 بوابة: طاقم الدعم فقط
      if (!isStaff) return interaction.reply({ content: t(lang, 'tickets.ticket.staff_only'), flags: 64 });
      await interaction.deferReply({ flags: 64 }).catch(() => { });
      const user = interaction.options.getUser('user');
      await interaction.channel.permissionOverwrites.delete(user.id);
      await interaction.editReply(t(lang, 'tickets.ticket.removed', { user }));
    }
  },

  async handleReport(interaction, lang) {
    await interaction.deferReply({ flags: 64 }).catch(() => {});
    const days = interaction.options.getInteger('days') || 30;
    const staffFilter = interaction.options.getUser('staff');
    let rows = [];
    try { rows = db.getTicketStaffReport(interaction.guild.id, days * 24 * 60 * 60); } catch (e) { rows = []; }
    if (staffFilter) rows = rows.filter(r => String(r.staffId) === String(staffFilter.id));
    if (!rows.length) {
      return interaction.editReply({ content: __tr('📊 لا توجد بيانات أداء مسجلة خلال هذه الفترة.') });
    }
    const lines = rows.slice(0, 25).map((r, i) => {
      const avg = r.ratings > 0 ? `${r.avgRating.toFixed(1)}/5 ⭐ (${r.ratings} تقييم)` : 'بدون تقييمات';
      return `**${i + 1}.** <@${r.staffId}> — 🎫 مغلقة: **${r.closed}** | مستلمة: **${r.claimed}** | تقييم: ${avg}`;
    }).join('\n');
    const embed = new EmbedBuilder()
      .setColor('#9333ea')
      .setTitle(__tr('📊 تقرير أداء طاقم الدعم'))
      .setDescription(lines)
      .addFields(
        { name: __tr('📅 الفترة'), value: __tr("آخر {0} يوم", { 0: (days) }), inline: true },
        { name: __tr('👥 عدد الموظفين'), value: String(rows.length), inline: true }
      )
      .setTimestamp();
    return interaction.editReply({ embeds: [embed] });
  },

  async handleArchive(interaction, lang) {
    await interaction.deferReply({ flags: 64 }).catch(() => {});
    const gid = interaction.guild.id;
    const ticketRef = interaction.options.getString('ticket');
    const search = interaction.options.getString('search');
    const limit = interaction.options.getInteger('limit') || 10;

    if (ticketRef) {
      let archive = null;
      try { archive = db.getTicketArchive ? db.getTicketArchive(gid, ticketRef) : null; } catch (e) {}
      let transcript = null;
      if (archive) {
        try { transcript = archive.transcript_id ? db.getTranscriptById(archive.transcript_id) : null; } catch (e) {}
        if (!transcript) { try { transcript = db.getTranscript(archive.channel_id); } catch (e) {} }
      } else {
        try {
          const tr = db.getTranscript(ticketRef);
          if (tr && String(tr.guild_id) === String(gid)) {
            transcript = tr;
            archive = { id: tr.id, channel_id: tr.channel_id, channel_name: tr.channel_id, user_id: tr.user_id, closed_by: tr.closed_by, reason: tr.reason, created_at_ts: tr.created_at, closed_at: tr.created_at };
          }
        } catch (e) {}
      }
      if (!archive && !transcript) {
        return interaction.editReply({ content: __tr('❌ لم يتم العثور على أرشيف أو سجل لهذه التذكرة.') });
      }
      const embed = new EmbedBuilder()
        .setColor('#9333ea')
        .setTitle(__tr('🗂️ أرشيف التذكرة'))
        .addFields(
          { name: '🆔 رقم الأرشيف', value: String(archive?.id || '—'), inline: true },
          { name: '📁 القناة', value: `\`${archive?.channel_name || archive?.channel_id || ticketRef}\``, inline: true },
          { name: __tr('👤 صاحب التذكرة'), value: archive?.user_id ? `<@${archive.user_id}>` : '—', inline: true },
          { name: __tr('🛠️ أغلقها'), value: archive?.closed_by ? `<@${archive.closed_by}>` : '—', inline: true },
          { name: __tr('📅 أغلق بتاريخ'), value: archive?.closed_at ? `<t:${Number(archive.closed_at)}:F>` : '—', inline: true },
          { name: '📝 السبب', value: String(archive?.reason || '—').slice(0, 1024), inline: false }
        )
        .setTimestamp();
      if (transcript?.html_content) {
        const buffer = Buffer.from(transcript.html_content, 'utf-8');
        const attachment = new AttachmentBuilder(buffer, { name: `transcript-${archive?.channel_name || archive?.channel_id || 'ticket'}.html` });
        return interaction.editReply({ embeds: [embed], files: [attachment] });
      }
      return interaction.editReply({ embeds: [embed] });
    }

    // 🔎 Sprint 2: البحث في أرشيف التذاكر (user / category / reason / channel / transcript text)
    if (search && String(search).trim()) {
      const q = String(search).trim();
      let results = [];
      try { results = db.searchTicketArchives ? db.searchTicketArchives(gid, q, limit) : []; } catch (e) { results = []; }
      if (!results.length) {
        return interaction.editReply({ content: t(lang, 'tickets.archive.search_empty', { query: q }) });
      }
      const lines = results.map(a => {
        const reason = a.reason ? `\n  ↳ ${String(a.reason).slice(0, 120)}` : '';
        return `• **#${a.id}** \`${a.channel_name || a.channel_id}\` — <@${a.user_id}> — ${a.category || 'General'} — ${a.closed_by ? `<@${a.closed_by}>` : '—'} — <t:${Number(a.closed_at || a.created_at_ts || 0)}:R>${reason}`;
      }).join('\n');
      const embed = new EmbedBuilder()
        .setColor('#9333ea')
        .setTitle(t(lang, 'tickets.archive.search_title', { query: q }))
        .setDescription(lines.slice(0, 4000))
        .setFooter({ text: t(lang, 'tickets.archive.search_footer', { count: results.length, query: q }) })
        .setTimestamp();
      return interaction.editReply({ embeds: [embed] });
    }

    let archives = [];
    try { archives = db.getTicketArchives ? db.getTicketArchives(gid, limit) : []; } catch (e) {}
    if (!archives.length) {
      let transcripts = [];
      try { transcripts = db.getGuildTranscripts ? db.getGuildTranscripts(gid, limit) : []; } catch (e) {}
      if (!transcripts.length) return interaction.editReply({ content: __tr('🗂️ لا يوجد أرشيف تذاكر محفوظ بعد.') });
      const lines = transcripts.map(t => `• \`${t.channel_id}\` — <@${t.user_id}> — <t:${Number(t.created_at)}:R>`).join('\n');
      return interaction.editReply({ embeds: [new EmbedBuilder().setColor('#9333ea').setTitle(__tr('🗂️ سجلات التذاكر (HTML)')).setDescription(lines.slice(0, 4000)).setFooter({ text: __tr('استخدم /ticket archive ticket:<channel_id> لتحميل النسخة HTML') })] });
    }
    const lines = archives.map(a => `• **#${a.id}** \`${a.channel_name || a.channel_id}\` — <@${a.user_id}> — أغلقها ${a.closed_by ? `<@${a.closed_by}>` : '—'} — <t:${Number(a.closed_at || a.created_at_ts)}:R>`).join('\n');
    const embed = new EmbedBuilder()
      .setColor('#9333ea')
      .setTitle(__tr('🗂️ أرشيف التذاكر المغلقة'))
      .setDescription(lines.slice(0, 4000))
      .setFooter({ text: __tr("آخر {0} تذكرة — استخدم /ticket archive ticket:<id> لتحميل HTML", { 0: (archives.length) }) })
      .setTimestamp();
    return interaction.editReply({ embeds: [embed] });
  },

  async handleSla(interaction, lang, settings) {
    const gid = interaction.guild.id;
    const cfgHours = interaction.options.getInteger('hours');
    const cfgClaimHours = interaction.options.getInteger('claim_hours');
    const cfgChannel = interaction.options.getChannel('channel');
    if (cfgHours !== null || cfgClaimHours !== null || cfgChannel) {
      if (!interaction.member.permissions.has(PermissionFlagsBits.ManageGuild)) {
        return interaction.reply({ content: t(lang, 'tickets.ticket.staff_only'), flags: 64 });
      }
      const updates = {};
      if (cfgHours !== null) updates.ticket_sla_hours = cfgHours;
      if (cfgClaimHours !== null) updates.ticket_sla_claim_hours = cfgClaimHours;
      if (cfgChannel) updates.ticket_sla_channel = cfgChannel.id;
      try {
        if (db.updateGuildSettings) db.updateGuildSettings(gid, updates);
        else for (const [k, v] of Object.entries(updates)) db.setGuildSetting(gid, k, v);
      } catch (e) {}
      const merged = { ...(settings || {}), ...updates };
      const effSla = Math.max(1, Number(merged.ticket_sla_hours) || 24);
      const effClaim = Math.max(1, Number(merged.ticket_sla_claim_hours) || 2);
      const effChannel = merged.ticket_sla_channel || merged.ticket_log_channel || merged.log_channel;
      return interaction.reply({
        content: `✅ تم تحديث إعدادات SLA — حد الاستجابة: **${effSla}** ساعة • حد الاستلام: **${effClaim}** ساعة • قناة التنبيهات: ${effChannel ? `<#${effChannel}>` : 'غير محددة'}`,
        flags: 64
      });
    }
    const slaHours = Math.max(1, Number(settings?.ticket_sla_hours) || 24);
    const claimHours = Math.max(1, Number(settings?.ticket_sla_claim_hours) || 2);
    let open = [];
    try { open = (db.getGuildTickets(gid, 100) || []).filter(t => t.status === 'open'); } catch (e) { open = []; }
    if (!open.length) {
      return interaction.reply({ content: __tr("✅ لا توجد تذاكر مفتوحة حالياً. (حد SLA: {0} ساعة)", { 0: (slaHours) }), flags: 64 });
    }
    const now = Math.floor(Date.now() / 1000);
    const lines = open.slice(0, 25).map(t => {
      const ageH = Math.max(0, (now - Number(t.created_at || now)) / 3600);
      const breach = ageH > slaHours ? '🔴 تجاوز SLA' : '🟢 ضمن SLA';
      const claimWarn = !t.claimed_by && ageH > claimHours ? ' ⚠️ بدون استلام' : '';
      return `• <#${t.channel_id}> — <@${t.user_id}> — ${ageH.toFixed(1)} ساعة — ${breach}${claimWarn}${t.claimed_by ? ` — <@${t.claimed_by}>` : ''}`;
    }).join('\n');
    const embed = new EmbedBuilder()
      .setColor('#f59e0b')
      .setTitle(__tr('⏱️ حالة SLA للتذاكر المفتوحة'))
      .setDescription(lines.slice(0, 4000))
      .setFooter({ text: __tr("حد الاستجابة {0} ساعة • حد الاستلام {1} ساعة", { 0: (slaHours), 1: (claimHours) }) })
      .setTimestamp();
    return interaction.reply({ embeds: [embed], flags: 64 });
  },

  // 💬 Canned Responses (الردود الجاهزة)
  async handleCannedAdd(interaction, lang) {
    const title = interaction.options.getString('title');
    const content = interaction.options.getString('content');
    const row = db.addCannedResponse ? db.addCannedResponse(interaction.guild.id, title, content, interaction.user.id) : null;
    if (!row) return interaction.reply({ content: t(lang, 'tickets.canned.add_failed'), flags: 64 });
    return interaction.reply({ content: t(lang, 'tickets.canned.added', { id: row.id, title: row.title }), flags: 64 });
  },

  async handleCannedRemove(interaction, lang) {
    const key = interaction.options.getString('canned');
    const removed = db.removeCannedResponse ? db.removeCannedResponse(interaction.guild.id, key) : false;
    if (!removed) return interaction.reply({ content: t(lang, 'tickets.canned.not_found'), flags: 64 });
    return interaction.reply({ content: t(lang, 'tickets.canned.removed', { key }), flags: 64 });
  },

  async handleCannedList(interaction, lang) {
    await interaction.deferReply({ flags: 64 }).catch(() => {});
    let rows = [];
    try { rows = db.getCannedResponses ? db.getCannedResponses(interaction.guild.id, 50) : []; } catch (e) { rows = []; }
    if (!rows.length) return interaction.editReply({ content: t(lang, 'tickets.canned.empty') });
    const lines = rows.map(r => `• **#${r.id}** \`${r.title}\` — ${String(r.content || '').replace(/\n+/g, ' ').slice(0, 120)}`).join('\n');
    const embed = new EmbedBuilder()
      .setColor('#9333ea')
      .setTitle(t(lang, 'tickets.canned.list_title'))
      .setDescription(lines.slice(0, 4000))
      .setFooter({ text: t(lang, 'tickets.canned.list_footer', { count: rows.length }) })
      .setTimestamp();
    return interaction.editReply({ embeds: [embed] });
  },

  async handleCannedSend(interaction, lang) {
    const key = interaction.options.getString('canned');
    const row = db.getCannedResponse ? db.getCannedResponse(interaction.guild.id, key) : null;
    if (!row) return interaction.reply({ content: t(lang, 'tickets.canned.not_found'), flags: 64 });
    const targetOpt = interaction.options.getChannel('channel');
    const target = targetOpt ? (interaction.guild.channels.cache.get(targetOpt.id) || await interaction.guild.channels.fetch(targetOpt.id).catch(() => null)) : interaction.channel;
    if (!target || !target.isTextBased || !target.isTextBased()) {
      return interaction.reply({ content: t(lang, 'tickets.canned.invalid_channel'), flags: 64 });
    }
    try {
      await target.send({ content: String(row.content).slice(0, 2000) });
    } catch (e) {
      return interaction.reply({ content: t(lang, 'tickets.canned.send_failed'), flags: 64 });
    }
    return interaction.reply({ content: t(lang, 'tickets.canned.sent', { id: row.id, title: row.title, channel: target.id }), flags: 64 });
  },

  // 🗂️ Category Config (تخصيص قسم في القائمة المنسدلة: رتبة/فئة/اسم/تفعيل)
  async handleCategoryConfig(interaction, lang, settings) {
    const panelId = interaction.options.getString('panel');
    const section = interaction.options.getString('section');
    let panel = null;
    try {
      panel = db.getTicketPanel ? db.getTicketPanel(panelId) : null;
      if (panel && String(panel.guild_id) !== String(interaction.guild.id)) panel = null;
    } catch (e) { panel = null; }
    if (!panel) return interaction.reply({ content: t(lang, 'tickets.category.panel_not_found'), flags: 64 });

    let cats = {};
    if (panel.categories_json) {
      try {
        const parsed = JSON.parse(panel.categories_json);
        if (Array.isArray(parsed)) parsed.forEach((c, i) => { cats['cat_' + (i + 1)] = c || {}; });
        else if (parsed && typeof parsed === 'object') cats = parsed;
      } catch (e) { cats = {}; }
    }
    const existing = (cats[section] && typeof cats[section] === 'object') ? { ...cats[section] } : {};

    const roleOpt = interaction.options.getRole('role');
    const categoryOpt = interaction.options.getChannel('category');
    const labelOpt = interaction.options.getString('label');
    const emojiOpt = interaction.options.getString('emoji');
    const enabledOpt = interaction.options.getBoolean('enabled');
    if (!roleOpt && !categoryOpt && labelOpt === null && emojiOpt === null && enabledOpt === null) {
      return interaction.reply({ content: t(lang, 'tickets.category.no_changes'), flags: 64 });
    }
    if (categoryOpt && categoryOpt.type !== 4) {
      return interaction.reply({ content: t(lang, 'tickets.category.invalid_category'), flags: 64 });
    }
    if (roleOpt) existing.role = roleOpt.id;
    if (categoryOpt) existing.category = categoryOpt.id;
    if (labelOpt !== null) existing.label = String(labelOpt).slice(0, 80);
    if (emojiOpt !== null) existing.emoji = String(emojiOpt).slice(0, 60);
    if (enabledOpt !== null) existing.enabled = enabledOpt;
    if (existing.enabled === undefined) existing.enabled = true;
    if (existing.description === undefined) existing.description = existing.desc || '';
    cats[section] = existing;

    const ok = db.updateTicketPanelCategories ? db.updateTicketPanelCategories(panel.panel_id, JSON.stringify(cats)) : false;
    if (!ok) return interaction.reply({ content: t(lang, 'tickets.category.save_failed'), flags: 64 });

    // مزامنة لوحة الداشبورد (guild_settings.ticket_panel_categories) بصيغة المصفوفة التي تتوقعها اللوحة
    try {
      const arr = Object.keys(cats).sort().map(k => {
        const c = cats[k] || {};
        return {
          label: String(c.label || k),
          desc: String(c.description || c.desc || ''),
          emoji: String(c.emoji || ''),
          enabled: c.enabled === false || c.enabled === 0 || c.enabled === '0' ? 0 : 1,
          role: c.role || '',
          category: c.category || ''
        };
      });
      if (db.setGuildSetting) db.setGuildSetting(interaction.guild.id, 'ticket_panel_categories', JSON.stringify(arr));
    } catch (e) {}

    const roleTxt = existing.role ? `<@&${existing.role}>` : '—';
    const catTxt = existing.category ? `<#${existing.category}>` : '—';
    const enabledTxt = (existing.enabled === false || existing.enabled === 0 || existing.enabled === '0') ? t(lang, 'tickets.category.disabled_state') : t(lang, 'tickets.category.enabled_state');
    const embed = new EmbedBuilder()
      .setColor('#9333ea')
      .setTitle(t(lang, 'tickets.category.updated_title'))
      .addFields(
        { name: t(lang, 'tickets.category.field_panel'), value: `\`${panel.title || panel.panel_id}\``, inline: true },
        { name: t(lang, 'tickets.category.field_section'), value: `\`${section}\``, inline: true },
        { name: t(lang, 'tickets.category.field_label'), value: String(existing.label || '—').slice(0, 200), inline: true },
        { name: t(lang, 'tickets.category.field_role'), value: roleTxt, inline: true },
        { name: t(lang, 'tickets.category.field_category'), value: catTxt, inline: true },
        { name: t(lang, 'tickets.category.field_enabled'), value: enabledTxt, inline: true }
      )
      .setTimestamp();
    return interaction.reply({ embeds: [embed], flags: 64 });
  },

  async executePrefix(message, args, client) {
    const lang = getGuildLang(message.guild.id);
    const ticket = db.getTicket(message.channel.id);
    if (!ticket) {
      return message.reply(t(lang, 'tickets.common.not_in_ticket_channel'));
    }

    const action = args[0]?.toLowerCase();
    const settings = db.getGuildSettings(message.guild.id);
    const supportRoleId = settings.support_role || settings.ticket_role || settings.staff_role;
    const isStaff = message.member.permissions.has(PermissionFlagsBits.ManageChannels) ||
      message.member.permissions.has(PermissionFlagsBits.Administrator) ||
      (supportRoleId && message.member.roles.cache.has(supportRoleId));

    if (action === 'close') {
      // 🔒 بوابة: صاحب التذكرة أو طاقم الدعم فقط
      if (!isStaff && String(ticket.user_id) !== String(message.author.id)) {
        return message.reply(t(lang, 'tickets.common.owner_or_staff'));
      }
      const reason = args.slice(1).join(' ') || t(lang, 'tickets.ticket.prefix_default_reason');
      await message.reply(t(lang, 'tickets.ticket.prefix_close_notice', { reason }));
      db.closeTicket(message.channel.id, message.author.id, reason);

      try { if (db.recordStaffAction) db.recordStaffAction(message.guild.id, message.author.id, 'ticket_close', ticket.user_id, reason); } catch (e) {}
      try { require('../../utils/achievements').evaluateAchievements(message.author.id, message.guild.id); } catch (e) {}
      const transcriptResult = await generateHtmlTranscript(message.channel).catch(() => null);
      let transcriptSaveId = null;
      if (transcriptResult) {
        const trSave = db.saveTranscript(message.guild.id, message.channel.id, ticket.user_id, message.author.id, reason, transcriptResult.html);
        transcriptSaveId = trSave?.lastInsertRowid || null;
      }
      try {
        if (db.archiveTicket) {
          db.archiveTicket({
            guild_id: message.guild.id,
            channel_id: message.channel.id,
            channel_name: message.channel.name,
            user_id: ticket.user_id,
            category: ticket.category || 'General',
            claimed_by: ticket.claimed_by || null,
            closed_by: message.author.id,
            reason,
            created_at: ticket.created_at || null,
            closed_at: Math.floor(Date.now() / 1000),
            transcript_id: transcriptSaveId
          });
        }
      } catch (e) {}

      setTimeout(async () => {
        try {
          db.deleteTicket(message.channel.id);
          await message.channel.delete().catch(() => {});
        } catch (err) {}
      }, 5000);

    } else if (action === 'claim') {
      if (!isStaff) return message.reply(t(lang, 'tickets.ticket.prefix_staff_only'));
      db.claimTicket(message.channel.id, message.author.id);
      if (db.recordStaffAction) {
        db.recordStaffAction(message.guild.id, message.author.id, 'ticket_claim', ticket?.user_id || null, 'استلام تذكرة');
      }
      if (db.touchStaffShiftAction) db.touchStaffShiftAction(message.guild.id, message.author.id);
      await message.channel.permissionOverwrites.edit(message.author.id, {
        ViewChannel: true,
        SendMessages: true,
        AttachFiles: true,
        ReadMessageHistory: true
      }).catch(() => {});
      message.reply(t(lang, 'tickets.ticket.prefix_claimed', { user: message.author }));

    } else if (action === 'unclaim') {
      if (!isStaff) return message.reply(t(lang, 'tickets.ticket.prefix_staff_only'));
      db.unclaimTicket(message.channel.id);
      message.reply(t(lang, 'tickets.ticket.prefix_unclaimed'));

    } else if (action === 'transfer') {
      if (!isStaff) return message.reply(t(lang, 'tickets.ticket.prefix_staff_only'));
      const user = message.mentions.users.first();
      if (!user) return message.reply(t(lang, 'tickets.ticket.prefix_need_staff_mention'));
      db.transferTicket(message.channel.id, user.id);
      await message.channel.permissionOverwrites.edit(user.id, {
        ViewChannel: true,
        SendMessages: true,
        AttachFiles: true,
        ReadMessageHistory: true
      }).catch(() => {});
      message.reply(t(lang, 'tickets.ticket.prefix_transferred', { user }));

    } else if (action === 'transcript') {
      const result = await generateHtmlTranscript(message.channel).catch(() => null);
      if (result) {
        message.reply({ content: t(lang, 'tickets.ticket.prefix_transcript_done'), files: [result.attachment] });
      } else {
        message.reply(t(lang, 'tickets.ticket.prefix_transcript_fail'));
      }

    } else if (action === 'add') {
      // 🔒 بوابة: طاقم الدعم فقط
      if (!isStaff) return message.reply(t(lang, 'tickets.ticket.prefix_staff_only'));
      const user = message.mentions.users.first();
      if (!user) return message.reply(t(lang, 'tickets.ticket.prefix_need_member_mention'));
      await message.channel.permissionOverwrites.edit(user.id, {
        ViewChannel: true,
        SendMessages: true,
        AttachFiles: true,
        ReadMessageHistory: true
      });
      await message.channel.send(t(lang, 'tickets.ticket.added', { user }));
    } else if (action === 'remove') {
      // 🔒 بوابة: طاقم الدعم فقط
      if (!isStaff) return message.reply(t(lang, 'tickets.ticket.prefix_staff_only'));
      const user = message.mentions.users.first();
      if (!user) return message.reply(t(lang, 'tickets.ticket.prefix_need_member_mention'));
      await message.channel.permissionOverwrites.delete(user.id);
      await message.channel.send(t(lang, 'tickets.ticket.removed', { user }));
    } else {
      message.reply(t(lang, 'tickets.ticket.prefix_usage'));
    }
  }
};
