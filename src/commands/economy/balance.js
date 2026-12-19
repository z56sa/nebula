const { tr: __tr } = require('../../utils/textI18n');
const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const db = require('../../database');
const { getGuildLang, t } = require('../../utils/lang');

module.exports = {
  name: 'balance',
  description: __tr('عرض رصيدك الحالي من عملة Orbit أو رصيد عضو آخر'),
  aliases: ['bal', 'رصيد', 'فلوس', 'credits', 'coins'],
  data: new SlashCommandBuilder()
    .setName('balance')
    .setDescription(__tr('عرض رصيدك الحالي من العملات'))
    .addUserOption(opt =>
      opt.setName('user')
        .setDescription(__tr('العضو المراد فحص رصيده (اختياري)'))
        .setRequired(false)
    ),

  async execute(interaction) {
    const target = interaction.options.getUser('user') || interaction.user;
    const guildId = interaction.guild.id;
    const lang = getGuildLang(guildId);
    const userData = db.getUser(target.id, guildId);
    const balance = userData.coins || 0;
    const _hideBal = String(target.id) !== String(interaction.user.id) && db.isHiddenFrom(target.id, 'balance');
    const level = userData.level || 1;
    const xp = userData.xp || 0;

    const embed = new EmbedBuilder()
      .setColor('#9333EA')
      .setAuthor({
        name: t(lang, 'economy.balance.author', { name: target.username }),
        iconURL: target.displayAvatarURL({ dynamic: true })
      })
      .setThumbnail(target.displayAvatarURL({ dynamic: true }))
      .addFields(
        { name: t(lang, 'economy.balance.field_balance'), value: _hideBal ? __tr('`مخفي`') : `\`${balance.toLocaleString()}\` Orbit`, inline: true },
        { name: t(lang, 'economy.balance.field_level'), value: `\`${level}\``, inline: true },
        { name: t(lang, 'economy.balance.field_xp'), value: `\`${xp.toLocaleString()}\``, inline: true }
      )
      .setFooter({ text: t(lang, 'economy.balance.footer'), iconURL: interaction.guild.iconURL({ dynamic: true }) })
      .setTimestamp();

    await interaction.reply({ embeds: [embed] });
  },

  async executePrefix(message, args) {
    const target = message.mentions.users.first() ||
      (args[0] ? await message.client.users.fetch(args[0]).catch(() => null) : null) ||
      message.author;

    const guildId = message.guild.id;
    const lang = getGuildLang(guildId);
    const userData = db.getUser(target.id, guildId);
    const balance = userData.coins || 0;
    const _hideBal = String(target.id) !== String(message.author.id) && db.isHiddenFrom(target.id, 'balance');
    const level = userData.level || 1;
    const xp = userData.xp || 0;

    const embed = new EmbedBuilder()
      .setColor('#9333EA')
      .setAuthor({
        name: t(lang, 'economy.balance.author', { name: target.username }),
        iconURL: target.displayAvatarURL({ dynamic: true })
      })
      .setThumbnail(target.displayAvatarURL({ dynamic: true }))
      .addFields(
        { name: t(lang, 'economy.balance.field_balance'), value: _hideBal ? __tr('`مخفي`') : `\`${balance.toLocaleString()}\` Orbit`, inline: true },
        { name: t(lang, 'economy.balance.field_level'), value: `\`${level}\``, inline: true },
        { name: t(lang, 'economy.balance.field_xp'), value: `\`${xp.toLocaleString()}\``, inline: true }
      )
      .setFooter({ text: t(lang, 'economy.balance.footer'), iconURL: message.guild.iconURL({ dynamic: true }) })
      .setTimestamp();

    await message.reply({ embeds: [embed] });
  }
};
