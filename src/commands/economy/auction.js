const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const { SlashCommandBuilder, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits } = require('discord.js');
const _dbMod = require('../../database');
const db = _dbMod.db || _dbMod;

function ensureAuctionTable() {
  db.prepare(`CREATE TABLE IF NOT EXISTS auctions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT,
    channel_id TEXT,
    message_id TEXT,
    item_name TEXT,
    role_id TEXT,
    current_bid INTEGER,
    min_bid INTEGER,
    highest_bidder TEXT,
    ends_at INTEGER,
    status TEXT DEFAULT 'active'
  )`).run();
}

module.exports = {
  ensureAuctionTable,
  data: new SlashCommandBuilder()
    .setName('auction')
    .setDescription(__tr('إنشاء مزاد حي مرتبط بعملة Orbit'))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand(sub =>
      sub.setName('start').setDescription(__tr('بدء مزاد جديد'))
        .addStringOption(o => o.setName('item').setDescription('اسم العنصر أو الجائزة').setRequired(true))
        .addIntegerOption(o => o.setName('start_price').setDescription('السعر الابتدائي بعملة Orbit').setRequired(true).setMinValue(1))
        .addIntegerOption(o => o.setName('min_bid').setDescription('أقل قيمة مزايدة').setRequired(true).setMinValue(1))
        .addIntegerOption(o => o.setName('minutes').setDescription('مدة المزاد بالدقائق').setRequired(true).setMinValue(1).setMaxValue(1440))
        .addRoleOption(o => o.setName('role').setDescription('رتبة تُسلم للفائز تلقائياً (اختياري)').setRequired(false))
        .addStringOption(o => o.setName('description').setDescription('وصف الجائزة أو تفاصيل المزاد').setRequired(false))
        .addStringOption(o => o.setName('image').setDescription('رابط صورة للجائزة (اختياري)').setRequired(false))
    ),

  async execute(interaction) {
    ensureAuctionTable();
    const item = interaction.options.getString('item');
    const startPrice = interaction.options.getInteger('start_price');
    const minBid = interaction.options.getInteger('min_bid');
    const minutes = interaction.options.getInteger('minutes');
    const role = interaction.options.getRole('role');
    const description = interaction.options.getString('description') || 'مزاد مفتوح — زايد الآن للفوز بهذه الجائزة!';
    const image = interaction.options.getString('image');
    const endsAt = Date.now() + minutes * 60 * 1000;

    const info = db.prepare(
      'INSERT INTO auctions (guild_id, channel_id, message_id, item_name, role_id, current_bid, min_bid, highest_bidder, ends_at, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(interaction.guild.id, interaction.channel.id, '', item, role ? role.id : null, startPrice, minBid, null, endsAt, 'active');

    const auctionId = info.lastInsertRowid;
    const endsTs = Math.floor(endsAt / 1000);

    const embed = new EmbedBuilder()
      .setColor('#8b5cf6')
      .setTitle(__tr("{0} مزاد حي: {1}", { 0: (E.moderation), 1: (item) }))
      .setDescription(`${E.applications} **التفاصيل:** ${description}${role ? `\n${E.autoroles} **الرتبة المرفقة:** ${role}` : ''}`)
      .addFields(
        { name: E.economy + E.economy + __tr(' السعر الحالي'), value: `**${startPrice}** Orbit`, inline: true },
        { name: E.stats + E.stats + __tr(' أقل زيادة'), value: `**+${minBid}** Orbit`, inline: true },
        { name: E.trophy + E.trophy + __tr(' أعلى مزايد'), value: __tr('لا يوجد بعد'), inline: true },
        { name: E.timeout + E.timeout + __tr(' ينتهي'), value: `<t:${endsTs}:R>`, inline: false }
      )
      .setFooter({ text: __tr("رقم المزاد #{0} • تمديد تلقائي 30 ثانية لمنع القنص", { 0: (auctionId) }) });
    if (image && image.startsWith('http')) embed.setImage(image);

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`auction_bid_${auctionId}_1`).setLabel(__tr("زايد +{0} Orbit", { 0: (minBid) })).setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`auction_bid_${auctionId}_5`).setLabel(__tr("زايد +{0} Orbit", { 0: (minBid * 5) })).setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`auction_cancel_${auctionId}`).setLabel(E.error + E.error + __tr(' إلغاء المزاد')).setStyle(ButtonStyle.Danger)
    );

    const msg = await interaction.reply({ embeds: [embed], components: [row], fetchReply: true });
    db.prepare('UPDATE auctions SET message_id = ? WHERE id = ?').run(msg.id, auctionId);

    setTimeout(async () => {
      try {
        const a = db.prepare('SELECT * FROM auctions WHERE id = ?').get(auctionId);
        if (!a || a.status !== 'active') return;
        const remaining = a.ends_at - Date.now();
        if (remaining > 0) {
          setTimeout(() => {}, remaining);
          return;
        }
        db.prepare('UPDATE auctions SET status = ? WHERE id = ?').run('ended', auctionId);
        if (a.highest_bidder && a.role_id) {
          const member = await interaction.guild.members.fetch(a.highest_bidder).catch(() => null);
          if (member) await member.roles.add(a.role_id).catch(() => {});
        }
        const endEmbed = EmbedBuilder.from(embed)
          .setColor('#10b981')
          .setTitle(__tr("{0} انتهى المزاد: {1}", { 0: (E.trophy), 1: (a.item_name) }))
          .setFields(
            { name: E.economy + E.economy + __tr(' السعر النهائي'), value: `**${a.current_bid}** Orbit`, inline: true },
            { name: E.trophy + E.trophy + __tr(' الفائز'), value: a.highest_bidder ? `<@${a.highest_bidder}>` : __tr('لا يوجد'), inline: true }
          );
        await msg.edit({ embeds: [endEmbed], components: [] }).catch(() => {});
      } catch {}
    }, minutes * 60 * 1000);
  }
};
