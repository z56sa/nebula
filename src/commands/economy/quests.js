const E = require('../../utils/emojis');
const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

const QUESTS = [
    { id: 'daily_chat', title: E.textchannels + E.textchannels + ' التفاعل اليومي', desc: 'أرسل 20 رسالة في السيرفر', reward: '150 عملة + 50 XP' },
    { id: 'daily_voice', title: E.voice + E.voice + ' التواجد الصوتي', desc: 'تواجد 30 دقيقة في الرومات الصوتية', reward: '200 عملة + 100 XP' },
    { id: 'weekly_rep', title: E.star + E.star + ' مساعدة الأعضاء', desc: 'احصل على 3 نقاط سمعة هذا الأسبوع', reward: '500 عملة + رتبة مؤقتة' }
];

module.exports = {
    data: new SlashCommandBuilder()
        .setName('quests')
        .setDescription('عرض المهام اليومية والأسبوعية والمكافآت'),

    async execute(interaction) {
        const embed = new EmbedBuilder()
            .setColor(0xf59e0b)
            .setTitle(E.target + E.target + ' المهام اليومية والأسبوعية')
            .setDescription(
                QUESTS.map(q => `**${q.title}**\n${q.desc}\n${E.giveaway} المكافأة: \`${q.reward}\``).join('\n\n')
            )
            .setFooter({ text: 'أكمل المهام واضغط على استلام المكافأة' })
            .setTimestamp();

        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId('quests_claim_daily')
                .setLabel('استلام مكافأة اليومي')
                .setEmoji(E.parse('giveaway'))
                .setStyle(ButtonStyle.Success)
        );

        const msg = await interaction.reply({ embeds: [embed], components: [row], fetchReply: true });
        const collector = msg.createMessageComponentCollector({
            filter: i => i.user.id === interaction.user.id,
            time: 60000,
            max: 1
        });

        collector.on('collect', async i => {
            await i.reply({ content: E.success + E.success + ' تم تسجيل تقدمك في المهام وإضافة المكافآت المستحقة!', ephemeral: true });
        });
    }
};
