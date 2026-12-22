# Nebula BOT

بوت ديسكورد متكامل لإدارة السيرفرات: اقتصاد (عملة **Orbit**)، مستويات وخبرة، متجر خلفيات وشارات ورتب، إشراف وحماية، تذاكر دعم، اقتراحات، قيف أواي، شفتات إدارة، وقنوات إحصائيات — مع لوحة تحكم ويب كاملة.

## الواجهة واللغات

- **البوت والداشبورد بـ37 لغة** كاملة (1393 مفتاح ترجمة للبوت + 2213 مفتاح واجهة لكل لغة)، تُختار من أمر `/set-language` في الديسكورد أو من منتقي اللغة في الداشبورد، وتُحفظ لكل سيرفر على حدة في `guild_settings.bot_language` (نفس المصدر للجهتين، وتتزامن مع Turso).
- اتجاه RTL تلقائي للعربية والفارسية والعبرية والكردية السورانية.

## أبرز الأنظمة

- **الاقتصاد والمتجر:** أرصدة Orbit وبنوك ومكافآت يومية وعمل، ومتجر خلفيات/شارات/رتب بملكية دائمة محفوظة في Turso (شراء ذرّي مع تأكيد كتابة في Turso قبل الرد، ومنع الشراء المكرر).
- **الإشراف والحماية:** عقوبات (تحذير/كتم/سجن/حظر مؤقت)، Anti-Nuke وAnti-Spam وAnti-Raid، سجلات تفصيلية، وقائمة بيضاء.
- **التذاكر والاقتراحات والقيف أواي وشفتات الإدارة** مع لوحات تفاعلية وسجلات محفوظة.
- **مساعد المالك الشخصي:** الذكاء الاصطناعي يعمل عبر رسائل الديسكورد الخاصة (DM) لمالك البوت فقط (`OWNER_ID`) مع سياق محادثة وأوامر تنفيذية مؤكدة (`!status`، `!logs`، `!guilds`، `!setlang`، `!restart`، `!clear`) — لا يوجد أمر AI عام داخل السيرفرات.

## التشغيل

```bash
npm install
cp .env.example .env   # ثم املأ القيم أدناه
npm start              # يشغّل البوت والداشبورد معاً (node src/index.js)
npm test               # اختبارات المصادقة والمخططات + اكتمال ترجمات البوت والواجهة
```

### متغيرات البيئة الأساسية

| المتغير | الوصف |
|---|---|
| `BOT_TOKEN` / `DISCORD_TOKEN` | توكن بوت الديسكورد |
| `CLIENT_ID` / `CLIENT_SECRET` | بيانات تطبيق الديسكورد (OAuth للداشبورد) |
| `TURSO_DATABASE_URL` | رابط قاعدة Turso (libsql) — **يجب أن يكون مطابقاً حرفياً في كل الخدمات** |
| `TURSO_AUTH_TOKEN` | توكن مصادقة Turso لنفس القاعدة |
| `GEMINI_API_KEY` | مفتاح Gemini لمساعد المالك وميزات AI بالداشبورد |
| `OWNER_ID` | معرف مالك البوت (وصول مساعد DM فقط) |
| `UNLIMITED_GOLD_IDS` | معرفات حسابات برصيد لا نهائي للعرض والتجربة (لا تُخصم مشترياتها) |
| `DISABLE_BOT_GATEWAY=1` | على نسخ الويب/الداشبورد فقط: يعطّل اتصال Gateway بالبوت في هذه النسخة |
| `SENTRY_DSN` | اختياري: DSN من Sentry لتفعيل مراقبة الأخطاء (بدونه المراقبة معطّلة تماماً) |
| `ENCRYPTION_KEY` | تشفير أسرار القاعدة (TOTP وغيرها) بمعيار AES-256-GCM — يفضّل ضبطه في الإنتاج |
| `SECURITY_WEBHOOK_URL` / `SECURITY_LOG_CHANNEL_ID` | تنبيهات أمنية وتشغيلية فورية (Webhook ديسكورد أو قناة داخل سيرفر البوت) |
| `METRICS_TOKEN` | حماية نقطة `/metrics` (Prometheus) — فارغ = معطّلة |
| `TOPGG_TOKEN` / `TOPGG_WEBHOOK_SECRET` / `VOTE_REWARD_GUILD_ID` / `VOTE_REWARD_COINS` | إحصائيات Top.gg ومكافآت التصويت عبر Webhook |
| `CSP_STRICT` / `CSP_REPORT_ONLY` | تشديد سياسة CSP تدريجياً (بدون `unsafe-inline`) وتجربتها أولاً بالتقارير |
| `BACKUP_DIR` / `DB_MAINTENANCE_INTERVAL_MS` | مجلد ومدى النسخ الاحتياطي الدوري وفحص سلامة القاعدة |

