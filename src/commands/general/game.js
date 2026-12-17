const E = require('../../utils/emojis');
const {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType,
  PermissionFlagsBits
} = require('discord.js');
const db = require('../../database');
const config = require('../../config.json');
const {
  MINIGAME_TYPES,
  resolveMinigameType,
  isFeatureDisabled,
  runMinigame,
  runXoGame
} = require('../../utils/minigames');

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
// تتبع أيفنتات الألعاب المصغرة النشطة حسب القناة
const activeEvents = new Map();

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

// 🎮 تسجيل إحصائيات اللعبة (موسمية + دائمة) وفحص الإنجازات
function recordGameStats(guildId, userId, gameType, opts = {}) {
  try {
    if (!guildId || !userId) return;
    if (db.recordGameResult) db.recordGameResult(guildId, userId, gameType, opts);
    require('../../utils/achievements').evaluateAchievements(userId, guildId, { force: true });
  } catch (e) {}
}

const GAME_TYPE_LABELS = {
  all: '🎮 كل الألعاب',
  capitals: '🌍 عواصم الدول',
  words: '🔤 تركيب الكلمات',
  fast: '⚡ أسرع كاتب',
  'fast-type': '⌨️ اكتب النص بسرعة',
  'split-text': '✂️ تقسيم النص',
  'merge-text': '🧩 دمج النص',
  'guess-flag': '🚩 خمن العلم',
  'fast-click': '🖱️ الضغط السريع',
  'sort-numbers': '🔢 ترتيب الأرقام',
  'find-emoji': '😀 ابحث عن الإيموجي',
  xo: '❌⭕ إكس-أو',
  mafia: '🔪 المافيا'
};
const GAME_VIEW_CHOICES = [
  { name: '🏆 لوحة الصدارة الموسمية', value: 'top' },
  { name: '📊 إحصائيات اللاعب', value: 'stats' }
];
const GAME_TYPE_CHOICES = [
  { name: '🎮 كل الألعاب', value: 'all' },
  { name: '🌍 عواصم الدول', value: 'capitals' },
  { name: '🔤 تركيب الكلمات', value: 'words' },
  { name: '⚡ أسرع كاتب', value: 'fast' },
  { name: '⌨️ اكتب النص بسرعة', value: 'fast-type' },
  { name: '✂️ تقسيم النص', value: 'split-text' },
  { name: '🧩 دمج النص', value: 'merge-text' },
  { name: '🚩 خمن العلم', value: 'guess-flag' },
  { name: '🖱️ الضغط السريع', value: 'fast-click' },
  { name: '🔢 ترتيب الأرقام', value: 'sort-numbers' },
  { name: '😀 ابحث عن الإيموجي', value: 'find-emoji' },
  { name: '❌⭕ إكس-أو', value: 'xo' },
  { name: '🔪 المافيا', value: 'mafia' }
];
const GAME_ACTION_CHOICES = [
  { name: '❌⭕ العب إكس-أو (ضد البوت أو عضو)', value: 'xo' },
  { name: '🎮 بدء أيفنت الألعاب المصغرة', value: 'event-start' },
  { name: '⏹️ إيقاف أيفنت الألعاب النشط', value: 'event-stop' }
];

function normalizeGameType(value) {
  const v = String(value || 'all').toLowerCase();
  return Object.prototype.hasOwnProperty.call(GAME_TYPE_LABELS, v) ? v : 'all';
}

function buildGameLeaderboardEmbed(guildId, gameType, season) {
  const rows = db.getGameLeaderboard ? db.getGameLeaderboard(guildId, gameType, season, 10) : [];
  if (!rows.length) {
    return new EmbedBuilder()
      .setColor('#5865F2')
      .setTitle(`🏆 لوحة صدارة ${GAME_TYPE_LABELS[gameType]}`)
      .setDescription(`لا توجد نتائج مسجلة لهذا الموسم (**${season}**) بعد — العب \`/game\` أو \`/mafia\` لتبدأ!`)
      .setTimestamp();
  }
  const lines = rows.map((r, i) => {
    const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `**${i + 1}.**`;
    const name = r.display_name || r.username || `<@${r.user_id}>`;
    return `${medal} ${name} — 🏆 ${Number(r.wins || 0)} فوز | 🎮 ${Number(r.games_played || 0)} لعبة | 🪙 ${Number(r.coins_earned || 0)} Orbit`;
  }).join('\n');
  return new EmbedBuilder()
    .setColor('#f59e0b')
    .setTitle(`🏆 لوحة صدارة ${GAME_TYPE_LABELS[gameType]} — موسم ${season}`)
    .setDescription(lines.slice(0, 4000))
    .setFooter({ text: `الموسم الحالي: ${db.getGameSeasonKey ? db.getGameSeasonKey() : season}` })
    .setTimestamp();
}

