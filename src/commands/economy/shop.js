const { tr: __tr } = require('../../utils/textI18n');
const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const shop = require('../../utils/shopService');
const db = require('../../database');
const { getGuildLang, t } = require('../../utils/lang');
const { evaluateAchievements, getAchievementsFor } = require('../../utils/achievements');

function marketErrorText(lang, code) {
  const map = {
    INVALID_PRICE: 'economy.market.invalid_price',
    ITEM_NOT_FOUND: 'economy.market.item_not_found',
    ALREADY_LISTED: 'economy.market.already_listed',
    LISTING_NOT_FOUND: 'economy.market.listing_not_found',
    NOT_OWNER: 'economy.market.not_owner',
    NOT_ACTIVE: 'economy.market.not_active',
    OWN_LISTING: 'economy.market.own_listing',
    INSUFFICIENT_FUNDS: 'economy.market.insufficient_funds'
  };
  return t(lang, map[code] || 'economy.market.action_failed');
}

function buildMarketEmbed(guildId, lang) {
  let rows = [];
  try { rows = db.getMarketListings ? db.getMarketListings(guildId, { status: 'active', limit: 20 }) : []; } catch (e) { rows = []; }
  if (!rows.length) {
    return new EmbedBuilder()
      .setColor('#8b5cf6')
      .setTitle(t(lang, 'economy.market.title'))
      .setDescription(t(lang, 'economy.market.empty'));
  }
  const lines = rows.map(l => `• **#${l.id}** — ${String(l.item_name || ('Item #' + l.item_id)).slice(0, 60)}${Number(l.quantity) > 1 ? ` ×${l.quantity}` : ''} — **${Number(l.price || 0).toLocaleString()}** Orbit — ${t(lang, 'economy.market.seller', { seller: `<@${l.seller_id}>` })}`).join('\n');
  return new EmbedBuilder()
    .setColor('#8b5cf6')
    .setTitle(t(lang, 'economy.market.title'))
    .setDescription(lines.slice(0, 4000))
    .setFooter({ text: t(lang, 'economy.market.footer') })
    .setTimestamp();
}

function formatAchievementDate(ts) {
  try { return `<t:${Number(ts)}:D>`; } catch (e) { return ''; }
}

function buildAchievementsEmbed(target, guildId) {
  try { evaluateAchievements(target.id, guildId, { force: true }); } catch (e) {}
  const list = getAchievementsFor(target.id, guildId);
  const unlocked = list.filter(a => a.unlocked);
  const locked = list.filter(a => !a.unlocked);
  const unlockedLines = unlocked.length
    ? unlocked.map(a => `${a.icon} **${a.name}** — ${a.description} (+${a.reward} Orbit) ${a.awarded_at ? formatAchievementDate(a.awarded_at) : ''}`).join('\n')
    : __tr('لم تحقق أي إنجاز بعد — ابدأ بالتفاعل والألعاب والدعوات!');
  const lockedLines = locked.length
    ? locked.slice(0, 15).map(a => `🔒 ${a.name} — ${a.description} (+${a.reward} Orbit)`).join('\n')
    : __tr('أنجزت جميع الإنجازات المتاحة! 🎉');
  return new EmbedBuilder()
    .setColor('#f59e0b')
    .setAuthor({ name: __tr("إنجازات {0}", { 0: (target.username) }), iconURL: target.displayAvatarURL({ dynamic: true }) })
    .setTitle(__tr("🏆 الإنجازات الدائمة ({0}/{1})", { 0: (unlocked.length), 1: (list.length) }))
    .addFields(
      { name: __tr('✅ المحققة'), value: unlockedLines.slice(0, 1024), inline: false },
      { name: __tr('🔒 المتبقية'), value: lockedLines.slice(0, 1024), inline: false }
    )
    .setFooter({ text: __tr('الإنجازات دائمة وتحتفظ بها حتى بعد إعادة تشغيل البوت') })
    .setTimestamp();
}

function findBackground(id) {
  return shop.getBackgroundCatalog().find(b => b.id === String(id || '').trim());
}
function findBadge(id) {
  return shop.getBadgeCatalog().find(b => b.id === String(id || '').trim());
}

