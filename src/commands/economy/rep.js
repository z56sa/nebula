const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const fs = require('fs');
const path = require('path');

const REP_FILE = path.join(__dirname, '../../../data/reputation.json');
const COOLDOWN_MS = 24 * 60 * 60 * 1000;

function loadRep() {
    if (!fs.existsSync(REP_FILE)) return { scores: {}, cooldowns: {} };
    try {
        return JSON.parse(fs.readFileSync(REP_FILE, 'utf8'));
    } catch {
        return { scores: {}, cooldowns: {} };
    }
}

function saveRep(data) {
    const dir = path.dirname(REP_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(REP_FILE, JSON.stringify(data, null, 2), 'utf8');
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('rep')
        .setDescription(__tr('نظام السمعة (Reputation)'))
        .addSubcommand(sub =>
            sub.setName('give')
                .setDescription(__tr('منح نقطة سمعة لعضو'))
                .addUserOption(opt => opt.setName('user').setDescription('العضو').setRequired(true))
        )
        .addSubcommand(sub =>
            sub.setName('check')
                .setDescription(__tr('عرض نقاط سمعة عضو'))
                .addUserOption(opt => opt.setName('user').setDescription('العضو (اختياري)').setRequired(false))
        ),

    async execute(interaction) {
        const sub = interaction.options.getSubcommand();
        const target = interaction.options.getUser('user') || interaction.user;
        const db = loadRep();

        if (sub === 'give') {
            if (target.id === interaction.user.id) {
                return interaction.reply({ content: E.error + E.error + __tr(' لا يمكنك منح نقطة سمعة لنفسك.'), ephemeral: true });
            }
            if (target.bot) {
                return interaction.reply({ content: E.error + E.error + __tr(' لا يمكنك منح نقطة سمعة لبوت.'), ephemeral: true });
            }

            const lastUsed = db.cooldowns[interaction.user.id] || 0;
            const now = Date.now();
            if (now - lastUsed < COOLDOWN_MS) {
                const remainingHours = Math.ceil((COOLDOWN_MS - (now - lastUsed)) / (60 * 60 * 1000));
                return interaction.reply({ content: __tr("{0} يمكنك منح نقطة سمعة جديدة بعد **{1} ساعة**.", { 0: (E.timeout), 1: (remainingHours) }), ephemeral: true });
            }

            db.scores[target.id] = (db.scores[target.id] || 0) + 1;
            db.cooldowns[interaction.user.id] = now;
            saveRep(db);

            const embed = new EmbedBuilder()
                .setColor(0x10b981)
                .setTitle(E.star + E.star + __tr(' تم منح نقطة سمعة!'))
                .setDescription(__tr("منح <@{0}> نقطة سمعة إلى <@{1}>.\nالرصيد الحالي: **{2}** {3}", { 0: (interaction.user.id), 1: (target.id), 2: (db.scores[target.id]), 3: (E.star) }))
                .setTimestamp();

            return interaction.reply({ embeds: [embed] });
        }

        if (sub === 'check') {
            const score = db.scores[target.id] || 0;
            const embed = new EmbedBuilder()
                .setColor(0x3b82f6)
                .setTitle(__tr("{0} سمعة {1}", { 0: (E.star), 1: (target.username) }))
                .setDescription(__tr("إجمالي نقاط السمعة: **{0}** {1}", { 0: (score), 1: (E.star) }))
                .setThumbnail(target.displayAvatarURL());

            return interaction.reply({ embeds: [embed] });
        }
    }
};