function buildGameStatsEmbed(target, guildId, gameType, season) {
  const rows = db.getUserGameStats ? db.getUserGameStats(guildId, target.id, season) : [];
  const filtered = gameType === 'all' ? rows : rows.filter(r => r.game_type === gameType);
  const totalWins = filtered.reduce((s, r) => s + Number(r.wins || 0), 0);
  const totalGames = filtered.reduce((s, r) => s + Number(r.games_played || 0), 0);
  const totalCoins = filtered.reduce((s, r) => s + Number(r.coins_earned || 0), 0);
  const lines = filtered.length
    ? filtered.map(r => `• **${GAME_TYPE_LABELS[r.game_type] || r.game_type}** — 🏆 ${Number(r.wins || 0)}/${Number(r.games_played || 0)} | 🪙 ${Number(r.coins_earned || 0)} Orbit | أفضل نتيجة: ${Number(r.best_score || 0)}`).join('\n')
    : 'لا توجد إحصائيات مسجلة لهذا الموسم.';
  const winRate = totalGames > 0 ? Math.round((totalWins / totalGames) * 100) : 0;
  return new EmbedBuilder()
    .setColor('#8b5cf6')
    .setAuthor({ name: `إحصائيات ${target.username}`, iconURL: target.displayAvatarURL({ dynamic: true }) })
    .setTitle(`🎮 إحصائيات الألعاب — موسم ${season}`)
    .setDescription(lines.slice(0, 4000))
    .addFields(
      { name: '🏆 الانتصارات', value: String(totalWins), inline: true },
      { name: '🎮 الألعاب', value: String(totalGames), inline: true },
      { name: '📈 نسبة الفوز', value: `${winRate}%`, inline: true },
      { name: '🪙 عملات من الألعاب', value: String(totalCoins), inline: true }
    )
    .setFooter({ text: `الموسم الحالي: ${db.getGameSeasonKey ? db.getGameSeasonKey() : season}` })
    .setTimestamp();
}

// ==========================================
// 🎮 الألعاب المصغرة والأيفنتات وإكس-أو
// ==========================================
const XO_ALIAS_TOKENS = new Set(['xo', 'x-o', 'اكس', 'إكس', 'اكس-او', 'إكس-او']);
const EVENT_ALIAS_TOKENS = new Set(['game-event', 'gameevent', 'event', 'ايفنت', 'حدث']);
const MINIGAME_ALIAS_TOKENS = new Set(['minigame', 'mini-game', 'العاب-مصغرة', 'العاب_مصغرة', 'لعبة-مصغرة']);
const EVENT_STOP_WORDS = new Set(['stop', 'ايقاف', 'إيقاف']);

function isAdminMember(member) {
  try {
    return !!member?.permissions?.has?.(PermissionFlagsBits.Administrator) ||
      !!member?.permissions?.has?.(PermissionFlagsBits.ManageGuild);
  } catch (e) { return false; }
}

function minigameDisabledKeys(type) {
  return [
    `minigame ${type}`, `/minigame ${type}`,
    `minigame-${type}`, `/minigame-${type}`,
    'minigame', '/minigame'
  ];
}

function isMinigameDisabled(settings, type) {
  return isFeatureDisabled(settings, minigameDisabledKeys(type));
}

function isEventDisabled(settings, action) {
  const keys = action === 'stop'
    ? ['game-event stop', '/game-event stop', 'game-event', '/game-event']
    : ['game-event start', '/game-event start', 'game-event', '/game-event'];
  return isFeatureDisabled(settings, keys);
}