function buildShopEmbed() {
  const bgs = shop.getBackgroundCatalog();
  const badges = shop.getBadgeCatalog();
  const bgLines = bgs.slice(0, 45).map(b => `• \`${b.id}\` — ${b.name} — **${Number(b.price || 0).toLocaleString()}** Orbit`).join('\n');
  const badgeLines = badges.slice(0, 15).map(b => `• \`${b.id}\` — ${b.name} — **${Number(b.price || 0).toLocaleString()}** Orbit`).join('\n');
  return new EmbedBuilder()
    .setColor('#8b5cf6')
    .setTitle(__tr('🛒 متجر Nebula — الخلفيات والأوسمة'))
    .setDescription(__tr('اشترِ الخلفيات والأوسمة باستخدام عملة Orbit، ثم جهّزها من `/inventory` أو أوامر الشراء.'))
    .addFields(
      { name: __tr("🖼️ الخلفيات ({0})", { 0: (bgs.length) }), value: bgLines || __tr('لا توجد خلفيات.'), inline: false },
      { name: __tr("🎖️ الأوسمة ({0})", { 0: (badges.length) }), value: badgeLines || __tr('لا توجد أوسمة.'), inline: false }
    )
    .setFooter({ text: __tr('استخدم /shop buy-background أو /shop buy-badge مع معرف العنصر') });
}

function buildBadgesEmbed() {
  const badges = shop.getBadgeCatalog();
  const lines = badges.map(b => `• \`${b.id}\` — ${b.name} — **${Number(b.price || 0).toLocaleString()}** Orbit (${b.category})`).join('\n');
  return new EmbedBuilder()
    .setColor('#8b5cf6')
    .setTitle(__tr('🎖️ أوسمة المتجر'))
    .setDescription(lines.slice(0, 4000) || 'لا توجد أوسمة.')
    .setFooter({ text: __tr("{0} وسام متاح", { 0: (badges.length) }) });
}

function buildBackgroundsEmbed() {
  const bgs = shop.getBackgroundCatalog();
  const lines = bgs.map(b => `• \`${b.id}\` — ${b.name} — **${Number(b.price || 0).toLocaleString()}** Orbit`).join('\n');
  return new EmbedBuilder()
    .setColor('#8b5cf6')
    .setTitle(__tr('🖼️ خلفيات المتجر'))
    .setDescription(lines.slice(0, 4000) || 'لا توجد خلفيات.')
    .setFooter({ text: __tr("{0} خلفية متاحة", { 0: (bgs.length) }) });
}

