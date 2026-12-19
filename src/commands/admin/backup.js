const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const { SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder } = require('discord.js');
const fs = require('fs');
const path = require('path');

const BACKUP_DIR = path.join(__dirname, '../../../data/backups');

function ensureDir(dir) {
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('backup')
        .setDescription(__tr('إنشاء واستعادة النسخ الاحتياطية لإعدادات السيرفر والرتب والقنوات'))
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addSubcommand(sub =>
            sub.setName('create')
                .setDescription(__tr('إنشاء نسخة احتياطية جديدة للسيرفر'))
        )
        .addSubcommand(sub =>
            sub.setName('list')
                .setDescription(__tr('عرض قائمة النسخ الاحتياطية المحفوظة'))
        )
        .addSubcommand(sub =>
            sub.setName('restore')
                .setDescription(__tr('استعادة نسخة احتياطية محددة'))
                .addStringOption(opt =>
                    opt.setName('id')
                        .setDescription(__tr('معرّف النسخة الاحتياطية'))
                        .setRequired(true)
                )
        ),

    async execute(interaction) {
        const sub = interaction.options.getSubcommand();
        const guild = interaction.guild;
        const guildBackupDir = path.join(BACKUP_DIR, guild.id);
        ensureDir(guildBackupDir);

        if (sub === 'create') {
            await interaction.deferReply({ ephemeral: true });
            const backupId = `bk_${Date.now()}`;
            const snapshot = {
                id: backupId,
                guildId: guild.id,
                guildName: guild.name,
                createdAt: new Date().toISOString(),
                createdBy: interaction.user.id,
                roles: guild.roles.cache
                    .filter(r => !r.managed && r.id !== guild.id)
                    .sort((a, b) => b.position - a.position)
                    .map(r => ({
                        name: r.name,
                        color: r.hexColor,
                        hoist: r.hoist,
                        mentionable: r.mentionable,
                        permissions: r.permissions.bitfield.toString()
                    })),
                channels: guild.channels.cache
                    .sort((a, b) => a.position - b.position)
                    .map(c => ({
                        name: c.name,
                        type: c.type,
                        parentName: c.parent ? c.parent.name : null,
                        topic: c.topic || null,
                        nsfw: Boolean(c.nsfw),
                        rateLimitPerUser: c.rateLimitPerUser || 0
                    }))
            };

            fs.writeFileSync(
                path.join(guildBackupDir, `${backupId}.json`),
                JSON.stringify(snapshot, null, 2),
                'utf8'
            );

            const embed = new EmbedBuilder()
                .setColor(0x3b82f6)
                .setTitle(E.success + E.success + __tr(' تم إنشاء النسخة الاحتياطية بنجاح'))
                .addFields(
                    { name: __tr('معرّف النسخة (ID)'), value: `\`${backupId}\``, inline: true },
                    { name: __tr('الرتب المحفوظة'), value: `${snapshot.roles.length}`, inline: true },
                    { name: __tr('القنوات المحفوظة'), value: `${snapshot.channels.length}`, inline: true }
                )
                .setTimestamp();

            return interaction.editReply({ embeds: [embed] });
        }

        if (sub === 'list') {
            const files = fs.readdirSync(guildBackupDir).filter(f => f.endsWith('.json'));
            if (files.length === 0) {
                return interaction.reply({ content: E.error + E.error + __tr(' لا توجد نسخ احتياطية محفوظة لهذا السيرفر.'), ephemeral: true });
            }

            const lines = files
                .sort()
                .reverse()
                .slice(0, 10)
                .map(f => {
                    const data = JSON.parse(fs.readFileSync(path.join(guildBackupDir, f), 'utf8'));
                    return `• \`${data.id}\` — ${new Date(data.createdAt).toLocaleString('ar-SA')} (${data.roles.length} رتبة، ${data.channels.length} قناة)`;
                });

            const embed = new EmbedBuilder()
                .setColor(0x3b82f6)
                .setTitle(E.folder + E.folder + __tr(' النسخ الاحتياطية المتاحة'))
                .setDescription(lines.join('\n'))
                .setFooter({ text: __tr('استخدم /backup restore <id> للاستعادة') });

            return interaction.reply({ embeds: [embed], ephemeral: true });
        }

        if (sub === 'restore') {
            const id = interaction.options.getString('id');
            const filePath = path.join(guildBackupDir, `${id}.json`);
            if (!fs.existsSync(filePath)) {
                return interaction.reply({ content: E.error + E.error + __tr(' لم يتم العثور على نسخة احتياطية بهذا المعرّف.'), ephemeral: true });
            }

            await interaction.deferReply({ ephemeral: true });
            const snapshot = JSON.parse(fs.readFileSync(filePath, 'utf8'));

            let restoredRoles = 0;
            for (const roleData of snapshot.roles) {
                const exists = guild.roles.cache.find(r => r.name === roleData.name);
                if (!exists) {
                    await guild.roles.create({
                        name: roleData.name,
                        color: roleData.color,
                        hoist: roleData.hoist,
                        mentionable: roleData.mentionable,
                        reason: `Backup restore (${id})`
                    }).catch(() => null);
                    restoredRoles++;
                }
            }

            let restoredChannels = 0;
            for (const chData of snapshot.channels) {
                const exists = guild.channels.cache.find(c => c.name === chData.name && c.type === chData.type);
                if (!exists) {
                    await guild.channels.create({
                        name: chData.name,
                        type: chData.type,
                        topic: chData.topic || undefined,
                        nsfw: chData.nsfw,
                        rateLimitPerUser: chData.rateLimitPerUser,
                        reason: `Backup restore (${id})`
                    }).catch(() => null);
                    restoredChannels++;
                }
            }

            const embed = new EmbedBuilder()
                .setColor(0x10b981)
                .setTitle(E.refresh + E.refresh + __tr(' تمت استعادة النسخة الاحتياطية'))
                .setDescription(__tr("تمت استعادة العناصر الناقصة من النسخة `{0}`:", { 0: (id) }))
                .addFields(
                    { name: __tr('الرتب المستعادة'), value: `${restoredRoles}`, inline: true },
                    { name: __tr('القنوات المستعادة'), value: `${restoredChannels}`, inline: true }
                )
                .setTimestamp();

            return interaction.editReply({ embeds: [embed] });
        }
    }
};
