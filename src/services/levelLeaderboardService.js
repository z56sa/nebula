const E = require('../utils/emojis');
/**
 * @module levelLeaderboardService
 * @description إرسال تلقائي مجدول لمتصدري المستويات اليومي والأسبوعي.
 * يفحص كل 30 ثانية إعدادات السيرفرات المفعّلة ويرسل عند بلوغ الوقت المحدد
 * (بتوقيت المنطقة الزمنية المحفوظة في lb_timezone) مع نافذة سماح 15 دقيقة.
 */
const database = require('../database');
const caseService = require('./caseService');
const { withRetry } = require('./jobRetry');
const { isEnabled } = require('../utils/isEnabled');
const { DEFAULT_TIMEZONE, normalizeTimezone, getZonedPeriod, parseHHMM } = require('../utils/period');

const GRACE_MINUTES = 15;
const TICK_INTERVAL_MS = 30 * 1000;
const RETRY_BACKOFF_MS = 5 * 60 * 1000;

class LevelLeaderboardService {
  constructor(client) {
    this.client = client;
    this._interval = null;
    this.running = false;
    this._busy = false;
    this._processing = new Set();
    this._backoff = new Map();
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.tick().catch(() => {});
    this._interval = setInterval(() => this.tick().catch(() => {}), TICK_INTERVAL_MS);
    console.log('[LevelLeaderboardService] ' + E.success + E.success + ' خدمة جدولة نشر المتصدرين (يومي/أسبوعي) تعمل (فحص كل 30 ثانية)');
  }

  stop() {
    if (this._interval) clearInterval(this._interval);
    this._interval = null;
    this.running = false;
  }

  async tick(now = new Date()) {
    if (this._busy) return;
    this._busy = true;
    try {
      const guildIds = database.getScheduledLeaderboardGuildIds ? database.getScheduledLeaderboardGuildIds() : [];
      for (const guildId of guildIds) {
        try {
          await this.checkGuild(guildId, now);
        } catch (e) {
          console.error('[LevelLeaderboardService] guild ' + guildId + ' check failed:', e && e.message);
        }
      }
      if (this._backoff.size > 1000) {
        const ts = Date.now();
        for (const [k, until] of this._backoff) {
          if (until < ts) this._backoff.delete(k);
        }
      }
    } finally {
      this._busy = false;
    }
  }

  async _resolveGuild(guildId) {
    try {
      const cache = this.client && this.client.guilds && this.client.guilds.cache;
      const guild = cache && cache.get(guildId);
      if (guild) return guild;
      if (this.client && this.client.guilds && typeof this.client.guilds.fetch === 'function') {
        return await this.client.guilds.fetch(guildId).catch(() => null);
      }
    } catch (e) {}
    return null;
  }

  async _resolveChannel(guild, channelId) {
    try {
      let ch = guild.channels && guild.channels.cache ? guild.channels.cache.get(channelId) : null;
      if (!ch && guild.channels && typeof guild.channels.fetch === 'function') {
        ch = await guild.channels.fetch(channelId).catch(() => null);
      }
      if (!ch) return null;
      if (typeof ch.isTextBased === 'function' && !ch.isTextBased()) return null;
      return ch;
    } catch (e) {
      return null;
    }
  }

  async _buildEmbed(guild, period) {
    const leaderboardCommand = require('../commands/economy/leaderboard');
    if (!leaderboardCommand || typeof leaderboardCommand.buildPeriodEmbed !== 'function') {
      throw new Error('leaderboard buildPeriodEmbed unavailable');
    }
    return leaderboardCommand.buildPeriodEmbed(guild, period);
  }

  async checkGuild(guildId, now = new Date()) {
    const settings = database.getGuildSettings ? database.getGuildSettings(guildId) : null;
    if (!settings) return;
    if (!isEnabled(settings.leveling_enabled, false)) return;

    const tz = normalizeTimezone(settings.lb_timezone || DEFAULT_TIMEZONE);
    const period = getZonedPeriod(now, tz);
    const due = [];

    if (isEnabled(settings.lb_daily_enabled, false)) {
      const sched = parseHHMM(settings.lb_daily_time);
      const channelId = String(settings.lb_daily_channel || '').trim();
      const lastSent = String(settings.lb_daily_last_sent || '');
      const diff = sched == null ? -1 : period.minutes - sched;
      if (sched != null && channelId && lastSent !== period.dayKey && diff >= 0 && diff <= GRACE_MINUTES) {
        due.push({ type: 'daily', channelId, field: 'lb_daily_last_sent' });
      }
    }

    if (isEnabled(settings.lb_weekly_enabled, false)) {
      const sched = parseHHMM(settings.lb_weekly_time);
      const channelId = String(settings.lb_weekly_channel || '').trim();
      const lastSent = String(settings.lb_weekly_last_sent || '');
      const wdRaw = Number(settings.lb_weekly_day);
      const targetDay = Number.isInteger(wdRaw) && wdRaw >= 0 && wdRaw <= 6 ? wdRaw : 6;
      const diff = sched == null ? -1 : period.minutes - sched;
      if (sched != null && channelId && period.weekday === targetDay && lastSent !== period.dayKey && diff >= 0 && diff <= GRACE_MINUTES) {
        due.push({ type: 'weekly', channelId, field: 'lb_weekly_last_sent' });
      }
    }

    if (!due.length) return;

    // Group by channel so daily + weekly due together are sent in a single message with both embeds.
    const byChannel = new Map();
    for (const job of due) {
      const key = guildId + '|' + job.type + '|' + period.dayKey + '|' + job.channelId;
      if (this._processing.has(key)) continue;
      const backoffUntil = this._backoff.get(key) || 0;
      if (backoffUntil > Date.now()) continue;
      job._guardKey = key;
      if (!byChannel.has(job.channelId)) byChannel.set(job.channelId, []);
      byChannel.get(job.channelId).push(job);
    }
    if (!byChannel.size) return;

    const guild = await this._resolveGuild(guildId);
    if (!guild) return;

    for (const [channelId, jobs] of byChannel) {
      for (const job of jobs) this._processing.add(job._guardKey);
      try {
        const channel = await this._resolveChannel(guild, channelId);
        if (!channel) throw new Error('target channel unavailable: ' + channelId);
        const embeds = [];
        for (const job of jobs) embeds.push(await this._buildEmbed(guild, job.type));
        await withRetry(() => channel.send({ embeds }), { tries: 3, delays: [1000, 3000] });
        for (const job of jobs) {
          try { database.setGuildSetting(guildId, job.field, period.dayKey); } catch (e) {}
          try { this._backoff.delete(job._guardKey); } catch (e) {}
        }
        console.log('[LevelLeaderboardService] Sent ' + jobs.map(j => j.type).join('+') + ' leaderboard for guild ' + guildId + ' (' + period.dayKey + ' ' + period.hour + ':' + String(period.minute).padStart(2, '0') + ' ' + tz + ')');
      } catch (e) {
        for (const job of jobs) {
          try { this._backoff.set(job._guardKey, Date.now() + RETRY_BACKOFF_MS); } catch (e2) {}
          const err = e instanceof Error ? e : new Error(String(e));
          try { caseService.logJobFailure(database.db, guildId, 'leaderboard.' + job.type, period.dayKey, err, 3); } catch (e2) {}
        }
        console.error('[LevelLeaderboardService] Send failed for guild ' + guildId + ':', e && e.message);
      } finally {
        for (const job of jobs) this._processing.delete(job._guardKey);
      }
    }
  }
}

module.exports = LevelLeaderboardService;
