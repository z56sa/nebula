const E = require('../../utils/emojis');
const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const db = require('../../database');
const config = require('../../config.json');
const { getGuildLang, t } = require('../../utils/lang');
const { isEnabled } = require('../../utils/isEnabled');

module.exports = {
  name: 'leaderboard',
  description: 'عرض قائمة المتصدرين في السيرفر (المستويات أو Orbit)',
  aliases: ['top', 'توب', 'متصدرين'],
  data: new SlashCommandBuilder()
    .setName('leaderboard')
    .setDescription('عرض قائمة المتصدرين')
    .addStringOption(opt =>
      opt.setName('type')
        .setDescription('نوع الترتيب')
        .setRequired(false)
        .addChoices(
          { name: E.trophy + E.trophy + ' المستويات (XP)', value: 'xp' },
          { name: 'Orbit', value: 'credits' }
        )
    ),

  async execute(interaction) {
    const type = interaction.options.getString('type') || 'xp';
    const settings = db.getGuildSettings(interaction.guild.id);
    if (type === 'xp' && !isEnabled(settings.leveling_enabled, false)) {
      return interaction.reply({ content: t(interaction.guild.id, 'economy.leaderboard.disabled'), ephemeral: true });
    }
    const embed = await this.buildEmbed(interaction.guild, type);
    await interaction.reply({ embeds: [embed] });
  },

  async executePrefix(message, args) {
    const type = args[0]?.toLowerCase() === 'credits' || args[0]?.toLowerCase() === 'credit' || args[0]?.toLowerCase() === 'star' || args[0]?.toLowerCase() === 'coins' ? 'credits' : 'xp';
    const settings = db.getGuildSettings(message.guild.id);
    if (type === 'xp' && !isEnabled(settings.leveling_enabled, false)) {
      return message.reply(t(message.guild.id, 'economy.leaderboard.disabled'));
    }
    const embed = await this.buildEmbed(message.guild, type);
    await message.reply({ embeds: [embed] });
  },

  async buildEmbed(guild, type) {
    const lang = getGuildLang(guild.id);
    const embed = new EmbedBuilder().setColor(config.colors?.primary || '#5865F2').setTimestamp();

    if (type === 'xp') {
      const topUsers = db.getLeaderboard(guild.id, 10);
      embed.setTitle(t(lang, 'economy.leaderboard.title_xp', { guild: guild.name }));

      if (!topUsers || topUsers.length === 0) {
        embed.setDescription(t(lang, 'economy.leaderboard.empty_xp'));
        return embed;
      }

      const list = topUsers.map((u, i) => {
        const medal = i === 0 ? E.trophy + E.trophy : i === 1 ? E.trophy + E.trophy : i === 2 ? E.trophy + E.trophy : `**#${i + 1}**`;
        return `${medal} <@${u.user_id}> • ` + t(lang, 'economy.leaderboard.row_xp', { level: u.level || 1, xp: (u.xp || 0).toLocaleString() });
      }).join('\n');

      embed.setDescription(list);
    } else {
      const topUsers = db.getCoinsLeaderboard(guild.id, 10);
      embed.setTitle(t(lang, 'economy.leaderboard.title_coins', { guild: guild.name }));

      if (!topUsers || topUsers.length === 0) {
        embed.setDescription(t(lang, 'economy.leaderboard.empty_coins'));
        return embed;
      }

      const list = topUsers.map((u, i) => {
        const medal = i === 0 ? E.trophy + E.trophy : i === 1 ? E.trophy + E.trophy : i === 2 ? E.trophy + E.trophy : `**#${i + 1}**`;
        const coins = u.coins || u.credits || 0;
        return `${medal} <@${u.user_id}> • ` + t(lang, 'economy.leaderboard.row_coins', { coins: coins.toLocaleString() });
      }).join('\n');

      embed.setDescription(list);
    }

    return embed;
  },

  async buildPeriodEmbed(guild, period = 'daily') {
    const lang = getGuildLang(guild.id);
    const isWeekly = period === 'weekly';
    const topUsers = isWeekly
      ? (db.getWeeklyLeaderboard ? db.getWeeklyLeaderboard(guild.id, 10) : [])
      : (db.getDailyLeaderboard ? db.getDailyLeaderboard(guild.id, 10) : []);
    const embed = new EmbedBuilder().setColor(config.colors?.primary || '#5865F2').setTimestamp();
    embed.setTitle(t(lang, isWeekly ? 'economy.leaderboard.weekly_title' : 'economy.leaderboard.daily_title', { guild: guild.name }));

    if (!topUsers || topUsers.length === 0) {
      embed.setDescription(t(lang, isWeekly ? 'economy.leaderboard.empty_weekly' : 'economy.leaderboard.empty_daily'));
      return embed;
    }

    const header = t(lang, isWeekly ? 'economy.leaderboard.weekly_desc' : 'economy.leaderboard.daily_desc');
    const list = topUsers.map((u, i) => {
      const medal = i === 0 ? E.trophy + E.trophy : i === 1 ? E.trophy + E.trophy : i === 2 ? E.trophy + E.trophy : `**#${i + 1}**`;
      const gained = Number(u.period_xp != null ? u.period_xp : (isWeekly ? u.weekly_xp : u.daily_xp)) || 0;
      return `${medal} <@${u.user_id}> • ` + t(lang, 'economy.leaderboard.row_period', { xp: gained.toLocaleString(), level: u.level || 1 });
    }).join('\n');

    embed.setDescription(header + '\n\n' + list);
    return embed;
  }
};
