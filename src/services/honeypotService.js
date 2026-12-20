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

function buildTrapNoticeEmbed(action, lang = 'en') {
  if (lang === 'ar') {
    const arAction = action === 'kick'
      ? 'طردك من السيرفر تلقائياً'
      : action === 'ban'
        ? 'حظرك من السيرفر تلقائياً'
        : 'حظرك وطردك تلقائياً (Softban)';
    return new EmbedBuilder()
      .setColor('#f59e0b')
      .setTitle('⚠️ ممنوع إرسال الرسائل في هذه القناة')
      .setDescription(`هذه القناة مخصصة لمصيدة بوتات السبام. أي رسالة تُرسل هنا ستؤدي إلى **${arAction}**.`)
      .setFooter({ text: 'Nebula Spam Trap' });
  }
  const enAction = action === 'kick' ? 'kick' : action === 'ban' ? 'ban' : 'softban';
  return new EmbedBuilder()
    .setColor('#f59e0b')
    .setTitle('DO NOT SEND MESSAGES IN THIS CHANNEL')
    .setDescription(`This channel is used to catch spam bots. Any messages sent here will result in a **${enAction}**.`)
    .setFooter({ text: 'Nebula Spam Trap' });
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
  // الأولوية دائماً لروم باسم honeypot — البوت هو من ينشئه ويديره
  const byName = guild.channels.cache.find(c => c?.isTextBased?.() && String(c.name || '').toLowerCase() === 'honeypot');
  if (byName) return { channel: byName, created: false };
  if (existingChannelId) {
    const existing = await resolveTextChannel(guild, existingChannelId);
    if (existing && String(existing.name || '').toLowerCase() === 'honeypot') return { channel: existing, created: false };
  }
  const channel = await guild.channels.create({
    name: 'honeypot',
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

  const embed = buildTrapNoticeEmbed(config.action, config.notice_lang);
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
  syncTrapNotice,
  removeTrapNotice,
};
