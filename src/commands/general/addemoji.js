const E = require('../../utils/emojis');
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('addemoji')
        .setDescription('Add one or multiple custom emojis to the server')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuildExpressions)
        .addStringOption(opt =>
            opt.setName('emojis')
                .setDescription('Paste custom emojis (e.g. <:name:id>) or an image URL')
                .setRequired(true)
        )
        .addStringOption(opt =>
            opt.setName('name')
                .setDescription('Emoji name (when adding a single URL)')
                .setRequired(false)
        ),

    async execute(interaction) {
        const input = interaction.options.getString('emojis').trim();
        const customName = interaction.options.getString('name');

        if (!interaction.guild.members.me.permissions.has(PermissionFlagsBits.ManageGuildExpressions)) {
            return interaction.reply({ content: E.error + E.error + ' I need the Manage Expressions permission to add emojis.', ephemeral: true });
        }

        await interaction.deferReply({ ephemeral: true });

        const emojiRegex = /<(a)?:([a-zA-Z0-9_]+):(\d+)>/g;
        const matches = [...input.matchAll(emojiRegex)];
        const added = [];
        const failed = [];

        if (matches.length > 0) {
            for (const match of matches.slice(0, 10)) {
                const animated = Boolean(match[1]);
                const name = match[2];
                const id = match[3];
                const ext = animated ? 'gif' : 'png';
                const url = `https://cdn.discordapp.com/emojis/${id}.${ext}`;
                try {
                    const created = await interaction.guild.emojis.create({ attachment: url, name });
                    added.push(created.toString());
                } catch {
                    failed.push(name);
                }
            }
        } else if (input.startsWith('http://') || input.startsWith('https://')) {
            const name = (customName || 'custom_emoji').replace(/[^a-zA-Z0-9_]/g, '').slice(0, 32) || 'custom_emoji';
            try {
                const created = await interaction.guild.emojis.create({ attachment: input, name });
                added.push(created.toString());
            } catch {
                failed.push(name);
            }
        } else {
            return interaction.editReply(E.error + E.error + ' Please provide valid custom Discord emojis or an image URL.');
        }

        return interaction.editReply(
            `${E.success} Added **${added.length}** emoji(s): ${added.join(' ') || 'None'}` +
            (failed.length ? `\n${E.warn} Failed: ${failed.join(', ')}` : '')
        );
    }
};
