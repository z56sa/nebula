/**
 * Interactive moderation records center (cases dashboard).
 *
 * Everything is routed through customIds prefixed with `mcase_` so the global
 * interactionCreate handler can delegate here without touching the 100-command
 * slash limit. All component/modal handlers re-check permissions on every
 * interaction; records are append-only from the UI (no delete action exists)
 * and edits are written to an audit trail in mod_cases.edit_history.
 */
'use strict';

const {
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  StringSelectMenuBuilder, UserSelectMenuBuilder,
  ModalBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const ms = require('ms');
const db = require('../database');
const caseService = require('./caseService');
const { resolveAccess } = require('./modAccess');
const { getGuildLang, t } = require('../utils/lang');
const E = require('../utils/emojis');

const ACTIONS = ['timeout', 'ban', 'kick', 'warn', 'unban', 'note'];
const ACTION_COLORS = {
  warn: '#f39c12', timeout: '#e67e22', kick: '#e67e22',
  ban: '#e74c3c', unban: '#2ecc71', note: '#8b5cf6',
};
const PAGE_SIZE = 8;

function actionLabel(lang, action) {
  return t(lang, 'moderation.cases.action_' + action) || String(action || '—');
}

function truncate(value, max) {
  const s = String(value == null ? '' : value);
  return s.length > max ? s.slice(0, Math.max(0, max - 1)) + '…' : s;
}

function unix(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : Math.floor(Date.now() / 1000);
}

function formatDuration(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  if (!s) return '';
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return d + 'd' + (h ? ' ' + h + 'h' : '');
  if (h) return h + 'h' + (m ? ' ' + m + 'm' : '');
  return Math.max(1, m) + 'm';
}

function durationText(c) {
  if (!c) return '';
  if (c.duration) return String(c.duration);
  if (Number(c.duration_seconds) > 0) return formatDuration(c.duration_seconds);
  return '';
}

function targetLabel(c) {
  const tag = c && c.target_tag ? '**' + String(c.target_tag) + '** ' : '';
  return tag + '<@' + String(c && c.target_id) + '> (`' + String(c && c.target_id) + '`)';
}

function moderatorLabel(c) {
  if (!c || !c.moderator_id) return '—';
  if (String(c.moderator_id) === 'AUTO') return '**AUTO**';
  const tag = c.moderator_tag ? '**' + String(c.moderator_tag) + '** ' : '';
  return tag + '<@' + String(c.moderator_id) + '>';
}

function caseListLine(lang, c) {
  const target = c.target_tag
    ? '**' + String(c.target_tag) + '** <@' + c.target_id + '>'
    : '<@' + c.target_id + '>';
  const parts = [
    '**#' + c.case_no + '**',
    actionLabel(lang, c.action),
    target,
    '<t:' + unix(c.created_at) + ':R>',
  ];
  const dur = durationText(c);
  if (dur) parts.push(E.clock + ' ' + dur);
  parts.push(t(lang, 'moderation.ui.mod_short', { mod: String(c.moderator_id) === 'AUTO' ? 'AUTO' : '<@' + c.moderator_id + '>' }));
  return parts.join(' · ') + '\n' + t(lang, 'moderation.ui.reason_short', { reason: truncate(c.reason || '—', 180) });
}

function settingsOf(guildId) {
  try { return db.getGuildSettings(guildId) || {}; } catch (e) { return {}; }
}

function accessOf(member, guildId) {
  return resolveAccess(member, settingsOf(guildId));
}

async function safeReply(interaction, payload, ephemeral = true) {
  const body = Object.assign({}, payload);
  if (ephemeral && body.flags == null) body.flags = 64;
  try {
    if (interaction.deferred || interaction.replied) return await interaction.followUp(body);
    return await interaction.reply(body);
  } catch (e) { return null; }
}

async function safeUpdate(interaction, payload) {
  try {
    if (typeof interaction.update === 'function') return await interaction.update(payload);
  } catch (e) {}
  return safeReply(interaction, payload);
}

function button(customId, label, style, emoji, disabled = false) {
  const b = new ButtonBuilder()
    .setCustomId(customId)
    .setLabel(truncate(label, 80))
    .setStyle(style)
    .setDisabled(!!disabled);
  if (emoji) { try { b.setEmoji(emoji); } catch (e) {} }
  return b;
}

function navRow(lang, prefix, page, pages) {
  return new ActionRowBuilder().addComponents(
    button(prefix + ':' + Math.max(0, page - 1), t(lang, 'moderation.ui.btn_prev'), ButtonStyle.Secondary, E.minus, page <= 0),
    button(prefix + ':' + page, t(lang, 'moderation.ui.btn_refresh'), ButtonStyle.Secondary, E.search, false),
    button(prefix + ':' + Math.min(pages - 1, page + 1), t(lang, 'moderation.ui.btn_next'), ButtonStyle.Secondary, E.plus, page >= pages - 1),
  );
}

/* ============================ payload builders ============================ */

function panelPayload(lang, guildId, access) {
  const stats = caseService.statsForGuild(db.db, guildId);
  const all = stats.all || { total: 0, byAction: {} };
  const by = all.byAction || {};
  const counts = ACTIONS.map(a => actionLabel(lang, a) + ': `' + (by[a] || 0) + '`').join(' · ');
  const embed = new EmbedBuilder()
    .setColor('#8b5cf6')
    .setTitle(t(lang, 'moderation.ui.panel_title'))
    .setDescription(t(lang, 'moderation.ui.panel_desc'))
    .addFields(
      { name: t(lang, 'moderation.ui.total_cases'), value: '`' + (all.total || 0) + '`', inline: true },
      { name: t(lang, 'moderation.ui.field_breakdown'), value: counts.slice(0, 1024), inline: false },
    )
    .setFooter({ text: t(lang, 'moderation.ui.panel_footer') })
    .setTimestamp();

  const row1 = new ActionRowBuilder().addComponents(
    button('mcase_stats', t(lang, 'moderation.ui.btn_stats'), ButtonStyle.Primary, E.stats),
    button('mcase_search', t(lang, 'moderation.ui.btn_search'), ButtonStyle.Secondary, E.search),
    button('mcase_browse:all:0', t(lang, 'moderation.ui.btn_browse'), ButtonStyle.Secondary, E.logs),
  );
  const row2 = new ActionRowBuilder().addComponents(
    button('mcase_new', t(lang, 'moderation.ui.btn_new'), ButtonStyle.Success, E.plus),
    button('mcase_new_note', t(lang, 'moderation.ui.btn_note'), ButtonStyle.Secondary, E.edit),
    button('mcase_staff', t(lang, 'moderation.ui.btn_staff'), ButtonStyle.Secondary, E.members),
  );
  return { embeds: [embed], components: [row1, row2] };
}

function statsPayload(lang, guildId) {
  const stats = caseService.statsForGuild(db.db, guildId, { days: 7 });
  const all = stats.all || { total: 0, byAction: {} };
  const week = stats.period || { total: 0, byAction: {} };
  const line = (obj) => ACTIONS.map(a => actionLabel(lang, a) + ': `' + (obj.byAction[a] || 0) + '`').join(' · ');
  const latest = caseService.latestCases(db.db, guildId, 5);
  const latestText = latest.length
    ? latest.map(c => caseListLine(lang, c)).join('\n\n')
    : t(lang, 'moderation.ui.browse_empty');

  const embed = new EmbedBuilder()
    .setColor('#8b5cf6')
    .setTitle(t(lang, 'moderation.ui.stats_title'))
    .setDescription(t(lang, 'moderation.ui.stats_desc'))
    .addFields(
      { name: t(lang, 'moderation.ui.field_all_time'), value: (line(all) + '\n' + t(lang, 'moderation.ui.total_cases') + ': `' + (all.total || 0) + '`').slice(0, 1024) },
      { name: t(lang, 'moderation.ui.field_last_7'), value: (line(week) + '\n' + t(lang, 'moderation.ui.total_cases') + ': `' + (week.total || 0) + '`').slice(0, 1024) },
      { name: t(lang, 'moderation.ui.field_latest'), value: latestText.slice(0, 1024) },
    )
    .setTimestamp();

  const row = new ActionRowBuilder().addComponents(
    button('mcase_panel', t(lang, 'moderation.ui.btn_back'), ButtonStyle.Secondary, E.home),
    button('mcase_stats', t(lang, 'moderation.ui.btn_refresh'), ButtonStyle.Primary, E.stats),
    button('mcase_staff', t(lang, 'moderation.ui.btn_staff'), ButtonStyle.Secondary, E.members),
  );
  return { embeds: [embed], components: [row] };
}

function staffPayload(lang, guildId) {
  const rows = caseService.staffStats(db.db, guildId, { limit: 15 });
  const embed = new EmbedBuilder()
    .setColor('#8b5cf6')
    .setTitle(t(lang, 'moderation.ui.staff_title'))
    .setDescription(t(lang, 'moderation.ui.staff_desc'));

  if (!rows.length) {
    embed.addFields({ name: t(lang, 'moderation.ui.field_staff'), value: t(lang, 'moderation.ui.staff_empty') });
  } else {
    const lines = rows.map(r => {
      const who = String(r.moderator_id) === 'AUTO'
        ? '**AUTO**'
        : (r.moderator_tag ? '**' + String(r.moderator_tag) + '** ' : '') + '<@' + r.moderator_id + '>';
      const breakdown = ACTIONS.map(a => {
        const key = { timeout: 'timeouts', ban: 'bans', kick: 'kicks', warn: 'warns', unban: 'unbans', note: 'notes' }[a];
        return actionLabel(lang, a) + ': `' + (Number(r[key]) || 0) + '`';
      }).join(' · ');
      return who + ' — `' + (Number(r.total) || 0) + '`\n' + breakdown;
    });
    embed.addFields({ name: t(lang, 'moderation.ui.field_staff'), value: truncate(lines.join('\n\n'), 1024) });
  }

  const row = new ActionRowBuilder().addComponents(
    button('mcase_panel', t(lang, 'moderation.ui.btn_back'), ButtonStyle.Secondary, E.home),
    button('mcase_stats', t(lang, 'moderation.ui.btn_stats'), ButtonStyle.Primary, E.stats),
    button('mcase_staff', t(lang, 'moderation.ui.btn_refresh'), ButtonStyle.Secondary, E.members),
  );
  return { embeds: [embed], components: [row] };
}

function browsePayload(lang, guildId, filter, page) {
  const f = ACTIONS.includes(filter) ? filter : 'all';
  const requested = Math.max(0, Number(page) || 0);
  const opts = { limit: PAGE_SIZE, offset: requested * PAGE_SIZE };
  if (f !== 'all') opts.action = f;
  const result = caseService.listCases(db.db, guildId, opts);
  const total = Number(result.total) || 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const current = Math.min(requested, pages - 1);
  const rows = current === requested
    ? result.rows
    : caseService.listCases(db.db, guildId, Object.assign({}, opts, { offset: current * PAGE_SIZE })).rows;

  const embed = new EmbedBuilder()
    .setColor(ACTION_COLORS[f] || '#8b5cf6')
    .setTitle(t(lang, 'moderation.ui.browse_title'))
    .setDescription(rows.length ? rows.map(c => caseListLine(lang, c)).join('\n\n').slice(0, 4096) : t(lang, 'moderation.ui.browse_empty'))
    .setFooter({ text: t(lang, 'moderation.ui.browse_footer', { page: current + 1, pages, total }) })
    .setTimestamp();

  const menu = new StringSelectMenuBuilder()
    .setCustomId('mcase_filter')
    .setPlaceholder(t(lang, 'moderation.ui.filter_placeholder'));
  menu.addOptions({ label: t(lang, 'moderation.ui.filter_all'), value: 'all', default: f === 'all' });
  for (const a of ACTIONS) {
    menu.addOptions({ label: truncate(actionLabel(lang, a), 100), value: a, default: f === a });
  }
  const row1 = new ActionRowBuilder().addComponents(menu);
  const row2 = navRow(lang, 'mcase_browse:' + f, current, pages);
  return { embeds: [embed], components: [row1, row2] };
}

function historyPayload(lang, guildId, targetId, targetTag, page, access) {
  const requested = Math.max(0, Number(page) || 0);
  let result = caseService.listCases(db.db, guildId, { targetId: String(targetId), limit: PAGE_SIZE, offset: requested * PAGE_SIZE });
  const total = Number(result.total) || 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const current = Math.min(requested, pages - 1);
  if (current !== requested) {
    result = caseService.listCases(db.db, guildId, { targetId: String(targetId), limit: PAGE_SIZE, offset: current * PAGE_SIZE });
  }
  const rows = result.rows;
  const tag = targetTag || (rows[0] && rows[0].target_tag) || null;
  const who = (tag ? '**' + String(tag) + '** ' : '') + '<@' + String(targetId) + '> (`' + String(targetId) + '`)';

  const embed = new EmbedBuilder()
    .setColor('#8b5cf6')
    .setTitle(t(lang, 'moderation.ui.history_title', { member: truncate(tag || String(targetId), 80) }))
    .setDescription(rows.length
      ? who + '\n\n' + rows.map(c => caseListLine(lang, c)).join('\n\n').slice(0, 3800)
      : t(lang, 'moderation.ui.history_empty', { member: who }))
    .setFooter({ text: t(lang, 'moderation.ui.history_footer', { page: current + 1, pages, total }) })
    .setTimestamp();

  const components = [];
  const menu = new StringSelectMenuBuilder()
    .setCustomId('mcase_histcase:' + targetId + ':' + current)
    .setPlaceholder(t(lang, 'moderation.ui.history_pick'));
  for (const c of rows.slice(0, 25)) {
    menu.addOptions({
      label: truncate('#' + c.case_no + ' · ' + actionLabel(lang, c.action), 100),
      value: String(c.case_no),
      description: truncate(c.reason || '—', 100),
    });
  }
  if (rows.length) components.push(new ActionRowBuilder().addComponents(menu));
  components.push(navRow(lang, 'mcase_history:' + targetId, current, pages));
  if (access && access.isStaff) {
    components.push(new ActionRowBuilder().addComponents(
      button('mcase_panel', t(lang, 'moderation.ui.btn_back'), ButtonStyle.Secondary, E.home),
      button('mcase_search', t(lang, 'moderation.ui.btn_search'), ButtonStyle.Secondary, E.search),
    ));
  }
  return { embeds: [embed], components };
}

function casePayload(lang, c, access) {
  const dur = durationText(c);
  const fields = [
    { name: t(lang, 'moderation.cases.field_action'), value: actionLabel(lang, c.action), inline: true },
    { name: t(lang, 'moderation.cases.field_target'), value: targetLabel(c).slice(0, 1024), inline: true },
    { name: t(lang, 'moderation.cases.field_moderator'), value: moderatorLabel(c).slice(0, 1024), inline: true },
    { name: t(lang, 'moderation.cases.field_reason'), value: truncate(c.reason || '—', 1024) },
    { name: t(lang, 'moderation.cases.field_time'), value: '<t:' + unix(c.created_at) + ':F>\n(<t:' + unix(c.created_at) + ':R>)', inline: true },
    { name: t(lang, 'moderation.ui.case_field_duration'), value: dur || '—', inline: true },
    { name: t(lang, 'moderation.cases.field_expires'), value: c.expires_at ? '<t:' + unix(c.expires_at) + ':R>' : t(lang, 'moderation.cases.expires_never'), inline: true },
  ];
  if (c.details) fields.push({ name: t(lang, 'moderation.ui.case_field_details'), value: truncate(c.details, 1024) });
  if (c.notes) fields.push({ name: t(lang, 'moderation.cases.field_notes'), value: truncate(c.notes, 1024) });
  if (c.edit_history) fields.push({ name: t(lang, 'moderation.ui.case_field_edit_history'), value: truncate(c.edit_history, 1024) });

  const embed = new EmbedBuilder()
    .setColor(ACTION_COLORS[c.action] || '#8b5cf6')
    .setTitle(t(lang, 'moderation.cases.case_title', { no: c.case_no }))
    .addFields(fields)
    .setTimestamp(new Date(unix(c.created_at) * 1000));

  const row = new ActionRowBuilder();
  if (c.target_id) row.addComponents(button('mcase_history:' + c.target_id + ':0', t(lang, 'moderation.ui.btn_history'), ButtonStyle.Secondary, E.logs));
  if (access && access.isRecordAdmin) row.addComponents(button('mcase_case_edit:' + c.case_no, t(lang, 'moderation.ui.btn_edit'), ButtonStyle.Primary, E.edit));
  if (access && access.isStaff) row.addComponents(button('mcase_case_note:' + c.case_no, t(lang, 'moderation.ui.btn_case_note'), ButtonStyle.Secondary, E.copy));
  if (access && access.isStaff) row.addComponents(button('mcase_panel', t(lang, 'moderation.ui.btn_back'), ButtonStyle.Secondary, E.home));
  return { embeds: [embed], components: row.components.length ? [row] : [] };
}

function searchResultsPayload(lang, query, results) {
  const embed = new EmbedBuilder()
    .setColor('#8b5cf6')
    .setTitle(t(lang, 'moderation.ui.search_title', { query: truncate(query, 80) }))
    .setDescription(results.length
      ? t(lang, 'moderation.ui.search_results_desc') + '\n\n' + results.map(r => {
        const who = (r.tag ? '**' + String(r.tag) + '** ' : '') + '<@' + r.id + '> (`' + r.id + '`)';
        return t(lang, 'moderation.ui.search_result_row', { member: who, count: Number(r.count) || 0 });
      }).join('\n').slice(0, 4000)
      : t(lang, 'moderation.ui.search_no_results', { query: truncate(query, 80) }));

  const components = [];
  if (results.length) {
    const menu = new StringSelectMenuBuilder()
      .setCustomId('mcase_pick_member')
      .setPlaceholder(t(lang, 'moderation.ui.search_pick'));
    for (const r of results.slice(0, 25)) {
      menu.addOptions({
        label: truncate((r.tag || r.id) + ' · ' + r.id, 100),
        value: String(r.id),
        description: truncate(t(lang, 'moderation.ui.search_option_desc', { count: Number(r.count) || 0 }), 100),
      });
    }
    components.push(new ActionRowBuilder().addComponents(menu));
  }
  components.push(new ActionRowBuilder().addComponents(
    button('mcase_search', t(lang, 'moderation.ui.btn_search'), ButtonStyle.Primary, E.search),
    button('mcase_panel', t(lang, 'moderation.ui.btn_back'), ButtonStyle.Secondary, E.home),
  ));
  return { embeds: [embed], components };
}

function actionSelectPayload(lang) {
  const embed = new EmbedBuilder()
    .setColor('#8b5cf6')
    .setTitle(t(lang, 'moderation.ui.new_title'))
    .setDescription(t(lang, 'moderation.ui.new_choose_action'));
  const menu = new StringSelectMenuBuilder()
    .setCustomId('mcase_new_action')
    .setPlaceholder(t(lang, 'moderation.ui.new_choose_action'));
  for (const a of ACTIONS) {
    menu.addOptions({
      label: truncate(actionLabel(lang, a), 100),
      value: a,
      description: truncate(t(lang, 'moderation.ui.action_desc_' + a), 100),
    });
  }
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(menu)] };
}

