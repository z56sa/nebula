const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('unbanall')
        .setDescription('Bulk unban members from the server')
        .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
        .addIntegerOption(opt =>
            opt.setName('limit')
                .setDescription('Maximum number of users to unban (default 100, max 1000)')
                .setMinValue(1)
                .setMaxValue(1000)
                .setRequired(false)
        ),

    async execute(interaction) {
        const limit = interaction.options.getInteger('limit') || 100;
        if (!interaction.guild.members.me.permissions.has(PermissionFlagsBits.BanMembers)) {
            return interaction.reply({ content: '❌ I need the Ban Members permission to unban users.', ephemeral: true });
        }

        await interaction.deferReply({ ephemeral: true });
        const bans = await interaction.guild.bans.fetch({ limit });
        if (!bans.size) {
            return interaction.editReply('ℹ️ There are no banned users in this server.');
        }

        let unbanned = 0;
        let failed = 0;
        for (const [userId] of bans) {
            if (unbanned >= limit) break;
            try {
                await interaction.guild.members.unban(userId, `Bulk unban by ${interaction.user.tag}`);
                unbanned++;
            } catch {
                failed++;
            }
        }

        return interaction.editReply(`✅ **Unban All**: Unbanned **${unbanned}** users (Failed: ${failed}).`);
    }
};
