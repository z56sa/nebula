const { PermissionFlagsBits, EmbedBuilder, ChannelType } = require('discord.js');
const db = require('../database');
const { normalizeNoticeLang } = require('./honeypotLangs');

// 🍯 مصيدة السبام (Honeypot): روم فخ — أي عضو غير إداري يكتب فيه يُعاقب تلقائياً
// الكاش يمنع استعلام قاعدة البيانات مع كل رسالة (نفس نمط كاش اللغة)
const CACHE_TTL_MS = 30_000;
const _cache = new Map();

function getConfig(guildId) {
  const id = String(guildId);
  const now = Date.now();
  const hit = _cache.get(id);
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.config;

  let config = null;
  try {
    if (typeof db.getHoneypotConfig === 'function') config = db.getHoneypotConfig(id);
  } catch (e) {
    console.error('[Honeypot] config read failed:', e?.message);
  }
  _cache.set(id, { at: now, config });
  return config;
}

function invalidate(guildId) {
  _cache.delete(String(guildId));
}

function normalizeConfig(raw) {
  if (!raw) return null;
  const action = ['softban', 'ban', 'kick'].includes(raw.action) ? raw.action : 'softban';
  const days = Number(raw.delete_days);
  return {
    enabled: Number(raw.enabled) === 1,
    channel_id: raw.channel_id ? String(raw.channel_id) : null,
    log_channel_id: raw.log_channel_id ? String(raw.log_channel_id) : null,
    action,
    delete_days: Number.isFinite(days) ? Math.min(7, Math.max(0, days)) : 1,
    notice_lang: normalizeNoticeLang(raw.notice_lang),
  };
}

async function resolveLogChannel(guild, config) {
  if (!config?.log_channel_id) return null;
  let channel = guild.channels.cache.get(config.log_channel_id);
  if (!channel) channel = await guild.channels.fetch(config.log_channel_id).catch(() => null);
  return channel?.isTextBased?.() ? channel : null;
}

async function sendLog(guild, config, embed) {
  const channel = await resolveLogChannel(guild, config);
  if (!channel) return;
  await channel.send({ embeds: [embed] }).catch(() => {});
}

function baseFields(message, config) {
  return [
    { name: 'المستخدم / User', value: `${message.author.tag} (${message.author.id})`, inline: false },
    { name: 'الإجراء / Action', value: `**${config.action}**`, inline: true },
    { name: 'القناة / Channel', value: `<#${message.channelId}>`, inline: true },
  ];
}

function warningEmbed(title, description, message, config) {
  return new EmbedBuilder()
    .setColor('#f59e0b')
    .setTitle(title)
    .setDescription(description)
    .addFields(...baseFields(message, config))
    .setTimestamp();
}

function snippetOf(message, max = 500) {
  const raw = String(message.content || '').replace(/\s+/g, ' ').trim();
  if (!raw) return '`[لا يوجد نص / No text]`';
  const cut = raw.length > max ? `${raw.slice(0, max)}…` : raw;
  return `\`\`\`${cut.replace(/`/g, "'")}\`\`\``;
}

/**
 * يعالج رسالة داخل روم المصيدة.
 * @returns {Promise<boolean>} true إذا كانت الرسالة في روم المصيدة (تم التعامل معها ولا يجب متابعة أي معالجة أخرى)
 */
