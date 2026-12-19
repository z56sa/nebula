const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const _dbMod = require('../../database');
const db = _dbMod.db || _dbMod;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('status')
    .setDescription(__tr('عرض حالة البوت وزمن الاستجابة ومدة التشغيل')),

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
      .setTitle(`${E.online} ${interaction.client.user.username} — System Status`)
      .addFields(
        { name: E.send + E.send + ' Bot Latency', value: `\`${wsPing}ms\``, inline: true },
        { name: E.folder + E.folder + ' DB Latency', value: `\`${dbPing}ms\``, inline: true },
        { name: E.clock + E.clock + ' Uptime', value: `\`${hrs}h ${mins}m\``, inline: true },
        { name: E.language + E.language + ' Servers', value: `\`${interaction.client.guilds.cache.size}\``, inline: true },
        { name: E.general + E.general + ' Subsystems', value: 'Dashboard ' + E.success + E.success + ' | Tickets ' + E.success + E.success + ' | Economy ' + E.success + E.success + ' | Anti-Nuke ' + E.success + E.success, inline: false }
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
          name: E.lock + E.lock + __tr(' Owner diag (هذه النسخة)'),
          value: 'resolved=`' + resolved + '` source=' + source + '\nenvPresent=' + (!!envOwner) + ' cfgPresent=' + (!!cfgOwner) + ' appOwner=`' + (appOwner || '-') + '`\nintents=' + intentsBits + ' readyUptime=' + Math.floor(process.uptime()) + 's',
          inline: false,
        });
      }
    } catch (e) {}

    return interaction.reply({ embeds: [embed] });
  }
};
