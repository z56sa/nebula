const { tr: __tr, withLang } = require('../utils/textI18n');
const { EmbedBuilder } = require('discord.js');
const db = require('../database');

/**
 * Ticket SLA watcher — alerts the ticket log channel about open tickets
 * that exceeded the configured SLA response/claim time.
 */
class TicketSlaService {
  constructor(client) {
    this.client = client;
    this._interval = null;
    this.running = false;
    this._processing = new Set();
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._tick().catch(() => {});
    this._interval = setInterval(() => this._tick().catch(() => {}), 5 * 60 * 1000);
    console.log('[TicketSlaService] ✅ خدمة تنبيهات SLA للتذاكر تعمل (فحص كل 5 دقائق)');
  }

  stop() {
    if (this._interval) clearInterval(this._interval);
    this._interval = null;
    this.running = false;
  }

  async _tick() {
    if (!this.client) return;
    for (const guild of this.client.guilds.cache.values()) {
      await withLang(guild.id, async () => {
      try {
        const settings = db.getGuildSettings ? (db.getGuildSettings(guild.id) || {}) : {};
        const slaHours = Math.max(1, Number(settings.ticket_sla_hours) || 24);
        const claimHours = Math.max(1, Number(settings.ticket_sla_claim_hours) || 2);
        const logChannelId = settings.ticket_sla_channel || settings.ticket_log_channel || settings.log_channel;
        if (!logChannelId) return;
        const channel = guild.channels.cache.get(logChannelId) || await guild.channels.fetch(logChannelId).catch(() => null);
        if (!channel || !channel.isTextBased()) return;
        const candidates = db.getTicketSlaCandidates ? db.getTicketSlaCandidates(guild.id, Math.min(slaHours, claimHours) * 3600, 25) : [];
        for (const ticket of candidates) {
          if (this._processing.has(ticket.channel_id)) continue;
          const ageHours = Math.max(0, (Date.now() - Number(ticket.created_at || 0) * 1000) / 3600000);
          const stage = Number(ticket.sla_stage || 0);
          const breached = ageHours > slaHours && stage < 2;
          const unclaimedBreach = !ticket.claimed_by && ageHours > claimHours && stage < 1;
          if (!breached && !unclaimedBreach) continue;
          this._processing.add(ticket.channel_id);
          try {
            const supportRole = settings.support_role || settings.ticket_role || settings.staff_role;
            const reasons = [];
            if (ageHours > slaHours) reasons.push(__tr("تجاوزت مدة SLA ({0} ساعة)", { 0: (slaHours) }));
            if (!ticket.claimed_by && ageHours > claimHours) reasons.push(__tr("بدون استلام منذ أكثر من {0} ساعة", { 0: (claimHours) }));
            const embed = new EmbedBuilder()
              .setColor(breached ? '#ef4444' : '#f59e0b')
              .setTitle(__tr('⏱️ تنبيه SLA — تذكرة تحتاج متابعة'))
              .setDescription(__tr("التذكرة <#{0}> تجاوزت حدود الخدمة.", { 0: (ticket.channel_id) }))
              .addFields(
                { name: __tr('👤 صاحب التذكرة'), value: `<@${ticket.user_id}>`, inline: true },
                { name: __tr('🎫 رقم التذكرة'), value: String(ticket.ticket_number || ticket.id || '—'), inline: true },
                { name: __tr('⏳ العمر'), value: __tr("{0} ساعة", { 0: (ageHours.toFixed(1)) }), inline: true },
                { name: __tr('🔔 السبب'), value: reasons.join(' • '), inline: false }
              )
              .setTimestamp();
            const sent = await channel.send({
              content: supportRole ? __tr("<@&{0}> تذكرة تحتاج تدخل", { 0: (supportRole) }) : __tr('تذكرة تحتاج تدخل'),
              embeds: [embed]
            }).then(() => true).catch(() => false);
            if (sent && db.markTicketSlaAlerted) db.markTicketSlaAlerted(ticket.channel_id, (ageHours > slaHours) ? 2 : 1);
          } finally {
            this._processing.delete(ticket.channel_id);
          }
        }
      } catch (e) {}
      });
    }
  }
}

module.exports = TicketSlaService;
