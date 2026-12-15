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
        changes.push(`الاسم: \`${oldGuild.name}\` → \`${newGuild.name}\``);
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
        title: E.edit + E.edit + ' تعديل السيرفر',
        desc: `تم تعديل إعدادات السيرفر **${newGuild.name}**`,
        actor,
        fields: [
          { name: E.applications + E.applications + ' التغييرات', value: changes.join('\n'), inline: false }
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
        title: E.plus + E.plus + ' إنشاء دعوة',
        desc: `تم إنشاء رابط دعوة جديد`,
        fields: [
          { name: E.invite + E.invite + ' الرمز', value: `\`${invite.code}\``, inline: true },
          { name: E.user + E.user + ' المنشئ', value: invite.inviter ? `<@${invite.inviter.id}>` : 'غير معروف', inline: true },
          { name: E.clock + E.clock + ' تنتهي بعد', value: invite.maxAge ? `${Math.floor(invite.maxAge / 3600)} ساعة` : 'لا تنتهي', inline: true },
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
        title: E.trash + E.trash + ' حذف دعوة',
        desc: `تم حذف رابط دعوة`,
        actor,
        fields: [
          { name: E.invite + E.invite + ' الرمز', value: `\`${invite.code}\``, inline: true },
          { name: E.user + E.user + ' المنشئ', value: invite.inviter ? `<@${invite.inviter.id}>` : 'غير معروف', inline: true }
        ]
      });
    }
  }
];
