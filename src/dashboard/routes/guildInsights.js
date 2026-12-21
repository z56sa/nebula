/**
 * Guild insight routes: scheduled announcements, dashboard audit log, analytics.
 * Extracted from server.js in Sprint 1 with identical behaviour.
 * All routes require guild admin permission (injected middleware).
 */
const express = require('express');

function createGuildInsightsRouter({
  client,
  database,
  rawDb,
  caseService,
  analyticsService,
  requireGuildPermission,
  apiLimiter,
  sensitiveActionLimiter,
  logAction
} = {}) {
  const router = express.Router();
  const analytics = analyticsService || require('../../services/analyticsService');
  const log = typeof logAction === 'function' ? logAction : () => {};

  // 📅 Scheduled Announcements API (dashboard-managed)
  router.get('/api/guild/:guildId/announcements', requireGuildPermission, apiLimiter, (req, res) => {
    try {
      if (!req.session?.user) return res.status(401).json({ success: false, error: 'Unauthorized' });
      const rows = typeof database.listScheduledAnnouncements === 'function'
        ? database.listScheduledAnnouncements(req.params.guildId, 100)
        : [];
      return res.json({ success: true, rows });
    } catch (e) { return res.status(500).json({ success: false, error: 'حدث خطأ داخلي' }); }
  });

  router.post('/api/guild/:guildId/announcements', requireGuildPermission, express.json(), sensitiveActionLimiter, (req, res) => {
    try {
      if (!req.session?.user) return res.status(401).json({ success: false, error: 'Unauthorized' });
      const guildId = req.params.guildId;
      const b = req.body || {};
      const channelId = String(b.channel_id || b.channelId || '').trim();
      if (!/^\d{15,22}$/.test(channelId)) return res.status(400).json({ success: false, error: 'قناة غير صالحة' });
      try {
        const _g = client?.guilds?.cache?.get(guildId);
        const _ch = _g?.channels?.cache?.get(channelId);
        if (_ch && _ch.guildId && String(_ch.guildId) !== String(guildId)) {
          return res.status(400).json({ success: false, error: 'القناة ليست من هذا السيرفر' });
        }
      } catch (e) {}
      const content = b.content ? String(b.content).slice(0, 2000) : '';
      const embed = b.embed && typeof b.embed === 'object' ? b.embed : null;
      if (!content.trim() && !embed) return res.status(400).json({ success: false, error: 'المحتوى أو الإيمبد مطلوب' });
      let when = Number(b.send_at);
      if (!Number.isFinite(when) || when <= 0) {
        const parsed = Date.parse(String(b.send_at_iso || ''));
        when = Number.isFinite(parsed) ? Math.floor(parsed / 1000) : NaN;
      }
      if (Number.isFinite(when) && when > 1e12) when = Math.floor(when / 1000);
      if (!Number.isFinite(when) || when < Math.floor(Date.now() / 1000) - 60) {
        return res.status(400).json({ success: false, error: 'وقت الإرسال غير صالح — يجب أن يكون مستقبلياً' });
      }
      const repeatRaw = String(b.repeat_interval || 'none').toLowerCase();
      const repeat = ['none', 'daily', 'weekly', 'monthly'].includes(repeatRaw) ? repeatRaw : 'none';
      const row = typeof database.createScheduledAnnouncement === 'function'
        ? database.createScheduledAnnouncement(guildId, {
            channel_id: channelId,
            content,
            embed_json: embed ? JSON.stringify(embed).slice(0, 12000) : null,
            send_at: when,
            repeat_interval: repeat,
            created_by: req.session.user.id
          })
        : null;
      if (!row) return res.status(400).json({ success: false, error: 'فشل إنشاء الإعلان' });
      log(guildId, req, 'announcement.create', String(row.id), 'channel=' + channelId + ' repeat=' + repeat);
      return res.json({ success: true, announcement: row });
    } catch (e) { return res.status(500).json({ success: false, error: 'حدث خطأ داخلي' }); }
  });

  router.delete('/api/guild/:guildId/announcements/:id', requireGuildPermission, sensitiveActionLimiter, (req, res) => {
    try {
      if (!req.session?.user) return res.status(401).json({ success: false, error: 'Unauthorized' });
      const id = parseInt(req.params.id, 10);
      if (!Number.isInteger(id) || id < 1) return res.status(400).json({ success: false, error: 'معرف غير صالح' });
      const r = typeof database.deleteScheduledAnnouncement === 'function'
        ? database.deleteScheduledAnnouncement(req.params.guildId, id)
        : { changes: 0 };
      if (!r || !r.changes) return res.status(404).json({ success: false, error: 'الإعلان غير موجود' });
      log(req.params.guildId, req, 'announcement.delete', String(id), '');
      return res.json({ success: true });
    } catch (e) { return res.status(500).json({ success: false, error: 'حدث خطأ داخلي' }); }
  });

  // 🧾 Dashboard audit log (surfaces dashboard_actions)
  router.get('/api/guild/:guildId/audit-log', requireGuildPermission, apiLimiter, (req, res) => {
    try {
      if (!req.session?.user) return res.status(401).json({ success: false, error: 'Unauthorized' });
      const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 50));
      const rows = caseService.listDashboardActions(rawDb, req.params.guildId, limit) || [];
      return res.json({ success: true, rows });
    } catch (e) { return res.status(500).json({ success: false, error: 'حدث خطأ داخلي' }); }
  });

  // 📈 Advanced analytics (guild growth snapshots + top commands)
  router.get('/api/guild/:guildId/analytics', requireGuildPermission, apiLimiter, (req, res) => {
    try {
      if (!req.session?.user) return res.status(401).json({ success: false, error: 'Unauthorized' });
      const days = Math.max(1, Math.min(90, Number(req.query.days) || 30));
      const data = analytics.getGuildAnalytics(req.params.guildId, { days });
      return res.json({ success: true, ...data });
    } catch (e) { return res.status(500).json({ success: false, error: 'حدث خطأ داخلي' }); }
  });

  return router;
}

module.exports = createGuildInsightsRouter;
module.exports.createGuildInsightsRouter = createGuildInsightsRouter;
