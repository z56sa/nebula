const { tr: __tr } = require('../../utils/textI18n');
const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const db = require('../../database');
const shop = require('../../utils/shopService');

function buildInventoryEmbed(user) {
  const userId = user.id;
  const ownedBgIds = db.getOwnedBackgroundIds(userId);
  const ownedBadgeIds = db.getOwnedBadgeIds(userId);
  const equippedBadges = db.getEquippedBadgeIds(userId);
  let activeWp = 'default';
  try { activeWp = db.getWallpaper(userId) || 'default'; } catch (e) {}

  const bgCatalog = shop.getBackgroundCatalog();
  const badgeCatalog = shop.getBadgeCatalog();
  const ownedBgs = bgCatalog.filter(b => ownedBgIds.has(b.id));
  const ownedBadges = badgeCatalog.filter(b => ownedBadgeIds.has(b.id));
  const bgLines = ownedBgs.length
    ? ownedBgs.map(b => {
        const equipped = activeWp === b.wallpaper || (b.wallpaper.startsWith('/') && String(activeWp).endsWith(b.wallpaper));
        return __tr("• `{0}` {1}{2}", { 0: (b.id), 1: (b.name), 2: (equipped ? ' ✅ (مجهزة)' : '') });
      }).join('\n')
    : __tr('لا توجد خلفيات مملوكة.');
  const badgeLines = ownedBadges.length
    ? ownedBadges.map(b => `• \`${b.id}\` ${b.name}${equippedBadges.includes(b.id) ? ' ✅ (مجهز)' : ''}`).join('\n')
    : __tr('لا توجد أوسمة مملوكة.');

  let storeLines = '';
  try {
    const rawDb = db.getDb ? db.getDb() : null;
    if (rawDb) {
      const items = rawDb.prepare('SELECT COUNT(*) AS c FROM user_inventory WHERE user_id = ?').get(String(userId));
      if (items && Number(items.c) > 0) storeLines = `\n\n🧰 **عناصر متجر إضافية:** ${Number(items.c)}`;
    }
  } catch (e) {}

  const balance = shop.getBalance(userId);
  return new EmbedBuilder()
    .setColor('#8b5cf6')
    .setAuthor({ name: __tr("حقيبة {0}", { 0: (user.username) }), iconURL: user.displayAvatarURL({ dynamic: true }) })
    .setDescription(__tr("💰 **الرصيد:** {0} Orbit{1}", { 0: (Number(balance).toLocaleString()), 1: (storeLines) }))
    .addFields(
      { name: __tr("🖼️ الخلفيات ({0})", { 0: (ownedBgs.length) }), value: bgLines.slice(0, 1024), inline: false },
      { name: __tr("🎖️ الأوسمة ({0}/3 مجهزة)", { 0: (ownedBadges.length) }), value: badgeLines.slice(0, 1024), inline: false }
    )
    .setFooter({ text: __tr("استخدم /shop للشراء والتجهيز{0}", { 0: (storeLines ? '' : '') }) })
    .setTimestamp();
}

module.exports = {
  name: 'inventory',
  description: __tr('عرض حقيبة العضو: الخلفيات والأوسمة والرصيد'),
  aliases: ['inv', 'حقيبة', 'مخزون', 'حقيبتي'],
  data: new SlashCommandBuilder()
    .setName('inventory')
    .setDescription('View your owned backgrounds, badges and Orbit balance')
    .addUserOption(o => o.setName('user').setDescription('Member whose inventory to view').setRequired(false)),

  async execute(interaction) {
    const target = interaction.options.getUser('user') || interaction.user;
    return interaction.reply({ embeds: [buildInventoryEmbed(target)] });
  },

  async executePrefix(message, args = []) {
    const target = message.mentions.users.first() ||
      (args[0] ? await message.client.users.fetch(args[0]).catch(() => null) : null) ||
      message.author;
    return message.reply({ embeds: [buildInventoryEmbed(target)] });
  }
};
