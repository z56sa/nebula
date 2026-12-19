const { tr: __tr } = require('./textI18n');
// بيانات وأسئلة الألعاب المصغرة (بدون اعتماد على Discord أو قاعدة البيانات)
// تُستخدم من src/utils/minigames.js ومن اختبارات المنطق.
const GAME_DICT = require('../lang/dict-games');

function localize(lang, key, vars) {
  const norm = String(lang || 'AR').toUpperCase();
  const base = norm.split('-')[0].toLowerCase();
  const table = GAME_DICT[base] || GAME_DICT.en;
  let text = table[key];
  if (text == null) text = GAME_DICT.en[key];
  if (text == null) text = key;
  if (vars && typeof vars === 'object') {
    for (const [name, value] of Object.entries(vars)) {
      text = text.split('{' + name + '}').join(String(value));
    }
  }
  return text;
}

function normalizeArabicText(text) {
  if (!text) return '';
  return String(text)
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[\u064B-\u0652]/g, '')
    .replace(/\s+/g, ' ');
}

function normalizeEmoji(text) {
  return String(text || '').replace(/[\uFE0F\u200D\s]+/g, '');
}

const MINIGAME_TYPES = [
  {
    value: 'fast-type',
    get label() { return __tr('اكتب النص بسرعة'); },
    emoji: '⌨️',
    get description() { return __tr('اكتب النص المعروض أسرع من الجميع'); },
    defaultReward: 85,
    timeMs: 30000,
    aliases: ['fasttype', 'fast_type', 'اكتب-بسرعة', 'سرعة-الكتابة']
  },
  {
    value: 'split-text',
    get label() { return __tr('تقسيم النص'); },
    emoji: '✂️',
    get description() { return __tr('قم بتقسيم الكلمة أو العبارة المعطاة إلى أحرف'); },
    defaultReward: 60,
    timeMs: 25000,
    aliases: ['splittext', 'split_text', 'تقسيم', 'تقسيم-النص']
  },
  {
    value: 'merge-text',
    get label() { return __tr('دمج النص'); },
    emoji: '🧩',
    get description() { return __tr('ادمج الأحرف المتفرقة لإعادة تكوين الكلمات الأصلية'); },
    defaultReward: 60,
    timeMs: 25000,
    aliases: ['mergetext', 'merge_text', 'دمج', 'دمج-النص']
  },
  {
    value: 'guess-flag',
    get label() { return __tr('خمن العلم'); },
    emoji: '🚩',
    get description() { return __tr('خمن الدولة من خلال العلم المعروض'); },
    defaultReward: 60,
    timeMs: 25000,
    aliases: ['guessflag', 'guess_flag', 'اعلام', 'خمن-العلم', 'العلم']
  },
  {
    value: 'fast-click',
    get label() { return __tr('الضغط السريع'); },
    emoji: '🖱️',
    get description() { return __tr('اضغط على الزر المميز قبل أي شخص آخر'); },
    defaultReward: 60,
    timeMs: 20000,
    aliases: ['fastclick', 'fast_click', 'ضغط-سريع', 'الضغط-السريع']
  },
  {
    value: 'sort-numbers',
    get label() { return __tr('ترتيب الأرقام'); },
    emoji: '🔢',
    get description() { return __tr('رتب الأرقام العشوائية من الأصغر إلى الأكبر بأسرع وقت ممكن'); },
    defaultReward: 65,
    timeMs: 25000,
    aliases: ['sortnumbers', 'sort_numbers', 'ترتيب-ارقام', 'ترتيب-الأرقام']
  },
  {
    value: 'find-emoji',
    get label() { return __tr('ابحث عن الإيموجي'); },
    emoji: '😀',
    get description() { return __tr('ستصلك صورة إيموجي، وأول لاعب يرسل نفس الإيموجي تماماً يفوز'); },
    defaultReward: 55,
    timeMs: 20000,
    aliases: ['findemoji', 'find_emoji', 'ايموجي', 'ابحث-عن-الايموجي']
  }
];

