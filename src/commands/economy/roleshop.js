const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const db = require('../../database');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('roleshop')
    .setDescription('عرض وشراء الرتب برصيد الذهب (Gold)')
    .addSubcommand(sub =>
      sub.setName('list').setDescription('عرض الرتب المتاحة للشراء')
    )
    .addSubcommand(sub =>
      sub
        .setName('buy')
        .setDescription('شراء رتبة برصيد الذهب')
        .addRoleOption(opt =>
          opt.setName('role').setDescription('الرتبة المراد شراؤها').setRequired(true)
        )
    ),

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guild.id;

    // جلب عناصر المتجر من قاعدة البيانات
    let items = [];
    try {
      items = db.prepare('SELECT * FROM store_items WHERE guild_id = ? AND role_id IS NOT NULL').all(guildId);
    } catch {
      items = [];
    }

    if (sub === 'list') {
      if (!items.length) {
        return interaction.reply({ content: '🛒 لا توجد رتب معروضة في المتجر حالياً.', ephemeral: true });
      }
      const lines = items.map(it => `• <@&${it.role_id}> — **${it.price || 0}** 🪙`).join('\n');
      const embed = new EmbedBuilder()
        .setColor('#8b5cf6')
        .setTitle('🛒 متجر الرتب (Role Shop)')
        .setDescription(lines)
        .setFooter({ text: 'استخدم /roleshop buy لشراء رتبة' });
      return interaction.reply({ embeds: [embed] });
    }

    if (sub === 'buy') {
      const role = interaction.options.getRole('role');
      const item = items.find(it => it.role_id === role.id);
      if (!item) {
        return interaction.reply({ content: '❌ هذه الرتبة غير متوفرة في المتجر.', ephemeral: true });
      }

      const price = Number(item.price || 0);
      const userRow = db.prepare('SELECT coins FROM users WHERE user_id = ?').get(interaction.user.id);
      const balance = Number(userRow?.coins || 0);
      if (balance < price) {
        return interaction.reply({ content: `❌ رصيدك غير كافٍ! تحتاج **${price}** 🪙 ولديك **${balance}** 🪙.`, ephemeral: true });
      }

      try {
        await interaction.member.roles.add(role);
        db.prepare('UPDATE users SET coins = coins - ? WHERE user_id = ?').run(price, interaction.user.id);
        return interaction.reply({ content: `✅ مبروك! تم شراء رتبة ${role} مقابل **${price}** 🪙.` });
      } catch (err) {
        return interaction.reply({ content: `❌ تعذر منح الرتبة: ${err.message}`, ephemeral: true });
      }
    }
  }
};
