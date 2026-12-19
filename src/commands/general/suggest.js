const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits } = require('discord.js');

function buildProgressBar(up, down, length = 10) {
    const total = up + down;
    const ratio = total === 0 ? 0 : up / total;
    const filled = Math.round(ratio * length);
    const empty = length - filled;
    const percent = Math.round(ratio * 100);
    return `${E.online + E.online.repeat(filled)}${E.offline + E.offline.repeat(empty)} ${percent}%`;
}

const EMOJI = {
    idea: '<:1549579667822878841:1578724496997752842>',
    user: '<:1549579939060125747:1578724456946212956>',
    calendar: '<:1549579132399128610:1578724414982201454>',
    pending: '<:1549579715520634983:1578724384191938650>',
    down: '<:1549579491196542987:1578724344211701933>',
    up: '<:1549579708025540658:1578724278029918330>',
    accept: '<:1549579886220419172:1578726491985019042>',
    reject: '<:1549579543105372200:1578740532648087633>',
    review: E.search + E.search
};

function buildEmbed({ userId, username, ts, shortId, title, idea, statusText, color, up, down }) {
    const divider = '──────────────────────────────────';
    const body = title ? `**${title}**\n${idea}` : `${idea}`;
    return new EmbedBuilder()
        .setColor(color)
        .setTitle(__tr("{0} اقتراح جديد", { 0: (EMOJI.idea) }))
        .setDescription(
            `${EMOJI.user} <@${userId}> • ${username}\n` +
            `${EMOJI.calendar} <t:${ts}:R> • \`${shortId}\`\n` +
            `${divider}\n` +
            `${body}\n` +
            `${divider}\n` +
            `**الحالة:** ${statusText}\n` +
            `${EMOJI.up} **${up}** • ${EMOJI.down} **${down}**\n` +
            `${buildProgressBar(up, down)}`
        );
}

function buildButtons(up, down) {
    const voteRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('suggest_up')
            .setLabel(String(up))
            .setEmoji(EMOJI.up)
            .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
            .setCustomId('suggest_down')
            .setLabel(String(down))
            .setEmoji(EMOJI.down)
            .setStyle(ButtonStyle.Danger)
    );

    const adminRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('suggest_accept')
            .setLabel(__tr('قبول'))
            .setEmoji(EMOJI.accept)
            .setStyle(ButtonStyle.Success),
        new ButtonBuilder()
            .setCustomId('suggest_reject')
            .setLabel(__tr('رفض'))
            .setEmoji(EMOJI.reject)
            .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
            .setCustomId('suggest_review')
            .setLabel(__tr('قيد الدراسة'))
            .setEmoji(EMOJI.review)
            .setStyle(ButtonStyle.Secondary)
    );

    return [voteRow, adminRow];
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('suggest')
        .setDescription(__tr('إرسال اقتراح جديد بتصميم احترافي مع تصويت ومراجعة'))
        .addStringOption(opt =>
            opt.setName('idea')
                .setDescription(__tr('نص الاقتراح'))
                .setRequired(true)
        )
        .addStringOption(opt =>
            opt.setName('title')
                .setDescription(__tr('عنوان مختصر للاقتراح (اختياري)'))
                .setRequired(false)
        ),

    async execute(interaction) {
        const idea = interaction.options.getString('idea')
            || interaction.options.getString('suggestion')
            || interaction.options.getString('text')
            || interaction.options.getString('content')
            || 'لا يوجد تفاصيل إضافية';
        const title = interaction.options.getString('title') || '';
        const shortId = Math.random().toString(36).substring(2, 10);
        const ts = Math.floor(Date.now() / 1000);

        const upVoters = new Set();
        const downVoters = new Set();
        let statusText = `${EMOJI.pending} معلّق`;
        let color = 0xf59e0b;

        const state = () => ({
            userId: interaction.user.id,
            username: interaction.user.username,
            ts,
            shortId,
            title,
            idea,
            statusText,
            color,
            up: upVoters.size,
            down: downVoters.size
        });

        const msg = await interaction.reply({
            embeds: [buildEmbed(state())],
            components: buildButtons(0, 0),
            fetchReply: true
        });

        const collector = msg.createMessageComponentCollector({ time: 7 * 24 * 60 * 60 * 1000 });

        collector.on('collect', async i => {
            if (i.customId === 'suggest_up') {
                if (upVoters.has(i.user.id)) {
                    upVoters.delete(i.user.id);
                } else {
                    upVoters.add(i.user.id);
                    downVoters.delete(i.user.id);
                }
                return i.update({
                    embeds: [buildEmbed(state())],
                    components: buildButtons(upVoters.size, downVoters.size)
                });
            }

            if (i.customId === 'suggest_down') {
                if (downVoters.has(i.user.id)) {
                    downVoters.delete(i.user.id);
                } else {
                    downVoters.add(i.user.id);
                    upVoters.delete(i.user.id);
                }
                return i.update({
                    embeds: [buildEmbed(state())],
                    components: buildButtons(upVoters.size, downVoters.size)
                });
            }

            if (!i.memberPermissions?.has(PermissionFlagsBits.ManageGuild) && !i.memberPermissions?.has(PermissionFlagsBits.ModerateMembers)) {
                return i.reply({ content: E.error + E.error + __tr(' هذا الإجراء متاح للإدارة فقط.'), ephemeral: true });
            }

            if (i.customId === 'suggest_accept') {
                statusText = `${EMOJI.accept} مقبول (بواسطة <@${i.user.id}>)`;
                color = 0x10b981;
            } else if (i.customId === 'suggest_reject') {
                statusText = `${EMOJI.reject} مرفوض (بواسطة <@${i.user.id}>)`;
                color = 0xef4444;
            } else if (i.customId === 'suggest_review') {
                statusText = `${EMOJI.review} قيد الدراسة (بواسطة <@${i.user.id}>)`;
                color = 0x3b82f6;
            }

            return i.update({
                embeds: [buildEmbed(state())],
                components: buildButtons(upVoters.size, downVoters.size)
            });
        });
    }
};