function userSelectPayload(lang, customId) {
  const embed = new EmbedBuilder()
    .setColor('#8b5cf6')
    .setTitle(t(lang, 'moderation.ui.new_title'))
    .setDescription(t(lang, 'moderation.ui.new_choose_member'));
  const menu = new UserSelectMenuBuilder()
    .setCustomId(customId)
    .setPlaceholder(t(lang, 'moderation.ui.new_choose_member'))
    .setMinValues(1)
    .setMaxValues(1);
  return { embeds: [embed], components: [new ActionRowBuilder().addComponents(menu)] };
}

/* ============================== search logic ============================== */

async function findTargets(guild, query) {
  const q = String(query || '').trim();
  if (!q || !guild) return [];
  const out = new Map();
  const add = (id, tag, count) => {
    if (!id) return;
    const key = String(id);
    const prev = out.get(key);
    if (prev) {
      if (tag && !prev.tag) prev.tag = tag;
      if (count && count > prev.count) prev.count = count;
    } else {
      out.set(key, { id: key, tag: tag || null, count: Number(count) || 0 });
    }
  };

  // Historical case targets (works for members who left or were banned/kicked).
  for (const r of caseService.searchCaseTargets(db.db, guild.id, q, 15)) {
    add(r.target_id, r.target_tag, r.n);
  }

  if (/^\d{5,25}$/.test(q)) {
    const member = guild.members.cache.get(q) || await guild.members.fetch(q).catch(() => null);
    const user = member ? member.user : await guild.client.users.fetch(q).catch(() => null);
    if (user) add(user.id, user.tag, 0);
  } else {
    const lower = q.toLowerCase();
    let cached = 0;
    for (const m of guild.members.cache.values()) {
      if (!m || !m.user || m.user.bot) continue;
      const uname = String(m.user.username || '').toLowerCase();
      const gname = String(m.user.globalName || '').toLowerCase();
      const dname = String(m.displayName || '').toLowerCase();
      const tag = String(m.user.tag || '').toLowerCase();
      if (uname.includes(lower) || gname.includes(lower) || dname.includes(lower) || tag.includes(lower)) {
        add(m.user.id, m.user.tag, 0);
        cached++;
        if (cached >= 15) break;
      }
    }
    if (cached < 5) {
      try {
        const fetched = await guild.members.fetch({ query: q, limit: 15 });
        for (const m of fetched.values()) {
          if (m && m.user && !m.user.bot) add(m.user.id, m.user.tag, 0);
        }
      } catch (e) {}
    }
  }

  return Array.from(out.values()).slice(0, 25);
}

