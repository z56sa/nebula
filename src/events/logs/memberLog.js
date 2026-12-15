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
        title: E.edit + E.edit + ' تغيير الاسم المستعار',
        desc: `**${user.tag}** قام بتغيير اسمه المستعار`,
        actor,
        fields: [
          { name: E.user + E.user + ' العضو', value: `<@${user.id}> (${user.tag})`, inline: true },
          { name: E.applications + E.applications + ' الاسم القديم', value: oldMember.nickname || 'لا يوجد', inline: true },
          { name: E.applications + E.applications + ' الاسم الجديد', value: newMember.nickname || 'لا يوجد', inline: true },
          { name: E.user + E.user + ' الأيدي', value: user.id, inline: true }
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
        title: E.giveaway + E.giveaway + ' إضافة رتبة لعضو',
        desc: `تم إعطاء رتبة لـ **${user.tag}**`,
        actor,
        fields: [
          { name: E.user + E.user + ' العضو', value: `<@${user.id}>`, inline: true },
          { name: E.autoroles + E.autoroles + ' الرتبة المضافة', value: addedRoles.map(r => `<@&${r.id}>`).join(', '), inline: true },
          { name: E.user + E.user + ' الأيدي', value: user.id, inline: true }
        ],
        thumbnail: user.displayAvatarURL({ dynamic: true })
      });
    }

    if (removedRoles.size > 0) {
      const actor = await getAuditActor(guild, AuditLogEvent.MemberRoleUpdate, user.id);
      await sendServerLog(guild, 'role_remove_member', 'roles', {
        title: E.error + E.error + ' إزالة رتبة من عضو',
        desc: `تم إزالة رتبة من **${user.tag}**`,
        actor,
        fields: [
          { name: E.user + E.user + ' العضو', value: `<@${user.id}>`, inline: true },
          { name: E.autoroles + E.autoroles + ' الرتبة المزالة', value: removedRoles.map(r => `<@&${r.id}>`).join(', '), inline: true },
          { name: E.user + E.user + ' الأيدي', value: user.id, inline: true }
        ],
        thumbnail: user.displayAvatarURL({ dynamic: true })
      });
    }

    // بوست السيرفر
    if (!oldMember.premiumSince && newMember.premiumSince) {
      try { await guild.fetch().catch(() => {}); } catch(e) {}
      await sendServerLog(guild, 'member_boost_add', 'members', {
        title: E.economy + E.economy + ' بوست جديد!',
        desc: `**${user.tag}** قام ببوست السيرفر! ${E.party}`,
        fields: [
          { name: E.user + E.user + ' العضو', value: `<@${user.id}>`, inline: true },
          { name: E.economy + E.economy + ' إجمالي البوستات', value: `${guild.premiumSubscriptionCount || 0}`, inline: true }
        ],
        thumbnail: user.displayAvatarURL({ dynamic: true })
      });
    }

    if (oldMember.premiumSince && !newMember.premiumSince) {
      try { await guild.fetch().catch(() => {}); } catch(e) {}
      await sendServerLog(guild, 'member_boost_remove', 'members', {
        title: E.trash + E.trash + ' إزالة البوست',
        desc: `**${user.tag}** أزال البوست من السيرفر`,
        fields: [
          { name: E.user + E.user + ' العضو', value: `<@${user.id}>`, inline: true },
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
        title: E.timeout + E.timeout + ' عزل عضو (تايم أوت)',
        desc: `تم عزل **${user.tag}** مؤقتاً`,
        fields: [
          { name: E.user + E.user + ' العضو', value: `<@${user.id}>`, inline: true },
          { name: E.clock + E.clock + ' ينتهي في', value: `<t:${Math.floor(newMember.communicationDisabledUntil.getTime() / 1000)}:R>`, inline: true },
          { name: E.moderation + E.moderation + ' المنفذ', value: executor ? `<@${executor.id}>` : 'غير معروف', inline: true },
          { name: E.applications + E.applications + ' السبب', value: reason || 'لا يوجد سبب', inline: false }
        ],
        thumbnail: user.displayAvatarURL({ dynamic: true })
      });
    }

    if (oldMember.communicationDisabledUntil && !newMember.communicationDisabledUntil) {
      await sendServerLog(guild, 'member_untimeout', 'members', {
        title: E.plus + E.plus + ' إزالة العزل',
        desc: `تم إزالة العزل عن **${user.tag}**`,
        fields: [
          { name: E.user + E.user + ' العضو', value: `<@${user.id}>`, inline: true },
          { name: E.user + E.user + ' الأيدي', value: user.id, inline: true }
        ],
        thumbnail: user.displayAvatarURL({ dynamic: true })
      });
    }
  }
};
