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
        .setName('ticket-form')
        .setDescription('Configure pre-ticket intake form questions')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
        .addStringOption(opt => opt.setName('question1').setDescription('First intake question').setRequired(true))
        .addStringOption(opt => opt.setName('question2').setDescription('Second intake question').setRequired(false)),

    async execute(interaction) {
        const q1 = interaction.options.getString('question1');
        const q2 = interaction.options.getString('question2');
        const questions = [q1, q2].filter(Boolean);
        saveFeature(interaction.guild.id, 'ticket_form', { questions });
        const list = questions.map((q, i) => `**${i + 1}.** ${q}`).join('\n');
        return interaction.reply({
            content: `${E.success} **Pre-Ticket Intake Form** saved to database:\n${list}`,
            ephemeral: true
        });
    }
};
