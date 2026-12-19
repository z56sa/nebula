const { tr: __tr } = require('../../utils/textI18n');
const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder, ChannelType } = require('discord.js');
const db = require('../../database');
const { getGuildLang, t } = require('../../utils/lang');

function calcEmbed(langOrGuild, amount) {
  const taxed = Math.floor((amount * 20) / 19) + 1;
  const diff = taxed - amount;
  const withMed = Math.floor((taxed * 20) / 19) + 1;
  return new EmbedBuilder()
    .setColor('#5865F2')
    .setTitle(t(langOrGuild, 'economy.tax.title'))
    .addFields(
      { name: t(langOrGuild, 'economy.tax.field_original'), value: amount.toLocaleString(), inline: true },
      { name: t(langOrGuild, 'economy.tax.field_transfer'), value: taxed.toLocaleString(), inline: true },
      { name: t(langOrGuild, 'economy.tax.field_deducted'), value: diff.toLocaleString(), inline: true },
      { name: t(langOrGuild, 'economy.tax.field_middleman'), value: withMed.toLocaleString(), inline: true }
    );
}

module.exports = {
  name: 'tax',
  description: __tr('حساب ضريبة بروبوت وإعداداتها'),
  aliases: ['ضريبة'],
  data: new SlashCommandBuilder()
    .setName('tax')
    .setDescription('ProBot tax calculator and settings')
    .addSubcommand(sub =>
      sub.setName('calc')
        .setDescription(__tr('حساب ضريبة بروبوت'))
        .addIntegerOption(opt => opt.setName('amount').setDescription('المبلغ').setMinValue(1).setRequired(true)))
    .addSubcommand(sub =>
      sub.setName('mode')
        .setDescription(__tr('تحديد نمط الضريبة'))
        .addStringOption(opt => opt.setName('mode').setDescription('النمط').setRequired(true)))
    .addSubcommand(sub =>
      sub.setName('line')
        .setDescription(__tr('تحديد خط لروم الضريبة'))
        .addStringOption(opt => opt.setName('line').setDescription('الخط').setRequired(true)))
    .addSubcommand(sub =>
      sub.setName('room')
        .setDescription(__tr('تحديد روم يحسب فيه الضريبة تلقائيا'))
        .addChannelOption(opt => opt.setName('channel').setDescription('الروم').addChannelTypes(ChannelType.GuildText).setRequired(true))),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    if (sub === 'calc') {
      const amount = interaction.options.getInteger('amount');
      return interaction.reply({ embeds: [calcEmbed(interaction.guild.id, amount)] });
    }
    if (!interaction.member.permissions.has(PermissionFlagsBits.ManageGuild)) {
      return interaction.reply({ content: t(interaction.guild.id, 'common.no_manage_perm'), flags: 64 });
    }
    if (sub === 'mode') {
      const mode = interaction.options.getString('mode');
      db.updateGuildSetting(interaction.guild.id, 'tax_mode', mode);
      return interaction.reply({ content: t(interaction.guild.id, 'economy.taxmode.set', { mode }) });
    }
    if (sub === 'line') {
      const line = interaction.options.getString('line');
      db.updateGuildSetting(interaction.guild.id, 'tax_line', line);
      return interaction.reply({ content: t(interaction.guild.id, 'economy.taxline.set') });
    }
    const channel = interaction.options.getChannel('channel');
    db.updateGuildSetting(interaction.guild.id, 'tax_channel', channel.id);
    return interaction.reply({ content: t(interaction.guild.id, 'economy.taxroom.set') });
  },

  async executePrefix(message, args) {
    args = args || [];
    const first = String(args[0] || '').toLowerCase();
    if (first === 'mode' || first === 'line' || first === 'room') {
      if (!message.member.permissions.has(PermissionFlagsBits.ManageGuild)) {
        return message.reply(t(message.guild.id, 'common.no_manage_perm'));
      }
      if (first === 'mode') {
        const mode = args[1] || '';
        if (!mode) return message.reply('`#tax mode <mode>`');
        db.updateGuildSetting(message.guild.id, 'tax_mode', mode);
        return message.reply(t(message.guild.id, 'economy.taxmode.set', { mode }));
      }
      if (first === 'line') {
        const line = args.slice(1).join(' ');
        if (!line) return message.reply('`#tax line <text>`');
        db.updateGuildSetting(message.guild.id, 'tax_line', line);
        return message.reply(t(message.guild.id, 'economy.taxline.set'));
      }
      const channel = message.mentions.channels.first() || (args[1] ? message.guild.channels.cache.get(String(args[1]).replace(/[<#>]/g, '')) : null);
      if (!channel) return message.reply('`#tax room <#channel>`');
      db.updateGuildSetting(message.guild.id, 'tax_channel', channel.id);
      return message.reply(t(message.guild.id, 'economy.taxroom.set'));
    }
    const amount = Number(args[0] || 0);
    if (!amount || amount < 1) {
      return message.reply('`#tax <amount>` · `#tax mode <mode>` · `#tax line <text>` · `#tax room <#channel>`');
    }
    const lang = getGuildLang(message.guild.id);
    return message.reply({ embeds: [calcEmbed(lang, amount)] });
  }
};
