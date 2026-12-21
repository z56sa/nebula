/**
 * Public bot onboarding: sends a localized welcome embed when Nebula joins a guild.
 */
const { EmbedBuilder, ChannelType, PermissionFlagsBits, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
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

function buildOnboardingComponents(guild) {
  const lang = resolveGuildLang(guild);
  const row = new ActionRowBuilder();
  const dash = getDashboardBaseUrl();
  if (dash) {
    row.addComponents(new ButtonBuilder()
      .setLabel(String(t(lang, 'events.onboarding.btn_dashboard')).slice(0, 80))
      .setStyle(ButtonStyle.Link)
      .setURL(dash));
  }
  row.addComponents(
    new ButtonBuilder()
      .setCustomId('onboard_quick_setup')
      .setLabel(String(t(lang, 'events.onboarding.btn_setup')).slice(0, 80))
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('onboard_help')
      .setLabel(String(t(lang, 'events.onboarding.btn_help')).slice(0, 80))
      .setStyle(ButtonStyle.Secondary)
  );
  return [row];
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
      components: buildOnboardingComponents(guild),
      allowedMentions: { parse: [] }
    });
    return true;
  } catch (e) {
    logger.warn('[Onboarding] send failed: ' + (e && e.message ? e.message : e));
    return false;
  }
}

/**
 * Handles onboarding buttons:
 *  - onboard_quick_setup: applies safe recommended defaults (requires Manage Server)
 *  - onboard_help: shows a short localized help card
 */
async function handleInteraction(interaction) {
  if (!interaction || typeof interaction.isButton !== 'function' || !interaction.isButton()) return false;
  const customId = String(interaction.customId || '');
  if (!customId.startsWith('onboard_')) return false;
  const lang = resolveGuildLang(interaction.guild);

  if (customId === 'onboard_help') {
    const embed = new EmbedBuilder()
      .setColor(config.colors?.primary || '#7c3aed')
      .setTitle(t(lang, 'events.onboarding.help_title'))
      .setDescription(t(lang, 'events.onboarding.help_desc'))
      .setTimestamp();
    const links = [];
    const dash = getDashboardBaseUrl();
    const support = getSupportServerUrl();
    if (dash) links.push(`[${t(lang, 'events.onboarding.dashboard')}](${dash})`);
    if (support) links.push(`[${t(lang, 'events.onboarding.support')}](${support})`);
    if (links.length) {
      embed.addFields({ name: t(lang, 'events.onboarding.links_field'), value: links.join('\n'), inline: false });
    }
    await interaction.reply({ embeds: [embed], flags: 64 }).catch(() => {});
    return true;
  }

  if (customId === 'onboard_quick_setup') {
    const perms = interaction.memberPermissions;
    const allowed = !!(perms && typeof perms.has === 'function' &&
      (perms.has(PermissionFlagsBits.ManageGuild) || perms.has(PermissionFlagsBits.Administrator)));
    if (!allowed) {
      await interaction.reply({ content: t(lang, 'events.onboarding.need_manage'), flags: 64 }).catch(() => {});
      return true;
    }
    if (!interaction.guildId || !interaction.guild) {
      await interaction.reply({ content: t(lang, 'events.onboarding.quick_failed'), flags: 64 }).catch(() => {});
      return true;
    }
    try {
      const db = require('../database');
      const settings = db.getGuildSettings ? (db.getGuildSettings(interaction.guildId) || {}) : {};
      const set = (key, value) => {
        try { db.setGuildSetting(interaction.guildId, key, value); } catch {}
      };
      set('auto_publish', 1);
      set('leveling_enabled', 1);
      set('anti_spam', 1);
      set('anti_mass_mention', 1);
      const sys = interaction.guild.systemChannel;
      if (sys && sys.id) {
        if (!settings.welcome_channel) {
          set('welcome_channel', sys.id);
          set('welcome_enabled', 1);
        }
        if (!settings.log_channel) set('log_channel', sys.id);
      }
      const embed = new EmbedBuilder()
        .setColor(config.colors?.success || '#22c55e')
        .setTitle(t(lang, 'events.onboarding.quick_title'))
        .setDescription(t(lang, 'events.onboarding.quick_desc'))
        .setTimestamp();
      await interaction.reply({ embeds: [embed], flags: 64 }).catch(() => {});
    } catch (e) {
      logger.warn('[Onboarding] quick setup failed: ' + (e && e.message ? e.message : e));
      await interaction.reply({ content: t(lang, 'events.onboarding.quick_failed'), flags: 64 }).catch(() => {});
    }
    return true;
  }
  return false;
}

module.exports = {
  resolveGuildLang,
  buildOnboardingEmbed,
  buildOnboardingComponents,
  findWelcomeChannel,
  sendOnboarding,
  handleInteraction
};