async function searchPayload(lang, guild, query) {
  const results = await findTargets(guild, query);
  if (results.length === 1) {
    const r = results[0];
    return historyPayload(lang, guild.id, r.id, r.tag, 0, { isStaff: true });
  }
  return searchResultsPayload(lang, query, results);
}

/* ============================ modal builders ============================= */

function textRow(input) {
  return new ActionRowBuilder().addComponents(input);
}

function searchModal(lang) {
  const input = new TextInputBuilder()
    .setCustomId('query')
    .setLabel(truncate(t(lang, 'moderation.ui.search_modal_label'), 45))
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(120)
    .setPlaceholder(truncate(t(lang, 'moderation.ui.search_modal_placeholder'), 100));
  return new ModalBuilder()
    .setCustomId('mcase_search_modal')
    .setTitle(truncate(t(lang, 'moderation.ui.search_modal_title'), 45))
    .addComponents(textRow(input));
}

function newRecordModal(lang, action, targetId) {
  const reason = new TextInputBuilder()
    .setCustomId('reason')
    .setLabel(truncate(t(lang, 'moderation.ui.new_reason_label'), 45))
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMaxLength(1000);
  const duration = new TextInputBuilder()
    .setCustomId('duration')
    .setLabel(truncate(t(lang, 'moderation.ui.new_duration_label'), 45))
    .setStyle(TextInputStyle.Short)
    .setRequired(false)
    .setMaxLength(32)
    .setPlaceholder(truncate(t(lang, 'moderation.ui.new_duration_placeholder'), 100));
  return new ModalBuilder()
    .setCustomId('mcase_new_modal:' + action + ':' + targetId)
    .setTitle(truncate(t(lang, 'moderation.ui.new_modal_title'), 45))
    .addComponents(textRow(reason), textRow(duration));
}

