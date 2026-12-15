const E = require('../../utils/emojis');
const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const _dbMod = require('../../database');
const db = _dbMod.db || _dbMod;

function ensureEscrowTable() {
  db.prepare(`CREATE TABLE IF NOT EXISTS escrow_trades (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT,
    buyer_id TEXT,
    seller_id TEXT,
    amount INTEGER,
    description TEXT,
    status TEXT DEFAULT 'held',
    created_at TEXT
  )`).run();
}

module.exports = {
  ensureEscrowTable,
  data: new SlashCommandBuilder()
    .setName('escrow')
    .setDescription('نظام الوساطة الآمنة والضمان بعملة Orbit')
    .addSubcommand(sub =>
      sub.setName('create').setDescription('إنشاء صفقة بضمان البوت')
        .addUserOption(o => o.setName('seller').setDescription('البائع').setRequired(true))
        .addIntegerOption(o => o.setName('amount').setDescription('المبلغ').setRequired(true).setMinValue(1))
        .addStringOption(o => o.setName('description').setDescription('وصف الصفقة أو الخدمة').setRequired(true))
        .addStringOption(o => o.setName('currency').setDescription('طريقة الدفع').setRequired(false)
          .addChoices(
            { name: 'عملة Orbit (حجز تلقائي)', value: 'nebula' },
            { name: E.wallet + E.wallet + ' ProBot Credits (تحقق تلقائي)', value: 'probot' },
            { name: E.bank + E.bank + ' تحويل يدوي / بنكي (إيصال)', value: 'manual' }
          )
        )
    ),

  async execute(interaction) {
    ensureEscrowTable();
    const seller = interaction.options.getUser('seller');
    const amount = interaction.options.getInteger('amount');
    const description = interaction.options.getString('description');
    const currency = interaction.options.getString('currency') || 'nebula';

    if (seller.id === interaction.user.id || seller.bot) {
      return interaction.reply({ content: E.error + E.error + ' لا يمكنك إنشاء صفقة مع نفسك أو مع بوت.', ephemeral: true });
    }

    if (currency === 'nebula') {
      const row = db.prepare('SELECT coins FROM users WHERE user_id = ?').get(interaction.user.id);
      const bal = Number(row?.coins || 0);
      if (bal < amount) {
        return interaction.reply({ content: `${E.error} رصيدك غير كافٍ! تحتاج **${amount}** Orbit ولديك **${bal}** Orbit.`, ephemeral: true });
      }
      db.prepare('UPDATE users SET coins = coins - ? WHERE user_id = ?').run(amount, interaction.user.id);
    }

    try { db.prepare('ALTER TABLE escrow_trades ADD COLUMN currency TEXT DEFAULT "nebula"').run(); } catch {}
    try { db.prepare('ALTER TABLE escrow_trades ADD COLUMN channel_id TEXT').run(); } catch {}
    try { db.prepare('ALTER TABLE escrow_trades ADD COLUMN tx_ref TEXT').run(); } catch {}
    const info = db.prepare(
      'INSERT INTO escrow_trades (guild_id, buyer_id, seller_id, amount, description, currency, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(interaction.guild.id, interaction.user.id, seller.id, amount, description, currency, 'held', new Date().toISOString());

    const tradeId = info.lastInsertRowid;
    try { db.prepare('UPDATE escrow_trades SET channel_id = ? WHERE id = ?').run(interaction.channel.id, tradeId); } catch {}
    const currLabel = currency === 'nebula' ? 'عملة Orbit' : (currency === 'probot' ? E.wallet + E.wallet + ' ProBot Credits' : E.bank + E.bank + ' تحويل يدوي');
    const taxedProbot = Math.ceil(amount / 0.95);
    const statusText = currency === 'nebula'
      ? E.lock + E.lock + ' المبلغ محجوز لدى البوت'
      : (currency === 'probot'
        ? `${E.timeout} بانتظار التحويل التلقائي:\n\`#credits ${seller.id} ${taxedProbot}\``
        : E.logs + E.logs + ' بانتظار إرفاق صورة إيصال التحويل وتأكيد الإدارة');

    const embed = new EmbedBuilder()
      .setColor('#8b5cf6')
      .setTitle(`${E.welcome} صفقة وساطة آمنة #${tradeId}`)
      .setDescription(`**تفاصيل الصفقة:** ${description}`)
      .addFields(
        { name: E.roleshop + E.roleshop + ' المشتري', value: `<@${interaction.user.id}>`, inline: true },
        { name: E.autoroles + E.autoroles + ' البائع', value: `<@${seller.id}>`, inline: true },
        { name: E.economy + E.economy + ' المبلغ', value: `**${amount}** (${currLabel})`, inline: true },
        { name: E.pin + E.pin + ' الحالة', value: statusText, inline: false }
      );

    const buttons = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`escrow_confirm_${tradeId}`).setLabel(E.success + E.success + ' تأكيد الاستلام').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`escrow_cancel_${tradeId}`).setLabel(E.error + E.error + ' إلغاء وإرجاع Orbit').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`escrow_dispute_${tradeId}`).setLabel(E.shield + E.shield + ' نزاع / مشرف').setStyle(ButtonStyle.Danger)
    );

    return interaction.reply({ embeds: [embed], components: [buttons] });
  }
};
