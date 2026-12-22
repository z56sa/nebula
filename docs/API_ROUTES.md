# جرد مسارات API — Nebula Dashboard

> ملف مُولَّد آلياً بواسطة `node scripts/list-api-routes.js --write`. لا تعدّله يدوياً؛ شغّل الأمر بعد أي تعديل على المسارات.

## الملخص

- إجمالي المسارات (API + صفحات): **147**
- مسارات API (`/api/...`): **118**
- محمية بـ `requireGuildPermission`: **79**
- محمية بـ `requireAuth`: **1**
- تتحقق من الجلسة/العضوية داخل المعالج: **35**
- مسارات API عامة (مقصودة): **3**
- مسارات API بدون أي حماية معروفة: **0**
- مسارات مرتبطة بسيرفر (`/api/guild(s)/:guildId/...`): **80**

## مسارات API

| Method | Path | الحماية | Limiters / Validators | الموقع |
| --- | --- | --- | --- | --- |
| GET | `/api/guilds/:guildId/honeypot` | `requireGuildPermission` | — | `src/dashboard/server.js:259` |
| PUT | `/api/guilds/:guildId/honeypot` | `requireGuildPermission` | sensitiveActionLimiter, body-parser | `src/dashboard/server.js:280` |
| POST | `/api/staff/ranks` | `requireGuildPermission` | sensitiveActionLimiter, body-parser | `src/dashboard/server.js:2669` |
| POST | `/api/staff/ranks/delete` | `requireGuildPermission` | sensitiveActionLimiter, body-parser | `src/dashboard/server.js:2684` |
| GET | `/api/admin/my-guilds` | فحص داخل المعالج (`req.session` / عضوية) | — | `src/dashboard/server.js:3091` |
| POST | `/api/admin/leave-guild` | `requireGuildPermission` | sensitiveActionLimiter, body-parser | `src/dashboard/server.js:3123` |
| POST | `/api/user/privacy` | فحص داخل المعالج (`req.session` / عضوية) | body-parser | `src/dashboard/server.js:3139` |
| GET | `/api/user/wallpapers` | فحص داخل المعالج (`req.session` / عضوية) | — | `src/dashboard/server.js:3157` |
| GET | `/api/dashboard/me` | فحص داخل المعالج (`req.session` / عضوية) | — | `src/dashboard/server.js:3193` |
| POST | `/api/user/daily` | فحص داخل المعالج (`req.session` / عضوية) | — | `src/dashboard/server.js:3239` |
| GET | `/api/db-state` | فحص داخل المعالج (`req.session` / عضوية) | — | `src/dashboard/server.js:3345` |
| POST | `/api/turso/sync-now` | `requireAuth` | — | `src/dashboard/server.js:3410` |
| GET | `/api/guilds/:guildId/economy/leaderboard` | `requireGuildPermission` | — | `src/dashboard/server.js:3530` |
| GET | `/api/guilds/:guildId/economy/users/:userId` | `requireGuildPermission` | — | `src/dashboard/server.js:3551` |
| POST | `/api/guilds/:guildId/economy/manage` | `requireGuildPermission` | sensitiveActionLimiter | `src/dashboard/server.js:3574` |
| GET | `/api/guild/:guildId/store/items` | فحص داخل المعالج (`req.session` / عضوية) | — | `src/dashboard/server.js:3641` |
| GET | `/api/guild/:guildId/store/inventory` | فحص داخل المعالج (`req.session` / عضوية) | — | `src/dashboard/server.js:3664` |
| GET | `/api/guild/:guildId/store/transactions` | فحص داخل المعالج (`req.session` / عضوية) | — | `src/dashboard/server.js:3692` |
| POST | `/api/guild/:guildId/store/buy/:itemId` | فحص داخل المعالج (`req.session` / عضوية) | — | `src/dashboard/server.js:3719` |
| POST | `/api/guild/:guildId/store/admin/items` | `requireGuildPermission` | sensitiveActionLimiter | `src/dashboard/server.js:3906` |
| PUT | `/api/guild/:guildId/store/admin/items/:itemId` | `requireGuildPermission` | sensitiveActionLimiter | `src/dashboard/server.js:3930` |
| DELETE | `/api/guild/:guildId/store/admin/items/:itemId` | `requireGuildPermission` | sensitiveActionLimiter | `src/dashboard/server.js:3958` |
| POST | `/api/shop/buy` | فحص داخل المعالج (`req.session` / عضوية) | body-parser | `src/dashboard/server.js:4254` |
| GET | `/api/shop/backgrounds` | فحص داخل المعالج (`req.session` / عضوية) | apiLimiter | `src/dashboard/server.js:4326` |
| POST | `/api/shop/backgrounds/:id/buy` | فحص داخل المعالج (`req.session` / عضوية) | body-parser | `src/dashboard/server.js:4357` |
| POST | `/api/shop/backgrounds/:id/equip` | فحص داخل المعالج (`req.session` / عضوية) | body-parser | `src/dashboard/server.js:4433` |
| POST | `/api/shop/backgrounds/unequip` | فحص داخل المعالج (`req.session` / عضوية) | body-parser | `src/dashboard/server.js:4444` |
| GET | `/api/shop/badges` | فحص داخل المعالج (`req.session` / عضوية) | apiLimiter | `src/dashboard/server.js:4452` |
| POST | `/api/shop/badges/:id/buy` | فحص داخل المعالج (`req.session` / عضوية) | body-parser | `src/dashboard/server.js:4482` |
| POST | `/api/shop/badges/:id/equip` | فحص داخل المعالج (`req.session` / عضوية) | body-parser | `src/dashboard/server.js:4553` |
| POST | `/api/shop/badges/:id/unequip` | فحص داخل المعالج (`req.session` / عضوية) | body-parser | `src/dashboard/server.js:4567` |
| GET | `/api/shop/inventory` | فحص داخل المعالج (`req.session` / عضوية) | apiLimiter | `src/dashboard/server.js:4578` |
| GET | `/api/account/privacy` | فحص داخل المعالج (`req.session` / عضوية) | apiLimiter | `src/dashboard/server.js:4627` |
| POST | `/api/account/privacy` | فحص داخل المعالج (`req.session` / عضوية) | writeLimiter, body-parser | `src/dashboard/server.js:4637` |
| POST | `/api/account/logout-all` | فحص داخل المعالج (`req.session` / عضوية) | writeLimiter, body-parser | `src/dashboard/server.js:4657` |
| GET | `/api/account/data-export` | فحص داخل المعالج (`req.session` / عضوية) | apiLimiter | `src/dashboard/server.js:4685` |
| POST | `/api/account/data-delete` | فحص داخل المعالج (`req.session` / عضوية) | writeLimiter, body-parser | `src/dashboard/server.js:4702` |
| GET | `/api/account/2fa/status` | فحص داخل المعالج (`req.session` / عضوية) | apiLimiter | `src/dashboard/server.js:4744` |
| POST | `/api/account/2fa/setup` | فحص داخل المعالج (`req.session` / عضوية) | writeLimiter, body-parser | `src/dashboard/server.js:4753` |
| POST | `/api/account/2fa/confirm` | فحص داخل المعالج (`req.session` / عضوية) | writeLimiter, body-parser | `src/dashboard/server.js:4765` |
| POST | `/api/account/2fa/disable` | فحص داخل المعالج (`req.session` / عضوية) | writeLimiter, body-parser | `src/dashboard/server.js:4778` |
| POST | `/api/account/passkeys/register/options` | فحص داخل المعالج (`req.session` / عضوية) | writeLimiter, body-parser | `src/dashboard/server.js:4793` |
| POST | `/api/account/passkeys/register/verify` | فحص داخل المعالج (`req.session` / عضوية) | writeLimiter, body-parser | `src/dashboard/server.js:4814` |
| GET | `/api/account/passkeys` | فحص داخل المعالج (`req.session` / عضوية) | apiLimiter | `src/dashboard/server.js:4840` |
| POST | `/api/account/passkeys/delete` | فحص داخل المعالج (`req.session` / عضوية) | writeLimiter, body-parser | `src/dashboard/server.js:4849` |
| POST | `/api/guild/:guildId/appeals/decide` | `requireGuildPermission` | sensitiveActionLimiter, body-parser | `src/dashboard/server.js:18487` |
| GET | `/api/guild/:guildId/cases/:caseNo` | `requireGuildPermission` | apiLimiter | `src/dashboard/server.js:18596` |
| GET | `/api/guild/:guildId/cases` | `requireGuildPermission` | apiLimiter | `src/dashboard/server.js:18609` |
| POST | `/api/guild/:guildId/cases/:caseNo/edit` | `requireGuildPermission` | sensitiveActionLimiter, body-parser | `src/dashboard/server.js:18624` |
| POST | `/api/guild/:guildId/cases/:caseNo/note` | `requireGuildPermission` | sensitiveActionLimiter, body-parser | `src/dashboard/server.js:18641` |
| POST | `/api/guild/:guildId/verification/publish` | `requireGuildPermission` | sensitiveActionLimiter, body-parser | `src/dashboard/server.js:18655` |
| POST | `/api/guild/:guildId/upload-image` | `requireGuildPermission` | sensitiveActionLimiter, body-parser | `src/dashboard/server.js:18704` |
| POST | `/api/guild/:guildId/ticket-kb/add` | `requireGuildPermission` | body-parser | `src/dashboard/server.js:18805` |
| POST | `/api/guild/:guildId/ticket-kb/remove` | `requireGuildPermission` | body-parser | `src/dashboard/server.js:18818` |
| POST | `/api/user/wallpaper` | فحص داخل المعالج (`req.session` / عضوية) | body-parser | `src/dashboard/server.js:18827` |
| GET | `/api/guild/:guildId/backup` | `requireGuildPermission` | — | `src/dashboard/server.js:18845` |
| POST | `/api/guild/:guildId/restore` | `requireGuildPermission` | body-parser | `src/dashboard/server.js:18857` |
| POST | `/api/guild/:guildId/roleshop/coupon/add` | `requireGuildPermission` | body-parser | `src/dashboard/server.js:18874` |
| POST | `/api/guild/:guildId/roleshop/coupon/remove` | `requireGuildPermission` | body-parser | `src/dashboard/server.js:18887` |
| POST | `/api/guild/:guildId/roleshop/add` | `requireGuildPermission` | body-parser | `src/dashboard/server.js:18896` |
| POST | `/api/guild/:guildId/roleshop/remove` | `requireGuildPermission` | body-parser | `src/dashboard/server.js:18913` |
| POST | `/api/guild/:guildId/roleshop/send-embed` | `requireGuildPermission` | body-parser | `src/dashboard/server.js:18924` |
| POST | `/api/guild/:guildId/welcome-banner/remove` | `requireGuildPermission` | sensitiveActionLimiter, body-parser | `src/dashboard/server.js:18956` |
| POST | `/api/guild/:guildId/welcome-test` | `requireGuildPermission` | sensitiveActionLimiter, body-parser | `src/dashboard/server.js:18997` |
| POST | `/api/guild/:guildId/settings` | `requireGuildPermission` | writeLimiter, validate, body-parser | `src/dashboard/server.js:19156` |
| POST | `/api/guild/:guildId/logs/auto-setup` | `requireGuildPermission` | sensitiveActionLimiter, body-parser | `src/dashboard/server.js:19327` |
| POST | `/api/guild/:guildId/logs/delete-channels` | `requireGuildPermission` | sensitiveActionLimiter, body-parser | `src/dashboard/server.js:19348` |
| POST | `/api/guild/:guildId/whitelist` | `requireGuildPermission` | validate, body-parser | `src/dashboard/server.js:19368` |
| DELETE | `/api/guild/:guildId/whitelist` | `requireGuildPermission` | sensitiveActionLimiter, validate, body-parser | `src/dashboard/server.js:19389` |
| POST | `/api/guild/:guildId/autoresponder` | `requireGuildPermission` | sensitiveActionLimiter, validate, body-parser | `src/dashboard/server.js:19413` |
| DELETE | `/api/guild/:guildId/autoresponder/:id` | `requireGuildPermission` | sensitiveActionLimiter | `src/dashboard/server.js:19433` |
| POST | `/api/guild/:guildId/warn-punishments` | `requireGuildPermission` | sensitiveActionLimiter, validate, body-parser | `src/dashboard/server.js:19450` |
| DELETE | `/api/guild/:guildId/warn-punishments/:id` | `requireGuildPermission` | sensitiveActionLimiter | `src/dashboard/server.js:19466` |
| POST | `/api/guild/:guildId/level-reward` | `requireGuildPermission` | sensitiveActionLimiter, validate, body-parser | `src/dashboard/server.js:19483` |
| DELETE | `/api/guild/:guildId/level-reward/:id` | `requireGuildPermission` | sensitiveActionLimiter | `src/dashboard/server.js:19500` |
| POST | `/api/guild/:guildId/clear-all-warnings` | `requireGuildPermission` | sensitiveActionLimiter | `src/dashboard/server.js:19514` |
| POST | `/api/guild/:guildId/reset-data` | `requireGuildPermission` | sensitiveActionLimiter | `src/dashboard/server.js:19526` |
| POST | `/api/guild/:guildId/send-embed` | `requireGuildPermission` | sensitiveActionLimiter, validate, body-parser | `src/dashboard/server.js:19547` |
| POST | `/api/guild/:guildId/giveaways` | `requireGuildPermission` | sensitiveActionLimiter, validate, body-parser | `src/dashboard/server.js:19617` |
| POST | `/api/guild/:guildId/suggestions` | `requireGuildPermission` | sensitiveActionLimiter, validate, body-parser | `src/dashboard/server.js:19679` |
| PATCH | `/api/guild/:guildId/suggestions/:id/status` | `requireGuildPermission` | body-parser | `src/dashboard/server.js:19748` |
| POST | `/api/guild/:guildId/tickets/send-panel` | `requireGuildPermission` | sensitiveActionLimiter, body-parser | `src/dashboard/server.js:19821` |
| POST | `/api/guild/:guildId/colors/publish` | `requireGuildPermission` | sensitiveActionLimiter, body-parser | `src/dashboard/server.js:19987` |
| POST | `/api/guild/:guildId/staff/send-panel` | `requireGuildPermission` | sensitiveActionLimiter, body-parser | `src/dashboard/server.js:20057` |
| POST | `/api/guild/:guildId/staff/set-points` | `requireGuildPermission` | validate, body-parser | `src/dashboard/server.js:20113` |
| POST | `/api/guild/:guildId/staff/add-points` | `requireGuildPermission` | validate, body-parser | `src/dashboard/server.js:20128` |
| POST | `/api/guild/:guildId/staff/reset` | `requireGuildPermission` | sensitiveActionLimiter | `src/dashboard/server.js:20143` |
| POST | `/api/guild/:guildId/stat-channels` | `requireGuildPermission` | sensitiveActionLimiter, body-parser | `src/dashboard/server.js:20163` |
| POST | `/api/guild/:guildId/stat-channels/:id/delete` | `requireGuildPermission` | sensitiveActionLimiter | `src/dashboard/server.js:20201` |
| GET | `/api/guild/:guildId/stat-channels` | `requireGuildPermission` | — | `src/dashboard/server.js:20213` |
| POST | `/api/guild/:guildId/stat-channels/update-now` | `requireGuildPermission` | sensitiveActionLimiter | `src/dashboard/server.js:20224` |
| GET | `/api/guild/:guildId/online-count` | `requireGuildPermission` | — | `src/dashboard/server.js:20239` |
| POST | `/api/user/buy` | فحص داخل المعالج (`req.session` / عضوية) | body-parser | `src/dashboard/server.js:20301` |
| POST | `/api/guild/:guildId/applications/create` | `requireGuildPermission` | sensitiveActionLimiter, body-parser | `src/dashboard/server.js:20376` |
| POST | `/api/guild/:guildId/applications/:appId/update` | `requireGuildPermission` | sensitiveActionLimiter, body-parser | `src/dashboard/server.js:20390` |
| POST | `/api/guild/:guildId/applications/:appId/delete` | `requireGuildPermission` | sensitiveActionLimiter | `src/dashboard/server.js:20413` |
| POST | `/api/guild/:guildId/applications/:appId/send-panel` | `requireGuildPermission` | sensitiveActionLimiter, body-parser | `src/dashboard/server.js:20425` |
| POST | `/api/guild/:guildId/invites/add-bonus` | `requireGuildPermission` | sensitiveActionLimiter, validate, body-parser | `src/dashboard/server.js:20475` |
| POST | `/api/guild/:guildId/invites/reset` | `requireGuildPermission` | sensitiveActionLimiter, body-parser | `src/dashboard/server.js:20495` |
| POST | `/api/guild/:guildId/invites/rewards` | `requireGuildPermission` | sensitiveActionLimiter, body-parser | `src/dashboard/server.js:20508` |
| DELETE | `/api/guild/:guildId/invites/rewards/:roleId` | `requireGuildPermission` | sensitiveActionLimiter | `src/dashboard/server.js:20528` |
| POST | `/api/guild/:guildId/ai/chat` | `requireGuildPermission` | aiLimiter, validate, body-parser | `src/dashboard/server.js:20546` |
| GET | `/api/guild/:guildId/tickets/archives/search` | `requireGuildPermission` | apiLimiter | `src/dashboard/routes/guildExtras.js:27` |
| GET | `/api/guild/:guildId/tickets/canned` | `requireGuildPermission` | apiLimiter | `src/dashboard/routes/guildExtras.js:55` |
| POST | `/api/guild/:guildId/tickets/canned` | `requireGuildPermission` | sensitiveActionLimiter, body-parser | `src/dashboard/routes/guildExtras.js:65` |
| DELETE | `/api/guild/:guildId/tickets/canned/:id` | `requireGuildPermission` | sensitiveActionLimiter | `src/dashboard/routes/guildExtras.js:80` |
| PUT | `/api/guild/:guildId/tickets/panels/:panelId/categories/:section` | `requireGuildPermission` | sensitiveActionLimiter, body-parser | `src/dashboard/routes/guildExtras.js:94` |
| GET | `/api/guild/:guildId/economy/transactions` | `requireGuildPermission` | apiLimiter | `src/dashboard/routes/guildExtras.js:159` |
| GET | `/api/guild/:guildId/economy/market` | `requireGuildPermission` | apiLimiter | `src/dashboard/routes/guildExtras.js:180` |
| DELETE | `/api/guild/:guildId/economy/market/:id` | `requireGuildPermission` | sensitiveActionLimiter | `src/dashboard/routes/guildExtras.js:193` |
| GET | `/api/guild/:guildId/announcements` | `requireGuildPermission` | apiLimiter | `src/dashboard/routes/guildInsights.js:24` |
| POST | `/api/guild/:guildId/announcements` | `requireGuildPermission` | sensitiveActionLimiter, body-parser | `src/dashboard/routes/guildInsights.js:34` |
| DELETE | `/api/guild/:guildId/announcements/:id` | `requireGuildPermission` | sensitiveActionLimiter | `src/dashboard/routes/guildInsights.js:78` |
| GET | `/api/guild/:guildId/audit-log` | `requireGuildPermission` | apiLimiter | `src/dashboard/routes/guildInsights.js:93` |
| GET | `/api/guild/:guildId/analytics` | `requireGuildPermission` | apiLimiter | `src/dashboard/routes/guildInsights.js:103` |
| GET | `/api/version` | عام | — | `src/dashboard/routes/public.js:28` |
| GET | `/api/bot-info` | عام | — | `src/dashboard/routes/public.js:32` |
| POST | `/api/webhooks/topgg` | عام | body-parser | `src/dashboard/routes/topggWebhook.js:12` |

## مسارات API العامة (بدون جلسة)

- `GET /api/version` — نسخة الكوميت المنشور (كاش مرة واحدة).
- `GET /api/bot-info` — إحصائيات عامة للبوت (السيرفرات/الأعضاء/الشاردات/الوقت).
- `POST /api/webhooks/topgg` — Webhook تصويت Top.gg، محمي بسر `TOPGG_WEBHOOK_SECRET` (مقارنة timing-safe) ومستثنى من `originGuard` عبر بادئة `/api/webhooks/`.

## ملاحظات

- جميع مسارات `/api/guild/:guildId/store/*` الخاصة بالمشترين (items/inventory/transactions/buy) تتحقق من الجلسة وعضوية السيرفر عبر `_isStoreMember` داخل المعالج، أما مسارات `store/admin/*` فمحمية بـ `requireGuildPermission`.
- `originGuard` يفرض مطابقة الأصل (CSRF) على كل طلبات التعديل، و`noStoreApi` يمنع تخزين ردود API.
- مسارات `/api/guild(s)/:guildId/...` الجديدة معرّفة في `src/dashboard/routes/guildInsights.js` وتتطلب `requireGuildPermission` + limiter.