function noteModal(lang, customId, titleKey) {
  const input = new TextInputBuilder()
    .setCustomId('note')
    .setLabel(truncate(t(lang, 'moderation.ui.note_label'), 45))
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMaxLength(1000);
  return new ModalBuilder()
    .setCustomId(customId)
    .setTitle(truncate(t(lang, titleKey), 45))
    .addComponents(textRow(input));
}

function editModal(lang, c) {
  const input = new TextInputBuilder()
    .setCustomId('reason')
    .setLabel(truncate(t(lang, 'moderation.ui.edit_reason_label'), 45))
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMaxLength(1000);
  if (c && c.reason) { try { input.setValue(String(c.reason).slice(0, 1000)); } catch (e) {} }
  return new ModalBuilder()
    .setCustomId('mcase_edit_modal:' + c.case_no)
    .setTitle(truncate(t(lang, 'moderation.ui.edit_modal_title', { no: c.case_no }), 45))
    .addComponents(textRow(input));
}

/* ============================ record creation ============================ */

async function resolveTargetUser(guild, targetId) {
  const id = String(targetId || '').trim();
  if (!id) return { user: null, tag: null };
  const member = guild.members.cache.get(id) || await guild.members.fetch(id).catch(() => null);
  const user = member ? member.user : await guild.client.users.fetch(id).catch(() => null);
  return { user, tag: user ? user.tag : null };
}

