const E = require('../../utils/emojis');
const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('invites')
        .setDescription('Check invite tracking stats for yourself or a member')
        .addUserOption(opt => opt.setName('user').setDescription('Target member').setRequired(false)),

    async execute(interaction) {
        const target = interaction.options.getUser('user') || interaction.user;
        await interaction.deferReply();
        const invites = await interaction.guild.invites.fetch().catch(() => null);
        let uses = 0;
        if (invites) {
            for (const [, inv] of invites) {
                if (inv.inviterId === target.id) uses += inv.uses || 0;
            }
        }
        const embed = new EmbedBuilder()
            .setTitle(`${E.mail} Invite Stats — ${target.username}`)
            .setDescription(`**Total Invites:** \`${uses}\``)
            .setColor(0x3b82f6);
        return interaction.editReply({ embeds: [embed] });
    }
};
