const E = require('../../utils/emojis');
const { sendServerLog } = require('../../utils/serverLogger');

module.exports = [
  {
    name: 'guildScheduledEventCreate',
    async execute(scheduledEvent) {
      if (!scheduledEvent.guild) return;
      await sendServerLog(scheduledEvent.guild, 'event_create', 'events', {
        title: E.plus + E.plus + ' إنشاء حدث',
        desc: `تم إنشاء حدث مجدول جديد`,
        fields: [
          { name: E.calendar + E.calendar + ' اسم الحدث', value: scheduledEvent.name, inline: true },
          { name: E.user + E.user + ' المنشئ', value: scheduledEvent.creator ? `<@${scheduledEvent.creator.id}>` : 'غير معروف', inline: true },
          { name: E.clock + E.clock + ' يبدأ في', value: scheduledEvent.scheduledStartAt ? `<t:${Math.floor(scheduledEvent.scheduledStartAt.getTime()/1000)}:F>` : 'غير محدد', inline: true }
        ]
      });
    }
  },
  {
    name: 'guildScheduledEventDelete',
    async execute(scheduledEvent) {
      if (!scheduledEvent.guild) return;
      await sendServerLog(scheduledEvent.guild, 'event_delete', 'events', {
        title: E.trash + E.trash + ' حذف حدث',
        desc: `تم حذف حدث مجدول`,
        fields: [
          { name: E.calendar + E.calendar + ' اسم الحدث', value: scheduledEvent.name, inline: true }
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
        const statusMap = { 1: 'مجدول', 2: 'نشط', 3: 'منتهي', 4: 'ملغي' };
        if (newEvent.status === 2) {
          await sendServerLog(newEvent.guild, 'event_start', 'events', {
            title: E.download + E.download + ' بدء حدث',
            desc: `بدأ الحدث **${newEvent.name}**`,
            fields: [{ name: E.calendar + E.calendar + ' الحدث', value: newEvent.name, inline: true }]
          });
          return;
        }
        if (newEvent.status === 3 || newEvent.status === 4) {
          await sendServerLog(newEvent.guild, 'event_end', 'events', {
            title: E.upload + E.upload + ' انتهاء حدث',
            desc: `انتهى الحدث **${newEvent.name}**`,
            fields: [{ name: E.calendar + E.calendar + ' الحدث', value: newEvent.name, inline: true }]
          });
          return;
        }
        changes.push(`الحالة: ${statusMap[oldEvent?.status] || oldEvent?.status} → ${statusMap[newEvent.status] || newEvent.status}`);
      }
      if (!changes.length) return;
      await sendServerLog(newEvent.guild, 'event_update', 'events', {
        title: E.edit + E.edit + ' تعديل حدث',
        desc: `تم تعديل حدث`,
        fields: [
          { name: E.calendar + E.calendar + ' الحدث', value: newEvent.name, inline: true },
          { name: E.applications + E.applications + ' التغييرات', value: changes.join('\n'), inline: false }
        ]
      });
    }
  },
  {
    name: 'guildScheduledEventUserAdd',
    async execute(scheduledEvent, user) {
      if (!scheduledEvent.guild) return;
      await sendServerLog(scheduledEvent.guild, 'event_user_interested', 'events', {
        title: E.download + E.download + ' اشتراك في حدث',
        desc: `**${user.tag}** أبدى اهتماماً بالحدث`,
        fields: [
          { name: E.user + E.user + ' العضو', value: `<@${user.id}>`, inline: true },
          { name: E.calendar + E.calendar + ' الحدث', value: scheduledEvent.name, inline: true }
        ],
        thumbnail: user.displayAvatarURL({ dynamic: true })
      });
    }
  }
];
