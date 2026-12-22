/**
 * Sprint 2 guild extras routes: ticket archives search, canned responses,
 * per-section ticket category config, and economy extras (coin transaction
 * history + member market moderation).
 * All routes require guild admin permission (injected middleware).
 */
const express = require('express');

function createGuildExtrasRouter({
  database,
  rawDb,
  requireGuildPermission,
  apiLimiter,
  sensitiveActionLimiter,
  logAction
} = {}) {
  const router = express.Router();
  const log = typeof logAction === 'function' ? logAction : () => {};

  function _db() {
    return rawDb || database?.db || database;
  }

  // ==========================================
  // 🎫 Tickets extras
  // ==========================================
  router.get('/api/guild/:guildId/tickets/archives/search', requireGuildPermission, apiLimiter, (req, res) => {
    try {
      if (!req.session?.user) return res.status(401).json({ success: false, error: 'Unauthorized' });
      const q = String(req.query.q || '').trim().slice(0, 100);
      const limit = Math.max(1, Math.min(50, Number(req.query.limit) || 20));
      const rows = typeof database.searchTicketArchives === 'function'
        ? database.searchTicketArchives(req.params.guildId, q, limit)
        : [];
      const safeRows = (rows || []).map(r => ({
        id: r.id,
        guild_id: r.guild_id,
        channel_id: r.channel_id,
        channel_name: r.channel_name,
        user_id: r.user_id,
        category: r.category,
        claimed_by: r.claimed_by,
        closed_by: r.closed_by,
        reason: r.reason,
        created_at: r.created_at,
        closed_at: r.closed_at,
        transcript_id: r.transcript_id,
        created_at_ts: r.created_at_ts,
        has_transcript: Boolean(r.transcript_html)
      }));
      return res.json({ success: true, query: q, rows: safeRows });
    } catch (e) { return res.status(500).json({ success: false, error: 'حدث خطأ داخلي' }); }
  });

  router.get('/api/guild/:guildId/tickets/canned', requireGuildPermission, apiLimiter, (req, res) => {
    try {
      if (!req.session?.user) return res.status(401).json({ success: false, error: 'Unauthorized' });
      const rows = typeof database.getCannedResponses === 'function'
        ? database.getCannedResponses(req.params.guildId, 100)
        : [];
      return res.json({ success: true, rows });
    } catch (e) { return res.status(500).json({ success: false, error: 'حدث خطأ داخلي' }); }
  });

  router.post('/api/guild/:guildId/tickets/canned', requireGuildPermission, express.json(), sensitiveActionLimiter, (req, res) => {
    try {
      if (!req.session?.user) return res.status(401).json({ success: false, error: 'Unauthorized' });
      const title = String(req.body?.title || '').trim().slice(0, 80);
      const content = String(req.body?.content || '').trim().slice(0, 1800);
      if (!title || !content) return res.status(400).json({ success: false, error: 'العنوان والمحتوى مطلوبان' });
      const row = typeof database.addCannedResponse === 'function'
        ? database.addCannedResponse(req.params.guildId, title, content, req.session.user.id)
        : null;
      if (!row) return res.status(400).json({ success: false, error: 'فشل حفظ الرد الجاهز' });
      log(req.params.guildId, req, 'ticket.canned_add', String(row.id), 'title=' + title);
      return res.json({ success: true, canned: row });
    } catch (e) { return res.status(500).json({ success: false, error: 'حدث خطأ داخلي' }); }
  });

  router.delete('/api/guild/:guildId/tickets/canned/:id', requireGuildPermission, sensitiveActionLimiter, (req, res) => {
    try {
      if (!req.session?.user) return res.status(401).json({ success: false, error: 'Unauthorized' });
      const id = parseInt(req.params.id, 10);
      if (!Number.isInteger(id) || id < 1) return res.status(400).json({ success: false, error: 'معرف غير صالح' });
      const removed = typeof database.removeCannedResponse === 'function'
        ? database.removeCannedResponse(req.params.guildId, String(id))
        : false;
      if (!removed) return res.status(404).json({ success: false, error: 'الرد الجاهز غير موجود' });
      log(req.params.guildId, req, 'ticket.canned_remove', String(id), '');
      return res.json({ success: true });
    } catch (e) { return res.status(500).json({ success: false, error: 'حدث خطأ داخلي' }); }
  });

  router.put('/api/guild/:guildId/tickets/panels/:panelId/categories/:section', requireGuildPermission, express.json(), sensitiveActionLimiter, (req, res) => {
    try {
      if (!req.session?.user) return res.status(401).json({ success: false, error: 'Unauthorized' });
      const guildId = req.params.guildId;
      const panelId = String(req.params.panelId || '');
      const section = String(req.params.section || '');
      if (!/^cat_[1-4]$/.test(section)) return res.status(400).json({ success: false, error: 'قسم غير صالح' });
      const panel = typeof database.getTicketPanel === 'function' ? database.getTicketPanel(panelId) : null;
      if (!panel || String(panel.guild_id) !== String(guildId)) {
        return res.status(404).json({ success: false, error: 'اللوحة غير موجودة' });
      }
      let cats = {};
      if (panel.categories_json) {
        try {
          const parsed = JSON.parse(panel.categories_json);
          if (Array.isArray(parsed)) parsed.forEach((c, i) => { cats['cat_' + (i + 1)] = c || {}; });
          else if (parsed && typeof parsed === 'object') cats = parsed;
        } catch (e) { cats = {}; }
      }
      const existing = (cats[section] && typeof cats[section] === 'object') ? { ...cats[section] } : {};
      const b = req.body || {};
      if (b.role !== undefined) {
        const roleId = String(b.role || '').trim();
        if (roleId && !/^\d{15,22}$/.test(roleId)) return res.status(400).json({ success: false, error: 'رتبة غير صالحة' });
        existing.role = roleId || null;
      }
      if (b.category !== undefined) {
        const catId = String(b.category || '').trim();
        if (catId && !/^\d{15,22}$/.test(catId)) return res.status(400).json({ success: false, error: 'فئة غير صالحة' });
        existing.category = catId || null;
      }
      if (b.label !== undefined) existing.label = String(b.label || '').slice(0, 80);
      if (b.description !== undefined || b.desc !== undefined) existing.description = String(b.description !== undefined ? b.description : b.desc).slice(0, 100);
      if (b.emoji !== undefined) existing.emoji = String(b.emoji || '').slice(0, 60);
      if (b.enabled !== undefined) existing.enabled = !(b.enabled === false || b.enabled === 0 || b.enabled === '0' || b.enabled === 'false');
      if (existing.enabled === undefined) existing.enabled = true;
      cats[section] = existing;
      const ok = typeof database.updateTicketPanelCategories === 'function'
        ? database.updateTicketPanelCategories(panelId, JSON.stringify(cats))
        : false;
      if (!ok) return res.status(400).json({ success: false, error: 'فشل حفظ إعدادات القسم' });
      try {
        const arr = Object.keys(cats).sort().map(k => {
          const c = cats[k] || {};
          return {
            label: String(c.label || k),
            desc: String(c.description || c.desc || ''),
            emoji: String(c.emoji || ''),
            enabled: (c.enabled === false || c.enabled === 0 || c.enabled === '0') ? 0 : 1,
            role: c.role || '',
            category: c.category || ''
          };
        });
        if (typeof database.setGuildSetting === 'function') {
          database.setGuildSetting(guildId, 'ticket_panel_categories', JSON.stringify(arr));
        }
      } catch (e) {}
      log(guildId, req, 'ticket.category_config', panelId + ':' + section, '');
      return res.json({ success: true, section, config: existing, categories: cats });
    } catch (e) { return res.status(500).json({ success: false, error: 'حدث خطأ داخلي' }); }
  });

  // ==========================================
  // 🪙 Economy extras
  // ==========================================
  router.get('/api/guild/:guildId/economy/transactions', requireGuildPermission, apiLimiter, (req, res) => {
    try {
      if (!req.session?.user) return res.status(401).json({ success: false, error: 'Unauthorized' });
      const guildId = req.params.guildId;
      const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 25));
      const userId = String(req.query.user_id || '').trim();
      if (userId) {
        if (!/^\d{15,22}$/.test(userId)) return res.status(400).json({ success: false, error: 'معرف عضو غير صالح' });
        const rows = typeof database.getUserCoinTransactions === 'function'
          ? database.getUserCoinTransactions(userId, guildId, limit)
          : [];
        return res.json({ success: true, rows });
      }
      let rows = [];
      try {
        rows = _db().prepare('SELECT * FROM coin_transactions WHERE guild_id = ? ORDER BY id DESC LIMIT ?').all(String(guildId), limit);
      } catch (e) { rows = []; }
      return res.json({ success: true, rows });
    } catch (e) { return res.status(500).json({ success: false, error: 'حدث خطأ داخلي' }); }
  });

  router.get('/api/guild/:guildId/economy/market', requireGuildPermission, apiLimiter, (req, res) => {
    try {
      if (!req.session?.user) return res.status(401).json({ success: false, error: 'Unauthorized' });
      const statusRaw = String(req.query.status || 'active').toLowerCase();
      const status = ['active', 'sold', 'cancelled', 'all'].includes(statusRaw) ? statusRaw : 'active';
      const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 50));
      const rows = typeof database.getMarketListings === 'function'
        ? database.getMarketListings(req.params.guildId, { status, limit })
        : [];
      return res.json({ success: true, rows });
    } catch (e) { return res.status(500).json({ success: false, error: 'حدث خطأ داخلي' }); }
  });

  router.delete('/api/guild/:guildId/economy/market/:id', requireGuildPermission, sensitiveActionLimiter, (req, res) => {
    try {
      if (!req.session?.user) return res.status(401).json({ success: false, error: 'Unauthorized' });
      const guildId = req.params.guildId;
      const id = parseInt(req.params.id, 10);
      if (!Number.isInteger(id) || id < 1) return res.status(400).json({ success: false, error: 'معرف غير صالح' });
      const listing = typeof database.getMarketListing === 'function' ? database.getMarketListing(guildId, id) : null;
      if (!listing) return res.status(404).json({ success: false, error: 'العرض غير موجود' });
      let row = null;
      try {
        row = database.cancelMarketListing(guildId, listing.seller_id, id);
      } catch (e) {
        return res.status(400).json({ success: false, error: 'لا يمكن إلغاء هذا العرض' });
      }
      log(guildId, req, 'market.admin_cancel', String(id), 'seller=' + listing.seller_id);
      return res.json({ success: true, listing: row });
    } catch (e) { return res.status(500).json({ success: false, error: 'حدث خطأ داخلي' }); }
  });

  return router;
}

module.exports = createGuildExtrasRouter;
module.exports.createGuildExtrasRouter = createGuildExtrasRouter;
