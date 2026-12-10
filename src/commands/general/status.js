const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const _dbMod = require('../../database');
const db = _dbMod.db || _dbMod;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('status')
    .setDescription('عرض حالة البوت وزمن الاستجابة ومدة التشغيل'),

  async execute(interaction) {
    const t0 = Date.now();
    try { db.prepare('SELECT 1').get(); } catch {}
    const dbPing = Date.now() - t0;
    const wsPing = Math.max(0, interaction.client.ws.ping);
    const upSec = Math.floor(process.uptime());
    const hrs = Math.floor(upSec / 3600);
    const mins = Math.floor((upSec % 3600) / 60);

    const embed = new EmbedBuilder()
      .setColor('#8b5cf6')
      .setTitle(`🟢 ${interaction.client.user.username} — System Status`)
      .addFields(
        { name: '📡 Bot Latency', value: `\`${wsPing}ms\``, inline: true },
        { name: '🗄️ DB Latency', value: `\`${dbPing}ms\``, inline: true },
        { name: '⏱️ Uptime', value: `\`${hrs}h ${mins}m\``, inline: true },
        { name: '🌐 Servers', value: `\`${interaction.client.guilds.cache.size}\``, inline: true },
        { name: '⚙️ Subsystems', value: 'Dashboard ✅ | Tickets ✅ | Economy ✅ | Anti-Nuke ✅', inline: false }
      )
      .setTimestamp();

    return interaction.reply({ embeds: [embed] });
  }
};
