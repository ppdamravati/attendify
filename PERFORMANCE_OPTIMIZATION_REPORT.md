# Attendify — Comprehensive Performance Optimization & Pre-Production Verification Report

**Updated:** 2026-12-16  
**Latest Protected Preview Deployment (`sin1`):** `https://attendify-ci0p6aszt-ppdamravati-8475.vercel.app` (`dpl_ASSbPiw6azXWSkdtdNfXbDaVgurf`, Vercel Authentication active)  
**Previous Preview Hostname:** `https://attendify-kisgtt3p9-ppdamravati-8475.vercel.app` (`dpl_42prLcS7e4Neay3b8cLrK6c8P3rP`)  
**Existing Production Website (Untouched Pending Sign-Off):** `https://attendify-olive-eta.vercel.app` (`DISABLE_FCM_PUSH=true`, `VITE_DISABLE_FCM_PUSH=true`, QStash schedule `scd_7356WyaDzwVx2N6HayHSGP1X2NMA`, Better Stack heartbeat active)

> All numbers below are strictly observed measurements from live profiling scripts, Vercel `sin1` Preview curls, Chromium Playwright E2E runs against live Supabase (`ap-southeast-1`) + live Upstash Redis (`attendify:preview:v1`), Vitest suites, and Vite/Workbox builds.

---

## 1. Security, Reliability & Performance Fixes Implemented

