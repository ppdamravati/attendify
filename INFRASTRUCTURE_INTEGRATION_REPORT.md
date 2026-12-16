# Attendify — Complete Infrastructure Integration, Verification & Operations Report

**Report Date:** 2026-12-16 (`Asia/Kolkata`)  
**Target Scale:** ~400 BCA Students (Years 1–3), 20 Teachers, HODs, Parents & Administrators  
**Deployment Status:** Implemented and verified locally — **not yet pushed to GitHub, deployed to Vercel, or activated on production QStash schedules** pending administrator approval.

> **Security Posture Note:** Controls implement layered OWASP defense-in-depth protections. No web system should be described as completely unhackable; ongoing credential hygiene, patching, and live monitoring are required.

---

## 1. Executive Summary of Implemented Integrations

All five remaining production infrastructure services were integrated directly into the existing Attendify architecture while preserving existing Supabase PostgreSQL records, Argon2id authentication, role-based access controls, transactional attendance RPCs, and UI design:

1. **Upstash QStash & Durable Transactional Outbox** (`server/services/qstash.ts`, `server/vercelEntry.ts`):
   - Asynchronous background job delivery for batched attendance notifications (`attendance_submitted_batch`), correction status alerts (`attendance_correction_notify`), leave decision alerts (`leave_decision_notify`), account approval/rejection notifications (`account_approval_notify`), timetable schedule changes (`timetable_change_batch`), institutional announcements (`announcement_broadcast_batch`), low-attendance threshold checks (`low_attendance_warnings`), and daily maintenance (`daily_maintenance`).
   - Synchronous OTP emails, login verification, password recovery, and atomic attendance PostgreSQL transactions remain synchronous and never wait on QStash.
   - Verifies raw UTF-8 request bodies on `POST /api/jobs/qstash` using `@upstash/qstash` `Receiver` with both `QSTASH_CURRENT_SIGNING_KEY` and `QSTASH_NEXT_SIGNING_KEY`, deduplicates jobs via `background_job_executions.idempotency_key`, configures `retries: 2` and a `450/day` soft cap, and falls back gracefully to PostgreSQL `notification_outbox` (`status = 'pending'`) for recovery sweeps during QStash outages.

2. **Firebase Cloud Messaging (FCM) Web & PWA Push** (`server/services/fcm.ts`, `server/routes/notificationRoutes.ts`, `src/lib/fcmClient.ts`, `public/firebase-messaging-sw.js`):
   - Uses official FCM HTTP v1 API via Node native RS256 OAuth2 Service Account JWTs (`FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`) without bloating Vercel bundles with `firebase-admin`.
   - Isolated Service Worker scope `/firebase-cloud-messaging-push-scope` coexists with Workbox `/sw.js` with zero external script imports (`script-src 'self'` CSP clean).
   - Authenticated registration (`POST /api/notifications/devices/register`) and logout cleanup (`DELETE /api/notifications/devices/unregister`) enforce CSRF headers and bind tokens strictly to `session.userId`.
   - Honors user `notification_preferences` (`browser_push`, `timetable_changes`, `email_shortage`), omits confidential student PII/marks/OTPs from push payloads, and automatically marks `UNREGISTERED` / invalid tokens `is_active = false`.

3. **Cloudflare Turnstile Protection** (`server/lib/http.ts`, `server/lib/redis.ts`, `server/routes/authRoutes.ts`, `src/components/ui/TurnstileWidget.tsx`, `LoginPage.tsx`, `StudentRegisterPage.tsx`, `PasswordPages.tsx`):
   - Enforced server-side across `/api/auth/login` (`action: 'login'`), `/api/auth/register/start` (`action: 'register_start'`), `/api/auth/register/resend` (`action: 'register_resend'`), and `/api/auth/recovery/start` (`action: 'recovery_start'`).
   - Validates expected action, hostname allowlist, fails closed on missing/invalid tokens or service errors, and prevents token replay using atomic Redis `SET NX EX 360` (`redisClaimTurnstileTokenOnce`).
   - Lazy-loads Turnstile only on public auth pages while preserving college shared-Wi-Fi rate limits (`350` failed login attempts per 15 min per NAT IP vs `5` per account).

