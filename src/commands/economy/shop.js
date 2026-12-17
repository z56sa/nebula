const { SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const shop = require('../../utils/shopService');
const { evaluateAchievements, getAchievementsFor } = require('../../utils/achievements');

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
    : 'لم تحقق أي إنجاز بعد — ابدأ بالتفاعل والألعاب والدعوات!';
  const lockedLines = locked.length
    ? locked.slice(0, 15).map(a => `🔒 ${a.name} — ${a.description} (+${a.reward} Orbit)`).join('\n')
    : 'أنجزت جميع الإنجازات المتاحة! 🎉';
  return new EmbedBuilder()
    .setColor('#f59e0b')
    .setAuthor({ name: `إنجازات ${target.username}`, iconURL: target.displayAvatarURL({ dynamic: true }) })
    .setTitle(`🏆 الإنجازات الدائمة (${unlocked.length}/${list.length})`)
    .addFields(
      { name: '✅ المحققة', value: unlockedLines.slice(0, 1024), inline: false },
      { name: '🔒 المتبقية', value: lockedLines.slice(0, 1024), inline: false }
    )
    .setFooter({ text: 'الإنجازات دائمة وتحتفظ بها حتى بعد إعادة تشغيل البوت' })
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
    .setTitle('🛒 متجر Nebula — الخلفيات والأوسمة')
    .setDescription('اشترِ الخلفيات والأوسمة باستخدام عملة Orbit، ثم جهّزها من `/inventory` أو أوامر الشراء.')
    .addFields(
      { name: `🖼️ الخلفيات (${bgs.length})`, value: bgLines || 'لا توجد خلفيات.', inline: false },
      { name: `🎖️ الأوسمة (${badges.length})`, value: badgeLines || 'لا توجد أوسمة.', inline: false }
    )
    .setFooter({ text: 'استخدم /shop buy-background أو /shop buy-badge مع معرف العنصر' });
}

function buildBadgesEmbed() {
  const badges = shop.getBadgeCatalog();
  const lines = badges.map(b => `• \`${b.id}\` — ${b.name} — **${Number(b.price || 0).toLocaleString()}** Orbit (${b.category})`).join('\n');
  return new EmbedBuilder()
    .setColor('#8b5cf6')
    .setTitle('🎖️ أوسمة المتجر')
    .setDescription(lines.slice(0, 4000) || 'لا توجد أوسمة.')
    .setFooter({ text: `${badges.length} وسام متاح` });
}

function buildBackgroundsEmbed() {
  const bgs = shop.getBackgroundCatalog();
  const lines = bgs.map(b => `• \`${b.id}\` — ${b.name} — **${Number(b.price || 0).toLocaleString()}** Orbit`).join('\n');
  return new EmbedBuilder()
    .setColor('#8b5cf6')
    .setTitle('🖼️ خلفيات المتجر')
    .setDescription(lines.slice(0, 4000) || 'لا توجد خلفيات.')
    .setFooter({ text: `${bgs.length} خلفية متاحة` });
}

module.exports = {
  name: 'shop',
  description: 'متجر Nebula: خلفيات وأوسمة بعملة Orbit',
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
    ),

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

    const id = interaction.options.getString('id');
    let result;
    if (sub === 'buy-background') {
      result = shop.purchaseBackground(userId, guildId, id);
      if (result.ok) {
        return interaction.reply({ content: `✅ تم شراء الخلفية **${result.item.name}** وتجهيزها. رصيدك: **${Number(result.newBalance || 0).toLocaleString()}** Orbit`, flags: 64 });
      }
    } else if (sub === 'buy-badge') {
      result = shop.purchaseBadge(userId, guildId, id);
      if (result.ok) {
        return interaction.reply({ content: `✅ تم شراء الوسام **${result.item.name}**. رصيدك: **${Number(result.newBalance || 0).toLocaleString()}** Orbit\nلتجهيزه استخدم \`/shop equip-badge\``, flags: 64 });
      }
    } else if (sub === 'equip-background') {
      result = shop.equipBackground(userId, guildId, id);
      if (result.ok) return interaction.reply({ content: `✅ تم تجهيز الخلفية **${result.item.name}**.`, flags: 64 });
    } else if (sub === 'equip-badge') {
      result = shop.equipBadge(userId, id);
      if (result.ok) return interaction.reply({ content: `✅ تم تجهيز الوسام **${result.item.name}** (${result.equippedIds.length}/3).`, flags: 64 });
    } else if (sub === 'unequip-background') {
      result = shop.unequipBackground(userId, guildId);
      if (result.ok) return interaction.reply({ content: '✅ تمت إزالة الخلفية الحالية.', flags: 64 });
    } else if (sub === 'unequip-badge') {
      result = shop.unequipBadge(userId, id);
      if (result.ok) return interaction.reply({ content: `✅ تم إزالة تجهيز الوسام **${result.item.name}**.`, flags: 64 });
    }
    return interaction.reply({ content: `❌ ${result?.error || 'تعذر تنفيذ العملية.'}`, flags: 64 });
  },

  async executePrefix(message, args = []) {
    const sub = String(args[0] || 'view').toLowerCase();
    const id = args[1];
    const guildId = message.guild?.id;
    const userId = message.author.id;
    if (!guildId) return message.reply('هذا الأمر يعمل داخل السيرفر فقط.');
    if (sub === 'view' || sub === 'عرض') return message.reply({ embeds: [buildShopEmbed()] });
    if (sub === 'backgrounds') return message.reply({ embeds: [buildBackgroundsEmbed()] });
    if (sub === 'badges') return message.reply({ embeds: [buildBadgesEmbed()] });
    if (sub === 'achievements' || sub === 'إنجازات' || sub === 'انجازات') {
      const target = message.mentions.users.first() ||
        (args[1] ? await message.client.users.fetch(args[1]).catch(() => null) : null) ||
        message.author;
      return message.reply({ embeds: [buildAchievementsEmbed(target, guildId)] });
    }
    if (!id) return message.reply('حدد معرف العنصر. مثال: `#shop buy-badge snail`');
    let result;
    if (sub === 'buy-background') result = shop.purchaseBackground(userId, guildId, id);
    else if (sub === 'buy-badge') result = shop.purchaseBadge(userId, guildId, id);
    else if (sub === 'equip-background') result = shop.equipBackground(userId, guildId, id);
    else if (sub === 'equip-badge') result = shop.equipBadge(userId, id);
    else if (sub === 'unequip-badge') result = shop.unequipBadge(userId, id);
    else if (sub === 'unequip-background') result = shop.unequipBackground(userId, guildId);
    else return message.reply('معرف فرعي غير معروف. استخدم `view`, `backgrounds`, `badges`, `buy-background`, `buy-badge`, `equip-background`, `equip-badge`, `unequip-background`, `unequip-badge`.');
    if (result?.ok) return message.reply('✅ تم تنفيذ العملية بنجاح.');
    return message.reply(`❌ ${result?.error || 'تعذر تنفيذ العملية.'}`);
  }
};