function isXoDisabled(settings) {
  return isFeatureDisabled(settings, ['game xo', '/game xo', 'xo', '/xo']);
}

function shuffleArray(list) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function abortableSleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve(false);
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

function parseEventRounds(raw) {
  const n = Number.parseInt(String(raw ?? '').trim(), 10);
  if (!Number.isFinite(n)) return 5;
  return Math.max(1, Math.min(20, n));
}

function buildMinigameHelpEmbed() {
  const lines = MINIGAME_TYPES.map(t => `${t.emoji} \`${t.value}\` — ${t.description}`).join('\n');
  return new EmbedBuilder()
    .setColor('#8b5cf6')
    .setTitle('🎮 الألعاب المصغرة')
    .setDescription(
      `${lines}\n\n` +
      `**الاستخدام:** \`/game minigame:<النوع>\` أو \`#minigame <النوع>\`\n` +
      `**إكس-أو:** \`/game action:xo opponent:@عضو\` أو \`#xo @عضو\` (اترك الخصم فارغاً للعب ضد البوت)\n` +
      `**أيفنت الألعاب:** \`/game action:event-start rounds:5\` أو \`#game-event start 5\`\n` +
      `**إيقاف الأيفنت:** \`/game action:event-stop\` أو \`#game-event stop\``
    )
    .setTimestamp();
}

function buildEventStartEmbed(rounds, starter) {
  const list = MINIGAME_TYPES.map(t => `${t.emoji} ${t.label}`).join(' | ');
  return new EmbedBuilder()
    .setColor('#8b5cf6')
    .setTitle('🎮 بدأ أيفنت الألعاب المصغرة!')
    .setDescription(`عدد الجولات: **${rounds}**\nستبدأ الجولة الأولى الآن...\n\n**الألعاب المشاركة:**\n${list}`)
    .setFooter({ text: `بدأه: ${starter.username} | للإيقاف: #game-event stop أو /game action:event-stop` })
    .setTimestamp();
}

function buildEventSummaryEmbed(event, stopped) {
  const sorted = [...event.scores.values()].sort((a, b) => b.points - a.points).slice(0, 10);
  const medals = ['🥇', '🥈', '🥉'];
  const lines = sorted.length
    ? sorted.map((s, i) => `${medals[i] || `**${i + 1}.**`} <@${s.id}> — ${s.points} نقطة`).join('\n')
    : 'لم يفز أحد بأي جولة.';
  return new EmbedBuilder()
    .setColor(stopped ? '#f39c12' : '#2ecc71')
    .setTitle(stopped ? '⏹️ تم إيقاف أيفنت الألعاب' : '🏁 انتهى أيفنت الألعاب!')
    .setDescription(`الجولات المكتملة: **${Number(event.currentRound) || 0}/${event.rounds}**\n\n**لوحة النتائج:**\n${lines}`)
    .setFooter({ text: `بدأه: ${event.startedBy}` })
    .setTimestamp();
}

async function runEventLoop(channel, event, starter, guildId, settings) {
  const gamePool = shuffleArray(MINIGAME_TYPES.map(t => t.value));
  try {
    for (let round = 1; round <= event.rounds; round++) {
      if (event.stopped || event.controller.signal.aborted) break;
      event.currentRound = round;
      if (round > 1) {
        const shouldContinue = await abortableSleep(4000, event.controller.signal);
        if (!shouldContinue) break;
      }
      const type = gamePool[(round - 1) % gamePool.length];
      const result = await runMinigame(
        type,
        channel,
        starter,
        guildId,
        (payload) => channel.send(payload),
        settings,
        { signal: event.controller.signal, roundInfo: { current: round, total: event.rounds } }
      );
      if (result && result.winnerId) {
        const prev = event.scores.get(result.winnerId) || { id: result.winnerId, name: result.winnerName || 'لاعب', points: 0 };
        prev.points += Number(result.points) || 1;
        prev.name = result.winnerName || prev.name;
        event.scores.set(result.winnerId, prev);
      }
    }
  } catch (e) {
    console.error('Game event error:', e);
  } finally {
    if (activeEvents.get(channel.id) === event) activeEvents.delete(channel.id);
    activeGames.delete(channel.id);
    const stopped = event.stopped || event.controller.signal.aborted;
    channel.send({ embeds: [buildEventSummaryEmbed(event, stopped)] }).catch(() => {});
  }
}

