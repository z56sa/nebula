const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const { SlashCommandBuilder, EmbedBuilder, AttachmentBuilder } = require('discord.js');
const database = require('../../database');
const { getGuildLang, t } = require('../../utils/lang');
const { collectUserData, deleteUserData, cleanupDiscordObjects } = require('../../services/userData');

const SHOP_BACKGROUNDS = (() => { try { return require('../../data/shopBackgrounds'); } catch (e) { return []; } })();
const BADGES_CATALOG = (() => { try { return require('../../dashboard/public/badges/badges.json'); } catch (e) { return []; } })();
const CATALOG_NAMES = (() => { try { return require('../../data/catalog-names.json'); } catch (e) { return { badges: {}, backgrounds: {} }; } })();

function badgeNameFor(id, fallback, langCode) {
  try {
    const lang = String(langCode || 'AR').toLowerCase();
    if (lang === 'ar') return fallback;
    const t = CATALOG_NAMES.badges && CATALOG_NAMES.badges[id] && CATALOG_NAMES.badges[id][lang];
    return t || fallback;
  } catch (e) { return fallback; }
}

function bgNameFor(bg, langCode) {
  try {
    const lang = String(langCode || 'AR').toLowerCase();
    if (lang === 'ar') return bg.name;
    const t = CATALOG_NAMES.backgrounds && CATALOG_NAMES.backgrounds[bg.id] && CATALOG_NAMES.backgrounds[bg.id].name && CATALOG_NAMES.backgrounds[bg.id].name[lang];
    return t || bg.name;
  } catch (e) { return bg.name; }
}

function rawDb() { return database.db; }

function syncInvRow(row) {
  try {
    const ts = require('../../database/tursoSync');
    if (ts && ts.enabled && row) ts.queueTableRowSync('user_inventory', ['id'], row);
  } catch (e) {}
}

function buildCoinHistoryEmbed(guildId, userId, limit = 15) {
  const lang = getGuildLang(guildId);
  let rows = [];
  try { rows = database.getUserCoinTransactions ? database.getUserCoinTransactions(userId, guildId, limit) : []; } catch (e) { rows = []; }
  const embed = new EmbedBuilder()
    .setColor('#9831f9')
    .setTitle(t(lang, 'economy.history.title'))
    .setFooter({ text: t(lang, 'economy.history.footer', { count: rows.length }) })
    .setTimestamp();
  if (!rows.length) {
    embed.setDescription(t(lang, 'economy.history.empty'));
    return embed;
  }
  const lines = rows.map(r => {
    const amt = Number(r.amount || 0);
    const sign = amt > 0 ? '+' : '';
    const note = r.note ? ` — ${String(r.note).slice(0, 80)}` : '';
    return `• <t:${Number(r.created_at || 0)}:R> — \`${String(r.source || 'unknown')}\` — **${sign}${amt.toLocaleString()}** Orbit — ${t(lang, 'economy.history.balance', { balance: Number(r.balance_after || 0).toLocaleString() })}${note}`;
  }).join('\n');
  embed.setDescription(lines.slice(0, 4000));
  return embed;
}

