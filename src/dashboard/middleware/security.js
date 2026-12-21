/**
 * Additional dashboard security middleware:
 *  - originGuard: blocks cross-site state-changing requests (defense-in-depth alongside SameSite cookies + CSRF tokens)
 *  - noStoreApi: prevents browsers/proxies from caching authenticated API responses
 */
const config = require('../../../config.json');
const { getDashboardBaseUrl } = require('../../utils/publicUrls');

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function _hostOf(value) {
  try {
    return new URL(String(value)).host.toLowerCase();
  } catch {
    return '';
  }
}

function _allowedHosts(req) {
  const hosts = new Set();
  try {
    const fwdHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
    if (fwdHost) hosts.add(fwdHost.toLowerCase());
    const host = String(req.headers.host || '').trim();
    if (host) hosts.add(host.toLowerCase());
  } catch {}
  const configured = getDashboardBaseUrl();
  if (configured) {
    const h = _hostOf(configured);
    if (h) hosts.add(h);
  }
  try {
    const renderUrl = String(process.env.RENDER_EXTERNAL_URL || '').trim();
    if (renderUrl) {
      const h = _hostOf(renderUrl);
      if (h) hosts.add(h);
    }
  } catch {}
  // Also allow bare hostnames without port matching the configured host
  for (const h of Array.from(hosts)) {
    const bare = h.split(':')[0];
    if (bare) hosts.add(bare);
  }
  return hosts;
}

function _isExempt(req) {
  const p = String(req.path || '');
  return p.startsWith('/internal/') || p.startsWith('/api/webhooks/');
}

function originGuard(req, res, next) {
  if (!MUTATING_METHODS.has(String(req.method || '').toUpperCase())) return next();
  if (_isExempt(req)) return next();

  const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  if (secFetchSite === 'cross-site') {
    return _reject(req, res, 'cross-site request blocked');
  }

  const allowed = _allowedHosts(req);
  const origin = String(req.headers.origin || '').trim();
  if (origin) {
    if (origin === 'null') return _reject(req, res, 'null origin blocked');
    const originHost = _hostOf(origin);
    if (!originHost || !allowed.has(originHost)) {
      return _reject(req, res, 'origin mismatch');
    }
    return next();
  }

  const referer = String(req.headers.referer || '').trim();
  if (referer) {
    const refHost = _hostOf(referer);
    if (!refHost || !allowed.has(refHost)) {
      return _reject(req, res, 'referer mismatch');
    }
  }
  return next();
}

function _reject(req, res, reason) {
  try {
    const metrics = require('../../utils/metrics');
    metrics.inc('origin_guard_blocked_total');
  } catch {}
  try {
    const securityAlerts = require('../../services/securityAlerts');
    securityAlerts.alert('origin_guard_blocked', {
      reason,
      method: req.method,
      path: String(req.originalUrl || req.path || '').slice(0, 160),
      ip: String(req.headers['x-forwarded-for'] || (req.socket && req.socket.remoteAddress) || '').split(',')[0].trim()
    }, { severity: 'warn', cooldownKey: 'origin_guard_blocked' }).catch(() => {});
  } catch {}
  if (String(req.originalUrl || req.url || '').startsWith('/api/')) {
    return res.status(403).json({ success: false, error: 'Forbidden: ' + reason });
  }
  return res.status(403).type('text/plain').send('Forbidden: ' + reason);
}

function noStoreApi(req, res, next) {
  if (String(req.path || '').startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
  }
  next();
}

module.exports = {
  originGuard,
  noStoreApi,
  _allowedHosts,
  _hostOf
};
