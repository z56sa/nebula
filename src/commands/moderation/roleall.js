const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');

module.exports = {
    data: new SlashCommandBuilder()
        .setName('roleall')
        .setDescription('Assign or remove a role for all members in the server')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
        .addRoleOption(opt =>
            opt.setName('role').setDescription('Target role').setRequired(true)
        )
        .addStringOption(opt =>
            opt.setName('action')
                .setDescription('Add or remove the role')
                .setRequired(false)
                .addChoices(
                    { name: 'Add', value: 'add' },
                    { name: 'Remove', value: 'remove' }
                )
        ),

    async execute(interaction) {
        const role = interaction.options.getRole('role');
        const action = interaction.options.getString('action') || 'add';

        if (role.managed || role.id === interaction.guild.id) {
            return interaction.reply({ content: '❌ Cannot assign or remove a managed/@everyone role.', ephemeral: true });
        }

        const botMember = interaction.guild.members.me;
        if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles) || role.position >= botMember.roles.highest.position) {
            return interaction.reply({ content: '❌ I do not have permission to manage this role (check role hierarchy).', ephemeral: true });
        }

        await interaction.deferReply({ ephemeral: true });
        const members = await interaction.guild.members.fetch();
        let updated = 0;
        let failed = 0;

        for (const [, member] of members) {
            if (member.user.bot) continue;
            try {
                if (action === 'add' && !member.roles.cache.has(role.id)) {
                    await member.roles.add(role);
                    updated++;
                } else if (action === 'remove' && member.roles.cache.has(role.id)) {
                    await member.roles.remove(role);
                    updated++;
                }
            } catch {
                failed++;
            }
        }

        return interaction.editReply(`✅ **Role All (${action})**: Updated **${updated}** members for ${role} (Failed: ${failed}).`);
    }
};
