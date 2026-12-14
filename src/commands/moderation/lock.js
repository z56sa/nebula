const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const { getGuildLang, t } = require('../../utils/lang');

async function doLockInteraction(interaction, lang) {
  if (!interaction.member.permissions.has(PermissionFlagsBits.ManageChannels)) {
    return interaction.reply({ content: t(lang, 'moderation.lock.no_perm'), flags: 64 });
  }
  const botMember = interaction.guild.members.me || await interaction.guild.members.fetchMe().catch(() => null);
  if (!botMember?.permissions.has(PermissionFlagsBits.ManageChannels)) {
    return interaction.reply({ content: t(lang, 'moderation.lock.bot_no_perm'), flags: 64 });
  }
  await interaction.deferReply().catch(() => { });
  try {
    await interaction.channel.permissionOverwrites.edit(interaction.guild.roles.everyone, {
      SendMessages: false
    });
    await interaction.editReply({ content: t(lang, 'moderation.lock.done') });
  } catch (err) {
    await interaction.editReply({ content: t(lang, 'moderation.lock.fail') }).catch(() => {});
  }
}

async function doUnlockInteraction(interaction, lang) {
  if (!interaction.member.permissions.has(PermissionFlagsBits.ManageChannels)) {
    return interaction.reply({ content: t(lang, 'moderation.unlock.no_perm'), flags: 64 });
  }
  const botMember = interaction.guild.members.me || await interaction.guild.members.fetchMe().catch(() => null);
  if (!botMember?.permissions.has(PermissionFlagsBits.ManageChannels)) {
    return interaction.reply({ content: t(lang, 'moderation.unlock.bot_no_perm'), flags: 64 });
  }
  await interaction.deferReply().catch(() => { });
  try {
    await interaction.channel.permissionOverwrites.edit(interaction.guild.roles.everyone, {
      SendMessages: null
    });
    await interaction.editReply({ content: t(lang, 'moderation.unlock.done') });
  } catch (err) {
    await interaction.editReply({ content: t(lang, 'moderation.unlock.fail') }).catch(() => {});
  }
}

async function doLockPrefix(message, lang) {
  if (!message.member.permissions.has(PermissionFlagsBits.ManageChannels)) {
    return message.reply(t(lang, 'moderation.lock.no_perm'));
  }
  await message.channel.permissionOverwrites.edit(message.guild.roles.everyone, {
    SendMessages: false
  });
  await message.channel.send(t(lang, 'moderation.lock.done'));
}

async function doUnlockPrefix(message, lang) {
  if (!message.member.permissions.has(PermissionFlagsBits.ManageChannels)) {
    return message.reply(t(lang, 'moderation.unlock.no_perm'));
  }
  await message.channel.permissionOverwrites.edit(message.guild.roles.everyone, {
    SendMessages: null
  });
  await message.channel.send(t(lang, 'moderation.unlock.done'));
}

module.exports = {
  name: 'lock',
  description: 'قفل/فتح الروم الحالي للأعضاء',
  aliases: ['قفل', 'فتح'],
  data: new SlashCommandBuilder()
    .setName('lock')
    .setDescription('Lock or unlock the current channel')
    .addSubcommand(s => s.setName('lock').setDescription('Lock the current channel'))
    .addSubcommand(s => s.setName('unlock').setDescription('Unlock the current channel'))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),

  async execute(interaction) {
    const lang = getGuildLang(interaction.guild?.id);
    if (interaction.options.getSubcommand() === 'unlock') return doUnlockInteraction(interaction, lang);
    return doLockInteraction(interaction, lang);
  },

  async executePrefix(message, args) {
    const lang = getGuildLang(message.guild?.id);
    if (String((args && args[0]) || '').toLowerCase() === 'unlock') return doUnlockPrefix(message, lang);
    return doLockPrefix(message, lang);
  }
};
