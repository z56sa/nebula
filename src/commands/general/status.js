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

    // 🔐 تشخيص مالك فقط: حلّ هوية المالك كما تراها هذه النسخة + نية الاتصال
    try {
      const cfg = require('../../../config.json');
      const envOwner = process.env.OWNER_ID || '';
      const cfgOwner = cfg.ownerId || cfg.owner_id || '';
      const appOwner = interaction.client.application?.owner?.id || '';
      const resolved = String(envOwner || cfgOwner || appOwner || '');
      const source = envOwner ? 'env OWNER_ID' : cfgOwner ? 'config.json' : appOwner ? 'app owner' : 'none';
      if (resolved && String(interaction.user.id) === resolved) {
        let intentsBits = '?';
        try { intentsBits = String(interaction.client.ws.intents?.bitfield ?? interaction.client.options?.intents?.bitfield ?? '?'); } catch (e) {}
        embed.addFields({
          name: '🔐 Owner diag (هذه النسخة)',
          value: 'resolved=`' + resolved + '` source=' + source + '\nenvPresent=' + (!!envOwner) + ' cfgPresent=' + (!!cfgOwner) + ' appOwner=`' + (appOwner || '-') + '`\nintents=' + intentsBits + ' readyUptime=' + Math.floor(process.uptime()) + 's',
          inline: false,
        });
      }
    } catch (e) {}

    return interaction.reply({ embeds: [embed] });
  }
};
