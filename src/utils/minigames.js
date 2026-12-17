const {
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ComponentType
} = require('discord.js');
const E = require('./emojis');
const db = require('../database');
const { t, getGuildLang } = require('./lang');
const {
  MINIGAME_TYPES,
  MINIGAME_TYPE_MAP,
  resolveMinigameType,
  buildMinigameChallenge
} = require('./minigameData');

const MINIGAME_COLORS = {
  'fast-type': '#e67e22',
  'split-text': '#9b59b6',
  'merge-text': '#8e44ad',
  'guess-flag': '#3498db',
  'fast-click': '#e74c3c',
  'sort-numbers': '#16a085',
  'find-emoji': '#f39c12',
  xo: '#5865F2'
};

function evaluateGameAchievements(guildId, userId) {
  try {
    const { evaluateAchievements } = require('./achievements');
    evaluateAchievements(userId, guildId, { force: true });
  } catch (e) {}
}

function recordGameStats(guildId, userId, gameType, opts = {}) {
  try {
    if (!guildId || !userId) return;
    if (db.recordGameResult) db.recordGameResult(guildId, userId, gameType, opts);
    evaluateGameAchievements(guildId, userId);
  } catch (e) {}
}

function claimReward(guildId, userId, rewardCoins, source) {
  let claim = { paid: true };
  try {
    if (rewardCoins <= 0) return { paid: false, skipped: true };
    if (db.claimGameReward) claim = db.claimGameReward(userId, guildId, rewardCoins, source);
    else if (db.addCoins) {
      db.addCoins(userId, guildId, rewardCoins, source);
      claim = { paid: true };
    }
  } catch (e) {
    claim = { paid: false, failed: true };
  }
  return claim || { paid: false, failed: true };
}

function buildRewardLine(rewardCoins, claim, guildId) {
  if (Number(rewardCoins) <= 0) {
    return t(guildId, 'game.reward.none');
  }
  if (claim && claim.paid && !claim.skipped) {
    return t(guildId, 'game.reward.paid', { reward: Number(rewardCoins) });
  }
  if (claim && claim.failed) {
    return t(guildId, 'game.reward.failed');
  }
  return t(guildId, 'game.reward.daily_used');
}

function getRewardSetting(settings, type, fallbackKey, defaultReward) {
  let raw;
  if (settings) {
    const specific = 'game_reward_' + String(type || '').replace(/-/g, '_');
    if (settings[specific] !== undefined && settings[specific] !== null && settings[specific] !== '') raw = settings[specific];
    else if (fallbackKey && settings[fallbackKey] !== undefined && settings[fallbackKey] !== null && settings[fallbackKey] !== '') raw = settings[fallbackKey];
  }
  if (raw === undefined || raw === null || raw === '') raw = defaultReward;
  return Math.max(0, Math.floor(Number(raw) || 0));
}

function getMinigameReward(settings, type) {
  const meta = MINIGAME_TYPE_MAP[type];
  return getRewardSetting(settings, type, 'game_reward_minigame', meta ? meta.defaultReward : 60);
}

function getXoReward(settings) {
  return getRewardSetting(settings, 'xo', 'game_reward_xo', 70);
}

