const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const { ActivityType, Events } = require('discord.js');
const logger = require('../../utils/logger');
const inviteTracker = require('../../utils/inviteTracker');
const { getGuildLang } = require('../../utils/lang');

module.exports = {
  name: 'clientReady', // استبدلناه بالنص الصريح عشان يتوافق مع الإصدارات الحديثة
  once: true,
  async execute(client) {
    // ... باقي الكود بدون تغيير
    logger.success(`${E.party} تم تسجيل الدخول بنجاح باسم البوت: ${client.user.tag}`);
    // جلب جميع أعضاء السيرفرات لملء الكاش وحساب العدد الفعلي بدقة 100%
    try {
      for (const [_, guild] of client.guilds.cache) {
        await guild.members.fetch().catch(() => null);
      }
    } catch (e) { }

    // تهيئة متتبع الدعوات وحفظ بيانات السيرفرات
    await inviteTracker.init(client);
    const serverTracker = require('../../utils/serverTracker');
    await serverTracker.init(client).catch(() => {});

    // تسجيل وتحديث أوامر السلاش لدى ديسكورد فوراً (مرة واحدة فقط — الحارس يمنع التكرار مع index.js)
    if (typeof client.registerSlashCommands === 'function' && !client._slashRegistered) {
      client._slashRegistered = true;
      client.registerSlashCommands().catch(() => {});
    }

    // تنظيف الرومات الصوتية المؤقتة الفارغة المتبقية بعد إعادة التشغيل
    try {
      const db = require('../../database');
      if (db.getAllTempVoices) {
        const tempVoices = db.getAllTempVoices();
        for (const tv of tempVoices) {
          const guild = client.guilds.cache.get(tv.guild_id);
          if (guild) {
            const ch = guild.channels.cache.get(tv.channel_id) || await guild.channels.fetch(tv.channel_id).catch(() => null);
            if (!ch || ch.members.size === 0) {
              if (ch) await ch.delete('تنظيف الرومات المؤقتة الفارغة بعد إعادة التشغيل').catch(() => {});
              db.deleteTempVoice(tv.channel_id);
            }
          } else {
            db.deleteTempVoice(tv.channel_id);
          }
        }
      }
    } catch (e) {}

    const totalMembers = client.guilds.cache.reduce((acc, g) => acc + (g.memberCount || g.members.cache.size || 0), 0);
    logger.info(`البوت متواجد في ${client.guilds.cache.size} سيرفر(ات) ويخدم ${totalMembers} مستخدم.`);

    // تعيين الحالة والنشاط — تُستعاد الحالة المحفوظة من القاعدة (قرار /set state يبقى بعد إعادة التشغيل)
    // (قبل: كل إعادة تشغيل تكبّت الحالة للـ /help الافتراضي وتتجاهل قرار المالك)
    let savedPresence = null;
    try { savedPresence = require('../../database').getBotPresence(); } catch (e) {}
    const activities = [];
    if (savedPresence && savedPresence.activity_text) {
      activities.push({
        name: String(savedPresence.activity_text).slice(0, 128),
        type: ActivityType[savedPresence.activity_type] || ActivityType.Watching
      });
    }
    if (!activities.length) {
      // الوضع الافتراضي (ما في قرار مخزّن بالقاعدة)
      activities.push({
        name: `/help | ${client.user.username}`,
        type: ActivityType.Playing
      });
    }
    client.user.setPresence({
      activities,
      status: String((savedPresence && savedPresence.status) || 'online')
    });

    // Global ops: rotating presence (only when no custom presence is configured)
    try {
      const hasCustomPresence = !!(savedPresence && savedPresence.activity_text);
      if (!hasCustomPresence) {
        require('../../services/presenceRotator').start(client);
      }
    } catch (e) {}

    // Global ops: post guild count to top.gg when TOPGG_TOKEN is configured
    try {
      require('../../services/botStats').start(client);
    } catch (e) {}

    // إشعار حالة البوت عند التشغيل (مرة واحدة لكل تشغيل فعلي — حارس داخل العملية + مطالبة Turso عبر النسخ)
    try {
      if (!client._onlineStatusSent) {
        client._onlineStatusSent = true;
        const statusChannel = client.channels.cache.find(
          c => c.isTextBased && c.isTextBased() && c.name && c.name.toLowerCase().replace(/[^a-z]/g, '').includes('botstatus')
        );
        if (statusChannel) {
          let claimed = true;
          try {
            const ts = require('../../database/tursoSync');
            const bucket = Math.floor(Date.now() / 120000);
            claimed = await ts.claimOnce(statusChannel.id + ':' + bucket);
          } catch (e) { claimed = true; }
          if (claimed) {
            const lang = statusChannel.guild ? getGuildLang(statusChannel.guild.id) : 'EN';
            const isAr = lang === 'AR';
            const timeStr = new Date().toLocaleTimeString(isAr ? 'ar-EG' : 'en-US', { hour: '2-digit', minute: '2-digit' });
            await statusChannel.send({
              content: '<@&1561349486695948309>',
              embeds: [{
                color: 0x8b5cf6,
                title: isAr ? __tr("{0} {1} متصل الآن!", { 0: (E.levelup), 1: (client.user.username) }) : `${E.levelup} ${client.user.username} is now Online!`,
                description: isAr
                  ? __tr("البوت يعمل حاليًا وبكامل كفاءته عبر **{0}** سيرفر.", { 0: (client.guilds.cache.size) })
                  : `Bot is up and running across **${client.guilds.cache.size}** server(s).`,
                footer: { text: isAr ? __tr("اليوم في {0}", { 0: (timeStr) }) : `Today at ${timeStr}` },
                timestamp: new Date().toISOString()
              }]
            }).catch(() => {});
          }
        }
      }
    } catch {}
  }
};
