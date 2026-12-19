const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder } = require('discord.js');
const fs = require('fs');
const path = require('path');

const PERMS_FILE = path.join(__dirname, '../../../data/commandPermissions.json');

function loadPerms() {
    if (!fs.existsSync(PERMS_FILE)) return {};
    try {
        return JSON.parse(fs.readFileSync(PERMS_FILE, 'utf8'));
    } catch {
        return {};
    }
}

function savePerms(data) {
    const dir = path.dirname(PERMS_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(PERMS_FILE, JSON.stringify(data, null, 2), 'utf8');
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('permissions')
        .setDescription(__tr('التحكم الدقيق بصلاحيات الأوامر لكل رتبة'))
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addSubcommand(sub =>
            sub.setName('allow')
                .setDescription(__tr('السماح لرتبة باستخدام أمر معين'))
                .addStringOption(opt => opt.setName('command').setDescription('اسم الأمر').setRequired(true))
                .addRoleOption(opt => opt.setName('role').setDescription('الرتبة').setRequired(true))
        )
        .addSubcommand(sub =>
            sub.setName('deny')
                .setDescription(__tr('منع رتبة من استخدام أمر معين'))
                .addStringOption(opt => opt.setName('command').setDescription('اسم الأمر').setRequired(true))
                .addRoleOption(opt => opt.setName('role').setDescription('الرتبة').setRequired(true))
        ),

    async execute(interaction) {
        const sub = interaction.options.getSubcommand();
        const command = interaction.options.getString('command').toLowerCase();
        const role = interaction.options.getRole('role');
        const guildId = interaction.guild.id;

        const db = loadPerms();
        if (!db[guildId]) db[guildId] = {};
        if (!db[guildId][command]) db[guildId][command] = { allow: [], deny: [] };

        if (sub === 'allow') {
            db[guildId][command].deny = db[guildId][command].deny.filter(id => id !== role.id);
            if (!db[guildId][command].allow.includes(role.id)) {
                db[guildId][command].allow.push(role.id);
            }
        } else {
            db[guildId][command].allow = db[guildId][command].allow.filter(id => id !== role.id);
            if (!db[guildId][command].deny.includes(role.id)) {
                db[guildId][command].deny.push(role.id);
            }
        }

        savePerms(db);

        const embed = new EmbedBuilder()
            .setColor(sub === 'allow' ? 0x10b981 : 0xef4444)
            .setTitle(E.lock + E.lock + __tr(' تم تحديث صلاحيات الأمر'))
            .setDescription(`الأمر: \`/${command}\`\nالرتبة: <@&${role.id}>\nالحالة: **${sub === 'allow' ? 'مسموح ' + E.success + E.success : 'ممنوع ' + E.error + E.error}**`)
            .setTimestamp();

        return interaction.reply({ embeds: [embed], ephemeral: true });
    }
};
