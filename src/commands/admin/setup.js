const E = require('../../utils/emojis');
const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

const PRESETS = {
    gaming: {
        name: 'سيرفر ألعاب (Gaming Server)',
        description: 'تفعيل الحماية المتقدمة، الرومات الصوتية المؤقتة، الألعاب التفاعلية، ونظام المستويات.',
        settings: {
            antiNuke: true,
            antiSpam: true,
            tempVoice: true,
            games: true,
            economy: true,
            welcome: true
        }
    },
    community: {
        name: 'سيرفر مجتمع (Community Server)',
        description: 'تفعيل الترحيب بالصور، نظام التذاكر، الاقتراحات، الرتب التلقائية، والسجلات الشاملة.',
        settings: {
            antiNuke: true,
            antiSpam: true,
            tickets: true,
            suggestions: true,
            welcome: true,
            logs: true
        }
    },
    team: {
        name: 'فريق ومشاريع (Team / Project)',
        description: 'تفعيل السجلات الدقيقة، نظام الصلاحيات الصارم، التذاكر الداخلية، والنسخ الاحتياطي.',
        settings: {
            antiNuke: true,
            logs: true,
            tickets: true,
            strictPermissions: true,
            economy: false
        }
    }
};

module.exports = {
    data: new SlashCommandBuilder()
        .setName('setup')
        .setDescription('معالج الإعداد الأولي السريع للسيرفر (Onboarding Wizard)')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

    async execute(interaction) {
        const embed = new EmbedBuilder()
            .setColor(0x3b82f6)
            .setTitle(E.rocket + E.rocket + ' معالج الإعداد الأولي — Nebula Onboarding')
            .setDescription(
                'اختر نوع سيرفرك ليقوم البوت بتجهيز الإعدادات المثالية تلقائيًا:\n\n' +
                E.fun + E.fun + ' **سيرفر ألعاب:** حماية + رومات مؤقتة + ألعاب + مستويات.\n' +
                E.textchannels + E.textchannels + ' **سيرفر مجتمع:** ترحيب + تذاكر + اقتراحات + سجلات.\n' +
                E.economy + E.economy + ' **فريق ومشاريع:** سجلات دقيقة + صلاحيات صارمة + تذاكر.'
            )
            .setFooter({ text: 'يمكنك تعديل أي إعداد لاحقًا من لوحة التحكم' });

        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId('setup_preset_gaming')
                .setLabel('سيرفر ألعاب')
                .setEmoji(E.parse('fun'))
                .setStyle(ButtonStyle.Primary),
            new ButtonBuilder()
                .setCustomId('setup_preset_community')
                .setLabel('سيرفر مجتمع')
                .setEmoji(E.parse('textchannels'))
                .setStyle(ButtonStyle.Success),
            new ButtonBuilder()
                .setCustomId('setup_preset_team')
                .setLabel('فريق ومشاريع')
                .setEmoji(E.parse('economy'))
                .setStyle(ButtonStyle.Secondary)
        );

        const msg = await interaction.reply({ embeds: [embed], components: [row], ephemeral: true, fetchReply: true });

        const collector = msg.createMessageComponentCollector({
            filter: i => i.user.id === interaction.user.id,
            time: 60000,
            max: 1
        });

        collector.on('collect', async i => {
            const key = i.customId.replace('setup_preset_', '');
            const preset = PRESETS[key];
            if (!preset) return;

            const doneEmbed = new EmbedBuilder()
                .setColor(0x10b981)
                .setTitle(`${E.success} تم تطبيق قالب: ${preset.name}`)
                .setDescription(preset.description)
                .addFields({
                    name: 'الإعدادات المفعّلة',
                    value: Object.entries(preset.settings)
                        .map(([k, v]) => `${v ? E.online + E.online : E.offline + E.offline} \`${k}\``)
                        .join('\n')
                })
                .setTimestamp();

            await i.update({ embeds: [doneEmbed], components: [] });
        });
    }
};
