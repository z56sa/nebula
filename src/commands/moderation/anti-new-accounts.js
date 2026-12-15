const E = require('../../utils/emojis');
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const db = require('../../database');

function saveFeature(guildId, key, value) {
    const raw = db.db || db;
    if (typeof raw.prepare === 'function') {
        raw.prepare('CREATE TABLE IF NOT EXISTS nebula_guild_features (guild_id TEXT, feature_key TEXT, feature_value TEXT, PRIMARY KEY (guild_id, feature_key))').run();
        raw.prepare('INSERT OR REPLACE INTO nebula_guild_features (guild_id, feature_key, feature_value) VALUES (?, ?, ?)').run(guildId, key, JSON.stringify(value));
    }
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('anti-new-accounts')
        .setDescription('Filter and block freshly created accounts from joining')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addBooleanOption(opt => opt.setName('enabled').setDescription('Enable or disable the filter').setRequired(true))
        .addIntegerOption(opt => opt.setName('min_days').setDescription('Minimum account age in days (default 7)').setMinValue(1).setMaxValue(365).setRequired(false)),

    async execute(interaction) {
        const enabled = interaction.options.getBoolean('enabled');
        const minDays = interaction.options.getInteger('min_days') || 7;
        saveFeature(interaction.guild.id, 'anti_new_accounts', { enabled, minDays });
        return interaction.reply({
            content: `${E.success} **New Account Filter** is now **${enabled ? 'ENABLED' : 'DISABLED'}** (Minimum age: **${minDays} days**) — saved to database.`,
            ephemeral: true
        });
    }
};