const MINIGAME_TYPE_MAP = {};
for (const item of MINIGAME_TYPES) {
  MINIGAME_TYPE_MAP[item.value] = item;
  for (const alias of item.aliases || []) MINIGAME_TYPE_MAP[String(alias).toLowerCase()] = item;
}

function resolveMinigameType(input) {
  const key = String(input || '').trim().toLowerCase();
  const found = MINIGAME_TYPE_MAP[key];
  return found ? found.value : null;
}

const FAST_PHRASES = [
  'العلم نور والجهل ظلام',
  'الوقت كالسيف إن لم تقطعه قطعك',
  'خير الكلام ما قل ودل',
  'من جد وجد ومن زرع حصد',
  'الصبر مفتاح الفرج',
  'لا تؤجل عمل اليوم إلى الغد',
  'القراءة غذاء العقل والروح',
  'من سار على الدرب وصل',
  'الصديق وقت الضيق',
  'النظافة من الإيمان',
  'سبحان الله وبحمده',
  'العقل السليم في الجسم السليم',
  'التعاون أساس النجاح',
  'الأمل يضيء طريقنا',
  'النجاح يحتاج إلى عمل مستمر'
];

const WORDS_DATA = [
  'كمبيوتر', 'ديسكورد', 'سفينة', 'طائرة', 'مستشفى', 'مدرسة', 'صاروخ', 'فضاء',
  'برمجة', 'إنترنت', 'مملكة', 'عاصفة', 'شمسية', 'محيط', 'جزيرة', 'تلفزيون',
  'قهوة', 'سيارة', 'شاحنة', 'طبيعة', 'حديقة', 'كتاب', 'مكتبة', 'سماء',
  'تكنولوجيا', 'خوارزمية', 'مستقبل', 'صحراء', 'شلال', 'بركان', 'مجرة', 'كوكب',
  'قمر', 'نجمة', 'سحابة', 'مطر', 'ثلج', 'غابة', 'جبل', 'نهر',
  'بحيرة', 'ميناء', 'مطار', 'قطار', 'دراجة', 'ساعة', 'هاتف', 'شاشة',
  'لوحة', 'مفتاح', 'بطارية', 'كاميرا', 'ميكروفون', 'سماعة', 'طابعة', 'شبكة',
  'نظارة', 'حقيبة', 'مظلة', 'وسادة', 'نافذة', 'مسبح', 'ملعب', 'كرة',
  'مضرب', 'غواصة', 'منارة', 'قلعة', 'جسر', 'نفق', 'شارع', 'رصيف',
  'إشارة', 'مصعد', 'سلم', 'مصباح'
];