async function handleMinigameSlash(interaction, typeRaw) {
  const type = resolveMinigameType(typeRaw);
  const settings = getGamesSettings(interaction.guild.id);
  if (!type) {
    return interaction.reply({ embeds: [buildMinigameHelpEmbed()], flags: 64 }).catch(() => {});
  }
  if (isMinigameDisabled(settings, type)) {
    return interaction.reply({ content: `${E.lock} هذه اللعبة معطلة من لوحة التحكم.`, flags: 64 }).catch(() => {});
  }
  const err = preflightGamesError(interaction.channelId, interaction.guild.id, settings);
  if (err) return interaction.reply({ content: err, flags: 64 }).catch(() => {});

  activeGames.add(interaction.channel.id);
  try {
    await interaction.deferReply();
    const replyMethod = async (payload) => {
      const res = await interaction.editReply(payload);
      return res || await interaction.fetchReply().catch(() => null);
    };
    await runMinigame(type, interaction.channel, interaction.user, interaction.guild.id, replyMethod, settings);
  } catch (e) {
    console.error('Minigame error:', e);
    try { await interaction.followUp({ content: `${E.error}${E.error} حدث خطأ أثناء تشغيل اللعبة.`, flags: 64 }); } catch (ee) {}
  } finally {
    activeGames.delete(interaction.channel.id);
  }
}

async function handleMinigamePrefix(message, typeRaw, settings) {
  const type = typeRaw ? resolveMinigameType(typeRaw) : null;
  if (!type) {
    return message.reply({ embeds: [buildMinigameHelpEmbed()] }).catch(() => {});
  }
  if (isMinigameDisabled(settings, type)) {
    return message.reply(`${E.lock} هذه اللعبة معطلة من لوحة التحكم.`).catch(() => {});
  }
  if (activeGames.has(message.channel.id)) {
    return message.reply(E.warn + E.warn + ' هناك لعبة جارية بالفعل في هذه القناة! انتظر حتى تنتهي.').catch(() => {});
  }
  const err = preflightGamesError(message.channel.id, message.guild.id, settings, { skipActive: true });
  if (err) return message.reply(err).catch(() => {});

  activeGames.add(message.channel.id);
  try {
    await message.channel.sendTyping().catch(() => {});
    await runMinigame(type, message.channel, message.author, message.guild.id, (payload) => message.channel.send(payload), settings);
  } catch (e) {
    console.error('Minigame error:', e);
    message.channel.send(`${E.error}${E.error} حدث خطأ أثناء تشغيل اللعبة.`).catch(() => {});
  } finally {
    activeGames.delete(message.channel.id);
  }
}

async function handleXoSlash(interaction) {
  const settings = getGamesSettings(interaction.guild.id);
  if (isXoDisabled(settings)) {
    return interaction.reply({ content: `${E.lock} لعبة إكس-أو معطلة من لوحة التحكم.`, flags: 64 }).catch(() => {});
  }
  const opponent = interaction.options.getUser('opponent');
  if (opponent && opponent.id === interaction.user.id) {
    return interaction.reply({ content: `${E.warn} لا يمكنك اللعب ضد نفسك — اختر عضواً آخر أو اترك الخيار فارغاً للعب ضد البوت.`, flags: 64 }).catch(() => {});
  }
  const err = preflightGamesError(interaction.channelId, interaction.guild.id, settings);
  if (err) return interaction.reply({ content: err, flags: 64 }).catch(() => {});

  activeGames.add(interaction.channel.id);
  try {
    await interaction.deferReply();
    const replyMethod = async (payload) => {
      const res = await interaction.editReply(payload);
      return res || await interaction.fetchReply().catch(() => null);
    };
    await runXoGame(interaction.channel, interaction.user, interaction.guild.id, opponent || null, replyMethod, settings);
  } catch (e) {
    console.error('XO error:', e);
    try { await interaction.followUp({ content: `${E.error}${E.error} حدث خطأ أثناء تشغيل لعبة إكس-أو.`, flags: 64 }); } catch (ee) {}
  } finally {
    activeGames.delete(interaction.channel.id);
  }
}

