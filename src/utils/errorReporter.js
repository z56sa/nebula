/**
 * مراقب أخطاء اختياري متوافق مع Sentry.
 * يعمل فقط عند ضبط SENTRY_DSN (وإلا فهو no-op كامل) — لا تبعيات خارجية، ولا يرمي أبداً.
 */
const https = require('https');
const crypto = require('crypto');

function reportError(err, context = '') {
  try {
    const dsn = process.env.SENTRY_DSN;
    if (!dsn) return false;
    const u = new URL(dsn);
    const projectId = u.pathname.split('/').filter(Boolean).pop();
    if (!projectId) return false;
    const event = {
      event_id: crypto.randomBytes(16).toString('hex'),
      timestamp: new Date().toISOString(),
      platform: 'javascript',
      level: 'error',
      environment: process.env.NODE_ENV || 'production',
      tags: context ? { context: String(context).slice(0, 80) } : {},
      exception: {
        values: [{
          type: (err && err.name) || 'Error',
          value: String((err && err.message) || err).slice(0, 500),
          stacktrace: err && err.stack ? { frames: [{ filename: 'nebula', function: context || 'unknown', lineno: 0 }] } : undefined,
        }],
      },
      extra: { context: String(context).slice(0, 200) },
    };
    const payload = JSON.stringify(event);
    const header = JSON.stringify({ event_id: event.event_id, sent_at: event.timestamp, dsn });
    const itemHeader = JSON.stringify({ type: 'event', length: Buffer.byteLength(payload) });
    const envelope = header + '\n' + itemHeader + '\n' + payload + '\n';
    const req = https.request({
      hostname: u.hostname,
      path: '/api/' + projectId + '/envelope/',
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-sentry-envelope',
        'Content-Length': Buffer.byteLength(envelope),
        'X-Sentry-Auth': 'Sentry sentry_version=7, sentry_key=' + u.username,
      },
      timeout: 4000,
    }, (res) => { try { res.resume(); } catch (e) {} });
    req.on('error', () => {});
    req.end(envelope);
    return true;
  } catch (e) {
    return false;
  }
}

module.exports = { reportError };
