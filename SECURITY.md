# سياسة الأمان — Nebula

نأخذ أمان البوت ولوحة التحكم وبيانات السيرفرات على محمل الجد. توضح هذه الوثيقة كيف نحمي النظام، وكيف تبلّغ عن ثغرة، وما الإعدادات الموصى بها للتشغيل العام.

## الإبلاغ عن ثغرة أمنية

- **لا تفتح Issue علنياً** لأي ثغرة أمنية.
- أرسل تقريراً خاصاً إلى مالك المستودع عبر GitHub Security Advisory (تبويب **Security → Report a vulnerability**) أو عبر سيرفر الدعم الرسمي.
- ضمّن في التقرير: وصفاً للثغرة، خطوات إعادة الإنتاج، التأثير المحتمل، وأي إثبات مفهوم (PoC) بدون بيانات حقيقية.
- نرد عادة خلال 48–72 ساعة، ونلتزم بعدم نشر التفاصيل قبل إصدار إصلاح.

## الإصدارات المدعومة

| الإصدار | مدعوم |
|---|---|
| أحدث `main` | ✅ |
| الفروع القديمة/التجريبية | ❌ |

## نموذج الأمان

### 1) أسرار البيئة
- التوكنات والمفاتيح تُقرأ من متغيرات البيئة فقط (`BOT_TOKEN`, `TURSO_AUTH_TOKEN`, `GEMINI_API_KEY`, `SESSION_SECRET`, ...) ولا تُكتب في الكود أو السجلات.
- `src/utils/logger.js` يحجب القيم الحساسة (توكنات، مفاتيح، روابط قاعدة البيانات) في السجلات النصية و JSON.
- `src/utils/secretBox.js` يشفّر الأسرار المخزّنة في قاعدة البيانات (مثل أسرار TOTP) بمعيار AES-256-GCM بمفتاح `ENCRYPTION_KEY` (أو اشتقاق آمن من `SESSION_SECRET`/`BOT_TOKEN` عند غيابه). الإخراج بصيغة `v1:<iv>:<tag>:<ciphertext>`.
- روابط الـ Webhook (Discord/Sentry/Top.gg) لا تُطبع أبداً في السجلات.

### 2) المصادقة والصلاحيات في الداشبورد
- تسجيل الدخول عبر Discord OAuth2 مع جلسات موقّعة (`express-session` + `SESSION_SECRET`) وكوكيز `HttpOnly`/`SameSite`.
- `requireAuth` يتحقق من وجود المستخدم، و`requireGuildPermission` يتحقق **حيّاً** من صلاحيات العضو في السيرفر (المالك أو `Administrator` أو `ManageGuild`) عند كل طلب API لإدارة سيرفر، مع سلوك fail-closed عند فشل التحقق.
- كل مسارات `/api/guild/:guildId/*` و`/api/guilds/:guildId/*` تتطلب صلاحية إدارة السيرفر (باستثناء مسارات المتجر العامة لأعضاء السيرفر و`/api/guild/:guildId/ai/chat` المحمي بصلاحية الإدارة وحدّ معدل).
- عمليات الشراء الحساسة (`/api/shop/*`) تتحقق من رمز CSRF في الجلسة (`x-csrf-token` أو `csrfToken`).
- `originGuard` (`src/dashboard/middleware/security.js`) يحظر أي طلب معدّل للبيانات (POST/PUT/PATCH/DELETE) قادم من أصل مختلف (Origin/Referer/Sec-Fetch-Site)، مع استثناء `/api/webhooks/` و`/internal/` فقط.
- `noStoreApi` يمنع تخزين ردود API المصادق عليها في المتصفحات/البروكسيات.
- `helmet` يضبط ترويسات الأمان: CSP، `X-Frame-Options`، `Referrer-Policy`، `X-Content-Type-Options`، و`Permissions-Policy` يقفل الكاميرا/المايك/الموقع/الدفع.
- `CSP_STRICT=1` يشغّل CSP صارمة بدون `unsafe-inline` (للصفحات المتوافقة)، و`CSP_REPORT_ONLY=1` لتجربة السياسات دون حظر.
- `2FA` (TOTP) متاح لحماية الحساب في الداشبورد، وأسراره مشفّرة في القاعدة.

