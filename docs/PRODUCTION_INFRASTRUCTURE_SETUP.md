# Attendify — Production Infrastructure Activation, Free-Tier Quotas & Operations Guide

> **Safety Notice:** Do not activate automated schedules or promote to production until your Vercel Preview deployment passes smoke verification against live Supabase staging.

---

## 1. Required Vercel Environment Variables

Configure these in **Vercel Project Settings -> Environment Variables** (Production & Preview):

### Server-Only Secrets (Mark as Secret — NEVER add `VITE_` prefix)
- `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_JWKS_URL`
- `SESSION_SECRET`, `OTP_HMAC_SECRET`, `MFA_ENCRYPTION_KEY`, `APP_URL` (`https://attendify-olive-eta.vercel.app`)
- `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `BREVO_SENDER_NAME` (`Attendify`)
- `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`
- `QSTASH_URL`, `QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY`
- `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`
- `TURNSTILE_SECRET_KEY`, `SENTRY_DSN`, `BETTERSTACK_HEARTBEAT_URL`

### Public Client Variables (`VITE_*`)
- `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_APP_NAME`, `VITE_DEFAULT_TIMEZONE` (`Asia/Kolkata`)
- `VITE_TURNSTILE_SITE_KEY`
- `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_VAPID_KEY`
- `VITE_SENTRY_DSN`

---

## 2. Database Migration (`017`) & Backup / Rollback Procedure

1. **Before migrating:** Capture a fresh Supabase snapshot (`pg_dump` or **Database -> Backups**) and download a JSON snapshot from **`/admin/backups`**.
2. **Apply Migration 017:** Run `supabase/migrations/017_qstash_fcm_turnstile_monitoring.sql` in the **Supabase SQL Editor** (purely additive: creates `push_device_tokens`, `background_job_executions`, `system_maintenance_runs`, and extends `notification_outbox` without modifying existing attendance/auth rows).
3. **Migration Rollback (Non-Destructive):**
   - Existing auth, profiles, students, teachers, and attendance tables remain untouched.
   - To roll back application code, click **Instant Rollback** in **Vercel -> Deployments**.
   - If a code regression occurs after deploy, trigger **Instant Rollback** in **Vercel -> Deployments** and pause the QStash schedule. Do **not** execute `DROP TABLE` as a routine rollback (additive tables in migration `017` are harmless when unused and preserve audit history).

---

## 3. Activating Upstash QStash Daily Schedule & Better Stack Heartbeat

1. In **Upstash Console -> QStash -> Schedules**, create **one** daily schedule:
   - **Destination URL:** `https://attendify-olive-eta.vercel.app/api/jobs/qstash`
   - **HTTP Method:** `POST`
   - **Payload:** `{"jobType":"daily_maintenance"}`
   - **Cron (UTC):** `30 18 * * *` (corresponds to `00:00 IST` daily in `Asia/Kolkata`)
   - **Retries:** `2`
   - *Idempotency:* `handleQstashCallback` derives a deterministic daily key `maint:kolkata:YYYY-MM-DD` for `daily_maintenance` so QStash retries within the same IST day are idempotent while subsequent days always execute cleanly.
2. Verify **Better Stack**:
   - Ensure your HTTP Website Monitor targets `https://attendify-olive-eta.vercel.app/api/health` (`GET`, expects HTTP `200`, `Cache-Control: no-store`, JSON `{"ok":true,...}`; note deep `?probe=1` checks require an authenticated verified AAL2 Administrator session and return `403` unauthenticated).
   - Your daily Heartbeat monitor expects completion every **24 hours** with a **30-minute grace period**. `runDailyMaintenanceTask` pings `BETTERSTACK_HEARTBEAT_URL` **only** after DB cleanup, outbox recovery sweep, expired token pruning, and shortage alert processing commit cleanly.
3. Verify on **`/admin/system-health`**: Click **Run Maintenance & Heartbeat** once after deploying to confirm `heartbeatSent: true`.

---

## 4. Free-Tier Usage, Staggered Onboarding & Quota Projections (400 Students + 20 Teachers)

| Service | Official Free-Tier Allowance (Verified) | Estimated Monthly / Daily Usage (400 Students, 20 Teachers) | Built-In Guardrail |
|---|---|---|---|
| **Upstash Redis** | 500,000 cmds/mo · 256 MB | ~3,500–6,500 cmds/day (~105k–195k/mo) | Single-flight L1 coalescing + `30s–600s` TTLs + PostgreSQL fallback |
| **Upstash QStash** | 1,000 messages/day | ~45–90 msgs/day (batched per session/announcement + 1 cron) | 450/day soft cap defers excess to maintenance/outbox recovery sweep |
| **Brevo Email** | 300 emails/day (no rollover) | ~15–60/day steady state (OTPs, resets, security alerts) | **Stagger initial 400-student onboarding over 3+ days (~130 students/day)**; routine alerts use in-app + FCM Push |
| **Firebase FCM** | Spark Free (unlimited msgs, 4 KB payload) | ~800–2,000 web/PWA pushes/day (batched per session) | Auto-deactivates `UNREGISTERED` tokens; honors user preferences; `userId:token` re-binding on shared devices |
| **Cloudflare Turnstile** | 100% Free unlimited verifications (20 widgets, 10 hostnames/widget) | ~450–900 verifications/day | Lazy loaded only on auth pages; strict `APP_URL`/`VERCEL_*` host allowlist + Redis `NX` replay guard |
| **Sentry** | Developer Free (5,000 errors/mo, 5M spans) | ~300–1,500 perf spans/mo (`5%` sample rate) | `tracesSampleRate: 0.05`, session replay off, noisy browser errors ignored, strict PII/secret scrubbing |
| **Better Stack** | Free (10 monitors & heartbeats, 1 status page) | 1 HTTP website monitor + 1 daily cron heartbeat | Zero-DB/zero-Redis unauthenticated `/api/health`; heartbeat strictly gated on clean job completion |
| **Vercel Hobby** | 1,000,000 invocations/mo · 100 GB transfer · 10s timeout | ~180k–300k invocations/mo (~25% of quota) | Single consolidated `api/index.mjs` serverless router + Workbox precaching |
| **Supabase Free** | 500 MB Postgres DB · 50,000 MAU · 5 GB egress · 1 GB storage (pauses after 7d idle) | ~90–140 MB DB · 430 active users | Aggregated dashboard RPCs + daily scheduled maintenance prevents auto-pause |
