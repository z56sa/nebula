const E = require('../../utils/emojis');
const {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType
} = require('discord.js');
const db = require('../../database');
const config = require('../../config.json');

// بنك الأسئلة الغني للألعاب
const CAPITALS_DATA = [
  { country: 'السعودية 🇸🇦', capital: 'الرياض' },
  { country: 'مصر 🇪🇬', capital: 'القاهرة' },
  { country: 'الإمارات 🇦🇪', capital: 'أبوظبي' },
  { country: 'قطر 🇶🇦', capital: 'الدوحة' },
  { country: 'الكويت 🇰🇼', capital: 'الكويت' },
  { country: 'البحرين 🇧🇭', capital: 'المنامة' },
  { country: 'العراق 🇮🇶', capital: 'بغداد' },
  { country: 'المغرب 🇲🇦', capital: 'الرباط' },
  { country: 'الجزائر 🇩🇿', capital: 'الجزائر' },
  { country: 'تونس 🇹🇳', capital: 'تونس' },
  { country: 'الأردن 🇯🇴', capital: 'عمان' },
  { country: 'عُمان 🇴🇲', capital: 'مسقط' },
  { country: 'فلسطين 🇵🇸', capital: 'القدس' },
  { country: 'لبنان 🇱🇧', capital: 'بيروت' },
  { country: 'سوريا 🇸🇾', capital: 'دمشق' },
  { country: 'اليمن 🇾🇪', capital: 'صنعاء' },
  { country: 'السودان 🇸🇩', capital: 'الخرطوم' },
  { country: 'ليبيا 🇱🇾', capital: 'طرابلس' },
  { country: 'اليابان 🇯🇵', capital: 'طوكيو' },
  { country: 'فرنسا 🇫🇷', capital: 'باريس' },
  { country: 'ألمانيا 🇩🇪', capital: 'برلين' },
  { country: 'بريطانيا 🇬🇧', capital: 'لندن' },
  { country: 'إسبانيا 🇪🇸', capital: 'مدريد' },
  { country: 'إيطاليا 🇮🇹', capital: 'روما' },
  { country: 'روسيا 🇷🇺', capital: 'موسكو' },
  { country: 'الصين 🇨🇳', capital: 'بكين' },
  { country: 'تركيا 🇹🇷', capital: 'أنقرة' },
  { country: 'البرازيل 🇧🇷', capital: 'برازيليا' },
  { country: 'كندا 🇨🇦', capital: 'أوتاوا' },
  { country: 'كوريا الجنوبية 🇰🇷', capital: 'سول' },
  { country: 'أمريكا 🇺🇸', capital: 'واشنطن' },
  { country: 'الهند 🇮🇳', capital: 'نيودلهي' },
  { country: 'أستراليا 🇦🇺', capital: 'كانبرا' },
  { country: 'الأرجنتين 🇦🇷', capital: 'بوينس آيرس' },
  { country: 'المكسيك 🇲🇽', capital: 'مكسيكو سيتي' },
  { country: 'البرتغال 🇵🇹', capital: 'لشبونة' },
  { country: 'هولندا 🇳🇱', capital: 'أمستردام' },
  { country: 'بلجيكا 🇧🇪', capital: 'بروكسل' },
  { country: 'سويسرا 🇨🇭', capital: 'برن' },
  { country: 'السويد 🇸🇪', capital: 'ستوكهولم' },
  { country: 'النرويج 🇳🇴', capital: 'أوسلو' },
  { country: 'الدنمارك 🇩🇰', capital: 'كوبنهاغن' },
  { country: 'اليونان 🇬🇷', capital: 'أثينا' },
  { country: 'بولندا 🇵🇱', capital: 'وارسو' },
  { country: 'النمسا 🇦🇹', capital: 'فيينا' },
  { country: 'إندونيسيا 🇮🇩', capital: 'جاكرتا' },
  { country: 'ماليزيا 🇲🇾', capital: 'كوالالمبور' },
  { country: 'تايلاند 🇹🇭', capital: 'بانكوك' },
  { country: 'باكستان 🇵🇰', capital: 'إسلام آباد' },
  { country: 'جنوب أفريقيا 🇿🇦', capital: 'بريتوريا' },
  { country: 'نيجيريا 🇳🇬', capital: 'أبوجا' },
  { country: 'كينيا 🇰🇪', capital: 'نيروبي' },
  { country: 'إثيوبيا 🇪🇹', capital: 'أديس أبابا' },
  { country: 'أوكرانيا 🇺🇦', capital: 'كييف' },
  { country: 'رومانيا 🇷🇴', capital: 'بوخارست' },
  { country: 'التشيك 🇨🇿', capital: 'براغ' },
  { country: 'المجر 🇭🇺', capital: 'بودابست' },
  { country: 'أيرلندا 🇮🇪', capital: 'دبلن' },
  { country: 'فنلندا 🇫🇮', capital: 'هلسنكي' },
  { country: 'كولومبيا 🇨🇴', capital: 'بوغوتا' },
  { country: 'تشيلي 🇨🇱', capital: 'سانتياغو' },
  { country: 'بيرو 🇵🇪', capital: 'ليما' },
  { country: 'نيوزيلندا 🇳🇿', capital: 'ويلينغتون' },
  { country: 'سنغافورة 🇸🇬', capital: 'سنغافورة' },
  { country: 'الفلبين 🇵🇭', capital: 'مانيلا' },
  { country: 'فيتنام 🇻🇳', capital: 'هانوي' },
  { country: 'بنغلاديش 🇧🇩', capital: 'دكا' },
  { country: 'الصومال 🇸🇴', capital: 'مقديشو' },
  { country: 'موريتانيا 🇲🇷', capital: 'نواكشوط' },
  { country: 'جيبوتي 🇩🇯', capital: 'جيبوتي' }
];

