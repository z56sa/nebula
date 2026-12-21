/**
 * Public bot onboarding: sends a localized welcome embed when Nebula joins a guild.
 */
const { EmbedBuilder, ChannelType, PermissionFlagsBits } = require('discord.js');
const config = require('../../config.json');
const { t, normalizeLang } = require('../utils/lang');
const { getDashboardBaseUrl, getSupportServerUrl } = require('../utils/publicUrls');
const logger = require('../utils/logger');

function resolveGuildLang(guild) {
  try {
    return normalizeLang(guild && guild.preferredLocale ? guild.preferredLocale : 'EN');
  } catch {
    return 'EN';
  }
}

function buildOnboardingEmbed(guild, client) {
  const lang = resolveGuildLang(guild);
  const links = [];
  const dash = getDashboardBaseUrl();
  const support = getSupportServerUrl();
  if (dash) links.push(`[${t(lang, 'events.onboarding.dashboard')}](${dash})`);
  if (support) links.push(`[${t(lang, 'events.onboarding.support')}](${support})`);

  const embed = new EmbedBuilder()
    .setColor(config.colors?.primary || '#7c3aed')
    .setTitle(t(lang, 'events.onboarding.title'))
    .setDescription(t(lang, 'events.onboarding.desc', { guild: (guild && guild.name) || 'Discord' }))
    .setTimestamp();

  const footer = { text: t(lang, 'events.onboarding.footer') };
  try {
    const avatar = client && client.user && typeof client.user.displayAvatarURL === 'function'
      ? client.user.displayAvatarURL()
      : null;
    if (avatar) footer.iconURL = avatar;
  } catch {}
  embed.setFooter(footer);

  if (links.length) {
    embed.addFields({
      name: t(lang, 'events.onboarding.links_field'),
      value: links.join('\n'),
      inline: false
    });
  }
  return embed;
}

function findWelcomeChannel(guild) {
  try {
    const me = guild && guild.members ? guild.members.me : null;
    const canSend = (ch) => {
      if (!ch || typeof ch.isTextBased !== 'function' || !ch.isTextBased()) return false;
      if (!me || typeof ch.permissionsFor !== 'function') return true;
      const perms = ch.permissionsFor(me);
      if (!perms || typeof perms.has !== 'function') return true;
      return perms.has(PermissionFlagsBits.ViewChannel) && perms.has(PermissionFlagsBits.SendMessages);
    };
    if (guild && guild.systemChannel && canSend(guild.systemChannel)) return guild.systemChannel;
    const channels = guild && guild.channels ? guild.channels.cache : null;
    if (!channels) return null;
    for (const ch of channels.values()) {
      if (ch && ch.type === ChannelType.GuildText && canSend(ch)) return ch;
    }
  } catch {}
  return null;
}

async function sendOnboarding(guild, client) {
  try {
    if (!guild) return false;
    const channel = findWelcomeChannel(guild);
    if (!channel) return false;
    await channel.send({
      embeds: [buildOnboardingEmbed(guild, client)],
      allowedMentions: { parse: [] }
    });
    return true;
  } catch (e) {
    logger.warn('[Onboarding] send failed: ' + (e && e.message ? e.message : e));
    return false;
  }
}

module.exports = {
  resolveGuildLang,
  buildOnboardingEmbed,
  findWelcomeChannel,
  sendOnboarding
};