async function createRecordFromModal(interaction, lang, action, targetId) {
  const reason = String(interaction.fields.getTextInputValue('reason') || '').trim();
  const rawDuration = String(interaction.fields.getTextInputValue('duration') || '').trim();
  if (!reason) return safeReply(interaction, { content: t(lang, 'moderation.ui.reason_required') });

  let durationStr = null;
  let durationSeconds = 0;
  let expiresAt = null;
  if (action === 'timeout' || action === 'ban') {
    if (rawDuration) {
      const parsed = ms(rawDuration);
      const maxMs = action === 'timeout' ? 28 * 24 * 60 * 60 * 1000 : 24 * 24 * 60 * 60 * 1000;
      if (!parsed || parsed < 5000 || parsed > maxMs) {
        return safeReply(interaction, { content: t(lang, 'moderation.ui.bad_duration') });
      }
      durationStr = rawDuration;
      durationSeconds = Math.floor(parsed / 1000);
      expiresAt = Math.floor((Date.now() + parsed) / 1000);
    } else if (action === 'timeout') {
      return safeReply(interaction, { content: t(lang, 'moderation.ui.duration_required') });
    }
  }

  const { tag } = await resolveTargetUser(interaction.guild, targetId);
  const created = caseService.recordCase(db.db, {
    guildId: interaction.guildId,
    action,
    targetId,
    moderatorId: interaction.user.id,
    moderatorTag: interaction.user.tag,
    targetTag: tag,
    reason,
    details: action === 'note' ? 'member-note' : null,
    duration: durationStr,
    durationSeconds,
    expiresAt,
    settings: settingsOf(interaction.guildId),
  });
  if (!created) return safeReply(interaction, { content: t(lang, 'moderation.ui.new_failed') });

  try {
    caseService.logDashboardAction(db.db, interaction.guildId, interaction.user.id, interaction.user.tag, 'case.create', targetId, 'case#' + created.case_no + ' action=' + action);
  } catch (e) {}

  const payload = casePayload(lang, created, accessOf(interaction.member, interaction.guildId));
  return safeReply(interaction, {
    content: t(lang, 'moderation.ui.new_saved', { no: created.case_no }),
    embeds: payload.embeds,
    components: payload.components,
  });
}

