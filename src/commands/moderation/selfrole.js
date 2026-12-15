const E = require('../../utils/emojis');
const { SlashCommandBuilder, PermissionFlagsBits, ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } = require('discord.js');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('selfrole')
        .setDescription('Create a one-click self-role button panel')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
        .addRoleOption(opt => opt.setName('role1').setDescription('First role').setRequired(true))
        .addRoleOption(opt => opt.setName('role2').setDescription('Second role').setRequired(false))
        .addRoleOption(opt => opt.setName('role3').setDescription('Third role').setRequired(false))
        .addStringOption(opt => opt.setName('title').setDescription('Panel title').setRequired(false)),

    async execute(interaction) {
        const roles = [
            interaction.options.getRole('role1'),
            interaction.options.getRole('role2'),
            interaction.options.getRole('role3')
        ].filter(Boolean);

        const title = interaction.options.getString('title') || 'Choose Your Roles';
        const row = new ActionRowBuilder();

        for (const role of roles) {
            if (role.managed || role.id === interaction.guild.id) continue;
            row.addComponents(
                new ButtonBuilder()
                    .setCustomId(`selfrole_${role.id}`)
                    .setLabel(role.name.slice(0, 80))
                    .setStyle(ButtonStyle.Primary)
            );
        }

        if (!row.components.length) {
            return interaction.reply({ content: E.error + E.error + ' No valid assignable roles provided.', ephemeral: true });
        }

        const embed = new EmbedBuilder()
            .setTitle(title)
            .setDescription(roles.map(r => `• ${r}`).join('\n'))
            .setColor(0x3b82f6);

        await interaction.channel.send({ embeds: [embed], components: [row] });
        return interaction.reply({ content: E.success + E.success + ' Self-role panel created!', ephemeral: true });
    }
};
