/**
 * Error handling middleware for dashboard & API
 */
const logger = require('../../utils/logger');
const metrics = require('../../utils/metrics');
const { reportError } = require('../../utils/errorReporter');

// Escape ‏أي نص قبل وضعه في HTML لمنع XSS
const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function errorHandler(err, req, res, next) {
    const status = err.status || err.statusCode || 500;
    try { metrics.inc('http_errors_total', { status: String(status) }); } catch (_) {}
    logger.error(`[DASHBOARD ERROR] ${req.method} ${req.originalUrl}:`, err);
    try { reportError(err instanceof Error ? err : new Error(String(err)), `http:${req.method}:${req.path}`); } catch (_) {}

    const message = err.message || 'حدث خطأ غير متوقع';

    if (req.originalUrl.startsWith('/api/')) {
        // 🔒 (سد R6-4) لا نرسل تفاصيل الأخطاء الداخلية للعميل — رسالة عامة (آمنة) فقط
        return res.status(status).json({
            success: false,
            error: err.expose ? message : 'حدث خطأ ما — يرجى المحاولة لاحقاً.',
            code: err.code || 'INTERNAL_ERROR'
        });
    }

    return res.status(status).send(`
        <div style="background:#0b0d14;color:#fff;font-family:sans-serif;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:20px;">
            <h2 style="color:#ef4444;font-size:24px;margin-bottom:10px;">عذراً! حدث خطأ غير متوقع</h2>
            <p style="color:#aaa;max-width:550px;margin-bottom:20px;line-height:1.6;">${escHtml(message)}</p>
            <a href="/dashboard/manage" style="background:#9333ea;color:#fff;padding:10px 24px;border-radius:12px;text-decoration:none;font-weight:bold;">العودة للوحة التحكم</a>
        </div>
    `);
}

module.exports = {
    errorHandler
};
