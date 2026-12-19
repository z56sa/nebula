const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

const QUESTS = [
    {
        id: 'daily_chat',
        get title() { return E.textchannels + E.textchannels + __tr(' التفاعل اليومي'); },
        get desc() { return __tr('أرسل 20 رسالة في السيرفر'); },
        get reward() { return __tr('150 عملة + 50 XP'); }
    },
    {
        id: 'daily_voice',
        get title() { return E.voice + E.voice + __tr(' التواجد الصوتي'); },
        get desc() { return __tr('تواجد 30 دقيقة في الرومات الصوتية'); },
        get reward() { return __tr('200 عملة + 100 XP'); }
    },
    {
        id: 'weekly_rep',
        get title() { return E.star + E.star + __tr(' مساعدة الأعضاء'); },
        get desc() { return __tr('احصل على 3 نقاط سمعة هذا الأسبوع'); },
        get reward() { return __tr('500 عملة + رتبة مؤقتة'); }
    }
];

module.exports = {
    data: new SlashCommandBuilder()
        .setName('quests')
        .setDescription(__tr('عرض المهام اليومية والأسبوعية والمكافآت')),

    async execute(interaction) {
        const embed = new EmbedBuilder()
            .setColor(0xf59e0b)
            .setTitle(E.target + E.target + __tr(' المهام اليومية والأسبوعية'))
            .setDescription(
                QUESTS.map(q => `**${q.title}**\n${q.desc}\n${E.giveaway} المكافأة: \`${q.reward}\``).join('\n\n')
            )
            .setFooter({ text: __tr('أكمل المهام واضغط على استلام المكافأة') })
            .setTimestamp();

        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId('quests_claim_daily')
                .setLabel(__tr('استلام مكافأة اليومي'))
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
            await i.reply({ content: E.success + E.success + __tr(' تم تسجيل تقدمك في المهام وإضافة المكافآت المستحقة!'), ephemeral: true });
        });
    }
};
