const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const { sendServerLog } = require('../../utils/serverLogger');

module.exports = {
  name: 'voiceStateUpdate',
  async execute(oldState, newState) {
    const guild = newState.guild || oldState.guild;
    const member = newState.member || oldState.member;
    if (!guild || !member || member.user?.bot) return;
    const user = member.user;

    // دخول روم صوتي
    if (!oldState.channelId && newState.channelId) {
      await sendServerLog(guild, 'vc_join', 'voice', {
        title: E.download + E.download + __tr(' دخول روم صوتي'),
        desc: __tr("**{0}** انضم لقناة صوتية", { 0: (user.tag) }),
        fields: [
          { name: E.user + E.user + __tr(' العضو'), value: `<@${user.id}>`, inline: true },
          { name: E.voice + E.voice + __tr(' القناة'), value: `<#${newState.channelId}>`, inline: true }
        ],
        thumbnail: user.displayAvatarURL({ dynamic: true })
      });
      return;
    }

    // خروج من روم صوتي
    if (oldState.channelId && !newState.channelId) {
      await sendServerLog(guild, 'vc_leave', 'voice', {
        title: E.upload + E.upload + __tr(' خروج من روم صوتي'),
        desc: __tr("**{0}** غادر القناة الصوتية", { 0: (user.tag) }),
        fields: [
          { name: E.user + E.user + __tr(' العضو'), value: `<@${user.id}>`, inline: true },
          { name: E.voice + E.voice + __tr(' القناة'), value: `<#${oldState.channelId}>`, inline: true }
        ],
        thumbnail: user.displayAvatarURL({ dynamic: true })
      });
      return;
    }

    // نقل بين الرومات
    if (oldState.channelId && newState.channelId && oldState.channelId !== newState.channelId) {
      await sendServerLog(guild, 'vc_switch', 'voice', {
        title: E.refresh + E.refresh + __tr(' نقل بين الرومات'),
        desc: __tr("**{0}** انتقل بين قنوات صوتية", { 0: (user.tag) }),
        fields: [
          { name: E.user + E.user + __tr(' العضو'), value: `<@${user.id}>`, inline: true },
          { name: E.voice + E.voice + __tr(' من'), value: `<#${oldState.channelId}>`, inline: true },
          { name: E.voice + E.voice + __tr(' إلى'), value: `<#${newState.channelId}>`, inline: true }
        ],
        thumbnail: user.displayAvatarURL({ dynamic: true })
      });
    }

    // كتم عضو (Server Mute)
    if (!oldState.serverMute && newState.serverMute) {
      await sendServerLog(guild, 'vc_mute_server', 'voice', {
        title: E.upload + E.upload + __tr(' كتم عضو'),
        desc: __tr("تم كتم **{0}** في الصوتي", { 0: (user.tag) }),
        fields: [{ name: E.user + E.user + __tr(' العضو'), value: `<@${user.id}>`, inline: true }],
        thumbnail: user.displayAvatarURL({ dynamic: true })
      });
    }
    if (oldState.serverMute && !newState.serverMute) {
      await sendServerLog(guild, 'vc_unmute_server', 'voice', {
        title: E.unlock + E.unlock + __tr(' إلغاء كتم عضو'),
        desc: __tr("تم إلغاء كتم **{0}**", { 0: (user.tag) }),
        fields: [{ name: E.user + E.user + __tr(' العضو'), value: `<@${user.id}>`, inline: true }],
        thumbnail: user.displayAvatarURL({ dynamic: true })
      });
    }

    // إصمات عضو (Server Deaf)
    if (!oldState.serverDeaf && newState.serverDeaf) {
      await sendServerLog(guild, 'vc_deafen_server', 'voice', {
        title: E.lock + E.lock + __tr(' إصمات عضو'),
        desc: __tr("تم إصمات **{0}**", { 0: (user.tag) }),
        fields: [{ name: E.user + E.user + __tr(' العضو'), value: `<@${user.id}>`, inline: true }],
        thumbnail: user.displayAvatarURL({ dynamic: true })
      });
    }
    if (oldState.serverDeaf && !newState.serverDeaf) {
      await sendServerLog(guild, 'vc_undeafen_server', 'voice', {
        title: E.unlock + E.unlock + __tr(' إلغاء إصمات'),
        desc: __tr("تم إلغاء إصمات **{0}**", { 0: (user.tag) }),
        fields: [{ name: E.user + E.user + __tr(' العضو'), value: `<@${user.id}>`, inline: true }],
        thumbnail: user.displayAvatarURL({ dynamic: true })
      });
    }

    // بث (Streaming)
    if (!oldState.streaming && newState.streaming) {
      await sendServerLog(guild, 'vc_stream_start', 'voice', {
        title: E.avatar + E.avatar + __tr(' بدء بث'),
        desc: __tr("**{0}** بدأ بثاً مباشراً", { 0: (user.tag) }),
        fields: [
          { name: E.user + E.user + __tr(' العضو'), value: `<@${user.id}>`, inline: true },
          { name: E.voice + E.voice + __tr(' القناة'), value: newState.channelId ? `<#${newState.channelId}>` : __tr('غير معروف'), inline: true }
        ],
        thumbnail: user.displayAvatarURL({ dynamic: true })
      });
    }
    if (oldState.streaming && !newState.streaming) {
      await sendServerLog(guild, 'vc_stream_stop', 'voice', {
        title: E.avatar + E.avatar + __tr(' إنهاء بث'),
        desc: __tr("**{0}** أنهى البث المباشر", { 0: (user.tag) }),
        fields: [{ name: E.user + E.user + __tr(' العضو'), value: `<@${user.id}>`, inline: true }],
        thumbnail: user.displayAvatarURL({ dynamic: true })
      });
    }
  }
};
