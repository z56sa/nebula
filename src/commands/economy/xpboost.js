const E = require('../../utils/emojis');
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const _dbMod = require('../../database');
const db = _dbMod.db || _dbMod;

module.exports = {
  data: new SlashCommandBuilder()
    .setName('xpboost')
    .setDescription('تفعيل أو إيقاف مضاعف الخبرة 2x XP في السيرفر')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption(opt =>
      opt.setName('mode').setDescription('تفعيل أو إيقاف').setRequired(true)
        .addChoices({ name: 'تفعيل 2x XP', value: 'on' }, { name: 'إيقاف', value: 'off' })
    ),

  async execute(interaction) {
    const mode = interaction.options.getString('mode');
    const val = mode === 'on' ? 1 : 0;
    try { db.prepare('ALTER TABLE guild_settings ADD COLUMN xp_booster INTEGER DEFAULT 0').run(); } catch {}
    try {
      db.prepare('UPDATE guild_settings SET xp_booster = ? WHERE guild_id = ?').run(val, interaction.guild.id);
      return interaction.reply({
        content: val ? E.speed + E.speed + ' تم تفعيل **مضاعف الخبرة 2x XP** في السيرفر!' : E.mute + E.mute + ' تم إيقاف **مضاعف الخبرة 2x XP**.'
      });
    } catch (err) {
      return interaction.reply({ content: `${E.error} خطأ: ${err.message}`, ephemeral: true });
    }
  }
};
