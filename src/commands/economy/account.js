const { SlashCommandBuilder, EmbedBuilder, AttachmentBuilder } = require('discord.js');
const database = require('../../database');
const { getGuildLang, t } = require('../../utils/lang');
const { collectUserData, deleteUserData } = require('../../services/userData');

function rawDb() { return database.db; }

function buildInventoryEmbed(guildId, userId) {
  const lang = getGuildLang(guildId);
  let rows = [];
  try {
    rows = rawDb().prepare(`
      SELECT ui.item_id, ui.quantity, ui.is_active, ui.expires_at, ui.created_at, si.name AS item_name, si.item_type
      FROM user_inventory ui
      LEFT JOIN store_items si ON si.id = ui.item_id
      WHERE ui.user_id = ? AND ui.guild_id = ?
      ORDER BY ui.created_at DESC, ui.id DESC
      LIMIT 50
    `).all(String(userId), String(guildId));
  } catch (e) { rows = []; }

  const embed = new EmbedBuilder()
    .setColor('#9831f9')
    .setTitle(t(lang, 'economy.inventory.title'));

  if (!rows.length) {
    embed.setDescription(t(lang, 'economy.inventory.empty'));
    return embed;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const lines = rows.slice(0, 20).map(r => {
    const name = r.item_name || ('#' + r.item_id);
    const active = Number(r.is_active || 0) === 1 && (!r.expires_at || Number(r.expires_at) > nowSec);
    let line = '• **' + name + '**';
    if (Number(r.quantity || 1) > 1) line += ' ×' + r.quantity;
    line += ' — ' + t(lang, active ? 'economy.inventory.active' : 'economy.inventory.inactive');
    if (r.expires_at) line += ' (' + new Date(Number(r.expires_at) * 1000).toISOString().slice(0, 10) + ')';
    return line;
  });
  embed.setDescription(lines.join('\n'));
  embed.setFooter({ text: t(lang, 'economy.inventory.footer') + ' (' + rows.length + ')' });
  return embed;
}

function buildExportAttachment(userId) {
  const data = collectUserData(rawDb(), userId);
  const json = JSON.stringify(data, null, 2);
  return new AttachmentBuilder(Buffer.from(json, 'utf8'), { name: 'nebula-my-data.json' });
}

async function runDelete(userId) {
  let tursoSync = null;
  try { tursoSync = require('../../database/tursoSync'); } catch (e) {}
  return deleteUserData(rawDb(), userId, tursoSync);
}

module.exports = {
  name: 'account',
  description: 'مخزونك وبياناتك: العرض والتصدير والحذف',
  aliases: ['inventory', 'privacy', 'mydata', 'مخزون', 'بياناتي', 'حسابي'],
  category: 'economy',
  data: new SlashCommandBuilder()
    .setName('account')
    .setDescription('Your inventory and account data')
    .addSubcommand(sub =>
      sub.setName('inventory')
        .setDescription('Show your shop inventory in this server'))
    .addSubcommand(sub =>
      sub.setName('export')
        .setDescription('Download all data Nebula stores about you (JSON)'))
    .addSubcommand(sub =>
      sub.setName('delete')
        .setDescription('Permanently delete all your Nebula data')
        .addBooleanOption(opt =>
          opt.setName('confirm')
            .setDescription('Confirm permanent deletion (cannot be undone)')
            .setRequired(false))),

  async execute(interaction) {
    const lang = getGuildLang(interaction.guild.id);
    const sub = interaction.options.getSubcommand();
    if (sub === 'export') {
      const attachment = buildExportAttachment(interaction.user.id);
      const embed = new EmbedBuilder()
        .setColor('#9831f9')
        .setTitle(t(lang, 'account.export_title'))
        .setDescription(t(lang, 'account.export_desc'));
      return interaction.reply({ embeds: [embed], files: [attachment], flags: 64 });
    }
    if (sub === 'delete') {
      const confirm = interaction.options.getBoolean('confirm') || false;
      if (!confirm) {
        const embed = new EmbedBuilder()
          .setColor('#f29a17')
          .setTitle(t(lang, 'account.title'))
          .setDescription(t(lang, 'account.delete_warning') + '\n' + t(lang, 'account.delete_hint'));
        return interaction.reply({ embeds: [embed], flags: 64 });
      }
      await interaction.deferReply({ flags: 64 });
      const result = await runDelete(interaction.user.id);
      return interaction.editReply(result.ok
        ? t(lang, 'account.delete_done')
        : t(lang, 'account.delete_failed'));
    }
    return interaction.reply({ embeds: [buildInventoryEmbed(interaction.guild.id, interaction.user.id)] });
  },

  async executePrefix(message, args) {
    const lang = getGuildLang(message.guild.id);
    const action = String(args[0] || 'inventory').toLowerCase();
    if (action === 'export') {
      const attachment = buildExportAttachment(message.author.id);
      const embed = new EmbedBuilder()
        .setColor('#9831f9')
        .setTitle(t(lang, 'account.export_title'))
        .setDescription(t(lang, 'account.export_desc'));
      return message.reply({ embeds: [embed], files: [attachment] });
    }
    if (action === 'delete') {
      const confirmed = args.some(a => String(a).toLowerCase() === 'confirm');
      if (!confirmed) {
        return message.reply(t(lang, 'account.delete_warning') + '\n' + t(lang, 'account.delete_hint') + '\n`#account delete confirm`');
      }
      const result = await runDelete(message.author.id);
      return message.reply(result.ok ? t(lang, 'account.delete_done') : t(lang, 'account.delete_failed'));
    }
    return message.reply({ embeds: [buildInventoryEmbed(message.guild.id, message.author.id)] });
  },
};
