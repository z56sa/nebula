/**
 * API route inventory + audit generator.
 *
 * Scans the dashboard Express app (`src/dashboard/server.js`) and the extracted
 * routers (`src/dashboard/routes/*.js`) and produces a deterministic inventory
 * with the authentication strategy of every route.
 *
 * Usage:
 *   node scripts/list-api-routes.js            # human-readable summary + API routes
 *   node scripts/list-api-routes.js --json     # machine-readable JSON
 *   node scripts/list-api-routes.js --write    # regenerate docs/API_ROUTES.md
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

// Routes that are intentionally public (no session required).
const PUBLIC_API_ROUTES = new Set([
  'GET /api/version',
  'GET /api/bot-info',
  'POST /api/webhooks/topgg'
]);

const MIDDLEWARE = [
  'requireGuildPermission',
  'requireAuth',
  'validate',
  'apiLimiter',
  'sensitiveActionLimiter',
  'writeLimiter',
  'authLimiter',
  'syncLimiter',
  'appealLimiter',
  'aiLimiter'
];

const ROUTE_RE = /\b(app|router)\.(get|post|put|patch|delete|all)\(\s*(?:(['"])([^'"]+)\3|\[([^\]]+)\])/g;

function routeFiles() {
  const dir = path.join(ROOT, 'src', 'dashboard', 'routes');
  const extra = fs.existsSync(dir)
    ? fs.readdirSync(dir).filter(f => f.endsWith('.js')).sort().map(f => path.join('src', 'dashboard', 'routes', f))
    : [];
  return ['src/dashboard/server.js', ...extra];
}

function collectRoutes() {
  const routes = [];
  for (const relFile of routeFiles()) {
    const file = relFile.split(path.sep).join('/');
    const src = fs.readFileSync(path.join(ROOT, relFile), 'utf8');
    const matches = [...src.matchAll(ROUTE_RE)];
    matches.forEach((m, i) => {
      const paths = m[5]
        ? [...m[5].matchAll(/['"]([^'"]+)['"]/g)].map(x => x[1])
        : [m[4]];
      const start = m.index;
      const end = i + 1 < matches.length ? matches[i + 1].index : src.length;
      const lineStart = src.lastIndexOf('\n', start) + 1;
      const lineEnd = src.indexOf('\n', start);
      const lineText = src.slice(lineStart, lineEnd < 0 ? undefined : lineEnd);
      // Only inspect the registration prefix (path + middleware) before the handler.
      const handlerIdx = lineText.search(/\(\s*(?:async\s*)?\(?\s*(?:_?req)\b/);
      const prefix = handlerIdx >= 0 ? lineText.slice(0, handlerIdx) : lineText;
      const mws = MIDDLEWARE.filter(n => new RegExp('\\b' + n + '\\b').test(prefix));
      const body = src.slice(start, end);
      const handlerCheck = /\breq\.session\b/.test(body) || /_isStoreMember/.test(body);
      const line = src.slice(0, start).split('\n').length;
      for (const routePath of paths) {
        const method = m[2].toUpperCase();
        const isPublic = PUBLIC_API_ROUTES.has(method + ' ' + routePath);
        let auth = 'none';
        if (mws.includes('requireGuildPermission')) auth = 'guild-admin';
        else if (mws.includes('requireAuth')) auth = 'session-middleware';
        else if (isPublic) auth = 'public';
        else if (handlerCheck) auth = 'handler-session';
        routes.push({
          method,
          path: routePath,
          file,
          line,
          auth,
          guards: mws.filter(n => n === 'requireGuildPermission' || n === 'requireAuth'),
          limiters: mws.filter(n => /Limiter$/.test(n)),
          validators: mws.filter(n => n === 'validate'),
          bodyParser: /express\.(?:json|urlencoded)\s*\(/.test(prefix),
          handlerCheck,
          isPublic,
          isApi: routePath.startsWith('/api/'),
          guildScoped: /^\/api\/guilds?\/:guildId\//.test(routePath)
        });
      }
    });
  }
  return routes;
}

function summarize(routes) {
  const api = routes.filter(r => r.isApi);
  return {
    totalRoutes: routes.length,
    apiRoutes: api.length,
    guildScoped: api.filter(r => r.guildScoped).length,
    guildAdmin: api.filter(r => r.auth === 'guild-admin').length,
    sessionMiddleware: api.filter(r => r.auth === 'session-middleware').length,
    handlerChecked: api.filter(r => r.auth === 'handler-session').length,
    publicApi: api.filter(r => r.auth === 'public').length,
    unknown: api.filter(r => r.auth === 'none').length,
    unauthenticated: api.filter(r => r.auth === 'none' || r.auth === 'public').length
  };
}

function authLabel(r) {
  if (r.auth === 'guild-admin') return '`requireGuildPermission`';
  if (r.auth === 'session-middleware') return '`requireAuth`';
  if (r.auth === 'handler-session') return 'فحص داخل المعالج (`req.session` / عضوية)';
  if (r.auth === 'public') return 'عام';
  return '⚠️ غير محدد';
}

function generateMarkdown(routes) {
  const all = routes || collectRoutes();
  const api = all.filter(r => r.isApi);
  const s = summarize(all);
  const lines = [];
  lines.push('# جرد مسارات API — Nebula Dashboard');
  lines.push('');
  lines.push('> ملف مُولَّد آلياً بواسطة `node scripts/list-api-routes.js --write`. لا تعدّله يدوياً؛ شغّل الأمر بعد أي تعديل على المسارات.');
  lines.push('');
  lines.push('## الملخص');
  lines.push('');
  lines.push('- إجمالي المسارات (API + صفحات): **' + s.totalRoutes + '**');
  lines.push('- مسارات API (`/api/...`): **' + s.apiRoutes + '**');
  lines.push('- محمية بـ `requireGuildPermission`: **' + s.guildAdmin + '**');
  lines.push('- محمية بـ `requireAuth`: **' + s.sessionMiddleware + '**');
  lines.push('- تتحقق من الجلسة/العضوية داخل المعالج: **' + s.handlerChecked + '**');
  lines.push('- مسارات API عامة (مقصودة): **' + s.publicApi + '**');
  lines.push('- مسارات API بدون أي حماية معروفة: **' + s.unknown + '**');
  lines.push('- مسارات مرتبطة بسيرفر (`/api/guild(s)/:guildId/...`): **' + s.guildScoped + '**');
  lines.push('');
  lines.push('## مسارات API');
  lines.push('');
  lines.push('| Method | Path | الحماية | Limiters / Validators | الموقع |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const r of api) {
    const extras = [
      ...r.limiters,
      ...(r.validators.length ? r.validators : []),
      ...(r.bodyParser ? ['body-parser'] : [])
    ].join(', ') || '—';
    lines.push('| ' + r.method + ' | `' + r.path + '` | ' + authLabel(r) + ' | ' + extras + ' | `' + r.file + ':' + r.line + '` |');
  }
  lines.push('');
  lines.push('## مسارات API العامة (بدون جلسة)');
  lines.push('');
  for (const r of api.filter(x => x.auth === 'public')) {
    let note = '';
    if (r.path === '/api/version') note = ' — نسخة الكوميت المنشور (كاش مرة واحدة).';
    if (r.path === '/api/bot-info') note = ' — إحصائيات عامة للبوت (السيرفرات/الأعضاء/الشاردات/الوقت).';
    if (r.path === '/api/webhooks/topgg') note = ' — Webhook تصويت Top.gg، محمي بسر `TOPGG_WEBHOOK_SECRET` (مقارنة timing-safe) ومستثنى من `originGuard` عبر بادئة `/api/webhooks/`.';
    lines.push('- `' + r.method + ' ' + r.path + '`' + note);
  }
  lines.push('');
  lines.push('## ملاحظات');
  lines.push('');
  lines.push('- جميع مسارات `/api/guild/:guildId/store/*` الخاصة بالمشترين (items/inventory/transactions/buy) تتحقق من الجلسة وعضوية السيرفر عبر `_isStoreMember` داخل المعالج، أما مسارات `store/admin/*` فمحمية بـ `requireGuildPermission`.');
  lines.push('- `originGuard` يفرض مطابقة الأصل (CSRF) على كل طلبات التعديل، و`noStoreApi` يمنع تخزين ردود API.');
  lines.push('- مسارات `/api/guild(s)/:guildId/...` الجديدة معرّفة في `src/dashboard/routes/guildInsights.js` وتتطلب `requireGuildPermission` + limiter.');
  lines.push('');
  return lines.join('\n');
}

function main(argv) {
  const routes = collectRoutes();
  if (argv.includes('--write')) {
    const outRel = path.join('docs', 'API_ROUTES.md');
    const out = path.join(ROOT, outRel);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, generateMarkdown(routes), 'utf8');
    console.log('WROTE ' + outRel.split(path.sep).join('/') + ' (' + routes.filter(r => r.isApi).length + ' api routes)');
    return 0;
  }
  if (argv.includes('--json')) {
    console.log(JSON.stringify({ summary: summarize(routes), routes }, null, 2));
    return 0;
  }
  const s = summarize(routes);
  console.log('API ROUTE INVENTORY');
  console.log('api=' + s.apiRoutes + ' guildAdmin=' + s.guildAdmin + ' sessionMiddleware=' + s.sessionMiddleware +
    ' handlerChecked=' + s.handlerChecked + ' public=' + s.publicApi + ' unknown=' + s.unknown);
  for (const r of routes.filter(x => x.isApi)) {
    console.log(r.method.padEnd(6) + ' ' + r.path.padEnd(52) + ' [' + r.auth + '] ' + r.file + ':' + r.line);
  }
  return s.unknown > 0 ? 1 : 0;
}

module.exports = { collectRoutes, summarize, generateMarkdown, PUBLIC_API_ROUTES };

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}