async function handleMessage(message, client) {
  if (!message?.guild || !message.author) return false;
  if (message.author.bot || message.webhookId) return false;

  const guild = message.guild;
  const config = normalizeConfig(getConfig(guild.id));
  if (!config || !config.enabled || !config.channel_id) return false;
  if (message.channelId !== config.channel_id) return false;

  const member = message.member || await guild.members.fetch(message.author.id).catch(() => null);
  if (!member) return true;

  // المالك والبوت نفسه لا يُعاقبان
  if (member.id === guild.ownerId || member.id === (client?.user?.id || message.client?.user?.id)) return true;

  // الإداريون محصّنون من المصيدة
  if (member.permissions.has(PermissionFlagsBits.Administrator) || member.permissions.has(PermissionFlagsBits.ManageGuild)) {
    return true;
  }

  const me = guild.members.me || await guild.members.fetchMe().catch(() => null);
  const isKick = config.action === 'kick';
  const actionPerm = isKick ? PermissionFlagsBits.KickMembers : PermissionFlagsBits.BanMembers;
  const missing = [];
  if (!me?.permissions.has(actionPerm)) missing.push(isKick ? 'Kick Members / طرد الأعضاء' : 'Ban Members / حظر الأعضاء');
  if (isKick && !me?.permissions.has(PermissionFlagsBits.ManageMessages)) missing.push('Manage Messages / إدارة الرسائل');

  if (missing.length) {
    await sendLog(guild, config, warningEmbed(
      '⚠️ مصيدة السبام / Spam Trap — صلاحية ناقصة',
      `البوت لا يملك الصلاحيات المطلوبة: **${missing.join(' · ')}**\nThe bot is missing required permissions: **${missing.join(' · ')}**`,
      message, config
    ));
    return true;
  }

  if (me.roles?.highest && member.roles?.highest && me.roles.highest.comparePositionTo(member.roles.highest) <= 0) {
    await sendLog(guild, config, warningEmbed(
      '⚠️ مصيدة السبام / Spam Trap — ترتيب الرتب',
      'رتبة البوت ليست أعلى من رتبة العضو، لذلك لم يُنفَّذ الإجراء.\nThe bot role is not above the member role, so no action was taken.',
      message, config
    ));
    return true;
  }

  const snippet = snippetOf(message);
  const deleteSeconds = config.delete_days * 86400;

  try {
    if (config.action === 'softban') {
      await guild.members.ban(member.id, { deleteMessageSeconds: deleteSeconds, reason: 'Nebula Spam Trap softban' });
      await guild.members.unban(member.id, 'Nebula Spam Trap softban (immediate unban)').catch(() => {});
    } else if (config.action === 'ban') {
      await guild.members.ban(member.id, { deleteMessageSeconds: deleteSeconds, reason: 'Nebula Spam Trap ban' });
    } else {
      await message.delete().catch(() => {});
      await member.kick('Nebula Spam Trap kick');
    }

    const embed = new EmbedBuilder()
      .setColor(isKick ? '#3b82f6' : '#8b5cf6')
      .setTitle('🍯 مصيدة السبام / Spam Trap — تم اعتراض رسالة')
      .setDescription('تم تنفيذ الإجراء التالي بنجاح.\nThe configured action was executed successfully.')
      .addFields(
        ...baseFields(message, config),
        { name: 'المحتوى / Message snippet', value: snippet, inline: false }
      )
      .setTimestamp();
    if (!isKick && config.delete_days > 0) {
      embed.addFields({ name: 'حذف الرسائل / Messages deleted', value: `\`${config.delete_days}\` day(s)`, inline: true });
    }
    await sendLog(guild, config, embed);
  } catch (e) {
    await sendLog(guild, config, warningEmbed(
      '⚠️ مصيدة السبام / Spam Trap — فشل تنفيذ الإجراء',
      `تعذر تنفيذ الإجراء: ${String(e?.message || e).slice(0, 400)}\nAction failed: ${String(e?.message || e).slice(0, 400)}`,
      message, config
    ));
  }

  return true;
}

const NOTICE_EMOJI_ID = '1584158209692803164';
const NOTICE_EMOJI_URL = `https://cdn.discordapp.com/emojis/${NOTICE_EMOJI_ID}.png`;

function getNoticeEmoji(guild) {
  try {
    const emoji = guild?.client?.emojis?.cache?.get(NOTICE_EMOJI_ID) || guild?.emojis?.cache?.get?.(NOTICE_EMOJI_ID);
    if (emoji) {
      return {
        url: emoji.imageURL?.({ size: 256, extension: emoji.animated ? 'gif' : 'png' }) || NOTICE_EMOJI_URL,
        markup: `<${emoji.animated ? 'a' : ''}:${emoji.name}:${NOTICE_EMOJI_ID}>`,
      };
    }
  } catch (e) {}
  return { url: NOTICE_EMOJI_URL, markup: '⚠️' };
}