async function resolvePrefixOpponent(message, args = []) {
  const mentioned = message.mentions?.users?.first?.();
  if (mentioned) return mentioned;
  for (const raw of args || []) {
    const id = String(raw || '').replace(/[<@!>]/g, '').trim();
    if (!/^\d{15,25}$/.test(id)) continue;
    const cached = message.client?.users?.cache?.get(id);
    if (cached) return cached;
    const fetched = await message.client?.users?.fetch?.(id).catch(() => null);
    if (fetched) return fetched;
  }
  return null;
}

async function handleXoPrefix(message, args = [], settings) {
  if (isXoDisabled(settings)) {
    return message.reply(`${E.lock} لعبة إكس-أو معطلة من لوحة التحكم.`).catch(() => {});
  }
  const opponent = await resolvePrefixOpponent(message, args);
  if (opponent && opponent.id === message.author.id) {
    return message.reply(`${E.warn} لا يمكنك اللعب ضد نفسك — اختر عضواً آخر أو اترك الخيار فارغاً للعب ضد البوت.`).catch(() => {});
  }
  if (activeGames.has(message.channel.id)) {
    return message.reply(E.warn + E.warn + ' هناك لعبة جارية بالفعل في هذه القناة! انتظر حتى تنتهي.').catch(() => {});
  }
  const err = preflightGamesError(message.channel.id, message.guild.id, settings, { skipActive: true });
  if (err) return message.reply(err).catch(() => {});

  activeGames.add(message.channel.id);
  try {
    await message.channel.sendTyping().catch(() => {});
    await runXoGame(message.channel, message.author, message.guild.id, opponent || null, (payload) => message.channel.send(payload), settings);
  } catch (e) {
    console.error('XO error:', e);
    message.channel.send(`${E.error}${E.error} حدث خطأ أثناء تشغيل لعبة إكس-أو.`).catch(() => {});
  } finally {
    activeGames.delete(message.channel.id);
  }
}

async function handleEventStartSlash(interaction, roundsRaw) {
  const settings = getGamesSettings(interaction.guild.id);
  if (isEventDisabled(settings, 'start')) {
    return interaction.reply({ content: `${E.lock} أيفنت الألعاب معطل من لوحة التحكم.`, flags: 64 }).catch(() => {});
  }
  if (!isAdminMember(interaction.member)) {
    return interaction.reply({ content: `${E.lock} بدء أيفنت الألعاب متاح لمن لديه صلاحية إدارة السيرفر فقط.`, flags: 64 }).catch(() => {});
  }
  if (activeEvents.has(interaction.channel.id)) {
    return interaction.reply({ content: `${E.warn} يوجد أيفنت ألعاب نشط بالفعل في هذه القناة!`, flags: 64 }).catch(() => {});
  }
  const rounds = parseEventRounds(roundsRaw);
  const err = preflightGamesError(interaction.channelId, interaction.guild.id, settings);
  if (err) return interaction.reply({ content: err, flags: 64 }).catch(() => {});

  activeGames.add(interaction.channel.id);
  const event = {
    startedBy: interaction.user.id,
    guildId: interaction.guild.id,
    rounds,
    currentRound: 0,
    scores: new Map(),
    controller: new AbortController(),
    stopped: false
  };
  activeEvents.set(interaction.channel.id, event);
  try {
    await interaction.deferReply();
    await interaction.editReply({ embeds: [buildEventStartEmbed(rounds, interaction.user)] });
    runEventLoop(interaction.channel, event, interaction.user, interaction.guild.id, settings)
      .catch(e => console.error('Event loop error:', e));
  } catch (e) {
    console.error('Event start error:', e);
    if (activeEvents.get(interaction.channel.id) === event) activeEvents.delete(interaction.channel.id);
    activeGames.delete(interaction.channel.id);
    try { await interaction.followUp({ content: `${E.error}${E.error} تعذر بدء أيفنت الألعاب.`, flags: 64 }); } catch (ee) {}
  }
}