4. **Sentry Privacy-Scrubbed Monitoring** (`server/lib/sentry.ts`, `src/lib/sentry.ts`, `server/router.ts`, `src/main.tsx`, `src/components/ui/ErrorPages.tsx`):
   - Integrated separate Node.js backend (`SENTRY_DSN`) and lazy-loaded React frontend (`VITE_SENTRY_DSN`) monitors at `5%` performance tracing (`tracesSampleRate: 0.05`, `traceLifecycle: 'static'`), session replay disabled (`0`), and request correlation IDs (`X-Request-Id`).
   - Strict `beforeSend` / `beforeSendTransaction` scrubbers redact cookies, `authorization` / `x-attendify-csrf` headers, passwords, OTPs, emails (`[redacted-email]`), PRNs, roll numbers, and student attendance payloads.

5. **Better Stack Uptime & Admin System Health Dashboard** (`server/router.ts`, `server/routes/dashboardRoutes.ts`, `src/pages/admin/AdminSystemHealthPage.tsx`, `vercel.json`):
   - Hardened `GET /api/health` returning `200`/`503` minimal safe JSON with `Cache-Control: no-store` (never returning frontend HTML or credentials; optional `?probe=1` checks DB + Redis connectivity).
   - `runDailyMaintenanceTask` sweeps expired `auth_sessions`, `otp_challenges`, inactive `push_device_tokens`, pending `notification_outbox` retries, and daily low-attendance reminders, then pings `BETTERSTACK_HEARTBEAT_URL` **only** upon clean completion.
   - Upgraded `/admin/system-health` UI to display PostgreSQL latency, Redis hit/miss rate, API percentiles, QStash outbox pending/failed/sent/completed counts, active FCM push devices, daily maintenance & Better Stack heartbeat status (with manual **Run Maintenance & Heartbeat** trigger protected by Admin AAL2 MFA), free-tier quota warnings, and recent errors.

---

## 2. Modified & Created Files

