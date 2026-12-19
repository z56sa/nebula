const { tr: __tr } = require('../../utils/textI18n');
const E = require('../../utils/emojis');
/**
 * 🔪 لعبة المافيا (Mafia) — جماعية بالأدوار السرية
 * الأعضاء يتجندون بزر، ثم كل لاعب يكشف دور **حده فقط** بزر سري داخل القناة
 * (رسالة ephemeral — ما يشوفها أحد غيره) — والعمليات الليلية (قتل/إنقاذ/فحص)
 * بنفس الآلية بدل الرسائل الخاصة، فما تنعطل اللعبة أبداً لو أحد مسكّر خاصه.
 * ثم دورات ليل (عمليات سرية) ونهار (نقاش + تصويت) حتى ينتصر أحد الطرفين.
 */
const {
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ComponentType
} = require('discord.js');

const LOBBY_MS = 120000;   // مهلة التجنيد
const NIGHT_MS = 45000;    // مدة الليل
const DAY_MS = 90000;      // مدة النهار
const MIN_PLAYERS = 5;
const MAX_PLAYERS = 25;
const MAX_ROUNDS = 8;

const COLORS = { mafia: '#E74C3C', det: '#3498DB', doc: '#2ECC71', town: '#95A5A6' };
const ROLE_INFO = {
  mafia: { get name() { return E.ban + E.ban + __tr(' مافيا'); }, color: COLORS.mafia },
  det:   { get name() { return E.search + E.search + __tr(' محقق'); }, color: COLORS.det },
  doc:   { get name() { return __tr('💉 طبيب'); }, color: COLORS.doc },
  town:  { get name() { return E.user + E.user + __tr(' مواطن'); }, color: COLORS.town }
};

const GOAL_TEXT = {
  mafia: E.ban + E.ban + ' **هدفك:** امحو الأبرياء حتى يصير عدكم يساوي عددهم. اتفقوا على ضحية واحدة وكل واحد يصوّت من لوحته!',
  det:   E.search + E.search + ' **هدفك:** افحص لاعباً واحداً كل ليل واكتشف هل هو مافيا — ابقَ حيّاً ووجّه المدينة بالتصويت!',
  doc:   '💉 **هدفك:** اختر شخصاً كل ليل تنقذه من الموت (تقدر تنقذ نفسك).',
  town:  E.user + E.user + ' **هدفك:** انتبه للحديث والسلوك؛ اتصوّت ضد المشتبهين واقضوا على المافيا بالنهار!'
};

// ✅ القفل وصّل بباقي عائلة الألعاب (كويز/روفيت/غارتيك/الأغلفة) — لعبة وحدة بالقناة عبر كل الألعاب
const { activeGames, preflightGamesError } = require('./game');
const db = require('../../database');

function chunkButtons(buttons, perRow = 5) {
  const rows = [];
  for (let i = 0; i < buttons.length; i += perRow) {
    rows.push(new ActionRowBuilder().addComponents(buttons.slice(i, i + perRow)));
  }
  return rows.slice(0, 5); // ديسكورد: 5 صفوف كحد أقصى
}

