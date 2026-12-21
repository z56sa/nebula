/**
 * Instant security/operations alerts.
 * Delivers a compact embed to a Discord webhook (SECURITY_WEBHOOK_URL / ALERT_WEBHOOK_URL)
 * and/or a Discord channel (SECURITY_LOG_CHANNEL_ID) with per-key cooldowns to avoid spam.
 */
const metrics = require('../utils/metrics');
const logger = require('../utils/logger');

let _client = null;
const _cooldowns = new Map();

function setClient(client) {
  _client = client || null;
}

function _webhookUrl() {
  return String(
    process.env.SECURITY_WEBHOOK_URL ||
    process.env.ALERT_WEBHOOK_URL ||
    process.env.DISCORD_ALERT_WEBHOOK_URL ||
    ''
  ).trim();
}

function _cooldownMs() {
  const n = Number(process.env.ALERT_COOLDOWN_MS);
  return Number.isFinite(n) && n >= 0 ? n : 60000;
}

const COLORS = {
  info: 0x3b82f6,
  warn: 0xf59e0b,
  critical: 0xef4444,
  success: 0x22c55e
};

async function _sendWebhook(webhookUrl, payload) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  if (typeof timer.unref === 'function') timer.unref();
  try {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    return !!(res && res.ok);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function alert(type, details = {}, opts = {}) {
  const key = String(opts.cooldownKey || type || 'alert');
  const now = opts.now || Date.now();
  const cd = opts.cooldownMs !== undefined ? Number(opts.cooldownMs) : _cooldownMs();
  const prev = _cooldowns.get(key) || 0;
  if (cd > 0 && now - prev < cd) {
    try { metrics.inc('security_alerts_suppressed_total', { type: String(type) }); } catch {}
    return { sent: false, skipped: true, reason: 'cooldown' };
  }
  _cooldowns.set(key, now);
  if (_cooldowns.size > 500) {
    for (const [k, t] of _cooldowns) {
      if (now - t > 10 * 60 * 1000) _cooldowns.delete(k);
    }
  }

  const severity = String(opts.severity || 'warn');
  const title = String(opts.title || `Nebula Security Alert: ${type}`).slice(0, 250);
  const description = typeof details === 'string'
    ? details
    : Object.entries(details || {})
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .slice(0, 12)
        .map(([k, v]) => `**${k}:** ${String(v).slice(0, 300)}`)
        .join('\n') || 'No details';
  const payload = {
    username: 'Nebula Security',
    embeds: [{
      title,
      description: description.slice(0, 3500),
      color: COLORS[severity] || COLORS.warn,
      timestamp: new Date(now).toISOString(),
      footer: { text: 'Nebula Global Operations' }
    }]
  };

  let sent = false;
  const webhook = _webhookUrl();
  if (webhook) {
    sent = await _sendWebhook(webhook, payload);
  }
  const channelId = String(process.env.SECURITY_LOG_CHANNEL_ID || '').trim();
  const client = opts.client || _client;
  if (!sent && channelId && client && client.channels) {
    try {
      let ch = client.channels.cache ? client.channels.cache.get(channelId) : null;
      if (!ch && typeof client.channels.fetch === 'function') ch = await client.channels.fetch(channelId).catch(() => null);
      if (ch && typeof ch.send === 'function') {
        await ch.send({ embeds: payload.embeds });
        sent = true;
      }
    } catch {}
  }
  try { metrics.inc('security_alerts_total', { type: String(type), sent: sent ? 'true' : 'false' }); } catch {}
  if (!sent) logger.debug && logger.debug(`[Alerts] (not delivered) ${type}: ${description.replace(/\n/g, ' | ').slice(0, 200)}`);
  return { sent, skipped: false, type };
}

function clearCooldowns() {
  _cooldowns.clear();
}

function getStatus() {
  return {
    webhookConfigured: !!_webhookUrl(),
    channelConfigured: !!String(process.env.SECURITY_LOG_CHANNEL_ID || '').trim(),
    clientAttached: !!_client,
    activeCooldownKeys: _cooldowns.size
  };
}

module.exports = { alert, setClient, clearCooldowns, getStatus };
