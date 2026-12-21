/**
 * Top.gg vote webhook (exempt from originGuard via /api/webhooks/ prefix).
 * Protected by TOPGG_WEBHOOK_SECRET (timing-safe compare); disabled when unset.
 * Extracted from server.js in Sprint 1 with identical behaviour.
 */
const express = require('express');

function createTopggWebhookRouter({ client, topggVotes } = {}) {
  const router = express.Router();
  const votes = topggVotes || require('../../services/topggVotes');

  router.post('/api/webhooks/topgg', express.json({ limit: '64kb' }), async (req, res) => {
    try {
      const provided = String(
        req.headers.authorization ||
        req.headers['x-topgg-signature'] ||
        req.headers['x-webhook-secret'] ||
        ''
      ).replace(/^Bearer\s+/i, '').trim();
      const check = votes.verifySecret(provided);
      if (!check.configured) {
        return res.status(503).json({ success: false, error: 'Top.gg webhook not configured' });
      }
      if (!check.ok) {
        try {
          require('../../services/securityAlerts').alert('topgg_webhook_unauthorized', {
            ip: String(req.headers['x-forwarded-for'] || (req.socket && req.socket.remoteAddress) || '').split(',')[0].trim()
          }, { severity: 'warn', cooldownKey: 'topgg_webhook_unauthorized' }).catch(() => {});
        } catch {}
        return res.status(401).json({ success: false, error: 'Unauthorized' });
      }
      const result = await votes.processVote(req.body, { client });
      return res.json({ success: true, ...result });
    } catch (e) {
      console.error('[TopGG Webhook] Error:', e && e.message);
      return res.status(500).json({ success: false, error: 'Internal error' });
    }
  });

  return router;
}

module.exports = createTopggWebhookRouter;
module.exports.createTopggWebhookRouter = createTopggWebhookRouter;
