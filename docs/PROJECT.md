# AWCIT GPS — توثيق المشروع الكامل

> المرجع: الكود على `main` عند الكوميت `b0efc6a` (دمج PR #82، NestJS 12)، بتاريخ 10 ديسمبر 2026.
> كل رقم واسم ملف في الملف ده متأكد من الكود نفسه، وكل قسم مذكور جانبه الملف اللي بيتحقق منه.
> الغرض: أي مهندس أو AI يفتح الريبو يفهم المشروع ويقدر يشتغل عليه من غير ما يسأل.

---

## 0. إزاي تقرا الملف

| القسم | لمين |
| --- | --- |
| 1 إلى 5 | الصورة الكبيرة: الهدف، المعمارية، الستاك، الفولدرات |
| 6 إلى 9 | الخدمات: الداتابيز، الـAPI، الـWebSocket، استقبال الأجهزة |
| 10 | الواجهة (Next.js) |
| 11 إلى 13 | البيئة، التشغيل المحلي، الاختبارات، CI/CD والنشر |
| 14 إلى 17 | القرارات وأسبابها، المشاكل المعروفة، قواعد الشغل لأي AI، ملحق |

مصطلحات ظاهرة في الواجهة والكود:

| عربي | في الكود | معنى |
| --- | --- | --- |
| مركبة / عربية | `Vehicle` | السيارة اللي بتتراقب |
| جهاز | `Device` | جهاز التتبع نفسه، معرّف بالـIMEI |
| مجموعة | `VehicleGroup`, `GeofenceGroup`, `MapGroup` | تصنيف اختياري باسم فريد |
| نطاق / حدود جغرافية | `Geofence` | دايرة أو مضلع، مع تنبيه دخول/خروج |
| علامة / معلم | `Landmark` | نقطة على الخريطة (POI) |
| طريق | `Road` | خط ملوّن على الخريطة |
| رحلة | `Trip` | من أول حركة لحد 5 دقايق سكون |
| مشاركة | `VehicleShare` | لينك عام لعميل يشوف عربيات لحد تاريخ |
| تنبيه | `Alert` | تجاوز سرعة أو دخول/خروج نطاق |

---

## 1. نظرة عامة والهدف

AWCIT GPS منصة تتبع مركبات لشركة AWCIT. بتستقبل بيانات من أجهزة تتبع GPS، تعرض المواقع الحية على خريطة، تحفظ التاريخ والرحلات، وتطلع تنبيهات على الشاشة (تجاوز سرعة، دخول/خروج نطاق).

| بند | القيمة |
| --- | --- |
| الموقع الحي | https://awcit.tech |
| الريبو | `Ema-X-Solution/AWCIT-GPS` (public) |
| صورة الـDocker | `ghcr.io/ema-x-solution/awcit-gps:<commit-sha>` |
| السيرفر | VPS واحد، جنب مشروع تاني، Docker Compose مستقل على شبكة `awcit` |
| اللغة الافتراضية للواجهة | العربية (RTL)، ومعاها English و中文 وहिन्दी |

**الأنواع الثلاثة للمستخدمين:**

| النوع | مين | إيه اللي يشوفه |
| --- | --- | --- |
| `admin` | إدارة AWCIT | كل الأسطول، وكل شاشات الإعداد (أجهزة، مجموعات، مشاركة، مستخدمين، معالم، طرق) |
| `viewer` | عميل أو موظف محدود | بس العربيات المخصّصة له في `vehicle_access`، قراءة وتصدير، ومن غير أي كتابة |
| زائر بلينك مشاركة | عميل خارجي | صفحة `/share/<token>` للقراءة بس، بدون حساب |

**الوظايف الحية دلوقتي:** تسجيل دخول، خريطة حية بالأسطول، قائمة عربية، جدول عربيات مع فلتر وتصدير CSV، رحلات مع إعادة تشغيل، تقارير يومية، تنبيهات على الشاشة، نطاقات ومجموعات نطاقات، مجموعات عربيات، معالم وطرق، مشاركة بلينك، أجهزة (IMEI)، تفضيلات جدول لكل مستخدم، تبديل لغة وثيم.

**اللي لسه مش مبني:** أوامر للأجهزة، كاميرات، صيانة، مهام، سواقين، حالات (cases)، تنبيهات بالإيميل أو واتساب، تعدد الشركات (multi-tenant)، قراءات حساسات الوقود.

---

## 2. المعمارية

```
        أجهزة GPS (Teltonika)
                │  TCP 5027, Codec 8/8E
                ▼
        ┌────────────────┐
        │  ingest        │  NestJS (application context، من غير HTTP)
        │  apps/ingest   │  بيفك الباكت، بيحفظ، بيشغّل قواعد الرحلات والتنبيهات
        └───────┬────────┘
                │ Prisma + pg_notify
                ▼
        ┌────────────────┐        LISTEN/NOTIFY        ┌────────────────┐
        │  PostgreSQL 16 │ ───────────────────────────► │  api           │
        │  (شبكة awcit)  │ ◄─────────────────────────── │  apps/api      │
        └────────────────┘        Prisma reads         │  REST + /ws    │
                ▲                                       └───────┬────────┘
                │                                               │ HTTP + WebSocket
                │                                       ┌───────▼────────┐
                │                                       │  web           │
                │                                       │  apps/web      │
                │                                       │  Next.js 15    │
                │                                       └───────┬────────┘
                │                                               │
        ┌───────┴────────┐                            ┌─────────▼──────────┐
        │  backup        │                            │  nginx (front)     │
        │  pg_dump يومي  │                            │  443 → web + /api  │
        └────────────────┘                            └────────────────────┘
```

**أربع خدمات تطبيقية من صورة Docker واحدة:**

| الخدمة | الأمر | البورت | الدور |
| --- | --- | --- | --- |
| `ingest` | `node apps/ingest/dist/main.js` | 5027 (منشور على الهوست) | TCP للأجهزة، من غير HTTP |
| `api-blue` / `api-green` | `node apps/api/dist/main.js` | 4000 (جوه الشبكة فقط) | REST تحت `/api` + WebSocket على `/ws` |
| `web-blue` / `web-green` | `npm start -w @awcit/web` | 3000 (جوه الشبكة فقط) | Next.js، بيقرأ `API_URL` بتاع الفتحة |
| `migrate` | `npm run db:migrate` | — | بيشتغل مرة واحدة في كل نشر قبل التطبيقات |

**ليه الاستقبال والـAPI منفصلين:** الاتصال بالأجهزة TCP طويل العمر، والتحديث على الشاشة HTTP. لو الـAPI وقع، الأجهزة تفضل تبعت والبيانات تتحفظ. الاتنين بيتكلموا عن طريق PostgreSQL بس (`pg_notify` من الـingest، `LISTEN` في الـapi)، فمفيش رسايل مباشرة بينهم ومفيش broker خارجي.

**Blue/green:** لكل من `api` و`web` فتحتين (`blue` و`green`). النشر بيشغّل الفتحة اللي مش شغالة، يستنى `/api/health` و`/` يردوا، وبعدين يغيّر ملف واحد في البروكسي (`active-slot.inc`) ويعمل `nginx -s reload`. لو الفتحة الجديدة ما ردّتش، البروكسي ما بيتلمسش والموقع القديم بيفضل شغال. التفاصيل في القسم 13.

---

## 3. الستاك والإصدارات الفعلية

الإصدارات دي من `package-lock.json` (المثبَّت فعلاً)، مش من `^` في `package.json`:

| المكوّن | الإصدار | مصدره |
| --- | --- | --- |
| Node.js | 24 (`engines: >=24.9.0`، `.nvmrc` = `24`، صورة `node:24-bookworm-slim`) | `package.json`, `Dockerfile` |
| TypeScript | 5.9.3 | `package-lock.json` |
| NestJS | 12.6.3 (`common`, `core`, `platform-express`, `platform-ws`, `websockets`)، `@nestjs/jwt` 12.0.5 | `apps/api/package.json` |
| Next.js | 15.5.29 (App Router) | `apps/web/package.json` |
| React | 19.3.1 | `apps/web/package.json` |
| Tailwind CSS | 4.3.5 | `apps/web/package.json` |
| Prisma | 6.19.3 (`prisma` + `@prisma/client`) على `main`؛ الترقية لـ7 على فرع `chore/prisma-7` (شوف 6.7) | `packages/db/package.json` |
| PostgreSQL | 16 (`postgres:16-alpine`) | `docker-compose.yml` |
| Leaflet | 1.9.4 + `leaflet.markercluster` 2.0.0 | `apps/web/package.json` |
| MapLibre GL | 6.21.0 + `@maplibre/maplibre-gl-leaflet` 0.1.4 | `apps/web/package.json` |
| ws | 8.23.1 (override في الجذر) | `package.json` |
| pg | 8.23.1 (عميل Postgres في الـapi، و`LISTEN/NOTIFY`) | `apps/api/package.json` |
| class-validator / class-transformer | 0.14.4 / 0.5.1 | `apps/api/package.json` |
| Jest / ts-jest | 30.5.2 / 29.4.15 | كل الحزم |
| embedded-postgres | 19.0.0-beta.20 (للتطوير المحلي بس) | `package.json` |

**ملاحظة عن npm workspaces:** المشروع monorepo بـnpm workspaces (`packages/*`, `apps/*`)، والأوامر بتتنفذ من الجذر بـ`-w <package>`. فيه `overrides` لـ`ws` و`postcss` في `package.json` الجذر.

---

## 4. هيكل الفولدرات ودور كل حزمة

```
awcit-gps/
├── apps/
│   ├── api/          NestJS REST + WebSocket (كل الـendpoints)
│   ├── ingest/       NestJS TCP server للأجهزة (بورت 5027)
│   └── web/          Next.js dashboard
├── packages/
│   ├── core/         @awcit/core — أنواع مشتركة، واجهة الجهاز، geo، power، كلمات السر
│   └── db/           @awcit/db — Prisma schema + migrations + seed + maintenance
├── deploy/
│   ├── deploy.sh     سكربت النشر (blue/green) اللي بيتنفّذ على السيرفر
│   └── proxy/        نسخة مرجعية من إعداد nginx
├── scripts/
│   ├── dev-db.mjs        Postgres محلي مؤقت (من غير Docker)
│   ├── simulate.mjs      جهاز FMB920 وهمي بيبعت Codec 8E
│   └── send-history.mjs  بيبعت رحلة 20 دقيقة كتاريخ للمراجعة
├── .github/workflows/  ci.yml + deploy.yml
├── docker-compose.yml  كل الخدمات + backup
├── Dockerfile          صورة واحدة لكل الخدمات
└── .env.example        كل المتغيرات بأسماء بس
```

**دور الحزم:**

| الحزمة | إيه اللي فيها | مين بيستخدمها |
| --- | --- | --- |
| `@awcit/core` | `NormalizedPosition` (الشكل الموحّد لأي قراءة GPS)، `DeviceAdapter` و`ProtocolSession` (واجهة بروتوكول الجهاز)، `distanceMeters` (Haversine)، `readPowerState` (مصدر الكهرباء من IO)، `hashPassword`/`verifyPassword` (scrypt) | api, ingest, db |
| `@awcit/db` | `schema.prisma` + `prisma/migrations/*` + `seed.ts` + `ensurePartitions`/`dropExpiredData` + `createPrisma()` | api, ingest |
| `@awcit/ingest` | TCP listener، Teltonika session/parser، frame handler، قواعد الرحلات/السرعة/النطاقات، geocoder، maintenance | — |
| `@awcit/api` | Auth، مركبات، أجهزة، مواقع، تنبيهات، نطاقات، مشاركة، معالم/طرق، تقارير، تفضيلات، مستخدمين، realtime | web |
| `@awcit/web` | Next.js App Router + مكوّنات الخريطة والجداول + i18n | — |

**أهم الملفات (لو هتلمس حاجة، ابدأ من هنا):**

| الملف | ليه مهم |
| --- | --- |
| `apps/api/src/main.ts` | bootstrap: prefix `api`، `ValidationPipe` (whitelist + transform)، `WsAdapter`، إلزام `JWT_SECRET` 16 حرف على الأقل |
| `apps/api/src/auth/auth.guard.ts` | الحارس العام لكل المسارات: كوكي/بيرر، فحص الدور من الداتابيز كل طلب، `@Public()` و`@AdminOnly()` |
| `apps/api/src/common/vehicle-scope.ts` | مين يشوف أنهي عربية (`vehicleScope`)، و`assertVehicleAccess` |
| `apps/api/src/vehicles/vehicles.service.ts` | شكل رد العربية الواحد `view()`، القائمة، الجدول، التصدير |
| `apps/api/src/vehicles/status-options.ts` | العشرة فلتر (`state`) بتعريفهم المزدوج Prisma + SQL |
| `apps/api/src/vehicles/vehicles.sql.ts` | استعلام الجدول بـSQL خام: الحالة محسوبة مرة واحدة، الترتيب، الترقيم |
| `apps/api/src/realtime/realtime.gateway.ts` | WebSocket `/ws`، التكت، البث |
| `apps/api/src/realtime/pg-listener.service.ts` | `LISTEN vehicle_updated, alert_created` مع إعادة اتصال |
| `apps/ingest/src/tcp/connection.ts` | دورة حياة اتصال جهاز واحد (طابور معالجة بالترتيب) |
| `apps/ingest/src/adapters/teltonika/teltonika.session.ts` | تقسيم البايتات لـlogin وdata frames + CRC |
| `apps/ingest/src/processing/frame-handler.service.ts` | من الفريم للداتابيز: فحص الجهاز، الحفظ، تحديث الحالة، ack |
| `apps/ingest/src/processing/vehicle-processor.service.ts` | قواعد الرحلات وتجاوز السرعة والنطاقات لكل عربية |
| `packages/db/prisma/schema.prisma` | مصدر الحقيقة للداتابيز |
| `deploy/deploy.sh` | النشر والتبديل والتراجع |
| `apps/web/src/components/map/layers.ts` | طبقات الخريطة ومصادرها ومفتاح Esri |
| `apps/web/src/lib/realtime.ts` | عميل WebSocket (تكت + إعادة اتصال) |

---

## 5. خريطة مهام شائعة

| عايز تعمل إيه | ابدأ من |
| --- | --- |
| تضيف endpoint جديد | controller في `apps/api/src/<module>/`، الـDTO جواه بـclass-validator، و`@AdminOnly()` لو كتابة |
| تضيف عمود لعربية | `packages/db/prisma/schema.prisma` + migration جديدة + `view()` في `vehicles.service.ts` + `UpdateVehicleDto` |
| تضيف نوع جهاز جديد | adapter في `apps/ingest/src/adapters/<name>/` + سطر في `adapter-registry.ts` |
| تضيف قاعدة تنبيه | `apps/ingest/src/processing/` (المنطق النقي في ملف لوحده + خدمة التنفيذ) |
| تضيف شاشة | `apps/web/src/app/(app)/<route>/page.tsx` + مكوّن في `components/` + `href` في `components/layout/nav.ts` |
| تغيّر شكل الخريطة | `apps/web/src/components/map/*` (الطبقات في `layers.ts`، الأدوات في `map-tools.ts`) |
| تغيّر النشر | `deploy/deploy.sh` + `docker-compose.yml` + `.github/workflows/deploy.yml` |

---

## 6. الداتابيز

المصدر: `packages/db/prisma/schema.prisma` + `packages/db/prisma/migrations/*`. كل الجداول snake_case في الداتابيز، والأسماء في Prisma camelCase مع `@map`.

### 6.1 الـenums

| Enum | القيم |
| --- | --- |
| `UserRole` | `admin`, `viewer` |
| `AlertType` | `overspeed`, `geofence_enter`, `geofence_exit` |

### 6.2 الجداول

**`users`** — الحسابات.

| عمود | نوع | ملاحظات |
| --- | --- | --- |
| `id` | uuid PK | `gen_random_uuid()` |
| `email` | text unique | بيتخزن lowercase |
| `password_hash` | text | `scrypt` بشكل `salt_hex:hash_hex` |
| `role` | `UserRole` | افتراضي `viewer` |
| `created_at` | timestamptz(3) | |

**`vehicles`** — العربية، ومعاها آخر حالة معروفة (denormalized للسرعة في القائمة).

| مجموعة الأعمدة | الأعمدة |
| --- | --- |
| أساسي | `id` uuid PK، `name`، `plate`، `type`، `speed_limit_kmh` int default 100، `created_at` |
| آخر حالة (يكتبها الـingest) | `last_lat`، `last_lon`، `last_speed_kmh`، `last_heading`، `last_position_at`، `ignition`، `last_attributes` jsonb، `last_address`، `last_address_at` |
| متقدّم (تبويب Advanced) | `group_id` → `vehicle_groups`، `phone`، `install_date`، `sim_activated_at`، `sim_expires_at` (date)، `registration_no`، `vin`، `owner_name`، `notes`، `comment` |
| أيقونة (تبويب Icons) | `icon_type` (`arrow`/`side`)، `icon_color_moving`، `icon_color_stopped`، `icon_color_offline`، `icon_color_engine`، `icon_color_blocked` |
| دقة (تبويب Accuracy) | `gps_check`، `detect_move_by` (`gps`/`ignition`)، `detect_speed_by` (`gps`/`obd`)، `min_move_speed_kmh` default 6، `fuel_increase_threshold`، `fuel_theft_threshold` |
| ذيل (تبويب Trail) | `trail_color` default `#33cc33`، `trail_length` 0..10 default 5 |

Indexes: `(group_id)`، `(last_position_at)`. قيود CHECK على المدى في migration 0003 (`min_move_speed_kmh` 0..200، نسب الوقود 0..100، `trail_length` 0..10، `icon_type` و`detect_*` من القيم المسموحة).

**`devices`** — جهاز التتبع.

| عمود | نوع | ملاحظات |
| --- | --- | --- |
| `id` | uuid PK | |
| `imei` | text unique | 15 رقم، ده اللي بيعرّف الجهاز في الـTCP |
| `model` | text | مثلاً `FMB920` |
| `protocol` | text default `teltonika` | مفتاح الـadapter |
| `vehicle_id` | uuid nullable → vehicles | `ON DELETE SET NULL` |
| `last_seen_at` | timestamptz | بيتحدث مع كل باكت |
| `enabled` | boolean default true | لو `false`، الـingest بيرفضه ويقفل الجلسة |
| `created_at` | timestamptz | |

**`positions`** — التاريخ الخام، مقسّم شهرياً (partitioned by range على `ts`).

| عمود | نوع |
| --- | --- |
| `device_id` uuid، `ts` timestamptz(3) | مفتاح أساسي مركّب `(device_id, ts)` |
| `vehicle_id` uuid nullable | بيتنسخ وقت الحفظ |
| `lat`، `lon`، `speed_kmh`، `heading`، `altitude`، `satellites`، `gps_valid` | القراءة |
| `attributes` jsonb | كل IO الجهاز + الأسماء المفهومة |
| `received_at` timestamptz | وقت الاستقبال |

Index: `(vehicle_id, ts DESC)`. الحفظ بـ`createMany({ skipDuplicates: true })` فإعادة إرسال نفس الباكت آمنة.

**`trips`** — رحلة.

`id`، `vehicle_id` (cascade)، `started_at`، `ended_at` (null لو مفتوحة)، `start_lat/lon`، `end_lat/lon`، `distance_m`، `max_speed_kmh`، `last_moving_at`. Index `(vehicle_id, started_at DESC)`.

**`geofences`** — نطاق.

`id`، `name`، `shape` (`polygon` افتراضي، أو `circle`)، `color` default `#7d7d7d`، `visible`، `speed_limit_kmh`، `center_lat/lon`، `radius_m`، `polygon` jsonb (`[{"lat":..,"lon":..}, ...]`)، `alert_on_enter`، `alert_on_exit`، `created_at`، `group_id` → `geofence_groups`.

**`geofence_vehicles`** — ربط نطاق بعربيات + آخر حالة دخول.

`geofence_id` + `vehicle_id` (PK مركّب)، `inside` boolean nullable. **نطاق من غير أي صف هنا = نطاق عام بيشوف كل العربيات.**

**`geofence_groups`** — مجموعات النطاقات: `id`، `name` unique، `created_at`، `updated_at`.

**`alerts`** — التنبيهات.

`id`، `type` (`AlertType`)، `vehicle_id` (cascade)، `geofence_id` (بدون FK)، `occurred_at`، `lat`، `lon`، `data` jsonb، `read_at` (**مهجور**)، `created_at`. Indexes `(created_at DESC)` و`(vehicle_id, created_at DESC)`.

**`alert_reads`** — قراءة كل حساب لوحده: `alert_id` + `user_id` (PK مركّب)، `read_at`.

**`vehicle_groups`** — مجموعات العربيات: `id`، `name` unique، `created_at`، `updated_at`.

**`vehicle_access`** — مين يشوف أنهي عربية: `vehicle_id` + `user_id` (PK مركّب)، `expires_at` nullable، `created_at`. ده أساس الـviewer scope.

**`user_preferences`** — إعدادات الشاشة لكل مستخدم: `user_id` PK، `vehicles_table` jsonb (`{columns, sort, dir, pageSize}`)، `updated_at`.

**`vehicle_shares`** — لينك مشاركة: `id`، `name`، `description`، `emails`، `token` unique (`randomBytes(24)` base64url)، `expires_at`، `revoked_at`، `created_at`.

**جداول ربط المشاركة** (كلها PK مركّب `(share_id, X)`): `vehicle_share_devices`، `vehicle_share_geofences`، `vehicle_share_landmarks`، `vehicle_share_roads`.

**`landmarks`** — `id`، `name`، `description`، `icon` default `pin`، `lat`، `lon`، `group_id` → `map_groups`، `created_at`.

**`roads`** — `id`، `name`، `color` default `#1938ff`، `points` jsonb (خط بالترتيب)، `group_id` → `map_groups`، `created_at`.

**`map_groups`** — مجموعة طبقة خريطة: `id`، `name`، `kind` (`landmark` أو `road`)، `created_at`.

**`overspeed_state`** — حلقة تجاوز السرعة الجارية لكل عربية، في الداتابيز عشان ما تتكررش بعد restart: `vehicle_id` PK، `over_since`، `alerted`، `updated_at`.

**`geocode_cache`** — نتيجة عكس العنوان: `key` PK (`lat,lon` مقرّبة 3 خانات ≈111 م)، `lat`، `lon`، `display_name`، `created_at`.

**`raw_packets`** — الباكت الخام للتشخيص: `id` bigserial، `imei`، `hex`، `received_at`. بيتشال بعد 14 يوم.

### 6.3 العلاقات (ملخص)

```
users ──1:1── user_preferences
users ──1:n── vehicle_access ──n:1── vehicles
users ──1:n── alert_reads ──n:1── alerts
vehicles ──1:n── devices
vehicles ──1:n── trips
vehicles ──1:n── alerts
vehicles ──1:n── geofence_vehicles ──n:1── geofences
vehicles ──n:1── vehicle_groups
vehicles ──1:1── overspeed_state
geofences ──n:1── geofence_groups
vehicle_shares ──n:n── vehicles / geofences / landmarks / roads
landmarks, roads ──n:1── map_groups
```

الحذف: `vehicles` cascade على trips/alerts/geofence_vehicles/vehicle_access/overspeed_state و`SET NULL` على devices. حذف مجموعة عربيات أو نطاقات بينزّل `group_id` لـnull وما بيحذفش الأعضاء.

### 6.4 التقسيم والاحتفاظ (partitioning & retention)

دالتين في Postgres متعرّفين في migration `0001_init`:

| الدالة | بتعمل إيه | مين بيناديها |
| --- | --- | --- |
| `ensure_position_partitions(months_ahead int default 2)` | بتنشئ partition لكل شهر من الشهر اللي فات لحد `months_ahead` قدام، باسم `positions_YYYY_MM` | الـingest كل 6 ساعات (`Maintenance`) وفي آخر الـmigration |
| `drop_expired_positions(retention_months int)` | بتحذف partitions أقدم من الحد، وبتنضّف `positions_default` | الـingest كل 6 ساعات |

`dropExpiredData` في `packages/db/src/maintenance.ts` كمان بتحذف `trips` و`alerts` الأقدم من `RETENTION_MONTHS` (12 افتراضي) و`raw_packets` الأقدم من `RAW_PACKET_RETENTION_DAYS` (14 افتراضي). كل الصفوف اللي برّه أي شهر بتقع في `positions_default`.

### 6.5 الميجريشنز (لحد 0013)

| # | الملف | إيه اللي بتعمله |
| --- | --- | --- |
| 0001 | `init` | users, vehicles, devices, positions (partitioned), trips, geofences, geofence_vehicles, alerts, raw_packets + indexes + دوال التقسيم |
| 0002 | `battery_address` | `vehicles.last_address`/`last_address_at` + جدول `geocode_cache` |
| 0003 | `vehicle_details` | أعمدة تبويبات العربية (مجموعة نصية وقتها، أيقونة، دقة، ذيل) + `devices.enabled` + CHECKs |
| 0004 | `vehicle_groups` | جدول `vehicle_groups` و`user_preferences`، نقل `group_name` النصي لمجموعات حقيقية مع فحص إن مفيش اسم ضاع، وبعدين حذف العمود |
| 0005 | `geofence_platform_fields` | `color`, `visible`, `speed_limit_kmh`, `created_at` للنطاق + `shape` افتراضي `polygon` |
| 0006 | `geofence_groups` | جدول `geofence_groups` + `geofences.group_id` |
| 0007 | `alert_reads` | قراءة التنبيه لكل حساب بدل علم واحد |
| 0008 | `vehicle_access` | مين يشوف أنهي عربية |
| 0009 | `vehicle_shares` | لينك مشاركة لعربية واحدة (`vehicle_id` وقتها) |
| 0010 | `share_details` | `description` و`emails` للمشاركة |
| 0011 | `share_devices` | المشاركة بقت مجموعة عربيات + نطاقات (`vehicle_share_devices`, `vehicle_share_geofences`)، ونقل البيانات من `vehicle_id` وحذف العمود |
| 0012 | `landmarks_roads` | `map_groups`, `landmarks`, `roads`, وربطهم بالمشاركة |
| 0013 | `overspeed_state` | جدول حالة تجاوز السرعة في الداتابيز |

الميجريشنز مكتوبة SQL يدوي بأسلوب آمن: إضافات فقط أو نقل بيانات مع فحص قبل الحذف. أي migration جديدة لازم تمشي بنفس الأسلوب (nullable أو default، ونقل البيانات في نفس الملف، وفحص قبل `DROP COLUMN`).

### 6.6 تشغيل الميجريشنز والـseed

```bash
npm run db:migrate                       # = prisma migrate deploy في @awcit/db
npm run db:generate                      # = prisma generate
ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD=change-me npm run seed -w @awcit/db
ADMIN_EMAIL=... ADMIN_PASSWORD=... SEED_DEMO=1 npm run seed -w @awcit/db   # + 3 عربيات و3 أجهزة وهمية
```

الـseed بيعمل upsert للمشرف (idempotent) وما بيغيّرش كلمة سر موجودة.

في النشر، `migrate` خدمة منفصلة في `docker-compose.yml` بتشتغل قبل `api`/`web`/`ingest` (`npm run db:migrate`).

### 6.7 Prisma 7 (الترقية الجارية)

`main` لسه على Prisma 6.19.3. فيه فرع `chore/prisma-7` (PR #83) بينقل لـPrisma 7، والتغييرات الجوهرية فيه:

| قبل (6) | بعد (7) |
| --- | --- |
| generator `prisma-client-js`، الكلاينت في `node_modules` | generator `prisma-client` بمخرَج `packages/db/src/generated/prisma` و`moduleFormat = "cjs"` (المجلد متجاهَل في git وبيتولّد في البناء) |
| `url = env("DATABASE_URL")` جوه `datasource` | `url` اتشال من السكيما وبقى في `packages/db/prisma.config.ts` (schema + migrations path + `DATABASE_URL`)، والملف بيحمّل `dotenv` |
| الكلاينت بيتكلم مع الداتابيز بنفسه | لازم driver adapter: `@prisma/adapter-pg` مع `PrismaPg` |
| `new PrismaClient()` | `createPrismaOptions()` و`createPrisma()` في `@awcit/db`، و`PrismaService` في api وingest بينادوا `super(createPrismaOptions())` |

حاجات لازم تعرفها لو بتراجع كود v7: `prisma migrate reset --skip-seed` اتشال من الـCLI، والتحقق من SSL بقى من مسؤولية `node-pg`، و`prisma generate` لازم يشتغل في بناء الصورة من غير `DATABASE_URL`.

---

## 7. الـAPI

### 7.1 قواعد عامة

| بند | التفصيل |
| --- | --- |
| البادئة | كل المسارات تحت `/api` (`app.setGlobalPrefix('api')`) |
| البورت | 4000 (`API_PORT`) |
| التحقق | `ValidationPipe({ whitelist: true, transform: true })`: أي حقل مش في الـDTO بيتشال، والأرقام بتتحول |
| المصادقة | كوكي `awcit_session` (HttpOnly, SameSite=Lax, Secure في الإنتاج) أو هيدر `Authorization: Bearer <token>` |
| الحارس | `AuthGuard` مسجّل `APP_GUARD` على كل المسارات. `@Public()` بيفتح مسار، `@AdminOnly()` بيقفل على `role=admin` |
| فحص الدور | الدور والحساب بيتقروا من الداتابيز في كل طلب، فتغيير الدور أو حذف الحساب بيسري فوراً مش بعد 12 ساعة |
| كتابة بالكوكي | أي `POST/PATCH/PUT/DELETE` جاي بالكوكي لازم `Origin` مطابق للـ`Host`، وإلا 403 (`Cross-origin write refused`) |
| رد غير مصرّح | 401 لما الجلسة غلط أو منتهية، و403 لما الحساب مش admin (الـweb بيعمل sign-out على 401 بس) |
| الـscope | admin بيشوف كل حاجة (`null`)، viewer بيشوف بس `vehicle_access` غير المنتهية، ومن غير أي صف = مفيش عربيات مش كلها |
| عربية برّه الـscope | 404 مش 403، عشان ما يتأكدش وجودها |
| الأخطاء | `mapPrismaError` بيحوّل P2002 → 409، P2003 → 400، P2025 → 404 |

**الجلسة:** الـJWT 12 ساعة (`jwtExpiresIn: '12h'`). معاه كوكيين مقروئين من الصفحة (`awcit_role`, `awcit_signed_in`) مالهمش أي سر، بيستخدموا لرسم الأزرار بس.

**حد المحاولات:** `LoginThrottle` في الذاكرة، 10 محاولات فاشلة لكل `(IP + email)` في 15 دقيقة، وبعدها 429 مع عدد الثواني. محاولة ناجحة بتصفّر العدّاد.

### 7.2 جدول الـendpoints

`Auth` = محتاج جلسة. `Admin` = محتاج `role=admin`.

#### Health

| Method | Path | الصلاحية | الرد |
| --- | --- | --- | --- |
| GET | `/api/health` | عام | `{"status":"ok"}` بعد `SELECT 1` على الداتابيز |

#### Auth

| Method | Path | الصلاحية | الطلب | الرد |
| --- | --- | --- | --- | --- |
| POST | `/api/auth/login` | عام | `{email, password}` | `{token, user:{id,email,role}}` + `Set-Cookie` (3 كوكيز). 401 لو غلط، 429 لو متجاوز الحد |
| GET | `/api/auth/me` | Auth | — | `{id, email, role}` |
| POST | `/api/auth/logout` | عام | — | `{ok:true}` + كوكيز ممسوحة |
| GET | `/api/auth/ws-ticket` | Auth | — | `{ticket, expiresIn: 60}` |

#### Vehicles

| Method | Path | الصلاحية | ملاحظات |
| --- | --- | --- | --- |
| GET | `/api/vehicles` | Auth (scope) | القائمة الحية. من غير `page`/`pageSize` بيرجّع array، ومعاهم بيرجّع `{items, total, page, pageSize, totalPages}` |
| GET | `/api/vehicles/states` | Auth | العشرة فلتر: `{rows:[{right:{key,labelAr,labelEn,supported}, left:{...}}]}` |
| GET | `/api/vehicles/table` | Auth (scope) | `{rows, total, page, pageSize, totalPages, generatedAt}` |
| GET | `/api/vehicles/export.csv` | Auth (scope) | `text/csv` بـBOM، أقصى 50,000 صف وإلا 400 |
| GET | `/api/vehicles/groups` | Auth (scope) | `[{id, name, memberCount, memberIds, updatedAt, matchedCount?}]` |
| POST | `/api/vehicles/groups` | Admin | `{name, vehicleIds?}`، 409 لو الاسم موجود |
| PATCH | `/api/vehicles/groups/:id` | Admin | `{name}` |
| PUT | `/api/vehicles/groups/:id/members` | Admin | `{vehicleIds}` = العضوية الكاملة بعد الطلب |
| DELETE | `/api/vehicles/groups/:id` | Admin | 204، والعربيات بتفضل من غير مجموعة |
| GET | `/api/vehicles/:id` | Auth (scope) | شكل العربية + `attributes` الخام |
| GET | `/api/vehicles/:id/access` | Admin | `[{userId, email, role, expiresAt}]` |
| PUT | `/api/vehicles/:id/access` | Admin | `{userIds:[...], expiresAt?}` |
| POST | `/api/vehicles` | Admin | `{name, plate?, type?, speedLimitKmh? (10..250)}` |
| PATCH | `/api/vehicles/:id` | Admin | أي حقل من تبويبات العربية (شوف 7.4) |
| DELETE | `/api/vehicles/:id` | Admin | بيحذف معاه الرحلات والتنبيهات والصلاحيات |

**مفاتيح الاستعلام المشتركة (القائمة + الجدول + التصدير + مجموعات العربيات):**

| المفتاح | معناه |
| --- | --- |
| `state` | واحد أو أكثر من العشرة فلتر، بيتجمعوا بـOR |
| `seenFromSeconds` / `seenToSeconds` | عمر آخر قراءة بالثواني (من/إلى) |
| `online` / `offline` | بالدقايق: متصل خلال آخر N دقيقة / آخر تواصل من M دقيقة أو أقدم |
| `groupId` | uuid مجموعة أو `none` |
| `q` | نص في الاسم أو اللوحة أو IMEI أو المالك |
| `sort` | `name`, `plate`, `status`, `speedKmh`, `lastSeen`, `simExpires`, `group`, `imei` |
| `dir` | `asc` / `desc` |
| `page` / `pageSize` | `pageSize` في الجدول من `20/100/200` |
| `fields=live` | بيرجّع الحقول اللي الخريطة بترسمها بس |
| `columns` / `lang` | للتصدير: أعمدة بالترتيب، و`ar`/`en` للعناوين |

**شكل العربية في القائمة (`view()`):** `id, name, plate, type, speedLimitKmh, lat, lon, speedKmh, heading, ignition, lastPositionAt, batteryPct, power{source,externalVoltageV,batteryVoltageV,batteryLevelPct}, address, online, engineStatus, isExpired, active, status, groupId, groupName, imei, deviceEnabled, simExpiresAt, lastSeenAt` + حقول تبويبات الإعداد (`phone, installDate, ... trailLength`) عشان الفورم يفتح على المخزّن.

**`status` (شارة الصف) بأولوية واحدة:** `disabled` (جهاز مطفّي) ← `expired` (شريحة منتهية) ← `offline` (آخر قراءة أقدم من `OFFLINE_AFTER_SECONDS`) ← `moving` (سرعة > 3) ← `idle` (المحرك شغال) ← `stopped`.

**العشرة فلتر (`state`):**

| الكود | عربي | الشرط |
| --- | --- | --- |
| `move` | متحرك | قراءة حديثة + سرعة > 3 |
| `stop` | متوقف | قراءة حديثة + سرعة ≤ 3 |
| `park` | موقف | قراءة حديثة + سرعة ≤ 3 + المحرك واقف |
| `idle` | خامل | قراءة حديثة + سرعة ≤ 3 + المحرك شغال |
| `engine_on` | المحرك شغال | `ignition = true` |
| `engine_off` | المحرك واقف | `ignition = false` أو null |
| `online` | متصل | آخر قراءة خلال `OFFLINE_AFTER_SECONDS` |
| `offline` | غير متصل | غير كده |
| `expired` | منتهي | `sim_expires_at <= اليوم` |
| `inactive` | غير نشط | عنده جهاز وكل أجهزته مطفّية |

#### Devices (كلها Admin)

| Method | Path | الطلب | ملاحظات |
| --- | --- | --- | --- |
| GET | `/api/devices` | — | مع `vehicle:{id,name}` |
| POST | `/api/devices` | `{imei (15 رقم), model?, protocol?, vehicleId?}` | |
| PATCH | `/api/devices/:id` | `{model?, enabled?, vehicleId?}` | لو ربط بمركبة، بيحدّث `positions.vehicle_id` للصفوف القديمة اللي بلا مركبة |
| DELETE | `/api/devices/:id` | — | |

#### Positions & Trips

| Method | Path | ملاحظات |
| --- | --- | --- |
| GET | `/api/vehicles/:id/positions?from&to&limit` | `from`/`to` إلزامي (ISO). قراءات `gpsValid` بس، تصاعدي. `limit` افتراضي 5000 وأقصى 20000، وأي رقم مش صحيح موجب = 400 |
| GET | `/api/vehicles/:id/trips?from&to&limit` | تنازلي، `limit` افتراضي 200 وأقصى 2000 |

#### Alerts

| Method | Path | ملاحظات |
| --- | --- | --- |
| GET | `/api/alerts?type&unread&vehicleId` | أحدث 200، مع `vehicle:{id,name,plate}` و`readAt` الخاص بالحساب |
| POST | `/api/alerts/:id/read` | `{id, readAt}` |
| POST | `/api/alerts/read-all` | `{updated: n}` (أقصى 5000) |

#### Geofences

| Method | Path | الصلاحية | ملاحظات |
| --- | --- | --- | --- |
| GET | `/api/geofences` | Auth | كل النطاقات مع `vehicleIds` و`groupId`/`groupName` |
| GET | `/api/geofences/groups` | Auth | `[{id, name, zoneCount, zoneIds, updatedAt}]` + فلتر `q` و`hasZones` |
| POST | `/api/geofences` | Admin | شكل النطاق: `{name, shape, color, visible, speedLimitKmh?, centerLat?, centerLon?, radiusM?, polygon?, alertOnEnter, alertOnExit, vehicleIds?, groupId?}` |
| PATCH | `/api/geofences/:id` | Admin | نفس الحقول اختيارية. `assertShape` بيضمن دايرة ليها مركز ونصف قطر ≥10م، أو مضلع ≥3 نقاط |
| PATCH | `/api/geofences/:id/visibility` | Admin | `{visible}` |
| DELETE | `/api/geofences/:id` | Admin | |
| POST/PATCH/PUT/DELETE | `/api/geofences/groups...` | Admin | زي مجموعات العربيات |

#### Shares

| Method | Path | الصلاحية | ملاحظات |
| --- | --- | --- | --- |
| GET | `/api/shares?vehicleId&q` | Admin | أحدث 200، الشكل `toRow`: `{id, name, description, emails, token, path, vehicles[], vehicleIds[], vehicleId, vehicleName, plate, geofenceIds[], landmarkIds[], roadIds[], expiresAt, expired, active, createdAt}` |
| POST | `/api/shares` | Admin | `{name, expiresAt?, description?, emails?, vehicleIds?, geofenceIds?, landmarkIds?, roadIds?}` |
| POST | `/api/vehicles/:id/shares` | Admin | نفس الحاجة لعربية واحدة |
| PATCH | `/api/shares/:id` | Admin | نفس الحقول + `active` (بيقلب `revoked_at`) |
| DELETE | `/api/shares/:id` | Admin | 204 |
| GET | `/api/public/shares/:token` | **عام** | `{available:true, name, description, expiresAt, vehicles[], geofences[], landmarks[], roads[], vehicle}` أو `{available:false, reason:'revoked'|'expired'}` |

#### Map layers (Admin)

| Method | Path |
| --- | --- |
| GET/POST/PATCH/DELETE | `/api/landmarks`, `/api/landmarks/:id` |
| GET/POST/PATCH/DELETE | `/api/roads`, `/api/roads/:id` |
| GET/POST | `/api/map-groups` |

`landmarks` و`roads` بيرجّعوا أحدث 500.

#### Map config

| Method | Path | الصلاحية | الرد |
| --- | --- | --- | --- |
| GET | `/api/map/config` | Auth | `{"esriKey":"..."}` مع `Cache-Control: no-store` |

مفتاح Esri ما بيخرجش لزائر غير مسجّل. قبل كده كان في مسار الويب `/map-config` وبيجاوب أي حد.

#### Reports

| Method | Path | ملاحظات |
| --- | --- | --- |
| GET | `/api/reports/summary?from&to&vehicleId&tz` | `from`/`to` إلزامي، `tz` أي منطقة زمنية يفهمها Postgres (غير كده UTC). الرد `[{vehicleId, day, trips, distanceM, maxSpeedKmh, driveMinutes, stopMinutes}]`، والحساب كله في الداتابيز |

#### Users (Admin)

| Method | Path | ملاحظات |
| --- | --- | --- |
| GET | `/api/users` | `[{id, email, role, vehicles, vehicleIds}]` |
| PUT | `/api/users/:id/vehicles` | `{vehicleIds}` = القائمة الكاملة بعد الطلب |

#### Preferences

| Method | Path | ملاحظات |
| --- | --- | --- |
| GET | `/api/preferences/vehicles-table` | `{columns, sort, dir, pageSize}` |
| PUT | `/api/preferences/vehicles-table` | نفس الشكل، وأي قيمة غير معروفة بترجع للافتراضي |

### 7.3 الـCSV

`GET /api/vehicles/export.csv` بيرجّع ملف فيه BOM (`\uFEFF`) وCRLF عشان Excel يقرأ العربي، وكل خلية مقتبسة، وأي قيمة تبدأ بـ`= + - @` بيتحط قبلها `'` عشان ما تتنفّذش كصيغة. 29 عمود متعرّفين في `vehicles.csv.ts`، والافتراضي `name, imei, online, lastSeen, simExpires`.

### 7.4 حقول تحديث العربية (`PATCH /api/vehicles/:id`)

كلها اختيارية، وكل مجموعة بتحفظ لوحدها (الفورم بيحفظ التبويب اللي فيه):

| المجموعة | الحقول |
| --- | --- |
| أساسي | `name`, `plate`, `type`, `speedLimitKmh` |
| مجموعة | `groupId` (أو `groupName` للتوافق مع نسخة قديمة من الفورم) |
| متقدّم | `phone`, `installDate`, `simActivatedAt`, `simExpiresAt`, `registrationNo`, `vin`, `ownerName`, `notes`, `comment` |
| أيقونة | `iconType` (`arrow`/`side`), `iconColorMoving`, `iconColorStopped`, `iconColorOffline`, `iconColorEngine`, `iconColorBlocked` (كلها `#RRGGBB`) |
| دقة | `gpsCheck`, `detectMoveBy` (`gps`/`ignition`), `detectSpeedBy` (`gps`/`obd`), `minMoveSpeedKmh` (0..200), `fuelIncreaseThreshold`, `fuelTheftThreshold` (0..100) |
| ذيل | `trailColor`, `trailLength` (0..10) |

---

## 8. الـWebSocket

المصدر: `apps/api/src/realtime/*`، `deploy/proxy/awcit-https.conf`، `apps/web/src/lib/realtime.ts`.

| بند | القيمة |
| --- | --- |
| المسار | `/ws` (مش `/api/ws`) |
| العنوان الكامل | `wss://awcit.tech/ws?token=<ticket>` |
| التكت | `GET /api/auth/ws-ticket` بيرجّع JWT مدته **60 ثانية** و`scope: "ws"` |
| ليه تكت | توكن الجلسة ما يمشيش في URL، لأن الـquery بيتكتب في access log |
| التحقق | التوقيع + `scope === 'ws'` + إن الحساب لسه موجود. أي فشل = إغلاق `4401` |
| عمر الاتصال | مربوط بانتهاء التكت، السيرفر بيقفل بـ`4401` وبعدها العميل بيجيب تكت جديد ويعيد الاتصال (كل ~دقيقة) |
| الرسائل | `{"type":"vehicle","vehicle":{...}}` و`{"type":"alert","alert":{...}}` |

**مسار البيانات:**

```
ingest: vehicle-updated أو alert-published
   → SELECT pg_notify('vehicle_updated', <vehicleId>)
   → api: PgListener (عميل pg منفصل، LISTEN على القناتين، إعادة اتصال كل 3 ثواني)
   → RealtimeGateway بيجيب العربية أو التنبيه من الداتابيز
   → بث لكل الـclients المفتوحة
```

القناتين: `vehicle_updated` (payload = uuid العربية) و`alert_created` (payload = uuid التنبيه).

**البروكسي:** `location = /ws` في nginx فيه `proxy_http_version 1.1` و`Upgrade`/`Connection: upgrade` و`proxy_read_timeout 3600s` و`access_log off` (عشان التكت ما يتكتبش على الديسك).

**ملاحظة تصميمية:** البث لكل المتصلين من غير فلترة حسب صلاحية العربية، لأن الـsocket محتاج جلسة صالحة بس. لو الحاجة بقت متعددة العملاء بجد، الفلترة دي أول حاجة تتضاف.

---

## 9. الـingest (استقبال الأجهزة)

المصدر: `apps/ingest/src/*`.

### 9.1 المدخل

| بند | القيمة |
| --- | --- |
| البورت | 5027 (`INGEST_PORT`) |
| الواجهة | `0.0.0.0` (`INGEST_HOST`)، ويفضّل تحديدها على شبكة الأجهزة/APN |
| البروتوكول | TCP خام، Teltonika Codec 8 و8E |
| سقف الاتصالات | `INGEST_MAX_CONNECTIONS_PER_IP` (500 افتراضي) و`INGEST_MAX_CONNECTIONS` (5000) |
| timeout الخمول | `INGEST_IDLE_TIMEOUT_SECONDS` (300 ثانية) |
| half-open | مفعّل: الجهاز يقدر يقفل بعد ما يبعت، وفريماته تتحفظ وتترد قبل ما السيرفر يقفل ناحيته |

### 9.2 دورة الاتصال (`tcp/connection.ts`)

1. `TeltonikaSession.push(chunk)` بيجمّع البايتات ويطلّع فريمات كاملة.
2. أول فريم لازم **login**: `2 bytes length = 15` + IMEI 15 رقم ASCII.
3. الـ`FrameHandler` بيدوّر على الـIMEI في `devices`:
   - غير مسجّل → ack = `0x00` وإغلاق.
   - `enabled = false` → ack = `0x00` وإغلاق.
   - غير كده → ack = `0x01` والجهاز بيبدأ يبعت.
4. فريمات البيانات: `4 bytes preamble = 0` + `4 bytes data length` (3..4096) + data + `4 bytes CRC16/IBM`.
5. الفريمات بتتعالج **بالترتيب** في طابور لكل اتصال، عشان الـacks تطلع بنفس الترتيب.

### 9.3 فك Codec 8 / 8E (`codec8.parser.ts`)

لكل سجل: `timestamp (u64 ms)`، `priority`، `lon (i32/1e7)`، `lat (i32/1e7)`، `altitude (i16)`، `heading (u16)`، `satellites (u8)`، `speed (u16 km/h)`، ثم IO: عنصر الحدث، عدد الـIO الكلي، ومجموعات 1/2/4/8 بايت. في 8E كمان عناصر متغيّرة الطول بتتخطّى.

كل IO بيتخزن باسم `io_<id>`، والمعروف بياخد اسم مفهوم من `io-map.ts`:

| IO | الاسم | التحويل |
| --- | --- | --- |
| 239 | `ignition` | boolean |
| 240 | `movement` | boolean |
| 21 | `gsmSignal` | |
| 66 | `externalVoltageMv` | |
| 67 | `batteryVoltageMv` | |
| 68 | `batteryCurrentMa` | |
| 113 | `batteryLevelPct` | |
| 16 | `totalOdometerM` | |
| 1 | `digitalInput1` | boolean |

`gpsValid = satellites > 0 && !(lat === 0 && lon === 0)`. لو مش valid، السرعة بتتصفّر.

**CRC غلط ≠ فريم قاتل:** مفيش ack، فالجهاز بيعيد. **فريم تالف فعلاً** (preamble/length/IMEI غلط) بيقفل الاتصال.

### 9.4 التدفق من الفريم للداتابيز (`frame-handler.service.ts`)

1. إعادة قراءة الجهاز من الداتابيز في كل باكت، فتطيير الجهاز من الداشبورد بيوقف بياناته فوراً حتى لو الجلسة مفتوحة.
2. `raw_packets` بيتحفظ (hex) للتشخيص.
3. `sanitizeRecords` (`record-guard.ts`): بيرفض أي سجل وقته أبعد من **5 دقايق** في المستقبل، أو إحداثيات برّه المدى، أو سرعة > 300 أو سالبة. مفيش حد أدنى للوقت (تاريخ قديم مقبول، لأنه مش بيحرّك المؤشر).
4. `positions.createMany({ skipDuplicates: true })`.
5. `devices.last_seen_at` بيتحدث.
6. `vehicles` بيتحدث بأحدث قراءة valid بس، وبشرط إنها أحدث من المخزّن (`last_position_at < latest`)، وإلا ما بيكتبش.
7. `pg_notify('vehicle_updated', vehicleId)`.
8. قواعد الرحلات والتنبيهات (`VehicleProcessor`)، وأي فشل فيها بيتسجل ومش بيمنع الـack.
9. **الـack بيتبعت بعد الحفظ بس.** أي استثناء في الحفظ = مفيش ack = الجهاز يبعت تاني.

### 9.5 قواعد الرحلات والتنبيهات (`processing/`)

الأرقام في `rules.config.ts`، وبتتعدّل لكل عربية من تبويب Accuracy:

| القاعدة | القيمة الافتراضية |
| --- | --- |
| سرعة "متحرك" | `movingSpeedKmh = 5`، وبتتحل محل `vehicles.min_move_speed_kmh` (افتراضي 6) |
| بداية رحلة | متحرك 60 ثانية متصلة (`tripStartAfterMs`) |
| نهاية رحلة | ساكن 5 دقايق (`tripEndAfterStopMs`)، والرحلة بتقفل على `lastMovingAt` |
| تنبيه تجاوز السرعة | فوق حد العربية 30 ثانية متصلة (`overspeedAfterMs`)، تنبيه واحد لكل حلقة |
| الحركة بالمحرك | `detectMoveBy = ignition` يخلي الـignition هو الحكم، والسرعة بديل لو مفيش ignition |
| التحقق بمتوسط السرعة | `gpsCheck` بيخلي متوسط آخر 3 قراءات هو اللي يفتح/يقفل الرحلة |

- الرحلات: آلة حالة نقية في `trip-tracker.ts` (تختبر لوحدها)، والحالة في الذاكرة + مرآة في جدول `trips` (`trip-store.service.ts`)، وبتتبني من جديد بعد restart من الرحلة المفتوحة.
- التزامن: `VehicleProcessor` عنده طابور لكل عربية، فجهازين على نفس العربية ما بيتسابقوش على حالة الرحلة.
- تجاوز السرعة: الحلقة الجارية في `overspeed_state` في الداتابيز، فإعادة التشغيل مش بتطلع نفس التنبيه تاني.
- النطاقات: `geofence-detector.ts` (دايرة بـHaversine، مضلع بـray casting). أول قراءة بتسجّل الحالة بس من غير تنبيه. النطاق اللي من غير عربيات = عام لكل العربيات. حالة الدخول بتتخزن في `geofence_vehicles.inside` للنطاقات المربوطة.
- التنبيهات: `alert-publisher.service.ts` بيكتب `alerts` و`pg_notify('alert_created', id)`.
- التنبيهات الحية بتحصل بس للبيانات الطازة: أقل من 10 دقايق من الوقت الحالي وأحدث من آخر نقطة، فباكت قديم مش بيولّد تنبيه.

### 9.6 عكس العنوان (`geocode/geocoder.service.ts`)

- بيمشي على Nominatim (أو `GEOCODE_URL`)، بـ`User-Agent` وصفي وطلب واحد كل `GEOCODE_MIN_INTERVAL_MS` (1100ms).
- ما بيبعتش طلب غير لما العربية تتحرك `GEOCODE_MIN_MOVE_M` (150 م)، وبيشارك النتيجة عبر `geocode_cache` بمفتاح مقرّب ~111 م.
- fire-and-forget: ما بيوقفش مسار الباكت.
- في الإنتاج، الـNominatim العام مرفوض إلا لو `GEOCODE_ALLOW_PUBLIC=1`، أو تستخدم Nominatim خاص بك.

### 9.7 الصيانة (`maintenance.service.ts`)

كل 6 ساعات: `ensure_position_partitions(2)` و`drop_expired_positions` + حذف الرحلات والتنبيهات والباكتات الخام القديمة حسب `RETENTION_MONTHS` و`RAW_PACKET_RETENTION_DAYS`.

### 9.8 إضافة نوع جهاز جديد

1. اعمل `apps/ingest/src/adapters/<name>/` فيه `session` بيحوّل البايتات لـ`ParsedFrame` (`login` / `records` / `invalid`) وبيتحقق من الشكل العام.
2. اعمل adapter بينفّذ `DeviceAdapter` من `@awcit/core` (`protocol` + `createSession`).
3. سجّله في `apps/ingest/src/adapters/adapter-registry.ts` ببورت (تقدر تدّي كل بروتوكول بورت لوحده).

بعد كده مفيش حاجة تانية تتغيّر: كل اللي بعده بيشتغل على `NormalizedPosition`.

---

## 10. الواجهة (`apps/web`)

Next.js 15 App Router، React 19، Tailwind 4. كل الشاشات تحت `src/app/(app)/` وحوالينها `AppShell`.

### 10.1 الصفحات

| المسار | الملف | إيه فيها |
| --- | --- | --- |
| `/` | `(app)/page.tsx` | الخريطة الحية + الشريط الجانبي + قائمة العربيات العائمة |
| `/vehicles` | `(app)/vehicles/page.tsx` | قايمة عربيات مع فلتر حالة في الـURL |
| `/vehicles/table` | `(app)/vehicles/table/page.tsx` | الجدول: فلتر، ترتيب، ترقيم، إعداد أعمدة، تصدير CSV |
| `/vehicles/groups` | `(app)/vehicles/groups/page.tsx` | مجموعات العربيات |
| `/alerts` | `(app)/alerts/page.tsx` | التنبيهات + تعليم مقروء |
| `/trips` | `(app)/trips/page.tsx` | رحلات مع إعادة تشغيل (1x/2x/4x/8x) |
| `/reports` | `(app)/reports/page.tsx` | ملخص يومي + تصدير |
| `/geofences` | `(app)/geofences/page.tsx` | النطاقات على الخريطة (رسم مضلع/دايرة) |
| `/geofences/groups` | `(app)/geofences/groups/page.tsx` | مجموعات النطاقات |
| `/landmarks` | `(app)/landmarks/page.tsx` | المعالم (admin) |
| `/roads` | `(app)/roads/page.tsx` | الطرق (admin) |
| `/sharing` | `(app)/sharing/page.tsx` | لينكات المشاركة (admin) |
| `/devices` | `(app)/devices/page.tsx` | الأجهزة والـIMEI |
| `/login` | `login/page.tsx` | تسجيل الدخول |
| `/share/[token]` | `share/[token]/page.tsx` | صفحة العميل العامة، بدون حساب |

`AppShell` بيحمي الشاشات: لو مفيش كوكي جلسة يروح `/login`، وبيحمّل عدد التنبيهات غير المقروءة، وبيستقبل تنبيهات live كـtoast (8 ثواني).

### 10.2 الخريطة

| بند | القيمة |
| --- | --- |
| المكتبة | Leaflet + `leaflet.markercluster`، وMapLibre جوه Leaflet للطبقات المتجهة |
| الطبقات | `satellite` (Esri imagery + أسماء طرق)، `street` (OSM)، `satelliteAr` (صور + أسماء عربي)، `satelliteEn` (صور + أسماء إنجليزي) |
| الافتراضي | `satelliteAr` |
| البداية | السعودية (`SAUDI_BOUNDS` = جنوب غرب `[16.3, 34.6]` وشمال شرق `[32.2, 55.7]`) |
| مفتاح Esri | بيُقرأ وقت التشغيل من `GET /api/map/config` (جلسة مسجّلة بس)، ومقيّد بالـreferrer على Esri |
| علامات العربيات | أيقونة حسب الحالة واللون من تبويب Icons، واسم العربية من zoom 16 |
| التجمع | markercluster بأيقونة دائرية مرسومة CSS |
| الذيل | مسار اليوم للعربية المختارة، مقصوص على `trailLength` نقطة |

### 10.3 اللغة والثيم

- `src/lib/i18n/locales/{ar,en,zh,hi}.ts`: ملف لكل لغة، كلهم نفس مفاتيح `ar.ts` (tsc بيتحقق). العربية افتراضي و`dir=rtl`.
- الاختيار محفوظ في `localStorage['awcit.lang']`، والتغيير بيحدّث `document.documentElement.lang/dir` والعنوان.
- الثيم فاتح/غامق على `html[data-theme]`، والاختيار بيتطبق قبل أول رسم بسكربت صغير في `layout.tsx`.
- **الخطوط محلية:** `apps/web/public/fonts/*.woff2` (Cairo + Noto Sans SC + Noto Sans Devanagari) و`src/app/fonts.css`. البناء ما بيحتاجش شبكة، مفيش `next/font/google`.

### 10.4 تخطيط الشريط الجانبي

الشريط بيطفو فوق الخريطة: الصفحة بتحجز عرض الشريط المطوي (65px) بس، والشريط المفتوح (273px) بيرسم فوق المحتوى، وعناصر الحافة بتزحف بـ`--nav-extra` بدل ما المحتوى يتزحزح. الشاشات اللي تحت الشريط خريطة (`/`, `/landmarks`, `/roads`) معرّفة في `FULL_BLEED`؛ باقي الشاشات بتحجز العرض كامل عشان الهيدر ما يتغطاش.

### 10.5 عميل الـAPI والـrealtime

- `src/lib/api.ts`: كل نداء على `/api<path>`، الكوكي بيمشي لوحده، و401 بيعمل sign-out ويودّي `/login` (ما عدا `/auth/login` نفسه).
- `src/lib/auth.ts`: بيقرأ كوكيز العرض بس (`awcit_role`, `awcit_signed_in`)، ومفيش توكن في JavaScript.
- `src/lib/realtime.ts`: بيجيب تكت من `/auth/ws-ticket`، يفتح `wss://<host>/ws?token=...`، ويعيد الاتصال كل 3 ثواني لو قفل، وكل 5 ثواني لو التكت فشل.
- في التطوير، `next.config.mjs` بيعمل rewrite لـ`/api/*` على `API_URL` (افتراضي `http://localhost:4000`).

### 10.6 فجوات معروفة في الواجهة

نافذة العربية فيها تبويبات `Cameras`, `Sensors`, `Maintenance`, `Expenses` بتنادي مسارات لسه مش موجودة في الـAPI (`/vehicles/:id/cameras`, `/camera-models`, `/vehicles/:id/sensors`, `/expense-types`, `/settings/currency`). الكود بيمسك الفشل ويعرض جدول فاضي، فمفيش كراش، بس التبويبات دي بلا بيانات لحد ما تتكتب خدماتها.

---

## 11. البيئة وdocker compose

### 11.1 متغيرات البيئة (أسماء بس، مفيش قيم)

| المتغير | مين بيقراه | افتراضي | ملاحظات |
| --- | --- | --- | --- |
| `DATABASE_URL` | api, ingest, prisma | — | `postgresql://awcit:<pass>@db:5432/awcit` جوه الـcompose |
| `DB_PASSWORD` | compose (خدمة `db` و`backup`) | — | كلمة سر مستخدم Postgres |
| `JWT_SECRET` | api | — | إلزامي، أقل من 16 حرف = الـapi ما بيقومش |
| `API_PORT` | api | `4000` | |
| `OFFLINE_AFTER_SECONDS` | api | `600` | بعد كده العربية "غير متصلة" |
| `INGEST_PORT` | ingest | `5027` | |
| `INGEST_HOST` | ingest | `0.0.0.0` | حدّدها على شبكة الأجهزة/APN |
| `INGEST_MAX_CONNECTIONS_PER_IP` | ingest | `500` | |
| `INGEST_MAX_CONNECTIONS` | ingest | `5000` | |
| `INGEST_IDLE_TIMEOUT_SECONDS` | ingest | `300` | |
| `RETENTION_MONTHS` | ingest | `12` | للمواقع والرحلات والتنبيهات |
| `RAW_PACKET_RETENTION_DAYS` | ingest | `14` | |
| `GEOCODE_ENABLED` | ingest | `1` | `0` بيقفل العناوين |
| `GEOCODE_URL` | ingest | `https://nominatim.openstreetmap.org/reverse` | |
| `GEOCODE_USER_AGENT` | ingest | `AWCIT-GPS/1.0 (https://awcit.tech)` | |
| `GEOCODE_LANGUAGE` | ingest | `ar` | |
| `GEOCODE_MIN_MOVE_M` | ingest | `150` | |
| `GEOCODE_MIN_INTERVAL_MS` | ingest | `1100` | |
| `GEOCODE_TIMEOUT_MS` | ingest | `10000` | |
| `GEOCODE_ALLOW_PUBLIC` | ingest | غير مضبوط | في الإنتاج، `1` بس هو اللي يسمح بـNominatim العام |
| `ESRI_API_KEY` | api | — | بيطلع للعميل عبر `/api/map/config` لجلسة مسجّلة |
| `API_URL` | web | `http://localhost:4000` | في الـcompose كل فتحة بتشاور على الـapi بتاعها |
| `NEXT_PUBLIC_WS_URL` | web | غير مضبوط | اختياري، وإلا بيبني العنوان من `location` |
| `NEXT_TELEMETRY_DISABLED` | build/run | `1` في الصورة | |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | seed | — | لإنشاء أول admin |
| `SEED_DEMO` | seed | غير مضبوط | `1` = 3 عربيات و3 أجهزة وهمية |
| `IMAGE` | compose | `awcit-gps:local` | تاج الصورة، الـdeploy بيحدده |
| `DEPLOY_GRACE_SECONDS` | deploy.sh | `30` | مدة إبقاء الفتحة القديمة بعد التبديل |
| `DEPLOY_HEALTH_TRIES` | deploy.sh | `40` | كل محاولة 3 ثواني |
| `BACKUP_ENCRYPTION_KEY` | compose (`backup`) | فاضي | لو مضبوط، كل نسخة بتتشفر AES-256-CBC |
| `BACKUP_KEEP_DAYS` | compose (`backup`) | `14` | |
| `DEV_DB_PORT` | `scripts/dev-db.mjs` | `5433` | تطوير محلي بس |
| `TZ` | web tests | — | اختبارات الواجهة بتتشغل بـ`TZ=Africa/Cairo` |

### 11.2 خدمات docker compose

`docker-compose.yml` (اسم المشروع `awcit-gps`، شبكة خاصة `awcit`، كل التطبيقات من نفس الصورة `IMAGE`):

| الخدمة | الصورة/الأمر | بورت على الهوست | ملاحظات |
| --- | --- | --- | --- |
| `db` | `postgres:16-alpine` | — | volume `dbdata`، healthcheck `pg_isready` |
| `migrate` | نفس صورة التطبيق، `npm run db:migrate` | — | `restart: "no"`، بيشتغل قبل التطبيقات |
| `ingest` | `node apps/ingest/dist/main.js` | `5027:5027` | TCP للأجهزة |
| `api-blue` / `api-green` | `node apps/api/dist/main.js` | — | healthcheck داخلي على `http://127.0.0.1:4000/api/health` |
| `web-blue` / `web-green` | `npm start -w @awcit/web` | — | `API_URL` لكل فتحة على الـapi بتاعها |
| `backup` | `postgres:16` (مش alpine، عشان openssl) | — | `pg_dump` يومي لـ`./backups` |

**الصورة (`Dockerfile`):** مرحلة بناء على `node:24-bookworm-slim` (فيه `openssl` و`ca-certificates`)، `npm ci`، `npm run build` + `npm run build -w @awcit/web`، ومرحلة تشغيل بنفس الصورة بـ`NODE_ENV=production` و`USER node`. صورة واحدة فيها كل الخدمات، والـcompose بيختار الأمر.

**البروكسي (`deploy/proxy/awcit-https.conf`، نسخة مرجعية):** حاوية `awcit-front-proxy` برّه الـcompose، بتحمّل `/opt/awcit-front-proxy/conf.d` للقراءة بس. المسارات: `/api/` → `$awcit_api`، `= /ws` → نفس الـapi بـUpgrade، `/` → `$awcit_web`. المتغيرين جايين من `active-slot.inc` اللي الـdeploy بيكتبه.

---

## 12. التشغيل المحلي والاختبارات

### 12.1 تشغيل كامل محلياً

```bash
npm install
node scripts/dev-db.mjs                 # Postgres مؤقت على 5433، سيب التيرمنال مفتوح
export DATABASE_URL=postgresql://awcit:awcit@localhost:5433/awcit
npm run build:libs && npm run db:migrate
ADMIN_EMAIL=admin@example.com ADMIN_PASSWORD=change-me SEED_DEMO=1 npm run seed -w @awcit/db
JWT_SECRET=dev-secret-dev-secret-dev node apps/api/dist/main.js   # api على 4000
node apps/ingest/dist/main.js                                     # TCP على 5027
npm run dev -w @awcit/web                                         # الواجهة على 3000
node scripts/simulate.mjs 356307042441001                         # جهاز وهمي بيمشي
```

`scripts/simulate.mjs` بياخد: `<imei> [host] [port] [startLat] [startLon] [speedKmh] [intervalMs] [batteryPct] [externalVoltageMv] [batteryVoltageMv]`. حط `externalVoltageMv = 0` عشان تحاكي جهاز شغال على بطاريته.

`scripts/send-history.mjs <imei>` بيبعت رحلة 20 دقيقة كاملة (10 ثواني بين كل قراءة) عشان تجرب الرحلات والتقارير على طول.

### 12.2 الاختبارات

| الحزمة | الأمر | محتاج داتابيز | ملاحظات |
| --- | --- | --- | --- |
| `@awcit/core` | `npm test -w @awcit/core` | لا | geo + power |
| `@awcit/api` | `npm test -w @awcit/api` | **آه** (`DATABASE_URL`) | e2e بـsupertest على الـAPI كامل |
| `@awcit/ingest` | `npm test -w @awcit/ingest` | **آه** | TCP حقيقي على بورت ديناميكي + قواعد |
| `@awcit/web` | `npm test -w @awcit/web` | لا | دوال نقية: تقارير، جدول، فلتر، نطاقات |
| الكل | `npm test` من الجذر | آه | بيبني المكتبات الأول (`build:libs`) |

ملفات الاختبار: 24 ملف (`apps/api/test` 7، `apps/ingest/test` 7، `apps/web/test` 8، `packages/core/test` 2)، فيها **189 حالة** مكتوبة، والـCI بيسجّل **190 حالة ناجحة** (فيه حالة `it.each` بتتوسّع لأكتر من واحدة).

**ليه `maxWorkers: 1` في ingest (وفي api كمان):** مجموعات الاختبار بتشارك داتابيز واحدة، و`ingest.e2e.test.ts` بيبدأ بمسح كل العربيات والأجهزة والمواقع والنطاقات. لو اشتغلوا في worker تاني، المسح بيمسح عربية اختبار شغال، فالتست يشوف صفر تنبيهات بدل واحد. ده race مش فشل حقيقي: عدّى محلي وفشل على CI تحت التوازي، فالعامل الواحد هو اللي بيخلي المجموعة حتمية. نفس السبب في `apps/api/jest.config.js`.

**نقط تشغيل لازم تعرفها:**

- اختبارات الـingest بتحتاج بورت TCP؛ لو 5027 مشغول، اضبط `INGEST_PORT=0` **قبل** Jest (الاختبار بيقرأ الإعداد وقت التحميل).
- اختبار النطاق في ingest بيعتمد على بيانات نضيفة؛ تشغيله على قاعدة مستعملة بيسيب نطاق من تشغيل سابق بدون عربيات، فيبقى نطاق عام ويطلع تنبيه زيادة.
- الواجهة بتتختبر بـ`TZ=Africa/Cairo` لأن حسابات اليوم والتوقفات حساسة للمنطقة الزمنية (تغيير التوقيت الصيفي في مصر 24 أبريل).

### 12.3 فحص يدوي سريع

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://awcit.tech/api/health     # 200
curl -s -o /dev/null -w '%{http_code}\n' https://awcit.tech/               # 200
curl -s -o /dev/null -w '%{http_code}\n' https://awcit.tech/api/vehicles   # 401 من غير جلسة
curl -s -o /dev/null -w '%{http_code}\n' https://awcit.tech/api/map/config # 401 من غير جلسة
```

---

## 13. CI/CD والنشر

### 13.1 CI (`ci.yml`)

بيشتغل على كل PR وعلى push على `main`: خدمة `postgres:16-alpine`، Node 24 مع cache لـnpm، بعدين:

```
npm ci → npm run build:libs → npm run db:migrate → npm run build → npm test → npm run build -w @awcit/web
```

### 13.2 النشر (`deploy.yml` + `deploy/deploy.sh`)

كل push على `main`:

1. بناء صورة Docker ودفعها لـ`ghcr.io/ema-x-solution/awcit-gps:<commit-sha>` (`concurrency: deploy`).
2. SSH للسيرفر بمفتاح `DEPLOY_SSH_KEY` (مستخدم `awcit-deploy`، مسار `DEPLOY_PATH`)، `git reset --hard origin/main`، وبعدين `./deploy/deploy.sh <image>`.

`deploy.sh` بيعمل بالترتيب:

1. لو الديسك أقل من 3GB، `docker image prune` الأول.
2. `docker compose pull` ثم `run --rm --no-deps migrate` (الفتحة الحية لسه شغالة).
3. يشغّل `api-<other>` و`web-<other>`، ويستنى `http://127.0.0.1:4000/api/health` و`http://127.0.0.1:3000/` من جوه الكونتينر (40 محاولة × 3 ثواني).
4. يكتب `active-slot.inc` بالفتحة الجديدة، يتأكد إن الملف اتكتب صح، `nginx -t`، و`nginx -s reload`.
5. يتأكد من برّه: `https://awcit.tech/api/health` و`/` = 200 (10 محاولات).
6. يسجّل `.active-slot` و`.current-image`، ويعيد تشغيل `ingest` على الصورة الجديدة.
7. يسيب الفتحة القديمة شغالة `DEPLOY_GRACE_SECONDS` (30 ثانية) عشان الطلبات اللي في الطريق وDNS المؤقت في nginx، وبعدها يوقفها ويحذف الحاويات القديمة.
8. يمسح الصور القديمة ويسيب صورة النشر الحالية.

**التراجع التلقائي:** لو أي خطوة قبل التبديل فشلت، الفتحة الجديدة بتتوقف والبروكسي ما بيتلمسش (الموقع القديم شغال). لو فشل بعد التبديل (nginx رفض الإعداد، أو الموقع ما ردّش 200)، `rollback_proxy` بيرجّع الـinclude للفتحة القديمة أو يرجّع نسخة الإعداد المحفوظة، ويعمل reload.

**التراجع اليدوي:**

```bash
# على السيرفر، من مجلد المشروع
cat .active-slot                     # الفتحة الحية
./deploy/deploy.sh ghcr.io/ema-x-solution/awcit-gps:<sha-قديم>
```

التاج هو commit SHA، فاختار كوميت قديم من `git log`. ملاحظة: السكربت بيقرأ `.current-image.prev` وهو ملف ما بيتكتبش، فعملياً بيتسيب آخر صورة بس، فالتراجع معناه إعادة نشر تاج قديم (الصورة القديمة موجودة على GHCR).

### 13.3 الإعداد مرة واحدة على السيرفر

- clone للريبو، ونسخة `.env` من `.env.example` بالقيم الحقيقية (ومعاها `DB_PASSWORD` و`ESRI_API_KEY`).
- حاوية `awcit-front-proxy` بتحمّل `/opt/awcit-front-proxy/conf.d` (نسخة الإعداد من `deploy/proxy/awcit-https.conf`، وشهادة Let's Encrypt لـ`awcit.tech`).
- أسرار الريبو: `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY`, `DEPLOY_PATH`. مفيش أي سر في الريبو.
- السيرفر بيسحب من GHCR بـtoken فيه `read:packages`.

### 13.4 النسخ الاحتياطي والاسترجاع

خدمة `backup` بتعمل `pg_dump` يومي لـ`./backups/awcit-YYYY-MM-DD.sql.gz` (أو `.sql.gz.enc` لو `BACKUP_ENCRYPTION_KEY` مضبوط). بتكتب في ملف `.part` وبتنقله للاسم النهائي بس لما الخطوتين ينجحوا، عشان ما يفضلش أرشيف ناقص باسم نسخة سليمة. بتحتفظ بـ`BACKUP_KEEP_DAYS` (14) يوم.

```bash
# نسخة غير مشفرة
gunzip -c backups/awcit-2026-12-10.sql.gz | docker compose exec -T db psql -U awcit awcit

# نسخة مشفرة
openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_ENCRYPTION_KEY \
  -in backups/awcit-2026-12-10.sql.gz.enc | gunzip -c | docker compose exec -T db psql -U awcit awcit
```

---

## 14. القرارات المهمة وأسبابها

| القرار | السبب | المكان |
| --- | --- | --- |
| مفيش Traccar ولا gateway جاهز: الاستقبال والـAPI كلهم كودنا | تحكم كامل في الشكل والسلوك، ومفيش خدمة تالتة تتعلمها أو تتحدّث لوحدها | `apps/ingest`, `apps/api` |
| adapter لكل نوع جهاز، والجهاز مجرّد لـ`NormalizedPosition` | إضافة نوع جديد = ملف واحد + سطر تسجيل، من غير لمس أي قاعدة أو شاشة | `packages/core/src/device-adapter.ts` |
| الربط بين الاستقبال والـAPI بـPostgres `LISTEN/NOTIFY` | مفيش broker خارجي يدار، والأجهزة تكمل لو الـAPI وقع، والبيانات هي نفسها قناة الإشعار | `pg-listener.service.ts`, `notifier.service.ts` |
| Blue/green بفتحتين لكل خدمة | التبديل بيحصل بعد ما الفتحة الجديدة تجاوب، وأي فشل ما بيوصّلش للزوار | `deploy/deploy.sh` |
| صورة Docker واحدة لكل الخدمات | بناء واحد، نفس الاعتماديات، ونشر أسرع، والـcompose بيختار الأمر | `Dockerfile` |
| من غير `output: 'standalone'` في Next | كل فتحة بتشتغل `next start`، والـstandalone بالطريقة دي بيرجّع 404 لملفات الـJS | `apps/web/next.config.mjs` |
| الجدول بـSQL خام | الحالة بتتحسب مرة واحدة في الاستعلام، والفلتر والترتيب والترقيم على السيرفر، فالجدول ما بيجيبش الأسطول كله للعميل | `vehicles.sql.ts` |
| الفلتر العشرة معرّف مرتين: Prisma وSQL، من نفس المكوّنات | القائمة الحية والجدول لازم يفسّروا نفس الحالة بنفس الطريقة، والتعريفين جانب بعض عشان ما يبعدوش | `status-options.ts` |
| حالة تجاوز السرعة في الداتابيز | restart أو نسخة تانية من الاستقبال ما تطلعش نفس التنبيه مرتين | `overspeed_state` |
| طابور لكل عربية في المعالج | جهازين على نفس العربية ما بيفتحوش نفس الرحلة مرتين | `vehicle-processor.service.ts` |
| الجلسة في كوكي HttpOnly + تكت قصير للـWS | توكن في `localStorage` بيتقرأ من أي سكربت، وتوكن في URL بيتكتب في لوج البروكسي | `auth.controller.ts`, `realtime.gateway.ts` |
| مفتاح Esri من الـAPI لجلسة مسجّلة | المسار القديم كان بيوزّع المفتاح لأي زائر | `map.controller.ts` |
| الخطوط محلية في `public/fonts` | البناء ما يقفش لو الشبكة قطعت أو Google Fonts اتحجب، ومفيش طلب خارجي وقت العرض | `src/app/fonts.css` |
| الشريط الجانبي overlay بدون تغيير ستايل الصفحات | الخريطة تحفظ عرضها ومركزها وقت فتح/قفل الشريط، والشاشات التانية تحجز العرض كامل عشان ما يتغطاش هيدرها | `AppShell.tsx` |
| مفيش بلاطات Google في الخريطة | مفتاح Google Maps محتاج بطاقة، والفيزا المصرية ما بتتقبلش؛ Esri مجاني للاستخدام التجاري ومفتاحه بدون بطاقة | `components/map/layers.ts` |
| الاحتفاظ بالبيانات بحذف partitions | `DROP TABLE` على partition أسرع وأرخص من `DELETE` ملايين الصفوف | `0001_init`, `maintenance.ts` |
| ميجريشنز SQL مكتوبة يدوي بأسلوب آمن | كل ترقية على بيانات حقيقية لازم تفضل قابلة للتطبيق على السيرفر بدون فقدان | `packages/db/prisma/migrations/*` |
| الـviewer بيشوف بس `vehicle_access`، وبرّه الـscope = 404 | العميل ما يعرفش حتى إن فيه عربية تانية موجودة | `common/vehicle-scope.ts` |
| صفحة المشاركة عامة بـtoken | العميل يشوف عربياته من غير حساب، والإلغاء أو انتهاء التاريخ بيقفلها | `shares.controller.ts` |
| قراءة التنبيه لكل حساب | "مقروء" حقيقة عن الشخص مش عن التنبيه، وقراءة واحد ما تخفيهوش عن التاني | `alert_reads` |

---

## 15. المشاكل المعروفة والحاجات المفتوحة

### 15.1 مشاكل معروفة (موجودة في الكود دلوقتي)

| # | المشكلة | الأثر | الحل المقترح | المكان |
| --- | --- | --- | --- | --- |
| 1 | `window is not defined` في لوج الـSSR | تحذير في اللوج وقت بناء الصفحة، والصفحات بترد 200 والكود ده مش متغيّر في فرع الترقية الأخير | استيراد الخريطة ديناميكياً (`next/dynamic` مع `ssr: false`) أو تحميل `leaflet`/`maplibre` جوه `useEffect` بدل مستوى الموديول | `components/map/MapView.tsx`, `LiveMap.tsx` |
| 2 | `GET /api/geofences` مش متفلتر بالـscope | أي حساب داخل يشوف كل النطاقات، حتى اللي على عربيات مش بتاعته | فلترة بالـ`vehicleIds` المسموحة أو ربط النطاق بالعربية | `geofences.controller.ts` |
| 3 | `.current-image.prev` ما بيتكتبش في `deploy.sh` | بيتسيب آخر صورة بس، فالتراجع معناه إعادة نشر تاج قديم | كتابة الملف قبل الكتابة فوق `.current-image` | `deploy/deploy.sh` |
| 4 | مصادقة الجهاز بالـIMEI بس، و5027 منشور | أي طرف يعرف الرقم يقدر يبعت بيانات مكان العربية | `INGEST_HOST` على شبكة/APN خاصة + جدار ناري، وسر أو TLS لو الجهاز بيدعم | `frame-handler.service.ts`, `docker-compose.yml` |
| 5 | البث في الـWS لكل المتصلين بدون فلترة صلاحيات | جلسة صالحة تسمع تحديثات كل الأسطول | فلترة بالـscope جوه `broadcast` | `realtime.gateway.ts` |
| 6 | الـWS بيعيد الاتصال كل ~دقيقة | حمل بسيط على الـAPI وضجيج في اللوج | تكت أطول أو تجديد التكت قبل الانتهاء | `realtime.ts` |
| 7 | تبويبات نافذة العربية (cameras/sensors/maintenance/expenses) بتنادي مسارات غير موجودة | جداول فاضية بدون بيانات | كتابة الخدمات أو إخفاء التبويبات | `components/vehicles/window/*` |
| 8 | مفيش شاشة أو endpoint لتغيير كلمة السر أو إنشاء مستخدم | المستخدمين بيتعملوا بالـseed أو SQL مباشرة | `POST /api/users` + `POST /api/auth/password` | `users.controller.ts` |
| 9 | فحص النشر ما بيشملش بورت 5027 | نشر ناجح ممكن يكون الاستقبال فيه مشكلة | إضافة فحص TCP بعد النشر | `deploy.sh` |
| 10 | اختبار النطاق في ingest بيتأثر بتشغيل سابق على نفس القاعدة | فشل عند إعادة التشغيل على قاعدة مستعملة | عزل بيانات الاختبار والتحقق بـ`geofenceId` | `apps/ingest/test/ingest.e2e.test.ts` |

### 15.2 حاجات مفتوحة (مش مبنيّة بعد)

- أوامر للأجهزة، كاميرات، صيانة، مهام، سواقين، حالات (cases): عناصر في الشريط من غير شاشات.
- تنبيهات خارج الشاشة (إيميل/واتساب) وحساس وزن/وقود.
- تعدد الشركات (multi-tenant) ولوحة لكل عميل: اتكلم عنها كفكرة، والبناء الحالي شركة واحدة.
- أزرار وحقول في تبويب الدقة/الوقود محفوظة، لكن قواعد الوقود نفسها مش متطبقة (الرحلات والسرعة بس).
- `GET /api/alerts` محدود بـ200 تنبيه و`read-all` بـ5000.
- مفيش سجل تدقيق (audit log) للتغييرات الإدارية.

### 15.3 حدود التحقق

- مفيش جهاز Teltonika حقيقي متختبر؛ الاختبارات بمحاكي `scripts/simulate.mjs` وباكتات مبنية في التستات.
- مفيش اختبار حمل ولا قياس أداء على أسطول كبير.
- مفيش استرجاع نسخة احتياطية متجرب على بيئة منفصلة.
- `npm audit` مش متشغّل، فثغرات التبعيات غير محسومة.

---

## 16. لو انت AI وبتشتغل على الريبو

دي قواعد العمل المتّفق عليها مع مالك المشروع. التزم بيها زي ما هي:

1. **ناقش قبل الكود.** أي فكرة أو تغيير بيتكلم الأول ويتوافق عليه، وبعدين يتنفّذ.
2. **فرع + PR.** مفيش كوميت مباشر على `main`. الاسم بصيغة `feat/...` أو `fix/...` أو `chore/...`.
3. **مفيش دمج ولا نشر من غير كلمة المالك.** الـmerge والنشر على السيرفر قراره، مش خطوة تلقائية بعد ما التستات تعدّي.
4. **ما تلمسش الشكل من غير طلب.** الستايل والتصميم بيتغيّروا لما المالك يطلب، مش مع كل تغيير وظيفي.
5. **الميجريشنز بأسلوب آمن.** إضافة فقط أو نقل بيانات مع فحص قبل الحذف، وفي نفس الملف. ما تعدّلش ميجريشن مطبّقة.
6. **ما تكسرش العقود:** مسار `/ws`، أسماء الحقول في الردود، أكواد الفلتر العشرة، أسماء الكوكيز، قنوات `pg_notify`، وشكل `active-slot.inc`.
7. **اختبر قبل ما تقول خلص:** `npm run build` و`npm test` (بـ`DATABASE_URL`) و`npm run build -w @awcit/web`. ولو لمست الـingest، جرّب محاكي الجهاز.
8. **ما تحطش أسرار في الريبو.** لا مفاتيح ولا كلمات سر ولا توكنات، حتى في تعليق.
9. **اللغة:** نصوص الواجهة عربي (والإنجليزية والصيني والهندي في ملفات الترجمة)، تعليقات الكود إنجليزي، والرسايل للمالك عربي.
10. **التعليقات تشرح "ليه" مش "إيه".** الكود نفسه بيقول بيعمل إيه، والتعليق بيحفظ السبب والقيد اللي اتاخد باله منه.
11. **مفيش مكتبة جديدة من غير سبب.** الحلول الموجودة في الريبو الأول.
12. **لو لمست النشر أو الـcompose، جرّبه على فرع، وما تنشرش من نفسك.**
13. **أي تغيير على السيرفر يكون قراءة بس من غير موافقة.** الفحص للقراءة مسموح بعد النشر، والإصلاح لأ.
14. **وثّق القرارات** في تعليق جانبه أو في الملف ده، عشان اللي بعده ما يعيدش النقاش.

### 16.1 خطوات شغل مقترحة لأي مهمة

```bash
git checkout main && git pull
git checkout -b feat/<short-name>
# ... التغيير ...
npm run build:libs && npm run build
DATABASE_URL=... npm test
npm run build -w @awcit/web
git commit -m "feat(scope): what changed and why"
git push -u origin feat/<short-name>
# افتح PR، وبلّغ المالك، وما تدمجش
```

### 16.2 حاجات بتوجع لو نسيتها

- `JWT_SECRET` أقل من 16 حرف = الـapi ما بيقومش (رسالة واضحة في `main.ts`).
- اختبارات الـapi والـingest محتاجة `DATABASE_URL` وميجريشنز مطبّقة، وإلا بتحصل أخطاء جداول مش موجودة.
- تشغيل اختبارات ingest على قاعدة فيها بيانات قديمة بيلخبط اختبار النطاق.
- الواجهة بتقرأ `API_URL` وقت التشغيل في الـcompose، فتغييره للفتحة بيغيّر الـapi اللي بتكلمه.
- لو غيّرت شكل رد `/api/vehicles`، عدّل `apps/web/src/lib/types.ts` معاه.
- `positions` مقسّمة، فأي استعلام عليها من غير حد على `ts` بيلف على كل الشهور.

---

## 17. ملحق

### 17.1 أوامر سريعة

| الأمر | بيعمل إيه |
| --- | --- |
| `npm run build:libs` | بناء `@awcit/core` و`@awcit/db` |
| `npm run build` | المكتبات + ingest + api |
| `npm run db:generate` | `prisma generate` |
| `npm run db:migrate` | `prisma migrate deploy` |
| `npm test` | بناء المكتبات + كل الاختبارات |
| `npm run dev -w @awcit/web` | الواجهة على 3000 |
| `node scripts/dev-db.mjs` | Postgres محلي مؤقت على 5433 |
| `node scripts/simulate.mjs <imei>` | جهاز وهمي |
| `node scripts/send-history.mjs <imei>` | رحلة كاملة كتاريخ |
| `docker compose up -d` | تشغيل كل الخدمات محلياً بصورة `awcit-gps:local` |
| `./deploy/deploy.sh <image>` | نشر صورة معينة على السيرفر (blue/green) |

### 17.2 خريطة الريبو بالأرقام

| الجزء | ملفات TypeScript | ملاحظات |
| --- | --- | --- |
| `apps/api/src` | 54 | 13 controller و16 module |
| `apps/ingest/src` | 30 | adapter واحد (Teltonika) + قواعد |
| `apps/web/src` | 122 | 15 صفحة (`page.tsx`) + مكوّنات + مكتبات |
| `packages/core/src` | 6 | مشترك |
| `packages/db` | 3 + schema + 13 ميجريشن | |
| الاختبارات | 24 ملف | 189 حالة مكتوبة (الـCI بيسجل 190) |

### 17.3 أهم المسارات على السيرفر

| المسار | إيه فيه |
| --- | --- |
| `$DEPLOY_PATH` (مجلد المشروع) | الريبو + `.env` + `.active-slot` + `.current-image` + `backups/` |
| `/opt/awcit-front-proxy/conf.d/` | `awcit-https.conf` و`active-slot.inc` (root-owned، mounted read-only في الحاوية) |
| `./backups` | نسخ `pg_dump` اليومية |

### 17.4 محطات في تاريخ المشروع

| المحطة | إيه اللي حصل |
| --- | --- |
| PR #1 إلى #10 | v1: استقبال، API، خريطة، رحلات، تنبيهات، تصدير، favicon/OG |
| PR #11 إلى #15 | الخرائط الأربعة (Esri + MapLibre) وواجهة أربع لغات |
| PR #78 إلى #82 | تبويبات نافذة العربية، مجموعات، مشاركة متعددة، معالم/طرق، ثم NestJS 12 (كوميت `b0efc6a`) |
| PR #83 (فرع `chore/prisma-7`) | Prisma 7 مع driver adapter، لسه مش مدموج وقت كتابة الملف |