function isFeatureDisabled(settings, keys = []) {
  let list = [];
  try {
    const raw = settings ? settings.disabled_commands : null;
    list = typeof raw === 'string' ? JSON.parse(raw || '[]') : (Array.isArray(raw) ? raw : []);
  } catch (e) {
    list = [];
  }
  if (!Array.isArray(list)) return false;
  return keys.some(k => list.includes(k) || list.includes('/' + String(k).replace(/^\//, '')));
}

function resolveSentMessage(sent, channel) {
  if (sent && typeof sent.createMessageComponentCollector === 'function') return sent;
  if (sent && sent.id && channel?.messages?.fetch) {
    return channel.messages.fetch(sent.id).catch(() => null);
  }
  return null;
}

function sendToChannel(channel, payload) {
  return channel.send(payload).catch(() => null);
}

function attachAbort(signal, collector) {
  if (!signal) return () => {};
  const onAbort = () => {
    try { collector.stop('aborted'); } catch (e) {}
  };
  if (signal.aborted) {
    onAbort();
    return () => {};
  }
  signal.addEventListener('abort', onAbort, { once: true });
  return () => signal.removeEventListener('abort', onAbort);
}

function buildRoundSuffix(opts = {}, guildId) {
  const info = opts.roundInfo;
  if (!info) return '';
  return t(guildId, 'game.round_suffix', { current: info.current, total: info.total });
}

async function runTextMinigame(type, channel, starter, guildId, replyMethod, settings, opts, challenge) {
  const meta = MINIGAME_TYPE_MAP[type];
  const rewardCoins = getMinigameReward(settings, type);
  const embed = new EmbedBuilder()
    .setColor(MINIGAME_COLORS[type] || '#5865F2')
    .setTitle(challenge.title)
    .setDescription(`${challenge.prompt}\n\n${t(guildId, 'game.text.time_left', { time: challenge.timeLabel })}`)
    .setFooter({ text: t(guildId, 'game.footer', { reward: rewardCoins, starter: starter.username }) + buildRoundSuffix(opts, guildId) })
    .setTimestamp();

  let startedAt = Date.now();
  await replyMethod({ embeds: [embed] });
  startedAt = Date.now();

  if (opts.signal && opts.signal.aborted) return null;

  return new Promise((resolve) => {
    let answered = false;
    const collector = channel.createMessageCollector({
      filter: m => !m.author.bot,
      time: challenge.timeMs
    });

    const detachAbort = attachAbort(opts.signal, collector);

    collector.on('collect', async (msg) => {
      if (answered) return;
      let isCorrect = false;
      try { isCorrect = !!challenge.isAnswer(msg.content); } catch (e) { isCorrect = false; }
      if (!isCorrect) return;

      answered = true;
      collector.stop('answered');

      try {
        const elapsedMs = Math.max(1, Date.now() - startedAt);
        const score = typeof challenge.score === 'function' ? challenge.score(msg.content, elapsedMs) : 1;
        const claim = claimReward(guildId, msg.author.id, rewardCoins, `game:${type}`);
        const paidCoins = Number(rewardCoins) > 0 && claim.paid && !claim.skipped ? Number(rewardCoins) : 0;
        recordGameStats(guildId, msg.author.id, type, { won: true, coins: paidCoins, score });
        const rewardLine = buildRewardLine(rewardCoins, claim, guildId);
        const elapsedSec = (elapsedMs / 1000).toFixed(2);

        const winEmbed = new EmbedBuilder()
          .setColor('#2ecc71')
          .setTitle(challenge.winTitle)
          .setDescription(t(guildId, 'game.text.win_desc', { user: msg.author, winText: challenge.winText, seconds: elapsedSec, rewardLine }))
          .setTimestamp();

        await msg.reply({ embeds: [winEmbed] }).catch(() => sendToChannel(channel, { embeds: [winEmbed] }));
        resolve({ winnerId: msg.author.id, winnerName: msg.author.username, gameType: type, points: 1 });
      } catch (e) {
        resolve(null);
      }
    });

    collector.on('end', async (collected, reason) => {
      detachAbort();
      if (answered) return;
      if (reason === 'aborted') return resolve(null);

      const timeoutEmbed = new EmbedBuilder()
        .setColor('#e74c3c')
        .setTitle(t(guildId, 'game.timeout_title'))
        .setDescription(challenge.timeoutText)
        .setTimestamp();
      await sendToChannel(channel, { embeds: [timeoutEmbed] });
      resolve(null);
    });
  });
}

async function runFastClickMinigame(type, channel, starter, guildId, replyMethod, settings, opts) {
  const meta = MINIGAME_TYPE_MAP[type];
  const rewardCoins = getMinigameReward(settings, type);
  const token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const totalButtons = 20;
  let specialIndex = Math.floor(Math.random() * totalButtons);
  const normalEmoji = '⬜';
  const targets = ['⭐', '🔥', '💎', '🎯', '🍀', '❤️', '⚡', '🌟'];
  const targetEmoji = targets[Math.floor(Math.random() * targets.length)];

  const rows = [];
  let counter = 0;
  for (let r = 0; r < 4; r++) {
    const row = new ActionRowBuilder();
    for (let c = 0; c < 5; c++) {
      const idx = counter++;
      const btn = new ButtonBuilder()
        .setCustomId(`mg_click_${token}_${idx}`)
        .setEmoji(idx === specialIndex ? targetEmoji : normalEmoji)
        .setStyle(ButtonStyle.Secondary);
      row.addComponents(btn);
    }
    rows.push(row);
  }

  const embed = new EmbedBuilder()
    .setColor(MINIGAME_COLORS[type] || '#e74c3c')
    .setTitle(t(guildId, 'game.fastclick.title', { emoji: meta.emoji }))
    .setDescription(t(guildId, 'game.fastclick.desc', { emoji: targetEmoji }))
    .setFooter({ text: t(guildId, 'game.footer', { reward: rewardCoins, starter: starter.username }) + buildRoundSuffix(opts, guildId) })
    .setTimestamp();

  const sent = await replyMethod({ embeds: [embed], components: rows });
  const msg = await resolveSentMessage(sent, channel);
  if (!msg || opts.signal?.aborted) {
    if (msg) {
      rows.forEach(row => row.components.forEach(b => { try { b.setDisabled(true); } catch (e) {} }));
      msg.edit({
        embeds: [new EmbedBuilder()
          .setColor('#95a5a6')
          .setTitle(t(guildId, 'game.fastclick.stopped_title'))
          .setDescription(t(guildId, 'game.fastclick.stopped_desc'))],
        components: rows
      }).catch(() => {});
    }
    return null;
  }

  const startedAt = Date.now();
  return new Promise((resolve) => {
    let answered = false;
    const collector = msg.createMessageComponentCollector({ componentType: ComponentType.Button, time: meta.timeMs });
    const detachAbort = attachAbort(opts.signal, collector);
    const disableAll = () => rows.forEach(row => row.components.forEach(b => { try { b.setDisabled(true); } catch (e) {} }));

    collector.on('collect', async (interaction) => {
      try {
        if (answered) {
          await interaction.deferUpdate().catch(() => {});
          return;
        }
        const m = /_(\d+)$/.exec(interaction.customId || '');
        const clicked = m ? Number(m[1]) : -1;
        if (clicked !== specialIndex) {
          await interaction.reply({ content: t(guildId, 'game.fastclick.wrong'), flags: 64 }).catch(() => {});
          return;
        }

        answered = true;
        collector.stop('answered');
        disableAll();

        const elapsedMs = Math.max(1, Date.now() - startedAt);
        const elapsedSec = (elapsedMs / 1000).toFixed(2);
        const score = Math.max(1, Math.round(1000 / Math.max(0.5, elapsedMs / 1000)));
        const claim = claimReward(guildId, interaction.user.id, rewardCoins, `game:${type}`);
        const paidCoins = Number(rewardCoins) > 0 && claim.paid && !claim.skipped ? Number(rewardCoins) : 0;
        recordGameStats(guildId, interaction.user.id, type, { won: true, coins: paidCoins, score });
        const rewardLine = buildRewardLine(rewardCoins, claim, guildId);

        const winEmbed = new EmbedBuilder()
          .setColor('#2ecc71')
          .setTitle(t(guildId, 'game.fastclick.win_title', { emoji: meta.emoji }))
          .setDescription(t(guildId, 'game.fastclick.win_desc', { user: interaction.user, seconds: elapsedSec, rewardLine }))
          .setTimestamp();

        const payload = { content: `<@${interaction.user.id}>`, embeds: [winEmbed], components: rows };
        await interaction.update(payload).catch(async () => {
          await msg.edit(payload).catch(() => {});
        });
        resolve({ winnerId: interaction.user.id, winnerName: interaction.user.username, gameType: type, points: 1 });
      } catch (e) {
        resolve(null);
      }
    });

    collector.on('end', async (collected, reason) => {
      detachAbort();
      if (answered) return;
      disableAll();
      if (reason === 'aborted') {
        await msg.edit({
          embeds: [new EmbedBuilder()
            .setColor('#95a5a6')
            .setTitle(t(guildId, 'game.fastclick.stopped_title'))
            .setDescription(t(guildId, 'game.fastclick.stopped_desc'))],
          components: rows
        }).catch(() => {});
        return resolve(null);
      }
      await msg.edit({
        embeds: [new EmbedBuilder()
          .setColor('#e74c3c')
          .setTitle(t(guildId, 'game.timeout_title'))
          .setDescription(t(guildId, 'game.fastclick.timeout_desc'))],
        components: rows
      }).catch(() => {});
      resolve(null);
    });
  });
}

async function runMinigame(type, channel, starter, guildId, replyMethod, settings = {}, opts = {}) {
  if (type === 'fast-click') {
    return runFastClickMinigame(type, channel, starter, guildId, replyMethod, settings, opts);
  }
  const challenge = buildMinigameChallenge(type, getGuildLang(guildId));
  if (!challenge) return null;
  return runTextMinigame(type, channel, starter, guildId, replyMethod, settings, opts, challenge);
}

// ==========================================
// لعبة إكس-أو (XO) ضد لاعب أو البوت
// ==========================================
async function runXoGame(channel, starter, guildId, opponent, replyMethod, settings = {}, opts = {}) {
  const meta = MINIGAME_TYPE_MAP.xo || { emoji: '❌⭕', defaultReward: 70 };
  const rewardCoins = getXoReward(settings);
  const botMode = !opponent || !!opponent.bot;
  const xId = starter.id;
  const xName = starter.username || t(guildId, 'game.xo.default_player1');
  const oId = botMode ? (channel.client?.user?.id || 'bot') : opponent.id;
  const oName = botMode ? t(guildId, 'game.xo.bot_name') : (opponent.username || t(guildId, 'game.xo.default_player2'));
  const token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const board = Array(9).fill(null);
  const lines = [
    [0, 1, 2], [3, 4, 5], [6, 7, 8],
    [0, 3, 6], [1, 4, 7], [2, 5, 8],
    [0, 4, 8], [2, 4, 6]
  ];
  let turn = 'X';
  let finished = false;

  function checkResult() {
    for (const [a, b, c] of lines) {
      if (board[a] && board[a] === board[b] && board[a] === board[c]) {
        return { winner: board[a], line: [a, b, c] };
      }
    }
    if (board.every(Boolean)) return { draw: true };
    return null;
  }

  function buildRows(disabledAll = false) {
    const rows = [];
    for (let r = 0; r < 3; r++) {
      const row = new ActionRowBuilder();
      for (let c = 0; c < 3; c++) {
        const idx = r * 3 + c;
        const val = board[idx];
        const label = val === 'X' ? '❌' : val === 'O' ? '⭕' : String(idx + 1);
        const btn = new ButtonBuilder()
          .setCustomId(`mg_xo_${token}_${idx}`)
          .setLabel(label)
          .setStyle(val === 'X' ? ButtonStyle.Danger : val === 'O' ? ButtonStyle.Primary : ButtonStyle.Secondary)
          .setDisabled(disabledAll || finished || !!val);
        row.addComponents(btn);
      }
      rows.push(row);
    }
    return rows;
  }

  function buildEmbed(title, extra, disabled = false) {
    const playerLine = botMode
      ? t(guildId, 'game.xo.player_line_bot', { xId, xName, botName: oName })
      : t(guildId, 'game.xo.player_line_member', { xId, xName, oId, oName });
    let statusLine;
    if (finished || disabled) statusLine = extra || t(guildId, 'game.xo.ended');
    else if (turn === 'X') statusLine = t(guildId, 'game.xo.turn_x', { xId });
    else statusLine = botMode ? t(guildId, 'game.xo.turn_bot') : t(guildId, 'game.xo.turn_o', { oId });
    return new EmbedBuilder()
      .setColor(MINIGAME_COLORS.xo)
      .setTitle(title || t(guildId, 'game.xo.default_title', { emoji: meta.emoji }))
      .setDescription(`${playerLine}\n\n${statusLine}${extra ? `\n\n${extra}` : ''}`)
      .setFooter({ text: t(guildId, 'game.footer', { reward: rewardCoins, starter: xName }) + buildRoundSuffix(opts, guildId) })
      .setTimestamp();
  }

  const sent = await replyMethod({ embeds: [buildEmbed()], components: buildRows() });
  const msg = await resolveSentMessage(sent, channel);
  if (!msg) return null;
  if (opts.signal && opts.signal.aborted) {
    finished = true;
    await msg.edit({
      embeds: [buildEmbed(t(guildId, 'game.xo.stopped_title'), t(guildId, 'game.xo.stopped_desc'), true)],
      components: buildRows(true)
    }).catch(() => {});
    return null;
  }

  function findWinningMove(mark) {
    for (let i = 0; i < 9; i++) {
      if (board[i]) continue;
      board[i] = mark;
      const out = checkResult();
      board[i] = null;
      if (out && out.winner === mark) return i;
    }
    return -1;
  }

  function chooseBotMove() {
    let idx = findWinningMove('O');
    if (idx >= 0) return idx;
    idx = findWinningMove('X');
    if (idx >= 0) return idx;
    if (!board[4]) return 4;
    const corners = [0, 2, 6, 8].filter(i => !board[i]);
    if (corners.length) return corners[Math.floor(Math.random() * corners.length)];
    const empty = board.map((v, i) => v ? -1 : i).filter(i => i >= 0);
    return empty.length ? empty[Math.floor(Math.random() * empty.length)] : -1;
  }

  return new Promise((resolve) => {
    let collector = null;

    const finish = async (updatePayloadFn, winnerMark, draw, aborted = false) => {
      if (finished) return null;
      finished = true;

      let winnerId = null;
      let loserId = null;
      let winnerIsBot = false;
      let rewardLine = '';
      let result = { gameType: 'xo', winnerId: null, draw: false, points: 0 };

      if (!aborted) {
        if (draw || !winnerMark) {
          result = { gameType: 'xo', winnerId: null, draw: true, points: 0 };
          recordGameStats(guildId, xId, 'xo', { won: false, coins: 0, score: 0 });
          if (!botMode) recordGameStats(guildId, oId, 'xo', { won: false, coins: 0, score: 0 });
          rewardLine = t(guildId, 'game.xo.draw_line');
        } else {
          winnerId = winnerMark === 'X' ? xId : oId;
          loserId = winnerMark === 'X' ? oId : xId;
          winnerIsBot = botMode && winnerMark === 'O';
          let paidCoins = 0;
          if (!winnerIsBot) {
            const claim = claimReward(guildId, winnerId, rewardCoins, 'game:xo');
            paidCoins = Number(rewardCoins) > 0 && claim.paid && !claim.skipped ? Number(rewardCoins) : 0;
            rewardLine = buildRewardLine(rewardCoins, claim, guildId);
            recordGameStats(guildId, winnerId, 'xo', { won: true, coins: paidCoins, score: 1 });
          } else {
            rewardLine = t(guildId, 'game.xo.bot_win_line');
          }
          if (!(loserId === oId && botMode)) {
            recordGameStats(guildId, loserId, 'xo', { won: false, coins: 0, score: 0 });
          }
          result = { gameType: 'xo', winnerId, loserId, draw: false, points: 1 };
        }
      }

      const title = aborted ? t(guildId, 'game.xo.stopped_title')
        : (draw || !winnerMark) ? t(guildId, 'game.xo.draw_title')
        : winnerIsBot ? t(guildId, 'game.xo.bot_win_title') : t(guildId, 'game.xo.win_title');
      const extra = aborted ? t(guildId, 'game.xo.stopped_desc') : rewardLine;
      const finalEmbed = buildEmbed(title, extra, true);
      if (!aborted && winnerId && !winnerIsBot) finalEmbed.setColor('#2ecc71');

      const content = aborted ? t(guildId, 'game.xo.stopped_content')
        : (draw || !winnerMark) ? t(guildId, 'game.xo.draw_content')
        : winnerIsBot ? t(guildId, 'game.xo.bot_win_content') : t(guildId, 'game.xo.win_content', { winnerId });

      const payload = { content, embeds: [finalEmbed], components: buildRows(true) };
      await updatePayloadFn(payload).catch(async () => { await msg.edit(payload).catch(() => {}); });
      if (collector) {
        try { if (collector.ended !== true) collector.stop('finished'); } catch (e) {}
      }
      return result;
    };

    collector = msg.createMessageComponentCollector({ componentType: ComponentType.Button, time: 5 * 60 * 1000 });
    const detachAbort = attachAbort(opts.signal, collector);

    collector.on('collect', async (interaction) => {
      try {
        if (finished) {
          await interaction.deferUpdate().catch(() => {});
          return;
        }
        const uid = interaction.user.id;
        let mark = null;
        if (uid === xId) mark = 'X';
        else if (!botMode && uid === oId) mark = 'O';
        if (!mark) {
          await interaction.reply({ content: t(guildId, 'game.xo.not_yours'), flags: 64 }).catch(() => {});
          return;
        }
        if (mark !== turn) {
          await interaction.reply({ content: t(guildId, 'game.xo.not_turn'), flags: 64 }).catch(() => {});
          return;
        }
        const m = /_(\d+)$/.exec(interaction.customId || '');
        const idx = m ? Number(m[1]) : -1;
        if (idx < 0 || idx > 8 || board[idx]) {
          await interaction.reply({ content: t(guildId, 'game.xo.occupied'), flags: 64 }).catch(() => {});
          return;
        }

        board[idx] = mark;
        const outcome = checkResult();
        if (outcome) {
          const result = await finish(
            async (payload) => interaction.update(payload),
            outcome.winner || null,
            !!outcome.draw
          );
          return resolve(result);
        }

        turn = mark === 'X' ? 'O' : 'X';
        await interaction.update({ embeds: [buildEmbed()], components: buildRows() }).catch(() => {});

        if (botMode && turn === 'O' && !finished) {
          await new Promise(r => setTimeout(r, 650));
          if (finished || opts.signal?.aborted) return;
          const botIdx = chooseBotMove();
          if (botIdx < 0) return;
          board[botIdx] = 'O';
          const botOutcome = checkResult();
          if (botOutcome) {
            const result = await finish(
              async (payload) => msg.edit(payload),
              botOutcome.winner || null,
              !!botOutcome.draw
            );
            return resolve(result);
          }
          turn = 'X';
          await msg.edit({ embeds: [buildEmbed()], components: buildRows() }).catch(() => {});
        }
      } catch (e) {
        try { await finish(async (payload) => msg.edit(payload), null, false, true); } catch (ee) {}
        resolve(null);
      }
    });

    collector.on('end', async (collected, reason) => {
      detachAbort();
      if (finished) return;
      if (reason === 'finished' || reason === 'answered') return;
      if (reason === 'aborted') {
        const result = await finish(async (payload) => msg.edit(payload), null, false, true);
        return resolve(result);
      }
      const result = await finish(async (payload) => {
        const timeoutEmbed = new EmbedBuilder()
          .setColor('#e74c3c')
          .setTitle(t(guildId, 'game.timeout_title'))
          .setDescription(t(guildId, 'game.xo.timeout_desc'))
          .setTimestamp();
        return msg.edit({ content: t(guildId, 'game.xo.timeout_content'), embeds: [timeoutEmbed], components: buildRows(true) }).catch(() => {});
      }, null, false, true);
      resolve(result);
    });
  });
}

module.exports = {
  MINIGAME_TYPES,
  MINIGAME_TYPE_MAP,
  resolveMinigameType,
  getMinigameReward,
  getXoReward,
  isFeatureDisabled,
  recordGameStats,
  runMinigame,
  runXoGame
};
