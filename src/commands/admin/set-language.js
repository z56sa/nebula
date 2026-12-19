const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const db = require('../../database');
const { getGuildLang, invalidateGuildLang, t, normalizeLang, nativeName, LOCALES, SUPPORTED, ALIASES } = require('../../utils/lang');

// Discord allows at most 25 static choices per option, so the 37 languages are
// offered through autocomplete (type to filter by native name or code).
function filterLocaleChoices(query) {
  const q = String(query || '').trim().toLowerCase();
  const autoChoices = (!q || 'auto'.includes(q) || 'تلقائي'.includes(q) || 'تلقائى'.includes(q) || 'تلقائية'.includes(q) || 'server'.includes(q))
    ? [{ name: __tr('🌐 Auto — لغة السيرفر / Server language'), value: 'AUTO' }]
    : [];
  const matched = !q
    ? LOCALES
    : LOCALES.filter(l =>
        l.native.toLowerCase().includes(q) ||
        l.code.toLowerCase().includes(q) ||
        l.code.toLowerCase().split('-')[0] === q);
  return autoChoices.concat(matched.slice(0, 25 - autoChoices.length).map(l => ({
    name: (l.flag ? l.flag + ' ' : '') + l.native,
    value: l.code,
  })));
}

function isAutoInput(input) {
  const q = String(input || '').trim().toLowerCase();
  return q === 'auto' || q === 'تلقائي' || q === 'تلقائى' || q === 'تلقائية' || q === 'server';
}

function resolveLangInput(input) {
  if (!input) return null;
  const q = String(input).trim().toLowerCase();
  if (isAutoInput(q)) return 'AUTO';
  const byNative = LOCALES.find(l => l.native.toLowerCase() === q || l.code.toLowerCase() === q);
  if (byNative) return byNative.code;
  if (/^[a-z]{2,3}(-[a-zA-Z0-9]+)?$/i.test(q)) {
    const base = q.split('-')[0].toUpperCase();
    const bases = new Set(SUPPORTED.map(c => c.split('-')[0]).concat(Object.keys(ALIASES)));
    if (bases.has(base)) return normalizeLang(q);
  }
  return null;
}

function saveBotLanguage(guildId, code, manual = true) {
  const flag = manual ? 1 : 0;
  if (typeof db.setGuildSetting === 'function') {
    if (manual) db.setGuildSetting(guildId, 'bot_language', code);
    db.setGuildSetting(guildId, 'bot_language_manual', flag);
  } else if (typeof db.updateGuildSettings === 'function') {
    db.updateGuildSettings(guildId, manual ? { bot_language: code, bot_language_manual: flag } : { bot_language_manual: flag });
  } else {
    if (manual) db.updateGuildSetting(guildId, 'bot_language', code);
    db.updateGuildSetting(guildId, 'bot_language_manual', flag);
  }
  invalidateGuildLang(guildId);
}

module.exports = {
  name: 'set-language',
  description: __tr('تغيير لغة البوت في السيرفر (37 لغة)'),
  aliases: ['setlanguage', 'setlang', 'language', 'lang', 'اللغة', 'لغة'],
  category: 'admin',
  data: new SlashCommandBuilder()
    .setName('set-language')
    .setDescription('Change the bot language for this server (37 languages)')
    .addStringOption(opt =>
      opt.setName('language')
        .setDescription(__tr('اختر لغة البوت / Choose the bot language'))
        .setRequired(true)
        .setAutocomplete(true)
    )
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  async autocomplete(interaction) {
    const focused = interaction.options.getFocused();
    await interaction.respond(filterLocaleChoices(focused && focused.value)).catch(() => {});
  },

  async execute(interaction) {
    const lang = getGuildLang(interaction.guild.id);
    await interaction.deferReply({ flags: 64 });

    if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return interaction.editReply({ content: t(lang, 'admin.common.no_admin') });
    }

    const rawChosen = interaction.options.getString('language');
    const isAuto = isAutoInput(rawChosen) || String(rawChosen || '').trim().toUpperCase() === 'AUTO';

    try {
      if (isAuto) {
        saveBotLanguage(interaction.guild.id, null, false);
        const autoLang = getGuildLang(interaction.guild.id);
        await interaction.editReply({ content: t(autoLang, 'admin.setlang.success', { lang: nativeName(autoLang) }) });
        return;
      }
      const chosenLang = normalizeLang(rawChosen);
      saveBotLanguage(interaction.guild.id, chosenLang, true);
      await interaction.editReply({ content: t(chosenLang, 'admin.setlang.success', { lang: nativeName(chosenLang) }) });
    } catch (err) {
      console.error('خطأ في حفظ لغة البوت:', err);
      await interaction.editReply({ content: t(getGuildLang(interaction.guild.id), 'admin.setprefix.db_error') });
    }
  },

  async executePrefix(message, args) {
    const lang = getGuildLang(message.guild.id);
    if (!message.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return message.reply(t(lang, 'admin.common.no_admin'));
    }

    const chosenLang = resolveLangInput((args || []).join(' '));

    if (!chosenLang) {
      const header = lang === 'AR'
        ? E.error + E.error + ' يرجى اختيار لغة صحيحة بالرمز أو الاسم الأصلي (أو auto للوضع التلقائي):'
        : E.error + E.error + ' Please specify a valid language by code or native name (or auto for server language):';
      const list = LOCALES.map(l => `\`${l.code.toLowerCase()}\` ${l.native}`).join(' · ');
      return message.reply(header + '\n' + list);
    }

    try {
      if (chosenLang === 'AUTO') {
        saveBotLanguage(message.guild.id, null, false);
        const autoLang = getGuildLang(message.guild.id);
        return message.reply(t(autoLang, 'admin.setlang.success', { lang: nativeName(autoLang) }));
      }
      saveBotLanguage(message.guild.id, chosenLang, true);
      message.reply(t(chosenLang, 'admin.setlang.success', { lang: nativeName(chosenLang) }));
    } catch (err) {
      console.error('خطأ في حفظ لغة البوت:', err);
      message.reply(t(lang, 'admin.setprefix.prefix_save_error'));
    }
  }
};
