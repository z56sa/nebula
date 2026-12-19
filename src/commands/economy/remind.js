const { tr: __tr } = require('../../utils/textI18n');
const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const db = require('../../database');
const { getGuildLang, t } = require('../../utils/lang');

const MAX_MINUTES = 10080; // 7 أيام

function whenFmt(tsSec) {
  return new Date(Number(tsSec) * 1000).toLocaleString('en-GB');
}

function buildListEmbed(guildId, userId) {
  const lang = getGuildLang(guildId);
  const rows = db.getUserReminders(userId);
  const embed = new EmbedBuilder().setColor('#9831f9').setTitle(t(lang, 'remind.title'));
  if (!rows.length) {
    embed.setDescription(t(lang, 'remind.none'));
    return embed;
  }
  const lines = rows.slice(0, 15).map(r =>
    '`#' + r.id + '` <t:' + Number(r.remind_at) + ':R> — ' + String(r.message || '').slice(0, 90));
  embed.setDescription(t(lang, 'remind.list_title') + '\n' + lines.join('\n'));
  return embed;
}

module.exports = {
  name: 'remind',
  description: __tr('تذكير شخصي مجدول بعد دقائق'),
  aliases: ['reminder', 'ذكرني'],
  category: 'economy',
  data: new SlashCommandBuilder()
    .setName('remind')
    .setDescription('Set a personal reminder')
    .addSubcommand(sub =>
      sub.setName('set')
        .setDescription('Remind you after the given minutes')
        .addIntegerOption(opt =>
          opt.setName('minutes')
            .setDescription('After how many minutes')
            .setMinValue(1)
            .setMaxValue(MAX_MINUTES)
            .setRequired(true))
        .addStringOption(opt =>
          opt.setName('text')
            .setDescription('What to remind you about')
            .setMaxLength(500)
            .setRequired(true)))
    .addSubcommand(sub =>
      sub.setName('list')
        .setDescription('List your upcoming reminders'))
    .addSubcommand(sub =>
      sub.setName('cancel')
        .setDescription('Cancel a reminder by its id')
        .addIntegerOption(opt =>
          opt.setName('id')
            .setDescription('Reminder id from the list')
            .setMinValue(1)
            .setRequired(true))),

  async execute(interaction) {
    const lang = getGuildLang(interaction.guild.id);
    const sub = interaction.options.getSubcommand();
    if (sub === 'list') {
      return interaction.reply({ embeds: [buildListEmbed(interaction.guild.id, interaction.user.id)], flags: 64 });
    }
    if (sub === 'cancel') {
      const id = interaction.options.getInteger('id');
      const ok = db.deleteReminder(id, interaction.user.id);
      return interaction.reply({ content: t(lang, ok ? 'remind.cancelled' : 'remind.not_found'), flags: 64 });
    }
    const minutes = Math.min(MAX_MINUTES, Math.max(1, Number(interaction.options.getInteger('minutes') || 1)));
    const text = String(interaction.options.getString('text') || '').trim().slice(0, 500);
    const remindAt = Math.floor(Date.now() / 1000) + minutes * 60;
    db.createReminder(interaction.user.id, interaction.guild.id, interaction.channelId, text, remindAt);
    return interaction.reply({ content: t(lang, 'remind.set_done', { time: whenFmt(remindAt) }), flags: 64 });
  },

  async executePrefix(message, args) {
    const lang = getGuildLang(message.guild.id);
    const first = String(args[0] || '').toLowerCase();
    if (first === 'list') {
      return message.reply({ embeds: [buildListEmbed(message.guild.id, message.author.id)] });
    }
    if (first === 'cancel') {
      const ok = db.deleteReminder(Number(args[1] || 0), message.author.id);
      return message.reply(t(lang, ok ? 'remind.cancelled' : 'remind.not_found'));
    }
    const minutes = Math.min(MAX_MINUTES, Math.max(1, Number(first) || 0));
    const text = args.slice(1).join(' ').trim();
    if (!minutes || !text) {
      return message.reply('`#remind <minutes> <text>` · `#remind list` · `#remind cancel <id>`');
    }
    const remindAt = Math.floor(Date.now() / 1000) + minutes * 60;
    db.createReminder(message.author.id, message.guild.id, message.channelId, text.slice(0, 500), remindAt);
    return message.reply(t(lang, 'remind.set_done', { time: whenFmt(remindAt) }));
  },
};
