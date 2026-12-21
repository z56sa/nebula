/**
 * Centralized public URL helpers.
 * Avoids stale hardcoded deployment URLs scattered across the codebase.
 */
const config = require('../../config.json');

function normalizeBaseUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    if (!u.hostname) return '';
    const pathname = u.pathname.replace(/\/+$/, '');
    return `${u.origin}${pathname}`;
  } catch {
    return '';
  }
}

function getDashboardBaseUrl() {
  return normalizeBaseUrl(process.env.DASHBOARD_URL)
    || normalizeBaseUrl(process.env.RENDER_EXTERNAL_URL)
    || normalizeBaseUrl(config.dashboardUrl)
    || '';
}

function getSupportServerUrl() {
  return normalizeBaseUrl(process.env.SUPPORT_SERVER_URL)
    || normalizeBaseUrl(config.supportServer)
    || '';
}

function getKeepAliveUrl() {
  return normalizeBaseUrl(process.env.KEEP_ALIVE_URL)
    || normalizeBaseUrl(process.env.RENDER_EXTERNAL_URL)
    || '';
}

module.exports = {
  normalizeBaseUrl,
  getDashboardBaseUrl,
  getSupportServerUrl,
  getKeepAliveUrl
};
