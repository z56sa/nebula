const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle
} = require('discord.js');

const EMOJI = {
    idea: '<:1549579667822878841:1578724496997752842>',
    user: '<:1549579939060125747:1578724456946212956>',
    calendar: '<:1549579132399128610:1578724414982201454>',
    pending: '<:1549579715520634983:1578724384191938650>',
    down: '<:1549579491196542987:1578724344211701933>',
    up: '<:1549579708025540658:1578724278029918330>',
    accept: '<:1549579886220419172:1578726491985019042>',
    reject: '<:1549579543105372200:1578740532648087633>',
    review: E.search + E.search,
    panel: '<:1549579552299155497:1579117332213670061>'
};

function buildProgressBar(up, down, length = 10) {
    const total = up + down;
    const ratio = total === 0 ? 0 : up / total;
    const filled = Math.round(ratio * length);
    return `${E.online + E.online.repeat(filled)}${E.offline + E.offline.repeat(length - filled)} ${Math.round(ratio * 100)}%`;
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('suggest-panel')
        .setDescription(__tr('إرسال لوحة صندوق الاقتراحات الثابتة مع نافذة تقديم (Modal)'))
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .addChannelOption(opt =>
            opt.setName('channel')
                .setDescription(__tr('القناة التي ستُرسل إليها الاقتراحات (اختياري)'))
                .setRequired(false)
        ),

    async execute(interaction) {
        const targetChannel = interaction.options.getChannel('channel') || interaction.channel;

        const panelEmbed = new EmbedBuilder()
            .setColor(0x5865f2)
            .setTitle(__tr("{0} | صندوق الاقتراحات", { 0: (EMOJI.panel) }))
            .setDescription(
                __tr('\nلديك فكرة؟ شاركنا إياها.\n\n') +
                __tr('اضغط الزر تحت وقدّم اقتراحك.\n') +
                '────────────────────────────────────'
            );

        const panelRow = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId(`open_suggest_modal_${targetChannel.id}`)
                .setLabel(__tr('تقديم اقتراح |'))
                .setEmoji(EMOJI.idea)
                .setStyle(ButtonStyle.Primary)
        );

        const panelMsg = await interaction.channel.send({ embeds: [panelEmbed], components: [panelRow] });
        await interaction.reply({ content: E.success + E.success + __tr(' تم إرسال لوحة الاقتراحات بنجاح.'), ephemeral: true });

        const panelCollector = panelMsg.createMessageComponentCollector({ time: 30 * 24 * 60 * 60 * 1000 });

        panelCollector.on('collect', async btnInt => {
            if (!btnInt.customId.startsWith('open_suggest_modal_')) return;

            const modal = new ModalBuilder()
                .setCustomId(`suggest_modal_${btnInt.id}`)
                .setTitle(__tr('تقديم اقتراح جديد'));

            const titleInput = new TextInputBuilder()
                .setCustomId('suggest_title')
                .setLabel(__tr('عنوان الاقتراح'))
                .setStyle(TextInputStyle.Short)
                .setRequired(true)
                .setMaxLength(100);

            const bodyInput = new TextInputBuilder()
                .setCustomId('suggest_body')
                .setLabel(__tr('محتوى الاقتراح'))
                .setStyle(TextInputStyle.Paragraph)
                .setRequired(true)
                .setMaxLength(1500);

            modal.addComponents(
                new ActionRowBuilder().addComponents(titleInput),
                new ActionRowBuilder().addComponents(bodyInput)
            );

            await btnInt.showModal(modal);

            const submitted = await btnInt.awaitModalSubmit({
                filter: m => m.customId === `suggest_modal_${btnInt.id}` && m.user.id === btnInt.user.id,
                time: 5 * 60 * 1000
            }).catch(() => null);

            if (!submitted) return;

            const title = submitted.fields.getTextInputValue('suggest_title');
            const idea = submitted.fields.getTextInputValue('suggest_body');
            const shortId = Math.random().toString(36).substring(2, 10);
            const ts = Math.floor(Date.now() / 1000);
            const divider = '──────────────────────────────────';

            const upVoters = new Set();
            const downVoters = new Set();
            let statusText = `${EMOJI.pending} معلّق`;
            let color = 0xf59e0b;

            const renderEmbed = () => new EmbedBuilder()
                .setColor(color)
                .setTitle(__tr("{0} اقتراح جديد", { 0: (EMOJI.idea) }))
                .setDescription(
                    `${EMOJI.user} <@${submitted.user.id}> • ${submitted.user.username}\n` +
                    `${EMOJI.calendar} <t:${ts}:R> • \`${shortId}\`\n` +
                    `${divider}\n` +
                    `**${title}**\n${idea}\n` +
                    `${divider}\n` +
                    __tr("**الحالة:** {0}\n", { 0: (statusText) }) +
                    `${EMOJI.up} **${upVoters.size}** • ${EMOJI.down} **${downVoters.size}**\n` +
                    `${buildProgressBar(upVoters.size, downVoters.size)}`
                );

            const renderRows = () => [
                new ActionRowBuilder().addComponents(
                    new ButtonBuilder().setCustomId('sp_up').setLabel(String(upVoters.size)).setEmoji(EMOJI.up).setStyle(ButtonStyle.Success),
                    new ButtonBuilder().setCustomId('sp_down').setLabel(String(downVoters.size)).setEmoji(EMOJI.down).setStyle(ButtonStyle.Danger)
                ),
                new ActionRowBuilder().addComponents(
                    new ButtonBuilder().setCustomId('sp_accept').setLabel(__tr('قبول')).setEmoji(EMOJI.accept).setStyle(ButtonStyle.Success),
                    new ButtonBuilder().setCustomId('sp_reject').setLabel(__tr('رفض')).setEmoji(EMOJI.reject).setStyle(ButtonStyle.Danger),
                    new ButtonBuilder().setCustomId('sp_review').setLabel(__tr('قيد الدراسة')).setEmoji(EMOJI.review).setStyle(ButtonStyle.Secondary)
                )
            ];

            const sent = await targetChannel.send({ embeds: [renderEmbed()], components: renderRows() });
            await submitted.reply({ content: E.success + E.success + __tr(' تم إرسال اقتراحك بنجاح!'), ephemeral: true });

            const voteCollector = sent.createMessageComponentCollector({ time: 7 * 24 * 60 * 60 * 1000 });
            voteCollector.on('collect', async i => {
                if (i.customId === 'sp_up') {
                    if (upVoters.has(i.user.id)) upVoters.delete(i.user.id);
                    else { upVoters.add(i.user.id); downVoters.delete(i.user.id); }
                    return i.update({ embeds: [renderEmbed()], components: renderRows() });
                }
                if (i.customId === 'sp_down') {
                    if (downVoters.has(i.user.id)) downVoters.delete(i.user.id);
                    else { downVoters.add(i.user.id); upVoters.delete(i.user.id); }
                    return i.update({ embeds: [renderEmbed()], components: renderRows() });
                }
                if (!i.memberPermissions?.has(PermissionFlagsBits.ManageGuild) && !i.memberPermissions?.has(PermissionFlagsBits.ModerateMembers)) {
                    return i.reply({ content: E.error + E.error + __tr(' هذا الإجراء متاح للإدارة فقط.'), ephemeral: true });
                }

                if (i.customId === 'sp_accept') {
                    statusText = `${EMOJI.accept} مقبول (بواسطة <@${i.user.id}>)`;
                    color = 0x10b981;
                } else if (i.customId === 'sp_reject') {
                    statusText = `${EMOJI.reject} مرفوض (بواسطة <@${i.user.id}>)`;
                    color = 0xef4444;
                } else if (i.customId === 'sp_review') {
                    statusText = `${EMOJI.review} قيد الدراسة (بواسطة <@${i.user.id}>)`;
                    color = 0x3b82f6;
                }

                await i.update({ embeds: [renderEmbed()], components: renderRows() });

                // Notify author via DM
                const dmEmbed = new EmbedBuilder()
                    .setColor(color)
                    .setTitle(__tr("{0} تحديث على اقتراحك في {1}", { 0: (EMOJI.idea), 1: (i.guild.name) }))
                    .setDescription(__tr("**الاقتراح:** {0}\n**الحالة:** {1}", { 0: (title), 1: (statusText) }));
                submitted.user.send({ embeds: [dmEmbed] }).catch(() => null);
            });
        });
    }
};