### 3) صلاحيات البوت في ديسكورد
- روابط الدعوة العامة لا تطلب `Administrator` إطلاقاً؛ تستخدم `INVITE_PERMISSIONS` المحصورة في `src/utils/inviteLink.js`.
- أوامر الإدارة الحساسة (مثل `/tax` وإعدادات الضرائب) تتحقق من `ManageGuild` في مساري Slash والبادئة.
- البوت يعمل بـ Sharding تلقائي (`shards: 'auto'`) لدعم النمو العالمي.

### 4) حماية الطلبات والحدود
- حدود معدل (`express-rate-limit`) على API العام و`apiLimiter` (120/دقيقة) و`sensitiveActionLimiter` للعمليات الحساسة، مع مفاتيح مبنية على المستخدم/IP بشكل آمن لـ IPv6.
- `antiAbuse` يفرض فترات تهدئة على العمليات الحساسة.
- نقاط الفحص: `/health` (حيوية)، `/ready` (جاهزية Gateway + DB)، `/metrics` (Prometheus، محمي بـ`METRICS_TOKEN`).
- المحتوى القادم من المستخدم يُهرّب في HTML/الإيمبدات، والاستعلامات تستخدم Prepared Statements.

### 5) التنبيهات الأمنية الفورية
- `src/services/securityAlerts.js` يرسل تنبيهاً فورياً (مع تهدئة لكل نوع) إلى:
  - `SECURITY_WEBHOOK_URL` / `ALERT_WEBHOOK_URL` / `DISCORD_ALERT_WEBHOOK_URL` (Webhook ديسكورد)، و/أو
  - قناة `SECURITY_LOG_CHANNEL_ID` عبر البوت.
- الأحداث المرصودة: حظر `originGuard` للطلبات المشبوهة، محاولات وصول غير مصرّح بها (401/403) لـ API، محاولات Webhook غير موثّقة (Top.gg)، تدهور صحة النظام/تعافيها، فشل النسخ الاحتياطي أو سلامة القاعدة.
- `monitorAlerts` يراقب الصحة دورياً ويطلق تنبيه تدهور/تعافٍ.

### 6) القاعدة والنسخ الاحتياطي
- Turso (libSQL) هو مصدر الحقيقة الدائم، وSQLite المحلي نسخة عمل تُزامَن عبر Turso Sync.
- `dbMaintenance` يشغّل `PRAGMA integrity_check` دورياً ونسخة احتياطية محلية دورية (`BACKUP_DIR`) عبر طابور مهام خلفي بحد تزامن.
- سجلات تدقيق الداشبورد (`dashboard_actions`) تُسجّل كل إجراء إداري وتُعرض في قسم السجلات.

## الإعدادات الموصى بها للإنتاج

| المتغير | التوصية |
|---|---|
| `SESSION_SECRET` | قيمة عشوائية طويلة (32+ بايت)، لا تشاركها |
| `ENCRYPTION_KEY` | 32 بايت (hex/base64) لتشفير الأسرار المخزّنة |
| `SECURITY_WEBHOOK_URL` أو `SECURITY_LOG_CHANNEL_ID` | لتفعيل التنبيهات الفورية |
| `METRICS_TOKEN` | لتفعيل `/metrics` بأمان (بدونه معطّل) |
| `TOPGG_WEBHOOK_SECRET` | لتفعيل استقبال تصويت Top.gg والتحقق منه |
| `CSP_STRICT` | جرّبه مع `CSP_REPORT_ONLY=1` أولاً ثم فعّله بعد التحقق |
| `DISABLE_BOT_GATEWAY=1` | على خدمة الداشبورد فقط (Gateway على خدمة واحدة) |
| `LOG_OUTBOUND_IP` | اتركه فارغاً إلا عند الحاجة لفحص IP الصادر |

## نطاق خارجي

لا يشمل هذا المستودع أمن حسابات Discord نفسها أو بنية Render/Turso السحابية؛ التزم بإعدادات المزوّد (مفاتيح قوية، صلاحيات أقل ما يمكن، مراقبة النشاط).