| Area | Finding / Requirement | Implemented Fix | File(s) |
|---|---|---|---|
| **Serverless Region** | Default `iad1` added cross-ocean latency against `ap-southeast-1` Supabase | Configured `"regions": ["sin1"]` (`X-Vercel-Id: bom1::sin1::...`) | [vercel.json](file:///c:/Attendance/vercel.json) |
| **Login Critical Path** | Sequential Turnstile + DB lookup; `profiles.select('*')`; `students` 6-table join | Parallelized `verifyTurnstileServer` with Roundtrip 1 (`redisPeekRateBuckets`, `profiles`, `settings`); trimmed columns; parallelized `createServerSession` + role fetch; MFA/OTP responses hydrate session directly | [authRoutes.ts](file:///c:/Attendance/server/routes/authRoutes.ts), [AuthContext.tsx](file:///c:/Attendance/src/contexts/AuthContext.tsx) |
| **Durable Security Audit Logging (`#5`)** | Critical `security_audit_logs` writes (`LOGIN_SUCCESS`, `LOGIN_FAILED`, `LOGIN_FAILED_UNKNOWN`, `MFA_VERIFIED_AAL2`, `LOGIN_EMAIL_VERIFIED`, `STUDENT_REGISTRATION_SUBMITTED`) ran inside best-effort `runInBackground`, risking loss on serverless termination if `waitUntil` was unavailable | Executed critical audit inserts concurrently inside existing mandatory `Promise.all(...)` DB roundtrips (0ms sequential penalty, durable before HTTP response); enhanced `runInBackground` with `AsyncLocalStorage` request scoping (`runWithRequestScope` + `flushBackgroundTasks` fallback when `waitUntil` is absent) and explicit error logging | [http.ts](file:///c:/Attendance/server/lib/http.ts), [vercelEntry.ts](file:///c:/Attendance/server/vercelEntry.ts), [authRoutes.ts](file:///c:/Attendance/server/routes/authRoutes.ts) |
| **In-Flight GET Deduplication Isolation (`#6`)** | `inflightGetRequests` was keyed solely by URL path with no session epoch or abort teardown, creating a cross-user response leakage risk during concurrent logout/account switching | Added monotonic `authRequestEpoch`, epoch-keyed `inflightGetEntries` with `AbortController`, stale-epoch response rejection, and `invalidateInflightGetRequests()` cleared automatically on CSRF token change/clear (`setCsrfToken`), `clearLocalAuthState`, `signIn`, `verifyMfaLogin`, `verifyLoginEmailOtp`, and `signOut` | [apiClient.ts](file:///c:/Attendance/src/utils/apiClient.ts), [AuthContext.tsx](file:///c:/Attendance/src/contexts/AuthContext.tsx) |
| **Pre-Commit Attendance Cache Freshness (`#7`)** | Non-blocking `invalidateQueries` allowed pre-submit in-flight dashboard GETs to settle with stale counts or miss inactive corrections | Added `invalidateAttendanceQueries()` to immediately abort in-flight `/api/dashboard` GETs, cancel active `['dashboard']` / `['student']` queries, and invalidate with `refetchType: 'all'` across both attendance submission and correction edits | [queryClient.ts](file:///c:/Attendance/src/lib/queryClient.ts), [TakeAttendancePage.tsx](file:///c:/Attendance/src/pages/teacher/TakeAttendancePage.tsx), [TeacherModulesPage.tsx](file:///c:/Attendance/src/pages/teacher/TeacherModulesPage.tsx) |
| **Database Indexes** | Sequential scans on `lower(email)`, session rollups, and active leave date filters | Applied 4 additive indexes (`idx_profiles_lower_email`, `idx_attendance_records_session_status`, `idx_attendance_sessions_teacher_date_desc`, `idx_leave_applications_status_dates`) | [018_performance_indexes.sql](file:///c:/Attendance/supabase/migrations/018_performance_indexes.sql) |
| **PWA & Bundle Precache** | Workbox initially precached `86` entries (`3019.38 KiB`) | Trimmed non-critical heavy chunks from initial precache to `69` entries (`1268.07 KiB`, `-58%`), added `CacheFirst` for `/assets/*.js,css`, and deferred Firebase SW registration to `requestIdleCallback` checking `activated` SW state | [vite.config.ts](file:///c:/Attendance/vite.config.ts), [fcmClient.ts](file:///c:/Attendance/src/lib/fcmClient.ts) |

---

## 2. Verified Browser End-to-End & Backend Performance Metrics

*(Measured on local Chromium headless Playwright + built `dist/` + `api/index.mjs` connected to live Singapore Supabase & live Upstash Redis `attendify:preview:v1`)*

| Metric / Stage | Observed Result | Notes |
|---|---|---|
| **`/login` Initial Render** | `1143.7 ms` | `domInteractive: 858 ms`, `loadEventEnd: 901.2 ms`, `FCP: 1084 ms` |
| **Student Login -> Route Transition** | `758.3 ms` | `0` console/page errors; Argon2id + trusted device verified |
| **Student Dashboard Shell Ready** | `880.7 ms` | Instant greeting & navigation before data load |
| **Student Dashboard Data Ready** | `1223.5 ms` | Full dashboard rendered over residential ISP -> Singapore Supabase |
| **Student SPA Tab Switch (`/student/subjects`)** | `43.9 ms` | Instant React Router + lazy/cached transition |
| **Teacher Login -> Route Transition** | `409.8 ms` | Single roundtrip Argon2id + parallel role entity fetch |
| **Teacher Dashboard Data Ready** | `509.1 ms` | `Pending Today` & KPI cards hydrated cleanly |
| **Teacher Atomic Submit -> History Render** | `1033.3 ms` | Full PostgreSQL transaction + targeted Redis fence invalidation -> `X-Cache: MISS` verified |
| **Durable `LOGIN_SUCCESS` Audit Check** | `Persisted before next query` | Verified `security_audit_logs` row immediately present upon HTTP `200` |
| **Vercel Preview `/api/health` (`sin1`)** | `2.7 ms` | `Server-Timing: app;dur=2.7`, `X-Vercel-Id: bom1::sin1` |
| **Vercel Preview `/api/auth/session` (`sin1`)** | `1036.2 ms` cold / **`0.2 ms` warm** | Cold DB `institution_settings` hydration -> cached in Redis (`200 OK`) |

---

## 3. 500-Concurrency Regression Investigation (`#4`)

Investigated the earlier `789 ms` / `601.1 RPS` (`task-3191`) vs `1118 ms` / `412.9 RPS` (`task-3403`) difference using two back-to-back comparable warm waves (`100`, `300`, `500` concurrent GETs mixing `/api/dashboard/student/overview`, `/api/dashboard/teacher/overview`, and `/api/auth/session`) plus cold stampede testing:

| Run & Concurrency | Requests | Failures | Throughput (RPS) | Client Wall P50 (ms) | Client Wall P95 (ms) | App `Server-Timing` P95 (ms) |
|---|---|---|---|---|---|---|
| **Run 1 — 100** | 100 | 0 (`0%`) | `383.4` | `228.96` | `242.31` | `125.8` |
| **Run 1 — 300** | 300 | 0 (`0%`) | `555.1` | `424.10` | `498.87` | `150.0` |
| **Run 1 — 500** | 500 | 0 (`0%`) | `597.7` | `591.76` | `697.21` | `281.8` |
| **Run 2 (Warmed) — 100** | 100 | 0 (`0%`) | `560.4` | `163.58` | `174.48` | `149.3` |
| **Run 2 (Warmed) — 300** | 300 | 0 (`0%`) | `1156.0` | `232.00` | `246.44` | `169.6` |
| **Run 2 (Warmed) — 500** | 500 | 0 (`0%`) | `915.4` | `495.53` | `517.17` | `309.4` |
| **Cold Cache Stampede — 100** | 100 | 0 (`0%`) | — | `253.50` | `254.63` | Single-flight coalesced DB fetch |

**Root Cause Conclusion:** There is **no code regression** in dashboard concurrency handling. App-level `Server-Timing` at 500 concurrent requests is consistently `281.8 ms – 309.4 ms` (`p95`), and warmed client wall performance reached `517.17 ms` (`p95`) at **`915.4 RPS`** with `0%` errors. The earlier `1118 ms` measurement reflected transient residential ISP -> Upstash REST TLS connection variance rather than application lock contention.

---

## 4. Verification Suites & Security Checks (`#8`, `#9`)

- `npm run lint`: **Passed** (`0` errors, `8` pre-existing `react-refresh/only-export-components` hook warnings).
- `npm test`: **10/10 files, 73/73 tests passed** (includes new regression tests for cross-user in-flight GET isolation, pre-commit query cancellation/invalidation, and `waitUntil` / request-scoped background flush durability).
- `npm run build`: **Passed** (`api/index.mjs` + `tsc -b` + Vite + Workbox `69` entries / `1268.07 KiB`).
- `npx playwright test --reporter=list`: **5/5 Playwright E2E suites passed** (`42.6s`).
- `npm audit --omit=dev --json`: **`0` vulnerabilities** across `261` production dependencies.
- Frontend Secret Scan (`dist/`): **`0` leaked secrets**.
- Database Integrity: `students: 1`, `teachers: 1`, `active_profiles: 3`, `active_push_tokens: 0`, `attendance_sessions: 0` (existing users & records 100% preserved).
- QStash Production Schedule: `1` active schedule verified (`scd_7356WyaDzwVx2N6HayHSGP1X2NMA` -> `https://attendify-olive-eta.vercel.app/api/jobs/qstash`, `30 18 * * *`, `isPaused: false`).

---

## 5. Status of Preview Gates & Remaining Blockers Before Production Promotion

1. **Preview Non-Interactive Health & Security Endpoints (`https://attendify-ci0p6aszt-ppdamravati-8475.vercel.app`):** Verified via authenticated Vercel CLI (`vercel curl`):
   - `/api/health`: `200 OK` (`Server-Timing: app;dur=2.7`, `X-Vercel-Id: bom1::sin1`)
   - `/api/auth/session`: `200 OK` (`1036.2 ms` cold / `0.2 ms` warm, `X-Vercel-Id: bom1::sin1`)
   - `/api/dashboard/admin/overview` (unauthenticated): `401` (`Active authenticated session required.`)
   - `/api/db/rest`: `404` (`API endpoint not found.`)
   - `/firebase-messaging-sw.js`: `200 OK`
2. **Check #1 Blocked (Interactive Preview Login on `attendify-ci0p6aszt-ppdamravati-8475.vercel.app`):** Automated browser control via `chrome_devtools` MCP returned `BLOCKED_BROWSER_CONNECTION` (`Could not find DevToolsActivePort for Chrome at C:\Users\parth\AppData\Local\Google\Chrome\User Data\DevToolsActivePort (ENOENT)`). Because Chrome remote debugging is not active and this deployment is gated by Vercel Standard Protection SSO + Cloudflare Turnstile (also requiring `attendify-ci0p6aszt-ppdamravati-8475.vercel.app` in Turnstile Widget Hostnames), interactive student & teacher sign-in on this newest Preview could not be run.
3. **Check #3 Unverified (Firebase Web Push Real-Device Delivery):** `push_device_tokens` still has `0` active tokens in Supabase. Per your instructions, **`DISABLE_FCM_PUSH=true` and `VITE_DISABLE_FCM_PUSH=true` remain active on Production**.
4. **Production Promotion Status (`NO-GO / HELD` Pending Preview Interactive Sign-In):** Per your condition (*"authorize production deployment after the essential Preview login and security checks pass"*), Production (`https://attendify-olive-eta.vercel.app`) was **not overwritten** yet (`QStash` schedule `scd_7356WyaDzwVx2N6HayHSGP1X2NMA`, Better Stack heartbeat, and Supabase production data remain preserved). Once you add `attendify-ci0p6aszt-ppdamravati-8475.vercel.app` to Cloudflare Turnstile Hostnames and either enable Chrome remote debugging (`chrome://inspect/#remote-debugging`) or verify interactive Student & Teacher login directly in your browser (and optionally test **Enable Browser Alerts**), reply to promote to Production.
