// بيانات وأسئلة الألعاب المصغرة (بدون اعتماد على Discord أو قاعدة البيانات)
// تُستخدم من src/utils/minigames.js ومن اختبارات المنطق.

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
    .replace(/[\u064B-\u0652]/g, '')
    .replace(/\s+/g, ' ');
}

function normalizeEmoji(text) {
  return String(text || '').replace(/[\uFE0F\u200D\s]+/g, '');
}

const MINIGAME_TYPES = [
  {
    value: 'fast-type',
    label: 'اكتب النص بسرعة',
    emoji: '⌨️',
    description: 'اكتب النص المعروض أسرع من الجميع',
    defaultReward: 85,
    timeMs: 30000,
    aliases: ['fasttype', 'fast_type', 'اكتب-بسرعة', 'سرعة-الكتابة']
  },
  {
    value: 'split-text',
    label: 'تقسيم النص',
    emoji: '✂️',
    description: 'قم بتقسيم الكلمة أو العبارة المعطاة إلى أحرف',
    defaultReward: 60,
    timeMs: 25000,
    aliases: ['splittext', 'split_text', 'تقسيم', 'تقسيم-النص']
  },
  {
    value: 'merge-text',
    label: 'دمج النص',
    emoji: '🧩',
    description: 'ادمج الأحرف المتفرقة لإعادة تكوين الكلمات الأصلية',
    defaultReward: 60,
    timeMs: 25000,
    aliases: ['mergetext', 'merge_text', 'دمج', 'دمج-النص']
  },
  {
    value: 'guess-flag',
    label: 'خمن العلم',
    emoji: '🚩',
    description: 'خمن الدولة من خلال العلم المعروض',
    defaultReward: 60,
    timeMs: 25000,
    aliases: ['guessflag', 'guess_flag', 'اعلام', 'خمن-العلم', 'العلم']
  },
  {
    value: 'fast-click',
    label: 'الضغط السريع',
    emoji: '🖱️',
    description: 'اضغط على الزر المميز قبل أي شخص آخر',
    defaultReward: 60,
    timeMs: 20000,
    aliases: ['fastclick', 'fast_click', 'ضغط-سريع', 'الضغط-السريع']
  },
  {
    value: 'sort-numbers',
    label: 'ترتيب الأرقام',
    emoji: '🔢',
    description: 'رتب الأرقام العشوائية من الأصغر إلى الأكبر بأسرع وقت ممكن',
    defaultReward: 65,
    timeMs: 25000,
    aliases: ['sortnumbers', 'sort_numbers', 'ترتيب-ارقام', 'ترتيب-الأرقام']
  },
  {
    value: 'find-emoji',
    label: 'ابحث عن الإيموجي',
    emoji: '😀',
    description: 'ستصلك صورة إيموجي، وأول لاعب يرسل نفس الإيموجي تماماً يفوز',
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

function buildFlagMatcher(entry) {
  const targets = new Set();
  const add = (v) => {
    const norm = normalizeArabicText(v);
    if (!norm) return;
    targets.add(norm);
    if (norm.startsWith('ال') && norm.length > 3) targets.add(norm.slice(2));
  };
  add(entry.name);
  for (const alias of entry.aliases || []) add(alias);
  return (content) => targets.has(normalizeArabicText(content));
}

function pickShuffledWord() {
  const word = randomItem(WORDS_DATA);
  if (word.length < 2) return word;
  const chars = [...word];
  for (let attempt = 0; attempt < 40; attempt++) {
    const shuffled = shuffleList(chars);
    if (shuffled.join('') !== word) return shuffled.join(' ');
  }
  return shuffleList(chars).join(' ');
}

function buildMinigameChallenge(type) {
  const meta = MINIGAME_TYPE_MAP[type];

  if (type === 'fast-type') {
    const phrase = randomItem(FAST_PHRASES);
    const expected = normalizeArabicText(phrase);
    return {
      type,
      title: `${meta.emoji} تحدي أسرع كاتب (Fast Type)`,
      prompt: `اكتب هذه العبارة كاملة وبدون أخطاء:\n\n>>> **${phrase}**`,
      timeLabel: '30 ثانية',
      timeMs: meta.timeMs,
      answerDisplay: phrase,
      winTitle: '⚡ سرعة خارقة!',
      winText: 'أنهيت كتابة النص بسرعة رائعة!',
      timeoutText: 'انتهى الوقت ولم يكتب أحد العبارة بشكل صحيح.',
      isAnswer: (content) => normalizeArabicText(content) === expected,
      score: (content, elapsedMs) => Math.max(1, Math.round(1000 / Math.max(0.5, elapsedMs / 1000)))
    };
  }

  if (type === 'split-text') {
    const word = randomItem(WORDS_DATA);
    const expectedSpaced = word.split('').join(' ');
    const expected = normalizeArabicText(expectedSpaced);
    return {
      type,
      title: `${meta.emoji} لعبة تقسيم النص`,
      prompt: `قم بتقسيم الكلمة التالية إلى حروف منفصلة (ضع مسافة بين كل حرف):\n\n# \`[ ${word} ]\`\n*(مثال: ك ت ا ب)*`,
      timeLabel: '25 ثانية',
      timeMs: meta.timeMs,
      answerDisplay: expectedSpaced,
      winTitle: '✂️ تقسيم صحيح!',
      winText: 'قسمت الكلمة إلى حروف بشكل صحيح!',
      timeoutText: `انتهى الوقت! الكلمة كانت: **${word}**`,
      isAnswer: (content) => normalizeArabicText(content) === expected,
      score: () => 1
    };
  }

  if (type === 'merge-text') {
    const word = randomItem(WORDS_DATA);
    const scattered = pickShuffledWord();
    const expected = normalizeArabicText(word);
    return {
      type,
      title: `${meta.emoji} لعبة دمج النص`,
      prompt: `ادمج الأحرف المتفرقة التالية لتكوين الكلمة الصحيحة:\n\n# \`[ ${scattered} ]\``,
      timeLabel: '25 ثانية',
      timeMs: meta.timeMs,
      answerDisplay: word,
      winTitle: '🧩 دمج صحيح!',
      winText: 'جمعت الأحرف وكوّنت الكلمة الصحيحة!',
      timeoutText: `انتهى الوقت! الكلمة الصحيحة كانت: **${word}**`,
      isAnswer: (content) => normalizeArabicText(content) === expected,
      score: () => 1
    };
  }

  if (type === 'guess-flag') {
    const entry = randomItem(FLAGS_DATA);
    return {
      type,
      title: `${meta.emoji} خمن الدولة من العلم`,
      prompt: `ما هي الدولة صاحبة هذا العلم؟\n\n# ${entry.flag}\n\nاكتب اسم الدولة في الشات!`,
      timeLabel: '25 ثانية',
      timeMs: meta.timeMs,
      answerDisplay: entry.name,
      winTitle: '🚩 إجابة صحيحة!',
      winText: `العلم كان لدولة **${entry.name}**!`,
      timeoutText: `انتهى الوقت! الدولة كانت: **${entry.name}**`,
      isAnswer: buildFlagMatcher(entry),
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
    return {
      type,
      title: `${meta.emoji} لعبة ترتيب الأرقام`,
      prompt: `رتب الأرقام التالية من الأصغر إلى الأكبر بأسرع وقت:\n\n# \`${numbers.join(' - ')}\`\n\nاكتب الأرقام المرتبة في الشات (مثال: 10 20 30 40 50)`,
      timeLabel: '25 ثانية',
      timeMs: meta.timeMs,
      answerDisplay: sorted.join(' '),
      winTitle: '🔢 ترتيب صحيح!',
      winText: `الترتيب الصحيح هو: **${sorted.join(' ')}**`,
      timeoutText: `انتهى الوقت! الترتيب الصحيح: **${sorted.join(' ')}**`,
      isAnswer: (content) => parseAnswer(content) === expectedKey,
      score: (content, elapsedMs) => Math.max(1, Math.round(1000 / Math.max(0.5, elapsedMs / 1000)))
    };
  }

  if (type === 'find-emoji') {
    const emoji = randomItem(EMOJI_LIST);
    const normalizedEmoji = normalizeEmoji(emoji);
    return {
      type,
      title: `${meta.emoji} ابحث عن الإيموجي`,
      prompt: `أول لاعب يرسل نفس هذا الإيموجي تماماً في الشات يفوز:\n\n# ${emoji}`,
      timeLabel: '20 ثانية',
      timeMs: meta.timeMs,
      answerDisplay: emoji,
      winTitle: '😀 إيموجي صحيح!',
      winText: `أرسلت الإيموجي الصحيح: ${emoji}`,
      timeoutText: `انتهى الوقت! الإيموجي المطلوب كان: ${emoji}`,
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
  FAST_PHRASES,
  WORDS_DATA,
  FLAGS_DATA,
  EMOJI_LIST
};
