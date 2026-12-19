const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const { sendServerLog } = require('../../utils/serverLogger');
const { AuditLogEvent } = require('discord.js');
const { getAuditActor } = require('../../utils/auditActor');

module.exports = {
  name: 'guildMemberUpdate',
  async execute(oldMember, newMember) {
    const guild = newMember.guild;
    const user = newMember.user;

    // تغيير الاسم المستعار (Nickname) — الفاعل: هو نفسه أو مشرف عبر سجل التدقيق
    if (oldMember.nickname !== newMember.nickname) {
      const auditActor = await getAuditActor(guild, AuditLogEvent.MemberUpdate, user.id);
      const actor = (auditActor && auditActor.id !== user.id) ? auditActor : { id: user.id, tag: user.tag, reason: null };
      await sendServerLog(guild, 'member_nick_change', 'members', {
        title: E.edit + E.edit + __tr(' تغيير الاسم المستعار'),
        desc: __tr("**{0}** قام بتغيير اسمه المستعار", { 0: (user.tag) }),
        actor,
        fields: [
          { name: E.user + E.user + __tr(' العضو'), value: `<@${user.id}> (${user.tag})`, inline: true },
          { name: E.applications + E.applications + ' الاسم القديم', value: oldMember.nickname || 'لا يوجد', inline: true },
          { name: E.applications + E.applications + ' الاسم الجديد', value: newMember.nickname || 'لا يوجد', inline: true },
          { name: E.user + E.user + __tr(' الأيدي'), value: user.id, inline: true }
        ],
        thumbnail: user.displayAvatarURL({ dynamic: true })
      });
    }

    // إضافة رتبة لعضو
    const addedRoles = newMember.roles.cache.filter(r => !oldMember.roles.cache.has(r.id) && r.id !== guild.id);
    const removedRoles = oldMember.roles.cache.filter(r => !newMember.roles.cache.has(r.id) && r.id !== guild.id);

    if (addedRoles.size > 0) {
      const actor = await getAuditActor(guild, AuditLogEvent.MemberRoleUpdate, user.id);
      await sendServerLog(guild, 'role_give_member', 'roles', {
        title: E.giveaway + E.giveaway + __tr(' إضافة رتبة لعضو'),
        desc: __tr("تم إعطاء رتبة لـ **{0}**", { 0: (user.tag) }),
        actor,
        fields: [
          { name: E.user + E.user + __tr(' العضو'), value: `<@${user.id}>`, inline: true },
          { name: E.autoroles + E.autoroles + ' الرتبة المضافة', value: addedRoles.map(r => `<@&${r.id}>`).join(', '), inline: true },
          { name: E.user + E.user + __tr(' الأيدي'), value: user.id, inline: true }
        ],
        thumbnail: user.displayAvatarURL({ dynamic: true })
      });
    }

    if (removedRoles.size > 0) {
      const actor = await getAuditActor(guild, AuditLogEvent.MemberRoleUpdate, user.id);
      await sendServerLog(guild, 'role_remove_member', 'roles', {
        title: E.error + E.error + __tr(' إزالة رتبة من عضو'),
        desc: __tr("تم إزالة رتبة من **{0}**", { 0: (user.tag) }),
        actor,
        fields: [
          { name: E.user + E.user + __tr(' العضو'), value: `<@${user.id}>`, inline: true },
          { name: E.autoroles + E.autoroles + ' الرتبة المزالة', value: removedRoles.map(r => `<@&${r.id}>`).join(', '), inline: true },
          { name: E.user + E.user + __tr(' الأيدي'), value: user.id, inline: true }
        ],
        thumbnail: user.displayAvatarURL({ dynamic: true })
      });
    }

    // بوست السيرفر
    if (!oldMember.premiumSince && newMember.premiumSince) {
      try { await guild.fetch().catch(() => {}); } catch(e) {}
      await sendServerLog(guild, 'member_boost_add', 'members', {
        title: E.economy + E.economy + __tr(' بوست جديد!'),
        desc: __tr("**{0}** قام ببوست السيرفر! {1}", { 0: (user.tag), 1: (E.party) }),
        fields: [
          { name: E.user + E.user + __tr(' العضو'), value: `<@${user.id}>`, inline: true },
          { name: E.economy + E.economy + ' إجمالي البوستات', value: `${guild.premiumSubscriptionCount || 0}`, inline: true }
        ],
        thumbnail: user.displayAvatarURL({ dynamic: true })
      });
    }

    if (oldMember.premiumSince && !newMember.premiumSince) {
      try { await guild.fetch().catch(() => {}); } catch(e) {}
      await sendServerLog(guild, 'member_boost_remove', 'members', {
        title: E.trash + E.trash + __tr(' إزالة البوست'),
        desc: __tr("**{0}** أزال البوست من السيرفر", { 0: (user.tag) }),
        fields: [
          { name: E.user + E.user + __tr(' العضو'), value: `<@${user.id}>`, inline: true },
          { name: E.economy + E.economy + ' إجمالي البوستات', value: `${guild.premiumSubscriptionCount || 0}`, inline: true }
        ],
        thumbnail: user.displayAvatarURL({ dynamic: true })
      });
    }

    // العزل (Timeout)
    if (!oldMember.communicationDisabledUntil && newMember.communicationDisabledUntil) {
      let executor = null;
      let reason = null;
      try {
        const auditLogs = await guild.fetchAuditLogs({ type: AuditLogEvent.MemberUpdate, limit: 1 });
        const entry = auditLogs.entries.first();
        if (entry && entry.target?.id === user.id) { executor = entry.executor; reason = entry.reason; }
      } catch (e) {}

      await sendServerLog(guild, 'member_timeout', 'members', {
        title: E.timeout + E.timeout + __tr(' عزل عضو (تايم أوت)'),
        desc: __tr("تم عزل **{0}** مؤقتاً", { 0: (user.tag) }),
        fields: [
          { name: E.user + E.user + __tr(' العضو'), value: `<@${user.id}>`, inline: true },
          { name: E.clock + E.clock + __tr(' ينتهي في'), value: `<t:${Math.floor(newMember.communicationDisabledUntil.getTime() / 1000)}:R>`, inline: true },
          { name: E.moderation + E.moderation + __tr(' المنفذ'), value: executor ? `<@${executor.id}>` : __tr('غير معروف'), inline: true },
          { name: E.applications + E.applications + ' السبب', value: reason || 'لا يوجد سبب', inline: false }
        ],
        thumbnail: user.displayAvatarURL({ dynamic: true })
      });
    }

    if (oldMember.communicationDisabledUntil && !newMember.communicationDisabledUntil) {
      await sendServerLog(guild, 'member_untimeout', 'members', {
        title: E.plus + E.plus + __tr(' إزالة العزل'),
        desc: __tr("تم إزالة العزل عن **{0}**", { 0: (user.tag) }),
        fields: [
          { name: E.user + E.user + __tr(' العضو'), value: `<@${user.id}>`, inline: true },
          { name: E.user + E.user + __tr(' الأيدي'), value: user.id, inline: true }
        ],
        thumbnail: user.displayAvatarURL({ dynamic: true })
      });
    }
  }
};