function aliveList(game, opts = {}) {
  return [...game.players.values()].filter(p => {
    if (!p.alive) return false;
    if (opts.excludeSelf && p.id === opts.excludeSelf) return false;
    if (opts.onlyRole && p.role !== opts.onlyRole) return false;
    if (opts.excludeRole && p.role === opts.excludeRole) return false;
    return true;
  });
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function isAdmin(member) {
  try { return !!member?.permissions?.has?.(1n << 3n); } catch (e) { return false; }
}

async function ephReply(i, payload) {
  try { return await i.reply({ ...payload, flags: 64 }); } catch (e) { return null; }
}

module.exports = {
  name: 'mafia',
  description: __tr('لعبة المافيا الجماعية: أدوار سرية تُكشف بأزرار بالقناة (كل واحد يشوف دوره لحاله) ') + E.ban + E.ban,
  aliases: ['مافيا', 'mafia'],
  data: new SlashCommandBuilder()
    .setName('mafia')
    .setDescription(__tr('🔪 لعبة المافيا الجماعية بالأدوار السرية (5 لاعبين على الأقل)'))
    .setDMPermission(false),

  async execute(interaction) {
    return this.startLobby(interaction, interaction.channel, interaction.user, interaction.client);
  },

  async executePrefix(message, args, client) {
    return this.startLobby(null, message.channel, message.author, (client || message.client));
  },

  async startLobby(interaction, channel, host, client) {
    if (activeGames.has(channel.id)) {
      const warn = E.warn + E.warn + ' هناك لعبة جارية بالفعل في هذه القناة! انتظر حتى تنتهي.';
      if (interaction) return ephReply(interaction, { content: warn });
      return channel.send(warn).catch(() => {});
    }

    // ✅ المافيا تدخل بوابة العايلة نفسها: games_enabled + games_channel (كانت تجاهلها — ألعاب مقفلة وما هي محكوبة)
    const settings = db.getGuildSettings ? (db.getGuildSettings(channel.guild?.id || null) || {}) : {};
    const gateErr = preflightGamesError(channel.id, channel.guild?.id || null, settings, { skipActive: true });
    if (gateErr) {
      if (interaction) return ephReply(interaction, { content: gateErr });
      return channel.send(gateErr).catch(() => {});
    }

    const gid = Math.random().toString(36).slice(2, 8);
    const game = {
      id: gid, client, channelId: channel.id, guildId: channel.guild?.id || null, hostId: host.id,
      phase: 'lobby', players: new Map(),
      mafiaVotes: new Map(), doctorTarget: null, detTarget: null, detResult: null,
      votes: new Map(), round: 0, over: false,
      timers: [], phaseMsg: null, lobbyMsg: null, revealMsg: null, nightMsg: null,
      lobbyCollector: null, interCollector: null
    };
    activeGames.add(channel.id);
    game.players.set(host.id, { id: host.id, name: host.username, role: null, alive: true });

    const refreshDescription = () => {
      const players = [...game.players.values()];
      const list = players.map((p, i) => `${i + 1}. **${p.name}**`).join('\n') || '—';
      const need = Math.max(0, MIN_PLAYERS - players.length);
      return __tr("**{0} صاحب اللعبة:** <@{1}>\n", { 0: (E.trophy), 1: (game.hostId) }) +
        `**${E.members} المجندون (${players.length}/${MAX_PLAYERS}):**\n${list}\n\n` +
        (need > 0
          ? `${E.timeout} ناقص **${need}** لاعبين على الأقل!\nاللعبة تبدأ تلقائياً عند اكتمال العدد أو عند ضغط المالك زر «ابدأ».\n${E.clock} مهلة التجنيد: **دقيقتان**.`
          : E.success + E.success + ' العدد يكفي — المالك يقدر يبدأ اللعبة الآن!');
    };

    const lobbyEmbed = new EmbedBuilder()
      .setColor('#8E44AD')
      .setTitle(E.ban + E.ban + __tr(' لعبة المافيا — التجنيد مفتوح!'))
      .setDescription(refreshDescription())
      .addFields({
        name: E.logs + E.logs + __tr(' القوانين السريعة'),
        value: __tr('• دورك يظهر لك **سرّياً داخل القناة**: بعد البدء ينزل زر باسمك — اضغطه وراح تشوف دورك وحدك (مافيا / محقق / طبيب / مواطن) ') + E.lock + E.lock + '\n' +
               '• ' + E.dnd + E.dnd + __tr(' بالليل: المافيا تختار ضحية، الطبيب ينقذ، المحقق يفحص — كلها **بأزرار كل واحد يشوف لوحته لحاله**\n') +
               '• ' + E.party + E.party + __tr(' بالنهار: نقاش ثم تصويت لإعدام مشتبه واحد — وزر «معلوماتي» يوريك دورك ونتيجة الفحص (سرّي)\n') +
               '• المافيا تفوز إذا صار عددهم يساوي عدد الأبرياء — والأبرياء يفوزون بتصفية كل المافيا'
      })
      .setFooter({ text: __tr("ID: {0} | بدأها: {1}", { 0: (gid), 1: (host.username) }) })
      .setTimestamp();

    const lobbyRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`mafia:join:${gid}`).setLabel('✅' + __tr(' انضم للعبة')).setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`mafia:leave:${gid}`).setLabel('🚪' + __tr(' خروج')).setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`mafia:start:${gid}`).setLabel(__tr('ابدأ اللعبة ') + '👉').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`mafia:end:${gid}`).setLabel(__tr('إلغاء ') + '❌').setStyle(ButtonStyle.Danger)
    );

    const payload = { embeds: [lobbyEmbed], components: [lobbyRow] };
    try {
      if (interaction) {
        await interaction.reply(payload);
        game.lobbyMsg = await interaction.fetchReply();
      } else {
        game.lobbyMsg = await channel.send(payload);
      }
    } catch (e) {
      activeGames.delete(channel.id);
      // ✅ فشل إرسال التجنيد → رد سرّي واضح بدل «التطبيق ما رد» (لو التوكين لسا حي)
      if (interaction) await ephReply(interaction, { content: E.warn + E.warn + __tr(' تعذر فتح تجنيد المافيا الآن (تأخير بالشبكة) — جرّب مرة ثانية!') });
      return;
    }

    const lobbyCollector = game.lobbyMsg.createMessageComponentCollector({ componentType: ComponentType.Button, time: LOBBY_MS });
    game.lobbyCollector = lobbyCollector;

    lobbyCollector.on('collect', async (btn) => {
      if (game.over || game.phase !== 'lobby') return;

      if (btn.customId === `mafia:join:${gid}`) {
        if (game.players.has(btn.user.id)) {
          return ephReply(btn, { content: E.success + E.success + __tr(' أنت مسجّل مسبقاً في اللعبة!') });
        }
        if (game.players.size >= MAX_PLAYERS) {
          return ephReply(btn, { content: E.warn + E.warn + __tr(' اللعبة ممتلئة (الحد الأقصى 25 لاعباً)!') });
        }
        game.players.set(btn.user.id, { id: btn.user.id, name: btn.user.username, role: null, alive: true });
        await ephReply(btn, { content: E.target + E.target + __tr(' تمت إضافتك للعبة! بعد بدء اللعبة اضغط **زر اسمك** داخل القناة وراح يشافك دورك سرّياً ') + E.lock + E.lock });
        return this._refreshLobbyEmbed(game, refreshDescription);
      }

      if (btn.customId === `mafia:leave:${gid}`) {
        if (btn.user.id === game.hostId) {
          game.players.delete(btn.user.id);
          if (game.players.size === 0) {
            await btn.deferUpdate().catch(() => {});
            lobbyCollector.stop('cancelled');
            return this.endGame(game, E.ban + E.ban + ' تم إلغاء اللعبة (خرج المالك ولم يبق لاعبين).');
          }
          // نقل الملكية لأول لاعب متبقٍ
          game.hostId = [...game.players.keys()][0];
          await btn.deferUpdate().catch(() => {});
          await channel.send(`${E.trophy} المالك خرج — الملكية انتقلت إلى <@${game.hostId}>!`).catch(() => {});
          return this._refreshLobbyEmbed(game, refreshDescription);
        }
        game.players.delete(btn.user.id);
        await ephReply(btn, { content: E.logout + E.logout + __tr(' تم حذفك من اللعبة.') });
        return this._refreshLobbyEmbed(game, refreshDescription);
      }

      if (btn.customId === `mafia:start:${gid}`) {
        if (btn.user.id !== game.hostId) {
          return ephReply(btn, { content: E.trophy + E.trophy + __tr(' فقط صاحب اللعبة يقدر يبدأها!') });
        }
        if (game.players.size < MIN_PLAYERS) {
          return ephReply(btn, { content: __tr("{0} تحتاج {1} لاعبين على الأقل للبدء (الحاليون: {2}).", { 0: (E.warn), 1: (MIN_PLAYERS), 2: (game.players.size) }) });
        }
        await btn.deferUpdate().catch(() => {});
        lobbyCollector.stop('started');
        return this.beginGame(game);
      }

      if (btn.customId === `mafia:end:${gid}`) {
        if (btn.user.id !== game.hostId && !isAdmin(btn.member)) {
          return ephReply(btn, { content: E.trophy + E.trophy + __tr(' فقط صاحب اللعبة أو الإدارة يقدرون يلغونها!') });
        }
        await btn.deferUpdate().catch(() => {});
        lobbyCollector.stop('cancelled');
        return this.endGame(game, E.ban + E.ban + ' تم إلغاء اللعبة من قبل المالك.');
      }
    });

    lobbyCollector.on('end', (_c, reason) => {
      if (game.over || reason === 'started' || reason === 'cancelled') return;
      if (game.players.size >= MIN_PLAYERS) {
        return this.beginGame(game);
      }
      this.endGame(game, E.clock + E.clock + ' انتهت مهلة التجنيد وعدد اللاعبين غير كافٍ.');
    });
  },

  async _refreshLobbyEmbed(game, refreshDescription) {
    try {
      const players = [...game.players.values()];
      const need = Math.max(0, MIN_PLAYERS - players.length);
      const embed = EmbedBuilder.from(game.lobbyMsg.embeds[0]);
      embed.setDescription(refreshDescription());
      await game.lobbyMsg.edit({ embeds: [embed] });
    } catch (e) {}
  },

  // ================== بدء اللعبة وتوزيع الأدوار ==================
  async beginGame(game) {
    const channel = this._channel(game);
    if (!channel) return this.endGame(game, E.error + E.error + ' القناة غير متوفرة.');
    if (game.players.size < MIN_PLAYERS) return this.endGame(game, E.warn + E.warn + ' عدد اللاعبين غير كافٍ.');

    const ids = shuffle([...game.players.keys()]);
    const mafiaCount = Math.max(1, Math.floor(ids.length / 3));
    const roles = [];
    for (let i = 0; i < mafiaCount; i++) roles.push('mafia');
    roles.push('det');
    roles.push('doc');
    while (roles.length < ids.length) roles.push('town');

    ids.forEach((id, i) => {
      const p = game.players.get(id);
      p.role = roles[i];
    });

    // تعطيل أزرار رسالة التجنيد
    try {
      const rows = game.lobbyMsg.components.map(r => ActionRowBuilder.from(r));
      rows.forEach(r => r.components.forEach(c => c.setDisabled(true)));
      await game.lobbyMsg.edit({ components: rows });
    } catch (e) {}

    await channel.send({
      embeds: [new EmbedBuilder()
        .setColor(COLORS.mafia)
        .setTitle(E.ban + E.ban + __tr(' بدأت لعبة المافيا!'))
        .setDescription(__tr("{0} **عدد اللاعبين:** {1}\n{2} **عدد المافيا السرية:** {3}\n\n{4} **زر كشف الأدوار راح ينزل بحظة** — كل واحد يضغط زر اسمه ودوره يطلع إياه **سرّياً** ما يشفه أحد {5}\n{6} الليل الأول يبدأ بعد لحظات…", { 0: (E.fun), 1: (ids.length), 2: (E.ban), 3: (mafiaCount), 4: (E.download), 5: (E.lock), 6: (E.dnd) }))
        .setTimestamp()]
    }).catch(() => {});

    await this._sendRoleReveal(game);
    this._startGameCollector(game);

    await this.startNight(game);
  },

  // رسالة أزرار كشف الأدوار (في القناة — النتيجة سرّية لصاحب الزر فقط)
  async _sendRoleReveal(game) {
    const channel = this._channel(game);
    if (!channel) return;
    const buttons = [...game.players.values()].map(p =>
      new ButtonBuilder()
        .setCustomId(`mafia:myrole:${game.id}:${p.id}`)
        .setLabel(String(p.name).slice(0, 80))
        .setStyle(ButtonStyle.Secondary)
    );
    const embed = new EmbedBuilder()
      .setColor('#8E44AD')
      .setTitle(E.fun + E.fun + __tr(' كشف الأدوار السرّية'))
      .setDescription(__tr('اضغط على **زر اسمك** ') + E.point + E.point + __tr(' — دورك يظهر لك **وحدك** (رسالة سرّية ما يشفه أحد) ') + E.lock + E.lock + '\n' + E.warn + E.warn + __tr(' ما تضغط زر أحد ثاني ') + E.fun + E.fun)
      .setFooter({ text: __tr("تقدر تفحص دورك أي وقت طول اللعبة • ID: {0}", { 0: (game.id) }) })
      .setTimestamp();
    try {
      game.revealMsg = await channel.send({ embeds: [embed], components: chunkButtons(buttons) });
    } catch (e) {
      game.revealMsg = null;
    }
  },

  // كولكتور عام على مستوى القناة يلتقط كل أزرار اللعبة (بما فيها الأزرار داخل الرسائل السرية)
  _startGameCollector(game) {
    const channel = this._channel(game);
    if (!channel) return;
    const gid = game.id;
    // مدة قصوى للعبة كاملة + هامش أمان
    const totalTime = (MAX_ROUNDS + 2) * (NIGHT_MS + DAY_MS) + 120000;
    try {
      const collector = channel.createMessageComponentCollector({
        time: totalTime,
        filter: (i) => {
          const cid = String(i.customId || '');
          if (!cid.startsWith('mafia:')) return false;
          // زر الإنهاء وتصويت النهار لهما كولكتورات خاصة (ما نلتقطها هنا)
          if (cid.startsWith('mafia:end:') || cid.startsWith('mafia:vote:')) return false;
          return cid.includes(`:${gid}:`) || cid.endsWith(`:${gid}`);
        }
      });
      game.interCollector = collector;
      collector.on('collect', async (i) => {
        try {
          await this._handleGameInteraction(game, i);
        } catch (e) {
          console.error('[MAFIA] Interaction error:', e);
          if (!i.replied && !i.deferred) await ephReply(i, { content: E.warn + E.warn + ' صار خطأ مؤقت — جرّب مرة ثانية.' });
        }
      });
    } catch (e) {
      game.interCollector = null;
    }
  },

  async _handleGameInteraction(game, i) {
    if (game.over) {
      return ephReply(i, { content: E.fun + E.fun + __tr(' اللعبة انتهت — الأدوار كلها مكشوفة في رسالة النهاية فوق.') });
    }
    const parts = String(i.customId).split(':'); // mafia:<action>:<gid>[:<uid أو tid>]
    const action = parts[1];

    // زر كشف الدور / زر معلوماتي (النهار)
    if (action === 'myrole' || action === 'info') {
      const uid = action === 'myrole' ? parts[3] : i.user.id;
      if (i.user.id !== uid) {
        return ephReply(i, { content: E.fun + E.fun + __tr(' هذا الزر مو مالك — دورك زرك اللي باسمك، ما تطنطق ') + E.fun + E.fun });
      }
      const p = game.players.get(uid);
      if (!p) return ephReply(i, { content: E.logout + E.logout + __tr(' أنت مو مسجّل بهذي اللعبة.') });
      if (game.phase === 'lobby') return ephReply(i, { content: E.timeout + E.timeout + ' الأدوار توزّع بعد بدء اللعبة — اصبر شوي!' });
      return ephReply(i, this._rolePayload(game, p));
    }

    // زر فتح اللوحة الليلية
    if (action === 'panel') {
      if (i.user.id !== parts[3]) {
        return ephReply(i, { content: E.fun + E.fun + __tr(' هذا الزر مو مالك!') });
      }
      return this._openNightPanel(game, i);
    }

    // اختيار هدف من داخل اللوحة السرية (قتل / إنقاذ / فحص)
    if (action === 'kill' || action === 'save' || action === 'inspect') {
      return this._handleNightAction(game, i, action, parts[3]);
    }

    return ephReply(i, { content: E.info + E.info + __tr(' زر غير معروف.') });
  },

  // محتوى الرسالة السرّية: الدور + الهدف + حالتك
  _rolePayload(game, p) {
    const info = ROLE_INFO[p.role] || { name: 'بدون دور', color: COLORS.town };
    const statusLine = p.alive
      ? E.search + E.search + __tr(' **أنت حي — كمّل لعب!**')
      : E.ban + E.ban + ' **أنت مُت في اللعبة** — جم مشاهده النهاية معنا ' + E.dnd + E.dnd;

    let extra = '';
    if (p.role === 'det' && game.detResult) {
      extra += __tr("\n\n{0} **فحصك الأخير:** **{1}** — {2}", { 0: (E.search), 1: (game.detResult.name), 2: (game.detResult.mafia ? E.ban + E.ban + ' **مافيا!**' : E.success + E.success + ' **بريء!**') });
    }
    if (p.role === 'mafia') {
      const counts = {};
      for (const tid of game.mafiaVotes.values()) counts[tid] = (counts[tid] || 0) + 1;
      const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
      if (top) {
        const tName = game.players.get(top[0])?.name || '؟';
        extra += __tr("\n\n{0} **تصويت المافيا حالياً:** {1} ({2} صوت)", { 0: (E.applications), 1: (tName), 2: (top[1]) });
      }
      const mates = aliveList(game, { onlyRole: 'mafia' }).filter(m => m.id !== p.id).map(m => m.name);
      if (mates.length) extra += __tr("\n{0} **حلفاؤك المافيا:** {1}", { 0: (E.members), 1: (mates.join('، ')) });
    }

    const embed = new EmbedBuilder()
      .setColor(info.color)
      .setTitle(__tr("{0} حالتك السرّية — دورك: {1}", { 0: (E.user), 1: (info.name) }))
      .setDescription(`${E.lock} **هذا الدور سرّي! لا تكشفه لأحد إلا إذا مُتّ أو انكشف بالتصويت.**\n\n${statusLine}\n\n${GOAL_TEXT[p.role] || ''}\n${E.members} **عدد اللاعبين:** ${game.players.size}${extra}`)
      .setFooter({ text: __tr('لعبة المافيا • Nebula') });

    return { embeds: [embed] };
  },

  // فتح لوحة الفاعل الليلي (رسالة سرّية فيها أزرار الأهداف)
  async _openNightPanel(game, i) {
    const uid = i.user.id;
    const p = game.players.get(uid);
    if (!p) return ephReply(i, { content: E.logout + E.logout + __tr(' أنت مو مسجّل بهذي اللعبة.') });
    if (!p.alive) return ephReply(i, { content: E.ban + E.ban + __tr(' أنت خارج اللعبة — نام بسلام يا بطلي ') + E.idle + E.idle });
    if (game.phase !== 'night') return ephReply(i, { content: E.dnd + E.dnd + ' الفعّالات الليلية تشتغل **بالليل فقط** — انتظر رسالة الليل!' });

    if (p.role === 'mafia') {
      const targets = aliveList(game, { excludeRole: 'mafia' });
      if (!targets.length) return ephReply(i, { content: E.dnd + E.dnd + __tr(' ما بقي أهداف — نام!') });
      const mates = aliveList(game, { onlyRole: 'mafia' }).filter(m => m.id !== p.id).map(m => m.name);
      const matesNote = mates.length ? __tr("\n{0} **حلفاؤك المافيا:** {1} — اتفقوا على ضحية واحدة وكل واحد يصوّت من لوحته.", { 0: (E.members), 1: (mates.join('، ')) }) : '';
      const embed = new EmbedBuilder()
        .setColor(COLORS.mafia)
        .setTitle(E.dnd + E.dnd + __tr(' المافيا مستيقظة — اختاروا الضحية'))
        .setDescription(__tr("اضغط زر الضحية.\n{0} **45 ثانية** — إذا ما أحد اختار، تُختار الضحية عشوائياً عند الفجر.{1}", { 0: (E.clock), 1: (matesNote) }))
        .setTimestamp();
      const buttons = targets.slice(0, 25).map(t =>
        new ButtonBuilder().setCustomId(`mafia:kill:${game.id}:${t.id}`).setLabel(String(t.name).slice(0, 80)).setStyle(ButtonStyle.Danger)
      );
      return ephReply(i, { embeds: [embed], components: chunkButtons(buttons) });
    }

    if (p.role === 'doc') {
      const targets = aliveList(game, {});
      if (!targets.length) return ephReply(i, { content: E.dnd + E.dnd + __tr(' ما بقي أحياء لنقذهم!') });
      const embed = new EmbedBuilder()
        .setColor(COLORS.doc)
        .setTitle(E.dnd + E.dnd + __tr(' الطبيب مستيقظ — اختار من تنقذه'))
        .setDescription(__tr('اضغط زر الشخص.\n') + E.clock + E.clock + __tr(' **45 ثانية** — تقدر تنقذ نفسك.'))
        .setTimestamp();
      const buttons = targets.slice(0, 25).map(t =>
        new ButtonBuilder().setCustomId(`mafia:save:${game.id}:${t.id}`).setLabel(String(t.name).slice(0, 80)).setStyle(ButtonStyle.Success)
      );
      return ephReply(i, { embeds: [embed], components: chunkButtons(buttons) });
    }

    if (p.role === 'det') {
      const targets = aliveList(game, { excludeSelf: uid });
      if (!targets.length) return ephReply(i, { content: E.dnd + E.dnd + __tr(' ما في أحد تفحصه الليلة!') });
      const last = game.detResult
        ? __tr("\n\n{0} **فحصك الأخير:** **{1}** — {2}", { 0: (E.search), 1: (game.detResult.name), 2: (game.detResult.mafia ? E.ban + E.ban + ' مافيا!' : E.success + E.success + ' بريء!') })
        : '';
      const embed = new EmbedBuilder()
        .setColor(COLORS.det)
        .setTitle(E.dnd + E.dnd + __tr(' المحقق مستيقظ — اختار من تفحص'))
        .setDescription(__tr("اضغط زر المشتبه — **النتيجة تظهر عند الفجر داخل زر «معلوماتي»**.\n{0} **45 ثانية**{1}", { 0: (E.clock), 1: (last) }))
        .setTimestamp();
      const buttons = targets.slice(0, 25).map(t =>
        new ButtonBuilder().setCustomId(`mafia:inspect:${game.id}:${t.id}`).setLabel(String(t.name).slice(0, 80)).setStyle(ButtonStyle.Primary)
      );
      return ephReply(i, { embeds: [embed], components: chunkButtons(buttons) });
    }

    // مواطن — ما فعل له الليلة
    const embed = new EmbedBuilder()
      .setColor(COLORS.town)
      .setTitle(E.idle + E.idle + __tr(' مواطن — نامت المدينة'))
      .setDescription(__tr('الليل ما يحتاج فعل منك.\nالمافيا والطبيب والمحقق أول من يستيقظ الآن… احزر مع الباقين بالنهار! ') + E.mute + E.mute)
      .setFooter({ text: __tr('لعبة المافيا • Nebula') });
    return ephReply(i, { embeds: [embed] });
  },

  // تنفيذ فعل ليلي من داخل اللوحة السرية
  async _handleNightAction(game, i, action, targetId) {
    const uid = i.user.id;
    const actor = game.players.get(uid);
    const roleByAction = { kill: 'mafia', save: 'doc', inspect: 'det' };
    if (!actor || actor.role !== roleByAction[action]) {
      return ephReply(i, { content: E.ban + E.ban + __tr(' هذا الفعل ما يخصك!') });
    }
    if (!actor.alive) return ephReply(i, { content: E.ban + E.ban + __tr(' أنت خارج اللعبة!') });
    if (game.phase !== 'night') return ephReply(i, { content: E.clock + E.clock + ' الليلة انتهت بالفعل.' });

    const target = game.players.get(targetId);
    if (!target || !target.alive) return ephReply(i, { content: E.error + E.error + ' هذا الهدف غير صالح، اختر ثاني.' });

    if (action === 'kill') {
      if (target.role === 'mafia') return ephReply(i, { content: E.ban + E.ban + ' ما تقتلون بعضكم ' + E.fun + E.fun + ' — اختار من الأبرياء!' });
      game.mafiaVotes.set(uid, targetId);
    } else if (action === 'save') {
      game.doctorTarget = targetId;
    } else {
      game.detTarget = targetId;
    }

    const labels = { kill: E.ban + E.ban + ' ضحيتك الليلة', save: '💉 سترفع المستشفى عنه الليلة', inspect: E.search + E.search + ' هدف فحصك' };
    let note = '';
    if (action === 'kill') {
      note = `\n${E.applications} **${game.mafiaVotes.size} من المافيا صوّتوا** — إذا ما اتفقوا، تنحط الضحية عشوائياً عند الفجر.`;
    }
    return ephReply(i, { content: `${labels[action]}: **${target.name}** ${E.success}${note}` });
  },

  // ================== الليل: عمليات سرية ==================
  async startNight(game) {
    if (game.over) return;
    game.round++;
    game.phase = 'night';
    game.mafiaVotes.clear();
    game.doctorTarget = null;
    game.detTarget = null;

    const channel = this._channel(game);
    if (!channel) return this.endGame(game, E.error + E.error + ' القناة غير متوفرة.');

    const nightEmbed = new EmbedBuilder()
      .setColor('#1a1a2e')
      .setTitle(__tr("{0} الليل رقم {1}", { 0: (E.dnd), 1: (game.round) }))
      .setDescription(__tr('المدينة تنام… ') + E.lock + E.lock + __tr('\n**لوحة الأفعال الليلية انزلت تحت — كل واحد يفتح زر اسمه ولوحته تطلع إياه سرّياً.**\n') + E.mute + E.mute + __tr(' الأبرياء ينامون في أمانهم المزيف…\n\n') + E.clock + E.clock + __tr(' الليل يستمر **45 ثانية**.'))
      .setFooter({ text: __tr("الجولة: {0}/{1}", { 0: (game.round), 1: (MAX_ROUNDS) }) })
      .setTimestamp();

    game.phaseMsg = await channel.send({ embeds: [nightEmbed] }).catch(() => null);
    this._attachEndButton(game, game.phaseMsg);

    // زر لكل واحد من الأحياء (حتى ما يتكشف مين فاعل — الكل عنده زر)
    const alive = aliveList(game, {});
    if (alive.length) {
      const panelButtons = alive.map(p =>
        new ButtonBuilder()
          .setCustomId(`mafia:panel:${game.id}:${p.id}`)
          .setLabel(String(p.name).slice(0, 80))
          .setStyle(ButtonStyle.Secondary)
      );
      try {
        game.nightMsg = await channel.send({
          embeds: [new EmbedBuilder()
            .setColor('#1a1a2e')
            .setTitle(E.dnd + E.dnd + __tr(' لوحة الأفعال الليلية'))
            .setDescription(__tr('اضغط **زر اسمك** لتفتح لوحة عملياتك **سرّياً** ') + E.lock + E.lock + __tr('\n(المافيا / الطبيب / المحقق عندهم فعل الليلة — الباقي يفتح وينام ') + E.idle + E.idle + ')\n' + E.warn + E.warn + __tr(' ما تضغط زر أحد ثاني'))
            .setFooter({ text: __tr('سرّي — كل شخص يشوف لوحته لحاله') })
            .setTimestamp()],
          components: chunkButtons(panelButtons)
        });
      } catch (e) {
        game.nightMsg = null;
      }
    }

    const t = setTimeout(() => { if (!game.over && game.phase === 'night') this.resolveNight(game); }, NIGHT_MS);
    game.timers.push(t);
  },

  // ================== حل الليل: الفجر ==================
  async resolveNight(game) {
    if (game.over || game.phase !== 'night') return;
    game.phase = 'dawn';

    const channel = this._channel(game);
    if (!channel) return this.endGame(game, E.error + E.error + ' القناة غير متوفرة.');

    const counts = {};
    for (const tid of game.mafiaVotes.values()) counts[tid] = (counts[tid] || 0) + 1;

    let victimId = null;
    let max = 0;
    for (const [tid, n] of Object.entries(counts)) {
      if (n > max) { max = n; victimId = tid; }
    }
    // لو المافيا لم تتفق → ضحي عشوائي من الأحياء غير المافيا
    if (!victimId) {
      const candidates = aliveList(game, { excludeRole: 'mafia' });
      if (candidates.length) victimId = candidates[Math.floor(Math.random() * candidates.length)].id;
    }

    let outcome;
    const victim = victimId ? game.players.get(victimId) : null;
    if (victim && game.doctorTarget === victimId) {
      outcome = __tr("💉{0} **المافيا اقتل {1} الليلة… لكن الطبيب أنقذه!** المدينة استيقظت صباحاً آمنة.", { 0: (E.dnd), 1: (victim.name) });
    } else if (victim) {
      victim.alive = false;
      outcome = __tr("{0} **عند الفجر: وجدنا جثة {1}!**\n يا للعجب — المافيا هاجمت الليلة الماضية…", { 0: (E.ban), 1: (victim.name) });
    } else {
      outcome = E.dnd + E.dnd + __tr(' **مرّت الليلة بهدوء — لا ضحايا!**');
    }

    // نتيجة فحص المحقق — تُخزّن وتظهر له بـزر «معلوماتي» (بدون رسائل خاصة)
    const det = [...game.players.values()].find(p => p.role === 'det' && p.alive);
    let detNote = '';
    if (det && game.detTarget) {
      const target = game.players.get(game.detTarget);
      if (target && target.id !== det.id) {
        const isMafia = target.role === 'mafia';
        game.detResult = { name: target.name, mafia: isMafia };
        detNote = '\n\n' + E.search + E.search + __tr(' **المحقق** أنهى فحصه الليلة — النتيجة ظاهرة له بـزر «معلوماتي» ') + E.lock + E.lock;
      }
    }

    await channel.send({
      embeds: [new EmbedBuilder().setColor('#F39C12').setTitle(E.party + E.party + __tr(' فجر جديد!'))
        .setDescription(outcome + detNote + '\n\n' + E.clock + E.clock + __tr(' **النهار يبدأ بعد لحظات…**'))
        .setTimestamp()]
    }).catch(() => {});

    const win = this.checkWin(game);
    if (win) return this.endGame(game, win.message, win.winner);
    if (game.round >= MAX_ROUNDS) return this.endGame(game, `${E.clock} انتهت الجولات (${MAX_ROUNDS}) ولم يتحدد فائز — **تعادل غريب!**`);

    await this.startDay(game);
  },

  // ================== النهار: نقاش وتصويت ==================
  async startDay(game) {
    if (game.over) return;
    game.phase = 'day';
    game.votes.clear();

    const channel = this._channel(game);
    const alive = aliveList(game, {});

    const aliveDisplay = alive.map((p, i) => `${i + 1}. **${p.name}**`).join('\n') || '—';
    const deadList = [...game.players.values()].filter(p => !p.alive)
      .map(p => `${p.name} (${ROLE_INFO[p.role]?.name || '؟'})`).join(' • ') || 'لا أحد';

    const dayEmbed = new EmbedBuilder()
      .setColor('#F1C40F')
      .setTitle(__tr("{0} النهار رقم {1} — ناقشوا وصوّتوا!", { 0: (E.party), 1: (game.round) }))
      .setDescription(__tr("{0} **الأحياء ({1}):**\n{2}\n\n{3} **القتلى:** {4}\n\n{5} **صرّح بصوتك من القائمة بالأسفل!** الأصوات الأكثر يُعدم صاحبها (التعادل = لا إعدام).\n{6} زر «معلوماتي» يوريك دورك ونتيجة فحص المحقق — سرّي ما يشفه أحد غيرك.\n{7} مدة النهار: **90 ثانية**.", { 0: (E.members), 1: (alive.length), 2: (aliveDisplay), 3: (E.ban), 4: (deadList), 5: (E.applications), 6: (E.user), 7: (E.clock) }))
      .setTimestamp();

    const menu = new StringSelectMenuBuilder()
      .setCustomId(`mafia:vote:${game.id}`)
      .setPlaceholder(E.applications + E.applications + __tr(' اختر المشتبه به…'))
      .addOptions(alive.slice(0, 25).map(p => ({
        label: String(p.name).slice(0, 80),
        value: p.id
      })));

    const row = new ActionRowBuilder().addComponents(menu);
    const endRow = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`mafia:info:${game.id}`).setLabel('👤' + __tr(' معلوماتي')).setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`mafia:end:${game.id}`).setLabel(__tr('إنهاء اللعبة ') + '❌' + __tr(' (للمالك)')).setStyle(ButtonStyle.Danger)
    );

    game.phaseMsg = await channel.send({ embeds: [dayEmbed], components: [row, endRow] }).catch(() => null);
    this._attachEndButton(game, game.phaseMsg);

    // لو فشل إرسال رسالة اليوم نعتمد على المؤقّت الاحتياطي ونكمّل الدورة
    if (game.phaseMsg) {
      const voteCollector = game.phaseMsg.createMessageComponentCollector({
        componentType: ComponentType.StringSelect,
        time: DAY_MS,
        filter: (i) => i.customId === `mafia:vote:${game.id}` && game.players.has(i.user.id)
      });

      voteCollector.on('collect', async (i) => {
        if (game.over || game.phase !== 'day') return;
        const voter = game.players.get(i.user.id);
        if (!voter || !voter.alive) {
          return ephReply(i, { content: E.ban + E.ban + __tr(' الأحياء فقط يصوتون!') });
        }
        if (game.votes.has(voter.id)) {
          return ephReply(i, { content: E.applications + E.applications + __tr(' صوّتت بالفعل! صوتك الواحد فقط.') });
        }
        const target = game.players.get(i.values[0]);
        if (!target || !target.alive) {
          return ephReply(i, { content: E.error + E.error + __tr(' خيار غير صالح.') });
        }
        game.votes.set(voter.id, target.id);
        await ephReply(i, { content: __tr("{0} صوتك مسجّل ضد **{1}**.", { 0: (E.success), 1: (target.name) }) });

        if (game.votes.size >= alive.length) voteCollector.stop('all_voted');
      });

      voteCollector.on('end', () => {
        if (game.over || game.phase !== 'day') return;
        this.resolveDay(game);
      });
    }

    // مهلة احتياطية بعد انتهاء الكولكتور بحفزة صغيرة
    const t2 = setTimeout(() => { if (!game.over && game.phase === 'day') this.resolveDay(game); }, DAY_MS + 1200);
    game.timers.push(t2);
  },

  async resolveDay(game) {
    if (game.over || game.phase !== 'day') return;
    game.phase = 'dusk';

    const channel = this._channel(game);
    if (!channel) return this.endGame(game, E.error + E.error + ' القناة غير متوفرة.');

    const counts = {};
    for (const tid of game.votes.values()) counts[tid] = (counts[tid] || 0) + 1;

    let eliminatedId = null;
    let max = 0;
    let tie = false;
    for (const [tid, n] of Object.entries(counts)) {
      if (n > max) { max = n; eliminatedId = tid; tie = false; }
      else if (n === max) tie = true;
    }

    let outcome;
    if (!eliminatedId || tie || Object.keys(counts).length === 0) {
      outcome = E.shield + E.shield + ' **لم يتفقوا على أحد — لا إعدام اليوم!**';
    } else {
      const target = game.players.get(eliminatedId);
      if (target) target.alive = false;
      const roleInfo = ROLE_INFO[target?.role] || { name: '؟' };
      const wasMafia = target?.role === 'mafia';
      outcome = wasMafia
        ? __tr("{0} **قرار المدينة: إعدام {1}!** ({2})\nكفو! كنتم محقّين — كان مافيا فعلاً {3}", { 0: (E.party), 1: (target.name), 2: (roleInfo.name), 3: (E.ban) })
        : __tr("{0} **قرار المدينة: إعدام {1}!** ({2})\nللأسف… كان بريئاً {3}", { 0: (E.warn), 1: (target?.name), 2: (roleInfo.name), 3: (E.error) });
    }

    await channel.send({
      embeds: [new EmbedBuilder().setColor('#E67E22').setTitle(E.applications + E.applications + __tr(' نتيجة التصويت'))
        .setDescription(outcome + '\n\n' + E.dnd + E.dnd + __tr(' **الليل القادم يبدأ بعد لحظات…**'))
        .setTimestamp()]
    }).catch(() => {});

    const win = this.checkWin(game);
    if (win) return this.endGame(game, win.message, win.winner);
    if (game.round >= MAX_ROUNDS) return this.endGame(game, `${E.clock} انتهت الجولات (${MAX_ROUNDS}) — **تعادل غريب!**`);

    await this.startNight(game);
  },

  // ================== شروط الفوز ==================
  checkWin(game) {
    const aliveMafia = [...game.players.values()].filter(p => p.alive && p.role === 'mafia').length;
    const aliveOthers = [...game.players.values()].filter(p => p.alive && p.role !== 'mafia').length;
    if (aliveMafia === 0) {
      return { winner: 'town', message: E.home + E.home + ' **المدينة انتصرت!** تمت تصفية كل المافيا ' + E.ban + E.ban + E.error + E.error + ' — الأبرياء رجعوا ينامون بأمان.' };
    }
    if (aliveMafia >= aliveOthers) {
      return { winner: 'mafia', message: E.ban + E.ban + ' **المافيا استولت على المدينة!** صار رقمهم يساوي الأبرياء — لا أمل بعد اليوم…' };
    }
    return null;
  },

  // ================== نهاية اللعبة ==================
  async endGame(game, messageText, winner = null) {
    if (game.over) return;
    game.over = true;
    game.phase = 'ended';
    game.timers.forEach(clearTimeout);
    game.timers = [];
    try { game.lobbyCollector?.stop('ended'); } catch (e) {}
    try { game.interCollector?.stop('ended'); } catch (e) {}
    activeGames.delete(game.channelId);

    const channel = this._channel(game);
    if (!channel) return;

    // Orbit توزيع المكافأة على اللاعبين الأحياء من الفريق الفائز (مافيا أو المدينة) + تسجيل إحصائيات الجميع
    // ✅ كل فائز يمر على بوابة المكافأة اليومية المشتركة (مرة وحدة باليوم بكل الألعاب) — وفلسفة fail-closed نفسها
    let rewardsNote = '';
    if (winner && game.guildId) {
      try {
        const settings = db.getGuildSettings ? (db.getGuildSettings(game.guildId) || {}) : {};
        const rewardCoins = Number(settings.game_reward_mafia) || 120;
        const isMafiaWinner = winner === 'mafia';
        const isTownWinner = winner === 'town';
        let rewarded = 0;
        let skippedDaily = 0;
        let failedReward = 0;
        for (const p of game.players.values()) {
          const onWinningTeam = (isMafiaWinner && p.role === 'mafia') || (isTownWinner && p.role !== 'mafia');
          const isRewardable = onWinningTeam && p.alive;
          let paidCoins = 0;
          if (isRewardable) {
            if (rewardCoins <= 0) {
              // الجوائز مقفلة
            } else {
              let claim = { paid: true };
              try {
                if (db.claimGameReward) claim = db.claimGameReward(p.id, game.guildId, rewardCoins, 'game:mafia');
                else if (db.addCoins) db.addCoins(p.id, game.guildId, rewardCoins, 'game:mafia');
              } catch (e) { claim = { paid: false, failed: true }; }
              if (claim.paid && !claim.skipped) {
                rewarded++;
                paidCoins = rewardCoins;
              } else if (claim.failed) {
                failedReward++;
              } else {
                skippedDaily++; // الكول-داون اليومي (بدون failed)
              }
            }
          }
          try {
            if (db.recordGameResult) {
              db.recordGameResult(game.guildId, p.id, 'mafia', {
                won: !!onWinningTeam,
                coins: paidCoins,
                score: onWinningTeam ? 1 : 0
              });
            }
            if (onWinningTeam) require('../../utils/achievements').evaluateAchievements(p.id, game.guildId, { force: true });
          } catch (e) {}
        }
        if (rewardCoins <= 0) {
          rewardsNote = '\n\n' + E.trophy + E.trophy + ' فوز بلا عملات (الجوائز مقفلة من الإدارة)';
        } else if (rewarded > 0 && skippedDaily > 0) {
          rewardsNote = `\n\n**مكافأة الفوز:** ${rewarded} من الفائزين حصلوا على **+${rewardCoins} Orbit** — و${skippedDaily} صرفوا مكافأتهم اليومية بلعبة ثانية ${E.timeout}`;
        } else if (rewarded > 0) {
          rewardsNote = `\n\n**مكافأة الفوز:** كل فائز حي حصل على **+${rewardCoins} Orbit** عملة!`;
        } else if (skippedDaily > 0) {
          rewardsNote = '\n\n' + E.timeout + E.timeout + ' **مكافأة الفوز اليوم خلصت:** الفائزون صرفوا مكافأتهم اليومية بلعبة ثانية — **الألعاب تدفع مرة وحدة باليوم** ' + E.fun + E.fun + ' رجعوا بكره!';
        } else if (failedReward > 0) {
          // كلهم فشل تقني → بدون أي وعد مكافأة (نفس فلسفة باقي الألعاب)
        }
      } catch (e) {}
    } else if (game.guildId) {
      for (const p of game.players.values()) {
        try {
          if (db.recordGameResult) db.recordGameResult(game.guildId, p.id, 'mafia', { won: false, coins: 0, score: 0 });
        } catch (e) {}
      }
    }

    const rolesTable = [...game.players.values()].map(p =>
      `${p.alive ? E.online + E.online : E.ban + E.ban} **${p.name}** — ${ROLE_INFO[p.role]?.name || 'بدون دور'}`
    ).join('\n') || '—';

    const endEmbed = new EmbedBuilder()
      .setColor(winner === 'mafia' ? COLORS.mafia : winner === 'town' ? COLORS.doc : '#95A5A6')
      .setTitle(E.fun + E.fun + __tr(' انتهت لعبة المافيا!'))
      .setDescription(__tr("{0}\n\n{1} **كشف الأدوار:**\n{2}{3}", { 0: (messageText), 1: (E.fun), 2: (rolesTable), 3: (rewardsNote) }))
      .setFooter({ text: __tr('لعبة المافيا • Nebula') })
      .setTimestamp();

    await channel.send({ embeds: [endEmbed] }).catch(() => {});

    // تعطيل كل أزرار اللعبة (التجنيد + كشف الأدوار + الليلة + المرحلية الأخيرة)
    for (const msg of [game.lobbyMsg, game.revealMsg, game.nightMsg, game.phaseMsg]) {
      try {
        if (!msg || !msg.components?.length) continue;
        const rows = msg.components.map(r => ActionRowBuilder.from(r));
        rows.forEach(r => r.components.forEach(c => c.setDisabled(true)));
        await msg.edit({ components: rows });
      } catch (e) {}
    }
  },

  // زر الإنهاء الفوري خلال أي مرحلة (المالك أو الإدارة)
  _attachEndButton(game, msg) {
    if (!msg) return;
    try {
      const collector = msg.createMessageComponentCollector({
        componentType: ComponentType.Button,
        time: Math.max(NIGHT_MS, DAY_MS) + 2000,
        filter: i => i.customId === `mafia:end:${game.id}`
      });
      collector.on('collect', async (i) => {
        try {
          if (game.over) return;
          if (i.user.id !== game.hostId && !isAdmin(i.member)) {
            return ephReply(i, { content: E.trophy + E.trophy + __tr(' فقط صاحب اللعبة أو الإدارة يقدرون ينهونها!') });
          }
          await i.deferUpdate().catch(() => {});
          collector.stop('ended');
          this.endGame(game, E.welcome + E.welcome + ' تم إنهاء اللعبة يدوياً.');
        } catch (e) {}
      });
    } catch (e) {}
  },

  // ================== مساعدات ==================
  _channel(game) {
    try {
      return game.client?.channels?.cache?.get(game.channelId) || null;
    } catch (e) {
      return null;
    }
  }
};