### مهم — نسخة بوت واحدة نشطة

شغّل اتصال البوت (Gateway) من **خدمة واحدة فقط** على Render (خدمة `nebula-bot` العاملة). على خدمات الويب التي تشغّل الداشبورد فقط ضع `DISABLE_BOT_GATEWAY=1` حتى لا تتنافس الجلسات ولا تتكرر رسائل الحالة، مع بقاء مزامنة البيانات عبر Turso.

## الأوامر

- الاقتصاد: `/balance`، `/pay`، `/daily`، `/work`، `/bank`، `/leaderboard`، `/profile`، `/roleshop`، `/auction`، `/shop market` (سوق الأعضاء) و`/shop sell/cancel/buy`، `/shop` للخلفيات والشارات، متجر الخلفيات والشارات من الداشبورد.
- حسابك وبياناتك: `/account inventory` (مخزون متجر السيرفر)، `/account history` (سجل حركات Orbit)، `/account export` (ملف JSON بكل بياناتك)، `/account delete` (حذف نهائي بتأكيد)، `/account transfer/activate/equip/unequip/badges/cosmetics` — وأيضاً من قسم الخصوصية بالداشبورد، مع حماية دخول بخطوتين (TOTP) من نفس القسم.
- التذكيرات: `/remind set <minutes> <text>`، `/remind list`، `/remind cancel <id>` (أو `#remind`).
- أوامر القائمة السياقية (نقر يمين): «فحص الرسالة» و«عرض الملف» — تُسجَّل لكل سيرفر على حدة.
- الداشبورد: PWA قابلة للتثبيت + وضع فاتح/داكن (أيقونة الشمس/القمر أعلى الصفحة).
- الإدارة: `/set` (رسائل، اسم، صورة، حالة)، مجموعات/رتب تلقائية، سجلات، حماية، تذاكر، شفتات.
- اللغة: `/set-language` (بحث بالإكمال التلقائي عن أي من 37 لغة، أو بالبريفكس `#set-language <code>`).

## النسخ الاحتياطي والاسترجاع

- Turso نفسه هو النسخة الدائمة: استرجاع أي نقطة زمنية من لوحة Turso (Point-in-Time Recovery) أو عبر Turso CLI (`turso db dump` / `turso db shell`) عند الحاجة.
- كل مستخدم يستطيع تنزيل بياناته (JSON) في أي وقت عبر `/account export` أو زر «تصدير بياناتي» في قسم الخصوصية بالداشبورد.
- صفحة الحالة العامة: `/status` (تعرض حالة البوت والبنق وعدد السيرفرات والأعضاء ومدة التشغيل والشاردات وآخر نشر عبر `/api/bot-info` و`/ready`).
- النسخ الاحتياطي الدوري: `dbMaintenance` يفحص سلامة القاعدة (`PRAGMA integrity_check`) ويأخذ نسخة محلية دورية في `BACKUP_DIR` (افتراضياً بجانب ملف القاعدة) كل 24 ساعة، ويمكن تغيير المدة عبر `DB_MAINTENANCE_INTERVAL_MS`.

## ميزات عالمية (المراحل 1–4)

