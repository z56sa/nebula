const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const { SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const _dbMod = require('../../database');
const db = _dbMod.db || _dbMod;
const { checkAndAwardAutoBadges } = require('../../utils/autoBadges');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('roleshop')
    .setDescription(__tr('متجر الرتب بعملة Orbit والأوسمة التلقائية'))
    .addSubcommand(sub =>
      sub.setName('list').setDescription(__tr('عرض الرتب المتاحة للشراء'))
    )
    .addSubcommand(sub =>
      sub
        .setName('buy')
        .setDescription(__tr('شراء رتبة برصيد Orbit'))
        .addRoleOption(opt =>
          opt.setName('role').setDescription(__tr('الرتبة المراد شراؤها')).setRequired(true)
        )
    )
    .addSubcommand(sub =>
      sub
        .setName('add')
        .setDescription(__tr('إضافة رتبة للمتجر (للإدارة)'))
        .addRoleOption(opt => opt.setName('role').setDescription('الرتبة').setRequired(true))
        .addIntegerOption(opt => opt.setName('price').setDescription('السعر بعملة Orbit').setRequired(true).setMinValue(1))
    )
    .addSubcommand(sub =>
      sub
        .setName('remove')
        .setDescription(__tr('إزالة رتبة من المتجر (للإدارة)'))
        .addRoleOption(opt => opt.setName('role').setDescription('الرتبة').setRequired(true))
    )
    .addSubcommand(sub =>
      sub
        .setName('badges')
        .setDescription(__tr('التحقق من أوسمة وإنجازات عضو'))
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
        .setTitle(__tr("{0} أوسمة وإنجازات {1}", { 0: (E.autoroles), 1: (target.username) }))
        .setDescription(earned.length ? earned.join('\n') : __tr('لا توجد أوسمة مكتسبة بعد.'))
        .setThumbnail(target.displayAvatarURL({ dynamic: true }));
      return interaction.reply({ embeds: [embed] });
    }

    if (sub === 'add') {
      if (!interaction.member.permissions.has(PermissionFlagsBits.ManageRoles)) {
        return interaction.reply({ content: E.error + E.error + __tr(' تحتاج صلاحية `Manage Roles` لإضافة رتب للمتجر.'), ephemeral: true });
      }
      const role = interaction.options.getRole('role');
      const price = interaction.options.getInteger('price');
      try {
        db.prepare('DELETE FROM store_items WHERE guild_id = ? AND role_id = ?').run(guildId, role.id);
        db.prepare('INSERT INTO store_items (guild_id, name, role_id, price) VALUES (?, ?, ?, ?)').run(guildId, role.name, role.id, price);
        return interaction.reply({ content: __tr("{0} تمت إضافة رتبة {1} إلى المتجر بسعر **{2}** Orbit.", { 0: (E.success), 1: (role), 2: (price) }) });
      } catch (err) {
        return interaction.reply({ content: __tr("{0} خطأ: {1}", { 0: (E.error), 1: (err.message) }), ephemeral: true });
      }
    }

    if (sub === 'remove') {
      if (!interaction.member.permissions.has(PermissionFlagsBits.ManageRoles)) {
        return interaction.reply({ content: E.error + E.error + __tr(' تحتاج صلاحية `Manage Roles` لإزالة رتب من المتجر.'), ephemeral: true });
      }
      const role = interaction.options.getRole('role');
      try {
        db.prepare('DELETE FROM store_items WHERE guild_id = ? AND role_id = ?').run(guildId, role.id);
        return interaction.reply({ content: __tr("{0} تمت إزالة رتبة {1} من المتجر.", { 0: (E.trash), 1: (role) }) });
      } catch (err) {
        return interaction.reply({ content: __tr("{0} خطأ: {1}", { 0: (E.error), 1: (err.message) }), ephemeral: true });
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
        return interaction.reply({ content: E.roleshop + E.roleshop + __tr(' لا توجد رتب معروضة في المتجر حالياً.'), ephemeral: true });
      }
      const lines = items.map(it => `• <@&${it.role_id}> — **${it.price || 0}** Orbit`).join('\n');
      const embed = new EmbedBuilder()
        .setColor('#8b5cf6')
        .setTitle(E.roleshop + E.roleshop + __tr(' متجر الرتب (Role Shop)'))
        .setDescription(lines)
        .setFooter({ text: __tr('استخدم /roleshop buy لشراء رتبة') });
      return interaction.reply({ embeds: [embed] });
    }

    if (sub === 'buy') {
      const role = interaction.options.getRole('role');
      const item = items.find(it => it.role_id === role.id);
      if (!item) {
        return interaction.reply({ content: E.error + E.error + __tr(' هذه الرتبة غير متوفرة في المتجر.'), ephemeral: true });
      }

      const price = Number(item.price || 0);
      const userRow = db.prepare('SELECT coins FROM users WHERE user_id = ?').get(interaction.user.id);
      const balance = Number(userRow?.coins || 0);
      if (balance < price) {
        return interaction.reply({ content: __tr("{0} رصيدك غير كافٍ! تحتاج **{1}** Orbit ولديك **{2}** Orbit.", { 0: (E.error), 1: (price), 2: (balance) }), ephemeral: true });
      }

      try {
        await interaction.member.roles.add(role);
        db.prepare('UPDATE users SET coins = coins - ? WHERE user_id = ?').run(price, interaction.user.id);
        return interaction.reply({ content: __tr("{0} مبروك! تم شراء رتبة {1} مقابل **{2}** Orbit.", { 0: (E.success), 1: (role), 2: (price) }) });
      } catch (err) {
        return interaction.reply({ content: __tr("{0} تعذر منح الرتبة: {1}", { 0: (E.error), 1: (err.message) }), ephemeral: true });
      }
    }
  }
};
