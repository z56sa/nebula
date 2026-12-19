const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const { sendServerLog } = require('../../utils/serverLogger');
const { AuditLogEvent } = require('discord.js');
const { getAuditActor } = require('../../utils/auditActor');

module.exports = [
  {
    name: 'channelCreate',
    async execute(channel) {
      if (!channel.guild) return;
      const typeNames = { 0: 'نصية', 2: 'صوتية', 4: 'فئة', 5: 'إعلانات', 13: 'منصة Stage', 15: 'منتدى' };
      const actor = await getAuditActor(channel.guild, AuditLogEvent.ChannelCreate, channel.id);
      await sendServerLog(channel.guild, 'channel_create', 'channels', {
        title: E.plus + E.plus + __tr(' إنشاء قناة'),
        desc: __tr(`تم إنشاء قناة جديدة`),
        actor,
        fields: [
          { name: E.pin + E.pin + __tr(' القناة'), value: `<#${channel.id}> (${channel.name})`, inline: true },
          { name: E.folder + E.folder + ' النوع', value: typeNames[channel.type] || 'أخرى', inline: true },
          { name: E.user + E.user + __tr(' الأيدي'), value: channel.id, inline: true }
        ]
      });
    }
  },
  {
    name: 'channelDelete',
    async execute(channel) {
      if (!channel.guild) return;
      const actor = await getAuditActor(channel.guild, AuditLogEvent.ChannelDelete, channel.id);
      await sendServerLog(channel.guild, 'channel_delete', 'channels', {
        title: E.trash + E.trash + __tr(' حذف قناة'),
        desc: __tr(`تم حذف قناة`),
        actor,
        fields: [
          { name: E.pin + E.pin + __tr(' اسم القناة'), value: channel.name, inline: true },
          { name: E.user + E.user + __tr(' الأيدي'), value: channel.id, inline: true }
        ]
      });
    }
  },
  {
    name: 'channelUpdate',
    async execute(oldChannel, newChannel) {
      if (!newChannel.guild) return;
      const changes = [];
      if (oldChannel.name !== newChannel.name) changes.push(`الاسم: \`${oldChannel.name}\` → \`${newChannel.name}\``);
      if (oldChannel.topic !== newChannel.topic) changes.push(`الموضوع: ${oldChannel.topic || 'لا يوجد'} → ${newChannel.topic || 'لا يوجد'}`);
      if (oldChannel.nsfw !== newChannel.nsfw) changes.push(`NSFW: ${oldChannel.nsfw ? 'نعم' : 'لا'} → ${newChannel.nsfw ? 'نعم' : 'لا'}`);
      if (oldChannel.rateLimitPerUser !== newChannel.rateLimitPerUser) changes.push(`بطيء المحادثة: ${oldChannel.rateLimitPerUser}ث → ${newChannel.rateLimitPerUser}ث`);
      if (!changes.length) return;
      const actor = await getAuditActor(newChannel.guild, AuditLogEvent.ChannelUpdate, newChannel.id);
      await sendServerLog(newChannel.guild, 'channel_update', 'channels', {
        title: E.edit + E.edit + __tr(' تعديل قناة'),
        desc: __tr("تم تعديل قناة **{0}**", { 0: (newChannel.name) }),
        actor,
        fields: [
          { name: E.pin + E.pin + __tr(' القناة'), value: `<#${newChannel.id}>`, inline: true },
          { name: E.applications + E.applications + __tr(' التغييرات'), value: changes.join('\n'), inline: false }
        ]
      });
      // ✅ صلاحيات الروم: مقارنة منفصلة بسجل مستقل
      try {
        const oldPerms = JSON.stringify([...(oldChannel.permissionOverwrites?.cache?.values() || [])].map(o => [o.id, o.allow.bitfield.toString(), o.deny.bitfield.toString()]).sort());
        const newPerms = JSON.stringify([...(newChannel.permissionOverwrites?.cache?.values() || [])].map(o => [o.id, o.allow.bitfield.toString(), o.deny.bitfield.toString()]).sort());
        if (oldPerms !== newPerms) {
          const permsActor = await getAuditActor(newChannel.guild, AuditLogEvent.ChannelOverwriteUpdate, newChannel.id);
          await sendServerLog(newChannel.guild, 'channel_perms_update', 'channels', {
            title: E.lock + E.lock + __tr(' صلاحيات الروم'),
            desc: __tr("تم تعديل صلاحيات قناة **{0}**", { 0: (newChannel.name) }),
            actor: permsActor,
            fields: [{ name: E.pin + E.pin + __tr(' القناة'), value: `<#${newChannel.id}>`, inline: true }]
          });
        }
      } catch {}
    }
  },
  {
    name: 'threadCreate',
    async execute(thread) {
      if (!thread.guild) return;
      const actor = await getAuditActor(thread.guild, AuditLogEvent.ChannelCreate, thread.id);
      await sendServerLog(thread.guild, 'thread_create', 'channels', {
        title: E.textchannels + E.textchannels + __tr(' إنشاء ثريد'),
        desc: __tr(`تم إنشاء ثريد جديد`),
        actor,
        fields: [
          { name: E.textchannels + E.textchannels + __tr(' الثريد'), value: `<#${thread.id}> (${thread.name})`, inline: true },
          { name: E.pin + E.pin + __tr(' القناة الأصلية'), value: thread.parentId ? `<#${thread.parentId}>` : __tr('غير معروف'), inline: true }
        ]
      });
    }
  },
  {
    name: 'threadDelete',
    async execute(thread) {
      if (!thread.guild) return;
      const actor = await getAuditActor(thread.guild, AuditLogEvent.ChannelDelete, thread.id);
      await sendServerLog(thread.guild, 'thread_delete', 'channels', {
        title: E.trash + E.trash + __tr(' حذف ثريد'),
        desc: __tr(`تم حذف ثريد`),
        actor,
        fields: [
          { name: E.textchannels + E.textchannels + __tr(' اسم الثريد'), value: thread.name, inline: true },
          { name: E.pin + E.pin + __tr(' القناة الأصلية'), value: thread.parentId ? `<#${thread.parentId}>` : __tr('غير معروف'), inline: true }
        ]
      });
    }
  },
  {
    name: 'threadUpdate',
    async execute(oldThread, newThread) {
      if (!newThread.guild) return;
      const changes = [];
      if (oldThread.name !== newThread.name) changes.push(`الاسم: \`${oldThread.name}\` → \`${newThread.name}\``);
      if (oldThread.archived !== newThread.archived) changes.push(newThread.archived ? 'تمت أرشفة الثريد' : 'تم إلغاء أرشفة الثريد');
      if (oldThread.locked !== newThread.locked) changes.push(newThread.locked ? 'تم قفل الثريد' : 'تم فتح الثريد');
      if (oldThread.rateLimitPerUser !== newThread.rateLimitPerUser) changes.push(`بطيء المحادثة: ${oldThread.rateLimitPerUser}ث → ${newThread.rateLimitPerUser}ث`);
      if (!changes.length) return;
      const actor = await getAuditActor(newThread.guild, AuditLogEvent.ChannelUpdate, newThread.id);
      await sendServerLog(newThread.guild, 'thread_update', 'channels', {
        title: E.edit + E.edit + __tr(' تعديل ثريد'),
        desc: __tr("تم تعديل ثريد **{0}**", { 0: (newThread.name) }),
        actor,
        fields: [
          { name: E.textchannels + E.textchannels + __tr(' الثريد'), value: `<#${newThread.id}>`, inline: true },
          { name: E.applications + E.applications + __tr(' التغييرات'), value: changes.join('\n'), inline: false }
        ]
      });
    }
  }
];
