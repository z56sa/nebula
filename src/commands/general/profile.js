const E = require('../../utils/emojis');
const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const db = require('../../database');
const { t } = require('../../utils/lang');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('profile')
    .setDescription('View your profile card')
    .addUserOption(opt =>
      opt.setName('target')
        .setDescription('User to view profile for')
        .setRequired(false)),
  async execute(interaction) {
    const uid = interaction.user.id;
    const gid = interaction.guild.id;
    const target = interaction.options.getUser('target') || interaction.user;

    try {
      const user = db.prepare('SELECT * FROM users WHERE user_id = ? AND guild_id = ?').get(target.id, gid);
      if (!user) {
        return interaction.reply({ content: t(gid, 'economy.user_not_found', { user: target.tag }), ephemeral: true });
      }

      const xpNeededForLevel = 100;
      const xpToNextLevel = Math.max(0, xpNeededForLevel - (user.xp || 0));
      const xpProgress = user.xp ? Math.min(100, (user.xp / xpNeededForLevel) * 100) : 0;
      const lastDaily = user.last_daily ? Math.floor(user.last_daily / 1000) : Math.floor(Date.now() / 1000);
      const dailyStr = `<t:${lastDaily}:R>`;

      const embed = new EmbedBuilder()
        .setColor('#9b59b6')
        .setTitle(`${E.user} ملف {user}`)
        .addFields(
          { name: '👤 الاسم', value: target.tag, inline: true },
          { name: '💰 الرصيد', value: `${user.coins || 0} Orbit Coin`, inline: true },
          { name: '🏆 المستوى', value: `Level ${user.level || 1} (${user.xp || 0} XP)`, inline: true },
          { name: '🌟 السمعة', value: `${user.reputation || 0}`, inline: true },
          { name: '📅 آخر يومية', value: dailyStr, inline: true }
        )
        .setThumbnail(target.displayAvatarURL({ dynamic: true }))
        .setFooter({ text: t(gid, 'economy.your_profile') })
        .setTimestamp();

      const progressBar = '▮▯▯▯▯▯▯▯▯▯'.split('').map((_, i) => i < Math.round(xpProgress / 10) ? '▮' : '▯').join('');
      embed.setDescription(
        t(gid, 'economy.xp_progress', { progress: progressBar, percent: Math.round(xpProgress) })
      );

      return interaction.reply({ embeds: [embed] });
    } catch (e) {
      console.error('[profile command] Error:', e.message);
      interaction.reply({ content: t(gid, 'economy.error'), ephemeral: true });
    }
  }
};