const FLAGS_DATA = [
  { flag: '🇸🇦', name: 'السعودية' },
  { flag: '🇪🇬', name: 'مصر' },
  { flag: '🇦🇪', name: 'الإمارات', aliases: ['الامارات العربية المتحدة'] },
  { flag: '🇶🇦', name: 'قطر' },
  { flag: '🇰🇼', name: 'الكويت' },
  { flag: '🇧🇭', name: 'البحرين' },
  { flag: '🇮🇶', name: 'العراق' },
  { flag: '🇲🇦', name: 'المغرب' },
  { flag: '🇩🇿', name: 'الجزائر' },
  { flag: '🇹🇳', name: 'تونس' },
  { flag: '🇯🇴', name: 'الأردن' },
  { flag: '🇴🇲', name: 'عُمان', aliases: ['عمان'] },
  { flag: '🇵🇸', name: 'فلسطين' },
  { flag: '🇱🇧', name: 'لبنان' },
  { flag: '🇸🇾', name: 'سوريا' },
  { flag: '🇾🇪', name: 'اليمن' },
  { flag: '🇸🇩', name: 'السودان' },
  { flag: '🇱🇾', name: 'ليبيا' },
  { flag: '🇲🇷', name: 'موريتانيا' },
  { flag: '🇸🇴', name: 'الصومال' },
  { flag: '🇩🇯', name: 'جيبوتي' },
  { flag: '🇯🇵', name: 'اليابان' },
  { flag: '🇫🇷', name: 'فرنسا' },
  { flag: '🇩🇪', name: 'ألمانيا' },
  { flag: '🇬🇧', name: 'بريطانيا', aliases: ['المملكة المتحدة', 'إنجلترا', 'انجلترا'] },
  { flag: '🇪🇸', name: 'إسبانيا' },
  { flag: '🇮🇹', name: 'إيطاليا' },
  { flag: '🇷🇺', name: 'روسيا' },
  { flag: '🇨🇳', name: 'الصين' },
  { flag: '🇹🇷', name: 'تركيا' },
  { flag: '🇧🇷', name: 'البرازيل' },
  { flag: '🇨🇦', name: 'كندا' },
  { flag: '🇰🇷', name: 'كوريا الجنوبية', aliases: ['كوريا'] },
  { flag: '🇺🇸', name: 'أمريكا', aliases: ['الولايات المتحدة', 'امريكا'] },
  { flag: '🇮🇳', name: 'الهند' },
  { flag: '🇦🇺', name: 'أستراليا' },
  { flag: '🇦🇷', name: 'الأرجنتين' },
  { flag: '🇲🇽', name: 'المكسيك' },
  { flag: '🇵🇹', name: 'البرتغال' },
  { flag: '🇳🇱', name: 'هولندا' },
  { flag: '🇧🇪', name: 'بلجيكا' },
  { flag: '🇨🇭', name: 'سويسرا' },
  { flag: '🇸🇪', name: 'السويد' },
  { flag: '🇳🇴', name: 'النرويج' },
  { flag: '🇩🇰', name: 'الدنمارك' },
  { flag: '🇬🇷', name: 'اليونان' },
  { flag: '🇵🇱', name: 'بولندا' },
  { flag: '🇦🇹', name: 'النمسا' },
  { flag: '🇮🇩', name: 'إندونيسيا' },
  { flag: '🇲🇾', name: 'ماليزيا' },
  { flag: '🇹🇭', name: 'تايلاند' },
  { flag: '🇵🇰', name: 'باكستان' },
  { flag: '🇿🇦', name: 'جنوب أفريقيا' },
  { flag: '🇳🇬', name: 'نيجيريا' },
  { flag: '🇰🇪', name: 'كينيا' },
  { flag: '🇪🇹', name: 'إثيوبيا' },
  { flag: '🇺🇦', name: 'أوكرانيا' },
  { flag: '🇷🇴', name: 'رومانيا' },
  { flag: '🇨🇿', name: 'التشيك', aliases: ['تشيكيا'] },
  { flag: '🇭🇺', name: 'المجر' },
  { flag: '🇮🇪', name: 'أيرلندا' },
  { flag: '🇫🇮', name: 'فنلندا' },
  { flag: '🇨🇴', name: 'كولومبيا' },
  { flag: '🇨🇱', name: 'تشيلي' },
  { flag: '🇵🇪', name: 'بيرو' },
  { flag: '🇳🇿', name: 'نيوزيلندا' },
  { flag: '🇸🇬', name: 'سنغافورة' },
  { flag: '🇵🇭', name: 'الفلبين' },
  { flag: '🇻🇳', name: 'فيتنام' },
  { flag: '🇧🇩', name: 'بنغلاديش' }
];

const EMOJI_LIST = [
  '🍎', '🍕', '🍔', '🍓', '🍩', '🐱', '🐶', '🐸', '🦊', '🐼',
  '🚀', '⚽', '🎮', '🎯', '🔥', '💎', '🌙', '🌈', '⭐', '🎁'
];

const PHRASES_BY_LANG = {
  AR: FAST_PHRASES,
  EN: [
    'Knowledge is light and ignorance is darkness',
    'Time is like a sword if you do not cut it it cuts you',
    'The best speech is little and meaningful',
    'Whoever strives finds and whoever sows harvests',
    'Patience is the key to relief',
    'Do not postpone today work until tomorrow',
    'Reading is food for the mind and soul',
    'Whoever walks the path arrives',
    'A friend in need is a friend indeed',
    'Cleanliness is part of faith',
    'Glory be to God and praise be to Him',
    'A sound mind in a sound body',
    'Cooperation is the foundation of success',
    'Hope lights our way',
    'Success needs continuous work'
  ],
  FR: [
    'La patience est la cle du bonheur',
    'Le temps passe vite quand on travaille dur',
    'Le savoir est un tresor precieux',
    'La lecture nourrit le cerveau et le coeur',
    'Le travail serieux mene toujours au succes',
    'La cooperation est la base du succes',
    'Les amis sont presents dans les moments difficiles',
    'La proprete fait partie de la foi',
    'Un esprit sain dans un corps sain',
    'Un grand espoir eclaire notre chemin',
    'Le succes demande un travail continu',
    'Ne remets pas ton travail au lendemain',
    'Le temps est precieux ne le perds pas',
    'La nature est belle et genereuse',
    'Chaque jour est une nouvelle chance'
  ]
};