async function createMemberNote(interaction, lang, targetId) {
  const note = String(interaction.fields.getTextInputValue('note') || '').trim();
  if (!note) return safeReply(interaction, { content: t(lang, 'moderation.ui.note_required') });
  const { tag } = await resolveTargetUser(interaction.guild, targetId);
  const created = caseService.recordCase(db.db, {
    guildId: interaction.guildId,
    action: 'note',
    targetId,
    moderatorId: interaction.user.id,
    moderatorTag: interaction.user.tag,
    targetTag: tag,
    reason: note,
    details: 'member-note',
    settings: settingsOf(interaction.guildId),
  });
  if (!created) return safeReply(interaction, { content: t(lang, 'moderation.ui.note_failed') });
  const payload = casePayload(lang, created, accessOf(interaction.member, interaction.guildId));
  return safeReply(interaction, {
    content: t(lang, 'moderation.ui.note_saved', { no: created.case_no }),
    embeds: payload.embeds,
    components: payload.components,
  });
}

/* ============================ interaction router ========================= */

async function requireStaff(interaction, lang) {
  const access = accessOf(interaction.member, interaction.guildId);
  if (!access.isStaff) {
    await safeReply(interaction, { content: t(lang, 'moderation.ui.no_access') });
    return null;
  }
  return access;
}

async function requireRecordAdmin(interaction, lang) {
  const access = accessOf(interaction.member, interaction.guildId);
  if (!access.isRecordAdmin) {
    await safeReply(interaction, { content: t(lang, 'moderation.ui.permission_edit_only') });
    return null;
  }
  return access;
}

