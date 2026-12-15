const E = require('../utils/emojis');
/**
 * @module reminderService
 * @description فحص دوري (كل 15 ثانية) للتذكيرات الشخصية المستحقة وإرسالها
 * في قناتها الأصلية (أو خاصاً عند تعذر الوصول للقناة)، ثم حذفها.
 */
const database = require('../database');
const { getGuildLang, t } = require('../utils/lang');

class ReminderService {
  constructor(client) {
    this.client = client;
    this._interval = null;
    this.running = false;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._tick().catch(() => {});
    this._interval = setInterval(() => this._tick().catch(() => {}), 15 * 1000);
    console.log('[ReminderService] ' + E.success + E.success + ' خدمة التذكيرات تعمل (فحص كل 15 ثانية)');
  }

  stop() {
    if (this._interval) clearInterval(this._interval);
    this.running = false;
  }

  async _tick() {
    let due = [];
    try { due = database.getDueReminders(Math.floor(Date.now() / 1000)) || []; } catch (e) { return; }
    for (const r of due) {
      let sent = false;
      try {
        const lang = getGuildLang(r.guild_id);
        const content = t(lang, 'remind.due') + '\n' +
          t(lang, 'remind.due_for', { user: '<@' + r.user_id + '>' }) + ' ' + r.message;
        let ch = this.client.channels.cache.get(r.channel_id);
        if (!ch) ch = await this.client.channels.fetch(r.channel_id).catch(() => null);
        if (ch && typeof ch.isTextBased === 'function' && ch.isTextBased()) {
          await ch.send(content);
          sent = true;
        }
        if (!sent) {
          const u = await this.client.users.fetch(r.user_id).catch(() => null);
          if (u) { await u.send(content); sent = true; }
        }
      } catch (e) { /* يُعاد المحاولة لاحقاً ما لم ينقضِ أكثر من ساعة */ }
      const overdue = Math.floor(Date.now() / 1000) - Number(r.remind_at || 0);
      if (sent || overdue > 3600) {
        try { database.deleteReminderById(r.id); } catch (e) {}
      }
    }
  }
}

module.exports = ReminderService;
