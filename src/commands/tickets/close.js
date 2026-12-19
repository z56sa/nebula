const { tr: __tr } = require('../../utils/textI18n');
const db = require('../../database');
const { PermissionFlagsBits } = require('discord.js');
const { getGuildLang, t } = require('../../utils/lang');

module.exports = {
  name: 'close',
  description: __tr('اغلاق التذكرة'),
  aliases: ['اغلاق'],

  async execute(interaction) {
    const lang = getGuildLang(interaction.guild.id);
    const ticket = db.getTicket ? db.getTicket(interaction.channel.id) : null;
    if (!ticket) return interaction.reply({ content: t(lang, 'tickets.common.not_in_ticket'), flags: 64 });

    // 🔒 بوابة: صاحب التذكرة أو طاقم الدعم فقط (نفس قواعد زر الإغلاق)
    const _s = db.getGuildSettings ? (db.getGuildSettings(interaction.guild.id) || {}) : {};
    const _sup = _s.support_role || _s.ticket_role || _s.staff_role;
    const _isStaff = interaction.member?.permissions?.has(PermissionFlagsBits.Administrator) ||
      interaction.member?.permissions?.has(PermissionFlagsBits.ManageChannels) ||
      (_sup && interaction.member?.roles?.cache?.has(_sup));
    const _isOwner = String(ticket.user_id) === String(interaction.user ? interaction.user.id : interaction.member?.user?.id);
    if (!_isStaff && !_isOwner) {
      return interaction.reply({ content: t(lang, 'tickets.common.owner_or_staff'), flags: 64 });
    }

    const closeReason = 'تم الإغلاق';
    if (db.closeTicket) db.closeTicket(interaction.channel.id, interaction.user.id, closeReason);
    let transcriptSave = null;
    try {
      const { generateHtmlTranscript } = require('../../utils/transcript');
      const tr = await generateHtmlTranscript(interaction.channel);
      if (tr && db.saveTranscript) {
        transcriptSave = db.saveTranscript(interaction.guild.id, interaction.channel.id, ticket.user_id, interaction.user.id, closeReason, tr.html);
      }
    } catch (e) {}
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
          reason: closeReason,
          created_at: ticket.created_at || null,
          closed_at: Math.floor(Date.now() / 1000),
          transcript_id: transcriptSave?.lastInsertRowid || null
        });
      }
    } catch (e) {}
    try { require('../../utils/achievements').evaluateAchievements(interaction.user.id, interaction.guild.id, { force: true }); } catch (e) {}
    await interaction.reply({ content: t(lang, 'tickets.close.closed') });
    setTimeout(() => { try { if (db.deleteTicket) db.deleteTicket(interaction.channel.id); } catch (e) {} interaction.channel.delete().catch(() => {}); }, 4000);
  }
};