async function handleEventStartPrefix(message, roundsRaw, settings) {
  if (isEventDisabled(settings, 'start')) {
    return message.reply(`${E.lock} أيفنت الألعاب معطل من لوحة التحكم.`).catch(() => {});
  }
  if (!isAdminMember(message.member)) {
    return message.reply(`${E.lock} بدء أيفنت الألعاب متاح لمن لديه صلاحية إدارة السيرفر فقط.`).catch(() => {});
  }
  if (activeEvents.has(message.channel.id)) {
    return message.reply(`${E.warn} يوجد أيفنت ألعاب نشط بالفعل في هذه القناة!`).catch(() => {});
  }
  if (activeGames.has(message.channel.id)) {
    return message.reply(E.warn + E.warn + ' هناك لعبة جارية بالفعل في هذه القناة! انتظر حتى تنتهي.').catch(() => {});
  }
  const err = preflightGamesError(message.channel.id, message.guild.id, settings, { skipActive: true });
  if (err) return message.reply(err).catch(() => {});

  const rounds = parseEventRounds(roundsRaw);
  activeGames.add(message.channel.id);
  const event = {
    startedBy: message.author.id,
    guildId: message.guild.id,
    rounds,
    currentRound: 0,
    scores: new Map(),
    controller: new AbortController(),
    stopped: false
  };
  activeEvents.set(message.channel.id, event);
  try {
    await message.channel.send({ embeds: [buildEventStartEmbed(rounds, message.author)] });
    runEventLoop(message.channel, event, message.author, message.guild.id, settings)
      .catch(e => console.error('Event loop error:', e));
  } catch (e) {
    console.error('Event start error:', e);
    if (activeEvents.get(message.channel.id) === event) activeEvents.delete(message.channel.id);
    activeGames.delete(message.channel.id);
    message.channel.send(`${E.error}${E.error} تعذر بدء أيفنت الألعاب.`).catch(() => {});
  }
}

async function handleEventStopSlash(interaction) {
  const settings = getGamesSettings(interaction.guild.id);
  if (isEventDisabled(settings, 'stop')) {
    return interaction.reply({ content: `${E.lock} إيقاف أيفنت الألعاب معطل من لوحة التحكم.`, flags: 64 }).catch(() => {});
  }
  const event = activeEvents.get(interaction.channel.id);
  if (!event) {
    return interaction.reply({ content: `${E.warn} لا يوجد أيفنت ألعاب نشط في هذه القناة حالياً.`, flags: 64 }).catch(() => {});
  }
  if (!isAdminMember(interaction.member) && interaction.user.id !== event.startedBy) {
    return interaction.reply({ content: `${E.lock} فقط من بدأ الأيفنت أو الإدارة يمكنه إيقافه.`, flags: 64 }).catch(() => {});
  }
  if (event.controller.signal.aborted) {
    return interaction.reply({ content: `${E.clock} الأيفنت قيد الإيقاف بالفعل...`, flags: 64 }).catch(() => {});
  }
  event.stopped = true;
  event.controller.abort();
  return interaction.reply({ content: `${E.success} تم إيقاف أيفنت الألعاب وسيتم إرسال النتائج النهائية الآن.` }).catch(() => {});
}

async function handleEventStopPrefix(message, settings) {
  if (isEventDisabled(settings, 'stop')) {
    return message.reply(`${E.lock} إيقاف أيفنت الألعاب معطل من لوحة التحكم.`).catch(() => {});
  }
  const event = activeEvents.get(message.channel.id);
  if (!event) {
    return message.reply(`${E.warn} لا يوجد أيفنت ألعاب نشط في هذه القناة حالياً.`).catch(() => {});
  }
  if (!isAdminMember(message.member) && message.author.id !== event.startedBy) {
    return message.reply(`${E.lock} فقط من بدأ الأيفنت أو الإدارة يمكنه إيقافه.`).catch(() => {});
  }
  if (event.controller.signal.aborted) {
    return message.reply(`${E.clock} الأيفنت قيد الإيقاف بالفعل...`).catch(() => {});
  }
  event.stopped = true;
  event.controller.abort();
  return message.reply(`${E.success} تم إيقاف أيفنت الألعاب وسيتم إرسال النتائج النهائية الآن.`).catch(() => {});
}