async function handleInteraction(interaction) {
  const customId = String(interaction.customId || '');
  if (!customId.startsWith('mcase_')) return false;
  if (!interaction.guildId) {
    await safeReply(interaction, { content: t('EN', 'moderation.ui.guild_only') });
    return true;
  }
  const lang = getGuildLang(interaction.guildId);

  try {
    /* ------------------------------ buttons ------------------------------ */
    if (interaction.isButton()) {
      const [root, arg1, arg2] = customId.split(':');

      if (root === 'mcase_panel') {
        const access = await requireStaff(interaction, lang);
        if (!access) return true;
        return await safeUpdate(interaction, panelPayload(lang, interaction.guildId, access)), true;
      }
      if (root === 'mcase_stats') {
        if (!await requireStaff(interaction, lang)) return true;
        return await safeUpdate(interaction, statsPayload(lang, interaction.guildId)), true;
      }
      if (root === 'mcase_staff') {
        if (!await requireStaff(interaction, lang)) return true;
        return await safeUpdate(interaction, staffPayload(lang, interaction.guildId)), true;
      }
      if (root === 'mcase_browse') {
        if (!await requireStaff(interaction, lang)) return true;
        return await safeUpdate(interaction, browsePayload(lang, interaction.guildId, arg1, Number(arg2) || 0)), true;
      }
      if (root === 'mcase_history') {
        const access = accessOf(interaction.member, interaction.guildId);
        const targetId = String(arg1 || '');
        if (!access.isStaff && interaction.user.id !== targetId) {
          await safeReply(interaction, { content: t(lang, 'moderation.ui.no_access') });
          return true;
        }
        return await safeUpdate(interaction, historyPayload(lang, interaction.guildId, targetId, null, Number(arg2) || 0, access)), true;
      }
      if (root === 'mcase_case') {
        const c = caseService.getCase(db.db, interaction.guildId, Number(arg1));
        if (!c) { await safeReply(interaction, { content: t(lang, 'moderation.ui.case_not_found', { no: arg1 }) }); return true; }
        const access = accessOf(interaction.member, interaction.guildId);
        if (!access.isStaff && interaction.user.id !== String(c.target_id)) {
          await safeReply(interaction, { content: t(lang, 'moderation.ui.no_access') });
          return true;
        }
        return await safeUpdate(interaction, casePayload(lang, c, access)), true;
      }
      if (root === 'mcase_case_edit') {
        const access = await requireRecordAdmin(interaction, lang);
        if (!access) return true;
        const c = caseService.getCase(db.db, interaction.guildId, Number(arg1));
        if (!c) { await safeReply(interaction, { content: t(lang, 'moderation.ui.case_not_found', { no: arg1 }) }); return true; }
        try { await interaction.showModal(editModal(lang, c)); } catch (e) { await safeReply(interaction, { content: t(lang, 'moderation.ui.edit_failed') }); }
        return true;
      }
      if (root === 'mcase_case_note') {
        if (!await requireStaff(interaction, lang)) return true;
        const c = caseService.getCase(db.db, interaction.guildId, Number(arg1));
        if (!c) { await safeReply(interaction, { content: t(lang, 'moderation.ui.case_not_found', { no: arg1 }) }); return true; }
        try { await interaction.showModal(noteModal(lang, 'mcase_note_modal:' + c.case_no, 'moderation.ui.note_modal_title')); } catch (e) { await safeReply(interaction, { content: t(lang, 'moderation.ui.note_failed') }); }
        return true;
      }
      if (root === 'mcase_search') {
        if (!await requireStaff(interaction, lang)) return true;
        try { await interaction.showModal(searchModal(lang)); } catch (e) { await safeReply(interaction, { content: t(lang, 'moderation.ui.search_no_results', { query: '' }) }); }
        return true;
      }
      if (root === 'mcase_new') {
        if (!await requireStaff(interaction, lang)) return true;
        await safeReply(interaction, actionSelectPayload(lang));
        return true;
      }
      if (root === 'mcase_new_note') {
        if (!await requireStaff(interaction, lang)) return true;
        await safeReply(interaction, userSelectPayload(lang, 'mcase_note_user'));
        return true;
      }
      return true;
    }

    /* --------------------------- select menus --------------------------- */
    if (interaction.isStringSelectMenu()) {
      if (customId === 'mcase_filter') {
        if (!await requireStaff(interaction, lang)) return true;
        const filter = interaction.values[0] || 'all';
        return await safeUpdate(interaction, browsePayload(lang, interaction.guildId, filter, 0)), true;
      }
      if (customId === 'mcase_new_action') {
        if (!await requireStaff(interaction, lang)) return true;
        const action = interaction.values[0];
        if (!ACTIONS.includes(action)) return true;
        return await safeUpdate(interaction, userSelectPayload(lang, 'mcase_new_target:' + action)), true;
      }
      if (customId.startsWith('mcase_pick_member')) {
        if (!await requireStaff(interaction, lang)) return true;
        const targetId = interaction.values[0];
        return await safeUpdate(interaction, historyPayload(lang, interaction.guildId, targetId, null, 0, accessOf(interaction.member, interaction.guildId))), true;
      }
      if (customId.startsWith('mcase_histcase')) {
        const access = accessOf(interaction.member, interaction.guildId);
        const targetId = customId.split(':')[1] || '';
        if (!access.isStaff && interaction.user.id !== targetId) {
          await safeReply(interaction, { content: t(lang, 'moderation.ui.no_access') });
          return true;
        }
        const c = caseService.getCase(db.db, interaction.guildId, Number(interaction.values[0]));
        if (!c) { await safeReply(interaction, { content: t(lang, 'moderation.ui.case_not_found', { no: interaction.values[0] }) }); return true; }
        return await safeUpdate(interaction, casePayload(lang, c, access)), true;
      }
      return true;
    }

    if (interaction.isUserSelectMenu()) {
      if (customId.startsWith('mcase_new_target:')) {
        if (!await requireStaff(interaction, lang)) return true;
        const action = customId.split(':')[1];
        const targetId = interaction.values[0];
        if (!ACTIONS.includes(action) || !targetId) return true;
        try { await interaction.showModal(newRecordModal(lang, action, targetId)); } catch (e) { await safeReply(interaction, { content: t(lang, 'moderation.ui.new_failed') }); }
        return true;
      }
      if (customId === 'mcase_note_user') {
        if (!await requireStaff(interaction, lang)) return true;
        const targetId = interaction.values[0];
        if (!targetId) return true;
        try { await interaction.showModal(noteModal(lang, 'mcase_note_modal_user:' + targetId, 'moderation.ui.note_modal_title')); } catch (e) { await safeReply(interaction, { content: t(lang, 'moderation.ui.note_failed') }); }
        return true;
      }
      return true;
    }

    /* ------------------------------ modals ------------------------------ */
    if (interaction.isModalSubmit()) {
      if (customId === 'mcase_search_modal') {
        if (!await requireStaff(interaction, lang)) return true;
        const query = String(interaction.fields.getTextInputValue('query') || '').trim();
        if (!query) { await safeReply(interaction, { content: t(lang, 'moderation.ui.search_modal_placeholder') }); return true; }
        await safeReply(interaction, await searchPayload(lang, interaction.guild, query));
        return true;
      }
      if (customId.startsWith('mcase_new_modal:')) {
        if (!await requireStaff(interaction, lang)) return true;
        const parts = customId.split(':');
        const action = parts[1];
        const targetId = parts[2];
        if (!ACTIONS.includes(action) || !/^\d{5,25}$/.test(String(targetId || ''))) {
          await safeReply(interaction, { content: t(lang, 'moderation.ui.target_not_found') });
          return true;
        }
        await createRecordFromModal(interaction, lang, action, targetId);
        return true;
      }
      if (customId.startsWith('mcase_note_modal_user:')) {
        if (!await requireStaff(interaction, lang)) return true;
        await createMemberNote(interaction, lang, customId.split(':')[1]);
        return true;
      }
      if (customId.startsWith('mcase_note_modal:')) {
        if (!await requireStaff(interaction, lang)) return true;
        const no = Number(customId.split(':')[1]);
        const note = String(interaction.fields.getTextInputValue('note') || '').trim();
        if (!note) { await safeReply(interaction, { content: t(lang, 'moderation.ui.note_required') }); return true; }
        const updated = caseService.appendCaseNote(db.db, interaction.guildId, no, note, interaction.user.id);
        if (!updated) { await safeReply(interaction, { content: t(lang, 'moderation.ui.case_not_found', { no }) }); return true; }
        try { caseService.logDashboardAction(db.db, interaction.guildId, interaction.user.id, interaction.user.tag, 'case.note', updated.target_id, 'case#' + no); } catch (e) {}
        return await safeReply(interaction, Object.assign({ content: t(lang, 'moderation.cases.note_done', { no }) }, casePayload(lang, updated, accessOf(interaction.member, interaction.guildId)))), true;
      }
      if (customId.startsWith('mcase_edit_modal:')) {
        const access = await requireRecordAdmin(interaction, lang);
        if (!access) return true;
        const no = Number(customId.split(':')[1]);
        const reason = String(interaction.fields.getTextInputValue('reason') || '').trim();
        if (!reason) { await safeReply(interaction, { content: t(lang, 'moderation.ui.reason_required') }); return true; }
        const updated = caseService.editCase(db.db, interaction.guildId, no, { reason }, { id: interaction.user.id, tag: interaction.user.tag });
        if (!updated) { await safeReply(interaction, { content: t(lang, 'moderation.ui.case_not_found', { no }) }); return true; }
        try { caseService.logDashboardAction(db.db, interaction.guildId, interaction.user.id, interaction.user.tag, 'case.edit', updated.target_id, 'case#' + no + ' reason'); } catch (e) {}
        return await safeReply(interaction, Object.assign({ content: t(lang, 'moderation.cases.edit_done', { no }) }, casePayload(lang, updated, access)), true);
      }
      return true;
    }

    return true;
  } catch (err) {
    try {
      await safeReply(interaction, { content: t(lang, 'moderation.ui.unexpected') });
    } catch (e) {}
    return true;
  }
}