const WORDS_BY_LANG = {
  AR: WORDS_DATA,
  EN: [
    'computer', 'discord', 'ship', 'plane', 'hospital', 'school', 'rocket', 'space',
    'coding', 'internet', 'kingdom', 'storm', 'island', 'ocean', 'television',
    'coffee', 'car', 'truck', 'nature', 'garden', 'book', 'library', 'sky',
    'technology', 'algorithm', 'future', 'desert', 'waterfall', 'volcano', 'galaxy', 'planet',
    'moon', 'star', 'cloud', 'rain', 'snow', 'forest', 'mountain', 'river',
    'lake', 'harbor', 'airport', 'train', 'bicycle', 'clock', 'phone', 'screen',
    'board', 'key', 'battery', 'camera', 'microphone', 'headphones', 'printer', 'network',
    'glasses', 'bag', 'umbrella', 'pillow', 'window', 'pool', 'stadium', 'ball',
    'bat', 'submarine', 'lighthouse', 'castle', 'bridge', 'tunnel', 'street', 'sidewalk',
    'signal', 'elevator', 'ladder', 'lamp'
  ],
  FR: [
    'ordinateur', 'discord', 'bateau', 'avion', 'hopital', 'ecole', 'fusee', 'espace',
    'programme', 'internet', 'royaume', 'tempete', 'ile', 'ocean', 'television',
    'cafe', 'voiture', 'camion', 'nature', 'jardin', 'livre', 'bibliotheque', 'ciel',
    'technologie', 'algorithme', 'futur', 'desert', 'cascade', 'volcan', 'galaxie', 'planete',
    'lune', 'etoile', 'nuage', 'pluie', 'neige', 'foret', 'montagne', 'riviere',
    'lac', 'port', 'aeroport', 'train', 'velo', 'horloge', 'telephone', 'ecran',
    'tableau', 'cle', 'batterie', 'camera', 'microphone', 'casque', 'imprimante', 'reseau',
    'lunettes', 'sac', 'parapluie', 'oreiller', 'fenetre', 'piscine', 'stade', 'ballon',
    'raquette', 'sous-marin', 'phare', 'chateau', 'pont', 'tunnel', 'rue', 'trottoir',
    'signal', 'ascenseur', 'echelle', 'lampe'
  ]
};