const WORDS_DATA = [
  'كمبيوتر', 'ديسكورد', 'سفينة', 'طائرة', 'مستشفى', 'مدرسة', 'صاروخ', 'فضاء',
  'برمجة', 'إنترنت', 'مملكة', 'عاصفة', 'شمسية', 'محيط', 'جزيرة', 'تلفزيون',
  'قهوة', 'سيارة', 'شاحنة', 'طبيعة', 'حديقة', 'كتاب', 'مكتبة', 'سماء',
  'تكنولوجيا', 'خوارزمية', 'مستقبل', 'صحراء', 'شلال', 'بركان', 'مجرة', 'كوكب',
  'قمر', 'نجمة', 'سحابة', 'مطر', 'ثلج', 'غابة', 'جبل', 'نهر',
  'بحيرة', 'ميناء', 'مطار', 'قطار', 'دراجة', 'ساعة', 'هاتف', 'شاشة',
  'لوحة', 'مفتاح', 'بطارية', 'كاميرا', 'ميكروفون', 'سماعة', 'طابعة', 'شبكة',
  'ساعة', 'نظارة', 'حقيبة', 'مظلة', 'وسادة', 'نافذة', 'حديقة', 'مسبح',
  'ملعب', 'كرة', 'مضرب', 'دراجة', 'سفينة', 'غواصة', 'منارة', 'قلعة',
  'جسر', 'نفق', 'شارع', 'رصيف', 'إشارة', 'مصعد', 'سلم', 'مصباح'
];

const FAST_TYPING_DATA = [
  'سبحان الله وبحمده سبحان الله العظيم',
  'لا إله إلا الله وحده لا شريك له',
  'العلم نور والجهل ظلام',
  'الوقت كالسيف إن لم تقطعه قطعك',
  'خير الكلام ما قل ودل',
  'من جد وجد ومن زرع حصد',
  'الصبر مفتاح الفرج',
  'قطرة ماء تثقب الحجر ليس بالعنف بل بالتكرار',
  'اطلبوا العلم من المهد إلى اللحد',
  'التعاون أساس النجاح في كل عمل جماعي',
  'لا تؤجل عمل اليوم إلى الغد',
  'القراءة غذاء العقل والروح',
  'الابتسامة في وجه أخيك صدقة',
  'من سار على الدرب وصل',
  'العقل السليم في الجسم السليم',
  'الأمل هو الشمعة التي تضيء طريقنا في الظلام',
  'النجاح لا يأتي صدفة بل بالعمل المستمر',
  'احفظ لسانك تسلم من الندم',
  'الكلمة الطيبة صدقة وتفتح القلوب',
  'التواضع يرفع صاحبه والغرور يهوي به',
  'الصدق منجاة والكذب مهلكة',
  'كل بداية صعبة لكن الاستمرار يصنع الفرق',
  'الصديق وقت الضيق',
  'خير الناس أنفعهم للناس',
  'العقل زينة والجهل شين',
  'من طلب العلا سهر الليالي',
  'درهم وقاية خير من قنطار علاج',
  'رب أخ لك لم تلده أمك',
  'الاتحاد قوة والتفرق ضعف',
  'ما خاب من استشار ولا ندم من استخار',
  'النظافة من الإيمان',
  'الحكمة ضالة المؤمن أنى وجدها فهو أحق بها',
  'لا يأس مع الحياة ولا حياة مع اليأس',
  'تفاءلوا بالخير تجدوه'
];

