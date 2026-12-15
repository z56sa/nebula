const E = require('../../utils/emojis');
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const db = require('../../database');
const { getGuildLang, t, normalizeLang, nativeName, LOCALES, SUPPORTED, ALIASES } = require('../../utils/lang');

// Discord allows at most 25 static choices per option, so the 37 languages are
// offered through autocomplete (type to filter by native name or code).
function filterLocaleChoices(query) {
  const q = String(query || '').trim().toLowerCase();
  const matched = !q
    ? LOCALES
    : LOCALES.filter(l =>
        l.native.toLowerCase().includes(q) ||
        l.code.toLowerCase().includes(q) ||
        l.code.toLowerCase().split('-')[0] === q);
  return matched.slice(0, 25).map(l => ({
    name: (l.flag ? l.flag + ' ' : '') + l.native,
    value: l.code,
  }));
}

function resolveLangInput(input) {
  if (!input) return null;
  const q = String(input).trim().toLowerCase();
  const byNative = LOCALES.find(l => l.native.toLowerCase() === q || l.code.toLowerCase() === q);
  if (byNative) return byNative.code;
  if (/^[a-z]{2,3}(-[a-zA-Z0-9]+)?$/i.test(q)) {
    const base = q.split('-')[0].toUpperCase();
    const bases = new Set(SUPPORTED.map(c => c.split('-')[0]).concat(Object.keys(ALIASES)));
    if (bases.has(base)) return normalizeLang(q);
  }
  return null;
}

function saveBotLanguage(guildId, code) {
  if (typeof db.setGuildSetting === 'function') {
    db.setGuildSetting(guildId, 'bot_language', code);
  } else if (typeof db.updateGuildSettings === 'function') {
    db.updateGuildSettings(guildId, { bot_language: code });
  } else {
    db.updateGuildSetting(guildId, 'bot_language', code);
  }
}

module.exports = {
  name: 'set-language',
  description: 'تغيير لغة البوت في السيرفر (37 لغة)',
  aliases: ['setlanguage', 'setlang', 'language', 'lang', 'اللغة', 'لغة'],
  category: 'admin',
  data: new SlashCommandBuilder()
    .setName('set-language')
    .setDescription('Change the bot language for this server (37 languages)')
    .addStringOption(opt =>
      opt.setName('language')
        .setDescription('اختر لغة البوت / Choose the bot language')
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

    const chosenLang = normalizeLang(interaction.options.getString('language'));

    try {
      saveBotLanguage(interaction.guild.id, chosenLang);
      await interaction.editReply({ content: t(chosenLang, 'admin.setlang.success', { lang: nativeName(chosenLang) }) });
    } catch (err) {
      console.error('خطأ في حفظ لغة البوت:', err);
      await interaction.editReply({ content: t(lang, 'admin.setprefix.db_error') });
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
        ? E.error + E.error + ' يرجى اختيار لغة صحيحة بالرمز أو الاسم الأصلي:'
        : E.error + E.error + ' Please specify a valid language by code or native name:';
      const list = LOCALES.map(l => `\`${l.code.toLowerCase()}\` ${l.native}`).join(' · ');
      return message.reply(header + '\n' + list);
    }

    try {
      saveBotLanguage(message.guild.id, chosenLang);
      message.reply(t(chosenLang, 'admin.setlang.success', { lang: nativeName(chosenLang) }));
    } catch (err) {
      console.error('خطأ في حفظ لغة البوت:', err);
      message.reply(t(lang, 'admin.setprefix.prefix_save_error'));
    }
  }
};
