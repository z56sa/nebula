const E = require('../../utils/emojis');
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const db = require('../../database');

function saveCustomCmd(guildId, trigger, response) {
    const raw = db.db || db;
    if (typeof raw.prepare === 'function') {
        raw.prepare('CREATE TABLE IF NOT EXISTS nebula_custom_commands (guild_id TEXT, trigger_key TEXT, response_text TEXT, PRIMARY KEY (guild_id, trigger_key))').run();
        raw.prepare('INSERT OR REPLACE INTO nebula_custom_commands (guild_id, trigger_key, response_text) VALUES (?, ?, ?)').run(guildId, trigger, response);
    }
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('customcmd')
        .setDescription('Create a custom command or event automation trigger')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .addStringOption(opt => opt.setName('trigger').setDescription('Command name or event (e.g. !verify, on_join)').setRequired(true))
        .addStringOption(opt => opt.setName('response').setDescription('Reply message or action').setRequired(true)),

    async execute(interaction) {
        const trigger = interaction.options.getString('trigger');
        const response = interaction.options.getString('response');
        saveCustomCmd(interaction.guild.id, trigger, response);
        return interaction.reply({
            content: `${E.speed} **Custom Command** saved to database:\n• **Trigger:** \`${trigger}\`\n• **Response:** ${response}`,
            ephemeral: true
        });
    }
};
