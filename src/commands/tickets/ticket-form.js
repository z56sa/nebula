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
        .setDescription('Configure pre-ticket intake form questions (up to 5)')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
        .addStringOption(opt => opt.setName('question1').setDescription('First intake question').setRequired(false))
        .addStringOption(opt => opt.setName('question2').setDescription('Second intake question').setRequired(false))
        .addStringOption(opt => opt.setName('question3').setDescription('Third intake question').setRequired(false))
        .addStringOption(opt => opt.setName('question4').setDescription('Fourth intake question').setRequired(false))
        .addStringOption(opt => opt.setName('question5').setDescription('Fifth intake question').setRequired(false))
        .addBooleanOption(opt => opt.setName('clear').setDescription('Remove all intake form questions').setRequired(false)),

    async execute(interaction) {
        const clear = interaction.options.getBoolean('clear') || false;
        if (clear) {
            saveFeature(interaction.guild.id, 'ticket_form', { questions: [] });
            return interaction.reply({
                content: `${E.success} **Pre-Ticket Intake Form** cleared — tickets will open directly without a form.`,
                flags: 64
            });
        }
        const names = ['question1', 'question2', 'question3', 'question4', 'question5'];
        const questions = names.map(n => (interaction.options.getString(n) || '').trim()).filter(Boolean).slice(0, 5);
        if (!questions.length) {
            return interaction.reply({
                content: `${E.warn}${E.warn} Provide at least one question (question1) or use \`clear:true\` to remove the form.`,
                flags: 64
            });
        }
        saveFeature(interaction.guild.id, 'ticket_form', { questions });
        const list = questions.map((q, i) => `**${i + 1}.** ${q}`).join('\n');
        return interaction.reply({
            content: `${E.success} **Pre-Ticket Intake Form** saved to database:\n${list}`,
            flags: 64
        });
    }
};
