const { PermissionFlagsBits, EmbedBuilder, ChannelType } = require('discord.js');
const db = require('../database');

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
    notice_lang: ['en', 'ar'].includes(raw.notice_lang) ? raw.notice_lang : 'en',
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

function buildTrapNoticeEmbed(action, lang = 'en', avatarUrl = null, emojiUrl = NOTICE_EMOJI_URL, emojiMarkup = '⚠️') {
  let embed;
  if (lang === 'ar') {
    const arAction = action === 'kick'
      ? 'طردك من السيرفر تلقائياً'
      : action === 'ban'
        ? 'حظرك من السيرفر تلقائياً'
        : 'حظرك وطردك تلقائياً (Softban)';
    embed = new EmbedBuilder()
      .setColor('#f59e0b')
      .setTitle(`${emojiMarkup} ممنوع إرسال الرسائل في هذه القناة`)
      .setDescription(`هذه القناة مخصصة لمصيدة بوتات السبام. أي رسالة تُرسل هنا ستؤدي إلى **${arAction}**.`)
      .setFooter({ text: 'Nebula Spam Trap' });
  } else {
    const enAction = action === 'kick' ? 'kick' : action === 'ban' ? 'ban' : 'softban';
    embed = new EmbedBuilder()
      .setColor('#f59e0b')
      .setTitle(`${emojiMarkup} DO NOT SEND MESSAGES IN THIS CHANNEL`)
      .setDescription(`This channel is used to catch spam bots. Any messages sent here will result in a **${enAction}**.`)
      .setFooter({ text: 'Nebula Spam Trap' });
  }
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