function trapChannelName(guild) {
  const raw = guild?.members?.me?.user?.username || guild?.client?.user?.username || 'nebula';
  const cleaned = String(raw).toLowerCase().replace(/[^a-z0-9\u0600-\u06FF_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90);
  return cleaned || 'nebula';
}

function getBotAvatar(guild) {
  try {
    const user = guild?.members?.me?.user || guild?.client?.user;
    return user?.displayAvatarURL?.({ extension: 'png', size: 256 }) || null;
  } catch (e) {
    return null;
  }
}

// نصوص رسالة التحذير لكل لغات البوت الـ37
const NOTICE_TEXT = {
  en: { title: 'DO NOT SEND MESSAGES IN THIS CHANNEL', desc: 'This channel is used to catch spam bots. Any messages sent here will result in a **{action}**.', actions: { softban: 'softban', ban: 'ban', kick: 'kick' } },
  fr: { title: "N'ENVOYEZ PAS DE MESSAGES DANS CE SALON", desc: "Ce salon sert à piéger les bots de spam. Tout message envoyé ici entraînera un **{action}**.", actions: { softban: 'softban', ban: 'bannissement', kick: 'expulsion' } },
  es: { title: 'NO ENVÍES MENSAJES EN ESTE CANAL', desc: 'Este canal se usa para atrapar bots de spam. Cualquier mensaje enviado aquí resultará en un **{action}**.', actions: { softban: 'softban', ban: 'baneo', kick: 'expulsión' } },
  de: { title: 'SENDE KEINE NACHRICHTEN IN DIESEN KANAL', desc: 'Dieser Kanal wird genutzt, um Spam-Bots zu fangen. Jede hier gesendete Nachricht führt zu einem **{action}**.', actions: { softban: 'Softban', ban: 'Bann', kick: 'Kick' } },
  tr: { title: 'BU KANALA MESAJ GÖNDERMEYİN', desc: 'Bu kanal spam botlarını yakalamak için kullanılır. Buraya gönderilen her mesaj **{action}** ile sonuçlanır.', actions: { softban: 'softban', ban: 'yasaklama', kick: 'atma' } },
  ar: { title: 'ممنوع إرسال الرسائل في هذه القناة', desc: 'هذه القناة مخصصة لمصيدة بوتات السبام. أي رسالة تُرسل هنا ستؤدي إلى **{action}**.', actions: { softban: 'حظرك وطردك تلقائياً (Softban)', ban: 'حظرك من السيرفر تلقائياً', kick: 'طردك من السيرفر تلقائياً' } },
  pt: { title: 'NÃO ENVIE MENSAGENS NESTE CANAL', desc: 'Este canal é usado para capturar bots de spam. Qualquer mensagem enviada aqui resultará em um **{action}**.', actions: { softban: 'softban', ban: 'banimento', kick: 'expulsão' } },
  'pt-br': { title: 'NÃO ENVIE MENSAGENS NESTE CANAL', desc: 'Este canal é usado para capturar bots de spam. Qualquer mensagem enviada aqui resultará em um **{action}**.', actions: { softban: 'softban', ban: 'banimento', kick: 'expulsão' } },
  it: { title: 'NON INVIARE MESSAGGI IN QUESTO CANALE', desc: 'Questo canale serve a intercettare i bot di spam. Qualsiasi messaggio inviato qui comporterà un **{action}**.', actions: { softban: 'softban', ban: 'ban', kick: 'espulsione' } },
  nl: { title: 'STUUR GEEN BERICHTEN IN DIT KANAAL', desc: 'Dit kanaal wordt gebruikt om spambots te vangen. Elk bericht dat hier wordt verzonden resulteert in een **{action}**.', actions: { softban: 'softban', ban: 'ban', kick: 'kick' } },
  bg: { title: 'НЕ ИЗПРАЩАЙТЕ СЪОБЩЕНИЯ В ТОЗИ КАНАЛ', desc: 'Този канал се използва за улавяне на спам ботове. Всяко съобщение, изпратено тук, ще доведе до **{action}**.', actions: { softban: 'софтбан', ban: 'бан', kick: 'кик' } },
  cs: { title: 'NEPOSÍLEJTE ZPRÁVY DO TOHOTO KANÁLU', desc: 'Tento kanál slouží k chytání spamových botů. Jakákoli zpráva odeslaná sem povede k **{action}**.', actions: { softban: 'softban', ban: 'ban', kick: 'kick' } },
  da: { title: 'SEND IKKE BESKEDER I DENNE KANAL', desc: 'Denne kanal bruges til at fange spam-bots. Enhver besked sendt her vil resultere i en **{action}**.', actions: { softban: 'softban', ban: 'ban', kick: 'kick' } },
  el: { title: 'ΜΗΝ ΣΤΕΛΝΕΤΕ ΜΗΝΥΜΑΤΑ ΣΕ ΑΥΤΟ ΤΟ ΚΑΝΑΛΙ', desc: 'Αυτό το κανάλι χρησιμοποιείται για να πιάνονται bots spam. Οποιοδήποτε μήνυμα σταλεί εδώ θα οδηγήσει σε **{action}**.', actions: { softban: 'softban', ban: 'ban', kick: 'kick' } },
  fi: { title: 'ÄLÄ LÄHETÄ VIESTEJÄ TÄHÄN KANAVAAN', desc: 'Tätä kanavaa käytetään roskapostibottien pyydystämiseen. Jokainen tänne lähetetty viesti johtaa **{action}**.', actions: { softban: 'softban', ban: 'ban', kick: 'potku' } },
  hi: { title: 'इस चैनल में संदेश न भेजें', desc: 'यह चैनल स्पैम बॉट्स को पकड़ने के लिए है। यहाँ भेजा गया कोई भी संदेश **{action}** का कारण बनेगा।', actions: { softban: 'सॉफ्टबैन', ban: 'बैन', kick: 'किक' } },
  hr: { title: 'NE ŠALJITE PORUKE U OVAJ KANAL', desc: 'Ovaj kanal služi za hvatanje spam botova. Svaka poruka poslana ovdje rezultirat će **{action}**.', actions: { softban: 'softban', ban: 'ban', kick: 'kick' } },
  hu: { title: 'NE KÜLDJ ÜZENETEKET EBBE A CSATORNÁBA', desc: 'Ez a csatorna a spam botok elkapására szolgál. Az ide küldött üzenetek **{action}** eredményeznek.', actions: { softban: 'softban', ban: 'ban', kick: 'kick' } },
  ja: { title: 'このチャンネルにメッセージを送信しないでください', desc: 'このチャンネルはスパムボットを捕まえるためのものです。ここにメッセージを送信すると **{action}** されます。', actions: { softban: 'ソフトバン', ban: 'BAN', kick: 'キック' } },
  ko: { title: '이 채널에 메시지를 보내지 마세요', desc: '이 채널은 스팸 봇을 잡기 위한 곳입니다. 여기에 메시지를 보내면 **{action}** 처리됩니다.', actions: { softban: '소프트밴', ban: '차단', kick: '추방' } },
  lt: { title: 'NESIŲSKITE ŽINUČIŲ Į ŠĮ KANALĄ', desc: 'Šis kanalas skirtas spamo botams gaudyti. Bet kokia čia išsiųsta žinutė sukels **{action}**.', actions: { softban: 'softban', ban: 'ban', kick: 'kick' } },
  no: { title: 'IKKE SEND MELDINGER I DENNE KANALEN', desc: 'Denne kanalen brukes til å fange spam-boter. Enhver melding sendt her vil føre til **{action}**.', actions: { softban: 'softban', ban: 'ban', kick: 'kick' } },
  pl: { title: 'NIE WYSYŁAJ WIADOMOŚCI NA TYM KANALE', desc: 'Ten kanał służy do łapania botów spamujących. Każda wiadomość wysłana tutaj spowoduje **{action}**.', actions: { softban: 'softban', ban: 'ban', kick: 'kick' } },
  ro: { title: 'NU TRIMITE MESAJE ÎN ACEST CANAL', desc: 'Acest canal este folosit pentru a prinde boții de spam. Orice mesaj trimis aici va duce la **{action}**.', actions: { softban: 'softban', ban: 'ban', kick: 'kick' } },
  ru: { title: 'НЕ ОТПРАВЛЯЙТЕ СООБЩЕНИЯ В ЭТОТ КАНАЛ', desc: 'Этот канал используется для ловли спам-ботов. Любое сообщение, отправленное сюда, приведёт к **{action}**.', actions: { softban: 'софтбан', ban: 'бан', kick: 'кик' } },
  sv: { title: 'SKICKA INTE MEDDELANDEN I DENNA KANAL', desc: 'Denna kanal används för att fånga spam-botar. Alla meddelanden som skickas här leder till **{action}**.', actions: { softban: 'softban', ban: 'ban', kick: 'kick' } },
  th: { title: 'อย่าส่งข้อความในช่องนี้', desc: 'ช่องนี้ใช้สำหรับดักจับบอทสแปม ข้อความใดก็ตามที่ส่งที่นี่จะส่งผลให้ **{action}**', actions: { softban: 'softban', ban: 'แบน', kick: 'เตะ' } },
  uk: { title: 'НЕ НАДСИЛАЙТЕ ПОВІДОМЛЕННЯ В ЦЕЙ КАНАЛ', desc: 'Цей канал використовується для ловлення спам-ботів. Будь-яке повідомлення, надіслане сюди, призведе до **{action}**.', actions: { softban: 'софтбан', ban: 'бан', kick: 'кік' } },
  vi: { title: 'KHÔNG GỬI TIN NHẮN TRONG KÊNH NÀY', desc: 'Kênh này được dùng để bắt bot spam. Mọi tin nhắn gửi tại đây sẽ dẫn đến **{action}**.', actions: { softban: 'softban', ban: 'cấm', kick: 'đá' } },
  'zh-cn': { title: '请勿在此频道发送消息', desc: '此频道用于捕捉垃圾信息机器人。在此发送的任何消息都将导致 **{action}**。', actions: { softban: '软封禁', ban: '封禁', kick: '踢出' } },
  'zh-tw': { title: '請勿在此頻道發送訊息', desc: '此頻道用於捕捉垃圾訊息機器人。在此發送的任何訊息都將導致 **{action}**。', actions: { softban: '軟封禁', ban: '封禁', kick: '踢出' } },
  fa: { title: 'در این کانال پیام ارسال نکنید', desc: 'این کانال برای گرفتن ربات‌های اسپم استفاده می‌شود. هر پیامی که اینجا ارسال شود منجر به **{action}** می‌شود.', actions: { softban: 'سافت‌بن', ban: 'بن', kick: 'اخراج' } },
  he: { title: 'אל תשלחו הודעות בערוץ הזה', desc: 'הערוץ הזה משמש לתפיסת בוטי ספאם. כל הודעה שנשלחת כאן תוביל ל-**{action}**.', actions: { softban: 'softban', ban: 'חסימה', kick: 'הרחקה' } },
  ku: { title: 'نامە لەم کەناڵەدا مەنێرن', desc: 'ئەم کەناڵە بۆ گرتنی بۆتەکانی سپام بەکاردێت. هەر نامەیەک لێرە بنێردرێت دەبێتە هۆی **{action}**.', actions: { softban: 'softban', ban: 'قەدەغەکردن', kick: 'دەرکردن' } },
  sr: { title: 'НЕ ШАЉИТЕ ПОРУКЕ У ОВАЈ КАНАЛ', desc: 'Овај канал служи за хватање спам ботова. Свака порука послата овде довешће до **{action}**.', actions: { softban: 'софтбан', ban: 'бан', kick: 'кик' } },
  sk: { title: 'NEPOSIELAJTE SPRÁVY DO TOHTO KANÁLA', desc: 'Tento kanál slúži na chytanie spamových botov. Akákoľvek správa odoslaná sem povedie k **{action}**.', actions: { softban: 'softban', ban: 'ban', kick: 'kick' } },
  fil: { title: 'HUWAG MAGPADALA NG MGA MENSAHE SA CHANNEL NA ITO', desc: 'Ang channel na ito ay ginagamit upang mahuli ang mga spam bot. Anumang mensahe na ipapadala dito ay magreresulta sa **{action}**.', actions: { softban: 'softban', ban: 'ban', kick: 'kick' } },
};

function buildTrapNoticeEmbed(action, lang = 'en', avatarUrl = null, emojiUrl = NOTICE_EMOJI_URL, emojiMarkup = '⚠️') {
  const code = normalizeNoticeLang(lang);
  const tr = NOTICE_TEXT[code] || NOTICE_TEXT.en;
  const act = tr.actions[action] || tr.actions.softban;
  const embed = new EmbedBuilder()
    .setColor('#f59e0b')
    .setTitle(`${emojiMarkup} ${tr.title}`)
    .setDescription(tr.desc.replace('{action}', act))
    .setFooter({ text: 'Nebula Spam Trap' });
  if (avatarUrl) embed.setAuthor({ name: 'Nebula', iconURL: avatarUrl });
  if (emojiUrl) embed.setThumbnail(emojiUrl);
  return embed;
}

async function resolveTextChannel(guild, channelId) {
  if (!guild || !channelId) return null;
  let channel = guild.channels.cache.get(String(channelId));
  if (!channel) channel = await guild.channels.fetch(String(channelId)).catch(() => null);
  return channel?.isTextBased?.() ? channel : null;
}

/**
 * يضمن وجود روم المصيدة: يعيد استخدام الروم المحفوظ أو روم باسم honeypot، وإلا ينشئه.
 * @returns {Promise<{channel: object, created: boolean}>}
 */
async function ensureTrapChannel(guild, existingChannelId) {
  // اسم الروم = اسم البوت نفسه (نفس اسم بوتنا) — البوت هو من ينشئه ويديره
  const wantedName = trapChannelName(guild);
  const byName = guild.channels.cache.find(c => c?.isTextBased?.() && String(c.name || '').toLowerCase() === wantedName);
  if (byName) return { channel: byName, created: false };
  if (existingChannelId) {
    const existing = await resolveTextChannel(guild, existingChannelId);
    if (existing && String(existing.name || '').toLowerCase() === wantedName) return { channel: existing, created: false };
  }
  const channel = await guild.channels.create({
    name: wantedName,
    type: ChannelType.GuildText,
    topic: 'Spam trap — do not send messages here. / روم مصيدة — لا ترسل رسائل هنا.',
    reason: 'Nebula Spam Trap channel',
  });
  return { channel, created: true };
}

/**
 * ينشئ أو يحدّث رسالة التحذير داخل روم المصيدة ويثبّتها.
 * @returns {Promise<string|null>} معرف رسالة التحذير
 */
async function syncTrapNotice(guild, rawConfig) {
  const config = normalizeConfig(rawConfig);
  if (!config || !config.enabled || !config.channel_id) return null;
  const channel = await resolveTextChannel(guild, config.channel_id);
  if (!channel) return null;

  const noticeEmoji = getNoticeEmoji(guild);
  const embed = buildTrapNoticeEmbed(config.action, config.notice_lang, getBotAvatar(guild), noticeEmoji.url, noticeEmoji.markup);
  const existingId = rawConfig?.notice_message_id ? String(rawConfig.notice_message_id) : null;
  if (existingId) {
    const existing = await channel.messages?.fetch?.(existingId).catch(() => null);
    if (existing) {
      await existing.edit({ embeds: [embed] }).catch(() => {});
      return existingId;
    }
  }

  const sent = await channel.send({ embeds: [embed] }).catch(() => null);
  if (!sent) return null;
  await sent.pin?.().catch(() => {});
  return sent.id;
}

async function removeTrapNotice(guild, rawConfig) {
  const channelId = rawConfig?.channel_id;
  const messageId = rawConfig?.notice_message_id;
  if (!channelId || !messageId) return false;
  const channel = await resolveTextChannel(guild, channelId);
  if (!channel?.messages?.fetch) return false;
  const msg = await channel.messages.fetch(String(messageId)).catch(() => null);
  if (!msg) return false;
  await msg.delete().catch(() => {});
  return true;
}

module.exports = {
  getConfig,
  invalidate,
  normalizeConfig,
  handleMessage,
  buildTrapNoticeEmbed,
  ensureTrapChannel,
  trapChannelName,
  syncTrapNotice,
  removeTrapNotice,
};