const FLAGS_LOCALIZED = {
  'السعودية': { en: 'Saudi Arabia', fr: 'Arabie saoudite' },
  'مصر': { en: 'Egypt', fr: 'Egypte' },
  'الإمارات': { en: 'United Arab Emirates', fr: 'Emirats arabes unis' },
  'قطر': { en: 'Qatar', fr: 'Qatar' },
  'الكويت': { en: 'Kuwait', fr: 'Koweit' },
  'البحرين': { en: 'Bahrain', fr: 'Bahrein' },
  'العراق': { en: 'Iraq', fr: 'Irak' },
  'المغرب': { en: 'Morocco', fr: 'Maroc' },
  'الجزائر': { en: 'Algeria', fr: 'Algerie' },
  'تونس': { en: 'Tunisia', fr: 'Tunisie' },
  'الأردن': { en: 'Jordan', fr: 'Jordanie' },
  'عُمان': { en: 'Oman', fr: 'Oman' },
  'فلسطين': { en: 'Palestine', fr: 'Palestine' },
  'لبنان': { en: 'Lebanon', fr: 'Liban' },
  'سوريا': { en: 'Syria', fr: 'Syrie' },
  'اليمن': { en: 'Yemen', fr: 'Yemen' },
  'السودان': { en: 'Sudan', fr: 'Soudan' },
  'ليبيا': { en: 'Libya', fr: 'Libye' },
  'موريتانيا': { en: 'Mauritania', fr: 'Mauritanie' },
  'الصومال': { en: 'Somalia', fr: 'Somalie' },
  'جيبوتي': { en: 'Djibouti', fr: 'Djibouti' },
  'اليابان': { en: 'Japan', fr: 'Japon' },
  'فرنسا': { en: 'France', fr: 'France' },
  'ألمانيا': { en: 'Germany', fr: 'Allemagne' },
  'بريطانيا': { en: 'United Kingdom', fr: 'Royaume-Uni' },
  'إسبانيا': { en: 'Spain', fr: 'Espagne' },
  'إيطاليا': { en: 'Italy', fr: 'Italie' },
  'روسيا': { en: 'Russia', fr: 'Russie' },
  'الصين': { en: 'China', fr: 'Chine' },
  'تركيا': { en: 'Turkey', fr: 'Turquie' },
  'البرازيل': { en: 'Brazil', fr: 'Bresil' },
  'كندا': { en: 'Canada', fr: 'Canada' },
  'كوريا الجنوبية': { en: 'South Korea', fr: 'Coree du Sud' },
  'أمريكا': { en: 'United States', fr: 'Etats-Unis' },
  'الهند': { en: 'India', fr: 'Inde' },
  'أستراليا': { en: 'Australia', fr: 'Australie' },
  'الأرجنتين': { en: 'Argentina', fr: 'Argentine' },
  'المكسيك': { en: 'Mexico', fr: 'Mexique' },
  'البرتغال': { en: 'Portugal', fr: 'Portugal' },
  'هولندا': { en: 'Netherlands', fr: 'Pays-Bas' },
  'بلجيكا': { en: 'Belgium', fr: 'Belgique' },
  'سويسرا': { en: 'Switzerland', fr: 'Suisse' },
  'السويد': { en: 'Sweden', fr: 'Suede' },
  'النرويج': { en: 'Norway', fr: 'Norvege' },
  'الدنمارك': { en: 'Denmark', fr: 'Danemark' },
  'اليونان': { en: 'Greece', fr: 'Grece' },
  'بولندا': { en: 'Poland', fr: 'Pologne' },
  'النمسا': { en: 'Austria', fr: 'Autriche' },
  'إندونيسيا': { en: 'Indonesia', fr: 'Indonesie' },
  'ماليزيا': { en: 'Malaysia', fr: 'Malaisie' },
  'تايلاند': { en: 'Thailand', fr: 'Thailande' },
  'باكستان': { en: 'Pakistan', fr: 'Pakistan' },
  'جنوب أفريقيا': { en: 'South Africa', fr: 'Afrique du Sud' },
  'نيجيريا': { en: 'Nigeria', fr: 'Nigeria' },
  'كينيا': { en: 'Kenya', fr: 'Kenya' },
  'إثيوبيا': { en: 'Ethiopia', fr: 'Ethiopie' },
  'أوكرانيا': { en: 'Ukraine', fr: 'Ukraine' },
  'رومانيا': { en: 'Romania', fr: 'Roumanie' },
  'التشيك': { en: 'Czechia', fr: 'Tchequie' },
  'المجر': { en: 'Hungary', fr: 'Hongrie' },
  'أيرلندا': { en: 'Ireland', fr: 'Irlande' },
  'فنلندا': { en: 'Finland', fr: 'Finlande' },
  'كولومبيا': { en: 'Colombia', fr: 'Colombie' },
  'تشيلي': { en: 'Chile', fr: 'Chili' },
  'بيرو': { en: 'Peru', fr: 'Perou' },
  'نيوزيلندا': { en: 'New Zealand', fr: 'Nouvelle-Zelande' },
  'سنغافورة': { en: 'Singapore', fr: 'Singapour' },
  'الفلبين': { en: 'Philippines', fr: 'Philippines' },
  'فيتنام': { en: 'Vietnam', fr: 'Vietnam' },
  'بنغلاديش': { en: 'Bangladesh', fr: 'Bangladesh' }
};