// تتبع الألعاب النشطة لمنع تداخل الجولات في نفس القناة
const activeGames = new Set();

// تنظيف النصوص لمقارنة إجابات اللاعبين بدقة ومرونة (همزات، تاء مربوطة، مسافات)
function normalizeArabicText(text) {
  if (!text) return '';
  return String(text)
    .trim()
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[\u064B-\u0652]/g, '') // إزالة التشكيل
    .replace(/\s+/g, ' ');
}

// 🧩 دوال مشتركة لأوامر الألعاب الجديدة (game-capitals / game-words / game-fast)
function getGamesSettings(guildId) {
  return db.getGuildSettings ? (db.getGuildSettings(guildId) || {}) : {};
}

// يرجع نص رسالة الحجب أو null إذا كله تمام
function preflightGamesError(channelId, guildId, settings = {}, opts = {}) {
  if (!opts.skipActive && activeGames.has(channelId)) {
    return E.warn + E.warn + ' هناك لعبة جارية بالفعل في هذه القناة! انتظر حتى تنتهي.';
  }
  if (settings.games_enabled === 0 || settings.games_enabled === '0' || settings.games_enabled === false) {
    return E.lock + E.lock + ' نظام الألعاب معطل حالياً في هذا السيرفر من لوحة التحكم.';
  }
  if (settings.games_channel && settings.games_channel !== channelId) {
    return `${E.warn} تم تخصيص الألعاب لتعمل فقط في روم: <#${settings.games_channel}>!`;
  }
  return null;
}

