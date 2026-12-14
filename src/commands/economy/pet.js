const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const db = require('../../database');
const { PETS, PET_BY_ID } = require('../../data/pets');
const { getGuildLang, t } = require('../../utils/lang');

function petName(pet, lang) {
  return lang === 'AR' ? pet.nameAr : pet.nameEn;
}

function buildEmbed(guildId, user) {
  const lang = getGuildLang(guildId);
  const owned = db.getOwnedPetIds(user.id);
  const equippedId = db.getEquippedPetId(user.id);
  const equipped = equippedId ? PET_BY_ID[equippedId] : null;
  const embed = new EmbedBuilder()
    .setColor('#9831f9')
    .setTitle(t(lang, 'economy.pet.title'));
  if (!owned.size) {
    embed.setDescription(t(lang, 'economy.pet.no_pets') + '\n' + t(lang, 'economy.pet.buy_hint'));
    return embed;
  }
  const lines = [...owned].map(id => {
    const p = PET_BY_ID[id];
    if (!p) return null;
    return (p.id === equippedId ? '⭐ ' : '• ') + p.emoji + ' ' + petName(p, lang) + ' (`' + p.id + '`)';
  }).filter(Boolean);
  embed.setDescription(lines.join('\n'));
  if (equipped) {
    embed.addFields({ name: t(lang, 'economy.pet.current'), value: equipped.emoji + ' ' + petName(equipped, lang), inline: true });
  }
  embed.setFooter({ text: t(lang, 'economy.pet.usage') });
  return embed;
}

function findPet(input) {
  const q = String(input || '').trim().toLowerCase();
  if (!q) return null;
  return PETS.find(p => p.id === q) ||
    PETS.find(p => p.nameEn.toLowerCase() === q) ||
    PETS.find(p => p.nameAr === q) ||
    PETS.find(p => p.emoji === q) ||
    PETS.find(p => p.nameEn.toLowerCase().includes(q) || p.nameAr.includes(q)) || null;
}

module.exports = {
  name: 'pet',
  description: 'حيواناتك الأليفة في المتجر',
  aliases: ['pets', 'حيوان', 'حيواني'],
  category: 'economy',
  data: new SlashCommandBuilder()
    .setName('pet')
    .setDescription('Your pets from the dashboard shop')
    .addSubcommand(sub =>
      sub.setName('show')
        .setDescription('Show your pets'))
    .addSubcommand(sub =>
      sub.setName('equip')
        .setDescription('Equip one of your pets')
        .addStringOption(opt =>
          opt.setName('pet')
            .setDescription('Pet name or id (e.g. cat)')
            .setRequired(true))),

  async execute(interaction) {
    const lang = getGuildLang(interaction.guild.id);
    const sub = interaction.options.getSubcommand();
    if (sub === 'equip') {
      const input = interaction.options.getString('pet');
      const pet = findPet(input);
      if (!pet || !db.hasPet(interaction.user.id, pet.id)) {
        return interaction.reply({ content: t(lang, 'economy.pet.not_owned'), flags: 64 });
      }
      db.setPetEquipped(interaction.user.id, pet.id, true);
      return interaction.reply({ content: t(lang, 'economy.pet.equipped_msg', { pet: pet.emoji + ' ' + petName(pet, lang) }) });
    }
    return interaction.reply({ embeds: [buildEmbed(interaction.guild.id, interaction.user)] });
  },

  async executePrefix(message, args) {
    const lang = getGuildLang(message.guild.id);
    if ((args[0] || '').toLowerCase() === 'equip') {
      const pet = findPet(args.slice(1).join(' '));
      if (!pet || !db.hasPet(message.author.id, pet.id)) {
        return message.reply(t(lang, 'economy.pet.not_owned'));
      }
      db.setPetEquipped(message.author.id, pet.id, true);
      return message.reply(t(lang, 'economy.pet.equipped_msg', { pet: pet.emoji + ' ' + petName(pet, lang) }));
    }
    return message.reply({ embeds: [buildEmbed(message.guild.id, message.author)] });
  },
};