### Backend / Server / Configuration
- [server/lib/env.ts](file:///c:/Attendance/server/lib/env.ts) — Server config & safe boolean `statusReport` for QStash, FCM, Sentry, Turnstile, and Better Stack.
- [server/lib/http.ts](file:///c:/Attendance/server/lib/http.ts) — Raw body reader (`readRawBody`) and Turnstile action/hostname/replay verification (`verifyTurnstileServer`).
- [server/lib/redis.ts](file:///c:/Attendance/server/lib/redis.ts) — Atomic Turnstile single-use token claim (`redisClaimTurnstileTokenOnce`) and daily quota counters (`redisIncrementDailyCounter`).
- [server/lib/sentry.ts](file:///c:/Attendance/server/lib/sentry.ts) — Backend Sentry init, correlation tagging, and strict PII/secret scrubbing (`sanitizeSentryEvent`).
- [server/router.ts](file:///c:/Attendance/server/router.ts) — `X-Request-Id` correlation headers, `/api/health` (`?probe=1`), `/api/jobs/qstash`, `/api/notifications/*`, and 5xx Sentry capture.
- [server/vercelEntry.ts](file:///c:/Attendance/server/vercelEntry.ts) — Disables `@vercel/node` body pre-parsing (`bodyParser: false`) so QStash receives exact raw bytes for cryptographic signature verification.
- [server/services/fcm.ts](file:///c:/Attendance/server/services/fcm.ts) — Native RS256 OAuth2 JWT + FCM HTTP v1 push dispatch, preference filtering, and auto-deactivation of expired tokens.
- [server/services/qstash.ts](file:///c:/Attendance/server/services/qstash.ts) — Durable outbox publisher, signed callback `Receiver` verification, idempotent job runner, outbox fallback, `runDailyMaintenanceTask`, and Better Stack heartbeat ping.
- [server/services/rpcBridge.ts](file:///c:/Attendance/server/services/rpcBridge.ts) — Enqueues batched push/outbox notifications after atomic attendance, correction, and leave commits.
- [server/routes/adminRoutes.ts](file:///c:/Attendance/server/routes/adminRoutes.ts) — Account approval/rejection QStash push notification + AAL2-protected `POST /api/admin/jobs/maintenance` & `/api/admin/jobs/recover-outbox`.
- [server/routes/authRoutes.ts](file:///c:/Attendance/server/routes/authRoutes.ts) — Enforces Turnstile across login, registration start/resend, and recovery start.
- [server/routes/dashboardRoutes.ts](file:///c:/Attendance/server/routes/dashboardRoutes.ts) — Adds outbox, background job execution, maintenance run, push device, and alert metrics to `GET /api/dashboard/system-health`.
- [server/routes/dbGateway.ts](file:///c:/Attendance/server/routes/dbGateway.ts) — Enqueues batched timetable change and announcement push jobs post-commit.
- [server/routes/notificationRoutes.ts](file:///c:/Attendance/server/routes/notificationRoutes.ts) — CSRF-protected `POST /api/notifications/devices/register` and `DELETE /api/notifications/devices/unregister`.
- [vercel.json](file:///c:/Attendance/vercel.json) — Updates CSP `connect-src` for FCM & Sentry and adds `no-cache` headers for `/firebase-messaging-sw.js`.
- [vite.config.ts](file:///c:/Attendance/vite.config.ts) — Splits `@sentry` (`vendor-monitoring`) and `firebase` (`vendor-firebase`) out of `vendor-react`.
- [package.json](file:///c:/Attendance/package.json), [package-lock.json](file:///c:/Attendance/package-lock.json), [.env.example](file:///c:/Attendance/.env.example)

### Frontend & PWA
- [src/main.tsx](file:///c:/Attendance/src/main.tsx) — Schedules lazy browser Sentry init (`scheduleClientSentryInit`) after render.
- [src/lib/sentry.ts](file:///c:/Attendance/src/lib/sentry.ts) — Client Sentry init (5% trace sampling, no replay, PII scrubbing).
- [src/lib/fcmClient.ts](file:///c:/Attendance/src/lib/fcmClient.ts) — Dynamic modular `firebase/app` + `firebase/messaging` device registration, foreground listener, and logout cleanup.
- [public/firebase-messaging-sw.js](file:///c:/Attendance/public/firebase-messaging-sw.js) — CSP-compliant background Web Push Service Worker (`/firebase-cloud-messaging-push-scope`).
- [src/contexts/AuthContext.tsx](file:///c:/Attendance/src/contexts/AuthContext.tsx) — Registers FCM device token cleanly after sign-in when permission granted, subscribes foreground messages, and unregisters on sign-out.
- [src/components/ui/ErrorPages.tsx](file:///c:/Attendance/src/components/ui/ErrorPages.tsx) — Reports React `AppErrorBoundary` errors to scrubbed Sentry client.
- [src/components/ui/TurnstileWidget.tsx](file:///c:/Attendance/src/components/ui/TurnstileWidget.tsx) — Adds expected `action` parameter forwarding cleanly on explicit Turnstile render.
- [src/pages/auth/LoginPage.tsx](file:///c:/Attendance/src/pages/auth/LoginPage.tsx), [src/pages/auth/StudentRegisterPage.tsx](file:///c:/Attendance/src/pages/auth/StudentRegisterPage.tsx), [src/pages/auth/PasswordPages.tsx](file:///c:/Attendance/src/pages/auth/PasswordPages.tsx)
- [src/components/shared/NotificationsView.tsx](file:///c:/Attendance/src/components/shared/NotificationsView.tsx) — Push status indicator & **Enable Browser Alerts / Sync Push Device** button.
- [src/pages/admin/AdminSystemHealthPage.tsx](file:///c:/Attendance/src/pages/admin/AdminSystemHealthPage.tsx) — QStash outbox, FCM devices, daily maintenance, Better Stack heartbeat, and error feed cards.

### Migrations, Tests, Scripts & Documentation
- Local gitignored SQL migration: `supabase/migrations/017_qstash_fcm_turnstile_monitoring.sql`
- [docs/schema/MIGRATION_INVENTORY.md](file:///c:/Attendance/docs/schema/MIGRATION_INVENTORY.md)
- [docs/PRODUCTION_INFRASTRUCTURE_SETUP.md](file:///c:/Attendance/docs/PRODUCTION_INFRASTRUCTURE_SETUP.md)
- [tests/infra-integrations.test.ts](file:///c:/Attendance/tests/infra-integrations.test.ts)
- [tests/rpc-bridge-and-revocation.test.ts](file:///c:/Attendance/tests/rpc-bridge-and-revocation.test.ts)
- [scripts/verify-college-load.mjs](file:///c:/Attendance/scripts/verify-college-load.mjs)

---

## 3. Database Migration `017` Summary

`supabase/migrations/017_qstash_fcm_turnstile_monitoring.sql` (non-destructive & additive):
- Creates `public.push_device_tokens` with RLS enforcing user ownership (`user_id = auth.uid()`) and index `idx_push_tokens_user_active`.
- Extends `public.notification_outbox` with `channel`, `job_type`, `qstash_message_id`, `payload`, `processed_at`, drops `NOT NULL` on `recipient_email` for push-only jobs, and adds index `idx_outbox_job_status_retry`.
- Creates `public.background_job_executions` (admin select only, unique `idempotency_key`) and `public.system_maintenance_runs` (admin select only, tracks session cleanup, outbox retries, push token removals, shortage alerts, and `heartbeat_sent`).
- Grants `service_role` access on the new tables.

---

## 4. Required Vercel Environment Variables (Names Only)

- **Server-Only Secrets (never prefix with `VITE_`):** `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_JWKS_URL`, `SESSION_SECRET`, `OTP_HMAC_SECRET`, `MFA_ENCRYPTION_KEY`, `APP_URL`, `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `BREVO_SENDER_NAME`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `QSTASH_URL`, `QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY`, `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `TURNSTILE_SECRET_KEY`, `SENTRY_DSN`, `BETTERSTACK_HEARTBEAT_URL`.
- **Public Frontend Config (`VITE_`):** `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_APP_NAME`, `VITE_DEFAULT_TIMEZONE`, `VITE_TURNSTILE_SITE_KEY`, `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_VAPID_KEY`, `VITE_SENTRY_DSN`.

---

## 5. Verification, Security & Live Integration Results

### Automated Checks (Post-Final-Edit)
- **ESLint (`npm run lint`):** **`0` errors** (`8` pre-existing React Fast Refresh warnings).
- **Vitest (`npm test`):** **`10` files, `68/68` tests passed**, including `6` new integration tests in [tests/infra-integrations.test.ts](file:///c:/Attendance/tests/infra-integrations.test.ts) (QStash dual-key signature/idempotency/fallback, Better Stack failure-skip vs completion ping, Turnstile action/hostname/replay blocking, FCM ownership/CSRF, and client/server Sentry PII scrubbing).
- **Production Build (`npm run build`):** Built `api/index.mjs`, passed `tsc -b`, and generated `dist/sw.js` (`86` PWA precache entries). Lazy chunk splitting kept `vendor-react` at **`183.58 kB`** (`60.42 kB` gzip) while isolating `vendor-firebase` (`104.41 kB`) and `vendor-monitoring` (`486.77 kB`).
- **Playwright E2E (`npx playwright test`):** **`5/5` Chromium E2E suites passed** (`47.0s`), covering public routes, student/teacher/admin flows, `320px`–`1280px` zero horizontal overflow, and multi-tab logout sync.
- **Supply-Chain Audit (`npm audit --omit=dev --json`):** **`0` vulnerabilities** across `261` production dependencies (`0` critical, `0` high, `0` moderate, `0` low). Full dev+prod tree retains `11` dev-only tool advisories (`0` critical).
- **Build & Git Secret Scan:** Scanned `132` Git-tracked files (`0` leaked `.env` secrets) and `84` files in `dist/` + `public/` (`0` private server keys/tokens/signing keys/DSNs leaked; only public `VITE_FIREBASE_PROJECT_ID` identifier matched `FIREBASE_PROJECT_ID`).

### Live Service Credential Probes (Non-Destructive)
| Service | Verification Method | Measured Result |
|---|---|---|
| **Upstash Redis** | Live `PING` | `200 {"result":"PONG"}` (`143 ms`) |
| **Upstash QStash** | Live `@upstash/qstash` `schedules.list()` | `ok: true`, `activeSchedules: 0` (`1434 ms`) |
| **Firebase FCM** | Live RS256 Service Account JWT -> `oauth2.googleapis.com/token` | `200`, `hasAccessToken: true` (`173 ms`) |
| **Cloudflare Turnstile** | Live `challenges.cloudflare.com/turnstile/v0/siteverify` w/ dummy token | `200`, `rejectedInvalidToken: true` (`46 ms`) |
| **Sentry Node (`SENTRY_DSN`)** | Live sanitized `captureMessage` + `flush(4000)` | `captured: true`, `flushed: true` |
| **Sentry React (`VITE_SENTRY_DSN`)** | Live sanitized `captureMessage` + `flush(4000)` | `captured: true`, `flushed: true` |
| **Supabase PostgreSQL (local Node)** | Live REST lookup from workstation | **`ENOTFOUND`** (local host DNS blocker — not an app code defect) |
| **Better Stack Heartbeat** | Intentionally **not** pinged pre-schedule | Avoids prematurely arming 24h+30m alert countdown |

---

## 6. Controlled Staging Load & Performance Comparison

Executed `scripts/verify-college-load.mjs` (`node --expose-gc`) against compiled **`api/index.mjs`** + **live Upstash Redis** + **isolated local PostgREST/RPC staging server** (`Brevo`, `Turnstile`, and outbound `QStash` disabled/mocked, synthetic `400` BCA students & `20` teachers, zero real records):

| Phase / Concurrency | Reqs | Errors | Throughput | p50 | p95 | p99 | Memory / Cache Metrics |
|---|---:|---:|---:|---:|---:|---:|---|
| **50 Concurrent** | 50 | **0%** | 241.2 RPS | 158.44 ms | 201.13 ms | 203.33 ms | Mixed dashboards & timetable |
| **100 Concurrent** | 100 | **0%** | 267.1 RPS | 319.37 ms | 366.39 ms | 368.16 ms | Single-flight coalesced |
| **200 Concurrent** | 200 | **0%** | 290.2 RPS | 524.70 ms | 634.55 ms | 638.97 ms | Single-flight coalesced |
| **300 Concurrent** | 300 | **0%** | 373.3 RPS | 726.92 ms | 764.55 ms | 774.01 ms | Single-flight coalesced |
| **400 Concurrent** | 400 | **0%** | 546.8 RPS | 578.95 ms | 651.28 ms | 659.51 ms | Single-flight coalesced |
| **500 Concurrent** | 500 | **0%** | **610.6 RPS** | 713.56 ms | 786.09 ms | 786.89 ms | Post-tiers GC heap: `34.65 MB` |
| **Sudden Login Burst** | 20 | **0%** | `649.8 ms` wall | 479.02 ms | 643.89 ms | 643.89 ms | Real Argon2id parallel logins |
| **Sustained Mixed (`40.4s`)** | 172 | **0%** | 4.26 RPS | 204.04 ms | 266.02 ms | 275.12 ms | **99.3% live Redis hit rate**, `0` Redis errors, `1` max DB inflight, post-GC heap `29.34 MB` |

*(Bundle comparison: splitting `@sentry` and `firebase` into async dynamic chunks kept `vendor-react` at `183.58 kB` instead of `671.25 kB`, ensuring zero third-party SDK blocking during initial render.)*

---

## 7. Free-Tier Estimates, Remaining Manual Steps & Rollback

### Estimated Free-Tier Usage (~400 Students + 20 Teachers)
- **Upstash Redis:** ~3,500–6,500 cmds/day (`10,000`/day free limit)
- **Upstash QStash:** ~45–90 msgs/day via division/session batching (`500`/day free limit; `450`/day soft cap)
- **Brevo:** ~15–60 emails/day for OTPs/security/approvals (`300`/day free cap; routine alerts offloaded to in-app + FCM Push)
- **Firebase FCM / Turnstile / Sentry:** Within free Spark/Developer tiers (`5%` tracing, zero replay)

### Remaining Manual Actions Before Going Live
1. Capture a PostgreSQL backup and run `supabase/migrations/017_qstash_fcm_turnstile_monitoring.sql` in **Supabase SQL Editor**.
2. Configure all new environment variables in **Vercel Project Settings** (Preview & Production).
3. Push to a GitHub Preview branch (after your review) and smoke-test `/api/health`, Turnstile login, FCM opt-in, and QStash signed callbacks against live Supabase via Vercel Preview.
4. Configure the **24h QStash Schedule** pointing to `https://attendify-olive-eta.vercel.app/api/jobs/qstash` (`{"jobType":"daily_maintenance"}`) and trigger **Run Maintenance & Heartbeat** once on `/admin/system-health` to verify Better Stack heartbeat confirmation.

Full activation, backup, and zero-downtime Vercel/DB rollback commands are documented in [PRODUCTION_INFRASTRUCTURE_SETUP.md](file:///c:/Attendance/docs/PRODUCTION_INFRASTRUCTURE_SETUP.md) and [SCHEMA_AND_BACKUP_RUNBOOK.md](file:///c:/Attendance/docs/SCHEMA_AND_BACKUP_RUNBOOK.md).
