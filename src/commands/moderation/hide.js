const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { getGuildLang, t } = require('../../utils/lang');

async function doHideInteraction(interaction, lang) {
  if (!interaction.member.permissions.has(PermissionFlagsBits.ManageChannels)) {
    return interaction.reply({ content: t(lang, 'moderation.hide.no_perm'), flags: 64 });
  }
  await interaction.deferReply().catch(() => { });
  await interaction.channel.permissionOverwrites.edit(interaction.guild.roles.everyone, {
    ViewChannel: false
  });
  await interaction.editReply(t(lang, 'moderation.hide.done'));
}

async function doUnhideInteraction(interaction, lang) {
  if (!interaction.member.permissions.has(PermissionFlagsBits.ManageChannels)) {
    return interaction.reply({ content: t(lang, 'moderation.unhide.no_perm'), flags: 64 });
  }
  const botMember = interaction.guild.members.me || await interaction.guild.members.fetchMe().catch(() => null);
  if (!botMember?.permissions.has(PermissionFlagsBits.ManageChannels)) {
    return interaction.reply({ content: t(lang, 'moderation.unhide.bot_no_perm'), flags: 64 });
  }
  await interaction.deferReply().catch(() => { });
  try {
    await interaction.channel.permissionOverwrites.edit(interaction.guild.roles.everyone, {
      ViewChannel: null
    });
    await interaction.editReply(t(lang, 'moderation.unhide.done'));
  } catch (err) {
    await interaction.editReply({ content: t(lang, 'moderation.unhide.fail') }).catch(() => {});
  }
}

async function doHidePrefix(message, lang) {
  if (!message.member.permissions.has(PermissionFlagsBits.ManageChannels)) {
    return message.reply(t(lang, 'moderation.hide.no_perm'));
  }
  await message.channel.permissionOverwrites.edit(message.guild.roles.everyone, {
    ViewChannel: false
  });
  await message.channel.send(t(lang, 'moderation.hide.done'));
}

async function doUnhidePrefix(message, lang) {
  if (!message.member.permissions.has(PermissionFlagsBits.ManageChannels)) {
    return message.reply(t(lang, 'moderation.unhide.no_perm'));
  }
  const botMember = message.guild.members.me || await message.guild.members.fetchMe().catch(() => null);
  if (!botMember?.permissions.has(PermissionFlagsBits.ManageChannels)) {
    return message.reply(t(lang, 'moderation.unhide.bot_no_perm'));
  }
  try {
    await message.channel.permissionOverwrites.edit(message.guild.roles.everyone, {
      ViewChannel: null
    });
    await message.channel.send(t(lang, 'moderation.unhide.done'));
  } catch (err) {
    await message.reply(t(lang, 'moderation.unhide.fail'));
  }
}

module.exports = {
  name: 'hide',
  description: 'إخفاء/إظهار الروم الحالي عن الأعضاء العاديين',
  aliases: ['اخفاء', 'هايد', 'انهايد', 'الغاء-الاخفاء', 'show', 'اظهار', 'شو'],
  data: new SlashCommandBuilder()
    .setName('hide')
    .setDescription('Hide or unhide the current channel')
    .addSubcommand(s => s.setName('hide').setDescription('Hide the current channel from members'))
    .addSubcommand(s => s.setName('unhide').setDescription('Unhide the current channel for members'))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),

  async execute(interaction) {
    const lang = getGuildLang(interaction.guild?.id);
    if (interaction.options.getSubcommand() === 'unhide') return doUnhideInteraction(interaction, lang);
    return doHideInteraction(interaction, lang);
  },

  async executePrefix(message, args) {
    const lang = getGuildLang(message.guild?.id);
    if (String((args && args[0]) || '').toLowerCase() === 'unhide') return doUnhidePrefix(message, lang);
    return doHidePrefix(message, lang);
  }
};