function buildInventoryEmbed(guildId, userId) {
  const lang = getGuildLang(guildId);
  let rows = [];
  try {
    rows = rawDb().prepare(`
      SELECT ui.id, ui.item_id, ui.quantity, ui.is_active, ui.expires_at, ui.created_at, si.name AS item_name, si.name_en, si.item_type
      FROM user_inventory ui
      LEFT JOIN store_items si ON si.id = ui.item_id
      WHERE ui.user_id = ? AND ui.guild_id = ?
      ORDER BY ui.created_at DESC, ui.id DESC
      LIMIT 50
    `).all(String(userId), String(guildId));
  } catch (e) { rows = []; }

  const embed = new EmbedBuilder()
    .setColor('#9831f9')
    .setTitle(t(lang, 'economy.inventory.title'));

  if (!rows.length) {
    embed.setDescription(t(lang, 'economy.inventory.empty'));
    return embed;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const lines = rows.slice(0, 20).map(r => {
    const name = (lang === 'EN' && r.name_en) ? r.name_en : (r.item_name || ('#' + r.item_id));
    const active = Number(r.is_active || 0) === 1 && (!r.expires_at || Number(r.expires_at) > nowSec);
    let line = '• **' + name + '** (`#' + r.id + '`)';
    if (Number(r.quantity || 1) > 1) line += ' ×' + r.quantity;
    line += ' — ' + t(lang, active ? 'economy.inventory.active' : 'economy.inventory.inactive');
    if (r.expires_at) line += ' (' + new Date(Number(r.expires_at) * 1000).toISOString().slice(0, 10) + ')';
    return line;
  });
  embed.setDescription(lines.join('\n'));
  embed.setFooter({ text: t(lang, 'economy.inventory.footer') + ' (' + rows.length + ')' });
  return embed;
}

function buildBadgesEmbed(guildId, userId) {
  const lang = getGuildLang(guildId);
  const owned = BADGES_CATALOG.filter(b => { try { return database.hasBadge(userId, String(b.id)); } catch (e) { return false; } });
  let equipped = [];
  try { equipped = database.getEquippedBadgeIds(userId) || []; } catch (e) {}
  const embed = new EmbedBuilder().setColor('#9831f9').setTitle(t(lang, 'account.badges_title'));
  const eqText = equipped.length ? equipped.join(', ') : t(lang, 'ctx.user.none');
  embed.addFields({ name: t(lang, 'account.badges_equipped'), value: eqText.slice(0, 1000) });
  if (!owned.length) {
    embed.setDescription(t(lang, 'account.cosmetics_empty'));
    return embed;
  }
  const lines = owned.slice(0, 30).map(b => {
    const star = equipped.includes(String(b.id)) ? ' ' + E.star + E.star : '';
    return '• ' + badgeNameFor(String(b.id), String(b.name || b.id), lang) + ' (`' + b.id + '`)' + star;
  });
  embed.setDescription(t(lang, 'account.badges_owned') + ' (' + owned.length + ')\n' + lines.join('\n'));
  return embed;
}

function buildCosmeticsEmbed(guildId, userId, typeFilter) {
  const lang = getGuildLang(guildId);
  let rows = [];
  try {
    rows = rawDb().prepare('SELECT * FROM user_cosmetics WHERE user_id = ? ORDER BY item_type ASC, item_name ASC')
      .all(String(userId));
    if (typeFilter) rows = rows.filter(r => r.item_type === typeFilter);
  } catch (e) { rows = []; }
  const embed = new EmbedBuilder().setColor('#9831f9').setTitle(t(lang, 'account.cosmetics_title'));
  if (!rows.length) {
    embed.setDescription(t(lang, 'account.cosmetics_empty'));
    return embed;
  }
  const lines = rows.slice(0, 30).map(r => {
    const star = Number(r.is_equipped || 0) === 1 ? ' ' + E.star + E.star : '';
    return '• [' + r.item_type + '] ' + (r.item_name || r.item_id) + ' (`' + r.item_id + '`)' + star;
  });
  embed.setDescription(lines.join('\n'));
  return embed;
}

function doEquipBadgeOrBg(userId, itemId, langCode) {
  const item = String(itemId || '').trim();
  try {
    if (database.hasBadge(userId, item)) {
      const meta = BADGES_CATALOG.find(b => String(b.id) === item);
      const label = meta ? badgeNameFor(item, String(meta.name || item), langCode) : item;
      const eq = database.getEquippedBadgeIds(userId) || [];
      if (!eq.includes(item) && eq.length >= 3) return { ok: false, key: 'account.equip_max3', params: {} };
      database.setBadgeEquipped(userId, item, true);
      return { ok: true, key: 'account.equip_done', params: { item: label } };
    }
  } catch (e) {}
  try {
    const bg = SHOP_BACKGROUNDS.find(b => b.id === item);
    if (bg && database.getOwnedBackgroundIds(userId).has(item)) {
      if (typeof database.setWallpaper === 'function') database.setWallpaper(userId, bg.wallpaper);
      else rawDb().prepare('UPDATE users SET wallpaper = ? WHERE user_id = ?').run(bg.wallpaper, String(userId));
      return { ok: true, key: 'account.equip_done', params: { item: bgNameFor(bg, langCode) } };
    }
  } catch (e) {}
  return { ok: false, key: 'account.equip_unknown', params: {} };
}

function doUnequipBadgeOrBg(userId, itemId, langCode) {
  const item = String(itemId || '').trim();
  try {
    if (database.hasBadge(userId, item)) {
      const meta = BADGES_CATALOG.find(b => String(b.id) === item);
      database.setBadgeEquipped(userId, item, false);
      return { ok: true, key: 'account.unequip_done', params: { item: meta ? badgeNameFor(item, String(meta.name || item), langCode) : item } };
    }
  } catch (e) {}
  try {
    const bg = SHOP_BACKGROUNDS.find(b => b.id === item);
    if (bg && database.getOwnedBackgroundIds(userId).has(item)) {
      if (typeof database.setWallpaper === 'function') database.setWallpaper(userId, 'default');
      else rawDb().prepare('UPDATE users SET wallpaper = ? WHERE user_id = ?').run('default', String(userId));
      return { ok: true, key: 'account.unequip_done', params: { item: bgNameFor(bg, langCode) } };
    }
  } catch (e) {}
  return { ok: false, key: 'account.equip_unknown', params: {} };
}

function buildExportAttachment(userId) {
  const data = collectUserData(rawDb(), userId, { maxRowsPerTable: 10000 });
  const json = JSON.stringify(data, null, 2);
  return new AttachmentBuilder(Buffer.from(json, 'utf8'), { name: 'nebula-my-data.json' });
}

async function runDelete(client, userId) {
  try {
    if (client) await cleanupDiscordObjects(client, rawDb(), userId);
  } catch (e) { console.warn('[account delete] discord cleanup:', e && e.message); }
  let tursoSync = null;
  try { tursoSync = require('../../database/tursoSync'); } catch (e) {}
  return deleteUserData(rawDb(), userId, tursoSync);
}

function parseTargetId(raw) {
  const m = String(raw || '').match(/(\d{17,20})/);
  return m ? m[1] : null;
}

module.exports = {
  name: 'account',
  description: __tr('مخزونك وبياناتك: العرض والتصدير والحذف'),
  aliases: ['inventory', 'privacy', 'mydata', 'مخزون', 'بياناتي', 'حسابي'],
  category: 'economy',
  data: new SlashCommandBuilder()
    .setName('account')
    .setDescription('Your inventory and account data')
    .addSubcommand(sub =>
      sub.setName('inventory')
        .setDescription('Show your shop inventory in this server'))
    .addSubcommand(sub =>
      sub.setName('history')
        .setDescription('Show your recent Orbit coin transactions')
        .addIntegerOption(opt =>
          opt.setName('limit').setDescription('Number of entries to show (default 15)').setMinValue(1).setMaxValue(50).setRequired(false)))
    .addSubcommand(sub =>
      sub.setName('export')
        .setDescription('Download all data Nebula stores about you (JSON)'))
    .addSubcommand(sub =>
      sub.setName('delete')
        .setDescription('Permanently delete all your Nebula data')
        .addBooleanOption(opt =>
          opt.setName('confirm')
            .setDescription('Confirm permanent deletion (cannot be undone)')
            .setRequired(false)))
    .addSubcommand(sub =>
      sub.setName('transfer')
        .setDescription('Transfer one of your shop items to another member')
        .addStringOption(opt =>
          opt.setName('item_id').setDescription('Inventory item (choose from your items)').setAutocomplete(true).setRequired(true))
        .addUserOption(opt =>
          opt.setName('user').setDescription('Member to receive the item').setRequired(true)))
    .addSubcommand(sub =>
      sub.setName('activate')
        .setDescription('Activate or deactivate one of your shop items')
        .addStringOption(opt =>
          opt.setName('item_id').setDescription('Inventory item (choose from your items)').setAutocomplete(true).setRequired(true))
        .addBooleanOption(opt =>
          opt.setName('active').setDescription('True to activate, false to deactivate').setRequired(false)))
    .addSubcommand(sub =>
      sub.setName('equip')
        .setDescription('Equip a badge or background you own')
        .addStringOption(opt =>
          opt.setName('item').setDescription('Badge id or background id').setAutocomplete(true).setRequired(true)))
    .addSubcommand(sub =>
      sub.setName('unequip')
        .setDescription('Unequip a badge or background')
        .addStringOption(opt =>
          opt.setName('item').setDescription('Badge id or background id').setAutocomplete(true).setRequired(true)))
    .addSubcommand(sub =>
      sub.setName('badges')
        .setDescription('List your owned and equipped shop badges'))
    .addSubcommand(sub =>
      sub.setName('cosmetics')
        .setDescription('List or equip your cosmetics')
        .addStringOption(opt =>
          opt.setName('type').setDescription('Cosmetic type filter')
            .addChoices(
              { name: 'avatar_frame', value: 'avatar_frame' },
              { name: 'badge', value: 'badge' },
              { name: 'profile_title', value: 'profile_title' }
            ).setRequired(false))
        .addStringOption(opt =>
          opt.setName('item').setDescription('Cosmetic item id to equip').setAutocomplete(true).setRequired(false))),

  async autocomplete(interaction) {
    try {
      const focused = interaction.options.getFocused(true);
      if (!focused) return interaction.respond([]);
      if (focused.name === 'item_id') {
        const q = String(focused.value || '').toLowerCase();
        let rows = [];
        try {
          rows = rawDb().prepare(`
            SELECT ui.id, si.name AS item_name
            FROM user_inventory ui LEFT JOIN store_items si ON si.id = ui.item_id
            WHERE ui.user_id = ? AND ui.guild_id = ?
            ORDER BY ui.created_at DESC, ui.id DESC LIMIT 25
          `).all(String(interaction.user.id), String(interaction.guildId));
        } catch (e) {}
        const invChoices = rows.map(r => ({
          name: ((r.item_name || ('#' + r.item_id)) + ' (#' + r.id + ')').slice(0, 100),
          value: String(r.id),
        })).filter(c => c.value.includes(q) || c.name.toLowerCase().includes(q)).slice(0, 25);
        return interaction.respond(invChoices);
      }
      if (focused.name !== 'item') return interaction.respond([]);
      const q = String(focused.value || '').toLowerCase();
      let typeFilter = null;
      try { typeFilter = interaction.options.getString('type'); } catch (e) {}
      const choices = [];
      let guildLangCode = 'AR';
      try { guildLangCode = getGuildLang(interaction.guildId); } catch (e) {}
      try {
        for (const b of BADGES_CATALOG) {
          if (database.hasBadge(interaction.user.id, String(b.id))) {
            choices.push({ name: badgeNameFor(String(b.id), String(b.name || b.id), guildLangCode).slice(0, 100), value: String(b.id) });
            if (choices.length >= 25) break;
          }
        }
      } catch (e) {}
      try {
        if (choices.length < 25) {
          const ownedBg = database.getOwnedBackgroundIds(interaction.user.id);
          for (const bg of SHOP_BACKGROUNDS) {
            if (ownedBg.has(bg.id)) {
              choices.push({ name: String(bgNameFor(bg, guildLangCode)).slice(0, 100), value: bg.id });
              if (choices.length >= 25) break;
            }
          }
        }
      } catch (e) {}
      try {
        const rows = rawDb().prepare('SELECT * FROM user_cosmetics WHERE user_id = ?').all(String(interaction.user.id));
        for (const r of rows) {
          if (typeFilter && r.item_type !== typeFilter) continue;
          choices.push({ name: (r.item_type + ': ' + (r.item_name || r.item_id)).slice(0, 100), value: String(r.item_id) });
          if (choices.length >= 25) break;
        }
      } catch (e) {}
      const filtered = choices.filter(c => c.value.toLowerCase().includes(q) || c.name.toLowerCase().includes(q)).slice(0, 25);
      await interaction.respond(filtered);
    } catch (e) {
      try { await interaction.respond([]); } catch (_) {}
    }
  },

  async execute(interaction) {
    const lang = getGuildLang(interaction.guild.id);
    const sub = interaction.options.getSubcommand();
    if (sub === 'export') {
      const attachment = buildExportAttachment(interaction.user.id);
      const embed = new EmbedBuilder()
        .setColor('#9831f9')
        .setTitle(t(lang, 'account.export_title'))
        .setDescription(t(lang, 'account.export_desc'));
      return interaction.reply({ embeds: [embed], files: [attachment], flags: 64 });
    }
    if (sub === 'delete') {
      const confirm = interaction.options.getBoolean('confirm') || false;
      if (!confirm) {
        const embed = new EmbedBuilder()
          .setColor('#f29a17')
          .setTitle(t(lang, 'account.title'))
          .setDescription(t(lang, 'account.delete_warning') + '\n' + t(lang, 'account.delete_hint'));
        return interaction.reply({ embeds: [embed], flags: 64 });
      }
      await interaction.deferReply({ flags: 64 });
      const result = await runDelete(interaction.client, interaction.user.id);
      return interaction.editReply(result.ok
        ? t(lang, 'account.delete_done')
        : t(lang, 'account.delete_failed'));
    }
    if (sub === 'history') {
      const limit = interaction.options.getInteger('limit') || 15;
      return interaction.reply({ embeds: [buildCoinHistoryEmbed(interaction.guild.id, interaction.user.id, limit)], flags: 64 });
    }
    if (sub === 'transfer') {
      const itemId = Number(interaction.options.getString('item_id') || 0);
      const target = interaction.options.getUser('user');
      if (!target || String(target.id) === String(interaction.user.id)) {
        return interaction.reply({ content: t(lang, 'account.transfer_not_owned'), flags: 64 });
      }
      let row = null;
      try { row = rawDb().prepare('SELECT * FROM user_inventory WHERE id = ? AND user_id = ? AND guild_id = ?').get(itemId, String(interaction.user.id), String(interaction.guild.id)); } catch (e) {}
      if (!row) return interaction.reply({ content: t(lang, 'account.transfer_not_owned'), flags: 64 });
      if (Number(row.is_listed || 0) === 1) return interaction.reply({ content: t(lang, 'account.item_listed'), flags: 64 });
      try {
        rawDb().prepare('UPDATE user_inventory SET user_id = ? WHERE id = ?').run(String(target.id), itemId);
        const updated = rawDb().prepare('SELECT * FROM user_inventory WHERE id = ?').get(itemId);
        syncInvRow(updated);
      } catch (e) {}
      return interaction.reply({ content: t(lang, 'account.transfer_done', { user: target.toString() }), flags: 64 });
    }
    if (sub === 'activate') {
      const itemId = Number(interaction.options.getString('item_id') || 0);
      const activeOpt = interaction.options.getBoolean('active');
      const active = activeOpt === null || activeOpt === undefined ? true : activeOpt;
      let row = null;
      try { row = rawDb().prepare('SELECT * FROM user_inventory WHERE id = ? AND user_id = ? AND guild_id = ?').get(itemId, String(interaction.user.id), String(interaction.guild.id)); } catch (e) {}
      if (!row) return interaction.reply({ content: t(lang, 'account.item_not_found'), flags: 64 });
      try {
        rawDb().prepare('UPDATE user_inventory SET is_active = ? WHERE id = ?').run(active ? 1 : 0, itemId);
        syncInvRow(rawDb().prepare('SELECT * FROM user_inventory WHERE id = ?').get(itemId));
      } catch (e) {}
      return interaction.reply({ content: t(lang, active ? 'account.activate_done' : 'account.deactivate_done'), flags: 64 });
    }
    if (sub === 'equip' || sub === 'unequip') {
      const item = String(interaction.options.getString('item') || '');
      const res = sub === 'equip'
        ? doEquipBadgeOrBg(interaction.user.id, item, lang)
        : doUnequipBadgeOrBg(interaction.user.id, item, lang);
      return interaction.reply({ content: t(lang, res.key, res.params || {}), flags: 64 });
    }
    if (sub === 'badges') {
      return interaction.reply({ embeds: [buildBadgesEmbed(interaction.guild.id, interaction.user.id)], flags: 64 });
    }
    if (sub === 'cosmetics') {
      const type = interaction.options.getString('type');
      const item = interaction.options.getString('item');
      if (item) {
        let row = null;
        try {
          row = type
            ? rawDb().prepare('SELECT * FROM user_cosmetics WHERE user_id = ? AND item_type = ? AND item_id = ?').get(String(interaction.user.id), type, String(item))
            : rawDb().prepare('SELECT * FROM user_cosmetics WHERE user_id = ? AND item_id = ?').get(String(interaction.user.id), String(item));
        } catch (e) {}
        if (!row) return interaction.reply({ content: t(lang, 'account.cosmetic_not_owned'), flags: 64 });
        try { database.equipCosmetic(interaction.user.id, row.item_type, row.item_id, row.item_name); } catch (e) {}
        return interaction.reply({ content: t(lang, 'account.cosmetic_equipped_msg', { item: String(row.item_name || row.item_id) }), flags: 64 });
      }
      return interaction.reply({ embeds: [buildCosmeticsEmbed(interaction.guild.id, interaction.user.id, type)], flags: 64 });
    }
    return interaction.reply({ embeds: [buildInventoryEmbed(interaction.guild.id, interaction.user.id)] });
  },

  async executePrefix(message, args) {
    const lang = getGuildLang(message.guild.id);
    const action = String(args[0] || 'inventory').toLowerCase();
    if (action === 'export') {
      const attachment = buildExportAttachment(message.author.id);
      const embed = new EmbedBuilder()
        .setColor('#9831f9')
        .setTitle(t(lang, 'account.export_title'))
        .setDescription(t(lang, 'account.export_desc'));
      return message.reply({ embeds: [embed], files: [attachment] });
    }
    if (action === 'delete') {
      const confirmed = args.some(a => String(a).toLowerCase() === 'confirm');
      if (!confirmed) {
        return message.reply(t(lang, 'account.delete_warning') + '\n' + t(lang, 'account.delete_hint') + '\n`#account delete confirm`');
      }
      const result = await runDelete(message.client, message.author.id);
      return message.reply(result.ok ? t(lang, 'account.delete_done') : t(lang, 'account.delete_failed'));
    }
    if (action === 'history' || action === 'سجل') {
      const limit = Math.max(1, Math.min(50, parseInt(args[1], 10) || 15));
      return message.reply({ embeds: [buildCoinHistoryEmbed(message.guild.id, message.author.id, limit)] });
    }
    if (action === 'transfer') {
      const itemId = Number(args[1] || 0);
      const targetId = parseTargetId(args[2] || '');
      if (!itemId || !targetId || targetId === String(message.author.id)) {
        return message.reply(t(lang, 'account.transfer_not_owned'));
      }
      let row = null;
      try { row = rawDb().prepare('SELECT * FROM user_inventory WHERE id = ? AND user_id = ? AND guild_id = ?').get(itemId, String(message.author.id), String(message.guild.id)); } catch (e) {}
      if (!row) return message.reply(t(lang, 'account.transfer_not_owned'));
      if (Number(row.is_listed || 0) === 1) return message.reply(t(lang, 'account.item_listed'));
      try {
        rawDb().prepare('UPDATE user_inventory SET user_id = ? WHERE id = ?').run(targetId, itemId);
        syncInvRow(rawDb().prepare('SELECT * FROM user_inventory WHERE id = ?').get(itemId));
      } catch (e) {}
      return message.reply(t(lang, 'account.transfer_done', { user: '<@' + targetId + '>' }));
    }
    if (action === 'activate' || action === 'use') {
      const itemId = Number(args[1] || 0);
      const off = ['off', 'deactivate', 'false', '0'].includes(String(args[2] || '').toLowerCase());
      let row = null;
      try { row = rawDb().prepare('SELECT * FROM user_inventory WHERE id = ? AND user_id = ? AND guild_id = ?').get(itemId, String(message.author.id), String(message.guild.id)); } catch (e) {}
      if (!row) return message.reply(t(lang, 'account.item_not_found'));
      try {
        rawDb().prepare('UPDATE user_inventory SET is_active = ? WHERE id = ?').run(off ? 0 : 1, itemId);
        syncInvRow(rawDb().prepare('SELECT * FROM user_inventory WHERE id = ?').get(itemId));
      } catch (e) {}
      return message.reply(t(lang, off ? 'account.deactivate_done' : 'account.activate_done'));
    }
    if (action === 'equip' || action === 'unequip') {
      const res = action === 'equip'
        ? doEquipBadgeOrBg(message.author.id, args[1] || '', lang)
        : doUnequipBadgeOrBg(message.author.id, args[1] || '', lang);
      return message.reply(t(lang, res.key, res.params || {}));
    }
    if (action === 'badges') {
      return message.reply({ embeds: [buildBadgesEmbed(message.guild.id, message.author.id)] });
    }
    if (action === 'cosmetics') {
      const type = args[1] || null;
      const item = args[2] || null;
      if (item) {
        let row = null;
        try {
          row = type
            ? rawDb().prepare('SELECT * FROM user_cosmetics WHERE user_id = ? AND item_type = ? AND item_id = ?').get(String(message.author.id), type, String(item))
            : rawDb().prepare('SELECT * FROM user_cosmetics WHERE user_id = ? AND item_id = ?').get(String(message.author.id), String(item));
        } catch (e) {}
        if (!row) return message.reply(t(lang, 'account.cosmetic_not_owned'));
        try { database.equipCosmetic(message.author.id, row.item_type, row.item_id, row.item_name); } catch (e) {}
        return message.reply(t(lang, 'account.cosmetic_equipped_msg', { item: String(row.item_name || row.item_id) }));
      }
      return message.reply({ embeds: [buildCosmeticsEmbed(message.guild.id, message.author.id, type)] });
    }
    return message.reply({ embeds: [buildInventoryEmbed(message.guild.id, message.author.id)] });
  },
};
