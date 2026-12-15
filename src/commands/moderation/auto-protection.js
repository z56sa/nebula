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
        .setName('auto-protection')
        .setDescription('Automatically lock down the server and strip offender roles on staff sabotage')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addBooleanOption(opt => opt.setName('enabled').setDescription('Enable or disable Auto Protection').setRequired(true)),

    async execute(interaction) {
        const enabled = interaction.options.getBoolean('enabled');
        saveFeature(interaction.guild.id, 'auto_protection', { enabled });
        return interaction.reply({
            content: `${E.shield} **Auto Protection Lockdown** is now **${enabled ? 'ENABLED' : 'DISABLED'}** — saved to database.`,
            ephemeral: true
        });
    }
};
