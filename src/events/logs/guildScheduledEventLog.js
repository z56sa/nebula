const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const { sendServerLog } = require('../../utils/serverLogger');

module.exports = [
  {
    name: 'guildScheduledEventCreate',
    async execute(scheduledEvent) {
      if (!scheduledEvent.guild) return;
      await sendServerLog(scheduledEvent.guild, 'event_create', 'events', {
        title: E.plus + E.plus + __tr(' إنشاء حدث'),
        desc: __tr(`تم إنشاء حدث مجدول جديد`),
        fields: [
          { name: E.calendar + E.calendar + __tr(' اسم الحدث'), value: scheduledEvent.name, inline: true },
          { name: E.user + E.user + __tr(' المنشئ'), value: scheduledEvent.creator ? `<@${scheduledEvent.creator.id}>` : __tr('غير معروف'), inline: true },
          { name: E.clock + E.clock + __tr(' يبدأ في'), value: scheduledEvent.scheduledStartAt ? `<t:${Math.floor(scheduledEvent.scheduledStartAt.getTime()/1000)}:F>` : __tr('غير محدد'), inline: true }
        ]
      });
    }
  },
  {
    name: 'guildScheduledEventDelete',
    async execute(scheduledEvent) {
      if (!scheduledEvent.guild) return;
      await sendServerLog(scheduledEvent.guild, 'event_delete', 'events', {
        title: E.trash + E.trash + __tr(' حذف حدث'),
        desc: __tr(`تم حذف حدث مجدول`),
        fields: [
          { name: E.calendar + E.calendar + __tr(' اسم الحدث'), value: scheduledEvent.name, inline: true }
        ]
      });
    }
  },
  {
    name: 'guildScheduledEventUpdate',
    async execute(oldEvent, newEvent) {
      if (!newEvent.guild) return;
      const changes = [];
      if (oldEvent?.name !== newEvent.name) changes.push(`الاسم: \`${oldEvent?.name}\` → \`${newEvent.name}\``);
      if (oldEvent?.status !== newEvent.status) {
        const statusMap = { 1: __tr('مجدول'), 2: __tr('نشط'), 3: __tr('منتهي'), 4: __tr('ملغي') };
        if (newEvent.status === 2) {
          await sendServerLog(newEvent.guild, 'event_start', 'events', {
            title: E.download + E.download + __tr(' بدء حدث'),
            desc: __tr("بدأ الحدث **{0}**", { 0: (newEvent.name) }),
            fields: [{ name: E.calendar + E.calendar + __tr(' الحدث'), value: newEvent.name, inline: true }]
          });
          return;
        }
        if (newEvent.status === 3 || newEvent.status === 4) {
          await sendServerLog(newEvent.guild, 'event_end', 'events', {
            title: E.upload + E.upload + __tr(' انتهاء حدث'),
            desc: __tr("انتهى الحدث **{0}**", { 0: (newEvent.name) }),
            fields: [{ name: E.calendar + E.calendar + __tr(' الحدث'), value: newEvent.name, inline: true }]
          });
          return;
        }
        changes.push(`الحالة: ${statusMap[oldEvent?.status] || oldEvent?.status} → ${statusMap[newEvent.status] || newEvent.status}`);
      }
      if (!changes.length) return;
      await sendServerLog(newEvent.guild, 'event_update', 'events', {
        title: E.edit + E.edit + __tr(' تعديل حدث'),
        desc: __tr(`تم تعديل حدث`),
        fields: [
          { name: E.calendar + E.calendar + __tr(' الحدث'), value: newEvent.name, inline: true },
          { name: E.applications + E.applications + __tr(' التغييرات'), value: changes.join('\n'), inline: false }
        ]
      });
    }
  },
  {
    name: 'guildScheduledEventUserAdd',
    async execute(scheduledEvent, user) {
      if (!scheduledEvent.guild) return;
      await sendServerLog(scheduledEvent.guild, 'event_user_interested', 'events', {
        title: E.download + E.download + __tr(' اشتراك في حدث'),
        desc: __tr("**{0}** أبدى اهتماماً بالحدث", { 0: (user.tag) }),
        fields: [
          { name: E.user + E.user + __tr(' العضو'), value: `<@${user.id}>`, inline: true },
          { name: E.calendar + E.calendar + __tr(' الحدث'), value: scheduledEvent.name, inline: true }
        ],
        thumbnail: user.displayAvatarURL({ dynamic: true })
      });
    }
  }
];