- **الإعلانات المجدولة:** من الداشبورد (قسم الإعلانات) بجدولة مرة واحدة أو يومي/أسبوعي/شهري مع إيمبد اختياري، وترسلها خدمة `scheduledAnnouncements` تلقائياً مع إعادة محاولة حتى 5 مرات.
- **النشر التلقائي:** خيار `auto_publish` في إعدادات السيرفر ينشر تلقائياً رسائل البوت في قنوات الإعلانات (Announcement Channels).
- **تفاعل التهيئة:** أزرار سريعة في رسالة الترحيب (لوحة التحكم / الإعداد السريع / المساعدة) مع إعداد سريع آمن يتطلب صلاحية إدارة السيرفر.
- **تحليلات متقدمة:** لقطات نمو الأعضاء الدورية + أكثر الأوامر استخداماً في قسم الإحصائيات.
- **سجل تدقيق الداشبورد:** عرض `dashboard_actions` (من قام بأي إجراء إداري ومتى) في قسم السجلات.
- **Top.gg:** Webhook تصويت موقّع (`POST /api/webhooks/topgg`) مع مكافآت عملات تلقائية.
- **موثوقية:** Circuit Breaker + إعادة محاولة مع Backoff للنداءات الخارجية (Discord/Gemini/Turso)، كاشات إضافية مع مقاييس إصابة/فقدان، وطابور مهام خلفي بحد تزامن.
- **أمان:** تدقيق صلاحيات مسارات API، تنبيهات فورية للأحداث المشبوهة، تشفير الأسرار، وسياسة أمان في [SECURITY.md](SECURITY.md).
- **تشغيل:** CI عبر GitHub Actions (اختبارات + تدقيق تبعيات + حد الأوامر)، صفحة حالة محسّنة، Dockerfile متعدد المراحل بحجم أصغر و`HEALTHCHECK`.

## بنية الداشبورد ومسارات API (Sprint 1)

- تم فصل أول 3 مجموعات من المسارات من `src/dashboard/server.js` إلى `src/dashboard/routes/` مع الحفاظ على نفس السلوك:
  - `public.js`: `GET /api/version` و`GET /api/bot-info`.
  - `topggWebhook.js`: `POST /api/webhooks/topgg` (مستثنى من `originGuard` ومحمي بسر Top.gg).
  - `guildInsights.js`: الإعلانات المجدولة + سجل التدقيق + التحليلات (كلها `requireGuildPermission` + limiter).
- جرد مسارات API آلي: `node scripts/list-api-routes.js` (أو `--json` / `--write`) يفحص `server.js` و`routes/*.js` ويعرض حماية كل مسار، والنتيجة محفوظة في [docs/API_ROUTES.md](docs/API_ROUTES.md).
- اختبارات تكامل حقيقية للراوترات الجديدة عبر Express + fetch في `tests/test_routes_integration.js` (بدون مكتبات إضافية)، وتتحقق أيضاً من حماية المسارات وتطابق جرد API مع الوثيقة.

## تذاكر متقدمة واقتصاد أعمق (Sprint 2)