module.exports = {
  name: 'game',
  description: 'ألعاب التحدي والذكاء الجماعية في الشات ' + E.fun + E.fun,
  aliases: [
    'لعبة', 'العاب', 'ألعاب', 'games', 'play',
    'minigame', 'mini-game', 'العاب-مصغرة', 'العاب_مصغرة', 'لعبة-مصغرة',
    'game-event', 'gameevent', 'event', 'ايفنت', 'حدث',
    'xo', 'x-o', 'اكس', 'إكس', 'اكس-او'
  ],
  data: new SlashCommandBuilder()
    .setName('game')
    .setDescription('🎲 لعبة عشوائية: عواصم أو كلمات أو سرعة — أو ألعاب مصغرة وإكس-أو وأيفنتات!')
    .addStringOption(o => o.setName('view').setDescription('اعرض لوحة الصدارة الموسمية أو إحصائيات اللاعب بدلاً من اللعب').setRequired(false).addChoices(...GAME_VIEW_CHOICES))
    .addStringOption(o => o.setName('game').setDescription('نوع اللعبة المطلوب عرض لوحة الصدارة أو الإحصائيات له').setRequired(false).addChoices(...GAME_TYPE_CHOICES))
    .addUserOption(o => o.setName('user').setDescription('العضو المطلوب عرض إحصائياته (عند اختيار إحصائيات اللاعب)').setRequired(false))
    .addStringOption(o => o.setName('season').setDescription('اتركه فارغاً للموسم الحالي، أو اكتب مفتاح الموسم المطلوب').setRequired(false).setMaxLength(16))
    .addStringOption(o => o.setName('minigame').setDescription('العب لعبة مصغرة (اكتب النص بسرعة، تقسيم النص، دمج النص، وغيرها)').setRequired(false).addChoices(...MINIGAME_TYPES.map(t => ({ name: `${t.emoji} ${t.label}`.slice(0, 100), value: t.value }))))
    .addStringOption(o => o.setName('action').setDescription('العب إكس-أو، أو ابدأ أيفنت ألعاب مصغرة، أو أوقف الأيفنت النشط').setRequired(false).addChoices(...GAME_ACTION_CHOICES))
    .addIntegerOption(o => o.setName('rounds').setDescription('عدد جولات أيفنت الألعاب (من 1 إلى 20، الافتراضي 5)').setRequired(false).setMinValue(1).setMaxValue(20))
    .addUserOption(o => o.setName('opponent').setDescription('الخصم في لعبة إكس-أو (اتركه فارغاً للعب ضد البوت)').setRequired(false)),

  async execute(interaction) {
    const view = interaction.options.getString('view');
    if (view) {
      const guildId = interaction.guild.id;
      const gameType = normalizeGameType(interaction.options.getString('game'));
      const season = String(interaction.options.getString('season') || (db.getGameSeasonKey ? db.getGameSeasonKey() : '')).trim() || (db.getGameSeasonKey ? db.getGameSeasonKey() : '');
      if (view === 'stats') {
        const target = interaction.options.getUser('user') || interaction.user;
        return interaction.reply({ embeds: [buildGameStatsEmbed(target, guildId, gameType, season)] });
      }
      return interaction.reply({ embeds: [buildGameLeaderboardEmbed(guildId, gameType, season)] });
    }
    const action = interaction.options.getString('action');
    if (action === 'event-stop') return handleEventStopSlash(interaction);
    if (action === 'event-start') return handleEventStartSlash(interaction, interaction.options.getInteger('rounds'));
    if (action === 'xo') return handleXoSlash(interaction);
    const minigameOpt = interaction.options.getString('minigame');
    if (minigameOpt) return handleMinigameSlash(interaction, minigameOpt);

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

  async executePrefix(message, args = []) {
    const settings = getGamesSettings(message.guild.id);
    const firstArg = String(args[0] || '').toLowerCase();
    const prefix = settings.prefix || config.defaultPrefix || '#';
    const trimmedContent = String(message.content || '').trim();
    const lowerTrimmed = trimmedContent.toLowerCase();
    const lowerPrefix = String(prefix).toLowerCase();
    let typed = '';
    if (lowerTrimmed.startsWith(lowerPrefix)) {
      typed = trimmedContent.slice(lowerPrefix.length).trim().split(/ +/)[0].toLowerCase();
    }

    // اختصارات الألعاب المصغرة والأيفنت وإكس-أو (#minigame / #game-event / #xo)
    if (XO_ALIAS_TOKENS.has(typed)) return handleXoPrefix(message, args, settings);
    if (EVENT_ALIAS_TOKENS.has(typed)) {
      if (EVENT_STOP_WORDS.has(firstArg)) return handleEventStopPrefix(message, settings);
      const roundsArg = args.slice(1).find(a => /^\d+$/.test(a)) || (/^\d+$/.test(firstArg) ? firstArg : null);
      return handleEventStartPrefix(message, roundsArg, settings);
    }
    if (MINIGAME_ALIAS_TOKENS.has(typed)) {
      return handleMinigamePrefix(message, firstArg, settings);
    }

    if (['top', 'leaderboard', 'صدارة', 'stats', 'إحصائيات', 'احصائيات'].includes(firstArg)) {
      const guildId = message.guild.id;
      const season = String(args[2] || (db.getGameSeasonKey ? db.getGameSeasonKey() : '')).trim() || (db.getGameSeasonKey ? db.getGameSeasonKey() : '');
      if (firstArg === 'stats' || firstArg === 'إحصائيات' || firstArg === 'احصائيات') {
        const target = message.mentions.users.first() ||
          (args[1] && !GAME_TYPE_LABELS[String(args[1]).toLowerCase()] ? await message.client.users.fetch(args[1]).catch(() => null) : null) ||
          message.author;
        const gameType = normalizeGameType(args[1]);
        return message.reply({ embeds: [buildGameStatsEmbed(target, guildId, gameType, season)] });
      }
      const gameType = normalizeGameType(args[1]);
      return message.reply({ embeds: [buildGameLeaderboardEmbed(guildId, gameType, season)] });
    }

    // أوامر إضافية عبر #game
    if (XO_ALIAS_TOKENS.has(firstArg)) return handleXoPrefix(message, args.slice(1), settings);
    if (['minigame', 'mini-game', 'مصغرة'].includes(firstArg)) return handleMinigamePrefix(message, args[1], settings);
    const directType = resolveMinigameType(firstArg);
    if (directType) return handleMinigamePrefix(message, directType, settings);
    if (['game-event', 'event', 'ايفنت', 'حدث'].includes(firstArg)) {
      const sub = String(args[1] || '').toLowerCase();
      if (EVENT_STOP_WORDS.has(sub)) return handleEventStopPrefix(message, settings);
      const roundsArg = args.slice(2).find(a => /^\d+$/.test(a)) || (/^\d+$/.test(sub) ? sub : null);
      return handleEventStartPrefix(message, roundsArg, settings);
    }
    if (['event-start', 'start-event', 'بدء-ايفنت'].includes(firstArg)) return handleEventStartPrefix(message, args[1], settings);
    if (['event-stop', 'stop-event', 'ايقاف-ايفنت'].includes(firstArg)) return handleEventStopPrefix(message, settings);
    if (['start', 'بدء', 'ابدأ'].includes(firstArg)) return handleEventStartPrefix(message, args[1], settings);
    if (EVENT_STOP_WORDS.has(firstArg)) return handleEventStopPrefix(message, settings);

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
        recordGameStats(guildId, msg.author.id, 'capitals', {
          won: true,
          coins: (Number(rewardCoins) > 0 && claim.paid && !claim.skipped) ? Number(rewardCoins) : 0,
          score: 1
        });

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
        recordGameStats(guildId, msg.author.id, 'words', {
          won: true,
          coins: (Number(rewardCoins) > 0 && claim.paid && !claim.skipped) ? Number(rewardCoins) : 0,
          score: 1
        });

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
        recordGameStats(guildId, msg.author.id, 'fast', {
          won: true,
          coins: (Number(rewardCoins) > 0 && claim.paid && !claim.skipped) ? Number(rewardCoins) : 0,
          score: Math.max(1, Math.round(1000 / Math.max(0.5, parseFloat(elapsedSec) || 1)))
        });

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