module.exports = {
  name: 'game',
  description: 'ألعاب التحدي والذكاء الجماعية في الشات ' + E.fun + E.fun,
  aliases: ['لعبة', 'العاب', 'ألعاب', 'games', 'play'],
  data: new SlashCommandBuilder()
    .setName('game')
    .setDescription(E.dice + E.dice + ' لعبة عشوائية: عواصم أو كلمات أو سرعة — أول إجابة صحيحة تفوز!'),

  async execute(interaction) {
    const settings = getGamesSettings(interaction.guild.id);
    const err = preflightGamesError(interaction.channelId, interaction.guild.id, settings);
    if (err) return interaction.reply({ content: err, ephemeral: true });

    // ✅ إغلاق سباق البدء: القفل يفتح ملاصقاً للفحص قبل أي await — نافذة defer ما تسمح بلقطة مزدوجة
    activeGames.add(interaction.channel.id);
    try {
      await interaction.deferReply();
    } catch (e) {
      activeGames.delete(interaction.channel.id);
      try { await interaction.reply({ content: E.warn + E.warn + ' تعذر بدء اللعبة الآن (تأخير بالشبكة) — جرّب مرة ثانية!', ephemeral: true }); } catch {}
      return;
    }
    await this.startGame(interaction.channel, interaction.user, interaction.guild.id, 'random', (opts) => interaction.editReply(opts), settings);
  },

  async executePrefix(message, args) {
    const settings = getGamesSettings(message.guild.id);
    // البريفكس: /game لعبة عشوائية فقط — تحديد النوع متاح عبر الأوامر المنفصلة (#عواصم #كلمات #سرعة)
    if (activeGames.has(message.channel.id)) {
      return message.reply(E.warn + E.warn + ' هناك لعبة جارية بالفعل في هذه القناة! انتظر حتى تنتهي.').catch(() => {});
    }
    const err = preflightGamesError(message.channel.id, message.guild.id, settings, { skipActive: true });
    if (err) return message.reply(err).catch(() => {});

    // ✅ القفل هنا أيضاً — قبل أول await (إرسال رسالة البدء)
    activeGames.add(message.channel.id);

    let initialMsg = null;
    try {
      initialMsg = await message.channel.send(E.fun + E.fun + ' جارٍ بدء اللعبة العشوائية...');
    } catch {}

    const replyMethod = async (opts) => {
      if (initialMsg) {
        return initialMsg.edit(opts).catch(() => message.channel.send(opts));
      }
      return message.channel.send(opts);
    };

    await this.startGame(message.channel, message.author, message.guild.id, 'random', replyMethod, settings);
  },

  async startGame(channel, starter, guildId, type, replyMethod, settings = {}) {
    if (type === 'random') {
      const types = ['capitals', 'words', 'fast'];
      type = types[Math.floor(Math.random() * types.length)];
    }

    activeGames.add(channel.id);

    try {
      if (type === 'capitals') {
        await this.runCapitalsGame(channel, starter, guildId, replyMethod, settings);
      } else if (type === 'words') {
        await this.runWordsGame(channel, starter, guildId, replyMethod, settings);
      } else if (type === 'fast') {
        await this.runFastGame(channel, starter, guildId, replyMethod, settings);
      }
    } catch (err) {
      console.error('Game error:', err);
      channel.send(E.error + E.error + ' حدث خطأ غير متوقع أثناء تشغيل اللعبة.').catch(() => {});
    } finally {
      activeGames.delete(channel.id);
    }
  },

  // 1. لعبة العواصم
  async runCapitalsGame(channel, starter, guildId, replyMethod, settings = {}) {
    const item = CAPITALS_DATA[Math.floor(Math.random() * CAPITALS_DATA.length)];
    const expected = normalizeArabicText(item.capital);
    const rewardCoins = Number(settings.game_reward_capitals) || 75;

    const embed = new EmbedBuilder()
      .setColor('#3498db')
      .setTitle(E.language + E.language + ' لعبة عواصم الدول')
      .setDescription(`ما هي عاصمة **${item.country}**؟\n\n${E.clock} معك **20 ثانية** للإجابة أول شخص في الشات!`)
      .setFooter({ text: `الجائزة: ${rewardCoins} Orbit | بدأها: ${starter.username}` })
      .setTimestamp();

    await replyMethod({ embeds: [embed] });

    const filter = m => !m.author.bot;
    const collector = channel.createMessageCollector({ filter, time: 20000 });

    let answered = false;

    collector.on('collect', async msg => {
      // 🔒 (سد R5-6) رسالتين صح بنفس دفعة الWS ما تكسبان معاً — أول متسابق فقط ياخذ الجائزة
      if (answered) return;
      const cleanMsg = normalizeArabicText(msg.content);
      if (cleanMsg === expected || cleanMsg.includes(expected)) {
        answered = true;
        collector.stop('answered');

        // 🎮 مكافأة الفائز — مرة وحدة باليوم عبر كل الألعاب
        let claim = { paid: true };
        try {
          if (db.claimGameReward) claim = db.claimGameReward(msg.author.id, guildId, rewardCoins, 'game:capitals');
          else if (db.addCoins) db.addCoins(msg.author.id, guildId, rewardCoins);
        } catch (e) { claim = { paid: false, failed: true }; }

        // 🧾 نص المكافأة الواضح: صرف فعلي / استُنزفت اليومية / جرح تقني / جوائز مقفلة (0)
        const rewardLine =
          rewardCoins <= 0 ? E.trophy + E.trophy + ' فوز بلا عملات (الجوائز مقفلة من الإدارة)' :
          claim.paid ? `${E.economy} حصلت على **+${rewardCoins} Orbit** عملة!` :
          claim.failed ? E.warn + E.warn + ' صار خلل تقني بالصرف — هالجولة بلا مكافأة ' + E.general + E.general :
          E.giveaway + E.giveaway + ' جائزتك اليوم صرفت… **الألعاب تدفع مرة وحدة باليوم** ' + E.fun + E.fun + ' رجع بكره!';

        const winEmbed = new EmbedBuilder()
          .setColor('#2ecc71')
          .setTitle(E.party + E.party + ' إجابة صحيحة!')
          .setDescription(`كفو يا بطل ${msg.author}! ${E.trophy}\nعاصمة **${item.country}** هي بالفعل **${item.capital}**.\n\n${rewardLine}`)
          .setTimestamp();

        return msg.reply({ embeds: [winEmbed] });
      }
    });

    // 🔒 (سد R5-7) اللعبة ترجع Promise تسوّي عند نهاية الcollector — قفل السيرفر يبقى شايل طول الجولة
    // وسبق: startGame يطلق القفل بـfinally ثانيتين بعد البداية وتنطلق ألعاب متوازية متداخلة بنفس القناة
    return new Promise(_roundOver => collector.on('end', (collected, reason) => {
      if (!answered && reason !== 'answered') {
        const timeoutEmbed = new EmbedBuilder()
          .setColor('#e74c3c')
          .setTitle(E.clock + E.clock + ' انتهى الوقت!')
          .setDescription(`للأسف لم يعرف أحد الإجابة بالوقت المحدد!\nعاصمة **${item.country}** هي: **${item.capital}** ${E.star}`)
          .setTimestamp();

        channel.send({ embeds: [timeoutEmbed] });
      }
      _roundOver();
    }));
  },

  // 2. لعبة تفكيك وتركيب الكلمات
  async runWordsGame(channel, starter, guildId, replyMethod, settings = {}) {
    const word = WORDS_DATA[Math.floor(Math.random() * WORDS_DATA.length)];
    const isUnscramble = Math.random() > 0.5; // تركيب أو تفكيك
    const rewardCoins = Number(settings.game_reward_words) || 60;

    let title, question, targetAnswer;

    if (isUnscramble) {
      // تركيب الحروف المبعثرة
      const shuffled = word.split('').sort(() => Math.random() - 0.5).join(' - ');
      title = E.fun + E.fun + ' لعبة تركيب الكلمة';
      question = `قم بترتيب الحروف التالية لتكوين كلمة صحيحة:\n\n# \`[ ${shuffled} ]\``;
      targetAnswer = normalizeArabicText(word);
    } else {
      // تفكيك الكلمة
      const spaced = word.split('').join(' ');
      title = E.fun + E.fun + ' لعبة تفكيك الكلمة';
      question = `قم بتفكيك الكلمة التالية بوضع مسافات بين كل حرف:\n\n# \`[ ${word} ]\`\n*(مثال: ك ت ا ب)*`;
      targetAnswer = normalizeArabicText(spaced);
    }

    const embed = new EmbedBuilder()
      .setColor('#9b59b6')
      .setTitle(title)
      .setDescription(`${question}\n\n${E.clock} معك **20 ثانية** للكتابة في الشات!`)
      .setFooter({ text: `الجائزة: ${rewardCoins} Orbit | بدأها: ${starter.username}` })
      .setTimestamp();

    await replyMethod({ embeds: [embed] });

    const filter = m => !m.author.bot;
    const collector = channel.createMessageCollector({ filter, time: 20000 });

    let answered = false;

    collector.on('collect', async msg => {
      // 🔒 (سد R5-6) أول متسابق فقط
      if (answered) return;
      const cleanMsg = normalizeArabicText(msg.content);
      if (cleanMsg === targetAnswer) {
        answered = true;
        collector.stop('answered');

        // 🎮 جائزة مرة وحدة باليوم
        let claim = { paid: true };
        try {
          if (db.claimGameReward) claim = db.claimGameReward(msg.author.id, guildId, rewardCoins, 'game:words');
          else if (db.addCoins) db.addCoins(msg.author.id, guildId, rewardCoins);
        } catch (e) { claim = { paid: false, failed: true }; }

        // 🧾 نص المكافأة الواضح: صرف فعلي / استُنزفت اليومية / جرح تقني / جوائز مقفلة (0)
        const rewardLine =
          rewardCoins <= 0 ? E.trophy + E.trophy + ' فوز بلا عملات (الجوائز مقفلة من الإدارة)' :
          claim.paid ? `${E.economy} تمت إضافة **+${rewardCoins} Orbit** إلى رصيدك!` :
          claim.failed ? E.warn + E.warn + ' صار خلل تقني بالصرف — هالجولة بلا مكافأة ' + E.general + E.general :
          E.giveaway + E.giveaway + ' جائزتك اليوم صرفت… **الألعاب تدفع مرة وحدة باليوم** ' + E.fun + E.fun + ' رجع بكره!';

        const winEmbed = new EmbedBuilder()
          .setColor('#2ecc71')
          .setTitle(E.party + E.party + ' إجابة عبقرية وسريعة!')
          .setDescription(`مبروك ${msg.author}! ${E.party}\nالجواب الصحيح هو: **${word}**\n\n${rewardLine}`)
          .setTimestamp();

        return msg.reply({ embeds: [winEmbed] });
      }
    });

    // 🔒 (سد R5-7) نفس العيد — القفل يبقى حتى نهاية الجولة
    return new Promise(_roundOver => collector.on('end', (collected, reason) => {
      if (!answered && reason !== 'answered') {
        const timeoutEmbed = new EmbedBuilder()
          .setColor('#e74c3c')
          .setTitle(E.clock + E.clock + ' انتهى الوقت!')
          .setDescription(`انتهت المهلة ولم يتم حل الكلمة في الوقت المحدد!\nالكلمة المطلوبة كانت: **${word}**`)
          .setTimestamp();

        channel.send({ embeds: [timeoutEmbed] });
      }
      _roundOver();
    }));
  },

  // 3. لعبة أسرع واحد يكتب
  async runFastGame(channel, starter, guildId, replyMethod, settings = {}) {
    const textTarget = FAST_TYPING_DATA[Math.floor(Math.random() * FAST_TYPING_DATA.length)];
    const normalizedTarget = normalizeArabicText(textTarget);
    const rewardCoins = Number(settings.game_reward_fast) || 85;
    const startTime = Date.now();

    const embed = new EmbedBuilder()
      .setColor('#e67e22')
      .setTitle(E.speed + E.speed + ' تحدي أسرع كاتب (Fast Typing)')
      .setDescription(`أول شخص يكتب هذه العبارة كاملة وبدون أخطاء يفوز:\n\n>>> **${textTarget}**\n\n${E.clock} لديك **25 ثانية** للانطلاق!`)
      .setFooter({ text: `الجائزة: ${rewardCoins} Orbit | بدأها: ${starter.username}` })
      .setTimestamp();

    await replyMethod({ embeds: [embed] });

    const filter = m => !m.author.bot;
    const collector = channel.createMessageCollector({ filter, time: 25000 });

    let answered = false;

    collector.on('collect', async msg => {
      // 🔒 (سد R5-6) أول متسابق فقط
      if (answered) return;
      const cleanMsg = normalizeArabicText(msg.content);
      if (cleanMsg === normalizedTarget) {
        answered = true;
        collector.stop('answered');

        const elapsedSec = ((Date.now() - startTime) / 1000).toFixed(2);

        // 🎮 جائزة مرة وحدة باليوم
        let claim = { paid: true };
        try {
          if (db.claimGameReward) claim = db.claimGameReward(msg.author.id, guildId, rewardCoins, 'game:fast');
          else if (db.addCoins) db.addCoins(msg.author.id, guildId, rewardCoins);
        } catch (e) { claim = { paid: false, failed: true }; }

        // 🧾 نص المكافأة الواضح: صرف فعلي / استُنزفت اليومية / جرح تقني / جوائز مقفلة (0)
        const rewardLine =
          rewardCoins <= 0 ? E.trophy + E.trophy + ' فوز بلا عملات (الجوائز مقفلة من الإدارة)' :
          claim.paid ? `${E.economy} جائزتك: **+${rewardCoins} Orbit** عملة!` :
          claim.failed ? E.warn + E.warn + ' صار خلل تقني بالصرف — هالجولة بلا مكافأة ' + E.general + E.general :
          E.giveaway + E.giveaway + ' جائزتك اليوم صرفت… **الألعاب تدفع مرة وحدة باليوم** ' + E.fun + E.fun + ' رجع بكره!';

        const winEmbed = new EmbedBuilder()
          .setColor('#2ecc71')
          .setTitle(E.rocket + E.rocket + ' سرعة خارقة!')
          .setDescription(`ما شاء الله ${msg.author}! ${E.speed}\nأنهيت الكتابة في زمن قدره: **${elapsedSec} ثانية** فقط!\n\n${rewardLine}`)
          .setTimestamp();

        return msg.reply({ embeds: [winEmbed] });
      }
    });

    // 🔒 (سد R5-7) نفس العيد — القفل يبقى حتى نهاية الجولة
    return new Promise(_roundOver => collector.on('end', (collected, reason) => {
      if (!answered && reason !== 'answered') {
        const timeoutEmbed = new EmbedBuilder()
          .setColor('#e74c3c')
          .setTitle(E.clock + E.clock + ' انتهى الوقت!')
          .setDescription(`انتهت الـ 25 ثانية ولم يكتبها أحد بالدقة المطلوبة!\nحظاً أوفر في الجولة القادمة ${E.fun}`)
          .setTimestamp();

        channel.send({ embeds: [timeoutEmbed] });
      }
      _roundOver();
    }));
  }
};

// 🧩 تصدير مشترك: الأوامر المنفصلة (game-capitals / game-words / game-fast) تستخدم هذه
module.exports.getGamesSettings = getGamesSettings;
module.exports.preflightGamesError = preflightGamesError;
module.exports.normalizeArabicText = normalizeArabicText;
module.exports.activeGames = activeGames;