function getContentLang(lang) {
  const base = String(lang || 'AR').toUpperCase().split('-')[0];
  if (base === 'AR') return 'AR';
  if (base === 'FR') return 'FR';
  return 'EN';
}

function randomItem(list) {
  return list[Math.floor(Math.random() * list.length)];
}

function shuffleList(list) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function getFlagName(entry, lang) {
  const contentLang = getContentLang(lang);
  if (contentLang === 'AR') return entry.name;
  const loc = FLAGS_LOCALIZED[entry.name];
  return (loc && loc[contentLang.toLowerCase()]) || entry.name;
}

function buildFlagMatcher(entry, lang) {
  const targets = new Set();
  const add = (v) => {
    const norm = normalizeArabicText(v);
    if (!norm) return;
    targets.add(norm);
    if (norm.startsWith('ال') && norm.length > 3) targets.add(norm.slice(2));
  };
  add(entry.name);
  for (const alias of entry.aliases || []) add(alias);
  const loc = FLAGS_LOCALIZED[entry.name] || {};
  add(getFlagName(entry, lang));
  if (loc.en) add(loc.en);
  if (loc.fr) add(loc.fr);
  return (content) => targets.has(normalizeArabicText(content));
}

function pickShuffledWord(words) {
  const word = randomItem(words);
  if (word.length < 2) return word;
  const chars = [...word];
  for (let attempt = 0; attempt < 40; attempt++) {
    const shuffled = shuffleList(chars);
    if (shuffled.join('') !== word) return shuffled.join(' ');
  }
  return shuffleList(chars).join(' ');
}

