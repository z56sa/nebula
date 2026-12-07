const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const fs = require('fs');
const path = require('path');

const WARNS_FILE = path.join(__dirname, '../../../data/warnings.json');

function loadWarnings() {
    if (!fs.existsSync(WARNS_FILE)) return {};
    try {
        return JSON.parse(fs.readFileSync(WARNS_FILE, 'utf8'));
    } catch {
        return {};
    }
}

function saveWarnings(data) {
    const dir = path.dirname(WARNS_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(WARNS_FILE, JSON.stringify(data, null, 2), 'utf8');
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('warn')
        .setDescription('نظام التحذيرات التدريجي التلقائي')
        .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
        .addSubcommand(sub =>
            sub.setName('add')
                .setDescription('إضافة تحذير لعضو مع عقوبة تدريجية تلقائية')
                .addUserOption(opt => opt.setName('user').setDescription('العضو').setRequired(true))
                .addStringOption(opt => opt.setName('reason').setDescription('السبب').setRequired(true))
        )
        .addSubcommand(sub =>
            sub.setName('list')
                .setDescription('عرض تحذيرات عضو')
                .addUserOption(opt => opt.setName('user').setDescription('العضو').setRequired(true))
        )
        .addSubcommand(sub =>
            sub.setName('clear')
                .setDescription('مسح جميع تحذيرات عضو')
                .addUserOption(opt => opt.setName('user').setDescription('العضو').setRequired(true))
        ),

    async execute(interaction) {
        const sub = interaction.options.getSubcommand();
        const target = interaction.options.getUser('user');
        const guildId = interaction.guild.id;
        const db = loadWarnings();
        if (!db[guildId]) db[guildId] = {};
        if (!db[guildId][target.id]) db[guildId][target.id] = [];

        if (sub === 'add') {
            const reason = interaction.options.getString('reason');
            const entry = {
                id: `w_${Date.now()}`,
                reason,
                moderatorId: interaction.user.id,
                createdAt: new Date().toISOString()
            };
            db[guildId][target.id].push(entry);
            saveWarnings(db);

            const count = db[guildId][target.id].length;
            let escalation = 'لا توجد عقوبة إضافية';
            const member = await interaction.guild.members.fetch(target.id).catch(() => null);

            if (member && member.moderatable) {
                if (count >= 7) {
                    await member.kick(`تجاوز حد التحذيرات (${count})`).catch(() => null);
                    escalation = 'طرد تلقائي (Kick) لتجاوز 7 تحذيرات';
                } else if (count >= 5) {
                    await member.timeout(60 * 60 * 1000, `تحذير رقم ${count}`).catch(() => null);
                    escalation = 'إسكات تلقائي لمدة ساعة (Timeout)';
                } else if (count >= 3) {
                    await member.timeout(10 * 60 * 1000, `تحذير رقم ${count}`).catch(() => null);
                    escalation = 'إسكات تلقائي لمدة 10 دقائق (Timeout)';
                }
            }

            const embed = new EmbedBuilder()
                .setColor(count >= 5 ? 0xef4444 : 0xf59e0b)
                .setTitle('⚠️ تم تسجيل تحذير')
                .addFields(
                    { name: 'العضو', value: `<@${target.id}>`, inline: true },
                    { name: 'إجمالي التحذيرات', value: `${count}`, inline: true },
                    { name: 'السبب', value: reason },
                    { name: 'الإجراء التلقائي', value: escalation }
                )
                .setTimestamp();

            const appealRow = new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId(`appeal_warn_${entry.id}`)
                    .setLabel('تقديم اعتراض (Appeal)')
                    .setEmoji('⚖️')
                    .setStyle(ButtonStyle.Secondary)
            );

            return interaction.reply({ embeds: [embed], components: [appealRow] });
        }

        if (sub === 'list') {
            const warns = db[guildId][target.id];
            if (warns.length === 0) {
                return interaction.reply({ content: `✅ العضو <@${target.id}> لا يملك أي تحذيرات.`, ephemeral: true });
            }
            const lines = warns.map((w, idx) => `**${idx + 1}.** ${w.reason} — <@${w.moderatorId}> (\`${w.id}\`)`);
            const embed = new EmbedBuilder()
                .setColor(0x3b82f6)
                .setTitle(`📋 سجل تحذيرات ${target.username}`)
                .setDescription(lines.join('\n'));
            return interaction.reply({ embeds: [embed], ephemeral: true });
        }

        if (sub === 'clear') {
            db[guildId][target.id] = [];
            saveWarnings(db);
            return interaction.reply({ content: `✅ تم مسح جميع تحذيرات <@${target.id}>.`, ephemeral: true });
        }
    }
};
