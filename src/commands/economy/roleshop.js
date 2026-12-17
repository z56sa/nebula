const E = require('../../utils/emojis');
const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const _dbMod = require('../../database');
const db = _dbMod.db || _dbMod;
const { checkAndAwardAutoBadges } = require('../../utils/autoBadges');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('roleshop')
    .setDescription('متجر الرتب بعملة Orbit والأوسمة التلقائية')
    .addSubcommand(sub =>
      sub.setName('list').setDescription('عرض الرتب المتاحة للشراء')
    )
    .addSubcommand(sub =>
      sub
        .setName('buy')
        .setDescription('شراء رتبة برصيد Orbit')
        .addRoleOption(opt =>
          opt.setName('role').setDescription('الرتبة المراد شراؤها').setRequired(true)
        )
    )
    .addSubcommand(sub =>
      sub
        .setName('add')
        .setDescription('إضافة رتبة للمتجر (للإدارة)')
        .addRoleOption(opt => opt.setName('role').setDescription('الرتبة').setRequired(true))
        .addIntegerOption(opt => opt.setName('price').setDescription('السعر بعملة Orbit').setRequired(true).setMinValue(1))
    )
    .addSubcommand(sub =>
      sub
        .setName('remove')
        .setDescription('إزالة رتبة من المتجر (للإدارة)')
        .addRoleOption(opt => opt.setName('role').setDescription('الرتبة').setRequired(true))
    )
    .addSubcommand(sub =>
      sub
        .setName('badges')
        .setDescription('التحقق من أوسمة وإنجازات عضو')
        .addUserOption(opt => opt.setName('user').setDescription('العضو (اختياري)').setRequired(false))
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guild.id;

    if (sub === 'badges') {
      const target = interaction.options.getUser('user') || interaction.user;
      const earned = checkAndAwardAutoBadges(target.id, guildId);
      const embed = new EmbedBuilder()
        .setColor('#8b5cf6')
        .setTitle(`${E.autoroles} أوسمة وإنجازات ${target.username}`)
        .setDescription(earned.length ? earned.join('\n') : 'لا توجد أوسمة مكتسبة بعد.')
        .setThumbnail(target.displayAvatarURL({ dynamic: true }));
      return interaction.reply({ embeds: [embed] });
    }

    if (sub === 'add') {
      if (!interaction.member.permissions.has(PermissionFlagsBits.ManageRoles)) {
        return interaction.reply({ content: E.error + E.error + ' تحتاج صلاحية `Manage Roles` لإضافة رتب للمتجر.', ephemeral: true });
      }
      const role = interaction.options.getRole('role');
      const price = interaction.options.getInteger('price');
      try {
        db.prepare('DELETE FROM store_items WHERE guild_id = ? AND role_id = ?').run(guildId, role.id);
        db.prepare('INSERT INTO store_items (guild_id, name, role_id, price) VALUES (?, ?, ?, ?)').run(guildId, role.name, role.id, price);
        return interaction.reply({ content: `${E.success} تمت إضافة رتبة ${role} إلى المتجر بسعر **${price}** Orbit.` });
      } catch (err) {
        return interaction.reply({ content: `${E.error} خطأ: ${err.message}`, ephemeral: true });
      }
    }

    if (sub === 'remove') {
      if (!interaction.member.permissions.has(PermissionFlagsBits.ManageRoles)) {
        return interaction.reply({ content: E.error + E.error + ' تحتاج صلاحية `Manage Roles` لإزالة رتب من المتجر.', ephemeral: true });
      }
      const role = interaction.options.getRole('role');
      try {
        db.prepare('DELETE FROM store_items WHERE guild_id = ? AND role_id = ?').run(guildId, role.id);
        return interaction.reply({ content: `${E.trash} تمت إزالة رتبة ${role} من المتجر.` });
      } catch (err) {
        return interaction.reply({ content: `${E.error} خطأ: ${err.message}`, ephemeral: true });
      }
    }

    // جلب عناصر المتجر من قاعدة البيانات
    let items = [];
    try {
      items = db.prepare('SELECT * FROM store_items WHERE guild_id = ? AND role_id IS NOT NULL').all(guildId);
    } catch {
      items = [];
    }

    if (sub === 'list') {
      if (!items.length) {
        return interaction.reply({ content: E.roleshop + E.roleshop + ' لا توجد رتب معروضة في المتجر حالياً.', ephemeral: true });
      }
      const lines = items.map(it => `• <@&${it.role_id}> — **${it.price || 0}** Orbit`).join('\n');
      const embed = new EmbedBuilder()
        .setColor('#8b5cf6')
        .setTitle(E.roleshop + E.roleshop + ' متجر الرتب (Role Shop)')
        .setDescription(lines)
        .setFooter({ text: 'استخدم /roleshop buy لشراء رتبة' });
      return interaction.reply({ embeds: [embed] });
    }

    if (sub === 'buy') {
      const role = interaction.options.getRole('role');
      const item = items.find(it => it.role_id === role.id);
      if (!item) {
        return interaction.reply({ content: E.error + E.error + ' هذه الرتبة غير متوفرة في المتجر.', ephemeral: true });
      }

      const price = Number(item.price || 0);
      const userRow = db.prepare('SELECT coins FROM users WHERE user_id = ?').get(interaction.user.id);
      const balance = Number(userRow?.coins || 0);
      if (balance < price) {
        return interaction.reply({ content: `${E.error} رصيدك غير كافٍ! تحتاج **${price}** Orbit ولديك **${balance}** Orbit.`, ephemeral: true });
      }

      try {
        await interaction.member.roles.add(role);
        db.prepare('UPDATE users SET coins = coins - ? WHERE user_id = ?').run(price, interaction.user.id);
        return interaction.reply({ content: `${E.success} مبروك! تم شراء رتبة ${role} مقابل **${price}** Orbit.` });
      } catch (err) {
        return interaction.reply({ content: `${E.error} تعذر منح الرتبة: ${err.message}`, ephemeral: true });
      }
    }
  }
};
