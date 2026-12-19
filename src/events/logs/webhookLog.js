const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const { sendServerLog } = require('../../utils/serverLogger');
const { AuditLogEvent } = require('discord.js');

module.exports = {
  name: 'webhookUpdate',
  async execute(channel) {
    const guild = channel.guild;
    if (!guild) return;
    try {
      await new Promise(r => setTimeout(r, 600));
      const logs = await guild.fetchAuditLogs({ limit: 1 });
      const entry = logs.entries.first();
      if (!entry) return;

      let eventId, title;
      if (entry.action === AuditLogEvent.WebhookCreate) { eventId = 'webhook_create'; title = E.info + E.info + ' إنشاء ويب هوك'; }
      else if (entry.action === AuditLogEvent.WebhookDelete) { eventId = 'webhook_delete'; title = E.trash + E.trash + ' حذف ويب هوك'; }
      else if (entry.action === AuditLogEvent.WebhookUpdate) { eventId = 'webhook_update'; title = E.edit + E.edit + ' تعديل ويب هوك'; }
      else return;

      await sendServerLog(guild, eventId, 'integrations', {
        title,
        desc: __tr("{0} في <#{1}>", { 0: (title), 1: (channel.id) }),
        fields: [
          { name: E.pin + E.pin + __tr(' القناة'), value: `<#${channel.id}>`, inline: true },
          { name: E.moderation + E.moderation + __tr(' المنفذ'), value: entry.executor ? `<@${entry.executor.id}>` : __tr('غير معروف'), inline: true }
        ]
      });
    } catch (e) {}
  }
};