- **نموذج ما قبل فتح التذكرة:** `/ticket-form` يضبط حتى 5 أسئلة اختيارية (و`clear:true` لإزالتها) تُحفظ في `nebula_guild_features`، وعند فتح التذكرة يظهر Modal بالأسئلة وتُسجَّل الإجابات في `tickets.form_answers` وتظهر داخل رسالة الترحيب.
- **الردود الجاهزة:** `/ticket canned-add` و`canned-remove` و`canned-list` و`canned-send` (مع إكمال تلقائي للاختيار) محفوظة في جدول `ticket_canned_responses`.
- **تخصيص أقسام اللوحة:** `/ticket category-config` لتحديد رتبة الدعم والفئة والاسم والإيموجي وتفعيل/تعطيل كل قسم (cat_1..cat_4) مع مزامنة `ticket_panel_categories` للداشبورد، وتُرفض الأقسام المعطلة عند الاختيار.
- **البحث في الأرشيف:** `/ticket archive search:<q>` يبحث في صاحب التذكرة والقسم والسبب والقناة ومحتوى النسخة HTML.
- **مفتاح تقييم التذاكر:** `ticket_rating_enabled` في إعدادات السيرفر يتحكم في إرسال دعوة التقييم في الخاص وأزرار التقييم والنموذج المرتبط بها.
- **سوق الأعضاء:** `/shop market` لعرض العروض النشطة، `/shop sell <item_id> <price>` لعرض عنصر من مخزونك (يقفل العنصر بـ `is_listed` داخل معاملة ذرّية فلا يُباع مرتين)، `/shop cancel <listing_id>`، `/shop buy <listing_id>` (خصم المشتري + إيداع البائع + نقل ملكية العنصر + سجل حركتين `market_buy`/`market_sell` داخل معاملة واحدة).
- **سجل العملات:** `/account history [limit]` (وسابقاً `#account history`) يعرض آخر حركات Orbit من `coin_transactions`، ويُمنع نقل عنصر معروض في السوق حتى يُلغى عرضه.
- **واجهات الداشبورد الجديدة** (ضمن `src/dashboard/routes/guildExtras.js`، كلها `requireGuildPermission` + limiter):
  `GET /api/guild/:guildId/tickets/archives/search`، `GET/POST /api/guild/:guildId/tickets/canned`، `DELETE /api/guild/:guildId/tickets/canned/:id`، `PUT /api/guild/:guildId/tickets/panels/:panelId/categories/:section`، `GET /api/guild/:guildId/economy/transactions`، `GET /api/guild/:guildId/economy/market`، `DELETE /api/guild/:guildId/economy/market/:id`.
- **مزامنة Turso:** الجداول `nebula_guild_features` و`ticket_canned_responses` و`market_listings` ضمن المزامنة العامة، مع أعمدة `tickets.form_answers` و`user_inventory.is_listed` على الطرفين.
- **الترجمات:** 52 مفتاحاً جديداً EN/AR + جميع اللغات الـ37 في `src/lang/dict-i18n-extra4.js`.
- **الاختبارات:** `tests/test_sprint2.js` (راوتر الداشبورد + أوامر الشراء/السوق/السجل/الردود الجاهزة/البحث في الأرشيف + قيود المعاملات والمزامنة والترجمات).

## CI/CD والتشغيل

- `.github/workflows/tests.yml` يشغّل عند كل Push/PR: تثبيت التبعيات ثم `npm test`، والذي يشغّل تلقائياً عبر `pretest`: فحص حدود أوامر Discord (`scripts/check-command-limits.js`) وتدقيق التبعيات (`scripts/ci-audit.js` — يفشل عند وجود ثغرة Critical في تبعيات الإنتاج)، ثم كامل الاختبارات (الداشبورد والمخططات واكتمال الترجمات والمراحل 1–4 وSprint 2 وتكامل المسارات).
- `.github/dependabot.yml` يفتح تحديثات أسبوعية لتبعيات npm وDocker وGitHub Actions.
- فحوصات الصحة على Render: `/health` (Liveness)، `/ready` (جاهزية البوت والقاعدة)، `/api/version` (تأكيد الكوميت المنشور).
- Docker: `docker build -t nebula .` ثم `docker compose up -d` (يستخدم `HEALTHCHECK` داخلياً عبر Node دون أدوات إضافية).

## ملاحظات

- قاعدة البيانات Turso (SQLite عبر libsql) هي مصدر الحقيقة الدائم؛ قاعدة SQLite المحلية نسخة عمل تُزامَن منها وإليها. الحذف في الجداول العامة يُنشَر عبر شواهد حذف (tombstones) فلا تعود الصفوف المحذوفة من السحابة.
- جداول مؤقتة محلية عمداً لا تُزامَن: الأصوات المؤقتة، كاش الرسائل، كاش الترحيب الحديث (تُبنى من جديد عند الإقلاع).
- رسالة حالة الاتصال تُرسل مرة واحدة لكل تشغيل فعلي عبر مطالبة Turso حصرية، بلغة سيرفر قناة الحالة.