function buildMinigameChallenge(type, lang = 'AR') {
  const meta = MINIGAME_TYPE_MAP[type];
  const contentLang = getContentLang(lang);
  const seconds = Math.round(meta.timeMs / 1000);
  const timeLabel = localize(lang, 'game.time.label', { seconds });

  if (type === 'fast-type') {
    const phrase = randomItem(PHRASES_BY_LANG[contentLang]);
    const expected = normalizeArabicText(phrase);
    return {
      type,
      title: localize(lang, 'game.challenge.fast-type.title', { emoji: meta.emoji }),
      prompt: localize(lang, 'game.challenge.fast-type.prompt', { phrase }),
      timeLabel,
      timeMs: meta.timeMs,
      answerDisplay: phrase,
      winTitle: localize(lang, 'game.challenge.fast-type.win_title'),
      winText: localize(lang, 'game.challenge.fast-type.win_text'),
      timeoutText: localize(lang, 'game.challenge.fast-type.timeout'),
      isAnswer: (content) => normalizeArabicText(content) === expected,
      score: (content, elapsedMs) => Math.max(1, Math.round(1000 / Math.max(0.5, elapsedMs / 1000)))
    };
  }

  if (type === 'split-text') {
    const word = randomItem(WORDS_BY_LANG[contentLang]);
    const expectedSpaced = word.split('').join(' ');
    const expected = normalizeArabicText(expectedSpaced);
    return {
      type,
      title: localize(lang, 'game.challenge.split-text.title', { emoji: meta.emoji }),
      prompt: localize(lang, 'game.challenge.split-text.prompt', { word }),
      timeLabel,
      timeMs: meta.timeMs,
      answerDisplay: expectedSpaced,
      winTitle: localize(lang, 'game.challenge.split-text.win_title'),
      winText: localize(lang, 'game.challenge.split-text.win_text'),
      timeoutText: localize(lang, 'game.challenge.split-text.timeout', { word }),
      isAnswer: (content) => normalizeArabicText(content) === expected,
      score: () => 1
    };
  }

  if (type === 'merge-text') {
    const word = randomItem(WORDS_BY_LANG[contentLang]);
    const scattered = pickShuffledWord(WORDS_BY_LANG[contentLang]);
    const expected = normalizeArabicText(word);
    return {
      type,
      title: localize(lang, 'game.challenge.merge-text.title', { emoji: meta.emoji }),
      prompt: localize(lang, 'game.challenge.merge-text.prompt', { scattered }),
      timeLabel,
      timeMs: meta.timeMs,
      answerDisplay: word,
      winTitle: localize(lang, 'game.challenge.merge-text.win_title'),
      winText: localize(lang, 'game.challenge.merge-text.win_text'),
      timeoutText: localize(lang, 'game.challenge.merge-text.timeout', { word }),
      isAnswer: (content) => normalizeArabicText(content) === expected,
      score: () => 1
    };
  }

  if (type === 'guess-flag') {
    const entry = randomItem(FLAGS_DATA);
    const countryName = getFlagName(entry, lang);
    return {
      type,
      title: localize(lang, 'game.challenge.guess-flag.title', { emoji: meta.emoji }),
      prompt: localize(lang, 'game.challenge.guess-flag.prompt', { flag: entry.flag }),
      timeLabel,
      timeMs: meta.timeMs,
      answerDisplay: countryName,
      winTitle: localize(lang, 'game.challenge.guess-flag.win_title'),
      winText: localize(lang, 'game.challenge.guess-flag.win_text', { name: countryName }),
      timeoutText: localize(lang, 'game.challenge.guess-flag.timeout', { name: countryName }),
      isAnswer: buildFlagMatcher(entry, lang),
      score: () => 1
    };
  }

  if (type === 'sort-numbers') {
    const count = 5;
    const pool = new Set();
    while (pool.size < count) pool.add(Math.floor(Math.random() * 90) + 10);
    const numbers = shuffleList([...pool]);
    const sorted = [...numbers].sort((a, b) => a - b);
    const expectedKey = sorted.join(',');
    const parseAnswer = (content) => {
      const raw = String(content || '').trim();
      if (!raw) return null;
      if (!/^[\d\s,،\-–—>|]+$/.test(raw)) return null;
      const matches = raw.match(/\d+/g);
      if (!matches || matches.length !== count) return null;
      return matches.map(n => Number(n)).join(',');
    };
    const sortedDisplay = sorted.join(' ');
    return {
      type,
      title: localize(lang, 'game.challenge.sort-numbers.title', { emoji: meta.emoji }),
      prompt: localize(lang, 'game.challenge.sort-numbers.prompt', { numbers: numbers.join(' - ') }),
      timeLabel,
      timeMs: meta.timeMs,
      answerDisplay: sortedDisplay,
      winTitle: localize(lang, 'game.challenge.sort-numbers.win_title'),
      winText: localize(lang, 'game.challenge.sort-numbers.win_text', { sorted: sortedDisplay }),
      timeoutText: localize(lang, 'game.challenge.sort-numbers.timeout', { sorted: sortedDisplay }),
      isAnswer: (content) => parseAnswer(content) === expectedKey,
      score: (content, elapsedMs) => Math.max(1, Math.round(1000 / Math.max(0.5, elapsedMs / 1000)))
    };
  }

  if (type === 'find-emoji') {
    const emoji = randomItem(EMOJI_LIST);
    const normalizedEmoji = normalizeEmoji(emoji);
    return {
      type,
      title: localize(lang, 'game.challenge.find-emoji.title', { emoji: meta.emoji }),
      prompt: localize(lang, 'game.challenge.find-emoji.prompt', { emoji }),
      timeLabel,
      timeMs: meta.timeMs,
      answerDisplay: emoji,
      winTitle: localize(lang, 'game.challenge.find-emoji.win_title'),
      winText: localize(lang, 'game.challenge.find-emoji.win_text', { emoji }),
      timeoutText: localize(lang, 'game.challenge.find-emoji.timeout', { emoji }),
      isAnswer: (content) => normalizeEmoji(content) === normalizedEmoji,
      score: () => 1
    };
  }

  return null;
}

module.exports = {
  MINIGAME_TYPES,
  MINIGAME_TYPE_MAP,
  resolveMinigameType,
  normalizeArabicText,
  normalizeEmoji,
  shuffleList,
  buildMinigameChallenge,
  getContentLang,
  FAST_PHRASES,
  PHRASES_BY_LANG,
  WORDS_DATA,
  WORDS_BY_LANG,
  FLAGS_DATA,
  EMOJI_LIST
};