/* ============================ public helpers ============================ */

async function openPanel(interaction, lang) {
  const access = await requireStaff(interaction, lang);
  if (!access) return;
  return safeReply(interaction, panelPayload(lang, interaction.guildId, access));
}

async function openSearch(interaction, query, lang) {
  if (!await requireStaff(interaction, lang)) return;
  const q = String(query || '').trim();
  if (!q) return safeReply(interaction, { content: t(lang, 'moderation.ui.search_usage') });
  return safeReply(interaction, await searchPayload(lang, interaction.guild, q));
}

async function sendPanel(message, lang) {
  const access = accessOf(message.member, message.guild.id);
  if (!access.isStaff) return message.reply(t(lang, 'moderation.ui.no_access')).catch(() => {});
  return message.reply(panelPayload(lang, message.guild.id, access)).catch(() => {});
}

async function sendSearch(message, query, lang) {
  const access = accessOf(message.member, message.guild.id);
  if (!access.isStaff) return message.reply(t(lang, 'moderation.ui.no_access')).catch(() => {});
  const q = String(query || '').trim();
  if (!q) return message.reply(t(lang, 'moderation.ui.search_usage')).catch(() => {});
  return message.reply(await searchPayload(lang, message.guild, q)).catch(() => {});
}

module.exports = {
  ACTIONS,
  handleInteraction,
  panelPayload,
  statsPayload,
  staffPayload,
  browsePayload,
  historyPayload,
  casePayload,
  searchPayload,
  openPanel,
  openSearch,
  sendPanel,
  sendSearch,
  createMemberNote,
  actionLabel,
  durationText,
  targetLabel,
  moderatorLabel,
};
