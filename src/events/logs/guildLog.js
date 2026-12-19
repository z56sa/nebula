const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const { sendServerLog } = require('../../utils/serverLogger');
const { AuditLogEvent } = require('discord.js');
const { getAuditActor } = require('../../utils/auditActor');

module.exports = [
  {
    name: 'guildUpdate',
    async execute(oldGuild, newGuild) {
      const changes = [];

      if (oldGuild.name !== newGuild.name) {
        changes.push(__tr("الاسم: `{0}` → `{1}`", { 0: (oldGuild.name), 1: (newGuild.name) }));
      }
      if (oldGuild.icon !== newGuild.icon) {
        changes.push('تم تغيير أيقونة السيرفر');
      }
      if (oldGuild.banner !== newGuild.banner) {
        changes.push('تم تغيير بانر السيرفر');
      }
      if (oldGuild.vanityURLCode !== newGuild.vanityURLCode) {
        changes.push(`رابط الفانيتي: \`${oldGuild.vanityURLCode || 'لا يوجد'}\` → \`${newGuild.vanityURLCode || 'لا يوجد'}\``);
      }
      if (oldGuild.premiumTier !== newGuild.premiumTier) {
        eventId = newGuild.premiumTier > oldGuild.premiumTier ? 'server_boost_level_up' : 'server_boost_level_down';
        changes.push(`مستوى البوست: ${oldGuild.premiumTier} → ${newGuild.premiumTier}`);
      }
      if (!changes.length) return;

      const actor = await getAuditActor(newGuild, AuditLogEvent.GuildUpdate, null);
      await sendServerLog(newGuild, 'server_update', 'server', {
        title: E.edit + E.edit + __tr(' تعديل السيرفر'),
        desc: __tr("تم تعديل إعدادات السيرفر **{0}**", { 0: (newGuild.name) }),
        actor,
        fields: [
          { name: E.applications + E.applications + __tr(' التغييرات'), value: changes.join('\n'), inline: false }
        ],
        thumbnail: newGuild.iconURL({ dynamic: true })
      });
    }
  },
  {
    name: 'inviteCreate',
    async execute(invite) {
      if (!invite.guild) return;
      await sendServerLog(invite.guild, 'invite_create', 'invites', {
        title: E.plus + E.plus + __tr(' إنشاء دعوة'),
        desc: __tr(`تم إنشاء رابط دعوة جديد`),
        fields: [
          { name: E.invite + E.invite + __tr(' الرمز'), value: `\`${invite.code}\``, inline: true },
          { name: E.user + E.user + __tr(' المنشئ'), value: invite.inviter ? `<@${invite.inviter.id}>` : __tr('غير معروف'), inline: true },
          { name: E.clock + E.clock + __tr(' تنتهي بعد'), value: invite.maxAge ? __tr("{0} ساعة", { 0: (Math.floor(invite.maxAge / 3600)) }) : __tr('لا تنتهي'), inline: true },
          { name: E.logs + E.logs + ' الحد الأقصى للاستخدامات', value: `${invite.maxUses || 'لا يوجد'}`, inline: true }
        ]
      });
    }
  },
  {
    name: 'inviteDelete',
    async execute(invite) {
      if (!invite.guild) return;
      // الفاعل = من حذف الدعوة (سجل التدقيق) — المنشئ يبقى معروضاً
      const actor = await getAuditActor(invite.guild, AuditLogEvent.InviteDelete, invite.code);
      await sendServerLog(invite.guild, 'invite_delete', 'invites', {
        title: E.trash + E.trash + __tr(' حذف دعوة'),
        desc: __tr(`تم حذف رابط دعوة`),
        actor,
        fields: [
          { name: E.invite + E.invite + __tr(' الرمز'), value: `\`${invite.code}\``, inline: true },
          { name: E.user + E.user + __tr(' المنشئ'), value: invite.inviter ? `<@${invite.inviter.id}>` : __tr('غير معروف'), inline: true }
        ]
      });
    }
  }
];