module.exports = {
  name: 'shop',
  description: __tr('متجر Nebula: خلفيات وأوسمة بعملة Orbit'),
  aliases: ['متجر', 'store', 'shop'],
  data: new SlashCommandBuilder()
    .setName('shop')
    .setDescription('Browse and buy backgrounds and badges with Orbit coins')
    .addSubcommand(sub => sub.setName('view').setDescription('View the shop catalog'))
    .addSubcommand(sub => sub.setName('backgrounds').setDescription('List available profile backgrounds'))
    .addSubcommand(sub => sub.setName('badges').setDescription('List available profile badges'))
    .addSubcommand(sub =>
      sub.setName('buy-background')
        .setDescription('Buy a profile background with Orbit coins')
        .addStringOption(o => o.setName('id').setDescription('Background ID shown in /shop backgrounds').setRequired(true).setMaxLength(40))
    )
    .addSubcommand(sub =>
      sub.setName('buy-badge')
        .setDescription('Buy a profile badge with Orbit coins')
        .addStringOption(o => o.setName('id').setDescription('Badge ID shown in /shop badges').setRequired(true).setMaxLength(40))
    )
    .addSubcommand(sub =>
      sub.setName('equip-background')
        .setDescription('Equip an owned background')
        .addStringOption(o => o.setName('id').setDescription('Owned background ID').setRequired(true).setMaxLength(40))
    )
    .addSubcommand(sub =>
      sub.setName('equip-badge')
        .setDescription('Equip an owned badge (max 3)')
        .addStringOption(o => o.setName('id').setDescription('Owned badge ID').setRequired(true).setMaxLength(40))
    )
    .addSubcommand(sub =>
      sub.setName('unequip-background').setDescription('Remove the currently equipped background')
    )
    .addSubcommand(sub =>
      sub.setName('unequip-badge')
        .setDescription('Unequip an owned badge')
        .addStringOption(o => o.setName('id').setDescription('Badge ID to unequip').setRequired(true).setMaxLength(40))
    )
    .addSubcommand(sub =>
      sub.setName('achievements')
        .setDescription('View permanent achievements and rewards')
        .addUserOption(o => o.setName('user').setDescription('Member to view achievements for').setRequired(false))
    )
    .addSubcommand(sub =>
      sub.setName('market')
        .setDescription('Browse active member market listings')
    )
    .addSubcommand(sub =>
      sub.setName('sell')
        .setDescription('List one of your inventory items on the member market')
        .addStringOption(o => o.setName('item_id').setDescription('Inventory item to sell').setAutocomplete(true).setRequired(true))
        .addIntegerOption(o => o.setName('price').setDescription('Sale price in Orbit coins').setRequired(true).setMinValue(1).setMaxValue(100000000))
    )
    .addSubcommand(sub =>
      sub.setName('cancel')
        .setDescription('Cancel one of your market listings')
        .addIntegerOption(o => o.setName('listing_id').setDescription('Listing ID from /shop market').setRequired(true).setMinValue(1))
    )
    .addSubcommand(sub =>
      sub.setName('buy')
        .setDescription('Buy a market listing')
        .addIntegerOption(o => o.setName('listing_id').setDescription('Listing ID from /shop market').setRequired(true).setMinValue(1))
    ),

  async autocomplete(interaction) {
    try {
      const focused = interaction.options.getFocused(true);
      if (!focused || focused.name !== 'item_id') return interaction.respond([]);
      const q = String(focused.value || '').toLowerCase();
      const rawDb = db.db || db;
      let rows = [];
      try {
        rows = rawDb.prepare(`
          SELECT ui.id, ui.item_id, ui.quantity, si.name AS item_name
          FROM user_inventory ui LEFT JOIN store_items si ON si.id = ui.item_id
          WHERE ui.user_id = ? AND ui.guild_id = ? AND COALESCE(ui.is_listed, 0) = 0
          ORDER BY ui.id DESC LIMIT 25
        `).all(String(interaction.user.id), String(interaction.guildId));
      } catch (e) { rows = []; }
      const choices = rows.map(r => ({
        name: `${r.item_name || ('Item #' + r.item_id)} x${r.quantity || 1} (#${r.id})`.slice(0, 100),
        value: String(r.id)
      })).filter(c => c.name.toLowerCase().includes(q) || c.value.includes(q)).slice(0, 25);
      return interaction.respond(choices);
    } catch (e) {
      try { await interaction.respond([]); } catch (_) {}
    }
  },

  async execute(interaction) {
    const sub = interaction.options.getSubcommand();
    const guildId = interaction.guildId;
    const userId = interaction.user.id;

    if (sub === 'view') {
      return interaction.reply({ embeds: [buildShopEmbed()], flags: 64 });
    }
    if (sub === 'backgrounds') {
      return interaction.reply({ embeds: [buildBackgroundsEmbed()], flags: 64 });
    }
    if (sub === 'badges') {
      return interaction.reply({ embeds: [buildBadgesEmbed()], flags: 64 });
    }
    if (sub === 'achievements') {
      const target = interaction.options.getUser('user') || interaction.user;
      return interaction.reply({ embeds: [buildAchievementsEmbed(target, guildId)] });
    }

    const lang = getGuildLang(guildId);
    if (sub === 'market') {
      return interaction.reply({ embeds: [buildMarketEmbed(guildId, lang)], flags: 64 });
    }
    if (sub === 'sell') {
      const invId = parseInt(interaction.options.getString('item_id'), 10);
      const price = interaction.options.getInteger('price');
      try {
        const listing = db.createMarketListing(guildId, userId, invId, price);
        return interaction.reply({
          content: t(lang, 'economy.market.listed', {
            id: listing.id,
            item: String(listing.item_name || ('#' + listing.item_id)).slice(0, 80),
            price: Number(listing.price || 0).toLocaleString()
          }),
          flags: 64
        });
      } catch (e) {
        return interaction.reply({ content: '❌ ' + marketErrorText(lang, e.message), flags: 64 });
      }
    }
    if (sub === 'cancel') {
      const listingId = interaction.options.getInteger('listing_id');
      try {
        const listing = db.cancelMarketListing(guildId, userId, listingId);
        return interaction.reply({
          content: t(lang, 'economy.market.cancelled', { id: listing.id, item: String(listing.item_name || ('#' + listing.item_id)).slice(0, 80) }),
          flags: 64
        });
      } catch (e) {
        return interaction.reply({ content: '❌ ' + marketErrorText(lang, e.message), flags: 64 });
      }
    }
    if (sub === 'buy') {
      const listingId = interaction.options.getInteger('listing_id');
      try {
        const result = db.buyMarketListing(guildId, userId, listingId);
        try {
          const sellerId = result.listing?.seller_id;
          if (sellerId) {
            const sellerUser = await interaction.client.users.fetch(String(sellerId)).catch(() => null);
            if (sellerUser) {
              await sellerUser.send({ content: t(lang, 'economy.market.seller_dm', { item: String(result.itemName || '').slice(0, 80), price: Number(result.price || 0).toLocaleString(), buyer: interaction.user.tag }) }).catch(() => {});
            }
          }
        } catch (e) {}
        return interaction.reply({
          content: t(lang, 'economy.market.bought', {
            id: result.listing.id,
            item: String(result.itemName || '').slice(0, 80),
            price: Number(result.price || 0).toLocaleString(),
            balance: Number(result.buyerBalance || 0).toLocaleString()
          }),
          flags: 64
        });
      } catch (e) {
        return interaction.reply({ content: '❌ ' + marketErrorText(lang, e.message), flags: 64 });
      }
    }

    const id = interaction.options.getString('id');
    let result;
    if (sub === 'buy-background') {
      result = shop.purchaseBackground(userId, guildId, id);
      if (result.ok) {
        return interaction.reply({ content: __tr("✅ تم شراء الخلفية **{0}** وتجهيزها. رصيدك: **{1}** Orbit", { 0: (result.item.name), 1: (Number(result.newBalance || 0).toLocaleString()) }), flags: 64 });
      }
    } else if (sub === 'buy-badge') {
      result = shop.purchaseBadge(userId, guildId, id);
      if (result.ok) {
        return interaction.reply({ content: __tr("✅ تم شراء الوسام **{0}**. رصيدك: **{1}** Orbit\nلتجهيزه استخدم `{2}`", { 0: (result.item.name), 1: (Number(result.newBalance || 0).toLocaleString()), 2: ('/shop equip-badge') }), flags: 64 });
      }
    } else if (sub === 'equip-background') {
      result = shop.equipBackground(userId, guildId, id);
      if (result.ok) return interaction.reply({ content: __tr("✅ تم تجهيز الخلفية **{0}**.", { 0: (result.item.name) }), flags: 64 });
    } else if (sub === 'equip-badge') {
      result = shop.equipBadge(userId, id);
      if (result.ok) return interaction.reply({ content: __tr("✅ تم تجهيز الوسام **{0}** ({1}/3).", { 0: (result.item.name), 1: (result.equippedIds.length) }), flags: 64 });
    } else if (sub === 'unequip-background') {
      result = shop.unequipBackground(userId, guildId);
      if (result.ok) return interaction.reply({ content: __tr('✅ تمت إزالة الخلفية الحالية.'), flags: 64 });
    } else if (sub === 'unequip-badge') {
      result = shop.unequipBadge(userId, id);
      if (result.ok) return interaction.reply({ content: __tr("✅ تم إزالة تجهيز الوسام **{0}**.", { 0: (result.item.name) }), flags: 64 });
    }
    return interaction.reply({ content: `❌ ${result?.error || __tr('تعذر تنفيذ العملية.')}`, flags: 64 });
  },

  async executePrefix(message, args = []) {
    const sub = String(args[0] || 'view').toLowerCase();
    const id = args[1];
    const guildId = message.guild?.id;
    const userId = message.author.id;
    if (!guildId) return message.reply(__tr('هذا الأمر يعمل داخل السيرفر فقط.'));
    const lang = getGuildLang(guildId);
    if (sub === 'view' || sub === 'عرض') return message.reply({ embeds: [buildShopEmbed()] });
    if (sub === 'backgrounds') return message.reply({ embeds: [buildBackgroundsEmbed()] });
    if (sub === 'badges') return message.reply({ embeds: [buildBadgesEmbed()] });
    if (sub === 'market' || sub === 'سوق') return message.reply({ embeds: [buildMarketEmbed(guildId, lang)] });
    if (sub === 'sell' || sub === 'بيع') {
      const invId = parseInt(args[1], 10);
      const price = parseInt(args[2], 10);
      if (!invId || !price) return message.reply(t(lang, 'economy.market.prefix_usage'));
      try {
        const listing = db.createMarketListing(guildId, userId, invId, price);
        return message.reply(t(lang, 'economy.market.listed', { id: listing.id, item: String(listing.item_name || ('#' + listing.item_id)).slice(0, 80), price: Number(listing.price || 0).toLocaleString() }));
      } catch (e) {
        return message.reply('❌ ' + marketErrorText(lang, e.message));
      }
    }
    if (sub === 'cancel' || sub === 'الغاء' || sub === 'إلغاء') {
      const listingId = parseInt(args[1], 10);
      if (!listingId) return message.reply(t(lang, 'economy.market.prefix_usage'));
      try {
        const listing = db.cancelMarketListing(guildId, userId, listingId);
        return message.reply(t(lang, 'economy.market.cancelled', { id: listing.id, item: String(listing.item_name || ('#' + listing.item_id)).slice(0, 80) }));
      } catch (e) {
        return message.reply('❌ ' + marketErrorText(lang, e.message));
      }
    }
    if (sub === 'buy' || sub === 'شراء') {
      const listingId = parseInt(args[1], 10);
      if (!listingId) return message.reply(t(lang, 'economy.market.prefix_usage'));
      try {
        const result = db.buyMarketListing(guildId, userId, listingId);
        try {
          const sellerId = result.listing?.seller_id;
          if (sellerId) {
            const sellerUser = await message.client.users.fetch(String(sellerId)).catch(() => null);
            if (sellerUser) await sellerUser.send({ content: t(lang, 'economy.market.seller_dm', { item: String(result.itemName || '').slice(0, 80), price: Number(result.price || 0).toLocaleString(), buyer: message.author.tag }) }).catch(() => {});
          }
        } catch (e) {}
        return message.reply(t(lang, 'economy.market.bought', { id: result.listing.id, item: String(result.itemName || '').slice(0, 80), price: Number(result.price || 0).toLocaleString(), balance: Number(result.buyerBalance || 0).toLocaleString() }));
      } catch (e) {
        return message.reply('❌ ' + marketErrorText(lang, e.message));
      }
    }
    if (sub === 'achievements' || sub === 'إنجازات' || sub === 'انجازات') {
      const target = message.mentions.users.first() ||
        (args[1] ? await message.client.users.fetch(args[1]).catch(() => null) : null) ||
        message.author;
      return message.reply({ embeds: [buildAchievementsEmbed(target, guildId)] });
    }
    if (!id) return message.reply(__tr('حدد معرف العنصر. مثال: `#shop buy-badge snail`'));
    let result;
    if (sub === 'buy-background') result = shop.purchaseBackground(userId, guildId, id);
    else if (sub === 'buy-badge') result = shop.purchaseBadge(userId, guildId, id);
    else if (sub === 'equip-background') result = shop.equipBackground(userId, guildId, id);
    else if (sub === 'equip-badge') result = shop.equipBadge(userId, id);
    else if (sub === 'unequip-badge') result = shop.unequipBadge(userId, id);
    else if (sub === 'unequip-background') result = shop.unequipBackground(userId, guildId);
    else return message.reply(__tr('معرف فرعي غير معروف. استخدم `view`, `backgrounds`, `badges`, `buy-background`, `buy-badge`, `equip-background`, `equip-badge`, `unequip-background`, `unequip-badge`.'));
    if (result?.ok) return message.reply(__tr('✅ تم تنفيذ العملية بنجاح.'));
    return message.reply(`❌ ${result?.error || __tr('تعذر تنفيذ العملية.')}`);
  }
};
