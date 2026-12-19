const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const { EmbedBuilder, ChannelType, PermissionFlagsBits } = require('discord.js');
const db = require('../../database');
const config = require('../../config.json');
const { isEnabled } = require('../../utils/isEnabled');
const { ensureVoiceXp } = require('../../utils/voiceXp');

// مخزن مؤقت لحساب وقت الستاف في الرومات الصوتية (Staff Voice Tracker)
const staffVoiceMap = new Map();

module.exports = {
  name: 'voiceStateUpdate',
  async execute(oldState, newState) {
    const member = newState.member || oldState.member;
    if (!member || member.user.bot) return;

    const guild = newState.guild || oldState.guild;
    const settings = db.getGuildSettings(guild.id);
    // تشغيل محرك XP الصوتي (مرة واحدة لكل عملية)
    try { ensureVoiceXp(guild.client); } catch {}

    // 👮 Staff Activity: تتبع وقت الرومات الصوتية للستاف
    const isStaff = member.permissions.has(PermissionFlagsBits.Administrator) ||
                    member.permissions.has(PermissionFlagsBits.ModerateMembers) ||
                    (settings.staff_role && member.roles.cache.has(settings.staff_role)) ||
                    (settings.support_role && member.roles.cache.has(settings.support_role));

    const sessionKey = `${guild.id}_${member.id}`;

    if (isStaff) {
      if (!oldState.channelId && newState.channelId) {
        // دخول روم صوتي
        staffVoiceMap.set(sessionKey, Date.now());
      } else if (oldState.channelId && !newState.channelId) {
        // خروج من روم صوتي
        const joinTime = staffVoiceMap.get(sessionKey);
        if (joinTime) {
          const durationSeconds = Math.floor((Date.now() - joinTime) / 1000);
          if (durationSeconds > 10 && db.addStaffVoiceTime) {
            db.addStaffVoiceTime(guild.id, member.id, durationSeconds);
          }
          staffVoiceMap.delete(sessionKey);
        }
      }
    }

    // 🔒 (سد R8-3) تنظيف كسول لجلسات ستاف متروكة — عضو غادر السيرفر وهم داخل روم ما يفرسل له حدث StateUpdate
    // (جلسة عمرها > 24 ساعة هي بقايا فقط — المسار لا ينمو بلا سقف)
    if (staffVoiceMap.size > 500) {
      const _nowSweep = Date.now();
      for (const [k, ts] of staffVoiceMap) {
        if (_nowSweep - ts > 24 * 60 * 60 * 1000) staffVoiceMap.delete(k);
      }
    }

    // ==========================================
    // 1. نظام الرومات الصوتية المؤقتة (Temp Voice)
    // ==========================================
    if (isEnabled(settings.temp_voice_enabled, false) && settings.temp_voice_channel && newState.channelId === settings.temp_voice_channel) {
      try {
        const categoryId = settings.temp_voice_category || newState.channel?.parentId;
        const tpl = String(settings.temp_voice_name_template || E.voice + E.voice + ' | {name}').slice(0, 90) || E.voice + E.voice + ' | {name}';
        const memberName = member.displayName || member.user.globalName || member.user.username;
        const chName = tpl
          .replace(/\{username\}|\[username\]/gi, member.user.username)
          .replace(/\{user\}|\[user\]/gi, memberName)
          .replace(/\{name\}|\[name\]/gi, memberName)
          .replace(/\{tag\}|\[tag\]/gi, member.user.tag);
        const userLimit = Math.max(0, Math.min(99, parseInt(settings.temp_voice_user_limit) || 0));
        // 🔁 منع تكرار الروم المؤقت: لو العضو عنده روم مؤقت شغّال (فيه أعضاء) بنفس السيرفر ننقله إليه
        // بدل ما نبلش روم جديد كل ضغطة على روم الانتظار (يحرق كوتا القنوات)
        let tempVoiceChannel = null;
        let _tempReused = false;
        const _ownedTemp = db.getTempVoiceByOwner ? db.getTempVoiceByOwner(guild.id, member.id) : null;
        if (_ownedTemp) {
          const _ownedChan = guild.channels.cache.get(_ownedTemp.channel_id);
          if (_ownedChan && _ownedChan.members && _ownedChan.members.size > 0) {
            tempVoiceChannel = _ownedChan;
            _tempReused = true;
          }
        }
        if (!tempVoiceChannel) tempVoiceChannel = await guild.channels.create({
          name: chName,
          type: ChannelType.GuildVoice,
          parent: categoryId || null,
          ...(userLimit > 0 ? { userLimit } : {}),
          permissionOverwrites: [
            {
              id: member.id,
              allow: [
                PermissionFlagsBits.ManageChannels,
                PermissionFlagsBits.MoveMembers,
                PermissionFlagsBits.MuteMembers,
                PermissionFlagsBits.DeafenMembers,
                PermissionFlagsBits.Connect,
                PermissionFlagsBits.Speak
              ]
            }
          ]
        });

        if (db.createTempVoice && !_tempReused) {
          db.createTempVoice(tempVoiceChannel.id, guild.id, member.id);
        }

        // إرسال لوحة التحكم التفاعلية للروم الصوتي
        if (!_tempReused) {
          try {
            const { buildTempVoicePanel } = require('../../utils/tempVoiceManager');
            const panelData = buildTempVoicePanel(tempVoiceChannel.id, member.id);
            await tempVoiceChannel.send(panelData).catch(() => {});
          } catch (e) {
            console.error('فشل إرسال لوحة تحكم الروم الصوتي المؤقت:', e.message);
          }
        }

        // نقل العضو فوراً إلى الروم الصوتي الجديد
        await member.voice.setChannel(tempVoiceChannel).catch(err => {
          console.error('فشل في نقل العضو للروم المؤقت (تأكد من صلاحية Move Members للبوت):', err);
        });
      } catch (err) {
        console.error('فشل في إنشاء الروم الصوتي المؤقت:', err);
      }
    }

    // حذف الروم المؤقت تلقائياً عند خروج الجميع منه
    if (oldState.channelId && oldState.channelId !== settings.temp_voice_channel) {
      const isTemp = db.isTempVoice ? db.isTempVoice(oldState.channelId) : false;
      if (isTemp) {
        const channel = guild.channels.cache.get(oldState.channelId) || await guild.channels.fetch(oldState.channelId).catch(() => null);
        if (channel && channel.members.size === 0) {
          try {
            if (db.deleteTempVoice) db.deleteTempVoice(oldState.channelId);
            await channel.delete().catch(() => {});
          } catch (err) {
            console.error('فشل في حذف الروم المؤقت:', err);
          }
        }
      }
    }

    // ==========================================
    // 2. سجلات الرومات الصوتية (Voice Logs)
    // 🔒 (سد R7-1) كانت تُصبّ مباشرة في روم الإدارة العام بلا أي بوابة — كل حركة صوت بأي عضو
    // كانت تغرق روم الإدارة وتدفن الباند/الكيتش الحقيقي. الآن عبر نظام serverLogger الموحد:
    // بوابة logs_enabled + مفتاح لكل حدث (vc_join/vc_leave/vc_switch) + قناة الصوت المخصصة
    // log_channel_voice — مطفية افتراضياً من لوحة السجلات حتى يفعّلها الإداري
    // ==========================================
    const { sendServerLog } = require('../../utils/serverLogger');

    // دخول روم صوتي
    if (!oldState.channelId && newState.channelId) {
      await sendServerLog(guild, 'vc_join', 'voice', {
        title: E.voice + E.voice + __tr(' دخول روم صوتي'),
        desc: __tr("قام **{0}** (<@{1}>) بالدخول إلى الروم الصوتي <#{2}>", { 0: (member.user.tag), 1: (member.id), 2: (newState.channelId) })
      }).catch(() => {});
    }
    // مغادرة روم صوتي
    else if (oldState.channelId && !newState.channelId) {
      await sendServerLog(guild, 'vc_leave', 'voice', {
        title: E.mute + E.mute + __tr(' مغادرة روم صوتي'),
        desc: __tr("قام **{0}** (<@{1}>) بمغادرة الروم الصوتي <#{2}>", { 0: (member.user.tag), 1: (member.id), 2: (oldState.channelId) })
      }).catch(() => {});
    }
    // الانتقال بين الرومات الصوتية
    else if (oldState.channelId && newState.channelId && oldState.channelId !== newState.channelId) {
      await sendServerLog(guild, 'vc_switch', 'voice', {
        title: E.refresh + E.refresh + __tr(' انتقال بين الرومات الصوتية'),
        desc: __tr("انتقل **{0}** (<@{1}>) من <#{2}> إلى <#{3}>", { 0: (member.user.tag), 1: (member.id), 2: (oldState.channelId), 3: (newState.channelId) })
      }).catch(() => {});
    }
  }
};
