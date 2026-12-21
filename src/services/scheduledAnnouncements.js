/**
 * Scheduled announcements: sends queued guild messages/embeds at their scheduled time.
 * Supports one-off and repeating (daily/weekly/monthly) announcements.
 */
const { EmbedBuilder } = require('discord.js');
const metrics = require('../utils/metrics');
const logger = require('../utils/logger');

let _timer = null;
let _client = null;
let _lastTick = null;
let _sent = 0;
let _failed = 0;

const REPEAT_SECONDS = {
  daily: 24 * 60 * 60,
  weekly: 7 * 24 * 60 * 60,
  monthly: 30 * 24 * 60 * 60
};

function _intervalMs() {
  const n = Number(process.env.ANNOUNCEMENTS_TICK_MS);
  return Number.isFinite(n) && n >= 5000 ? n : 30000;
}

function buildEmbed(embedJson) {
  if (!embedJson) return null;
  let data = embedJson;
  if (typeof data === 'string') {
    try { data = JSON.parse(data); } catch { return null; }
  }
  if (!data || typeof data !== 'object') return null;
  const e = new EmbedBuilder();
  try {
    if (data.title) e.setTitle(String(data.title).slice(0, 256));
    if (data.description) e.setDescription(String(data.description).slice(0, 4096));
    if (data.color !== undefined && data.color !== null && data.color !== '') {
      const n = Number(data.color);
      if (Number.isFinite(n)) e.setColor(n);
      else if (/^#[0-9a-fA-F]{6}$/.test(String(data.color))) e.setColor(String(data.color));
    }
    if (data.url) { try { e.setURL(String(data.url)); } catch {} }
    if (data.image) { try { e.setImage(String(data.image)); } catch {} }
    if (data.thumbnail) { try { e.setThumbnail(String(data.thumbnail)); } catch {} }
    if (data.footer && data.footer.text) {
      const f = { text: String(data.footer.text).slice(0, 2048) };
      if (data.footer.icon_url) f.iconURL = String(data.footer.icon_url);
      try { e.setFooter(f); } catch {}
    }
    if (data.author && data.author.name) {
      const a = { name: String(data.author.name).slice(0, 256) };
      if (data.author.icon_url) a.iconURL = String(data.author.icon_url);
      try { e.setAuthor(a); } catch {}
    }
    if (Array.isArray(data.fields)) {
      for (const f of data.fields.slice(0, 25)) {
        if (!f || !f.name || !f.value) continue;
        try { e.addFields({ name: String(f.name).slice(0, 256), value: String(f.value).slice(0, 1024), inline: !!f.inline }); } catch {}
      }
    }
    e.setTimestamp();
    return e;
  } catch {
    return null;
  }
}

function nextSendAt(row) {
  const repeat = String(row.repeat_interval || 'none').toLowerCase();
  const step = REPEAT_SECONDS[repeat];
  if (!step) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  let next = Number(row.send_at || nowSec) + step;
  while (next <= nowSec) next += step;
  return next;
}

async function _tick(client, deps = {}) {
  const database = deps.database || require('../database');
  const now = typeof deps.now === 'number' ? deps.now : Date.now();
  const nowSec = Math.floor(now / 1000);
  const rows = typeof database.getDueScheduledAnnouncements === 'function'
    ? database.getDueScheduledAnnouncements(nowSec, 20)
    : [];
  const summary = { checked: rows.length, sent: 0, failed: 0, rescheduled: 0 };
  _lastTick = now;

  for (const row of rows || []) {
    const attempts = Number(row.attempts || 0);
    try {
      const guild = client && client.guilds && client.guilds.cache ? client.guilds.cache.get(row.guild_id) : null;
      if (!guild) throw new Error('guild unavailable');
      let channel = guild.channels && guild.channels.cache ? guild.channels.cache.get(row.channel_id) : null;
      if (!channel && guild.channels && typeof guild.channels.fetch === 'function') {
        channel = await guild.channels.fetch(row.channel_id).catch(() => null);
      }
      if (!channel || typeof channel.send !== 'function') throw new Error('channel unavailable');

      const payload = { allowedMentions: { parse: ['users', 'roles'] } };
      if (row.content) payload.content = String(row.content).slice(0, 2000);
      const embed = buildEmbed(row.embed_json);
      if (embed) payload.embeds = [embed];
      if (!payload.content && !payload.embeds) throw new Error('empty announcement');

      await channel.send(payload);
      const next = nextSendAt(row);
      if (typeof database.updateScheduledAnnouncement === 'function') {
        if (next) {
          database.updateScheduledAnnouncement(row.id, {
            status: 'pending',
            send_at: next,
            attempts: 0,
            last_error: null,
            sent_at: nowSec
          });
          summary.rescheduled++;
        } else {
          database.updateScheduledAnnouncement(row.id, {
            status: 'sent',
            attempts: attempts,
            last_error: null,
            sent_at: nowSec
          });
        }
      }
      summary.sent++;
      _sent++;
      try { metrics.inc('scheduled_announcements_sent_total'); } catch {}
    } catch (err) {
      const message = String(err && err.message ? err.message : err).slice(0, 300);
      const nextAttempts = attempts + 1;
      if (typeof database.updateScheduledAnnouncement === 'function') {
        database.updateScheduledAnnouncement(row.id, {
          status: nextAttempts >= 5 ? 'failed' : 'pending',
          attempts: nextAttempts,
          last_error: message
        });
      }
      summary.failed++;
      _failed++;
      try { metrics.inc('scheduled_announcements_failed_total'); } catch {}
      logger.warn(`[Announcements] #${row.id} failed (attempt ${nextAttempts}): ${message}`);
    }
  }
  return summary;
}

function start(client) {
  _client = client || _client;
  if (_timer) return;
  _timer = setInterval(() => {
    _tick(_client).catch((e) => logger.warn('[Announcements] tick failed: ' + (e && e.message)));
  }, _intervalMs());
  if (typeof _timer.unref === 'function') _timer.unref();
  setTimeout(() => { _tick(_client).catch(() => {}); }, 10000).unref?.();
}

function stop() {
  if (_timer) clearInterval(_timer);
  _timer = null;
}

function getStatus() {
  return {
    running: !!_timer,
    intervalMs: _intervalMs(),
    lastTick: _lastTick,
    sent: _sent,
    failed: _failed
  };
}

function _resetForTests() {
  stop();
  _client = null;
  _lastTick = null;
  _sent = 0;
  _failed = 0;
}

module.exports = { start, stop, buildEmbed, nextSendAt, _tick, getStatus, _resetForTests };
